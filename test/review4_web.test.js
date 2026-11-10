// 4회차 검토(GPT·Fable) 서버·웹 지적 회귀 시험 — 판단 기준 C1~C10
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { start } = require('../src/web/app');
const { createStore } = require('../src/store');
const { createMemoryStore } = require('../src/store/memory');
const { loadRaw, FILES } = require('../src/data/load');
const { buildBaseline, project, BUNDLE_ID } = require('../src/workflow/project');
const { submitEvent, previewImpact } = require('../src/workflow/service');
const { view } = require('../src/web/view');

const ROOT = path.join(__dirname, '..');
const B = buildBaseline(loadRaw());

async function withServer(fn, opts = {}) {
  const server = await start({ port: 0, store: opts.store || createStore({}), ai: opts.ai });
  const port = server.address().port;
  try {
    await fn(`http://127.0.0.1:${port}`, port);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const tokenOf = (cookie) => crypto.createHash('sha256').update(decodeURIComponent(cookie.slice(3))).digest('hex').slice(0, 16);

async function getState(base, cookie) {
  const r = await fetch(`${base}/api/state`, { headers: cookie ? { cookie } : {} });
  return { r, body: await r.json(), cookie: cookieOf(r) || cookie };
}

async function post(base, cookie, p, body) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(`${base}${p}`, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = null; }
  return { r, body: json };
}

// Host·Origin 등 머리글을 마음대로 보내는 저수준 요청(fetch 는 Host 를 바꿀 수 없다)
function raw(port, method, p, headers = {}, body = '') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body: json, text: data });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

// console.error·warn 을 잠시 가로채 로그를 모은다
async function captureLogs(fn) {
  const logs = [];
  const orig = { error: console.error, warn: console.warn, log: console.log };
  console.error = (...a) => logs.push(a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  console.warn = console.error;
  try {
    await fn();
  } finally {
    console.error = orig.error;
    console.warn = orig.warn;
  }
  return logs;
}

const approveEv = (v, key = 'k-approve') => ({ type: 'decision.made', actor: 'group_ceo', requestKey: key, payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: v, reason: '실질 성과 확인' } });
const opinionEv = (key) => ({ type: 'opinion.added', actor: 'marketing', requestKey: key, payload: { itemId: 'PLAN-001', text: '의견' } });

// ---------- C1 작업 공간 세대 토큰 ----------

test('G-D10 F#40 meta.ws 는 작업 공간 id 의 sha256 앞 16자, 초기화하면 바뀐다', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    assert.match(a.body.meta.ws, /^[0-9a-f]{16}$/);
    assert.equal(a.body.meta.ws, tokenOf(a.cookie));
    const r = await fetch(`${base}/api/workspace/reset`, { method: 'POST', headers: { cookie: a.cookie } });
    const body = await r.json();
    assert.equal(body.meta.ws, tokenOf(cookieOf(r)));
    assert.notEqual(body.meta.ws, a.body.meta.ws);
  });
});

test('G-D10 F#40 초기화 전 탭의 양식(옛 expectedWs)은 새 작업 공간에 기록되지 않는다 — 409 + 새 상태', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const reset = await fetch(`${base}/api/workspace/reset`, { method: 'POST', headers: { cookie: a.cookie } });
    const cookie = cookieOf(reset);
    const fresh = await reset.json();
    // 쿠키는 탭끼리 공유 → 옛 탭도 새 쿠키로 보낸다. 화면이 본 세대(expectedWs)는 옛 값
    const res = await post(base, cookie, '/api/events', { ...approveEv(v), expectedWs: a.body.meta.ws });
    assert.equal(res.r.status, 409);
    assert.match(res.body.error, /다른 탭에서 작업 공간을 초기화했어요/);
    assert.equal(res.body.state.meta.ws, fresh.meta.ws);
    assert.equal(res.body.state.meta.seq, 0);
    const after = await getState(base, cookie);
    assert.equal(after.body.plans.find((p) => p.id === 'PLAN-001').status, 'pending');
    // 지금 세대로 보내면 반영
    const ok = await post(base, cookie, '/api/events', { ...approveEv(v, 'k2'), expectedWs: fresh.meta.ws });
    assert.equal(ok.r.status, 200);
  });
});

test('G-D10 변경 API(메모·해석·해석 반영·미리보기)도 expectedWs 가 다르면 409', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const wrong = '0000000000000000';
    const cases = [
      ['/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'm1', expectedWs: wrong }],
      ['/api/parse', { text: '재무 의견', requestKey: 'p1', expectedWs: wrong }],
      ['/api/parse/1/apply', { expectedWs: wrong }],
      ['/api/preview', { type: 'opinion.added', actor: 'marketing', payload: { itemId: 'PLAN-001', text: '의견' }, expectedWs: wrong }],
    ];
    for (const [p, body] of cases) {
      const res = await post(base, a.cookie, p, body);
      assert.equal(res.r.status, 409, p);
      assert.match(res.body.error, /다른 탭에서 작업 공간을 초기화했어요/, p);
      assert.equal(res.body.state.meta.ws, a.body.meta.ws, p);
    }
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

// ---------- C2 작업 공간은 상태 조회·초기화에서만 ----------

test('F#47 쿠키가 없거나 모르는 작업 공간으로 변경 API → 401, 작업 공간을 새로 만들지 않는다', async () => {
  const store = createMemoryStore();
  let created = 0;
  const orig = store.createWorkspace;
  store.createWorkspace = async () => { created += 1; return orig(); };
  await withServer(async (base) => {
    const bogus = `ws=${crypto.randomUUID()}`;
    for (const cookie of [null, bogus]) {
      for (const [p, body] of [
        ['/api/events', opinionEv('x1')],
        ['/api/items/PLAN-001/memo', { judgmentVersion: 1, requestKey: 'x2' }],
        ['/api/parse', { text: '문장', requestKey: 'x3' }],
        ['/api/parse/1/apply', {}],
        ['/api/preview', { type: 'opinion.added', actor: 'marketing', payload: { itemId: 'PLAN-001', text: '의견' } }],
      ]) {
        const res = await post(base, cookie, p, body);
        assert.equal(res.r.status, 401, `${p} ${cookie}`);
        assert.match(res.body.error, /작업 공간이 없어요. 화면을 새로고침해 주세요/);
        assert.equal(res.r.headers.get('set-cookie'), null, p);
      }
    }
    assert.equal(created, 0);
    const a = await getState(base, bogus); // 상태 조회는 새로 만든다
    assert.equal(a.r.status, 200);
    assert.equal(created, 1);
    await fetch(`${base}/api/workspace/reset`, { method: 'POST' });
    assert.equal(created, 2);
  }, { store });
});

// ---------- C3 교차 사이트 차단·Secure 쿠키 ----------

test('F#24 다른 사이트의 숨은 폼·fetch POST 는 403 — 초기화로 작업 공간을 바꾸지 못한다', async () => {
  await withServer(async (base, port) => {
    const a = await getState(base);
    const form = { 'content-type': 'application/x-www-form-urlencoded', cookie: a.cookie };
    for (const h of [
      { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' },
      { 'sec-fetch-site': 'same-site', origin: 'https://other.axhub.app' },
      { origin: 'https://evil.example' }, // Sec-Fetch-Site 를 안 보내는 옛 브라우저
      { origin: 'null' },
    ]) {
      const r = await raw(port, 'POST', '/api/workspace/reset', { ...form, ...h }, 'x=1');
      assert.equal(r.status, 403, JSON.stringify(h));
      assert.equal(r.headers['set-cookie'], undefined);
      const ev = await raw(port, 'POST', '/api/events', { 'content-type': 'application/json', cookie: a.cookie, ...h }, JSON.stringify(opinionEv(`e${Math.random()}`)));
      assert.equal(ev.status, 403, JSON.stringify(h));
    }
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

test('F#24 같은 출처·역프록시(AXHub) 뒤 정상 요청은 막지 않는다', async () => {
  await withServer(async (base, port) => {
    const a = await getState(base);
    const json = { 'content-type': 'application/json', cookie: a.cookie };
    const pass = [
      { 'sec-fetch-site': 'same-origin', origin: `http://127.0.0.1:${port}` },
      { 'sec-fetch-site': 'none' },
      { origin: `http://127.0.0.1:${port}` }, // Origin host = Host
      { host: '127.0.0.1:3000', 'x-forwarded-host': 'app-7gag.axhub.app', origin: 'https://app-7gag.axhub.app' }, // 역프록시가 Host 를 바꿈
      { host: 'app-7gag.axhub.app', origin: 'https://app-7gag.axhub.app' },
      { host: '10.0.0.5:3000', 'x-forwarded-host': 'app-7gag.axhub.app, 10.0.0.5', origin: 'https://APP-7gag.axhub.app' },
      { 'sec-fetch-site': 'same-origin', host: '10.0.0.5:3000', origin: 'https://app-7gag.axhub.app' }, // 브라우저가 같은 출처라고 밝힘
      {}, // 브라우저가 아닌 도구(curl·시험)
    ];
    let i = 0;
    for (const h of pass) {
      i += 1;
      const r = await raw(port, 'POST', '/api/events', { ...json, ...h }, JSON.stringify({ ...opinionEv(`ok${i}`), expectedWs: a.body.meta.ws }));
      assert.equal(r.status, 200, JSON.stringify(h));
    }
    const bad = await raw(port, 'POST', '/api/events', { ...json, host: '127.0.0.1:3000', 'x-forwarded-host': 'app-7gag.axhub.app', origin: 'https://evil.example' }, JSON.stringify({ ...opinionEv('bad1'), expectedWs: a.body.meta.ws }));
    assert.equal(bad.status, 403);
    // GET 은 막지 않는다(상태 조회)
    const g = await raw(port, 'GET', '/api/state', { cookie: a.cookie, 'sec-fetch-site': 'cross-site' });
    assert.equal(g.status, 200);
  });
});

test('F#24 https 역프록시 뒤에서는 작업 공간 쿠키에 Secure', async () => {
  await withServer(async (base, port) => {
    const s = await raw(port, 'GET', '/api/state', { 'x-forwarded-proto': 'https' });
    assert.match(s.headers['set-cookie'][0], /;\s*Secure/);
    assert.match(s.headers['set-cookie'][0], /HttpOnly/);
    const r = await raw(port, 'POST', '/api/workspace/reset', { 'x-forwarded-proto': 'https' });
    assert.match(r.headers['set-cookie'][0], /;\s*Secure/);
    const plain = await raw(port, 'GET', '/api/state', {});
    assert.doesNotMatch(plain.headers['set-cookie'][0], /Secure/);
  });
});

// ---------- C4 보안 헤더 ----------

test('F#48 보안 헤더: 프레임 금지·nosniff·Referrer·CSP(인라인 스크립트 금지)', async () => {
  await withServer(async (base) => {
    for (const p of ['/', '/app.js', '/api/state', '/healthz']) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
      assert.equal(r.headers.get('referrer-policy'), 'same-origin', p);
      assert.equal(r.headers.get('content-security-policy'), "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'", p);
    }
  });
});

// ---------- C5 오류 처리 ----------

test('F#15 깨진 JSON 은 400, 큰 본문은 413 — 로그는 한 줄, 본문을 찍지 않는다', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    let bad;
    let big;
    const logs = await captureLogs(async () => {
      bad = await post(base, a.cookie, '/api/events', '{"type": "opinion.added", SECRET-BODY');
      big = await post(base, a.cookie, '/api/events', JSON.stringify({ pad: 'Z'.repeat(300 * 1024) }));
    });
    assert.equal(bad.r.status, 400);
    assert.match(bad.body.error, /요청 형식\(JSON\)이 틀렸어요/);
    assert.equal(big.r.status, 413);
    assert.ok(big.body.error);
    assert.ok(logs.length >= 1);
    for (const l of logs) {
      assert.ok(!l.includes('SECRET-BODY'), l);
      assert.ok(!l.includes('ZZZZ'), 'big body');
      assert.ok(!l.includes('\n'), `한 줄: ${l}`);
    }
  });
});

test('F#15 requestKey 는 1~128자 글자 — 아니면 422(DB 색인 한도 500 방지)', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const long = 'k'.repeat(129);
    assert.equal((await post(base, a.cookie, '/api/events', { ...opinionEv(long), expectedWs: a.body.meta.ws })).r.status, 422);
    assert.equal((await post(base, a.cookie, '/api/events', { ...opinionEv('x'), requestKey: 12345, expectedWs: a.body.meta.ws })).r.status, 422);
    assert.equal((await post(base, a.cookie, '/api/events', { ...opinionEv('k'.repeat(128)), expectedWs: a.body.meta.ws })).r.status, 200);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    assert.equal((await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: long, expectedWs: a.body.meta.ws })).r.status, 422);
    assert.equal((await post(base, a.cookie, '/api/parse', { text: '문장', requestKey: long, expectedWs: a.body.meta.ws })).r.status, 422);
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 1);
  });
});

// 후보 사건을 재생할 때만 터지는 기준선: 주문 원본은 실적 재계산(실적 정정)에서만 읽으므로 현재 상태 재생은 된다
function explodingBaseline() {
  const raw = new Proxy(B.raw, { get(t, k) { if (k === 'orders') throw new Error('boom-internal-detail'); return t[k]; } });
  return { ...B, raw };
}
const perfEv = (key) => ({ type: 'performance.corrected', actor: 'marketing', requestKey: key, payload: { campaignId: 'CMP-0003', extraCostKrw: 1000000 } });

test('F#15 재생 예외 원문은 응답에 싣지 않는다(고정 문구) — 원문은 서버 로그', async () => {
  const store = createMemoryStore();
  const ws = await store.createWorkspace();
  let r;
  const logs = await captureLogs(async () => {
    r = await submitEvent({ store, ws, baseline: explodingBaseline(), event: perfEv('s1') });
  });
  assert.equal(r.ok, false);
  assert.equal(r.code, 422);
  assert.equal(r.error, '처리할 수 없는 사건이에요 — 입력 값을 확인해 주세요');
  assert.ok(logs.some((l) => l.includes('boom-internal-detail')));
  assert.equal((await store.listEvents(ws)).length, 0);
  // 미리보기도 같은 원칙
  let pv;
  await captureLogs(async () => { pv = previewImpact(explodingBaseline(), [], perfEv('p')); });
  assert.equal(pv.ok, false);
  assert.ok(!String(pv.error).includes('boom'), pv.error);
});

test('F#15 화면 입력으로 닿는 재생 예외(중복 기안 재상신·거대 일수)는 영어 예외문 없이 422', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    let dup;
    let huge;
    await captureLogs(async () => {
      dup = await post(base, a.cookie, '/api/events', { type: 'bundle.resubmitted', actor: 'marketing', requestKey: 'd1', payload: { items: [{ planId: 'PLAN-012' }, { planId: 'PLAN-012' }] }, expectedWs: a.body.meta.ws });
      huge = await post(base, a.cookie, '/api/events', { type: 'finance.reforecast', actor: 'finance', requestKey: 'd2', payload: { changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 1e15, certainty: 'confirmed' }] }, expectedWs: a.body.meta.ws });
    });
    for (const res of [dup, huge]) {
      assert.equal(res.r.status, 422);
      assert.doesNotMatch(res.body.error, /Cannot read|undefined|Invalid time value|TypeError|RangeError/);
    }
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

// ---------- C5 저장 충돌 응답 상태(Fable #13 서버 쪽) ----------

function racingStore(intrude) {
  const store = createMemoryStore();
  const orig = store.append.bind(store);
  let first = true;
  store.append = async (ws, expectedSeq, event) => {
    if (first) {
      first = false;
      await orig(ws, expectedSeq, intrude(event)); // 같은 순간 다른 요청이 먼저 저장됨
    }
    return orig(ws, expectedSeq, event);
  };
  return store;
}

test('F#13 저장 충돌(409)에는 요청 전 낡은 상태가 아니라 다시 읽은 최신 상태를 싣는다', async () => {
  for (const intrude of [
    (e) => ({ ...e, requestKey: 'other-tab', type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-05' }, bizDate: '2026-07-01' }), // 다른 키 → conflict
    (e) => ({ ...e }), // 같은 키(연타) → duplicate
  ]) {
    const store = racingStore(intrude);
    const ws = await store.createWorkspace();
    const r = await submitEvent({ store, ws, baseline: B, event: opinionEv('tap') });
    assert.equal(r.ok, false);
    assert.equal(r.code, 409);
    assert.equal(r.state.seq, 1, '최신 seq');
  }
});

// ---------- C6 메모: 같은 키·닫힌 건 ----------

function countingLLM() {
  const llm = async () => { llm.calls += 1; return { ok: true, model: 'fake', text: '{"recommendation":"hold","memo":"요청액 {{amount}}."}' }; };
  llm.calls = 0;
  return llm;
}

test('F#43 같은 requestKey 로 메모를 다시 보내면 AI 를 부르기 전에 409', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = countingLLM();
  await withServer(async (base) => {
    const a = await getState(base);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const first = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'same', expectedWs: a.body.meta.ws });
    assert.equal(first.r.status, 200);
    const calls = llm.calls;
    const again = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'same', expectedWs: a.body.meta.ws });
    assert.equal(again.r.status, 409);
    assert.equal(llm.calls, calls, 'AI 추가 호출 없음');
    assert.ok(again.body.state);
    // 자유 문장 해석도 같은 원칙(과금 보호)
    const p1 = await post(base, a.cookie, '/api/parse', { text: '재무 의견', requestKey: 'same', expectedWs: a.body.meta.ws });
    assert.equal(p1.r.status, 409);
    assert.equal(llm.calls, calls);
  }, { ai: { llm, limiter: createLimiter({ perWorkspace: 10, globalDaily: 20 }) } });
});

test('F#35 결정이 끝난 건(승인된 기안·체결된 계약)은 메모를 만들지 않는다 — 422, AI 호출 0', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = countingLLM();
  await withServer(async (base) => {
    const a = await getState(base);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const ap = await post(base, a.cookie, '/api/events', { ...approveEv(v), expectedWs: a.body.meta.ws });
    assert.equal(ap.r.status, 200);
    const plan = ap.body.state.plans.find((p) => p.id === 'PLAN-001');
    assert.equal(plan.decidable, false);
    const m = await post(base, a.cookie, '/api/items/PLAN-001/memo', { judgmentVersion: plan.judgment.version, requestKey: 'mm1', expectedWs: a.body.meta.ws });
    assert.equal(m.r.status, 422);
    assert.match(m.body.error, /이미 결정이 끝난 건이라 메모를 만들지 않아요/);
    const cv = ap.body.state.contract.judgment.version;
    const renew = await post(base, a.cookie, '/api/events', { type: 'decision.made', actor: 'group_ceo', requestKey: 'rn', payload: { itemId: 'CT-INF-001', decision: 'renew', judgmentVersion: cv, reason: '갱신', conditions: '성과 피 확인 후 정산' }, expectedWs: a.body.meta.ws });
    assert.equal(renew.r.status, 200);
    const c = renew.body.state.contract;
    assert.equal(c.decidable, false);
    const cm = await post(base, a.cookie, '/api/items/CT-INF-001/memo', { judgmentVersion: c.judgment.version, requestKey: 'mm2', expectedWs: a.body.meta.ws });
    assert.equal(cm.r.status, 422);
    assert.equal(llm.calls, 0);
  }, { ai: { llm, limiter: createLimiter({ perWorkspace: 10, globalDaily: 20 }) } });
});

// ---------- C7 미리보기 API ----------

test('C7 미리보기 API: 통과하면 영향만 보여 주고 기록하지 않는다, 검증 실패는 그 코드·문구, 내부 사건은 403', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const ok = await post(base, a.cookie, '/api/preview', { type: 'assumption.changed', actor: 'finance', payload: { key: 'overdue', value: 'ap_only_at_start', confirmed: true }, expectedWs: a.body.meta.ws });
    assert.equal(ok.r.status, 200);
    assert.equal(ok.body.ok, true);
    assert.equal(ok.body.preview.ok, true);
    assert.equal(ok.body.preview.windowsBefore[0].end, '2026-08-21');
    assert.equal(ok.body.preview.windowsAfter[0].end, '2026-08-28');
    const past = await post(base, a.cookie, '/api/preview', { type: 'clock.advanced', actor: 'finance', payload: { to: '2026-06-01' }, expectedWs: a.body.meta.ws });
    assert.equal(past.r.status, 422);
    assert.match(past.body.error, /앞으로만/);
    const stale = await post(base, a.cookie, '/api/preview', { type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: 999, reason: 'x' }, expectedWs: a.body.meta.ws });
    assert.equal(stale.r.status, 409);
    assert.equal((await post(base, a.cookie, '/api/preview', { type: 'ai.memo', actor: 'system', payload: {}, expectedWs: a.body.meta.ws })).r.status, 403);
    assert.equal((await post(base, a.cookie, '/api/preview', { type: 'ai.parse', actor: 'marketing', payload: {}, expectedWs: a.body.meta.ws })).r.status, 403);
    assert.equal((await post(base, a.cookie, '/api/preview', { type: 'opinion.added', actor: 'system', payload: { itemId: 'PLAN-001', text: 'x' }, expectedWs: a.body.meta.ws })).r.status, 403);
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 0);
  });
});

// ---------- C8 해석 반영 심층 방어 ----------

test('F#23 기록된 해석이 허용 목록 밖(결재·AI 기록)이거나 행위자가 system 이면 반영하지 않는다(422)', async () => {
  const store = createMemoryStore();
  await withServer(async (base) => {
    const a = await getState(base);
    const ws = decodeURIComponent(a.cookie.slice(3));
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    // 스키마를 지키지 않는 LLM 이 낸 해석이 서버 기록에 남았다고 가정
    const recs = [
      { type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: v, reason: 'AI 가 승인' } },
      { type: 'ai.memo', actor: 'system', payload: { itemId: 'PLAN-001', judgmentVersion: v, text: '위조', mode: 'ai', valid: true } },
      { type: 'opinion.added', actor: 'system', payload: { itemId: 'PLAN-001', text: '시스템 의견' } },
    ];
    for (const ev of recs) {
      const events = await store.listEvents(ws);
      const seq = events.length;
      const r = await store.append(ws, seq, { requestKey: `inj${seq}`, at: new Date().toISOString(), bizDate: '2026-07-01', type: 'ai.parse', actor: 'system', sourceKind: 'AI', payload: { input: 'x', ok: true, event: ev, errors: [], warnings: [], missing: [], uncertain: false } });
      assert.equal(r.ok, true);
      const applied = await post(base, a.cookie, `/api/parse/${r.seq}/apply`, { expectedWs: a.body.meta.ws });
      assert.equal(applied.r.status, 422, ev.type);
    }
    const s = await getState(base, a.cookie);
    assert.equal(s.body.plans.find((p) => p.id === 'PLAN-001').status, 'pending');
    assert.equal(s.body.plans.find((p) => p.id === 'PLAN-001').memo, null);
    assert.equal(s.body.meta.seq, 3);
  }, { store });
});

// ---------- C9 화면용 데이터 ----------

function stateAfter(steps) {
  const events = [];
  for (const step of steps) {
    const s = project(B, events);
    events.push({ requestKey: `v${events.length}`, bizDate: s.bizDate, seq: events.length + 1, ...step });
  }
  return project(B, events);
}

test('F#34 확정·자동확정 건의 낡음 표시는 화면 데이터에서 뺀다 — 보드와 상황판 수가 같다', () => {
  const s = stateAfter([{ type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-18' } }]);
  assert.equal(s.plans['PLAN-001'].status, 'auto_confirmed');
  assert.equal(s.plans['PLAN-010'].status, 'pending');
  // 판정이 바뀌면 엔진은 상태와 무관하게 낡음을 남긴다(7/18 자동확정 뒤 재생에서 실제로 생김)
  s.plans['PLAN-001'].flags.stale = true;
  s.plans['PLAN-010'].flags.stale = true;
  const v = view(s);
  assert.equal(v.plans.find((p) => p.id === 'PLAN-001').flags.stale, false);
  assert.equal(v.plans.find((p) => p.id === 'PLAN-010').flags.stale, true);
  assert.equal(s.plans['PLAN-001'].flags.stale, true, '상태 원본을 바꾸지 않는다');
  for (const p of v.plans) if (p.flags.stale) assert.ok(['pending', 'hold'].includes(p.status), p.id);
  assert.equal(v.counts.stale, v.plans.filter((p) => p.flags.stale).length);
});

test('F#41 counts.flagged 는 통제위반·집행차단·권한상향·변경재승인 중 하나라도 있는 기안 수(중복 없이)', () => {
  const s = project(B, []);
  s.plans['PLAN-002'].flags = { violation: true, blocked: true };
  s.plans['PLAN-003'].flags = { elevate: true, frozen: true, violation: true };
  s.plans['PLAN-004'].flags = { amended: true, frozen: true };
  const v = view(s);
  const expected = v.plans.filter((p) => p.flags.violation || p.flags.blocked || p.flags.elevate || p.flags.amended).length;
  assert.equal(v.counts.flagged, expected);
  assert.equal(v.counts.flagged, 3);
  assert.ok(v.counts.violations + v.counts.blocked + v.counts.elevate > v.counts.flagged);
});

test('C9 decidable(결정 가능)과 권한별 대기 수에 변경재승인(amended) 포함', () => {
  const s = project(B, []);
  let v = view(s);
  assert.ok(v.plans.every((p) => p.decidable === true));
  assert.equal(v.contract.decidable, true);
  const before = v.counts.pendingByLevel[s.judgments['PLAN-001'].effective.level];
  s.plans['PLAN-001'].status = 'approved';
  s.plans['PLAN-002'].status = 'confirmed';
  s.plans['PLAN-002'].flags = { amended: true, frozen: true };
  s.plans['PLAN-003'].status = 'approved';
  s.plans['PLAN-003'].flags = { elevate: true, frozen: true };
  s.plans['PLAN-005'].status = 'hold';
  v = view(s);
  const d = Object.fromEntries(v.plans.map((p) => [p.id, p.decidable]));
  assert.equal(d['PLAN-001'], false);
  assert.equal(d['PLAN-002'], true);
  assert.equal(d['PLAN-003'], true);
  assert.equal(d['PLAN-005'], true);
  const lv1 = s.judgments['PLAN-001'].effective.level;
  const expect = (lv) => v.plans.filter((p) => p.judgment.effective.level === lv && p.decidable).length + (s.judgments['CT-INF-001'].effective.level === lv ? 1 : 0);
  for (const lv of [0, 1, 2]) assert.equal(v.counts.pendingByLevel[lv], expect(lv), `level ${lv}`);
  assert.ok(v.counts.pendingByLevel[lv1] <= before);
  for (const [st, dec] of [['renewed', false], ['auto_renewed', false], ['terminated', false], ['notice_pending', false], ['negotiating', false], ['received', true], ['pending', true], ['effect_unknown', true]]) {
    s.contract.status = st;
    assert.equal(view(s).contract.decidable, dec, st);
  }
});

test('G-D14 bundleSummary: 원 상신액·현재 요청 합계·통제 총액을 따로 준다', () => {
  const s = stateAfter([
    { type: 'plan.corrected', actor: 'marketing', payload: { planId: 'PLAN-019', requested_budget_krw: 1000000000 } },
  ]);
  const v = view(s);
  assert.equal(v.bundleSummary.originalTotal, 180803272);
  assert.equal(v.bundleSummary.currentTotal, 1175995351); // 180,803,272 - 4,807,921 + 1,000,000,000
  const b = v.bundleSummary.bundles.find((x) => x.id === BUNDLE_ID);
  assert.equal(b.root, BUNDLE_ID);
  assert.equal(b.submittedTotal, 180803272);
  assert.equal(b.currentTotal, 1175995351);
  const control = s.route.bundleControl && s.route.bundleControl[BUNDLE_ID];
  assert.equal(b.controlTotal, control != null ? control : s.bundles[BUNDLE_ID].total);
  // 엔진이 통제 총액을 주면 그 값, 없으면 상신 총액
  s.route.bundleControl = { [BUNDLE_ID]: 1175995351 };
  assert.equal(view(s).bundleSummary.bundles[0].controlTotal, 1175995351);
  delete s.route.bundleControl;
  assert.equal(view(s).bundleSummary.bundles[0].controlTotal, 180803272);
  // 거절된 기안은 현재 요청 합계에서 빠진다
  s.plans['PLAN-001'].status = 'rejected';
  const v2 = view(s);
  assert.equal(v2.bundleSummary.currentTotal, 1175995351 - 18962703);
  assert.equal(v2.bundleSummary.bundles[0].currentTotal, 1175995351 - 18962703);
  assert.equal(v2.bundleSummary.originalTotal, 180803272);
});

test('C9 계약 역제안(counter)·기한 뒤 통보(lateNotice), 이전 판정 메모(previousMemo)', () => {
  const s0 = project(B, []);
  const cv = s0.judgments['CT-INF-001'].version;
  const taskId = 'notice_change:CT-INF-001:1';
  const s = stateAfter([
    { type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'CT-INF-001', decision: 'change', judgmentVersion: cv, reason: '조건변경', conditions: '성과 피 확인', terms: { fixedFeeKrw: 1800000000 } } },
    { type: 'task.updated', actor: 'contract_mgr', payload: { taskId, action: 'sent' } },
    { type: 'task.updated', actor: 'contract_mgr', payload: { taskId, action: 'delivered', evidence: '수신 확인 메일(모의)' } },
    { type: 'external.reply', actor: 'contract_mgr', payload: { target: 'CT-INF-001', reply: 'counter', terms: { fixedFeeKrw: 2500000000 } } },
  ]);
  assert.equal(s.contract.status, 'effect_unknown');
  const v = view(s);
  assert.deepEqual(v.contract.counter, { fixedFeeKrw: 2500000000 });
  assert.equal(v.contract.lateNotice, false);
  assert.equal(v.contract.decidable, true);
  s.contract.flags.lateNotice = true;
  assert.equal(view(s).contract.lateNotice, true);
  assert.equal(view(project(B, [])).contract.counter, null);

  // 메모를 만든 뒤 판정 버전이 바뀌면 현재 메모는 없고 이전 판정 메모를 따로 준다
  const v1 = s0.judgments['PLAN-006'].version;
  const memo = { itemId: 'PLAN-006', judgmentVersion: v1, text: '이전 메모', mode: 'template', valid: true, recommendation: 'hold' };
  const m = stateAfter([
    { type: 'ai.memo', actor: 'system', payload: memo },
    { type: 'finance.reforecast', actor: 'finance', payload: { changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, certainty: 'confirmed' }] } },
  ]);
  assert.notEqual(m.judgments['PLAN-006'].version, v1);
  const p6 = view(m).plans.find((p) => p.id === 'PLAN-006');
  assert.equal(p6.memo, null);
  assert.equal(p6.previousMemo.judgmentVersion, v1);
  assert.equal(p6.previousMemo.text, '이전 메모');
  assert.equal(view(project(B, [])).plans[0].previousMemo, null);
});

// ---------- C10 원본 폴더 ----------

test('F#6 RAW_DATA_DIR 로 원본 폴더를 바꾸고, 폴더가 없으면 안내 문구로 종료(스택트레이스 없음)', () => {
  const missing = path.join(os.tmpdir(), `no-raw-${process.pid}-${Date.now()}`);
  const env = { ...process.env, RAW_DATA_DIR: missing, PORT: '0' };
  delete env.ANTHROPIC_API_KEY;
  delete env.DATABASE_URL;
  for (const args of [['-e', "require('./src/data/load').loadRaw()"], ['server.js']]) {
    const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(r.status, 0, args.join(' '));
    assert.ok(r.stderr.includes(`원본 폴더를 찾지 못했어요: ${missing}`), r.stderr);
    assert.doesNotMatch(r.stderr, /\n\s+at /, '스택트레이스 없음');
  }
  // 환경변수가 가리키는 폴더를 읽는다: 원본 사본 경로면 그대로, CSV 가 없는 폴더면 그 폴더에서 파일을 찾다 실패
  const { DEFAULT_ROOT } = require('../src/data/load');
  const prev = process.env.RAW_DATA_DIR;
  try {
    process.env.RAW_DATA_DIR = path.join(DEFAULT_ROOT, '.');
    assert.equal(loadRaw().plans.length, 25);
    const noCsv = spawnSync(process.execPath, ['-e', "require('./src/data/load').loadRaw()"], { cwd: ROOT, env: { ...env, RAW_DATA_DIR: path.join(ROOT, 'test') }, encoding: 'utf8', timeout: 20000 });
    assert.notEqual(noCsv.status, 0);
    assert.ok(noCsv.stderr.includes(`원본 파일을 찾지 못했어요: ${path.join(ROOT, 'test', FILES.cashDaily)} (RAW_DATA_DIR 확인)`), noCsv.stderr);
  } finally {
    if (prev === undefined) delete process.env.RAW_DATA_DIR; else process.env.RAW_DATA_DIR = prev;
  }
  assert.equal(loadRaw().plans.length, 25);
  assert.ok(fs.existsSync(path.join(DEFAULT_ROOT, FILES.plans)));
});
