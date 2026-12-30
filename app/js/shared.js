'use strict';

// Применяем только чужие изменения, в том числе к снимкам Ctrl+Z и Ctrl+Y.
function sharedPatch(before, after) {
  // Десериализация MarkerStore может менять порядок полей.
  const signature = o => o && JSON.stringify(Object.keys(o).sort().map(key => [key, o[key]]));
  const previous = new Map(before.map(o => [o.id, signature(o)]));
  const next = new Map(after.map(o => [o.id, o]));
  const changed = new Set([...previous.keys(), ...next.keys()]);
  for (const id of changed) {
    if (previous.get(id) === signature(next.get(id))) changed.delete(id);
  }
  const reordered = list => {
    const ids = new Set(list.map(o => o.id));
    return before.filter(o => ids.has(o.id)).map(o => o.id).join() !==
      list.filter(o => previous.has(o.id)).map(o => o.id).join();
  };
  return {
    changed,
    conflict(list) {
      const current = new Map(list.map(o => [o.id, signature(o)]));
      return [...changed].some(id => current.get(id) !== previous.get(id) &&
        current.get(id) !== signature(next.get(id)));
    },
    apply(list) {
      const local = new Map(list.map(o => [o.id, o]));
      for (const id of changed) {
        if (next.has(id)) local.set(id, next.get(id));
        else local.delete(id);
      }
      if (!reordered(after) && reordered(list)) return [...local.values()];
      const result = [];
      for (const { id } of after) {
        if (local.has(id)) result.push(local.get(id));
        local.delete(id);
      }
      return result.concat([...local.values()]);
    }
  };
}

// Метаданные передаются один раз. В дальнейших правках участвуют только
// знаки и рисунки, идентификаторы которых уникальны в пределах листа.
function prepareProject() {
  const { pages, symbols } = exportPayload();
  const sheets = pages.map(({ content }) => ({ markers: content.markers || [], shapes: content.shapes || [] }));
  const meta = {
    activePageId: App.activePageId, symbols,
    hidden: ['chkHideElems', 'chkHideMap', 'chkHideObjects', 'chkHideCities'].filter(id => $(id).checked),
    pages: pages.map(({ id, name, kind, startedOn, content }) => ({
      id, name, kind, startedOn, content: {
        measurements: content.measurements || [], rulerPoints: content.rulerPoints || [],
        rulerFinished: content.rulerFinished
      }
    }))
  };
  if (new Set(pages.map(p => p.id)).size !== pages.length)
    throw Error('У страниц совпадают номера. Проверьте исходный файл.');
  if (new Blob([JSON.stringify(sheets)]).size > 2097152 - 128)
    throw Error('Знаки и рисунки занимают больше 2 МиБ. Сессия не создана.');
  const body = JSON.stringify({ meta, sheets });
  if (new Blob([body]).size > 16777216)
    throw Error('Проект с палитрой занимает больше 16 МиБ. Сессия не создана.');
  return body;
}

function bindProjectSharing() {
  const dialog = $('shareDialog');
  const submit = $('shareConfirm');
  const close = $('shareClose');
  const message = $('shareMessage');
  $('shareProject').onclick = () => {
    message.textContent = 'Все страницы (' + App.pages.length + '), включая скрытые объекты, ' +
      'измерения и загруженные знаки, будут доступны участникам. Они смогут менять и удалять объекты.';
    dialog.showModal();
  };
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.oncancel = e => { if (submit.disabled) e.preventDefault(); };
  close.onclick = () => dialog.close();
  submit.onclick = async () => {
    if (App.markers.shared) {
      dialog.close();
      await copyInvitation();
      return;
    }
    submit.disabled = close.disabled = true;
    message.textContent = 'Создаём сессию…';
    try {
      if (!/^https?:$/.test(location.protocol)) throw Error('Для сетевой работы откройте БЕРЕСТУ через сервер.');
      const body = prepareProject();
      const res = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, signal: AbortSignal.timeout(30000)
      });
      if (!res.ok) {
        if (res.status === 404) throw Error('Для публикации нужен обновлённый сервер БЕРЕСТЫ.');
        if (res.status === 503) throw Error('Достигнут лимит сессий на сервере.');
        throw Error('Сервер не принял проект (' + res.status + ').');
      }
      const { code, address, session } = await res.json();
      if (!/^[0-9]{6}$/.test(code) || !session) throw Error('Сервер не подтвердил создание сессии.');
      window.history.replaceState({ address }, '', '/shared?room=' + code);
      App.markers.shared = true;
      renderPageTabs();
      buildSymbolPalette();
      connectSharedMap(code, { session, revision: 0, sheets: JSON.parse(body).sheets });
      $('shareTitle').textContent = 'Сессия ' + code;
      message.textContent = $('inviteHint').textContent;
      $('shareUrl').value = $('roomLink').value;
      $('shareUrl').classList.remove('hidden');
      submit.textContent = 'Скопировать ссылку';
      close.textContent = 'К карте';
    } catch (err) {
      message.textContent = (err instanceof TypeError || err.name === 'TimeoutError'
        ? 'Нет ответа от сервера.' : err.message) + ' Одиночная карта сохранена в этой вкладке.';
    } finally {
      submit.disabled = close.disabled = false;
    }
  };
}

function loadSharedProject(meta) {
  if (!Array.isArray(meta.pages) || !meta.pages.length || !Array.isArray(meta.symbols) ||
      !meta.pages.every(p => p && Number.isFinite(p.id) && p.content &&
        Array.isArray(p.content.measurements) && Array.isArray(p.content.rulerPoints)) ||
      !meta.symbols.every(s => s && typeof s.dataUrl === 'string' && s.dataUrl.startsWith('data:image/')))
    throw Error('Некорректный проект');
  App.markers.symbolsFromJSON(meta.symbols);
  buildSymbolPalette();
  App.pages = meta.pages.map(p => ({ id: p.id, name: String(p.name), startedOn: sheetStart(p), kind: p.kind === 'blank' ? 'blank' : 'map' }));
  App.pageContent = {};
  for (const { id, content } of meta.pages) {
    App.pageContent[id] = {
      markers: [], shapes: [], measurements: content.measurements,
      rulerPoints: content.rulerPoints, rulerFinished: !!content.rulerFinished
    };
  }
  loadPage(App.pages.find(p => p.id === meta.activePageId) || App.pages[0]);
  renderPageTabs();
  for (const id of ['chkHideElems', 'chkHideMap', 'chkHideObjects', 'chkHideCities'])
    $(id).checked = Array.isArray(meta.hidden) && meta.hidden.includes(id);
  $('chkHideElems').dispatchEvent(new Event('change'));
}

function bindNetworkMenu() {
  const format = /^[0-9]{6}$/;
  if (App.markers.shared) {
    const code = new URLSearchParams(location.search).get('room');
    if (code !== null && !format.test(code)) {
      location.replace('/');
      return;
    }
    connectSharedMap(code);
    return;
  }
  bindProjectSharing();
  const message = $('netMessage');
  const form = $('roomForm');
  const input = $('roomCode');
  function showForm(join) {
    $('netActions').classList.toggle('hidden', join);
    form.classList.toggle('hidden', !join);
    message.textContent = join ? 'Введите шесть цифр с экрана организатора.' : '';
    if (join) input.focus();
    else $('joinRoom').focus();
  }
  $('joinRoom').onclick = () => showForm(true);
  $('cancelJoin').onclick = () => showForm(false);
  $('createRoom').onclick = () => enter();
  form.onsubmit = e => {
    e.preventDefault();
    if (!format.test(input.value)) {
      message.textContent = 'Код должен содержать шесть цифр.';
      return;
    }
    enter(input.value);
  };
  async function enter(code) {
    const buttons = document.querySelectorAll('#networkMenu button, #btnStart');
    if ($('btnStart').disabled) return;
    buttons.forEach(b => b.disabled = true);
    message.textContent = code ? 'Ищем сессию…' : 'Создаём сессию…';
    try {
      const res = await fetch(code ? '/api/rooms/' + code : '/api/rooms', {
        ...(code ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
        signal: AbortSignal.timeout(6000)
      });
      if (code && res.status === 404) {
        message.textContent = 'Сессия не найдена. Проверьте код и адрес сервера.';
        input.select();
        return;
      }
      if (res.status === 503) {
        message.textContent = 'Достигнут лимит сессий на сервере.';
        return;
      }
      if (!res.ok) throw Error();
      const room = code ? { code } : await res.json();
      code = room.code;
      if (!format.test(code)) throw Error();
      window.history.replaceState({ address: room.address }, '', '/shared?room=' + code);
      App.markers.shared = true;
      renderPageTabs();
      connectSharedMap(code);
    } catch {
      message.textContent = 'Не удалось связаться с сервером. Запустите beresta.exe или откройте ссылку организатора.';
    } finally {
      if (!App.markers.shared) buttons.forEach(b => b.disabled = false);
    }
  }
}

function showInvitation(code) {
  $('networkMenu').classList.add('hidden');
  $('invite').classList.remove('hidden');
  $('inviteTitle').textContent = code ? 'Код сессии · ' + code : 'Общая карта без кода';
  const link = $('roomLink');
  const address = window.history.state?.address || location.origin;
  link.value = address + location.pathname + location.search;
  link.onclick = () => link.select();
  const local = ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(new URL(link.value).hostname);
  $('inviteHint').textContent = local
    ? 'Ссылка работает только на этом компьютере. Проверьте подключение к сети и создайте сессию заново.'
    : 'Передайте ссылку участникам или попросите их открыть ' + address + '/ и ввести код.';
  $('copyLink').onclick = $('roomCopy').onclick = copyInvitation;
}

async function copyInvitation() {
  const link = $('roomLink').value;
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(link);
    else {
      // На HTTP в локальной сети Clipboard API недоступен.
      const input = document.createElement('input');
      input.value = link;
      input.style.position = 'fixed';
      document.body.append(input);
      input.select();
      try { if (!document.execCommand('copy')) throw Error(); }
      finally { input.remove(); }
    }
    $('copyLink').textContent = 'Скопировано';
    toast('Ссылка на сессию скопирована');
  } catch {
    prompt('Скопируйте ссылку на сессию', link);
  }
}

const MEMBER_PALETTE = [
  '#C9A84C', '#8C9A5B', '#B86F52', '#6587A0',
  '#C4A882', '#A45D63', '#528576', '#897B99'
];

function sessionMembers(entries) {
  const members = new Map();
  for (const entry of entries) {
    const [id, encoded, slot] = entry.split(':');
    try {
      members.set(id, { name: decodeURIComponent(encoded), slot: Number(slot ?? members.size) });
    } catch { /* пропускаем повреждённую запись */ }
  }
  // Номера с пропусками возможны после выхода участника. Сначала сохраняем
  // цвета младших номеров, затем занимаем свободные цвета перед повтором.
  const usage = MEMBER_PALETTE.map(() => 0);
  for (const member of [...members.values()].sort((a, b) => a.slot - b.slot)) {
    const preferred = member.slot % usage.length;
    const min = Math.min(...usage);
    const index = usage[preferred] === min ? preferred : usage.indexOf(min);
    member.color = MEMBER_PALETTE[index];
    usage[index]++;
  }
  return members;
}

function renderMembers(entries, self) {
  const list = $('roomMembers');
  const members = sessionMembers(entries);
  $('roomTotal').textContent = members.size + ' в сети';
  list.replaceChildren();
  for (const [id, { name, color }] of members) {
    const row = document.createElement('li');
    row.textContent = name;
    row.style.setProperty('--member-color', color);
    if (id === self) {
      const badge = document.createElement('strong');
      badge.textContent = 'Вы';
      row.append(badge);
    }
    list.append(row);
  }
  return members;
}

// Координаты в пикселях исходного листа одинаковы при любом масштабе.
// DOM-слой не попадает в экспорт PNG и не перехватывает мышь.
function setupPointers(self, endpoint, connected) {
  const cursors = new Map();
  let members = new Map(), remote = [], local = null;
  let sent = '', busy = false;

  function draw() {
    const visible = new Set();
    function place([id, x, y, page = 0]) {
      if (App.pages[page]?.id !== App.activePageId) return;
      const member = members.get(id);
      if (!member) return;
      const p = App.vp.imageToScreen(x, y);
      if (p.x < 0 || p.y < 0 || p.x > App.vp.w || p.y > App.vp.h) return;
      visible.add(id);
      let cursor = cursors.get(id);
      if (!cursor) {
        cursor = document.createElement('div');
        cursor.className = 'map-pointer';
        cursor.append(document.createElement('span'));
        document.body.append(cursor);
        cursors.set(id, cursor);
      }
      if (cursor.style.getPropertyValue('--member-color') !== member.color)
        cursor.style.setProperty('--member-color', member.color);
      const label = cursor.firstChild;
      if (label.textContent !== member.name) label.textContent = member.name;
      cursor.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px)';
      cursor.classList.toggle('left', p.x > App.vp.w - 200);
      cursor.classList.toggle('above', p.y > App.vp.h - 58);
    }
    for (const point of remote) if (point[0] !== self) place(point);
    if (local) place(local);
    for (const [id, cursor] of cursors) {
      if (!visible.has(id)) {
        cursor.remove();
        cursors.delete(id);
      }
    }
  }

  App.updatePointers = () => {
    local = null;
    const { sx, sy, inside } = App.mouse;
    if (App.mode === 'pointer' && inside && !document.hidden && connected()) {
      const { x, y } = App.vp.screenToImage(sx, sy);
      if (x >= 0 && y >= 0 && x <= App.imgW && y <= App.imgH)
        local = [self, Math.round(x), Math.round(y), App.pages.indexOf(activePage())];
    }
    draw();
  };

  // Не копим очередь перемещений при медленном соединении.
  async function send() {
    if (busy || !connected() || (!local && !sent)) return;
    const body = JSON.stringify(local || [self]);
    if (body === sent) return;
    busy = true;
    try {
      const res = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, signal: AbortSignal.timeout(3000)
      });
      if (res.ok) sent = body === JSON.stringify([self]) ? '' : body;
      else if (res.status === 400 || res.status === 404) {
        sent = '';
        setMode('pan');
        toast('Указка недоступна на этой версии сервера');
      }
    } catch { /* следующая отправка передаст актуальное положение */ }
    finally { busy = false; }
  }
  setInterval(send, 50);
  document.addEventListener('visibilitychange', () => { App.updatePointers(); send(); });
  $('btnPointer').onclick = () => setMode(App.mode === 'pointer' ? 'pan' : 'pointer');
  return {
    members(list) { members = list; App.updatePointers(); },
    positions(points) { remote = points; draw(); },
    reset() { sent = ''; remote = []; local = null; draw(); }
  };
}

function connectSharedMap(code, initial = null) {
  $('shareProject').classList.add('hidden');
  showInvitation(code);
  const endpoint = code ? '/api/map/' + code : '/api/map';
  const store = App.markers;
  for (const id of ['btnImportMarkers', 'btnAddSymbolsDir', 'btnTour']) {
    $(id).disabled = true;
    $(id).title = 'Доступно в одиночном режиме';
  }
  const start = $('btnStart');
  start.disabled = true;
  start.textContent = 'Открыть общую карту';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  $('statusbar').prepend(status);
  const menuStatus = status.cloneNode();
  start.before(menuStatus);
  let count = 0, base = initial, incoming, sending = false, stopped = false;
  let project = !!initial;
  let baseline = initial ? JSON.stringify(initial) : '';
  function pageTarget(p) {
    return p.id === App.activePageId ? store : App.pageContent[p.id];
  }
  function currentBody() {
    if (!project) return JSON.stringify({ ...base, markers: store.markers, shapes: store.shapes });
    const sheets = App.pages.map(p => {
      const { markers, shapes } = pageTarget(p);
      return { markers, shapes };
    });
    return JSON.stringify({ ...base, sheets });
  }
  const self = Array.from(crypto.getRandomValues(new Uint8Array(8)),
    n => n.toString(16).padStart(2, '0')).join('');
  let stream;
  const pointers = setupPointers(self, endpoint,
    () => !stopped && stream?.readyState === EventSource.OPEN);
  $('roomTitle').textContent = code ? 'Сессия ' + code : 'Общая карта';
  $('roomToggle').onclick = () => {
    const hidden = $('roomBody').classList.toggle('hidden');
    $('roomToggle').setAttribute('aria-expanded', String(!hidden));
  };
  $('roomLeave').onclick = () => {
    const dirty = sending || (base && baseline !== currentBody());
    if (dirty && !confirm('Есть неотправленные правки. Покинуть сессию и потерять их?')) return;
    stopped = true;
    stream.close();
    location.replace('/');
  };
  function joinMap() {
    const name = $('studentName').value.trim().replace(/\s+/g, ' ') || 'Гость';
    $('roomPanel').classList.remove('hidden');
    stream?.close();
    subscribe(endpoint + '?member=' + self + ':' + encodeURIComponent(name));
  }
  function report(message) {
    status.hidden = false;
    status.textContent = menuStatus.textContent = message;
  }
  function stop(message) {
    stopped = true;
    stream.close();
    pointers.reset();
    report(message);
    toast(message, 8000);
  }
  function online() {
    status.hidden = true;
    menuStatus.textContent = count + ' в сети';
  }
  report('Подключение к общей карте…');
  function receive(data) {
    if (base && data.session !== base.session) {
      stop('Сервер перезапущен. Сохраните работу и обновите страницу');
      return;
    }
    if (!incoming || data.revision > incoming.revision) incoming = data;
  }
  function subscribe(url) {
    stream = new EventSource(url);
    let lastMembers;
    stream.addEventListener('members', e => {
      if (lastMembers === e.data) return;
      lastMembers = e.data;
      pointers.members(renderMembers(JSON.parse(e.data), self));
    });
    stream.addEventListener('pointers', e => pointers.positions(JSON.parse(e.data)));
    stream.addEventListener('project', e => {
      if (project) return;
      try {
        loadSharedProject(JSON.parse(e.data));
        project = true;
      } catch {
        stop('Не удалось открыть проект сессии');
      }
    });
    stream.addEventListener('map', e => receive(JSON.parse(e.data)));
    stream.onerror = () => {
      pointers.reset();
      lastMembers = undefined;
      $('roomTotal').textContent = 'Нет связи';
      $('roomMembers').replaceChildren();
      if (stream.readyState === EventSource.CLOSED)
        stop('Сессия недоступна. Проверьте ссылку или создайте новую сессию.');
      else report('Нет связи · повторное подключение…');
    };
    stream.addEventListener('presence', e => {
      count = Number(e.data);
      if (!lastMembers) {
        $('roomTotal').textContent = count + ' в сети';
        $('roomMembers').textContent = 'Для списка нужен обновлённый сервер.';
      }
      if (base && !sending && !stopped) online();
    });
  }
  if (initial) joinMap();
  else {
    start.addEventListener('click', joinMap, { once: true });
    subscribe(endpoint);
  }

  function mergePage(data, previous, page) {
    const target = pageTarget(page);
    const clean = new MarkerStore(App.cal, App.vp);
    clean.symbols = store.symbols;
    clean.fromJSON(data.markers);
    clean.fromJSONShapes(data.shapes);
    const markers = sharedPatch(previous?.markers || [], clean.markers);
    const shapes = sharedPatch(previous?.shapes || [], clean.shapes);
    if (markers.conflict(target.markers) || shapes.conflict(target.shapes))
      toast('Конфликт правок. Сохранена первая принятая версия объекта', 5000);
    if (target === store && (markers.changed.has(App.selectedMarker) || shapes.changed.has(App.selectedMarker)))
      hideMarkerPop();
    function apply(target) {
      target.markers = markers.apply(target.markers);
      target.shapes = shapes.apply(target.shapes);
    }
    apply(target);
    if (target === store) {
      for (const stack of [History.undoStack, History.redoStack]) {
        stack.forEach((value, i) => {
          const snap = JSON.parse(value);
          apply(snap);
          stack[i] = JSON.stringify(snap);
        });
      }
    }
    return { markers: clean.markers, shapes: clean.shapes };
  }

  function merge(data) {
    const { session, revision } = data;
    if (project) {
      if (data.sheets?.length !== App.pages.length) return stop('Состав страниц не совпадает с проектом');
      const sheets = App.pages.map((page, i) => mergePage(data.sheets[i], base?.sheets[i], page));
      base = { session, revision, sheets };
    } else {
      base = { session, revision, ...mergePage(data, base, activePage()) };
    }
    // Не оставляем в эталоне ссылок на редактируемые объекты.
    baseline = JSON.stringify(base);
    base = JSON.parse(baseline);
    start.disabled = false;
    online();
    requestRender();
  }

  async function sync() {
    if (sending || stopped || stream.readyState !== EventSource.OPEN ||
        App.dragObj || App.rotating || App.resizing || App.labelDrag || App.labelResize) return;
    if (incoming) {
      if (!base || incoming.revision > base.revision) merge(incoming);
      incoming = null;
    }
    if (!base || stopped) return;
    const body = currentBody();
    if (body === baseline) return;
    sending = true;
    report('Общая карта · отправка…');
    try {
      const res = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body, signal: AbortSignal.timeout(8000)
      });
      if (res.status === 409) receive(await res.json());
      else if (res.ok) {
        const { revision } = await res.json();
        if (stopped) return;
        base = { ...JSON.parse(body), revision };
        baseline = JSON.stringify(base);
        online();
      } else stop('Правки не отправлены (' + res.status + '). Сохраните карту в файл');
    } catch {
      report('Правки не отправлены · повторяем…');
      await new Promise(resolve => setTimeout(resolve, 1500));
    } finally {
      sending = false;
    }
  }
  setInterval(sync, 120);
}
