// zorder_test.js — ПКМ-меню объекта: замок + передний/задний план.
// Проверяет: меню из 3 пунктов у курсора, переключение замка,
// перестановку z-порядка фигур и откат по Ctrl+Z.
// Запуск: node tools/tests/zorder_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'zorder_test.png';
const PORT = 9226;
const APP_PORT = 7139;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_APP = `http://localhost:${APP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
    const rclick = async (x, y) => {
      await send('Input.dispatchMouseEvent',
        { type: 'mousePressed', x, y, button: 'right', clickCount: 1 });
      await send('Input.dispatchMouseEvent',
        { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 });
      await sleep(200);
    };
    const fail = msg => { throw new Error('ПРОВАЛ: ' + msg); };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    // Два перекрывающихся прямоугольника: красный (нижний) и синий (верхний)
    await evalJs(`App.markers.fromJSONShapes([
      { id: 101, shape: 'rect', color: 'red',  X1: 35, Y1: 10, X2: 37, Y2: 12, label: '' },
      { id: 102, shape: 'rect', color: 'blue', X1: 36, Y1: 11, X2: 38, Y2: 13, label: '' }
    ])`);
    await evalJs('requestRender()');
    await sleep(300);

    // Экранная точка в зоне перекрытия (внутри обоих прямоугольников)
    const pt = JSON.parse(await evalJs(`JSON.stringify((() => {
      const g = App.cal.gridToPixel(36.5, 11.5);
      return App.vp.imageToScreen(g.x, g.y);
    })())`));
    console.log('точка перекрытия:', Math.round(pt.x), Math.round(pt.y));

    // ПКМ → меню из 3 пунктов
    await rclick(Math.round(pt.x), Math.round(pt.y));
    if (await evalJs("document.getElementById('lockPop').classList.contains('hidden')"))
      fail('меню ПКМ не появилось');
    const btns = await evalJs(
      "[...document.querySelectorAll('#lockPop button')].map(b => b.textContent.trim()).join(' | ')");
    console.log('пункты меню:', btns);
    if (!/Заблокировать/.test(btns) || !/передний план/.test(btns) || !/задний план/.test(btns))
      fail('в меню не все 3 пункта');
    // верхним должен быть выбран синий (id 102 — последний в массиве)
    const hitId = await evalJs("document.getElementById('lockPop').dataset.markerId");
    console.log('объект под курсором:', hitId);
    if (hitId !== '102') fail('ПКМ выбрал не верхний объект');
    const menuShot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('zorder_menu_test.png', Buffer.from(menuShot.result.data, 'base64'));

    // «На задний план» → синий становится нижним
    await evalJs("document.getElementById('lockPopBack').click()");
    await sleep(200);
    let order = await evalJs("App.markers.shapes.map(s => s.id).join(',')");
    console.log('порядок после «на задний план»:', order);
    if (order !== '102,101') fail('z-порядок не изменился (задний план)');
    if (!(await evalJs("document.getElementById('lockPop').classList.contains('hidden')")))
      fail('меню не закрылось после действия');

    // ПКМ снова → теперь под курсором красный (101); «На передний план» синего
    await rclick(Math.round(pt.x), Math.round(pt.y));
    const hitId2 = await evalJs("document.getElementById('lockPop').dataset.markerId");
    console.log('объект под курсором после перестановки:', hitId2);
    if (hitId2 !== '101') fail('после перестановки верхним должен быть 101');
    await evalJs("document.getElementById('lockPop').classList.remove('hidden')");
    await evalJs("document.getElementById('lockPop').dataset.markerId = '102'");
    await evalJs("document.getElementById('lockPopFront').click()");
    await sleep(200);
    order = await evalJs("App.markers.shapes.map(s => s.id).join(',')");
    console.log('порядок после «на передний план»:', order);
    if (order !== '101,102') fail('z-порядок не изменился (передний план)');

    // Кнопки слоёв в карточке объекта работают так же, как ПКМ-меню
    await evalJs("showMarkerPop(App.markers.byId(101))");
    await sleep(250);
    if (await evalJs("document.getElementById('markerPop').classList.contains('hidden')"))
      fail('карточка не открылась');
    await evalJs("document.getElementById('mpFront').click()");
    await sleep(150);
    order = await evalJs("App.markers.shapes.map(s => s.id).join(',')");
    console.log('порядок после «На передний план» в карточке:', order);
    if (order !== '102,101') fail('кнопка слоя в карточке не сработала');
    await evalJs("History.undo()");
    await evalJs("document.getElementById('mpClose').click()");
    await sleep(150);

    // Замок через меню: текст кнопки переключается, меню остаётся открытым
    await rclick(Math.round(pt.x), Math.round(pt.y));
    await evalJs("document.getElementById('lockPopBtn').click()");
    await sleep(150);
    const lockTxt = await evalJs("document.getElementById('lockPopBtn').textContent");
    const locked = await evalJs("App.markers.byId(102).locked");
    console.log('после замка: текст =', lockTxt, '| locked =', locked);
    if (locked !== true || !/Разблокировать/.test(lockTxt)) fail('замок не переключился');
    if (await evalJs("document.getElementById('lockPop').classList.contains('hidden')"))
      fail('меню замка должно оставаться открытым');

    // Откат: Ctrl+Z четырежды (замок, front из карточки, front, back)
    await evalJs("document.getElementById('lockPop').classList.add('hidden')");
    for (let i = 0; i < 4; i++) await evalJs('History.undo()');
    await sleep(200);
    order = await evalJs("App.markers.shapes.map(s => s.id).join(',')");
    const lockedAfter = await evalJs("App.markers.byId(102).locked");
    console.log('после 3×undo: порядок =', order, '| locked =', lockedAfter);
    if (order !== '101,102' || lockedAfter) fail('undo не вернул исходное состояние');

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT);
    console.log('ИТОГ: OK');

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

main().catch(e => { console.error(e.message || e); process.exit(1); });
