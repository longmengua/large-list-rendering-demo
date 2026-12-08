export interface MessagePerformance {
  fps: number | null; heap: number | null; longTasks: number | null;
  longest: number | null; first: number | null; commit: number | null; dom: number;
}
const empty = (): MessagePerformance => ({ fps: null, heap: null, longTasks: null, longest: null, first: null, commit: null, dom: 0 });
/** Passive measurements shared by both frameworks; DOM commit is not browser paint. */
export class MessagePerformanceMonitor {
  private state = empty();
  private listeners = new Set<() => void>();
  private frame = 0;
  private observer: PerformanceObserver | null = null;
  private origin = performance.now();
  private element: HTMLElement | null = null;
  private frames = 0;
  private sampledAt = 0;
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<MessagePerformance>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(fn => fn()); }
  start(element: HTMLElement) {
    this.element = element;
    this.origin = this.sampledAt = performance.now();
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      this.publish({ longTasks: 0, longest: 0 });
      this.observer = new PerformanceObserver(list => {
        const entries = list.getEntries().filter(entry => entry.startTime >= this.origin);
        if (entries.length) this.publish({ longTasks: (this.state.longTasks ?? 0) + entries.length, longest: Math.max(this.state.longest ?? 0, ...entries.map(entry => entry.duration)) });
      });
      this.observer.observe({ type: 'longtask' });
    }
    const tick = (now: number) => {
      this.frames++;
      if (now - this.sampledAt >= 1000) {
        const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
        this.publish({ fps: this.frames * 1000 / (now - this.sampledAt), heap: heap == null ? null : heap / 1048576, dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0 });
        this.frames = 0; this.sampledAt = now;
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }
  committed(start: number) {
    this.publish({ first: this.state.first ?? performance.now() - this.origin, commit: performance.now() - start, dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0 });
  }
  reset = () => { this.origin = this.sampledAt = performance.now(); this.frames = 0; this.state = empty(); this.publish({ longTasks: this.observer ? 0 : null, longest: this.observer ? 0 : null, dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0 }); };
  dispose() { cancelAnimationFrame(this.frame); this.observer?.disconnect(); this.listeners.clear(); this.element = null; }
}
export function performanceCards(m: MessagePerformance) {
  const fmt = (value: number | null, unit = '', digits = 1) => value === null ? '—' : `${value.toFixed(digits)}${unit}`;
  return [
    ['首次訊息 DOM 提交', fmt(m.first, ' ms')], ['最近一次 DOM 提交', fmt(m.commit, ' ms')],
    ['最近 1 秒 FPS', fmt(m.fps, '', 0)], ['JS Heap（整個分頁估算）', fmt(m.heap, ' MiB')],
    ['Long Tasks', fmt(m.longTasks, '', 0)], ['最長 Long Task', fmt(m.longest, ' ms')],
  ];
}
