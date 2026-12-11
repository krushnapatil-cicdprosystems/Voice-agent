import hashlib
import tempfile
import unittest
from pathlib import Path
from uuid import UUID

from ingestion.pipeline import sha256_file
from ingestion.processors.chunker import chunk_text
from ingestion.processors.page_mapper import detect_printed_page, map_page
from ingestion.processors.table_processor import table_text
from ingestion.extractors.pdf_extractor import _footer_lines_from_words


class IngestionUtilityTests(unittest.TestCase):
    def test_hash_is_sha256_of_exact_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "input.pdf"
            path.write_bytes(b"synthetic test bytes")
            self.assertEqual(sha256_file(path), hashlib.sha256(b"synthetic test bytes").hexdigest())

    def test_document_identifier_is_a_stable_uuid_from_content_hash(self):
        from ingestion.pipeline import document_uuid
        first = document_uuid("a" * 64)
        self.assertEqual(first, document_uuid("a" * 64))
        self.assertIsInstance(UUID(first), UUID)

    def test_page_mapping_is_one_based_and_unknown_is_null(self):
        self.assertEqual(map_page(4, "Report content"), {"physical_page": 4, "printed_page": None})
        with self.assertRaises(ValueError):
            map_page(0, "")

    def test_printed_page_label_requires_unambiguous_footer(self):
        self.assertEqual(detect_printed_page("Heading\nBody text\n\n42"), "42")
        self.assertEqual(detect_printed_page("Body ends with 04", footer_candidates=["054"]), "054")
        self.assertIsNone(detect_printed_page("Body ends with 04", footer_candidates=[]))
        self.assertIsNone(detect_printed_page("Heading 42\nBody text"))
        self.assertIsNone(detect_printed_page("Body\n42\n\n43"))

    def test_geometry_footer_mapper_ignores_numbers_above_footer_band(self):
        words = [
            {"text": "04", "top": 700, "x0": 10},
            {"text": "54", "top": 760, "x0": 10},
        ]
        self.assertEqual(_footer_lines_from_words(words, page_height=800), ["54"])
        self.assertEqual(_footer_lines_from_words([{"text": "054", "top": 45, "x0": 43}], 800), ["054"])

    def test_chunker_preserves_content_and_overlap(self):
        text = "one two three four five six seven eight nine ten"
        chunks = chunk_text(text, target_chars=22, overlap_chars=6)
        self.assertGreater(len(chunks), 1)
        stitched = chunks[0]
        for chunk in chunks[1:]:
            overlap = max((n for n in range(min(len(stitched), len(chunk)) + 1)
                           if stitched.endswith(chunk[:n])), default=0)
            stitched += chunk[overlap:]
        self.assertEqual(stitched, text)
        self.assertTrue(any(set(a.split()) & set(b.split()) for a, b in zip(chunks, chunks[1:])))

    def test_chunker_rejects_invalid_limits_and_empty_text(self):
        self.assertEqual(chunk_text("  \n "), [])
        with self.assertRaises(ValueError):
            chunk_text("x", target_chars=10, overlap_chars=10)

    def test_table_text_preserves_cell_order_and_blanks(self):
        self.assertEqual(table_text([["Metric", "2024"], ["Revenue", None], [None, None]]),
                         "Metric | 2024\nRevenue | ")


if __name__ == "__main__":
    unittest.main()
