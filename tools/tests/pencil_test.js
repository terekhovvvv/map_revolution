// pencil_test.js — проверка фигур «Стрелка» и «Карандаш»:
// отрисовка, hitTest, поповер, перетаскивание, сериализация.
// Запуск: node tools/tests/pencil_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'pencil_test.png';
const PORT = 9228;
const APP_PORT = 7141;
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

    // ── Стрелка: протяжка (600,300) → (900,400) ──
    await evalJs("document.querySelector('[data-shape=\"arrow\"]').click()");
    await drag(600, 300, 900, 400);
    const arrow = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.shapes.find(s => s.shape === 'arrow') || null)"));
    check('стрелка создана', !!arrow);

    // поповер стрелки: клик по середине
    await click(750, 350);
    await sleep(250);
    const arrowPop = await evalJs("document.getElementById('mpCoords').textContent");
    console.log('  поповер стрелки:', arrowPop);
    check('в поповере длина и дир. угол',
      arrowPop.includes('Длина') && arrowPop.includes('Дир. угол'));
    await evalJs("document.getElementById('mpClose').click()");

    // ── Карандаш: кривая от руки ──
    await evalJs("document.querySelector('[data-color=\"blue\"]').click()");
    await evalJs("document.querySelector('[data-shape=\"pencil\"]').click()");
    await mouse('mousePressed', 550, 550, { clickCount: 1 });
    await sleep(60);
    // волнистая линия
    for (let i = 1; i <= 40; i++) {
      const x = 550 + i * 8;
      const y = 550 + Math.sin(i / 4) * 60;
      await mouse('mouseMoved', x, y);
    }
    await mouse('mouseReleased', 872, 550, { clickCount: 1 });
    await sleep(200);
    const pencil = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.shapes.find(s => s.shape === 'pencil') || null)"));
    check('карандаш создан', !!pencil);
    check('точек в ломаной > 20', pencil && pencil.pts.length > 20);
    console.log('  точек в ломаной:', pencil ? pencil.pts.length : 0);

    // hitTest по ломаной (середина кривой)
    const midPt = JSON.parse(await evalJs(`(() => {
      const s = App.markers.shapes.find(s => s.shape === 'pencil');
      const pts = App.markers.pencilScreenPts(s);
      const p = pts[Math.floor(pts.length / 2)];
      return JSON.stringify(p);
    })()`));
    check('hitTest по ломаной',
      await evalJs(`(App.markers.hitTest(${midPt.x}, ${midPt.y}) || {}).shape === 'pencil'`));

    // поповер ломаной: длина
    await click(Math.round(midPt.x), Math.round(midPt.y));
    await sleep(250);
    const pencilPop = await evalJs("document.getElementById('mpCoords').textContent");
    console.log('  поповер карандаша:', pencilPop);
    check('в поповере ломаной длина', pencilPop.includes('Длина'));
    await evalJs("document.getElementById('mpClose').click()");

    // перетаскивание ломаной за сегмент
    const ptsBefore = await evalJs(
      "JSON.stringify(App.markers.shapes.find(s => s.shape === 'pencil').pts[0])");
    await drag(Math.round(midPt.x), Math.round(midPt.y),
               Math.round(midPt.x) + 60, Math.round(midPt.y) + 60);
    const ptsAfter = await evalJs(
      "JSON.stringify(App.markers.shapes.find(s => s.shape === 'pencil').pts[0])");
    check('ломаная перетащена', ptsBefore !== ptsAfter);

    // сериализация: экспорт → импорт сохраняет pts
    const roundtrip = JSON.parse(await evalJs(`(() => {
      const dump = JSON.parse(JSON.stringify({
        markers: App.markers.toJSON(),
        shapes: App.markers.toJSONShapes()
      }));
      App.markers.clear();
      App.markers.fromJSON(dump.markers);
      App.markers.fromJSONShapes(dump.shapes);
      const p = App.markers.shapes.find(s => s.shape === 'pencil');
      const a = App.markers.shapes.find(s => s.shape === 'arrow');
      return JSON.stringify({ pencilPts: p ? p.pts.length : 0, arrow: !!a });
    })()`));
    check('после импорта ломаная с точками', roundtrip.pencilPts > 20);
    check('после импорта стрелка на месте', roundtrip.arrow === true);

    // ластик стирает ломаную
    await evalJs("document.getElementById('btnEraser').click()");
    const midPt2 = JSON.parse(await evalJs(`(() => {
      const s = App.markers.shapes.find(s => s.shape === 'pencil');
      const pts = App.markers.pencilScreenPts(s);
      const p = pts[Math.floor(pts.length / 2)];
      return JSON.stringify(p);
    })()`));
    await click(Math.round(midPt2.x), Math.round(midPt2.y));
    check('ластик стёр ломаную',
      await evalJs("!App.markers.shapes.some(s => s.shape === 'pencil')"));
    // undo возвращает
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))");
    await sleep(150);
    check('undo вернул ломаную',
      await evalJs("App.markers.shapes.some(s => s.shape === 'pencil')"));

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
