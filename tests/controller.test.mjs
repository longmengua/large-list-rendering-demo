import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { DemoController, defaults } from '../packages/shared/src/controller.ts';

// 用假 viewport 與非同步 committed 回報測排程；不代表真實瀏覽器的 DOM 或 FPS 表現。
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 2);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

function setup(t) {
  const c = new DemoController();
  const viewport = {
    scrollTop: 0,
    clientHeight: 448,
    scrollHeight: 1000,
    querySelectorAll: () => ({ length: c.getSnapshot().rendered }),
  };
  const unsubscribe = c.subscribe(() =>
    queueMicrotask(() => c.committed(c.getSnapshot().version)),
  );
  c.attach(viewport);
  t.after(() => {
    unsubscribe();
    c.dispose();
  });
  return { c, viewport };
}

// 輪詢可觀察的完成狀態，避免假設某個固定毫秒數一定能完成全部批次。
async function until(fn) {
  for (let i = 0; i < 200; i++) {
    if (fn()) return;
    await sleep(5);
  }
  throw Error('Timed out');
}
test('direct, batch and adaptive render exactly all rows with contiguous IDs', async (t) => {
  const { c } = setup(t);
  for (const mode of ['direct', 'batch', 'adaptive']) {
    c.start({ ...defaults, total: 1300, mode, batch: 200 });
    await until(() => c.getSnapshot().status === 'done');
    const s = c.getSnapshot();
    assert.equal(s.rendered, 1300);
    assert.deepEqual(
      s.blocks.flatMap((b) => b.rows.map((r) => r.id)),
      Array.from({ length: 1300 }, (_, i) => i + 1),
    );
    assert.ok(s.metrics.complete >= s.metrics.first);
  }
});
test('pause, resume, cancellation, stale run protection and reset', async (t) => {
  const { c } = setup(t);
  c.start({ ...defaults, total: 3000, mode: 'batch', batch: 100 });
  await until(() => c.getSnapshot().rendered > 0);
  c.pause();
  await sleep(20);
  const n = c.getSnapshot().rendered;
  await sleep(20);
  assert.equal(c.getSnapshot().rendered, n);
  c.resume();
  await until(() => c.getSnapshot().rendered > n);
  c.cancel();
  const m = c.getSnapshot().rendered;
  await sleep(20);
  assert.equal(c.getSnapshot().rendered, m);
  c.reset();
  assert.equal(c.getSnapshot().rendered, 0);
  c.start({ ...defaults, total: 1000, mode: 'batch', batch: 1 });
  c.start({ ...defaults, total: 10, mode: 'direct' });
  await until(() => c.getSnapshot().status === 'done');
  assert.equal(c.getSnapshot().rendered, 10);
});
test('virtual 10M has bounded rows and jump reaches last ID', async (t) => {
  const { c } = setup(t);
  c.start({ ...defaults, total: 10_000_000, mode: 'virtual' });
  await until(() => c.getSnapshot().status === 'ready');
  assert.ok(c.getSnapshot().rendered < 40);
  c.jump(10_000_000);
  await until(() => c.getSnapshot().end === 10_000_000);
  assert.ok(c.getSnapshot().rendered < 40);
  assert.equal(c.getSnapshot().metrics.complete, null);
});
test('infinite loads only on demand and guard blocks dangerous direct test', async (t) => {
  const { c } = setup(t);
  c.start({ ...defaults, total: 1000, mode: 'infinite', batch: 300 });
  await until(() => c.getSnapshot().status === 'ready');
  assert.equal(c.getSnapshot().rendered, 300);
  c.loadMore();
  await until(
    () => c.getSnapshot().rendered === 600 && c.getSnapshot().status === 'ready',
  );
  c.start({ ...defaults, mode: 'direct' });
  assert.equal(c.getSnapshot().status, 'error');
});
