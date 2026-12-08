import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MessagePerformanceMonitor, performanceCards } from '../../../packages/shared/src/message-performance.ts';
interface Message { id: number; sender: string; text: string; time: string }
interface Page { messages: Message[]; latest: number; hasMore: boolean }
interface State {
  messages: Message[]; top: number; height: number; following: boolean; autoFollow: boolean;
  loading: boolean; hasMore: boolean; error: string; connected: boolean; latest: number;
  readId: number; preview?: Message; requests: number; received: number; pushes: number;
  lastPageSize: number; latency: number;
}
const ROW = 88;
const initial: State = { messages: [], top: 0, height: 520, following: true, autoFollow: true, loading: false, hasMore: true, error: '', connected: false, latest: 0, readId: 0, requests: 0, received: 0, pushes: 0, lastPageSize: 0, latency: 0 };
const time = (value: string) => new Date(value).toLocaleString('zh-TW', { hour12: false });
export default function MessageFeed() {
  const [monitor] = useState(() => new MessagePerformanceMonitor());
  const performanceState = useSyncExternalStore(monitor.subscribe, monitor.getSnapshot);
  const pendingCommit = useRef<number | null>(null);
  const [state, setState] = useState<State>(initial);
  const model = useRef(state);
  const viewport = useRef<HTMLDivElement>(null);
  const active = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const pendingScroll = useRef<{ kind: 'bottom'; focus: boolean } | { kind: 'history'; top: number } | null>(null);
  function update(patch: Partial<State>) { model.current = { ...model.current, ...patch }; setState(model.current); }
  function bottom(focus = false) { pendingScroll.current = { kind: 'bottom', focus }; }
  useLayoutEffect(() => {
    const action = pendingScroll.current, el = viewport.current;
    if (!el) return;
    if (!action) {
      if (pendingCommit.current !== null) { const begin = pendingCommit.current; pendingCommit.current = null; monitor.committed(begin); }
      return;
    }
    pendingScroll.current = null;
    if (action.kind === 'history') { el.scrollTop = action.top; update({ top: el.scrollTop }); }
    else {
      el.scrollTop = el.scrollHeight;
      update({ top: el.scrollTop, following: true, readId: Math.max(model.current.readId, model.current.messages.at(-1)?.id ?? 0) });
      if (action.focus) el.focus({ preventScroll: true });
    }
  });
  async function load(kind: 'latest' | 'older', focus = false) {
    const current = model.current;
    if (current.loading || (kind === 'older' && !current.hasMore)) return;
    const signal = abort.current?.signal;
    const before = current.messages[0]?.id;
    update({ loading: true, error: '', requests: current.requests + 1 });
    try {
      const begin = performance.now();
      const response = await fetch(`/messages-api/messages?limit=100${kind === 'older' && before ? `&before=${before}` : ''}`, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`載入失敗（HTTP ${response.status}）`);
      const page: Page = await response.json();
      if (!active.current || signal?.aborted) return;
      const now = model.current;
      const patch = { latency: Math.round(performance.now() - begin), lastPageSize: page.messages.length, received: now.received + page.messages.length, latest: Math.max(now.latest, page.latest), hasMore: page.hasMore };
      pendingCommit.current = performance.now();
      if (kind === 'older') {
        const top = (viewport.current?.scrollTop ?? 0) + page.messages.length * ROW;
        pendingScroll.current = { kind: 'history', top };
        update({ ...patch, messages: [...page.messages, ...now.messages], following: false, top });
      } else { bottom(focus); update({ ...patch, messages: page.messages }); }
    } catch (e) {
      if (active.current && !signal?.aborted) update({ error: e instanceof Error ? e.message : '無法連線，請重試' });
    } finally { if (active.current && !signal?.aborted) update({ loading: false }); }
  }
  function onScroll() {
    const el = viewport.current;
    if (!el) return;
    const previous = model.current.top;
    const following = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    update({ top: el.scrollTop, following, readId: following ? Math.max(model.current.readId, model.current.messages.at(-1)?.id ?? 0) : model.current.readId });
    if (el.scrollTop < 200 && el.scrollTop < previous) void load('older');
  }
  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    abort.current = controller;
    const el = viewport.current!;
    const resize = new ResizeObserver(() => { if (active.current) update({ height: el.clientHeight }); });
    resize.observe(el);
    monitor.start(el);
    let events: EventSource | undefined;
    void load('latest').then(() => {
      if (!active.current || controller.signal.aborted) return;
      events = new EventSource('/messages-api/events');
      events.onopen = () => update({ connected: true });
      events.onerror = () => update({ connected: false });
      events.onmessage = event => {
        const push: { latest: number; message: Message } = JSON.parse(event.data);
        update({ latest: Math.max(model.current.latest, push.latest), preview: push.message, pushes: model.current.pushes + 1 });
        const now = model.current;
        if (!now.messages.length || now.loading || !now.following || !now.autoFollow) return;
        const last = now.messages.at(-1)!.id;
        if (push.message.id <= last) return;
        if (push.message.id !== last + 1) { void load('latest'); return; }
        pendingCommit.current = performance.now();
        bottom();
        update({ messages: [...now.messages, push.message].slice(-2000) });
      };
    });
    return () => { active.current = false; controller.abort(); events?.close(); resize.disconnect(); monitor.dispose(); };
  }, []);
  const unread = Math.max(0, state.latest - state.readId);
  const start = Math.max(0, Math.floor(state.top / ROW) - 5);
  const visible = state.messages.slice(start, start + Math.ceil(state.height / ROW) + 10);
  const range = state.messages.length ? `${state.messages[0].id.toLocaleString()} – ${state.messages.at(-1)!.id.toLocaleString()}` : '尚未載入';
  return <main className="message-demo">
    <header className="feed-header"><div><p className="eyebrow">LIVE MESSAGE LAB <span className="framework-badge">React</span></p><h1>訊息持續更新，閱讀不被打斷</h1><p className="muted">百萬筆歷史訊息，每次只 fetch 100 筆。往上捲讀歷史，點通知回到最新。</p></div><span className={`connection${state.connected ? ' online' : ''}`}>● {state.connected ? '推播已連線' : '連線中 · 自動重連'}</span></header>
    <div className="feed-stats" aria-label="實際請求統計">
      <div><small>每次 API 上限</small><strong>100 <small>筆</small></strong></div>
      <div><small>已發送請求</small><strong>{state.requests} <small>次</small></strong></div>
      <div><small>累計 fetch 筆數</small><strong>{state.received.toLocaleString()}</strong></div>
      <div><small>目前 DOM 訊息</small><strong>{visible.length}</strong></div>
    </div>
    <details className="performance-panel" open>
      <summary>即時效能與實驗資訊 <span>React · API 分頁 · Virtual 虛擬列表</span></summary>
      <div className="performance-body">
        <div className="performance-metrics">{performanceCards(performanceState).map(([name, value]) => <div key={name}><small>{name}</small><strong>{value}</strong></div>)}</div>
        <div className="performance-actions"><p className="note">資料來源：本機 Mock API · 每頁 100 筆 · 初始歷史 100 萬筆 · 列高 88px · 上下緩衝各 5 列</p><button onClick={monitor.reset}>重新量測效能</button></div>
        <p className="note">首次提交含初次載入等待；DOM 提交不等於瀏覽器繪製。FPS 為最近取樣，Heap 是整個分頁估算；不支援的指標顯示「—」。重新量測保留目前訊息與位置，首次提交會在下一次訊息更新後重新計算。</p>
        <details className="strategy-notes"><summary>渲染策略與測試方式</summary>
          <p className="note">目前使用 Virtual 搭配每頁 100 筆的滾動載入。百萬筆是歷史資料總量，並非一次下載或建立百萬個 DOM。</p>
          <dl><div><dt>Direct｜一次渲染</dt><dd>全部提交，資料多時會阻塞主執行緒。</dd></div><div><dt>Batch｜固定分批</dt><dd>分批追加，但最終 DOM 仍隨資料量增加。</dd></div><div><dt>Time-sliced｜自適應分批</dt><dd>依提交成本調整批次，仍會累積 DOM。</dd></div><div><dt>Virtual｜本頁使用</dt><dd>只保留可視區與緩衝 DOM，捲動時替換內容。</dd></div><div><dt>Infinite｜滾動載入</dt><dd>接近邊界時再 fetch；本頁與 Virtual 搭配避免 DOM 膨脹。</dd></div></dl>
          <p className="note">測試：向上捲動累積歷史，觀察 API 次數、累計筆數及 DOM；停在歷史位置等待通知，再點「查看新訊息」。DevTools → Network 可確認每頁 100 筆；Performance 可查看實際繪製成本。</p>
        </details>
      </div>
    </details>
    <div className="feed-layout">
      <section className="feed-panel" aria-label="訊息列表">
        <div className="feed-toolbar"><div><h2>測試訊息頻道</h2><small>{state.following && state.autoFollow ? '正在跟隨最新訊息' : '閱讀位置已保留'}</small></div><button disabled={state.loading} onClick={() => void load('latest', true)}>跳到最新 {unread > 0 && <span>({unread})</span>}</button></div>
        <div className="history-toolbar"><button disabled={state.loading || !state.hasMore} onClick={() => void load('older')}>{state.loading ? '載入中…' : state.hasMore ? '↑ 載入前 100 筆' : '已到第一則訊息'}</button><small>向上捲動會自動載入</small></div>
        {state.error && <div className="feed-error" role="alert">{state.error} <button disabled={state.loading} onClick={() => void load(state.messages.length ? 'older' : 'latest')}>重試</button></div>}
        <div ref={viewport} className="message-viewport" tabIndex={0} aria-label="訊息歷史，可使用方向鍵捲動" aria-busy={state.loading} onScroll={onScroll}>
          <div className="message-spacer" style={{ height: state.messages.length * ROW }}><div className="message-window" style={{ transform: `translateY(${start * ROW}px)` }}>
            {visible.map(message => <article key={message.id} className="message-row" data-message-id={message.id}>
              <div className={`avatar${message.sender === '系統通知' ? ' system' : ''}`}>{message.sender.slice(0, 1)}</div>
              <div className="message-content"><div className="message-meta"><strong>{message.sender}</strong><time dateTime={message.time}>{time(message.time)}</time><span>#{message.id.toLocaleString()}</span></div><p>{message.text}</p></div>
            </article>)}
          </div></div>
          {!state.messages.length && <p className="feed-empty">{state.loading ? '正在取得最新 100 筆訊息…' : '尚無訊息'}</p>}
        </div>
        <div className="feed-footer"><label><input type="checkbox" checked={state.autoFollow} onChange={e => update({ autoFollow: e.target.checked })}/>停在底部時自動跟隨</label><span>{state.messages.length.toLocaleString()} 筆已載入 · DOM 虛擬化</span></div>
      </section>
      <aside className="notification-panel">
        <div className="notification-heading"><span className="notification-icon">↗</span><h2>即時通知視窗</h2><span className="unread-pill">{unread} 未讀</span></div>
        <p className="note">本機模擬伺服器每 3 秒透過 SSE 推播一則新訊息。通知會持續更新。</p>
        <div className="notification-preview" aria-live="polite" aria-atomic="true">{state.preview ? <><small>最新訊息 · #{state.preview.id.toLocaleString()}</small><strong>{state.preview.sender}</strong><p>{state.preview.text}</p><time dateTime={state.preview.time}>{time(state.preview.time)}</time></> : <p>等待第一則推播…</p>}</div>
        <button className="primary notification-jump" disabled={state.loading || !state.messages.length} onClick={() => void load('latest', true)}>{unread ? `查看 ${unread.toLocaleString()} 則新訊息 ↓` : '前往最新訊息 ↓'}</button>
        <p className="note">閱讀舊訊息時不會自動跳動。點擊後只抓最新 100 筆，並將焦點移回訊息列表。</p>
        <hr/><h2>這次實際載入</h2><dl className="request-details"><div><dt>最後一頁</dt><dd>{state.lastPageSize} 筆 / {state.latency} ms</dd></div><div><dt>目前保留 ID</dt><dd>{range}</dd></div><div><dt>已收到推播事件</dt><dd>{state.pushes}</dd></div><div><dt>歷史資料總量</dt><dd>1,000,000 筆 + 即時訊息</dd></div></dl>
        <p className="note">可在 DevTools → Network 篩選 messages，查看每次 100 筆的請求與 events 推播。</p>
      </aside>
    </div>
  </main>;
}
