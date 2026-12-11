"""Conservative printed-page detection; physical PDF page is always explicit."""
import re

_ROMAN = r"[IVXLCDM]{1,12}"
_LABEL_PATTERNS = (
    re.compile(r"(?im)^\s*(?:page\s+)?([0-9]{1,4})\s*$"),
    re.compile(rf"(?im)^\s*({_ROMAN})\s*$"),
)


def detect_printed_page(
    text: str,
    page_height: float | None = None,
    footer_fraction: float = 0.18,
    footer_candidates: list[str] | None = None,
) -> str | None:
    """Find an isolated numeric/Roman footer label; return None when ambiguous.

    pdfplumber word coordinates are used when available. Text-only fallback checks
    only the final lines and never infers a fixed physical-to-printed offset.
    """
    lines = [line.strip() for line in (footer_candidates if footer_candidates is not None else text.splitlines()) if line.strip()]
    candidates: list[str] = []
    for line in lines[-8:]:
        if len(line) > 8:
            continue
        for pattern in _LABEL_PATTERNS:
            match = pattern.fullmatch(line)
            if match:
                candidates.append(match.group(1))
                break
    unique = list(dict.fromkeys(candidates))
    return unique[0] if len(unique) == 1 else None


def map_page(
    physical_page: int,
    text: str,
    page_height: float | None = None,
    footer_candidates: list[str] | None = None,
) -> dict:
    if physical_page < 1:
        raise ValueError("physical_page is one-based and must be positive")
    return {
        "physical_page": physical_page,
        "printed_page": detect_printed_page(text, page_height, footer_candidates=footer_candidates),
    }
