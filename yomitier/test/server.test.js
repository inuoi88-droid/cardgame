import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';

const dataDir = mkdtempSync(path.join(tmpdir(), 'yomi-'));
const start = async () => { const s = await createServer({ dataDir }); await new Promise(r => s.listen(0, r)); return { s, url: 'http://127.0.0.1:' + s.address().port }; };
const stop = s => { s.closeAllConnections(); return new Promise(r => s.close(r)); };
const caller = url => async (name, body) => { const r = await fetch(url + '/api/' + name, { method: 'POST', body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

test('部屋：作る・入る・始める・相手の並びは届かない', async () => {
  const { s, url } = await start(), post = caller(url);
  const a = await post('create', { name: 'あき' }), b = await post('join', { code: a.code.toLowerCase(), name: 'ばん' });
  assert.equal((await post('join', { code: a.code, name: 'ばん' })).status, 400);
  assert.equal((await post('join', { code: 'ZZZZZ', name: 'x' })).status, 400);
  assert.equal((await post('act', { code: a.code, token: b.id, action: { type: 'start' } })).status, 404); // 公開の ID では操作できない
  assert.equal((await post('act', { code: a.code, token: b.token, action: { type: 'start' } })).status, 400);
  assert.equal((await post('act', { code: a.code, token: a.token, action: { type: 'start' } })).status, 200);
  const ac = new AbortController(), res = await fetch(`${url}/api/events?code=${a.code}&token=${b.token}`, { signal: ac.signal });
  const rd = res.body.getReader(), next = async () => { let t = ''; while (!t.endsWith('\n\n')) t += new TextDecoder().decode((await rd.read()).value); return JSON.parse(t.trim().split('\n\n').at(-1).slice(6)); };
  let v = await next(); assert.equal(v.phase, 'rank'); assert.ok(!JSON.stringify(v).includes(a.token));
  await post('act', { code: a.code, token: a.token, action: { type: 'submit', key: v.round.key, order: [4, 2, 0, 1, 3] } });
  v = await next(); assert.deepEqual(v.round.done, [a.id]); assert.ok(!JSON.stringify(v).includes('4,2,0,1,3'));
  ac.abort(); await stop(s);
});

test('ひろば：公開・検索・更新・報告で隠れる・再起動しても残る', async () => {
  let { s, url } = await start(), post = caller(url);
  const prompts = [1, 2, 3].map(i => ({ q: `身内のお題${i}`, items: ['あ', 'い', 'う', 'え', 'お'] })), key = 'k'.repeat(30);
  assert.equal((await post('publish', { title: '少ない', prompts: prompts.slice(1), key })).status, 400);
  assert.equal((await post('publish', { title: 'テスト部', author: 'あき', prompts, key })).status, 200);
  await post('publish', { title: 'テスト部2', author: 'あき', prompts, key });
  let l = (await post('packs', { q: 'テスト' })).packs; assert.equal(l.length, 1); assert.equal(l[0].title, 'テスト部2'); assert.equal(l[0].owner, undefined);
  assert.equal((await post('pack', { id: l[0].id, take: true })).prompts.length, 3);
  await post('report', { id: l[0].id }); await post('report', { id: l[0].id }); // 同じ人の報告は1回
  assert.equal((await post('packs', {})).packs.length, 1);
  await new Promise(r => setTimeout(r, 100)); await stop(s);
  ({ s, url } = await start()); post = caller(url);
  l = (await post('packs', {})).packs; assert.equal(l.length, 1); assert.equal(l[0].plays, 1);
  await post('unpublish', { key: 'x'.repeat(30) }); assert.equal((await post('packs', {})).packs.length, 1);
  await post('unpublish', { key }); assert.equal((await post('packs', {})).packs.length, 0);
  await stop(s);
});

test('サーバーのファイルは見えない', async () => {
  const { s, url } = await start();
  for (const p of ['/server.js', '/../server.js', '/package.json', '/api/constructor']) assert.equal((await fetch(url + p)).status, 404);
  assert.equal((await fetch(url + '/')).status, 200); await stop(s);
});
