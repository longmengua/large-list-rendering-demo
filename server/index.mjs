import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { TOTAL_ROWS, MAX_PAGE_SIZE, makeRows } from '../packages/shared/src/data.ts';

// 原始商品 API 的輸入檢查：只接受安全的非負整數，避免負值或超大分頁。
function integer(value, fallback, min, max) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) throw new Error('Expected a non-negative integer');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new Error(`Allowed range: ${min}–${max}`);
  return n;
}

/** 可注入延遲與 random，讓測試使用固定等待時間；伺服器不依賴第三方套件。 */
export function createServer({
  minDelay = 200,
  maxDelay = 300,
  random = Math.random,
} = {}) {
  if (
    !Number.isSafeInteger(minDelay) ||
    !Number.isSafeInteger(maxDelay) ||
    minDelay < 0 ||
    maxDelay < minDelay
  )
    throw new Error('Invalid delay range');
  return http.createServer(async (req, res) => {
    const allowed = new Set([
      'http://localhost:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174',
    ]);
    if (allowed.has(req.headers.origin))
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Cache-Control', 'no-store');
    const send = (status, body) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'GET') {
        send(405, { error: 'GET only' });
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') {
        send(200, { ok: true, total: TOTAL_ROWS, latencyMs: [minDelay, maxDelay] });
        return;
      }
      if (url.pathname !== '/api/rows') {
        send(404, { error: 'Not found' });
        return;
      }
      let offset, limit;
      try {
        offset = integer(url.searchParams.get('offset'), 0, 0, TOTAL_ROWS);
        limit = integer(url.searchParams.get('limit'), 1000, 1, MAX_PAGE_SIZE);
      } catch (e) {
        send(400, { error: e.message });
        return;
      }

      // 用非同步 timer 模擬網路等待，不會同步阻塞其他請求。
      const simulatedDelayMs =
        minDelay + Math.floor(random() * (maxDelay - minDelay + 1));
      const abort = new AbortController();

      // 瀏覽器取消請求時中止等待，避免對已關閉的連線產生資料。
      const onClose = () => abort.abort();
      res.once('close', onClose);
      try {
        await delay(simulatedDelayMs, undefined, { signal: abort.signal });
        if (res.destroyed) return;
        const rows = makeRows(offset, Math.min(limit, TOTAL_ROWS - offset));
        res.setHeader('Server-Timing', `mock;dur=${simulatedDelayMs}`);
        send(200, { total: TOTAL_ROWS, offset, limit, simulatedDelayMs, rows });
      } finally {
        res.off('close', onClose);
      }
    } catch (e) {
      if (e.name !== 'AbortError') send(500, { error: 'Internal server error' });
    }
  });
}

// 只有直接執行此檔才監聽 3001；測試匯入 createServer 時可自行挑選隨機 port。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3001);
  const server = createServer();
  server.listen(port, '127.0.0.1', () =>
    console.log(`Mock API: http://127.0.0.1:${port}/api/rows?offset=0&limit=1000`),
  );
}
