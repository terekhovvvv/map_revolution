// drag_test.js — проверка мгновенного перетаскивания знаков/фигур (этап A):
// клик без сдвига открывает карточку, сдвиг с зажатой ЛКМ — двигает объект.
// Запуск: node tools/tests/drag_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'drag_test.png';
const PORT = 9225;
const APP_PORT = 7138;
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

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnMarker').click()");
    await sleep(200);

    // Свой знак из палитры «Доп. усл. обозначения» в (600, 400)
    // (встроенные типы «точка/штаб/…» упразднены — только текст и свои PNG)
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
    await click(600, 400);
    const before = await evalJs(
      "JSON.stringify(App.markers.markers[0] && {X: App.markers.markers[0].X, Y: App.markers.markers[0].Y})");
    console.log('знак до перетаскивания:', before);

    // Перетаскивание знака: (600,400) → (800,500)
    await drag(600, 400, 800, 500);
    const after = await evalJs(
      "JSON.stringify(App.markers.markers[0] && {X: App.markers.markers[0].X, Y: App.markers.markers[0].Y})");
    console.log('знак после перетаскивания:', after);
    const b = JSON.parse(before), a = JSON.parse(after);
    if (Math.abs(a.X - b.X) < 0.05 || Math.abs(a.Y - b.Y) < 0.05)
      throw new Error('ПРОВАЛ: знак не переместился');
    console.log('поповер после drag скрыт:', await evalJs(
      "document.getElementById('markerPop').classList.contains('hidden')"));

    // Клик без сдвига по знаку → карточка
    // (знак перетаскивался с сохранением смещения захвата — кликаем в его
    // фактическую экранную позицию)
    const sp = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.screenPos(App.markers.markers[0]))"));
    console.log('screenPos знака после drag:', JSON.stringify(sp));
    await click(Math.round(sp.x), Math.round(sp.y));
    await sleep(250);
    console.log('маркеров:', await evalJs("App.markers.markers.length"),
      '| selectedMarker:', await evalJs("App.selectedMarker"),
      '| dragObj:', await evalJs("JSON.stringify(App.dragObj)"));
    console.log('поповер после click:', await evalJs(
      "document.getElementById('mpTitle').textContent"));
    await evalJs("document.getElementById('mpClose').click()");

    // Фигура: прямоугольник, затем перетаскивание за центр
    // (координаты внутри скана карты: левый край изображения правее x≈370)
    await evalJs("document.querySelector('[data-shape=\"rect\"]').click()");
    await mouse('mousePressed', 600, 300, { clickCount: 1 });
    await sleep(80);
    for (let i = 1; i <= 8; i++)
      await mouse('mouseMoved', 600 + 200 * i / 8, 300 + 120 * i / 8);
    await mouse('mouseReleased', 800, 420, { clickCount: 1 });
    await sleep(150);
    console.log('shapes после протяжки:', await evalJs("App.markers.shapes.length"));
    const rBefore = await evalJs(
      "JSON.stringify(({X1,X2,Y1,Y2} = App.markers.shapes[0], {X1,X2,Y1,Y2}))");
    await drag(700, 360, 700, 560); // центр рамки вниз на 200 px
    const rAfter = await evalJs(
      "JSON.stringify(({X1,X2,Y1,Y2} = App.markers.shapes[0], {X1,X2,Y1,Y2}))");
    console.log('фигура до:', rBefore);
    console.log('фигура после:', rAfter);
    const rb = JSON.parse(rBefore), ra = JSON.parse(rAfter);
    if (Math.abs(ra.X1 - rb.X1) + Math.abs(ra.Y1 - rb.Y1) < 0.05)
      throw new Error('ПРОВАЛ: фигура не переместилась');

    // Линейка: проверяем подписи всех плеч у сохранённого замера (скриншот)
    await evalJs("document.getElementById('btnRuler').click()");
    await click(700, 600);
    await click(1000, 650);
    await click(1250, 500);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    console.log('замеров сохранено:', await evalJs("App.ruler.saved.length"));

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

main().catch(e => { console.error(e.message); process.exit(1); });
