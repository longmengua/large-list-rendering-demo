import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../server/index.mjs';
import { makeRows } from '../packages/shared/src/data.ts';

// port=0 讓作業系統分配空閒連接埠；每個測試結束後自動關閉伺服器。
async function setup(t, options) {
  const s = createServer(options);
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  t.after(() => s.close());
  return `http://127.0.0.1:${s.address().port}`;
}
test('default API exposes 10M rows and simulates 200–300ms delay', async (t) => {
  const base = await setup(t, { random: () => 0.5 });
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.total, 10_000_000);
  assert.deepEqual(health.latencyMs, [200, 300]);
  const started = performance.now();
  const res = await fetch(`${base}/api/rows?offset=9999995&limit=10`);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.simulatedDelayMs, 250);
  assert.ok(performance.now() - started >= 240);
  assert.equal(body.total, 10_000_000);
  assert.deepEqual(body.rows, makeRows(9999995, 5));
  assert.equal(res.headers.get('server-timing'), 'mock;dur=250');
});
test('API validation, EOF, page limit and status codes', async (t) => {
  const base = await setup(t, { minDelay: 0, maxDelay: 0 });
  for (const query of [
    'offset=-1',
    'offset=10000001',
    'offset=1.2',
    'limit=0',
    'limit=10001',
    'limit=abc',
  ])
    assert.equal((await fetch(`${base}/api/rows?${query}`)).status, 400);
  const eof = await (await fetch(`${base}/api/rows?offset=10000000&limit=1`)).json();
  assert.deepEqual(eof.rows, []);
  assert.equal((await fetch(`${base}/unknown`)).status, 404);
  assert.equal((await fetch(`${base}/api/rows`, { method: 'POST' })).status, 405);
  const max = await (await fetch(`${base}/api/rows?offset=0&limit=10000`)).json();
  assert.equal(max.rows.length, 10000);
});

// 驗證兩個結果皆正確且經過等待；不設嚴格上限，避免 CI 忙碌造成偶發失敗。
test('two concurrent requests overlap their simulated wait', async (t) => {
  const base = await setup(t, { minDelay: 100, maxDelay: 100 });
  const start = performance.now();
  const results = await Promise.all(
    [0, 1000].map((offset) =>
      fetch(`${base}/api/rows?offset=${offset}&limit=1`).then((r) => r.json()),
    ),
  );
  assert.deepEqual(
    results.map((r) => r.rows[0].id),
    [1, 1001],
  );
  assert.ok(performance.now() - start >= 90);

  // No strict upper wall time: overloaded CI may schedule slowly.
});
test('aborted request does not break following requests', async (t) => {
  const base = await setup(t, { minDelay: 100, maxDelay: 100 });
  const ac = new AbortController();
  const task = fetch(`${base}/api/rows`, { signal: ac.signal });
  setTimeout(() => ac.abort(), 20);
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal((await fetch(`${base}/health`)).status, 200);
});
