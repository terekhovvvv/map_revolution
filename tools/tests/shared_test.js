// Проверка двух участников через Chrome DevTools Protocol (Node 22+).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const chrome = process.env.CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : process.platform === 'win32' ? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' : 'chromium');

async function until(test, name) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return console.log('✓', name);
    await sleep(100);
  }
  throw Error(name);
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beresta-test-'));
  const server = process.argv.includes('--exe')
    ? require('./start_launcher')(7159, ['ignore', 'pipe', 'inherit'])
    : spawn(process.execPath, ['tools/server.js', '--port', '7159']);
  const browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-timer-throttling',
    '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], { stdio: 'ignore' });
  try {
    await until(async () => {
      try { return (await fetch('http://127.0.0.1:7159/')).ok; }
      catch { return false; }
    }, 'Запуск сервера');
    const file = path.join(dir, 'DevToolsActivePort');
    await until(() => fs.existsSync(file), 'Запуск Chrome');
    const port = fs.readFileSync(file, 'utf8').split('\n')[0];
    async function tab(route = '/shared') {
      const url = new URL(route, 'http://127.0.0.1:7159').href;
      const res = await fetch('http://127.0.0.1:' + port + '/json/new?' + url, { method: 'PUT' });
      const ws = new WebSocket((await res.json()).webSocketDebuggerUrl);
      await once(ws, 'open');
      let id = 0;
      async function command(method, params) {
        ws.send(JSON.stringify({ id: ++id, method, params }));
        const response = await new Promise(resolve => {
          ws.onmessage = e => {
            const message = JSON.parse(e.data);
            if (message.id === id) resolve(message);
          };
        });
        if (response.error) throw Error(response.error.message);
        return response.result;
      }
      async function run(expression) {
        const result = await command('Runtime.evaluate', { expression, returnByValue: true });
        if (result.exceptionDetails) throw Error(result.result.description);
        return result.result.value;
      }
      await until(() => run("!!document.querySelector('#btnStart') && typeof App !== 'undefined' && !!App.markers && !$('btnStart').disabled"), url);
      await command('Network.enable', {});
      run.focus = () => command('Emulation.setFocusEmulationEnabled', { enabled: true });
      run.close = () => ws.send(JSON.stringify({ id: ++id, method: 'Page.close' }));
      run.capture = async name => {
        if (!process.env.SCREEN_DIR) return;
        const { data } = await command('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(process.env.SCREEN_DIR, name + '.png'), Buffer.from(data, 'base64'));
      };
      run.offline = offline => command('Network.emulateNetworkConditions', {
        offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1
      });
      return run;
    }
    const a = await tab(), b = await tab();
    await Promise.all([
      a("History.push(); App.markers.add('text','red',1,2,'Тест')"),
      b("History.push(); App.markers.addShape('line','red',1,2,3,4)")
    ]);
    const both = 'App.markers.markers.length === 1 && App.markers.shapes.length === 1';
    await until(async () => await a(both) && await b(both), 'Одновременное добавление');
    await a('History.undo()');
    await until(() => b('!App.markers.markers.length && App.markers.shapes.length === 1'), 'Отмена сохраняет чужую линию');
    await a('History.redo()');
    await until(() => b(both), 'Повтор');
    await b("History.push(); App.markers.markers[0].label = 'Новая'; App.markers.markers[0].X = 77");
    await until(() => a("App.markers.markers[0]?.label === 'Новая' && App.markers.markers[0].X === 77"), 'Перемещение и подпись');
    const c = await tab();
    await until(() => c(both), 'Позднее подключение');
    // Удерживаем жест в одной вкладке, пока другая сохраняет свою правку.
    await b("App.dragObj = {}; App.markers.markers[0].label = 'Вторая'");
    await a("App.markers.markers[0].label = 'Первая'");
    await until(() => c("App.markers.markers[0].label === 'Первая'"), 'Первая правка принята');
    await b('App.dragObj = null');
    await until(() => b("App.markers.markers[0].label === 'Первая'"), 'Конфликт одного объекта');
    await a("App.markers.addPencil('red', [{X:1,Y:1},{X:2,Y:2}]); App.markers.markers.length = 0");
    await until(() => b("!App.markers.markers.length && App.markers.shapes[1]?.pts.length === 2"), 'Удаление и карандаш');
    await until(() => c('!App.markers.markers.length'), 'Третья вкладка получила удаление');
    await c.offline(true);
    await c("App.markers.add('text','red',3,4,'После обрыва')");
    await sleep(500);
    if (await a('App.markers.markers.length')) throw Error('Отключение сети не сработало');
    await a("App.markers.shapes[0].label = 'Линия'");
    await until(() => b("App.markers.shapes[0].label === 'Линия'"), 'Работа остальных участников');
    await c.offline(false);
    await until(async () => await a("App.markers.markers[0]?.label === 'После обрыва'") &&
      await c("App.markers.shapes[0].label === 'Линия'"), 'Восстановление связи');
    for (const page of [a, b, c]) page.close();
    const solo = await tab('/');
    await until(() => solo("!App.markers.markers.length && !!document.querySelector('.ptab-add')"), 'Изоляция одиночной карты');
    await sleep(350);
    await solo.capture('menu');
    const create = async page => {
      await page("$('createRoom').click()");
      await until(() => page("App.markers.shared && !$('btnStart').disabled && !document.querySelector('.ptab-add')"), 'Создание сессии');
      return page("new URL(location.href).searchParams.get('room')");
    };
    const code = await create(solo);
    await solo.capture('invite');
    const guest = await tab('/');
    await guest("$('joinRoom').click(); $('roomCode').value = '000000'; $('roomForm').requestSubmit()");
    await until(() => guest("$('netMessage').textContent.includes('не найдена') && !$('btnStart').disabled"), 'Неизвестный код');
    await guest("$('roomCode').value = '" + code + "'; $('roomForm').requestSubmit()");
    await until(() => guest("App.markers.shared && !$('btnStart').disabled"), 'Вход по коду');
    await solo("$('studentName').value = 'Иванов И.И.'; $('btnStart').click(); $('btnHelpClose').click()");
    await guest("$('studentName').value = 'Петров П.П.'; $('btnStart').click(); $('btnHelpClose').click(); App.markers.add('text','red',1,2,'Группа')");
    await until(() => solo("App.markers.markers[0]?.label === 'Группа'"), 'Правки участника');
    await until(() => solo("$('roomMembers').children.length === 2 && $('roomMembers').textContent.includes('Петров П.П.') && $('roomMembers').querySelector('strong')?.parentNode.textContent.includes('Иванов')"), 'Список участников и метка Вы');
    await until(() => guest("$('roomMembers').textContent.includes('Иванов И.И.')"), 'Список на втором клиенте');
    await solo.focus();
    await guest.focus();
    await until(async () => await solo('!!App.bitmap && !document.hidden') && await guest('!!App.bitmap && !document.hidden'), 'Обе карты видимы');
    const point = (page, dx) => page(`$('btnPointer').click(); App.canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: Math.round(App.vp.w/2)+${dx}, clientY: Math.round(App.vp.h/2) }))`);
    await point(guest, -65);
    await until(() => solo("document.querySelector('.map-pointer')?.textContent === 'Петров П.П.'"), 'Указка с фамилией');
    const coords = await guest("App.vp.screenToImage(App.mouse.sx, App.mouse.sy)");
    await solo("App.vp.zoomAt(App.vp.w/2, App.vp.h/2, 1.5); App.vp.panBy(20, 15); requestRender()");
    await until(() => solo(`(() => {
      const expected = App.vp.imageToScreen(${coords.x}, ${coords.y});
      const actual = document.querySelector('.map-pointer').getBoundingClientRect();
      return Math.hypot(expected.x - actual.x, expected.y - actual.y) < 1;
    })()`), 'Привязка указки при другом масштабе и смещении');
    await point(solo, 40);
    await until(async () => await solo("document.querySelectorAll('.map-pointer').length === 2") &&
      await guest("document.querySelectorAll('.map-pointer').length === 2"), 'Две одновременные указки');
    await solo.capture('members');
    const colors = page => page("[...$('roomMembers').children].map(row => row.style.getPropertyValue('--member-color'))");
    const initial = await colors(solo);
    const extra = [];
    async function join(index) {
      const id = String(index).padStart(16, '0');
      const req = http.get(`http://127.0.0.1:7159/api/map/${code}?member=${id}:Guest${index}`, { agent: false });
      const [response] = await once(req, 'response');
      if (response.statusCode !== 200) throw Error('Ошибка подключения участника');
      response.resume();
      extra.push(response);
    }
    async function checkPalette(size) {
      const a = await colors(solo), b = await colors(guest);
      return a.length === size && a.join() === b.join() && new Set(a).size === 8 &&
        a[0] === initial[0] && a[1] === initial[1];
    }
    try {
      for (let i = 3; i <= 8; i++) await join(i);
      await until(() => checkPalette(8), 'Восемь разных цветов у обоих наблюдателей');
      await join(9);
      await until(() => checkPalette(9), 'Повтор только с девятого участника');
      extra.shift().destroy();
      await until(() => checkPalette(8), 'Освободившийся цвет снова используется');
    } finally {
      for (const response of extra) response.destroy();
    }
    await until(async () => (await colors(solo)).length === 2, 'Отключение тестовых участников');
    await guest("App.canvas.dispatchEvent(new MouseEvent('mouseleave'))");
    await solo("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await until(async () => await solo("!document.querySelector('.map-pointer')") &&
      await guest("!document.querySelector('.map-pointer')"), 'Уход за край карты и Esc');
    await solo("$('roomToggle').click()");
    if (!await solo("$('roomBody').classList.contains('hidden') && $('roomTitle').textContent.includes('" + code + "')")) throw Error('Сворачивание');
    await solo("$('roomToggle').click()");
    const invitation = new URL(await solo("$('roomLink').value"));
    if (invitation.searchParams.get('room') !== code) throw Error('Код в ссылке');
    if (process.env.TEST_LAN && invitation.hostname === '127.0.0.1') throw Error('Нет сетевого адреса');
    const viaLink = await tab(invitation.href);
    await until(() => viaLink("App.markers.markers[0]?.label === 'Группа'"), 'Вход по ссылке');
    await viaLink("App.markers.markers[0].label = 'Длинная подпись '.repeat(400)");
    await until(() => guest("App.markers.markers[0]?.label === 'Длинная подпись '.repeat(400)"), 'Обратная передача большого JSON');
    await viaLink("App.markers.markers[0].label = 'Группа'");
    await until(() => solo("App.markers.markers[0]?.label === 'Группа'"), 'Правка через приглашение');
    const other = await tab('/');
    if (await create(other) === code) throw Error('Код повторился');
    await other("App.markers.add('text','red',1,2,'Отдельно')");
    await sleep(500);
    if (!await solo("App.markers.markers.length === 1 && App.markers.markers[0].label === 'Группа'") ||
        !await other("App.markers.markers.length === 1 && App.markers.markers[0].label === 'Отдельно'"))
      throw Error('Нарушена изоляция сессий');
    console.log('✓ Изоляция сессий');
    await guest("$('roomLeave').click()");
    await until(() => solo("$('roomMembers').children.length === 1 && !$('roomMembers').textContent.includes('Петров')"), 'Выход участника');
    for (const page of [solo, guest, viaLink, other]) page.close();

    // Переход из одиночной карты без перезагрузки, с двумя листами и PNG.
    const host = await tab('/');
    await until(() => host('!!App.bitmap && App.cal.isReady'), 'Готовность одиночной карты');
    await until(() => host('App.markers.base.markers.length > 0'), 'Загрузка подписи карты');
    await host(`
      $('btnStart').click(); $('btnHelpClose').click();
      if (activePage().startedOn !== sheetDate()) throw Error('Дата начала карты');
      activePage().startedOn = '01.02.2020';
      const linkClick = HTMLAnchorElement.prototype.click;
      let pngUrl;
      HTMLAnchorElement.prototype.click = function () { pngUrl = this.href; };
      try {
        render();
        const original = App.canvas.toDataURL();
        $('btnExportPng').click();
        if (original !== App.canvas.toDataURL()) throw Error('Дата окончания осталась на карте');
        render(sheetDate());
        if (pngUrl === original || pngUrl !== App.canvas.toDataURL()) throw Error('Дата окончания в PNG');
      } finally {
        HTMLAnchorElement.prototype.click = linkClick;
        render();
      }
      App.markers.add('text','red',25,36,'Лист 1');
      const oldPrompt = window.prompt;
      window.prompt = () => 'Схема';
      addPage('blank');
      window.prompt = oldPrompt;
      const png = document.createElement('canvas').toDataURL('image/png');
      const symbol = App.markers.addSymbol('Свой знак', png, 'sym1', 'Мои');
      Object.assign(App.markers.add('custom', '', 33, 25, 'Знак'), { symbol: symbol.key, size: 0.4 });
      App.ruler.addPoint(30, 20); App.ruler.addPoint(32, 24); App.ruler.finish();
      History.push();
      App.markers.addShape('line', 'red', 20, 30, 25, 31, 'Линия');
      App.vp.zoomAt(200, 150, 2);
      $('chkHideCities').click();
      $('btnEnv').click(); $('shareProject').click()
    `);
    const before = await host('JSON.stringify([History.snapshot(), App.vp.scale, History.undoStack])');
    await host.capture('share-project');
    await host.offline(true);
    await host("$('shareConfirm').click()");
    await until(() => host("!$('shareConfirm').disabled && !App.markers.shared && $('shareDialog').open"), 'Отказ сети оставляет одиночный режим');
    await host.offline(false);
    await host("$('shareConfirm').click()");
    await until(() => host("App.markers.shared && !$('shareUrl').classList.contains('hidden')"), 'Создание сессии из проекта');
    if (await host('JSON.stringify([History.snapshot(), App.vp.scale, History.undoStack])') !== before)
      throw Error('Изменилась карта ведущего');
    await host.capture('shared-project');
    const projectUrl = await host("$('shareUrl').value");
    await host("$('shareClose').click()");
    const reader = await tab(projectUrl);
    await until(() => reader(`App.pages.length === 2 && App.activePageId === 2 && activePage().name === 'Схема' &&
      App.pages[0].startedOn === '01.02.2020' && activePage().kind === 'blank' && App.markers.symbolByKey('sym1')?.img.naturalWidth &&
      App.markers.markers[0]?.symbol === 'sym1' && App.markers.shapes[0]?.label === 'Линия' &&
      App.ruler.saved.length === 1 && App.ruler.finished && App.ruler.points.length === 2 &&
      App.pageContent[1].markers[0]?.label === 'Лист 1' && !App.showCityLabels`), 'Страницы, PNG, слои, измерения и фигуры переданы');
    await reader("$('btnStart').click(); $('btnHelpClose').click(); switchPage(1); App.markers.markers[0].label = 'Новая подпись'");
    await host("App.markers.shapes[0].label = 'Новая линия'");
    await until(async () => await host("App.activePageId === 2 && App.pageContent[1].markers[0]?.label === 'Новая подпись'") &&
      await reader("App.activePageId === 1 && App.pageContent[2].shapes[0]?.label === 'Новая линия'"), 'Независимые изменения на разных страницах');
    await host.focus();
    await reader.focus();
    await point(host, 0);
    await until(() => host("!!document.querySelector('.map-pointer')"), 'Указка на листе ведущего');
    await sleep(350);
    if (await reader("!!document.querySelector('.map-pointer')")) throw Error('Указка видна на другом листе');
    await reader('switchPage(2)');
    await until(() => reader("!!document.querySelector('.map-pointer')"), 'Указка видна на соответствующем листе');
    const late = await tab(projectUrl);
    await until(() => late("App.pageContent[1].markers[0]?.label === 'Новая подпись' && App.markers.shapes[0]?.label === 'Новая линия'"), 'Поздний вход в изменённый проект');
  } finally {
    server.kill();
    browser.kill();
    if (browser.exitCode === null && !browser.signalCode) await once(browser, 'exit');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
