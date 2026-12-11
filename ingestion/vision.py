"""Hash-bound OCR, visual line evidence and ruled table extraction."""
import argparse

import json
import re
import sys
from pathlib import Path
from functools import lru_cache

from ingestion.pipeline import sha256_file, write_json_atomic

ROOT = Path("ingestion/data")
sys.path.insert(0, str(Path(".venv/vision").resolve()))


@lru_cache(maxsize=1)
def engine():
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1,
                    use_cls=False, det_limit_type="max", det_limit_side_len=1568)


def canonical(text):
    return re.sub(r"(?<!\d)\s+|\s+(?!\d)", "", " ".join(text.split())).casefold()


def within(box, area):
    x, y, right, bottom = box
    a, b, c, d = area
    return a-1 <= x and b-1 <= y and right <= c+1 and bottom <= d+1


def read_grid(table, lines):
    rows = []
    for row, values in zip(table.rows, table.extract()):
        cells = []
        for box, value in zip(row.cells, values):
            if box is None:
                cells.append(None)  # preserve spans, never forward fill
                continue
            inside = [line for line in lines if within(line["box"], box)]
            raw = " ".join(line["text"] for line in inside)
            confidence = min((line["confidence"] for line in inside), default=0)
            value = " ".join((value or "").split())
            match = bool(value and raw and confidence >= .90 and
                         canonical(raw) == canonical(value))
            cells.append(dict(text=value, box=list(box), ocr=raw,
                              confidence=confidence, matched=match))
        rows.append(cells)
    return {"box": list(table.bbox), "rows": rows}


def process(pdf, folder, page_no):
    out = folder / "vision"
    out.mkdir(exist_ok=True)
    target = out / f"{page_no}.json"
    image = target.with_suffix(".jpg")
    if target.is_file() and image.is_file():
        cached = json.loads(target.read_text("utf8"))
        if cached["sha256"] == sha256_file(image) and cached["schema"] == 1:
            return
    page = pdf.pages[page_no-1]
    if not 0.2 < page.height / page.width < 4:
        raise ValueError("Unsupported page dimensions")
    bitmap = page.to_image(width=1568).original.convert("RGB")
    sx, sy = page.width / bitmap.width, page.height / bitmap.height
    result, _ = engine()(bitmap)
    lines = []
    for points, text, score in result or []:
        xs, ys = zip(*points)
        box = [min(xs)*sx, min(ys)*sy, max(xs)*sx, max(ys)*sy]
        if float(score) >= .65 and text.strip():
            lines.append(dict(text=text.strip(), confidence=float(score), box=box))
    grids = [read_grid(t, lines) for t in page.find_tables()]
    bitmap.thumbnail((1152, 1600))
    bitmap.save(image, quality=92)
    record = dict(schema=1, source=folder.name, page=page_no,
                  width=page.width, height=page.height, sha256=sha256_file(image),
                  lines=lines, tables=grids)
    write_json_atomic(target, record)
    print(folder.name[:6], page_no, "lines", len(lines), "tables", len(grids), flush=True)
    page.close()


def main():
    import pdfplumber
    parser = argparse.ArgumentParser()
    parser.add_argument("--hash")
    parser.add_argument("--page", type=int)
    args = parser.parse_args()
    if args.hash and not re.fullmatch("[a-f0-9]{64}", args.hash):
        parser.error("Invalid hash")
    for manifest in ROOT.glob("*/manifest.json"):
        folder = manifest.parent
        if args.hash and folder.name != args.hash:
            continue
        source = folder / "original.pdf"
        if sha256_file(source) != folder.name:
            raise ValueError("Original PDF hash mismatch")
        with pdfplumber.open(source) as pdf:
            numbers = [args.page] if args.page else [
                int(p.stem) for p in sorted((folder / "pages").glob("*.json"))
                if not json.loads(p.read_text("utf8"))["text"].strip()]
            for page_no in numbers:
                if not 1 <= page_no <= len(pdf.pages):
                    raise ValueError("Invalid physical page")
                process(pdf, folder, page_no)


if __name__ == "__main__":
    main()


