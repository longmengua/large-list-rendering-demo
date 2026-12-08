/** Deterministic O(1) row generation; id is one-based. */
export const TOTAL_ROWS = 10_000_000;
export const ROW_HEIGHT = 32;
export const PAGE_SIZE = 1000;
export const MAX_PAGE_SIZE = 10_000;
export interface Row { id: number; name: string; price: number; status: 'Active' | 'Inactive' }
export function makeRow(index: number): Row {
  const id = index + 1;
  return { id, name: `Product ${id}`, price: ((id * 7919) % 100000) / 100, status: id % 7 === 0 ? 'Inactive' : 'Active' };
}
export function makeRows(offset: number, limit: number): Row[] {
  return Array.from({ length: limit }, (_, i) => makeRow(offset + i));
}
