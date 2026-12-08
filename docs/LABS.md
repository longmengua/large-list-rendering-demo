# 教學實驗與驗收

## 0. 實驗控制變數

使用相同電腦、瀏覽器版本、縮放 100%、相同 viewport、電源模式、資料量與 batch；一次只跑一個前端，避免背景分頁節流或共用 CPU/記憶體影響。正式比較使用 production build/preview。每組至少 3–5 次，記錄中位數及範圍。不要拿單次測試宣稱 Vue 比 React 快或相反。資料量越大越危險；先 1 萬、5 萬、10 萬，再考慮 100 萬，必要時強制結束獨立測試分頁。

## 1. API：量測千萬筆中的任意區間

啟動 server 後執行 `npm run bench:api -- 20 1000`。腳本在 0 至資料尾端均勻選取 offset，逐次請求，輸出人工延遲 min/max、實測 p50/p95/max。改用 `20 10000` 比較 payload 增大後的延遲。瀏覽器 Network 查看 Server-Timing、Response size、Timing；測試 `/api/rows?offset=9999990&limit=1000` 應回傳 10 列、末尾 ID=10000000；`limit=10001` 應 400。

## 2. Direct vs Batch（Local）

- 10,000 筆 Direct：觀察首次 DOM 提交與全部時間幾乎相同、DOM 最終 10,000 列。
- 同樣 10,000 筆 Batch、batch=500：觀察首次提交、全部提交、滾動操作與長任務；最終同樣 10,000 列。
- 改 batch=100、1000、2000，分析吞吐和交互性。測試中按暫停、繼續、取消；取消後數量不應持續增加（同步任務或在途批次可能先完成）。
- 擴充到 50,000 或 100,000 筆，觀察 Heap 與瀏覽器 Task Manager。

問題：為何 Batch 首次通常更快，但總耗時可能更長？為何 Batch 最終 Heap 未必更小？

## 3. Adaptive Batch

相同 100,000 筆 Local，Batch=1000 與 Time-sliced 上限 1000 對比。用 DevTools Performance trace 觀察批次長度，查看 `controller.ts` 的 `r.batch`（可在開發模式設 breakpoint，但不要將暫停 debugger 的結果用於 benchmark）。應理解 8ms 是 feedback 目標，並非每幀保證。

練習：把目標改 4ms、12ms，測量總時間與長任務。不要同時修改其他變數。

## 4. 百萬／千萬 Virtual

| 資料來源 |     資料量 | 操作                             | 期待行為（非實測數字）              |
| -------- | ---------: | -------------------------------- | ----------------------------------- |
| Local    |  1,000,000 | 頂端 → 中段 ID 500000 → 最後一筆 | DOM 通常不超 31 列，末尾 ID 1000000 |
| Local    | 10,000,000 | 跳 ID 9000000、最後一筆          | DOM 仍有界，無全量陣列              |
| API      |  1,000,000 | 首次、同一頁內滾動               | 首次含 API 延遲；頁內快取命中       |
| API      | 10,000,000 | 快速跳三個遠端 ID                | 最終顯示最新窗口；不必抓完整資料    |
| API      | 10,000,000 | 連續跳跨過 9 個不同頁            | LRU 最多 8 頁；回舊頁可能重新請求   |

在 Console 可驗證：`document.querySelectorAll('[data-row]').length`。注意 DOM node 包含每列 4 個 span，不能把列數當全部節點數。最後一筆驗證：`document.querySelector('[data-id="10000000"]') !== null`。ID 跳轉通常讓目標出現在可見區，而非保證位於第一列（資料尾端需 clamp）。

## 5. Infinite Scroll

設定 API / 1,000,000 / Infinite / 500；首次 500，滑至底部後再 500，持續觀察 DOM 增加。也可按「載入下一批」。比較 Virtual 同樣資料量的 DOM 列數、API 請求量及快取。結論應建立在實際量測：lazy loading 減少首次資料量，virtualization 控制 DOM 上限。

## 6. 高風險壓測（選修）

僅在可承受 OOM／分頁凍結的獨立環境執行。先 Batch/Adaptive 10 萬，確認安全，再以高風險 checkbox 解鎖 100 萬。Direct 100 萬不是必要驗收項；可能完全無法操作取消。記錄瀏覽器是否崩潰、是否出現 OOM，不應硬跑到完成。非虛擬模式刻意限制最多 100 萬；10M 使用 Virtual。

## 7. 手動驗收清單（Vue、React 各執行一遍）

- [ ] npm/pnpm 安裝成功；兩個 production build 通過。
- [ ] 首頁渲染、表單切換、指標卡與表格無 console error。
- [ ] Direct 1 萬筆 ID 不重複，DOM 1 萬列，complete 顯示。
- [ ] Batch 1 萬筆與 Adaptive 正常完成；暫停/繼續有效。
- [ ] Infinite 在接近底部時載入，按鈕也可載入，不重複 ID。
- [ ] Virtual 1M/10M 可從頂端、中央至尾端，實際 DOM 列數有界。
- [ ] API 模式可載入，頁內命中快取；跨頁資料正確。
- [ ] 快速切換新 run、取消、重置不被舊 API 回應覆蓋。
- [ ] 停止 server 時 API 模式顯示錯誤；重啟 server 後可重新測試。
- [ ] 非虛擬 10M 有保護提示；超過門檻未勾選時拒絕。
- [ ] 觀察 Long Tasks/Heap，不支援顯示 — 而非 0。
- [ ] 以 production preview 重複效能比較。

## 8. 課堂記錄表（自行填寫，沒有預造跑分）

| 框架 / 版本 | 來源  | 策略    |        N | Batch | 首次 ms | 完成 ms | 最低觀察 FPS | Long Tasks | Heap MiB | DOM 列 | API p50/p95 或平均 | 結果 |
| ----------- | ----- | ------- | -------: | ----: | ------: | ------: | -----------: | ---------: | -------: | -----: | ------------------ | ---- |
| Vue         | Local | Direct  |    10000 |     — |         |         |              |            |          |        | —                  |      |
| Vue         | Local | Batch   |    10000 |   500 |         |         |              |            |          |        | —                  |      |
| Vue         | API   | Virtual | 10000000 |     — |         |       — |              |            |          |        |                    |      |
| React       | Local | Direct  |    10000 |     — |         |         |              |            |          |        | —                  |      |
| React       | Local | Batch   |    10000 |   500 |         |         |              |            |          |        | —                  |      |
| React       | API   | Virtual | 10000000 |     — |         |       — |              |            |          |        |                    |      |

## 9. 延伸作業

1. 實作動態列高：維護累積高度索引，透過 binary search 找起始列；處理 ResizeObserver 與 scroll anchoring。
2. Virtual API 預取：依滾動方向預取下一頁，限制全域併發，取消過時請求，增加 skeleton。
3. 將 Infinite + Virtual 結合，限制快取和 DOM 數量；增加重試/錯誤提示與 API timeout。
4. 新增 API cursor 模式並對比 offset 模式的正確性；真實 DB 壓測需另建環境與索引。
5. 將 Mock API 延遲改成可設定分布、加入錯誤率，測試重試及抖動；僅本機使用。
6. 引入 Playwright，對 Vue/React 共用驗收腳本，加入 CI；勿以 CI 絕對 FPS 做脆弱斷言。
