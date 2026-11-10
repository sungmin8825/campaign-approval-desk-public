const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');

const baseline = buildBaseline(loadRaw());

// 사건 목록을 차례로 만들며, 결정에는 그 시점의 판정 버전을 넣는다.
function run(steps) {
  const events = [];
  let state = project(baseline, []);
  steps.forEach((step, i) => {
    const e = typeof step === 'function' ? step(state) : step;
    events.push({ requestKey: `j${i}`, bizDate: state.bizDate, seq: i + 1, ...e });
    state = project(baseline, events);
  });
  return state;
}
const decide = (itemId, actor, decision = 'approve') => (s) => ({
  type: 'decision.made', actor, payload: { itemId, decision, judgmentVersion: s.judgments[itemId].version, reason: '시험' },
});

test('T7 가정 변경 → 지문이 바뀐 건(PLAN-004·024)만 새 버전, 나머지는 유지', () => {
  const s = run([{ type: 'assumption.changed', actor: 'finance', payload: { key: 'overdue', value: 'ap_only_at_start' } }]);
  const changed = Object.entries(s.judgments).filter(([, j]) => j.version > 1).map(([id]) => id).sort();
  assert.deepEqual(changed, ['PLAN-004', 'PLAN-024']);
  assert.equal(s.judgments['PLAN-004'].previous.base.level, 1);
  assert.equal(s.judgments['PLAN-004'].base.level, 2);
  assert.equal(s.plans['PLAN-004'].flags.stale, true);
});

test('T8 Masil 대표 승인 뒤 가정이 바뀌어 권한이 올라가면 권한상향필요·집행동결', () => {
  const s = run([
    { type: 'gap.answered', actor: 'finance', payload: { gapId: 'overdue', answer: '연체분은 재협의 중이라 제외', value: 'exclude' } },
    decide('PLAN-004', 'masil_ceo'),
    { type: 'assumption.changed', actor: 'finance', payload: { key: 'overdue', value: 'ap_only_at_start', confirmed: true } },
  ]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.status, 'approved');
  assert.equal(p.flags.elevate, true);
  assert.equal(p.flags.frozen, true);
  assert.equal(s.judgments['PLAN-004'].effective.level, 2);
});

test('상향된 건을 CEO 가 다시 승인하면 동결 해제', () => {
  const s = run([
    { type: 'gap.answered', actor: 'finance', payload: { gapId: 'overdue', answer: '제외', value: 'exclude' } },
    decide('PLAN-004', 'masil_ceo'),
    { type: 'assumption.changed', actor: 'finance', payload: { key: 'overdue', value: 'ap_only_at_start', confirmed: true } },
    decide('PLAN-004', 'group_ceo'),
  ]);
  assert.equal(s.plans['PLAN-004'].flags.elevate, false);
  assert.equal(s.plans['PLAN-004'].flags.frozen, false);
});

test('T26 승인된 기안의 집행일을 하회 구간 안으로 정정 → 상향', () => {
  const s = run([
    decide('PLAN-005', 'masil_ceo'),
    { type: 'plan.corrected', actor: 'marketing', payload: { planId: 'PLAN-005', settlement_date: '2026-07-28', note: '에이전시 일정 조율' } },
  ]);
  assert.equal(s.judgments['PLAN-005'].effective.level, 2);
  // 4회차(A1·A2): 정정으로 조건이 바뀌면 옛 승인은 새 조건의 승인이 아니다 → '변경 재승인 필요'(그룹 CEO)·집행동결
  assert.equal(s.plans['PLAN-005'].flags.amended, true);
  assert.equal(s.plans['PLAN-005'].flags.frozen, true);
  assert.equal(s.tasks.find((t) => t.id === 'reapproval:PLAN-005').owner, 'group_ceo');
});

test('결재대기 건이 낡으면 표시되고, 결정하면 낡음이 풀림', () => {
  const s1 = run([{ type: 'plan.corrected', actor: 'marketing', payload: { planId: 'PLAN-006', settlement_date: '2026-08-05' } }]);
  assert.equal(s1.plans['PLAN-006'].flags.stale, true);
  assert.equal(s1.judgments['PLAN-006'].effective.level, 2);
  const s2 = run([
    { type: 'plan.corrected', actor: 'marketing', payload: { planId: 'PLAN-006', settlement_date: '2026-08-05' } },
    decide('PLAN-006', 'group_ceo', 'hold'),
  ]);
  assert.equal(s2.plans['PLAN-006'].flags.stale, false);
});
