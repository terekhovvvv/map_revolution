"""Обновить манифест встроенных знаков из app/symbols/znaki_png."""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "app/symbols/znaki_png"
OUTPUT = ROOT / "app/js/additional_builtin_symbols.js"
PATTERN = re.compile(r"znak_(\d+)_str(\d+)\.png")


def main():
    numbered = []
    for file in SOURCE.glob("*.png"):
        match = PATTERN.fullmatch(file.name)
        if not match:
            raise ValueError(f"Нестандартное имя файла: {file.name}")
        numbered.append((int(match.group(1)), int(match.group(2)), file.name))
    numbered.sort()

    lines = [
        "/** Встроенные дополнительные условные обозначения из symbols/znaki_png. */",
        "/* Файл генерируется командой: python tools/generate_additional_symbols.py */",
        "const ADDITIONAL_BUILTIN_SYMBOLS = [",
    ]
    for number, page, filename in numbered:
        stem = filename[:-4]
        lines.append(
            f"  {{ key: 'b_extra_{stem}', name: 'Знак {number:03d} (стр. {page})', "
            f"src: 'symbols/znaki_png/{filename}' }},"
        )
    lines[-1] = lines[-1].rstrip(",")
    lines.append("];")
    OUTPUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Зарегистрировано знаков: {len(numbered)}")


if __name__ == "__main__":
    main()
