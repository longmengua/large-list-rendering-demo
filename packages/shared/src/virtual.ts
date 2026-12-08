import { ROW_HEIGHT } from './data.ts';
// Browser maximum CSS height differs. Compress physical scroll range above 8M px.
export const MAX_SCROLL_HEIGHT = 8_000_000;
export function geometry(total: number, height: number) {
  const logicalHeight = total * ROW_HEIGHT;
  const physicalHeight = Math.min(logicalHeight, MAX_SCROLL_HEIGHT);
  return { physicalHeight, logicalRange: Math.max(0,logicalHeight-height), physicalRange: Math.max(0,physicalHeight-height) };
}
export function virtualWindow(total: number, height: number, scrollTop: number, overscan = 8) {
  const g = geometry(total,height);
  const physicalTop = Math.max(0, Math.min(scrollTop,g.physicalRange));
  const logicalTop = g.physicalRange ? physicalTop / g.physicalRange * g.logicalRange : 0;
  const start = Math.max(0, Math.floor(logicalTop/ROW_HEIGHT)-overscan);
  const end = Math.min(total, Math.ceil((logicalTop+height)/ROW_HEIGHT)+overscan);
  return { ...g, start, end, translate: physicalTop + start*ROW_HEIGHT-logicalTop };
}
export function scrollForIndex(total: number, height: number, index: number) {
  const g = geometry(total,height);
  const logicalTop = Math.max(0, Math.min(index*ROW_HEIGHT,g.logicalRange));
  return g.logicalRange ? logicalTop/g.logicalRange*g.physicalRange : 0;
}
