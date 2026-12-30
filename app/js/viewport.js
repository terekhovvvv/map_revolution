/**
 * ═══════════════════════════════════════════════════════════════
 * Viewport — камера над растровым изображением.
 *
 * Математика экран ↔ изображение:
 *   Экранная точка  S = (sx, sy)  — в CSS-пикселях окна.
 *   Точка изображения I = (ix, iy) — в пикселях исходного PNG.
 *
 *   Прямое преобразование:   S = scale · I + T
 *     sx = ix · scale + tx
 *     sy = iy · scale + ty
 *   Обратное преобразование: I = (S − T) / scale
 *
 * Зум «от курсора»: точка изображения под курсором должна остаться
 * на месте. Если scale → scale·f, то новый сдвиг считается как
 *   T' = S − (S − T) · f
 * ═══════════════════════════════════════════════════════════════
 */
class Viewport {
  constructor(canvas) {
    this.canvas = canvas;
    this.scale = 1;      // экранных пикселей на 1 пиксель изображения
    this.tx = 0;         // сдвиг по X (экранные px)
    this.ty = 0;         // сдвиг по Y (экранные px)
    this.minScale = 0.005; // до загрузки изображения
    this.sheet = null;
    this.maxScale = 400;
    this.dpr = window.devicePixelRatio || 1;
    this.w = 0;          // CSS-ширина канвы
    this.h = 0;          // CSS-высота канвы
    this.resize();
  }

  /** Подгонка канвы под размер окна с учётом devicePixelRatio (чёткость на Retina). */
  resize() {
    const atFit = this.scale === this.fitScale;
    const atMinimum = this.scale === this.minScale;
    const center = this.screenToImage(this.w / 2, this.h / 2);
    this.dpr = window.devicePixelRatio || 1;
    this.w = this.canvas.clientWidth;
    this.h = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.round(this.w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(this.h * this.dpr));
    if (!this.sheet) return;
    this._updateScaleLimits();
    if (atFit) this._showSheet(this.fitScale);
    else if (atMinimum || this.scale <= this.minScale) this._showSheet();
    else this.centerOnImage(center.x, center.y);
  }

  _clampScale(s) {
    return Math.min(this.maxScale, Math.max(this.minScale, s));
  }

  /** Вписать всё изображение (iw × ih) в окно с отступом pad. */
  fit(iw, ih, pad = 60) {
    this.sheet = { iw, ih, pad };
    this._updateScaleLimits();
    this._showSheet(this.fitScale);
  }

  _updateScaleLimits() {
    const { iw, ih, pad } = this.sheet;
    // В маленьком окне оставляем место для самого листа.
    const margin = Math.min(pad, this.w / 4, this.h / 4);
    this.fitScale = Math.min(this.maxScale, Math.max(1, this.w - 2 * margin) / iw,
      Math.max(1, this.h - 2 * margin) / ih);
    this.minScale = this.fitScale * 0.9; // ещё 10% за пределами «Вся карта»
  }

  _showSheet(scale = this.minScale) {
    const { iw, ih } = this.sheet;
    this.centerOnImage(iw / 2, ih / 2, scale);
  }

  /** Масштаб 100% с сохранением текущего центра вида. */
  zoom100() {
    const c = this.screenToImage(this.w / 2, this.h / 2);
    this.centerOnImage(c.x, c.y, 1);
  }

  /** Экран → пиксели изображения. */
  screenToImage(sx, sy) {
    return { x: (sx - this.tx) / this.scale, y: (sy - this.ty) / this.scale };
  }

  /** Пиксели изображения → экран. */
  imageToScreen(ix, iy) {
    return { x: ix * this.scale + this.tx, y: iy * this.scale + this.ty };
  }

  /**
   * Зум колесиком строго относительно курсора:
   * точка (sx, sy) экрана должна продолжать указывать на тот же пиксель карты.
   */
  zoomAt(sx, sy, factor) {
    const newScale = this._clampScale(this.scale * factor);
    if (newScale === this.scale) return;
    // На последнем шаге возвращаем лист целиком, даже если курсор был у края.
    if (this.sheet && newScale === this.minScale) return this._showSheet();
    const f = newScale / this.scale;          // реальный коэффициент после clamp
    this.tx = sx - (sx - this.tx) * f;
    this.ty = sy - (sy - this.ty) * f;
    this.scale = newScale;
  }

  /** Панорамирование: сдвиг вида на экранную дельту. */
  panBy(dx, dy) {
    this.tx += dx;
    this.ty += dy;
  }

  /** Центрирование вида на пикселе изображения (с опциональной сменой масштаба). */
  centerOnImage(ix, iy, scale) {
    if (scale) this.scale = this._clampScale(scale);
    this.tx = this.w / 2 - ix * this.scale;
    this.ty = this.h / 2 - iy * this.scale;
  }
}
