// Проверка двух участников через Chrome DevTools Protocol (Node 22+).
const { spawn } = require('node:child_process');
const fs = require('node:fs');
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
  const server = spawn(process.execPath, ['tools/server.js', '--port', '7159']);
  const browser = spawn(chrome, ['--headless', '--no-first-run', '--disable-background-timer-throttling',
    '--remote-debugging-port=0', '--user-data-dir=' + dir, 'about:blank'], { stdio: 'ignore' });
  try {
    await once(server.stdout, 'data');
    const file = path.join(dir, 'DevToolsActivePort');
    await until(() => fs.existsSync(file), 'Запуск Chrome');
    const port = fs.readFileSync(file, 'utf8').split('\n')[0];
    async function tab(route = '/shared') {
      const url = 'http://127.0.0.1:7159' + route;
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
    const solo = await tab('/');
    await until(() => solo("!App.markers.markers.length && !!document.querySelector('.ptab-add')"), 'Изоляция одиночной карты');
  } finally {
    server.kill();
    browser.kill();
    if (browser.exitCode === null && !browser.signalCode) await once(browser, 'exit');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
