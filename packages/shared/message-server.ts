import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import type { ServerResponse } from 'node:http';

/**
 * Vue / React 共用的本機 Vite 外掛，同時支援 dev 與 preview。
 * 百萬筆歷史以 ID 即時計算，只有被請求的 100 筆會產生物件。
 * 每個 Vite 程序各自維護 latest；這是教學 Mock，重啟後不保留訊息。
 */
export function messageServer(): Plugin {
  let latest = 1_000_000;
  const epoch = Date.now();
  const clients = new Set<ServerResponse>();
  const senders = ['林小安', '陳怡君', '王志明', '系統通知'];
  const texts = [
    '新的測試訊息已送達，點擊通知即可查看。',
    '資料更新完成，可以繼續往上閱讀歷史訊息。',
    '這是一則即時推播，用來測試捲動與未讀通知。',
    '新的活動消息，祝你今天工作順利！',
  ];

  // 同一 ID 對應固定作者與文字；以啟動時刻為基準推算訊息時間。
  const message = (id: number) => ({
    id,
    sender: senders[id % 4],
    text: texts[id % 4],
    time: new Date(epoch + (id - 1_000_000) * 3000).toISOString(),
  });
  const middleware = (server: ViteDevServer | PreviewServer) => {
    // 每 3 秒產生一個新 ID，向所有持續連線的瀏覽器推播同一則訊息。
    const timer = setInterval(() => {
      latest++;
      for (const client of clients)
        client.write(`data: ${JSON.stringify({ latest, message: message(latest) })}\n\n`);
    }, 3000);
    server.httpServer?.once('close', () => {
      clearInterval(timer);
      for (const client of clients) client.end();
      clients.clear();
    });
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url || '/', 'http://localhost');

      // SSE 使用持續開啟的 HTTP 回應；每個 data 事件必須以兩個換行結尾。
      if (url.pathname === '/messages-api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        // retry 告訴 EventSource 斷線後等待 2 秒重連；先送最新快照以處理缺漏。
        res.write(
          `retry: 2000\ndata: ${JSON.stringify({ latest, message: message(latest) })}\n\n`,
        );
        clients.add(res);

        // 使用者關閉頁面時移除連線，避免伺服器保留已失效的 response。
        res.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname !== '/messages-api/messages') {
        next();
        return;
      }

      // before 是不包含端點的游標：例如 before=201，回傳 ID 101～200。
      const before = Number(url.searchParams.get('before') ?? latest + 1);
      if (!Number.isSafeInteger(before) || before < 1 || before > latest + 1) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '無效的訊息游標' }));
        return;
      }
      const end = before - 1;

      // 頁面大小固定最多 100；即使 query 傳入更大的 limit 也不會整批下載歷史。
      const start = Math.max(1, end - 99);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          messages: Array.from({ length: end ? end - start + 1 : 0 }, (_, i) =>
            message(start + i),
          ),
          latest,
          hasMore: start > 1,
        }),
      );
    });
  };
  return {
    name: 'local-message-push',
    configureServer: middleware,
    configurePreviewServer: middleware,
  };
}
