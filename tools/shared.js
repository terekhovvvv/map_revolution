// Одна общая карта на процесс. Версия запрещает запись поверх чужих правок.
const { randomUUID } = require('crypto');
const session = randomUUID();
const clients = new Set();
let revision = 0;
let snapshot = JSON.stringify({ session, revision, markers: [], shapes: [] });

function valid({ markers, shapes }) {
  if (!Array.isArray(markers) || !Array.isArray(shapes)) return false;
  const ids = new Set();
  function object(o) {
    if (!o || !Number.isSafeInteger(o.id) || o.id <= 0 || ids.has(o.id)) return false;
    ids.add(o.id);
    return typeof o.label === 'string' && typeof o.color === 'string';
  }
  const point = p => p && Number.isFinite(p.X) && Number.isFinite(p.Y);
  return markers.every(m => object(m) && point(m) && typeof m.type === 'string' &&
    (m.type !== 'custom' || typeof m.symbol === 'string')) &&
    shapes.every(s => object(s) && typeof s.shape === 'string' &&
      (s.shape === 'pencil' ? Array.isArray(s.pts) && s.pts.length >= 2 && s.pts.every(point)
        : [s.X1, s.X2, s.Y1, s.Y2].every(Number.isFinite)));
}

function broadcast(event, data) {
  for (const client of clients) {
    if (client.writableLength > 4194304) client.destroy();
    else client.write('event: ' + event + '\ndata: ' + data + '\n\n');
  }
}

setInterval(() => broadcast('presence', clients.size), 15000).unref();

module.exports = function shared(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    clients.add(res);
    res.on('close', () => {
      clients.delete(res);
      broadcast('presence', clients.size);
    });
    res.write('event: map\ndata: ' + snapshot + '\n\n');
    broadcast('presence', clients.size);
    return;
  }
  if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json' ||
      req.headers.origin !== 'http://' + req.headers.host) {
    res.writeHead(403).end();
    return;
  }
  let size = 0;
  const chunks = [];
  req.on('data', chunk => {
    size += chunk.length;
    if (size <= 2097152) chunks.push(chunk);
  });
  req.on('end', () => {
    if (size > 2097152) return res.writeHead(413).end();
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { return res.writeHead(400).end(); }
    if (!data || !valid(data)) return res.writeHead(400).end();
    res.setHeader('Content-Type', 'application/json');
    if (data.session !== session || data.revision !== revision)
      return res.writeHead(409).end(snapshot);
    const { markers, shapes } = data;
    snapshot = JSON.stringify({ session, revision: ++revision, markers, shapes });
    res.end(JSON.stringify({ revision }));
    broadcast('map', snapshot);
  });
};
