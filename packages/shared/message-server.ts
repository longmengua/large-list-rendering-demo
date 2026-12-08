import type { Plugin, ViteDevServer, PreviewServer } from 'vite';
import type { ServerResponse } from 'node:http';

// Generate history on demand; no million-message array is allocated.
export function messageServer(): Plugin {
  let latest = 1_000_000;
  const epoch = Date.now();
  const clients = new Set<ServerResponse>();
  const senders = ['林小安', '陳怡君', '王志明', '系統通知'];
  const texts = ['新的測試訊息已送達，點擊通知即可查看。', '資料更新完成，可以繼續往上閱讀歷史訊息。', '這是一則即時推播，用來測試捲動與未讀通知。', '新的活動消息，祝你今天工作順利！'];
  const message = (id: number) => ({ id, sender: senders[id % 4], text: texts[id % 4], time: new Date(epoch + (id - 1_000_000) * 3000).toISOString() });
  const middleware = (server: ViteDevServer | PreviewServer) => {
    const timer = setInterval(() => {
      latest++;
      for (const client of clients) client.write(`data: ${JSON.stringify({ latest, message: message(latest) })}\n\n`);
    }, 3000);
    server.httpServer?.once('close', () => { clearInterval(timer); for (const client of clients) client.end(); clients.clear(); });
    server.middlewares.use((req, res, next) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname === '/messages-api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`retry: 2000\ndata: ${JSON.stringify({ latest, message: message(latest) })}\n\n`);
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname !== '/messages-api/messages') { next(); return; }
      const before = Number(url.searchParams.get('before') ?? latest + 1);
      if (!Number.isSafeInteger(before) || before < 1 || before > latest + 1) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '無效的訊息游標' })); return;
      }
      const end = before - 1;
      const start = Math.max(1, end - 99);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ messages: Array.from({ length: end ? end - start + 1 : 0 }, (_, i) => message(start + i)), latest, hasMore: start > 1 }));
    });
  };
  return { name: 'local-message-push', configureServer: middleware, configurePreviewServer: middleware };
}
