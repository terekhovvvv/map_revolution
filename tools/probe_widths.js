// probe_widths.js — замеры тулбара/поиска на разных ширинах окна
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9234;
const APP_PORT = 7147;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const server = spawn(process.execPath, ['server.js', '--port', String(APP_PORT)], { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cdp-'));
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--window-size=1920,900',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'
  ], { stdio: 'ignore' });
  try {
    let targets = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
        targets = await r.json();
        if (targets.length) break;
      } catch { }
    }
    const page = targets.find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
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
    await send('Page.navigate', { url: `http://localhost:${APP_PORT}/` });
    await sleep(2500);
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnMarker').click()"); // открыть левую панель
    await sleep(400);

    for (const w of [1920, 1600, 1366, 1255, 1100, 950]) {
      await send('Emulation.setDeviceMetricsOverride',
        { width: w, height: 800, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const r = JSON.parse(await evalJs(`(() => {
        const tb = document.getElementById('toolbar').getBoundingClientRect();
        const sp = document.getElementById('searchPanel').getBoundingClientRect();
        const mp = document.getElementById('markerPanel').getBoundingClientRect();
        const sb = document.getElementById('statusbar').getBoundingClientRect();
        return JSON.stringify({ vw: innerWidth, scale: +App.uiScale.toFixed(2),
          tbR: tb.right|0, tbH: tb.height|0,
          spT: sp.top|0, spR: sp.right|0,
          oneRow: sp.top < tb.bottom && tb.top < sp.bottom && tb.right < sp.left,
          mpT: mp.top|0, sbB: (innerHeight - sb.bottom)|0,
          inView: sp.right <= innerWidth && tb.right <= innerWidth &&
                  sb.left >= 0 && sb.right <= innerWidth });
      })()`));
      console.log(w, JSON.stringify(r), r.oneRow && r.inView ? 'OK' : 'ПРОБЛЕМА');
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`probe_${w}.png`, Buffer.from(shot.result.data, 'base64'));
    }
    ws.close();
  } finally {
    edge.kill(); server.kill();
    await sleep(1000);
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; }
      catch { await sleep(500); }
    }
  }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
