'use strict';
// Bu dosya index.html'deki oyun mantığının (kurucu/host kodu) sunucuya taşınmış hâlidir.
let room = null, myId = null, isHost = true;
const conns = { get: () => ({ close() {} }) };
function sendTo(id, m){ __out(id, JSON.stringify(m)); }
function broadcast(m, except){
  if (!room) return;
  const str = JSON.stringify(m);
  room.players.forEach(p => { if (p.id !== except) __out(p.id, str); });
}
function onMsg(){}

const PREFIX = "scamline-";
const W = 40, H = 14;
const MIN_PLAYERS = 4, MAX_PLAYERS = 8;
const ROUNDS = 5, ROUND_TIME = 75, INTERMISSION = 6;
const TURN_TIME = 12, DOOR_TIME = 12;   // rus ruleti tetik süresi, kapılar turu süresi
const SPEED = 4.0, RAD = 0.32;
const COLORS = ["#ffc857","#ff8a5b","#7d6bff","#3ee0c4","#ff5d8f","#a4ff6b","#6bd7ff","#c28bff"];
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const WORDS = [["Elma","Armut"],["Kiraz","Vişne"],["Muz","Kavun"],["Üzüm","Erik"],["Limon","Portakal"]];

// Odalar: üst sıra 0..3 (interior y 1..4), alt sıra 4..7 (interior y 9..12)
function roomOfTile(tx, ty){
  const col = Math.floor(tx / 10);
  if (col < 0 || col > 3) return -1;
  if (ty >= 1 && ty <= 4) return col;
  if (ty >= 9 && ty <= 12) return 4 + col;
  return -1;
}
function roomBase(idx){ // oda iç alanının sol üst köşesi
  const col = idx % 4, row = idx < 4 ? 0 : 1;
  return { x0: col * 10, y0: row === 0 ? 1 : 9 };
}
// Harita tile kodları: 0 zemin, 1 duvar, 2 kilitli kapı, 3 masa, 4 telefon, 5 kasa
function buildGrid(){
  const g = [];
  for (let y = 0; y < H; y++) g.push(new Array(W).fill(0));
  for (let x = 0; x < W; x++) { g[0][x] = 1; g[H-1][x] = 1; }
  for (let y = 0; y < H; y++) { g[y][0] = 1; g[y][W-1] = 1; }
  // Ara duvarlar (odalar arası)
  for (let x = 10; x < W; x += 10) for (let y = 1; y <= 12; y++) if (y <= 4 || y >= 9) g[y][x] = 1;
  // Koridorun iki kenarı
  for (let x = 1; x < W - 1; x++) { g[5][x] = 1; g[8][x] = 1; }
  // Kapılar (kilitli başlangıç): her odanın koridora açılan iki tile'ı
  for (let i = 0; i < 8; i++) {
    const col = i % 4, dy = i < 4 ? 5 : 8;
    g[dy][col * 10 + 4] = 2; g[dy][col * 10 + 5] = 2;
  }
  // Masa ve telefon (her odada)
  for (let i = 0; i < 8; i++) {
    const col = i % 4, row = i < 4 ? 0 : 1;
    const ty = row === 0 ? 1 : 12;
    for (let x = col * 10 + 3; x <= col * 10 + 6; x++) g[ty][x] = 3;
  }
  // Kasa (koridor ortasında)
  g[6][20] = 5; g[7][20] = 5;
  return g;
}
const GRID = buildGrid();
let doorsOpen = false;   // tüm kapılar kilitli; ileride açılabilir

function tileType(tx, ty){
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return 1;
  const t = GRID[ty][tx];
  if (t === 2 && doorsOpen) return 0;
  return t;
}
function solid(tx, ty){
  const t = tileType(tx, ty);
  return t !== 0;
}
function canStand(x, y){
  if (solid(Math.floor(x), Math.floor(y))) return false;
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    if (solid(Math.floor(x + Math.cos(a) * RAD), Math.floor(y + Math.sin(a) * RAD))) return false;
  }
  return true;
}
// Bir noktanın bulunduğu bölge: 0-7 oda, 8 koridor, -1 duvar/kapı içi
function regionOf(x, y){
  const tx = Math.floor(x), ty = Math.floor(y);
  if (ty === 6 || ty === 7 || ty === 5 || ty === 8) return 8;
  return roomOfTile(tx, ty);
}
function spawnFor(num){ // num 1..8
  const b = roomBase(num - 1);
  return { x: b.x0 + 2.5, y: b.y0 + 1.5 };
}
function nearestInteract(p){
  const d = (cx, cy) => Math.hypot(p.x - cx, p.y - cy);
  // Telefon (kendi odasının)
  for (let i = 0; i < 8; i++) {
    const col = i % 4, row = i < 4 ? 0 : 1, ty = row === 0 ? 1 : 12;
    if (d(col * 10 + 5, ty + 0.5) < 1.7) return { type: "phone", room: i };
  }
  return null;
}


const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const nowMs = () => Date.now();
function cleanName(n){ return String(n || "").trim().slice(0, 14) || ("Oyuncu" + Math.floor(10 + Math.random() * 90)); }
function makeCode(){ let s = ""; for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]; return s; }
function shuffle(a){ for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const LOBBY = { x0: 4, y0: 2, x1: 38, y1: 12, cx: 21, cy: 7 };   // 34 x 10 m, uzunlamasına
function inLobby(x, y){
  return x >= LOBBY.x0 + RAD && x <= LOBBY.x1 - RAD && y >= LOBBY.y0 + RAD && y <= LOBBY.y1 - RAD;
}

function newRoom(code){
  return { code, status: "lobby", hostId: null, players: [], round: 0, roundKind: null, timeLeft: 0, intermission: 0, roundData: null, calls: [], results: null, endInfo: null };
}
function newPlayer(id, name, idx){
  return {
    id, name: cleanName(name), color: COLORS[idx % COLORS.length],
    num: 0, x: LOBBY.cx + (Math.random() - 0.5) * 4, y: LOBBY.cy + (Math.random() - 0.5) * 4, score: 0, cdSolved: false, solved: false, vote: null, voted: false,
  };
}
function assignNumbers(){
  const nums = shuffle([1,2,3,4,5,6,7,8]);
  room.players.forEach((p, i) => { p.num = nums[i]; const s = spawnFor(p.num); p.x = s.x; p.y = s.y; });
}
function hostLeave(id){
  if (!room) return;
  const p = room.players.find(x => x.id === id);
  if (!p) return;
  endCallOf(id, "Karşı taraf hattı kapattı.");
  room.players = room.players.filter(x => x.id !== id);
  if (room.hostId === id && room.players.length) room.hostId = room.players[0].id;
  if (room.status === "play" && room.players.length < MIN_PLAYERS) return endGame("Yetersiz oyuncu kaldığı için oyun bitti.");
  broadcastRoom();
}
function publicRoom(){
  return {
    code: room.code, status: room.status, hostId: room.hostId,
    round: room.round, roundTotal: ROUNDS, roundKind: room.roundKind,
    timeLeft: room.timeLeft, intermission: room.intermission,
    calls: room.calls.map(c => [c[0], c[1]]),
    voted: room.players.filter(p => p.voted).map(p => p.id),
    solved: room.players.filter(p => p.solved).map(p => p.id),
    results: room.results, endInfo: room.endInfo,
    doorsOpen: !!doorsOpen,
    rl: room.roundKind === "roulette" && room.roundData && room.roundData.active ? { h: room.roundData.holderId, p: room.roundData.pulled, t: room.roundData.turnLeft } : null,
    players: room.players.map(p => ({
      id: p.id, name: p.name, color: p.color, num: p.num,
      x: +p.x.toFixed(2), y: +p.y.toFixed(2), score: p.score,
    })),
  };
}
function broadcastRoom(){
  if (!room) return;
  const pub = publicRoom();
  broadcast({ type: "state", room: pub });
  onMsg({ type: "state", room: pub });
}
function hostHandle(m, from){
  if (!room) return;
  const p = room.players.find(x => x.id === from);
  switch (m.type) {
    case "join": {
      if (room.status !== "lobby") return sendTo(from, { type: "error", msg: "Oyun zaten başladı." });
      if (!p) {
        if (room.players.length >= MAX_PLAYERS) return sendTo(from, { type: "error", msg: "Oda dolu (8/8)." });
        room.players.push(newPlayer(from, m.name, room.players.length));
      }
      sendTo(from, { type: "joined" });
      broadcastRoom();
      break;
    }
    case "start": {
      if (from !== room.hostId || room.status !== "lobby") return;
      if (room.players.length < MIN_PLAYERS) return sendTo(from, { type: "error", msg: `En az ${MIN_PLAYERS} oyuncu gerekli.` });
      assignNumbers();
      room.status = "play";
      room.round = 0;
      room.players.forEach(pl => { pl.score = 0; });
      broadcast({ type: "started" });
      onMsg({ type: "started" });
      nextRound();
      break;
    }
    case "pos": {
      if (!p || room.status === "end") return;
      const x = Number(m.x), y = Number(m.y);
      if (!isFinite(x) || !isFinite(y)) return;
      if (Math.hypot(x - p.x, y - p.y) > 0.9) return;
      if (room.status === "lobby" ? !inLobby(x, y) : !canStand(x, y)) return;
      // Yalnızca kendi odası veya koridor içinde
      const r = room.status === "lobby" ? p.num - 1 : regionOf(x, y);
      if (r !== p.num - 1 && r !== 8) return;
      p.x = x; p.y = y;
      break;
    }
    case "ring": {
      if (!p || room.status !== "play") return;
      const to = room.players.find(x => x.id === m.to);
      if (!to || to.id === from) return;
      if (findCall(from)) return sendTo(from, { type: "error", msg: "Zaten bir görüşmedesin." });
      if (findCall(to.id)) return sendTo(from, { type: "busy", name: to.name });
      sendTo(to.id, { type: "ringing", from: p.id, fromName: p.name, fromNum: p.num });
      sendTo(from, { type: "info", msg: `${to.name} aranıyor...` });
      break;
    }
    case "accept": {
      const caller = room.players.find(x => x.id === m.from);
      if (!caller || !p || findCall(from) || findCall(caller.id)) return;
      room.calls.push([caller.id, from]);
      sendTo(caller.id, { type: "callstart", with: p.name, withNum: p.num, partnerId: from, role: "caller" });
      sendTo(from, { type: "callstart", with: caller.name, withNum: caller.num, partnerId: caller.id, role: "callee" });
      broadcastRoom();
      break;
    }
    case "decline": {
      const caller = room.players.find(x => x.id === m.from);
      if (caller) sendTo(caller.id, { type: "declined", name: p ? p.name : "" });
      break;
    }
    case "hang": {
      endCallOf(from, "Görüşme sonlandı.");
      broadcastRoom();
      break;
    }
    case "dm": {
      if (!p) return;
      const to = room.players.find(x => x.id === m.to);
      const text = String(m.text || "").trim().slice(0, 120);
      if (!to || !text) return;
      sendTo(to.id, { type: "dm", from: p.id, fromName: p.name, fromNum: p.num, text });
      sendTo(from, { type: "dm", from: p.id, fromName: "Sen", fromNum: p.num, text, self: true, to: to.id });
      break;
    }
    case "vote": {
      if (!p || room.status !== "play" || room.roundKind !== "odd" || p.voted) return;
      if (!room.roundData || !room.roundData.active) return;
      const target = m.target === "skip" ? "skip" : m.target;
      if (target !== "skip" && !room.players.some(x => x.id === target && x.id !== from)) return;
      p.vote = target; p.voted = true;
      broadcastRoom();
      if (room.players.every(x => x.voted)) endRound();
      break;
    }
    case "submit": {
      if (!p || room.status !== "play" || room.roundKind !== "code") return;
      if (p.solved) return sendTo(from, { type: "submitRes", ok: false, msg: "Zaten çözdün." });
      const digits = String(m.digits || "");
      if (digits !== room.roundData.code) return sendTo(from, { type: "submitRes", ok: false, msg: "Yanlış şifre." });
      p.solved = true;
      p.score += 2;
      sendTo(from, { type: "submitRes", ok: true, msg: "Doğru! +2 puan" });
      broadcastRoom();
      if (room.players.every(x => x.solved)) endRound();
      break;
    }
    case "wire": {
      if (!p || room.status !== "play" || room.roundKind !== "wire" || !room.roundData || !room.roundData.active) return;
      if (p.solved) return;
      const i = room.players.indexOf(p);
      const want = room.roundData.orders[i];
      const got = Array.isArray(m.order) ? m.order.map(String) : [];
      if (got.length !== 3 || got.some((c, k) => c !== want[k])) return sendTo(from, { type: "info", msg: "Yanlış sıra! Kablo kıvılcım çıkardı." });
      p.solved = true; p.score += 2;
      room.players[(i + 1) % room.players.length].score += 2;
      sendTo(from, { type: "info", msg: "Kablo doğru kesildi! +2" });
      broadcastRoom();
      if (room.players.every(x => x.solved)) endRound();
      break;
    }
    case "match": {
      if (!p || room.status !== "play" || room.roundKind !== "target" || !room.roundData || !room.roundData.active) return;
      if (p.solved) return;
      const i = room.players.indexOf(p);
      const correct = room.players[(i + 1) % room.players.length];
      if (m.target !== correct.id) return sendTo(from, { type: "info", msg: "Bu kişinin kartı eşleşmiyor." });
      p.solved = true; p.score += 1; correct.score += 1;
      sendTo(from, { type: "info", msg: "Eşleşme doğru! +1" });
      broadcastRoom();
      if (room.players.every(x => x.solved)) endRound();
      break;
    }
    case "leave": {
      if (from === room.hostId) return;
      const c = conns.get(from); if (c) c.close();
      hostLeave(from);
      break;
    }
    case "cancel": { const to = room.players.find(x => x.id === m.to); if (to) sendTo(to.id, { type: "ringEnd" }); break; }
    case "shoot": rouletteShoot(from, m.target); break;
    case "chat": break;
  }
}
// ---------- Rus ruleti (mini oyun) ----------
// 6 yuvalı silahta tek gerçek mermi vardır. Her tetik çekişte bir yuva harcanır;
// ihtimal = 1 / kalan yuva. Silah vurulmazsa bir sonraki kişiye geçer.
function rouletteShoot(from, targetId){
  const rd = room && room.roundData;
  if (!rd || !rd.active || room.roundKind !== "roulette" || rd.holderId !== from) return;
  const shooter = room.players.find(x => x.id === from);
  const target = room.players.find(x => x.id === targetId);
  if (!shooter || !target || target.id === from) return;
  const hit = rd.pulled === rd.live;
  broadcast({ type: "shot", shooter: shooter.name, target: target.name, chance: Math.floor(100 / (6 - rd.pulled)), hit });
  if (hit) {
    target.score -= 1;
    rd.hitText = `💥 ${target.name} vuruldu! -1 puan`;
    return endRound();
  }
  rd.pulled++;
  rd.holderId = target.id;
  rd.turnLeft = TURN_TIME;
  broadcastRoom();
}
function rouletteAuto(){
  const rd = room && room.roundData;
  if (!rd || !rd.active) return;
  if (!room.players.some(p => p.id === rd.holderId)) rd.holderId = room.players[0].id;
  const others = room.players.filter(p => p.id !== rd.holderId);
  if (!others.length) return endRound();
  rouletteShoot(rd.holderId, others[Math.floor(Math.random() * others.length)].id);
}
function findCall(id){ return room.calls.find(c => c[0] === id || c[1] === id); }
function endCallOf(id, reason){
  const pair = findCall(id);
  if (!pair) return false;
  room.calls = room.calls.filter(c => c !== pair);
  const other = pair[0] === id ? pair[1] : pair[0];
  sendTo(other, { type: "callend", why: reason });
  sendTo(id, { type: "callend", why: reason });
  return true;
}

// ---------- Tur yönetimi ----------
let roundStartedAt = 0;
function nextRound(){
  room.round++;
  if (room.round > ROUNDS) return endGame("Tüm turlar bitti.");
  room.roundKind = ["odd", "code", "wire", "target", "roulette", "door"][Math.floor(Math.random() * 6)];
  room.players.forEach(p => { p.vote = null; p.voted = false; p.solved = false; });
  room.calls = [];
  room.timeLeft = ROUND_TIME;
  room.intermission = 0;
  room.results = null;
  if (room.roundKind === "odd") {
    const pair = WORDS[Math.floor(Math.random() * WORDS.length)];
    const odd = room.players[Math.floor(Math.random() * room.players.length)];
    room.roundData = { active: true, oddId: odd.id, base: pair[0], other: pair[1] };
    room.players.forEach(p => {
      sendTo(p.id, { type: "task", kind: "odd", word: p.id === odd.id ? pair[1] : pair[0] });
    });
  } else if (room.roundKind === "code") {
    const digits = []; for (let i = 0; i < 4; i++) digits.push(String(Math.floor(Math.random() * 10)));
    const code = digits.join("");
    room.roundData = { active: true, code };
    const positions = shuffle([0,1,2,3]);
    room.players.forEach((p, i) => {
      const pos = positions[i % 4];
      sendTo(p.id, { type: "task", kind: "code", pos: pos + 1, digit: digits[pos] });
    });
  }
  if (room.roundKind === "wire") {
    const n = room.players.length;
    const orders = room.players.map(() => shuffle(["Kırmızı", "Mavi", "Sarı"]));
    room.roundData = { active: true, orders };
    room.players.forEach((p, i) => {
      sendTo(p.id, { type: "task", kind: "wire", colors: shuffle([...orders[i]]) });
      sendTo(room.players[(i + 1) % n].id, { type: "task", kind: "wire-hold", forNum: p.num, order: orders[i] });
    });
  } else if (room.roundKind === "target") {
    const combos = [];
    ["Gözlüklü", "Gözlüksüz"].forEach(g => ["Şapkalı", "Şapkasız"].forEach(h => ["Mavi", "Kırmızı", "Yeşil"].forEach(t => combos.push([g, h, t + " kravat"]))));
    const n = room.players.length;
    const cards = shuffle(combos).slice(0, n);
    room.roundData = { active: true, cards };
    room.players.forEach((p, i) => {
      sendTo(p.id, { type: "task", kind: "target", own: cards[i], wanted: cards[(i + 1) % n] });
    });
  }
  if (room.roundKind === "roulette") {
    const holder = room.players[Math.floor(Math.random() * room.players.length)];
    const chambers = shuffle([1, 0, 0, 0, 0, 0]);
    room.roundData = { active: true, holderId: holder.id, pulled: 0, live: chambers.indexOf(1), turnLeft: TURN_TIME, hitText: "" };
  }
  if (room.roundKind === "door") {
    doorsOpen = true;
    room.players.forEach((p, i) => { p.x = 3 + i * 4; p.y = 6.5; });   // koridorun ortasına ışınla
    room.roundData = { active: true };
    room.timeLeft = DOOR_TIME;
  }
  roundStartedAt = nowMs();
  broadcast({ type: "roundStart", round: room.round, kind: room.roundKind });
  onMsg({ type: "roundStart", round: room.round, kind: room.roundKind });
  broadcastRoom();
}
function endRound(){
  if (!room || room.status !== "play" || !room.roundData || !room.roundData.active) return;
  room.roundData.active = false;
  let text = "";
  if (room.roundKind === "odd") {
    const odd = room.players.find(p => p.id === room.roundData.oddId);
    let correct = 0, gotVotes = 0;
    room.players.forEach(p => {
      if (p.vote === room.roundData.oddId) { p.score += 2; correct++; }
      if (p.vote === room.roundData.oddId) gotVotes++;
    });
    const votesOnOdd = room.players.filter(p => p.vote === odd.id).length;
    if (votesOnOdd === 0) odd.score += 3;
    text = `Farklı olan: ${odd.name} (${room.roundData.other}). Doğru bilenler +2.${votesOnOdd === 0 ? " Yakalanmadı, +3!" : ""}`;
  } else if (room.roundKind === "roulette") {
    text = room.roundData.hitText || "Kimse vurulmadı.";
  } else if (room.roundKind === "door") {
    text = "Kapılar açıldı! Herkes koridorda.";
  } else {
    text = `Şifre: ${room.roundData.code}. Çözenler: ${room.players.filter(p => p.solved).map(p => p.name).join(", ") || "yok"}`;
  }
  if (!text) text = "Tur bitti. Doğru yapanlar puan aldı.";
  room.results = { text, scores: room.players.map(p => ({ name: p.name, score: p.score })) };
  room.intermission = INTERMISSION;
  room.calls = [];
  broadcast({ type: "roundEnd", text });
  onMsg({ type: "roundEnd", text });
  broadcastRoom();
}
function endGame(reason){
  if (!room || room.status === "end") return;
  room.status = "end";
  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  room.endInfo = { reason, ranking: sorted.map(p => ({ name: p.name, score: p.score })) };
  broadcast({ type: "end" });
  onMsg({ type: "end" });
  broadcastRoom();
}

// Kurucu zamanlayıcı (1 sn)
setInterval(() => {
  if (!isHost || !room) return;
  if (room.status === "play") {
    if (room.intermission > 0) {
      room.intermission--;
      if (room.intermission === 0 && room.round < ROUNDS) nextRound();
      else if (room.intermission === 0 && room.round >= ROUNDS) endGame("Tüm turlar bitti.");
    } else if (room.roundData && room.roundData.active) {
      if (room.roundKind === "roulette") {
        room.roundData.turnLeft--;
        if (room.roundData.turnLeft <= 0) rouletteAuto();
      }
      room.timeLeft--;

      if (room.timeLeft <= 0) endRound();
    }
  }
  broadcastRoom();
}, 1000);
// Yayın (20 Hz, lobide de)
setInterval(() => { if (room) broadcastRoom(); }, 50);


globalThis.__api = {
  create(code, id, name){ room = newRoom(code); room.hostId = id; room.players.push(newPlayer(id, name, 0)); sendTo(id, { type: "joined" }); broadcastRoom(); },
  handle(m, from){ hostHandle(m, from); },
  leave(id){ hostLeave(id); },
  has(id){ return !!room && room.players.some(p => p.id === id); },
  count(){ return room ? room.players.length : 0; },
};
