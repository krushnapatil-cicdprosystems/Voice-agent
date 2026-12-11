"""Create optional private cover thumbnails for indexed local reports."""
from pathlib import Path
import pdfplumber
from ingestion.pipeline import sha256_file

def main():
    for pdf in Path.cwd().glob("*.pdf"):
        folder = Path("ingestion/data") / sha256_file(pdf)
        target = folder / "cover.png"
        if not (folder / "manifest.json").exists() or target.exists():
            continue
        with pdfplumber.open(pdf) as report:
            report.pages[0].to_image(width=180).save(target, format="PNG")
            print("Rendered", pdf.name)

if __name__ == "__main__":
    main()
