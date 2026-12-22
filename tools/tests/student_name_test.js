// student_name_test.js — фамилия из главного меню подставляется в шапку
// листа и выравнивается по правому краю строки «Начальник связи 2 мсб».
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9232;
const APP_PORT = 7145;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_APP = `http://localhost:${APP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const server = spawn(process.execPath, ['tools/server.js', '--port', String(APP_PORT)], { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cdp-'));
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--window-size=1600,900',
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

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(2000);

    // Длинная фамилия → «Приступить к работе»
    await evalJs(`(() => {
      const inp = document.getElementById('studentName');
      inp.value = 'А. Александровский-Невский';
      document.getElementById('btnStart').click();
    })()`);
    await sleep(400);

    const st = await evalJs(`(() => {
      const base = App.markers.base.markers;
      const nameM = base.find(m => m.type === 'text' && m.label === 'А. Александровский-Невский');
      const titleM = base.find(m => m.type === 'text' && m.label === 'Начальник связи 2 мсб');
      const old = base.find(m => m.type === 'text' && m.label === 'И. Иванов');
      if (!nameM || !titleM) return { fail: 'надписи не найдены', old: !!old };
      const pn = App.markers.screenPos(nameM), pt = App.markers.screenPos(titleM);
      const wn = App.markers.textMetrics(nameM).w, wt = App.markers.textMetrics(titleM).w;
      return {
        rightName: pn.x + wn / 2, rightTitle: pt.x + wt / 2,
        old: !!old,
        saved: localStorage.getItem('beresta_student')
      };
    })()`);
    console.log(JSON.stringify(st));
    if (st.fail) throw new Error('ПРОВАЛ: ' + st.fail);
    if (st.old) throw new Error('ПРОВАЛ: старая подпись «И. Иванов» осталась');
    if (st.saved !== 'А. Александровский-Невский')
      throw new Error('ПРОВАЛ: фамилия не сохранена в localStorage');
    const drift = Math.abs(st.rightName - st.rightTitle);
    if (drift > 4)
      throw new Error(`ПРОВАЛ: правый край подписи уехал от края шапки на ${drift.toFixed(1)} px`);
    console.log(`подпись заменена, правый край совпадает с шапкой (расхождение ${drift.toFixed(1)} px) — OK`);

    // Перезагрузка: фамилия подставлена в поле из localStorage
    await send('Page.navigate', { url: URL_APP });
    await sleep(2000);
    const prefilled = await evalJs("document.getElementById('studentName').value");
    if (prefilled !== 'А. Александровский-Невский')
      throw new Error('ПРОВАЛ: поле не заполнено из прошлого сеанса: ' + prefilled);
    console.log('поле заполнено фамилией из прошлого сеанса — OK');

    console.log('ИТОГ: OK');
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
