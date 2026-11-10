// 4회차 2차 검토(GPT N02~N06, Fable v-core-a NEW1~NEW5, v-interview NEW3) — 기안 승인·확정(기준 P1~P9) 재현 시험.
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
const OUT = (date, amountKrw) => E('finance.reforecast', { changes: [{ kind: 'outflow', date, amountKrw, label: '[모의] 추가 유출', certainty: 'confirmed' }] });

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `c5a-${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(`${e.type}: ${JSON.stringify(v)}`);
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const lv = (s, id) => s.judgments[id].effective.level;
const check = (s, step) => validateEvent(s, { requestKey: 'x', ...(typeof step === 'function' ? step(s) : step) });
const task = (s, id) => s.tasks.find((t) => t.id === id);
const warns = (s, id) => s.warnings.filter((w) => w.itemId === id);

// ---- P1 권한상향의 '집행 전' 조건은 확정 건에만 ----

test('P1 Fable-NEW1 승인 건 권한상향은 집행일이 지나도 동결·차단·상향 작업 유지, CEO 결재 가능', () => {
  const steps = [GAP('overdue', 'exclude'), D('PLAN-014', 'approve', 'masil_ceo'), OUT('2026-07-17', 4000000000)];
  const s = run([...steps, T('2026-07-21')]);
  const p = s.plans['PLAN-014'];
  assert.equal(lv(s, 'PLAN-014'), 2);
  assert.equal(p.status, 'approved');
  assert.equal(p.flags.elevate, true);
  assert.equal(p.flags.frozen, true);
  assert.equal(p.flags.blocked, true);
  assert.ok(task(s, 'elevation:PLAN-014'));
  assert.ok(warns(s, 'PLAN-014').some((w) => w.kind === 'elevate'));
  assert.equal(check(s, D('PLAN-014', 'approve')).ok, true);
  const r = run([...steps, T('2026-07-21'), D('PLAN-014', 'approve')]);
  assert.equal(r.plans['PLAN-014'].flags.elevate, false);
  assert.equal(r.plans['PLAN-014'].flags.frozen, false);
  assert.equal(r.plans['PLAN-014'].flags.blocked, false);
  // 기한까지 CEO 결재가 없으면 권한 미경유 자동확정 + 통제위반
  const late = run([...steps, T('2026-08-15')]);
  assert.equal(late.plans['PLAN-014'].status, 'auto_confirmed');
  assert.equal(late.plans['PLAN-014'].flags.unauthorized, true);
  assert.equal(late.plans['PLAN-014'].flags.violation, true);
});

test('P1 Fable-NEW1 조건부+수락 건도 집행일 뒤 상향 동결 유지, 집행일 뒤 생긴 상향도 표시', () => {
  const c = run([GAP('overdue', 'exclude'), D('PLAN-014', 'conditional', 'masil_ceo', { conditions: '10% 감액' }), ACCEPT('PLAN-014'), OUT('2026-07-17', 4000000000), T('2026-07-21')]);
  assert.equal(c.plans['PLAN-014'].flags.elevate, true);
  assert.equal(c.plans['PLAN-014'].flags.frozen, true);
  assert.equal(check(c, D('PLAN-014', 'approve')).ok, true);
  const after = run([GAP('overdue', 'exclude'), D('PLAN-014', 'approve', 'masil_ceo'), T('2026-07-22'), OUT('2026-07-17', 4000000000)]);
  assert.equal(lv(after, 'PLAN-014'), 2);
  assert.equal(after.plans['PLAN-014'].flags.elevate, true);
  assert.equal(check(after, D('PLAN-014', 'approve')).ok, true);
});

test('P1 확정 건의 권한상향은 집행 전만(집행 뒤 확정 건은 상향 표시 없음)', () => {
  const steps = [GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), T('2026-07-18'), ASSUME('overdue', 'ap_only_at_start')];
  const before = run(steps);
  assert.equal(before.plans['PLAN-004'].status, 'confirmed');
  assert.equal(before.plans['PLAN-004'].flags.elevate, true);
  const past = run([GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), T('2026-08-31'), ASSUME('overdue', 'ap_only_at_start')]);
  assert.equal(past.plans['PLAN-004'].status, 'confirmed');
  assert.equal(lv(past, 'PLAN-004'), 2);
  assert.equal(past.plans['PLAN-004'].flags.elevate, false);
});

// ---- P2 보류 동결 해제 기준 = 마지막 승인 이후 보류들의 최고 level ----

test('P2 GPT-N02 CEO 보류 뒤 하위자가 보류를 덧붙여도 동결 해제는 CEO 이상만', () => {
  const steps = [D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), FIX('PLAN-005', { requested_budget_krw: 5000000 }), D('PLAN-005', 'hold')];
  const held = run(steps);
  assert.equal(held.plans['PLAN-005'].heldLevel, 2);
  assert.equal(check(held, D('PLAN-005', 'approve', 'masil_ceo')).code, 403);
  const s = run([...steps, D('PLAN-005', 'hold', 'masil_ceo')]);
  assert.equal(s.plans['PLAN-005'].heldLevel, 2); // 하위 보류가 값을 낮추지 못한다
  const r = check(s, D('PLAN-005', 'approve', 'masil_ceo'));
  assert.equal(r.code, 403);
  assert.match(r.message, /그룹 CEO\/이사회/);
  const ok = run([...steps, D('PLAN-005', 'hold', 'masil_ceo'), D('PLAN-005', 'approve')]);
  const p = ok.plans['PLAN-005'];
  assert.equal(p.status, 'confirmed');
  assert.equal(p.flags.heldFrozen, false);
  assert.equal(p.flags.frozen, false);
  assert.equal(p.heldLevel, null);
});

// ---- P3 통제위반 유출일 = 미승인 변경이 있으면 확정 조건 ----

test('P3 GPT-N03 확정 건의 미승인 집행일 정정은 통제위반 판정을 옮기지 않는다(사건 순서 무관)', () => {
  const a = run([GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-09-25' }), ASSUME('overdue', 'ap_only_at_start')]);
  const b = run([GAP('overdue', 'exclude'), T('2026-07-18'), ASSUME('overdue', 'ap_only_at_start'), FIX('PLAN-004', { settlement_date: '2026-09-25' })]);
  for (const s of [a, b]) {
    const p = s.plans['PLAN-004'];
    assert.equal(p.status, 'auto_confirmed');
    assert.equal(p.committed.settlement_date, '2026-08-28');
    assert.equal(p.flags.amended, true);
    assert.equal(p.flags.violation, true);
    assert.ok(task(s, 'violation_finance:PLAN-004'));
  }
});

test('P3 Fable-NEW2 구간 밖 확정 건을 구간 안으로 정정만 해도(승인 없음) 통제위반이 켜지지 않는다', () => {
  const s = run([GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-08-10' })]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.status, 'auto_confirmed');
  assert.equal(p.flags.amended, true);
  assert.ok(!p.flags.violation);
  assert.ok(!task(s, 'violation_finance:PLAN-004'));
  assert.ok(!task(s, 'violation_report:PLAN-004'));
  const back = run([GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-08-10' }), FIX('PLAN-004', { settlement_date: '2026-08-28' })]);
  assert.ok(!back.plans['PLAN-004'].flags.violation);
});

test('P3 확정 건의 변경을 필요 권한이 승인하면 새 확정 조건(이전 확정 조건은 기록), 그 조건으로 통제위반 판정', () => {
  const steps = [GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-09-25' })];
  const s0 = run(steps);
  const s = run([...steps, D('PLAN-004', 'approve', ['marketing', 'masil_ceo', 'group_ceo'][lv(s0, 'PLAN-004')])]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.status, 'auto_confirmed');
  assert.deepEqual({ ...p.committed, at: undefined }, { termsRev: 1, requested_budget_krw: 10180328, settlement_date: '2026-09-25', at: undefined, level: 1 });
  const logged = p.log.find((l) => l.kind === 'recommitted');
  assert.equal(logged.previous.settlement_date, '2026-08-28');
  assert.equal(logged.previous.termsRev, 0);
  assert.equal(p.flags.amended, false);
  // 새 확정 조건(9/25)은 연체 채무 지급 구간(~8/28) 밖 — 승인 없는 정정(위 시험)과 달리 위반 아님
  const v = run([...steps, D('PLAN-004', 'approve', ['marketing', 'masil_ceo', 'group_ceo'][lv(s0, 'PLAN-004')]), ASSUME('overdue', 'ap_only_at_start')]);
  assert.ok(!v.plans['PLAN-004'].flags.violation);
});

test('P3 하회 구간 안 새 조건을 그룹 CEO 가 승인해 확정하면 무승인 약정이 아니다 — 승인 권한보다 필요 권한이 오르면 위반', () => {
  const steps = [GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-08-10' })];
  const s = run([...steps, D('PLAN-004', 'approve')]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.committed.settlement_date, '2026-08-10');
  assert.equal(p.committed.level, 2);
  assert.ok(!p.flags.violation);
  assert.ok(!task(s, 'violation_report:PLAN-004'));
  // 그 뒤 또 미승인 정정이 들어와도 확정 조건(그룹 CEO 승인 8/10)은 무승인 약정이 아니다
  const again = run([...steps, D('PLAN-004', 'approve'), FIX('PLAN-004', { settlement_date: '2026-09-25' })]);
  assert.equal(again.plans['PLAN-004'].flags.amended, true);
  assert.ok(!again.plans['PLAN-004'].flags.violation);
  // Masil 대표가 구간 밖(9/25) 새 조건을 승인한 뒤 사실이 바뀌어 그 날짜가 구간 안이 되면 통제위반
  const m = run([GAP('overdue', 'exclude'), T('2026-07-18'), FIX('PLAN-004', { settlement_date: '2026-09-25' }), D('PLAN-004', 'approve', 'masil_ceo'), OUT('2026-09-25', 3500000000)]);
  assert.equal(lv(m, 'PLAN-004'), 2);
  assert.equal(m.plans['PLAN-004'].committed.level, 1);
  assert.equal(m.plans['PLAN-004'].flags.violation, true);
});

// ---- P4 승인 스냅샷 — 묶음 통제 총액은 미승인 감액을 바로 인정하지 않는다 ----

test('P4 GPT-N04 확정 건을 1원으로 정정만 하고 재승인하지 않으면 계보 총액은 확정액 유지 → 파생 기안 마케팅 전결 불가', () => {
  const five = ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005'];
  const s = run([...five.map((id) => D(id, 'approve')), T('2026-07-18'), ...five.map((id) => FIX(id, { requested_budget_krw: 1 })), FIX('PLAN-006', { requested_budget_krw: 1 }), RESUB([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  const id = s.plans['PLAN-020'].bundleId;
  assert.equal(s.route.bundleControl[id], 167075716);
  assert.equal(lv(s, 'PLAN-020'), 1);
  assert.equal(check(s, D('PLAN-020', 'approve', 'marketing')).code, 403);
});

test('P4 승인(미확정) 건의 미승인 감액도 승인 조건 금액 유지, 재승인하면 줄어든 금액, 결재대기 건 감액은 바로 반영', () => {
  const pend = ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005'].map((id) => FIX(id, { requested_budget_krw: 1 }));
  const appr = [D('PLAN-006', 'approve', 'masil_ceo'), D('PLAN-007', 'approve', 'masil_ceo')];
  const cut = [FIX('PLAN-006', { requested_budget_krw: 1 }), FIX('PLAN-007', { requested_budget_krw: 1 })];
  const s = run([...pend, ...appr, ...cut, RESUB([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  const p6 = s.plans['PLAN-006'];
  assert.deepEqual(p6.approvedTerms, { termsRev: 0, requested_budget_krw: 9016502, settlement_date: '2026-09-21' });
  const id = s.plans['PLAN-020'].bundleId;
  assert.ok(s.route.bundleControl[id] > 100000000, `통제 총액 ${s.route.bundleControl[id]}`);
  assert.equal(lv(s, 'PLAN-020'), 1);
  // 승인 없이 결재대기 건만 줄이면(같은 금액) 내려간다 — 결재대기 감액은 아직 승인할 조건이라 현재 값
  const p = run([...pend, ...cut, RESUB([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  const reduced = s.route.bundleControl[id] - 9016502 - 8838528 + 2;
  assert.equal(p.route.bundleControl[p.plans['PLAN-020'].bundleId], reduced);
  // 감액한 새 조건을 필요 권한이 재승인하면 줄어든 금액으로
  const re = run([...pend, ...appr, ...cut, D('PLAN-006', 'approve', 'masil_ceo'), D('PLAN-007', 'approve', 'masil_ceo'), RESUB([{ planId: 'PLAN-020', requested_budget_krw: 1 }])]);
  assert.equal(re.plans['PLAN-006'].approvedTerms.termsRev, 1);
  assert.equal(re.route.bundleControl[re.plans['PLAN-020'].bundleId], reduced);
});

// ---- P5 상향·변경 재승인 작업 기한과 기한 경고 ----

test('P5 Fable-NEW3 미확정 상향 건의 작업 기한 = min(확정기한, 집행일), D-3·R6 경고 포함', () => {
  const s = run([GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), ASSUME('overdue', 'ap_only_at_start'), T('2026-07-15')]);
  assert.equal(task(s, 'elevation:PLAN-004').due, '2026-07-17');
  const kinds = warns(s, 'PLAN-004').map((w) => w.kind);
  assert.ok(kinds.includes('deadline'), kinds.join(','));
  assert.ok(kinds.includes('r6_deadline'), kinds.join(','));
  const a = run([D('PLAN-001', 'approve'), FIX('PLAN-001', { requested_budget_krw: 18962704 }), T('2026-07-15')]);
  assert.equal(task(a, 'reapproval:PLAN-001').due, '2026-07-17');
  const ak = warns(a, 'PLAN-001').map((w) => w.kind);
  assert.ok(ak.includes('deadline') && ak.includes('r6_deadline'), ak.join(','));
  // 확정 건은 집행일
  const c = run([GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), T('2026-07-18'), ASSUME('overdue', 'ap_only_at_start')]);
  assert.equal(task(c, 'elevation:PLAN-004').due, '2026-08-28');
  // 집행일이 확정기한보다 빠른 미확정 건은 집행일
  const e = run([D('PLAN-014', 'approve', 'masil_ceo'), FIX('PLAN-014', { requested_budget_krw: 5414941 })]);
  assert.equal(task(e, 'reapproval:PLAN-014').due, '2026-07-20');
});

// ---- P6 상대 합의는 그 시점 조건 판에 묶인다 ----

test('P6 Fable-NEW4 옛 조건에 대한 상대 수락은 정정 뒤 무효 — 기한에 합의 조건 확정으로 보지 않음', () => {
  const steps = [D('PLAN-005', 'conditional', 'masil_ceo', { conditions: '15% 감액' }), ACCEPT('PLAN-005')];
  const a = run(steps);
  assert.equal(a.plans['PLAN-005'].agreement.termsRev, 0);
  const s = run([...steps, FIX('PLAN-005', { requested_budget_krw: 50000000 }), T('2026-07-18')]);
  const p = s.plans['PLAN-005'];
  assert.equal(p.agreement.termsRev, 0);
  assert.equal(p.termsRev, 1);
  assert.equal(p.status, 'auto_confirmed');
  assert.equal(p.flags.unauthorized, true);
  assert.equal(p.flags.autoOriginal, true);
  assert.equal(p.confirmedWith, undefined);
  // 정정 없으면 합의 조건대로 확정
  const ok = run([...steps, T('2026-07-18')]);
  assert.equal(ok.plans['PLAN-005'].status, 'confirmed');
  assert.equal(ok.plans['PLAN-005'].confirmedWith, '15% 감액');
});

// ---- P7 집행 뒤 변경은 집행차단을 소급하지 않는다 ----

test('P7 Fable-NEW5 v-interview-NEW3 집행일 뒤 정정은 재승인 필요만, 집행차단·차단 기록 없음, 사후 재승인 경고', () => {
  const s = run([D('PLAN-014', 'approve', 'masil_ceo'), T('2026-07-25'), FIX('PLAN-014', { requested_budget_krw: 5414941 })]);
  const p = s.plans['PLAN-014'];
  assert.equal(p.amendedAt, '2026-07-25');
  assert.equal(p.flags.amended, true);
  assert.equal(p.flags.frozen, true);
  assert.equal(p.flags.blocked, false);
  assert.ok(!p.log.some((l) => l.kind === 'blocked'));
  const ws = warns(s, 'PLAN-014');
  assert.ok(!ws.some((w) => w.kind === 'blocked'));
  assert.ok(ws.some((w) => w.kind === 'amended' && /집행 뒤 조건 변경 — 사후 재승인·차액 보고/.test(w.text)), JSON.stringify(ws));
  assert.ok(task(s, 'reapproval:PLAN-014'));
  // 집행 전 정정은 그대로 차단
  const pre = run([D('PLAN-014', 'approve', 'masil_ceo'), FIX('PLAN-014', { requested_budget_krw: 5414941 }), T('2026-07-21')]);
  assert.equal(pre.plans['PLAN-014'].flags.blocked, true);
  assert.ok(pre.plans['PLAN-014'].log.some((l) => l.kind === 'blocked'));
  // 집행 전 정정으로 이미 차단된 건은 집행 뒤 또 정정해도 차단 유지
  const twice = run([D('PLAN-014', 'approve', 'masil_ceo'), T('2026-07-15'), FIX('PLAN-014', { requested_budget_krw: 5414941 }), T('2026-07-25'), FIX('PLAN-014', { requested_budget_krw: 5414942 })]);
  assert.equal(twice.plans['PLAN-014'].flags.blocked, true);
  assert.equal(twice.plans['PLAN-014'].amendedAt, '2026-07-15');
});

// ---- P8 업무일 이전 날짜로 정정·재상신 거부 ----

test('P8 GPT-N06 정정·재상신의 집행일이 업무일보다 이르면 422', () => {
  const s = run([]);
  const r = check(s, FIX('PLAN-001', { settlement_date: '2026-03-01' }));
  assert.equal(r.code, 422);
  assert.equal(r.message, '업무일 이전 날짜로는 바꿀 수 없어요(과거 실적 정정은 증빙과 함께 별도 처리)');
  assert.equal(check(s, RESUB([{ planId: 'PLAN-020', settlement_date: '2026-06-30' }])).code, 422);
  const t = run([T('2026-07-10')]);
  assert.equal(check(t, FIX('PLAN-008', { settlement_date: '2026-07-09' })).code, 422);
  assert.equal(check(t, FIX('PLAN-008', { settlement_date: '2026-07-10' })).ok, true);
  assert.equal(check(t, RESUB([{ planId: 'PLAN-020', settlement_date: '2026-07-09' }])).code, 422);
  assert.equal(check(t, RESUB([{ planId: 'PLAN-020', settlement_date: '2026-07-10' }])).ok, true);
  // 금액만 정정은 날짜 검사 없음
  assert.equal(check(t, FIX('PLAN-008', { requested_budget_krw: 8000000 })).ok, true);
});

// ---- P9 변경안 미승인 상태 자동확정 기록 ----

test('P9 GPT-N05 승인 뒤 정정했지만 재승인 없이 기한 경과 → 권한 미경유 자동확정 + 기한 기록·경고에 변경안 미승인', () => {
  const s = run([GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), FIX('PLAN-004', { requested_budget_krw: 11000000 }), T('2026-07-18')]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.status, 'auto_confirmed');
  assert.equal(p.flags.unauthorized, true);
  const dl = p.log.find((l) => l.kind === 'deadline');
  assert.equal(dl.result, 'auto_confirmed');
  assert.equal(dl.amendedUnapproved, true);
  assert.ok(warns(s, 'PLAN-004').some((w) => /변경안 미승인 상태로 자동확정/.test(w.text)), JSON.stringify(warns(s, 'PLAN-004')));
  // 정정 없이 승인대로면 확정, 기록 없음
  const ok = run([GAP('overdue', 'exclude'), D('PLAN-004', 'approve', 'masil_ceo'), T('2026-07-18')]);
  const q = ok.plans['PLAN-004'];
  assert.equal(q.status, 'confirmed');
  assert.ok(!q.log.find((l) => l.kind === 'deadline').amendedUnapproved);
  assert.ok(!warns(ok, 'PLAN-004').some((w) => /변경안 미승인/.test(w.text)));
});
