# 目前版本驗證

2026-12-08，本機 Node.js v25.2.1、npm 11.6.2。

- npm 安裝完成，已產生 package-lock.json。
- Vue 與 React 完整 build、型別檢查通過。
- Chrome 實測兩個頁面：每次最多 100 筆、歷史閱讀位置保留、持續未讀通知、跳到最新與焦點移回、底部自動跟隨、虛擬 DOM、SSE 重連、手機無橫向溢出。
- 確認原始實驗分頁移除，框架標示可見，效能面板與重新量測保留位置。
- 核心與原始 API 自動測試 13/13 通過。
- 沒有將 FPS、Heap 或提交時間當作跨機器基準；畫面顯示本機即時量測。

以下保留初始交付時的歷史紀錄，其中「未能安裝／建置」等內容已由以上本機驗證取代；原介面的操作亦已更新。

---

# 交付驗證記錄

日期：2026-12-08。Node.js v22.16.0，npm 10.9.2；本次容器環境並非學員實際電腦。

## 已實際驗證

- `npm test`：13/13 通過，0 失敗（Node 內建 test runner，不需要第三方依賴）。
- `tsc -p tsconfig.core.json`：共用核心嚴格 TypeScript 型別檢查通過。
- 本機 HTTP Mock Server 啟動成功、健康檢查成功。
- 資料確定性、千萬筆邊界、分頁驗證、LRU 淘汰、在途頁去重、abort、虛擬捲動座標、Direct/Batch/Adaptive/Infinite 控制器生命週期均有自動測試。
- 控制器測試使用假 viewport 與 commit adapter，非真實瀏覽器 DOM 壓測。

## API 延遲實測

執行 `npm run bench:api -- 20 1000`，本機 HTTP 直接連線，循序請求 20 次，每次 1,000 筆，offset 均勻分布至資料尾端：

| 指標           |    實測 |
| -------------- | ------: |
| 請求次數       |      20 |
| 每次筆數       |   1,000 |
| 人工等待最小值 |   202ms |
| 人工等待最大值 |   289ms |
| Client p50     | 254.8ms |
| Client p95     | 294.3ms |
| Client 最大值  | 296.9ms |

這是一組小樣本、無負載的本機量測，包含 JSON parse，非正式服務 SLA；重跑可能不同。預設每次人工等待值為 200–300ms，不保證 client p95 <= 300ms。

## 未驗證／已知限制

1. npm registry DNS 在交付環境回傳 EAI_AGAIN，且沒有預裝 Vue/React/Vite。未能下載依賴、執行完整 Vue/React build、vue-tsc 或瀏覽器 end-to-end。未捏造 FPS/Heap/前端渲染耗時。請在學員電腦執行 `npm install && npm run build`、依 `LABS.md` 驗收兩個前端。
2. 沒有提供 lockfile/node_modules/dist；版本以相容 semver 範圍設定，第一次安裝需要網路，之後提交 lockfile 確保一致性。
3. 10M 指的是可尋址的資料全集，非伺服器記憶體常駐物件；無真實 DB、資料異動、排序、搜尋及授權。API 延遲以 timer 模擬。
4. 非虛擬最多 1M，且高風險模式需明確啟用；實際 DOM 壓測可能凍結。10M virtual 之實際瀏覽器捲動須手動驗收；壓縮捲動比例會降低每像素的精細度。
5. Adaptive 是以 commit cost 回饋控制下一批，並非可中斷的硬性 CPU 排程。DOM ack 非 paint；FPS/Heap/Long Tasks 不是跨瀏覽器標準跑分。
6. API Virtual 為固定列高、按需載入，遠端捲動可能短暫空白。無 skeleton 預取、可配置網路 timeout、retry、完整 accessibility 或正式資料表功能。教學延伸列於 LABS.md。
