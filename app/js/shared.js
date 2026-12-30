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

function connectSharedMap() {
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
  let count = 0, base, incoming, sending = false, stopped = false;
  let baseline = '';
  const stream = new EventSource('/api/map');
  function report(message) {
    status.textContent = menuStatus.textContent = message;
  }
  function stop(message) {
    stopped = true;
    stream.close();
    report(message);
    toast(message, 8000);
  }
  function online() {
    report('● Общая карта · ' + count + ' в сети');
  }
  report('Подключение к общей карте…');
  stream.onerror = () => report('Нет связи · повторное подключение…');
  stream.addEventListener('presence', e => {
    count = Number(e.data);
    if (base && !sending && !stopped) online();
  });
  function receive(data) {
    if (base && data.session !== base.session) {
      stop('Сервер перезапущен. Сохраните работу и обновите страницу');
      return;
    }
    if (!incoming || data.revision > incoming.revision) incoming = data;
  }
  stream.addEventListener('map', e => receive(JSON.parse(e.data)));

  function merge(data) {
    const clean = new MarkerStore(App.cal, App.vp);
    clean.symbols = store.symbols;
    clean.fromJSON(data.markers);
    clean.fromJSONShapes(data.shapes);
    const markers = sharedPatch(base?.markers || [], clean.markers);
    const shapes = sharedPatch(base?.shapes || [], clean.shapes);
    if (markers.conflict(store.markers) || shapes.conflict(store.shapes))
      toast('Конфликт правок. Сохранена первая принятая версия объекта', 5000);
    if (markers.changed.has(App.selectedMarker) || shapes.changed.has(App.selectedMarker))
      hideMarkerPop();
    function apply(target) {
      target.markers = markers.apply(target.markers);
      target.shapes = shapes.apply(target.shapes);
    }
    apply(store);
    for (const stack of [History.undoStack, History.redoStack]) {
      stack.forEach((value, i) => {
        const snap = JSON.parse(value);
        apply(snap);
        stack[i] = JSON.stringify(snap);
      });
    }
    base = { session: data.session, revision: data.revision,
      markers: clean.markers, shapes: clean.shapes };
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
    if (!base) return;
    const body = JSON.stringify({ ...base, markers: store.markers, shapes: store.shapes });
    if (body === baseline) return;
    sending = true;
    report('Общая карта · отправка…');
    try {
      const res = await fetch('/api/map', {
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
