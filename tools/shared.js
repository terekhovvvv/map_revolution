// У каждой сессии своя версия карты и свой набор подключений.
const { randomUUID, randomInt } = require('crypto');
const rooms = new Map();

function newRoom(code, project) {
  const session = randomUUID();
  const room = {
    session, clients: new Set(), pointers: new Map(), revision: 0, lastActive: Date.now(),
    snapshot: JSON.stringify({ session, revision: 0, markers: [], shapes: [] })
  };
  if (project) {
    room.meta = JSON.stringify(project.meta);
    room.pageCount = project.sheets.length;
    room.snapshot = JSON.stringify({ session, revision: 0, sheets: project.sheets });
  }
  rooms.set(code, room);
  return room;
}

newRoom(''); // Совместимость с прямым адресом /shared.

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

function broadcast({ clients }, event, data) {
  for (const client of clients) {
    if (client.writableLength > (client.initialBytes || 0) + 4194304) client.destroy();
    else client.write('event: ' + event + '\ndata: ' + data + '\n\n');
  }
}

function pointers(room) {
  broadcast(room, 'pointers', JSON.stringify([...room.pointers.values()]));
}

function presence(room) {
  const members = [...room.clients].filter(c => c.member).map(c => c.member + ':' + c.slot);
  broadcast(room, 'members', JSON.stringify(members));
  const active = new Set(members.map(m => m.slice(0, 16)));
  for (const id of room.pointers.keys()) if (!active.has(id)) room.pointers.delete(id);
  pointers(room);
  broadcast(room, 'presence', members.length);
}

setInterval(() => {
  for (const [code, room] of rooms) {
    if (room.clients.size) presence(room);
    else if (code && Date.now() - room.lastActive > 12 * 3600000) rooms.delete(code);
  }
}, 15000).unref();

module.exports = function shared(req, res, route) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && (req.method !== 'POST' ||
      req.headers['content-type'] !== 'application/json' ||
      req.headers.origin !== 'http://' + req.headers.host)) {
    return res.writeHead(403).end();
  }
  function create(project) {
    if (rooms.size > 100) return res.writeHead(503).end();
    let code;
    do { code = String(randomInt(100000, 1000000)); } while (rooms.has(code));
    const { session } = newRoom(code, project);
    res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code, session }));
  }
  if (route === '/api/rooms' || route === '/api/projects') {
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (route === '/api/rooms') return create();
    return readJson(req, res, 16 * 1024 * 1024, data => {
      const { meta, sheets } = data || {};
      if (!Array.isArray(meta?.pages) || !meta.pages.length || !Array.isArray(meta.symbols) ||
          !Array.isArray(sheets) || sheets.length !== meta.pages.length ||
          !sheets.every(s => s && valid(s))) return res.writeHead(400).end();
      create(data);
    });
  }
  const match = route.match(/^\/api\/(map|rooms)(?:\/(\d{6}))?$/);
  const room = match && rooms.get(match[2] || '');
  if (!room) return res.writeHead(404).end();
  if (match[1] === 'rooms') return res.writeHead(204).end();
  const { clients, session } = room;
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const member = req.url.split('?member=')[1];
    if (/^[a-f0-9]{16}:[A-Za-z0-9%._~!*'()-]{1,480}$/.test(member)) res.member = member;
    if (res.member) {
      // Свободный номер в этой сессии, одинаковый для всех наблюдателей.
      const taken = new Set([...clients].map(c => c.slot));
      res.slot = 0;
      while (taken.has(res.slot)) res.slot++;
    }
    clients.add(res);
    res.on('close', () => {
      clients.delete(res);
      room.lastActive = Date.now();
      presence(room);
    });
    // После входа участника палитра уже загружена на экране приглашения.
    if (room.meta && !res.member) {
      res.initialBytes = Buffer.byteLength(room.meta);
      res.write('event: project\ndata: ' + room.meta + '\n\n', () => { res.initialBytes = 0; });
    }
    res.write('event: map\ndata: ' + room.snapshot + '\n\n');
    presence(room);
    return;
  }
  readJson(req, res, 2097152, data => {
    // Указки не меняют версию карты. [id] снимает указку, [id,x,y] перемещает.
    if (Array.isArray(data)) {
      const [id] = data;
      if (!/^[a-f0-9]{16}$/.test(id) || typeof id !== 'string' ||
          ![...clients].some(c => c.member?.startsWith(id + ':')))
        return res.writeHead(403).end();
      if (data.length === 1) room.pointers.delete(id);
      else if ([3, 4].includes(data.length) && data.slice(1).every(n => Number.isInteger(n) && n >= 0 && n < 1000000))
        room.pointers.set(id, data);
      else return res.writeHead(400).end();
      pointers(room);
      return res.writeHead(204).end();
    }
    const ok = room.pageCount ? Array.isArray(data?.sheets) &&
      data.sheets.length === room.pageCount && data.sheets.every(s => s && valid(s)) : data && valid(data);
    if (!ok) return res.writeHead(400).end();
    res.setHeader('Content-Type', 'application/json');
    if (data.session !== session || data.revision !== room.revision)
      return res.writeHead(409).end(room.snapshot);
    const { markers, shapes, sheets } = data;
    const revision = ++room.revision;
    room.snapshot = JSON.stringify(room.pageCount ? { session, revision, sheets } :
      { session, revision, markers, shapes });
    res.end(JSON.stringify({ revision }));
    broadcast(room, 'map', room.snapshot);
  });
};

function readJson(req, res, limit, done) {
  let size = 0;
  const chunks = [];
  req.on('data', chunk => {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  });
  req.on('end', () => {
    if (size > limit) return res.writeHead(413).end();
    let data;
    try { data = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { return res.writeHead(400).end(); }
    done(data);
  });
}
