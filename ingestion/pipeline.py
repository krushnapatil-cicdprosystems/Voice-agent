"""Checkpointed, local-first ingestion. No provider/database calls occur here yet."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from ingestion.extractors.pdf_extractor import extract_pdf
from ingestion.processors.chunker import chunk_text
from ingestion.processors.page_mapper import map_page
from ingestion.processors.table_processor import table_text


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def document_uuid(content_hash: str) -> str:
    if len(content_hash) != 64 or any(char not in "0123456789abcdef" for char in content_hash):
        raise ValueError("content_hash must be a lowercase SHA-256 hex digest")
    return str(uuid5(NAMESPACE_URL, f"indianoil-report-sha256:{content_hash}"))


def write_json_atomic(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
        os.replace(tmp_name, path)
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)


def ingest(pdf_path: Path, report_year: str, output_root: Path) -> dict:
    if not pdf_path.is_file() or pdf_path.suffix.lower() != ".pdf":
        raise ValueError("Input must be an existing PDF file")
    if pdf_path.stat().st_size == 0:
        raise ValueError("PDF file is empty")

    content_hash = sha256_file(pdf_path)
    document_id = document_uuid(content_hash)
    document_dir = output_root / content_hash
    original_path = document_dir / "original.pdf"
    if not original_path.exists():
        document_dir.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(pdf_path, original_path)

    manifest_path = document_dir / "manifest.json"
    manifest = {
        "document_id": document_id,
        "content_hash": content_hash,
        "report_year": report_year,
        "original_path": "original.pdf",
        "byte_size": pdf_path.stat().st_size,
        "status": "extracting",
        "pages_total": None,
        "pages_processed": 0,
        "failed_pages": [],
        "pages_requiring_visual_review": [],
        "started_at": datetime.now(timezone.utc).isoformat(),
    }
    write_json_atomic(manifest_path, manifest)

    try:
        extracted = extract_pdf(str(original_path))
    except Exception as error:
        manifest.update(status="failed", errors=[f"{type(error).__name__}: {error}"])
        write_json_atomic(manifest_path, manifest)
        raise

    manifest["pages_total"] = len(extracted)
    manifest["extraction_method"] = extracted[0]["extraction_method"] if extracted else "unknown"
    section = None
    all_chunks = []
    for source_page in extracted:
        physical = source_page["physical_page"]
        text = source_page["text"]
        mapped = map_page(
            physical, text, source_page["geometry"].get("height"),
            footer_candidates=source_page.get("footer_candidates", []),
        )
        page = {
            **source_page,
            **mapped,
            "text_status": "extracted" if text.strip() else "empty",
            "section_title": section,
        }
        if text.strip():
            for line in text.splitlines():
                candidate = line.strip()
                if 4 <= len(candidate) <= 120 and candidate.isupper() and any(char.isalpha() for char in candidate):
                    section = candidate
                    page["section_title"] = section
                    break
        if not text.strip():
            manifest["pages_requiring_visual_review"].append(physical)
        page["chunks"] = [
            {"content": chunk, "content_type": "text", "metadata": {
                "document_id": document_id, "report_year": report_year,
                "physical_page": physical, "printed_page": mapped["printed_page"],
                "section_title": page["section_title"],
                "extraction_method": source_page["extraction_method"],
                "validation_status": "unverified_extraction",
            }} for chunk in chunk_text(text)
        ]
        for table_index, table in enumerate(source_page.get("tables", []), start=1):
            rows = table.get("rows", []) if isinstance(table, dict) else table
            for chunk_index, chunk in enumerate(chunk_text(table_text(rows)), start=1):
                page["chunks"].append({"content": chunk, "content_type": "table", "metadata": {
                    "document_id": document_id, "report_year": report_year,
                    "physical_page": physical, "printed_page": mapped["printed_page"],
                    "section_title": page["section_title"], "table_index": table_index,
                    "table_chunk_index": chunk_index,
                    "bounding_box": table.get("bbox") if isinstance(table, dict) else None,
                    "extraction_method": source_page["extraction_method"],
                    "validation_status": "unverified_extraction",
                }})
        all_chunks.extend(page["chunks"])
        write_json_atomic(document_dir / "pages" / f"{physical:05d}.json", page)
        manifest["pages_processed"] += 1
        write_json_atomic(manifest_path, manifest)

    manifest["chunk_count"] = len(all_chunks)
    manifest["completed_at"] = datetime.now(timezone.utc).isoformat()
    manifest["status"] = "partial_success" if manifest["pages_requiring_visual_review"] else "chunking"
    manifest["next_steps"] = ["selective OCR and visual review", "embedding", "database persistence", "coverage validation"]
    write_json_atomic(document_dir / "chunks.json", {"chunks": all_chunks})
    write_json_atomic(manifest_path, manifest)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract an annual-report PDF into checkpointed page JSON")
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--year", required=True, help="Report-year label as provided by the operator")
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "data")
    args = parser.parse_args()
    result = ingest(args.pdf, args.year, args.output)
    print(json.dumps(result, indent=2))
    if result["status"] == "failed":
        raise SystemExit(1)


if __name__ == "__main__":
    main()
