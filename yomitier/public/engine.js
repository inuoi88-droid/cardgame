// ルール本体。画面も通信も知らない。サーバーと「1台で回す」の両方がこれを使う。
import { PROMPTS, PACKS } from './prompts.js';

export const LIMITS = { players: 8, name: 10, q: 40, item: 20, custom: 60, reroll: 3 };
export const TIERS = ['S', 'A', 'B', 'C', 'D', 'E', 'F', 'G'];
export const PERFECT_BONUS = 2;
export class GameError extends Error {}
const no = msg => { throw new GameError(msg); };

// 見えない文字・制御文字を消して、長さをそろえる
export const clean = (v, max) => [...String(v ?? '').normalize('NFC')
  .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim()].slice(0, max).join('');

export function shuffle(a, rand) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

// 自作のお題を検証する。ことばを書かないものは「全員一致」用。
export function checkPrompt(p) {
  p ??= {};
  const q = clean(p.q, LIMITS.q);
  if (q.length < 2) no('お題を書いてください');
  if (p.kind === 'names') return { kind: 'names', q };
  const items = (Array.isArray(p.items) ? p.items : []).slice(0, 12).map(x => clean(x, LIMITS.item)).filter(Boolean);
  if (new Set(items).size !== items.length) no('同じことばが2つあります');
  if (items.length < 5) no('ことばを5つ書いてください');
  return { kind: 'words', q, items };
}

export const defaultSettings = () => ({
  mode: 'guess', laps: 1, questions: 5, range: 'all', timer: 0, customFirst: true,
  packs: PACKS.map(p => p.id),
});

export function createGame() {
  return { phase: 'lobby', players: [], host: null, settings: defaultSettings(), custom: [], used: [], round: null, history: [], no: 0, streak: 0, best: 0, seq: 0 };
}

export const active = s => s.players.filter(p => !p.left);
const byId = (s, id) => s.players.find(p => p.id === id);
export const minPlayers = mode => mode === 'unison' ? 3 : 2;

export function addPlayer(s, id, rawName) {
  const name = clean(rawName, LIMITS.name);
  if (!name) no('名前を入れてください');
  if (active(s).length >= LIMITS.players) no(`この部屋は${LIMITS.players}人でいっぱいです`);
  if (active(s).some(p => p.name === name)) no('同じ名前の人がいます。少し変えてください');
  const usedFaces = new Set(active(s).map(p => p.face));
  const face = [...Array(LIMITS.players).keys()].find(i => !usedFaces.has(i));
  const p = { id, name, face, score: 0, mains: 0, left: false };
  s.players.push(p);
  s.host ??= id;
  return p;
}

export function removePlayer(s, id, ctx) {
  const p = byId(s, id);
  if (!p || p.left) return;
  if (s.phase === 'lobby') s.players = s.players.filter(x => x !== p); else p.left = true;
  if (s.host === id) s.host = active(s)[0]?.id ?? null;
  const r = s.round;
  if (s.phase === 'rank' && r) {
    if (!r.orders[id]) r.members = r.members.filter(x => x !== id);
    if (active(s).length < minPlayers(s.settings.mode)) return finish(s);
    if (r.main === id && !r.orders[id]) { s.no--; return beginRound(s, ctx); }
    if (r.members.length < 2) { s.no--; if (r.main) byId(s, r.main).mains--; return beginRound(s, ctx); }
    maybeReveal(s);
  }
}

function draw(s, ctx) {
  const kind = s.settings.mode === 'unison' ? 'names' : 'words';
  const mine = s.custom.filter(p => p.kind === kind && !s.used.includes(p.id));
  const deck = PROMPTS.filter(p => p.kind === kind && s.settings.packs.includes(p.pack));
  let pool = deck.filter(p => !s.used.includes(p.id));
  // 同じことばの組が続かないよう、まだ出ていない組を先に使う
  const fresh = pool.filter(p => !s.used.some(u => u.startsWith(p.set + '-')));
  if (fresh.length && kind === 'words') pool = fresh;
  if (mine.length && (s.settings.customFirst || !pool.length)) pool = mine; else pool = [...pool, ...mine];
  if (!pool.length) { // 出しつくしたら最初から
    s.used = [];
    pool = [...deck, ...s.custom.filter(p => p.kind === kind)];
  }
  if (!pool.length) no('選んだパックにお題がありません');
  const p = pool[Math.floor(ctx.rand() * pool.length)];
  s.used.push(p.id);
  const out = { q: p.q, pack: p.pack ?? null, by: p.byName ?? null };
  if (kind === 'names') {
    const ps = shuffle(active(s), ctx.rand);
    return { ...out, items: ps.map(x => x.name), faces: ps.map(x => x.face) };
  }
  return { ...out, items: shuffle(shuffle(p.items, ctx.rand).slice(0, 5), ctx.rand) };
}

function beginRound(s, ctx) {
  const st = s.settings, who = active(s);
  if (who.length < minPlayers(st.mode)) return finish(s);
  let main = null;
  if (st.mode === 'guess') {
    const least = Math.min(...who.map(p => p.mains));
    if (least >= st.laps) return finish(s);
    const m = who.find(p => p.mains === least);
    m.mains++; main = m.id;
  } else if (s.no >= st.questions) return finish(s);
  s.no++;
  s.phase = 'rank';
  const prompt = draw(s, ctx);
  const n = prompt.items.length;
  const slots = st.mode === 'guess' ? 5 : st.range === 'top1' ? 1 : st.range === 'top3' ? Math.min(3, n) : n;
  s.round = { key: ++s.seq, main, prompt, slots, members: who.map(p => p.id), orders: {}, drafts: {}, shown: 0, rerolls: 0,
    deadline: st.timer ? ctx.now() + st.timer * 1000 : null };
}

function finish(s) {
  s.round = null;
  s.phase = s.history.length ? 'end' : 'lobby';
  if (s.phase === 'lobby') resetScores(s);
}
function resetScores(s) {
  s.players = active(s);
  for (const p of s.players) { p.score = 0; p.mains = 0; }
  s.history = []; s.no = 0; s.streak = 0; s.best = 0; s.round = null;
}

const checkOrder = (r, o, partial) => {
  if (!Array.isArray(o) || o.length !== r.slots) no('並びが正しくありません');
  const f = o.filter(x => x !== null);
  if (!partial && f.length !== o.length) no('まだ空いている段があります');
  if (f.some(x => !Number.isInteger(x) || x < 0 || x >= r.prompt.items.length) || new Set(f).size !== f.length) no('並びが正しくありません');
  return [...o];
};
function maybeReveal(s) {
  const r = s.round;
  if (r.members.every(id => r.orders[id])) { s.phase = 'reveal'; r.deadline = null; r.drafts = {}; }
}

// 待たずに進める。並べかけの段はそのまま、空いた段は残りのことばで埋める
export function forceSubmit(s) {
  const r = s.round;
  if (s.phase !== 'rank') return;
  for (const id of r.members) if (!r.orders[id]) {
    const o = r.drafts[id] ?? Array(r.slots).fill(null);
    const rest = r.prompt.items.map((_, i) => i).filter(i => !o.includes(i));
    r.orders[id] = o.map(x => x ?? rest.shift());
  }
  maybeReveal(s);
}

export const same = (a, b) => a.filter((x, i) => x === b[i]).length;
const roundSame = r => r.members.every(id => same(r.orders[id], r.orders[r.members[0]]) === r.slots);

function commit(s) {
  const r = s.round;
  if (r.main) {
    for (const id of r.members) if (id !== r.main) {
      const h = same(r.orders[id], r.orders[r.main]);
      byId(s, id).score += h + (h === r.slots ? PERFECT_BONUS : 0);
    }
  } else {
    s.streak = roundSame(r) ? s.streak + 1 : 0;
    s.best = Math.max(s.best, s.streak);
  }
  s.history.push({ main: r.main, q: r.prompt.q, slots: r.slots, orders: r.orders, ok: !r.main && roundSame(r) });
}

export function act(s, pid, a, ctx) {
  const me = byId(s, pid), r = s.round, host = s.host === pid;
  if (!me || me.left) no('この部屋に参加していません');
  const need = ph => s.phase === ph || no('もう次に進んでいます');
  const hostOnly = () => host || no('これは部屋主だけができます');
  switch (a?.type) {
    case 'settings': {
      need('lobby'); hostOnly();
      const v = a.settings ?? {}, st = s.settings;
      const pick = (k, list) => { if (k in v) list.includes(v[k]) ? st[k] = v[k] : no('設定が正しくありません'); };
      pick('mode', ['guess', 'unison']); pick('laps', [1, 2, 3]); pick('questions', [3, 5, 10, 20]);
      pick('range', ['all', 'top3', 'top1']); pick('timer', [0, 60, 90, 180]); pick('customFirst', [true, false]);
      if (Array.isArray(v.packs)) st.packs = PACKS.map(p => p.id).filter(id => v.packs.includes(id));
      return;
    }
    case 'addCustom': {
      need('lobby');
      const list = (Array.isArray(a.prompts) ? a.prompts : []).slice(0, LIMITS.custom).map(checkPrompt);
      for (const p of list) {
        if (s.custom.some(c => c.q === p.q && c.by === pid)) continue;
        if (s.custom.length >= LIMITS.custom) no(`持ち寄れるお題は部屋で${LIMITS.custom}個までです`);
        s.custom.push({ ...p, id: `c${++s.seq}-0`, set: `c${s.seq}`, by: pid, byName: me.name });
      }
      return;
    }
    case 'removeCustom': need('lobby'); s.custom = s.custom.filter(c => !(c.id === a.id && c.by === pid)); return;
    case 'start':
      need('lobby'); hostOnly();
      if (active(s).length < minPlayers(s.settings.mode)) no(`${minPlayers(s.settings.mode)}人から遊べます`);
      resetScores(s); return beginRound(s, ctx);
    case 'draft': // 古い問いへの途中経過は捨てる
      if (s.phase === 'rank' && a.key === r.key && r.members.includes(pid) && !r.orders[pid]) r.drafts[pid] = checkOrder(r, a.order, true);
      return;
    case 'submit':
      need('rank');
      if (a.key !== r.key) no('お題が変わりました');
      if (!r.members.includes(pid)) no('次のお題から参加できます');
      if (r.orders[pid]) no('もう決定しています');
      r.orders[pid] = checkOrder(r, a.order); return maybeReveal(s);
    case 'undo':
      need('rank'); if (r.orders[pid]) { r.drafts[pid] = r.orders[pid]; delete r.orders[pid]; } return;
    case 'reroll': {
      need('rank');
      if (r.main ? r.main !== pid : !host) no('お題を変えられるのは主役だけです');
      if (Object.keys(r.orders).length) no('もう決定した人がいるので変えられません');
      if (r.rerolls >= LIMITS.reroll) no(`お題を変えられるのは${LIMITS.reroll}回までです`);
      const prompt = draw(s, ctx);
      Object.assign(r, { key: ++s.seq, prompt, drafts: {}, rerolls: r.rerolls + 1, deadline: s.settings.timer ? ctx.now() + s.settings.timer * 1000 : null });
      if (!r.main) { r.members = active(s).map(p => p.id); if (s.settings.range === 'all') r.slots = prompt.items.length; }
      return;
    }
    case 'force': need('rank'); hostOnly(); return forceSubmit(s);
    case 'reveal':
      need('reveal'); if (!host && r.main !== pid) no('めくるのは主役か部屋主です');
      if (a.shown !== r.shown || r.shown >= r.slots) return; // 二度押し・同時押し
      if (++r.shown === r.slots) commit(s);
      return;
    case 'next':
      need('reveal'); if (!host && r.main !== pid) no('進めるのは主役か部屋主です');
      if (r.shown < r.slots) no('まだ全部めくっていません');
      return beginRound(s, ctx);
    case 'finish':
      hostOnly(); if (s.phase !== 'rank' && s.phase !== 'reveal') return;
      return finish(s);
    case 'lobby': need('end'); hostOnly(); s.phase = 'lobby'; return resetScores(s);
    case 'kick': hostOnly(); if (a.id === pid) no('自分は外せません'); return removePlayer(s, a.id, ctx);
    default: no('知らない操作です');
  }
}

// その人に見せてよいものだけを渡す。ほかの人の並びは、めくった段だけ。
export function viewFor(s, pid) {
  const r = s.round;
  const v = {
    phase: s.phase, host: s.host, me: pid, no: s.no, streak: s.streak, best: s.best, settings: s.settings,
    players: s.players.map(({ id, name, face, score, left }) => ({ id, name, face, score, left })),
    total: s.settings.mode === 'guess' ? active(s).length * s.settings.laps : s.settings.questions,
    custom: { counts: s.custom.reduce((m, c) => (m[c.by] = (m[c.by] ?? 0) + 1, m), {}), mine: s.custom.filter(c => c.by === pid).map(({ id, q, kind }) => ({ id, q, kind })), words: s.custom.filter(c => c.kind === 'words').length, names: s.custom.filter(c => c.kind === 'names').length },
  };
  if (r) {
    v.round = { key: r.key, main: r.main, prompt: r.prompt, slots: r.slots, members: r.members, done: Object.keys(r.orders), shown: r.shown,
      deadline: r.deadline, rerolls: LIMITS.reroll - r.rerolls, mine: r.orders[pid] ?? null, draft: r.drafts[pid] ?? null, rows: [] };
    if (s.phase === 'reveal') for (let pos = r.slots - 1; pos >= r.slots - r.shown; pos--) {
      const votes = Object.fromEntries(r.members.map(id => [id, r.orders[id][pos]]));
      const uniq = new Set(Object.values(votes)).size === 1;
      v.round.rows.push({ pos, answer: r.main ? votes[r.main] : null, votes, same: uniq });
    }
    if (s.phase === 'reveal' && r.shown === r.slots) v.round.ok = !r.main && roundSame(r);
  }
  if (s.phase === 'end') v.result = results(s);
  return v;
}

// 2つの並びの近さ（0〜1）。同じ段の数と、段のずれの小ささを半分ずつ見る
export function closeness(a, b) {
  const n = a.length, all = new Set([...a, ...b]);
  const at = (o, x) => { const i = o.indexOf(x); return i < 0 ? n : i; };
  let d = 0; for (const x of all) d += Math.abs(at(a, x) - at(b, x));
  const worst = all.size > n ? n * (n + 1) : Math.max(1, Math.floor(n * n / 2));
  return 0.5 * same(a, b) / n + 0.5 * Math.max(0, 1 - d / worst);
}

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

export function results(s) {
  const ps = s.players, awards = [];
  const nameOf = id => byId(s, id)?.id;
  // その賞にふさわしい人が全員並んでしまうときは出さない
  const award = (title, why, stat, dir = 1) => {
    const list = ps.map(p => [p.id, stat[p.id]]).filter(([, v]) => v !== undefined);
    if (list.length < 2) return;
    const top = Math.max(...list.map(([, v]) => v * dir)) * dir;
    const ids = list.filter(([, v]) => Math.abs(v - top) < 1e-9).map(([id]) => nameOf(id));
    if (ids.length < list.length) awards.push({ title, why: why(top), ids });
  };
  const per = fn => Object.fromEntries(ps.map(p => [p.id, fn(p.id)]).filter(([, a]) => a?.length).map(([k, a]) => [k, mean(a)]));
  const pct = v => Math.round(v * 100) + '%';
  const pairs = {};
  const addPair = (a, b, v) => { const k = [a, b].sort().join('|'); (pairs[k] ??= []).push(v); };

  if (s.settings.mode === 'guess') {
    const guesses = s.history.flatMap(h => Object.keys(h.orders).filter(id => id !== h.main).map(id => {
      const g = h.orders[id], ans = h.orders[h.main];
      return { id, main: h.main, hit: same(g, ans) / h.slots, close: closeness(g, ans), top: +(g[0] === ans[0]) };
    }));
    guesses.forEach(g => addPair(g.id, g.main, g.close));
    award('名探偵賞', v => `的中率 ${pct(v)}。人の心が読めている`, per(id => guesses.filter(g => g.id === id).map(g => g.hit)));
    award('ミステリアス賞', v => `読まれた率はたった ${pct(v)}。何を考えているかわからない`, per(id => guesses.filter(g => g.main === id).map(g => g.hit)), -1);
    award('まるみえ賞', v => `読まれた率 ${pct(v)}。考えていることが顔に出ている`, per(id => guesses.filter(g => g.main === id).map(g => g.hit)));
    award('1位ハンター賞', v => `いちばん上の段を ${pct(v)} で的中`, per(id => guesses.filter(g => g.id === id).map(g => g.top)));
    award('迷探偵賞', () => '予想がいちばん遠くまで飛んでいった', per(id => guesses.filter(g => g.id === id).map(g => g.close)), -1);
  } else {
    const agree = {};
    for (const h of s.history) {
      const ids = Object.keys(h.orders);
      ids.forEach((a, i) => ids.slice(i + 1).forEach(b => {
        const c = closeness(h.orders[a], h.orders[b]);
        addPair(a, b, c); (agree[a] ??= []).push(c); (agree[b] ??= []).push(c);
      }));
    }
    award('みんなの代弁者賞', v => `みんなとの近さ ${pct(v)}。この人に聞けばだいたい合う`, per(id => agree[id]));
    award('わが道賞', v => `みんなとの近さ ${pct(v)}。ひとりだけ別の世界を見ている`, per(id => agree[id]), -1);
  }
  const ranked = Object.entries(pairs).map(([k, v]) => ({ ids: k.split('|'), rate: Math.round(mean(v) * 100) })).sort((a, b) => b.rate - a.rate);
  return { awards, pair: ranked[0] ?? null, pairs: ranked, rounds: s.history.length, cleared: s.history.filter(h => h.ok).length };
}
