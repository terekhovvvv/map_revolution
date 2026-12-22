// undo_test.js — проверка истории действий (отмена/повтор):
// постановка знака, фигура, перетаскивание, ластик, линейка, Ctrl+Z/Ctrl+Y.
// Запуск: node tools/tests/undo_test.js
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9227;
const APP_PORT = 7140;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_APP = `http://localhost:${APP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, cond) {
  console.log((cond ? '  ✓ ' : '  ✗ ПРОВАЛ ') + name);
  if (!cond) failures++;
}

async function main() {
  const server = spawn(process.execPath, ['tools/server.js', '--port', String(APP_PORT)],
    { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cdp-'));
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--window-size=1600,900',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
        targets = await r.json();
        if (targets.length) break;
      } catch { /* ещё не поднялся */ }
    }
    if (!targets || !targets.length) throw new Error('CDP не поднялся');
    const page = targets.find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

    let id = 0;
    const pending = new Map();
    const events = [];
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      else if (m.method) events.push(m.method);
    };
    const send = (method, params = {}) => new Promise(res => {
      const mid = ++id; pending.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const mouse = (type, x, y, extra = {}) =>
      send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
    const drag = async (x1, y1, x2, y2) => {
      await mouse('mousePressed', x1, y1, { clickCount: 1 });
      await sleep(60);
      for (let i = 1; i <= 8; i++)
        await mouse('mouseMoved', x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8);
      await mouse('mouseReleased', x2, y2, { clickCount: 1 });
      await sleep(150);
    };
    const click = async (x, y) => {
      await mouse('mousePressed', x, y, { clickCount: 1 });
      await mouse('mouseReleased', x, y, { clickCount: 1 });
      await sleep(150);
    };
    const key = async k => {
      await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', ctrlKey: true }))`);
      await sleep(120);
    };
    const counts = () => evalJs(
      "JSON.stringify({m: App.markers.markers.length, s: App.markers.shapes.length, " +
      "saved: App.ruler.saved.length, pts: App.ruler.points.length})").then(JSON.parse);

    await send('Page.enable');
    // confirm() в headless может блокироваться — подменяем сразу на каждой странице
    await send('Page.addScriptToEvaluateOnNewDocument',
      { source: 'window.confirm = () => true;' });
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    // кнопки в начале неактивны
    check('кнопки ↶↷ изначально disabled',
      await evalJs("document.getElementById('btnUndo').disabled && document.getElementById('btnRedo').disabled"));

    // 1. Постановка знака → undo → redo
    await evalJs("document.getElementById('btnMarker').click()");
    await evalJs(`(() => {
      if (!App.markers.symbols.some(s => !s.builtin)) {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const g = c.getContext('2d');
        g.fillStyle = '#b02030'; g.beginPath(); g.arc(16, 16, 13, 0, 7); g.fill();
        App.markers.addSymbol('Тестовый знак', c.toDataURL('image/png'), null, 'Тест');
        buildSymbolPalette();
      }
    })()`);
    await sleep(200);
    await evalJs("document.querySelector('#symbolPalette .msym').click()");
    await click(700, 400);
    check('знак поставлен', (await counts()).m === 1);
    await key('z');
    check('undo: знак убран', (await counts()).m === 0);
    await key('y');
    check('redo: знак возвращён', (await counts()).m === 1);

    // 2. Фигура протяжкой → undo
    await evalJs("document.querySelector('[data-shape=\"rect\"]').click()");
    await drag(600, 300, 800, 420);
    check('фигура добавлена', (await counts()).s === 1);
    await key('z');
    check('undo: фигура убрана', (await counts()).s === 0);

    // 3. Перетаскивание знака → undo возвращает на место
    // (инструмент после постановки сбрасывается — перетаскивание работает и без выбора)
    const posBefore = await evalJs(
      "JSON.stringify({X: App.markers.markers[0].X, Y: App.markers.markers[0].Y})");
    const sp = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.screenPos(App.markers.markers[0]))"));
    await drag(Math.round(sp.x), Math.round(sp.y), Math.round(sp.x) + 150, Math.round(sp.y) + 80);
    const posMoved = await evalJs(
      "JSON.stringify({X: App.markers.markers[0].X, Y: App.markers.markers[0].Y})");
    check('знак перемещён', posBefore !== posMoved);
    await key('z');
    const posUndo = await evalJs(
      "JSON.stringify({X: App.markers.markers[0].X, Y: App.markers.markers[0].Y})");
    check('undo: знак на прежнем месте', posUndo === posBefore);

    // 4. Ластик → undo возвращает удалённое
    await evalJs("document.getElementById('btnEraser').click()");
    const sp2 = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.screenPos(App.markers.markers[0]))"));
    await click(Math.round(sp2.x), Math.round(sp2.y));
    check('ластик: знак удалён', (await counts()).m === 0);
    await key('z');
    check('undo: знак восстановлен', (await counts()).m === 1);

    // 5. Линейка: две точки + завершение → undo снимает замер, ещё undo — точки
    await evalJs("document.getElementById('btnRuler').click()");
    await click(700, 600);
    await click(1000, 650);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await sleep(150);
    check('замер сохранён', (await counts()).saved === 1);
    await key('z');
    check('undo: замер снят (saved=0)', (await counts()).saved === 0);
    await key('z');
    let c = await counts();
    check('undo: убрана вторая точка (pts=1)', c.pts === 1);
    await key('z');
    c = await counts();
    check('undo: убрана первая точка (pts=0)', c.pts === 0);

    // 6. Очистка обстановки → undo
    await evalJs("document.getElementById('btnMarker').click()");
    await evalJs("document.getElementById('btnClearMarkers').click()");
    await sleep(200);
    // confirm() в headless автоматически отклоняется? — проверим состояние
    c = await counts();
    console.log('  после очистки:', JSON.stringify(c));

    // 7. Кнопки тулбара доступны после действий
    check('кнопка ↶ активна после действий',
      await evalJs("!document.getElementById('btnUndo').disabled"));

    console.log(failures === 0 ? 'ИТОГ: OK' : `ИТОГ: провалов ${failures}`);
    process.exitCode = failures === 0 ? 0 : 1;

    ws.close();
  } finally {
    edge.kill();
    server.kill();
    await sleep(1000);
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; }
      catch { await sleep(500); }
    }
  }
}

main().catch(e => { console.error(e.message); process.exit(1); });
