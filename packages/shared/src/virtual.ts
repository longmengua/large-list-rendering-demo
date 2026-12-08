import { ROW_HEIGHT } from './data.ts';

// 原始商品虛擬列表的座標工具。瀏覽器 CSS 高度有上限，超過 800 萬 px 就壓縮實體捲軸。
export const MAX_SCROLL_HEIGHT = 8_000_000;

/** logicalRange 是理想資料高度；physicalRange 是瀏覽器實際可用的捲動距離。 */
export function geometry(total: number, height: number) {
  const logicalHeight = total * ROW_HEIGHT;
  const physicalHeight = Math.min(logicalHeight, MAX_SCROLL_HEIGHT);
  return {
    physicalHeight,
    logicalRange: Math.max(0, logicalHeight - height),
    physicalRange: Math.max(0, physicalHeight - height),
  };
}

/** 把實體 scrollTop 轉回邏輯座標，再加上前後 overscan，得到半開區間 [start, end)。 */
export function virtualWindow(
  total: number,
  height: number,
  scrollTop: number,
  overscan = 8,
) {
  const g = geometry(total, height);
  const physicalTop = Math.max(0, Math.min(scrollTop, g.physicalRange));
  const logicalTop = g.physicalRange
    ? (physicalTop / g.physicalRange) * g.logicalRange
    : 0;
  const start = Math.max(0, Math.floor(logicalTop / ROW_HEIGHT) - overscan);
  const end = Math.min(total, Math.ceil((logicalTop + height) / ROW_HEIGHT) + overscan);

  // window 的定位要扣掉邏輯捲動量，讓壓縮後的捲軸仍能對準正確資料。
  return { ...g, start, end, translate: physicalTop + start * ROW_HEIGHT - logicalTop };
}

/** 反向換算：指定資料索引，求應設定的實體 scrollTop。 */
export function scrollForIndex(total: number, height: number, index: number) {
  const g = geometry(total, height);
  const logicalTop = Math.max(0, Math.min(index * ROW_HEIGHT, g.logicalRange));
  return g.logicalRange ? (logicalTop / g.logicalRange) * g.physicalRange : 0;
}
