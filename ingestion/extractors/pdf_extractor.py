"""Extract page text and tables without silently dropping failed pages."""
from __future__ import annotations

import re


_FOOTER_LABEL = re.compile(r"(?:[0-9]{1,4}|[IVXLCDM]{1,12})", re.IGNORECASE)


def _footer_lines_from_words(words: list[dict], page_height: float) -> list[str]:
    """Find isolated page labels in the top or bottom margin, never body text."""
    lines: dict[int, list[dict]] = {}
    for word in words:
        top = word.get("top", 0)
        if top <= page_height * 0.12 or top >= page_height * 0.88:
            lines.setdefault(round(word["top"] / 2), []).append(word)
    candidates = []
    for group in lines.values():
        text = " ".join(word["text"] for word in sorted(group, key=lambda item: item["x0"]))
        if _FOOTER_LABEL.fullmatch(text.strip()):
            candidates.append(text.strip())
    return candidates

def _extract_with_pymupdf(path: str) -> list[dict]:
    import pymupdf

    pages = []
    with pymupdf.open(path) as pdf:
        for number, page in enumerate(pdf, start=1):
            blocks = page.get_text("blocks")
            footer_candidates = []
            for block in blocks:
                if block[1] >= page.rect.height * 0.88:
                    line = str(block[4]).strip()
                    if _FOOTER_LABEL.fullmatch(line):
                        footer_candidates.append(line)
            pages.append({
                "physical_page": number,
                "text": page.get_text("text", sort=True),
                "geometry": {"width": page.rect.width, "height": page.rect.height},
                "blocks": [
                    {"bbox": list(block[:4]), "text": block[4], "block_type": block[6] if len(block) > 6 else None}
                    for block in blocks
                ],
                "tables": [],
                "footer_candidates": footer_candidates,
                "extraction_method": "pymupdf",
            })
    return pages


def _extract_with_pdfplumber(path: str) -> list[dict]:
    import pdfplumber

    pages = []
    with pdfplumber.open(path) as pdf:
        for number, page in enumerate(pdf.pages, start=1):
            footer_candidates = _footer_lines_from_words(page.extract_words(), page.height)
            found = page.find_tables()
            tables = [
                {"rows": table.extract(), "bbox": list(table.bbox)}
                for table in found
            ] if found else [
                {"rows": rows, "bbox": None} for rows in (page.extract_tables() or [])
            ]
            pages.append({
                "physical_page": number,
                "text": page.extract_text(layout=False) or "",
                "geometry": {"width": page.width, "height": page.height},
                "blocks": [],
                "tables": tables,
                "footer_candidates": footer_candidates,
                "extraction_method": "pdfplumber_fallback",
            })
    return pages


def extract_pdf(path: str) -> list[dict]:
    try:
        import pymupdf  # noqa: F401
    except ImportError:
        return _extract_with_pdfplumber(path)
    return _extract_with_pymupdf(path)
