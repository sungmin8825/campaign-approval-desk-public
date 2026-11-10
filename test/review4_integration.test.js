// 4회차 갈래 병합 뒤 연결 확인 — 엔진의 새 필드가 화면 데이터·AI 사실에 그대로 이어지는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { view } = require('../src/web/view');
const { buildFacts } = require('../src/ai/memo');

const B = buildBaseline(loadRaw());
const E = (type, payload, actor) => ({ type, payload, actor });
const decide = (id, actor, decision = 'approve') => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '연결 확인' }, actor);

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `r${events.length}`, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(JSON.stringify(v));
    events.push(e);
    s = project(B, events);
  }
  return s;
}

test('병합: 그룹 CEO 보류로 동결된 확정 건은 권한이 내려와도 화면에서 결재 가능(decidable)', () => {
  const s = run([
    E('gap.answered', { gapId: 'overdue', answer: '연체분 제외 확인', value: 'exclude' }, 'finance'),
    decide('PLAN-004', 'masil_ceo'),
    E('clock.advanced', { to: '2026-07-18' }, 'finance'),
    E('assumption.changed', { key: 'overdue', value: 'ap_only_at_start', confirmed: true }, 'finance'),
    decide('PLAN-004', 'group_ceo', 'hold'),
    E('assumption.changed', { key: 'overdue', value: 'exclude', confirmed: true }, 'finance'),
  ]);
  const p = s.plans['PLAN-004'];
  assert.equal(p.status, 'confirmed');
  assert.equal(p.flags.heldFrozen, true);
  assert.ok(!p.flags.elevate);
  const v = view(s).plans.find((x) => x.id === 'PLAN-004');
  assert.equal(v.decidable, true);
  assert.equal(validateEvent(s, decide('PLAN-004', 'group_ceo')(s)).ok, true);
});

test('병합: 쪼갠 묶음의 AI 메모 사실 "묶음 총액"은 엔진 통제 총액(원안 계보)과 같다', () => {
  const s = run([E('bundle.resubmitted', { items: [{ planId: 'PLAN-020', requested_budget_krw: 4500000 }] }, 'marketing')]);
  const id = s.plans['PLAN-020'].bundleId;
  assert.notEqual(id, 'BND-원안');
  const f = buildFacts(s, 'PLAN-020').find((x) => x.key === 'bundleTotal');
  assert.equal(f.value, s.route.bundleControl[id]);
  assert.ok(f.value > 100000000, `통제 총액 ${f.value}`);
});

test('병합: 화면 데이터에 승인 조건 판(termsRev)·확정 원안(committed)·재심 하한(reviewFloor)이 있다', () => {
  const s = run([
    decide('PLAN-005', 'masil_ceo'),
    E('clock.advanced', { to: '2026-07-18' }, 'finance'),
    E('plan.corrected', { planId: 'PLAN-005', requested_budget_krw: 9500000 }, 'marketing'),
  ]);
  const v = view(s).plans.find((x) => x.id === 'PLAN-005');
  assert.equal(v.termsRev, 1);
  assert.equal(v.committed.termsRev, 0);
  assert.equal(v.flags.amended, true);
  assert.ok('reviewFloor' in v);
});

test('2차 병합: 화면 데이터에 보류 최고 권한(heldLevel)·닫힌 시나리오(closedScenarios)·계약 체결 권한(concludedLevel)', () => {
  const s = run([
    E('gap.answered', { gapId: 'overdue', answer: '연체분 제외 확인', value: 'exclude' }, 'finance'),
    decide('PLAN-004', 'masil_ceo'),
    E('clock.advanced', { to: '2026-07-18' }, 'finance'),
    E('assumption.changed', { key: 'overdue', value: 'ap_only_at_start', confirmed: true }, 'finance'),
    decide('PLAN-004', 'group_ceo', 'hold'),
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-09-09', amountKrw: 2000000000, certainty: 'unconfirmed', label: '예상 유출' }] }, 'finance'),
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-09-09', amountKrw: 2000000000, certainty: 'confirmed', label: '확정 유출' }] }, 'finance'),
  ]);
  const v = view(s);
  assert.equal(v.plans.find((x) => x.id === 'PLAN-004').heldLevel, 2);
  assert.equal(v.cash.closedScenarios.length, 1);
  assert.ok('concludedLevel' in v.contract);
});
