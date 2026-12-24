"""Проверка синих PNG-копий: размеры, геометрия и альфа-канал идентичны оригиналам."""
from pathlib import Path
import re
import unittest

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SYMBOLS = ROOT / "app/symbols/znaki_2"
MANIFEST = ROOT / "app/js/builtin_symbols.js"
SOURCES = [p for p in sorted(SYMBOLS.glob("*.png")) if not p.stem.endswith("_blue")]


class BlueSymbolsTest(unittest.TestCase):
    def test_ten_exact_blue_copies_are_registered(self):
        manifest = MANIFEST.read_text(encoding="utf-8")
        red_sources = [p for p in SOURCES if p.name != "znak_014_str5.png"]
        self.assertEqual(10, len(red_sources))
        for source in red_sources:
            with self.subTest(symbol=source.name):
                blue = source.with_name(f"{source.stem}_blue.png")
                self.assertIn(f"symbols/znaki_2/{blue.name}", manifest)
                self.assertTrue(blue.is_file(), f"Нет файла {blue.name}")
                with Image.open(source) as a, Image.open(blue) as b:
                    self.assertEqual(a.size, b.size)
                    self.assertEqual("RGBA", b.mode)
                    original = np.array(a.convert("RGBA"))
                    actual = np.array(b)
                expected = original[:, :, [2, 1, 0, 3]]
                np.testing.assert_array_equal(actual, expected)
                np.testing.assert_array_equal(actual[:, :, 3], original[:, :, 3])


if __name__ == "__main__":
    unittest.main()
