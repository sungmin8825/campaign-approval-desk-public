const path = require('node:path');
const express = require('express');
const { createStore } = require('../store');

function createApp({ store }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // 상태 확인은 DB 와 무관하게 즉시 응답한다(AXHub 60초 기동 규칙).
  app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));
  app.get('/readyz', (req, res) => {
    res.json({ store: store.mode, ready: Boolean(store.ready), error: store.lastError || null });
  });

  app.use(express.static(path.join(__dirname, '..', '..', 'public')));
  return app;
}

function start({ port = Number(process.env.PORT) || 3000, store = createStore({ databaseUrl: process.env.DATABASE_URL }) } = {}) {
  const app = createApp({ store });
  return new Promise((resolve) => {
    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`listening on ${server.address().port} (store: ${store.mode})`);
      resolve(server);
    });
    // 저장소 초기화는 listen 뒤 배경에서. 실패해도 /healthz 는 살아 있다.
    store.init().catch((err) => console.error(`저장소 초기화 실패: ${err.message}`));
  });
}

module.exports = { createApp, start };
