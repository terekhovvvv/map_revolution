# -*- coding: utf-8 -*-
"""Иконка БЕРЕСТА: сложенная топографическая карта с горизонталями,
рекой и красным маркером-«булавкой». Генерирует emblem.png (240x280)
и emblem.ico для exe-лаунчера. Запускать из корня проекта."""
import math
from PIL import Image, ImageDraw

S = 4                      # суперсэмплинг для гладкости
W, H = 240, 280

PAPER = (238, 228, 203, 255)   # «бумага» карты
PAPER2 = (224, 211, 181, 255)  # затенённая панель сгиба
CONTOUR = (176, 122, 62, 255)  # горизонтали
FOREST = (154, 178, 116, 255)  # лесной массив
RIVER = (91, 148, 196, 255)    # река
GRID = (120, 120, 110, 160)    # километровая сетка
RED = (196, 40, 44, 255)       # маркер
DARK = (58, 50, 40, 255)       # обводка

img = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

def sc(pts):
    return [(x * S, y * S) for x, y in pts]

# ── сложенная карта: три панели (зигзаг сгиба) ──
# внешний контур
outline = [(22, 46), (86, 30), (150, 46), (218, 30),
           (218, 214), (150, 230), (86, 214), (22, 230)]
folds = [(86, 30), (86, 214)], [(150, 46), (150, 230)]

# маска карты (обрежем содержимое по контуру)
mask = Image.new("L", (W * S, H * S), 0)
ImageDraw.Draw(mask).polygon(sc(outline), fill=255)

body = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
b = ImageDraw.Draw(body)
# панели: крайние чуть темнее — читается сгиб
panels = [
    [(22, 46), (86, 30), (86, 214), (22, 230)],
    [(86, 30), (150, 46), (150, 230), (86, 214)],
    [(150, 46), (218, 30), (218, 214), (150, 230)],
]
for i, p in enumerate(panels):
    b.polygon(sc(p), fill=PAPER if i == 1 else PAPER2)

# километровая сетка (тонкая, серая)
for x in range(40, 220, 24):
    b.line(sc([(x, 20), (x, 240)]), fill=GRID, width=S)
for y in range(44, 232, 24):
    b.line(sc([(16, y), (224, y)]), fill=GRID, width=S)

# лесной массив (зелёное пятно)
forest = [(40, 150), (60, 132), (88, 140), (100, 168), (82, 192), (50, 186)]
b.polygon(sc(forest), fill=FOREST)

# горизонтали — концентрические дуги вокруг «высоты» в правой панели
cx, cy = 186, 120
for k, rr in enumerate((52, 40, 29, 19)):
    bbox = sc([(cx - rr, cy - rr), (cx + rr, cy + rr)])
    b.ellipse(bbox, outline=CONTOUR, width=2 * S)
# отметка высоты
b.ellipse(sc([(cx - 2, cy - 2), (cx + 2, cy + 2)]), fill=CONTOUR)

# вторая гряда горизонталей — левый край
for rr in (34, 24, 15):
    bbox = sc([(30 - rr, 78 - rr), (30 + rr, 78 + rr)])
    b.ellipse(bbox, outline=CONTOUR, width=2 * S)

# река — извилистая линия через все панели
river = []
for t in range(0, 101):
    x = 24 + (216 - 24) * t / 100
    y = 168 + 26 * math.sin(t / 100 * math.pi * 1.9 + 0.4)
    river.append((x * S, y * S))
b.line(river, fill=RIVER, width=5 * S, joint="curve")

# обрезать содержимое по контуру карты
body.putalpha(mask)
img.alpha_composite(body)

# ── обводка контура и линии сгибов ──
d.line(sc(outline + [outline[0]]), fill=DARK, width=4 * S, joint="curve")
for (fx0, fy0), (fx1, fy1) in folds:
    d.line(sc([(fx0, fy0), (fx1, fy1)]), fill=DARK, width=3 * S)

# ── маркер-«булавка» на карте ──
px, py, pr = 120, 108, 26          # центр и радиус головы
tip_y = py + 74                    # острие
head = [(px, py)]
d.polygon(sc([(px - pr * 0.78, py + pr * 0.55), (tip := px, tip_y),
              (px + pr * 0.78, py + pr * 0.55)]), fill=RED)
d.ellipse(sc([(px - pr, py - pr), (px + pr, py + pr)]), fill=RED)
# белый зрачок
zr = 9
d.ellipse(sc([(px - zr, py - zr), (px + zr, py + zr)]), fill=(250, 246, 236, 255))
# тонкая обводка маркера
d.ellipse(sc([(px - pr, py - pr), (px + pr, py + pr)]), outline=DARK, width=2 * S)
d.line(sc([(px - pr * 0.78, py + pr * 0.55), (px, tip_y)]), fill=DARK, width=2 * S)
d.line(sc([(px + pr * 0.78, py + pr * 0.55), (px, tip_y)]), fill=DARK, width=2 * S)

# тень острия на карте (мягкое пятно под кончиком маркера)
sh = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
ImageDraw.Draw(sh).ellipse(sc([(px - 10, tip_y + 6), (px + 10, tip_y + 12)]),
                           fill=(0, 0, 0, 45))
sh.putalpha(Image.composite(sh.getchannel("A"), Image.new("L", sh.size, 0), mask))
img.alpha_composite(sh)

img = img.resize((W, H), Image.LANCZOS)
img.save("app/img/emblem.png")
img.save("tools/emblem.ico", sizes=[(16, 16), (32, 32), (48, 48), (256, 256)])
print("emblem.png сохранён:", img.size, "| emblem.ico обновлён")
