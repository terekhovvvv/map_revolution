"""Единые цвета знаков и отсутствие нейтрального ореола на цветных контурах."""
from pathlib import Path
import unittest

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SYMBOLS = ROOT / "app/symbols/znaki_2"


class SymbolColorsTest(unittest.TestCase):
    def test_uniform_red_and_blue_without_white_fringe(self):
        red_files = [p for p in sorted(SYMBOLS.glob("*.png"))
                     if not p.stem.endswith("_blue") and p.name != "znak_014_str5.png"]
        self.assertEqual(10, len(red_files))
        self.assertFalse((SYMBOLS / "znak_014_str5_blue.png").exists())
        for red in red_files:
            blue = red.with_name(f"{red.stem}_blue.png")
            for file, color in ((red, (255, 0, 0)), (blue, (0, 0, 255))):
                with self.subTest(symbol=file.name):
                    with Image.open(file) as im:
                        self.assertEqual("RGBA", im.mode)
                        a = np.array(im)
                    visible = a[:, :, 3] > 0
                    rgb = a[:, :, :3]
                    expected = np.array(color, dtype=np.uint8)
                    # У 186/187 нижние 15% — чёрные надписи с серым антиалиасингом.
                    if file.stem.startswith(("znak_186_str12", "znak_187_str12")):
                        visible[int(a.shape[0] * 0.85):, :] = False
                    np.testing.assert_array_equal(rgb[visible], np.broadcast_to(expected, (visible.sum(), 3)))

    def test_time_labels_are_removed_from_all_four_variants(self):
        for stem in ("znak_186_str12", "znak_187_str12"):
            for suffix in ("", "_blue"):
                file = SYMBOLS / f"{stem}{suffix}.png"
                with self.subTest(symbol=file.name):
                    with Image.open(file) as im:
                        a = np.array(im.convert("RGBA"))
                    label_area = a[int(a.shape[0] * 0.85):, :, :]
                    self.assertEqual(0, int(label_area[:, :, 3].max()))


if __name__ == "__main__":
    unittest.main()
