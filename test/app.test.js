const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../src/web/app');
const { createStore } = require('../src/store');

async function withServer(fn) {
  const server = await start({ port: 0, store: createStore({}) });
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('/healthz 는 즉시 ok', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/healthz`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'ok');
  });
});

test('/readyz 는 저장소 종류와 준비 상태를 보여 줌', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/readyz`);
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.store, 'memory');
    assert.equal(body.ready, true);
  });
});

test('첫 화면은 정적 파일로 제공', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /캠페인 승인 데스크/);
  });
});

test('정적 파일은 매번 서버에 확인(no-cache) — 배포 뒤 옛 화면이 남지 않게', async () => {
  await withServer(async (base) => {
    for (const p of ['/', '/app.js', '/style.css']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.headers.get('cache-control'), 'no-cache', p);
    }
  });
});
