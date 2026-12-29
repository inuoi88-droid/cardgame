// オンライン対戦と「お題ひろば」のサーバー。外部パッケージなし。
// 部屋はメモリに置く（再起動で消える）。ひろばのパックは DATA_DIR/packs.json に保存する。
import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { randomUUID, randomInt, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as E from './public/engine.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const FILES = { '/': 'index.html', '/app.js': 'app.js', '/engine.js': 'engine.js', '/prompts.js': 'prompts.js', '/style.css': 'style.css' };
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const HOUR = 3600e3, MAX_ROOMS = 1000, MAX_PACKS = 3000, REPORTS_TO_HIDE = 3;
const sha = t => createHash('sha256').update(String(t)).digest('hex');

export async function createServer({ dataDir = process.env.DATA_DIR || './data', trustProxy = !!process.env.RENDER } = {}) {
  const ctx = { rand: () => randomInt(2 ** 40) / 2 ** 40, now: () => Date.now() };
  const rooms = new Map(); // code -> { game, tokens: Map(token->pid), streams: Map(pid->Set(res)), touched, hostGone }
  const packFile = path.join(dataDir, 'packs.json');
  let packs = [];
  try { packs = JSON.parse(await readFile(packFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let saving = Promise.resolve();
  const savePacks = () => saving = saving.then(async () => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(packFile + '.tmp', JSON.stringify(packs)); await rename(packFile + '.tmp', packFile);
  }).catch(e => console.error('パックを保存できませんでした', e.message));

  // 送り元ごとの回数制限
  let hits = new Map();
  const limit = (ip, kind, max) => {
    const k = kind + ip, n = (hits.get(k) ?? 0) + 1; hits.set(k, n);
    if (n > max) throw Object.assign(new E.GameError('操作が多すぎます。少し待ってください'), { status: 429 });
  };
  const ipOf = req => (trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()) || req.socket.remoteAddress;

  const online = (room, pid) => (room.streams.get(pid)?.size ?? 0) > 0;
  const push = room => {
    const on = room.game.players.filter(p => online(room, p.id)).map(p => p.id);
    for (const [pid, set] of room.streams) {
      const data = `data: ${JSON.stringify({ ...E.viewFor(room.game, pid), online: on, now: Date.now() })}\n\n`;
      for (const res of set) res.write(data);
    }
  };
  const getRoom = (code, token) => {
    const room = rooms.get(String(code ?? '').toUpperCase());
    const pid = room?.tokens.get(token);
    if (!pid) throw Object.assign(new E.GameError('この部屋はもうありません'), { status: 404 });
    room.touched = Date.now();
    return { room, pid };
  };
  const drop = (room, pid) => {
    for (const [t, id] of room.tokens) if (id === pid) room.tokens.delete(t);
    for (const res of room.streams.get(pid) ?? []) { res.write('event: gone\ndata: 1\n\n'); res.end(); }
    room.streams.delete(pid);
  };
  const enter = (room, code, name) => {
    const id = randomUUID().slice(0, 8), token = randomUUID();
    E.addPlayer(room.game, id, name);
    room.tokens.set(token, id);
    push(room);
    return { code, token, id };
  };
  const pub = p => ({ id: p.id, title: p.title, author: p.author, count: p.prompts.length, names: p.prompts.filter(x => x.kind === 'names').length, plays: p.plays, at: p.at, sample: p.prompts[0].q });

  const api = {
    create(b, ip) {
      limit(ip, 'create', 20);
      if (rooms.size >= MAX_ROOMS) throw new E.GameError('いま部屋がいっぱいです。少し待ってください');
      let code; do code = Array.from({ length: 5 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join(''); while (rooms.has(code));
      const room = { game: E.createGame(), tokens: new Map(), streams: new Map(), touched: Date.now(), hostGone: 0 };
      const r = enter(room, code, b.name);
      rooms.set(code, room);
      return r;
    },
    join(b, ip) {
      limit(ip, 'join', 60);
      const code = String(b.code ?? '').toUpperCase(), room = rooms.get(code);
      if (!room) throw new E.GameError('その部屋コードは見つかりません');
      room.touched = Date.now();
      return enter(room, code, b.name);
    },
    act(b) {
      const { room, pid } = getRoom(b.code, b.token);
      if (b.action?.type === 'leave') { E.removePlayer(room.game, pid, ctx); drop(room, pid); }
      else {
        E.act(room.game, pid, b.action, ctx);
        if (b.action.type === 'kick') drop(room, b.action.id);
      }
      if (!room.tokens.size) rooms.delete(String(b.code).toUpperCase());
      else if (b.action?.type !== 'draft') push(room);
      return { ok: true };
    },
    packs(b) {
      const q = E.clean(b.q, 30).toLowerCase();
      const list = packs.filter(p => p.reports.length < REPORTS_TO_HIDE && (!q || (p.title + p.author + p.prompts.map(x => x.q).join()).toLowerCase().includes(q)));
      list.sort(b.sort === 'new' ? (x, y) => y.at - x.at : (x, y) => y.plays - x.plays || y.at - x.at);
      return { packs: list.slice(0, 60).map(pub) };
    },
    pack(b) {
      const p = packs.find(x => x.id === b.id);
      if (!p || p.reports.length >= REPORTS_TO_HIDE) throw new E.GameError('このパックは見つかりません');
      if (b.take) { p.plays++; savePacks(); }
      return { ...pub(p), prompts: p.prompts };
    },
    publish(b, ip) {
      limit(ip, 'publish', 10);
      const title = E.clean(b.title, 24), author = E.clean(b.author, E.LIMITS.name) || 'ななし', owner = sha(b.key);
      if (title.length < 2) throw new E.GameError('パックの名前を書いてください');
      if (String(b.key ?? '').length < 20) throw new E.GameError('公開できませんでした');
      const prompts = (Array.isArray(b.prompts) ? b.prompts : []).slice(0, E.LIMITS.custom).map(E.checkPrompt);
      if (prompts.length < 3) throw new E.GameError('お題が3つ以上あると公開できます');
      const old = packs.find(p => p.owner === owner);
      if (old) Object.assign(old, { title, author, prompts });
      else {
        if (packs.length >= MAX_PACKS) throw new E.GameError('ひろばがいっぱいです');
        packs.push({ id: randomUUID().slice(0, 12), owner, title, author, prompts, plays: 0, reports: [], at: Date.now() });
      }
      savePacks(); return { ok: true };
    },
    unpublish(b) { packs = packs.filter(p => p.owner !== sha(b.key)); savePacks(); return { ok: true }; },
    report(b, ip) {
      limit(ip, 'report', 20);
      const p = packs.find(x => x.id === b.id), who = sha(ip).slice(0, 16);
      if (p && !p.reports.includes(who)) { p.reports.push(who); savePacks(); }
      return { ok: true };
    },
  };

  const readBody = async req => {
    let size = 0; const parts = [];
    for await (const c of req) { if ((size += c.length) > 64e3) throw Object.assign(new E.GameError('データが大きすぎます'), { status: 413 }); parts.push(c); }
    try { const b = JSON.parse(Buffer.concat(parts)); if (b && typeof b === 'object') return b; } catch { /* 下で断る */ }
    throw new E.GameError('送られた内容を読めません');
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      if (req.method === 'GET' && url.pathname === '/api/events') {
        const { room, pid } = getRoom(url.searchParams.get('code'), url.searchParams.get('token'));
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
        if (!room.streams.has(pid)) room.streams.set(pid, new Set());
        room.streams.get(pid).add(res);
        res.on('close', () => { room.streams.get(pid)?.delete(res); push(room); });
        return push(room);
      }
      const name = url.pathname.startsWith('/api/') && url.pathname.slice(5);
      if (name && req.method === 'POST' && Object.hasOwn(api, name)) {
        const ip = ipOf(req); limit(ip, 'all', 1200);
        return json(200, api[name](await readBody(req), ip));
      }
      if (req.method === 'GET' && Object.hasOwn(FILES, url.pathname)) {
        const f = FILES[url.pathname];
        res.writeHead(200, { 'content-type': TYPES[f.split('.').pop()] + '; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
        return res.end(await readFile(path.join(ROOT, f)));
      }
      json(404, { error: 'ありません' });
    } catch (e) {
      if (e instanceof E.GameError) return json(e.status ?? 400, { error: e.message });
      console.error(e); if (!res.headersSent) json(500, { error: 'サーバーで問題が起きました' });
    }
  });

  const timers = [
    setInterval(() => {
      const now = Date.now();
      for (const [code, room] of rooms) {
        const g = room.game;
        if (now - room.touched > 3 * HOUR) { for (const id of [...room.streams.keys()]) drop(room, id); rooms.delete(code); continue; }
        // 時間切れ（通信の遅れに2秒の余裕）
        if (g.phase === 'rank' && g.round.deadline && now > g.round.deadline + 2000) { E.forceSubmit(g); push(room); }
        // 部屋主が30秒いなければ、つながっている人に交代
        if (online(room, g.host)) room.hostGone = 0;
        else {
          room.hostGone ||= now;
          const next = now - room.hostGone > 30e3 && E.active(g).find(p => online(room, p.id));
          if (next) { g.host = next.id; room.hostGone = 0; push(room); }
        }
      }
    }, 1000),
    setInterval(() => { for (const room of rooms.values()) for (const set of room.streams.values()) for (const r of set) r.write(': ping\n\n'); }, 20e3),
    setInterval(() => { hits = new Map(); }, 10 * 60e3),
  ];
  timers.forEach(t => t.unref());
  server.on('close', () => timers.forEach(clearInterval));
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  (await createServer()).listen(port, () => console.log(`よみティア: http://localhost:${port}`));
}
