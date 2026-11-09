const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');

const baseline = buildBaseline(loadRaw());

function run(steps) {
  const events = [];
  let state = project(baseline, []);
  steps.forEach((step, i) => {
    const e = typeof step === 'function' ? step(state) : step;
    events.push({ requestKey: `c${i}`, bizDate: state.bizDate, seq: i + 1, ...e });
    state = project(baseline, events);
  });
  return state;
}
const to = (date) => ({ type: 'clock.advanced', actor: 'finance', payload: { to: date } });
const decide = (itemId, actor, decision, extra = {}) => (s) => ({
  type: 'decision.made', actor, payload: { itemId, decision, judgmentVersion: s.judgments[itemId].version, reason: '시험', ...extra },
});
const task = (taskId, action, evidence) => ({ type: 'task.updated', actor: 'contract_mgr', payload: { taskId, action, evidence } });

test('T10·T27 아무 결정 없이 7/18: 계약 자동갱신(권한 미경유), 7/17 기안 자동확정, 하회 구간 건은 통제위반', () => {
  const s = run([to('2026-07-18')]);
  assert.equal(s.contract.status, 'auto_renewed');
  assert.equal(s.contract.flags.unauthorized, true);
  for (const id of ['PLAN-001', 'PLAN-002', 'PLAN-003', 'PLAN-004', 'PLAN-005']) {
    assert.equal(s.plans[id].status, 'auto_confirmed', id);
    assert.equal(s.plans[id].flags.unauthorized, true, id);
  }
  for (const id of ['PLAN-001', 'PLAN-002', 'PLAN-003']) assert.equal(s.plans[id].flags.violation, true, id);
  assert.ok(!s.plans['PLAN-005'].flags.violation);
  assert.equal(s.plans['PLAN-006'].status, 'pending');
});

test('시계를 한 번에 9/1 로 진행한 결과 = 날짜를 나눠 진행한 결과', () => {
  const once = run([to('2026-09-01')]);
  const steps = run([to('2026-07-18'), to('2026-08-15'), to('2026-09-01')]);
  const pick = (s) => Object.fromEntries(Object.entries(s.plans).map(([id, p]) => [id, [p.status, Boolean(p.flags.violation), Boolean(p.flags.blocked)]]));
  assert.deepEqual(pick(once), pick(steps));
  assert.equal(once.contract.status, steps.contract.status);
  assert.equal(once.bizDate, '2026-09-01');
});

test('T12 조건부 승인 뒤 기한까지 합의 회신이 없으면 원안 자동확정', () => {
  const s = run([decide('PLAN-002', 'group_ceo', 'conditional', { conditions: '예산 30% 감액' }), to('2026-07-18')]);
  assert.equal(s.plans['PLAN-002'].status, 'auto_confirmed');
  assert.equal(s.plans['PLAN-002'].flags.autoOriginal, true);
});

test('조건부 승인 + 기한 전 상대 수락 → 변경 조건으로 확정', () => {
  const s = run([
    decide('PLAN-002', 'group_ceo', 'conditional', { conditions: '예산 30% 감액' }),
    { type: 'external.reply', actor: 'marketing', payload: { target: 'PLAN-002', reply: 'accept' } },
    to('2026-07-18'),
  ]);
  assert.equal(s.plans['PLAN-002'].status, 'confirmed');
});

test('T23 집행일이 확정기한보다 빠른 PLAN-021 이 집행일까지 미승인 → 집행차단', () => {
  const s = run([to('2026-07-21')]);
  assert.equal(s.plans['PLAN-021'].flags.blocked, true);
  assert.equal(s.plans['PLAN-021'].status, 'pending');
  const ok = run([decide('PLAN-021', 'group_ceo', 'approve'), to('2026-07-21')]);
  assert.ok(!ok.plans['PLAN-021'].flags.blocked);
});

test('해지 결정 → 7/16 통보 도달 → 해지확정', () => {
  const s = run([decide('CT-INF-001', 'group_ceo', 'terminate'), to('2026-07-16'), task('notice_terminate:CT-INF-001:1', 'delivered', '내용증명 수령 확인(모의)'), to('2026-07-18')]);
  assert.equal(s.contract.status, 'terminated');
  assert.equal(s.contract.notice.deliveredAt, '2026-07-16');
});

test('T24 조건변경 통보 도달 → 7/18 협상중 → 상대 거절 → 계약효력 미확인, 재결정 가능', () => {
  const s = run([
    decide('CT-INF-001', 'group_ceo', 'change', { terms: { fixedFeeKrw: 1800000000 }, conditions: '성과 피 정산 조건 확인 전제' }),
    to('2026-07-16'),
    task('notice_change:CT-INF-001:1', 'delivered', '제안서 수령 회신(모의)'),
    to('2026-07-18'),
  ]);
  assert.equal(s.contract.status, 'negotiating');
  const s2 = run([
    decide('CT-INF-001', 'group_ceo', 'change', { terms: { fixedFeeKrw: 1800000000 }, conditions: '성과 피 정산 조건 확인 전제' }),
    to('2026-07-16'),
    task('notice_change:CT-INF-001:1', 'delivered', '제안서 수령 회신(모의)'),
    to('2026-07-18'),
    { type: 'external.reply', actor: 'contract_mgr', payload: { target: 'CT-INF-001', reply: 'reject' } },
  ]);
  assert.equal(s2.contract.status, 'effect_unknown');
});

test('협상중인 채 만료(8/31)가 지나면 계약효력 미확인', () => {
  const s = run([
    decide('CT-INF-001', 'group_ceo', 'change', { terms: { fixedFeeKrw: 1800000000 }, conditions: '성과 피 조건 확인' }),
    task('notice_change:CT-INF-001:1', 'delivered', '수령 확인(모의)'),
    to('2026-09-01'),
  ]);
  assert.equal(s.contract.status, 'effect_unknown');
});

test('조건변경 합의 → 새 고정 피로 체결', () => {
  const s = run([
    decide('CT-INF-001', 'group_ceo', 'change', { terms: { fixedFeeKrw: 1800000000 }, conditions: '성과 피 조건 확인' }),
    task('notice_change:CT-INF-001:1', 'delivered', '수령 확인(모의)'),
    { type: 'external.reply', actor: 'contract_mgr', payload: { target: 'CT-INF-001', reply: 'accept' } },
  ]);
  assert.equal(s.contract.status, 'changed_agreed');
  assert.equal(s.contract.terms.fixedFeeKrw, 1800000000);
});

test('R8 혜인 기안 3건을 거절해도 계약은 그대로 7/18 자동갱신', () => {
  const s = run([
    decide('PLAN-001', 'group_ceo', 'reject'),
    decide('PLAN-002', 'group_ceo', 'reject'),
    decide('PLAN-003', 'group_ceo', 'reject'),
    to('2026-07-18'),
  ]);
  assert.equal(s.contract.status, 'auto_renewed');
  assert.equal(s.plans['PLAN-001'].status, 'rejected');
});

test('T6 자동갱신 + 지급 방식이 연 선지급으로 확인되면 PLAN-018·025 CEO', () => {
  const s = run([
    to('2026-07-18'),
    { type: 'gap.answered', actor: 'contract_mgr', payload: { gapId: 'feeSchedule', answer: '에이전시: 연간 고정 피 9/1 일시 선지급', value: 'annual_prepay' } },
  ]);
  assert.equal(s.judgments['PLAN-018'].base.level, 2);
  assert.equal(s.judgments['PLAN-025'].base.level, 2);
  assert.equal(s.route.windows.length, 2);
});
