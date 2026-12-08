/** 原始商品 API 的公式資料；依索引直接算單列，不預先建立千萬筆陣列。 */
export const TOTAL_ROWS = 10_000_000;
export const ROW_HEIGHT = 32;
export const PAGE_SIZE = 1000;
export const MAX_PAGE_SIZE = 10_000;

export interface Row {
  id: number;
  name: string;
  price: number;
  status: 'Active' | 'Inactive';
}

// 索引從 0 起算，畫面 ID 從 1 起算；相同 index 一律得到相同資料。
export function makeRow(index: number): Row {
  const id = index + 1;
  return {
    id,
    name: `Product ${id}`,
    price: ((id * 7919) % 100000) / 100,
    status: id % 7 === 0 ? 'Inactive' : 'Active',
  };
}

// 只建立呼叫者要求的範圍，limit 是此次筆數，不是整體資料量。
export function makeRows(offset: number, limit: number): Row[] {
  return Array.from({ length: limit }, (_, i) => makeRow(offset + i));
}
