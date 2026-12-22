// exe_server_test.js — проверка автономного beresta.exe:
// сам является статическим сервером (без Node.js).
// Гоняет HTTP-запросы: отдача файлов, MIME, no-store, 404, защита
// от path traversal. Запуск: node tools/tests/exe_server_test.js
//
// ВАЖНО: используем классический http, а не fetch — у undici (fetch в Node)
// есть известный краш «assert(!this.paused)», когда сервер закрывает
// соединение сразу после ответа (Connection: close), а тело большое.
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');

const PORT = 7149;
const EXE = path.join(__dirname, '..', '..', 'beresta.exe');
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// GET с полным вычитыванием тела (иначе сокет не освобождается)
function get(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(BASE + urlPath, { agent: false }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks)
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(new Error('таймаут запроса')); });
  });
}

async function main() {
  const exe = spawn(EXE, ['--port', String(PORT), '--no-browser'], { stdio: 'ignore' });
  try {
    // ждём поднятия сервера
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      await sleep(250);
      try { up = (await get('/')).status === 200; } catch { }
    }
    if (!up) throw new Error('ПРОВАЛ: beresta.exe не поднял сервер');

    const check = (name, ok) => {
      console.log((ok ? '  ✓ ' : '  ✗ ') + name);
      if (!ok) throw new Error('ПРОВАЛ: ' + name);
    };

    // index.html — 200, HTML, no-store
    let r = await get('/');
    check('index.html отдаётся (200)', r.status === 200);
    check('Content-Type text/html', (r.headers['content-type'] || '').includes('text/html'));
    check('Cache-Control: no-store для html', r.headers['cache-control'] === 'no-store');
    check('это наша разметка', r.body.toString('utf8').includes('БЕРЕСТА'));

    // JS — no-store
    r = await get('/app/js/main.js');
    check('main.js отдаётся (200)', r.status === 200);
    check('no-store для js', r.headers['cache-control'] === 'no-store');

    // JSON — no-store
    r = await get('/app/data/base_overlay.json');
    check('base_overlay.json отдаётся (200)', r.status === 200);
    check('no-store для json', r.headers['cache-control'] === 'no-store');

    // PNG — кэшируемая (без no-store), правильный MIME, тело целое
    const pngPath = path.join(__dirname, '..', '..', 'app', 'img', 'emblem.png');
    const pngSize = require('fs').statSync(pngPath).size;
    r = await get('/app/img/emblem.png');
    check('emblem.png отдаётся (200)', r.status === 200);
    check('Content-Type image/png', r.headers['content-type'] === 'image/png');
    check('картинки кэшируемы (нет no-store)', r.headers['cache-control'] !== 'no-store');
    check('тело картинки дошло целиком', r.body.length === pngSize);

    // Знак с кириллицей в пути (URL-encoded)
    r = await get('/app/symbols/znaki_2/' + encodeURIComponent('кнп_мсб.png'));
    check('знак с кириллическим именем отдаётся (200)', r.status === 200);

    // 404
    r = await get('/no_such_file.xyz');
    check('несуществующий файл — 404', r.status === 404);

    // path traversal — не должен отдать файл за пределами корня
    r = await get('/..%2F..%2FWindows%2Fwin.ini');
    check('path traversal заблокирован (' + r.status + ')', r.status === 403 || r.status === 404);
    check('содержимое чужого файла не утекло', !r.body.toString('utf8').includes('[fonts]'));

    // Параллельные запросы (как браузер при загрузке страницы)
    const batch = await Promise.all([
      get('/app/js/tools.js'),
      get('/app/js/main.js'),
      get('/app/css/style.css'),
      get('/app/js/tour.js'),
      get('/index.html')
    ]);
    check('параллельные запросы — все 200', batch.every(x => x.status === 200));

    console.log('ИТОГ: OK');
  } finally {
    exe.kill();
    await sleep(500);
  }
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
