// 使用方式：npm run bench:api -- 20 1000；此工具量測原始 3001 商品 API，不是 SSE。
const count = Number(process.argv[2] || 20),
  limit = Number(process.argv[3] || 1000);
if (
  !Number.isInteger(count) ||
  count < 1 ||
  count > 1000 ||
  !Number.isInteger(limit) ||
  limit < 1 ||
  limit > 10000
)
  throw Error('Usage: count 1–1000, limit 1–10000');
const samples = [];
const delays = [];

// 循序請求並把 offset 分散到資料尾端；包含傳輸與 JSON 解析時間。
for (let i = 0; i < count; i++) {
  const offset = Math.floor((i * (10_000_000 - limit)) / Math.max(1, count - 1));
  const start = performance.now();
  const response = await fetch(
    `http://127.0.0.1:3001/api/rows?offset=${offset}&limit=${limit}`,
  );
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  const body = await response.json();
  samples.push(performance.now() - start);
  delays.push(body.simulatedDelayMs);
}

// 先排序再取分位數；這是本機小樣本，不能解讀為正式服務的 SLA。
samples.sort((a, b) => a - b);
const q = (p) => samples[Math.max(0, Math.ceil(p * samples.length) - 1)];
console.table({
  samples: count,
  rowsPerRequest: limit,
  simulatedMinMs: Math.min(...delays),
  simulatedMaxMs: Math.max(...delays),
  measuredP50Ms: q(0.5).toFixed(1),
  measuredP95Ms: q(0.95).toFixed(1),
  measuredMaxMs: q(1).toFixed(1),
});
