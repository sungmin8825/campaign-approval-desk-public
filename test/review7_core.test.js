// 4회차 4차 검토(GPT N01·N02) — 엔진·화면(기준 rulings4 K1·K2) 재현 시험.
// 재현 코드는 gpt6_answer.md 공통 코드(매 사건 validateEvent 통과 뒤 project 재생)를 그대로 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { previewImpact } = require('../src/workflow/service');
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
const T = (to) => E('clock.advanced', { to });
const RF = (...changes) => E('finance.reforecast', { changes });
const O = (date, amountKrw, certainty = 'confirmed', label = '재현') => ({ kind: 'outflow', date, amountKrw, certainty, label });
const POLICY = (key, value) => E('policy.changed', { key, value, resolved: true }, 'group_ceo');
const DELIVER = (s) => E('task.updated', { taskId: s.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
const COUNTER = (fee) => E('external.reply', { target: CT, reply: 'counter', terms: { fixedFeeKrw: fee } }, 'contract_mgr');
const gaps = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after')];
const lv = (s, id) => s.judgments[id].effective.level;
const check = (s, x) => validateEvent(s, typeof x === 'function' ? x(s) : x);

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

// ---- K1 미확정 시나리오 식별자 = 항목 단위 sid('<seq>.<항목 순번>') ----

const N01_INPUTS = [...gaps, RF(
  O('2026-09-09', 4e9, 'unconfirmed', '소송 합의금 예상'),
  O('2026-09-10', 1, 'unconfirmed', '배송비 예상'),
)];

test('K1 GPT-N01 같은 사건의 두 미확정 항목은 sid 3.0·3.1 — 배송비(3.1)만 해소하면 소송 합의금은 열린 채 PLAN-019 그룹 CEO·Masil 승인 403(재현 1)', () => {
  const before = run(N01_INPUTS);
  assert.deepEqual(before.scenarioOverlays.map((o) => [o.seq, o.sid, o.label]), [[3, '3.0', '소송 합의금 예상'], [3, '3.1', '배송비 예상']]);
  // 재현 그대로의 사건 번호(resolves:[3])는 이제 형식 오류 — 두 항목을 한꺼번에 닫지 못한다
  const legacy = check(before, RF({ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: [3] }));
  assert.equal(legacy.code, 422);
  const after = run([...N01_INPUTS, RF({ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: ['3.1'] })]);
  assert.equal(after.scenarioOverlays.length, 1);
  assert.equal(after.scenarioOverlays[0].sid, '3.0');
  assert.equal(after.scenarioOverlays[0].label, '소송 합의금 예상');
  assert.deepEqual(after.closedScenarios.map((x) => [x.scenario.sid, x.scenario.label]), [['3.1', '배송비 예상']]);
  assert.equal(lv(before, 'PLAN-019'), 2);
  assert.equal(lv(after, 'PLAN-019'), 2);
  assert.equal(check(after, D('PLAN-019', 'approve', 'masil_ceo')).code, 403);
  // resolves 없이 같은 항목(종류·날짜·금액)이면 자동 규칙도 그 항목만
  const auto = run([...N01_INPUTS, RF(O('2026-09-10', 1, 'confirmed', '배송비 확정'))]);
  assert.deepEqual(auto.scenarioOverlays.map((o) => o.sid), ['3.0']);
  assert.deepEqual(auto.closedScenarios.map((x) => x.scenario.sid), ['3.1']);
  assert.equal(lv(auto, 'PLAN-019'), 2);
});

test('K1 resolves 는 열린 시나리오의 sid 문자열 목록 — 숫자·없는 sid·형식 오류·미확정 항목·이미 닫힌 sid 는 422', () => {
  const s0 = run(N01_INPUTS);
  for (const bad of [[3], ['9.0'], ['3'], ['3.x'], ['3.0', 1], ['3.0', '3.9'], 'x', {}, [null]]) {
    assert.equal(check(s0, RF({ ...O('2026-09-12', 1), resolves: bad })).code, 422, JSON.stringify(bad));
  }
  assert.match(check(s0, RF({ ...O('2026-09-12', 1), resolves: ['9.0'] })).message, /9\.0/);
  assert.equal(check(s0, RF({ ...O('2026-09-12', 1, 'unconfirmed'), resolves: ['3.0'] })).code, 422);
  assert.deepEqual(check(s0, RF({ ...O('2026-09-12', 1), resolves: ['3.0', '3.1'] })), { ok: true });
  const s = run([...N01_INPUTS, RF({ ...O('2026-09-12', 4e9), resolves: ['3.0'] })]);
  assert.equal(check(s, RF({ ...O('2026-09-12', 1), resolves: ['3.0'] })).code, 422);
  assert.deepEqual(check(s, RF({ ...O('2026-09-12', 1), resolves: ['3.1'] })), { ok: true });
});

test('K1 이미 기록된 옛 사건(resolves 에 사건 seq 숫자)은 기록 당시 결과로 재생 — 새 입력으로는 받지 않는다', () => {
  // 옛 화면은 사건 하나를 체크 하나로 보여 그 사건의 시나리오를 모두 닫았다 — 저장된 사건 재생 결과는 그대로(같은 사건이면 같은 상태)
  const { events } = runEv(N01_INPUTS);
  const legacy = [...events, { ...RF({ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: [3] }), seq: events.length + 1, requestKey: 'old' }];
  const s = project(B, legacy);
  assert.equal(s.scenarioOverlays.length, 0);
  assert.deepEqual(s.closedScenarios.map((x) => x.scenario.sid), ['3.0', '3.1']);
  assert.equal(check(project(B, events), legacy[legacy.length - 1]).code, 422);
});

test('K1 ar_shift 처럼 나뉘어도 원 항목 순번(sid) 유지 — 일부 채권 확정 뒤 남은 시나리오·닫힌 기록 모두 같은 sid', () => {
  const s0 = run([RF(O('2026-09-09', 1e9, 'unconfirmed', '추가 유출 예상'), { kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate: '2026-10-15', certainty: 'unconfirmed', label: '만기 연기 요청' })]);
  assert.deepEqual(s0.scenarioOverlays.map((o) => [o.kind, o.sid]), [['outflow', '1.0'], ['ar_shift', '1.1']]);
  const s1 = run([RF(O('2026-09-09', 1e9, 'unconfirmed', '추가 유출 예상'), { kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate: '2026-10-15', certainty: 'unconfirmed', label: '만기 연기 요청' }),
    RF({ kind: 'ar_shift', arIds: ['MAR-0004'], toDate: '2026-10-15', certainty: 'confirmed', label: '확정 연기' })]);
  const left = s1.scenarioOverlays.find((o) => o.kind === 'ar_shift');
  assert.deepEqual(left.arIds, ['MAR-0005']);
  assert.equal(left.sid, '1.1');
  assert.deepEqual(s1.closedScenarios.map((x) => [x.scenario.sid, x.scenario.arIds]), [['1.1', ['MAR-0004']]]);
  // 남은 ar_shift 시나리오(1.1)만 명시 해소 — 유출 시나리오(1.0)는 그대로
  const s2 = run([RF(O('2026-09-09', 1e9, 'unconfirmed', '추가 유출 예상'), { kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate: '2026-10-15', certainty: 'unconfirmed', label: '만기 연기 요청' }),
    RF({ kind: 'ar_shift', arIds: ['MAR-0005'], toDate: '2026-10-20', certainty: 'confirmed', label: '확정 연기', resolves: ['1.1'] })]);
  assert.deepEqual(s2.scenarioOverlays.map((o) => o.sid), ['1.0']);
});

test('K1 재전망 누적 상한(C5)도 sid 기준 — 고른 항목만 빼고 계산', () => {
  const s = run([
    RF(...Array.from({ length: 9 }, (_, i) => O('2026-08-' + String(i + 3).padStart(2, '0'), 1e12))),
    RF(O('2026-09-09', 1e12 - 1, 'unconfirmed', '큰 예상'), O('2026-09-10', 1, 'unconfirmed', '작은 예상')),
  ]);
  assert.deepEqual(s.scenarioOverlays.map((o) => o.sid), ['2.0', '2.1']);
  // 큰 예상(2.0)을 다른 날짜로 확정: 9조 + 1원(남은 2.1) + (1조 - 1원) = 10조 → 통과
  assert.deepEqual(check(s, RF({ ...O('2026-09-11', 1e12 - 1), resolves: ['2.0'] })), { ok: true });
  // 작은 예상(2.1)만 닫으면 큰 예상이 남아 10조 초과 → 422(사건 번호로 둘 다 닫던 때와 다름)
  assert.equal(check(s, RF({ ...O('2026-09-11', 1e12 - 1), resolves: ['2.1'] })).code, 422);
});

test('K1 view.cash.scenarioOverlays·closedScenarios 와 미리보기(previewImpact closedScenarios)에 sid — 고른 sid 만 닫힘', () => {
  const { s, events } = runEv(N01_INPUTS);
  const v = view(s);
  assert.deepEqual(v.cash.scenarioOverlays.map((o) => [o.seq, o.sid, o.label]), [[3, '3.0', '소송 합의금 예상'], [3, '3.1', '배송비 예상']]);
  const cand = { type: 'finance.reforecast', actor: 'finance', requestKey: 'p', payload: { changes: [{ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: ['3.1'] }] } };
  const pv = previewImpact(B, events, cand);
  assert.equal(pv.ok, true);
  assert.deepEqual(pv.closedScenarios.map((x) => [x.sid, x.scenario.label]), [['3.1', '배송비 예상']]);
  assert.deepEqual(pv.changed, []);
  const after = run([...N01_INPUTS, RF({ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: ['3.1'] })]);
  assert.deepEqual(view(after).cash.closedScenarios.map((x) => [x.sid, x.seq]), [['3.1', 4]]);
});

// ---------- 화면(public/app.js) 시험 도구: 가짜 DOM 에서 화면 코드를 그대로 돌린다(review6_web 과 같은 방식) ----------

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
    async change(el) { await docListeners.change({ target: el }); await flush(); },
  };
}

const META = { storeMode: 'memory', aiMode: 'template', aiModel: null, aiLimit: {} };
const viewOf = (s, ws = 'aaaaaaaaaaaaaaaa') => clone(view(s, { ...META, ws }));

test('K1 GPT-N01 화면: 재전망 체크 목록은 항목마다 한 줄(value=sid) — 배송비(3.1)만 고르면 미리보기·반영 모두 resolves [\'3.1\'], 소송 합의금은 닫히지 않음', async () => {
  const { s, events } = runEv(N01_INPUTS);
  // 미리보기는 실제 서버 계산(previewImpact)을 그대로 돌려준다
  const routes = { '/api/preview': (body) => ({ status: 200, body: { ok: true, preview: previewImpact(B, events, { ...body, requestKey: 'p' }) } }) };
  const ui = await bootClient({ state: viewOf(s), role: 'finance', hash: '#/events', routes });
  const html = ui.html();
  const row = html.slice(html.indexOf('id="rfResRow"'), html.indexOf('</div>', html.indexOf('id="rfResRow"')));
  // 항목마다 한 줄 — 같은 사건(#3)의 두 항목이 한 체크박스로 묶이지 않는다
  assert.equal((row.match(/type="checkbox"/g) || []).length, 2);
  assert.match(row, /value="3\.0"/);
  assert.match(row, /value="3\.1"/);
  const lines = row.split('<label').slice(1);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /소송 합의금 예상/);
  assert.doesNotMatch(lines[0], /배송비 예상/);
  assert.match(lines[1], /배송비 예상/);
  assert.doesNotMatch(lines[1], /소송 합의금 예상/);
  const r = ui.reg();
  assert.ok(r['rfRes-3.0'] && r['rfRes-3.1'], '항목별 체크');
  assert.equal(r['rfRes-3.0'].dataset.res, '3.0');
  assert.equal(r['rfRes-3.1'].dataset.res, '3.1');
  r.rfCert.value = 'confirmed';
  await ui.change(r.rfCert);
  assert.equal(r.rfResRow.hidden, false);
  assert.equal(r['rfRes-3.0'].disabled, false);
  assert.equal(r['rfRes-3.1'].disabled, false);
  r.rfKind.value = 'outflow';
  r.rfDate.value = '2026-09-10';
  r.rfAmt.value = '1';
  r.rfLabel.value = '배송비 확정';
  r['rfRes-3.1'].checked = true;
  await ui.click({ evSend: 'reforecast' });
  const pv = ui.calls.find((c) => c.url === '/api/preview');
  assert.ok(pv, '미리보기 요청');
  assert.deepEqual(pv.body.payload.changes[0].resolves, ['3.1']);
  const box = ui.reg().rfPreviewBox.innerHTML;
  assert.match(box, /해소: 배송비 예상[^,]*#3\.1/);
  assert.match(box, /미확정 정보 배송비 예상 닫힘/);
  assert.match(box, /#3\.1/);
  assert.doesNotMatch(box, /소송 합의금 예상 닫힘/);
  await ui.click({ evSend: 'reforecastApply' });
  const sent = ui.calls.find((c) => c.url === '/api/events');
  assert.ok(sent, '반영 요청');
  assert.deepEqual(sent.body.payload.changes[0].resolves, ['3.1']);
  // 실제로 반영하면 소송 합의금(3.0)은 열린 채
  const after = run([...N01_INPUTS, E('finance.reforecast', sent.body.payload)]);
  assert.deepEqual(after.scenarioOverlays.map((o) => o.sid), ['3.0']);
});

test('K1 화면: 근거 화면 닫힌 미확정 시나리오 목록은 sid 로, sid 없는 옛 시나리오는 체크 목록에 넣지 않는다', async () => {
  const after = run([...N01_INPUTS, RF({ ...O('2026-09-10', 1, 'confirmed', '배송비 확정'), resolves: ['3.1'] })]);
  const ev = await bootClient({ state: viewOf(after), role: 'finance', hash: '#/evidence' });
  const h = ev.html();
  const closed = h.slice(h.indexOf('닫힌 미확정 시나리오'), h.indexOf('원본 파일'));
  assert.match(closed, /배송비 예상[\s\S]*#3\.1/);
  // 남은 시나리오 하나만 체크 목록에
  const ui = await bootClient({ state: viewOf(after), role: 'finance', hash: '#/events' });
  assert.ok(ui.reg()['rfRes-3.0']);
  assert.equal(ui.reg()['rfRes-3.1'], undefined);
  const old = viewOf(after);
  old.cash.scenarioOverlays = old.cash.scenarioOverlays.map((x) => ({ ...x, sid: undefined }));
  const o = await bootClient({ state: old, role: 'finance', hash: '#/events' });
  assert.doesNotMatch(o.html(), /이 확정 입력이 해소하는 미확정 정보/);
});

// ---- K2 계약 renew 의 terms 는 현재 조건 또는 지금 유효한 역제안과 같을 때만 ----

const NO_AGREEMENT = /상대 합의 없는 금액 변경은 조건변경 제안\(통보·회신\)으로 해 주세요/;

test('K2 GPT-N02 상대 합의 없이 9억 renew 는 그룹 CEO 라도 422 — 통보 없이 기한이 지나면 원조건(28억) 자동갱신(재현 2)', () => {
  const s = run(gaps);
  const r = check(s, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' }));
  assert.equal(r.code, 422);
  assert.match(r.message, NO_AGREEMENT);
  assert.throws(() => run([...gaps, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' }), T('2026-07-18')]), /"code":422/);
  const auto = run([...gaps, T('2026-07-18')]);
  assert.equal(auto.contract.status, 'auto_renewed');
  assert.deepEqual(auto.contract.terms, { fixedFeeKrw: 2800000000 });
  assert.equal(auto.route.cash.days.find((d) => d.date === '2026-09-30').outflow, 233333333);
  // 권한과 무관 — Masil 대표도 403 이 아니라 422(조건변경 절차로 안내)
  const m = check(s, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' }));
  assert.equal(m.code, 422);
  assert.match(m.message, NO_AGREEMENT);
});

test('K2 현재 조건과 같은 금액·지금 유효한 역제안 금액의 renew 만 허용 — 역제안과 다른 금액은 422', () => {
  const s = run(gaps);
  assert.deepEqual(check(s, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 2800000000 }, conditions: '성과 피 확인' })), { ok: true });
  const same = run([...gaps, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 2800000000 }, conditions: '성과 피 확인' })]);
  assert.equal(same.contract.status, 'renewed');
  assert.deepEqual(same.contract.terms, { fixedFeeKrw: 2800000000 });
  const c = run([...gaps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 2000000000 }, conditions: '성과 피 확인' }), DELIVER, COUNTER(900000000)]);
  assert.equal(c.contract.status, 'effect_unknown');
  assert.deepEqual(check(c, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' })), { ok: true });
  for (const fee of [800000000, 2000000000, 1000000000]) {
    const r = check(c, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: fee }, conditions: '성과 피 확인' }));
    assert.equal(r.code, 422, String(fee));
    assert.match(r.message, NO_AGREEMENT);
  }
  // 현재 조건(28억) 그대로의 갱신은 역제안이 있어도 가능(그룹 CEO)
  assert.deepEqual(check(c, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 2800000000 }, conditions: '성과 피 확인' })), { ok: true });
  // 형식 오류는 지금처럼 금액 안내 422
  assert.match(check(c, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: -1 }, conditions: 'x' })).message, /체결 고정 피/);
});

test('K2 합의 검사 뒤 권한 검사(requiredContractLevel) — 한도 30억에서 역제안 35억 renew 는 Masil 403, 합의 없는 35억은 422', () => {
  const base = [POLICY('contractLimit', 3000000000), G('feeSchedule', 'monthly_after')];
  const s = run(base);
  assert.equal(lv(s, CT), 1);
  const un = check(s, D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 3500000000 } }));
  assert.equal(un.code, 422);
  assert.match(un.message, NO_AGREEMENT);
  const c = run([...base, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 1800000000 }, conditions: 'x' }), DELIVER, COUNTER(3500000000)]);
  const r = check(c, D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 3500000000 } }));
  assert.equal(r.code, 403);
  assert.match(r.message, /3,500,000,000원 조건으로 체결·제안하려면 그룹 CEO\/이사회 결재가 필요해요/);
  assert.deepEqual(check(c, D(CT, 'renew', 'group_ceo', { conditions: 'x', terms: { fixedFeeKrw: 3500000000 } })), { ok: true });
});
