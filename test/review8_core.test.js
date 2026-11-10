// 4회차 5차(마지막) 검토 — 엔진·화면(기준 rulings5 E1~E3) 재현 시험.
// 재현 코드는 gpt7_answer.md 공통 코드(매 사건 validateEvent 통과 뒤 project 재생)와 재현 A·B 를 그대로 쓴다.
// 화면은 review7_core 의 가짜 DOM 도구(bootClient)로 public/app.js 를 실제로 실행한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { view } = require('../src/web/view');

const ROOT = path.join(__dirname, '..');
const B = buildBaseline(loadRaw());
const CT = 'CT-INF-001';
const clone = (x) => JSON.parse(JSON.stringify(x));

const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (itemId, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', {
  itemId, decision, judgmentVersion: s.judgments[itemId].version, reason: '재현', ...extra,
}, actor);
const G = (gapId, value) => E('gap.answered', { gapId, value, answer: '확인: ' + value }, gapId === 'feeSchedule' ? 'contract_mgr' : 'finance');
const RF = (...changes) => E('finance.reforecast', { changes });
const T = (to) => E('clock.advanced', { to });
const gaps = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after')];
const DELIVER = (s) => E('task.updated', { taskId: s.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
const COUNTER = (fee) => E('external.reply', { target: CT, reply: 'counter', terms: { fixedFeeKrw: fee } }, 'contract_mgr');
const ACCEPT = E('external.reply', { target: CT, reply: 'accept' }, 'contract_mgr');
const check = (s, e) => validateEvent(s, typeof e === 'function' ? e(s) : e);

function runEv(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1, requestKey: 'r' + events.length };
    const v = validateEvent(s, e);
    if (!v.ok) throw Error(JSON.stringify(v));
    events.push(e);
    s = project(B, events);
  }
  return { s, events };
}
const run = (steps) => runEv(steps).s;

// ---- E1 같은 채널·같은 기존 일수의 미확정 결제조건 연장 여럿 → R14 는 가장 불리한 것(toDays 최대) 하나로 ----

const tc = (n) => ({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: n, certainty: 'unconfirmed' });
const HIGHER = /이 건은 더 높은 승인권자가 결재해야 해요/;
const uaEnds = (s) => s.route.alternatives.filter((a) => a.key === 'unconfirmedAdverse').flatMap((a) => a.windows.map((w) => w.end));

test('E1 GPT-X01 미확정 결제조건 90→120·90→150 은 입력 순서와 무관 — 두 순서 모두 하회 구간 끝 9/30·PLAN-020 그룹 CEO·Masil 승인 403(재현 A)', () => {
  for (const order of [[120, 150], [150, 120]]) {
    const s = run([...gaps, ...order.map((n) => RF(tc(n)))]);
    // 두 시나리오 모두 열린 채(기록은 입력 그대로)
    assert.deepEqual(s.scenarioOverlays.map((o) => o.toDays), order, String(order));
    assert.deepEqual(uaEnds(s), ['2026-09-30'], String(order));
    assert.equal(s.judgments['PLAN-020'].effective.level, 2, String(order));
    const r = check(s, D('PLAN-020', 'approve', 'masil_ceo'));
    assert.equal(r.ok, false, String(order));
    assert.equal(r.code, 403, String(order));
    assert.match(r.message, HIGHER);
    assert.deepEqual(check(s, D('PLAN-020', 'approve', 'group_ceo')), { ok: true }, String(order));
  }
});

test('E1 GPT-X01 재현 A 끝부분: 120→150 순서에서 Masil 승인만으로 PLAN-020 이 확정까지 가지 않는다(Masil 승인 사건 자체가 403)', () => {
  assert.throws(() => run([...gaps, RF(tc(120)), RF(tc(150)), D('PLAN-020', 'approve', 'masil_ceo'), T('2026-09-24')]), /"code":403/);
  // 그룹 CEO 승인이면 확정
  const s = run([...gaps, RF(tc(120)), RF(tc(150)), D('PLAN-020', 'approve', 'group_ceo'), T('2026-09-24')]);
  assert.equal(s.plans['PLAN-020'].status, 'confirmed');
});

test('E1 순서 무관은 모든 판정에 — 120·150 두 순서의 승인권자·대안 하회 구간이 150 하나만 넣은 것과 같다', () => {
  const only = run([...gaps, RF(tc(150))]);
  const a = run([...gaps, RF(tc(120)), RF(tc(150))]);
  const b = run([...gaps, RF(tc(150)), RF(tc(120))]);
  const levels = (s) => Object.fromEntries(Object.entries(s.judgments).map(([id, j]) => [id, j.effective.level]));
  const alts = (s) => s.route.alternatives.map((x) => [x.key, x.windows.map((w) => [w.start, w.end])]);
  assert.deepEqual(levels(a), levels(only));
  assert.deepEqual(levels(b), levels(only));
  assert.deepEqual(alts(a), alts(only));
  assert.deepEqual(alts(b), alts(only));
  // 한 사건 안 두 항목도 같은 결과
  const one = run([...gaps, RF(tc(120), tc(150))]);
  assert.deepEqual(levels(one), levels(only));
  assert.deepEqual(uaEnds(one), ['2026-09-30']);
});

test('E1 가장 불리한 150 시나리오를 확정 90→150 으로 닫으면 남은 120 은 더는 적용되지 않는다(기존 일수 90 이 아님) — 확정 전망 끝 9/30', () => {
  const s = run([...gaps, RF(tc(120)), RF(tc(150)), RF({ ...tc(150), certainty: 'confirmed' })]);
  assert.deepEqual(s.scenarioOverlays.map((o) => o.toDays), [120]);
  assert.equal(s.judgments['PLAN-020'].effective.level, 2);
  assert.equal(check(s, D('PLAN-020', 'approve', 'masil_ceo')).code, 403);
  // 남은 120 시나리오의 승인권자 영향(G1): 확정 150일 이하라 불리하지 않음 — 대안 = 확정 전망, 어떤 판정도 의존하지 않음
  assert.deepEqual(uaEnds(s), s.route.windows.map((w) => w.end));
  assert.deepEqual(Object.entries(s.judgments).filter(([, j]) => j.dependsOn.includes('unconfirmedAdverse')).map(([id]) => id), []);
  assert.equal(s.judgments['PLAN-020'].effective.reasons.some((r) => r.rule === 'R14'), false);
});

// ---- 가짜 DOM 도구(review7_core 와 같은 것) ----

const APP_JS = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const unesc = (x) => String(x).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function makeEl(id, tag = 'DIV', init = {}) {
  return {
    id, tagName: tag, type: init.type || '', value: init.value != null ? init.value : '', checked: Boolean(init.checked), disabled: false, hidden: false,
    textContent: '', min: '', options: init.options || [], dataset: init.dataset || {}, children: [], listeners: {}, _html: '',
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
      init.checked = /\bchecked\b/.test(attrs);
    }
    init.dataset = Object.fromEntries([...attrs.matchAll(/\bdata-([\w-]+)="([^"]*)"/g)].map((d) => [d[1].replace(/-(\w)/g, (_, c) => c.toUpperCase()), unesc(d[2])]));
    out[unesc(m[3])] = makeEl(unesc(m[3]), tag, init);
  }
  return out;
}

const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

async function bootClient({ state, role = 'group_ceo', hash = '#/dashboard', routes = {} }) {
  const statics = {};
  for (const id of ['toast', 'bizDate', 'clockTo', 'role', 'modeBadges', 'inboxCount', 'taskCount', 'clockForm', 'resetBtn']) statics[id] = makeEl(id);
  let reg = {};
  const viewEl = makeEl('view', 'MAIN');
  Object.defineProperty(viewEl, 'innerHTML', {
    get() { return this._html; },
    set(v) { this._html = String(v); reg = parseIds(this._html); },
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
    calls, reg: () => reg, html: () => viewEl._html, statics,
    toasts: () => statics.toast.children.map((c) => c.textContent),
    async click(dataset, parent = {}) {
      const form = makeEl('', 'FORM');
      const t = makeEl('', 'BUTTON');
      t.dataset = dataset;
      t.closest = (sel) => (sel === '[data-form]' ? form : t);
      t.parentElement = makeEl('', 'DIV', { dataset: parent });
      await docListeners.click({ target: t, preventDefault() {} });
      await flush();
    },
  };
}

const META = { storeMode: 'memory', aiMode: 'template', aiModel: null, aiLimit: {} };
const viewOf = (s, ws = 'aaaaaaaaaaaaaaaa') => clone(view(s, { ...META, ws }));

// 서버 /api/events 와 같은 검증·재생 — 통과하면 기록·새 상태, 아니면 그 코드·문구 그대로(app.js 의 오류 처리 확인용)
function fakeServer(events0) {
  const events = [...events0];
  let s = project(B, events);
  const routes = {
    '/api/events': (body) => {
      const e = { type: body.type, actor: body.actor, payload: body.payload, seq: events.length + 1, requestKey: body.requestKey };
      const v = validateEvent(s, e);
      if (!v.ok) return { status: v.code, body: { error: v.message } };
      events.push(e);
      s = project(B, events);
      const st = viewOf(s);
      return { status: 200, body: { ok: true, state: st }, next: st };
    },
  };
  return { routes, events, state: () => s };
}

const decButtons = (html) => [...html.matchAll(/data-dec="(\w+)"/g)].map((m) => m[1]);
const RECHECK = '제안·체결 금액으로 승인권자를 다시 확인해요';

async function openContract(s, role, routes) {
  const ui = await bootClient({ state: viewOf(s), role, hash: '#/inbox', routes });
  await ui.click({ sel: CT });
  return ui;
}

function fill(ui, { reason = '9억 조건으로 조정', cond = '성과 피 확인 후 정산', fee } = {}) {
  const r = ui.reg();
  r.decReason.value = reason;
  r.decCond.value = cond;
  if (fee != null) r.decFee.value = String(fee);
}

// ---- E2 계약 결정 화면: 판정 권한보다 낮아도 조건변경 제안·역제안 금액 갱신 승인은 보여 주고, 서버가 그 금액으로 다시 판정 ----

test('E2 GPT-X02 재현 B(통보접수): Masil 대표에게 28억 계약(그룹 CEO 판정)의 조건변경 제안 양식 — 해지·보류·현재 조건 갱신은 없음, 안내 문구', async () => {
  const s = run(gaps);
  assert.equal(s.contract.status, 'received');
  assert.equal(s.judgments[CT].effective.level, 2);
  assert.deepEqual(check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 9e8 }, conditions: '확인' })), { ok: true });
  const ui = await openContract(s, 'masil_ceo');
  const html = ui.html();
  assert.deepEqual(decButtons(html), ['change']);
  assert.match(html, /data-decide="CT-INF-001"/);
  assert.match(html, /<button class="warn" data-dec="change">조건변경 제안<\/button>/);
  assert.ok(ui.reg().decFee, '제안 고정 피 입력');
  assert.ok(ui.reg().decReason && ui.reg().decCond);
  assert.equal(ui.reg().decAgreed, undefined, '역제안이 없으면 합의 고정 피 칸 없음');
  assert.ok(html.includes(RECHECK));
  // 해지·보류·현재 조건 갱신은 판정 권한(그룹 CEO/이사회) 이상만
  assert.match(html, /해지·보류·현재 조건 갱신은 그룹 CEO\/이사회 결재 대상이에요/);
});

test('E2 GPT-X02 Masil 대표 9억 조건변경 제안을 화면에서 내면 서버 검증 통과 → 통보 준비(제안 9억)', async () => {
  const srv = fakeServer([]);
  // gaps 를 서버 기록으로
  for (const g of gaps) srv.routes['/api/events']({ ...g, requestKey: `g${g.payload.gapId}` });
  const ui = await openContract(srv.state(), 'masil_ceo', srv.routes);
  fill(ui, { fee: 900000000 });
  await ui.click({ dec: 'change' }, { decide: CT });
  const sent = ui.calls.find((c) => c.url === '/api/events');
  assert.ok(sent, '결정 요청');
  assert.equal(sent.body.actor, 'masil_ceo');
  assert.equal(sent.body.payload.decision, 'change');
  assert.deepEqual(sent.body.payload.terms, { fixedFeeKrw: 900000000 });
  assert.equal(srv.state().contract.status, 'notice_pending');
  assert.deepEqual(srv.state().contract.proposed, { fixedFeeKrw: 900000000 });
  assert.equal(srv.state().contract.approvals.at(-1).role, 'masil_ceo');
  assert.ok(ui.toasts().some((t) => /결정을 기록했어요/.test(t)));
});

test('E2 GPT-X02 Masil 대표가 한도 넘는 15억을 제안하면 서버 403 문구 그대로 표시, 입력 유지', async () => {
  const srv = fakeServer([]);
  for (const g of gaps) srv.routes['/api/events']({ ...g, requestKey: `g${g.payload.gapId}` });
  const ui = await openContract(srv.state(), 'masil_ceo', srv.routes);
  fill(ui, { reason: '15억으로 조정', fee: 1500000000 });
  await ui.click({ dec: 'change' }, { decide: CT });
  const msg = '1,500,000,000원 조건으로 체결·제안하려면 그룹 CEO/이사회 결재가 필요해요.';
  assert.ok(ui.toasts().includes(msg), JSON.stringify(ui.toasts()));
  assert.equal(srv.state().contract.status, 'received');
  const r = ui.reg();
  assert.equal(r.decFee.value, '1500000000');
  assert.equal(r.decReason.value, '15억으로 조정');
  assert.equal(r.decCond.value, '성과 피 확인 후 정산');
});

test('E2 GPT-X02 재현 B(역제안 9억 뒤 계약효력 미확인): Masil 대표에게 \'역제안 금액으로 갱신 승인\'·조건변경 제안 — 누르면 9억으로 체결', async () => {
  const steps = [...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 18e8 }, conditions: '확인' }), DELIVER, COUNTER(9e8)];
  const { s, events } = runEv(steps);
  assert.equal(s.contract.status, 'effect_unknown');
  assert.equal(s.judgments[CT].effective.level, 2);
  assert.deepEqual(check(s, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 9e8 }, conditions: '확인' })), { ok: true });
  const srv = fakeServer(events);
  const ui = await openContract(srv.state(), 'masil_ceo', srv.routes);
  const html = ui.html();
  assert.deepEqual(decButtons(html).sort(), ['change', 'renew']);
  assert.match(html, /<button class="ok" data-dec="renew">역제안 금액으로 갱신 승인<\/button>/);
  assert.equal(ui.reg().decAgreed.value, '900000000');
  assert.match(html, /id="decAgreed" type="number" readonly/);
  assert.ok(html.includes(RECHECK));
  fill(ui, { reason: '역제안 수락' });
  await ui.click({ dec: 'renew' }, { decide: CT });
  const sent = ui.calls.find((c) => c.url === '/api/events');
  assert.deepEqual(sent.body.payload.terms, { fixedFeeKrw: 900000000 });
  assert.equal(sent.body.payload.decision, 'renew');
  assert.equal(srv.state().contract.status, 'renewed');
  assert.deepEqual(srv.state().contract.terms, { fixedFeeKrw: 900000000 });
});

test('E2 GPT-X02 역제안이 한도를 넘으면(15억) Masil 대표의 역제안 갱신 승인은 서버 403 문구 그대로, 입력 유지', async () => {
  const { events } = runEv([...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 18e8 }, conditions: '확인' }), DELIVER, COUNTER(15e8)]);
  const srv = fakeServer(events);
  const ui = await openContract(srv.state(), 'masil_ceo', srv.routes);
  assert.match(ui.html(), /역제안 금액으로 갱신 승인/);
  fill(ui, { reason: '역제안 수락 시도' });
  await ui.click({ dec: 'renew' }, { decide: CT });
  assert.ok(ui.toasts().includes('1,500,000,000원 조건으로 체결·제안하려면 그룹 CEO/이사회 결재가 필요해요.'), JSON.stringify(ui.toasts()));
  assert.equal(srv.state().contract.status, 'effect_unknown');
  assert.equal(ui.reg().decReason.value, '역제안 수락 시도');
  assert.equal(ui.reg().decAgreed.value, '1500000000');
});

test('E2 판정 권한 이상(그룹 CEO)은 지금처럼 네 결정, 결재권 없는 역할·계약 최소 권한(Masil) 미만 역할에는 결정 양식 없음, 체결 뒤 추인은 상위만', async () => {
  const s = run(gaps);
  const ceo = await openContract(s, 'group_ceo');
  assert.deepEqual(decButtons(ceo.html()), ['renew', 'change', 'terminate', 'hold']);
  assert.ok(!ceo.html().includes(RECHECK));
  for (const role of ['marketing', 'finance', 'contract_mgr']) {
    const ui = await openContract(s, role);
    assert.deepEqual(decButtons(ui.html()), [], role);
    assert.doesNotMatch(ui.html(), /data-decide="CT-INF-001"/, role);
  }
  // 판정이 Masil 대표(한도 30억)면 Masil 대표는 네 결정 그대로
  const low = run([E('policy.changed', { key: 'contractLimit', value: 3000000000, resolved: true }, 'group_ceo'), G('feeSchedule', 'monthly_after')]);
  assert.equal(low.judgments[CT].effective.level, 1);
  const m = await openContract(low, 'masil_ceo');
  assert.deepEqual(decButtons(m.html()), ['renew', 'change', 'terminate', 'hold']);
  // 체결 뒤 권한상향(추인 대기) 계약은 Masil 대표에게 제안·체결 양식을 열지 않는다
  const el = project(B, []);
  el.contract.status = 'renewed';
  el.contract.flags = { ...el.contract.flags, elevate: true };
  const r = await openContract(el, 'masil_ceo');
  assert.deepEqual(decButtons(r.html()), []);
});

// ---- E3 통보 준비·협상중은 '결정이 끝났어요' 가 아니라 회신 대기 ----

const WAIT = '상대 회신(통보 도달) 대기 중 — 회신이 오면 다시 결정해요';

test('E3 Fable v3-ui NEW3 통보 준비·협상중 계약 상세·메모 블록은 회신 대기 문구 — \'결정이 끝났어요\'·\'결정이 끝난 건이라\' 없음', async () => {
  const pending = run([...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 18e8 }, conditions: '확인' })]);
  const nego = run([...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 18e8 }, conditions: '확인' }), DELIVER]);
  assert.equal(pending.contract.status, 'notice_pending');
  assert.equal(nego.contract.status, 'negotiating');
  for (const s of [pending, nego]) {
    for (const role of ['group_ceo', 'masil_ceo', 'finance']) {
      const ui = await openContract(s, role);
      const html = ui.html();
      const card = html.slice(html.indexOf('전속계약 · '));
      assert.equal(card.split(WAIT).length - 1, 2, `${s.contract.status} ${role}: 상세·메모 두 곳`);
      assert.doesNotMatch(card, /결정이 끝났어요/, `${s.contract.status} ${role}`);
      assert.doesNotMatch(card, /결정이 끝난 건이라/, `${s.contract.status} ${role}`);
      assert.deepEqual(decButtons(html), [], `${s.contract.status} ${role}`);
    }
  }
});

test('E3 끝난 상태(갱신 체결·조건변경 체결·해지확정·자동갱신)만 \'결정이 끝났어요\'', async () => {
  const states = {
    renewed: run([...gaps, D(CT, 'renew', 'group_ceo', { conditions: '확인' })]),
    changed_agreed: run([...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 18e8 }, conditions: '확인' }), DELIVER, ACCEPT]),
    terminated: run([...gaps, D(CT, 'terminate', 'group_ceo'), DELIVER]),
    auto_renewed: run([...gaps, T('2026-07-18')]),
  };
  for (const [st, s] of Object.entries(states)) {
    assert.equal(s.contract.status, st);
    const ui = await openContract(s, 'group_ceo');
    const card = ui.html().slice(ui.html().indexOf('전속계약 · '));
    assert.match(card, /결정이 끝났어요\./, st);
    assert.match(card, /결정이 끝난 건이라 새 메모를 만들지 않아요/, st);
    assert.ok(!card.includes(WAIT), st);
  }
});
