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

test('3차 병합: 보류권자가 판정 권한보다 높으면 변경 재승인 작업 담당·제목도 보류권자 기준', () => {
  const s = run([
    decide('PLAN-005', 'masil_ceo'),
    E('clock.advanced', { to: '2026-07-18' }, 'finance'),
    E('plan.corrected', { planId: 'PLAN-005', requested_budget_krw: 9500000 }, 'marketing'),
    decide('PLAN-005', 'group_ceo', 'hold'),
  ]);
  const t = s.tasks.find((x) => x.id === 'reapproval:PLAN-005');
  assert.ok(t, '재승인 작업');
  assert.equal(t.owner, 'group_ceo');
  assert.match(t.title, /그룹 CEO/);
});

test('3차 병합: AI 해석을 미확정으로 낮추면 해소 대상(resolves)도 지운다', async () => {
  const { parseEventText } = require('../src/ai/parse');
  const s0 = run([E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-09-09', amountKrw: 2000000000, certainty: 'unconfirmed', label: '예상 유출' }] }, 'finance')]);
  const llm = async () => ({ ok: true, model: 'fake', text: JSON.stringify({ type: 'finance.reforecast', actor: 'finance', payload_json: JSON.stringify({ changes: [{ kind: 'outflow', date: '2026-09-09', amountKrw: 2000000000, certainty: 'confirmed', label: '확정', resolves: [1] }] }), explanation: '추정', uncertain: true, missing: [] }) });
  const r = await parseEventText('9/9 유출이 확정된 것 같다', s0, { llm });
  assert.equal(r.event.payload.changes[0].certainty, 'unconfirmed');
  assert.ok(!('resolves' in r.event.payload.changes[0]));
  assert.deepEqual(r.errors, []);
});
