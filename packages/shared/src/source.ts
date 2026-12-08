import { makeRows, PAGE_SIZE, type Row } from './data.ts';

// 原始商品資料核心：API 每頁 1,000 筆；目前訊息頁使用另一個固定 100 筆的 API。
export type SourceKind = 'local' | 'api';

export interface RequestStats {
  requests: number;
  successes: number;
  latencyTotal: number;
  lastLatency: number;
}

/** 把本機公式資料與 API 分頁包成一致的 range(start, end)，end 不包含在結果中。 */
export class DataSource {
  // Map 的插入順序實作 LRU；pending 共用進行中的 Promise，避免重複下載同一頁。
  private cache = new Map<number, Row[]>();
  private pending = new Map<number, Promise<Row[]>>();
  readonly stats: RequestStats = {
    requests: 0,
    successes: 0,
    latencyTotal: 0,
    lastLatency: 0,
  };
  readonly kind: SourceKind;
  private signal: AbortSignal;
  private endpoint: string;
  private capacity: number;
  constructor(
    kind: SourceKind,
    signal: AbortSignal,
    endpoint = '/api/rows',
    capacity = 8,
  ) {
    this.kind = kind;
    this.signal = signal;
    this.endpoint = endpoint;
    this.capacity = capacity;
  }
  private page(offset: number): Promise<Row[]> {
    const cached = this.cache.get(offset);

    // 命中後先刪再插，移到最新位置；容量滿時淘汰最舊的第一個 key。
    if (cached) {
      this.cache.delete(offset);
      this.cache.set(offset, cached);
      return Promise.resolve(cached);
    }

    // 兩個可視區跨到同一頁時，等待同一個請求即可。
    const existing = this.pending.get(offset);
    if (existing) return existing;
    const task = this.fetchPage(offset)
      .then((rows) => {
        this.cache.set(offset, rows);
        if (this.cache.size > this.capacity)
          this.cache.delete(this.cache.keys().next().value!);
        return rows;
      })
      .finally(() => this.pending.delete(offset));
    this.pending.set(offset, task);
    return task;
  }
  private async fetchPage(offset: number): Promise<Row[]> {
    this.signal.throwIfAborted();
    const start = performance.now();
    this.stats.requests++;
    const response = await fetch(`${this.endpoint}?offset=${offset}&limit=${PAGE_SIZE}`, {
      signal: this.signal,
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`API HTTP ${response.status}`);
    const json = await response.json();
    if (!Array.isArray(json.rows)) throw new Error('Invalid API payload');
    const elapsed = performance.now() - start;
    this.stats.successes++;
    this.stats.lastLatency = elapsed;
    this.stats.latencyTotal += elapsed;
    return json.rows;
  }
  async range(start: number, end: number): Promise<Row[]> {
    this.signal.throwIfAborted();
    if (this.kind === 'local') return makeRows(start, end - start);
    if (end <= start) return [];
    const result: Row[] = [];

    // 對齊固定頁面邊界，每次最多同時請求 4 頁，再裁切成呼叫者要的範圍。
    // 此方法仍會保留整個結果；虛擬策略應只向它要求可視區的小範圍。
    const first = Math.floor(start / PAGE_SIZE) * PAGE_SIZE;
    for (let offset = first; offset < end; offset += 4 * PAGE_SIZE) {
      const offsets = Array.from({ length: 4 }, (_, i) => offset + i * PAGE_SIZE).filter(
        (n) => n < end,
      );
      const pages = await Promise.all(offsets.map((n) => this.page(n)));
      pages.forEach((rows, i) => {
        const base = offsets[i];
        for (
          let j = Math.max(0, start - base);
          j < Math.min(rows.length, end - base);
          j++
        )
          result.push(rows[j]);
      });
    }
    if (result.length !== end - start) throw new Error('Incomplete API response');
    return result;
  }
  get cachePages() {
    return this.cache.size;
  }
}
