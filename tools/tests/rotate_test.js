// rotate_test.js — проверка вращения объектов за ручку:
// знак, фигура, сброс, отмена по Escape, сериализация.
// Запуск: node tools/tests/rotate_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'rotate_test.png';
const PORT = 9229;
const APP_PORT = 7142;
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
    const click = async (x, y) => {
      await mouse('mousePressed', x, y, { clickCount: 1 });
      await mouse('mouseReleased', x, y, { clickCount: 1 });
      await sleep(150);
    };
    // протяжка ручки по дуге: от позиции ручки к точке (tx,ty)
    const rotateDrag = async (h, tx, ty) => {
      await mouse('mousePressed', Math.round(h.x), Math.round(h.y), { clickCount: 1 });
      await sleep(60);
      for (let i = 1; i <= 10; i++)
        await mouse('mouseMoved',
          Math.round(h.x + (tx - h.x) * i / 10), Math.round(h.y + (ty - h.y) * i / 10));
      await mouse('mouseReleased', Math.round(tx), Math.round(ty), { clickCount: 1 });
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

    // ── 1. Свой знак: клик → поповер → ручка есть ──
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
    await click(700, 400); // клик по знаку → карточка
    await sleep(250);
    check('поповер открыт', await evalJs(
      "!document.getElementById('markerPop').classList.contains('hidden')"));
    check('строка поворота видна', await evalJs(
      "!document.getElementById('mpRotRow').classList.contains('hidden')"));
    const h1 = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.rotationHandle(App.markers.markers[0]))"));
    check('ручка вращения над знаком', h1 && h1.y < h1.cy);

    // ── 2. Вращение знака ~90°: ручка сверху → точка справа от центра ──
    await rotateDrag(h1, h1.cx + 60, h1.cy);
    const rot1 = await evalJs("App.markers.markers[0].rot");
    check('знак повёрнут ~90°', Math.abs(rot1 - Math.PI / 2) < 0.15);
    console.log('  rot =', (rot1 * 180 / Math.PI).toFixed(1) + '°');
    check('в поповере 90°', (await evalJs(
      "document.getElementById('mpRotInput').value")) === '90');

    // ── 3. Сброс кнопкой ──
    await evalJs("document.getElementById('mpRotReset').click()");
    await sleep(150);
    check('сброс поворота', (await evalJs("App.markers.markers[0].rot")) === 0);
    // undo возвращает поворот
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))");
    await sleep(150);
    check('undo вернул поворот',
      Math.abs(await evalJs("App.markers.markers[0].rot") - Math.PI / 2) < 0.15);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))");
    await sleep(150);
    check('undo снял вращение', (await evalJs("App.markers.markers[0].rot") || 0) === 0);
    await evalJs("document.getElementById('mpClose').click()");

    // ── 4. Фигура (прямоугольник): вращение + Escape отменяет ──
    await evalJs("document.querySelector('[data-shape=\"rect\"]').click()");
    await mouse('mousePressed', 550, 500, { clickCount: 1 });
    await sleep(60);
    for (let i = 1; i <= 8; i++)
      await mouse('mouseMoved', 550 + 25 * i, 500 + 12 * i);
    await mouse('mouseReleased', 750, 596, { clickCount: 1 });
    await sleep(200);
    await click(650, 548); // центр рамки → карточка
    await sleep(250);
    const h2 = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.rotationHandle(App.markers.shapes[0]))"));
    check('ручка у фигуры есть', !!h2);
    // начинаем вращение и жмём Escape — поворот должен откатиться
    await mouse('mousePressed', Math.round(h2.x), Math.round(h2.y), { clickCount: 1 });
    await sleep(60);
    for (let i = 1; i <= 6; i++)
      await mouse('mouseMoved', Math.round(h2.x + 10 * i), Math.round(h2.y + 4 * i));
    await sleep(100);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await sleep(100);
    await mouse('mouseReleased', Math.round(h2.x + 60), Math.round(h2.y + 24), { clickCount: 1 });
    check('Escape отменил вращение фигуры',
      (await evalJs("App.markers.shapes[0].rot") || 0) === 0);

    // вращаем по-настоящему ~45°
    // (Escape-отмена выше закрыла карточку кликом мимо фигуры — выделяем её снова)
    await click(650, 548);
    await sleep(250);
    const h3 = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.rotationHandle(App.markers.shapes[0]))"));
    await rotateDrag(h3, h3.cx + 45, h3.cy - 45);
    const rot2 = await evalJs("App.markers.shapes[0].rot");
    check('фигура повёрнута ~45°', Math.abs(rot2 - Math.PI / 4) < 0.15);
    console.log('  rot фигуры =', (rot2 * 180 / Math.PI).toFixed(1) + '°');
    await evalJs("document.getElementById('mpClose').click()");

    // ── 5. Сериализация: rot переживает экспорт/импорт ──
    const rt = JSON.parse(await evalJs(`(() => {
      const dump = JSON.parse(JSON.stringify({
        markers: App.markers.toJSON(), shapes: App.markers.toJSONShapes() }));
      App.markers.clear();
      App.markers.fromJSON(dump.markers);
      App.markers.fromJSONShapes(dump.shapes);
      return JSON.stringify({
        rectRot: App.markers.shapes[0] ? App.markers.shapes[0].rot : null });
    })()`));
    check('rot фигуры после импорта', Math.abs((rt.rectRot || 0) - rot2) < 1e-9);

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT);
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
