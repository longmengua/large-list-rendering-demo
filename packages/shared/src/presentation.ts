import type { Metrics } from './controller.ts';

// 原始五策略核心的呈現工具，保留作為教材；訊息頁有自己的即時效能卡片。
export const counts = [10_000, 50_000, 100_000, 1_000_000, 10_000_000];

/** 在顯示層統一處理單位與空值，不把尚未測得的指標誤顯示為 0。 */
export function metricCards(m: Metrics) {
  const fmt = (n: number | null, unit: string, decimals = 1) =>
    n === null
      ? '—'
      : `${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${unit}`;
  return [
    ['首次 DOM 提交', fmt(m.first, ' ms')],
    ['全部 DOM 提交', fmt(m.complete, ' ms')],
    ['最近 1 秒 FPS', fmt(m.fps, '', 0)],
    ['JS Heap（估算）', fmt(m.heap, ' MiB')],
    ['實際 DOM 資料列', fmt(m.domRows, '', 0)],
    ['Long Tasks', fmt(m.longTasks, '', 0)],
    ['最長 Long Task', fmt(m.longest, ' ms')],
    ['API 請求數', String(m.requests)],
    ['API 平均成功耗時*', fmt(m.latency, ' ms')],
    ['API 快取頁數', String(m.cache)],
  ];
}
