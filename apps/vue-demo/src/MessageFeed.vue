<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import './messages.css';
import {
  MessagePerformanceMonitor,
  performanceCards,
} from '../../../packages/shared/src/message-performance.ts';
const monitor = new MessagePerformanceMonitor();
const performanceState = shallowRef(monitor.getSnapshot());
const perfCards = computed(() => performanceCards(performanceState.value));
let unsubscribePerformance: (() => void) | undefined;

// 頁面資料流：取得最新 100 筆 → 捲動載入歷史 → SSE 更新通知。
// Message 是單則訊息，Page 是游標分頁 API 的回應；latest 是伺服器最新 ID。
interface Message {
  id: number;
  sender: string;
  text: string;
  time: string;
}

interface Page {
  messages: Message[];
  latest: number;
  hasMore: boolean;
}

// 固定列高必須與共用 CSS 的 .message-row 一致，否則捲動定位會產生偏移。
const ROW = 88;
const viewport = ref<HTMLElement>();
const messages = ref<Message[]>([]);
const scrollTop = ref(0);
const height = ref(520);

// following 代表「使用者目前在底部」；autoFollow 是使用者是否允許自動跟隨。
// 兩者分開，才能在向上讀歷史時停住畫面，又保留使用者的偏好。
const following = ref(true);
const autoFollow = ref(true);
const loading = ref(false);
const hasMore = ref(true);
const error = ref('');
const connected = ref(false);

// latest 隨推播前進，readId 只在讀到底部時前進。
// 本教材 ID 連續且不刪除訊息，因此可用兩者相減得到未讀數。
const latest = ref(0);
const readId = ref(0);
const preview = ref<Message>();
const requests = ref(0);
const received = ref(0);
const pushes = ref(0);
const lastPageSize = ref(0);
const latency = ref(0);
const unread = computed(() => Math.max(0, latest.value - readId.value));

// 虛擬列表：由 scrollTop / 列高換算起始列，上方多留 5 列緩衝。
// messages 保存已下載資料；visible 才是實際交給 Vue 建立 DOM 的小範圍。
const start = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW) - 5));
const visible = computed(() =>
  messages.value.slice(start.value, start.value + Math.ceil(height.value / ROW) + 10),
);
const range = computed(() =>
  messages.value.length
    ? `${messages.value[0].id.toLocaleString()} – ${messages.value.at(-1)!.id.toLocaleString()}`
    : '尚未載入',
);
let events: EventSource | undefined;
let resize: ResizeObserver | undefined;
let disposed = false;
const abort = new AbortController();

function time(value: string) {
  return new Date(value).toLocaleString('zh-TW', { hour12: false });
}

/** 等 Vue 更新 DOM 後才讀 scrollHeight；主動點通知時也將鍵盤焦點移回列表。 */
async function bottom(focus = false) {
  await nextTick();
  if (!viewport.value) return;
  viewport.value.scrollTop = viewport.value.scrollHeight;
  scrollTop.value = viewport.value.scrollTop;
  following.value = true;
  readId.value = Math.max(readId.value, messages.value.at(-1)?.id ?? 0);
  if (focus) viewport.value.focus({ preventScroll: true });
}

/**
 * latest 取代目前資料並回到底部；older 把上一頁接到陣列前方。
 * loading 防止捲動事件連續觸發重複請求；before 排除當前最舊 ID，避免跨頁重複。
 */
async function load(kind: 'latest' | 'older', focus = false) {
  if (loading.value || (kind === 'older' && !hasMore.value)) return;
  loading.value = true;
  error.value = '';
  const before = messages.value[0]?.id;
  const oldTop = viewport.value?.scrollTop ?? 0;
  try {
    const begin = performance.now();
    requests.value++;
    const response = await fetch(
      `/messages-api/messages?limit=100${kind === 'older' && before ? `&before=${before}` : ''}`,
      { signal: abort.signal, cache: 'no-store' },
    );
    if (!response.ok) throw new Error(`載入失敗（HTTP ${response.status}）`);
    const page: Page = await response.json();
    if (disposed) return;
    latency.value = Math.round(performance.now() - begin);
    lastPageSize.value = page.messages.length;
    received.value += page.messages.length;
    latest.value = Math.max(latest.value, page.latest);
    hasMore.value = page.hasMore;

    // API 耗時包含 fetch 與 JSON 解析；以下另計 Vue 更新與 DOM 提交的耗時。
    const commitStarted = performance.now();
    if (kind === 'older') {
      messages.value = [...page.messages, ...messages.value];
      following.value = false;

      // 在前方插入 N 列後，原本訊息會下移 N × 列高。
      // 同步增加 scrollTop，再等 DOM 更新，才能維持同一則訊息的畫面位置。
      scrollTop.value = oldTop + page.messages.length * ROW;
      await nextTick();
      if (viewport.value) viewport.value.scrollTop = scrollTop.value;
    } else {
      messages.value = page.messages;
      await bottom(focus);
    }
    await nextTick();
    monitor.committed(commitStarted);
  } catch (e) {
    if (!disposed) error.value = e instanceof Error ? e.message : '無法連線，請重試';
  } finally {
    loading.value = false;
  }
}

/** 底部保留 40px 容差；向上接近 200px 邊界時，才預先載入歷史。 */
function onScroll() {
  const el = viewport.value;
  if (!el) return;
  const previous = scrollTop.value;
  scrollTop.value = el.scrollTop;
  following.value = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  if (following.value)
    readId.value = Math.max(readId.value, messages.value.at(-1)?.id ?? 0);
  if (el.scrollTop < 200 && el.scrollTop < previous) void load('older');
}

/** SSE 是伺服器主動送來的事件，不是每 3 秒重新 fetch 整頁資料。 */
function openStream() {
  events = new EventSource('/messages-api/events');
  events.onopen = () => {
    connected.value = true;
  };
  events.onerror = () => {
    connected.value = false;
  };
  events.onmessage = (event) => {
    const update: { latest: number; message: Message } = JSON.parse(event.data);
    latest.value = Math.max(latest.value, update.latest);
    preview.value = update.message;
    pushes.value++;

    // 通知永遠先更新；閱讀歷史或關閉自動跟隨時，不修改列表與捲動位置。
    if (!messages.value.length || loading.value || !following.value || !autoFollow.value)
      return;
    const last = messages.value.at(-1)!.id;

    // 重連可能重送同一則事件。舊 ID 忽略；ID 不連續則重抓最新一頁來補上缺口。
    if (update.message.id <= last) return;
    if (update.message.id !== last + 1) {
      void load('latest');
      return;
    }
    const commitStarted = performance.now();
    messages.value.push(update.message);

    // 持續停在底部時最多保留 2,000 筆，避免無人操作卻不斷增加記憶體。
    // 手動載入歷史的資料則隨使用者閱讀累積；DOM 仍由 visible 限制。
    if (messages.value.length > 2000)
      messages.value.splice(0, messages.value.length - 2000);
    void bottom()
      .then(() => nextTick())
      .then(() => {
        if (!disposed) monitor.committed(commitStarted);
      });
  };
}

// 掛載後 DOM 才存在，因此在這裡啟動尺寸觀察、效能量測與初次請求。
onMounted(async () => {
  if (viewport.value) {
    unsubscribePerformance = monitor.subscribe(() => {
      performanceState.value = monitor.getSnapshot();
    });
    monitor.start(viewport.value);
    resize = new ResizeObserver(() => {
      height.value = viewport.value?.clientHeight ?? 520;
    });
    resize.observe(viewport.value);
  }
  await load('latest');
  if (!disposed) openStream();
});

// 離開頁面時停止請求、SSE 與觀察器，避免背景資源繼續運作。
onBeforeUnmount(() => {
  disposed = true;
  unsubscribePerformance?.();
  monitor.dispose();
  abort.abort();
  events?.close();
  resize?.disconnect();
});
</script>
<template>
  <main class="message-demo">
    <header class="feed-header">
      <div>
        <p class="eyebrow">
          LIVE MESSAGE LAB
          <span class="framework-badge">Vue 3</span>
        </p>
        <h1>訊息持續更新，閱讀不被打斷</h1>
        <p class="muted">
          百萬筆歷史訊息，每次只 fetch 100 筆。往上捲讀歷史，點通知回到最新。
        </p>
      </div>
      <span
        class="connection"
        :class="{ online: connected }"
      >
        ● {{ connected ? '推播已連線' : '連線中 · 自動重連' }}
      </span>
    </header>
    <div
      class="feed-stats"
      aria-label="實際請求統計"
    >
      <div>
        <small>每次 API 上限</small>
        <strong>
          100
          <small>筆</small>
        </strong>
      </div>
      <div>
        <small>已發送請求</small>
        <strong>
          {{ requests }}
          <small>次</small>
        </strong>
      </div>
      <div>
        <small>累計 fetch 筆數</small>
        <strong>{{ received.toLocaleString() }}</strong>
      </div>
      <div>
        <small>目前 DOM 訊息</small>
        <strong>{{ visible.length }}</strong>
      </div>
    </div>
    <!-- 效能資訊與訊息操作共存；量測只描述本次瀏覽器，不代表固定跑分。 -->
    <details
      class="performance-panel"
      open
    >
      <summary>
        即時效能與實驗資訊
        <span>Vue 3 · API 分頁 · Virtual 虛擬列表</span>
      </summary>
      <div class="performance-body">
        <div class="performance-metrics">
          <div
            v-for="[name, value] in perfCards"
            :key="name"
          >
            <small>{{ name }}</small>
            <strong>{{ value }}</strong>
          </div>
        </div>
        <div class="performance-actions">
          <p class="note">
            資料來源：本機 Mock API · 每頁 100 筆 · 初始歷史 100 萬筆 · 列高 88px ·
            上下緩衝各 5 列
          </p>
          <button @click="monitor.reset()">重新量測效能</button>
        </div>
        <p class="note">
          首次提交含初次載入等待；DOM 提交不等於瀏覽器繪製。FPS 為最近取樣，Heap
          是整個分頁估算；不支援的指標顯示「—」。重新量測保留目前訊息與位置，首次提交會在下一次訊息更新後重新計算。
        </p>
        <details class="strategy-notes">
          <summary>渲染策略與測試方式</summary>
          <p class="note">
            目前使用 Virtual 搭配每頁 100
            筆的滾動載入。百萬筆是歷史資料總量，並非一次下載或建立百萬個 DOM。
          </p>
          <dl>
            <div>
              <dt>Direct｜一次渲染</dt>
              <dd>全部提交，資料多時會阻塞主執行緒。</dd>
            </div>
            <div>
              <dt>Batch｜固定分批</dt>
              <dd>分批追加，但最終 DOM 仍隨資料量增加。</dd>
            </div>
            <div>
              <dt>Time-sliced｜自適應分批</dt>
              <dd>依提交成本調整批次，仍會累積 DOM。</dd>
            </div>
            <div>
              <dt>Virtual｜本頁使用</dt>
              <dd>只保留可視區與緩衝 DOM，捲動時替換內容。</dd>
            </div>
            <div>
              <dt>Infinite｜滾動載入</dt>
              <dd>接近邊界時再 fetch；本頁與 Virtual 搭配避免 DOM 膨脹。</dd>
            </div>
          </dl>
          <p class="note">
            測試：向上捲動累積歷史，觀察 API 次數、累計筆數及
            DOM；停在歷史位置等待通知，再點「查看新訊息」。DevTools → Network 可確認每頁
            100 筆；Performance 可查看實際繪製成本。
          </p>
        </details>
      </div>
    </details>
    <div class="feed-layout">
      <section
        class="feed-panel"
        aria-label="訊息列表"
      >
        <div class="feed-toolbar">
          <div>
            <h2>測試訊息頻道</h2>
            <small>
              {{ following && autoFollow ? '正在跟隨最新訊息' : '閱讀位置已保留' }}
            </small>
          </div>
          <button
            :disabled="loading"
            @click="load('latest', true)"
          >
            跳到最新
            <span v-if="unread">({{ unread }})</span>
          </button>
        </div>
        <div class="history-toolbar">
          <button
            :disabled="loading || !hasMore"
            @click="load('older')"
          >
            {{ loading ? '載入中…' : hasMore ? '↑ 載入前 100 筆' : '已到第一則訊息' }}
          </button>
          <small>向上捲動會自動載入</small>
        </div>
        <div
          v-if="error"
          class="feed-error"
          role="alert"
        >
          {{ error }}
          <button
            :disabled="loading"
            @click="load(messages.length ? 'older' : 'latest')"
          >
            重試
          </button>
        </div>
        <div
          ref="viewport"
          class="message-viewport"
          tabindex="0"
          aria-label="訊息歷史，可使用方向鍵捲動"
          :aria-busy="loading"
          @scroll.passive="onScroll"
        >
          <!-- spacer 提供完整高度；window 以位移定位，只產生可視區的訊息 DOM。 -->
          <div
            class="message-spacer"
            :style="{ height: messages.length * ROW + 'px' }"
          >
            <div
              class="message-window"
              :style="{ transform: `translateY(${start * ROW}px)` }"
            >
              <article
                v-for="message in visible"
                :key="message.id"
                class="message-row"
                :data-message-id="message.id"
              >
                <div
                  class="avatar"
                  :class="{ system: message.sender === '系統通知' }"
                >
                  {{ message.sender.slice(0, 1) }}
                </div>
                <div class="message-content">
                  <div class="message-meta">
                    <strong>{{ message.sender }}</strong>
                    <time :datetime="message.time">{{ time(message.time) }}</time>
                    <span>#{{ message.id.toLocaleString() }}</span>
                  </div>
                  <p>{{ message.text }}</p>
                </div>
              </article>
            </div>
          </div>
          <p
            v-if="!messages.length"
            class="feed-empty"
          >
            {{ loading ? '正在取得最新 100 筆訊息…' : '尚無訊息' }}
          </p>
        </div>
        <div class="feed-footer">
          <label>
            <input
              type="checkbox"
              v-model="autoFollow"
            />
            停在底部時自動跟隨
          </label>
          <span>{{ messages.length.toLocaleString() }} 筆已載入 · DOM 虛擬化</span>
        </div>
      </section>
      <!-- aria-live 只宣告通知摘要，避免整個訊息列表持續打斷輔助閱讀。 -->
      <aside class="notification-panel">
        <div class="notification-heading">
          <span class="notification-icon">↗</span>
          <h2>即時通知視窗</h2>
          <span class="unread-pill">{{ unread }} 未讀</span>
        </div>
        <p class="note">本機模擬伺服器每 3 秒透過 SSE 推播一則新訊息。通知會持續更新。</p>
        <div
          class="notification-preview"
          aria-live="polite"
          aria-atomic="true"
        >
          <template v-if="preview">
            <small>最新訊息 · #{{ preview.id.toLocaleString() }}</small>
            <strong>{{ preview.sender }}</strong>
            <p>{{ preview.text }}</p>
            <time :datetime="preview.time">{{ time(preview.time) }}</time>
          </template>
          <p v-else>等待第一則推播…</p>
        </div>
        <button
          class="primary notification-jump"
          :disabled="loading || !messages.length"
          @click="load('latest', true)"
        >
          {{ unread ? `查看 ${unread.toLocaleString()} 則新訊息 ↓` : '前往最新訊息 ↓' }}
        </button>
        <p class="note">
          閱讀舊訊息時不會自動跳動。點擊後只抓最新 100 筆，並將焦點移回訊息列表。
        </p>
        <hr />
        <h2>這次實際載入</h2>
        <dl class="request-details">
          <div>
            <dt>最後一頁</dt>
            <dd>{{ lastPageSize }} 筆 / {{ latency }} ms</dd>
          </div>
          <div>
            <dt>目前保留 ID</dt>
            <dd>{{ range }}</dd>
          </div>
          <div>
            <dt>已收到推播事件</dt>
            <dd>{{ pushes }}</dd>
          </div>
          <div>
            <dt>歷史資料總量</dt>
            <dd>1,000,000 筆 + 即時訊息</dd>
          </div>
        </dl>
        <p class="note">
          可在 DevTools → Network 篩選 messages，查看每次 100 筆的請求與 events 推播。
        </p>
      </aside>
    </div>
  </main>
</template>
