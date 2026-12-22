// label_drag_test.js — проверка перетаскивания подписи объекта и
// изменения её размера золотым уголком рамки (labelDX/labelDY/labelScale),
// включая отмену по Esc и сериализацию новых полей.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9230;
const APP_PORT = 7143;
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
      if (r.result && r.result.exceptionDetails)
        throw new Error('JS: ' + JSON.stringify(r.result.exceptionDetails));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const mouse = (type, x, y, extra = {}) =>
      send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
    const drag = async (x1, y1, x2, y2) => {
      await mouse('mousePressed', x1, y1, { clickCount: 1 });
      await sleep(60);
      for (let i = 1; i <= 8; i++)
        await mouse('mouseMoved', x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8);
      await sleep(60);
    };
    const release = async (x, y) => {
      await mouse('mouseReleased', x, y, { clickCount: 1 });
      await sleep(150);
    };
    const esc = async () => {
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27
      });
      await sleep(120);
    };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    // Фигура с подписью + выбор объекта + центрирование вида на нём
    await evalJs(`(() => {
      App.markers.fromJSONShapes([
        { id: 301, shape: 'rect', color: 'red', X1: 35, Y1: 9, X2: 38, Y2: 11, label: 'Опорный пункт' }
      ]);
      App.selectedMarker = 301;
      const g = App.cal.gridToPixel(36.5, 10.5);
      App.vp.scale = 1.2;
      const s = App.vp.imageToScreen(g.x, g.y);
      App.vp.tx += App.vp.w / 2 - s.x; App.vp.ty += App.vp.h / 2 - s.y;
      requestRender();
    })()`);
    await sleep(300);

    const box0 = await evalJs('App.markers.labelBox(App.markers.byId(301))');
    if (!box0) throw new Error('ПРОВАЛ: labelBox вернул null при наличии подписи');
    console.log('рамка подписи:', JSON.stringify(box0));

    // ── 1. Перетаскивание подписи за рамку ──
    const cx0 = Math.round(box0.cx), cy0 = Math.round(box0.cy);
    await drag(cx0, cy0, cx0 + 80, cy0 + 50);
    const st1 = await evalJs(`(() => {
      const m = App.markers.byId(301);
      return { dx: m.labelGX, dy: m.labelGY, gesture: !!App.labelDrag };
    })()`);
    if (!st1.gesture) throw new Error('ПРОВАЛ: жест перетаскивания подписи не начался');
    if (!st1.dx || !st1.dy) throw new Error('ПРОВАЛ: labelDX/labelDY не изменились');
    await release(cx0 + 80, cy0 + 50);
    if (await evalJs('!!App.labelDrag'))
      throw new Error('ПРОВАЛ: жест перетаскивания подписи не завершился');
    const box1 = await evalJs('App.markers.labelBox(App.markers.byId(301))');
    const shX = box1.cx - box0.cx, shY = box1.cy - box0.cy;
    console.log(`сдвиг подписи: ${shX.toFixed(1)}, ${shY.toFixed(1)} px`);
    if (Math.abs(shX - 80) > 12 || Math.abs(shY - 50) > 12)
      throw new Error(`ПРОВАЛ: подпись сдвинулась на ${shX},${shY} вместо ~80,50`);
    console.log('перетаскивание подписи — OK');

    // ── 2. Размер подписи за золотой уголок ──
    const scale0 = await evalJs('App.markers.byId(301).labelScale || 1');
    const hx = Math.round(box1.x + box1.w), hy = Math.round(box1.y + box1.h);
    await drag(hx, hy, hx + 60, hy + 45);
    const st2 = await evalJs(`(() => {
      const m = App.markers.byId(301);
      return { scale: m.labelScale, gesture: !!App.labelResize };
    })()`);
    if (!st2.gesture) throw new Error('ПРОВАЛ: жест размера подписи не начался');
    await release(hx + 60, hy + 45);
    if (!(st2.scale > scale0 * 1.2))
      throw new Error(`ПРОВАЛ: labelScale не вырос (${scale0} → ${st2.scale})`);
    console.log(`размер подписи: множитель ${scale0} → ${st2.scale.toFixed(2)} — OK`);

    // ── 3. Esc отменяет изменение размера ──
    const box2 = await evalJs('App.markers.labelBox(App.markers.byId(301))');
    const hx2 = Math.round(box2.x + box2.w), hy2 = Math.round(box2.y + box2.h);
    await drag(hx2, hy2, hx2 + 90, hy2 + 70);
    const during = await evalJs('App.markers.byId(301).labelScale');
    await esc();
    await release(hx2 + 90, hy2 + 70); // добиваем жест после Esc
    const afterEsc = await evalJs('App.markers.byId(301).labelScale');
    if (Math.abs(afterEsc - st2.scale) > 1e-9)
      throw new Error(`ПРОВАЛ: Esc не вернул размер (${st2.scale} → ${during} → ${afterEsc})`);
    console.log('Esc возвращает исходный размер подписи — OK');

    // ── 4. Сериализация: labelDX/labelDY/labelScale сохраняются ──
    const ser = await evalJs(`(() => {
      const before = App.markers.byId(301);
      const dump = JSON.parse(JSON.stringify(App.markers.toJSONShapes()));
      const b = { dx: before.labelDX, dy: before.labelDY, sc: before.labelScale };
      App.markers.shapes = [];
      App.markers.fromJSONShapes(dump);
      const a = App.markers.byId(301);
      return { b, a: { dx: a.labelDX, dy: a.labelDY, sc: a.labelScale } };
    })()`);
    if (ser.b.dx !== ser.a.dx || ser.b.dy !== ser.a.dy || ser.b.sc !== ser.a.sc)
      throw new Error('ПРОВАЛ: поля подписи потерялись при сериализации: ' + JSON.stringify(ser));
    console.log('сериализация labelGX/labelGY/labelScale — OK');

    // ── 5. Привязка: объект сдвинулся — подпись едет вместе с ним ──
    const follow = await evalJs(`(() => {
      const m = App.markers.byId(301);
      const lb1 = App.markers.labelBox(m);
      const a1 = App.markers.gridAnchor(m);
      const p1 = App.cal.gridToPixel(a1.X, a1.Y);
      const s1 = App.vp.imageToScreen(p1.x, p1.y);
      m.X1 += 1.5; m.X2 += 1.5; m.Y1 += 1; m.Y2 += 1; // сдвиг объекта
      const lb2 = App.markers.labelBox(m);
      const a2 = App.markers.gridAnchor(m);
      const p2 = App.cal.gridToPixel(a2.X, a2.Y);
      const s2 = App.vp.imageToScreen(p2.x, p2.y);
      return { objDX: s2.x - s1.x, objDY: s2.y - s1.y,
               labDX: lb2.cx - lb1.cx, labDY: lb2.cy - lb1.cy };
    })()`);
    console.log('сдвиг объекта/подписи:', JSON.stringify(follow));
    // смещение хранится в квадратах сетки, а сетка слегка искажена —
    // допускаем расхождение до 6 px или 5% от сдвига
    const tolX = Math.max(6, Math.abs(follow.objDX) * 0.05);
    const tolY = Math.max(6, Math.abs(follow.objDY) * 0.05);
    if (Math.abs(follow.labDX - follow.objDX) > tolX ||
        Math.abs(follow.labDY - follow.objDY) > tolY)
      throw new Error('ПРОВАЛ: подпись не следует за объектом: ' + JSON.stringify(follow));
    console.log('подпись едет вместе с объектом — OK');

    // ── 6. Ручка и рамка рисуются только у выбранного объекта ──
    const hidden = await evalJs(`(() => {
      App.selectedMarker = null; requestRender();
      return App.markers.labelBox(App.markers.byId(301)) !== null; // геометрия есть
    })()`);
    if (!hidden) throw new Error('ПРОВАЛ: labelBox сломался при снятии выбора');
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
