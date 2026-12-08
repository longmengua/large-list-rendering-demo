import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRows,
  makeRow,
  TOTAL_ROWS,
  ROW_HEIGHT,
} from '../packages/shared/src/data.ts';
import {
  virtualWindow,
  geometry,
  scrollForIndex,
  MAX_SCROLL_HEIGHT,
} from '../packages/shared/src/virtual.ts';
import { DataSource } from '../packages/shared/src/source.ts';
import { createServer } from '../server/index.mjs';
import { once } from 'node:events';

// 基礎資料與座標測試：直接驗證資料內容及邊界，不依賴畫面快照。
test('deterministic O(1) data and 10M boundary', () => {
  assert.deepEqual(makeRows(100, 2), [makeRow(100), makeRow(101)]);
  assert.equal(makeRow(TOTAL_ROWS - 1).id, 10_000_000);
  assert.equal(makeRows(0, 0).length, 0);
});
test('virtual window covers first, middle, last rows at 1M and 10M', () => {
  for (const total of [10, 10_000, 1_000_000, 10_000_000]) {
    const h = 448,
      g = geometry(total, h);
    assert.ok(g.physicalHeight <= MAX_SCROLL_HEIGHT);
    const first = virtualWindow(total, h, 0);
    assert.equal(first.start, 0);
    const last = virtualWindow(total, h, g.physicalRange);
    assert.equal(last.end, total);
    assert.ok(last.end - last.start <= Math.ceil(h / ROW_HEIGHT) + 17);
    const target = Math.floor(total / 2),
      position = scrollForIndex(total, h, target);
    const mid = virtualWindow(total, h, position);
    assert.ok(mid.start <= target && mid.end > target);
    assert.ok(
      Math.abs(last.translate + (last.end - last.start) * ROW_HEIGHT - g.physicalHeight) <
        0.01 || g.logicalRange === 0,
    );
  }
});
test('virtual uncompressed scroll mapping uses exact row height', () => {
  const w = virtualWindow(1000, 448, 320, 0);
  assert.equal(w.start, 10);
  assert.equal(w.end, 24);
  assert.equal(w.translate, 320);
});
test('local source range and abort', async () => {
  const ac = new AbortController(),
    source = new DataSource('local', ac.signal);
  assert.deepEqual(await source.range(5, 8), makeRows(5, 3));
  assert.equal(source.stats.requests, 0);
  ac.abort();
  await assert.rejects(source.range(0, 1), { name: 'AbortError' });
});

// 用零延遲的臨時 HTTP 伺服器，驗證跨頁去重與 LRU 淘汰，測試後關閉連線。
test('API source deduplicates in-flight pages, crosses boundaries, evicts LRU', async (t) => {
  const server = createServer({ minDelay: 0, maxDelay: 0 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = `http://127.0.0.1:${server.address().port}/api/rows`;
  const source = new DataSource('api', new AbortController().signal, endpoint, 2);
  const [a, b] = await Promise.all([source.range(990, 1010), source.range(995, 1005)]);
  assert.deepEqual(a, makeRows(990, 20));
  assert.deepEqual(b, makeRows(995, 10));
  assert.equal(source.stats.requests, 2);
  await source.range(2000, 2001);
  assert.equal(source.cachePages, 2);
  await source.range(0, 1);
  assert.equal(source.stats.requests, 4);
});
