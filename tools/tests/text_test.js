// text_test.js — проверка многострочного текста, отключения обводки
// и размещения текста за пределами координатной сетки.
// Запуск: node tools/tests/text_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'text_test.png';
const PORT = 9226;
const APP_PORT = 7139;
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
    await evalJs("document.querySelector('[data-type=\"text\"]').click()");

    // 1. Текст внутри сетки: две строки через \n
    await click(800, 300);
    await sleep(250);
    await evalJs(`(() => {
      const inp = document.getElementById('mpLabel');
      inp.value = '1-й эшелон\\nрота А';
      inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(200);
    const t1 = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.markers.find(m => m.type === 'text'))"));
    console.log('текст в сетке:', JSON.stringify({ label: t1.label, X: t1.X.toFixed(2), Y: t1.Y.toFixed(2) }));
    console.log('чекбокс обводки виден:', await evalJs(
      "!document.getElementById('mpOutlineRow').classList.contains('hidden')"),
      '| включён:', await evalJs("document.getElementById('mpOutline').checked"));
    // hitTest по второй строке (ниже центра на половину межстрочного интервала)
    const fontPx = await evalJs(
      "App.markers.markers.find(m => m.type === 'text').size * App.cal.pixelsPerSquare() * App.vp.scale");
    console.log('fontPx:', fontPx);
    console.log('hitTest по 2-й строке:', await evalJs(
      `!!App.markers.hitTest(800, 300 + ${fontPx * 0.6})`));
    await evalJs("document.getElementById('mpClose').click()");

    // 2. Текст ВНЕ сетки: точка в рамке карты, но вне координатной сетки.
    //    Найдём такую точку: сканируем экран, где onImage && !insideGrid.
    const outside = JSON.parse(await evalJs(`(() => {
      // y>110 — ниже верхней панели инструментов
      for (let sy = 110; sy < 760; sy += 20)
        for (let sx = 400; sx < 1560; sx += 20) {
          const img = App.vp.screenToImage(sx, sy);
          if (img.x < 0 || img.y < 0 || img.x > App.imgW || img.y > App.imgH) continue;
          const g = App.cal.pixelToGrid(img.x, img.y);
          if (!App.cal.insideGrid(g.X, g.Y)) return JSON.stringify({ sx, sy, X: g.X, Y: g.Y });
        }
      return 'null';
    })()`));
    console.log('точка вне сетки:', JSON.stringify(outside));
    if (!outside) throw new Error('не нашли точку вне сетки на скане');
    // инструмент после постановки первого текста сброшен — выбираем «Текст» снова
    await evalJs("document.querySelector('[data-type=\"text\"]').click()");
    await click(outside.sx, outside.sy);
    await sleep(250);
    const texts = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.markers.filter(m => m.type === 'text').length)"));
    console.log('текстовых меток после клика вне сетки:', texts);
    if (texts !== 2) throw new Error('ПРОВАЛ: текст вне сетки не поставился');
    await evalJs(`(() => {
      const inp = document.getElementById('mpLabel');
      inp.value = 'за сеткой';
      inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(200);
    // отключаем обводку
    await evalJs(`(() => {
      const cb = document.getElementById('mpOutline');
      cb.checked = false; cb.dispatchEvent(new Event('change'));
    })()`);
    await sleep(150);
    console.log('обводка отключена:', await evalJs(
      "App.markers.markers.find(m => m.label === 'за сеткой').outline === false"));
    await evalJs("document.getElementById('mpClose').click()");

    // 3. Свой знак с многострочной подписью (карточка открывается кликом по знаку)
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
    await click(800, 550);
    await sleep(200);
    await click(800, 550);
    await sleep(250);
    await evalJs(`(() => {
      const inp = document.getElementById('mpLabel');
      inp.value = 'Опорный пункт\\nвзвод';
      inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(200);
    console.log('подпись знака:', await evalJs(
      "JSON.stringify(App.markers.markers.find(m => m.type === 'point').label)"));
    await evalJs("document.getElementById('mpClose').click()");

    // 4. Текст: карточка со шрифтом и Ж/К/Ч, ручка поворота, угловые ручки размера
    await click(800, 300); // открываем карточку первого текста кликом по нему
    await sleep(250);
    const fontRowVisible = await evalJs(
      "!document.getElementById('mpFontRow').classList.contains('hidden')");
    const rotRowVisible = await evalJs(
      "!document.getElementById('mpRotRow').classList.contains('hidden')");
    console.log('строка шрифта видна:', fontRowVisible, '| строка поворота видна:', rotRowVisible);
    if (!fontRowVisible || !rotRowVisible)
      throw new Error('ПРОВАЛ: карточка текста без шрифта/поворота');
    // Times New Roman + курсив + подчёркнутый, жирный выключить (он по умолчанию включён)
    await evalJs(`(() => {
      const sel = document.getElementById('mpFont');
      sel.value = 'times'; sel.dispatchEvent(new Event('change'));
    })()`);
    await evalJs("document.getElementById('mpItalic').click()");
    await evalJs("document.getElementById('mpUnderline').click()");
    await evalJs("document.getElementById('mpBold').click()");
    await sleep(200);
    const styled = JSON.parse(await evalJs(
      "JSON.stringify(App.markers.markers.find(m => m.label.startsWith('1-й')))"));
    console.log('стиль текста:', JSON.stringify(
      { font: styled.font, bold: styled.bold, italic: styled.italic, underline: styled.underline }));
    if (styled.font !== 'times' || styled.bold !== false || !styled.italic || !styled.underline)
      throw new Error('ПРОВАЛ: стиль текста не применился');
    // ручка поворота и 4 угловые ручки размера у текста
    const handles = JSON.parse(await evalJs(`(() => {
      const m = App.markers.markers.find(x => x.label.startsWith('1-й'));
      return JSON.stringify({
        rot: !!App.markers.rotationHandle(m),
        resize: App.markers.resizeHandles(m).map(h => h.id)
      });
    })()`));
    console.log('ручки текста:', JSON.stringify(handles));
    if (!handles.rot || handles.resize.join(',') !== 'nw,ne,se,sw')
      throw new Error('ПРОВАЛ: у текста нет ручек поворота/размера');
    // поворот текста вводом градусов в карточке
    await evalJs(`(() => {
      const inp = document.getElementById('mpRotInput');
      inp.value = '30'; inp.dispatchEvent(new Event('input'));
    })()`);
    await sleep(200);
    const rotDeg = await evalJs(
      "Math.round(App.markers.markers.find(m => m.label.startsWith('1-й')).rot * 180 / Math.PI)");
    console.log('текст повёрнут на:', rotDeg, '°');
    if (rotDeg !== 30) throw new Error('ПРОВАЛ: поворот текста не сработал');
    // обводка у первого текста осталась включённой (по умолчанию)
    console.log('обводка первого текста:', await evalJs(
      "App.markers.markers.find(m => m.label.startsWith('1-й')).outline !== false"));

    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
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

main().catch(e => { console.error(e.message); process.exit(1); });
