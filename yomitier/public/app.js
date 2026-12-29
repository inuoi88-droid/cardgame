// 画面。オンライン（サーバーの状態を受け取る）と、1台で回す（この端末で engine を動かす）で同じ画面を使う。
import { PACKS, PROMPTS } from './prompts.js';
import { LIMITS, TIERS, PERFECT_BONUS, GameError, clean, checkPrompt, createGame, addPlayer, act, viewFor, minPlayers } from './engine.js';

const SINGLE = !!window.YOMI_SINGLE; // サーバーのない1ファイル版
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('yomi.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { v == null ? localStorage.removeItem('yomi.' + k) : localStorage.setItem('yomi.' + k, JSON.stringify(v)); } catch { /* 保存できなくても遊べる */ } },
};

// ───────── キャラクター
const FACES = [
  ['#e63946', 'M50 8C76 6 94 26 92 52S74 94 48 93 6 74 8 48 26 9 50 8Z'],
  ['#2f6fde', 'M18 16Q50 4 82 16 96 50 84 86 50 98 16 86 4 50 18 16Z'],
  ['#2f9e68', 'M50 6C62 6 66 20 78 24S96 40 93 54 84 74 76 84 60 94 50 94 30 92 22 82 6 66 7 52 14 32 24 24 38 6 50 6Z'],
  ['#f3722c', 'M50 7Q66 9 76 30T93 74Q92 94 50 94T7 74Q10 50 24 30T50 7Z'],
  ['#7a4fe0', 'M12 34Q14 6 34 14 50 24 66 14 86 6 88 34 98 62 82 82 66 94 50 94T18 82Q2 62 12 34Z'],
  ['#e85d9e', 'M50 12C64 2 78 10 80 24 96 30 98 48 88 58 92 76 80 90 64 86 54 98 38 96 32 84 14 84 4 68 12 54 2 38 14 22 28 24 32 10 42 6 50 12Z'],
  ['#1797a6', 'M50 5C70 5 86 24 86 48 86 70 94 80 92 94 82 98 78 88 70 88S58 97 50 97 38 88 30 88 18 98 8 94C6 80 14 70 14 48 14 24 30 5 50 5Z'],
  ['#8a5a34', 'M20 28Q10 10 26 10 38 12 40 18 50 14 60 18 62 12 74 10 90 10 80 28 94 44 92 62 88 92 50 92T8 62Q6 44 20 28Z'],
];
const MOUTH = { smile: 'M38 62Q50 76 62 62', o: 'M50 60a6 7 0 1 0 .1 0Z', flat: 'M40 66H60', wow: 'M36 60H64Q62 80 50 80T36 60Z' };
function face(i, size = 32, mood = 'smile') {
  const [c, d] = FACES[i % FACES.length], y = mood === 'flat' ? 48 : 45, open = mood === 'o' || mood === 'wow';
  return `<svg class="face" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><path d="${d}" fill="${c}"/><path d="M20 40Q26 20 44 17" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="7" stroke-linecap="round"/><circle cx="35" cy="${y}" r="9" fill="#fff"/><circle cx="65" cy="${y}" r="9" fill="#fff"/><circle cx="37" cy="${y + 1}" r="4.500" fill="#2b1a3d"/><circle cx="67" cy="${y + 1}" r="4.500" fill="#2b1a3d"/><path d="${MOUTH[mood]}" fill="${open ? '#2b1a3d' : 'none'}" stroke="#2b1a3d" stroke-width="${open ? 0 : 5}" stroke-linecap="round"/></svg>`;
}

// ───────── 音（その場で作る短い音）
let audio, muted = store.get('muted', false);
function beep(...notes) {
  if (muted) return;
  try {
    audio ??= new AudioContext(); audio.resume();
    for (const [f, at = 0, len = .14] of notes) {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(.12, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
    }
  } catch { /* 音が出せない端末 */ }
}

// ───────── 状態
let screen = 'home', view = null, session = null, stream = null, offline = false, clock = 0;
let local = null;             // { game, ready: いま端末を持っている人 }
let arr = { key: null, order: [], slot: null };
let heard = '';               // 音を鳴らし終えた段
const params = SINGLE ? new URLSearchParams() : new URLSearchParams(location.search);
const form = { name: store.get('name', ''), code: (params.get('room') ?? '').slice(0, 5).toUpperCase(), names: store.get('names', ['', '', '']) };
let myPacks = store.get('packs', []), openPack = null;

let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200); }
async function api(name, body) {
  let res;
  try { res = await fetch('/api/' + name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new GameError('通信できませんでした。電波を確かめてください'); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new GameError(j.error ?? 'うまくいきませんでした');
  return j;
}
const guard = fn => async (...a) => { try { await fn(...a); } catch (e) { if (!(e instanceof GameError)) console.error(e); toast(e instanceof GameError ? e.message : 'うまくいきませんでした'); } };

// ───────── 進行役
const ctx = { rand: Math.random, now: Date.now };
const P = id => view.players.find(p => p.id === id) ?? { name: '？', face: 0 };
const isHost = () => view.host === view.me;
const who = (id, size = 28, mood) => `<span class="who">${face(P(id).face, size, mood)}${esc(P(id).name)}</span>`;

function connect(s) {
  session = s; store.set('session', s);
  if (location.search !== '?room=' + s.code) history.replaceState(null, '', '?room=' + s.code);
  stream?.close();
  const es = stream = new EventSource(`/api/events?code=${s.code}&token=${s.token}`);
  es.onmessage = e => { offline = false; view = JSON.parse(e.data); clock = view.now - Date.now(); screen = 'game'; render(); };
  es.addEventListener('gone', () => { quit(); toast('部屋から出ました'); });
  es.onerror = () => {
    if (es !== stream) return;
    if (es.readyState !== EventSource.CLOSED) { offline = true; return render(); }
    // 部屋が無いのか、サーバーが一時的に落ちているのかを確かめる
    setTimeout(async () => {
      if (es !== stream) return;
      try {
        const r = await fetch(`/api/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: s.code, token: s.token, action: { type: 'draft' } }) });
        if (r.status === 404) { quit(); return toast('この部屋はもうありません'); }
      } catch { /* つながらない。下でやり直す */ }
      connect(s);
    }, 1500);
  };
}
function quit() {
  stream?.close(); stream = null; session = null; view = null; local = null; offline = false; screen = 'home';
  store.set('session', null); store.set('local', null);
  if (!SINGLE) history.replaceState(null, '', location.pathname);
  render();
}
let queue = Promise.resolve();
const send = guard(async (action, as) => {
  if (session) { // 通信の遅れで順番が入れ替わらないよう、押した順に1つずつ送る
    const body = { code: session.code, token: session.token, action };
    const sent = queue.then(() => api('act', body));
    queue = sent.catch(() => {});
    return void await sent;
  }
  const next = structuredClone(local.game);
  act(next, as ?? view.me, action, ctx);
  local.game = next; syncLocal();
});
// 1台のとき、いま端末を持つべき人：主役が先、あとは参加順
function syncLocal() {
  const g = local.game, r = g.round;
  let turn = null;
  if (g.phase === 'rank') { const wait = r.members.filter(id => !r.orders[id]); turn = wait.includes(r.main) ? r.main : wait[0]; }
  if (local.ready !== turn) local.ready = null;
  local.turn = turn;
  view = viewFor(g, turn ?? g.host);
  store.set('local', { game: g }); screen = 'game'; render();
}

// ───────── 画面
const T = i => `style="--c:var(--t${i})"`;
const seg = (key, val, opts, on = true) => `<div class="seg" role="group">${opts.map(([v, t]) => `<button data-act="set" data-k="${key}" data-v='${JSON.stringify(v)}' aria-pressed="${v === val}" ${on ? '' : 'disabled'}>${t}</button>`).join('')}</div>`;

function homeView() {
  const demo = [['ヘリコプター', 2, 'wow'], ['戦車', 1, 'smile'], ['バス', 3, 'smile'], ['馬', 5, 'o'], ['自転車', 4, 'flat']];
  return `<div class="home">
  <div class="stack">
    <div><h1>よみティア</h1><p class="lead">友だちがつけた順位、当てられる？</p></div>
    ${SINGLE ? '' : `<form class="card stack" data-form="join">
      <label for="name">あなたの名前</label><input type="text" id="name" data-f="name" maxlength="${LIMITS.name}" value="${esc(form.name)}" autocomplete="nickname" placeholder="例：たろう">
      ${form.code && params.get('room') ? '' : `<button type="button" class="btn go wide" data-act="create">部屋をつくる</button>`}
      <div class="row" style="flex-wrap:nowrap"><input type="text" id="code" aria-label="部屋コード" data-f="code" maxlength="5" value="${esc(form.code)}" placeholder="部屋コード" autocapitalize="characters" autocomplete="off"><button class="btn main" style="white-space:nowrap">入る</button></div>
    </form>`}
    <button class="btn wide ${SINGLE ? 'go' : ''}" data-act="go" data-v="local">1台のスマホを回して遊ぶ</button>
    <div class="row"><button class="btn small grow" data-act="go" data-v="packs">お題をつくる</button>${SINGLE ? '' : '<button class="btn small grow" data-act="go" data-v="plaza">お題ひろば</button>'}<button class="btn small grow" data-act="rules">遊びかた</button></div>
  </div>
  <div class="poster" aria-label="遊びの例"><p class="q">ゾンビ発生時に乗りたい順は？</p><div class="board">${demo.map(([w, f, m], i) => `<div class="tier"><b ${T(i)}>${TIERS[i]}</b><div class="in"><span class="word" style="box-shadow:none;background:none;padding:0">${w}</span></div>${face(f, 58, m)}<span style="width:14px"></span></div>`).join('')}</div></div>
  </div>
  <section class="how"><div><h3>主役がこっそり並べる</h3><p>5つの言葉をSからDへ。正解を決めるのは主役です。</p></div><div><h3>なりきって予想する</h3><p>あの人ならどう並べる？知識も反射神経もいりません。</p></div><div><h3>下の段からめくる</h3><p>${PROMPTS.length}のお題で、「なんでそれが1位？」が始まります。</p></div></section>`;
}

function localView() {
  return `<div class="play"><h2>だれが遊ぶ？</h2><form class="card stack" data-form="local">
  ${form.names.map((n, i) => `<div class="row" style="flex-wrap:nowrap">${face(i, 40)}<input type="text" id="n${i}" aria-label="${i + 1}人目の名前" data-n="${i}" maxlength="${LIMITS.name}" value="${esc(n)}" placeholder="${i + 1}人目の名前" autocomplete="off">${form.names.length > 2 ? `<button type="button" class="link" data-act="delname" data-v="${i}" aria-label="${i + 1}人目を消す">消す</button>` : ''}</div>`).join('')}
  ${form.names.length < LIMITS.players ? '<button type="button" class="btn small" data-act="addname">人を増やす</button>' : ''}
  <button class="btn go">次へ</button></form>
  <p>並べる番の人にスマホを手渡しながら進めます。全員一致は3人から遊べます。</p></div>`;
}

function lobbyView() {
  const s = view.settings, h = isHost(), n = view.players.length, need = minPlayers(s.mode), link = session && `${location.origin}/?room=${session.code}`;
  const packs = PACKS.filter(p => p.kind === (s.mode === 'unison' ? 'names' : 'words'));
  const cnt = packs.filter(p => s.packs.includes(p.id)).reduce((a, p) => a + p.count, 0), mine = s.mode === 'unison' ? view.custom.names : view.custom.words;
  return `<div class="lobby"><div class="stack">
  ${session ? `<div class="card stack"><div><small>部屋コード</small><p class="code">${esc(session.code)}</p></div><button class="btn main" data-act="invite" data-v="${esc(link)}">招待リンクを送る</button></div>` : ''}
  <div class="card"><h3>参加者 ${n}人</h3><ul class="list">${view.players.map(p => `<li>${who(p.id, 40)}<span class="grow"></span>${p.id === view.host && session ? '<small>部屋主</small>' : ''}${session && !view.online.includes(p.id) ? '<small>接続待ち</small>' : ''}${h && session && p.id !== view.me ? `<button class="link" data-act="kick" data-v="${p.id}">外す</button>` : ''}</li>`).join('')}</ul></div>
  <div class="card stack"><h3>お題を持ち寄る</h3><p>${view.custom.words + view.custom.names ? `いま${view.custom.words + view.custom.names}個のお題が集まっています。中身は出題されるまでのお楽しみ。` : 'いつものメンバーにしか通じないお題を入れられます。'}</p>
    <div class="row"><button class="btn small" data-act="bring">お題を入れる</button>${view.custom.mine.length ? `<button class="btn small" data-act="mine">自分のお題を見る（${view.custom.mine.length}）</button>` : ''}</div></div>
  </div>
  <div class="card stack"><div class="modes">
    <button data-act="set" data-k="mode" data-v='"guess"' aria-pressed="${s.mode === 'guess'}" ${h ? '' : 'disabled'}><b>順位あて</b><small>主役のティア表を当てる</small></button>
    <button data-act="set" data-k="mode" data-v='"unison"' aria-pressed="${s.mode === 'unison'}" ${h ? '' : 'disabled'}><b>全員一致</b><small>参加者の名前を並べて、答えをそろえる</small></button></div>
  ${s.mode === 'guess' ? `<div><p><b>主役の回数</b></p>${seg('laps', s.laps, [[1, 'ひとり1回'], [2, '2回'], [3, '3回']], h)}</div>`
      : `<div><p><b>問題の数</b></p>${seg('questions', s.questions, [[3, '3問'], [5, '5問'], [10, '10問'], [20, '20問']], h)}</div><div><p><b>そろえる範囲</b></p>${seg('range', s.range, [['all', '全員の順位'], ['top3', '3位まで'], ['top1', '1位だけ']], h)}</div>`}
  ${session ? `<div><p><b>制限時間</b></p>${seg('timer', s.timer, [[0, 'なし'], [60, '60秒'], [90, '90秒'], [180, '3分']], h)}</div>` : ''}
  <div><p><b>お題のパック</b> <small>${cnt}問${mine ? `＋持ち寄り${mine}問` : ''}</small></p>${h ? '<div class="row"><button class="link" data-act="packall" data-v="1">全部えらぶ</button><button class="link" data-act="packall" data-v="">全部はずす</button></div>' : ''}<div class="seg">${packs.map(p => `<button data-act="pack" data-v="${p.id}" aria-pressed="${s.packs.includes(p.id)}" ${h ? '' : 'disabled'}>${p.name}</button>`).join('')}</div></div>
  ${mine ? `<div><p><b>持ち寄ったお題</b></p>${seg('customFirst', s.customFirst, [[true, '先に出す'], [false, 'まぜて出す']], h)}</div>` : ''}
  ${h ? `<button class="btn go" data-act="start" ${n < need || !(cnt + mine) ? 'disabled' : ''}>${n < need ? `あと${need - n}人で始められます` : cnt + mine ? 'はじめる' : 'パックを選んでください'}</button>` : `<p>${esc(P(view.host).name)}さんが始めるのを待っています。</p>`}</div></div>`;
}

const label = (i, n) => n > 5 ? i + 1 : TIERS[i];
const wordHtml = (r, i) => (r.prompt.faces ? face(r.prompt.faces[i], 30) : '') + esc(r.prompt.items[i]);
const from = r => r.prompt.by && session ? `${esc(r.prompt.by)}さんのお題` : r.prompt.by ? '持ち寄りのお題' : PACKS.find(p => p.id === r.prompt.pack)?.name ?? '';
const count = () => view.settings.mode === 'guess' ? `${view.no}問目／全${Math.max(view.total, view.no)}問` : `${view.no}問目／全${view.total}問　連続${view.streak}`;

function rankView() {
  const r = view.round, main = r.main === view.me, lead = r.main ? main : (session ? isHost() : !r.done.length);
  if (!session && local.ready !== local.turn) return `<div class="hand">${face(P(local.turn).face, 150)}<h1>${esc(P(local.turn).name)}さんに<br>渡してください</h1><p>${main ? 'あなたが主役。だれにも見せずに並べます。' : 'ほかの人は画面を見ないでください。'}</p><button class="btn go" data-act="ready">受け取った</button></div>`;
  if (arr.key !== r.key + view.me) arr = { key: r.key + view.me, order: r.draft ?? Array(r.slots).fill(null), slot: null };
  const joined = r.members.includes(view.me), full = arr.order.every(x => x !== null);
  const rest = r.prompt.items.map((_, i) => i).filter(i => !arr.order.includes(i));
  const order = r.mine ?? arr.order;
  const role = !r.main ? '<span class="who">みんなと同じ答えをめざして並べる</span>' : main ? `<span class="who">${face(P(view.me).face, 34)}あなたが主役。本音で並べる</span>` : `<span class="who">${face(P(r.main).face, 34)}${esc(P(r.main).name)}さんになりきって予想</span>`;
  return `<div class="play"><div class="meta"><span>${count()}</span>${r.deadline ? '<span class="timer" id="timer"></span>' : ''}<span>${from(r)}</span></div>
  <div class="qbox">${role}<h1>${esc(r.prompt.q)}</h1></div>
  ${joined ? `<div class="board card" style="padding:10px">${order.map((x, i) => `<div class="tier ${!r.mine && arr.slot === i ? 'pick' : ''}" data-slot="${i}"><b ${T(i)}>${label(i, r.slots)}</b>${x === null ? `<button class="in" data-act="slot" data-v="${i}" aria-label="${label(i, r.slots)}の段を選ぶ"></button>` : `<div class="in"><button class="word" data-word="${x}" ${r.mine ? 'disabled' : ''}>${wordHtml(r, x)}</button></div>`}</div>`).join('')}</div>` : '<p class="card">次のお題から参加できます。</p>'}
  ${joined && !r.mine ? `<div class="tray" data-tray>${rest.map(i => `<button class="word" data-word="${i}">${wordHtml(r, i)}</button>`).join('')}${full ? '<p>押すと戻せます。ドラッグで入れかえも。</p>' : ''}</div>
  <button class="btn go" data-act="submit" ${full ? '' : 'disabled'}>これで決定</button>` : ''}
  ${r.mine ? `<div class="row"><p class="grow"><b>決定しました。</b>みんなを待っています。</p><button class="btn small" data-act="undo">並べなおす</button></div>` : ''}
  ${session ? `<div class="crowd">${r.members.map(id => `<span class="who ${r.done.includes(id) ? '' : 'wait'}">${face(P(id).face, 26)}${esc(P(id).name)}${r.done.includes(id) ? '<span class="tick">決定</span>' : ''}</span>`).join('')}</div>` : ''}
  <div class="row">${lead && !r.done.length && r.rerolls ? `<button class="btn small" data-act="reroll">お題を変える（あと${r.rerolls}回）</button>` : ''}${session && isHost() && r.done.length ? '<button class="btn small" data-act="force">待たずに進める</button>' : ''}</div></div>`;
}

// 全員一致の答え合わせ：横に答えた人、縦に順位。いちばん多かった答えに色を付ける
function matrix(r) {
  const n = r.members.length;
  const body = [...Array(r.slots).keys()].map(pos => {
    const row = r.rows.find(x => x.pos === pos), th = s => `<th scope="row" ${T(pos)}><b>${label(pos, r.slots)}</b>${s}</th>`;
    if (!row) return `<tr class="closed">${th('')}${r.members.map(() => '<td>？</td>').join('')}</tr>`;
    const votes = r.members.map(id => row.votes[id]), num = x => votes.filter(v => v === x).length, top = Math.max(...votes.map(num));
    return `<tr class="${row.same ? 'same' : ''} ${pos === r.slots - r.shown ? 'new' : ''}">${th(`<small>${row.same ? '一致' : top > 1 ? `${top}/${n}人` : 'バラバラ'}</small>`)}${votes.map(x => `<td class="${top > 1 && num(x) === top ? 'top' : ''}"><span>${face(r.prompt.faces[x], 34, row.same ? 'wow' : 'smile')}${esc(r.prompt.items[x])}</span></td>`).join('')}</tr>`;
  }).join('');
  return `<div class="scroll card mx" tabindex="0" role="region" aria-label="みんなの答え"><table style="--n:${n}"><thead><tr><th><small>答えた人</small></th>${r.members.map(id => `<th scope="col">${esc(P(id).name)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function revealView() {
  const r = view.round, all = r.shown === r.slots, can = isHost() || r.main === view.me, guessers = r.members.filter(id => id !== r.main);
  const rows = !r.main ? matrix(r) : [...Array(r.slots).keys()].map(pos => {
    const row = r.rows.find(x => x.pos === pos), b = `<b ${T(pos)}>${label(pos, r.slots)}</b>`;
    if (!row) return `<div class="tier big hidden">${b}<div class="in">？</div></div>`;
    const fresh = pos === r.slots - r.shown ? 'new' : '';
    {
      const hit = guessers.filter(id => row.votes[id] === row.answer);
      const tag = hit.length === guessers.length && guessers.length > 1 ? '<span class="tag">全員に読まれた</span>' : hit.length === 1 && guessers.length > 1 ? '<span class="tag">ひとりだけ的中</span>' : '';
      return `<div class="tier big ${fresh}">${b}<div class="in"><span class="word">${wordHtml(r, row.answer)}</span><span class="hits">${tag}${hit.length ? hit.map(id => `<span title="${esc(P(id).name)}">${face(P(id).face, 36, 'wow')}<span style="position:absolute;clip-path:inset(50%)">${esc(P(id).name)}が的中</span></span>`).join('') : '<small>だれも当たらず</small>'}</span></div></div>`;
    }
  }).join('');
  const hits = Object.fromEntries(guessers.map(id => [id, r.rows.filter(x => x.votes[id] === x.answer).length]));
  const perfect = guessers.filter(id => hits[id] === r.slots);
  let end = '';
  if (all && r.main) end = `<div class="card stack"><h2>${perfect.length ? `${perfect.map(id => esc(P(id).name)).join('・')}、全問正解！` : `いちばん読めたのは${(m => guessers.filter(id => hits[id] === m).map(id => esc(P(id).name)).join('・') + `（${m}つ的中）`)(Math.max(...guessers.map(id => hits[id])))}`}</h2>
    <p>「なんで『${esc(r.prompt.items[r.rows.find(x => x.pos === 0).answer])}』が1位？」と、${esc(P(r.main).name)}さんに聞いてみよう。</p>
    <div class="scroll"><table><thead><tr><th></th><th>${face(P(r.main).face, 30)}${esc(P(r.main).name)}</th>${guessers.map(id => `<th>${face(P(id).face, 30, hits[id] ? 'smile' : 'flat')}${esc(P(id).name)}</th>`).join('')}</tr></thead><tbody>${[...r.rows].reverse().map(row => `<tr><th>${label(row.pos, r.slots)}</th><td class="ans">${esc(r.prompt.items[row.answer])}</td>${guessers.map(id => `<td class="${row.votes[id] === row.answer ? 'hit' : ''}">${esc(r.prompt.items[row.votes[id]])}</td>`).join('')}</tr>`).join('')}<tr><th></th><td></td>${guessers.map(id => `<td class="ans">+${hits[id] + (hits[id] === r.slots ? PERFECT_BONUS : 0)}点</td>`).join('')}</tr></tbody></table></div></div>`;
  else if (all) end = `<div class="card stack"><h2>${r.ok ? `全員一致！${view.streak > 1 ? ` ${view.streak}問連続` : ''}` : 'そろわなかった…'}</h2><p>${r.ok ? 'みんなの見ている世界が同じでした。' : `連続記録はここまで。最高は${view.best}問です。どうしてそう思ったか聞いてみよう。`}</p></div>`;
  const last = view.no >= view.total;
  return `<div class="play"><div class="meta"><span>${count()}</span><span>${from(r)}</span></div><div class="qbox">${r.main ? who(r.main, 34) : ''}<h1>${esc(r.prompt.q)}</h1></div>
  <div class="board">${rows}</div>
  ${can ? all ? `<button class="btn go" data-act="next">${last ? '表彰式へ' : '次のお題へ'}</button>` : `<button class="btn go" data-act="reveal">${label(r.slots - 1 - r.shown, r.slots)}${r.slots > 5 ? '位' : 'の段'}をめくる</button>` : `<p>${esc(P(r.main ?? view.host).name)}さんが${all ? '次に進める' : 'めくる'}のを待っています。</p>`}${end}</div>`;
}

function endView() {
  const x = view.result, s = view.settings, rank = [...view.players].sort((a, b) => b.score - a.score);
  return `<div class="play" style="max-width:860px"><div class="qbox"><h1>${s.mode === 'guess' ? '表彰式' : `${x.rounds}問中${x.cleared}問で全員一致`}</h1>${s.mode === 'unison' ? `<p><b>最高連続記録 ${view.best}問</b></p>` : ''}</div>
  ${x.pair ? `<div class="pair"><p>いちばん相性のいいふたり</p><div class="duo">${x.pair.ids.map(id => face(P(id).face, 92, 'wow')).join('')}</div><p class="names">${x.pair.ids.map(id => esc(P(id).name)).join(' と ')}</p><p class="rate">${x.pair.rate}%</p></div>` : ''}
  <div class="awards">${x.awards.map(a => `<div class="card award"><h3>${a.title}</h3><div class="crowd">${a.ids.map(id => who(id, 44)).join('')}</div><p>${a.why}</p></div>`).join('')}</div>
  ${s.mode === 'guess' ? `<div class="card"><h3>的中ポイント</h3><ol class="list">${rank.map(p => `<li><b style="width:2.2em">${rank.findIndex(q => q.score === p.score) + 1}位</b>${who(p.id, 34)}<span class="grow"></span><b>${p.score}点</b></li>`).join('')}</ol></div>` : ''}
  ${x.pairs.length > 1 ? `<div class="card stack"><h3>みんなの相性</h3>${x.pairs.slice(0, 10).map(p => `<div class="bar"><span>${p.ids.map(id => esc(P(id).name)).join('×')}</span><i style="--w:${p.rate}%"></i><span>${p.rate}%</span></div>`).join('')}</div>` : ''}
  ${isHost() ? '<button class="btn go" data-act="lobby">もう一回あそぶ</button>' : `<p>${esc(P(view.host).name)}さんを待っています。</p>`}</div>`;
}

const packLine = p => `${p.prompts.length}問`;
function packsView() {
  const p = myPacks.find(x => x.id === openPack);
  if (!p) return `<div class="play"><h2>自分のお題パック</h2>
    <div class="card stack">${myPacks.length ? `<ul class="list">${myPacks.map(x => `<li><span class="grow"><b>${esc(x.title)}</b><br><small>${packLine(x)}</small></span><button class="btn small" data-act="openpack" data-v="${x.id}">ひらく</button></li>`).join('')}</ul>` : '<p>まだパックがありません。身内ネタのお題を作って、部屋に持ち寄りましょう。</p>'}
    <button class="btn go" data-act="newpack">新しいパックをつくる</button><button class="btn" data-act="import" style="box-shadow:none;background:#f3eef7">パックコードを読みこむ</button></div></div>`;
  return `<div class="play"><button class="link" data-act="openpack" data-v="" style="justify-self:start">パックの一覧へ</button>
  <div class="card stack"><label for="pt">パックの名前</label><input type="text" id="pt" data-title maxlength="24" value="${esc(p.title)}">
  <div class="row"><button class="btn small" data-act="copypack">パックコードをコピー</button>${SINGLE ? '' : `<button class="btn small" data-act="publish">${p.key ? 'ひろばの内容を更新' : 'お題ひろばに公開'}</button>${p.key ? '<button class="btn small" data-act="unpublish">公開をやめる</button>' : ''}`}<button class="btn small" data-act="delpack">パックを消す</button></div></div>
  <div class="card stack"><h3>お題を足す</h3>${promptForm()}</div>
  ${p.prompts.length ? `<div class="card"><h3>${packLine(p)}</h3><ul class="list">${p.prompts.map((x, i) => `<li><span class="grow"><b>${esc(x.q)}</b><br><small>${x.items ? x.items.map(esc).join('、') : '参加者の名前を並べる'}</small></span><button class="link" data-act="delprompt" data-v="${i}">消す</button></li>`).join('')}</ul></div>` : ''}</div>`;
}
const promptForm = () => `<form class="stack" data-form="prompt"><input type="text" name="q" id="pq" aria-label="お題" maxlength="${LIMITS.q}" placeholder="例：部活の思い出で濃い順は？" required>
  <div class="row"><label><input type="radio" name="kind" value="words" checked> 5つのことば</label><label><input type="radio" name="kind" value="names"> 参加者の名前（全員一致用）</label></div>
  <div class="stack" data-items style="gap:8px">${[1, 2, 3, 4, 5].map(i => `<input type="text" name="i" id="pi${i}" aria-label="ことば${i}" maxlength="${LIMITS.item}" placeholder="ことば${i}">`).join('')}</div>
  <button class="btn main">足す</button></form>`;

let plaza = { sort: 'pop', q: '', packs: null };
function plazaView() {
  return `<div class="play"><h2>お題ひろば</h2><form class="row" data-form="plaza" style="flex-wrap:nowrap"><input type="text" id="pzq" name="q" aria-label="さがす" value="${esc(plaza.q)}" placeholder="パックをさがす"><button class="btn main">さがす</button></form>
  <div class="seg">${[['pop', '人気順'], ['new', '新しい順']].map(([v, t]) => `<button data-act="sort" data-v="${v}" aria-pressed="${plaza.sort === v}" style="background:${plaza.sort === v ? '' : '#fff'}">${t}</button>`).join('')}</div>
  <div class="card">${!plaza.packs ? '<p>読みこんでいます…</p>' : plaza.packs.length ? `<ul class="list">${plaza.packs.map(p => `<li><span class="grow"><b>${esc(p.title)}</b><br><small>${esc(p.author)}さん・${p.count}問・${p.plays}回もらわれた</small><br>${esc(p.sample)}</span><button class="btn small" data-act="peek" data-v="${esc(p.id)}">見る</button></li>`).join('')}</ul>` : '<p>まだパックがありません。「お題をつくる」から最初のパックを公開できます。</p>'}</div></div>`;
}
const loadPlaza = guard(async () => { plaza.packs = (await api('packs', { q: plaza.q, sort: plaza.sort })).packs; if (screen === 'plaza') render(); });

let lastScene = '';
function render() {
  const inGame = screen === 'game' && view, r = view?.round;
  $('#top').innerHTML = `<button class="logo" data-act="${inGame ? 'leave' : 'home'}">よみティア</button><button class="link" data-act="mute" aria-pressed="${!muted}">音${muted ? 'なし' : 'あり'}</button>${inGame ? `${isHost() && ['rank', 'reveal'].includes(view.phase) ? '<button class="link" data-act="finish">終わる</button>' : ''}<button class="link" data-act="leave">出る</button>` : screen === 'home' ? '' : '<button class="link" data-act="home">ホーム</button>'}`;
  if (drag) return; // 指でつかんでいる間は描き直さない。離したときに描く
  const focus = document.activeElement?.closest?.('#app [id], #app [data-act], #app [data-word]');
  const sel = focus && (focus.id ? '#' + focus.id : focus.dataset.word ? `#app [data-word="${focus.dataset.word}"]` : `#app [data-act="${focus.dataset.act}"]${focus.dataset.k ? `[data-k="${focus.dataset.k}"]` : ''}${focus.dataset.v ? `[data-v='${focus.dataset.v}']` : ''}`);
  const html = inGame ? { lobby: lobbyView, rank: rankView, reveal: revealView, end: endView }[view.phase]() : { home: homeView, local: localView, packs: packsView, plaza: plazaView }[screen]();
  const left = $('.mx')?.scrollLeft; // 横に送った位置は、めくっても保つ
  $('#app').innerHTML = (offline ? '<p class="off" role="alert">つなぎ直しています…</p>' : '') + html;
  if (left && $('.mx')) $('.mx').scrollLeft = left;
  if (sel) document.querySelector(sel)?.focus({ preventScroll: true });
  const scene = inGame ? view.phase + (r?.key ?? '') + (local?.ready ?? '') : screen + openPack;
  if (scene !== lastScene) { lastScene = scene; scrollTo(0, 0); }
  tick();
  if (inGame && view.phase === 'reveal' && r.shown && heard !== r.key + '/' + r.shown) {
    heard = r.key + '/' + r.shown;
    $('#app .tier.new, #app .mx .new')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    const f = 330 * 2 ** (r.shown / r.slots), row = r.rows.at(-1), good = r.main ? Object.values(row.votes).filter(v => v === row.answer).length > 1 : row.same;
    beep([f], ...(good ? [[f * 1.26, .3], [f * 1.5, .4, .3]] : [[f * .75, .3, .3]]), ...(r.ok ? [[784, .7], [988, .82], [1175, .94, .5]] : []));
  }
  if (inGame && view.phase === 'end' && heard !== 'end') { heard = 'end'; beep([523], [659, .13], [784, .26], [1047, .4, .7]); }
}
function tick() {
  const el = $('#timer'), d = view?.round?.deadline; if (!el || !d) return;
  const left = Math.max(0, Math.ceil((d - Date.now() - clock) / 1000));
  el.textContent = `のこり${left}秒`; el.classList.toggle('hot', left <= 10);
}
setInterval(tick, 500);

// ───────── ダイアログ
const dlg = $('#dlg');
function open(html) { dlg.innerHTML = `<div class="stack">${html}</div>`; if (!dlg.open) dlg.showModal(); }
const closeBtn = '<button class="btn" data-act="close">とじる</button>';
let onYes;
function ask(title, body, yes, fn) { onYes = fn; open(`<h2 id="dlg-title">${title}</h2><p>${body}</p><div class="row"><button class="btn go grow" data-act="yes">${yes}</button><button class="btn grow" data-act="close">やめる</button></div>`); }
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { open(`<h2 id="dlg-title">コピーしてください</h2><textarea rows="5" readonly aria-label="コピーする文字">${esc(text)}</textarea>${closeBtn}`); dlg.querySelector('textarea').select(); }
}
const savePacks = () => store.set('packs', myPacks);
const uid = () => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
const encode = p => 'YT1.' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify([p.title, p.prompts.map(x => x.items ? [x.q, ...x.items] : [x.q])])))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function decode(code) {
  try {
    const raw = atob(code.trim().replace(/^YT1\./, '').replace(/-/g, '+').replace(/_/g, '/'));
    const [title, list] = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt())));
    return { title: clean(title, 24) || 'もらったパック', prompts: list.slice(0, LIMITS.custom).map(([q, ...items]) => checkPrompt(items.length ? { q, items } : { q, kind: 'names' })) };
  } catch { throw new GameError('このコードは読みこめません'); }
}
const addPack = p => { myPacks.push({ id: uid().slice(0, 8), ...p }); savePacks(); };

const rules = () => open(`<h2 id="dlg-title">遊びかた</h2><h3>順位あて（2人から）</h3><ol class="how-list"><li>お題が出たら、主役が5つのことばをこっそりSからDに並べます。</li><li>ほかの人は主役になりきって、その並びを予想します。</li><li>下の段から1つずつめくって答え合わせ。1段当てると1点、全問正解はさらに${PERFECT_BONUS}点です。</li><li>全員が主役をしたら、表彰と相性の発表です。</li></ol><h3>全員一致（3人から）</h3><ol class="how-list"><li>「ゾンビに最初にかまれそうな順は？」のようなお題で、参加者の名前を並べます。</li><li>全員が同じ答えなら成功。何問続けてそろうかに挑戦します。むずかしいときは「1位だけ」にできます。</li></ol><h3>並べかた</h3><p>ことばを押すと上の空いた段から入ります。先に段を押すと、その段に入ります。ドラッグでも動かせます。</p>${closeBtn}`);

// ───────── 並べる
function place(word, slot) {
  const o = arr.order, was = o.indexOf(word);
  if (slot === null) { if (was >= 0) o[was] = null; }
  else { const old = o[slot]; if (was >= 0) o[was] = old; o[slot] = word; }
  arr.slot = null; beep([slot === null ? 300 : 440 + 60 * (arr.order.length - slot), 0, .08]);
  render();
  if (session) send({ type: 'draft', key: view.round.key, order: o });
}
function tapWord(w) {
  if (arr.order.includes(w)) return place(w, null);
  const s = arr.slot ?? arr.order.indexOf(null);
  if (s >= 0) place(w, s);
}
let drag = null, skipClick = 0;
const slotAt = (x, y) => document.elementFromPoint(x, y)?.closest('[data-slot],[data-tray]');
function dropDrag(e, cancel) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null;
  if (!d.ghost) return;
  d.ghost.remove(); skipClick = Date.now();
  const t = cancel ? null : slotAt(e.clientX, e.clientY);
  // つかんでいる間にお題が変わった・締め切られたら置かない
  if (t && view?.phase === 'rank' && !view.round.mine && arr.key === view.round.key + view.me && d.key === arr.key) place(d.word, t.dataset.slot !== undefined ? +t.dataset.slot : null);
  else render();
}
document.addEventListener('pointerdown', e => {
  const w = e.target.closest('#app [data-word]');
  if (w && !w.disabled && !drag && e.button === 0) drag = { id: e.pointerId, el: w, word: +w.dataset.word, x: e.clientX, y: e.clientY, key: arr.key };
});
document.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    drag.ghost = drag.el.cloneNode(true); drag.ghost.classList.add('ghost'); drag.ghost.removeAttribute('data-word'); document.body.append(drag.ghost); drag.el.classList.add('drag');
  }
  drag.ghost.style.left = e.clientX + 'px'; drag.ghost.style.top = e.clientY + 'px';
  const t = slotAt(e.clientX, e.clientY);
  document.querySelectorAll('.tier.over').forEach(x => x !== t && x.classList.remove('over'));
  if (t?.dataset.slot !== undefined) t.classList.add('over');
});
document.addEventListener('pointerup', e => dropDrag(e)); document.addEventListener('pointercancel', e => dropDrag(e, true));

// ───────── 操作
const go = s => { screen = s; openPack = null; if (s === 'plaza') { plaza.packs = null; loadPlaza(); } render(); };
const pack = () => myPacks.find(x => x.id === openPack);
const actions = {
  home: () => go('home'), go: v => go(v), rules, close: () => dlg.close(), yes: () => { dlg.close(); onYes(); },
  mute: () => { muted = !muted; store.set('muted', muted); render(); if (!muted) beep([660]); },
  create: async () => { store.set('name', form.name); connect(await api('create', { name: form.name })); },
  addname: () => { form.names.push(''); render(); $('#n' + (form.names.length - 1)).focus(); },
  delname: v => { form.names.splice(+v, 1); render(); },
  invite: async v => { const text = `よみティアで遊ぼう！部屋コード ${session.code}`; if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { return await navigator.share({ title: 'よみティア', text, url: v }); } catch (e) { if (e.name === 'AbortError') return; } } copy(v, '招待リンクをコピーしました'); },
  kick: v => ask(`${esc(P(v).name)}さんを外しますか？`, '部屋コードがあれば、また入れます。', '外す', () => send({ type: 'kick', id: v })),
  set: (v, el) => send({ type: 'settings', settings: { [el.dataset.k]: JSON.parse(v) } }),
  pack: v => { const p = view.settings.packs; send({ type: 'settings', settings: { packs: p.includes(v) ? p.filter(x => x !== v) : [...p, v] } }); },
  packall: v => { // いまの遊びのパックだけをまとめて切りかえる
    const kind = view.settings.mode === 'unison' ? 'names' : 'words', ids = PACKS.filter(p => p.kind === kind).map(p => p.id);
    return send({ type: 'settings', settings: { packs: [...view.settings.packs.filter(x => !ids.includes(x)), ...(v ? ids : [])] } });
  },
  start: () => send({ type: 'start' }), ready: () => { local.ready = local.turn; render(); },
  slot: v => { if (view.round.mine) return; arr.slot = arr.slot === +v ? null : +v; render(); },
  submit: () => { const a = { type: 'submit', key: view.round.key, order: arr.order }; beep([520], [780, .1]); return send(a); },
  undo: async () => { arr.key = null; await send({ type: 'undo' }); },
  reroll: () => send({ type: 'reroll' }, session || view.round.main ? undefined : view.host),
  force: () => ask('待たずに進めますか？', 'まだの人は、並べかけのまま決定します。', '進める', () => send({ type: 'force' })),
  reveal: () => send({ type: 'reveal', shown: view.round.shown }), next: () => send({ type: 'next' }), lobby: () => { heard = ''; return send({ type: 'lobby' }); },
  finish: () => ask('ここで終わりますか？', 'いままでの答え合わせで表彰します。', '終わる', () => send({ type: 'finish' }, view.host)),
  leave: () => ask('部屋から出ますか？', session ? 'ほかの人はそのまま続けられます。' : 'いまのゲームは消えます。', '出る', async () => { if (session) { const s = session; quit(); await queue; await api('act', { code: s.code, token: s.token, action: { type: 'leave' } }).catch(() => {}); } else quit(); }),
  bring: () => open(`<h2 id="dlg-title">お題を入れる</h2>${myPacks.some(p => p.prompts.length) ? `<ul class="list">${myPacks.filter(p => p.prompts.length).map(p => `<li><span class="grow"><b>${esc(p.title)}</b> <small>${packLine(p)}</small></span><button class="btn small" data-act="bringpack" data-v="${p.id}">全部入れる</button></li>`).join('')}</ul>` : ''}<h3>その場でつくる</h3>${promptForm()}${closeBtn}`),
  bringpack: async v => { await send({ type: 'addCustom', prompts: myPacks.find(p => p.id === v).prompts }); dlg.close(); },
  mine: () => open(`<h2 id="dlg-title">自分のお題</h2><ul class="list">${view.custom.mine.map(c => `<li><span class="grow">${esc(c.q)}</span><button class="link" data-act="unbring" data-v="${esc(c.id)}">取り下げる</button></li>`).join('')}</ul>${closeBtn}`),
  unbring: v => { dlg.close(); return send({ type: 'removeCustom', id: v }); },
  openpack: v => { openPack = v || null; render(); },
  newpack: () => { addPack({ title: '新しいパック', prompts: [] }); openPack = myPacks.at(-1).id; render(); $('#pt').select(); },
  delpack: () => ask('このパックを消しますか？', 'もとに戻せません。' + (pack().key ? 'ひろばの公開もやめます。' : ''), '消す', guard(async () => { const p = pack(); if (p.key) await api('unpublish', { key: p.key }); myPacks = myPacks.filter(x => x !== p); openPack = null; savePacks(); render(); })),
  delprompt: v => { pack().prompts.splice(+v, 1); savePacks(); render(); },
  copypack: () => { if (!pack().prompts.length) throw new GameError('先にお題を足してください'); return copy(encode(pack()), 'パックコードをコピーしました'); },
  import: () => open(`<h2 id="dlg-title">パックコードを読みこむ</h2><form class="stack" data-form="import"><textarea name="code" id="ic" rows="4" aria-label="パックコード" placeholder="YT1. から始まる文字"></textarea><button class="btn go">読みこむ</button></form>${closeBtn}`),
  publish: () => ask('お題ひろばに公開しますか？', 'パックの名前・中身と、あなたの名前（' + esc(form.name || 'ななし') + '）をだれでも見られます。実在の人の名前や個人情報が入っていないか確かめてください。', '公開する', guard(async () => { const p = pack(), key = p.key ?? uid(); await api('publish', { title: p.title, author: form.name, prompts: p.prompts, key }); p.key = key; savePacks(); render(); toast('公開しました'); })),
  unpublish: async () => { const p = pack(); await api('unpublish', { key: p.key }); delete p.key; savePacks(); render(); toast('公開をやめました'); },
  sort: v => { plaza.sort = v; render(); return loadPlaza(); },
  peek: async v => { const p = await api('pack', { id: v }); open(`<h2 id="dlg-title">${esc(p.title)}</h2><ul class="list">${p.prompts.map(x => `<li><span><b>${esc(x.q)}</b><br><small>${x.items ? x.items.map(esc).join('、') : '参加者の名前を並べる'}</small></span></li>`).join('')}</ul><div class="row"><button class="btn go grow" data-act="take" data-v="${esc(v)}">自分のパックに入れる</button>${closeBtn}</div><button class="link" data-act="report" data-v="${esc(v)}">問題のある内容を報告する</button>`); },
  take: async v => { const p = await api('pack', { id: v, take: true }); addPack({ title: p.title, prompts: p.prompts }); dlg.close(); toast('自分のパックに入れました'); },
  report: async v => { await api('report', { id: v }); dlg.close(); toast('報告しました'); },
};
document.addEventListener('click', guard(async e => {
  if (Date.now() - skipClick < 80) return;
  const w = e.target.closest('#app [data-word]');
  if (w) return w.disabled ? null : tapWord(+w.dataset.word);
  const b = e.target.closest('[data-act]');
  if (b) await actions[b.dataset.act](b.dataset.v, b);
}));
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f) { form[t.dataset.f] = t.value; if (t.dataset.f === 'name') store.set('name', t.value); }
  if (t.dataset.n) { form.names[+t.dataset.n] = t.value; store.set('names', form.names); }
  if (t.dataset.title !== undefined) { pack().title = t.value; savePacks(); }
  if (t.name === 'kind') t.form.querySelector('[data-items]').hidden = t.value === 'names';
});
const forms = {
  join: async () => { store.set('name', form.name); connect(await api('join', { name: form.name, code: form.code.trim() })); },
  local: () => {
    const g = createGame(), names = form.names.map(n => clean(n, LIMITS.name)).filter(Boolean);
    if (names.length < 2) throw new GameError('2人以上の名前を入れてください');
    names.forEach((n, i) => addPlayer(g, 'p' + i, n));
    local = { game: g, ready: null }; syncLocal();
  },
  prompt: async (f, el) => {
    const p = checkPrompt({ q: f.get('q'), kind: f.get('kind'), items: f.getAll('i') });
    if (screen === 'packs') {
      if (pack().prompts.length >= LIMITS.custom) throw new GameError(`1つのパックは${LIMITS.custom}問までです`);
      pack().prompts.push(p); savePacks(); render(); $('#pq').focus();
    } else { await send({ type: 'addCustom', prompts: [p] }); el.reset(); el.querySelector('[data-items]').hidden = false; el.q.focus(); }
    toast('お題を足しました');
  },
  import: f => { addPack(decode(String(f.get('code')))); dlg.close(); render(); toast('読みこみました'); },
  plaza: f => { plaza.q = f.get('q'); return loadPlaza(); },
};
document.addEventListener('submit', guard(async e => { e.preventDefault(); await forms[e.target.dataset.form](new FormData(e.target), e.target); }));

// ───────── 続きから
const saved = store.get('session'), savedLocal = store.get('local');
if (!SINGLE && saved && (!form.code || form.code === saved.code)) connect(saved);
else if (savedLocal?.game && !form.code) { local = { game: savedLocal.game, ready: null }; try { syncLocal(); } catch { quit(); } }
render();
