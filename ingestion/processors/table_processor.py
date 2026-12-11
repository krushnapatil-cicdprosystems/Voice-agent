"""Loss-minimizing table serialization for search chunks."""


def table_text(rows: list[list[object]]) -> str:
    """Preserve row order and empty cells without guessing units or labels."""
    rendered = []
    for row in rows:
        if not row or not any(cell is not None and str(cell).strip() for cell in row):
            continue
        rendered.append(" | ".join(str(cell).strip() if cell is not None else "" for cell in row))
    return "\n".join(rendered)
