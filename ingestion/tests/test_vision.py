import unittest
from types import SimpleNamespace
from ingestion.vision import read_grid, canonical


class VisualChecks(unittest.TestCase):
    def test_cell_boundaries_and_missing_cells(self):
        table = SimpleNamespace(rows=[SimpleNamespace(cells=[
            (0, 0, 50, 20), None, (70, 0, 120, 20)])],
            bbox=(0, 0, 120, 20), extract=lambda: [["Alpha", None, "0.1"]])
        lines = [dict(text="Alpha", box=[1, 2, 49, 17], confidence=.99),
                 dict(text="0.1", box=[60, 1, 119, 19], confidence=.99)]
        cells = read_grid(table, lines)["rows"][0]
        self.assertTrue(cells[0]["matched"])
        self.assertIsNone(cells[1])
        self.assertFalse(cells[2]["matched"])

    def test_keep_signs_and_digit_boundaries(self):
        self.assertNotEqual(canonical("1 2"), canonical("12"))
        self.assertNotEqual(canonical("-12"), canonical("12"))
        self.assertNotEqual(canonical("1.2"), canonical("12"))
        self.assertEqual(canonical("Output\nMW"), canonical("Output MW"))
