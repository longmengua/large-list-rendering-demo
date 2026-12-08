# 程式碼導讀：從一次請求到即時訊息

這份導讀對應目前的單頁介面。建議先操作畫面，再同時打開 Vue 與 React 的 MessageFeed，沿著下面的順序比較。

## 1. 先認識檔案責任

| 檔案                                                        | 閱讀重點                                   |
| ----------------------------------------------------------- | ------------------------------------------ |
| `apps/vue-demo/src/main.ts`、`apps/react-demo/src/main.tsx` | 應用掛載入口與基礎樣式                     |
| `apps/*/src/App.*`                                          | 單頁入口，交給 MessageFeed 呈現            |
| `apps/vue-demo/src/MessageFeed.vue`                         | Vue 狀態、computed、nextTick 與生命週期    |
| `apps/react-demo/src/MessageFeed.tsx`                       | React state、ref、layout effect 與生命週期 |
| `packages/shared/message-server.ts`                         | 固定 100 筆游標分頁、SSE 與按需產生資料    |
| `packages/shared/messages.css`                              | 相同介面樣式，以及虛擬列表需要的固定列高   |
| `packages/shared/src/message-performance.ts`                | 共用效能量測與快照訂閱                     |

## 2. 第一次載入：100 萬是歷史量，不是請求量

1. 元件掛載後取得 viewport DOM，啟動尺寸觀察與效能量測。
2. `load('latest')` 呼叫 `/messages-api/messages?limit=100`。
3. 伺服器以最新 ID 計算最多 100 筆資料；不先建立百萬筆陣列。
4. 前端保存這一頁，等待框架提交 DOM，才將捲軸移到底部。
5. 建立 EventSource，後續透過 SSE 持續收取新訊息。

`loading` 防止重複分頁請求，AbortController 在元件卸載時取消進行中的 fetch。

## 3. 虛擬列表：資料與 DOM 分開看

`messages` 是已下載的資料，`visible` 是目前交給框架渲染的小段資料。

- 固定列高 `ROW = 88`，必須與 CSS 的 `.message-row` 高度一致。
- 起始索引由 `floor(scrollTop / ROW)` 計算，再往前保留 5 列緩衝。
- `message-spacer` 提供全部已載入資料的高度，讓捲軸維持正確範圍。
- `message-window` 用 `translateY(start * ROW)` 將少量 DOM 放到正確位置。

因此，下載的筆數可以增加，DOM 數量主要仍取決於 viewport 與緩衝大小。這不表示資料記憶體完全固定：手動載入的歷史仍會累積；自動跟隨時最多保留 2,000 筆。教材中的固定列高也代表長文字採單行截斷；動態列高需要另外量測與定位。

## 4. 往上載入：維持原本的閱讀位置

`load('older')` 使用目前最舊 ID 作為 `before`，取得不包含該 ID 的前 100 筆。

假設目前訊息在畫面頂部，前方插入 100 列後，原訊息的資料位置會向下移動 `100 × 88 = 8,800px`。前端必須同步增加 scrollTop，才能讓使用者眼前仍是同一則訊息。

Vue 先更新虛擬視窗狀態，再等 nextTick 後設定 DOM 的 scrollTop。React 先記錄 pendingScroll，再於 useLayoutEffect 執行補償。

## 5. 推播與未讀：先更新通知，再決定是否跟隨

SSE 每 3 秒送一則訊息；不是每 3 秒重新 fetch 100 筆。

- `following`：使用者是否停在列表底部。
- `autoFollow`：使用者是否允許底部自動跟隨。
- `latest`：伺服器已知的最新 ID。
- `readId`：使用者已讀到的 ID。

推播先更新最新預覽與未讀數；只有停在底部且允許跟隨時，才追加訊息並捲到底部。讀歷史時列表維持位置，點通知則重新取得最新 100 筆、回到底部並移回鍵盤焦點。

本教材的 ID 連續且不刪除，因此未讀可用 `latest - readId` 計算。正式產品若有刪除、過濾或多頻道，需要由服務端提供可靠的未讀狀態。

EventSource 會自動重連。重送的舊 ID 會被忽略；收到不連續的新 ID 時，前端重新取得最新一頁，避免直接拼接出有缺口的列表。

## 6. 比較 Vue 與 React 的更新時機

| 目的                   | Vue                     | React                               |
| ---------------------- | ----------------------- | ----------------------------------- |
| 讓畫面更新             | `ref`、`computed`       | `useState`                          |
| 非同步回呼取得最新狀態 | 讀取 ref 的 `.value`    | 從同步更新的 `model.current` 讀取   |
| 等 DOM 提交再設定捲動  | `await nextTick()`      | 記錄意圖後於 `useLayoutEffect` 執行 |
| 訂閱共用效能快照       | 訂閱後寫入 `shallowRef` | `useSyncExternalStore`              |
| 關閉請求與觀察器       | `onBeforeUnmount`       | `useEffect` 的清理函式              |

React 的 `setState` 不會立即改變目前回呼中的 state。`update` 同時更新 model ref 與 state，讓初次掛載時建立的 SSE 回呼也能讀到最新資料；ref 本身不負責觸發畫面更新。

## 7. 正確解讀效能數字

- API 耗時包含 fetch 等待與 JSON 解析。
- 首次 DOM 提交從量測器啟動算起，包含初次 API 等待。
- 最近 DOM 提交包含框架排程及 DOM 更新，不代表已完成瀏覽器繪製。
- FPS 透過 requestAnimationFrame 取樣；背景分頁會受瀏覽器節流影響。
- Heap 是整個分頁的估算，不是此元件獨占用量，也不是跨瀏覽器標準。
- Long Tasks 依瀏覽器支援提供；不支援或尚未取樣時顯示「—」。

「重新量測效能」只重設基準與取樣資料，不清除訊息、不移動閱讀位置。下一次 DOM 更新才會重新填入首次提交值。

## 8. 課堂操作與檢查

1. 打開 Network，篩選 messages，確認初次回應最多 100 筆。
2. 往上捲動，觀察 before 游標、累計 fetch 筆數與 DOM 數量。
3. 停在歷史位置等待推播，確認未讀增加且位置不變。
4. 點通知，確認只載入最新一頁並回到底部。
5. 取消自動跟隨，觀察通知與列表更新分開運作。
6. 切換離線再恢復，觀察 SSE 重連與最新一頁恢復。

格式與驗證指令：

```bash
npm run format
npm run format:check
npm run build
npm run typecheck:core
npm test
```

原始五策略核心仍位於 `controller.ts`、`source.ts`、`virtual.ts`，供進階比較排程、LRU 與超長捲軸使用。它們的商品 API 每頁 1,000 筆，與訊息頁固定 100 筆的服務不同；原始核心測試也不等於真實瀏覽器互動測試。
