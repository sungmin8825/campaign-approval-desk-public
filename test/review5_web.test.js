// 4회차 2차 검토(GPT N07·N08·N10, Fable v-web·v-ui NEW) 서버·화면 회귀 시험 — 판단 기준 rulings2 W1~W9
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync, execFile } = require('node:child_process');
const { start } = require('../src/web/app');
const { createStore } = require('../src/store');
const { loadRaw, FILES, DEFAULT_ROOT } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { view } = require('../src/web/view');
const memoMod = require('../src/ai/memo');

const ROOT = path.join(__dirname, '..');
const B = buildBaseline(loadRaw());
const clone = (x) => JSON.parse(JSON.stringify(x));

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

async function getState(base, cookie) {
  const r = await fetch(`${base}/api/state`, { headers: cookie ? { cookie } : {} });
  return { r, body: await r.json(), cookie: cookieOf(r) || cookie };
}

async function post(base, cookie, p, body) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(`${base}${p}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { r, body: await r.json().catch(() => null) };
}

// Host·Origin 등 머리글을 마음대로 보내는 저수준 요청
function raw(port, method, p, headers = {}, body = '') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'content-length': Buffer.byteLength(body), ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, body: json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

const opinionEv = (key, ws) => ({ type: 'opinion.added', actor: 'marketing', requestKey: key, payload: { itemId: 'PLAN-001', text: '의견' }, ...(ws ? { expectedWs: ws } : {}) });

function fakeParseLLM() {
  const llm = async () => {
    llm.calls += 1;
    return { ok: true, model: 'fake', text: JSON.stringify({ type: 'assumption.changed', actor: 'finance', payload_json: JSON.stringify({ key: 'overdue', value: 'ap_only_at_start', confirmed: true }), explanation: '연체 채무 7/1 지급 확정', uncertain: false, missing: [] }) };
  };
  llm.calls = 0;
  return llm;
}

// ---------- W1 expectedWs 필수 ----------

test('W1 GPT-N07 변경 API 에 expectedWs 가 없으면 409 + 새 상태(기록 안 됨, AI 호출 없음)', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = fakeParseLLM();
  await withServer(async (base) => {
    const a = await getState(base);
    const v = a.body.plans.find((p) => p.id === 'PLAN-001').judgment.version;
    const cases = [
      ['/api/events', { type: 'decision.made', actor: 'group_ceo', requestKey: 'n1', payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: v, reason: '승인' } }],
      ['/api/items/PLAN-001/memo', { judgmentVersion: v, requestKey: 'n2' }],
      ['/api/parse', { text: '재무팀: 연체 매입채무는 7/1 에 모두 지급했음', requestKey: 'n3' }],
      ['/api/parse/1/apply', {}],
      ['/api/preview', { type: 'opinion.added', actor: 'marketing', payload: { itemId: 'PLAN-001', text: '의견' } }],
    ];
    for (const [p, body] of cases) {
      for (const missing of [undefined, null, '']) {
        const res = await post(base, a.cookie, p, missing === undefined ? body : { ...body, expectedWs: missing });
        assert.equal(res.r.status, 409, `${p} ${missing}`);
        assert.equal(res.body.error, '화면이 오래됐어요. 새 상태를 불러왔어요 — 다시 확인해 주세요.', p);
        assert.equal(res.body.state.meta.ws, a.body.meta.ws, p);
      }
    }
    const after = await getState(base, a.cookie);
    assert.equal(after.body.meta.seq, 0);
    assert.equal(after.body.plans.find((p) => p.id === 'PLAN-001').status, 'pending');
    assert.equal(llm.calls, 0, 'AI 호출 없음');
    // 지금 세대를 보내면 정상 처리
    const ok = await post(base, a.cookie, '/api/events', { ...opinionEv('ok1'), expectedWs: a.body.meta.ws });
    assert.equal(ok.r.status, 200);
    // 숫자 등 다른 값은 '다른 세대'로 본다
    const wrongType = await post(base, a.cookie, '/api/events', { ...opinionEv('ok2'), expectedWs: 12345 });
    assert.equal(wrongType.r.status, 409);
    assert.match(wrongType.body.error, /다른 탭에서 작업 공간을 초기화했어요/);
  }, { ai: { llm, limiter: createLimiter({ perWorkspace: 10, globalDaily: 20 }) } });
});

test('W1 GPT-N07 작업 공간 초기화는 expectedWs 없이 된다(예외)', async () => {
  await withServer(async (base) => {
    const a = await getState(base);
    const r = await fetch(`${base}/api/workspace/reset`, { method: 'POST', headers: { cookie: a.cookie } });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.notEqual(body.meta.ws, a.body.meta.ws);
  });
});

test('W1 GPT-N07 리허설 도구(scripts/rehearse.js)는 첫 상태 조회의 meta.ws 를 보내 해석·반영한다', async () => {
  const { createLimiter } = require('../src/ai/limiter');
  const llm = fakeParseLLM();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-'));
  const inFile = path.join(dir, 'in.json');
  const outFile = path.join(dir, 'out.md');
  fs.writeFileSync(inFile, JSON.stringify([{ id: 'U1', category: '가정', utterance: '재무팀: 연체 매입채무는 7/1 에 모두 지급했음', expected: '가정 확정', trap: '없음' }]));
  try {
    await withServer(async (base) => {
      // 서버가 같은 프로세스에 있으므로 비동기로 실행(동기 실행은 서버를 멈춘다)
      await new Promise((resolve, reject) => {
        execFile(process.execPath, [path.join(ROOT, 'scripts', 'rehearse.js'), inFile, outFile, base], { cwd: ROOT, timeout: 30000 }, (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve()));
      });
    }, { ai: { llm, limiter: createLimiter({ perWorkspace: 10, globalDaily: 20 }) } });
    const md = fs.readFileSync(outFile, 'utf8');
    assert.doesNotMatch(md, /해석 실패/, md);
    assert.match(md, /- 해석: `assumption\.changed`/, md);
    assert.match(md, /- 반영: HTTP 200/, md);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- W2 같은 출처(스킴·호스트·포트) ----------

async function originCase(port, cookie, ws, headers, key) {
  return raw(port, 'POST', '/api/events', { 'content-type': 'application/json', cookie, ...headers }, JSON.stringify(opinionEv(key, ws)));
}

test('W2 GPT-N08 Origin 스킴이 전달 스킴(X-Forwarded-Proto)과 다르면 403, 같으면 통과', async () => {
  await withServer(async (base, port) => {
    const a = await getState(base);
    const ws = a.body.meta.ws;
    const bad = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example', 'x-forwarded-proto': 'https', origin: 'http://desk.example' }, 'o1');
    assert.equal(bad.status, 403);
    const good = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example', 'x-forwarded-proto': 'https', origin: 'https://desk.example' }, 'o2');
    assert.equal(good.status, 200);
    // 전달 스킴 목록은 첫 값만
    const first = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example', 'x-forwarded-proto': 'https, http', origin: 'https://desk.example' }, 'o3');
    assert.equal(first.status, 200);
    const notFirst = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example', 'x-forwarded-proto': 'https, http', origin: 'http://desk.example' }, 'o4');
    assert.equal(notFirst.status, 403);
    // Host 만 있을 때도 같은 스킴: 전달 스킴이 http 인데 Origin 이 https 면 다른 출처
    const hostScheme = await originCase(port, a.cookie, ws, { host: 'desk.example', 'x-forwarded-proto': 'http', origin: 'https://desk.example' }, 'o5');
    assert.equal(hostScheme.status, 403);
    // 전달 스킴이 없으면 http·https 둘 다
    for (const [i, o] of [['o6', 'http://desk.example'], ['o7', 'https://desk.example']]) {
      assert.equal((await originCase(port, a.cookie, ws, { host: 'desk.example', origin: o }, i)).status, 200, o);
    }
  });
});

test('W2 GPT-N08 X-Forwarded-Host 는 첫 값만 믿는다 — 목록 뒤쪽 이름은 허용 출처가 아니다', async () => {
  await withServer(async (base, port) => {
    const a = await getState(base);
    const ws = a.body.meta.ws;
    const tail = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example, evil.example', origin: 'https://evil.example' }, 'x1');
    assert.equal(tail.status, 403);
    const head = await originCase(port, a.cookie, ws, { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example, evil.example', origin: 'https://desk.example' }, 'x2');
    assert.equal(head.status, 200);
    assert.equal((await getState(base, a.cookie)).body.meta.seq, 1);
  });
});

test('W2 GPT-N08 포트는 기본 포트만 정규화한다(https:443·http:80), 다른 포트는 다른 출처', async () => {
  await withServer(async (base, port) => {
    const a = await getState(base);
    const ws = a.body.meta.ws;
    const h = { host: '10.0.0.5:3000', 'x-forwarded-host': 'desk.example', 'x-forwarded-proto': 'https' };
    assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://desk.example:443' }, 'p1')).status, 200);
    assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://desk.example:8443' }, 'p2')).status, 403);
    assert.equal((await originCase(port, a.cookie, ws, { ...h, 'x-forwarded-host': 'desk.example:443', origin: 'https://desk.example' }, 'p3')).status, 200);
    // http 의 80 은 기본 포트, https 의 80 은 아니다
    assert.equal((await originCase(port, a.cookie, ws, { host: 'desk.example:80', 'x-forwarded-proto': 'http', origin: 'http://desk.example' }, 'p4')).status, 200);
    assert.equal((await originCase(port, a.cookie, ws, { host: 'desk.example:80', 'x-forwarded-proto': 'https', origin: 'https://desk.example' }, 'p5')).status, 403);
  });
});

test('W2 Fable-v-web-NEW1 역프록시가 Host 를 내부 이름으로 바꾸고 전달 머리글이 없으면 PUBLIC_ORIGIN(쉼표 목록)으로 허용', async () => {
  const prev = process.env.PUBLIC_ORIGIN;
  try {
    await withServer(async (base, port) => {
      const a = await getState(base);
      const ws = a.body.meta.ws;
      const h = { host: '10.0.0.5:3000' };
      delete process.env.PUBLIC_ORIGIN;
      assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://app-7gag.axhub.app' }, 'e1')).status, 403);
      process.env.PUBLIC_ORIGIN = 'https://app-7gag.axhub.app/, https://Other.example:443 ,not a url';
      assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://app-7gag.axhub.app' }, 'e2')).status, 200);
      assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://other.example' }, 'e3')).status, 200);
      assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'http://app-7gag.axhub.app' }, 'e4')).status, 403);
      assert.equal((await originCase(port, a.cookie, ws, { ...h, origin: 'https://evil.example' }, 'e5')).status, 403);
      // 브라우저가 출처를 밝히면 그것이 우선
      assert.equal((await originCase(port, a.cookie, ws, { ...h, 'sec-fetch-site': 'cross-site', origin: 'https://app-7gag.axhub.app' }, 'e6')).status, 403);
    });
  } finally {
    if (prev === undefined) delete process.env.PUBLIC_ORIGIN; else process.env.PUBLIC_ORIGIN = prev;
  }
});

// ---------- W3 메모 근거 낡음 ----------

function withHash(fn, impl) {
  const had = Object.prototype.hasOwnProperty.call(memoMod, 'memoFactsHash');
  const prev = memoMod.memoFactsHash;
  if (impl === undefined) delete memoMod.memoFactsHash; else memoMod.memoFactsHash = impl;
  try { return fn(); } finally { if (had) memoMod.memoFactsHash = prev; else delete memoMod.memoFactsHash; }
}

function stateWithMemos() {
  const s = project(B, []);
  const pv = s.judgments['PLAN-001'].version;
  const cv = s.judgments['CT-INF-001'].version;
  s.aiMemos['PLAN-001'] = { [pv]: { itemId: 'PLAN-001', judgmentVersion: pv, text: '메모', mode: 'template', valid: true, recommendation: 'hold', factsHash: 'aaaaaaaaaaaaaaaa', seq: 1 } };
  s.aiMemos['PLAN-002'] = { [s.judgments['PLAN-002'].version]: { itemId: 'PLAN-002', judgmentVersion: s.judgments['PLAN-002'].version, text: '옛 메모(해시 없음)', mode: 'template', valid: true, recommendation: 'hold', seq: 2 } };
  s.aiMemos['CT-INF-001'] = { [cv]: { itemId: 'CT-INF-001', judgmentVersion: cv, text: '계약 메모', mode: 'template', valid: true, recommendation: 'hold', factsHash: 'cccccccccccccccc', seq: 3 } };
  return s;
}

test('W3 GPT-N10 메모 사실 해시가 지금 사실과 다르면 memo.stale=true(기안·계약), 같거나 옛 메모(해시 없음)면 false', () => {
  const s = stateWithMemos();
  const v = withHash(() => view(s), (st, id) => (id === 'CT-INF-001' ? 'cccccccccccccccc' : 'bbbbbbbbbbbbbbbb'));
  assert.equal(v.plans.find((p) => p.id === 'PLAN-001').memo.stale, true);
  assert.equal(v.plans.find((p) => p.id === 'PLAN-002').memo.stale, false);
  assert.equal(v.contract.memo.stale, false);
  const v2 = withHash(() => view(s), () => 'dddddddddddddddd');
  assert.equal(v2.contract.memo.stale, true);
  // 상태 원본(메모 기록)은 바꾸지 않는다
  assert.equal(s.aiMemos['PLAN-001'][s.judgments['PLAN-001'].version].stale, undefined);
  // 메모가 없으면 null 그대로
  assert.equal(v.plans.find((p) => p.id === 'PLAN-003').memo, null);
});

test('W3 GPT-N10 memoFactsHash 가 없거나 실패하면 stale=false(지금 동작)', () => {
  const s = stateWithMemos();
  const none = withHash(() => view(s), undefined);
  assert.equal(none.plans.find((p) => p.id === 'PLAN-001').memo.stale, false);
  assert.equal(none.contract.memo.stale, false);
  const boom = withHash(() => view(s), () => { throw new Error('boom'); });
  assert.equal(boom.plans.find((p) => p.id === 'PLAN-001').memo.stale, false);
});

test('W3 GPT-N10 실제 메모: 만든 직후에는 낡지 않음(해시 함수가 있으면 그 값과 같다)', async () => {
  const s0 = project(B, []);
  const memo = await memoMod.generateMemo(s0, 'PLAN-019', { llm: null });
  const s = project(B, [{ type: 'ai.memo', actor: 'system', sourceKind: 'AI', requestKey: 'm', bizDate: s0.bizDate, seq: 1, payload: memo }]);
  const p = view(s).plans.find((x) => x.id === 'PLAN-019');
  assert.ok(p.memo);
  assert.equal(p.memo.stale, false);
  if (typeof memoMod.memoFactsHash === 'function' && memo.factsHash) assert.equal(memoMod.memoFactsHash(s, 'PLAN-019'), memo.factsHash);
});

// ---------- W4 계약 권한상향(체결 뒤) ----------

function elevatedContractState() {
  const s = project(B, []);
  s.contract.status = 'renewed';
  s.contract.flags = { ...s.contract.flags, elevate: true };
  s.contract.approvals = [{ role: 'masil_ceo', level: 1, decision: 'renew', version: s.judgments['CT-INF-001'].version, at: '2026-07-10', reason: '갱신', conditions: '성과 피 확인 후 정산' }];
  s.warnings.push({ kind: 'contract_elevate', itemId: 'CT-INF-001', text: '체결 뒤 사실이 바뀌어 필요한 승인권자가 그룹 CEO/이사회 — 고정 피 지급 전 상위 결재·그룹 보고' });
  return s;
}

test('W4 Fable-v-interview-NEW2 체결 뒤 권한상향(flags.elevate) 계약은 결정 가능 — 대기 수에도 센다', () => {
  const base = view(project(B, []));
  const s = elevatedContractState();
  const v = view(s);
  assert.equal(v.contract.decidable, true);
  const lv = s.judgments['CT-INF-001'].effective.level;
  assert.equal(v.counts.pendingByLevel[lv], base.counts.pendingByLevel[lv]);
  s.contract.flags.elevate = false;
  const v2 = view(s);
  assert.equal(v2.contract.decidable, false);
  assert.equal(v2.counts.pendingByLevel[lv], base.counts.pendingByLevel[lv] - 1);
});

// ---------- 화면(public/app.js) 시험 도구: 가짜 DOM 에서 화면 코드를 그대로 돌린다 ----------

const APP_JS = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const unesc = (x) => String(x).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function makeEl(id, tag = 'DIV', init = {}) {
  return {
    id, tagName: tag, type: init.type || '', value: init.value != null ? init.value : '', checked: false, disabled: false, hidden: false,
    textContent: '', min: '', options: init.options || [], dataset: {}, children: [], listeners: {}, _html: '',
    get innerHTML() { return this._html; },
    set innerHTML(v) { this._html = String(v); },
    classList: { toggle() {} },
    appendChild(c) { this.children.push(c); return c; },
    remove() {},
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelectorAll() { return []; },
    querySelector() { return null; },
    checkValidity() { return true; },
    reportValidity() { return true; },
    setCustomValidity() {},
    closest() { return null; },
  };
}

// 그린 HTML 에서 id 가 있는 요소를 가짜 요소로 만든다(입력 초기값·선택지 포함)
function parseIds(html) {
  const out = {};
  const re = /<(\w+)\b([^>]*?)\bid="([^"]+)"([^>]*)>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1].toUpperCase();
    const attrs = `${m[2]} ${m[4]}`;
    const init = {};
    const t = /\btype="([^"]*)"/.exec(attrs);
    if (t) init.type = t[1];
    if (tag === 'SELECT') {
      const end = html.indexOf('</select>', re.lastIndex);
      const inner = html.slice(re.lastIndex, end < 0 ? undefined : end);
      init.options = [...inner.matchAll(/<option\b([^>]*)>/g)].map((o) => { const val = /\bvalue="([^"]*)"/.exec(o[1]); return { value: val ? unesc(val[1]) : '', selected: /\bselected\b/.test(o[1]) }; });
      const sel = init.options.find((o) => o.selected) || init.options[0];
      init.value = sel ? sel.value : '';
    } else if (tag === 'INPUT') {
      const val = /\bvalue="([^"]*)"/.exec(attrs);
      init.value = val ? unesc(val[1]) : '';
    }
    out[unesc(m[3])] = makeEl(unesc(m[3]), tag, init);
  }
  return out;
}

const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

async function bootClient({ state, role = 'group_ceo', hash = '#/dashboard', routes = {} }) {
  const statics = {};
  for (const id of ['toast', 'bizDate', 'clockTo', 'role', 'modeBadges', 'inboxCount', 'taskCount', 'clockForm', 'resetBtn']) statics[id] = makeEl(id);
  let reg = {};
  const renders = [];
  const viewEl = makeEl('view', 'MAIN');
  Object.defineProperty(viewEl, 'innerHTML', {
    get() { return this._html; },
    set(v) { this._html = String(v); renders.push(this._html); reg = parseIds(this._html); },
  });
  const docListeners = {};
  const calls = [];
  const document = {
    querySelector(s) { if (s === '#view') return viewEl; if (s.startsWith('#')) return statics[s.slice(1)] || reg[s.slice(1)] || null; return null; },
    querySelectorAll(s) { return s.startsWith('#view input[id]') ? Object.values(reg).filter((e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName)) : []; },
    getElementById(id) { return id === 'view' ? viewEl : statics[id] || reg[id] || null; },
    createElement(tag) { return makeEl('', tag.toUpperCase()); },
    addEventListener(type, fn) { docListeners[type] = fn; },
  };
  let current = clone(state);
  const fetchImpl = async (url, opts) => {
    const body = opts && opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, body });
    const h = routes[url];
    const r = h ? h(body) : { status: 200, body: current };
    if (r.next) current = clone(r.next);
    return { ok: r.status < 400, status: r.status, json: async () => clone(r.body) };
  };
  let uid = 0;
  const ctx = {
    document, location: { hash }, localStorage: { getItem: (k) => (k === 'role' ? role : null), setItem() {} },
    fetch: fetchImpl, setTimeout: () => 0, crypto: { randomUUID: () => `u${(uid += 1)}` }, CSS: { escape: (x) => x }, console,
  };
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  ctx.confirm = () => true;
  vm.createContext(ctx);
  vm.runInContext(APP_JS, ctx);
  await flush();
  return {
    renders, calls, reg: () => reg, html: () => viewEl._html,
    toasts: () => statics.toast.children.map((c) => c.textContent),
    setState(s) { current = clone(s); },
    async click(dataset) {
      const form = makeEl('', 'FORM');
      const t = makeEl('', 'BUTTON');
      t.dataset = dataset;
      t.closest = (sel) => (sel === '[data-form]' ? form : t);
      t.parentElement = makeEl('', 'DIV');
      await docListeners.click({ target: t, preventDefault() {} });
      await flush();
    },
  };
}

const META = { storeMode: 'memory', aiMode: 'template', aiModel: null, aiLimit: {} };
const viewOf = (s, ws = 'aaaaaaaaaaaaaaaa') => clone(view(s, { ...META, ws }));

test('W4 Fable-v-interview-NEW2 화면: 계약 권한상향(체결 뒤) 배지·추인(renew) 결정 양식, 경고는 붉게', async () => {
  const st = viewOf(elevatedContractState());
  const ui = await bootClient({ state: st, role: 'group_ceo', hash: '#/inbox' });
  await ui.click({ sel: 'CT-INF-001' });
  const html = ui.html();
  assert.match(html, /권한상향\(체결 뒤\)/);
  assert.match(html, /data-dec="renew"[^>]*>[^<]*추인/);
  assert.doesNotMatch(html, /data-dec="terminate"/);
  assert.doesNotMatch(html, /data-dec="change"/);
  assert.doesNotMatch(html, /id="decAgreed"/);
  // 보드의 계약 행에도 배지
  const board = await bootClient({ state: st, role: 'group_ceo', hash: '#/board' });
  assert.match(board.html(), /권한상향\(체결 뒤\)/);
  // 상황판 경고(contract_elevate)는 붉은 줄
  const dash = await bootClient({ state: st, role: 'group_ceo', hash: '#/dashboard' });
  assert.match(dash.html(), /<li class="bad" data-item="CT-INF-001">체결 뒤 사실이 바뀌어/);
});

// ---------- W5 새 경고 문구·변경안 미승인 자동확정 로그 ----------

test('W5 GPT-N05 화면: 기한 로그 amendedUnapproved 는 결재 이력에 \'변경안 미승인 자동확정\', 새 경고 문구는 그대로', async () => {
  const s = project(B, []);
  const p = s.plans['PLAN-001'];
  p.status = 'auto_confirmed';
  p.termsRev = 1;
  p.flags = { unauthorized: true, amended: true };
  p.approvals = [{ role: 'group_ceo', level: 2, decision: 'approve', version: s.judgments['PLAN-001'].version, termsRev: 0, at: '2026-07-02', reason: '승인' }];
  p.log.push({ kind: 'deadline', at: '2026-07-18', result: 'auto_confirmed', amendedUnapproved: true });
  s.plans['PLAN-002'].status = 'confirmed';
  s.plans['PLAN-002'].log.push({ kind: 'deadline', at: '2026-07-18', result: 'confirmed' });
  s.warnings.push({ kind: 'amended', itemId: 'PLAN-001', text: 'PLAN-001 변경안 미승인 상태로 자동확정 — 권한 미경유' });
  s.warnings.push({ kind: 'amended', itemId: 'PLAN-003', text: 'PLAN-003 집행 뒤 조건 변경 — 사후 재승인·차액 보고' });
  const st = viewOf(s);
  const ui = await bootClient({ state: st, role: 'group_ceo', hash: '#/inbox' });
  await ui.click({ sel: 'PLAN-001' });
  assert.match(ui.html(), /<h3>결재 이력<\/h3><ul class="reasons">.*<li>7\/18 확정기한 경과 — (<span[^>]*>)?변경안 미승인 자동확정/s);
  await ui.click({ sel: 'PLAN-002' });
  assert.match(ui.html(), /7\/18[^<]*확정기한 경과/);
  assert.doesNotMatch(ui.html(), /변경안 미승인 자동확정/);
  const dash = await bootClient({ state: st, hash: '#/dashboard' });
  assert.match(dash.html(), /PLAN-001 변경안 미승인 상태로 자동확정 — 권한 미경유/);
  assert.match(dash.html(), /PLAN-003 집행 뒤 조건 변경 — 사후 재승인·차액 보고/);
});

// ---------- W3·W9 화면 표시 ----------

test('W3 GPT-N10 화면: 근거가 바뀐 메모는 \'근거가 바뀐 메모 — 다시 만들기\'', async () => {
  const s = stateWithMemos();
  const st = withHash(() => viewOf(s), () => 'bbbbbbbbbbbbbbbb');
  const ui = await bootClient({ state: st, role: 'group_ceo', hash: '#/inbox' });
  await ui.click({ sel: 'PLAN-001' });
  assert.match(ui.html(), /근거가 바뀐 메모 — 다시 만들기/);
  await ui.click({ sel: 'PLAN-002' });
  assert.doesNotMatch(ui.html(), /근거가 바뀐 메모/);
});

test('W9 Fable-v-core-a-NEW4 상대 합의가 이전 조건(termsRev 다름)이면 화면 데이터 agreement.stale, 화면 \'이전 조건 합의(무효)\'', async () => {
  const s = project(B, []);
  const p = s.plans['PLAN-002'];
  p.status = 'conditional';
  p.conditions = '집행일 8/10 이후';
  p.termsRev = 1;
  p.agreement = { accepted: true, at: '2026-07-05', termsRev: 0 };
  s.plans['PLAN-003'].status = 'conditional';
  s.plans['PLAN-003'].conditions = '조건';
  s.plans['PLAN-003'].agreement = { accepted: true, at: '2026-07-05', termsRev: 0 };
  s.plans['PLAN-004'].status = 'conditional';
  s.plans['PLAN-004'].conditions = '조건';
  s.plans['PLAN-004'].agreement = { accepted: true, at: '2026-07-05' }; // 옛 기록(조건 판 없음)
  const v = view(s);
  assert.equal(v.plans.find((x) => x.id === 'PLAN-002').agreement.stale, true);
  assert.equal(v.plans.find((x) => x.id === 'PLAN-003').agreement.stale, false);
  assert.equal(v.plans.find((x) => x.id === 'PLAN-004').agreement.stale, false);
  assert.equal(v.plans.find((x) => x.id === 'PLAN-005').agreement, null);
  assert.equal(s.plans['PLAN-002'].agreement.stale, undefined, '상태 원본은 그대로');
  const ui = await bootClient({ state: clone(view(s, { ...META, ws: 'aaaaaaaaaaaaaaaa' })), role: 'group_ceo', hash: '#/inbox' });
  await ui.click({ sel: 'PLAN-002' });
  assert.match(ui.html(), /이전 조건 합의\(무효\)/);
  await ui.click({ sel: 'PLAN-003' });
  assert.doesNotMatch(ui.html(), /이전 조건 합의/);
  assert.match(ui.html(), /상대 합의/);
});

// ---------- W6 원본 CSV 파일 누락 ----------

test('W6 Fable-v-web-NEW2 원본 폴더는 있는데 CSV 가 빠지면 \'원본 파일을 찾지 못했어요: <경로> (RAW_DATA_DIR 확인)\' 후 종료(스택트레이스 없음)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raw-part-'));
  try {
    // 일부만 풀린 원본: 기안 CSV 만 빠짐
    for (const [key, rel] of Object.entries(FILES)) {
      if (key === 'plans') continue;
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.symlinkSync(path.join(DEFAULT_ROOT, rel), path.join(dir, rel));
    }
    const env = { ...process.env, RAW_DATA_DIR: dir, PORT: '0' };
    delete env.ANTHROPIC_API_KEY;
    delete env.DATABASE_URL;
    const missing = path.join(dir, FILES.plans);
    for (const args of [['-e', "require('./src/data/load').loadRaw()"], ['-e', "require('./src/data/load').rawChecksum()"], ['server.js']]) {
      const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8', timeout: 20000 });
      assert.notEqual(r.status, 0, args.join(' '));
      assert.ok(r.stderr.includes(`원본 파일을 찾지 못했어요: ${missing} (RAW_DATA_DIR 확인)`), r.stderr);
      assert.doesNotMatch(r.stderr, /\n\s+at /, '스택트레이스 없음');
      assert.doesNotMatch(r.stderr, /ENOENT/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- W7 재전망 미리보기 실패 뒤 다시 그림 ----------

test('W7 Fable-v-ui-NEW1 재전망 미리보기가 409(다른 탭 초기화)면 새 상태로 다시 그리고 입력값은 유지', async () => {
  const s1 = viewOf(project(B, []), 'aaaaaaaaaaaaaaaa');
  const s2 = clone(s1);
  s2.meta.ws = 'bbbbbbbbbbbbbbbb';
  s2.history.push({ kind: 'event', seq: 9, bizDate: '2026-07-02', actor: 'finance', type: 'W7-새상태-표시' });
  const ui = await bootClient({
    state: s1, role: 'finance', hash: '#/events',
    routes: { '/api/preview': () => ({ status: 409, body: { error: '다른 탭에서 작업 공간을 초기화했어요. 새 상태를 불러왔어요 — 다시 확인해 주세요.', state: s2 }, next: s2 }) },
  });
  assert.doesNotMatch(ui.html(), /W7-새상태-표시/);
  const r = ui.reg();
  r.rfKind.value = 'outflow';
  r.rfDate.value = '2026-07-24';
  r.rfAmt.value = '123456789';
  r.rfCert.value = 'confirmed';
  r.rfLabel.value = '거래처 통보';
  const before = ui.renders.length;
  await ui.click({ evSend: 'reforecast' });
  const pv = ui.calls.find((c) => c.url === '/api/preview');
  assert.ok(pv, '미리보기 요청');
  assert.equal(pv.body.expectedWs, 'aaaaaaaaaaaaaaaa');
  assert.ok(ui.renders.length > before, '다시 그림');
  assert.match(ui.html(), /W7-새상태-표시/);
  assert.equal(ui.reg().rfAmt.value, '123456789', '입력값 유지');
  assert.equal(ui.reg().rfLabel.value, '거래처 통보');
  assert.ok(ui.toasts().some((t) => /다른 탭에서 작업 공간을 초기화했어요/.test(t)));
});

// ---------- W8 390px 보드 표 ----------

test('W8 Fable-v-ui-NEW2 좁은 화면(600px 이하)에서 넓은 표(.wide)의 th·td 는 줄바꿈하지 않는다', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  const m = /@media\s*\(max-width:\s*600px\)\s*\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(m, '600px 미디어 블록');
  const rules = [...m[1].matchAll(/([^{}]+)\{([^}]*)\}/g)].map((x) => ({ sel: x[1].split(',').map((y) => y.trim()), body: x[2] }));
  const nowrap = rules.filter((r) => /white-space:\s*nowrap/.test(r.body)).flatMap((r) => r.sel);
  assert.ok(nowrap.includes('.tablewrap > table.wide th'), nowrap.join(' | '));
  assert.ok(nowrap.includes('.tablewrap > table.wide td'), nowrap.join(' | '));
});
