// 4회차 검토(GPT D01·D03·D09·D12·D13, Fable #2·#3·#12·#14·#15·#17·#18·#25·#29·#39·#42·#45) — 계약·입력 검증(기준 B1~B7) 재현 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');

const B = buildBaseline(loadRaw());
const CT = 'CT-INF-001';
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const T = (to) => E('clock.advanced', { to });
const CHANGE = (fee) => D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: fee }, conditions: '성과 피 확인' });
const DELIVER = (s) => E('task.updated', { taskId: s.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
const REPLY = (reply, terms) => E('external.reply', { target: CT, reply, ...(terms ? { terms } : {}) }, 'contract_mgr');
const POLICY = (key, value) => E('policy.changed', { key, value, resolved: true }, 'group_ceo');
const OUT = (date, amountKrw, extra = {}) => E('finance.reforecast', { changes: [{ kind: 'outflow', date, amountKrw, label: '[모의] 유출', certainty: 'confirmed', ...extra }] });
const FEE = (value) => E('gap.answered', { gapId: 'feeSchedule', answer: `에이전시 확인: ${value}`, value }, 'contract_mgr');

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `c5-${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(`${e.type}: ${JSON.stringify(v)}`);
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const check = (s, step) => validateEvent(s, { requestKey: 'x', ...(typeof step === 'function' ? step(s) : step) });
const ct = (s) => s.judgments[CT];
const rules = (r) => r.reasons.map((x) => x.rule);

// ---- B1 전속계약 R4·R14 ----

test('G-D03 계약 한도 50억 결의 → 9/1 30억 확정 유출 → 연 선지급 확인 → 계약 그룹 CEO(R4), Masil 갱신 403', () => {
  const steps = [POLICY('contractLimit', 5000000000), OUT('2026-09-01', 3000000000), E('assumption.changed', { key: 'feeSchedule', value: 'annual_prepay', confirmed: true }, 'contract_mgr')];
  const s = run(steps);
  assert.equal(ct(s).base.level, 2);
  assert.ok(rules(ct(s).base).includes('R4'));
  const r = check(s, D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 별도 확인' }));
  assert.equal(r.code, 403);
  assert.equal(check(s, D(CT, 'renew', 'group_ceo', { conditions: '성과 피 별도 확인' })).ok, true);
  // 연 선지급 확인 전에도 R14 로 그룹 CEO(지급 방식 미확인)
  const before = run(steps.slice(0, 2));
  assert.equal(ct(before).base.level, 1);
  assert.equal(ct(before).effective.level, 2);
  assert.ok(ct(before).dependsOn.includes('feeSchedule'));
});

test('F#3 한도 30억 결의 + 지급 방식 미확인 → 계약 effective 2(R14 feeSchedule) / 연 선지급 확인 → base 2 R4 / 월할 확인 → Masil', () => {
  const s = run([POLICY('contractLimit', 3000000000)]);
  assert.equal(ct(s).base.level, 1);
  assert.equal(ct(s).effective.level, 2);
  assert.ok(ct(s).dependsOn.includes('feeSchedule'));
  assert.ok(!ct(s).dependsOn.includes('contractOutcome'));
  assert.ok(rules(ct(s).effective).includes('R14'));
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인' })).code, 403);
  assert.ok(s.tasks.find((t) => t.id === 'assumption_check:feeSchedule').items.includes(CT));

  const annual = run([POLICY('contractLimit', 3000000000), FEE('annual_prepay')]);
  assert.equal(ct(annual).base.level, 2);
  assert.ok(rules(ct(annual).base).includes('R4'));
  assert.ok(ct(annual).base.reasons.find((x) => x.rule === 'R4').text.includes('2026-09-01'));

  const monthly = run([POLICY('contractLimit', 3000000000), FEE('monthly_after')]);
  assert.equal(ct(monthly).effective.level, 1);
  assert.equal(check(monthly, D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인' })).ok, true);
  // 계약과 무관한 확정 유출이 9/25~9/30 구간을 만들면 월할 9/30 고정 피도 구간 안 → 그룹 CEO
  const late = run([POLICY('contractLimit', 3000000000), FEE('monthly_after'), OUT('2026-09-25', 3500000000)]);
  assert.equal(ct(late).base.level, 2);
  assert.ok(ct(late).base.reasons.find((x) => x.rule === 'R4').text.includes('2026-09-30'));
});

test('B1 기본 상태의 계약 판정은 그대로(R3 그룹 CEO, 가정 의존 없음), 해지 확정 뒤에는 갱신 가정을 보지 않음', () => {
  const s = project(B, []);
  assert.equal(ct(s).base.level, 2);
  assert.deepEqual(rules(ct(s).base), ['R3']);
  assert.deepEqual(ct(s).dependsOn, []);
  const t = run([POLICY('contractLimit', 3000000000), D(CT, 'terminate'), DELIVER]);
  assert.equal(t.contract.status, 'terminated');
  assert.deepEqual(ct(t).dependsOn, []);
  assert.deepEqual(rules(ct(t).base), ['R3']);
});

// ---- B2 계약 고착 해소 ----

const brokeOff = [CHANGE(1800000000), DELIVER, T('2026-07-20'), REPLY('counter', { fixedFeeKrw: 2500000000 })];

test('F#2 결렬 → 7/20 조건변경 25억 → 기한 뒤 도달 → 협상중(lateNotice) → 수락 → changed_agreed 25억', () => {
  const s0 = run(brokeOff);
  assert.equal(s0.contract.status, 'effect_unknown');
  const s = run([...brokeOff, CHANGE(2500000000), DELIVER]);
  assert.equal(s.contract.status, 'negotiating');
  assert.equal(s.contract.flags.lateNotice, true);
  assert.ok(s.contract.log.some((l) => l.kind === 'late_notice'));
  const a = run([...brokeOff, CHANGE(2500000000), DELIVER, REPLY('accept')]);
  assert.equal(a.contract.status, 'changed_agreed');
  assert.equal(a.contract.terms.fixedFeeKrw, 2500000000);
});

test('F#2 결렬 → 해지 결정 → 기한 뒤 도달 → 효력 미확인(결재 대기·원문 확인 작업·경고 복귀) → 다시 결정 가능', () => {
  const s = run([...brokeOff, D(CT, 'terminate'), DELIVER]);
  assert.equal(s.contract.status, 'effect_unknown');
  assert.equal(s.contract.flags.lateNotice, true);
  assert.ok(s.contract.log.some((l) => l.kind === 'late_notice'));
  assert.ok(s.tasks.some((t) => t.id === `contract_review:${CT}`));
  assert.ok(s.warnings.some((w) => w.kind === 'effect_unknown'));
  assert.equal(check(s, D(CT, 'renew', 'group_ceo', { conditions: '성과 피 확인' })).ok, true);
});

test('F#2 효력 미확인에서 역제안 25억으로 갱신 체결(terms) → 9/30 고정 피 유출 25억 기준(208,333,333원)', () => {
  const s = run([...brokeOff, D(CT, 'renew', 'group_ceo', { conditions: '성과 피 확인', terms: { fixedFeeKrw: 2500000000 } })]);
  assert.equal(s.contract.status, 'renewed');
  assert.equal(s.contract.terms.fixedFeeKrw, 2500000000);
  const d = s.route.cash.days.find((x) => x.date === '2026-09-30');
  assert.ok(d.items.some((i) => i.source === 'contract' && i.amount === -208333333));
  assert.equal(check(run(brokeOff), D(CT, 'renew', 'group_ceo', { conditions: 'x', terms: { fixedFeeKrw: -1 } })).code, 422);
});

// K2(rulings4, GPT N02): 갱신 체결 금액은 현재 조건 또는 지금 유효한 역제안만 — 역제안을 먼저 받은 시나리오로 권한 판단을 본다
test('F#2 역제안 금액으로 갱신 체결: 판정 기준보다 높으면 그룹 CEO 만(Masil 403), 낮으면 판정 권한으로 가능 — 역제안 없는 금액은 422', () => {
  const s = run([POLICY('contractLimit', 3000000000), FEE('monthly_after')]);
  assert.equal(ct(s).effective.level, 1);
  const counter = (fee) => run([POLICY('contractLimit', 3000000000), FEE('monthly_after'), CHANGE(1800000000), DELIVER, REPLY('counter', { fixedFeeKrw: fee })]);
  assert.equal(check(counter(3500000000), D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 3500000000 } })).code, 403);
  assert.equal(check(counter(2500000000), D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 2500000000 } })).ok, true);
  for (const fee of [3500000000, 2500000000]) {
    const r = check(s, D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: fee } }));
    assert.equal(r.code, 422, String(fee));
    assert.match(r.message, /상대 합의 없는 금액 변경은 조건변경 제안/);
  }
});

test('F#2 통보 대기인 채 만료(8/31)가 지나면 효력 미확인(기록 남김)', () => {
  const s = run([...brokeOff, CHANGE(2500000000), T('2026-09-01')]);
  assert.equal(s.contract.status, 'effect_unknown');
  assert.ok(s.contract.log.some((l) => l.kind === 'expired_notice_pending'));
  assert.equal(check(s, D(CT, 'renew', 'group_ceo', { conditions: '성과 피 확인' })).ok, true);
});

// ---- B3 통보 작업 처리 종류 ----

test('F#12 통보 작업은 sent·delivered·cancel 만, 그 밖 작업은 done·cancel 만(422)', () => {
  const s = run([D(CT, 'terminate')]);
  const id = s.contract.notice.taskId;
  assert.equal(check(s, E('task.updated', { taskId: id, action: 'done' }, 'contract_mgr')).code, 422);
  assert.equal(check(s, E('task.updated', { taskId: id, action: 'sent' }, 'contract_mgr')).ok, true);
  assert.equal(check(s, E('task.updated', { taskId: 'schedule_check:PLAN-021', action: 'delivered', evidence: 'x' }, 'marketing')).code, 422);
  assert.equal(check(s, E('task.updated', { taskId: 'schedule_check:PLAN-021', action: 'sent' }, 'marketing')).code, 422);
  assert.equal(check(s, E('task.updated', { taskId: 'schedule_check:PLAN-021', action: 'done' }, 'marketing')).ok, true);
});

// ---- B4 담당 검사 ----

test('G-D12 F#39 F#18 결재 외 사건도 담당만: 작업·공백 회신·가정 확정·재전망·정정·외부 회신', () => {
  const s = run([CHANGE(1800000000)]);
  const notice = s.contract.notice.taskId;
  // GPT 재현: CEO 조건변경 제안 뒤 마케팅팀이 계약 담당 통보 '도달'
  const r = check(s, E('task.updated', { taskId: notice, action: 'delivered', evidence: '모의' }, 'marketing'));
  assert.equal(r.code, 403);
  assert.ok(r.message.includes('계약 담당'));
  assert.equal(check(s, E('task.updated', { taskId: 'schedule_check:PLAN-021', action: 'done' }, 'finance')).code, 403);
  // 공백 회신은 그 공백 담당만
  assert.equal(check(s, E('gap.answered', { gapId: 'feeSchedule', answer: '월할', value: 'monthly_after' }, 'marketing')).code, 403);
  assert.equal(check(s, E('gap.answered', { gapId: 'feeSchedule', answer: '월할', value: 'monthly_after' }, 'contract_mgr')).ok, true);
  assert.equal(check(s, E('gap.answered', { gapId: 'overdue', answer: '제외', value: 'exclude' }, 'contract_mgr')).code, 403);
  // 가정 확정은 담당만, 가정(미확정)은 누구나
  assert.equal(check(s, E('assumption.changed', { key: 'feeSchedule', value: 'monthly_after', confirmed: true }, 'finance')).code, 403);
  assert.equal(check(s, E('assumption.changed', { key: 'feeSchedule', value: 'monthly_after', confirmed: true }, 'contract_mgr')).ok, true);
  assert.equal(check(s, E('assumption.changed', { key: 'overdue', value: 'all_at_start', confirmed: false }, 'marketing')).ok, true);
  // 재전망은 재무팀만, 기안 정정은 마케팅팀만
  assert.equal(check(s, E('finance.reforecast', { changes: [{ kind: 'inflow', date: '2026-07-20', amountKrw: 1500000000, source: 'operating', certainty: 'confirmed' }] }, 'marketing')).code, 403);
  assert.equal(check(s, E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28' }, 'finance')).code, 403);
  // 외부 회신: 계약은 계약 담당, 기안은 마케팅팀
  const n = run([CHANGE(1800000000), DELIVER]);
  assert.equal(check(n, E('external.reply', { target: CT, reply: 'accept' }, 'marketing')).code, 403);
  assert.equal(check(n, REPLY('accept')).ok, true);
  const c = run([D('PLAN-002', 'conditional', 'group_ceo', { conditions: '30% 감액' })]);
  assert.equal(check(c, E('external.reply', { target: 'PLAN-002', reply: 'accept' }, 'contract_mgr')).code, 403);
  assert.equal(check(c, E('external.reply', { target: 'PLAN-002', reply: 'accept' }, 'marketing')).ok, true);
});

// ---- B5 재전망 검증 ----

const RF = (change) => E('finance.reforecast', { changes: [change] });

test('G-D01 재전망 항목마다 확실성 필수(결제조건 변경 포함) — 없으면 422, 미확정 유리 결제조건은 하회 구간을 지우지 못함', () => {
  const s = project(B, []);
  const r = check(s, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45 }));
  assert.equal(r.code, 422);
  assert.ok(r.message.includes('확실성'));
  assert.equal(check(s, RF({ kind: 'outflow', date: '2026-07-24', amountKrw: 100000000 })).code, 422);
  assert.equal(check(s, RF({ kind: 'ar_shift', arIds: ['MAR-0004'], toDate: '2026-10-15' })).code, 422);
  assert.equal(check(s, RF({ kind: 'outflow', date: '2026-07-24', amountKrw: 100000000, certainty: 'maybe' })).code, 422);
  const u = run([RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45, certainty: 'unconfirmed' })]);
  assert.deepEqual(u.route.windows.map((w) => `${w.start}~${w.end}`), ['2026-07-21~2026-08-21']);
});

test('F#18 재전망 출처는 finance·operating·group_support 만', () => {
  const s = project(B, []);
  assert.equal(check(s, RF({ kind: 'inflow', date: '2026-07-20', amountKrw: 100000000, source: 'whatever', certainty: 'confirmed' })).code, 422);
  assert.equal(check(s, RF({ kind: 'inflow', date: '2026-07-20', amountKrw: 100000000, source: 'operating', certainty: 'confirmed' })).ok, true);
});

test('F#17 유출·유입 날짜는 전망 기간 7/1~9/30 안만(ar_shift 연기는 기간 밖 허용)', () => {
  const s = project(B, []);
  for (const date of ['2026-06-15', '2026-10-05', '2026-11-15']) {
    const r = check(s, RF({ kind: 'outflow', date, amountKrw: 5000000000, certainty: 'confirmed' }));
    assert.equal(r.code, 422, date);
    assert.ok(r.message.includes('전망 기간'));
  }
  assert.equal(check(s, RF({ kind: 'inflow', date: '2026-10-05', amountKrw: 100000000, source: 'operating', certainty: 'confirmed' })).code, 422);
  assert.equal(check(s, RF({ kind: 'outflow', date: '2026-09-30', amountKrw: 100000000, certainty: 'confirmed' })).ok, true);
  assert.equal(check(s, RF({ kind: 'ar_shift', arIds: ['MAR-0004'], toDate: '2026-10-15', certainty: 'confirmed' })).ok, true);
});

test('F#17 결제조건 변경은 그 채널에 현재 fromDays 조건 채권이 있어야(없으면 422 + 현재 일수 안내), 같은 사건 안 순차 변경은 허용', () => {
  const s = project(B, []);
  for (const [from, to] of [[5, 500], [45, 120]]) {
    const r = check(s, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: from, toDays: to, certainty: 'confirmed' }));
    assert.equal(r.code, 422, `${from}→${to}`);
    assert.ok(r.message.includes(`현재 ${from}일 조건인 채권이 없어요`), r.message);
    assert.ok(r.message.includes('90일 3건'), r.message);
  }
  assert.equal(check(s, E('finance.reforecast', { changes: [
    { kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45, certainty: 'confirmed' },
    { kind: 'terms_change', channelId: 'CH-03', fromDays: 45, toDays: 90, certainty: 'confirmed' },
  ] })).ok, true);
  // 확정 반영 뒤에는 바뀐 일수 기준
  const t = run([RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, certainty: 'confirmed' })]);
  assert.equal(check(t, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45, certainty: 'confirmed' })).code, 422);
  assert.equal(check(t, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 120, toDays: 90, certainty: 'confirmed' })).ok, true);
});

test('F#18 재전망 반영 작업은 출처와 무관하게 확정 반영된 항목마다(영업 회수 확정 유입도 재무 재검토)', () => {
  const s = run([RF({ kind: 'inflow', date: '2026-07-20', amountKrw: 150000000, source: 'operating', certainty: 'confirmed', label: '[모의] 영업 회수' })]);
  assert.ok(s.tasks.some((t) => t.id === 'reforecast_report:1' && t.owner === 'finance'));
  // 거부(R13)·시나리오(미확정)는 확정 반영이 아니라 작업 없음
  const g = run([RF({ kind: 'inflow', date: '2026-07-20', amountKrw: 150000000, source: 'group_support', certainty: 'confirmed' })]);
  assert.ok(!g.tasks.some((t) => t.kind === 'reforecast_report'));
  const u = run([RF({ kind: 'outflow', date: '2026-07-20', amountKrw: 150000000, certainty: 'unconfirmed' })]);
  assert.ok(!u.tasks.some((t) => t.kind === 'reforecast_report'));
});

// ---- B6 값 범위 ----

test('G-D13 F#25 F#14 원 단위 금액은 안전 정수·1조원 이하만(1e308·비안전 정수·1조 초과 422)', () => {
  const s = project(B, []);
  const bad = [1e308, 9007199254740993, 1000000000001, 0, -5, 1.5];
  for (const v of bad) {
    assert.equal(check(s, E('plan.corrected', { planId: 'PLAN-005', requested_budget_krw: v }, 'marketing')).code, 422, `plan ${v}`);
    assert.equal(check(s, RF({ kind: 'outflow', date: '2026-07-24', amountKrw: v, certainty: 'confirmed' })).code, 422, `outflow ${v}`);
    assert.equal(check(s, E('policy.changed', { key: 'contractLimit', value: v, resolved: true }, 'group_ceo')).code, 422, `policy ${v}`);
    assert.equal(check(s, CHANGE(v)).code, 422, `change ${v}`);
    assert.equal(check(s, E('bundle.resubmitted', { items: [{ planId: 'PLAN-020', requested_budget_krw: v }] }, 'marketing')).code, 422, `resubmit ${v}`);
  }
  const big = check(s, E('plan.corrected', { planId: 'PLAN-005', requested_budget_krw: 1e13 }, 'marketing'));
  assert.ok(big.message.includes('1조'), big.message);
  assert.equal(check(s, E('plan.corrected', { planId: 'PLAN-005', requested_budget_krw: 1000000000000 }, 'marketing')).ok, true);
  // 역제안 고정 피도 같은 범위
  const n = run([CHANGE(1800000000), DELIVER]);
  assert.equal(check(n, REPLY('counter', { fixedFeeKrw: 1e308 })).code, 422);
  assert.equal(check(n, REPLY('counter', { fixedFeeKrw: 2500000000 })).ok, true);
});

test('F#25 추가 비용(extraCostKrw)은 정수 |x| ≤ 1조원', () => {
  const s = project(B, []);
  for (const v of [1e13, -1e13, 1.5, 9007199254740993]) {
    assert.equal(check(s, E('performance.corrected', { campaignId: 'CMP-0001', extraCostKrw: v }, 'marketing')).code, 422, String(v));
  }
  assert.equal(check(s, E('performance.corrected', { campaignId: 'CMP-0001', extraCostKrw: -1000000000 }, 'marketing')).ok, true);
});

test('F#15 F#25 결제조건 일수는 1~730(1e15 는 재생 예외 대신 422), 재상신 중복 planId 422(CORE-1 확인)', () => {
  const s = project(B, []);
  for (const v of [1e15, 731, 0, 100000]) {
    assert.equal(check(s, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: v, certainty: 'confirmed' })).code, 422, String(v));
  }
  assert.equal(check(s, RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 730, certainty: 'confirmed' })).ok, true);
  assert.equal(check(s, E('bundle.resubmitted', { items: [{ planId: 'PLAN-012', requested_budget_krw: 5000000 }, { planId: 'PLAN-012', requested_budget_krw: 4000000 }] }, 'marketing')).code, 422);
});

test('G-D09 배송비 변화율은 같은 국가 누적이 -100% 미만이면 422(음수 배송비 불가), 단일 범위 ±300% 유지', () => {
  const COST = (pct) => E('cost.changed', { country: '미국', shippingPctDelta: pct }, 'finance');
  const s = project(B, []);
  assert.equal(check(s, COST(-300)).code, 422); // GPT 재현
  assert.equal(check(s, COST(-101)).code, 422);
  assert.equal(check(s, COST(-100)).ok, true);
  assert.equal(check(s, COST(301)).code, 422);
  const once = run([COST(-60)]);
  assert.equal(check(once, COST(-60)).code, 422);
  assert.equal(check(once, COST(-40)).ok, true);
  assert.equal(check(once, E('cost.changed', { country: '일본', shippingPctDelta: -60 }, 'finance')).ok, true);
});

test('B6 정보 회신은 300자 안의 한 줄(넘거나 줄바꿈이면 422)', () => {
  const s = project(B, []);
  const G = (answer) => E('gap.answered', { gapId: 'perfFee', answer }, 'contract_mgr');
  assert.equal(check(s, G('가'.repeat(301))).code, 422);
  assert.equal(check(s, G('상한 2억원\n추가 지시')).code, 422);
  assert.equal(check(s, G('가'.repeat(300))).ok, true);
});

// ---- B7 기타 입력 일관성 ----

test('F#42 기안 외부 회신은 조건부 승인 건에만(결재대기 건은 422)', () => {
  const s = project(B, []);
  const r = check(s, E('external.reply', { target: 'PLAN-001', reply: 'accept' }, 'marketing'));
  assert.equal(r.code, 422);
  const c = run([D('PLAN-002', 'conditional', 'group_ceo', { conditions: '30% 감액' })]);
  assert.equal(check(c, E('external.reply', { target: 'PLAN-002', reply: 'accept' }, 'marketing')).ok, true);
});

test('F#45 기안 정정은 집행일·요청액(+메모)만 — 확정기한 등 다른 키가 있으면 422', () => {
  const s = project(B, []);
  const r = check(s, E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28', contract_deadline: '2026-07-31' }, 'marketing'));
  assert.equal(r.code, 422);
  assert.ok(r.message.includes('집행일·요청액'));
  assert.equal(check(s, E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28', note: '일정 조율' }, 'marketing')).ok, true);
});

test('F#29 변경 사례 LC-0001 90→120일(확정) → 하회 7/21~9/21, 새로 상향 7건, 판정 버전 바뀐 기안 11건', () => {
  const s0 = project(B, []);
  const s = run([RF({ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, certainty: 'confirmed', label: 'LC-0001 결제조건 90→120일' })]);
  assert.deepEqual(s.route.windows.map((w) => `${w.start}~${w.end}`), ['2026-07-21~2026-09-21']);
  const up = Object.keys(s.judgments).filter((id) => s.judgments[id].effective.level > s0.judgments[id].effective.level);
  assert.deepEqual(up, ['PLAN-005', 'PLAN-006', 'PLAN-011', 'PLAN-012', 'PLAN-013', 'PLAN-019', 'PLAN-020']);
  const changed = Object.keys(s.judgments).filter((id) => s.judgments[id].version !== s0.judgments[id].version);
  assert.equal(changed.length, 11);
  assert.ok(!changed.includes(CT));
});
