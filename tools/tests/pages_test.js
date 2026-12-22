// pages_test.js — проверка страниц (вкладки как в draw.io):
// создание чистого листа, изоляция обстановки между страницами,
// переключение, экспорт/импорт формата v2, удаление страницы.
// Запуск: node tools/tests/pages_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'pages_test.png';
const PORT = 9230;
const APP_PORT = 7143;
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
      if (r.result && r.result.exceptionDetails)
        console.log('  ! исключение:', JSON.stringify(r.result.exceptionDetails).slice(0, 300));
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
    // В headless confirm() вешает страницу — подменяем диалоги ДО загрузки
    await send('Page.addScriptToEvaluateOnNewDocument', { source:
      'window.prompt = (m, d) => d !== undefined ? d : "Тест"; window.confirm = () => true;' });
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    await evalJs("document.getElementById('btnStart').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnHelpClose').click()");
    await sleep(300);

    // ── 1. Начальное состояние: одна страница «Карта» ──
    check('одна страница при старте', (await evalJs("App.pages.length")) === 1);
    check('первая страница — карта', (await evalJs("activePage().kind")) === 'map');
    check('вкладка отрисована', (await evalJs(
      "document.querySelectorAll('#pageTabs .ptab').length")) === 1);

    // ── 2. Обстановка на странице 1: знак + замер линейки ──
    await evalJs("document.getElementById('btnMarker').click()");
    await sleep(200);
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
    await click(700, 400);
    check('знак поставлен на стр.1', (await evalJs("App.markers.markers.length")) === 1);
    // id знаков нумеруются заново на каждой странице — различаем по координатам
    const g1 = JSON.parse(await evalJs(
      "JSON.stringify({X:App.markers.markers[0].X,Y:App.markers.markers[0].Y})"));
    await evalJs("App.ruler.fromJSON([{ points: [{X:40,Y:25},{X:41,Y:26}] }])");
    check('замер на стр.1', (await evalJs("App.ruler.saved.length")) === 1);

    // ── 3. Создание чистого листа ──
    await evalJs("addPage('blank')");
    await sleep(300);
    check('стало две страницы', (await evalJs("App.pages.length")) === 2);
    check('активная страница — чистый лист', (await evalJs("activePage().kind")) === 'blank');
    check('лист пуст (знаки)', (await evalJs("App.markers.markers.length")) === 0);
    check('лист пуст (замеры)', (await evalJs("App.ruler.saved.length")) === 0);
    check('две вкладки', (await evalJs(
      "document.querySelectorAll('#pageTabs .ptab').length")) === 2);
    check('вторая вкладка активна', await evalJs(
      "document.querySelectorAll('#pageTabs .ptab')[1].classList.contains('active')"));
    check('у вкладок есть кнопки удаления', (await evalJs(
      "document.querySelectorAll('#pageTabs .ptab-x').length")) === 2);

    // ── 4. Знак на чистом листе ──
    // (инструмент после постановки на стр.1 сброшен — выбираем знак снова)
    await evalJs("document.querySelector('#symbolPalette .msym').click()");
    await click(800, 500);
    check('знак поставлен на листе', (await evalJs("App.markers.markers.length")) === 1);
    const g2 = JSON.parse(await evalJs(
      "JSON.stringify({X:App.markers.markers[0].X,Y:App.markers.markers[0].Y})"));
    check('это другой знак (координаты иные)',
      Math.abs(g2.X - g1.X) > 0.01 || Math.abs(g2.Y - g1.Y) > 0.01);

    // ── 5. Переключение: обстановка изолирована и восстанавливается ──
    await evalJs("switchPage(App.pages[0].id)");
    await sleep(300);
    check('на стр.1 свой знак', await evalJs(
      `App.markers.markers.length === 1 && App.markers.markers[0].type === 'custom' && ` +
      `Math.abs(App.markers.markers[0].X - ${g1.X}) < 1e-9 && ` +
      `Math.abs(App.markers.markers[0].Y - ${g1.Y}) < 1e-9`));
    check('на стр.1 сохранился замер', (await evalJs("App.ruler.saved.length")) === 1);
    check('обстановка листа в pageContent', await evalJs(
      "(() => { const c = App.pageContent[App.pages[1].id]; " +
      "return c && c.markers.length === 1; })()"));
    await evalJs("switchPage(App.pages[1].id)");
    await sleep(300);
    check('на листе вернулся свой знак', await evalJs(
      `App.markers.markers.length === 1 && ` +
      `Math.abs(App.markers.markers[0].X - ${g2.X}) < 1e-9 && ` +
      `Math.abs(App.markers.markers[0].Y - ${g2.Y}) < 1e-9`));
    check('на листе нет замера стр.1', (await evalJs("App.ruler.saved.length")) === 0);

    // ── 6. Экспорт v2: payload содержит обе страницы ──
    const exp = JSON.parse(await evalJs("JSON.stringify(exportPayload())"));
    check('экспорт версии 2', exp.version === 2);
    check('экспорт: две страницы', exp.pages.length === 2);
    check('экспорт: замер в контенте стр.1',
      exp.pages[0].content.measurements.length === 1);
    check('экспорт: знак в контенте листа',
      exp.pages[1].content.markers.length === 1);
    check('экспорт: дубль активной страницы наверху', exp.markers.length === 1);

    // ── 7. Импорт v2 после полной очистки: страницы восстанавливаются ──
    await evalJs(`(() => {
      App.pages = [{ id: 1, name: 'Карта', kind: 'map' }];
      App.pageContent = {};
      App._nextPageId = 2;
      App.activePageId = null;
      loadPage(App.pages[0]);
      renderPageTabs();
    })()`);
    await sleep(200);
    check('очищено до одной страницы', (await evalJs("App.pages.length")) === 1);
    await evalJs(`importPayload(JSON.parse(${JSON.stringify(JSON.stringify(exp))}))`);
    await sleep(300);
    check('импорт: две страницы', (await evalJs("App.pages.length")) === 2);
    check('импорт: вид листа сохранён', (await evalJs("App.pages[1].kind")) === 'blank');
    check('импорт: вкладки перерисованы', (await evalJs(
      "document.querySelectorAll('#pageTabs .ptab').length")) === 2);
    check('импорт: знак стр.1 на месте', (await evalJs(
      "App.markers.markers.length === 1 && App.markers.markers[0].type === 'custom'")));
    await evalJs("switchPage(App.pages[1].id)");
    await sleep(300);
    check('импорт: знак листа на месте', await evalJs(
      `App.markers.markers.length === 1 && ` +
      `Math.abs(App.markers.markers[0].X - ${g2.X}) < 1e-9 && ` +
      `Math.abs(App.markers.markers[0].Y - ${g2.Y}) < 1e-9`));
    check('импорт: следующий id страниц корректен',
      (await evalJs("App._nextPageId")) === exp.pages[1].id + 1);

    // ── 8. Скриншот чистого листа (бумага + сетка + знак) ──
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    console.log('скриншот сохранён:', OUT);

    // ── 9. Удаление страницы ──
    await evalJs("deletePage(App.pages[1].id)");
    await sleep(300);
    check('страница удалена', (await evalJs("App.pages.length")) === 1);
    check('осталась страница-карта', (await evalJs("activePage().kind")) === 'map');
    check('контент листа забыт', await evalJs(
      "Object.keys(App.pageContent).length === 1"));
    check('у единственной вкладки нет крестика', (await evalJs(
      "document.querySelectorAll('#pageTabs .ptab-x').length")) === 0);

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
