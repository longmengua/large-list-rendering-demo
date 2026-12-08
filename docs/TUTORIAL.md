# 完整教學：百萬筆資料渲染與千萬筆 Mock API

## 1. 問題拆解

「有 1,000 萬筆資料」至少有四種不同意思：資料庫／API 可查詢的總數、前端已下載的資料數、JavaScript 保留的物件數、實際存在 DOM 的列數。把它們分開測量。

瀏覽器主執行緒處理 JS、框架 reconciliation、style/layout，以及 paint 前的相關工作。大批同步 JS 或 DOM 變更會延遲輸入、動畫與繪製。60Hz 的一個更新週期約 16.7ms，不代表全部時間都能給 JS。分批可讓瀏覽器在各批之間取得處理機會，卻不能保證 FPS 或解除最終記憶體壓力。

## 2. 整體架構與資料流

```mermaid
flowchart LR
  V[Vue 3] --> C[DemoController]
  R[React] --> C
  C --> S[DataSource]
  S --> L[Local O1 row generator]
  S --> P[Vite proxy /api]
  P --> N[Node Mock Server]
  N --> D[10M virtual rows]
  C --> M[DOM commit + metrics]
  M --> V
  M --> R
```

Vue 與 React 分別執行各自的 controller 實例，並非兩個頁面共用同一個 runtime。框架差異集中於視圖更新與 DOM 提交回報；共用排程、資料、快取、CSS 可降低比較變數。Monorepo 以 source import 共用 TypeScript，無需先發布 shared npm 套件。

## 3. Mock API：千萬筆資料如何生成

`server/index.mjs` 使用 Node.js `http.createServer`，沒有 Express 或資料庫。`data.ts` 的 `makeRow(index)` 以 index 推導 ID、name、price、status。資料固定、可重複、無需啟動時建立千萬物件。每個 request 僅生成該分頁的資料，時間與額外記憶體主要為 O(limit)（不含並發請求與序列化開銷）。

```js
const simulatedDelayMs = 200 + Math.floor(Math.random() * 101);
await delay(simulatedDelayMs, undefined, { signal: abort.signal });
const rows = makeRows(offset, Math.min(limit, TOTAL_ROWS - offset));
```

`setTimeout` 模擬非阻塞等待，不是在 CPU 上空轉 250ms。多請求可重疊等待。每次合法資料請求均勻抽樣整數 200–300ms（含端點）；健康檢查與無效請求不套延遲。實測 client wall time = 人工等待 + 排程 + 生成/序列化 + 網路/代理 + JSON parse，因此可以高於 300ms。這不是對 MySQL、ClickHouse 或任何實際 DB SLA 的承諾。

### API Contract

`GET /api/rows?offset=0&limit=1000`

| 欄位             | 定義                               |
| ---------------- | ---------------------------------- |
| offset           | 0-based，0–10,000,000，預設 0      |
| limit            | 1–10,000，預設 1,000               |
| total            | 固定 10,000,000                    |
| simulatedDelayMs | 人工等待值，不等於 RTT             |
| rows             | 實際回傳資料，最後一頁可少於 limit |

範例（示意延遲 250ms）：

```json
{
  "total": 10000000,
  "offset": 0,
  "limit": 2,
  "simulatedDelayMs": 250,
  "rows": [
    { "id": 1, "name": "Product 1", "price": 79.19, "status": "Active" },
    { "id": 2, "name": "Product 2", "price": 158.38, "status": "Active" }
  ]
}
```

`Server-Timing: mock;dur=250` 提供人工等待資訊。offset=10,000,000 會回傳空陣列；超過邊界、負數、小數、limit 超過上限均為 400；不存在路徑 404；非 GET 為 405。伺服器預設僅綁 localhost。關閉 HTTP response 會取消尚未完成的人工等待。

實際 DB 的深層 OFFSET 可能掃描大量資料，這個公式產生器則可直接定位任意索引，無法重現真實 DB 深分頁成本。正式交易明細通常採 keyset/cursor 分頁、穩定排序、唯一複合鍵與資料一致性策略；若需要跳任意 ID，需另外設計索引或定位 API。

## 4. 前端 DataSource

`source.ts` 暴露 `range(start,end)`，使用左閉右開區間 `[start,end)`。

- Local：直接以公式建立所需範圍，不配置全量陣列。
- API：固定 1,000 筆一頁，向下取整至 page offset；如 `[990,1010)` 需頁 0 和 1000，再切出 20 筆。
- LRU：最多保留 8 頁（約 8,000 筆快取資料；不含已渲染 block 與在途請求）。命中時移至 Map 尾端，超容量淘汰最舊的頁。
- 相同頁在途 Promise 共用，避免重複網路請求。
- 單次 range 以最多四頁一組並行，再進下一組；controller 的虛擬窗口請求串行且合併最新位置。不是所有獨立 DataSource 呼叫的全域限流器。
- AbortController：停止或重新執行時中止 fetch、拒絕舊 run 的結果；已提交 DOM 保留至 reset 或下一次 start。

百萬筆若頁大小 1,000，需 1,000 次 API 請求；串行人工等待期望約 250 秒，四併發理想約 62.5 秒（不含其他成本）。Batch size=500 時，通常每兩批命中同一頁，但不同頁仍逐次等待。Virtual 跳至最後幾列不需要下載前面全部資料。

## 5. Direct Rendering

```ts
const rows = await source.range(0, total);
await commit(run, { blocks: [{ id: 0, rows }], rendered: total });
```

實際實作在 `controller.ts` 的 `nextBatch`，Direct 選擇 `size=total`。Local 的 `Array.from` 本身也在主執行緒，數量極大時還未開始 DOM 提交就可能卡住。API Direct 需先完成全部分頁，才會一次提交。

用途：提供負面對照；從 10,000 筆逐步測試。不要把「總渲染時間較短」等同「使用者體感較好」。

## 6. Batch Rendering

```ts
while (next < total) {
  await frame(); // requestAnimationFrame
  const rows = await source.range(next, Math.min(next + batchSize, total));
  await commit(run, { blocks: [...blocks, { id: next, rows }] });
  // 更新下一批位置，檢查取消或暫停
}
```

每批前讓出控制權，並等待框架回報 DOM commit，再執行下一批。注意 rAF 在 paint 前被觸發，不能把 rAF 或 DOM commit 當作 paint 已經完成。背景分頁 rAF 通常被節流或暫停。

資料分為 immutable blocks，追加時只複製 block reference array，而不是每次複製所有 rows。Vue 與 React 都使用穩定 block keys，使舊區塊可以復用。block 數量仍增加、上層遍歷仍有成本，並非真正 O(1) append。若 batch=500、1,000,000 筆，約 2,000 批；理想每幀一批、60Hz 約 33.3 秒下限量級（不是保證，API/DOM/排程均會增加成本）。最終 DOM 仍有百萬列。

## 7. Time-Sliced / Adaptive Batch

本教材採自適應批次，不使用 `requestIdleCallback`，也不宣稱可中斷框架 render。每次 DOM 提交前後用 `performance.now()` 量時間，依據上一批成本調整下一批：

```ts
const factor = clamp(8 / commitCost, 0.5, 1.5);
batch = Math.round(clamp(batch * factor, minBatch, maxBatch));
```

起始最多 500 筆，最小通常 32（當設定上限更小則跟隨設定），上限最多 2,000 且不超使用者設定。目標約 8ms，若上一批耗時 16ms，下一批約減半；若只需 4ms，最多成長 1.5 倍。API 等待與資料生成不計入這個 feedback 指標；資料生成、layout/paint、GC 和系統負載仍可能造成卡頓。自適應是軟控制，不是 hard deadline。若想進一步練習，可在 local generation 內以 `performance.now()` 分段，或採 scheduler.postTask（需 feature detection），仍需控制 DOM commit 大小。

## 8. Virtual List：百萬筆核心方案

固定列高 32px，可視高 448px：14 筆可見，前後各 8 筆 buffer。正常捲動約 30 筆列 DOM；小數座標時可能 31 筆。上下邊界自然減少 buffer。

```text
logicalTop = scrollTop                    // 未壓縮時
start = max(0, floor(logicalTop / 32) - 8)
end = min(total, ceil((logicalTop + height) / 32) + 8)
```

外層 viewport `overflow:auto`；spacer 撐出捲動高度；window 絕對定位，只將 `[start,end)` 渲染到該座標。滾動事件透過 rAF 合併，避免每個 scroll event 都立即更新。每次 API window 載入完畢檢查 revision，已過時的回應不提交。快速捲動跨越遠端頁面可能短暫空白，這是有意呈現 200–300ms API 等待；正式產品應加入 skeleton、預取或區域快取。

### 超長捲動高度

若 1,000,000 × 32 = 32,000,000px，某些瀏覽器已接近或超過 CSS 尺寸限制；1,000 萬則是 320,000,000px，不應直接使用。`virtual.ts` 將實際 spacer 限制 8,000,000px。

```text
logicalRange = max(0, N * rowHeight - viewportHeight)
physicalRange = max(0, spacerHeight - viewportHeight)
logicalTop = scrollTop / physicalRange * logicalRange
translateY = scrollTop + start * rowHeight - logicalTop
```

跳轉時反向換算：

```text
scrollTop = clamp(index * rowHeight, 0, logicalRange)
            / logicalRange * physicalRange
```

如此在任意 physical scrollTop 都能定位邏輯視窗，底部能到達最後一筆。代價：超大資料集的原生滾輪每像素對應更多邏輯像素，逐列瀏覽精細度下降。可透過 ID 跳轉精準定位；正式系統宜考慮 cursor navigation、分段虛擬視窗或成熟套件。不同列高、展開詳情、固定欄、選取焦點、無障礙完整支援都超出本 MVP。

## 9. Infinite Scroll

接近 viewport 底部 160px 時，或按「載入下一批」，觸發下一批 range。`busy` 避免重複載入，所有已載入區塊仍保留。若初次批次筆數少到不需要捲動，可按按鈕載入。這個策略刻意不混入虛擬化，以展示持續捲動會讓 DOM 變多。正式應用通常把 Infinite Loading 與 Virtual Rendering 結合。

## 10. Vue 與 React 的實作差異

### Vue 3

```ts
const state = shallowRef(controller.getSnapshot());
controller.subscribe(() => {
  state.value = controller.getSnapshot();
});
watch(
  () => state.value.version,
  (v) => controller.committed(v),
  { flush: 'post' },
);
```

`shallowRef` 只追蹤 snapshot reference，避免深層代理大量 rows。每次 publish 都建立新 snapshot；舊 block/row reference 保持不變。`RowBlock.vue` 使用 `v-for` 與穩定 key。post-flush watch 在 Vue DOM 更新後回報版本，並在卸載時解除訂閱及停止請求。

### React

```tsx
const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
useLayoutEffect(() => controller.committed(state.version), [controller, state.version]);
const RowBlock = memo(function RowBlock({ block }: { block: Block }) {
  /* ... */
});
```

`useSyncExternalStore` 將共用 external store 接入 React；snapshot identity 必須穩定直至 publish。`useLayoutEffect` 在 DOM commit 後、paint 前回報版本。`memo` 在 block prop reference 未變時跳過舊區塊重新 render。教學程式不包 development StrictMode，避免其額外檢查影響對照。此 store update 偏同步，沒有專門展示 React concurrent rendering、startTransition 或 Suspense，勿用結果概括框架全部能力。

### 為什麼不用巨大 `slice().map()`？

`items.slice(0, visibleCount).map(...)` 每批都重新建立之前的整段元素，累積成本很大。以穩定區塊新增，仍須遍歷 block list，但可顯著減少舊列的重複 reconciliation。Vue 深層 reactive 巨型陣列同樣不必要。

## 11. 生命週期與競態

每次 start 建立新的 Run ID 和 AbortController。state 更新包含 version；框架 commit adapter 回報 version 才解除該批等待。取消會 abort 網路並解除等待，`active(run)` 檢查防止上一輪結果寫入本輪。暫停僅作用於 Batch/Adaptive 的批次邊界，已在途的一批可能完成；同步大任務不能被 JS 按鈕中斷。Virtual 中以 `wanted/handled` revision 合併最新捲動位置；慢請求可能需先完成，故不是立即取消每個舊視窗。Reset 清空 blocks、指標與位置；取消只保留當前畫面。切換表單設定要按開始才生效。

## 12. 指標的正確解讀

| 指標             | 量測                                               | 限制                                                       |
| ---------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| 首次 DOM 提交    | start 至第一批框架 commit ack                      | 包含資料等待；不等於 FCP 或 paint                          |
| 全部 DOM 提交    | start 至最後一批 commit ack 後                     | Virtual 永不全量提交，因此顯示 —；Infinite 未載完也顯示 —  |
| 最近 1 秒 FPS    | requestAnimationFrame 次數 / 時間                  | 近似更新率，不是實際每一幀都繪製                           |
| JS Heap          | performance.memory.usedJSHeapSize                  | 非標準估算，部分 Chromium 支援；不含全部 DOM/native memory |
| Long Tasks       | PerformanceObserver longtask，開始後 >=50ms 的任務 | 瀏覽器支援時可用；計數會持續至重置或取消；不是 TBT         |
| 最長 Long Task   | 已觀察 longtask 最大 duration                      | Observer 非同步，可能晚於完成狀態                          |
| DOM 資料列       | querySelectorAll('[data-row]').length              | 不是全部節點數，取樣本身有成本；累積模式可按測量更新       |
| API 請求數       | 實際啟動的 fetch                                   | 於批次提交／錯誤時同步，可能不即時顯示在途請求             |
| API 平均成功耗時 | fetch 開始至 JSON 解析完成，成功請求平均           | 含 proxy、網路、序列化、解析；失敗/取消不計平均            |
| API 快取頁數     | 當前 LRU 頁數                                      | 不含 DOM 保留的 rows 或在途頁                              |

要量 paint、layout、scripting、GC，使用 Chrome DevTools Performance trace；看整體記憶體用 Browser Task Manager、Memory heap snapshot。Performance 錄製本身增加開銷，報告應記載是否開啟 DevTools。

## 13. 正式系統的設計建議

交易所訂單、成交、帳務記錄等後台列表宜採伺服器端篩選/排序 + 分頁 API + 前端虛擬列表，不應下載千萬筆再進行前端排序。大量導出可在後端生成檔案並串流下載；即時更新可依可見範圍合併 WebSocket 增量、限頻更新 UI。複雜查詢需觀察 DB 索引、分頁一致性與 p95/p99，不能將此 Mock Server 人工延遲視為效能證據。
