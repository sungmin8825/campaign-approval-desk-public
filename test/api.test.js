const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('../src/web/app');
const { createStore } = require('../src/store');

async function withServer(fn) {
  const server = await start({ port: 0, store: createStore({}) });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

async function getState(base, cookie) {
  const r = await fetch(`${base}/api/state`, { headers: cookie ? { cookie } : {} });
  return { r, body: await r.json(), cookie: cookieOf(r) || cookie };
}

async function post(base, cookie, path, body) {
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
  return { r, body: await r.json() };
}

test('쿠키 없이 첫 방문 → 새 작업 공간, 기안 25건 결재대기', async () => {
  await withServer(async (base) => {
    const { r, body, cookie } = await getState(base);
    assert.equal(r.status, 200);
    assert.match(cookie, /^ws=/);
    assert.equal(body.plans.length, 25);
    assert.ok(body.plans.every((p) => p.status === 'pending'));
    assert.equal(body.meta.bizDate, '2026-07-01');
    assert.equal(body.cash.windows[0].start, '2026-07-21');
  });
});

test('결정 제출 → 상태 반영, 다른 작업 공간은 그대로', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const plan = a.body.plans.find((p) => p.id === 'PLAN-001');
    const res = await post(base, a.cookie, '/api/events', {
      type: 'decision.made', actor: 'group_ceo', requestKey: 'api-1',
      payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: plan.judgment.version, reason: '실질 성과 확인' },
    });
    assert.equal(res.r.status, 200);
    assert.equal(res.body.state.plans.find((p) => p.id === 'PLAN-001').status, 'approved');
    const b = await getState(base);
    assert.notEqual(b.cookie, a.cookie);
    assert.equal(b.body.plans.find((p) => p.id === 'PLAN-001').status, 'pending');
  });
});

test('잘못된 사건은 422 와 이유, 기록 안 됨', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const res = await post(base, a.cookie, '/api/events', { type: 'clock.advanced', actor: 'finance', requestKey: 'api-2', payload: { to: '2026-06-01' } });
    assert.equal(res.r.status, 422);
    assert.match(res.body.error, /앞으로만/);
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

test('초기화 → 새 작업 공간, 처음 상태', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    await post(base, a.cookie, '/api/events', { type: 'clock.advanced', actor: 'finance', requestKey: 'api-3', payload: { to: '2026-07-18' } });
    const r = await fetch(`${base}/api/workspace/reset`, { method: 'POST', headers: { cookie: a.cookie } });
    const cookie = cookieOf(r);
    assert.notEqual(cookie, a.cookie);
    const after = await getState(base, cookie);
    assert.equal(after.body.meta.bizDate, '2026-07-01');
  });
});

test('상태 요약: 권한별 결재 대기·가정 의존·정보 공백 수', async () => {
  await withServer(async (base) => {
    const { body } = await getState(base);
    assert.equal(body.counts.pendingByLevel[2], 17); // 기안 16(R14 보수 상신 포함) + 전속계약 1
    assert.equal(body.counts.pendingByLevel[1], 9);
    assert.equal(body.counts.dependent, 4);
    assert.equal(body.counts.openGaps, 9);
    assert.ok(body.perf.find((x) => x.id === 'INF-001').rankProfit === 10);
  });
});

test('AI 판단 메모 생성 → ai.memo 사건 기록, 현재 판정 버전에 붙음(AI 미연결이면 템플릿)', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const plan = a.body.plans.find((p) => p.id === 'PLAN-001');
    const res = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: plan.judgment.version, requestKey: 'memo-1' });
    assert.equal(res.r.status, 200);
    const memo = res.body.state.plans.find((p) => p.id === 'PLAN-001').memo;
    assert.equal(memo.mode, 'template');
    assert.equal(memo.valid, true);
    assert.match(memo.text, /18,962,703원/);
    const stale = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: 999, requestKey: 'memo-2' });
    assert.equal(stale.r.status, 409);
    const missing = await post(base, a.cookie, '/api/items/toString/memo', { judgmentVersion: 1, requestKey: 'memo-3' });
    assert.equal(missing.r.status, 404);
  });
});

test('AI 호출 상한을 넘으면 템플릿으로 대체하고 사유(daily_limit)를 남김', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  let calls = 0;
  const llm = async () => { calls += 1; return { ok: true, model: 'fake-claude', text: '{"recommendation":"hold","memo":"요청액 18,962,703원 [amount]."}' }; };
  const server = await start({ port: 0, store: createStore({}), ai: { llm, limiter: createLimiter({ perWorkspace: 1, globalDaily: 10 }) } });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = await getState(base);
    assert.equal(a.body.meta.aiMode, 'ai');
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const first = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'lim-1' });
    assert.equal(first.body.memo.mode, 'ai');
    const second = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'lim-2' });
    assert.equal(second.body.memo.mode, 'template');
    assert.equal(second.body.memo.aiError, 'daily_limit');
    assert.equal(calls, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
