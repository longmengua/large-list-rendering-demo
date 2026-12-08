// null 表示尚未取樣或瀏覽器不支援；0 則代表有量測且目前為零。
export interface MessagePerformance {
  fps: number | null;
  heap: number | null;
  longTasks: number | null;
  longest: number | null;
  first: number | null;
  commit: number | null;
  dom: number;
}
const empty = (): MessagePerformance => ({
  fps: null,
  heap: null,
  longTasks: null,
  longest: null,
  first: null,
  commit: null,
  dom: 0,
});

/**
 * 兩框架共用的被動量測器；不負責載入資料，也不改變捲動位置。
 * DOM 提交時間包含框架排程與 DOM 更新，不代表瀏覽器已完成繪製。
 */
export class MessagePerformanceMonitor {
  private state = empty();
  private listeners = new Set<() => void>();
  private frame = 0;
  private observer: PerformanceObserver | null = null;
  private origin = performance.now();
  private element: HTMLElement | null = null;
  private frames = 0;
  private sampledAt = 0;

  // 每次 publish 產生新快照，讓 React useSyncExternalStore 與 Vue shallowRef 都能訂閱。
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<MessagePerformance>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }
  start(element: HTMLElement) {
    this.element = element;
    this.origin = this.sampledAt = performance.now();
    if (
      typeof PerformanceObserver !== 'undefined' &&
      PerformanceObserver.supportedEntryTypes.includes('longtask')
    ) {
      this.publish({ longTasks: 0, longest: 0 });

      // Long Task 是瀏覽器定義的長時間主執行緒工作；只統計本次基準之後的事件。
      this.observer = new PerformanceObserver((list) => {
        const entries = list
          .getEntries()
          .filter((entry) => entry.startTime >= this.origin);
        if (entries.length)
          this.publish({
            longTasks: (this.state.longTasks ?? 0) + entries.length,
            longest: Math.max(
              this.state.longest ?? 0,
              ...entries.map((entry) => entry.duration),
            ),
          });
      });
      this.observer.observe({ type: 'longtask' });
    }

    // 每個 rAF 計數，每秒才更新畫面，避免量測本身每幀觸發框架重新渲染。
    const tick = (now: number) => {
      this.frames++;
      if (now - this.sampledAt >= 1000) {
        // memory 並非跨瀏覽器標準；這是整個分頁用量，不是此元件獨占的記憶體。
        const heap = (
          performance as Performance & { memory?: { usedJSHeapSize: number } }
        ).memory?.usedJSHeapSize;
        this.publish({
          fps: (this.frames * 1000) / (now - this.sampledAt),
          heap: heap == null ? null : heap / 1048576,
          dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0,
        });
        this.frames = 0;
        this.sampledAt = now;
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** 由框架在 DOM 實際提交後呼叫；首次提交包含從啟動量測起的載入等待。 */
  committed(start: number) {
    this.publish({
      first: this.state.first ?? performance.now() - this.origin,
      commit: performance.now() - start,
      dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0,
    });
  }

  // 重設量測基準，不觸碰訊息資料；下一次 DOM 更新會重新設定 first。
  reset = () => {
    this.origin = this.sampledAt = performance.now();
    this.frames = 0;
    this.state = empty();
    this.publish({
      longTasks: this.observer ? 0 : null,
      longest: this.observer ? 0 : null,
      dom: this.element?.querySelectorAll('[data-message-id]').length ?? 0,
    });
  };

  // 與元件生命週期配對，停止 rAF 與 PerformanceObserver。
  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.listeners.clear();
    this.element = null;
  }
}

export function performanceCards(m: MessagePerformance) {
  const fmt = (value: number | null, unit = '', digits = 1) =>
    value === null ? '—' : `${value.toFixed(digits)}${unit}`;
  return [
    ['首次訊息 DOM 提交', fmt(m.first, ' ms')],
    ['最近一次 DOM 提交', fmt(m.commit, ' ms')],
    ['最近 1 秒 FPS', fmt(m.fps, '', 0)],
    ['JS Heap（整個分頁估算）', fmt(m.heap, ' MiB')],
    ['Long Tasks', fmt(m.longTasks, '', 0)],
    ['最長 Long Task', fmt(m.longest, ' ms')],
  ];
}
