/**
 * Минимальный статический dev-сервер без внешних зависимостей.
 * Поддерживает аргументы: --port <n> / -p <n> / --port=<n>, --host <h> / --host=<h>
 * Это нужно, чтобы внешний раннер мог передать свой порт через CLI.
 */
const shared = require('./shared');
const http = require('http');
const fs = require('fs');
const path = require('path');

let port = 7100;
let host = '127.0.0.1';

const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--port' || a === '-p') port = parseInt(args[++i], 10);
  else if (a.startsWith('--port=')) port = parseInt(a.split('=')[1], 10);
  else if (a === '--host') host = args[++i];
  else if (a.startsWith('--host=')) host = a.split('=')[1];
}
if (!Number.isFinite(port) || port <= 0) port = 7100;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const ROOT = path.join(__dirname, '..', 'app');
// С разделителем на конце — чтобы «..\app2\...» не проходил проверку префикса
const ROOT_PREFIX = ROOT + path.sep;

const server = http.createServer((req, res) => {
  // Отрезаем query-string и защищаемся от выхода за пределы корня (path traversal)
  let urlPath;
  try { urlPath = decodeURIComponent(req.url.split('?')[0]); }
  catch { return res.writeHead(400).end(); }
  if (urlPath.startsWith('/api/')) return shared(req, res, urlPath);
  if (urlPath === '/shared') urlPath = '/index.html';
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(ROOT, urlPath));
  if (!filePath.startsWith(ROOT_PREFIX)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    // Код и данные — всегда свежие: иначе браузер держит в кэше старые
    // JS/CSS и пользователь не видит обновлений программы.
    // Картинки (карта ~15 МБ) остаются кэшируемыми — они меняются редко.
    if (['.html', '.js', '.css', '.json'].includes(ext))
      headers['Cache-Control'] = 'no-store';
    res.writeHead(200, headers);
    res.end(data);
  });
});

server.listen(port, host, () => {
  console.log(`Общая карта: http://${host}:${port}/shared`);
  console.log(`БЕРЕСТА dev-server: http://${host}:${port}/`);
});
