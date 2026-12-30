/**
 * ═══════════════════════════════════════════════════════════════
 * main.js — сборка приложения: загрузка карты, цикл отрисовки,
 * события мыши/клавиатуры, режимы инструментов, поиск, статусбар,
 * импорт/экспорт обстановки.
 *
 * Режимы работы (App.mode):
 *   'pan'        — обзор (панорамирование ЛКМ/СКМ, зум колесом)
 *   'ruler'      — измерение расстояний ломаной
 *   'marker'     — установка условных знаков (знак можно сразу тянуть ЛКМ)
 *   'eraser'     — ластик (удаление объектов кликом)
 * ═══════════════════════════════════════════════════════════════
 */

'use strict';

/* ─────────── Глобальное состояние приложения ─────────── */
const App = {
  canvas: null, ctx: null,
  vp: null,          // Viewport
  cal: null,         // Calibration
  ruler: null,       // Ruler
  markers: null,     // MarkerStore

  bitmap: null,      // ImageBitmap | HTMLCanvasElement чистой карты
  cityLabelsBitmap: null, // прозрачный слой жёлтых названий городов
  imgW: 0, imgH: 0,
  imageKey: 'demo',  // ключ текущей карты (встроенная / фолбэк-демо)

  mode: 'pan',
  mouse: { sx: 0, sy: 0, inside: false },

  selectedMarker: null,        // id маркера/фигуры, открытого в поповере
  uiScale: 1,                  // автомасштаб панелей интерфейса (см. applyUiScale)
  dragObj: null,               // {id, lastGrid, moved} — объект, который тащим мышью
  markerType: null,            // 'text'|'custom'|null — что ставится кликом (null — ЛКМ двигает карту)
  markerColor: 'red',
  shapeType: null,             // 'line'|'rect'|'ellipse'|'triangle'|'arrow'|'pencil' или null
  symbolKey: null,             // ключ выбранного пользовательского знака (при markerType='custom')
  symbolSize: 500,             // размер нового своего знака, м (ширина на местности)
  drawingShape: null,          // {shape,X1,Y1,X2,Y2} — фигура в процессе протяжки
  rotating: null,              // {id,cx,cy,startAngle,objRot,pre,moved} — жест вращения
  resizing: null,              // {id,handle,orig,pre,moved} — жест растягивания рамки фигуры
  labelDrag: null,             // {id,grabDX,grabDY,pre,moved} — перетаскивание подписи объекта
  labelResize: null,           // {id,origScale,cx,cy,startDist,pre,moved} — размер подписи за уголок
  eraserBox: null,             // {x0,y0,x1,y1} — рамка множественного выделения ластика (экран)
  _histArmed: { label: true, rot: true }, // одна запись в истории на сеанс правки

  // Страницы (вкладки как в draw.io): у каждой своя обстановка
  pages: [{ id: 1, name: 'Карта', kind: 'map', startedOn: sheetDate() }], // kind: 'map' | 'blank'
  activePageId: 1,
  pageContent: {},             // pageId -> сериализованная обстановка неактивных страниц
  _nextPageId: 2,

  highlight: null,             // {kind:'square'|'point', X, Y, until} | {kind:'points', pts:[{X,Y}], until}
  showGrid: false,             // поверх скана: расчётная сетка для визуальной проверки
  showText: true,              // подписи элементов: под знаками/фигурами и текстовые метки
  showBaseText: true,          // подпись карты: шапка листа («Рабочая карта…»)
  showObjects: true,           // пользовательские знаки, фигуры и текстовые метки
  showCityLabels: true         // жёлтые названия городов поверх чистой подложки
};

/* ─────────── Утилиты ─────────── */

const $ = id => document.getElementById(id);
const pad2 = n => String(n).padStart(2, '0');

/** Скрытые пользовательские объекты нельзя выбрать, изменить или стереть кликом. */
function hitVisibleMarker(sx, sy, skipLocked = false) {
  return App.showObjects ? App.markers.hitTest(sx, sy, skipLocked) : null;
}

let toastTimer = null;
function toast(msg, ms = 2800) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

/**
 * Формат координаты сетки: 35.45 → "35 450" (квадрат + метры внутри).
 * mps — метров в квадрате.
 */
function fmtCoord(v, mps) {
  let km = Math.floor(v);
  let m = Math.round((v - km) * mps);
  if (m >= mps) { km += 1; m -= mps; }          // округление на границе квадрата
  return `${pad2(km)} ${String(m).padStart(3, '0')}`;
}

/** Номер квадрата: (35.45, 14.2) → "35-14". */
function fmtSquare(X, Y) {
  return `${pad2(Math.floor(X))}-${pad2(Math.floor(Y))}`;
}

/* ── «Улитка»: деление квадрата на 9 секторов ──
   Нумерация по часовой спирали от северо-западного угла, центр — 9:
        1 2 3      (северная строка, запад → восток)
        8 9 4
        7 6 5      (южная строка)
   Координата точки: «квадрат-сектор», напр. 41-01-6. */
const SNAIL = [[1, 2, 3], [8, 9, 4], [7, 6, 5]];

/** Сектор «улитки» (1–9) для точки сетки (gX, gY). */
function snailSector(gX, gY) {
  const u = gY - Math.floor(gY);      // доля квадрата запад→восток
  const v = gX - Math.floor(gX);      // доля квадрата юг→север
  const col = Math.min(2, Math.floor(u * 3));
  const row = Math.min(2, Math.floor((1 - v) * 3));
  return SNAIL[row][col];
}

/** Границы сектора S квадрата (X, Y) в координатах сетки + центр сектора. */
function snailSectorBounds(X, Y, S) {
  let row = 1, col = 1;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      if (SNAIL[r][c] === S) { row = r; col = c; }
  const x0 = X + (2 - row) / 3, x1 = x0 + 1 / 3;
  const y0 = Y + col / 3, y1 = y0 + 1 / 3;
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/** Квадрат с сектором «улитки», слитно: (41.4, 27.2) → "41276". */
function fmtSquareSnail(X, Y) {
  return `${pad2(Math.floor(X))}${pad2(Math.floor(Y))}${snailSector(X, Y)}`;
}

/** Курсоры над ручками рамки фигуры по id ручки. */
const RESIZE_CURSORS = {
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  p1: 'move', p2: 'move'
};

/* ─────────── Цикл отрисовки ─────────── */

let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; render(); });
}

function sheetDate(now = new Date()) {
  return now.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function sheetStart(page) {
  return /^\d{2}\.\d{2}\.\d{4}$/.test(page.startedOn) ? page.startedOn : sheetDate();
}

function drawSheetDates(ctx, endDate) {
  const store = App.markers;
  const start = store.base.markers.find(m => m.id === 4);
  const end = store.base.markers.find(m => m.id === 5);
  if (!start || !end) return;
  const a = store.screenPos(start), b = store.screenPos(end);
  const ma = store.textMetrics(start), mb = store.textMetrics(end);
  // Общая колонка справа от обеих подписей, без сдвига самих подписей.
  const size = Math.min(mb.fontPx, Math.abs(b.y - a.y));
  const x = Math.max(a.x + ma.w / 2, b.x + mb.w / 2) + size * 0.4;
  ctx.save();
  ctx.fillStyle = MARKER_COLORS[start.color];
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = MarkerStore._fontCss(start, size);
  ctx.fillText(activePage().startedOn, x, a.y);
  if (endDate) ctx.fillText(endDate, x, b.y);
  ctx.restore();
}

function render(endDate = '') {
  const { ctx, vp, cal } = App;
  App.updatePointers?.();
  const dpr = vp.dpr;

  // Фон «рабочего стола» — прозрачный: сквозь канву виден
  // тёмно-зелёный градиент с сеткой из CSS (body background)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, vp.w, vp.h);

  // ── Подложка: скан карты на страницах 'map', «бумага» на 'blank'.
  //    Карта: рисуем ТОЛЬКО видимый фрагмент исходного битмапа.
  //    drawImage с source-rect — аппаратно ускоряется и не трогает
  //    невидимые мегапиксели, что критично для PNG ~15000×15000.
  if (App.bitmap && activePage().kind === 'blank') {
    drawBlankSheet(ctx);
  } else if (App.bitmap) {
    const tl = vp.screenToImage(0, 0);
    const br = vp.screenToImage(vp.w, vp.h);
    const sx = Math.max(0, Math.min(App.imgW, tl.x));
    const sy = Math.max(0, Math.min(App.imgH, tl.y));
    const ex = Math.max(0, Math.min(App.imgW, br.x));
    const ey = Math.max(0, Math.min(App.imgH, br.y));
    if (ex > sx && ey > sy) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.setTransform(vp.scale * dpr, 0, 0, vp.scale * dpr, vp.tx * dpr, vp.ty * dpr);
      // источник и приёмник совпадают в пиксельных координатах — масштаб делает трансформ
      ctx.drawImage(App.bitmap, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
      // Городские подписи — отдельный растровый слой в тех же координатах карты.
      // Виден только на страницах с картой и не затрагивает чистую подложку.
      if (App.showCityLabels && App.cityLabelsBitmap &&
          App.cityLabelsBitmap.width === App.imgW && App.cityLabelsBitmap.height === App.imgH) {
        ctx.drawImage(App.cityLabelsBitmap, sx, sy, ex - sx, ey - sy,
          sx, sy, ex - sx, ey - sy);
      }
    }
  }

  // ── Оверлеи в экранных координатах (постоянная толщина линий) ──
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (cal.isReady) {
    drawGridOverlay(ctx);
    // Базовая подложка — под обстановкой; на «чистых листах» не нужна
    if (activePage().kind !== 'blank') {
      App.markers.render(ctx, null, { showText: App.showBaseText, base: true });
      if (App.showBaseText) drawSheetDates(ctx, endDate);
    }
    drawHighlight(ctx);
    const hover = rulerHoverGrid();
    App.ruler.render(ctx, hover);
    if (App.showObjects)
      App.markers.render(ctx, App.selectedMarker, { showText: App.showText });
    drawShapePreview(ctx);
    drawEraserCursor(ctx);
    drawEraserBox(ctx);
    drawRulerTooltip(ctx, hover);
  }
}

/** «Резиновое» превью фигуры во время протяжки мышью. */
function drawShapePreview(ctx) {
  const ds = App.drawingShape;
  if (!ds) return;
  if (ds.shape === 'pencil') {
    // превью ломаной «от руки»
    if (ds.pts.length > 1)
      MarkerStore._drawPencil(ctx, ds.pts.map(g => {
        const p = App.cal.gridToPixel(g.X, g.Y);
        return App.vp.imageToScreen(p.x, p.y);
      }), MARKER_COLORS[App.markerColor] || '#e5484d', { preview: true });
    return;
  }
  const [p1, p2] = App.markers.shapeScreenPts(ds);
  MarkerStore.drawShape(ctx, ds.shape, p1, p2,
    MARKER_COLORS[App.markerColor] || '#e5484d', { preview: true });
}

/**
 * Расчётная сетка поверх скана (кнопка «▦ Сетка»):
 * рисует вычисленные линии и номера квадратов полупрозрачным цветом,
 * чтобы визуально сверить привязку с линиями и подписями на карте.
 */
function drawGridOverlay(ctx) {
  if (!App.showGrid) return;
  const { vp, cal } = App;
  const b = cal.bounds;
  ctx.save();
  drawSnailOverlay(ctx);          // «улитка» — под основными линиями сетки
  ctx.strokeStyle = 'rgba(255, 70, 90, 0.55)';
  ctx.lineWidth = 1;
  ctx.font = 'bold 11px "Segoe UI", sans-serif';

  // Вертикальные линии (целые Y): полилиния через узлы — сетка может
  // быть изогнута правками, поэтому сэмплируем каждые 0,25 квадрата.
  ctx.textAlign = 'center';
  for (let Y = Math.ceil(b.minY); Y <= Math.floor(b.maxY); Y++) {
    ctx.beginPath();
    for (let X = b.minX; X <= b.maxX + 1e-9; X += 0.25) {
      const p = cal.gridToPixel(Math.min(X, b.maxX), Y);
      const s = vp.imageToScreen(p.x, p.y);
      X === b.minX ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
    }
    ctx.stroke();
    // подпись номера у северного (верхнего) конца линии
    const n = cal.gridToPixel(b.maxX, Y);
    const sn = vp.imageToScreen(n.x, n.y);
    if (sn.y > -20 && sn.y < vp.h + 20) {
      ctx.fillStyle = 'rgba(22,26,15,0.85)';
      ctx.fillRect(sn.x - 10, sn.y - 15, 20, 13);
      ctx.fillStyle = '#ff5a6e';
      ctx.fillText(pad2(Y), sn.x, sn.y - 4);
    }
  }

  // Горизонтальные линии (целые X) + подписи номеров у западного конца
  ctx.textAlign = 'left';
  for (let X = Math.ceil(b.minX); X <= Math.floor(b.maxX); X++) {
    ctx.beginPath();
    for (let Y = b.minY; Y <= b.maxY + 1e-9; Y += 0.25) {
      const p = cal.gridToPixel(X, Math.min(Y, b.maxY));
      const s = vp.imageToScreen(p.x, p.y);
      Y === b.minY ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
    }
    ctx.stroke();
    const w = cal.gridToPixel(X, b.minY);   // западный (левый) конец линии
    const sw = vp.imageToScreen(w.x, w.y);
    if (sw.x > -30 && sw.x < vp.w + 30 && sw.y > -10 && sw.y < vp.h + 20) {
      ctx.fillStyle = 'rgba(22,26,15,0.85)';
      ctx.fillRect(sw.x - 24, sw.y - 10, 20, 13);
      ctx.fillStyle = '#ff5a6e';
      ctx.fillText(pad2(X), sw.x - 22, sw.y + 1);
    }
  }
  ctx.restore();
}

/**
 * «Улитка» поверх сетки: каждый квадрат делится на 3×3 сектора
 * со спиральной нумерацией (см. SNAIL). Рисуется только в режиме «▦ Сетка».
 * На мелком масштабе пропускается (иначе каша), на среднем — только
 * линии третей, на крупном — ещё и номера секторов.
 */
function drawSnailOverlay(ctx) {
  const { vp, cal } = App;
  const b = cal.bounds;

  // Экранный размер квадрата (по стороне центрального квадрата сетки)
  const cX = (b.minX + b.maxX) / 2, cY = (b.minY + b.maxY) / 2;
  const pa = cal.gridToPixel(cX, cY), pb = cal.gridToPixel(cX + 1, cY + 1);
  const sa = vp.imageToScreen(pa.x, pa.y), sb = vp.imageToScreen(pb.x, pb.y);
  const sqSize = Math.hypot(sb.x - sa.x, sb.y - sa.y) / Math.SQRT2;
  if (sqSize < 42) return;                    // слишком мелко — только километровая сетка
  const drawNums = sqSize >= 95;

  ctx.save();
  ctx.strokeStyle = 'rgba(139, 0, 0, 0.6)';   // тёмно-красные линии третей
  ctx.lineWidth = 1;
  ctx.font = 'bold 10px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(139, 0, 0, 0.95)';    // тёмно-красные номера секторов

  const toScr = (X, Y) => {
    const p = cal.gridToPixel(X, Y);
    return vp.imageToScreen(p.x, p.y);
  };

  for (let X = Math.ceil(b.minX); X < b.maxX; X++) {
    for (let Y = Math.ceil(b.minY); Y < b.maxY; Y++) {
      // отсечь квадраты вне экрана (по диагонали с запасом)
      const c00 = toScr(X, Y), c11 = toScr(X + 1, Y + 1);
      if (Math.max(c00.x, c11.x) < -60 || Math.min(c00.x, c11.x) > vp.w + 60 ||
          Math.max(c00.y, c11.y) < -60 || Math.min(c00.y, c11.y) > vp.h + 60) continue;

      // линии третей: две «вертикальные» (по Y) и две «горизонтальные» (по X)
      for (const k of [1, 2]) {
        let a = toScr(X, Y + k / 3), e = toScr(X + 1, Y + k / 3);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke();
        a = toScr(X + k / 3, Y); e = toScr(X + k / 3, Y + 1);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke();
      }

      if (drawNums) {
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 3; col++) {
            const s = toScr(X + (2 - row) / 3 + 1 / 6, Y + col / 3 + 1 / 6);
            ctx.fillText(String(SNAIL[row][col]), s.x, s.y + 3);
          }
        }
      }
    }
  }
  ctx.restore();
}

/** Подсветка найденного квадрата / точки (несколько секунд). */
function drawHighlight(ctx) {
  const h = App.highlight;
  if (!h) return;
  if (performance.now() > h.until) { App.highlight = null; return; }
  const toScr = (X, Y) => {
    const p = App.cal.gridToPixel(X, Y);
    return App.vp.imageToScreen(p.x, p.y);
  };
  if (h.kind === 'snail') {
    // подсветка сектора «улитки» (девятая части квадрата)
    const sb = snailSectorBounds(h.X, h.Y, h.S);
    const c = [toScr(sb.x0, sb.y0), toScr(sb.x0, sb.y1), toScr(sb.x1, sb.y1), toScr(sb.x1, sb.y0)];
    ctx.beginPath();
    c.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 208, 80, 0.3)';
    ctx.fill();
    ctx.strokeStyle = '#ffd050'; ctx.lineWidth = 2.5;
    ctx.stroke();
  } else if (h.kind === 'square') {
    const c = [toScr(h.X, h.Y), toScr(h.X, h.Y + 1), toScr(h.X + 1, h.Y + 1), toScr(h.X + 1, h.Y)];
    ctx.beginPath();
    c.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 208, 80, 0.28)';
    ctx.fill();
    ctx.strokeStyle = '#ffd050'; ctx.lineWidth = 2.5;
    ctx.stroke();
  } else if (h.kind === 'points') {
    // Несколько одноимённых точек разом: кольцо + пронумерованный значок.
    // Номера совпадают с нумерацией в выпадающем списке результатов.
    h.pts.forEach((pt, i) => {
      const s = toScr(pt.X, pt.Y);
      ctx.strokeStyle = '#ffd050'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(s.x, s.y, 15, 0, Math.PI * 2); ctx.stroke();
      // значок с номером (правый верхний угол кольца)
      ctx.beginPath(); ctx.arc(s.x + 15, s.y - 15, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#161a0f'; ctx.fill();
      ctx.strokeStyle = '#ffd050'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.fillStyle = '#ffd050';
      ctx.font = 'bold 11px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(i + 1), s.x + 15, s.y - 11);
    });
  } else {
    const s = toScr(h.X, h.Y);
    ctx.strokeStyle = '#ffd050'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(s.x, s.y, 16, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - 26, s.y); ctx.lineTo(s.x - 8, s.y);
    ctx.moveTo(s.x + 8, s.y);  ctx.lineTo(s.x + 26, s.y);
    ctx.moveTo(s.x, s.y - 26); ctx.lineTo(s.x, s.y - 8);
    ctx.moveTo(s.x, s.y + 8);  ctx.lineTo(s.x, s.y + 26);
    ctx.stroke();
  }
}

/** «Резиновый» конец линейки: координаты сетки под курсором (или null). */
function rulerHoverGrid() {
  if (App.mode !== 'ruler' || !App.mouse.inside || !App.cal.isReady) return null;
  const img = App.vp.screenToImage(App.mouse.sx, App.mouse.sy);
  if (img.x < 0 || img.y < 0 || img.x > App.imgW || img.y > App.imgH) return null;
  return App.cal.pixelToGrid(img.x, img.y);
}

/** Подсказка у курсора в режиме линейки: длина текущего сегмента + азимут. */
function drawRulerTooltip(ctx, hover) {
  if (!hover || App.ruler.points.length === 0 || App.ruler.finished) return;
  const last = App.ruler.points[App.ruler.points.length - 1];
  const seg = Ruler.segMeters(last, hover, App.cal.metersPerSquare);
  const az = Ruler.segAzimuth(last, hover);
  const text = `${Ruler.fmtMeters(seg)} · ${az.toFixed(1)}°`;
  const x = App.mouse.sx + 18, y = App.mouse.sy + 22;
  ctx.font = '12px "Segoe UI", sans-serif';
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = 'rgba(22,26,15,0.9)';
  ctx.beginPath(); ctx.roundRect(x, y, w, 20, 5); ctx.fill();
  ctx.fillStyle = '#e8d48a'; ctx.textAlign = 'left';
  ctx.fillText(text, x + 6, y + 14);
}

/* ─────────── Статусбар ─────────── */

function updateStatus() {
  const { vp, cal, mouse } = App;

  if (!mouse.inside) {
    $('stCoords').textContent = 'X: — — —  |  Y: — — —';
    $('stSquare').textContent = 'Квадрат: —';
    return;
  }
  const img = vp.screenToImage(mouse.sx, mouse.sy);
  if (img.x < 0 || img.y < 0 || img.x > App.imgW || img.y > App.imgH) {
    $('stCoords').textContent = 'Вне карты';
    $('stSquare').textContent = 'Квадрат: —';
    return;
  }
  if (!cal.isReady) {
    $('stCoords').textContent = `px: ${Math.round(img.x)}, ${Math.round(img.y)}`;
    $('stSquare').textContent = 'Квадрат: —';
    return;
  }
  const g = cal.pixelToGrid(img.x, img.y);
  if (!cal.insideGrid(g.X, g.Y)) {
    $('stCoords').textContent = 'Вне сетки';
    $('stSquare').textContent = 'Квадрат: —';
    return;
  }
  const mps = cal.metersPerSquare;
  $('stCoords').textContent = `X: ${fmtCoord(g.X, mps)}  |  Y: ${fmtCoord(g.Y, mps)}`;
  $('stSquare').textContent = `Квадрат: ${fmtSquareSnail(g.X, g.Y)}`;
}

/* ─────────── История действий (отмена / повтор) ───────────
   Снапшоты обстановки (знаки + фигуры + замеры линейки) в JSON.
   Палитра своих знаков в снапшот не входит — она глобальная
   и содержит тяжёлые dataUrl. В рамках сессии, до 50 шагов. */
const History = {
  undoStack: [], redoStack: [], cap: 50,

  snapshot() {
    return JSON.stringify({
      markers: App.markers.toJSON(),
      shapes: App.markers.toJSONShapes(),
      measurements: App.ruler.toJSON(),
      rulerPoints: App.ruler.points.map(p => ({ X: p.X, Y: p.Y })),
      rulerFinished: App.ruler.finished
    });
  },

  /** Вызвать ПЕРЕД изменением обстановки (или передать снапшот, снятый раньше). */
  push(preSnapshot) {
    this.undoStack.push(preSnapshot ?? this.snapshot());
    if (this.undoStack.length > this.cap) this.undoStack.shift();
    this.redoStack.length = 0;
    this.updateButtons();
  },

  _restore(snap) {
    const data = JSON.parse(snap);
    App.markers.fromJSON(data.markers || []);
    App.markers.shapes = [];
    App.markers.fromJSONShapes(data.shapes || []);
    App.ruler.points = (data.rulerPoints || [])
      .filter(p => Number.isFinite(p.X) && Number.isFinite(p.Y))
      .map(p => ({ X: p.X, Y: p.Y }));
    App.ruler.finished = !!data.rulerFinished;
    App.ruler.fromJSON(data.measurements || []);
    hideMarkerPop();
    requestRender();
  },

  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.snapshot());
    this._restore(this.undoStack.pop());
    this.updateButtons();
  },

  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.snapshot());
    this._restore(this.redoStack.pop());
    this.updateButtons();
  },

  updateButtons() {
    $('btnUndo').disabled = !this.undoStack.length;
    $('btnRedo').disabled = !this.redoStack.length;
  }
};

/* ─────────── Страницы (вкладки как в draw.io) ───────────
   У каждой страницы своя обстановка: знаки, фигуры, замеры линейки.
   Вид страницы: 'map' — поверх скана карты, 'blank' — чистый лист
   («бумага» с тонкой сеткой). Калибровка ОБЩАЯ для всех страниц,
   поэтому координаты и расстояния на чистом листе остаются
   осмысленными (та же сетка, 1 квадрат = 1000 м).
   Палитра своих знаков глобальная и в обстановку страниц не входит. */

function activePage() {
  return App.pages.find(p => p.id === App.activePageId) || App.pages[0];
}

/** Сериализованная обстановка текущего состояния (объект, не строка). */
function pageSnapshot() {
  return {
    markers: App.markers.toJSON(),
    shapes: App.markers.toJSONShapes(),
    measurements: App.ruler.toJSON(),
    rulerPoints: App.ruler.points.map(p => ({ X: p.X, Y: p.Y })),
    rulerFinished: App.ruler.finished
  };
}

/** Сохранить обстановку активной страницы в pageContent. */
function saveActivePage() {
  const p = activePage();
  if (p) App.pageContent[p.id] = pageSnapshot();
}

/** Загрузить обстановку страницы в редактор и сделать её активной. */
function loadPage(page) {
  App.activePageId = page.id;
  const c = App.pageContent[page.id] || {};
  App.markers.fromJSON(c.markers || []);
  App.markers.shapes = [];
  App.markers.fromJSONShapes(c.shapes || []);
  App.ruler.points = (c.rulerPoints || [])
    .filter(p => Number.isFinite(p.X) && Number.isFinite(p.Y))
    .map(p => ({ X: p.X, Y: p.Y }));
  App.ruler.finished = !!c.rulerFinished;
  App.ruler.fromJSON(c.measurements || []);
  App.highlight = null;
  hideMarkerPop();
  // История undo/redo ведётся по страницам: при переключении сбрасываем
  History.undoStack.length = 0;
  History.redoStack.length = 0;
  History.updateButtons();
  requestRender();
}

function switchPage(id) {
  if (id === App.activePageId) return;
  const page = App.pages.find(p => p.id === id);
  if (!page) return;
  saveActivePage();
  loadPage(page);
  renderPageTabs();
}

function addPage(kind) {
  const name = prompt(
    kind === 'map' ? 'Название новой страницы с картой:' : 'Название чистого листа:',
    kind === 'map' ? `Карта ${App.pages.length + 1}` : `Лист ${App.pages.length + 1}`);
  if (name === null) return;                       // отмена
  saveActivePage();
  const page = {
    id: App._nextPageId++,
    name: name.trim() || (kind === 'map' ? 'Карта' : 'Лист'),
    kind, startedOn: sheetDate()
  };
  App.pages.push(page);
  App.pageContent[page.id] = { markers: [], shapes: [], measurements: [], rulerPoints: [], rulerFinished: false };
  loadPage(page);
  renderPageTabs();
  toast(`Страница «${page.name}» создана`);
}

function deletePage(id) {
  if (App.pages.length <= 1) { toast('Последнюю страницу удалить нельзя'); return; }
  const idx = App.pages.findIndex(p => p.id === id);
  if (idx < 0) return;
  const page = App.pages[idx];
  if (!confirm(`Удалить страницу «${page.name}» со всей её обстановкой?`)) return;
  if (App.activePageId === id) {
    App.pages.splice(idx, 1);
    delete App.pageContent[id];
    App.activePageId = null;
    loadPage(App.pages[Math.max(0, idx - 1)]);
  } else {
    saveActivePage();                  // активную не тронули — просто перестраховка
    App.pages.splice(idx, 1);
    delete App.pageContent[id];
  }
  renderPageTabs();
  toast(`Страница «${page.name}» удалена`);
}

/** Перерисовать полосу вкладок страниц. */
function renderPageTabs() {
  const box = $('pageTabs');
  box.innerHTML = '';
  for (const p of App.pages) {
    const tab = document.createElement('div');
    tab.className = 'ptab' + (p.id === App.activePageId ? ' active' : '');
    tab.title = App.markers.shared ? p.name : `${p.name}\nКлик — переключить · двойной клик — переименовать`;
    const icon = document.createElement('span');
    icon.textContent = p.kind === 'map' ? '🗺 ' : '▢ ';
    const label = document.createElement('span');
    label.textContent = p.name;
    tab.appendChild(icon);
    tab.appendChild(label);
    if (!App.markers.shared && App.pages.length > 1) {
      const x = document.createElement('button');
      x.className = 'ptab-x';
      x.textContent = '×';
      x.title = 'Удалить страницу';
      x.addEventListener('click', e => { e.stopPropagation(); deletePage(p.id); });
      tab.appendChild(x);
    }
    tab.addEventListener('click', () => switchPage(p.id));
    if (!App.markers.shared) tab.addEventListener('dblclick', () => {
      const name = prompt('Новое название страницы:', p.name);
      if (name !== null && name.trim()) { p.name = name.trim(); renderPageTabs(); }
    });
    box.appendChild(tab);
  }
  if (App.markers.shared) return;
  const add = document.createElement('button');
  add.className = 'ptab-add';
  add.textContent = '+';
  add.title = 'Добавить страницу';
  add.addEventListener('click', e => {
    e.stopPropagation();
    $('pageAddMenu').classList.toggle('hidden');
  });
  box.appendChild(add);
}

function bindPagesUI() {
  $('btnAddPageMap').addEventListener('click', () => {
    $('pageAddMenu').classList.add('hidden');
    addPage('map');
  });
  $('btnAddPageBlank').addEventListener('click', () => {
    $('pageAddMenu').classList.add('hidden');
    addPage('blank');
  });
  document.addEventListener('click', e => {
    const menu = $('pageAddMenu');
    if (!menu.classList.contains('hidden') &&
        !menu.contains(e.target) && !e.target.closest('.ptab-add'))
      menu.classList.add('hidden');
  });
}

/**
 * Собрать объект экспорта (формат v2): все страницы + палитра своих
 * знаков. Обстановка активной страницы дублируется на верхнем уровне
 * (markers/shapes/measurements), чтобы файл открывался старыми версиями.
 */
function exportPayload() {
  saveActivePage();
  return {
    app: 'beresta', version: 2,
    savedAt: new Date().toISOString(),
    metersPerSquare: App.cal.metersPerSquare,
    markers: App.markers.toJSON(),
    shapes: App.markers.toJSONShapes(),
    measurements: App.ruler.toJSON(),
    pages: App.pages.map(p => ({
      id: p.id, name: p.name, kind: p.kind, startedOn: p.startedOn,
      content: App.pageContent[p.id] ||
        { markers: [], shapes: [], measurements: [], rulerPoints: [], rulerFinished: false }
    })),
    symbols: App.markers.symbolsToJSON()
  };
}

/**
 * Импорт обстановки из разобранного JSON-объекта.
 * Формат v2 (есть массив pages) — пересобирает все страницы целиком;
 * старый одностраничный формат — заменяет обстановку активной страницы.
 */
function importPayload(data) {
  const arr = Array.isArray(data) ? data : data.markers;
  if (!Array.isArray(arr)) throw new Error('в файле нет массива markers');
  // палитра своих знаков грузится ДО маркеров — они ссылаются на её ключи;
  // если в файле палитры нет (старый формат) — текущую не трогаем
  if (!Array.isArray(data) && Array.isArray(data.symbols)) {
    App.markers.symbolsFromJSON(data.symbols);
    buildSymbolPalette();
  }
  if (!Array.isArray(data) && Array.isArray(data.pages) && data.pages.length) {
    // Формат v2: top-level markers/shapes/measurements — лишь дубль
    // активной страницы для старых версий, поэтому их не читаем.
    App.pages = data.pages.map(p => ({
      id: Number.isFinite(p.id) ? p.id : 0,
      name: String(p.name || 'Страница'),
      startedOn: sheetStart(p),
      kind: p.kind === 'blank' ? 'blank' : 'map'
    }));
    App.pageContent = {};
    for (const p of data.pages)
      App.pageContent[Number.isFinite(p.id) ? p.id : 0] = p.content || {};
    App._nextPageId = Math.max(...App.pages.map(p => p.id)) + 1;
    App.activePageId = null;
    loadPage(App.pages[0]);        // также сбрасывает историю undo/redo
    renderPageTabs();
    toast(`Импортировано страниц: ${App.pages.length}`);
    return;
  }
  // Старый одностраничный формат
  History.push();
  App.markers.clear();
  App.ruler.clear();
  App.ruler.clearSaved();
  App.markers.fromJSON(arr);
  if (!Array.isArray(data) && Array.isArray(data.shapes))
    App.markers.fromJSONShapes(data.shapes);
  if (!Array.isArray(data) && Array.isArray(data.measurements))
    App.ruler.fromJSON(data.measurements);
  hideMarkerPop();
  requestRender();
  toast(`Импортировано: знаков ${App.markers.markers.length}, фигур ${App.markers.shapes.length}`);
}

/**
 * «Бумага» чистого листа: светлый лист в границах карты + тонкая
 * координатная сетка (та же калибровка, что и у карты — расстояния
 * и координаты на листе остаются осмысленными).
 */
function drawBlankSheet(ctx) {
  const { vp, cal } = App;
  const tl = vp.imageToScreen(0, 0);
  const br = vp.imageToScreen(App.imgW, App.imgH);
  ctx.save();
  // тень и сам лист
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(tl.x + 6, tl.y + 6, br.x - tl.x, br.y - tl.y);
  ctx.fillStyle = '#f7f4ea';
  ctx.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  ctx.strokeStyle = 'rgba(60,60,60,0.6)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
  // тонкая километровая сетка — полилинии через узлы, как в drawGridOverlay
  if (cal.isReady) {
    const b = cal.bounds;
    ctx.strokeStyle = 'rgba(70,100,160,0.30)';
    ctx.lineWidth = 1;
    for (let Y = Math.ceil(b.minY); Y <= Math.floor(b.maxY); Y++) {
      ctx.beginPath();
      for (let X = b.minX; X <= b.maxX + 1e-9; X += 0.25) {
        const p = cal.gridToPixel(Math.min(X, b.maxX), Y);
        const s = vp.imageToScreen(p.x, p.y);
        X === b.minX ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
      }
      ctx.stroke();
    }
    for (let X = Math.ceil(b.minX); X <= Math.floor(b.maxX); X++) {
      ctx.beginPath();
      for (let Y = b.minY; Y <= b.maxY + 1e-9; Y += 0.25) {
        const p = cal.gridToPixel(X, Math.min(Y, b.maxY));
        const s = vp.imageToScreen(p.x, p.y);
        Y === b.minY ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

/* ─────────── Режимы ─────────── */

function setMode(mode) {
  App.mode = mode;
  App.drawingShape = null; // незавершённая протяжка отменяется при смене режима
  $('btnPointer').classList.toggle('active', mode === 'pointer');
  $('btnPointer').setAttribute('aria-pressed', String(mode === 'pointer'));
  App.canvas.classList.toggle('pointing', mode === 'pointer');
  $('btnPan').classList.toggle('active', mode === 'pan');
  $('btnRuler').classList.toggle('active', mode === 'ruler');
  $('btnMarker').classList.toggle('active', mode === 'marker');
  $('btnEraser').classList.toggle('active', mode === 'eraser');
  App.canvas.classList.toggle('crosshair', ['ruler', 'marker', 'eraser'].includes(mode));
  $('markerPanel').classList.toggle('hidden', mode !== 'marker');
  hideMarkerPop();
  requestRender();
}

/* ─────────── События мыши / клавиатуры ─────────── */

let drag = null; // {button, startX, startY, lastX, lastY, moved}

/**
 * Попытка начать жест с подписью выбранного объекта (по приоритету):
 * золотой уголок у правого нижнего угла рамки — размер подписи;
 * сама рамка (±4 px) — перетаскивание подписи.
 * Возвращает true, если жест начат (событие потреблено).
 */
function tryLabelGesture(sel, e) {
  if (!sel || sel.locked || !sel.label || !App.showText) return false;
  const lb = App.markers.labelBox(sel);
  if (!lb) return false;
  const hx = lb.x + lb.w, hy = lb.y + lb.h; // уголок размера
  if (Math.hypot(e.clientX - hx, e.clientY - hy) <= 8) {
    App.labelResize = {
      id: sel.id, origScale: sel.labelScale || 1,
      cx: lb.cx, cy: lb.cy,
      startDist: Math.max(8, Math.hypot(e.clientX - lb.cx, e.clientY - lb.cy)),
      pre: History.snapshot(), moved: false
    };
    App.canvas.setPointerCapture(e.pointerId);
    return true;
  }
  if (e.clientX >= lb.x - 4 && e.clientX <= lb.x + lb.w + 4 &&
      e.clientY >= lb.y - 4 && e.clientY <= lb.y + lb.h + 4) {
    // Захват: разница курсор↔якорь подписи в координатах сетки, чтобы
    // подпись шла строго за курсором даже на искажённых участках сетки
    const i0 = App.vp.screenToImage(e.clientX, e.clientY);
    const g0 = App.cal.pixelToGrid(i0.x, i0.y);
    const lp = App.markers.labelPos(sel);
    const il = App.vp.screenToImage(lp.x, lp.y);
    const gl = App.cal.pixelToGrid(il.x, il.y);
    App.labelDrag = {
      id: sel.id, grabDX: g0.X - gl.X, grabDY: g0.Y - gl.Y,
      pre: History.snapshot(), moved: false
    };
    App.canvas.setPointerCapture(e.pointerId);
    return true;
  }
  return false;
}

function bindEvents() {
  const cv = App.canvas;

  // Зум колесиком относительно курсора
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = Math.pow(1.0015, -e.deltaY);
    App.vp.zoomAt(e.clientX, e.clientY, factor);
    updateStatus();
    requestRender();
  }, { passive: false });

  cv.addEventListener('mousedown', e => {
    hideSearchResults();
    hideLockPop(); // мини-замок гаснет при любой работе ЛКМ/СКМ по канве
    // Выбранный объект редактируется из ЛЮБОГО режима (кроме линейки
    // и ластика): ручка поворота, углы размера, перетаскивание.
    // Двойной клик открывает карточку → объект сразу «живой».
    if (e.button === 0 && App.selectedMarker !== null && App.cal.isReady &&
        App.mode !== 'ruler' && App.mode !== 'eraser') {
      const sel = App.markers.byId(App.selectedMarker);
      if (sel && !sel.locked) {
        const h = App.markers.rotationHandle(sel);
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) <= 13) {
          App.rotating = {
            id: sel.id, cx: h.cx, cy: h.cy,
            startAngle: Math.atan2(e.clientY - h.cy, e.clientX - h.cx),
            objRot: sel.rot || 0, pre: History.snapshot(), moved: false
          };
          cv.setPointerCapture(e.pointerId);
          return;
        }
        const rh = App.markers.resizeHandles(sel)
          .find(hh => Math.hypot(e.clientX - hh.x, e.clientY - hh.y) <= 8);
        if (rh) {
          App.resizing = {
            id: sel.id, handle: rh.id, pre: History.snapshot(), moved: false,
            orig: sel.shape === 'pencil'
              ? { pts: sel.pts.map(p => ({ ...p })) }
              : sel.shape
                ? { X1: sel.X1, Y1: sel.Y1, X2: sel.X2, Y2: sel.Y2 }
                : { size: sel.size } // знак (PNG): масштабируем size
          };
          cv.setPointerCapture(e.pointerId);
          return;
        }
        // Подпись объекта: уголок размера / перетаскивание рамки
        if (tryLabelGesture(sel, e)) return;
        // Сам объект под курсором — перетаскивание (клик без сдвига
        // просто перечитает карточку в mouseup)
        const hit = hitVisibleMarker(e.clientX, e.clientY, true);
        if (hit && hit.id === sel.id) {
          App.dragObj = { id: sel.id, lastGrid: null, moved: false, pre: History.snapshot() };
          cv.setPointerCapture(e.pointerId);
          return;
        }
      }
    }
    // Панорамирование: ЛКМ в режиме обзора или СКМ в любом режиме
    if (e.button === 1 || (e.button === 0 && (App.mode === 'pan' || App.mode === 'pointer'))) {
      drag = { startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
      cv.classList.add('dragging');
      cv.setPointerCapture(e.pointerId);
    } else if (e.button === 0 && App.mode === 'eraser') {
      // Ластик: начало рамки выделения (микроклик без сдвига = удаление одного объекта)
      App.eraserBox = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
      cv.setPointerCapture(e.pointerId);
    } else if (e.button === 0 && App.mode === 'marker' && App.cal.isReady) {
      if (!App.showObjects && (App.markerType || App.shapeType)) {
        toast('Сначала включите отображение знаков и элементов в меню «Подписи»');
        return;
      }
      // Ручка вращения выбранного объекта — приоритет над остальным
      // (у зафиксированного замком объекта rotationHandle() = null)
      if (App.selectedMarker !== null) {
        const sel = App.markers.byId(App.selectedMarker);
        const h = sel && App.markers.rotationHandle(sel);
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) <= 13) {
          App.rotating = {
            id: sel.id, cx: h.cx, cy: h.cy,
            startAngle: Math.atan2(e.clientY - h.cy, e.clientX - h.cx),
            objRot: sel.rot || 0, pre: History.snapshot(), moved: false
          };
          cv.setPointerCapture(e.pointerId);
          return;
        }
        // Ручки размера по рамке выбранной фигуры — растягивание/сжатие
        const rh = sel && App.markers.resizeHandles(sel)
          .find(hh => Math.hypot(e.clientX - hh.x, e.clientY - hh.y) <= 8);
        if (rh) {
          App.resizing = {
            id: sel.id, handle: rh.id, pre: History.snapshot(), moved: false,
            orig: sel.shape === 'pencil'
              ? { pts: sel.pts.map(p => ({ ...p })) }
              : sel.shape
                ? { X1: sel.X1, Y1: sel.Y1, X2: sel.X2, Y2: sel.Y2 }
                : { size: sel.size } // знак (PNG): масштабируем size
          };
          cv.setPointerCapture(e.pointerId);
          return;
        }
        // Подпись выбранного объекта: уголок размера / перетаскивание
        if (sel && tryLabelGesture(sel, e)) return;
      }
      // Сначала — захват существующего знака/фигуры для перетаскивания:
      // короткий клик (без сдвига) откроет карточку, сдвиг — переместит объект.
      // Зафиксированные замком объекты пропускаем: клик «проходит насквозь»,
      // чтобы можно было рисовать фигуру внутри фигуры
      const hit = hitVisibleMarker(e.clientX, e.clientY, true);
      if (hit) {
        App.dragObj = { id: hit.id, lastGrid: null, moved: false, pre: History.snapshot() };
        hideMarkerPop();
        cv.setPointerCapture(e.pointerId);
      } else if (App.shapeType) {
        // Начало протяжки фигуры
        const img = App.vp.screenToImage(e.clientX, e.clientY);
        if (img.x < 0 || img.y < 0 || img.x > App.imgW || img.y > App.imgH) return;
        const g = App.cal.pixelToGrid(img.x, img.y);
        if (App.shapeType === 'pencil') {
          // карандаш: ломаная от руки, точки добавляются в mousemove
          App.drawingShape = { shape: 'pencil', pts: [g], lastX: e.clientX, lastY: e.clientY };
        } else {
          App.drawingShape = { shape: App.shapeType, X1: g.X, Y1: g.Y, X2: g.X, Y2: g.Y };
        }
        cv.setPointerCapture(e.pointerId);
      } else if (!App.markerType) {
        // В палитре ничего не выбрано — ЛКМ двигает карту (как в режиме обзора)
        drag = { startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
        cv.classList.add('dragging');
        cv.setPointerCapture(e.pointerId);
      }
    }
  });

  const onMouseMove = e => {
    App.mouse = { sx: e.clientX, sy: e.clientY, inside: true };

    if (drag) {
      const dx = e.clientX - drag.lastX, dy = e.clientY - drag.lastY;
      if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 4) drag.moved = true;
      App.vp.panBy(dx, dy);
      drag.lastX = e.clientX; drag.lastY = e.clientY;
    } else if (App.drawingShape) {
      // Протяжка фигуры: обновляем второй угол рамки
      const img = App.vp.screenToImage(e.clientX, e.clientY);
      const g = App.cal.pixelToGrid(img.x, img.y);
      if (App.drawingShape.shape === 'pencil') {
        // карандаш: новая точка каждые ~3 экранных px
        if (Math.hypot(e.clientX - App.drawingShape.lastX,
                       e.clientY - App.drawingShape.lastY) >= 3) {
          App.drawingShape.pts.push(g);
          App.drawingShape.lastX = e.clientX;
          App.drawingShape.lastY = e.clientY;
        }
      } else {
        App.drawingShape.X2 = g.X;
        App.drawingShape.Y2 = g.Y;
      }
    } else if (App.eraserBox) {
      // Ластик-рамка: доводим второй угол до курсора
      App.eraserBox.x1 = e.clientX;
      App.eraserBox.y1 = e.clientY;
    } else if (App.resizing) {
      // Растягивание фигуры за ручку рамки: курсор → локальная
      // (неповёрнутая) система фигуры → координаты сетки
      const rz = App.resizing;
      const s = App.markers.byId(rz.id);
      if (s) {
        const c = App.markers.rotCenter(s);
        let px = e.clientX, py = e.clientY;
        if (s.rot) {
          const q = MarkerStore._rotPt(px, py, c.x, c.y, -s.rot);
          px = q.x; py = q.y;
        }
        const img = App.vp.screenToImage(px, py);
        const g = App.cal.pixelToGrid(img.x, img.y);
        App.markers.resizeShape(s, rz.handle, g, rz.orig);
        rz.moved = true;
      }
    } else if (App.rotating) {
      // Вращение объекта за ручку: угол курсора относительно центра
      const r = App.rotating;
      const m = App.markers.byId(r.id);
      if (m) {
        const a = Math.atan2(e.clientY - r.cy, e.clientX - r.cx);
        m.rot = r.objRot + (a - r.startAngle);
        r.moved = true;
        if (App.selectedMarker === r.id)
          $('mpRotInput').value = String(((Math.round(m.rot * 180 / Math.PI) % 360) + 360) % 360);
      }
    } else if (App.labelResize) {
      // Размер подписи: тянем золотой уголок её рамки (дистанция до центра)
      const lr = App.labelResize;
      const m = App.markers.byId(lr.id);
      if (m) {
        const d = Math.max(8, Math.hypot(e.clientX - lr.cx, e.clientY - lr.cy));
        m.labelScale = Math.min(6, Math.max(0.3, lr.origScale * d / lr.startDist));
        lr.moved = true;
      }
    } else if (App.labelDrag) {
      // Перетаскивание подписи: положение хранится как смещение
      // относительно якоря объекта (в квадратах сетки) — подпись
      // привязана к объекту и едет вместе с ним при его перемещении
      const ld = App.labelDrag;
      const m = App.markers.byId(ld.id);
      if (m) {
        const img = App.vp.screenToImage(e.clientX, e.clientY);
        const g = App.cal.pixelToGrid(img.x, img.y);
        const a = App.markers.gridAnchor(m);
        const nX = g.X - ld.grabDX - a.X, nY = g.Y - ld.grabDY - a.Y;
        if (nX !== m.labelGX || nY !== m.labelGY) {
          m.labelGX = nX; m.labelGY = nY;
          ld.moved = true;
        }
      }
    } else if (App.dragObj) {
      // Перетаскивание знака/фигуры зажатой ЛКМ: экран → пиксели → сетка
      const m = App.markers.byId(App.dragObj.id);
      if (m) {
        const img = App.vp.screenToImage(e.clientX, e.clientY);
        const g = App.cal.pixelToGrid(img.x, img.y);
        if (App.dragObj.lastGrid) {
          const dX = g.X - App.dragObj.lastGrid.X, dY = g.Y - App.dragObj.lastGrid.Y;
          if (dX !== 0 || dY !== 0) {
            if (m.shape) { // фигуру двигаем на дельту курсора (оба угла разом)
              if (m.shape === 'pencil')
                for (const p of m.pts) { p.X += dX; p.Y += dY; }
              else { m.X1 += dX; m.Y1 += dY; m.X2 += dX; m.Y2 += dY; }
            } else {
              m.X += dX; m.Y += dY;
            }
            App.dragObj.moved = true;
          }
        }
        App.dragObj.lastGrid = g;
      }
    }

    // Курсор над ручками выбранной фигуры (когда нет активного жеста)
    const idle = !drag && !App.dragObj && !App.drawingShape && !App.rotating &&
                 !App.eraserBox && !App.resizing && !App.labelDrag && !App.labelResize;
    if (idle && App.selectedMarker !== null &&
        (App.mode === 'marker' || App.mode === 'pan')) {
      const sel = App.markers.byId(App.selectedMarker);
      const hh = sel && App.markers.resizeHandles(sel)
        .find(h => Math.hypot(e.clientX - h.x, e.clientY - h.y) <= 8);
      let cur = hh ? RESIZE_CURSORS[hh.id] : '';
      if (!hh && sel && !sel.locked) {
        const rh = App.markers.rotationHandle(sel);
        if (rh && Math.hypot(e.clientX - rh.x, e.clientY - rh.y) <= 13) cur = 'grab';
        // Подпись: уголок — размер, рамка — перетаскивание
        if (!cur && sel.label && App.showText) {
          const lb = App.markers.labelBox(sel);
          if (lb) {
            if (Math.hypot(e.clientX - (lb.x + lb.w), e.clientY - (lb.y + lb.h)) <= 8) cur = 'nwse-resize';
            else if (e.clientX >= lb.x - 4 && e.clientX <= lb.x + lb.w + 4 &&
                     e.clientY >= lb.y - 4 && e.clientY <= lb.y + lb.h + 4) cur = 'move';
          }
        }
      }
      cv.style.cursor = cur;
    } else if (idle) {
      cv.style.cursor = '';
    }

    updateStatus();
    requestRender();
  };
  cv.addEventListener('mousemove', onMouseMove);
  // во время активного жеста события принимаем и вне канвы:
  // курсор может оказаться над панелями (поповер, тулбар)
  window.addEventListener('mousemove', e => {
    if (e.target === cv) return; // над канвой уже обработано
    if (drag || App.dragObj || App.drawingShape || App.rotating || App.eraserBox || App.resizing ||
        App.labelDrag || App.labelResize) onMouseMove(e);
  });

  const onMouseUp = e => {
    if (drag) {
      cv.classList.remove('dragging');
      const wasClick = !drag.moved && e.button === 0;
      drag = null;
      if (wasClick) handleClick(e);   // короткий клик без сдвига
      return;
    }
    // Завершение рамки ластика: микроклик — один объект, протяжка — все в рамке
    if (App.eraserBox) {
      const b = App.eraserBox;
      App.eraserBox = null;
      if (Math.abs(b.x1 - b.x0) < 6 && Math.abs(b.y1 - b.y0) < 6) eraseAt(b.x1, b.y1);
      else eraseInRect(b);
      requestRender();
      return;
    }
    // Завершение вращения за ручку
    if (App.rotating) {
      const r = App.rotating;
      App.rotating = null;
      if (r.moved) History.push(r.pre); // вращение — одна запись в истории
      requestRender();
      return;
    }
    // Завершение растягивания рамки фигуры
    if (App.resizing) {
      const rz = App.resizing;
      App.resizing = null;
      if (rz.moved) History.push(rz.pre); // растягивание — одна запись в истории
      requestRender();
      return;
    }
    // Завершение изменения размера подписи
    if (App.labelResize) {
      const lr = App.labelResize;
      App.labelResize = null;
      if (lr.moved) History.push(lr.pre); // одна запись в истории
      requestRender();
      return;
    }
    // Завершение перетаскивания подписи
    if (App.labelDrag) {
      const ld = App.labelDrag;
      App.labelDrag = null;
      if (ld.moved) History.push(ld.pre); // одна запись в истории
      requestRender();
      return;
    }
    // Завершение перетаскивания знака/фигуры
    if (App.dragObj) {
      const d = App.dragObj;
      App.dragObj = null;
      if (d.moved) History.push(d.pre); // перемещение — одна запись в истории
      else {
        // клик без сдвига — просто открываем карточку объекта
        const m = App.markers.byId(d.id);
        if (m) showMarkerPop(m);
      }
      requestRender();
      return;
    }
    // Завершение протяжки фигуры
    if (App.drawingShape) {
      const ds = App.drawingShape;
      App.drawingShape = null;
      if (e.button === 0 && ds.shape === 'pencil') {
        // карандаш: ломаная готова, если набрано минимум 2 точки
        if (ds.pts.length >= 2) {
          History.push();
          App.markers.addPencil(App.markerColor, ds.pts);
          toast(`${SHAPE_NAMES.pencil} добавлен`);
          // карандаш — липкий инструмент: остаётся активным, чтобы
          // рисовать следующую линию без повторного выбора;
          // сброс — Esc или выбор другого инструмента
        }
        requestRender();
        return;
      }
      if (e.button === 0) {
        // отбрасываем случайные микродраги (< 6 экранных px)
        const [p1, p2] = App.markers.shapeScreenPts(ds);
        if (Math.hypot(p2.x - p1.x, p2.y - p1.y) >= 6) {
          History.push();
          App.markers.addShape(ds.shape, App.markerColor, ds.X1, ds.Y1, ds.X2, ds.Y2);
          toast(`${SHAPE_NAMES[ds.shape]} ${ds.shape === 'line' ? 'добавлена' : 'добавлен'}`);
          clearToolSelection(); // элемент перестаёт быть активным — карту можно двигать ЛКМ
        }
      }
      requestRender();
      return;
    }
    if (e.button === 0 && App.mode !== 'pan') handleClick(e);
  };
  cv.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mouseup', e => {
    if (e.target === cv) return;
    if (drag || App.dragObj || App.drawingShape || App.rotating || App.eraserBox || App.resizing ||
        App.labelDrag || App.labelResize) onMouseUp(e);
  });

  cv.addEventListener('mouseleave', () => {
    App.mouse.inside = false;
    updateStatus();
    requestRender();
  });

  // Двойной клик — завершить линейку / открыть карточку объекта
  cv.addEventListener('dblclick', e => {
    if (App.mode === 'pointer') return;
    if (App.mode === 'ruler') {
      e.preventDefault();
      // клики, породившие dblclick, продублировали последнюю точку — убираем
      const p = App.ruler.points;
      if (p.length >= 2) {
        const a = p[p.length - 2], b = p[p.length - 1];
        if (Math.hypot(a.X - b.X, a.Y - b.Y) < 1e-9) p.pop();
      }
      finishRuler();
      return;
    }
    // Двойной клик по объекту (в любом режиме) — переход к редактированию.
    // Зафиксированный замком объект при этом разблокируется.
    if (!App.cal.isReady) return;
    const hit = hitVisibleMarker(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.locked) {
      History.push();
      hit.locked = false;
      showMarkerPop(hit);
      toast('Объект разблокирован');
      requestRender();
    } else {
      showMarkerPop(hit);
    }
  });

  // ПКМ — завершить линейку / отменить протяжку фигуры / закрыть поповер
  cv.addEventListener('contextmenu', e => {
    e.preventDefault();
    hideLockPop();
    if (App.mode === 'pointer') { setMode('pan'); return; }
    if (App.mode === 'ruler') {
      // ПКМ завершает замер — и сразу обзор, чтобы двигать карту
      finishRuler();
      setMode('pan');
    }
    else if (App.drawingShape) { App.drawingShape = null; requestRender(); }
    else if (App.cal.isReady) {
      // ПКМ по объекту — контекстное меню рядом с курсором
      const hit = hitVisibleMarker(e.clientX, e.clientY);
      if (hit) showLockPop(hit, e.clientX, e.clientY);
      else hideMarkerPop();
    }
    else hideMarkerPop();
  });

  window.addEventListener('keydown', e => {
    // Отмена / повтор (не перехватываем, когда фокус в поле ввода)
    if ((e.ctrlKey || e.metaKey) && !e.altKey &&
        !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); History.undo(); return; }
      if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
        e.preventDefault(); History.redo(); return;
      }
    }
    // Delete / Backspace — удалить выбранный объект (не в полях ввода)
    if ((e.key === 'Delete' || e.key === 'Backspace') &&
        !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) &&
        App.selectedMarker !== null) {
      const m = App.markers.byId(App.selectedMarker);
      if (m) {
        e.preventDefault();
        History.push();
        App.markers.remove(m.id);
        hideMarkerPop();
        toast('Объект удалён');
        requestRender();
      }
      return;
    }
    if (e.key === 'Escape') {
      hideSearchResults();
      hideLockPop();      if (App.rotating) {
        // отмена вращения — вернуть исходный угол
        const m = App.markers.byId(App.rotating.id);
        if (m) m.rot = App.rotating.objRot;
        App.rotating = null;
        requestRender();
      }
      else if (App.resizing) {
        // отмена растягивания — вернуть исходную геометрию
        const rz = App.resizing;
        App.resizing = null;
        const s = App.markers.byId(rz.id);
        if (s) {
          if (s.shape === 'pencil') s.pts = rz.orig.pts;
          else if (s.shape) { s.X1 = rz.orig.X1; s.Y1 = rz.orig.Y1; s.X2 = rz.orig.X2; s.Y2 = rz.orig.Y2; }
          else if (s.type === 'custom') s.size = rz.orig.size; // знак — исходный размер
        }
        requestRender();
      }
      else if (App.labelResize) {
        // отмена изменения размера подписи — вернуть исходный множитель
        const lr = App.labelResize;
        App.labelResize = null;
        const m = App.markers.byId(lr.id);
        if (m) m.labelScale = lr.origScale;
        requestRender();
      }
      else if (App.labelDrag) { App.labelDrag = null; requestRender(); }
      else if (App.drawingShape) { App.drawingShape = null; requestRender(); }
      // Esc при линейке завершает замер — и сразу обзор (как ПКМ)
      else if (App.mode === 'ruler') { finishRuler(); setMode('pan'); }
      else if (App.dragObj) { App.dragObj = null; requestRender(); }
      else if (App.eraserBox) { App.eraserBox = null; requestRender(); }
      else if (App.mode === 'eraser' || App.mode === 'pointer') setMode('pan');
      // липкий карандаш: Esc снимает инструмент (если не открыта карточка)
      else if (App.shapeType === 'pencil' &&
               $('markerPop').classList.contains('hidden')) clearToolSelection();
      else hideMarkerPop();
    }
    if (e.key === 'Enter' && document.activeElement === $('searchInput')) doSearch();
  });

  window.addEventListener('resize', () => {
    App.vp.resize();
    applyUiScale();
    requestRender();
  });
}

function finishRuler() {
  if (App.ruler.points.length > 0) History.push();
  App.ruler.finish();
  requestRender();
}

/**
 * Попадание курсора по линейке (допуск 8 экранных px):
 * сначала текущий замер, затем сохранённые.
 * @returns {{kind:'active'}|{kind:'saved',id:number}|null}
 */
function rulerHit(sx, sy) {
  const hitPts = pts => {
    for (let i = 1; i < pts.length; i++) {
      const pa = App.cal.gridToPixel(pts[i - 1].X, pts[i - 1].Y);
      const pb = App.cal.gridToPixel(pts[i].X, pts[i].Y);
      const a = App.vp.imageToScreen(pa.x, pa.y);
      const b = App.vp.imageToScreen(pb.x, pb.y);
      if (MarkerStore._segDist(a, b, sx, sy) <= 8) return true;
    }
    return false;
  };
  if (App.ruler.points.length >= 2 && hitPts(App.ruler.points)) return { kind: 'active' };
  for (const m of App.ruler.saved)
    if (hitPts(m.points)) return { kind: 'saved', id: m.id };
  return null;
}

/**
 * Ластик (как в SketchUp): клик удаляет объект целиком.
 * Приоритет: условный знак/фигура → текущий замер → сохранённые замеры.
 * Зафиксированные замком объекты ластик пропускает.
 */
function eraseAt(sx, sy) {
  const hit = hitVisibleMarker(sx, sy, true);
  if (hit) {
    const name = hit.shape ? SHAPE_NAMES[hit.shape]
      : hit.type === 'custom' ? (App.markers.symbolByKey(hit.symbol)?.name || 'Знак')
      : MARKER_TYPE_NAMES[hit.type];
    History.push();
    App.markers.remove(hit.id);
    if (App.selectedMarker === hit.id) hideMarkerPop();
    toast(`Удалено: ${name} #${hit.id}`);
    requestRender();
    return;
  }
  const rh = rulerHit(sx, sy);
  if (rh) {
    History.push();
    if (rh.kind === 'active') App.ruler.clear();
    else App.ruler.removeSaved(rh.id);
    toast('Замер линейки удалён');
    requestRender();
  }
}

/** Курсор ластика: красное пунктирное кольцо под мышью. */
function drawEraserCursor(ctx) {
  if (App.mode !== 'eraser' || !App.mouse.inside) return;
  const { sx, sy } = App.mouse;
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(229, 72, 77, 0.95)';
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(sx, sy, 12, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  // крестик внутри кольца
  ctx.beginPath();
  ctx.moveTo(sx - 4, sy - 4); ctx.lineTo(sx + 4, sy + 4);
  ctx.moveTo(sx + 4, sy - 4); ctx.lineTo(sx - 4, sy + 4);
  ctx.stroke();
  ctx.restore();
}

/**
 * Ластик-рамка (как выделение значков на рабочем столе Windows):
 * удаляет все объекты, попавшие в протянутый прямоугольник.
 * Знаки и текст — по центру; фигуры и ломаные — по пересечению рамок;
 * замеры линейки — если хоть одна вершина внутри.
 * @param {{x0:number,y0:number,x1:number,y1:number}} b — рамка в экранных координатах
 */
function eraseInRect(b) {
  const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
  const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
  const inside = p => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const gridToScr = g => {
    const px = App.cal.gridToPixel(g.X, g.Y);
    return App.vp.imageToScreen(px.x, px.y);
  };
  const ids = [];
  if (App.showObjects) {
    for (const m of App.markers.markers)
      if (!m.locked && inside(App.markers.screenPos(m))) ids.push(m.id);
    for (const s of App.markers.shapes) {
      if (s.locked) continue; // замок защищает и от ластика-рамки
      const [p1, p2] = App.markers.shapeScreenPts(s);
      const rx0 = Math.min(p1.x, p2.x), rx1 = Math.max(p1.x, p2.x);
      const ry0 = Math.min(p1.y, p2.y), ry1 = Math.max(p1.y, p2.y);
      if (rx0 <= x1 && rx1 >= x0 && ry0 <= y1 && ry1 >= y0) ids.push(s.id);
    }
  }
  const savedIds = [];
  for (const m of App.ruler.saved)
    if (m.points.some(g => inside(gridToScr(g)))) savedIds.push(m.id);
  const activeHit = App.ruler.points.length > 0 &&
    App.ruler.points.some(g => inside(gridToScr(g)));
  const total = ids.length + savedIds.length + (activeHit ? 1 : 0);
  if (!total) return;
  History.push(); // вся группа — одна запись в истории (Ctrl+Z вернёт всё разом)
  ids.forEach(id => App.markers.remove(id));
  savedIds.forEach(id => App.ruler.removeSaved(id));
  if (activeHit) App.ruler.clear();
  if (App.selectedMarker !== null && !App.markers.byId(App.selectedMarker)) hideMarkerPop();
  toast(`Удалено объектов: ${total}`);
  requestRender();
}

/** Рамка множественного выделения ластика во время протяжки. */
function drawEraserBox(ctx) {
  const b = App.eraserBox;
  if (!b) return;
  const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1);
  const w = Math.abs(b.x1 - b.x0), h = Math.abs(b.y1 - b.y0);
  ctx.save();
  ctx.fillStyle = 'rgba(229, 72, 77, 0.10)';
  ctx.fillRect(x, y, w, h);
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = 'rgba(229, 72, 77, 0.95)';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(x, y, w, h);
  ctx.restore();
}

/** Центральная обработка кликов по карте в зависимости от режима. */
function handleClick(e) {
  const { vp, cal } = App;
  const img = vp.screenToImage(e.clientX, e.clientY);
  const onImage = img.x >= 0 && img.y >= 0 && img.x <= App.imgW && img.y <= App.imgH;

  switch (App.mode) {
    case 'ruler': {
      if (!cal.isReady) { toast('Сетка не привязана'); return; }
      if (!onImage) return;
      const g = cal.pixelToGrid(img.x, img.y);
      History.push();
      App.ruler.addPoint(g.X, g.Y);
      requestRender();
      break;
    }

    case 'eraser':
      eraseAt(e.clientX, e.clientY);
      break;

    case 'marker': {
      if (!cal.isReady) { toast('Сетка не привязана'); return; }
      // зафиксированные замком объекты клик не открывает — рисуем «насквозь»
      const hit = hitVisibleMarker(e.clientX, e.clientY, true);
      if (hit) { showMarkerPop(hit); return; }
      if (App.shapeType) return;  // фигуры ставятся протяжкой, а не кликом
      if (!App.markerType) { hideMarkerPop(); return; } // ничего не выбрано — клик как в обзоре
      if (App.markerType === 'custom' && !App.symbolKey) return; // знак удалён из палитры
      if (!onImage) return;
      const g = cal.pixelToGrid(img.x, img.y);
      // текстовые метки разрешается размещать и за пределами координатной сетки
      if (App.markerType !== 'text' && !cal.insideGrid(g.X, g.Y)) {
        toast('Точка вне привязанной сетки'); return;
      }
      History.push();
      const m = App.markers.add(App.markerType, App.markerColor, g.X, g.Y);
      if (App.markerType === 'custom') {
        // пользовательский знак: символ из палитры + размер в квадратах сетки
        m.symbol = App.symbolKey;
        m.color = '';
        m.size = App.symbolSize / cal.metersPerSquare;
      } else if (App.markerType === 'text') {
        m.size = 0.3; // высота текста по умолчанию: 300 м на местности
        showMarkerPop(m); // сразу предлагаем ввести текст
      }
      requestRender();
      // Знак после постановки перестаёт быть активным в меню:
      // карту можно сразу двигать ЛКМ, следующий знак не «прилипает» к курсору
      clearToolSelection();
      break;
    }

    case 'pan': {
      // В обзоре клик по знаку открывает его карточку
      const hit = hitVisibleMarker(e.clientX, e.clientY);
      if (hit) showMarkerPop(hit);
      else hideMarkerPop();
      break;
    }
  }
}

/* ─────────── Базовый меш сетки ─────────── */

/**
 * Инициализация меша сетки: зафиксированное пользователем положение
 * из js/gridmesh.js; если файла нет — ровная аффинная сетка как фолбэк.
 */
function initBaseMesh() {
  if (typeof GRID_MESH !== 'undefined' && GRID_MESH && Array.isArray(GRID_MESH.nodeX)) {
    App.cal.setMesh(GRID_MESH);
  } else {
    App.cal.initMeshFromAffine(25, 44, 0, 27);
  }
}

/* ─────────── Свои знаки (PNG): палитра ─────────── */

/** Снять выбор инструмента в палитре (знак/фигура/свой знак) — ЛКМ снова двигает карту. */
function clearToolSelection() {
  App.markerType = null;
  App.shapeType = null;
  App.symbolKey = null;
  $('markerPanel').querySelectorAll('.mtype, .msym').forEach(b => b.classList.remove('active'));
}

/**
 * Перерисовать палитру пользовательских знаков из MarkerStore.symbols.
 * Знаки группируются по папке-источнику: каждая загруженная папка —
 * отдельный подраздел со своим названием (шрифт помельче).
 * Встроенные знаки здесь не показываются — у них свой раздел выше.
 */
function buildSymbolPalette() {
  const box = $('symbolPalette');
  box.innerHTML = '';
  const groups = new Map(); // имя папки → [знаки], порядок — как при добавлении
  for (const s of App.markers.symbols) {
    if (s.builtin) continue;
    const g = s.group || 'Загруженные знаки';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  }
  for (const [gname, syms] of groups) {
    const sec = document.createElement('div');
    sec.className = 'sym-group';
    const title = document.createElement('div');
    title.className = 'sym-group-title';
    title.textContent = gname;
    const grid = document.createElement('div');
    grid.className = 'symbol-palette';
    for (const s of syms) grid.appendChild(buildSymbolButton(s, !App.markers.shared));
    sec.append(title, grid);
    box.appendChild(sec);
  }
}

/**
 * Кнопка своего/встроенного знака в палитре: картинка, выбор для постановки.
 * deletable=false — без крестика удаления (встроенные знаки комплекта).
 */
function buildSymbolButton(s, deletable = true) {
  const btn = document.createElement('button');
  btn.className = 'msym' +
    (App.markerType === 'custom' && App.symbolKey === s.key ? ' active' : '');
  btn.title = s.name;
  const img = document.createElement('img');
  img.src = s.dataUrl; img.alt = s.name;
  btn.appendChild(img);
  if (deletable) {
    const del = document.createElement('span');
    del.className = 'msym-del';
    del.textContent = '×';
    del.addEventListener('click', ev => {
      ev.stopPropagation();
      const used = App.markers.markers.filter(m => m.symbol === s.key).length;
      const msg = used > 0
        ? `«${s.name}» используется в ${used} объектах на карте — удалить знак и эти объекты?`
        : `Убрать «${s.name}» из палитры?`;
      if (!confirm(msg)) return;
      App.markers.removeSymbol(s.key);
      if (App.symbolKey === s.key) { App.symbolKey = null; App.markerType = null; }
      if (App.selectedMarker !== null && !App.markers.byId(App.selectedMarker)) hideMarkerPop();
      buildSymbolPalette();
      requestRender();
    });
    btn.appendChild(del);
  }
  btn.addEventListener('click', () => {
    // Выбор своего знака: снимаем выделение с элементов и других знаков
    clearToolSelection();
    App.markerType = 'custom';
    App.symbolKey = s.key;
    buildSymbolPalette();
    buildBuiltinPalette(); // перерисовать активную кнопку и во встроенном разделе
    toast(`${s.name}: кликните по карте, чтобы поставить знак`);
  });
  return btn;
}

/**
 * Встроенные знаки комплекта (app/symbols/znaki_2, манифест builtin_symbols.js):
 * добавляются в библиотеку один раз при старте, всегда доступны,
 * не удаляются и не попадают в экспорт обстановки.
 */
function loadBuiltinSymbols() {
  const symbols = [
    ...(typeof BUILTIN_SYMBOLS === 'undefined' ? [] : BUILTIN_SYMBOLS),
    ...(typeof ADDITIONAL_BUILTIN_SYMBOLS === 'undefined' ? [] : ADDITIONAL_BUILTIN_SYMBOLS)
  ];
  for (const b of symbols) {
    if (App.markers.symbolByKey(b.key)) continue; // уже добавлен
    const rec = App.markers.addSymbol(b.name, b.src, b.key, '');
    if (rec) rec.builtin = true;
  }
  buildBuiltinPalette();
  buildAdditionalBuiltinPalette();
}

/** Палитра встроенных знаков: раздел «Условные обозначения» левой панели. */
function buildBuiltinPalette() {
  const sec = $('builtinSymSec');
  const box = $('builtinPalette');
  if (!sec || !box) return;
  box.innerHTML = '';
  const builtins = App.markers.symbols.filter(s => s.builtin && !s.key.startsWith('b_extra_'));
  if (!builtins.length) { sec.classList.add('hidden'); return; }
  sec.classList.remove('hidden');
  for (const s of builtins) box.appendChild(buildSymbolButton(s, false));
}

/** Встроенный комплект в разделе «Доп. усл. обозначения». */
function buildAdditionalBuiltinPalette() {
  const sec = $('additionalBuiltinSymSec');
  const box = $('additionalBuiltinPalette');
  if (!sec || !box) return;
  box.innerHTML = '';
  const builtins = App.markers.symbols.filter(s => s.builtin && s.key.startsWith('b_extra_'));
  sec.classList.toggle('hidden', !builtins.length);
  for (const s of builtins) box.appendChild(buildSymbolButton(s, false));
}

/* ─────────── Маркеры: UI ─────────── */

/**
 * Позиционирование карточки СБОКУ от рамки объекта (не меняет состояние).
 * Вызывается при открытии и при каждой правке, меняющей габариты рамки
 * (ввод подписи, шрифт, начертание, поворот), — иначе растущая рамка
 * уползает под карточку вместе со своими ручками.
 */
function placeMarkerPop(m) {
  const el = $('markerPop');
  if (el.classList.contains('hidden')) return;
  // опорная точка: у значка или у центра рамки фигуры
  let s;
  if (m.shape) {
    const [p1, p2] = App.markers.shapeScreenPts(m);
    s = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  } else {
    s = App.markers.screenPos(m);
  }
  // Прижимаем поповер к границам экрана по его ФАКТИЧЕСКОМУ размеру
  // (поповер zoom-масштабирован: размеры и позиция — в визуальных px)
  const us = App.uiScale || 1;
  const pw = el.offsetWidth * us, ph = el.offsetHeight * us;
  let bx0, bx1, by0;
  if (m.shape) {
    const [p1, p2] = App.markers.shapeScreenPts(m);
    bx0 = Math.min(p1.x, p2.x); bx1 = Math.max(p1.x, p2.x);
    by0 = Math.min(p1.y, p2.y);
  } else if (m.type === 'text') {
    // карточка сбоку от реальной рамки текста (measureText)
    const tm = App.markers.textMetrics(m);
    bx0 = s.x - tm.w / 2 - 6; bx1 = s.x + tm.w / 2 + 6; by0 = s.y - tm.h / 2 - 6;
  } else {
    const r = m.type === 'custom' ? App.markers.customScreenSize(m) / 2 : 22;
    bx0 = s.x - r; bx1 = s.x + r; by0 = s.y - r;
  }
  let left = bx1 + 24;                                   // справа от объекта
  if (left + pw > window.innerWidth - 8)
    left = bx0 - pw - 24;                                // не влезло — слева
  el.style.left = (Math.max(8, Math.min(window.innerWidth - pw - 8, left)) / us) + 'px';
  el.style.top = (Math.max(8, Math.min(window.innerHeight - ph - 8, by0 - 6)) / us) + 'px';
}

function syncMarkerColor(color) {
  App.markerColor = color;
  $('markerColorsAll').querySelectorAll('.mcolor').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.color === color));
  $('mpColorRow').querySelectorAll('.mp-color').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.color === color));
}

function symbolVariantKey(symbolKey, color) {
  if (typeof symbolKey !== 'string' || (color !== 'red' && color !== 'blue')) return null;
  const baseKey = symbolKey.endsWith('_blue') ? symbolKey.slice(0, -5) : symbolKey;
  if (!App.markers.symbolByKey(baseKey) || !App.markers.symbolByKey(baseKey + '_blue')) return null;
  return color === 'blue' ? baseKey + '_blue' : baseKey;
}

function symbolVariantColor(symbolKey) {
  if (symbolVariantKey(symbolKey, 'red') === null) return null;
  return symbolKey.endsWith('_blue') ? 'blue' : 'red';
}

function showMarkerPop(m) {
  App.selectedMarker = m.id;
  const symbolColor = m.type === 'custom' ? symbolVariantColor(m.symbol) : null;
  if (m.shape && MARKER_COLORS[m.color]) syncMarkerColor(m.color);
  else if (symbolColor) syncMarkerColor(symbolColor);
  $('mpTitle').classList.toggle('hidden', m.type === 'custom');
  $('mpColorRow').classList.toggle('hidden', !symbolColor);
  App._histArmed.label = true; // следующая правка подписи/размера/угла — новая запись в истории
  App._histArmed.rot = true;
  $('markerPop').classList.remove('hidden');
  placeMarkerPop(m);
  const mps = App.cal.metersPerSquare;
  if (m.shape) {
    $('mpTitle').textContent = `${SHAPE_NAMES[m.shape]} #${m.id}`;
    if (m.shape === 'pencil') {
      // длина ломаной — сумма всех сегментов
      let len = 0;
      for (let i = 1; i < m.pts.length; i++)
        len += Ruler.segMeters(m.pts[i - 1], m.pts[i], mps);
      $('mpCoords').textContent = `Длина: ${Ruler.fmtMeters(len)}`;
    } else if (m.shape === 'arrow') {
      const len = Ruler.segMeters({ X: m.X1, Y: m.Y1 }, { X: m.X2, Y: m.Y2 }, mps);
      const az = Ruler.segAzimuth({ X: m.X1, Y: m.Y1 }, { X: m.X2, Y: m.Y2 });
      $('mpCoords').textContent =
        `Длина: ${Ruler.fmtMeters(len)}  |  Дир. угол: ${az.toFixed(1)}°`;
    } else if (m.shape === 'line') {
      const len = Ruler.segMeters({ X: m.X1, Y: m.Y1 }, { X: m.X2, Y: m.Y2 }, mps);
      $('mpCoords').textContent = `Длина: ${Ruler.fmtMeters(len)}`;
    } else {
      const wM = Math.abs(m.X2 - m.X1) * mps, hM = Math.abs(m.Y2 - m.Y1) * mps;
      $('mpCoords').textContent = `Размер: ${Ruler.fmtMeters(wM)} × ${Ruler.fmtMeters(hM)}`;
    }
  } else if (m.type === 'custom') {
    const sym = App.markers.symbolByKey(m.symbol);
    $('mpTitle').textContent = `${sym ? sym.name : 'Знак'} #${m.id}`;
    $('mpCoords').textContent =
      `X: ${fmtCoord(m.X, mps)}  |  Y: ${fmtCoord(m.Y, mps)}   (кв. ${fmtSquareSnail(m.X, m.Y)})`;
  } else {
    $('mpTitle').textContent = `${MARKER_TYPE_NAMES[m.type]} #${m.id}`;
    $('mpCoords').textContent =
      `X: ${fmtCoord(m.X, mps)}  |  Y: ${fmtCoord(m.Y, mps)}   (кв. ${fmtSquareSnail(m.X, m.Y)})`;
  }
  // Ползунка размера нет: размер любого объекта меняется растяжкой
  // за угловые ручки рамки (как у текста, так и у знаков)
  $('mpLabel').value = m.label;
  // Чекбокс чёрной обводки — только для текстовых меток
  $('mpOutlineRow').classList.toggle('hidden', m.type !== 'text');
  if (m.type === 'text') $('mpOutline').checked = m.outline !== false;
  // Шрифт и начертание — только для текстовых меток (как в Word)
  $('mpFontRow').classList.toggle('hidden', m.type !== 'text');
  if (m.type === 'text') {
    $('mpFont').value = m.font === 'times' ? 'times' : 'arial';
    $('mpBold').classList.toggle('active', m.bold !== false);
    $('mpItalic').classList.toggle('active', !!m.italic);
    $('mpUnderline').classList.toggle('active', !!m.underline);
  }
  // Строка поворота — для всех объектов (у текста тоже есть ручка поворота)
  $('mpRotRow').classList.remove('hidden');
  $('mpRotInput').value = String(((Math.round((m.rot || 0) * 180 / Math.PI) % 360) + 360) % 360);
  // Замок-иконка в шапке карточки
  updateLockBtn(m);
  requestRender();
}

/** Замок-иконка в шапке карточки: 🔒 зафиксирован / 🔓 свободен. */
function updateLockBtn(m) {
  $('mpLock').textContent = m.locked ? '🔒' : '🔓';
  $('mpLock').classList.toggle('locked', !!m.locked);
}

/**
 * Контекстное меню объекта по ПКМ (в любом режиме):
 * заблокировать/разблокировать, на передний план, на задний план.
 */
function showLockPop(m, x, y) {
  const pop = $('lockPop');
  pop.dataset.markerId = m.id;
  $('lockPopBtn').textContent = m.locked ? '🔒 Разблокировать' : '🔓 Заблокировать';
  $('lockPopBtn').classList.toggle('locked', !!m.locked);
  pop.classList.remove('hidden');
  // у курсора, не за краями экрана (поповер zoom-масштабирован — см. placeMarkerPop)
  const us = App.uiScale || 1;
  const w = (pop.offsetWidth || 200) * us, h = (pop.offsetHeight || 120) * us;
  pop.style.left = (Math.max(8, Math.min(x + 14, window.innerWidth - w - 8)) / us) + 'px';
  pop.style.top = (Math.max(8, Math.min(y + 14, window.innerHeight - h - 8)) / us) + 'px';
}
function hideLockPop() { $('lockPop').classList.add('hidden'); }

function hideMarkerPop() {
  $('markerPop').classList.add('hidden');
  $('mpOutlineRow').classList.add('hidden');
  $('mpFontRow').classList.add('hidden');
  $('mpRotRow').classList.add('hidden');
  if (App.selectedMarker !== null) {
    App.selectedMarker = null;
    requestRender();
  }
}

/* ─── Автомасштаб интерфейса ───
   Все плавающие панели масштабируются пропорционально ширине окна
   (CSS-свойство zoom), чтобы тулбар и поиск ВСЕГДА помещались
   в одну строку — как ручной масштаб браузера, только автоматически.
   На широких экранах масштаб = 1. Канвас карты НЕ масштабируется.
   ВАЖНО: у zoom-элементов left/top и offsetWidth в немасштабированных
   единицах, а экранные координаты и getBoundingClientRect — визуальные.
   Поэтому JS-позиционирование таких панелей идёт через uiScale. */
const UI_BASE_W = 1820; // ширина окна, на которой всё влезает при масштабе 1
const UI_ZOOMED = ['toolbar', 'searchPanel', 'searchResults', 'markerPanel',
  'statusbar', 'pageTabs', 'pageAddMenu', 'markerPop', 'lockPop',
  'envMenu', 'textMenu', 'toast', 'tourOverlay', 'helpModal'];

function applyUiScale() {
  const s = Math.min(1, window.innerWidth / UI_BASE_W);
  App.uiScale = s;
  $('roomPanel').style.zoom = String(Math.max(0.78, s));
  for (const id of UI_ZOOMED) {
    const el = $(id);
    if (el) el.style.zoom = s === 1 ? '' : String(s);
  }
  // Тулбар не должен заворачиваться на вторую строку: его max-width
  // в немасштабированных px → даём запас на всю базовую ширину
  const tb = $('toolbar');
  if (tb) tb.style.maxWidth = s === 1 ? '' : (UI_BASE_W - 32) + 'px';
}

/* ─── Главное меню и справка ─── */

// Текущее значение подписи студента в шапке листа (чтобы найти её при замене)
let studentPrev = 'И. Иванов';

/**
 * Фамилия и инициалы из главного меню подставляются в шапку листа —
 * в подпись справа под строкой «Начальник связи 2 мсб». Подпись
 * выравнивается по ПРАВОМУ краю верхней строки: длинная фамилия
 * растёт влево и не вылезает за пределы шапки.
 */
function applyStudentName() {
  const inp = $('studentName');
  const name = ((inp && inp.value) || '').replace(/\s+/g, ' ').trim() || 'И. Иванов';
  try { localStorage.setItem('beresta_student', name); } catch { /* приватный режим */ }
  const base = App.markers && App.markers.base;
  if (!base || !Array.isArray(base.markers)) return;
  const nameM = base.markers.find(m => m.type === 'text' && m.label === studentPrev);
  if (!nameM) return;
  nameM.label = name;
  const titleM = base.markers.find(m => m.type === 'text' && m.label === 'Начальник связи 2 мсб');
  if (titleM && App.cal.isReady) {
    // Правые края совпадают на ЭКРАНЕ: сетка в шапке искажена, поэтому
    // целевой центр подписи считаем в экранных px и переносим в сетку
    // через калибровку (round-trip точный, строка подписи сохраняется)
    const pn = App.markers.screenPos(nameM);
    const pt = App.markers.screenPos(titleM);
    const wName = App.markers.textMetrics(nameM).w;
    const wTitle = App.markers.textMetrics(titleM).w;
    const targetX = pt.x + wTitle / 2 - wName / 2;
    const img = App.vp.screenToImage(targetX, pn.y);
    const g = App.cal.pixelToGrid(img.x, img.y);
    nameM.X = g.X; nameM.Y = g.Y;
  }
  studentPrev = name;
  requestRender();
}

function bindMenuUI() {
  // Фамилия из прошлого сеанса — сразу в поле
  try {
    const saved = localStorage.getItem('beresta_student');
    if (saved) $('studentName').value = saved;
  } catch { /* приватный режим */ }
  // Старт → фамилия в шапку листа → инструкция → «Продолжить»
  $('btnStart').addEventListener('click', () => {
    applyStudentName();
    $('mainMenu').classList.add('hidden');
    $('helpModal').classList.remove('hidden');
  });
  // Enter в поле фамилии запускает выбранный режим
  $('studentName').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      if (!$('roomForm').classList.contains('hidden')) $('roomCode').focus();
      else $('btnStart').click();
    }
  });
  $('btnHelpClose').addEventListener('click', () => $('helpModal').classList.add('hidden'));
  // Кнопка «❓ Справка» в тулбаре открывает ту же инструкцию
  $('btnHelp').addEventListener('click', () => $('helpModal').classList.remove('hidden'));
  // «Пройти обучение» — пошаговый тур по интерфейсу (Esc — выход)
  $('btnTour').addEventListener('click', () => {
    $('helpModal').classList.add('hidden');
    $('mainMenu').classList.add('hidden');
    Tour.start();
  });
  Tour.bind();
}

function bindMarkerUI() {
  // Элементы: текст (data-type) ставится кликом, фигуры и карандаш
  // (data-shape) рисуются протяжкой ЛКМ — всё в одной палитре
  $('shapeTypes').querySelectorAll('.mtype').forEach(btn =>
    btn.addEventListener('click', () => {
      clearToolSelection();
      btn.classList.add('active');
      if (btn.dataset.type) {
        App.markerType = btn.dataset.type;
      } else {
        App.shapeType = btn.dataset.shape;
        toast(`${SHAPE_NAMES[App.shapeType]}: нажмите ЛКМ на карте и протяните`);
      }
      buildSymbolPalette();
    }));

  /* ─── Доп. усл. обозначения (PNG): загрузка папкой ─── */

  // Папка целиком; каждая загруженная папка — отдельный подраздел палитры
  $('btnAddSymbolsDir').addEventListener('click', () => $('symbolsDirInput').click());
  $('symbolsDirInput').addEventListener('change', async e => {
    const files = [...e.target.files].filter(f =>
      f.type === 'image/png' || /\.png$/i.test(f.name));
    e.target.value = '';
    if (!files.length) { toast('PNG-файлы не найдены'); return; }
    let added = 0;
    for (const f of files) {
      const dataUrl = await f.arrayBuffer().then(buf =>
        'data:image/png;base64,' + btoa(
          new Uint8Array(buf).reduce((s, b) => s + String.fromCharCode(b), '')));
      // имя подраздела = имя загруженной папки («znaki2/пехота/t.png» → «znaki2»)
      const rel = f.webkitRelativePath || f.name;
      const group = rel.includes('/') ? rel.split('/')[0] : 'Загруженные знаки';
      App.markers.addSymbol(f.name.replace(/\.png$/i, ''), dataUrl, null, group);
      added++;
    }
    buildSymbolPalette();
    toast(`Добавлено своих знаков: ${added}`);
  });

  // Ползунка размера нет — размер меняется угловыми ручками рамки.
  // Кнопки слоёв в карточке: передний/задний план (как в ПКМ-меню)
  $('mpFront').addEventListener('click', () => {
    if (App.selectedMarker === null) return;
    History.push();
    App.markers.bringToFront(App.selectedMarker);
    requestRender();
    toast('Объект — на переднем плане');
  });
  $('mpBack').addEventListener('click', () => {
    if (App.selectedMarker === null) return;
    History.push();
    App.markers.sendToBack(App.selectedMarker);
    requestRender();
    toast('Объект — на заднем плане');
  });

  // Выбор цвета: перекрашивает выделенную фигуру или задаёт цвет новых объектов
  $('markerColorsAll').querySelectorAll('.mcolor[data-color]').forEach(btn =>
    btn.addEventListener('click', () => {
      const color = btn.dataset.color;
      syncMarkerColor(color);
      const m = App.markers.byId(App.selectedMarker);
      if (m && m.type === 'custom') {
        const symbol = symbolVariantKey(m.symbol, color);
        if (symbol && symbol !== m.symbol) {
          History.push();
          m.symbol = symbol;
          requestRender();
        }
      } else if (m && m.shape && m.color !== color) {
        History.push();
        m.color = color;
        requestRender();
      }
    }));
  $('mpColorRow').querySelectorAll('.mp-color').forEach(btn =>
    btn.addEventListener('click', () => {
      const paletteBtn = $('markerColorsAll').querySelector(`.mcolor[data-color="${btn.dataset.color}"]`);
      if (paletteBtn) paletteBtn.click();
    }));
  $('btnMoreColors').addEventListener('click', () => {
    const ex = $('markerColorsExtra');
    ex.classList.toggle('hidden');
    $('btnMoreColors').textContent = ex.classList.contains('hidden') ? '＋' : '－';
  });

  // Правка подписи: в историю — одна запись на сеанс редактирования
  $('mpLabel').addEventListener('input', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (m) {
      if (App._histArmed.label) { History.push(); App._histArmed.label = false; }
      m.label = $('mpLabel').value;
      requestRender();
      placeMarkerPop(m); // рамка текста растёт по мере ввода — карточка отодвигается
    }
  });

  // Чёрная обводка текстовой метки (по умолчанию включена)
  $('mpOutline').addEventListener('change', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (m && m.type === 'text') {
      History.push();
      m.outline = $('mpOutline').checked;
      requestRender();
    }
  });

  // Шрифт текстовой метки: Arial / Times New Roman
  $('mpFont').addEventListener('change', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (m && m.type === 'text') {
      History.push();
      m.font = $('mpFont').value;
      requestRender();
      placeMarkerPop(m);
    }
  });

  // Начертание текстовой метки: Ж (жирный), К (курсив), Ч (подчёркнутый)
  // Жирный включён по умолчанию (m.bold === undefined → включён)
  [['mpBold', 'bold', true], ['mpItalic', 'italic', false], ['mpUnderline', 'underline', false]]
    .forEach(([id, prop, def]) => {
      $(id).addEventListener('click', () => {
        const m = App.markers.byId(App.selectedMarker);
        if (!m || m.type !== 'text') return;
        History.push();
        const cur = m[prop] === undefined ? def : !!m[prop];
        m[prop] = !cur;
        $(id).classList.toggle('active', !cur);
        requestRender();
        placeMarkerPop(m);
      });
    });

  // Точный ввод угла поворота в градусах (в историю — одна запись на сеанс)
  $('mpRotInput').addEventListener('input', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (!m) return;
    let deg = +$('mpRotInput').value;
    if (!Number.isFinite(deg)) return;
    if (App._histArmed.rot) { History.push(); App._histArmed.rot = false; }
    deg = ((Math.round(deg) % 360) + 360) % 360;
    m.rot = deg * Math.PI / 180;
    requestRender();
    placeMarkerPop(m);
  });

  // Сброс поворота объекта до 0°
  $('mpRotReset').addEventListener('click', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (m && m.rot) {
      History.push();
      m.rot = 0;
      $('mpRotInput').value = '0';
      requestRender();
      placeMarkerPop(m);
    }
  });

  // Замок-иконка в шапке карточки: фиксация объекта от выделения и правок
  // в режиме обозначений (снять замок можно и двойным кликом по объекту)
  $('mpLock').addEventListener('click', () => {
    const m = App.markers.byId(App.selectedMarker);
    if (!m) return;
    History.push();
    m.locked = !m.locked;
    updateLockBtn(m);
    requestRender();
    toast(m.locked
      ? 'Объект зафиксирован: клики в режиме обозначений проходят насквозь'
      : 'Объект снова доступен для редактирования');
  });

  // ПКМ-меню объекта: «Заблокировать» — переключает и остаётся открытым
  $('lockPopBtn').addEventListener('click', () => {
    const m = App.markers.byId(+$('lockPop').dataset.markerId);
    if (!m) { hideLockPop(); return; }
    History.push();
    m.locked = !m.locked;
    $('lockPopBtn').textContent = m.locked ? '🔒 Разблокировать' : '🔓 Заблокировать';
    $('lockPopBtn').classList.toggle('locked', !!m.locked);
    // синхронизировать замок в карточке, если открыта карточка этого объекта
    if (App.selectedMarker === m.id &&
        !$('markerPop').classList.contains('hidden')) updateLockBtn(m);
    requestRender();
    toast(m.locked ? 'Объект зафиксирован' : 'Объект разблокирован');
  });

  // ПКМ-меню объекта: z-порядок (передний/задний план внутри своего типа)
  $('lockPopFront').addEventListener('click', () => {
    const id = +$('lockPop').dataset.markerId;
    History.push();
    App.markers.bringToFront(id);
    hideLockPop();
    requestRender();
    toast('Объект — на переднем плане');
  });
  $('lockPopBack').addEventListener('click', () => {
    const id = +$('lockPop').dataset.markerId;
    History.push();
    App.markers.sendToBack(id);
    hideLockPop();
    requestRender();
    toast('Объект — на заднем плане');
  });

  $('mpDelete').addEventListener('click', () => {
    History.push();
    App.markers.remove(App.selectedMarker);
    hideMarkerPop();
    requestRender();
  });

  $('mpClose').addEventListener('click', hideMarkerPop);

  $('btnClearMarkers').addEventListener('click', () => {
    const total = App.markers.markers.length + App.markers.shapes.length;
    if (total === 0) return;
    if (confirm(`${App.markers.shared ? "На общей карте у всех участников! " : ""}Удалить все знаки и фигуры (${total} шт.)?`)) {
      History.push();
      App.markers.clear();
      hideMarkerPop();
      requestRender();
    }
  });

  // Экспорт в JSON-файл (все страницы + палитра своих знаков, формат v2)
  $('btnExportMarkers').addEventListener('click', () => {
    const payload = exportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
    a.href = URL.createObjectURL(blob);
    a.download = `markers_${stamp}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Экспортировано: страниц ${payload.pages.length}, знаков ${payload.markers.length}, фигур ${payload.shapes.length}`);
  });

  // Экспорт видимой карты со всеми обозначениями в PNG (то, что на экране)
  $('btnExportPng').addEventListener('click', () => {
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
    try {
      render(sheetDate());
      a.href = App.canvas.toDataURL('image/png');
    } finally {
      render();
    }
    a.download = `karta_${stamp}.png`;
    a.click();
    toast('Карта экспортирована в PNG');
  });

  // Импорт из JSON-файла (заменяет текущую обстановку)
  $('btnImportMarkers').addEventListener('click', () => $('importInput').click());
  $('importInput').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      importPayload(JSON.parse(await file.text()));
    } catch (err) {
      toast('Ошибка импорта: ' + err.message);
    }
  });
}

/* ─────────── Поиск: координаты и названия объектов ─────────── */

/**
 * Разбор строки поиска. Поддерживаемые форматы:
 *   «36-12» / «36 12» / «3612» — номер квадрата (X-Y)
 *   «41-01-6» / «41016»        — сектор «улитки» внутри квадрата (X-Y-S)
 *   «36400 12800»              — точные координаты: км·метры (X=36.400, Y=12.800)
 *   «3640012800»               — то же одним числом
 *   «X: 36.4 Y: 12.8»          — явная запись в квадратах (доля — доли квадрата)
 */
function parseSearch(str) {
  str = str.trim();
  let m;
  if (m = str.match(/x\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)\D{0,8}y\s*[:=]?\s*(\d{1,3}(?:[.,]\d+)?)/i)) {
    return { type: 'point', X: parseFloat(m[1].replace(',', '.')), Y: parseFloat(m[2].replace(',', '.')) };
  }
  if (m = str.match(/(\d{4,5})\D+(\d{4,5})/)) {
    return { type: 'point', X: parseInt(m[1], 10) / 1000, Y: parseInt(m[2], 10) / 1000 };
  }
  if (m = str.match(/^(\d{10})$/)) {
    return { type: 'point', X: parseInt(m[1].slice(0, 5), 10) / 1000, Y: parseInt(m[1].slice(5), 10) / 1000 };
  }
  if (m = str.match(/^(\d{1,2})\s*[-–—]\s*(\d{1,2})\s*[-–—]\s*([1-9])$/)) {
    return { type: 'snail', X: +m[1], Y: +m[2], S: +m[3] };
  }
  if (m = str.match(/^(\d{2})(\d{2})([1-9])$/)) {
    return { type: 'snail', X: +m[1], Y: +m[2], S: +m[3] };
  }
  if (m = str.match(/^(\d{2})(\d{2})$/)) {
    return { type: 'square', X: +m[1], Y: +m[2] };
  }
  if (m = str.match(/(\d{1,2})\s*[-–—\/\\.,\s]\s*(\d{1,2})/)) {
    return { type: 'square', X: +m[1], Y: +m[2] };
  }
  return null;
}

/** Нормализация строки для сравнения названий (ё→е, регистр, лишние пробелы). */
function normName(s) {
  return s.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/**
 * Поиск объектов по названию (подстрока, без учёта регистра).
 * Ранжирование: точное совпадение → начинается с запроса → содержит запрос.
 * Внутри одного ранга — более «крупные» типы (нас. пункты, озёра, реки) выше высот.
 */
function findPlaces(query) {
  const q = normName(query);
  if (q.length < 2) return [];
  const TYPE_RANK = { 'нас. пункт': 0, 'озеро': 1, 'река': 2, 'дорога': 3, 'лес': 4, 'урочище': 5, 'высота': 6 };
  const scored = [];
  for (const p of PLACES) {
    const n = normName(p.name);
    let rank = -1;
    if (n === q) rank = 0;
    else if (n.startsWith(q)) rank = 1;
    else if (n.includes(q)) rank = 2;
    else continue;
    scored.push({ p, rank, trank: TYPE_RANK[p.type] ?? 9 });
  }
  scored.sort((a, b) => a.rank - b.rank || a.trank - b.trank || a.p.name.localeCompare(b.p.name, 'ru'));
  return scored.map(s => s.p);
}

/**
 * Центрировать вид на точке сетки и подсветить её.
 * viewSquares — сколько квадратов примерно помещается в кадр (зум).
 */
function gotoGridPoint(X, Y, highlight, viewSquares = 3) {
  const cal = App.cal;
  const px = cal.gridToPixel(X, Y);
  const pps = cal.pixelsPerSquare();
  let scale = App.vp.scale;
  if (pps > 0) scale = (Math.min(App.vp.w, App.vp.h) * 0.7) / (viewSquares * pps);
  App.vp.centerOnImage(px.x, px.y, scale);
  App.highlight = { ...highlight, until: performance.now() + 4000 };
  updateStatus();
  requestRender();
}

/** Переход к именованному объекту с сообщением о квадрате и секторе «улитки». */
function gotoPlace(place) {
  gotoGridPoint(place.X, place.Y, { kind: 'point', X: place.X, Y: place.Y });
  toast(`${place.name} · ${place.type} · квадрат ${fmtSquareSnail(place.X, place.Y)}`, 4000);
}

/* ── Дубликаты названий: группировка, «якоря», уточнение квадратом ── */

/** Русская плюрализация: plural(5, 'точка', 'точки', 'точек') → 'точек'. */
function plural(n, one, few, many) {
  const m = Math.abs(n) % 100, d = m % 10;
  if (m > 10 && m < 20) return many;
  if (d > 1 && d < 5) return few;
  if (d === 1) return one;
  return many;
}

/**
 * Группировка результатов по имени+типу: 13 высот «166» превращаются
 * в одну группу { name, type, places[13] }. Порядок групп — по первому
 * вхождению (сохраняет ранжирование findPlaces). Внутри группы точки
 * сортируются «как читают карту»: с севера на юг (X ↓), затем с запада
 * на восток (Y ↑) — номера в списке совпадают с номерами колец на карте.
 */
function groupMatches(matches) {
  const groups = [], byKey = new Map();
  for (const p of matches) {
    const key = normName(p.name) + '|' + p.type;
    let g = byKey.get(key);
    if (!g) { g = { name: p.name, type: p.type, places: [] }; byKey.set(key, g); groups.push(g); }
    g.places.push(p);
  }
  for (const g of groups) g.places.sort((a, b) => b.X - a.X || a.Y - b.Y);
  return groups;
}

/** Кэш именованных объектов (всё, кроме безымянных высот) для «якорей». */
let _namedPlaces = null;
function namedPlaces() {
  if (!_namedPlaces) _namedPlaces = PLACES.filter(p => p.type !== 'высота');
  return _namedPlaces;
}

/**
 * Ближайший именованный объект в радиусе maxD квадратов (= км).
 * Служит человекочитаемым «якорем» в списке: «166 — кв. 38-02 · рядом: Келли».
 */
function nearestAnchor(p, maxD = 2.5) {
  let best = null, bd = maxD;
  for (const n of namedPlaces()) {
    const d = Math.hypot(n.X - p.X, n.Y - p.Y);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

/**
 * Разбор уточняющего запроса «название + квадрат»:
 *   «166 38-02» → { name:'166', sqX:38, sqY:2 }
 *   «166 38»    → { name:'166', sqX:38, sqY:null }  (вся колонка квадратов X=38)
 * Чистый квадрат («36-12», «36 12») сюда не попадает — нет имени.
 */
function parsePlaceSquareQuery(q) {
  const m = q.trim().match(/^(.+?)\s+(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?$/);
  if (!m) return null;
  return { name: m[1], sqX: +m[2], sqY: m[3] !== undefined ? +m[3] : null };
}

/** Попадает ли объект в уточнённый квадрат/колонку. */
function squareMatch(p, psq) {
  return Math.floor(p.X) === psq.sqX && (psq.sqY === null || Math.floor(p.Y) === psq.sqY);
}

/**
 * Показать все точки группы разом: вписываем их bounding-box в окно
 * и подсвечиваем пронумерованными кольцами (нумерация = порядок в списке).
 */
function gotoPlaceGroup(group) {
  const cal = App.cal;
  const pts = group.places.map(p => cal.gridToPixel(p.X, p.Y));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const pps = cal.pixelsPerSquare();
  const pad = pps * 1.2 || 120;                        // поля вокруг крайних точек
  const w = Math.max(maxX - minX, 1) + 2 * pad;
  const h = Math.max(maxY - minY, 1) + 2 * pad;
  let scale = Math.min(App.vp.w / w, App.vp.h / h) * 0.92;
  if (pps > 0) {                                        // не ближе, чем вид одиночной точки
    scale = Math.min(scale, (Math.min(App.vp.w, App.vp.h) * 0.7) / (3 * pps));
  }
  App.vp.centerOnImage((minX + maxX) / 2, (minY + maxY) / 2, scale);
  App.highlight = {
    kind: 'points',
    pts: group.places.map(p => ({ X: p.X, Y: p.Y })),
    until: performance.now() + 6500
  };
  updateStatus();
  requestRender();
  const n = group.places.length;
  const example = `${group.name} ${fmtSquare(group.places[0].X, group.places[0].Y)}`;
  toast(`${group.name} · ${group.type} · ${n} ${plural(n, 'точка', 'точки', 'точек')} на карте — ` +
        `выберите в списке или уточните квадратом, напр. «${example}»`, 5200);
}

/* ── Выпадающий список результатов поиска по названиям ── */

let expandedGroupKey = null;   // ключ раскрытой группы дубликатов (или null)

function hideSearchResults() {
  $('searchResults').classList.add('hidden');
}

/** Одна строка-результат (одиночный объект). */
function buildPlaceRow(p) {
  const item = document.createElement('div');
  item.className = 'sr-item';
  const name = document.createElement('span');
  name.className = 'sr-name';
  name.textContent = p.name;
  const meta = document.createElement('span');
  meta.className = 'sr-meta';
  meta.textContent = `${p.type} · ${fmtSquareSnail(p.X, p.Y)}`;
  item.append(name, meta);
  item.addEventListener('mousedown', e => {
    e.preventDefault();
    hideSearchResults();
    $('searchInput').value = p.name;
    gotoPlace(p);
  });
  return item;
}

function renderSearchResults(matches) {
  const box = $('searchResults');
  if (matches.length === 0) { hideSearchResults(); return; }
  box.innerHTML = '';
  const groups = groupMatches(matches);
  const MAX_ROWS = 9;
  let rows = 0, shown = 0;

  for (const g of groups) {
    if (rows >= MAX_ROWS) break;
    if (g.places.length === 1) {
      box.appendChild(buildPlaceRow(g.places[0]));
    } else {
      const key = normName(g.name) + '|' + g.type;
      const expanded = expandedGroupKey === key;

      // Заголовок группы: «166 … высота · 13 точек ▸»
      const head = document.createElement('div');
      head.className = 'sr-item sr-group';
      const name = document.createElement('span');
      name.className = 'sr-name';
      name.textContent = g.name;
      const meta = document.createElement('span');
      meta.className = 'sr-meta';
      meta.textContent = `${g.type} · ${g.places.length} ` +
        `${plural(g.places.length, 'точка', 'точки', 'точек')} ${expanded ? '▾' : '▸'}`;
      head.append(name, meta);
      head.addEventListener('mousedown', e => {
        e.preventDefault();
        expandedGroupKey = expanded ? null : key;
        $('searchInput').value = g.name;
        gotoPlaceGroup(g);                 // все точки на карте разом
        renderSearchResults(matches);      // раскрыть/свернуть подсписок, список не прячем
      });
      box.appendChild(head);

      // Подсписок: «1. квадрат 38-02 · рядом: Келли»
      if (expanded) {
        g.places.forEach((p, i) => {
          const sub = document.createElement('div');
          sub.className = 'sr-item sr-sub';
          const nm = document.createElement('span');
          nm.className = 'sr-name';
          nm.textContent = `${i + 1}. квадрат ${fmtSquareSnail(p.X, p.Y)}`;
          const meta2 = document.createElement('span');
          meta2.className = 'sr-meta';
          const anchor = nearestAnchor(p);
          meta2.textContent = anchor ? `рядом: ${anchor.name}` : '';
          sub.append(nm, meta2);
          sub.addEventListener('mousedown', e => {
            e.preventDefault();
            hideSearchResults();
            $('searchInput').value = `${g.name} ${fmtSquare(p.X, p.Y)}`;
            gotoPlace(p);
          });
          box.appendChild(sub);
        });
      }
    }
    rows++;
    shown += g.places.length;
  }

  if (shown < matches.length) {
    const more = document.createElement('div');
    more.className = 'sr-more';
    more.textContent = `…ещё ${matches.length - shown}, уточните запрос (напр. «название 38-02»)`;
    box.appendChild(more);
  }
  box.classList.remove('hidden');
}

function doSearch() {
  const q = $('searchInput').value;

  // 0) «Название + квадрат»: «166 38-02», «166 38» — снимает неоднозначность дубликатов
  const psq = parsePlaceSquareQuery(q);
  if (psq) {
    const filtered = findPlaces(psq.name).filter(p => squareMatch(p, psq));
    if (filtered.length > 0) {
      expandedGroupKey = null;
      if (filtered.length === 1) {
        hideSearchResults();
        gotoPlace(filtered[0]);
      } else {
        renderSearchResults(filtered);
        gotoPlace(filtered[0]);
      }
      return;
    }
    // пусто — возможно, это обычные координаты («36 12»): проваливаемся дальше
  }

  // 1) Форматы координат / квадратов / секторов «улитки»
  const res = parseSearch(q);
  if (res) {
    hideSearchResults();
    const cal = App.cal;
    if (!cal.isReady) { toast('Сетка не привязана'); return; }
    if (!cal.insideGrid(res.X, res.Y)) { toast('Координаты вне привязанной сетки'); return; }
    if (res.type === 'snail') {
      const sb = snailSectorBounds(res.X, res.Y, res.S);
      gotoGridPoint(sb.cx, sb.cy, { kind: 'snail', X: res.X, Y: res.Y, S: res.S }, 1.6);
      return;
    }
    const tX = res.type === 'square' ? res.X + 0.5 : res.X;
    const tY = res.type === 'square' ? res.Y + 0.5 : res.Y;
    gotoGridPoint(tX, tY, { kind: res.type === 'square' ? 'square' : 'point', X: res.X, Y: res.Y });
    return;
  }

  // 2) Названия объектов карты
  const matches = findPlaces(q);
  if (matches.length === 0) {
    hideSearchResults();
    toast('Не найдено. Примеры: 36-12 · 36400 12800 · Келли · оз. Киш · 166 38-02');
    return;
  }
  expandedGroupKey = null;
  const groups = groupMatches(matches);
  // Точное совпадение имени с группой дубликатов → показываем все точки разом
  const qn = normName(q);
  const exact = groups.find(g => normName(g.name) === qn && g.places.length > 1);
  if (exact) {
    expandedGroupKey = normName(exact.name) + '|' + exact.type;
    renderSearchResults(matches);
    gotoPlaceGroup(exact);
    return;
  }
  if (matches.length > 1) renderSearchResults(matches); // покажем варианты, а к первому уже переходим
  else hideSearchResults();
  gotoPlace(matches[0]);
}

/* ─────────── Инициализация ─────────── */

/**
 * Встроенная карта листа У-57 (лежит рядом с index.html).
 * Фиксированная геопривязка, измеренная по линиям сетки скана
 * (нумерация сверена с подписями на полях карты):
 *   • вертикальные линии (абсциссы Y): номера 00…27, шаг 114.25 px,
 *     линия «00» проходит по px = 53.5, «27» — по px = 3138.25;
 *   • горизонтальные линии (ординаты X): номера 44…25 (убывают к югу/вниз),
 *     шаг 114.06 px, линия «44» проходит по py = 62, «25» — по py = 2229;
 *   • масштаб сетки: 1 квадрат = 1000 м (карта 1:25 000).
 * Ручная калибровка не требуется — сетка привязана жёстко.
 */
const BUILTIN_MAP_URL = 'img/map.png';
const CITY_LABELS_URL = 'img/city_labels.png';
const FIXED_GRID = {
  Y_FIRST: 0,  PX_FIRST: 53.5, STEP_X: 114.25, // px = PX_FIRST + (Y − Y_FIRST)·STEP_X
  X_FIRST: 44, PY_FIRST: 62,   STEP_Y: 114.06  // py = PY_FIRST + (X_FIRST − X)·STEP_Y
};

/** Применить жёсткую привязку: 4 угловые точки → аффинное преобразование. */
function applyFixedGrid() {
  const g = FIXED_GRID;
  const px = Y => g.PX_FIRST + (Y - g.Y_FIRST) * g.STEP_X;
  const py = X => g.PY_FIRST + (g.X_FIRST - X) * g.STEP_Y;
  App.cal.clear();
  for (const [X, Y] of [[25, 0], [25, 27], [44, 0], [44, 27]]) {
    App.cal.addPoint(px(Y), py(X), X, Y);
  }
  App.cal.metersPerSquare = 1000;
  App.cal.solve();
}

/** Загрузка встроенной карты из папки проекта (работает через dev-сервер). */
async function loadBuiltinMap() {
  const resp = await fetch(encodeURI(BUILTIN_MAP_URL));
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const blob = await resp.blob();
  const bmp = await createImageBitmap(blob);
  App.bitmap = bmp;
  App.imgW = bmp.width;
  App.imgH = bmp.height;
  App.imageKey = 'builtin:' + BUILTIN_MAP_URL;
  applyFixedGrid();
}

/** Отдельный прозрачный слой с исходными жёлтыми названиями городов. */
async function loadCityLabels() {
  try {
    const resp = await fetch(encodeURI(CITY_LABELS_URL));
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    App.cityLabelsBitmap = await createImageBitmap(await resp.blob());
    requestRender();
  } catch (err) {
    // Подписи — необязательный слой: чистая карта остаётся работоспособной.
    console.warn('Слой названий городов не загрузился:', err);
  }
}

/**
 * Базовая подложка листа (app/data/base_overlay.json): рамка документа,
 * надписи шапки и исходные рабочие обозначения. Рисуется постоянным слоем
 * под обстановкой на страницах карты; загрузка JSON-обстановок её
 * не затирает. Файл отсутствует/битый — просто работаем без подложки.
 */
async function loadBaseOverlay() {
  try {
    const resp = await fetch('data/base_overlay.json');
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    App.markers.loadBase(await resp.json());
    applyStudentName(); // фамилия уже могла быть введена до догрузки подложки
    requestRender();
  } catch (err) {
    console.warn('Базовая подложка не загрузилась:', err);
  }
}

function init() {
  App.canvas = $('map');
  App.ctx = App.canvas.getContext('2d');
  App.vp = new Viewport(App.canvas);
  App.cal = new Calibration();
  App.ruler = new Ruler(App.cal, App.vp);
  App.markers = new MarkerStore(App.cal, App.vp);
  App.markers.shared = location.pathname === "/shared";

  // Кнопки панели инструментов
  $('btnPan').addEventListener('click', () => setMode('pan'));
  $('btnRuler').addEventListener('click', () => {
    if (!App.cal.isReady) { toast('Сетка не привязана'); return; }
    setMode('ruler');
  });
  $('btnMarker').addEventListener('click', () => {
    if (!App.cal.isReady) { toast('Сетка не привязана'); return; }
    setMode(App.mode === 'marker' ? 'pan' : 'marker');
  });
  $('btnEraser').addEventListener('click', () =>
    setMode(App.mode === 'eraser' ? 'pan' : 'eraser'));
  $('btnUndo').addEventListener('click', () => History.undo());
  $('btnRedo').addEventListener('click', () => History.redo());

  $('btnFit').addEventListener('click', () => { App.vp.fit(App.imgW, App.imgH); requestRender(); });

  // ── Выпадающие меню тулбара: «Обстановка» и «Подписи» ──
  const openTbMenu = (btn, menu) => {
    const willOpen = menu.classList.contains('hidden');
    $('envMenu').classList.add('hidden');
    $('textMenu').classList.add('hidden');
    $('btnEnv').classList.remove('active');
    $('btnTextMenu').classList.toggle('active',
      !$('textMenu').classList.contains('hidden'));
    if (!willOpen) return;
    const us = App.uiScale || 1;
    const r = btn.getBoundingClientRect(); // визуальные координаты
    menu.classList.remove('hidden');
    const w = menu.offsetWidth * us, h = menu.offsetHeight * us;
    menu.style.left = (Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) / us) + 'px';
    menu.style.top = (Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8)) / us) + 'px';
    btn.classList.add('active');
  };
  const closeTbMenus = () => {
    $('envMenu').classList.add('hidden');
    $('textMenu').classList.add('hidden');
    $('btnEnv').classList.remove('active');
    $('btnTextMenu').classList.remove('active');
  };
  $('btnEnv').addEventListener('click', e => {
    e.stopPropagation();
    openTbMenu($('btnEnv'), $('envMenu'));
  });
  $('btnTextMenu').addEventListener('click', e => {
    e.stopPropagation();
    openTbMenu($('btnTextMenu'), $('textMenu'));
  });
  // клик мимо меню — закрыть (внутри меню клики не всплывают)
  $('envMenu').addEventListener('click', e => e.stopPropagation());
  $('textMenu').addEventListener('click', e => e.stopPropagation());
  document.addEventListener('click', closeTbMenus);
  // кнопки меню «Обстановка» — действие и закрытие меню
  $('envMenu').querySelectorAll('button').forEach(b =>
    b.addEventListener('click', closeTbMenus));

  // Меню «Подписи»: четыре независимых переключателя видимости.
  const syncTextMenu = () => {
    App.showText = !$('chkHideElems').checked;
    App.showBaseText = !$('chkHideMap').checked;
    App.showObjects = !$('chkHideObjects').checked;
    App.showCityLabels = !$('chkHideCities').checked;
    if (!App.showObjects) {
      App.selectedMarker = null;
      App.drawingShape = null;
      hideMarkerPop();
      hideLockPop();
    }
    $('btnTextMenu').classList.toggle('dim',
      !!$('textMenu').querySelector('input:checked'));
    requestRender();
  };
  $('chkHideElems').addEventListener('change', syncTextMenu);
  $('chkHideMap').addEventListener('change', syncTextMenu);
  $('chkHideObjects').addEventListener('change', syncTextMenu);
  $('chkHideCities').addEventListener('change', syncTextMenu);
  $('btnSearch').addEventListener('click', doSearch);
  // Живые подсказки названий по мере ввода (включая «название + квадрат»)
  $('searchInput').addEventListener('input', () => {
    const v = $('searchInput').value;
    expandedGroupKey = null;
    const psq = parsePlaceSquareQuery(v);
    if (psq) {
      const filtered = findPlaces(psq.name).filter(p => squareMatch(p, psq));
      if (filtered.length) { renderSearchResults(filtered); return; }
    }
    if (parseSearch(v)) { hideSearchResults(); return; }
    renderSearchResults(findPlaces(v));
  });
  $('searchInput').addEventListener('blur', () => {
    // задержка, чтобы успел сработать mousedown по пункту списка
    setTimeout(hideSearchResults, 150);
  });

  bindEvents();
  bindMarkerUI();
  bindMenuUI();
  loadBuiltinSymbols();
  buildSymbolPalette();
  bindPagesUI();
  renderPageTabs();
  applyUiScale(); // автомасштаб панелей под ширину окна
  loadBaseOverlay();
  loadCityLabels();

  setMode('pan');
  updateStatus();

  // Основная карта: загружаем «map.png» из папки проекта
  // и применяем жёсткую привязку сетки — никакой ручной калибровки.
  loadBuiltinMap()
    .then(() => {
      App.vp.fit(App.imgW, App.imgH);
      // Базовый меш сетки из js/gridmesh.js (зафиксированное положение)
      // или ровная аффинная сетка как фолбэк
      initBaseMesh();
      requestRender();
    })
    .catch(err => {
      // Фолбэк: файл недоступен (например, открыли index.html без сервера)
      console.warn('Встроенная карта не загрузилась:', err);
      App.bitmap = generateDemoMap();
      App.imgW = App.bitmap.width;
      App.imgH = App.bitmap.height;
      App.imageKey = 'demo';
      for (const p of demoCalibrationPoints()) App.cal.addPoint(p.px, p.py, p.X, p.Y);
      App.cal.metersPerSquare = 1000;
      App.cal.solve();
      App.vp.fit(App.imgW, App.imgH);
      requestRender();
      toast('Не удалось открыть «map.png» (' + err.message + '). ' +
            'Запустите приложение через «npm run dev»', 6000);
    });
}

init();
bindNetworkMenu();
