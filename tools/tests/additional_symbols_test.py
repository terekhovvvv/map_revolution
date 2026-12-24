"""Регистрация всех PNG из znaki_png в разделе дополнительных обозначений."""
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
SYMBOLS = ROOT / "app/symbols/znaki_png"
MANIFEST = ROOT / "app/js/additional_builtin_symbols.js"
INDEX = ROOT / "app/index.html"


class AdditionalSymbolsTest(unittest.TestCase):
    def test_every_png_is_registered_once_in_numeric_order(self):
        files = sorted(SYMBOLS.glob("*.png"),
                       key=lambda p: tuple(map(int, re.fullmatch(
                           r"znak_(\d+)_str(\d+)\.png", p.name).groups())))
        self.assertEqual(376, len(files))
        self.assertTrue(MANIFEST.is_file(), "Нет манифеста дополнительных знаков")
        text = MANIFEST.read_text(encoding="utf-8")
        sources = re.findall(r"\bsrc:\s*'([^']+)'", text)
        keys = re.findall(r"\bkey:\s*'([^']+)'", text)
        expected = [f"symbols/znaki_png/{p.name}" for p in files]
        self.assertEqual(expected, sources)
        self.assertEqual(len(keys), len(set(keys)))
        self.assertTrue(all(key.startswith("b_extra_znak_") for key in keys))

    def test_additional_section_and_manifest_are_connected(self):
        html = INDEX.read_text(encoding="utf-8")
        self.assertIn('id="additionalBuiltinSymSec"', html)
        self.assertIn('id="additionalBuiltinPalette"', html)
        self.assertIn('src="js/additional_builtin_symbols.js"', html)
        section = html.index('id="additionalBuiltinSymSec"')
        upload = html.index('id="btnAddSymbolsDir"')
        self.assertLess(section, upload)


if __name__ == "__main__":
    unittest.main()
