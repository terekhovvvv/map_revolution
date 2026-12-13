/* tour.js — режим обучения: пошаговый тур по интерфейсу БЕРЕСТА.
   Затемнение экрана, золотая подсветка элемента, подсказка рядом.
   Запуск — кнопка «Пройти обучение» в справке. Esc — выход. */
'use strict';

const Tour = (() => {
  /** Открыть левую панель обозначений, если закрыта (для шагов по ней). */
  function openMarkerPanel() {
    const p = document.getElementById('markerPanel');
    if (p && p.classList.contains('hidden'))
      document.getElementById('btnMarker').click();
  }

  const steps = [
    { el: null, title: 'Добро пожаловать в обучение!',
      text: 'За пару минут покажем все функции БЕРЕСТА. Листайте шаги кнопками «Назад» и «Далее». Esc или «Пропустить» — выход из обучения в любой момент.' },

    { el: '#toolbar', title: 'Панель инструментов',
      text: 'Здесь режимы работы: Обзор, Линейка, Усл. обозначения, Ластик; отмена и повтор действий, «Вся карта», сетка и справка.' },

    { el: '#btnPan', title: 'Обзор',
      text: 'ЛКМ — перемещение карты, колесо мыши — масштаб (зум идёт от курсора). Это режим по умолчанию после каждого действия.' },

    { el: '#btnGrid', title: 'Сетка',
      text: 'Показывает расчётную километровую сетку. Каждый квадрат разбит на 9 секторов-«улитку»: нумерация 1-2-3 / 8-9-4 / 7-6-5.' },

    { el: '#statusbar', title: 'Строка состояния',
      text: 'Координаты курсора в метрах и номер квадрата со сектором улитки — слитно, без тире: например 41016 = квадрат 41-01, сектор 6.' },

    { el: '#searchPanel', title: 'Поиск',
      text: 'По квадрату (4101 или 41016 — с сектором), по координатам (36400 12800) и по названию объекта с карты: Келли, оз. Киш, выс. 204. По мере ввода появляются подсказки.' },

    { el: '#btnRuler', title: 'Линейка',
      text: 'ЛКМ ставит вершины ломаной, длина каждого плеча подписывается прямо на карте. Завершение: двойной клик, Esc или ПКМ — замер остаётся на карте.' },

    { el: '#btnEraser', title: 'Ластик',
      text: 'Клик по объекту удаляет его, протяжка ЛКМ рисует рамку — удаляются все объекты внутри, как на рабочем столе. Выбранный объект также удаляется клавишами Delete и Backspace.' },

    { el: '#btnMarker', title: 'Усл. обозначения',
      text: 'Открывает левую панель нанесения обстановки: цвет, элементы, знаки, файлы. Сейчас панель откроется — следующие шаги как раз про неё.',
      onEnter: openMarkerPanel },

    { el: '#markerColorsAll', title: 'Цвет',
      text: 'Цвет будущего знака или элемента: 4 основных, кнопка «＋» раскрывает остальные цвета радуги.', onEnter: openMarkerPanel },

    { el: '#shapeTypes', title: 'Элементы',
      text: 'Текст, линия, прямоугольник, эллипс, треугольник, стрелка рисуются протяжкой ЛКМ. Карандаш рисует от руки и остаётся активным — сброс по Esc.', onEnter: openMarkerPanel },

    { el: '#builtinSymSec', title: 'Условные обозначения',
      text: 'Встроенный комплект знаков — доступен сразу, ничего загружать не нужно. Клик по значку → клик по карте ставит знак.', onEnter: openMarkerPanel },

    { el: '#btnAddSymbolsDir', title: 'Доп. усл. обозначения',
      text: 'Свои знаки загружаются целой папкой PNG. Каждая папка становится отдельным подразделом палитры со своим названием.', onEnter: openMarkerPanel },

    { el: '#envCol', title: 'Обстановка',
      text: '«Сохранить»/«Загрузить» — работа в файле JSON. «Экспорт PNG» — картинка карты со всеми обозначениями, как на экране. «Удалить все знаки» — очистить лист.', onEnter: openMarkerPanel },

    { el: '#map', title: 'Работа с объектом на карте',
      text: 'Клик по объекту — карточка: подпись, поворот, шрифт текста (Arial / Times New Roman, Ж/К/Ч). Двойной клик — редактирование из любого режима, ПКМ — замок-фиксация. Золотые ручки рамки: поворот и размер.' },

    { el: '#btnUndo', title: 'Отмена и повтор',
      text: '↶ — отменить (Ctrl+Z), ↷ — повторить (Ctrl+Y). История хранится до 50 шагов и сбрасывается при смене страницы.' },

    { el: '#pageTabs', title: 'Страницы',
      text: 'Несколько листов, как в draw.io: «+» добавляет копию карты или чистый лист для схем (та же сетка, 1 квадрат = 1000 м). У каждой страницы своя обстановка.' },

    { el: null, title: 'Обучение завершено!',
      text: 'Кнопка «❓» на панели открывает справку и этот тур в любой момент. Удачной работы с БЕРЕСТА!' }
  ];

  let i = 0;
  let active = false;
  const $ = id => document.getElementById(id);

  function bind() {
    $('btnTourNext').addEventListener('click', () => {
      if (i >= steps.length - 1) end(); else { i++; show(); }
    });
    $('btnTourPrev').addEventListener('click', () => { if (i > 0) { i--; show(); } });
    $('btnTourSkip').addEventListener('click', end);
    window.addEventListener('keydown', e => {
      if (active && e.key === 'Escape') end();
    });
    window.addEventListener('resize', () => { if (active) show(); });
  }

  function start() {
    i = 0; active = true;
    $('tourOverlay').classList.remove('hidden');
    show();
  }

  function end() {
    if (!active) return;
    active = false;
    $('tourOverlay').classList.add('hidden');
    // возвращаем режим обзора и убираем панель, открытую для тура
    if (App.mode === 'marker') $('btnPan').click();
  }

  function show() {
    const st = steps[i];
    if (st.onEnter) st.onEnter();
    const spot = $('tourSpot'), tip = $('tourTip'), ov = $('tourOverlay');
    $('tourTitle').textContent = st.title;
    $('tourText').textContent = st.text;
    $('tourStepNum').textContent = `Шаг ${i + 1} из ${steps.length}`;
    $('btnTourPrev').disabled = i === 0;
    $('btnTourNext').textContent = i === steps.length - 1 ? 'Завершить' : 'Далее →';

    const t = st.el && document.querySelector(st.el);
    const visible = t && t.offsetParent !== null && !t.closest('.hidden');
    let rect = null;
    if (visible) {
      t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      rect = t.getBoundingClientRect();
      spot.classList.remove('hidden');
      ov.classList.remove('dim');
      spot.style.left = (rect.left - 6) + 'px';
      spot.style.top = (rect.top - 6) + 'px';
      spot.style.width = (rect.width + 12) + 'px';
      spot.style.height = (rect.height + 12) + 'px';
    } else {
      // шаг без привязки: просто затемнение и подсказка по центру
      spot.classList.add('hidden');
      ov.classList.add('dim');
    }
    positionTip(rect);
  }

  /** Подсказка рядом с подсветкой: справа → слева → снизу → сверху. */
  function positionTip(rect) {
    const tip = $('tourTip');
    tip.style.visibility = 'hidden';
    tip.style.left = '0px'; tip.style.top = '0px';
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x, y;
    if (!rect) {
      x = (innerWidth - tw) / 2; y = (innerHeight - th) / 2;
    } else {
      if (rect.right + 20 + tw < innerWidth - 8) { x = rect.right + 20; y = rect.top; }
      else if (rect.left - 20 - tw > 8) { x = rect.left - 20 - tw; y = rect.top; }
      else if (rect.bottom + 16 + th < innerHeight - 8) { x = rect.left; y = rect.bottom + 16; }
      else { x = rect.left; y = rect.top - th - 16; }
      x = Math.max(8, Math.min(innerWidth - tw - 8, x));
      y = Math.max(8, Math.min(innerHeight - th - 8, y));
    }
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
    tip.style.visibility = '';
  }

  return { start, bind, get active() { return active; } };
})();
