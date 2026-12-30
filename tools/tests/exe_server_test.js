// exe_server_test.js — проверка автономного beresta.exe:
// сам является сервером (без Node.js).
// Гоняет HTTP-запросы: отдача файлов, MIME, no-store, 404, защита
// от path traversal. Запуск: node tools/tests/exe_server_test.js
//
// ВАЖНО: используем классический http, а не fetch — у undici (fetch в Node)
// есть известный краш «assert(!this.paused)», когда сервер закрывает
// соединение сразу после ответа (Connection: close), а тело большое.
const path = require('path');
const http = require('http');

const PORT = 7149;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Запрос с полным вычитыванием тела (иначе сокет не освобождается)
function request(urlPath, body) {
  return new Promise((resolve, reject) => {
    const options = { agent: false };
    if (body !== undefined) {
      options.method = 'POST';
      options.headers = { Origin: BASE, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) };
    }
    const req = http.request(BASE + urlPath, options, res => {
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
    req.end(body);
    req.setTimeout(10000, () => { req.destroy(new Error('таймаут запроса')); });
  });
}

const get = urlPath => request(urlPath);
const post = (urlPath, body = '') => request(urlPath, body);

async function main() {
  const exe = require('./start_launcher')(PORT, 'ignore');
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

    const shared = await get('/shared?room=123456');
    check('Оба режима открывают одну страницу', shared.status === 200 && shared.body.equals(r.body));
    const created = await post('/api/rooms');
    check('Создание комнаты — 201', created.status === 201);
    const { code, session } = JSON.parse(created.body);
    check('Вход по коду — 204', (await get('/api/rooms/' + code)).status === 204);
    const url = '/api/map/' + code;
    check('Некорректный JSON — 400', (await post(url, '{')).status === 400);
    const update = JSON.stringify({ session, revision: 0, markers: [], shapes: [] });
    const saved = await post(url, update);
    check('Сохранение возвращает номер версии', saved.status === 200 && JSON.parse(saved.body).revision === 1);
    const conflict = await post(url, update);
    const current = JSON.parse(conflict.body);
    check('Конфликт — 409 со снимком карты', conflict.status === 409 &&
      current.session === session && current.revision === 1 && Array.isArray(current.markers));

    // JS — no-store
    r = await get('/js/main.js');
    check('main.js отдаётся (200)', r.status === 200);
    check('no-store для js', r.headers['cache-control'] === 'no-store');

    // JSON — no-store
    r = await get('/data/base_overlay.json');
    check('base_overlay.json отдаётся (200)', r.status === 200);
    check('no-store для json', r.headers['cache-control'] === 'no-store');

    // PNG — кэшируемая (без no-store), правильный MIME, тело целое
    const pngPath = path.join(__dirname, '..', '..', 'app', 'img', 'emblem.png');
    const pngSize = require('fs').statSync(pngPath).size;
    r = await get('/img/emblem.png');
    check('emblem.png отдаётся (200)', r.status === 200);
    check('Content-Type image/png', r.headers['content-type'] === 'image/png');
    check('картинки кэшируемы (нет no-store)', r.headers['cache-control'] !== 'no-store');
    check('тело картинки дошло целиком', r.body.length === pngSize);

    // Знак с кириллицей в пути (URL-encoded)
    r = await get('/symbols/znaki_2/' + encodeURIComponent('кнп_мсб.png'));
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
      get('/js/tools.js'),
      get('/js/main.js'),
      get('/css/style.css'),
      get('/js/tour.js'),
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
