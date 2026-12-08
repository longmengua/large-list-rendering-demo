import { ROW_HEIGHT, TOTAL_ROWS, type Row } from './data.ts';
import { DataSource, type SourceKind } from './source.ts';
import { geometry, virtualWindow, scrollForIndex } from './virtual.ts';

// 原始五種策略的共用教學核心；目前訊息頁的互動由各框架 MessageFeed 負責。
export type Mode = 'direct' | 'batch' | 'adaptive' | 'virtual' | 'infinite';
export const modes: { value: Mode; label: string }[] = [
  { value: 'direct', label: 'Direct｜一次渲染' },
  { value: 'batch', label: 'Batch｜固定分批' },
  { value: 'adaptive', label: 'Time-sliced｜自適應分批' },
  { value: 'virtual', label: 'Virtual｜虛擬列表' },
  { value: 'infinite', label: 'Infinite｜滾動載入' },
];

export interface Config {
  total: number;
  source: SourceKind;
  mode: Mode;
  batch: number;
  unsafe: boolean;
}
export const defaults: Config = {
  total: 1_000_000,
  source: 'local',
  mode: 'virtual',
  batch: 500,
  unsafe: false,
};

export interface Block {
  id: number;
  rows: Row[];
}

export interface Metrics {
  first: number | null;
  complete: number | null;
  fps: number | null;
  heap: number | null;
  longTasks: number | null;
  longest: number | null;
  requests: number;
  latency: number | null;
  cache: number;
  domRows: number | null;
}

export interface Snapshot {
  version: number;
  runId: number;
  config: Config;
  status: 'idle' | 'running' | 'paused' | 'ready' | 'done' | 'cancelled' | 'error';
  message: string;
  blocks: Block[];
  rendered: number;
  start: number;
  end: number;
  spacer: number;
  translate: number;
  metrics: Metrics;
}

// 每次 start 都建立獨立 Run。非同步工作必須確認仍屬於目前 Run，避免舊結果覆蓋新測試。
interface Run {
  id: number;
  abort: AbortController;
  source: DataSource;
  startTime: number;
  config: Config;
  first: boolean;
  next: number;
  batch: number;
  paused: boolean;
  busy: boolean;
  wanted: number;
  handled: number;
  waiter?: { version: number; resolve: () => void };
}
const emptyMetrics = (): Metrics => ({
  first: null,
  complete: null,
  fps: null,
  heap: null,
  longTasks: null,
  longest: null,
  requests: 0,
  latency: null,
  cache: 0,
  domRows: null,
});
const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

/** 共用排程控制器：框架只需訂閱快照，並在真正提交 DOM 後回報 committed。 */
export class DemoController {
  private listeners = new Set<() => void>();
  private state: Snapshot = {
    version: 0,
    runId: 0,
    config: defaults,
    status: 'idle',
    message: '選擇參數後開始測試',
    blocks: [],
    rendered: 0,
    start: 0,
    end: 0,
    spacer: 0,
    translate: 0,
    metrics: emptyMetrics(),
  };
  private run: Run | null = null;
  private viewport: HTMLElement | null = null;
  private sequence = 0;
  private monitorId = 0;
  private observer: PerformanceObserver | null = null;
  private frames = 0;
  private sampleAt = 0;
  private longCount = 0;
  private longest = 0;
  private scrollQueued = false;
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<Snapshot>) {
    this.state = { ...this.state, ...patch, version: this.state.version + 1 };
    this.listeners.forEach((fn) => fn());
  }
  private metrics(patch: Partial<Metrics>) {
    this.publish({ metrics: { ...this.state.metrics, ...patch } });
  }

  // 身分與 AbortSignal 雙重檢查：取消舊測試後，它的 Promise 即使完成也不能發布結果。
  private active(r: Run) {
    return this.run === r && !r.abort.signal.aborted;
  }
  attach(viewport: HTMLElement) {
    this.viewport = viewport;
    this.sampleAt = performance.now();
    if (
      typeof PerformanceObserver !== 'undefined' &&
      PerformanceObserver.supportedEntryTypes?.includes('longtask')
    ) {
      this.observer = new PerformanceObserver((list) => {
        const r = this.run;
        if (!r || !this.active(r)) return;
        for (const e of list.getEntries())
          if (e.startTime >= r.startTime) {
            this.longCount++;
            this.longest = Math.max(this.longest, e.duration);
          }
      });
      this.observer.observe({ type: 'longtask', buffered: false });
    }
    const tick = (now: number) => {
      this.frames++;
      if (now - this.sampleAt >= 1000) {
        const fps = (this.frames * 1000) / (now - this.sampleAt);
        this.frames = 0;
        this.sampleAt = now;
        const heap = (
          performance as Performance & { memory?: { usedJSHeapSize: number } }
        ).memory?.usedJSHeapSize;
        this.metrics({
          fps,
          heap: heap == null ? null : heap / 1048576,
          longTasks: this.observer ? this.longCount : null,
          longest: this.observer ? this.longest : null,
        });
      }
      this.monitorId = requestAnimationFrame(tick);
    };
    this.monitorId = requestAnimationFrame(tick);
  }
  dispose() {
    this.cancel(false);
    cancelAnimationFrame(this.monitorId);
    this.observer?.disconnect();
    this.observer = null;
    this.viewport = null;
  }

  /** React useLayoutEffect / Vue post-flush watch 回報 DOM 完成，解除排程器的等待。 */
  committed = (version: number) => {
    const r = this.run;
    const w = r?.waiter;
    if (w && version >= w.version) {
      r!.waiter = undefined;
      w.resolve();
    }
  };

  // 不能用 publish/setState 當成 DOM 完成；必須等框架回報同版本的 committed。
  private async commit(r: Run, patch: Partial<Snapshot>) {
    if (!this.active(r)) return;
    const committed = new Promise<void>((resolve) => {
      r.waiter = { version: this.state.version + 1, resolve };
    });
    this.publish(patch);
    await committed;
    if (!this.active(r)) return;
    if (!r.first && this.state.rendered > 0) {
      r.first = true;
      this.metrics({ first: performance.now() - r.startTime });
    }
    this.syncNetwork(r);
  }
  private syncNetwork(r: Run) {
    const s = r.source.stats;
    this.metrics({
      requests: s.requests,
      latency: s.successes ? s.latencyTotal / s.successes : null,
      cache: r.source.cachePages,
    });
  }
  private countDom() {
    return this.viewport?.querySelectorAll('[data-row]').length ?? null;
  }
  private finish(r: Run) {
    if (!this.active(r)) return;
    this.metrics({ complete: performance.now() - r.startTime, domRows: this.countDom() });
    this.publish({ status: 'done', message: '全部資料已提交至 DOM' });
  }

  /** 驗證參數與累積 DOM 上限，建立新 Run，再依策略選擇排程入口。 */
  start(config: Config) {
    this.cancel(false);
    const total = Number(config.total),
      batch = Number(config.batch);
    if (
      !Number.isInteger(total) ||
      total < 1 ||
      total > TOTAL_ROWS ||
      !Number.isInteger(batch) ||
      batch < 1 ||
      batch > 10000
    ) {
      this.publish({ status: 'error', message: '資料量或批次大小無效' });
      return;
    }
    if (config.mode !== 'virtual' && total > 1_000_000) {
      this.publish({
        status: 'error',
        message: '非虛擬模式上限 100 萬筆；請切換 Virtual',
      });
      return;
    }
    if (config.mode !== 'virtual' && total > 100_000 && !config.unsafe) {
      this.publish({
        status: 'error',
        message: '累積 DOM 超過 10 萬筆，請先勾選高風險測試',
      });
      return;
    }
    if (config.mode === 'direct' && total > 50_000 && !config.unsafe) {
      this.publish({
        status: 'error',
        message: 'Direct 超過 5 萬筆，請先勾選高風險測試',
      });
      return;
    }
    if (!this.viewport) return;
    this.viewport.scrollTop = 0;
    this.longCount = 0;
    this.longest = 0;
    const abort = new AbortController();
    const r: Run = {
      id: ++this.sequence,
      abort,
      source: new DataSource(config.source, abort.signal),
      startTime: performance.now(),
      config: { ...config, total, batch },
      first: false,
      next: 0,
      batch: config.mode === 'adaptive' ? Math.min(batch, 500) : batch,
      paused: false,
      busy: false,
      wanted: 0,
      handled: -1,
    };
    this.run = r;
    this.publish({
      runId: r.id,
      config: r.config,
      status: 'running',
      message: '測試執行中',
      blocks: [],
      rendered: 0,
      start: 0,
      end: 0,
      spacer:
        config.mode === 'virtual'
          ? geometry(total, this.viewport.clientHeight).physicalHeight
          : 0,
      translate: 0,
      metrics: emptyMetrics(),
    });
    if (config.mode === 'virtual') void this.updateVirtual(r);
    else void this.nextBatch(r);
  }
  private fail(r: Run, error: unknown) {
    if (this.active(r)) {
      this.syncNetwork(r);
      this.publish({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
      r.abort.abort();
      r.waiter?.resolve();
    }
  }

  /** Direct 一次抓完；Batch / Adaptive 逐幀追加；Infinite 完成一批就等待使用者。 */
  private async nextBatch(r: Run) {
    if (!this.active(r) || r.busy || r.paused) return;
    r.busy = true;
    try {
      const { config } = r;
      do {
        // 每批先讓出一幀，給瀏覽器處理輸入與繪製；背景分頁的 rAF 可能被節流。
        await frame(); // Yield to browser before each batch; background tabs may throttle rAF.
        if (!this.active(r) || r.paused) return;
        const size = config.mode === 'direct' ? config.total : r.batch;
        const end = Math.min(config.total, r.next + size);
        const rows = await r.source.range(r.next, end);
        if (!this.active(r)) return;

        // 暫停在批次邊界生效；已送出的請求仍可能提交這一批。
        const begin = performance.now();
        const blocks = [...this.state.blocks, { id: r.next, rows }];
        await this.commit(r, { blocks, rendered: end, start: 0, end });
        if (!this.active(r)) return;
        const commitCost = Math.max(0.1, performance.now() - begin);
        r.next = end;
        if (config.mode === 'adaptive') {
          // 依上一批提交成本調整下一批大小，目標約 8ms；這不是可中斷的硬性期限。
          r.batch = Math.round(
            clamp(
              r.batch * clamp(8 / commitCost, 0.5, 1.5),
              Math.min(32, config.batch),
              Math.min(2000, config.batch),
            ),
          );
        }
        if (end === config.total) {
          this.finish(r);
          return;
        }
        if (r.paused) return;
        if (config.mode === 'infinite') {
          this.metrics({ domRows: this.countDom() });
          this.publish({ status: 'ready', message: '向下滾動或按「載入下一批」' });
          return;
        }
      } while (this.active(r));
    } catch (e) {
      this.fail(r, e);
    } finally {
      r.busy = false;
    }
  }

  /** wanted 是最新捲動版本；載入途中又捲動時，丟棄舊視窗並重算最新位置。 */
  private async updateVirtual(r: Run) {
    if (!this.active(r) || r.busy || !this.viewport) return;
    r.busy = true;
    try {
      do {
        const revision = r.wanted;
        const w = virtualWindow(
          r.config.total,
          this.viewport.clientHeight,
          this.viewport.scrollTop,
        );

        // 新頁載入前，舊 DOM 保持原本的絕對位置，避免錯把舊資料顯示成新範圍。
        const rows = await r.source.range(w.start, w.end);
        if (!this.active(r)) return;
        if (revision !== r.wanted) {
          r.handled = revision;
          continue;
        }
        await this.commit(r, {
          blocks: [{ id: w.start, rows }],
          rendered: rows.length,
          start: w.start,
          end: w.end,
          spacer: w.physicalHeight,
          translate: w.translate,
        });
        if (!this.active(r)) return;
        r.handled = revision;
        this.metrics({ domRows: this.countDom() });
        this.publish({
          status: 'ready',
          message: '僅渲染可視區及緩衝列；可滾動或跳轉 ID',
        });
      } while (r.handled !== r.wanted);
    } catch (e) {
      this.fail(r, e);
    } finally {
      r.busy = false;
    }
  }

  // 多個 scroll 事件合併到同一個 rAF，避免每次事件都重新計算或觸發請求。
  scroll = () => {
    if (this.scrollQueued) return;
    this.scrollQueued = true;
    requestAnimationFrame(() => {
      this.scrollQueued = false;
      const r = this.run,
        v = this.viewport;
      if (!r || !v || !this.active(r)) return;
      if (r.config.mode === 'virtual') {
        r.wanted++;
        void this.updateVirtual(r);
      } else if (
        r.config.mode === 'infinite' &&
        v.scrollHeight - v.scrollTop - v.clientHeight < 160
      )
        this.loadMore();
    });
  };
  loadMore = () => {
    const r = this.run;
    if (r && this.active(r) && r.config.mode === 'infinite' && r.next < r.config.total) {
      this.publish({ status: 'running', message: '載入下一批' });
      void this.nextBatch(r);
    }
  };
  pause = () => {
    const r = this.run;
    if (
      r &&
      this.active(r) &&
      ['batch', 'adaptive'].includes(r.config.mode) &&
      this.state.status === 'running'
    ) {
      r.paused = true;
      this.publish({ status: 'paused', message: '已暫停；已在途的一批可能完成' });
    }
  };
  resume = () => {
    const r = this.run;
    if (r && this.active(r) && r.paused) {
      r.paused = false;
      this.publish({ status: 'running', message: '繼續渲染' });
      void this.nextBatch(r);
    }
  };
  cancel = (visible = true) => {
    const r = this.run;
    if (r) {
      r.abort.abort();
      r.waiter?.resolve();
      this.run = null;
    }
    if (visible && r)
      this.publish({
        status: 'cancelled',
        message: '已取消後續排程與 API；保留已渲染資料',
      });
  };
  reset = () => {
    this.cancel(false);
    if (this.viewport) this.viewport.scrollTop = 0;
    this.longCount = 0;
    this.longest = 0;
    this.publish({
      status: 'idle',
      message: '已重置',
      blocks: [],
      rendered: 0,
      start: 0,
      end: 0,
      spacer: 0,
      translate: 0,
      metrics: emptyMetrics(),
    });
  };
  jump = (id: number) => {
    const r = this.run,
      v = this.viewport;
    if (
      !r ||
      !v ||
      !this.active(r) ||
      r.config.mode !== 'virtual' ||
      !Number.isFinite(id)
    )
      return;
    v.scrollTop = scrollForIndex(
      r.config.total,
      v.clientHeight,
      clamp(Math.trunc(id) - 1, 0, r.config.total - 1),
    );
    this.scroll();
  };
  sampleDom = () => this.metrics({ domRows: this.countDom() });
}
export { ROW_HEIGHT };
