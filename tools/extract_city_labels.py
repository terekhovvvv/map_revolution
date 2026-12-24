"""Извлекает отличающиеся городские подписи из старой карты в прозрачный слой.

Запуск из корня репозитория:
    python tools/extract_city_labels.py \
        old_map.png map_clean.png \
        app/img/city_labels.png tools/map_labels_analysis_test.jpg

Старая и чистая карты должны иметь одинаковые размеры и совпадать за пределами
жёлтых подписей. Скрипт проверяет обратимость: чистая карта + полученный слой
должны пиксель в пиксель совпасть со старой картой.
"""

from pathlib import Path
import sys

import numpy as np
from PIL import Image, ImageDraw


def connected_boxes(mask: np.ndarray, min_area: int = 40):
    """Возвращает рамки 8-связных областей через объединение горизонтальных отрезков."""
    parent = []
    runs = []
    previous = []

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def union(a, b):
        a, b = find(a), find(b)
        if a != b:
            parent[b] = a

    for y, row in enumerate(mask):
        changes = np.flatnonzero(np.diff(np.r_[False, row, False].astype(np.int8)))
        current = []
        for start, end in changes.reshape(-1, 2):
            idx = len(parent)
            parent.append(idx)
            runs.append([start, end - 1, y, y, int(end - start)])
            current.append(idx)
        j = 0
        for idx in current:
            start, end = runs[idx][0], runs[idx][1]
            while j < len(previous) and runs[previous[j]][1] < start - 1:
                j += 1
            k = j
            while k < len(previous) and runs[previous[k]][0] <= end + 1:
                union(idx, previous[k])
                k += 1
        previous = current

    grouped = {}
    for idx, box in enumerate(runs):
        root = find(idx)
        if root not in grouped:
            grouped[root] = list(box)
        else:
            dst = grouped[root]
            dst[0] = min(dst[0], box[0])
            dst[1] = max(dst[1], box[1])
            dst[2] = min(dst[2], box[2])
            dst[3] = max(dst[3], box[3])
            dst[4] += box[4]
    boxes = [b for b in grouped.values() if b[4] >= min_area]
    boxes.sort(key=lambda b: (b[2], b[0]))
    return boxes


def main():
    if len(sys.argv) != 5:
        raise SystemExit("Нужны пути: старая карта, чистая карта, слой PNG, превью JPG")
    old_path, clean_path, output_path, preview_path = map(Path, sys.argv[1:])
    old_image = Image.open(old_path).convert("RGBA")
    clean_image = Image.open(clean_path).convert("RGBA")
    if old_image.size != clean_image.size:
        raise SystemExit(f"Размеры не совпадают: {old_image.size} и {clean_image.size}")

    old = np.asarray(old_image)
    clean = np.asarray(clean_image)
    changed = np.any(old != clean, axis=2)
    fraction = float(changed.mean())
    print(f"Размер: {old_image.size[0]}×{old_image.size[1]}")
    print(f"Изменённые пиксели: {int(changed.sum())} ({fraction:.2%})")
    if fraction > 0.20:
        raise SystemExit("Изменено более 20% карты: это не только городские подписи")

    overlay = np.zeros_like(old)
    overlay[changed] = old[changed]
    output_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(overlay, "RGBA").save(output_path, optimize=True)

    restored = clean.copy()
    restored[changed] = old[changed]
    if not np.array_equal(restored, old):
        raise SystemExit("Проверка не пройдена: слой не восстанавливает старую карту")
    print("Проверка: чистая карта + слой = старая карта, точное совпадение")

    boxes = connected_boxes(changed)
    print(f"Областей подписей: {len(boxes)}")
    for i, (x0, x1, y0, y1, area) in enumerate(boxes, 1):
        print(f"{i:02d}: x={x0}..{x1}, y={y0}..{y1}, пикселей={area}")

    width = 900
    height = round(old_image.height * width / old_image.width)
    old_preview = old_image.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
    clean_preview = clean_image.convert("RGB").resize((width, height), Image.Resampling.LANCZOS)
    diff_image = Image.new("RGB", old_image.size, "white")
    diff_image.paste(old_image.convert("RGB"), mask=Image.fromarray(changed.astype(np.uint8) * 255))
    diff_preview = diff_image.resize((width, height), Image.Resampling.LANCZOS)
    sheet = Image.new("RGB", (width * 3, height + 40), "#20251d")
    draw = ImageDraw.Draw(sheet)
    for x, image, title in ((0, old_preview, "СТАРАЯ КАРТА"),
                            (width, clean_preview, "ЧИСТАЯ ПОДЛОЖКА"),
                            (width * 2, diff_preview, "ИЗВЛЕЧЕННЫЙ СЛОЙ")):
        sheet.paste(image, (x, 40))
        draw.text((x + 16, 13), title, fill="white")
    preview_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(preview_path, quality=88, optimize=True)
    print(f"Слой: {output_path}")
    print(f"Превью: {preview_path}")


if __name__ == "__main__":
    main()
