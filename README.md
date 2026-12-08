# Large List Rendering Demo

Vue 3 與 React 的即時訊息、分頁載入與虛擬列表示範。兩個前端提供相同的介面與操作，頁首標示使用的框架。

## 啟動

需要 Node.js 22.12 以上。建議使用 npm 與已提交的 package-lock.json：

```bash
npm ci
```

在兩個終端機分別啟動：

```bash
npm run dev:vue
```

```bash
npm run dev:react
```

- Vue 3：http://127.0.0.1:5173/
- React：http://127.0.0.1:5174/

即時訊息的 Mock API 與 SSE 由各自 Vite 伺服器提供，不需要另外啟動 3001，也不需要環境變數。兩個伺服器各自維護模擬訊息進度，重啟時重置。

## 訊息操作

- 初次 fetch 最新 100 筆；往上捲動或按「載入前 100 筆」再抓上一頁，保留閱讀位置。
- 伺服器每 3 秒透過 SSE 推播一則新訊息。停在底部時自動跟隨，可取消勾選。
- 閱讀歷史時保留位置，通知視窗持續更新最新預覽與未讀數。
- 點通知載入最新 100 筆、跳到底部，並將鍵盤焦點移回列表。
- 列表只渲染可視區及緩衝 DOM。百萬筆是可查詢的初始歷史量，不會一次下載或生成百萬個訊息物件。

頁面內整合 API 請求數、累計 fetch 筆數、DOM 訊息數、首次與最近 DOM 提交時間、FPS、分頁 Heap 估算及 Long Tasks。可展開查看五種策略與測試說明；本頁使用 Virtual 搭配滾動分頁。重新量測不清除訊息或改變位置；DOM 提交不等於實際繪製，部分瀏覽器不支援的指標會顯示「—」。

## 訊息 API

| 路徑                                           | 行為                                          |
| ---------------------------------------------- | --------------------------------------------- |
| `/messages-api/messages?limit=100`             | 最新 100 筆                                   |
| `/messages-api/messages?limit=100&before=<ID>` | 指定 ID 之前的 100 筆，伺服器每頁上限固定 100 |
| `/messages-api/events`                         | SSE 推播，支援自動重連                        |

通知是頁面內的通知視窗，無須瀏覽器通知權限。可在 DevTools → Network 篩選 messages 觀察分頁與 SSE。

## 建置與驗證

```bash
npm run build
npm run typecheck:core
npm test
```

`npm run build` 會先進行型別檢查，再建置兩個前端。production build 可搭配以下指令測試，先停止相同 port 的 dev server：

```bash
npm run preview --workspace=vue-demo
npm run preview --workspace=react-demo
```

Vite preview 也提供本機 Mock API；若只部署 dist 靜態檔案，需另外接上後端。此專案用於本機教學，沒有真實資料庫或正式訊息持久化。

## 教材閱讀與程式碼格式

先閱讀 [目前版本的程式碼導讀](docs/CODE_GUIDE.md)，再對照 Vue 與 React 的 MessageFeed。程式碼包含中文註解，說明狀態、游標分頁、捲動補償、SSE 重連、DOM 提交與效能量測。

```bash
# 修改後統一縮排與換行
npm run format
# 檢查是否符合教材格式
npm run format:check
```

專案固定 Prettier 版本，採 2 空格縮排、90 字元目標行寬；HTML、Vue 與 JSX 的多個屬性各自換行，方便逐段講解。formatter 不會改寫程式邏輯。

## 專案結構

- `apps/vue-demo`、`apps/react-demo`：相同操作的框架版本。
- `packages/shared/message-server.ts`：共用 Mock 分頁與 SSE 服務。
- `packages/shared/messages.css`：共用介面樣式。
- `packages/shared/src/message-performance.ts`：共用效能量測。
- `packages/shared/src/controller.ts`、`source.ts`、`virtual.ts`：原始五種策略與資料來源核心，保留供測試及教學。
- `server/`：原始商品資料 Mock API 與 benchmark，需使用時執行 `npm run dev:server`；訊息頁不依賴此服務。
- `tests/`：核心及原始 API 的 Node 測試。
- `docs/TUTORIAL.md`、`docs/LABS.md`：原始五策略教材；其中舊介面的控制項操作屬於先前設計，目前已由單頁訊息示範取代。
- [驗證紀錄](docs/VALIDATION.md)。
