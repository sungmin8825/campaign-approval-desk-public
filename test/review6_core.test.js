// 4회차 3차 재검증(GPT R01~R05, Fable v2-interview NEW2) — 엔진(기준 C1~C6) 재현 시험.
// 재현 코드는 gpt5_answer.md 공통 코드(매 사건 validateEvent 통과 뒤 project 재생)를 그대로 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { requiredContractLevel } = require('../src/engine/routing');

const B = buildBaseline(loadRaw());
const CT = 'CT-INF-001';
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const T = (to) => E('clock.advanced', { to });
const FIX = (planId, v) => E('plan.corrected', { planId, ...v }, 'marketing');
const G = (gapId, value) => E('gap.answered', { gapId, value, answer: '확인: ' + value }, gapId === 'feeSchedule' ? 'contract_mgr' : 'finance');
const RF = (...changes) => E('finance.reforecast', { changes });
const O = (date, amountKrw, certainty = 'confirmed', label = '재현') => ({ kind: 'outflow', date, amountKrw, certainty, label });
const RES = (items) => E('bundle.resubmitted', { items }, 'marketing');
const lv = (s, id) => s.judgments[id].effective.level;
const check = (s, x) => validateEvent(s, typeof x === 'function' ? x(s) : x);
const UA_TASK = 'assumption_check:unconfirmedAdverse';
const UA_DONE = E('task.updated', { taskId: UA_TASK, action: 'done', evidence: '해당 없음 확인' }, 'finance');

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1, requestKey: 'r' + events.length };
    const v = validateEvent(s, e);
    if (!v.ok) throw Error(JSON.stringify(v));
    events.push(e);
    s = project(B, events);
  }
  return s;
}

// ---- C1 보류 최고 권한은 확정 여부와 무관 ----

test('C1 GPT-R01 확정 전 CEO 보류는 Masil 대표 보류→승인으로 풀 수 없다(재현 그대로: 마지막 Masil 승인 403)', () => {
  const steps = [
    D('PLAN-005', 'approve', 'masil_ceo'),
    FIX('PLAN-005', { requested_budget_krw: 5000000 }),
    D('PLAN-005', 'hold'),
    D('PLAN-005', 'hold', 'masil_ceo'),
    D('PLAN-005', 'approve', 'masil_ceo'),
    T('2026-07-18'),
  ];
  assert.throws(() => run(steps), /"code":403/);
  const held = run(steps.slice(0, 4));
  const p = held.plans['PLAN-005'];
  assert.equal(p.status, 'hold');
  assert.equal(lv(held, 'PLAN-005'), 1);
  assert.equal(p.heldLevel, 2); // 하위 보류가 낮추지 못한다
  for (const decision of ['approve', 'conditional', 'reject']) {
    const r = check(held, D('PLAN-005', decision, 'masil_ceo', { conditions: '조건' }));
    assert.equal(r.code, 403, decision);
    assert.match(r.message, /보류한 결재권자\(그룹 CEO\/이사회\) 이상만 결정할 수 있어요/);
  }
  // 보류는 판정 권한 이상이면 누구나 덧붙일 수 있다
  assert.equal(check(held, D('PLAN-005', 'hold', 'masil_ceo')).ok, true);
  // 보류권자 이상이 승인하면 초기화 → 기한 뒤 권한을 거친 확정
  const ok = run([...steps.slice(0, 4), D('PLAN-005', 'approve'), T('2026-07-18')]);
  assert.equal(ok.plans['PLAN-005'].status, 'confirmed');
  assert.equal(ok.plans['PLAN-005'].heldLevel, null);
  assert.equal(ok.plans['PLAN-005'].flags.frozen, false);
});

test('C1 GPT-R01 결재대기 건 CEO 보류 → Masil 대표 결정 403, CEO 조건부로 초기화, 하위 보류는 그 뒤부터 센다', () => {
  const s = run([D('PLAN-005', 'hold')]);
  assert.equal(s.plans['PLAN-005'].heldLevel, 2);
  assert.equal(check(s, D('PLAN-005', 'approve', 'masil_ceo')).code, 403);
  assert.equal(check(s, D('PLAN-005', 'approve')).ok, true);
  const c = run([D('PLAN-005', 'hold'), D('PLAN-005', 'conditional', 'group_ceo', { conditions: '10% 감액' })]);
  assert.equal(c.plans['PLAN-005'].heldLevel, null);
  // 마지막 승인·조건부 이후의 보류만 센다: Masil 보류 뒤 Masil 결정 가능
  const m = run([D('PLAN-005', 'hold'), D('PLAN-005', 'approve'), FIX('PLAN-005', { requested_budget_krw: 9000000 }), D('PLAN-005', 'hold', 'masil_ceo')]);
  assert.equal(m.plans['PLAN-005'].heldLevel, 1);
  assert.equal(check(m, D('PLAN-005', 'approve', 'masil_ceo')).ok, true);
  // 재상신으로 결재 기록이 옮겨져도 보류 효력은 남는다(승인이 없었으므로)
  const r = run([D('PLAN-005', 'hold'), RES([{ planId: 'PLAN-005', requested_budget_krw: 9000000 }])]);
  assert.equal(r.plans['PLAN-005'].status, 'pending');
  assert.equal(r.plans['PLAN-005'].heldLevel, 2);
  assert.equal(check(r, D('PLAN-005', 'approve', 'masil_ceo')).code, 403);
});

test('C1 확정 건 보류 동결 규칙은 그대로(문구 "동결을 풀 수 있어요")', () => {
  const steps = [D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), FIX('PLAN-005', { requested_budget_krw: 5000000 }), D('PLAN-005', 'hold')];
  const s = run(steps);
  assert.equal(s.plans['PLAN-005'].status, 'confirmed');
  assert.equal(s.plans['PLAN-005'].flags.heldFrozen, true);
  assert.equal(s.plans['PLAN-005'].heldLevel, 2);
  const r = check(s, D('PLAN-005', 'approve', 'masil_ceo'));
  assert.equal(r.code, 403);
  assert.match(r.message, /보류한 결재권자\(그룹 CEO\/이사회\) 이상만 동결을 풀 수 있어요/);
  const ok = run([...steps, D('PLAN-005', 'approve')]);
  assert.equal(ok.plans['PLAN-005'].flags.heldFrozen, false);
  assert.equal(ok.plans['PLAN-005'].heldLevel, null);
});

// ---- C2 묶음 통제 금액의 승인 스냅샷은 상태와 무관 ----

test('C2 GPT-R02 승인 뒤 감액한 건을 보류해도 묶음 통제 총액·승인권자가 내려가지 않는다(재현 그대로)', () => {
  const ids = ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005'];
  const base = [...ids.map((id) => D(id, 'approve')), ...ids.map((id) => FIX(id, { requested_budget_krw: 1 })), FIX('PLAN-006', { requested_budget_krw: 1 })];
  const out = [];
  for (const held of [false, true]) {
    const s = run([...base, ...(held ? ids.map((id) => D(id, 'hold')) : []), RES([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
    out.push([s.route.bundleControl[s.plans['PLAN-020'].bundleId], lv(s, 'PLAN-020'), check(s, D('PLAN-020', 'approve', 'marketing')).code]);
  }
  assert.deepEqual(out[0], [167075716, 1, 403]);
  assert.deepEqual(out[1], [167075716, 1, 403]);
});

test('C2 재상신(보류 → 결재대기)으로 옮긴 건도 승인 스냅샷 유지, 거절 건은 계보 합에서 제외', () => {
  const ids = ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005'];
  const base = [...ids.map((id) => D(id, 'approve')), ...ids.map((id) => FIX(id, { requested_budget_krw: 1 })), ...ids.map((id) => D(id, 'hold'))];
  const s = run([...base, RES(ids.map((planId) => ({ planId, requested_budget_krw: 2 })))]);
  const bid = s.plans['PLAN-001'].bundleId;
  for (const id of ids) assert.equal(s.plans[id].status, 'pending');
  const plain = run(ids.map((id) => FIX(id, { requested_budget_krw: 1 })));
  const original = ids.reduce((sum, id) => sum + plain.plans[id].original.requested_budget_krw, 0);
  const others = Object.values(s.plans).filter((p) => !ids.includes(p.plan_id)).reduce((sum, p) => sum + p.requested_budget_krw, 0);
  assert.equal(s.route.bundleControl[bid], original + others);
  assert.equal(lv(s, 'PLAN-001') >= 1, true);
  // 거절(필요 권한 이상)은 실제 축소 — 그 건은 계보 합에서 빠진다
  const rj = run([...ids.map((id) => D(id, 'approve')), ...ids.map((id) => FIX(id, { requested_budget_krw: 1 })), D('PLAN-001', 'reject'), RES([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  const all = run([...ids.map((id) => D(id, 'approve')), ...ids.map((id) => FIX(id, { requested_budget_krw: 1 })), RES([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  const ctl = (x) => x.route.bundleControl[x.plans['PLAN-020'].bundleId];
  assert.equal(ctl(all) - ctl(rj), plain.plans['PLAN-001'].original.requested_budget_krw);
});

// ---- C3 미확정 시나리오 닫기는 '같은 항목'일 때만 ----

test('C3 GPT-R03 같은 날 다른 금액 확정 유출은 미확정 소송 합의금 시나리오를 닫지 않는다 — 입력 순서와 무관(재현 그대로)', () => {
  const base = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after')];
  const lawsuit = RF(O('2026-09-09', 4e9, 'unconfirmed', '소송 합의금 예상'));
  const shipping = RF(O('2026-09-09', 1, 'confirmed', '추가 배송비 확정'));
  for (const order of [[lawsuit, shipping], [shipping, lawsuit]]) {
    const s = run([...base, ...order]);
    assert.equal(s.scenarioOverlays.length, 1);
    assert.equal(s.closedScenarios.length, 0);
    assert.equal(lv(s, 'PLAN-019'), 2);
    assert.equal(check(s, D('PLAN-019', 'approve', 'masil_ceo')).code, 403);
  }
});

// K1(rulings4): resolves 는 사건 seq 가 아니라 항목 sid('<seq>.<항목 순번>') — seq 숫자는 형식 오류 422
test('C3 확정 항목의 resolves(시나리오 항목 sid)로 명시 해소 — 없는 sid·사건 seq 숫자·형식 오류·미확정 항목은 422', () => {
  const base = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after'), RF(O('2026-09-09', 4e9, 'unconfirmed', '소송 합의금 예상'))];
  const s0 = run(base);
  const seq = s0.scenarioOverlays[0].seq;
  assert.equal(seq, 3);
  const sid = s0.scenarioOverlays[0].sid;
  assert.equal(sid, '3.0');
  // 금액·날짜가 달라도 명시하면 그 시나리오를 닫는다(합의금이 9/10 35억으로 확정)
  const s = run([...base, RF({ ...O('2026-09-10', 3.5e9, 'confirmed', '소송 합의금 확정'), resolves: [sid] })]);
  assert.equal(s.scenarioOverlays.length, 0);
  assert.equal(s.closedScenarios.length, 1);
  assert.equal(s.closedScenarios[0].scenario.seq, seq);
  assert.equal(s.closedScenarios[0].scenario.sid, sid);
  assert.equal(s.closedScenarios[0].seq, 4);
  assert.match(s.closedScenarios[0].reason, /명시/);
  // resolves 가 있으면 자동 규칙은 쓰지 않는다(같은 항목 판단은 입력자 몫)
  const two = run([...base, RF(O('2026-09-11', 1e9, 'unconfirmed', '별건')), RF({ ...O('2026-09-11', 1e9, 'confirmed'), resolves: [sid] })]);
  assert.deepEqual(two.scenarioOverlays.map((o) => o.date), ['2026-09-11']);
  for (const bad of [[999], ['999.0'], [seq], 'x', [sid, 'a'], {}]) {
    assert.equal(check(s0, RF({ ...O('2026-09-10', 1), resolves: bad })).code, 422, JSON.stringify(bad));
  }
  assert.match(check(s0, RF({ ...O('2026-09-10', 1), resolves: ['999.0'] })).message, /999\.0/);
  assert.equal(check(s0, RF({ ...O('2026-09-10', 1, 'unconfirmed'), resolves: [sid] })).code, 422);
  // 이미 닫힌 시나리오 sid 도 422
  assert.equal(check(s, RF({ ...O('2026-09-12', 1), resolves: [sid] })).code, 422);
});

test('C3 자동 해소: 유출은 종류·날짜·금액이 모두 같을 때만, 결제조건은 채널·일수가 같을 때', () => {
  const base = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after'), RF(O('2026-09-09', 2e9, 'unconfirmed'))];
  assert.equal(run([...base, RF(O('2026-09-09', 2e9))]).scenarioOverlays.length, 0);
  assert.equal(run([...base, RF(O('2026-09-09', 2e9 - 1))]).scenarioOverlays.length, 1);
  assert.equal(run([...base, RF(O('2026-09-08', 2e9))]).scenarioOverlays.length, 1);
  const tc = (from, to, certainty) => ({ kind: 'terms_change', channelId: 'CH-03', fromDays: from, toDays: to, certainty, label: 'CH-03' });
  assert.equal(run([G('overdue', 'exclude'), RF(tc(90, 120, 'unconfirmed')), RF(tc(90, 120, 'confirmed'))]).scenarioOverlays.length, 0);
});

// ---- C4 계약 renew(terms)·change 필요 권한 = 체결·제안 고정 피만 ----

test('C4 GPT-R04 월할·연체 제외 확인 뒤 9억 조건변경 제안은 Masil 대표 가능(현재 28억 판정을 바닥으로 쓰지 않음, 재현 그대로)', () => {
  const s = run([G('feeSchedule', 'monthly_after'), G('overdue', 'exclude')]);
  assert.equal(lv(s, CT), 2);
  assert.equal(requiredContractLevel(s, 900000000), 1);
  assert.deepEqual(check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인 조건' })), { ok: true });
  // 합의 근거(역제안) 없는 낮은 금액 '갱신'은 권한과 무관하게 422 — 조건변경 제안(통보·회신)으로(K2, 실제로는 28억 자동 갱신)
  const unagreed = check(s, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인 조건' }));
  assert.equal(unagreed.code, 422);
  assert.match(unagreed.message, /상대 합의 없는 금액 변경은 조건변경 제안\(통보·회신\)으로/);
  // 10억 초과 제안·조건 없는 갱신(현재 28억)·해지·보류는 그대로 그룹 CEO
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 1100000000 }, conditions: 'x' })).code, 403);
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { conditions: 'x' })).code, 403);
  assert.equal(check(s, D(CT, 'terminate', 'masil_ceo')).code, 403);
  assert.equal(check(s, D(CT, 'hold', 'masil_ceo')).code, 403);
  // 제안 → 도달 → 수락으로 9억 체결
  const agreed = run([G('feeSchedule', 'monthly_after'), G('overdue', 'exclude'), D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인 조건' }),
    (x) => E('task.updated', { taskId: x.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr'), E('external.reply', { target: CT, reply: 'accept' }, 'contract_mgr')]);
  assert.equal(agreed.contract.status, 'changed_agreed');
  assert.equal(agreed.contract.terms.fixedFeeKrw, 900000000);
});

test('C4 역제안(9억) 금액 그대로의 갱신은 그 고정 피로만 판단 — Masil 대표 가능, 다른 금액은 상대 합의 없음 422(K2)', () => {
  const DELIVER = (x) => E('task.updated', { taskId: x.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
  const s = run([G('feeSchedule', 'monthly_after'), G('overdue', 'exclude'), D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 2000000000 }, conditions: '성과 피 확인' }), DELIVER,
    E('external.reply', { target: CT, reply: 'counter', terms: { fixedFeeKrw: 900000000 } }, 'contract_mgr')]);
  assert.equal(s.contract.status, 'effect_unknown');
  assert.equal(lv(s, CT), 2);
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' })).ok, true);
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 800000000 }, conditions: '성과 피 확인' })).code, 422);
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인' })).code, 403);
  const r = run([G('feeSchedule', 'monthly_after'), G('overdue', 'exclude'), D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 2000000000 }, conditions: '성과 피 확인' }), DELIVER,
    E('external.reply', { target: CT, reply: 'counter', terms: { fixedFeeKrw: 900000000 } }, 'contract_mgr'), D(CT, 'renew', 'masil_ceo', { terms: { fixedFeeKrw: 900000000 }, conditions: '성과 피 확인' })]);
  assert.equal(r.contract.status, 'renewed');
  assert.equal(r.contract.terms.fixedFeeKrw, 900000000);
  assert.ok(!r.contract.flags.elevate);
});

// ---- C5 재전망 누적 상한은 닫힐 시나리오를 뺀 반영 뒤 합 ----

test('C5 GPT-R05 확정 9조 + 미확정 1조에서 그 1조를 확정하면 반영 뒤 합 10조라 통과(재현 그대로)', () => {
  const s = run([
    RF(...Array.from({ length: 9 }, (_, i) => O('2026-08-' + String(i + 3).padStart(2, '0'), 1e12))),
    RF(O('2026-09-09', 1e12, 'unconfirmed')),
  ]);
  assert.deepEqual(check(s, RF(O('2026-09-09', 1e12))), { ok: true });
  // 다른 항목(금액이 다름)이면 닫히지 않으므로 합 초과 422
  assert.equal(check(s, RF(O('2026-09-09', 1e12 - 1))).code, 422);
  // 명시 해소(resolves, 항목 sid — K1)도 같은 계산
  const sid = s.scenarioOverlays[0].sid;
  assert.equal(check(s, RF({ ...O('2026-09-10', 1e12), resolves: [sid] })).ok, true);
  // 같은 사건 안 미확정 → 확정 순서도 반영 뒤 합으로
  const r = run([RF(O('2026-08-03', 1e12, 'unconfirmed'))]);
  assert.equal(check(r, RF(...Array.from({ length: 10 }, () => O('2026-08-03', 1e12)))).ok, true);
  const after = run([RF(...Array.from({ length: 9 }, (_, i) => O('2026-08-' + String(i + 3).padStart(2, '0'), 1e12))), RF(O('2026-09-09', 1e12, 'unconfirmed')), RF(O('2026-09-09', 1e12))]);
  assert.equal(after.scenarioOverlays.length, 0);
  assert.equal(check(after, RF(O('2026-09-10', 1))).code, 422);
});

// ---- C6 미확정 시나리오가 있으면 확인 작업은 늘 ----

test('C6 Fable-v2-interview-NEW2 미확정 시나리오가 승인권자를 바꾸지 않아도 확인 작업 생성 — 완료로 닫을 수 있음', () => {
  const steps = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after'), RF(O('2026-09-09', 4e9, 'unconfirmed')), RF(O('2026-09-10', 4e9))];
  const s = run(steps);
  assert.equal(s.scenarioOverlays.length, 1);
  assert.deepEqual(s.judgments['PLAN-012'].dependsOn, []);
  const t = s.tasks.find((x) => x.id === UA_TASK);
  assert.ok(t);
  assert.equal(t.owner, 'finance');
  assert.deepEqual(t.items, []);
  assert.match(t.title, /현재 승인권자 영향 없음/);
  assert.match(t.title, /확정 입력 또는 완료\(해당 없음\)로 해소/);
  assert.equal(t.status, 'open');
  const d = run([...steps, UA_DONE]);
  assert.equal(d.scenarioOverlays.length, 0);
  assert.equal(d.closedScenarios.length, 1);
  // 시나리오가 없으면 작업도 없음
  assert.ok(!project(B, []).tasks.some((x) => x.id === UA_TASK));
  // 의존 건이 있으면 지금처럼 그 건 목록
  const dep = run(steps.slice(0, 3));
  const td = dep.tasks.find((x) => x.id === UA_TASK);
  assert.ok(td.items.length > 0);
  assert.doesNotMatch(td.title, /현재 승인권자 영향 없음/);
});
