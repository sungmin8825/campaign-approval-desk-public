// 4회차 검토(GPT D02·D04·D07·D08, Fable #1·#4·#5·#7·#16·#19·#20·#21) — 승인 내용 무결성(기준 A1~A8) 재현 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');

const B = buildBaseline(loadRaw());
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const T = (to) => E('clock.advanced', { to });
const FIX = (planId, values) => E('plan.corrected', { planId, ...values }, 'marketing');
const RESUB = (items) => E('bundle.resubmitted', { items }, 'marketing');
const GAP = (gapId, value) => E('gap.answered', { gapId, answer: `확인: ${value}`, value }, gapId === 'feeSchedule' ? 'contract_mgr' : 'finance');
const ASSUME = (key, value) => E('assumption.changed', { key, value, confirmed: true }, 'finance');
const ACCEPT = (id) => E('external.reply', { target: id, reply: 'accept' }, 'marketing');

function run(steps, { strict = true } = {}) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `c4-${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    if (strict) {
      const v = validateEvent(s, e);
      if (!v.ok) throw new Error(`${e.type}: ${JSON.stringify(v)}`);
    }
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const lv = (s, id) => s.judgments[id].effective.level;
const check = (s, step) => validateEvent(s, { requestKey: 'x', ...(typeof step === 'function' ? step(s) : step) });
const task = (s, id) => s.tasks.find((t) => t.id === id);

// ---- A1·A2 승인 대상 내용(조건 판) ----

test('G-D02 F#16 같은 권한 범위 증액 정정 → 변경 재승인 필요·집행동결, 같은 권한자의 현재 조건 재결재로만 해제', () => {
  const s = run([D('PLAN-019', 'approve', 'masil_ceo'), FIX('PLAN-019', { requested_budget_krw: 1000000000 })]);
  const p = s.plans['PLAN-019'];
  assert.equal(lv(s, 'PLAN-019'), 1); // 권한 수준은 그대로
  assert.equal(p.termsRev, 1);
  assert.equal(p.approvals[0].termsRev, 0);
  assert.equal(p.status, 'approved');
  assert.equal(p.flags.amended, true);
  assert.equal(p.flags.frozen, true);
  assert.equal(check(s, D('PLAN-019', 'approve', 'marketing')).code, 403);
  assert.equal(check(s, D('PLAN-019', 'reject', 'masil_ceo')).ok, true); // 승인 전 단계라 거절도 가능
  const s2 = run([D('PLAN-019', 'approve', 'masil_ceo'), FIX('PLAN-019', { requested_budget_krw: 1000000000 }), D('PLAN-019', 'approve', 'masil_ceo')]);
  assert.equal(s2.plans['PLAN-019'].flags.amended, false);
  assert.equal(s2.plans['PLAN-019'].flags.frozen, false);
});

test('F#16 Masil 승인 PLAN-006 을 99,000,000원으로 정정하면 동결, Masil 재결재(거절) 가능', () => {
  const s = run([D('PLAN-006', 'approve', 'masil_ceo'), FIX('PLAN-006', { requested_budget_krw: 99000000 })]);
  assert.equal(s.plans['PLAN-006'].flags.frozen, true);
  const r = run([D('PLAN-006', 'approve', 'masil_ceo'), FIX('PLAN-006', { requested_budget_krw: 99000000 }), D('PLAN-006', 'reject', 'masil_ceo')]);
  assert.equal(r.plans['PLAN-006'].status, 'rejected');
});

test('G-D02 확정(자동확정) 건 정정 → 변경 재승인 필요·동결, 확정 원안 보존, 확정 건은 승인·보류만', () => {
  const s = run([T('2026-07-18'), FIX('PLAN-001', { requested_budget_krw: 1, settlement_date: '2026-09-25' })]);
  const p = s.plans['PLAN-001'];
  assert.equal(p.status, 'auto_confirmed');
  assert.deepEqual(p.committed, { termsRev: 0, requested_budget_krw: 18962703, settlement_date: '2026-07-27', at: '2026-07-18' });
  assert.equal(p.flags.amended, true);
  assert.equal(p.flags.frozen, true);
  assert.equal(check(s, D('PLAN-001', 'reject')).code, 409);
  assert.equal(check(s, D('PLAN-001', 'hold')).ok, true);
  const s2 = run([T('2026-07-18'), FIX('PLAN-001', { requested_budget_krw: 1, settlement_date: '2026-09-25' }), D('PLAN-001', 'approve', lvActor(s, 'PLAN-001'))]);
  assert.equal(s2.plans['PLAN-001'].status, 'auto_confirmed');
  assert.equal(s2.plans['PLAN-001'].flags.amended, false);
  assert.equal(s2.plans['PLAN-001'].flags.frozen, false);
});
function lvActor(s, id) { return ['marketing', 'masil_ceo', 'group_ceo'][lv(s, id)]; }

test('G-D02 A2 승인 뒤 감액·일정 변경도 재승인 필요(증액만이 아님), 확정 시점 조건 기록', () => {
  const s = run([D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), FIX('PLAN-005', { settlement_date: '2026-09-09' })]);
  assert.equal(s.plans['PLAN-005'].status, 'confirmed');
  assert.equal(s.plans['PLAN-005'].committed.settlement_date, '2026-09-08');
  assert.equal(s.plans['PLAN-005'].flags.amended, true);
  const d = run([D('PLAN-005', 'approve', 'masil_ceo'), FIX('PLAN-005', { requested_budget_krw: 9000000 })]);
  assert.equal(d.plans['PLAN-005'].flags.amended, true);
});

test('G-D02 A2 같은 값으로 들어온 정정은 422(바뀐 값이 없어요)', () => {
  const s = run([]);
  assert.equal(check(s, FIX('PLAN-005', { settlement_date: '2026-09-08' })).code, 422);
  assert.equal(check(s, FIX('PLAN-005', { requested_budget_krw: 10031001 })).code, 422);
  assert.equal(check(s, FIX('PLAN-005', { settlement_date: '2026-09-08', requested_budget_krw: 10031001, note: '메모만' })).code, 422);
  assert.equal(check(s, FIX('PLAN-005', { settlement_date: '2026-09-08', requested_budget_krw: 10031002 })).ok, true);
});

// ---- A3 권한상향은 현재 사실로 ----

test('F#5 권한이 다시 내려오면 상향·동결 자동 해제 → 기한에 확정(권한 미경유 아님)', () => {
  const steps = [GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), ASSUME('overdue', 'ap_only_at_start')];
  const up = run(steps);
  assert.equal(up.plans['PLAN-004'].flags.elevate, true);
  const s = run([...steps, ASSUME('overdue', 'exclude')]);
  const p = s.plans['PLAN-004'];
  assert.equal(lv(s, 'PLAN-004'), 1);
  assert.equal(p.flags.elevate, false);
  assert.equal(p.flags.frozen, false);
  assert.ok(!task(s, 'elevation:PLAN-004'));
  assert.ok(!s.warnings.some((w) => w.kind === 'elevate' && w.itemId === 'PLAN-004'));
  const c = run([...steps, ASSUME('overdue', 'exclude'), T('2026-07-18')]);
  assert.equal(c.plans['PLAN-004'].status, 'confirmed');
  assert.ok(!c.plans['PLAN-004'].flags.unauthorized);
});

test('F#5 확정 건을 그룹 CEO 가 보류하면 권한이 원복돼도 동결 유지, 보류권자 이상의 승인으로만 해제', () => {
  const steps = [GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), T('2026-07-18'), ASSUME('overdue', 'ap_only_at_start'), D('PLAN-004', 'hold')];
  const held = run(steps);
  assert.equal(held.plans['PLAN-004'].status, 'confirmed');
  assert.equal(held.plans['PLAN-004'].flags.heldFrozen, true);
  const s = run([...steps, ASSUME('overdue', 'exclude')]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.flags.elevate, false);
  assert.equal(p.flags.frozen, true);
  assert.equal(check(s, D('PLAN-004', 'approve', 'masil_ceo')).code, 403);
  const r = run([...steps, ASSUME('overdue', 'exclude'), D('PLAN-004', 'approve')]);
  assert.equal(r.plans['PLAN-004'].flags.heldFrozen, false);
  assert.equal(r.plans['PLAN-004'].flags.frozen, false);
});

test('F#19 권한 미경유 자동확정 건은 무관한 사건 뒤에도 권한상향이 붙지 않고, 순서와 무관', () => {
  const pick = (s) => ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004'].map((id) => [id, Boolean(s.plans[id].flags.elevate), Boolean(s.plans[id].flags.frozen), Boolean(s.plans[id].flags.violation), Boolean(s.plans[id].flags.unauthorized)]);
  const perf = E('performance.corrected', { campaignId: 'CMP-0003', extraCostKrw: 1 }, 'marketing');
  const a = run([T('2026-07-18'), perf, GAP('overdue', 'exclude')]);
  const b = run([perf, GAP('overdue', 'exclude'), T('2026-07-18')]);
  assert.deepEqual(pick(a), pick(b));
  assert.equal(a.plans['PLAN-001'].flags.elevate, false);
  assert.ok(!task(a, 'elevation:PLAN-001'));
  assert.ok(!task(a, 'elevation:PLAN-004'));
});

// ---- A4 통제위반은 현재 사실에서 ----

test('F#21 자동확정 뒤 가정 확인으로 구간 안이 되면 통제위반+재무 작업(사건 순서 무관, 집행 뒤 확인도)', () => {
  const base = run([T('2026-07-18')]);
  assert.ok(!base.plans['PLAN-004'].flags.violation); // 기본 구간(~8/21) 밖
  const after = run([T('2026-07-18'), GAP('overdue', 'ap_only_at_start')]);
  assert.equal(after.plans['PLAN-004'].flags.violation, true);
  assert.equal(task(after, 'violation_finance:PLAN-004').owner, 'finance');
  assert.ok(task(after, 'violation_report:PLAN-004'));
  assert.equal(after.plans['PLAN-004'].flags.elevate, false);
  const before = run([GAP('overdue', 'ap_only_at_start'), T('2026-07-18')]);
  assert.equal(before.plans['PLAN-004'].flags.violation, true);
  const late = run([T('2026-07-18'), T('2026-09-12'), GAP('overdue', 'ap_only_at_start')]);
  assert.equal(late.plans['PLAN-004'].flags.violation, true);
  assert.equal(late.plans['PLAN-024'].flags.violation, true);
  const fee = run([T('2026-07-18'), T('2026-09-12'), GAP('feeSchedule', 'annual_prepay')]);
  for (const id of ['PLAN-018', 'PLAN-025']) {
    assert.equal(fee.plans[id].status, 'auto_confirmed', id);
    assert.equal(fee.plans[id].flags.violation, true, id);
  }
});

// ---- A5 기한 경과 처리 ----

test('G-D07 Masil 조건부 뒤 상향·동결된 건이 합의 없이 기한을 넘기면 원안 자동확정 + 권한 미경유 + 통제위반', () => {
  const s = run([
    GAP('overdue', 'exclude'),
    D('PLAN-004', 'conditional', 'masil_ceo', { conditions: '10% 감액' }),
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-07-24', amountKrw: 1500000000, label: '[모의] 추가 유출', certainty: 'confirmed' }] }),
  ]);
  assert.equal(s.plans['PLAN-004'].flags.elevate, true);
  const d = run([
    GAP('overdue', 'exclude'),
    D('PLAN-004', 'conditional', 'masil_ceo', { conditions: '10% 감액' }),
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-07-24', amountKrw: 1500000000, label: '[모의] 추가 유출', certainty: 'confirmed' }] }),
    T('2026-07-18'),
  ]);
  const p = d.plans['PLAN-004'];
  assert.equal(p.status, 'auto_confirmed');
  assert.equal(p.flags.autoOriginal, true);
  assert.equal(p.flags.unauthorized, true);
  assert.equal(p.flags.violation, true);
  assert.ok(task(d, 'violation_finance:PLAN-004'));
  assert.ok(task(d, 'violation_report:PLAN-004'));
});

test('F#20 조건부+상대 수락 뒤 동결된 건이 기한을 넘기면 권한 미경유 자동확정(합의 조건대로), 구간 안이면 통제위반', () => {
  const s = run([
    D('PLAN-005', 'conditional', 'masil_ceo', { conditions: '15% 감액' }),
    ACCEPT('PLAN-005'),
    FIX('PLAN-005', { settlement_date: '2026-07-28' }),
    T('2026-07-18'),
  ]);
  const p = s.plans['PLAN-005'];
  assert.equal(p.status, 'auto_confirmed');
  assert.equal(p.flags.unauthorized, true);
  // 2차(P6): 수락은 정정 전 조건 판(rev0)에 대한 것이라 정정(rev1) 뒤에는 합의로 보지 않는다 → 원안(현재 조건) 자동확정
  assert.equal(p.flags.autoOriginal, true);
  assert.equal(p.confirmedWith, undefined);
  assert.equal(p.flags.violation, true);
  assert.ok(task(s, 'violation_finance:PLAN-005'));
  // 재전망만으로 동결되면(조건 그대로) 합의 조건대로 권한 미경유 확정
  const r = run([
    GAP('overdue', 'exclude'),
    D('PLAN-004', 'conditional', 'masil_ceo', { conditions: '15% 감액' }),
    ACCEPT('PLAN-004'),
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-08-24', amountKrw: 400000000, label: '[모의] 추가 유출', certainty: 'confirmed' }] }),
    T('2026-07-18'),
  ]);
  assert.equal(lv(r, 'PLAN-004'), 2);
  assert.equal(r.plans['PLAN-004'].status, 'auto_confirmed');
  assert.equal(r.plans['PLAN-004'].confirmedWith, '15% 감액');
  assert.equal(r.plans['PLAN-004'].flags.unauthorized, true);
});

test('F#20 그룹 CEO 조건부 뒤 미회신도 구간 안이면 통제위반(상대 거절과 같은 결과), 원안 자동확정 표시 유지', () => {
  const none = run([D('PLAN-002', 'conditional', 'group_ceo', { conditions: '30% 감액' }), T('2026-07-18')]);
  const rej = run([D('PLAN-002', 'conditional', 'group_ceo', { conditions: '30% 감액' }), E('external.reply', { target: 'PLAN-002', reply: 'reject' }, 'marketing'), T('2026-07-18')]);
  assert.equal(none.plans['PLAN-002'].flags.autoOriginal, true);
  assert.equal(none.plans['PLAN-002'].flags.unauthorized, true);
  assert.equal(none.plans['PLAN-002'].flags.violation, true);
  assert.equal(rej.plans['PLAN-002'].flags.violation, true);
  const ok = run([D('PLAN-002', 'conditional', 'group_ceo', { conditions: '30% 감액' }), ACCEPT('PLAN-002'), T('2026-07-18')]);
  assert.equal(ok.plans['PLAN-002'].status, 'confirmed');
  assert.equal(ok.plans['PLAN-002'].committed.termsRev, 0);
});

// ---- A6 묶음 쪼개기 차단 ----

test('G-D04 F#1 변경 없는 재상신은 422, 마케팅팀 외 403, 같은 기안 두 번은 422', () => {
  const s = run([]);
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020' }])).code, 422);
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020', requested_budget_krw: 4711056, settlement_date: '2026-09-23' }])).code, 422);
  for (const actor of ['finance', 'contract_mgr', 'masil_ceo', 'group_ceo']) {
    assert.equal(check(s, E('bundle.resubmitted', { items: [{ planId: 'PLAN-020', requested_budget_krw: 4000000 }] }, actor)).code, 403, actor);
  }
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020', requested_budget_krw: 4000000 }, { planId: 'PLAN-020', requested_budget_krw: 3000000 }])).code, 422);
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020', settlement_date: '2026/09/24' }])).code, 422);
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020', settlement_date: '2026-09-24' }])).ok, true);
});

test('G-D04 F#1 원안 일부를 새 묶음으로 옮겨도(단건·두 단계) 원안 계보 총액으로 통제 — 마케팅팀 전결로 내려가지 않음', () => {
  const one = run([RESUB([{ planId: 'PLAN-020', requested_budget_krw: 4700000 }])]);
  const id = one.plans['PLAN-020'].bundleId;
  assert.notEqual(id, 'BND-원안');
  assert.equal(one.bundles[id].root, 'BND-원안');
  assert.equal(one.bundles['BND-원안'].root, 'BND-원안');
  assert.equal(lv(one, 'PLAN-020'), 1);
  assert.ok(one.route.bundleControl[id] > 100000000);
  assert.equal(one.route.bundleControl['BND-원안'], 180803272);
  assert.equal(one.plans['PLAN-020'].termsRev, 1);
  const ids = ['PLAN-006', 'PLAN-011', 'PLAN-012', 'PLAN-013', 'PLAN-019', 'PLAN-020'];
  const two = run([
    RESUB(ids.map((planId) => ({ planId, settlement_date: '2026-09-24' }))),
    RESUB(['PLAN-019', 'PLAN-020'].map((planId) => ({ planId, settlement_date: '2026-09-25' }))),
  ]);
  for (const x of ids) assert.equal(lv(two, x), 1, x);
  // 재상신 화면 표시용 — 모든 묶음의 통제 총액
  assert.deepEqual(Object.keys(two.route.bundleControl).sort(), Object.keys(two.bundles).sort());
});

test('F#1 원안에서 실제로 거절해 프로그램을 줄인 경우에만 변경안 새 묶음의 승인권자가 내려간다', () => {
  const rejects = ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005', 'PLAN-006', 'PLAN-007', 'PLAN-008', 'PLAN-009', 'PLAN-010'].map((id) => D(id, 'reject'));
  const s = run([...rejects, RESUB([{ planId: 'PLAN-020', requested_budget_krw: 4700000 }])]);
  const id = s.plans['PLAN-020'].bundleId;
  assert.ok(s.route.bundleControl[id] <= 100000000);
  assert.equal(lv(s, 'PLAN-020'), 0);
  assert.equal(lv(s, 'PLAN-019'), 1); // 원안에 남은 건은 상신 총액 그대로(R15)
});

test('F#1 거절 건 되살리기: 재상신해도 직전 거절권자 이상만 재결재, 이전 결재는 이력으로 남는다', () => {
  const s = run([D('PLAN-012', 'reject'), RESUB([{ planId: 'PLAN-012', requested_budget_krw: 6000000 }])]);
  const p = s.plans['PLAN-012'];
  assert.equal(p.status, 'pending');
  assert.equal(p.reviewFloor, 2);
  assert.equal(lv(s, 'PLAN-012'), 2);
  assert.ok(s.judgments['PLAN-012'].effective.reasons.some((r) => r.rule === 'R15' && /재심/.test(r.text)));
  const logged = p.log.find((l) => l.kind === 'resubmitted');
  assert.equal(logged.prior[0].decision, 'reject');
  assert.equal(logged.prior[0].role, 'group_ceo');
  assert.equal(check(s, D('PLAN-012', 'approve', 'marketing')).code, 403);
  assert.equal(check(s, D('PLAN-012', 'approve', 'masil_ceo')).code, 403);
  assert.equal(check(s, D('PLAN-012', 'approve')).ok, true);
});

// ---- A7 전망 기간 밖 집행일 ----

test('G-D08 F#4 집행일이 전망 기간(~9/30) 밖이면 그룹 CEO 보수 상신 + 재무 전망 연장 작업 + 하회 여부 미확인 경고', () => {
  const s = run([FIX('PLAN-001', { settlement_date: '2027-12-31' }), FIX('PLAN-008', { settlement_date: '2026-12-15' }), FIX('PLAN-020', { settlement_date: '2026-10-03' })]);
  for (const id of ['PLAN-001', 'PLAN-008', 'PLAN-020']) {
    assert.equal(s.judgments[id].base.level, 2, id);
    assert.ok(s.judgments[id].base.reasons.some((r) => r.rule === 'R4' && /전망 기간/.test(r.text)), id);
    const t = task(s, `forecast_extend:${id}`);
    assert.equal(t.owner, 'finance', id);
    assert.match(t.title, /전망 기간 연장/);
    assert.ok(s.warnings.some((w) => w.kind === 'cash_unknown' && w.itemId === id), id);
  }
  // 9/26(토) → 9/28 유출: 전망 안이라 보수 상신 대상 아님
  const inside = run([FIX('PLAN-020', { settlement_date: '2026-09-26' })]);
  assert.equal(lv(inside, 'PLAN-020'), 1);
  assert.ok(!task(inside, 'forecast_extend:PLAN-020'));
});

// ---- A8 R6 전용 경고 ----

test('F#7 R6 확정기한이 하회 구간보다 먼저 오는 결재대기 건은 기한 전 그룹 CEO 결재 필수 경고(구간 밖·기한이 늦은 건 제외)', () => {
  const s = run([T('2026-07-14')]);
  const r6 = s.warnings.filter((w) => w.kind === 'r6_deadline').map((w) => w.itemId).sort();
  assert.deepEqual(r6, ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004']); // PLAN-004 는 R14 대안 구간(~8/28)
  const w1 = s.warnings.find((w) => w.kind === 'r6_deadline' && w.itemId === 'PLAN-001');
  assert.equal(w1.text, 'PLAN-001 집행일 2026-07-27 이 하회 구간 2026-07-21~2026-08-21 안 — 확정기한 2026-07-17 이 구간보다 먼저 와서 기한 전 그룹 CEO 결재 필수(R6)');
  assert.match(s.warnings.find((w) => w.kind === 'r6_deadline' && w.itemId === 'PLAN-004').text, /2026-07-21~2026-08-28/);
  // 기존 D-3 경고는 그대로
  const d3 = s.warnings.filter((w) => w.kind === 'deadline').map((w) => w.itemId).sort();
  assert.deepEqual(d3, ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005']);
  const decided = run([D('PLAN-001', 'approve')]);
  assert.ok(!decided.warnings.some((w) => w.kind === 'r6_deadline' && w.itemId === 'PLAN-001'));
  const after = run([T('2026-07-18')]);
  assert.ok(!after.warnings.some((w) => w.kind === 'r6_deadline'));
});
