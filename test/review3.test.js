// GPT 코드 검토 3회차(수정분 재검토) 재현 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { generateMemo } = require('../src/ai/memo');
const { parseEventText } = require('../src/ai/parse');
const { createMemoryStore } = require('../src/store/memory');
const { submitEvent } = require('../src/workflow/service');

const B = buildBaseline(loadRaw());
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const F = (changes) => E('finance.reforecast', { changes });
const fake = (out) => async () => ({ ok: true, model: 'fake', text: JSON.stringify(out) });
const shift = (toDate, certainty = 'unconfirmed') => F([{ kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate, certainty }]);
const decision = (id, kind, extra = {}) => (s) => E('decision.made', { itemId: id, decision: kind, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, 'group_ceo');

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

test('R3-1 빠진 정보(missing)가 있으면 확정값으로 반영하지 않는다', async () => {
  const r = await parseEventText('월말 지급으로 추정', run([]), { llm: fake({ type: 'assumption.changed', actor: 'contract_mgr', payload_json: JSON.stringify({ key: 'feeSchedule', value: 'monthly_after', confirmed: true }), explanation: '추정', uncertain: false, missing: ['지급 방식 증빙'] }) });
  assert.equal(r.event.payload.confirmed, false);
});

test('R3-2 해석 반영은 해석 시점 seq 기준 — 그 사이 다른 사건이 끼면 409', async () => {
  const store = createMemoryStore();
  await store.init();
  const ws = await store.createWorkspace();
  await store.append(ws, 0, { type: 'clock.advanced', actor: 'finance', requestKey: 'a', payload: { to: '2026-07-02' }, bizDate: '2026-07-01' });
  const r = await submitEvent({ store, ws, baseline: B, expectedSeq: 0, event: { type: 'plan.corrected', actor: 'marketing', requestKey: 'b', payload: { planId: 'PLAN-005', settlement_date: '2026-07-28' } } });
  assert.equal(r.ok, false);
  assert.equal(r.code, 409);
});

test('R3-3 AI 메모의 사실 키는 이름과 함께 치환 — 다른 지표 이름에 붙여 허위 주장 불가, 단위 덧붙이기 거부', async () => {
  const s = run([]);
  const m = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'approve', memo: '혜인의 실질 공헌이익 순위는 {{rankSpend}}다. 요청액 {{amount}}.' }) });
  assert.doesNotMatch(m.text, /공헌이익 순위는 1위/);
  assert.match(m.text, /광고비 순위 1위/);
  const u = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'hold', memo: '최저 잔액은 {{windowMin}}억원이다.' }) });
  assert.equal(u.mode, 'template');
});

test('R3-4 만기 변경의 유불리는 현재(확정 반영) 만기와 비교', () => {
  const a = run([shift('2026-07-10', 'confirmed'), shift('2026-08-20', 'unconfirmed')]);
  assert.equal(a.rejected.length, 0);
  assert.equal(a.judgments['PLAN-001'].effective.level, 2);
});

test('R3-5 뒤의 미확정 정보가 앞의 더 불리한 미확정 가능성을 지우지 못한다', () => {
  const a = run([shift('2026-10-15')]);
  const b = run([shift('2026-10-15'), shift('2026-08-30')]);
  assert.equal(a.judgments['PLAN-011'].effective.level, 2);
  assert.equal(b.judgments['PLAN-011'].effective.level, 2);
});

test('R3-6 만기가 확정되면 같은 채권의 이전 미확정 시나리오는 해소', () => {
  const a = run([shift('2026-10-15'), shift('2026-09-01', 'confirmed')]);
  const b = run([shift('2026-09-01', 'confirmed')]);
  const diff = Object.keys(a.plans).filter((id) => a.judgments[id].effective.level !== b.judgments[id].effective.level);
  assert.deepEqual(diff, []);
});

test('R3-7 의존 가정은 값까지 비교 — 다른 값 조합이 만드는 의존도 확인 요청에 포함', () => {
  const a = run([F([{ kind: 'outflow', date: '2026-08-24', amountKrw: 100000000, certainty: 'unconfirmed' }])]);
  assert.ok(a.judgments['PLAN-004'].dependsOn.includes('unconfirmedAdverse'));
  assert.ok(a.tasks.find((t) => t.id === 'assumption_check:unconfirmedAdverse').items.includes('PLAN-004'));
});

test('R3-7 무관한 가정 변경으로 판정 버전이 늘지 않는 성질은 유지', () => {
  const s = run([E('assumption.changed', { key: 'overdue', value: 'ap_only_at_start' })]);
  const changed = Object.entries(s.judgments).filter(([, j]) => j.version > 1).map(([id]) => id).sort();
  assert.deepEqual(changed, ['PLAN-004', 'PLAN-024']);
});

test('R3-8 현재 통보 작업을 취소하면 계약은 다시 결정할 수 있다', () => {
  const change = decision('CT-INF-001', 'change', { terms: { fixedFeeKrw: 1800000000 }, conditions: '성과 피 확인' });
  const s = run([change, (st) => E('task.updated', { taskId: st.contract.notice.taskId, action: 'cancel' }, 'contract_mgr')]);
  assert.equal(s.contract.status, 'pending');
  assert.equal(validateEvent(s, change(s)).ok, true);
});

test('R3-9 AI 해석이 잘못된 구조를 내도 예외 대신 반영 불가', async () => {
  const r = await parseEventText('재전망', run([]), { llm: fake({ type: 'finance.reforecast', actor: 'finance', payload_json: '{"changes":[null]}', explanation: 'x', uncertain: false, missing: [] }) });
  assert.equal(r.ok, true);
  assert.ok(r.errors.length > 0);
});

test('R3-10 같은 회신을 다시 기록해도 계약 판정은 그대로', () => {
  const g = E('gap.answered', { gapId: 'perfFee', answer: '상한 2억원' }, 'contract_mgr');
  const a = run([g]);
  const b = run([g, g]);
  assert.equal(b.judgments['CT-INF-001'].version, a.judgments['CT-INF-001'].version);
});

test('R3-3 운영 확인: 이름을 이미 쓴 자리는 이름을 반복하지 않고, 단위가 아닌 낱말(위임)은 거부하지 않는다', async () => {
  const s = run([]);
  const m = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'reject', memo: '요청액 {{amount}} 건은 {{authority}} 위임 범위 밖이다.' }) });
  assert.equal(m.mode, 'ai');
  assert.match(m.text, /^요청액 18,962,703원 건은/);
});

test('R3-3 운영 확인: 다시 쓰게 할 때 쓸 수 있는 키 목록을 알려 준다', async () => {
  const prompts = [];
  const llm = async (msgs) => { prompts.push(msgs[1].content); return { ok: true, model: 'f', text: JSON.stringify({ recommendation: 'hold', memo: '{{inVindow}} 이다.' }) }; };
  const m = await generateMemo(run([]), 'PLAN-001', { llm });
  assert.equal(m.mode, 'template');
  assert.match(prompts[0], /쓸 수 있는 키: .*inWindow/);
  assert.match(prompts[1], /\{\{inVindow\}\}/);
  assert.equal(m.aiRejected.history.length, 2);
});

test('R3-3 운영 확인: 이름 앞부분을 이미 쓴 자리는 나머지만 붙인다(이 캠페인 이 캠페인 반복 없음)', async () => {
  const m = await generateMemo(run([]), 'PLAN-001', { llm: fake({ recommendation: 'reject', memo: '이 캠페인 {{campaignRoas}}, 실질 공헌이익 순위는 {{rankSpend}}.' }) });
  assert.equal(m.mode, 'ai');
  assert.match(m.text, /이 캠페인 실질 ROAS -0\.2/);
  assert.doesNotMatch(m.text, /이 캠페인 이 캠페인/);
  assert.match(m.text, /순위는 광고비 순위 1위/);
});
