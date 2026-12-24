# Перевод встроенных знаков в SVG — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Перевести 11 встроенных условных знаков на точные векторные SVG и подключить их без изменения внешнего вида и поведения приложения.

**Architecture:** SVG создаются как самостоятельные файлы с простыми фигурами и контурами, явными размерами и `viewBox`. Существующая загрузка через `Image` и отрисовка через `Canvas.drawImage()` сохраняется; меняется только манифест встроенных файлов.

**Tech Stack:** SVG 1.1, HTML5 Canvas, JavaScript, Node.js без внешних зависимостей.

**Spec:** `docs/superpowers/specs/2026-12-24-symbols-svg-design.md`

## Global Constraints

- Не менять существующие PNG, ключи, имена и порядок встроенных знаков.
- Не использовать растровые вставки, фильтры, внешние ресурсы или текст, зависящий от установленных шрифтов.
- Сохранить форму, пропорции, цвета, подписи и прозрачный фон каждого оригинала.
- Перед коммитом выполнять `node --check` для изменённых JS-файлов; коммиты на русском, без `git push`.

## Review Focus

- SVG без явных размеров может получить неверные `naturalWidth/naturalHeight`: статический тест задачи 1 проверяет `width`, `height` и `viewBox`.
- Надписи `08.00` и `07.00` не должны зависеть от шрифтов: тест задачи 2 запрещает `<text>` и проверяет наличие векторных контуров.
- Прозрачность не должна заменяться белым фоном: тест задачи 2 запрещает полноразмерный непрозрачный прямоугольник и растровые данные.
- Неточная векторизация может изменить геометрию: задача 2 включает покадровое визуальное сравнение каждого SVG с PNG при одинаковом размере.
- После смены манифеста часть файлов может не загрузиться: задача 3 проверяет все 11 изображений, палитру, постановку и масштабирование знака в приложении.

---

### Task 1: Контрактный тест SVG-комплекта

**Files:**
- Create: `tools/tests/svg_symbols_test.js`
- Test: `tools/tests/svg_symbols_test.js`

**Interfaces:**
- Consumes: `BUILTIN_SYMBOLS` из `app/js/builtin_symbols.js` и PNG из `app/symbols/znaki_2/`.
- Produces: команда `node tools/tests/svg_symbols_test.js`, проверяющая комплект SVG и соответствие размеров PNG.

- [ ] **Step 1: Написать failing-тест**

Тест загружает `BUILTIN_SYMBOLS`, требует ровно 11 записей с путями `.svg`, проверяет существование каждого SVG, совпадение базового имени с PNG, соотношение `width/height` и `viewBox`, отсутствие `<image>`, `<text>`, `<filter>`, внешних ссылок и непрозрачного полноразмерного фона.

- [ ] **Step 2: Запустить тест и убедиться в ожидаемом сбое**

Run: `node tools/tests/svg_symbols_test.js`
Expected: FAIL, поскольку манифест пока ссылается на PNG, а SVG отсутствуют.

### Task 2: Точная векторная перерисовка 11 знаков

**Files:**
- Create: `app/symbols/znaki_2/znak_011_str5.svg`
- Create: `app/symbols/znaki_2/znak_014_str5.svg`
- Create: `app/symbols/znaki_2/znak_120_str9.svg`
- Create: `app/symbols/znaki_2/znak_121_str9.svg`
- Create: `app/symbols/znaki_2/znak_153_str10.svg`
- Create: `app/symbols/znaki_2/znak_154_str10.svg`
- Create: `app/symbols/znaki_2/znak_186_str12.svg`
- Create: `app/symbols/znaki_2/znak_187_str12.svg`
- Create: `app/symbols/znaki_2/кнп_мсб.svg`
- Create: `app/symbols/znaki_2/кнп_мсбр.svg`
- Create: `app/symbols/znaki_2/кнп_мсд.svg`
- Test: `tools/tests/svg_symbols_test.js`

**Interfaces:**
- Consumes: размеры и внешний вид существующих PNG.
- Produces: 11 автономных SVG; размеры равны текущим PNG: `384×520`, `388×520`, `404×708`, `384×584`, `1480×200`, `484×200`, `748×1168`, `776×1176`, `264×564`, `872×824`, `932×800` соответственно.

- [ ] **Step 1: Перерисовать геометрические знаки**

Создать `011`, `014`, `120`, `121`, `153`, `154`, `кнп_мсб`, `кнп_мсбр`, `кнп_мсд` из линий, многоугольников и кривых. Координаты и толщины подобрать по PNG; цвета взять из непрозрачных внутренних пикселей оригиналов, без изменения дизайна.

- [ ] **Step 2: Перерисовать знаки с дугами и надписями**

Создать `186` и `187`, включая сплошную/пунктирную дуги, стрелки и надписи `08.00`/`07.00`. Надписи выполнить контурами `<path>`, не элементами `<text>`.

- [ ] **Step 3: Проверить структуру SVG**

Run: `node tools/tests/svg_symbols_test.js`
Expected: единственная оставшаяся ошибка — манифест ещё ссылается на PNG; все проверки самих SVG проходят.

- [ ] **Step 4: Визуально сравнить каждый знак с PNG**

Открыть SVG и PNG в одинаковом размере, составить попарный обзор и проверить контуры, цвета, пропорции, штрихи, стрелки и надписи. При расхождении исправить координаты конкретного знака и повторить сравнение.

- [ ] **Step 5: Зафиксировать векторные файлы и тест**

```bash
git add -- app/symbols/znaki_2/*.svg tools/tests/svg_symbols_test.js
git commit -m "Добавить векторные версии встроенных знаков"
```

### Task 3: Подключение SVG и проверка приложения

**Files:**
- Modify: `app/js/builtin_symbols.js`
- Test: `tools/tests/svg_symbols_test.js`

**Interfaces:**
- Consumes: 11 SVG из задачи 2.
- Produces: встроенная библиотека использует SVG при неизменных ключах и именах.

- [ ] **Step 1: Заменить расширения путей в манифесте**

В `app/js/builtin_symbols.js` заменить `.png` на `.svg` только в 11 значениях `src`; остальные строки не менять.

- [ ] **Step 2: Выполнить статические проверки**

Run: `node --check app/js/builtin_symbols.js && node --check tools/tests/svg_symbols_test.js && node tools/tests/svg_symbols_test.js`
Expected: PASS, проверены 11/11 SVG.

- [ ] **Step 3: Проверить работу в браузере**

Запустить приложение, открыть раздел встроенных знаков и убедиться, что все 11 изображений загружены (`complete`, ненулевые `naturalWidth/naturalHeight`). Поставить на карту знак с кривой и надписью, изменить его размер и масштаб карты, проверить чёткость и отсутствие ошибок в консоли. Удалить тестовый знак после проверки.

- [ ] **Step 4: Зафиксировать подключение**

```bash
git add -- app/js/builtin_symbols.js
git commit -m "Подключить SVG во встроенной библиотеке знаков"
```
