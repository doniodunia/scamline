'use strict';
// Scam Line - ortak oyun sunucusu. Her oda kendi izole vm bağlamında, oyun mantığını (game-core.js) çalıştırır.
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const CORE = fs.readFileSync(path.join(__dirname, 'game-core.js'), 'utf8');
const INDEX = path.join(__dirname, '..', 'index.html');
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const rooms = new Map();   // kod -> { code, clients: Map(id -> ws), timers, api }

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')) {
    fs.readFile(INDEX, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('index.html bulunamadı'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
    return;
  }
  res.writeHead(404); res.end();
});

function makeCode() {
  for (;;) {
    let s = ''; for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(s)) return s;
  }
}
function newRoomEntry(code) {
  const entry = { code, clients: new Map(), timers: [] };
  const ctx = vm.createContext({
    __out: (id, str) => { const w = entry.clients.get(id); if (w && w.readyState === 1) w.send(str); },
    setInterval: (f, ms) => { const t = setInterval(() => { try { f(); } catch (e) { console.error('[oda ' + code + ']', e); } }, ms); entry.timers.push(t); return t; },
    console,
  });
  vm.runInContext(CORE, ctx, { filename: 'game-core.js' });
  entry.api = ctx.__api;
  return entry;
}
function closeRoom(entry) {
  entry.timers.forEach(clearInterval);
  rooms.delete(entry.code);
}
const sendJson = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

const wss = new WebSocketServer({ server, maxPayload: 8192 });
wss.on('connection', ws => {
  let id = null, entry = null;
  ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.type !== 'string') return;
    if (!entry) {                                           // henüz bir odada değil
      if (typeof m.id !== 'string' || m.id.length > 40) return;
      if (m.type === 'create') {
        const code = makeCode(); entry = newRoomEntry(code); rooms.set(code, entry);
        id = m.id; entry.clients.set(id, ws);
        entry.api.create(code, id, String(m.name || ''));
      } else if (m.type === 'join') {
        const e = rooms.get(String(m.code || '').toUpperCase());
        if (!e) return sendJson(ws, { type: 'error', msg: 'Bu kodda oda bulunamadı.' });
        if (e.clients.has(m.id)) return sendJson(ws, { type: 'error', msg: 'Bu kimlik zaten odada.' });
        e.clients.set(m.id, ws);
        e.api.handle({ type: 'join', name: String(m.name || '') }, m.id);
        if (e.api.has(m.id)) { entry = e; id = m.id; } else e.clients.delete(m.id);   // dolu / oyun başlamış
      }
      return;
    }
    entry.api.handle(m, id);
  });
  ws.on('close', () => {
    if (!entry) return;
    entry.clients.delete(id);
    try { entry.api.leave(id); } catch (e) { console.error(e); }
    if (entry.api.count() === 0 || entry.clients.size === 0) closeRoom(entry);
  });
  ws.on('error', () => {});
});
// Ölü bağlantıları temizle + proxy zaman aşımını önle
setInterval(() => wss.clients.forEach(w => { if (!w.isAlive) return w.terminate(); w.isAlive = false; w.ping(); }), 25000);

server.listen(PORT, () => console.log('Scam Line sunucusu: http://localhost:' + PORT));
