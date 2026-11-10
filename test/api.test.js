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
      expectedWs: a.body.meta.ws,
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
    const res = await post(base, a.cookie, '/api/events', { type: 'clock.advanced', actor: 'finance', requestKey: 'api-2', payload: { to: '2026-06-01' }, expectedWs: a.body.meta.ws });
    assert.equal(res.r.status, 422);
    assert.match(res.body.error, /앞으로만/);
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

test('초기화 → 새 작업 공간, 처음 상태', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    await post(base, a.cookie, '/api/events', { type: 'clock.advanced', actor: 'finance', requestKey: 'api-3', payload: { to: '2026-07-18' }, expectedWs: a.body.meta.ws });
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
    const res = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: plan.judgment.version, requestKey: 'memo-1', expectedWs: a.body.meta.ws });
    assert.equal(res.r.status, 200);
    const memo = res.body.state.plans.find((p) => p.id === 'PLAN-001').memo;
    assert.equal(memo.mode, 'template');
    assert.equal(memo.valid, true);
    assert.match(memo.text, /18,962,703원/);
    const stale = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: 999, requestKey: 'memo-2', expectedWs: a.body.meta.ws });
    assert.equal(stale.r.status, 409);
    const missing = await post(base, a.cookie, '/api/items/toString/memo', { judgmentVersion: 1, requestKey: 'memo-3', expectedWs: a.body.meta.ws });
    assert.equal(missing.r.status, 404);
  });
});

test('AI 호출 상한을 넘으면 템플릿으로 대체하고 사유(daily_limit)를 남김', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  let calls = 0;
  const llm = async () => { calls += 1; return { ok: true, model: 'fake-claude', text: '{"recommendation":"hold","memo":"요청액 {{amount}}."}' }; };
  const server = await start({ port: 0, store: createStore({}), ai: { llm, limiter: createLimiter({ perWorkspace: 1, globalDaily: 10 }) } });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = await getState(base);
    assert.equal(a.body.meta.aiMode, 'ai');
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const first = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'lim-1', expectedWs: a.body.meta.ws });
    assert.equal(first.body.memo.mode, 'ai');
    const second = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'lim-2', expectedWs: a.body.meta.ws });
    assert.equal(second.body.memo.mode, 'template');
    assert.equal(second.body.memo.aiError, 'daily_limit');
    assert.equal(calls, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('자유 문장 해석 → 미리보기(반영 전), ai.parse 기록, 확인 후 사건 반영', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = async () => ({ ok: true, model: 'fake-claude', text: JSON.stringify({
    type: 'assumption.changed', actor: 'finance',
    payload_json: JSON.stringify({ key: 'overdue', value: 'ap_only_at_start', confirmed: true }),
    explanation: '연체 채무를 7/1 에 지급하는 것으로 확정', uncertain: false, missing: [],
  }) });
  const server = await start({ port: 0, store: createStore({}), ai: { llm, limiter: createLimiter({ perWorkspace: 5, globalDaily: 10 }) } });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = await getState(base);
    const res = await post(base, a.cookie, '/api/parse', { text: '재무팀: 연체 매입채무는 7/1 에 모두 지급했음', requestKey: 'parse-1', expectedWs: a.body.meta.ws });
    assert.equal(res.r.status, 200);
    assert.equal(res.body.parse.event.type, 'assumption.changed');
    assert.deepEqual(res.body.parse.errors, []);
    assert.equal(res.body.preview.windowsAfter[0].end, '2026-08-28');
    // PLAN-024 는 가정 미확인 단계에서 이미 R14 로 CEO 상신 중이었다 → 확정돼도 승인권자는 그대로
    assert.ok(!res.body.preview.changed.some((c) => c.id === 'PLAN-024'));
    assert.equal(res.body.state.meta.seq, 1); // ai.parse 만 기록, 아직 반영 안 됨
    assert.equal(res.body.state.cash.windows[0].end, '2026-08-21');
    // 반영은 서버에 기록된 해석 그대로(클라이언트가 내용을 바꿔 보낼 수 없음)
    assert.equal(res.body.parseSeq, 1);
    const applied = await post(base, a.cookie, `/api/parse/${res.body.parseSeq}/apply`, { expectedWs: a.body.meta.ws });
    assert.equal(applied.r.status, 200);
    assert.equal(applied.body.state.cash.windows[0].end, '2026-08-28');
    assert.equal(applied.body.state.history.filter((h) => h.kind === 'event').pop().sourceKind, '면접입력(AI 해석)');
    const again = await post(base, a.cookie, `/api/parse/${res.body.parseSeq}/apply`, { expectedWs: a.body.meta.ws });
    assert.equal(again.r.status, 409);
    const empty = await post(base, a.cookie, '/api/parse', { text: '   ', requestKey: 'parse-2', expectedWs: a.body.meta.ws });
    assert.equal(empty.r.status, 422);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('R2-8 일반 사건 API 로 AI 기록·시스템 사건·AI 해석 출처를 위조할 수 없다', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const memo = { itemId: 'PLAN-001', judgmentVersion: 1, text: '위조', mode: 'ai', valid: true, recommendation: 'approve' };
    assert.equal((await post(base, a.cookie, '/api/events', { type: 'ai.memo', actor: 'system', payload: memo, requestKey: 'f1', expectedWs: a.body.meta.ws })).r.status, 403);
    assert.equal((await post(base, a.cookie, '/api/events', { type: 'ai.memo', actor: 'marketing', payload: memo, requestKey: 'f2', expectedWs: a.body.meta.ws })).r.status, 403);
    const op = await post(base, a.cookie, '/api/events', { type: 'opinion.added', actor: 'marketing', payload: { itemId: 'PLAN-001', text: '의견' }, requestKey: 'f3', sourceKind: '면접입력(AI 해석)', expectedWs: a.body.meta.ws });
    assert.equal(op.r.status, 200);
    assert.equal(op.body.state.history.filter((h) => h.kind === 'event').pop().sourceKind, '면접입력');
  });
});

test('R2-10 준비 상태 응답은 저장소 오류 원문을 싣지 않는다', async () => {
  const store = createStore({});
  store.lastError = 'connect ECONNREFUSED postgres://user:secret@db:5432';
  const server = await start({ port: 0, store });
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/readyz`);
    const body = await r.json();
    assert.equal(body.error, '저장소 연결 실패');
    assert.ok(!JSON.stringify(body).includes('secret'));
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('R2-7 AI 해석 뒤 다른 변경이 먼저 반영되면 옛 해석은 반영하지 않는다', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = async () => ({ ok: true, model: 'fake', text: JSON.stringify({ type: 'opinion.added', actor: 'finance', payload_json: JSON.stringify({ itemId: 'PLAN-001', text: '재무 의견' }), explanation: '의견', uncertain: false, missing: [] }) });
  const server = await start({ port: 0, store: createStore({}), ai: { llm, limiter: createLimiter({ perWorkspace: 5, globalDaily: 10 }) } });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const a = await getState(base);
    const res = await post(base, a.cookie, '/api/parse', { text: '재무 의견 남김', requestKey: 'p1', expectedWs: a.body.meta.ws });
    await post(base, a.cookie, '/api/events', { type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-02' }, requestKey: 'c1', expectedWs: a.body.meta.ws });
    const applied = await post(base, a.cookie, `/api/parse/${res.body.parseSeq}/apply`, { expectedWs: a.body.meta.ws });
    assert.equal(applied.r.status, 409);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
