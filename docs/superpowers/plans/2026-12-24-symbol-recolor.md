# PNG Symbol Recolor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Позволить выделенному встроенному PNG-знаку переключаться между существующими красным и синим вариантами через палитру.

**Architecture:** В `main.js` сопоставляются существующие ключи `<base>` и `<base>_blue`; обработчик палитры меняет только `m.symbol`. Отрисовка и сериализация уже используют этот ключ, поэтому изображения и формат данных менять не требуется.

**Tech Stack:** HTML5 Canvas, JavaScript, Node.js CDP browser test.

**Spec:** `docs/superpowers/specs/2026-12-24-symbol-recolor-design.md`

## Global Constraints

- Не изменять PNG-файлы, форму, размеры, геометрию, положение и поворот знаков.
- Не перекрашивать чёрный знак, пользовательские PNG и знаки без готовой цветной пары.
- Сохранить перекрашивание фигур и карандаша.
- Не использовать субагентов; выполнять план в текущей сессии.

## Review Focus

- Знак без `_blue`-пары не должен исчезать или получать несуществующий ключ.
- Синий знак должен возвращаться к исходному красному ключу без накопления суффиксов.
- Повторный выбор текущего цвета не должен добавлять запись History.
- Отмена и повтор должны восстанавливать существующий ключ, который проходит `MarkerStore.fromJSON`.
- Фигуры и непарные пользовательские знаки должны сохранить прежнее поведение.

---

### Task 1: Переключение парных PNG через палитру

**Files:**
- Modify: `app/js/main.js`
- Modify: `tools/tests/recolor_test.js`

**Interfaces:**
- Consumes: `App.markers.symbolByKey(key)`, `App.markers.byId(id)`, `History.push()`, существующие ключи `<base>` и `<base>_blue`.
- Produces: `symbolVariantKey(symbolKey, color) → string|null` и `symbolVariantColor(symbolKey) → 'red'|'blue'|null` во внутренней области `main.js`.

- [ ] **Step 1: Write the failing test**

Расширить `recolor_test.js`: выделить `b_knp_msbr`, проверить активный красный, нажать синий и проверить `symbol === 'b_knp_msbr_blue'` при неизменных координатах, размере и повороте. Проверить отмену/повтор, отсутствие новой записи History при повторном синем, возврат к красному и неизменность `b_znak_014_str5` и непарного пользовательского знака.

- [ ] **Step 2: Run test to verify it fails**

Run: `node tools/tests/recolor_test.js`
Expected: FAIL: после выбора синего у встроенного знака остаётся `b_knp_msbr`; существующие проверки фигур продолжают проходить.

- [ ] **Step 3: Implement paired-symbol switching**

В `main.js` добавить две функции из Interfaces. Пара существует только если оба ключа зарегистрированы. В `showMarkerPop(m)` для парного `custom` вызвать `syncMarkerColor(symbolVariantColor(m.symbol))`. В обработчике `.mcolor` для `custom` получить целевой ключ и при его изменении выполнить `History.push()`, присвоить `m.symbol` и вызвать `requestRender()`; ветку фигур не менять.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --check app/js/main.js && node --check tools/tests/recolor_test.js && node tools/tests/recolor_test.js`
Expected: все проверки PASS, `ИТОГ: OK`.

- [ ] **Step 5: Run regressions and review**

Run: `python tools/tests/blue_symbols_test.py && python tools/tests/symbol_colors_test.py && git diff --check`
Expected: четыре Python-проверки PASS, `git diff --check` без вывода. Просмотреть diff: изменены только логика палитры и её браузерный тест.

- [ ] **Step 6: Commit**

```bash
git add app/js/main.js tools/tests/recolor_test.js docs/superpowers/plans/2026-12-24-symbol-recolor.md
git commit -m "Переключать цвет установленных PNG-знаков"
```
