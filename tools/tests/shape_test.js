// shape_test.js — проверка рисования фигур в режиме «Маркеры»:
// поднимает dev-сервер, открывает приложение безголовым Edge,
// рисует линию/прямоугольник/эллипс/треугольник протяжкой мыши (CDP),
// открывает поповер фигуры и снимает скриншоты.
// Запуск: node tools/tests/shape_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'shape_test.png';
const OUT2 = OUT.replace(/\.png$/i, '') + '_pop.png';
const PORT = 9224;
const APP_PORT = 7137;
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
      const mid = await evalJs(
        "JSON.stringify({mode: App.mode, shape: App.shapeType, drawing: !!App.drawingShape})");
      console.log(`  mid-drag (${x1},${y1}):`, mid);
      for (let i = 1; i <= 8; i++)
        await mouse('mouseMoved', x1 + (x2 - x1) * i / 8, y1 + (y2 - y1) * i / 8);
      await mouse('mouseReleased', x2, y2, { clickCount: 1 });
      await sleep(150);
      console.log('  shapes:', await evalJs("App.markers.shapes.map(s => s.shape).join(',')"));
    };
    const click = async (x, y) => {
      await mouse('mousePressed', x, y, { clickCount: 1 });
      await mouse('mouseReleased', x, y, { clickCount: 1 });
      await sleep(150);
    };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800); // догрузка карты

    // «Приступить к работе» → справка → «Продолжить» → режим «Маркеры»
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnMarker').click()");
    await sleep(200);

    // Прямоугольник (красный — цвет по умолчанию)
    await evalJs("document.querySelector('[data-shape=\"rect\"]').click()");
    await drag(400, 250, 700, 430);
    // Эллипс (зелёный)
    await evalJs("document.querySelector('[data-color=\"green\"]').click()");
    await evalJs("document.querySelector('[data-shape=\"ellipse\"]').click()");
    await drag(850, 280, 1150, 520);
    // Треугольник (синий)
    await evalJs("document.querySelector('[data-color=\"blue\"]').click()");
    await evalJs("document.querySelector('[data-shape=\"triangle\"]').click()");
    await drag(400, 540, 750, 720);
    // Линия (чёрный)
    await evalJs("document.querySelector('[data-color=\"black\"]').click()");
    await evalJs("document.querySelector('[data-shape=\"line\"]').click()");
    await drag(880, 620, 1300, 720);
    // Обычный свой знак поверх (красный) — проверка совместимости
    await evalJs("document.querySelector('[data-color=\"red\"]').click()");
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
    await click(760, 660);

    const state = await evalJs(
      "JSON.stringify({markers: App.markers.markers.length, shapes: App.markers.shapes.map(s => s.shape)})");
    console.log('состояние:', state);

    let shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT);

    // Клик по центру прямоугольника — поповер с размерами
    await click(550, 340);
    await sleep(300);
    const pop = await evalJs(
      "document.getElementById('markerPop').classList.contains('hidden') ? 'hidden' : " +
      "document.getElementById('mpTitle').textContent + ' | ' + document.getElementById('mpCoords').textContent");
    console.log('поповер:', pop);
    shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT2, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT2);

    // Экспортная структура
    const exp = await evalJs(
      "JSON.stringify({m: App.markers.toJSON().length, s: App.markers.toJSONShapes().length})");
    console.log('экспорт:', exp);
    await evalJs("document.getElementById('mpClose').click()");

    // ── Ластик (теперь отдельный режим в тулбаре) ──
    // замер линейки: режим «Линейка», две точки, Esc — завершить
    await evalJs("document.getElementById('btnRuler').click()");
    await click(900, 150);
    await click(1200, 250);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    console.log('линейка: точек', await evalJs("App.ruler.points.length"),
      '| сохранено замеров:', await evalJs("App.ruler.saved.length"));
    // второй замер не должен стереть первый
    await click(950, 170);
    await click(1150, 300);
    await evalJs("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    console.log('после 2-го замера — сохранено:', await evalJs("App.ruler.saved.length"));
    // ластик из тулбара
    await evalJs("document.getElementById('btnEraser').click()");
    console.log('режим:', await evalJs("App.mode"));
    await click(575, 660);   // центр треугольника
    await click(1050, 200);  // середина сегмента первого замера
    await click(1500, 400);  // пустое место вне карты — ничего не должно стереться
    const after = await evalJs(
      "JSON.stringify({markers: App.markers.markers.length, shapes: App.markers.shapes.map(s => s.shape), saved: App.ruler.saved.length})");
    console.log('после ластика:', after);
    await evalJs("document.getElementById('btnPan').click()");

    // ── Текстовая метка (как в draw.io) ──
    await evalJs("document.getElementById('btnMarker').click()");
    await evalJs("document.querySelector('[data-type=\"text\"]').click()");
    await click(700, 470);   // ставим текст → сразу открывается карточка
    await sleep(250);
    await evalJs(`(() => {
      const inp = document.getElementById('mpLabel');
      inp.value = 'Рубеж 1';
      inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(200);
    console.log('текст:', await evalJs(
      "JSON.stringify(App.markers.markers.find(m => m.type === 'text'))"));
    console.log('sizeRow для текста скрыт:', await evalJs(
      "!document.getElementById('mpSizeRow')"));
    // размер текста — только растяжкой: тянем угловую ручку se вдвое дальше от центра
    const hse = JSON.parse(await evalJs(`(() => {
      const m = App.markers.markers.find(x => x.type === 'text');
      const h = App.markers.resizeHandles(m).find(hh => hh.id === 'se');
      const c = App.markers.rotCenter(m);
      return JSON.stringify({ hx: h.x, hy: h.y, cx: c.x, cy: c.y });
    })()`));
    await mouse('mousePressed', hse.hx, hse.hy, { clickCount: 1 });
    await mouse('mouseMoved', hse.cx + (hse.hx - hse.cx) * 2, hse.cy + (hse.hy - hse.cy) * 2);
    await sleep(120);
    await mouse('mouseReleased', hse.cx + (hse.hx - hse.cx) * 2,
      hse.cy + (hse.hy - hse.cy) * 2, { clickCount: 1 });
    await sleep(200);
    const newSizeM = await evalJs(
      "Math.round(App.markers.markers.find(m => m.type === 'text').size * App.cal.metersPerSquare)");
    console.log('размер текста после растяжки, м:', newSizeM, '(было 300)');
    if (!(newSizeM > 550 && newSizeM < 650))
      throw new Error('ПРОВАЛ: растяжка текста за угол не сработала');
    // попадание по тексту (для ластика/поповера): центр текста
    console.log('hitTest по тексту:', await evalJs("!!App.markers.hitTest(700, 470)"));
    await evalJs("document.getElementById('mpClose').click()");
    // экспорт включает замеры
    console.log('экспорт measurements:', await evalJs("App.ruler.toJSON().length"));

    // ── Свои знаки (PNG): палитра, установка, размер ──
    await evalJs(`(() => {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = '#b02030'; g.beginPath(); g.arc(32, 32, 28, 0, 7); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.textAlign = 'center';
      g.fillText('A', 32, 43);
      App.markers.addSymbol('Тестовый знак', c.toDataURL('image/png'));
      buildSymbolPalette();
    })()`);
    await sleep(400); // догрузка картинки
    console.log('палитра, кнопок:', await evalJs(
      "document.querySelectorAll('#symbolPalette .msym').length"));
    await evalJs("document.querySelector('#symbolPalette .msym').click()");
    await click(700, 200);   // поставить знак
    console.log('custom-маркер:', await evalJs(
      "JSON.stringify(App.markers.markers.find(m => m.type === 'custom'))"));
    await click(700, 200);   // клик по знаку → поповер
    await sleep(250);
    console.log('поповер знака:', await evalJs(
      "document.getElementById('mpTitle').textContent + ' | ползунка размера нет: ' + " +
      "!document.getElementById('mpSizeRow')"));
    // размер знака — растяжкой за угловую ручку se (вдвое дальше от центра)
    // работаем строго с выбранным знаком (клики ставят/выделяют верхний)
    const hse2 = JSON.parse(await evalJs(`(() => {
      const m = App.markers.byId(App.selectedMarker);
      const h = App.markers.resizeHandles(m).find(hh => hh.id === 'se');
      const c = App.markers.rotCenter(m);
      return JSON.stringify({ id: m.id, hx: h.x, hy: h.y, cx: c.x, cy: c.y });
    })()`));
    console.log('ручка se знака #' + hse2.id + ':', Math.round(hse2.hx), Math.round(hse2.hy));
    await mouse('mousePressed', hse2.hx, hse2.hy, { clickCount: 1 });
    await mouse('mouseMoved', hse2.cx + (hse2.hx - hse2.cx) * 2, hse2.cy + (hse2.hy - hse2.cy) * 2);
    await sleep(120);
    await mouse('mouseReleased', hse2.cx + (hse2.hx - hse2.cx) * 2,
      hse2.cy + (hse2.hy - hse2.cy) * 2, { clickCount: 1 });
    await sleep(200);
    const signSizeM = await evalJs(
      "Math.round(App.markers.byId(" + hse2.id + ").size * App.cal.metersPerSquare)");
    console.log('размер знака после растяжки, м:', signSizeM);
    if (!(signSizeM > 900))
      throw new Error('ПРОВАЛ: растяжка знака за угол не сработала');
    console.log('экспорт symbols:', await evalJs("App.markers.symbolsToJSON().length"));
    await evalJs("document.getElementById('mpClose').click()");

    shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT2, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT2);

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
