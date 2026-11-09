const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');

const baseline = buildBaseline(loadRaw());

function run(steps) {
  const events = [];
  let state = project(baseline, []);
  steps.forEach((step, i) => {
    const e = typeof step === 'function' ? step(state) : step;
    events.push({ requestKey: `k${i}`, bizDate: state.bizDate, seq: i + 1, ...e });
    state = project(baseline, events);
  });
  return state;
}
const decide = (itemId, actor, decision, extra = {}) => (s) => ({
  type: 'decision.made', actor, payload: { itemId, decision, judgmentVersion: s.judgments[itemId].version, reason: '시험', ...extra },
});
const byId = (s, id) => s.tasks.find((t) => t.id === id);

test('초기 상태: 집행일이 확정기한보다 빠른 12건에 일정 확인 작업', () => {
  const s = project(baseline, []);
  const sc = s.tasks.filter((t) => t.kind === 'schedule_check');
  assert.equal(sc.length, 12);
  assert.ok(sc.every((t) => t.owner === 'marketing'));
  assert.equal(byId(s, 'schedule_check:PLAN-021').due, '2026-07-21');
});

test('가정 의존 판정 → 가정별 확인 요청(담당 재무팀, 대상 PLAN-004·024)', () => {
  const s = project(baseline, []);
  const t = byId(s, 'assumption_check:overdue');
  assert.equal(t.owner, 'finance');
  assert.deepEqual(t.items, ['PLAN-004', 'PLAN-024']);
});

test('해지 결정 → 계약 담당 해지 통보 작업(기한 7/17), 도달 처리 가능', () => {
  const s = run([decide('CT-INF-001', 'group_ceo', 'terminate')]);
  const t = byId(s, 'notice_terminate:CT-INF-001:1');
  assert.equal(t.owner, 'contract_mgr');
  assert.equal(t.due, '2026-07-17');
  const v = validateEvent(s, { type: 'task.updated', actor: 'contract_mgr', payload: { taskId: t.id, action: 'delivered', evidence: '수령 확인(모의)' } });
  assert.equal(v.ok, true);
});

test('T13 성과 피 정산 조건 미확인 상태 갱신 승인 → 조건 없으면 422, 조건 있으면 통과', () => {
  const s = project(baseline, []);
  const v = s.judgments['CT-INF-001'].version;
  const without = validateEvent(s, { type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'CT-INF-001', decision: 'renew', judgmentVersion: v, reason: '갱신' } });
  assert.equal(without.code, 422);
  const withCond = validateEvent(s, { type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'CT-INF-001', decision: 'renew', judgmentVersion: v, reason: '갱신', conditions: '성과 피는 GMV 연동 상한 명시 후 서명' } });
  assert.equal(withCond.ok, true);
});

test('T14 CEO 거절 → 예산 재배분 작업', () => {
  const s = run([decide('PLAN-001', 'group_ceo', 'reject')]);
  assert.equal(byId(s, 'reallocation:PLAN-001').owner, 'marketing');
});

test('Masil 대표 승인 → 그룹 보고 작업', () => {
  const s = run([
    { type: 'gap.answered', actor: 'finance', payload: { gapId: 'overdue', answer: '제외', value: 'exclude' } },
    decide('PLAN-004', 'masil_ceo', 'approve'),
  ]);
  assert.equal(byId(s, 'group_report:PLAN-004').owner, 'masil_ceo');
});

test('통제위반 자동확정 → 재무 지급 검토·그룹 위반 보고 작업', () => {
  const s = run([{ type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-18' } }]);
  assert.equal(byId(s, 'violation_finance:PLAN-001').owner, 'finance');
  assert.equal(byId(s, 'violation_report:PLAN-001').owner, 'group_ceo');
  assert.ok(byId(s, 'unauthorized_report:CT-INF-001'));
});

test('기한이 지난 열린 작업은 지연, 처리하면 완료', () => {
  const s = run([{ type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-22' } }]);
  assert.equal(byId(s, 'schedule_check:PLAN-021').status, 'overdue');
  const s2 = run([{ type: 'task.updated', actor: 'marketing', payload: { taskId: 'schedule_check:PLAN-021', action: 'done', evidence: '에이전시 일정 회신(모의)' } }]);
  assert.equal(byId(s2, 'schedule_check:PLAN-021').status, 'done');
});

test('정보 공백 목록: 초기 9개, 회신하면 answered', () => {
  const s = project(baseline, []);
  assert.equal(s.gaps.length, 9);
  assert.ok(s.gaps.every((g) => g.status === 'open'));
  const s2 = run([{ type: 'gap.answered', actor: 'contract_mgr', payload: { gapId: 'perfFee', answer: 'GMV 의 3%, 상한 연 2억(모의 회신)' } }]);
  assert.equal(s2.gaps.find((g) => g.id === 'perfFee').status, 'answered');
});

test('경고: 조건부 승인 건은 확정기한 D-2 부터 경고', () => {
  const s = run([
    decide('PLAN-002', 'group_ceo', 'conditional', { conditions: '30% 감액' }),
    { type: 'clock.advanced', actor: 'finance', payload: { to: '2026-07-15' } },
  ]);
  assert.ok(s.warnings.some((w) => w.itemId === 'PLAN-002' && w.kind === 'conditional_deadline'));
});
