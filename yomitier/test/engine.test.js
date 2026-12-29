import test from 'node:test';
import assert from 'node:assert/strict';
import { PROMPTS, PACKS } from '../public/prompts.js';
import * as E from '../public/engine.js';

const ctx = (seed = 1) => ({ rand: () => (seed = (seed * 16807) % 2147483647) / 2147483647, now: () => 1000 });
const game = (n, settings = {}, c = ctx()) => {
  const s = E.createGame();
  for (let i = 0; i < n; i++) E.addPlayer(s, 'p' + i, '名前' + i);
  E.act(s, 'p0', { type: 'settings', settings }, c);
  return s;
};
const submit = (s, id, order, c) => E.act(s, id, { type: 'submit', key: s.round.key, order }, c);
const showAll = (s, c) => { while (s.round.shown < s.round.slots) E.act(s, s.host, { type: 'reveal', shown: s.round.shown }, c); };

test('お題は600以上・重複なし・ことばは5つ以上', () => {
  assert.ok(PROMPTS.length >= 600, String(PROMPTS.length));
  assert.equal(new Set(PROMPTS.map(p => p.id)).size, PROMPTS.length);
  const seen = new Set();
  for (const p of PROMPTS) {
    const k = p.q + (p.items ?? '');
    assert.ok(!seen.has(k), k); seen.add(k);
    assert.ok([...p.q].length <= E.LIMITS.q, p.q);
    if (p.kind === 'words') {
      assert.ok(p.items.length >= 5, p.q + p.items);
      assert.equal(new Set(p.items).size, p.items.length, p.items.join());
      p.items.forEach(i => assert.ok(i && [...i].length <= E.LIMITS.item, i));
    }
  }
  assert.ok(PACKS.every(p => p.count > 0));
});

test('主役の並びは、めくった段しか見えない', () => {
  const c = ctx(), s = game(3, {}, c);
  E.act(s, 'p0', { type: 'start' }, c);
  E.act(s, 'p0', { type: 'draft', key: s.round.key, order: [4, 3, null, null, null] }, c);
  submit(s, 'p0', [4, 3, 2, 1, 0], c);
  const v = E.viewFor(s, 'p1');
  assert.equal(v.round.mine, null); assert.equal(v.round.draft, null); assert.deepEqual(v.round.rows, []);
  assert.ok(!JSON.stringify(v).includes('[4,3'));
  submit(s, 'p1', [4, 3, 2, 0, 1], c); submit(s, 'p2', [4, 3, 2, 1, 0], c);
  assert.equal(s.phase, 'reveal');
  assert.throws(() => E.act(s, 'p1', { type: 'reveal', shown: 0 }, c), E.GameError);
  E.act(s, 'p0', { type: 'reveal', shown: 0 }, c);
  E.act(s, 'p0', { type: 'reveal', shown: 0 }, c); // 二度押しは無視
  const rows = E.viewFor(s, 'p1').round.rows;
  assert.equal(rows.length, 1); assert.equal(rows[0].pos, 4); assert.equal(rows[0].answer, 0);
  showAll(s, c);
  assert.equal(s.players[1].score, 3); assert.equal(s.players[2].score, 5 + E.PERFECT_BONUS); assert.equal(s.players[0].score, 0);
});

test('全員が主役を1回ずつやって、表彰と相性が出る', () => {
  const c = ctx(5), s = game(3, {}, c); let n = 0; const mains = [];
  E.act(s, 'p0', { type: 'start' }, c);
  while (s.phase !== 'end' && n++ < 20) {
    mains.push(s.round.main);
    // p0 と p1 はいつも同じ、p2 はいつも逆
    submit(s, 'p0', [0, 1, 2, 3, 4], c); submit(s, 'p1', [0, 1, 2, 3, 4], c); submit(s, 'p2', [4, 3, 2, 1, 0], c);
    showAll(s, c); E.act(s, 'p0', { type: 'next' }, c);
  }
  assert.deepEqual(mains, ['p0', 'p1', 'p2']);
  const { result } = E.viewFor(s, 'p0');
  assert.deepEqual([...result.pair.ids].sort(), ['p0', 'p1']); assert.equal(result.pair.rate, 100);
  const a = t => result.awards.find(x => x.title === t);
  assert.deepEqual(a('ミステリアス賞').ids, ['p2']); assert.deepEqual(a('名探偵賞').ids, ['p0', 'p1']);
  E.act(s, 'p0', { type: 'lobby' }, c); assert.equal(s.phase, 'lobby'); assert.equal(s.players[0].score, 0);
});

test('全員一致：そろうと連続記録が伸び、外れると0に戻る', () => {
  const c = ctx(3), s = game(4, { mode: 'unison', questions: 3 }, c);
  E.act(s, 'p0', { type: 'start' }, c);
  assert.equal(s.round.slots, 4);
  assert.deepEqual([...s.round.prompt.items].sort(), s.players.map(p => p.name).sort());
  const play = orders => { orders.forEach((o, i) => submit(s, 'p' + i, o, c)); showAll(s, c); };
  const o = [0, 1, 2, 3], x = [1, 0, 2, 3];
  play([o, o, o, o]); assert.equal(s.streak, 1); E.act(s, 'p0', { type: 'next' }, c);
  play([o, o, o, o]); assert.equal(s.streak, 2); E.act(s, 'p0', { type: 'next' }, c);
  play([o, o, x, o]); assert.equal(s.streak, 0); assert.equal(s.best, 2); E.act(s, 'p0', { type: 'next' }, c);
  assert.equal(s.phase, 'end');
  assert.deepEqual(E.results(s).awards.find(a => a.title === 'わが道賞').ids, ['p2']);
});

test('全員一致は3人から・1位だけの設定', () => {
  const c = ctx(), two = game(2, { mode: 'unison' }, c);
  assert.throws(() => E.act(two, 'p0', { type: 'start' }, c), /3人/);
  const s = game(3, { mode: 'unison', range: 'top1' }, c);
  E.act(s, 'p0', { type: 'start' }, c);
  ['p0', 'p1', 'p2'].forEach(p => submit(s, p, [2], c)); showAll(s, c);
  assert.equal(s.streak, 1);
});

test('不正な並びは断る', () => {
  const c = ctx(), s = game(2, {}, c); E.act(s, 'p0', { type: 'start' }, c);
  for (const o of [[0, 1, 2, 3], [0, 0, 1, 2, 3], [0, 1, 2, 3, 9], [0, 1, 2, 3, null], ['0', 1, 2, 3, 4], null])
    assert.throws(() => submit(s, 'p1', o, c), E.GameError);
  assert.throws(() => E.act(s, 'p1', { type: 'force' }, c), /部屋主/);
});

test('待たずに進めると、並べかけを生かして残りを埋める', () => {
  const c = ctx(), s = game(2, {}, c); E.act(s, 'p0', { type: 'start' }, c);
  E.act(s, 'p1', { type: 'draft', key: s.round.key, order: [3, null, null, null, 0] }, c);
  E.act(s, 'p0', { type: 'force' }, c);
  assert.equal(s.phase, 'reveal'); assert.deepEqual(s.round.orders.p1, [3, 1, 2, 4, 0]);
});

test('持ち寄ったお題が先に出る', () => {
  const c = ctx(), s = game(2, {}, c);
  E.act(s, 'p1', { type: 'addCustom', prompts: [{ q: '部長の口ぐせっぽい順は？', items: ['あ', 'い', 'う', 'え', 'お'] }] }, c);
  assert.throws(() => E.act(s, 'p1', { type: 'addCustom', prompts: [{ q: 'だめな例', items: ['あ'] }] }, c), /5つ/);
  assert.equal(E.viewFor(s, 'p0').custom.mine.length, 0);
  E.act(s, 'p0', { type: 'start' }, c);
  assert.equal(s.round.prompt.q, '部長の口ぐせっぽい順は？'); assert.equal(s.round.prompt.by, '名前1');
});

test('途中で抜けても止まらない', () => {
  const c = ctx(), s = game(4, {}, c); E.act(s, 'p0', { type: 'start' }, c);
  submit(s, 'p1', [0, 1, 2, 3, 4], c); submit(s, 'p2', [0, 1, 2, 3, 4], c); submit(s, 'p0', [0, 1, 2, 3, 4], c);
  E.removePlayer(s, 'p3', c); assert.equal(s.phase, 'reveal');
  showAll(s, c); E.act(s, 'p0', { type: 'next' }, c); assert.equal(s.round.main, 'p1');
  E.removePlayer(s, 'p1', c); assert.equal(s.round.main, 'p2'); assert.equal(s.no, 2);
  E.removePlayer(s, 'p0', c); assert.equal(s.phase, 'end'); assert.equal(s.host, 'p2');
});

test('お題を変えるのは主役だけ・3回まで', () => {
  const c = ctx(), s = game(3, {}, c); E.act(s, 'p0', { type: 'start' }, c);
  assert.throws(() => E.act(s, 'p1', { type: 'reroll' }, c), /主役/);
  const k = s.round.key;
  for (let i = 0; i < 3; i++) E.act(s, 'p0', { type: 'reroll' }, c);
  assert.throws(() => E.act(s, 'p0', { type: 'reroll' }, c), /3回/);
  assert.throws(() => E.act(s, 'p1', { type: 'submit', key: k, order: [0, 1, 2, 3, 4] }, c), /お題が変わりました/);
});

test('近さは同じなら1、真逆なら小さい', () => {
  assert.equal(E.closeness([0, 1, 2, 3, 4], [0, 1, 2, 3, 4]), 1);
  assert.ok(E.closeness([0, 1, 2, 3, 4], [4, 3, 2, 1, 0]) < 0.15);
  assert.equal(E.closeness([0], [1]), 0);
});
