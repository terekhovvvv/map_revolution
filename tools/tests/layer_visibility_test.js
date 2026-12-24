// layer_visibility_test.js — независимое скрытие пользовательских объектов
// и жёлтого слоя названий городов. Проверяются флаги, пиксели Canvas,
// сохранность объектов, hit-test, консоль и HTTP-ошибки.
// Запуск из корня: node tools/tests/layer_visibility_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'layer_visibility_test.png';
const STEM = OUT.replace(/\.png$/i, '');
const shotName = suffix => `${STEM.replace(/_test$/, '')}_${suffix}_test.png`;
const PORT = 9229;
const APP_PORT = 7142;
const BROWSER = process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL_APP = `http://localhost:${APP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const server = spawn(process.execPath, ['tools/server.js', '--port', String(APP_PORT)],
    { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-cdp-'));
  const browser = spawn(BROWSER, [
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
    const errors = [];
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
      if (!m.method) return;
      events.push(m.method);
      if (m.method === 'Runtime.exceptionThrown')
        errors.push('JS: ' + JSON.stringify(m.params.exceptionDetails));
      if (m.method === 'Network.loadingFailed' && !m.params.canceled)
        errors.push('HTTP: ' + m.params.errorText);
      if (m.method === 'Network.responseReceived' && m.params.response.status >= 400)
        errors.push(`HTTP ${m.params.response.status}: ${m.params.response.url}`);
    };
    const send = (method, params = {}) => new Promise(res => {
      const mid = ++id; pending.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
    const evalJs = async expr => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
      if (r.result && r.result.exceptionDetails)
        throw new Error('JS evaluate: ' + JSON.stringify(r.result.exceptionDetails));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const fail = msg => { throw new Error('ПРОВАЛ: ' + msg); };
    const shot = async file => {
      const result = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(result.result.data, 'base64'));
    };
    const canvasHash = () => evalJs(`(() => {
      const d = App.ctx.getImageData(0, 0, App.canvas.width, App.canvas.height).data;
      let h = 2166136261;
      for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 16777619); }
      return h >>> 0;
    })()`);
    const setCheckbox = async (id, checked) => {
      await evalJs(`(() => {
        const c = document.getElementById('${id}');
        if (c.checked !== ${checked}) c.click();
      })()`);
      await sleep(180);
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    for (let i = 0; i < 40; i++) {
      const ready = await evalJs('!!(window.App && App.bitmap && App.cityLabelsBitmap && App.cal.isReady)');
      if (ready) break;
      await sleep(250);
    }
    if (!(await evalJs('!!(App.bitmap && App.cityLabelsBitmap && App.cal.isReady)')))
      fail('карта или слой городских подписей не загрузились');

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(200);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(200);

    const dims = JSON.parse(await evalJs(`JSON.stringify({
      map: [App.imgW, App.imgH], labels: [App.cityLabelsBitmap.width, App.cityLabelsBitmap.height]
    })`));
    if (dims.map.join(',') !== '3146,2464' || dims.labels.join(',') !== dims.map.join(','))
      fail('размеры карты и слоя не совпадают: ' + JSON.stringify(dims));
    console.log('размеры карты и слоя:', dims.map.join('×'), '— OK');

    // Все четыре пункта меню доступны.
    await evalJs("document.getElementById('btnTextMenu').click()");
    await sleep(150);
    const items = await evalJs(
      "[...document.querySelectorAll('#textMenu .tb-round')].map(l => l.textContent.trim())");
    for (const text of ['Убрать подписи элементов', 'Убрать подпись карты',
      'Убрать значки и элементы', 'Убрать названия городов'])
      if (!items.some(x => x.includes(text))) fail('нет пункта меню: ' + text);
    await shot(OUT);
    await evalJs("document.getElementById('btnTextMenu').click()");

    // Крупный фрагмент первой жёлтой подписи: Бангиху, рамка x=1777..1854, y=871..895.
    await evalJs('App.vp.centerOnImage(1815, 883, 4); requestRender()');
    await sleep(250);
    const citiesOn = await canvasHash();
    await shot(shotName('cities_on'));
    await setCheckbox('chkHideCities', true);
    const citiesOff = await canvasHash();
    if (citiesOn === citiesOff) fail('скрытие городов не меняет пиксели Canvas');
    if (await evalJs('App.showCityLabels !== false || App.showObjects !== true'))
      fail('флаг городов неверен или затронут режим объектов');
    await shot(shotName('cities_off'));
    await setCheckbox('chkHideCities', false);
    if ((await canvasHash()) !== citiesOn) fail('слой городов не восстановился без расхождений');
    console.log('городские подписи: скрытие и точное восстановление — OK');

    // Пользовательская фигура в текущем фрагменте карты.
    await evalJs(`(() => {
      const a = App.cal.pixelToGrid(1740, 790), b = App.cal.pixelToGrid(1890, 970);
      App.markers.fromJSONShapes([{
        id: 901, shape: 'rect', color: 'red', label: 'Тестовый рубеж',
        X1: a.X, Y1: a.Y, X2: b.X, Y2: b.Y
      }]);
      App.selectedMarker = null;
      requestRender();
    })()`);
    await sleep(200);
    const objectsOn = await canvasHash();
    await shot(shotName('objects_on'));
    const center = JSON.parse(await evalJs(`(() => {
      const s = App.markers.byId(901), pts = App.markers.shapeScreenPts(s);
      return JSON.stringify({x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2});
    })()`));
    await setCheckbox('chkHideObjects', true);
    const objectsOff = await canvasHash();
    if (objectsOn === objectsOff) {
      console.log('диагностика скрытия:', objectsOn, objectsOff,
        await evalJs(`JSON.stringify({shown: App.showObjects, shapes: App.markers.shapes,
          center: ${JSON.stringify(center)}, vp: {scale: App.vp.scale, tx: App.vp.tx, ty: App.vp.ty}})`));
      fail('скрытие объектов не меняет пиксели Canvas');
    }
    const hiddenState = JSON.parse(await evalJs(`JSON.stringify({
      shown: App.showObjects, cities: App.showCityLabels,
      shapes: App.markers.shapes.length, selected: App.selectedMarker,
      hit: hitVisibleMarker(${center.x}, ${center.y}, true),
      base: App.markers.base.shapes.length + App.markers.base.markers.length
    })`));
    if (hiddenState.shown !== false || hiddenState.cities !== true || hiddenState.shapes !== 1 ||
        hiddenState.selected !== null || hiddenState.hit !== null || hiddenState.base < 1)
      fail('объекты скрыты неверно: ' + JSON.stringify(hiddenState));
    await shot(shotName('objects_off'));
    await setCheckbox('chkHideObjects', false);
    if ((await canvasHash()) !== objectsOn) fail('пользовательский объект не восстановился');
    if (!(await evalJs('App.markers.shapes.length === 1 && App.markers.byId(901).label === "Тестовый рубеж"')))
      fail('данные пользовательского объекта изменились');
    console.log('пользовательские объекты: скрытие, защита hit-test и восстановление — OK');

    if (errors.length) fail('ошибки страницы:\n' + errors.join('\n'));
    console.log('консоль: ошибок нет; HTTP 404: нет — OK');
    console.log('скриншоты:', OUT, shotName('cities_on'), shotName('cities_off'), shotName('objects_off'));
    console.log('ИТОГ: OK');
    ws.close();
  } finally {
    browser.kill();
    server.kill();
    await sleep(1000);
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; }
      catch { await sleep(500); }
    }
  }
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
