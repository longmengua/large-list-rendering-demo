import { makeRows, PAGE_SIZE, type Row } from './data.ts';
export type SourceKind = 'local' | 'api';
export interface RequestStats { requests: number; successes: number; latencyTotal: number; lastLatency: number }
export class DataSource {
  private cache = new Map<number, Row[]>();
  private pending = new Map<number, Promise<Row[]>>();
  readonly stats: RequestStats = { requests: 0, successes: 0, latencyTotal: 0, lastLatency: 0 };
  readonly kind: SourceKind;
  private signal: AbortSignal;
  private endpoint: string;
  private capacity: number;
  constructor(kind: SourceKind, signal: AbortSignal, endpoint = '/api/rows', capacity = 8) {
    this.kind=kind; this.signal=signal; this.endpoint=endpoint; this.capacity=capacity;
  }
  private page(offset: number): Promise<Row[]> {
    const cached = this.cache.get(offset);
    if (cached) { this.cache.delete(offset); this.cache.set(offset,cached); return Promise.resolve(cached); }
    const existing = this.pending.get(offset);
    if (existing) return existing;
    const task = this.fetchPage(offset).then(rows => {
      this.cache.set(offset,rows);
      if (this.cache.size > this.capacity) this.cache.delete(this.cache.keys().next().value!);
      return rows;
    }).finally(() => this.pending.delete(offset));
    this.pending.set(offset,task);
    return task;
  }
  private async fetchPage(offset: number): Promise<Row[]> {
    this.signal.throwIfAborted();
    const start = performance.now();
    this.stats.requests++;
    const response = await fetch(`${this.endpoint}?offset=${offset}&limit=${PAGE_SIZE}`, { signal: this.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`API HTTP ${response.status}`);
    const json = await response.json();
    if (!Array.isArray(json.rows)) throw new Error('Invalid API payload');
    const elapsed = performance.now()-start;
    this.stats.successes++;
    this.stats.lastLatency = elapsed;
    this.stats.latencyTotal += elapsed;
    return json.rows;
  }
  async range(start: number, end: number): Promise<Row[]> {
    this.signal.throwIfAborted();
    if (this.kind === 'local') return makeRows(start,end-start);
    if (end <= start) return [];
    const result: Row[] = [];
    // Bound concurrency to four pages. Only callers requesting huge ranges retain huge arrays.
    const first = Math.floor(start/PAGE_SIZE)*PAGE_SIZE;
    for (let offset=first; offset<end; offset+=4*PAGE_SIZE) {
      const offsets = Array.from({length:4},(_,i)=>offset+i*PAGE_SIZE).filter(n=>n<end);
      const pages = await Promise.all(offsets.map(n=>this.page(n)));
      pages.forEach((rows,i)=>{
        const base=offsets[i];
        for(let j=Math.max(0,start-base);j<Math.min(rows.length,end-base);j++) result.push(rows[j]);
      });
    }
    if(result.length!==end-start) throw new Error('Incomplete API response');
    return result;
  }
  get cachePages() { return this.cache.size; }
}
