// textmenu_test.js — меню «Подписи» (четыре круглые галочки) и «Обстановка»
// в тулбаре: открытие/закрытие, раздельное скрытие текста, перенос
// кнопок обстановки из левой панели, отсутствие «Сетки».
// Запуск: node tools/tests/textmenu_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'textmenu_test.png';
const PORT = 9227;
const APP_PORT = 7140;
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
    const click = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(150);
    };
    const fail = msg => { throw new Error('ПРОВАЛ: ' + msg); };
    const vis = sel => evalJs(
      `!document.getElementById('${sel}').classList.contains('hidden')`);

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    // «Сетки» в тулбаре больше нет, «Обстановка» перенесена из левой панели
    if (await evalJs("!!document.getElementById('btnGrid')"))
      fail('кнопка «Сетка» осталась в тулбаре');
    if (await evalJs("!!document.querySelector('#markerPanel #btnExportMarkers')"))
      fail('кнопки обстановки остались в левой панели');
    if (await evalJs("!!document.getElementById('envCol')"))
      fail('секция envCol осталась в левой панели');
    console.log('тулбар: «Сетка» убрана, обстановка вынесена из панели — OK');

    // Подписанная фигура + текстовая метка на карте
    await evalJs("document.getElementById('btnMarker').click()");
    await sleep(200);
    await evalJs(`(() => {
      App.markers.fromJSONShapes([
        { id: 201, shape: 'rect', color: 'red', X1: 35, Y1: 10, X2: 37, Y2: 12, label: 'Рубеж' }
      ]);
      App.markers.fromJSON([
        { id: 202, type: 'text', color: 'blue', X: 38.5, Y: 11, label: 'Цель', size: 0.3, outline: false }
      ]);
    })()`);
    await evalJs('requestRender()');
    await sleep(200);

    // ── Меню «Подписи» ──
    await evalJs("document.getElementById('btnTextMenu').click()");
    await sleep(200);
    if (!(await vis('textMenu'))) fail('меню «Подписи» не открылось');
    const items = await evalJs(
      "[...document.querySelectorAll('#textMenu .tb-round')].map(l => l.textContent.trim()).join(' | ')");
    console.log('пункты меню «Подписи»:', items);
    if (!/Убрать подписи элементов/.test(items) || !/Убрать подпись карты/.test(items))
      fail('в меню «Подписи» не оба пункта');
    // круглые галочки: кастомный .dot, нативный input скрыт
    const round = await evalJs(`(() => {
      const d = document.querySelector('#textMenu .dot');
      const inp = document.querySelector('#textMenu input');
      const br = getComputedStyle(d).borderRadius;
      return { radius: br, inputHidden: getComputedStyle(inp).display === 'none' };
    })()`);
    console.log('галочка:', JSON.stringify(round));
    if (parseInt(round.radius) < 8 || !round.inputHidden)
      fail('галочки не круглые или нативный input виден');

    // Скриншот открытого меню
    let shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));

    // Галочка 1: убрать подписи элементов → подпись карты остаётся
    await evalJs(`(() => {
      const c = document.getElementById('chkHideElems');
      c.checked = true; c.dispatchEvent(new Event('change'));
    })()`);
    await sleep(150);
    let st = JSON.parse(await evalJs(
      "JSON.stringify({e: App.showText, m: App.showBaseText})"));
    console.log('после «убрать элементы»:', JSON.stringify(st));
    if (st.e !== false || st.m !== true) fail('флаги подписей элементов неверны');

    // Галочка 2: убрать подпись карты → скрыто всё
    await evalJs(`(() => {
      const c = document.getElementById('chkHideMap');
      c.checked = true; c.dispatchEvent(new Event('change'));
    })()`);
    await sleep(150);
    st = JSON.parse(await evalJs(
      "JSON.stringify({e: App.showText, m: App.showBaseText, dim: document.getElementById('btnTextMenu').classList.contains('dim')})"));
    console.log('после обеих галочек:', JSON.stringify(st));
    if (st.e !== false || st.m !== false || !st.dim) fail('флаги при двух галочках неверны');

    // Снять первую: видны только подписи элементов
    await evalJs(`(() => {
      const c = document.getElementById('chkHideElems');
      c.checked = false; c.dispatchEvent(new Event('change'));
    })()`);
    await sleep(150);
    st = JSON.parse(await evalJs(
      "JSON.stringify({e: App.showText, m: App.showBaseText})"));
    console.log('элементы видны, карта скрыта:', JSON.stringify(st));
    if (st.e !== true || st.m !== false) fail('раздельное управление не работает');
    // снять вторую — всё видно
    await evalJs(`(() => {
      const c = document.getElementById('chkHideMap');
      c.checked = false; c.dispatchEvent(new Event('change'));
    })()`);

    // Клик мимо — меню закрывается
    await click(800, 500);
    if (await vis('textMenu')) fail('меню «Подписи» не закрылось кликом мимо');

    // ── Меню «Обстановка» ──
    await evalJs("document.getElementById('btnEnv').click()");
    await sleep(200);
    if (!(await vis('envMenu'))) fail('меню «Обстановка» не открылось');
    const envBtns = await evalJs(
      "[...document.querySelectorAll('#envMenu button')].map(b => b.id).join(',')");
    console.log('кнопки «Обстановки»:', envBtns);
    if (!/btnExportMarkers/.test(envBtns) || !/btnImportMarkers/.test(envBtns) ||
        !/btnExportPng/.test(envBtns) || !/btnClearMarkers/.test(envBtns))
      fail('в меню «Обстановка» не все кнопки');
    // открытие «Подписей» закрывает «Обстановку»
    await evalJs("document.getElementById('btnTextMenu').click()");
    await sleep(200);
    if (await vis('envMenu')) fail('«Обстановка» не закрылась при открытии «Подписей»');
    if (!(await vis('textMenu'))) fail('«Подписи» не открылись после «Обстановки»');
    await click(800, 500);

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
