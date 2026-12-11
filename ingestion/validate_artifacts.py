"""Validate coverage and provenance in locally extracted report artifacts."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from uuid import UUID

from ingestion.pipeline import document_uuid, write_json_atomic


def rebind_legacy_ids(root: Path) -> int:
    """Align earlier local checkpoints with the UUID database primary key."""
    changed = 0
    for manifest_path in root.glob("*/manifest.json"):
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        document_id = document_uuid(manifest["content_hash"])
        manifest["document_id"] = document_id
        write_json_atomic(manifest_path, manifest)
        report_dir = manifest_path.parent
        for page_path in (report_dir / "pages").glob("*.json"):
            page = json.loads(page_path.read_text(encoding="utf-8"))
            for chunk in page.get("chunks", []):
                chunk.setdefault("metadata", {})["document_id"] = document_id
            write_json_atomic(page_path, page)
        chunks_path = report_dir / "chunks.json"
        combined = json.loads(chunks_path.read_text(encoding="utf-8"))
        for chunk in combined.get("chunks", []):
            chunk.setdefault("metadata", {})["document_id"] = document_id
        write_json_atomic(chunks_path, combined)
        changed += 1
    return changed


def validate(root: Path) -> dict:
    manifests = sorted(root.glob("*/manifest.json"))
    errors: list[str] = []
    summaries = []
    total_pages = total_chunks = total_visual = total_printed_labels = 0
    for manifest_path in manifests:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        report_dir = manifest_path.parent
        try:
            UUID(manifest["document_id"])
        except (ValueError, KeyError):
            errors.append(f"{manifest_path}: document_id is not a UUID")
        if manifest.get("pages_processed") != manifest.get("pages_total"):
            errors.append(f"{manifest_path}: page coverage is incomplete")
        pages_dir = report_dir / "pages"
        page_files = sorted(pages_dir.glob("*.json"))
        expected_count = manifest.get("pages_total") or 0
        if len(page_files) != expected_count:
            errors.append(f"{manifest_path}: found {len(page_files)} page files; expected {expected_count}")
        chunk_count = 0
        printed_labels = 0
        visual_pages = set(manifest.get("pages_requiring_visual_review", []))
        for expected_page, page_path in enumerate(page_files, start=1):
            page = json.loads(page_path.read_text(encoding="utf-8"))
            if page.get("physical_page") != expected_page:
                errors.append(f"{page_path}: physical page is out of order")
            if page.get("printed_page") is not None and not str(page["printed_page"]).strip():
                errors.append(f"{page_path}: empty printed page label must be null")
            printed_labels += page.get("printed_page") is not None
            if page.get("text_status") == "empty" and expected_page not in visual_pages:
                errors.append(f"{page_path}: empty page is not flagged for visual review")
            for chunk in page.get("chunks", []):
                metadata = chunk.get("metadata", {})
                chunk_count += 1
                if metadata.get("document_id") != manifest.get("document_id"):
                    errors.append(f"{page_path}: chunk has mismatched document_id")
                if metadata.get("physical_page") != expected_page:
                    errors.append(f"{page_path}: chunk has mismatched physical page")
                if chunk.get("content_type") not in {"text", "table"}:
                    errors.append(f"{page_path}: unsupported content type")
        combined = json.loads((report_dir / "chunks.json").read_text(encoding="utf-8"))
        if chunk_count != manifest.get("chunk_count") or len(combined.get("chunks", [])) != chunk_count:
            errors.append(f"{manifest_path}: chunk count does not match page/chunk artifacts")
        summaries.append({
            "report_year": manifest.get("report_year"), "document_id": manifest.get("document_id"),
            "pages": expected_count, "chunks": chunk_count, "visual_review_pages": len(visual_pages),
            "printed_label_candidates": printed_labels,
            "status": manifest.get("status"),
        })
        total_pages += expected_count
        total_chunks += chunk_count
        total_visual += len(visual_pages)
        total_printed_labels += printed_labels
    if not manifests:
        errors.append(f"No report manifests found under {root}")
    return {"reports": summaries, "total_pages": total_pages, "total_chunks": total_chunks,
            "printed_label_candidates": total_printed_labels,
            "visual_review_pages": total_visual, "errors": errors, "valid": not errors}


def main() -> None:
    parser = argparse.ArgumentParser(description="Check completeness and provenance of local ingestion artifacts")
    parser.add_argument("--root", type=Path, default=Path(__file__).parent / "data")
    parser.add_argument("--rebind-legacy-ids", action="store_true", help="Rewrite earlier local checkpoints to stable UUID document IDs")
    args = parser.parse_args()
    if args.rebind_legacy_ids:
        print(f"Rebound {rebind_legacy_ids(args.root)} report document IDs.")
    result = validate(args.root)
    print(json.dumps(result, indent=2))
    if not result["valid"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
