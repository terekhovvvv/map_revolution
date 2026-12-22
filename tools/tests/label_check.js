// label_check.js — визуальная проверка подписей элементов:
// чёрный Arial без подложки, фиксированный экранный размер при любом зуме.
// Делает два скриншота: крупный и мелкий масштаб.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9228;
const APP_PORT = 7141;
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
      return r.result && r.result.result ? r.result.result.value : undefined;
    };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    await evalJs(`(() => {
      App.markers.fromJSONShapes([
        { id: 301, shape: 'rect', color: 'red', X1: 35, Y1: 9, X2: 38, Y2: 11, label: 'Опорный пункт' },
        { id: 302, shape: 'ellipse', color: 'blue', X1: 39, Y1: 12, X2: 41, Y2: 13.5, label: 'Район сбора' }
      ]);
      App.markers.fromJSON([
        { id: 303, type: 'text', color: 'red', X: 36.5, Y: 10.4, label: 'Пост', size: 0.3, outline: false }
      ]);
    })()`);
    // Текст привязан к карте: размер растёт пропорционально зуму
    // (как у знаков и как у подложки — «фактический размер на местности»)
    const fixed = await evalJs(`(() => {
      const m = App.markers.byId(303);
      const b = App.markers.base.markers[0];
      App.vp.scale = 0.5; const a1 = App.markers.textMetrics(m).fontPx;
      const b1 = App.markers.textMetrics(b).fontPx;
      App.vp.scale = 2.0; const a2 = App.markers.textMetrics(m).fontPx;
      const b2 = App.markers.textMetrics(b).fontPx;
      return { user1: a1, user2: a2, base1: b1, base2: b2 };
    })()`);
    console.log('fontPx текст при зуме 0.5/2.0:', JSON.stringify(fixed));
    if (Math.abs(fixed.user1 * 4 - fixed.user2) > 0.5)
      throw new Error('ПРОВАЛ: пользовательский текст не масштабируется с картой');
    if (Math.abs(fixed.base1 * 4 - fixed.base2) > 0.5)
      throw new Error('ПРОВАЛ: текст подложки не масштабируется с картой');
    console.log('текст и подложка масштабируются с картой — OK');
    // крупный масштаб: центр на подпись прямоугольника
    await evalJs(`(() => {
      const g = App.cal.gridToPixel(36.5, 10.5);
      App.vp.scale = 1.2;
      const s = App.vp.imageToScreen(g.x, g.y);
      App.vp.tx += App.vp.w / 2 - s.x; App.vp.ty += App.vp.h / 2 - s.y;
      requestRender();
    })()`);
    await sleep(400);
    let shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('label_zoom_in_test.png', Buffer.from(shot.result.data, 'base64'));

    // мелкий масштаб: вся карта
    await evalJs("App.vp.fit(App.imgW, App.imgH); requestRender()");
    await sleep(400);
    shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('label_zoom_out_test.png', Buffer.from(shot.result.data, 'base64'));

    console.log('скриншоты сохранены: label_zoom_in_test.png, label_zoom_out_test.png');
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
