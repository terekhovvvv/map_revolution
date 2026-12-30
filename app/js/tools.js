/**
 * ═══════════════════════════════════════════════════════════════
 * Инструменты: Линейка (Ruler) и условные обозначения (MarkerStore).
 *
 * Все точки хранятся в КООРДИНАТАХ СЕТКИ (X, Y в квадратах), а не в
 * пикселях — тогда замеры и маркеры переживают перекалибровку карты.
 * Отрисовка выполняется в экранных координатах (после сброса трансформа),
 * чтобы толщина линий и размер значков не зависели от масштаба.
 *
 * Цепочка преобразований:
 *   сетка (X,Y) ──calibration──► пиксели изображения ──viewport──► экран
 * ═══════════════════════════════════════════════════════════════
 */

/* ───────────────────────── Линейка ───────────────────────── */

class Ruler {
  /**
   * @param {Calibration} cal — откалиброванная сетка (для перевода в метры)
   * @param {Viewport} vp
   */
  constructor(cal, vp) {
    this.cal = cal;
    this.vp = vp;
    /** @type {{X:number, Y:number}[]} вершины ломаной в координатах сетки */
    this.points = [];
    this.finished = false; // замер завершён (2×клик / Esc / ПКМ)
    /**
     * Завершённые замеры — остаются на карте как постоянные объекты,
     * пока их не удалят ластиком или кнопкой «Очистить замеры».
     * @type {{id:number, points:{X:number,Y:number}[]}[]}
     */
    this.saved = [];
    this._nextSavedId = 1;
  }

  clear() { this.points = []; this.finished = false; }
  clearSaved() { this.saved = []; }
  removeSaved(id) { this.saved = this.saved.filter(m => m.id !== id); }

  addPoint(X, Y) {
    if (this.finished) this.clear(); // новый замер поверх старого (старый уже в saved)
    this.points.push({ X, Y });
  }

  finish() {
    if (this.points.length > 1) {
      // завершённый замер сохраняется на карте как объект
      this.saved.push({
        id: this._nextSavedId++,
        points: this.points.map(p => ({ X: p.X, Y: p.Y }))
      });
    }
    if (this.points.length > 0) this.finished = true;
  }

  /* ─── Сериализация ─── */
  toJSON() {
    return this.saved.map(m => ({ id: m.id, points: m.points.map(p => ({ ...p })) }));
  }
  fromJSON(arr) {
    this.saved = [];
    for (const m of arr) {
      if (!Array.isArray(m.points)) continue;
      const pts = m.points
        .filter(p => Number.isFinite(p.X) && Number.isFinite(p.Y))
        .map(p => ({ X: p.X, Y: p.Y }));
      if (pts.length < 2) continue;
      const id = Number.isFinite(m.id) ? m.id : this._nextSavedId;
      this.saved.push({ id, points: pts });
      this._nextSavedId = Math.max(this._nextSavedId, id + 1);
    }
  }

  /** Длина одного сегмента в метрах. */
  static segMeters(a, b, mps) {
    const dN = (b.X - a.X) * mps; // составляющая «на север»
    const dE = (b.Y - a.Y) * mps; // составляющая «на восток»
    return Math.hypot(dN, dE);
  }

  /**
   * Дирекционный угол (азимут) сегмента: отсчёт от северного направления
   * по часовой стрелке, 0…360°.
   */
  static segAzimuth(a, b) {
    const dN = b.X - a.X, dE = b.Y - a.Y;
    return (Math.atan2(dE, dN) * 180 / Math.PI + 360) % 360;
  }

  /** Суммарная длина завершённых сегментов в метрах. */
  totalMeters() {
    const mps = this.cal.metersPerSquare;
    let sum = 0;
    for (let i = 1; i < this.points.length; i++)
      sum += Ruler.segMeters(this.points[i - 1], this.points[i], mps);
    return sum;
  }

  /** Красивое форматирование: метры → «1234 м» / «12,34 км». */
  static fmtMeters(m) {
    return m >= 10000
      ? (m / 1000).toFixed(2).replace('.', ',') + ' км'
      : Math.round(m) + ' м';
  }

  /**
   * Отрисовка ломаной в экранных координатах.
   * @param {CanvasRenderingContext2D} ctx
   * @param {{X:number,Y:number}|null} hover — «резиновый» сегмент к курсору
   */
  render(ctx, hover) {
    // Сначала — сохранённые замеры (под активным)
    for (const m of this.saved) this._renderPolyline(ctx, m.points, null, true);

    if (this.points.length === 0) return;
    this._renderPolyline(ctx, this.points, hover, true);
  }

  /**
   * Общая отрисовка замера: чёрный пунктир с белой подложкой,
   * подпись длины у каждого плеча; showTotal — итог у последней точки.
   * @param {{X:number,Y:number}[]} gridPts — точки в координатах сетки
   * @param {{X:number,Y:number}|null} hover — «резиновый» сегмент к курсору
   * @param {boolean} showTotal — рисовать пилюлю с общей длиной
   */
  _renderPolyline(ctx, gridPts, hover, showTotal) {
    const toScreen = g => {
      const p = this.cal.gridToPixel(g.X, g.Y);
      return this.vp.imageToScreen(p.x, p.y);
    };
    const pts = gridPts.map(toScreen);
    let fullGrid = gridPts;
    if (hover && !this.finished) {
      pts.push(toScreen(hover));
      fullGrid = [...gridPts, hover];
    }

    // Линия: белая подложка + чёрный пунктир поверх (читается на любом фоне)
    ctx.lineJoin = 'round';
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4; ctx.stroke();
    ctx.setLineDash([9, 6]);
    ctx.strokeStyle = '#1a1a1a'; ctx.lineWidth = 2; ctx.stroke();
    ctx.setLineDash([]);

    // Вершины
    for (const p of pts) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#1a1a1a'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    }

    // Подписи длин сегментов у середин
    const mps = this.cal.metersPerSquare;
    ctx.font = '12px "Segoe UI", sans-serif';
    let total = 0;
    for (let i = 1; i < fullGrid.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const seg = Ruler.segMeters(fullGrid[i - 1], fullGrid[i], mps);
      total += seg;
      const label = Ruler.fmtMeters(seg);
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(15,20,26,0.82)';
      ctx.beginPath(); ctx.roundRect(mx - w / 2, my - 19, w, 17, 4); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.fillText(label, mx, my - 6);
    }

    // Итоговая длина у последней точки
    if (showTotal && pts.length >= 2) {
      const last = pts[pts.length - 1];
      const label = Ruler.fmtMeters(total);
      ctx.textAlign = 'left';
      const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = 'rgba(15,20,26,0.82)';
      ctx.beginPath(); ctx.roundRect(last.x + 8, last.y - 24, w, 17, 4); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(label, last.x + 13, last.y - 12);
    }
  }
}

/* ───────────────────── Условные обозначения ───────────────────── */

const MARKER_COLORS = {
  red:    '#e5484d',
  blue:   '#3a86ff',
  green:  '#2f9e44',
  black:  '#222222',
  // дополнительные цвета радуги (скрытый ряд палитры)
  orange: '#f76707',
  yellow: '#ffd43b',
  cyan:   '#74c0fc',
  purple: '#9775fa'
};

const MARKER_TYPE_NAMES = {
  point: 'Точка', hq: 'Штаб', vehicle: 'Техника',
  obstacle: 'Препятствие', obs: 'НП', text: 'Текст'
};

/**
 * Фигуры, рисуемые протяжкой мыши (как в Paint):
 * прямая, прямоугольник, эллис (окружность), треугольник.
 * Хранятся двумя углами рамки в координатах сетки (X1,Y1)-(X2,Y2).
 */
const SHAPE_NAMES = {
  line: 'Линия', rect: 'Прямоугольник',
  ellipse: 'Эллипс', triangle: 'Треугольник',
  arrow: 'Стрелка', pencil: 'Карандаш'
};

class MarkerStore {
  constructor(cal, vp) {
    this.cal = cal;
    this.vp = vp;
    /** @type {{id:number,type:string,color:string,X:number,Y:number,label:string}[]} */
    this.markers = [];
    /** @type {{id:number,shape:string,color:string,X1:number,Y1:number,X2:number,Y2:number,label:string}[]} */
    this.shapes = [];
    /**
     * Базовая подложка (app/data/base_overlay.json): постоянный слой
     * под пользовательской обстановкой. Не редактируется, не попадает
     * в hit-test / историю / экспорт, переживает загрузку JSON.
     */
    this.base = { markers: [], shapes: [] };
    /**
     * Библиотека пользовательских знаков (PNG), загруженных пользователем.
     * @type {{key:string,name:string,dataUrl:string,w:number,h:number,img:HTMLImageElement}[]}
     */
    this.symbols = [];
    this._nextSymId = 1;
    this._nextId = 1;
  }

  /* ─── Библиотека пользовательских знаков ─── */

  /**
   * Добавить PNG-знак в палитру.
   * @param {string} group — имя папки-источника (подраздел палитры); '' — без группы
   * @returns {object|null} запись знака (с key) или null при ошибке
   */
  addSymbol(name, dataUrl, key = null, group = '') {
    const s = {
      key: key || 'sym' + this._nextSymId++,
      name, dataUrl, group, img: new Image(), w: 0, h: 0
    };
    s.img.onload = () => {
      s.w = s.img.naturalWidth; s.h = s.img.naturalHeight;
      if (typeof requestRender === 'function') requestRender();
    };
    s.img.src = dataUrl;
    this.symbols.push(s);
    return s;
  }

  symbolByKey(key) { return this.symbols.find(s => s.key === key); }

  /** Удалить знак из палитры вместе со всеми его установками на карте. */
  removeSymbol(key) {
    const s = this.symbolByKey(key);
    if (s && s.builtin) return; // встроенные знаки не удаляются
    this.symbols = this.symbols.filter(s => s.key !== key);
    this.markers = this.markers.filter(m => m.symbol !== key);
  }

  symbolsToJSON() {
    // встроенные знаки не сериализуем: они подгружаются из комплекта программы
    return this.symbols.filter(s => !s.builtin)
      .map(s => ({ key: s.key, name: s.name, dataUrl: s.dataUrl, group: s.group || '' }));
  }
  /** Заменяет палитру содержимым файла; встроенные знаки сохраняются. */
  symbolsFromJSON(arr) {
    this.symbols = this.symbols.filter(s => s.builtin);
    for (const s of arr) {
      if (typeof s.dataUrl !== 'string' || !s.dataUrl.startsWith('data:image/')) continue;
      const rec = this.addSymbol(
        typeof s.name === 'string' && s.name ? s.name : 'Знак', s.dataUrl,
        typeof s.key === 'string' && s.key ? s.key : null,
        typeof s.group === 'string' ? s.group : '');
      const m = rec.key.match(/^sym(\d+)$/);
      if (m) this._nextSymId = Math.max(this._nextSymId, +m[1] + 1);
    }
  }

  allocateId() {
    if (!this.shared) return this._nextId++;
    const [hi, lo] = crypto.getRandomValues(new Uint32Array(2));
    return (hi & 0xfffff) * 4294967296 + lo + 1;
  }

  add(type, color, X, Y, label = '') {
    const m = { id: this.allocateId(), type, color, X, Y, label };
    this.markers.push(m);
    return m;
  }

  /** Добавить фигуру по двум углам рамки (координаты сетки). */
  addShape(shape, color, X1, Y1, X2, Y2, label = '') {
    const s = { id: this.allocateId(), shape, color, X1, Y1, X2, Y2, label };
    this.shapes.push(s);
    return s;
  }

  /** Добавить ломаную «карандаш» (массив точек сетки {X,Y}). */
  addPencil(color, pts, label = '') {
    const s = { id: this.allocateId(), shape: 'pencil', color,
      pts: pts.map(p => ({ X: p.X, Y: p.Y })), label };
    this.shapes.push(s);
    return s;
  }

  remove(id) {
    this.markers = this.markers.filter(m => m.id !== id);
    this.shapes = this.shapes.filter(s => s.id !== id);
  }

  clear() { this.markers = []; this.shapes = []; }

  byId(id) {
    return this.markers.find(m => m.id === id) ||
           this.shapes.find(s => s.id === id) || undefined;
  }

  /** Экранная позиция маркера. */
  screenPos(m) {
    const p = this.cal.gridToPixel(m.X, m.Y);
    return this.vp.imageToScreen(p.x, p.y);
  }

  /** Экранные координаты двух углов рамки фигуры (для ломаной — её bbox). */
  shapeScreenPts(s) {
    if (s.shape === 'pencil') {
      const pts = this.pencilScreenPts(s);
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const p of pts) {
        minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
        miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
      }
      return [{ x: minx, y: miny }, { x: maxx, y: maxy }];
    }
    const a = this.cal.gridToPixel(s.X1, s.Y1);
    const b = this.cal.gridToPixel(s.X2, s.Y2);
    return [this.vp.imageToScreen(a.x, a.y), this.vp.imageToScreen(b.x, b.y)];
  }

  /** Экранные координаты всех точек ломаной «карандаш». */
  pencilScreenPts(s) {
    return s.pts.map(g => {
      const p = this.cal.gridToPixel(g.X, g.Y);
      return this.vp.imageToScreen(p.x, p.y);
    });
  }

  /** Экранная ширина пользовательского знака в px (size — в квадратах сетки). */
  customScreenSize(m) {
    return Math.max((m.size || 0.5) * this.cal.pixelsPerSquare() * this.vp.scale, 8);
  }

  /**
   * Попадание курсора по маркеру или фигуре (знаки — в радиусе 14 экранных px).
   * skipLocked — пропускать зафиксированные замком объекты (ластик,
   * режим обозначений): по ним клик «проходит насквозь».
   */
  hitTest(sx, sy, skipLocked = false) {
    for (let i = this.markers.length - 1; i >= 0; i--) {
      const m = this.markers[i];
      if (skipLocked && m.locked) continue;
      const p = this.screenPos(m);
      // курсор в систему знака: обратный поворот вокруг его центра
      let hx = sx, hy = sy;
      if (m.rot) {
        const q = MarkerStore._rotPt(sx, sy, p.x, p.y, -m.rot);
        hx = q.x; hy = q.y;
      }
      if (m.type === 'text' && m.label) {
        // текстовая метка: попадание по реальной рамке текста (measureText)
        const tm = this.textMetrics(m);
        if (Math.abs(hx - p.x) <= tm.w / 2 + 6 && Math.abs(hy - p.y) <= tm.h / 2 + 6) return m;
        continue;
      }
      const r = m.type === 'custom' ? Math.max(14, this.customScreenSize(m) / 2) : 14;
      if (Math.hypot(p.x - hx, p.y - hy) <= r) return m;
    }
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      if (skipLocked && s.locked) continue;
      // курсор в систему фигуры: обратный поворот вокруг центра рамки
      let hx = sx, hy = sy;
      if (s.rot) {
        const c = this.rotCenter(s);
        const q = MarkerStore._rotPt(sx, sy, c.x, c.y, -s.rot);
        hx = q.x; hy = q.y;
      }
      if (s.shape === 'pencil') {
        // ломаная: попадание по любому сегменту (допуск 8 px)
        const pts = this.pencilScreenPts(s);
        for (let k = 1; k < pts.length; k++)
          if (MarkerStore._segDist(pts[k - 1], pts[k], hx, hy) <= 8) return s;
        continue;
      }
      const [p1, p2] = this.shapeScreenPts(s);
      if (MarkerStore._hitShape(s.shape, p1, p2, hx, hy))
        return s;
    }
    return null;
  }

  /* ─── Z-порядок: фигуры рисуются под знаками, внутри массива
         верхним считается последний элемент ─── */

  /** Вернуть массив, в котором лежит объект (markers или shapes). */
  _arrOf(id) {
    if (this.markers.some(m => m.id === id)) return this.markers;
    if (this.shapes.some(s => s.id === id)) return this.shapes;
    return null;
  }

  /** На передний план: объект становится верхним среди своего типа. */
  bringToFront(id) {
    const arr = this._arrOf(id);
    if (!arr) return false;
    const i = arr.findIndex(o => o.id === id);
    if (i < 0 || i === arr.length - 1) return false;
    arr.push(arr.splice(i, 1)[0]);
    return true;
  }

  /** На задний план: объект становится нижним среди своего типа. */
  sendToBack(id) {
    const arr = this._arrOf(id);
    if (!arr) return false;
    const i = arr.findIndex(o => o.id === id);
    if (i <= 0) return false;
    arr.unshift(arr.splice(i, 1)[0]);
    return true;
  }

  /* ─── Сериализация ─── */
  toJSON() {
    return this.markers.map(m => ({ ...m }));
  }
  fromJSON(arr) {
    this.markers = [];
    this._nextId = 1;
    for (const m of arr) {
      if (!Number.isFinite(m.X) || !Number.isFinite(m.Y)) continue;
      const id = Number.isFinite(m.id) ? m.id : this._nextId;
      if (m.type === 'custom') {
        // пользовательский знак: нужен символ из палитры (грузится до маркеров)
        if (!this.symbolByKey(m.symbol)) continue;
        const crec = {
          id, type: 'custom', symbol: m.symbol, color: '',
          X: m.X, Y: m.Y,
          size: Number.isFinite(m.size) && m.size > 0 ? m.size : 0.5,
          label: typeof m.label === 'string' ? m.label : ''
        };
        if (Number.isFinite(m.rot)) crec.rot = m.rot;
        if (m.locked) crec.locked = true;
        // позиция и размер подписи, заданные вручную
        if (Number.isFinite(m.labelGX)) crec.labelGX = m.labelGX;
        if (Number.isFinite(m.labelGY)) crec.labelGY = m.labelGY;
        if (Number.isFinite(m.labelScale)) crec.labelScale = m.labelScale;
        this.markers.push(crec);
      } else {
        const rec = {
          id,
          type: MARKER_TYPE_NAMES[m.type] ? m.type : 'point',
          color: MARKER_COLORS[m.color] ? m.color : 'red',
          X: m.X, Y: m.Y,
          label: typeof m.label === 'string' ? m.label : ''
        };
        // у текстовой метки хранится размер (высота шрифта в квадратах сетки)
        if (rec.type === 'text' && Number.isFinite(m.size) && m.size > 0) rec.size = m.size;
        // и признак отключённой чёрной обводки
        if (rec.type === 'text' && m.outline === false) rec.outline = false;
        // и стиль: шрифт, жирный/курсив/подчёркнутый
        if (rec.type === 'text') {
          if (m.font === 'times') rec.font = 'times';
          if (m.bold === false) rec.bold = false;
          if (m.italic) rec.italic = true;
          if (m.underline) rec.underline = true;
        }
        // угол поворота знака (рад)
        if (Number.isFinite(m.rot)) rec.rot = m.rot;
        // замок: объект не выделяется и не редактируется в режиме обозначений
        if (m.locked) rec.locked = true;
        // позиция и размер подписи, заданные вручную
        if (Number.isFinite(m.labelGX)) rec.labelGX = m.labelGX;
        if (Number.isFinite(m.labelGY)) rec.labelGY = m.labelGY;
        if (Number.isFinite(m.labelScale)) rec.labelScale = m.labelScale;
        this.markers.push(rec);
      }
      this._nextId = Math.max(this._nextId, id + 1);
    }
  }

  toJSONShapes() {
    return this.shapes.map(s => ({ ...s }));
  }
  fromJSONShapes(arr) {
    for (const s of arr) {
      if (!SHAPE_NAMES[s.shape]) continue;
      if (s.shape === 'pencil') {
        // ломаная: массив точек вместо углов рамки
        if (!Array.isArray(s.pts)) continue;
        const pts = s.pts
          .filter(p => Number.isFinite(p.X) && Number.isFinite(p.Y))
          .map(p => ({ X: p.X, Y: p.Y }));
        if (pts.length < 2) continue;
        const pid = Number.isFinite(s.id) ? s.id : this._nextId;
        const prec = {
          id: pid, shape: 'pencil',
          color: MARKER_COLORS[s.color] ? s.color : 'red',
          pts, label: typeof s.label === 'string' ? s.label : ''
        };
        if (Number.isFinite(s.rot)) prec.rot = s.rot;
        if (s.locked) prec.locked = true;
        // позиция и размер подписи, заданные вручную
        if (Number.isFinite(s.labelGX)) prec.labelGX = s.labelGX;
        if (Number.isFinite(s.labelGY)) prec.labelGY = s.labelGY;
        if (Number.isFinite(s.labelScale)) prec.labelScale = s.labelScale;
        this.shapes.push(prec);
        this._nextId = Math.max(this._nextId, pid + 1);
        continue;
      }
      if (![s.X1, s.Y1, s.X2, s.Y2].every(Number.isFinite)) continue;
      const id = Number.isFinite(s.id) ? s.id : this._nextId;
      const srec = {
        id,
        shape: s.shape,
        color: MARKER_COLORS[s.color] ? s.color : 'red',
        X1: s.X1, Y1: s.Y1, X2: s.X2, Y2: s.Y2,
        label: typeof s.label === 'string' ? s.label : ''
      };
      if (Number.isFinite(s.rot)) srec.rot = s.rot;
      if (s.locked) srec.locked = true;
      // позиция и размер подписи, заданные вручную
      if (Number.isFinite(s.labelGX)) srec.labelGX = s.labelGX;
      if (Number.isFinite(s.labelGY)) srec.labelGY = s.labelGY;
      if (Number.isFinite(s.labelScale)) srec.labelScale = s.labelScale;
      this.shapes.push(srec);
      this._nextId = Math.max(this._nextId, id + 1);
    }
  }

  /**
   * Загрузить базовую подложку из разобранного JSON (формат как у снапшота).
   * Валидация переиспользуется из fromJSON/fromJSONShapes на временных
   * массивах, чтобы не дублировать проверки полей.
   */
  loadBase(data) {
    const keepM = this.markers, keepS = this.shapes, keepId = this._nextId;
    this.markers = []; this.shapes = []; this._nextId = 1;
    this.fromJSON(Array.isArray(data.markers) ? data.markers : []);
    this.fromJSONShapes(Array.isArray(data.shapes) ? data.shapes : []);
    this.base = { markers: this.markers, shapes: this.shapes };
    this.markers = keepM; this.shapes = keepS; this._nextId = keepId;
  }

  /**
   * Отрисовка всех фигур и знаков в экранных координатах.
   * Фигуры рисуются под знаками (знаки остаются «поверх» обстановки).
   * @param {number|null} selectedId — подсветка выбранного объекта
   * @param {{showText?: boolean, base?: boolean}} [opts] — showText=false
   *   скрывает весь текст (подписи под фигурами/знаками и сами текстовые
   *   метки); base=true рисует постоянную подложку вместо обстановки
   */
  render(ctx, selectedId, { showText = true, base = false } = {}) {
    const shapes = base ? this.base.shapes : this.shapes;
    const markers = base ? this.base.markers : this.markers;
    for (const s of shapes) {
      const [p1, p2] = this.shapeScreenPts(s);
      const minx = Math.min(p1.x, p2.x), maxx = Math.max(p1.x, p2.x);
      const miny = Math.min(p1.y, p2.y), maxy = Math.max(p1.y, p2.y);
      if (maxx < -60 || minx > this.vp.w + 60 || maxy < -60 || miny > this.vp.h + 60) continue;
      const c = MARKER_COLORS[s.color] || '#e5484d';
      ctx.save();
      if (s.rot) { // поворот вокруг центра рамки (экранные координаты)
        const rcx = (minx + maxx) / 2, rcy = (miny + maxy) / 2;
        ctx.translate(rcx, rcy); ctx.rotate(s.rot); ctx.translate(-rcx, -rcy);
      }
      if (s.shape === 'pencil')
        MarkerStore._drawPencil(ctx, this.pencilScreenPts(s), c,
          { selected: s.id === selectedId });
      else
        MarkerStore.drawShape(ctx, s.shape, p1, p2, c, { selected: s.id === selectedId });
      ctx.restore();

      // Подпись под фигурой: якорь под объектом + пользовательские
      // смещение (перетаскивание) и множитель размера (ручка)
      if (s.label && showText) {
        const lm = this.labelMetrics(s);
        const lp = this.labelPos(s);
        MarkerStore._drawLabelPill(ctx, s.label, lp.x, lp.y, lm.fontPx);
        if (s.id === selectedId) MarkerStore._drawLabelHandle(ctx, this.labelBox(s));
      }
    }

    for (const m of markers) {
      const p = this.screenPos(m);
      const isCustom = m.type === 'custom';
      const isText = m.type === 'text' && m.label; // текст рисуется самим текстом
      const tm = isText ? this.textMetrics(m) : null;
      const pad = isCustom ? this.customScreenSize(m)
        : isText ? Math.max(tm.w, tm.h, tm.fontPx)
        : 60;
      if (p.x < -pad || p.y < -pad || p.x > this.vp.w + pad || p.y > this.vp.h + pad) continue;
      let selR = 18;    // радиус рамки выбранного (круг — для точечных знаков)
      let selW = 0, selH = 0; // рамка выбранного текста (прямоугольник)

      if (isCustom) {
        // Пользовательский PNG-знак: размер привязан к масштабу карты
        const sym = this.symbolByKey(m.symbol);
        const wS = this.customScreenSize(m);
        const hS = sym && sym.h ? wS * sym.h / sym.w : wS;
        ctx.save();
        if (m.rot) { // поворот вокруг центра знака
          ctx.translate(p.x, p.y); ctx.rotate(m.rot); ctx.translate(-p.x, -p.y);
        }
        if (sym && sym.img.complete && sym.img.naturalWidth) {
          ctx.drawImage(sym.img, p.x - wS / 2, p.y - hS / 2, wS, hS);
        } else {
          // заглушка, пока картинка не догрузилась
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
          ctx.strokeRect(p.x - wS / 2, p.y - hS / 2, wS, hS);
          ctx.setLineDash([]);
        }
        ctx.restore();
        selR = wS / 2 + 6;
      } else if (isText) {
        // Текстовая метка (как в draw.io): на карте — сам текст,
        // размер в квадратах сетки → масштабируется вместе с картой.
        // Шрифт/начертание — из карточки (Arial / Times New Roman, Ж/К/Ч).
        if (showText) { // галочка «Подписи» снята — текст не рисуем
        const c = MARKER_COLORS[m.color] || '#e5484d';
        ctx.save();
        ctx.translate(p.x, p.y);
        if (m.rot) ctx.rotate(m.rot); // поворот вокруг центра текста
        ctx.font = MarkerStore._fontCss(m, tm.fontPx);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        tm.lines.forEach((ln, i) => {
          const ly = (i - (tm.lines.length - 1) / 2) * tm.lineH;
          if (m.outline !== false) { // чёрную обводку можно отключить в карточке
            ctx.lineWidth = Math.max(tm.fontPx / 7, 2);
            ctx.strokeStyle = 'rgba(15,20,26,0.85)';
            ctx.strokeText(ln, 0, ly);
          }
          ctx.fillStyle = c;
          ctx.fillText(ln, 0, ly);
          if (m.underline) { // подчёркивание (canvas его не умеет — рисуем линию)
            const uw = ctx.measureText(ln).width;
            ctx.beginPath();
            ctx.moveTo(-uw / 2, ly + tm.fontPx * 0.45);
            ctx.lineTo(uw / 2, ly + tm.fontPx * 0.45);
            ctx.lineWidth = Math.max(tm.fontPx / 12, 1.2);
            ctx.strokeStyle = c;
            ctx.stroke();
          }
        });
        ctx.restore();
        } // showText
        selW = tm.w; selH = tm.h; // рамка выделения — прямоугольник по тексту
      } else {
        const c = MARKER_COLORS[m.color] || '#e5484d';
        ctx.save();
        ctx.translate(p.x, p.y);
        if (m.rot) ctx.rotate(m.rot); // поворот вокруг центра знака
        MarkerStore._drawGlyph(ctx, m.type, c);
        ctx.restore();
      }

      // Подпись под значком (у текстовой метки подпись = сам текст):
      // якорь + пользовательские смещение и множитель размера
      if (m.label && !isText && showText) {
        const lm = this.labelMetrics(m);
        const lp = this.labelPos(m);
        MarkerStore._drawLabelPill(ctx, m.label, lp.x, lp.y, lm.fontPx);
        if (m.id === selectedId) MarkerStore._drawLabelHandle(ctx, this.labelBox(m));
      }

      // Рамка выбранного объекта: яркая — тёмная подложка + золотой пунктир.
      // У знака (PNG) и текста — квадрат по габаритам (как рамка у фигур),
      // у остальных точечных маркеров — круг.
      if (m.id === selectedId) {
        if (isCustom) {
          const sym = this.symbolByKey(m.symbol);
          const wS = this.customScreenSize(m);
          const hS = sym && sym.w ? wS * sym.h / sym.w : wS;
          ctx.save();
          ctx.translate(p.x, p.y);
          if (m.rot) ctx.rotate(m.rot);
          const rx = -wS / 2 - 6, ry = -hS / 2 - 6, rw = wS + 12, rh = hS + 12;
          ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 5.5;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.6;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.setLineDash([]);
          ctx.restore();
        } else if (isText) {
          ctx.save();
          ctx.translate(p.x, p.y);
          if (m.rot) ctx.rotate(m.rot);
          const rx = -selW / 2 - 6, ry = -selH / 2 - 6, rw = selW + 12, rh = selH + 12;
          ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 5.5;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.6;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.setLineDash([]);
          ctx.restore();
        } else {
          ctx.beginPath(); ctx.arc(p.x, p.y, selR, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 5.5; ctx.stroke();
          ctx.setLineDash([6, 4]);
          ctx.beginPath(); ctx.arc(p.x, p.y, selR, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.6; ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    // Ручка вращения у выбранного объекта (тянуть мышью):
    // крупная золотая ручка с тёмной обводкой — заметна на любом фоне
    if (selectedId != null) {
      const sel = this.byId(selectedId);
      const h = sel && this.rotationHandle(sel);
      if (h) {
        ctx.save();
        // стебель от верхней кромки объекта к ручке
        const k = h.halfH / (h.halfH + 26);
        ctx.beginPath();
        ctx.moveTo(h.cx + (h.x - h.cx) * k, h.cy + (h.y - h.cy) * k);
        ctx.lineTo(h.x, h.y);
        ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 4.5; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(h.cx + (h.x - h.cx) * k, h.cy + (h.y - h.cy) * k);
        ctx.lineTo(h.x, h.y);
        ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.4; ctx.stroke();
        // сама ручка
        ctx.beginPath(); ctx.arc(h.x, h.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd54a'; ctx.fill();
        ctx.strokeStyle = 'rgba(15,20,26,0.95)'; ctx.lineWidth = 2.6; ctx.stroke();
        // стрелочка «вращения» внутри ручки
        ctx.beginPath(); ctx.arc(h.x, h.y, 4, -2.4, 1.2);
        ctx.strokeStyle = 'rgba(15,20,26,0.95)'; ctx.lineWidth = 1.6; ctx.stroke();
        ctx.restore();
      }
      // Ручки размера по рамке выбранного объекта (квадратики):
      // у фигур — 8 (у линии/стрелки 2), у знаков — 4 угловые
      if (sel) {
        for (const hh of this.resizeHandles(sel)) {
          ctx.beginPath(); ctx.rect(hh.x - 4.5, hh.y - 4.5, 9, 9);
          ctx.fillStyle = '#ffd54a'; ctx.fill();
          ctx.strokeStyle = 'rgba(15,20,26,0.95)'; ctx.lineWidth = 2; ctx.stroke();
        }
      }
    }
  }

  /** Центр вращения объекта в экранных координатах. */
  rotCenter(m) {
    if (m.shape) {
      const [p1, p2] = this.shapeScreenPts(m);
      return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    }
    return this.screenPos(m);
  }

  /* ─── Подпись объекта: метрики, позиция, рамка ─── */

  /**
   * Метрики подписи: авто-размер от габаритов объекта (привязан к карте)
   * × пользовательский множитель labelScale (ручка у рамки подписи).
   */
  labelMetrics(m) {
    const k = m.labelScale || 1;
    let fontPx;
    if (m.shape) {
      const [p1, p2] = this.shapeScreenPts(m);
      fontPx = Math.max(9, Math.min(Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y)) * 0.18) * k;
    } else if (m.type === 'custom') {
      const sym = this.symbolByKey(m.symbol);
      const wS = this.customScreenSize(m);
      const hS = sym && sym.h ? wS * sym.h / sym.w : wS;
      fontPx = Math.max(9, hS * 0.22) * k;
    } else {
      fontPx = 13 * k;
    }
    const ctx = MarkerStore._measureCtx();
    ctx.font = `bold ${Math.round(fontPx)}px Arial, sans-serif`;
    const lines = MarkerStore._lines(m.label || '');
    let w = 0;
    for (const ln of lines) w = Math.max(w, ctx.measureText(ln).width);
    const lineH = fontPx * 1.15;
    return { fontPx, lines, lineH, w, h: lines.length * lineH };
  }

  /** Якорь объекта в координатах сетки (для относительной привязки подписи). */
  gridAnchor(m) {
    if (m.shape) {
      if (m.shape === 'pencil') {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of m.pts) {
          if (p.X < minX) minX = p.X;
          if (p.Y < minY) minY = p.Y;
          if (p.X > maxX) maxX = p.X;
          if (p.Y > maxY) maxY = p.Y;
        }
        return { X: (minX + maxX) / 2, Y: (minY + maxY) / 2 };
      }
      return { X: (m.X1 + m.X2) / 2, Y: (m.Y1 + m.Y2) / 2 };
    }
    return { X: m.X, Y: m.Y };
  }

  /**
   * Позиция подписи (центр по X, верх рамки) в экранных координатах.
   * Если пользователь перетащил подпись, её положение хранится как
   * смещение (labelGX/labelGY, в квадратах сетки) ОТНОСИТЕЛЬНО якоря
   * объекта и проецируется через калибровку — подпись едет вместе
   * с объектом и точно следует за курсором даже на искажённых
   * участках сетки. Иначе — якорь по умолчанию под объектом.
   */
  labelPos(m) {
    if (Number.isFinite(m.labelGX) && Number.isFinite(m.labelGY)) {
      const a = this.gridAnchor(m);
      const px = this.cal.gridToPixel(a.X + m.labelGX, a.Y + m.labelGY);
      return this.vp.imageToScreen(px.x, px.y);
    }
    if (m.shape) {
      const [p1, p2] = this.shapeScreenPts(m);
      return { x: (p1.x + p2.x) / 2, y: Math.max(p1.y, p2.y) + 6 };
    }
    const p = this.screenPos(m);
    let dy = 15;
    if (m.type === 'custom') {
      const sym = this.symbolByKey(m.symbol);
      const wS = this.customScreenSize(m);
      const hS = sym && sym.h ? wS * sym.h / sym.w : wS;
      dy = hS / 2 + 4;
    }
    return { x: p.x, y: p.y + dy };
  }

  /** Рамка подписи в экранных координатах (хит-тест перетаскивания/ручки). */
  labelBox(m) {
    if (!m.label) return null;
    const tm = this.labelMetrics(m);
    const p = this.labelPos(m);
    return { x: p.x - tm.w / 2, y: p.y, w: tm.w, h: tm.h, cx: p.x, cy: p.y + tm.h / 2 };
  }

  /**
   * Экранная позиция ручки вращения (над объектом, с учётом m.rot)
   * или null, если объект зафиксирован замком.
   * Ручка стоит в 26 px над ВЕРХНЕЙ КРОМКОЙ объекта (а не над центром
   * по длинной стороне) — у широких фигур не «улетает» далеко вверх.
   * Возвращает {x, y, cx, cy, edge, halfH}: ручка + центр + радиусы.
   */
  rotationHandle(m) {
    if (m.locked) return null;
    const c = this.rotCenter(m);
    let edge, halfH;
    if (m.shape) {
      const [p1, p2] = this.shapeScreenPts(m);
      edge = Math.max(Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y)) / 2;
      halfH = Math.abs(p2.y - p1.y) / 2;
    } else if (m.type === 'custom') {
      const sym = this.symbolByKey(m.symbol);
      const wS = this.customScreenSize(m);
      halfH = sym && sym.w ? (wS * sym.h / sym.w) / 2 : wS / 2;
      edge = Math.max(wS / 2, halfH);
    } else if (m.type === 'text') {
      const tm = this.textMetrics(m);
      halfH = tm.h / 2;
      edge = Math.max(tm.w / 2, halfH);
    } else {
      edge = 16; halfH = 12;
    }
    const d = halfH + 26; // ручка в 26 px над верхней кромкой объекта
    const a = (m.rot || 0) - Math.PI / 2; // «вверх» с учётом поворота
    return {
      x: c.x + d * Math.cos(a), y: c.y + d * Math.sin(a),
      cx: c.x, cy: c.y, edge, halfH
    };
  }

  /**
   * Ручки изменения размера выбранного объекта (экранные координаты,
   * с учётом поворота). Для линии/стрелки — две конечные точки,
   * для остальных фигур — 8 ручек рамки (углы + середины сторон),
   * для знаков (PNG) и текста — 4 угловые ручки (масштаб равномерный).
   * У зафиксированного замком объекта ручек нет.
   */
  resizeHandles(s) {
    if (s.locked) return [];
    const c = this.rotCenter(s);
    const rot = pt => s.rot ? MarkerStore._rotPt(pt.x, pt.y, c.x, c.y, s.rot) : pt;
    if (!s.shape) {
      let hw, hh;
      if (s.type === 'custom') {
        const sym = this.symbolByKey(s.symbol);
        const wS = this.customScreenSize(s);
        const hS = sym && sym.w ? wS * sym.h / sym.w : wS;
        hw = wS / 2; hh = hS / 2;
      } else if (s.type === 'text') {
        const tm = this.textMetrics(s);
        hw = tm.w / 2; hh = tm.h / 2;
      } else return [];
      return [
        { id: 'nw', x: c.x - hw, y: c.y - hh }, { id: 'ne', x: c.x + hw, y: c.y - hh },
        { id: 'se', x: c.x + hw, y: c.y + hh }, { id: 'sw', x: c.x - hw, y: c.y + hh }
      ].map(h => ({ id: h.id, ...rot(h) }));
    }
    if (s.shape === 'line' || s.shape === 'arrow') {
      const [p1, p2] = this.shapeScreenPts(s);
      return [{ id: 'p1', ...rot(p1) }, { id: 'p2', ...rot(p2) }];
    }
    const [p1, p2] = this.shapeScreenPts(s);
    const x0 = Math.min(p1.x, p2.x), x1 = Math.max(p1.x, p2.x);
    const y0 = Math.min(p1.y, p2.y), y1 = Math.max(p1.y, p2.y);
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    return [
      { id: 'nw', x: x0, y: y0 }, { id: 'n', x: xm, y: y0 },
      { id: 'ne', x: x1, y: y0 }, { id: 'e', x: x1, y: ym },
      { id: 'se', x: x1, y: y1 }, { id: 's', x: xm, y: y1 },
      { id: 'sw', x: x0, y: y1 }, { id: 'w', x: x0, y: ym }
    ].map(h => ({ id: h.id, ...rot(h) }));
  }

  /**
   * Растянуть/сжать объект ручкой рамки: g — положение ручки в сетке,
   * orig — геометрия до начала жеста (X1..Y2 или pts для ломаной,
   * {size} для знака).
   * Экранная вертикаль ≈ сеточный X (вверх = больший X), горизонталь ≈ Y.
   */
  resizeShape(s, handle, g, orig) {
    const MIN = 0.02; // минимальный размер рамки, квадрата сетки
    if (!s.shape && s.type === 'custom') {
      // Знак (PNG): равномерный масштаб — новый размер пропорционален
      // отношению расстояния курсора от центра к расстоянию угла рамки
      const sym = this.symbolByKey(s.symbol);
      const aspect = sym && sym.w ? sym.h / sym.w : 1;
      const d0 = Math.hypot(orig.size / 2, orig.size * aspect / 2) || 1e-9;
      const d1 = Math.hypot(g.X - s.X, g.Y - s.Y);
      s.size = Math.max(0.05, orig.size * d1 / d0); // минимум 50 м
      return;
    }
    if (!s.shape && s.type === 'text') {
      // Текст: равномерный масштаб за угловую ручку — как у знака,
      // но диагональ рамки считается по реальным метрикам при исходном размере
      const saved = s.size; s.size = orig.size;
      const tm0 = this.textMetrics(s);
      s.size = saved;
      const pps = this.cal.pixelsPerSquare() * this.vp.scale;
      const d0 = Math.hypot(tm0.w / 2, tm0.h / 2) / pps || 1e-9; // полудиагональ, квадраты
      const d1 = Math.hypot(g.X - s.X, g.Y - s.Y);
      s.size = Math.max(0.05, orig.size * d1 / d0); // минимум 50 м
      return;
    }
    if (handle === 'p1') { s.X1 = g.X; s.Y1 = g.Y; return; }
    if (handle === 'p2') { s.X2 = g.X; s.Y2 = g.Y; return; }
    // исходная нормализованная рамка
    let ox0, ox1, oy0, oy1;
    if (s.shape === 'pencil') {
      ox0 = Math.min(...orig.pts.map(p => p.X));
      ox1 = Math.max(...orig.pts.map(p => p.X));
      oy0 = Math.min(...orig.pts.map(p => p.Y));
      oy1 = Math.max(...orig.pts.map(p => p.Y));
    } else {
      ox0 = Math.min(orig.X1, orig.X2); ox1 = Math.max(orig.X1, orig.X2);
      oy0 = Math.min(orig.Y1, orig.Y2); oy1 = Math.max(orig.Y1, orig.Y2);
    }
    // новая рамка: n/s тянут X (вертикаль экрана), w/e тянут Y
    let nx0 = ox0, nx1 = ox1, ny0 = oy0, ny1 = oy1;
    if (handle.includes('n')) nx1 = Math.max(g.X, ox0 + MIN);
    if (handle.includes('s')) nx0 = Math.min(g.X, ox1 - MIN);
    if (handle.includes('e')) ny1 = Math.max(g.Y, oy0 + MIN);
    if (handle.includes('w')) ny0 = Math.min(g.Y, oy1 - MIN);
    if (s.shape === 'pencil') {
      // ломаная: масштабируем все точки из старой рамки в новую
      const kx = (nx1 - nx0) / Math.max(ox1 - ox0, 1e-9);
      const ky = (ny1 - ny0) / Math.max(oy1 - oy0, 1e-9);
      s.pts = orig.pts.map(p => ({
        X: nx0 + (p.X - ox0) * kx,
        Y: ny0 + (p.Y - oy0) * ky
      }));
      return;
    }
    s.X1 = nx0; s.Y1 = ny0; s.X2 = nx1; s.Y2 = ny1;
  }

  /** Строки многострочного текста (переносы только по Enter). */
  static _lines(text) {
    return String(text).split('\n');
  }

  /** CSS-font текстовой метки: шрифт (Arial/Times New Roman), Ж/К. */
  static _fontCss(m, px) {
    const fam = m.font === 'times' ? '"Times New Roman", serif' : 'Arial, sans-serif';
    return `${m.italic ? 'italic ' : ''}${m.bold === false ? '' : 'bold '}${px}px ${fam}`;
  }

  /** Общий контекст для measureText вне отрисовки (hitTest, ручки). */
  static _measureCtx() {
    if (!MarkerStore._mctx)
      MarkerStore._mctx = document.createElement('canvas').getContext('2d');
    return MarkerStore._mctx;
  }

  /**
   * Метрики текстовой метки в экранных px: точная ширина через measureText
   * (зависит от шрифта и начертания), высота по строкам.
   */
  textMetrics(m) {
    // Размер текста привязан к карте (фактический размер на местности):
    // при зуме текст растёт и мельчит вместе с местностью, как на бумажной карте
    const fontPx = Math.max((m.size || 0.3) * this.cal.pixelsPerSquare() * this.vp.scale, 6);
    const ctx = MarkerStore._measureCtx();
    ctx.font = MarkerStore._fontCss(m, fontPx);
    const lines = MarkerStore._lines(m.label || '');
    let w = fontPx;
    for (const ln of lines) w = Math.max(w, ctx.measureText(ln).width);
    const lineH = fontPx * 1.2;
    return { fontPx, lines, lineH, w, h: lines.length * lineH };
  }

  /**
   * Ломаная «от руки» (карандаш) в экранных координатах:
   * белая подложка + цветная линия со скруглением; selected — рамка bbox.
   */
  static _drawPencil(ctx, pts, color, { preview = false, selected = false } = {}) {
    if (pts.length < 2) return;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const path = () => {
      ctx.beginPath();
      pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    };
    if (preview) ctx.setLineDash([7, 5]);
    path();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4.5; ctx.stroke();
    path();
    ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.setLineDash([]);
    if (selected) {
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const p of pts) {
        minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x);
        miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y);
      }
      // тёмная подложка + золотой пунктир — рамку видно на любом фоне
      ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 5.5;
      ctx.strokeRect(minx - 6, miny - 6, maxx - minx + 12, maxy - miny + 12);
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.6;
      ctx.strokeRect(minx - 6, miny - 6, maxx - minx + 12, maxy - miny + 12);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /**
   * Подпись элемента на карте: жирный чёрный текст Arial без подложки,
   * многострочный — строки друг под другом. Размер (fontPx) передаёт
   * вызывающий код — он привязан к размеру объекта и масштабируется
   * вместе с картой, как подписи на бумажной карте.
   * (cx, top) — центр по X и верх текста в экранных координатах.
   */
  static _drawLabelPill(ctx, text, cx, top, fontPx = 13) {
    const lines = MarkerStore._lines(text);
    ctx.font = `bold ${Math.round(fontPx)}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#111';
    const lineH = fontPx * 1.15;
    lines.forEach((ln, i) => ctx.fillText(ln, cx, top + fontPx + i * lineH));
  }

  /**
   * Рамка подписи выбранного объекта: тёмная подложка + золотой пунктир
   * (подпись можно таскать) и золотой квадратик у правого нижнего угла —
   * ручка размера подписи (множитель labelScale).
   */
  static _drawLabelHandle(ctx, box) {
    if (!box) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x - 3, box.y - 3, box.w + 6, box.h + 6);
    ctx.strokeStyle = 'rgba(15,20,26,0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.rect(box.x + box.w - 4.5, box.y + box.h - 4.5, 9, 9);
    ctx.fillStyle = '#ffd54a';
    ctx.fill();
    ctx.strokeStyle = 'rgba(15,20,26,0.95)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Отрисовка фигуры по двум экранным углам рамки.
   * Используется и для готовых фигур, и для «резинового» превью при рисовании.
   * Стиль как у линейки: белая подложка + цветная линия, полупрозрачная заливка.
   */
  static drawShape(ctx, type, p1, p2, color, { preview = false, selected = false } = {}) {
    const minx = Math.min(p1.x, p2.x), maxx = Math.max(p1.x, p2.x);
    const miny = Math.min(p1.y, p2.y), maxy = Math.max(p1.y, p2.y);
    const w = maxx - minx, h = maxy - miny;

    const path = () => {
      ctx.beginPath();
      switch (type) {
        case 'line':
        case 'arrow':
          ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
          break;
        case 'rect':
          ctx.rect(minx, miny, w, h);
          break;
        case 'ellipse':
          ctx.ellipse((minx + maxx) / 2, (miny + maxy) / 2,
                      Math.max(w / 2, 0.5), Math.max(h / 2, 0.5), 0, 0, Math.PI * 2);
          break;
        case 'triangle':
          ctx.moveTo((minx + maxx) / 2, miny);
          ctx.lineTo(maxx, maxy); ctx.lineTo(minx, maxy);
          ctx.closePath();
          break;
      }
    };

    ctx.save();
    ctx.lineJoin = 'round';
    if (preview) ctx.setLineDash([7, 5]);

    if (type !== 'line' && type !== 'arrow') {
      path();
      ctx.fillStyle = color + '26'; // заливка ~15% прозрачности
      ctx.fill();
    }
    // белая подложка, затем цветная линия — читается на любом фоне карты
    path();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4.5; ctx.stroke();
    path();
    ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.stroke();
    ctx.setLineDash([]);

    // Наконечник стрелки у конечной точки (белая подложка + цвет)
    if (type === 'arrow') {
      const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      const headLen = 13, spread = 0.46; // длина и полуугол наконечника, px/рад
      for (const sign of [-1, 1]) {
        const a = ang + Math.PI + sign * spread;
        const hx = p2.x + headLen * Math.cos(a);
        const hy = p2.y + headLen * Math.sin(a);
        ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.lineTo(hx, hy);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4.5; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(p2.x, p2.y); ctx.lineTo(hx, hy);
        ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.stroke();
      }
    }

    // Концы линии — точки-«ручки»
    if (type === 'line' || type === 'arrow') {
      for (const p of [p1, p2]) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }

    // Рамка выбранной фигуры: тёмная подложка + золотой пунктир
    if (selected) {
      ctx.strokeStyle = 'rgba(15,20,26,0.9)'; ctx.lineWidth = 5.5;
      ctx.strokeRect(minx - 6, miny - 6, w + 12, h + 12);
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#ffd54a'; ctx.lineWidth = 2.6;
      ctx.strokeRect(minx - 6, miny - 6, w + 12, h + 12);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /** Расстояние от точки (x,y) до отрезка a–b (экранные координаты). */
  /** Повернуть точку (x,y) вокруг (cx,cy) на угол ang (рад). */
  static _rotPt(x, y, cx, cy, ang) {
    const dx = x - cx, dy = y - cy;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  }

  static _segDist(a, b, x, y) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((x - a.x) * dx + (y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
  }

  /**
   * Попадание курсора (x,y) по фигуре с экранными углами p1–p2:
   * по контуру (допуск 8 px) или внутрь замкнутой фигуры.
   */
  static _hitShape(type, p1, p2, x, y) {
    const T = 8;
    const minx = Math.min(p1.x, p2.x), maxx = Math.max(p1.x, p2.x);
    const miny = Math.min(p1.y, p2.y), maxy = Math.max(p1.y, p2.y);
    switch (type) {
      case 'line':
      case 'arrow':
        return MarkerStore._segDist(p1, p2, x, y) <= T;
      case 'rect':
        // попадание = внутрь рамки с допуском (включая заливку)
        return x >= minx - T && x <= maxx + T && y >= miny - T && y <= maxy + T;
      case 'ellipse': {
        const rx = Math.max((maxx - minx) / 2, 1), ry = Math.max((maxy - miny) / 2, 1);
        const dx = (x - (minx + maxx) / 2) / rx, dy = (y - (miny + maxy) / 2) / ry;
        return Math.hypot(dx, dy) <= 1 + T / Math.max(rx, ry);
      }
      case 'triangle': {
        const a = { x: (minx + maxx) / 2, y: miny };
        const b = { x: maxx, y: maxy };
        const c = { x: minx, y: maxy };
        if (MarkerStore._segDist(a, b, x, y) <= T ||
            MarkerStore._segDist(b, c, x, y) <= T ||
            MarkerStore._segDist(c, a, x, y) <= T) return true;
        // точка внутри треугольника: одинаковый знак трёх векторных произведений
        const cross = (p, q) => (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
        const d1 = cross(a, b), d2 = cross(b, c), d3 = cross(c, a);
        const neg = d1 < 0 || d2 < 0 || d3 < 0;
        const pos = d1 > 0 || d2 > 0 || d3 > 0;
        return !(neg && pos);
      }
    }
    return false;
  }

  /** Геометрия значков (рисуется в локальных координатах, центр = (0,0)). */
  static _drawGlyph(ctx, type, color) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = color;
    switch (type) {
      case 'point': // точка / ориентир
        ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        break;
      case 'hq': // штаб: флажок на древке
        ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, -12);
        ctx.lineTo(11, -8.5); ctx.lineTo(0, -5); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, -12); ctx.stroke();
        break;
      case 'vehicle': // техника: корпус + гусеницы
        ctx.beginPath(); ctx.roundRect(-9, -6, 18, 11, 2); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.arc(-5, 8, 2.4, 0, Math.PI * 2);
        ctx.arc(5, 8, 2.4, 0, Math.PI * 2); ctx.fill();
        break;
      case 'obstacle': // препятствие: треугольник
        ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(10, 8); ctx.lineTo(-10, 8);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        break;
      case 'obs': // наблюдательный пункт: кольцо с точкой
        ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, Math.PI * 2); ctx.fill();
        break;
      case 'text': // текстовая метка: небольшой ромб-указатель
        ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(6, 0); ctx.lineTo(0, 7); ctx.lineTo(-6, 0);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        break;
    }
  }
}
