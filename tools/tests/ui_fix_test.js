// ui_fix_test.js — проверка: панель маркеров не вылезает за низ экрана
// (скроллится), нет горизонтального скролла, поповер прижат к краям.
// Запуск: node tools/tests/ui_fix_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'ui_fix_test.png';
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
    '--headless=new', '--disable-gpu', '--window-size=1366,700', // низкое окно — проверка вылезания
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
    const click = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(200);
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
    await sleep(300);

    // Два своих знака — палитра длиннее
    await evalJs(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = '#b02030'; g.beginPath(); g.arc(32, 32, 28, 0, 7); g.fill();
      App.markers.addSymbol('Знак А', c.toDataURL('image/png'));
      g.fillStyle = '#2060b0'; g.fillRect(4, 4, 56, 56);
      App.markers.addSymbol('Знак Б', c.toDataURL('image/png'));
      buildSymbolPalette();
    })()`);
    await sleep(300);

    // Панель: не вылезает за низ, нет горизонтального скролла
    console.log('панель:', await evalJs(`JSON.stringify({
      bottom: Math.round(document.getElementById('markerPanel').getBoundingClientRect().bottom),
      winH: window.innerHeight,
      scrollW: document.getElementById('markerPanel').scrollWidth,
      clientW: document.getElementById('markerPanel').clientWidth,
      canScroll: document.getElementById('markerPanel').scrollHeight > document.getElementById('markerPanel').clientHeight
    })`));

    // Знак у верхнего края карты → поповер не должен уйти выше экрана
    await evalJs("document.querySelector('#symbolPalette .msym').click()");
    await click(660, 140);   // верх карты
    await click(660, 140);   // открыть поповер
    await sleep(300);
    console.log('поповер:', await evalJs(`JSON.stringify((r => ({
      top: Math.round(r.top), left: Math.round(r.left),
      bottom: Math.round(r.bottom), right: Math.round(r.right),
      winW: window.innerWidth, winH: window.innerHeight
    }))(document.getElementById('markerPop').getBoundingClientRect()))`));

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT);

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
