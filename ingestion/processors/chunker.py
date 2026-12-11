"""Small structure-aware text chunker. Values are retrieval defaults, not facts."""
import re


def chunk_text(text: str, *, target_chars: int = 3000, overlap_chars: int = 450) -> list[str]:
    if target_chars < 1 or overlap_chars < 0 or overlap_chars >= target_chars:
        raise ValueError("require target_chars > overlap_chars >= 0")
    cleaned = re.sub(r"\s+", " ", text).strip()
    if not cleaned:
        return []
    chunks, start = [], 0
    while start < len(cleaned):
        end = min(start + target_chars, len(cleaned))
        if end < len(cleaned):
            boundary = cleaned.rfind(" ", start + target_chars // 2, end)
            if boundary > start:
                end = boundary
        chunks.append(cleaned[start:end].strip())
        if end == len(cleaned):
            break
        start = max(start + 1, end - overlap_chars)
    return chunks
