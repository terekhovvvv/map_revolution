// tour_test.js — режим обучения: запуск из справки, проход шагов теории,
// РЕАЛЬНОЕ выполнение практических заданий мышью/клавиатурой,
// завершение кнопкой и по Esc, откат учебных объектов после тура.
// Запуск: node tools/tests/tour_test.js <outfile.png>
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OUT = process.argv[2] || 'tour_test.png';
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
      if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    const check = (name, cond) => {
      console.log((cond ? '  ✓ ' : '  ✗ ПРОВАЛ ') + name);
      if (!cond) throw new Error('ПРОВАЛ: ' + name);
    };
    const mouse = (type, x, y, extra = {}) =>
      send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });
    const click = async (x, y) => {
      await mouse('mousePressed', x, y, { clickCount: 1 });
      await mouse('mouseReleased', x, y, { clickCount: 1 });
      await sleep(200);
    };
    const drag = async (x0, y0, x1, y1) => {
      await mouse('mousePressed', x0, y0, { clickCount: 1 });
      await sleep(80);
      await mouse('mouseMoved', (x0 + x1) / 2, (y0 + y1) / 2);
      await sleep(80);
      await mouse('mouseMoved', x1, y1);
      await sleep(80);
      await mouse('mouseReleased', x1, y1, { clickCount: 1 });
      await sleep(250);
    };
    const key = async (k, code, vk, mods = 0) => {
      await send('Input.dispatchKeyEvent',
        { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
      await send('Input.dispatchKeyEvent',
        { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods });
      await sleep(200);
    };
    // ждём, пока задание будет засчитано («Далее» разблокируется)
    const waitTaskDone = async name => {
      for (let k = 0; k < 30; k++) {
        await sleep(300);
        if (await evalJs("!document.getElementById('btnTourNext').disabled")) return;
      }
      throw new Error('ПРОВАЛ: задание не засчитано — ' + name);
    };

    await send('Page.enable');
    await send('Page.navigate', { url: URL_APP });
    for (let i = 0; i < 40 && !events.includes('Page.loadEventFired'); i++) await sleep(250);
    await sleep(1800);

    // В справке две кнопки: «Пройти обучение» и «Продолжить»
    await evalJs("document.getElementById('btnStart').click()");
    await sleep(400);
    check('в справке есть «Пройти обучение»', await evalJs(
      "!!document.getElementById('btnTour')"));
    check('в справке есть «Продолжить»', await evalJs(
      "!!document.getElementById('btnHelpClose')"));

    // Запуск тура
    await evalJs("document.getElementById('btnTour').click()");
    await sleep(400);
    check('справка скрыта', await evalJs(
      "document.getElementById('helpModal').classList.contains('hidden')"));
    check('оверлей тура виден', await evalJs(
      "!document.getElementById('tourOverlay').classList.contains('hidden')"));
    check('кнопка «Назад» выключена на 1-м шаге', await evalJs(
      "document.getElementById('btnTourPrev').disabled"));

    // Проходим все шаги. На практических (кнопка «Далее» заблокирована)
    // выполняем задание по номеру шага.
    let n = 0, shotDone = false;
    for (;;) {
      n++;
      const st = JSON.parse(await evalJs(`(() => {
        const spot = document.getElementById('tourSpot');
        const tip = document.getElementById('tourTip').getBoundingClientRect();
        const s = spot.getBoundingClientRect();
        return JSON.stringify({
          title: document.getElementById('tourTitle').textContent,
          next: document.getElementById('btnTourNext').textContent,
          blocked: document.getElementById('btnTourNext').disabled,
          spot: !spot.classList.contains('hidden'),
          spotIn: s.width > 0 && s.left >= -1 && s.top >= -1 &&
                  s.right <= innerWidth + 1 && s.bottom <= innerHeight + 1,
          tipIn: tip.left >= 0 && tip.top >= 0 &&
                 tip.right <= innerWidth && tip.bottom <= innerHeight
        });
      })()`));
      if (!st.title) throw new Error(`ПРОВАЛ: пустой заголовок на шаге ${n}`);
      if (!st.tipIn) throw new Error(`ПРОВАЛ: подсказка за краем экрана на шаге ${n}`);
      if (st.spot && !st.spotIn)
        throw new Error(`ПРОВАЛ: подсветка за краем экрана на шаге ${n}`);
      // Регрессия: у fixed-панелей (статусбар, поиск) подсветка была потеряна
      if ((st.title === 'Строка состояния' || st.title === 'Поиск') && !st.spot)
        throw new Error(`ПРОВАЛ: нет подсветки на шаге «${st.title}»`);
      // Шаг «Километровая сетка» убран из тура
      if (st.title === 'Километровая сетка')
        throw new Error('ПРОВАЛ: шаг «Километровая сетка» должен быть удалён');

      if (st.blocked) {
        // практическое задание — выполняем по его номеру в заголовке
        const mnum = st.title.match(/Практика (\d)\/9/);
        if (!mnum) throw new Error(`ПРОВАЛ: неизвестное задание на шаге ${n}`);
        const tn = +mnum[1];
        await sleep(400); // дать setup() выбрать инструмент
        // живые экранные координаты объекта по выражению из App
        const posOf = expr => evalJs(`(() => {
          const m = ${expr};
          const p = m.shape
            ? (() => { const [a, b] = App.markers.shapeScreenPts(m);
                       return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; })()
            : App.markers.screenPos(m);
          return JSON.stringify(p);
        })()`).then(JSON.parse);
        const lastSign = "App.markers.markers.filter(m => m.type === 'custom').slice(-1)[0]";
        if (tn === 1) { // поставить знак кликом по карте
          await click(800, 450);
        } else if (tn === 2) { // перетащить знак
          const p = await posOf(lastSign);
          await drag(p.x, p.y, p.x - 100, p.y + 100);
        } else if (tn === 3) { // клик по знаку (выделение) + поворот за ручку
          const p = await posOf(lastSign);
          await click(p.x, p.y);
          const h = JSON.parse(await evalJs(`(() => {
            const m = App.markers.byId(App.selectedMarker);
            const hd = App.markers.rotationHandle(m);
            const c = App.markers.rotCenter(m);
            return JSON.stringify({ hx: hd.x, hy: hd.y, cx: c.x, cy: c.y });
          })()`));
          // тянем ручку на ~90° вправо
          const r = Math.hypot(h.hx - h.cx, h.hy - h.cy);
          await drag(h.hx, h.hy, h.cx + r, h.cy);
        } else if (tn === 4) { // клик по знаку + растяжка за угловую ручку
          const p = await posOf(lastSign);
          await click(p.x, p.y);
          const h = JSON.parse(await evalJs(`(() => {
            const m = App.markers.byId(App.selectedMarker);
            const hh = App.markers.resizeHandles(m).find(x => x.id === 'se');
            const c = App.markers.rotCenter(m);
            return JSON.stringify({ hx: hh.x, hy: hh.y, cx: c.x, cy: c.y });
          })()`));
          await drag(h.hx, h.hy, h.cx + (h.hx - h.cx) * 1.8, h.cy + (h.hy - h.cy) * 1.8);
        } else if (tn === 5) { // нарисовать прямоугольник
          await drag(350, 250, 500, 350);
        } else if (tn === 6) { // поставить текст и написать подпись
          await click(600, 650);
          await sleep(200);
          await evalJs(`(() => {
            const inp = document.getElementById('mpLabel');
            inp.value = 'Рота А';
            inp.dispatchEvent(new Event('input'));
          })()`);
        } else if (tn === 7) { // замер линейкой: 2 точки + Esc
          await click(450, 600);
          await click(750, 620);
          await key('Escape', 'Escape', 27);
        } else if (tn === 8) { // выделить текст и удалить Delete
          const p = await posOf("App.markers.markers.find(m => m.type === 'text')");
          await click(p.x, p.y);
          await key('Delete', 'Delete', 46);
        } else if (tn === 9) { // Ctrl+Z
          await key('z', 'KeyZ', 90, 2);
        }
        await waitTaskDone('практика ' + tn);
        console.log(`  ✓ задание ${tn}/9 выполнено и засчитано`);
        if (tn === 3 && !shotDone) { // скриншот практики
          const shot = await send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
          shotDone = true;
        }
      }
      if (st.next.includes('Завершить')) break;
      await evalJs("document.getElementById('btnTourNext').click()");
      await sleep(350);
      if (n > 60) throw new Error('ПРОВАЛ: тур зациклился');
    }
    console.log('  шагов пройдено:', n);
    check('шагов не меньше 25', n >= 25);
    check('левая панель открывалась в ходе тура', await evalJs(
      "!document.getElementById('markerPanel').classList.contains('hidden')"));

    // «Завершить» закрывает тур, возвращает обзор и откатывает практику
    await evalJs("document.getElementById('btnTourNext').click()");
    await sleep(400);
    check('тур завершён', await evalJs(
      "document.getElementById('tourOverlay').classList.contains('hidden')"));
    check('режим обзора восстановлен', await evalJs("App.mode === 'pan'"));
    const left = JSON.parse(await evalJs(
      "JSON.stringify({ m: App.markers.markers.length, s: App.markers.shapes.length, r: App.ruler.saved.length })"));
    console.log('  объектов после тура:', JSON.stringify(left));
    check('учебные объекты убраны', left.m === 0 && left.s === 0 && left.r === 0);
    check('история очищена', await evalJs(
      "document.getElementById('btnUndo').disabled"));

    // Повторный запуск из справки по ❓ и выход по Esc
    await evalJs("document.getElementById('btnHelp').click()");
    await sleep(300);
    await evalJs("document.getElementById('btnTour').click()");
    await sleep(300);
    check('тур запущен повторно', await evalJs(
      "!document.getElementById('tourOverlay').classList.contains('hidden')"));
    await key('Escape', 'Escape', 27);
    await sleep(300);
    check('Esc завершает тур', await evalJs(
      "document.getElementById('tourOverlay').classList.contains('hidden')"));

    if (!shotDone) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(OUT, Buffer.from(shot.result.data, 'base64'));
    }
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
