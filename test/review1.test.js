// GPT 적대적 코드 검토 1회차(2026-11-10) 지적 10개 재현 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { submitEvent, loadState } = require('../src/workflow/service');
const { createMemoryStore } = require('../src/store/memory');

const B = buildBaseline(loadRaw());
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const T = (to) => E('clock.advanced', { to });
const N = (kind, action) => E('task.updated', { taskId: `notice_${kind}:CT-INF-001:1`, action, evidence: '모의 수령증' }, 'contract_mgr');
const X = (reply) => E('external.reply', { target: 'CT-INF-001', reply }, 'contract_mgr');
const change = D('CT-INF-001', 'change', 'group_ceo', { terms: { fixedFeeKrw: 2800000000 }, conditions: '성과 피 확인' });

function run(steps, { strict = true } = {}) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { seq: events.length + 1, requestKey: `r${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step) };
    if (strict) {
      const v = validateEvent(s, e);
      if (!v.ok) throw new Error(JSON.stringify(v));
    }
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const lv = (s, id) => s.judgments[id].effective.level;

test('R1-1 결제조건 90→45→90 순차 변경은 원래대로 돌아온다', () => {
  const s = run([E('finance.reforecast', { changes: [
    { kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45, certainty: 'confirmed' },
    { kind: 'terms_change', channelId: 'CH-03', fromDays: 45, toDays: 90, certainty: 'confirmed' },
  ] })]);
  assert.equal(s.route.cash.days.find((d) => d.date === '2026-07-27').closing, 1921839555);
});

test('R1-2 금액 증액 정정은 묶음 통제 총액에 반영된다', () => {
  const s = run([
    E('bundle.resubmitted', { items: [{ planId: 'PLAN-018', requested_budget_krw: 5000000 }, { planId: 'PLAN-025', requested_budget_krw: 5000000 }] }, 'marketing'),
    E('plan.corrected', { planId: 'PLAN-018', requested_budget_krw: 100000000 }, 'marketing'),
  ]);
  assert.ok(lv(s, 'PLAN-025') >= 1, `PLAN-025 권한 ${lv(s, 'PLAN-025')}`);
});

test('R1-3 계약 효력 미확인이면 갱신 시나리오를 보수적으로 반영', () => {
  const s = run([
    change, N('change', 'delivered'),
    E('gap.answered', { gapId: 'feeSchedule', answer: '연 선지급 확인', value: 'annual_prepay' }, 'contract_mgr'),
    X('reject'),
  ]);
  assert.equal(s.contract.status, 'effect_unknown');
  assert.equal(lv(s, 'PLAN-018'), 2);
});

test('R1-4 결의 없는 정책 완화는 시나리오일 뿐, 원본 권한을 낮추지 않는다', () => {
  const s = run([E('policy.changed', { key: 'campaignBundleLimit', value: 200000000 }, 'group_ceo')]);
  assert.ok(lv(s, 'PLAN-025') >= 1);
});

test('R1-5 주말 집행일은 다음 영업일 유출로 하회 구간과 대조', () => {
  const s = run([
    E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-07-20', amountKrw: 3000000000, label: '[모의] 큰 유출', certainty: 'confirmed' }] }),
    E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-19' }, 'marketing'),
  ]);
  assert.equal(s.route.windows[0].start, '2026-07-20');
  assert.equal(lv(s, 'PLAN-005'), 2);
});

test('R1-6 계산에 연결되는 정보 회신은 유효한 값이 필수', () => {
  const s = project(B, []);
  const bad = validateEvent(s, { type: 'gap.answered', actor: 'finance', payload: { gapId: 'overdue', answer: '미확인', value: 'NONE' } });
  assert.equal(bad.code, 422);
  const missing = validateEvent(s, { type: 'gap.answered', actor: 'finance', payload: { gapId: 'overdue', answer: '확인함' } });
  assert.equal(missing.code, 422);
});

test('R1-7 확정된 기안도 정정으로 권한이 오르면 집행동결', () => {
  const s = run([D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28' }, 'marketing')]);
  assert.equal(s.plans['PLAN-005'].status, 'confirmed');
  assert.equal(lv(s, 'PLAN-005'), 2);
  // 4회차(A1·A2): 확정 뒤 조건 변경은 '변경 재승인 필요'(현재 조건 미승인)로 동결
  assert.equal(s.plans['PLAN-005'].flags.amended, true);
  assert.equal(s.plans['PLAN-005'].flags.frozen, true);
});

test('R1-8 그룹 CEO 의 보류는 승인으로 계산하지 않는다', () => {
  // 4회차: 정정은 조건 변경(amended)으로 따로 다루므로, 조건 그대로 권한만 오르는 재전망으로 같은 성질을 본다
  // 4회차 3차(C1): CEO 보류 뒤 Masil 대표 승인은 403 — 같은 성질은 Masil 승인·확정 뒤 CEO 보류로 본다
  const h = run([D('PLAN-005', 'hold')]);
  assert.equal(validateEvent(h, D('PLAN-005', 'approve', 'masil_ceo')(h)).code, 403);
  const s = run([D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-09-07', amountKrw: 4000000000, label: '[모의] 큰 유출', certainty: 'confirmed' }] }), D('PLAN-005', 'hold')]);
  assert.equal(lv(s, 'PLAN-005'), 2);
  assert.equal(s.plans['PLAN-005'].flags.elevate, true);
  assert.equal(s.plans['PLAN-005'].flags.frozen, true);
  const c = run([D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28' }, 'marketing'), D('PLAN-005', 'hold')]);
  assert.equal(c.plans['PLAN-005'].flags.amended, true);
  assert.equal(c.plans['PLAN-005'].flags.frozen, true);
});

test('R1-9 도달하지 않은 통보에 대한 거절 회신으로 자동갱신을 피할 수 없다', () => {
  const s0 = run([change]);
  const v = validateEvent(s0, X('reject'));
  assert.equal(v.ok, false);
  const s = run([change, X('reject'), T('2026-07-18')], { strict: false });
  assert.equal(s.contract.status, 'auto_renewed');
  assert.equal(s.contract.flags.unauthorized, true);
});

test('R1-10 상속 속성 이름(toString) 대상은 거부, 재생이 깨지는 사건은 저장 안 함', async () => {
  const s = project(B, []);
  assert.equal(validateEvent(s, E('external.reply', { target: 'toString', reply: 'accept' })).code, 422);
  assert.equal(validateEvent(s, E('plan.corrected', { planId: '__proto__', settlement_date: '2026-07-28' })).code, 422);
  const store = createMemoryStore();
  const ws = await store.createWorkspace();
  const r = await submitEvent({ store, ws, baseline: B, event: { ...E('external.reply', { target: 'toString', reply: 'accept' }), requestKey: 'poison' } });
  assert.equal(r.ok, false);
  assert.equal((await store.listEvents(ws)).length, 0);
  await loadState({ store, ws, baseline: B });
});
