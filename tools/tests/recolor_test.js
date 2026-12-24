// recolor_test.js — перекрашивание выделенных фигур и парных PNG через палитру.
// Проверяет синхронизацию активного цвета, отмену и неизменность знаков без пары.
// Запуск при работающем сервере на порту 7100: node tools/tests/recolor_test.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9228;
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL_APP = process.env.BERESTA_URL || 'http://127.0.0.1:7100/?recolor=test';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;

function check(name, cond) {
  console.log((cond ? '  ✓ ' : '  ✗ ПРОВАЛ ') + name);
  if (!cond) failures++;
}

async function main() {
  if (!fs.existsSync(CHROME)) throw new Error('Google Chrome не найден');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-recolor-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--window-size=1600,900',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    'about:blank'
  ], { stdio: 'ignore' });
  let ws;

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
        targets = await response.json();
        if (targets.length) break;
      } catch { /* Chrome ещё запускается */ }
    }
    if (!targets || !targets.length) throw new Error('CDP не поднялся');
    const page = targets.find(t => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        pending.get(message.id)(message);
        pending.delete(message.id);
      } else if (message.method) events.push(message.method);
    };
    const send = (method, params = {}) => new Promise(resolve => {
      const mid = ++id;
      pending.set(mid, resolve);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async expression => {
      const response = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (response.result && response.result.exceptionDetails)
        throw new Error(response.result.exceptionDetails.text);
      return response.result && response.result.result
        ? response.result.result.value : undefined;
    };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(100);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await evalJs("document.getElementById('btnMarker').click()");
    check('поле поворота отображается без стрелок-спиннеров', await evalJs(
      "getComputedStyle(document.getElementById('mpRotInput')).appearance === 'textfield'"));
    check('дополнительный раздел содержит все 376 встроенных PNG', await evalJs(
      "document.querySelectorAll('#additionalBuiltinPalette .msym').length === 376"));
    check('основной раздел сохраняет прежние 21 знак', await evalJs(
      "document.querySelectorAll('#builtinPalette .msym').length === 21"));

    const shapes = ['ellipse', 'rect', 'triangle', 'line', 'arrow'];
    for (let i = 0; i < shapes.length; i++) {
      const shape = shapes[i];
      await evalJs(`(() => {
        const m = App.markers.addShape('${shape}', 'red', ${10 + i * 3}, 10,
          ${12 + i * 3}, 12);
        window.recolorId = m.id;
        showMarkerPop(m);
      })()`);
      check(`${shape}: при выделении активен исходный красный`, await evalJs(
        "document.querySelector('.mcolor[data-color=\"red\"]').classList.contains('active')"));
      await evalJs("document.querySelector('.mcolor[data-color=\"blue\"]').click()");
      check(`${shape}: палитра меняет цвет выделенной фигуры`, await evalJs(
        "App.markers.byId(window.recolorId).color === 'blue'"));
      check(`${shape}: в палитре активен синий`, await evalJs(
        "document.querySelector('.mcolor[data-color=\"blue\"]').classList.contains('active')"));

      const historyBefore = await evalJs('History.undoStack.length');
      await evalJs("document.querySelector('.mcolor[data-color=\"blue\"]').click()");
      check(`${shape}: повторный выбор цвета не добавляет запись истории`,
        await evalJs('History.undoStack.length') === historyBefore);
      await evalJs('History.undo()');
      check(`${shape}: отмена возвращает красный`, await evalJs(
        "App.markers.byId(window.recolorId).color === 'red'"));
      await evalJs('History.redo()');
      check(`${shape}: повтор возвращает синий`, await evalJs(
        "App.markers.byId(window.recolorId).color === 'blue'"));
    }

    await evalJs(`(() => {
      const m = App.markers.addPencil('green', [{ X: 30, Y: 10 }, { X: 32, Y: 12 }]);
      window.recolorId = m.id;
      showMarkerPop(m);
    })()`);
    check('pencil: при выделении активен исходный зелёный', await evalJs(
      "document.querySelector('.mcolor[data-color=\"green\"]').classList.contains('active')"));
    await evalJs("document.querySelector('.mcolor[data-color=\"purple\"]').click()");
    check('pencil: палитра меняет цвет ломаной', await evalJs(
      "App.markers.byId(window.recolorId).color === 'purple'"));
    await evalJs('History.undo()');
    check('pencil: отмена возвращает зелёный', await evalJs(
      "App.markers.byId(window.recolorId).color === 'green'"));

    await evalJs(`(() => {
      const m = App.markers.add('custom', '', 35, 15);
      m.symbol = 'b_knp_msbr';
      m.size = 0.75;
      m.rot = 0.4;
      window.recolorId = m.id;
      showMarkerPop(m);
    })()`);
    check('парный PNG: при выделении активен красный', await evalJs(
      "document.querySelector('.mcolor[data-color=\"red\"]').classList.contains('active')"));
    check('карточка PNG: название картинки скрыто', await evalJs(
      "document.getElementById('mpTitle').classList.contains('hidden')"));
    check('карточка PNG: видна строка цвета', await evalJs(
      "!!document.getElementById('mpColorRow') && " +
      "!document.getElementById('mpColorRow').classList.contains('hidden')"));
    check('карточка PNG: два круглых значка без текста', await evalJs(`(() => {
      const buttons = [...document.querySelectorAll('#mpColorRow .mp-color')];
      return buttons.length === 2 && buttons.every(b => !b.textContent.trim() &&
        getComputedStyle(b).borderRadius === '50%');
    })()`));
    check('карточка PNG: кружки имеют подсказки и активный красный', await evalJs(`(() => {
      const red = document.getElementById('mpColorRed');
      const blue = document.getElementById('mpColorBlue');
      return red && blue && red.title === 'Красный' && blue.title === 'Синий' &&
        red.classList.contains('active');
    })()`));
    const popupColorReady = await evalJs("!!document.getElementById('mpColorBlue')");
    if (popupColorReady) await evalJs("document.getElementById('mpColorBlue').click()");
    const pngSwitched = await evalJs(
      "App.markers.byId(window.recolorId).symbol === 'b_knp_msbr_blue'");
    check('парный PNG: красный заменяется синим', pngSwitched);
    check('парный PNG: геометрия не меняется', await evalJs(`JSON.stringify((() => {
      const m = App.markers.byId(window.recolorId);
      return { X: m.X, Y: m.Y, size: m.size, rot: m.rot };
    })()) === '{"X":35,"Y":15,"size":0.75,"rot":0.4}'`));
    if (pngSwitched) {
      const pngHistoryBefore = await evalJs('History.undoStack.length');
      await evalJs("document.querySelector('.mcolor[data-color=\"blue\"]').click()");
      check('парный PNG: повторный синий не добавляет запись истории',
        await evalJs('History.undoStack.length') === pngHistoryBefore);
      await evalJs('History.undo()');
      check('парный PNG: отмена возвращает красный', await evalJs(
        "App.markers.byId(window.recolorId).symbol === 'b_knp_msbr'"));
      await evalJs('History.redo()');
      check('парный PNG: повтор возвращает синий', await evalJs(
        "App.markers.byId(window.recolorId).symbol === 'b_knp_msbr_blue'"));
      await evalJs('showMarkerPop(App.markers.byId(window.recolorId))');
      check('парный PNG: после повторного синего палитра показывает синий', await evalJs(
        "document.querySelector('.mcolor[data-color=\"blue\"]').classList.contains('active')"));
      await evalJs("document.getElementById('mpColorRed').click()");
      check('парный PNG: синий переключается обратно на красный', await evalJs(
        "App.markers.byId(window.recolorId).symbol === 'b_knp_msbr'"));
    }

    await evalJs(`(() => {
      const m = App.markers.add('custom', '', 36, 15);
      m.symbol = 'b_znak_014_str5';
      window.recolorId = m.id;
      showMarkerPop(m);
    })()`);
    await evalJs("document.querySelector('.mcolor[data-color=\"blue\"]').click()");
    check('чёрный PNG без пары не меняется', await evalJs(
      "App.markers.byId(window.recolorId).symbol === 'b_znak_014_str5'"));
    check('карточка знака без пары: название и выбор цвета скрыты', await evalJs(
      "document.getElementById('mpTitle').classList.contains('hidden') && " +
      "!!document.getElementById('mpColorRow') && " +
      "document.getElementById('mpColorRow').classList.contains('hidden')"));

    await evalJs(`(() => {
      const m = App.markers.add('custom', 'red', 37, 15);
      m.symbol = 'test';
      window.recolorId = m.id;
      showMarkerPop(m);
    })()`);
    await evalJs("document.querySelector('.mcolor[data-color=\"blue\"]').click()");
    check('непарный пользовательский PNG не меняется', await evalJs(
      "App.markers.byId(window.recolorId).symbol === 'test' && " +
      "App.markers.byId(window.recolorId).color === 'red'"));

    await evalJs('hideMarkerPop()');
    await evalJs("document.querySelector('.mcolor[data-color=\"orange\"]').click()");
    check('без выделения палитра задаёт цвет новых объектов', await evalJs(
      "App.markerColor === 'orange'"));

    console.log(failures === 0 ? 'ИТОГ: OK' : `ИТОГ: провалов ${failures}`);
    process.exitCode = failures === 0 ? 0 : 1;
    ws.close();
  } finally {
    if (ws && ws.readyState === WebSocket.OPEN) ws.close();
    chrome.kill();
    await sleep(500);
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; }
      catch { await sleep(300); }
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
