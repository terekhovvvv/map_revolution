/* tour.js — режим обучения: пошаговый тур по интерфейсу БЕРЕСТА.
   Теория: затемнение, золотая подсветка элемента, подсказка рядом.
   Практика: тур сам выбирает инструмент и ЖДЁТ, пока пользователь
   выполнит действие (поставить знак, повернуть, измерить, удалить…).
   Всё созданное на практике по завершении тура убирается автоматически.
   Запуск — кнопка «Пройти обучение» в справке. Esc — выход. */
'use strict';

const Tour = (() => {
  /** Открыть левую панель обозначений, если закрыта (для шагов по ней). */
  function openMarkerPanel() {
    const p = document.getElementById('markerPanel');
    if (p && p.classList.contains('hidden'))
      document.getElementById('btnMarker').click();
  }

  /** Последний добавленный маркер (для практических заданий). */
  function lastMarker() {
    return App.markers.markers[App.markers.markers.length - 1];
  }
  /** Всего объектов на листе (знаки/текст + фигуры) — для заданий на удаление. */
  function objCount() {
    return App.markers.markers.length + App.markers.shapes.length;
  }

  const steps = [
    /* ─── Теория ─── */
    { el: null, title: 'Добро пожаловать в обучение!',
      text: 'Сначала коротко покажем интерфейс, а затем вы сами выполните практические задания: поставите знак, повернёте его, измерите расстояние и т.д. Листайте шаги кнопками «Назад» и «Далее». Esc или «Пропустить» — выход в любой момент.' },

    { el: '#toolbar', title: 'Панель инструментов',
      text: 'Режимы работы: Обзор, Линейка, Усл. обозначения, Ластик; отмена и повтор действий, «Вся карта», обстановка, подписи и справка.' },

    { el: '#btnPan', title: 'Обзор',
      text: 'ЛКМ — перемещение карты, колесо мыши — масштаб (зум идёт от курсора). Это режим по умолчанию после каждого действия.' },

    { el: '#btnEnv', title: 'Обстановка',
      text: 'Меню работы с листом: «Сохранить»/«Загрузить» — обстановка в файле JSON, «Экспорт PNG» — картинка карты со всеми обозначениями, «Удалить все знаки» — очистить лист.' },

    { el: '#btnTextMenu', title: 'Подписи',
      text: 'Меню с двумя круглыми галочками: «Убрать подписи элементов» скрывает подписи под знаками и фигурами, «Убрать подпись карты» — шапку листа. Обе вместе убирают весь текст.' },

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

    { el: '#map', title: 'Работа с объектом на карте',
      text: 'Клик по объекту — карточка: подпись, поворот, шрифт текста (Arial / Times New Roman, Ж/К/Ч). Двойной клик — редактирование из любого режима, ПКМ — меню: замок-фиксация, передний/задний план. Золотые ручки рамки: поворот и размер. Подпись двигается мышью за её рамку, размер — золотым уголком рамки подписи; перенесённая подпись привязана к объекту и едет вместе с ним.' },

    { el: '#btnUndo', title: 'Отмена и повтор',
      text: '↶ — отменить (Ctrl+Z), ↷ — повторить (Ctrl+Y). История хранится до 50 шагов и сбрасывается при смене страницы.' },

    { el: '#pageTabs', title: 'Страницы',
      text: 'Несколько листов, как в draw.io: «+» добавляет копию карты или чистый лист для схем (та же сетка, 1 квадрат = 1000 м). У каждой страницы своя обстановка.' },

    /* ─── Практика ─── */
    { el: null, title: 'Практика: теперь вы сами!',
      text: 'Дальше 9 заданий. Программа сама выберет нужный инструмент — вам останется выполнить действие на карте. Кнопка «Далее» станет доступна, когда задание будет выполнено. Всё нанесённое на практике в конце обучения убирается автоматически.' },

    { el: '#builtinSymSec', onEnter: openMarkerPanel,
      title: 'Практика 1/9 · Поставьте знак',
      text: 'Условный знак уже выбран в палитре слева. Кликните ЛКМ в любое место карты — знак встанет там, а рядом откроется его карточка.',
      task: {
        setup() {
          const b = document.querySelector('#builtinPalette .msym');
          if (b) b.click(); // выбираем первый встроенный знак
          this.n0 = App.markers.markers.length;
        },
        check() { return App.markers.markers.length > this.n0; }
      } },

    { el: null, title: 'Практика 2/9 · Перетащите знак',
      text: 'Зажмите ЛКМ на поставленном знаке и перетащите его в другое место карты.',
      task: {
        setup() { const m = lastMarker(); this.id = m.id; this.X = m.X; this.Y = m.Y; },
        check() {
          const m = App.markers.byId(this.id);
          return m && Math.hypot(m.X - this.X, m.Y - this.Y) > 0.15;
        }
      } },

    { el: null, title: 'Практика 3/9 · Поверните знак',
      text: 'Кликните ЛКМ по знаку — он выделится золотой рамкой — и потяните круглую ручку над ним. Можно и в карточке: введите угол в градусах в поле «Поворот».',
      task: {
        setup() { this.id = lastMarker().id; },
        check() {
          const m = App.markers.byId(this.id);
          return m && Math.abs(m.rot || 0) > 0.05;
        }
      } },

    { el: null, title: 'Практика 4/9 · Измените размер знака',
      text: 'Кликните ЛКМ по знаку и потяните один из золотых квадратиков по углам рамки — размер изменится равномерно. Размер привязан к масштабу карты: при зуме знак растёт вместе с местностью.',
      task: {
        setup() { const m = lastMarker(); this.id = m.id; this.s0 = m.size; },
        check() {
          const m = App.markers.byId(this.id);
          return m && Math.abs(m.size - this.s0) / this.s0 > 0.1;
        }
      } },

    { el: null, title: 'Практика 5/9 · Нарисуйте прямоугольник',
      text: 'Инструмент «Прямоугольник» уже выбран. Зажмите ЛКМ на карте, протяните и отпустите — получится рамка-выделение района.',
      task: {
        setup() {
          openMarkerPanel();
          document.querySelector('[data-shape="rect"]').click();
          this.n0 = App.markers.shapes.length;
        },
        check() { return App.markers.shapes.length > this.n0; }
      } },

    { el: null, title: 'Практика 6/9 · Поставьте текст',
      text: 'Инструмент «Текст» уже выбран. Кликните ЛКМ по карте и в открывшейся карточке напишите подпись — например, своё имя. Текст можно повернуть, растянуть за углы и оформить шрифтом (Ж/К/Ч).',
      task: {
        setup() {
          openMarkerPanel();
          document.querySelector('[data-type="text"]').click();
          this.n0 = App.markers.markers.length;
        },
        check() {
          return App.markers.markers.length > this.n0 &&
                 App.markers.markers.slice(this.n0)
                   .some(m => m.type === 'text' && m.label.trim());
        }
      } },

    { el: null, title: 'Практика 7/9 · Измерьте расстояние',
      text: 'Включена линейка. Поставьте ЛКМ две-три точки на карте — длина каждого плеча подпишется на карте. Завершите замер клавишей Esc, двойным кликом или ПКМ.',
      task: {
        setup() {
          document.getElementById('btnRuler').click();
          this.n0 = App.ruler.saved.length;
        },
        check() { return App.ruler.saved.length > this.n0; }
      } },

    { el: null, title: 'Практика 8/9 · Удалите объект',
      text: 'Кликните ЛКМ по тексту, который вы поставили, — он выделится рамкой — и нажмите клавишу Delete (или Backspace). Можно и ластиком с верхней панели.',
      task: {
        setup() {
          document.getElementById('btnMarker').click(); // режим обозначений для выбора кликом
          if (typeof clearToolSelection === 'function') clearToolSelection();
          this.n0 = objCount();
        },
        check() { return objCount() < this.n0; }
      } },

    { el: null, title: 'Практика 9/9 · Отмените удаление',
      text: 'Нажмите Ctrl+Z (или кнопку ↶ на верхней панели) — удалённый объект вернётся на карту.',
      task: {
        setup() { this.n0 = objCount(); },
        check() { return objCount() > this.n0; }
      } },

    { el: null, title: 'Обучение завершено!',
      text: 'Вы освоили весь основной функционал БЕРЕСТА. Всё, что было нанесено на практике, сейчас убрано — карта осталась такой, как до обучения. Кнопка «❓» открывает справку и этот тур в любой момент. Удачной работы!' }
  ];

  let i = 0;
  let active = false;
  let taskTimer = null;   // опрос выполнения практического задания
  let taskDone = false;
  let preTour = null;     // снапшот обстановки до тура (практика не оставляет следов)
  const $ = id => document.getElementById(id);

  function bind() {
    $('btnTourNext').addEventListener('click', () => {
      const st = steps[i];
      if (st.task && !taskDone) return; // задание не выполнено — дальше нельзя
      if (i >= steps.length - 1) end(); else { i++; show(); }
    });
    $('btnTourPrev').addEventListener('click', () => { if (i > 0) { i--; show(); } });
    $('btnTourSkip').addEventListener('click', end);
    // capture-фаза: обработчик тура срабатывает ДО обработчика приложения,
    // иначе линейка успевает завершиться и переключить режим в обзор —
    // и Esc «выстрелит» по туру
    window.addEventListener('keydown', e => {
      if (active && e.key === 'Escape') {
        // Esc в режиме линейки принадлежит линейке (завершение замера),
        // иначе откат тура при выходе сотрёт только что сделанный замер
        if (App.mode === 'ruler') return;
        end();
      }
    }, true);
    window.addEventListener('resize', () => { if (active) show(); });
  }

  function start() {
    i = 0; active = true;
    preTour = History.snapshot(); // запоминаем обстановку до практики
    $('tourOverlay').classList.remove('hidden');
    show();
  }

  function end() {
    if (!active) return;
    active = false;
    stopTask();
    $('tourOverlay').classList.add('hidden');
    // Убираем всё, нанесённое на практике: откат к снапшоту до тура,
    // историю действий очищаем, чтобы Ctrl+Z не воскрешал учебные объекты
    if (preTour) {
      History._restore(preTour);
      History.undoStack.length = 0;
      History.redoStack.length = 0;
      History.updateButtons();
      preTour = null;
    }
    // возвращаем режим обзора и убираем панель, открытую для тура
    if (App.mode === 'marker') $('btnPan').click();
  }

  function stopTask() {
    if (taskTimer) { clearInterval(taskTimer); taskTimer = null; }
  }

  /** Задание выполнено: золотая рамка подсказки, «Далее» доступна. */
  function completeTask() {
    stopTask();
    taskDone = true;
    $('tourTip').classList.add('done');
    $('tourTitle').textContent = '✓ ' + steps[i].title;
    $('btnTourNext').disabled = false;
  }

  function show() {
    stopTask();
    taskDone = false;
    const st = steps[i];
    if (st.onEnter) st.onEnter();
    const spot = $('tourSpot'), tip = $('tourTip'), ov = $('tourOverlay');
    tip.classList.remove('done');
    $('tourTitle').textContent = st.title;
    $('tourText').textContent = st.text;
    $('tourStepNum').textContent = `Шаг ${i + 1} из ${steps.length}`;
    $('btnTourPrev').disabled = i === 0;
    const next = $('btnTourNext');
    next.textContent = i === steps.length - 1 ? 'Завершить' : 'Далее →';
    next.disabled = !!st.task;

    const t = st.el && document.querySelector(st.el);
    // Видимость — по реальным габаритам: у position:fixed панелей
    // offsetParent === null, поэтому проверка через offsetParent их «не видит»
    const r0 = t && !t.closest('.hidden') ? t.getBoundingClientRect() : null;
    const visible = !!(r0 && (r0.width || r0.height));
    let rect = null;
    if (visible) {
      t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      rect = t.getBoundingClientRect();
      spot.classList.remove('hidden');
      ov.classList.remove('dim');
      // на практике подсветка не затемняет карту — только золотая рамка
      spot.classList.toggle('nodim', !!st.task);
      // рамка с отступом 6 px вокруг элемента, но не шире экрана
      // (у полноэкранных элементов, например #map, не вылезает за край).
      // Оверлей тура zoom-масштабирован: rect — визуальные px,
      // а left/top у zoom-элемента — немасштабированные → делим на uiScale
      const us = App.uiScale || 1;
      const L = Math.max(rect.left - 6, 2), T = Math.max(rect.top - 6, 2);
      const R = Math.min(rect.right + 6, innerWidth - 2);
      const B = Math.min(rect.bottom + 6, innerHeight - 2);
      spot.style.left = (L / us) + 'px';
      spot.style.top = (T / us) + 'px';
      spot.style.width = ((R - L) / us) + 'px';
      spot.style.height = ((B - T) / us) + 'px';
    } else {
      spot.classList.add('hidden');
      // шаги теории без привязки затемняют экран, практика — нет
      ov.classList.toggle('dim', !st.task);
    }
    positionTip(rect, !!st.task);

    if (st.task) {
      st.task.setup();
      taskTimer = setInterval(() => {
        try { if (st.task.check()) completeTask(); } catch (e) { /* ждём */ }
      }, 250);
    }
  }

  /**
   * Подсказка рядом с подсветкой: справа → слева → снизу → сверху.
   * Без подсветки: теория — по центру, практика — в правом нижнем углу,
   * чтобы не мешать действиям на карте.
   */
  function positionTip(rect, isTask) {
    const tip = $('tourTip');
    tip.style.visibility = 'hidden';
    tip.style.left = '0px'; tip.style.top = '0px';
    // подсказка в zoom-оверлее: размеры и координаты — в визуальных px,
    // при назначении left/top делим на uiScale (см. show())
    const us = App.uiScale || 1;
    const tw = tip.offsetWidth * us, th = tip.offsetHeight * us;
    let x, y;
    if (!rect) {
      if (isTask) { x = innerWidth - tw - 24; y = innerHeight - th - 24; }
      else { x = (innerWidth - tw) / 2; y = (innerHeight - th) / 2; }
    } else {
      if (rect.right + 20 + tw < innerWidth - 8) { x = rect.right + 20; y = rect.top; }
      else if (rect.left - 20 - tw > 8) { x = rect.left - 20 - tw; y = rect.top; }
      else if (rect.bottom + 16 + th < innerHeight - 8) { x = rect.left; y = rect.bottom + 16; }
      else { x = rect.left; y = rect.top - th - 16; }
      x = Math.max(8, Math.min(innerWidth - tw - 8, x));
      y = Math.max(8, Math.min(innerHeight - th - 8, y));
    }
    tip.style.left = (x / us) + 'px'; tip.style.top = (y / us) + 'px';
    tip.style.visibility = '';
  }

  return { start, bind, get active() { return active; } };
})();
