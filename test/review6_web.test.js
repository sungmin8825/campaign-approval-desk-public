// 4회차 3차 검토(Fable v2-ui NEW1·NEW2, GPT R01·R03 화면 쪽) 서버·화면 회귀 시험 — 판단 기준 rulings3 U1~U4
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
const clone = (x) => JSON.parse(JSON.stringify(x));

const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현' }, actor);
const TC = (from, to, certainty = 'confirmed') => E('finance.reforecast', { changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: from, toDays: to, certainty, label: `CH-03 ${from}→${to}` }] });
const OUT = (date, amountKrw, certainty, label) => E('finance.reforecast', { changes: [{ kind: 'outflow', date, amountKrw, certainty, label }] });

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `r6w-${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(`${e.type}: ${JSON.stringify(v)}`);
    events.push(e);
    s = project(B, events);
  }
  return { s, events };
}

// Fable v2-ui NEW1 재현: Masil 승인 → 8/15 → CH-03 90→120 확정 → CEO 보류(동결) → 120→90 확정(판정이 Masil 로 내려옴)
function heldDownState() {
  return run([D('PLAN-006', 'approve', 'masil_ceo'), E('clock.advanced', { to: '2026-08-15' }), TC(90, 120), D('PLAN-006', 'hold', 'group_ceo'), TC(120, 90)]).s;
}

// ---------- 화면(public/app.js) 시험 도구: 가짜 DOM 에서 화면 코드를 그대로 돌린다(review5_web 과 같은 방식) ----------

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
    renders, calls, reg: () => reg, html: () => viewEl._html, statics,
    toasts: () => statics.toast.children.map((c) => c.textContent),
    // parent: 단추를 감싼 요소의 data-*(결정 단추의 data-decide 등)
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
const inboxIds = (html) => [...html.matchAll(/data-sel="([^"]+)"/g)].map((m) => m[1]);

// ---------- U1 needLevel(보류 최고 권한 반영) ----------

test('U1 Fable-v2-ui-NEW1 보류 동결 확정 건은 needLevel = max(판정 level, heldLevel) — 대기 수(pendingByLevel)도 needLevel 로 센다', () => {
  const s = heldDownState();
  const p = s.plans['PLAN-006'];
  // 재현 전제: 판정은 Masil 대표로 내려왔지만 그룹 CEO 보류 동결
  assert.equal(p.status, 'confirmed');
  assert.equal(p.flags.heldFrozen, true);
  assert.equal(p.heldLevel, 2);
  assert.equal(s.judgments['PLAN-006'].effective.level, 1);
  const v = view(s);
  const vp = v.plans.find((x) => x.id === 'PLAN-006');
  assert.equal(vp.decidable, true);
  assert.equal(vp.needLevel, 2);
  for (const x of v.plans) if (x.heldLevel == null) assert.equal(x.needLevel, x.judgment.effective.level, x.id);
  // 대기 수는 needLevel 기준(계약은 판정 level)
  const expect = { 0: 0, 1: 0, 2: 0 };
  for (const x of v.plans) if (x.decidable) expect[x.needLevel] += 1;
  if (v.contract.decidable) expect[v.contract.judgment.effective.level] += 1;
  assert.deepEqual(v.counts.pendingByLevel, expect);
  // 동결이 풀린(heldFrozen=false) 같은 상태면 판정 level 로 돌아가고, 확정 건이라 대기에서 빠진다
  s.plans['PLAN-006'].flags.heldFrozen = false;
  const v2 = view(s);
  assert.equal(v2.plans.find((x) => x.id === 'PLAN-006').needLevel, 1);
  assert.equal(v2.plans.find((x) => x.id === 'PLAN-006').decidable, false);
  assert.equal(v2.counts.pendingByLevel[1], v.counts.pendingByLevel[1]);
  assert.equal(v2.counts.pendingByLevel[2], v.counts.pendingByLevel[2] - 1);
  // 수정 전 동작(판정 level 로 세기)이면 PLAN-006 이 Masil 대표 대기 수에 들어갔다
  assert.equal(v.counts.pendingByLevel[1], v.plans.filter((x) => x.decidable && x.judgment.effective.level === 1).length - 1);
});

test('U1 GPT-R01 미확정 건의 heldLevel(엔진 C1)도 반영: pending·hold·approved·conditional 이면 max, 거절·heldLevel 없음은 판정 level', () => {
  const s = project(B, []);
  const lv1 = Object.keys(s.plans).filter((id) => s.judgments[id].effective.level === 1);
  assert.ok(lv1.length >= 5, '판정 Masil 대표 건');
  const [a, b, c, d, e] = lv1;
  s.plans[a].status = 'hold'; s.plans[a].heldLevel = 2;
  s.plans[b].status = 'pending'; s.plans[b].heldLevel = 2;
  s.plans[c].status = 'approved'; s.plans[c].heldLevel = 2; s.plans[c].flags.amended = true;
  s.plans[d].status = 'rejected'; s.plans[d].heldLevel = 2;
  s.plans[e].status = 'conditional'; s.plans[e].heldLevel = 0; // 판정보다 낮은 보류는 바닥을 낮추지 못한다
  const v = view(s);
  const need = (id) => v.plans.find((x) => x.id === id).needLevel;
  assert.equal(need(a), 2);
  assert.equal(need(b), 2);
  assert.equal(need(c), 2);
  assert.equal(need(d), 1);
  assert.equal(need(e), 1);
  // 확정 건은 동결(heldFrozen)일 때만
  const f = lv1[5] || Object.keys(s.plans).find((id) => s.judgments[id].effective.level === 1 && ![a, b, c, d, e].includes(id));
  if (f) {
    s.plans[f].status = 'confirmed'; s.plans[f].heldLevel = 2; s.plans[f].flags.heldFrozen = false;
    assert.equal(view(s).plans.find((x) => x.id === f).needLevel, 1);
  }
});

test('U1 Fable-v2-ui-NEW1 화면: Masil 대표 \'내 권한 건\'에 보류 동결 건이 없고 그룹 CEO 결재함에 있다 — 결재함 수·결재 불가 안내도 needLevel', async () => {
  const st = viewOf(heldDownState());
  const masil = await bootClient({ state: st, role: 'masil_ceo', hash: '#/inbox' });
  assert.ok(!inboxIds(masil.html()).includes('PLAN-006'), inboxIds(masil.html()).join(','));
  assert.equal(String(masil.statics.inboxCount.textContent), String(st.counts.pendingByLevel[1] || ''));
  await masil.click({ sel: 'PLAN-006' });
  assert.match(masil.html(), /이 건은 그룹 CEO\/이사회 결재 대상이에요/);
  assert.doesNotMatch(masil.html(), /이 건은 Masil 대표 결재 대상이에요/);
  assert.doesNotMatch(masil.html(), /data-decide="PLAN-006"/);
  const ceo = await bootClient({ state: st, role: 'group_ceo', hash: '#/inbox' });
  assert.ok(inboxIds(ceo.html()).includes('PLAN-006'));
  assert.match(ceo.html(), /data-sel="PLAN-006"[\s\S]*?<span class="b lv2">/);
  await ceo.click({ sel: 'PLAN-006' });
  assert.match(ceo.html(), /data-decide="PLAN-006"/);
});

// ---------- U4 결재 양식 필요 권한 = needLevel ----------

test('U4 GPT-R01 화면 결재 양식은 서버 needLevel 로 판단 — 미확정 보류 건(heldFrozen 없음)도 보류권자 이상만 양식', async () => {
  const s = project(B, []);
  const id = Object.keys(s.plans).find((x) => s.judgments[x].effective.level === 1);
  s.plans[id].status = 'hold';
  s.plans[id].heldLevel = 2;
  const st = viewOf(s);
  assert.equal(st.plans.find((x) => x.id === id).needLevel, 2);
  const masil = await bootClient({ state: st, role: 'masil_ceo', hash: '#/inbox' });
  await masil.click({ sel: id });
  assert.doesNotMatch(masil.html(), new RegExp(`data-decide="${id}"`));
  assert.match(masil.html(), /이 건은 그룹 CEO\/이사회 결재 대상이에요/);
  const ceo = await bootClient({ state: st, role: 'group_ceo', hash: '#/inbox' });
  await ceo.click({ sel: id });
  assert.match(ceo.html(), new RegExp(`data-decide="${id}"`));
  // 서버가 needLevel 을 주면 그 값을 쓴다(화면이 따로 계산하지 않음)
  const st2 = clone(viewOf(project(B, [])));
  const p2 = st2.plans.find((x) => x.id === id);
  p2.needLevel = 2;
  const m2 = await bootClient({ state: st2, role: 'masil_ceo', hash: '#/inbox' });
  await m2.click({ sel: id });
  assert.doesNotMatch(m2.html(), new RegExp(`data-decide="${id}"`));
  // needLevel 이 없는 옛 응답이면 지금 규칙(판정 level·동결 heldLevel)
  delete p2.needLevel;
  const m3 = await bootClient({ state: st2, role: 'masil_ceo', hash: '#/inbox' });
  await m3.click({ sel: id });
  assert.match(m3.html(), new RegExp(`data-decide="${id}"`));
});

// ---------- U2 작업 공간이 바뀌어도 선택 건 유지 ----------

test('U2 Fable-v2-ui-NEW2 다른 탭 초기화(409) 뒤에도 선택 건이 새 상태에 있으면 선택·결정 사유 유지', async () => {
  const s1 = viewOf(project(B, []), 'aaaaaaaaaaaaaaaa');
  const s2 = clone(s1);
  s2.meta.ws = 'bbbbbbbbbbbbbbbb';
  const conflict = { status: 409, body: { error: '다른 탭에서 작업 공간을 초기화했어요. 새 상태를 불러왔어요 — 다시 확인해 주세요.', state: s2 }, next: s2 };
  const ui = await bootClient({ state: s1, role: 'group_ceo', hash: '#/inbox', routes: { '/api/events': () => conflict } });
  await ui.click({ sel: 'PLAN-001' });
  assert.match(ui.html(), /data-decide="PLAN-001"/);
  ui.reg().decReason.value = '옛 탭 결재';
  await ui.click({ dec: 'approve' }, { decide: 'PLAN-001' });
  const ev = ui.calls.find((c) => c.url === '/api/events');
  assert.ok(ev, '결정 요청');
  assert.equal(ev.body.expectedWs, 'aaaaaaaaaaaaaaaa');
  assert.ok(ui.toasts().some((t) => /다른 탭에서 작업 공간을 초기화했어요/.test(t)));
  assert.match(ui.html(), /data-decide="PLAN-001"/, '같은 건을 다시 보여 준다');
  assert.equal(ui.reg().decReason.value, '옛 탭 결재', '입력하던 사유 유지');
  // 새 상태에 없는 건이면 선택을 버리고, 다른 건으로 사유가 옮겨 가지 않는다
  const s3 = clone(s2);
  s3.meta.ws = 'cccccccccccccccc';
  s3.plans = s3.plans.filter((p) => p.id !== 'PLAN-002');
  const ui2 = await bootClient({ state: s1, role: 'group_ceo', hash: '#/inbox', routes: { '/api/events': () => ({ status: 409, body: { error: '다른 탭', state: s3 }, next: s3 }) } });
  await ui2.click({ sel: 'PLAN-002' });
  ui2.reg().decReason.value = '없어진 건 사유';
  await ui2.click({ dec: 'approve' }, { decide: 'PLAN-002' });
  assert.doesNotMatch(ui2.html(), /data-decide="PLAN-002"/);
  assert.notEqual((ui2.reg().decReason || { value: '' }).value, '없어진 건 사유');
});

// ---------- U3 미확정 시나리오 노출·해소 대상 고르기 ----------

test('U3 GPT-R03 view.cash.scenarioOverlays 에 열린 미확정 시나리오(seq·kind·date·amountKrw·label·certainty)', () => {
  const none = view(project(B, []));
  assert.deepEqual(none.cash.scenarioOverlays, []);
  const { s, events } = run([OUT('2026-09-09', 4000000000, 'unconfirmed', '소송 합의금 예상'), TC(90, 120, 'unconfirmed')]);
  const v = view(s);
  assert.equal(v.cash.scenarioOverlays.length, 2);
  const o = v.cash.scenarioOverlays.find((x) => x.kind === 'outflow');
  assert.equal(o.seq, events[0].seq);
  assert.equal(o.date, '2026-09-09');
  assert.equal(o.amountKrw, 4000000000);
  assert.equal(o.label, '소송 합의금 예상');
  assert.equal(o.certainty, 'unconfirmed');
  const t = v.cash.scenarioOverlays.find((x) => x.kind === 'terms_change');
  assert.equal(t.seq, events[1].seq);
  assert.equal(t.channelId, 'CH-03');
  // 사본이라 상태 원본은 그대로
  v.cash.scenarioOverlays[0].label = '바꿈';
  assert.equal(s.scenarioOverlays[0].label, '소송 합의금 예상');
});

test('U3 GPT-R03 미리보기에 이 입력으로 닫히는 미확정 시나리오(closedScenarios)', () => {
  const { s, events } = run([OUT('2026-09-09', 4000000000, 'unconfirmed', '소송 합의금 예상')]);
  const ev = (label) => ({ type: 'finance.reforecast', actor: 'finance', requestKey: 'p', payload: { changes: [{ kind: 'outflow', date: '2026-09-09', amountKrw: 4000000000, certainty: 'confirmed', label }] } });
  const pv = previewImpact(B, events, ev('소송 합의금 확정'));
  assert.equal(pv.ok, true);
  assert.equal(pv.closedScenarios.length, 1);
  assert.equal(pv.closedScenarios[0].scenario.label, '소송 합의금 예상');
  const none = previewImpact(B, events, { type: 'opinion.added', actor: 'marketing', requestKey: 'p', payload: { itemId: 'PLAN-001', text: '의견' } });
  assert.deepEqual(none.closedScenarios, []);
  assert.equal(s.scenarioOverlays.length, 1);
});

// K1(rulings4): 체크 목록·resolves 는 사건 seq 가 아니라 항목 sid('<seq>.<항목 순번>')
test('U3 GPT-R03 화면: 확실성 \'확정\'이면 \'이 확정 입력이 해소하는 미확정 정보\' 체크 목록 — 고른 항목 sid 를 change.resolves 로(미리보기·반영 모두)', async () => {
  const { s, events } = run([OUT('2026-09-09', 4000000000, 'unconfirmed', '소송 합의금 예상'), TC(90, 120, 'unconfirmed')]);
  const st = viewOf(s);
  const sidOut = `${events[0].seq}.0`;
  const sidTc = `${events[1].seq}.0`;
  const pvBody = { ok: true, preview: { ok: true, windowsBefore: [], windowsAfter: [], changed: [], rejected: [], newTasks: [], closedScenarios: [{ seq: 3, sid: sidOut, scenario: { seq: events[0].seq, sid: sidOut, label: '소송 합의금 예상' }, reason: '확정 입력으로 해소' }] } };
  const ui = await bootClient({ state: st, role: 'finance', hash: '#/events', routes: { '/api/preview': () => ({ status: 200, body: pvBody }) } });
  const html = ui.html();
  assert.match(html, /이 확정 입력이 해소하는 미확정 정보/);
  const r = ui.reg();
  assert.ok(r[`rfRes-${sidOut}`], '유출 시나리오 체크');
  assert.ok(r[`rfRes-${sidTc}`], '결제조건 시나리오 체크');
  assert.equal(r[`rfRes-${sidOut}`].type, 'checkbox');
  assert.match(html, /소송 합의금 예상/);
  // 확실성을 고르기 전에는 숨김, '확정'을 고르면 보인다
  assert.equal(r.rfResRow.hidden, true);
  r.rfCert.value = 'confirmed';
  await ui.change(r.rfCert);
  assert.equal(r.rfResRow.hidden, false);
  r.rfKind.value = 'outflow';
  r.rfDate.value = '2026-09-09';
  r.rfAmt.value = '4000000000';
  r[`rfRes-${sidOut}`].checked = true;
  await ui.click({ evSend: 'reforecast' });
  const pv = ui.calls.find((c) => c.url === '/api/preview');
  assert.ok(pv, '미리보기 요청');
  assert.deepEqual(pv.body.payload.changes[0].resolves, [sidOut]);
  const box = ui.reg().rfPreviewBox.innerHTML;
  assert.match(box, /해소/);
  assert.match(box, /소송 합의금 예상/);
  await ui.click({ evSend: 'reforecastApply' });
  const sent = ui.calls.find((c) => c.url === '/api/events');
  assert.ok(sent, '반영 요청');
  assert.equal(sent.body.type, 'finance.reforecast');
  assert.deepEqual(sent.body.payload.changes[0].resolves, [sidOut]);
});

test('U3 GPT-R03 화면: 고르지 않거나 \'미확정\'이면 resolves 를 보내지 않는다(서버 자동 규칙), 열린 시나리오가 없으면 목록 없음', async () => {
  const { s, events } = run([OUT('2026-09-09', 4000000000, 'unconfirmed', '소송 합의금 예상')]);
  const sid = `${events[0].seq}.0`;
  const pvBody = { ok: true, preview: { ok: true, windowsBefore: [], windowsAfter: [], changed: [], rejected: [], newTasks: [] } };
  for (const [cert, check] of [['confirmed', false], ['unconfirmed', true]]) {
    const ui = await bootClient({ state: viewOf(s), role: 'finance', hash: '#/events', routes: { '/api/preview': () => ({ status: 200, body: pvBody }) } });
    const r = ui.reg();
    r.rfKind.value = 'outflow';
    r.rfDate.value = '2026-09-09';
    r.rfAmt.value = '1';
    r.rfCert.value = cert;
    r[`rfRes-${sid}`].checked = check;
    await ui.click({ evSend: 'reforecast' });
    const pv = ui.calls.find((c) => c.url === '/api/preview');
    assert.ok(pv, cert);
    assert.equal('resolves' in pv.body.payload.changes[0], false, cert);
  }
  const empty = await bootClient({ state: viewOf(project(B, [])), role: 'finance', hash: '#/events' });
  assert.doesNotMatch(empty.html(), /이 확정 입력이 해소하는 미확정 정보/);
  // 옛 응답(scenarioOverlays 없음)·항목 sid 없는 시나리오는 목록에 넣지 않는다(K1)
  const old = viewOf(s);
  delete old.cash.scenarioOverlays;
  const o1 = await bootClient({ state: old, role: 'finance', hash: '#/events' });
  assert.doesNotMatch(o1.html(), /이 확정 입력이 해소하는 미확정 정보/);
  const noSeq = viewOf(s);
  noSeq.cash.scenarioOverlays = noSeq.cash.scenarioOverlays.map((x) => ({ ...x, sid: undefined }));
  const o2 = await bootClient({ state: noSeq, role: 'finance', hash: '#/events' });
  assert.doesNotMatch(o2.html(), /이 확정 입력이 해소하는 미확정 정보/);
});
