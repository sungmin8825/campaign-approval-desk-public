// GPT 전체 코드 검토 2회차(11건) + Gemini 면접 리허설 약점(2건) 재현 테스트.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { previewImpact } = require('../src/workflow/service');
const { generateMemo } = require('../src/ai/memo');
const { parseEventText } = require('../src/ai/parse');
const { createLimiter } = require('../src/ai/limiter');
const { limitedLLM } = require('../src/ai/budget');

const B = buildBaseline(loadRaw());
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const T = (to) => E('clock.advanced', { to });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const C = (fee = 1800000000) => D('CT-INF-001', 'change', 'group_ceo', { terms: { fixedFeeKrw: fee }, conditions: '성과 피 확인' });
const noticeId = (s) => s.tasks.find((t) => t.kind === 'notice_change' && t.status !== 'done').id;
const N = (s) => E('task.updated', { taskId: noticeId(s), action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
const X = (reply) => E('external.reply', { target: 'CT-INF-001', reply }, 'contract_mgr');
const fake = (out) => async () => ({ ok: true, model: 'fake', text: JSON.stringify(out) });

function run(steps, { strict = true } = {}) {
  let s = project(B, []);
  const events = [];
  for (const step of steps) {
    const e = { requestKey: `q${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    if (strict) {
      const v = validateEvent(s, e);
      if (!v.ok) throw new Error(JSON.stringify(v));
    }
    events.push(e);
    s = project(B, events);
  }
  return s;
}

test('R2-1 두 번째 조건변경 통보는 새 작업으로 처리되고, 끝난 통보 작업은 다시 처리할 수 없다', () => {
  const s = run([C(), N, X('reject'), C(1600000000)]);
  const open = s.tasks.filter((t) => t.kind === 'notice_change' && t.status !== 'done');
  assert.equal(open.length, 1);
  const s2 = run([C(), N, X('reject'), C(1600000000), N]);
  assert.equal(s2.contract.status, 'negotiating');
  assert.equal(s2.contract.proposed.fixedFeeKrw, 1600000000);
  const old = s2.tasks.find((t) => t.kind === 'notice_change' && t.status === 'done');
  assert.equal(validateEvent(s2, E('task.updated', { taskId: old.id, action: 'delivered', evidence: 'x' }, 'contract_mgr')).ok, false);
});

test('R2-1 갱신 승인 뒤 옛 통보·회신으로 체결 조건이 바뀌지 않는다', () => {
  const s = run([C(), N, X('reject'), D('CT-INF-001', 'renew', 'group_ceo', { conditions: '성과 피 확인' })]);
  assert.equal(s.contract.status, 'renewed');
  assert.equal(validateEvent(s, X('accept')).ok, false);
  assert.equal(s.contract.terms.fixedFeeKrw, 2800000000);
});

test('R2-2 확정된 기안의 상위 추가 결재에서 보류해도 확정은 유지되고 거절로 철회할 수 없다', () => {
  const steps = [D('PLAN-005', 'approve', 'masil_ceo'), T('2026-07-18'), E('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026-07-28' }, 'marketing')];
  const s = run([...steps, D('PLAN-005', 'hold')]);
  assert.equal(s.plans['PLAN-005'].status, 'confirmed');
  assert.equal(s.plans['PLAN-005'].flags.frozen, true);
  assert.equal(validateEvent(s, D('PLAN-005', 'reject')(s)).ok, false);
});

test('R2-3 집행차단은 현재 사실로 계산(정정 직후 당일 집행도 차단, 합의 후 확정되면 해제)', () => {
  const a = run([T('2026-07-22'), E('plan.corrected', { planId: 'PLAN-006', settlement_date: '2026-07-22' }, 'marketing')]);
  assert.equal(a.plans['PLAN-006'].flags.blocked, true);
  const b = run([D('PLAN-021', 'conditional', 'group_ceo', { conditions: '상대 합의' }), T('2026-07-21'), E('external.reply', { target: 'PLAN-021', reply: 'accept' }, 'marketing'), T('2026-09-12')]);
  assert.equal(b.plans['PLAN-021'].status, 'confirmed');
  assert.ok(!b.plans['PLAN-021'].flags.blocked);
});

test('R2-4 계약 판정 지문에 성과·회신 값이 들어가 바뀌면 새 버전', () => {
  const before = run([]);
  const after = run([E('performance.corrected', { campaignId: 'CMP-0001', extraCostKrw: -1000000000 }, 'marketing')]);
  assert.ok(after.judgments['CT-INF-001'].version > before.judgments['CT-INF-001'].version);
  const g1 = run([E('gap.answered', { gapId: 'perfFee', answer: '상한 2억원' }, 'contract_mgr')]);
  const g2 = run([E('gap.answered', { gapId: 'perfFee', answer: '상한 2억원' }, 'contract_mgr'), E('gap.answered', { gapId: 'perfFee', answer: '상한 20억원' }, 'contract_mgr')]);
  assert.ok(g2.judgments['CT-INF-001'].version > g1.judgments['CT-INF-001'].version);
});

test('R2-5 미확정 가정의 조합(연체 지급 + 연 선지급 갱신)에서 생기는 하회도 보수 상신', () => {
  const s = run([E('finance.reforecast', { changes: [{ kind: 'outflow', date: '2026-09-08', amountKrw: 423145302, label: '[모의] 추가 유출', certainty: 'confirmed' }] })]);
  assert.equal(s.judgments['PLAN-005'].effective.level, 2);
});

test('R2-6 AI 메모는 숫자를 직접 쓰지 못하고 사실 키로만 — 허위 수치는 거부', async () => {
  const s = run([]);
  for (const memo of ['이 기안의 예상 손실은 2026억원이다.', '실질 ROAS는 +0.20이다.', '혜인의 실질 공헌이익 순위는 1위다.']) {
    const m = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'approve', memo }) });
    assert.equal(m.mode, 'template', memo);
  }
  const ok = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'reject', memo: '요청액 {{amount}}, 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}} (R9).' }) });
  assert.equal(ok.mode, 'ai');
  assert.match(ok.text, /18,962,703원/);
  assert.match(ok.text, /10위/);
  const bad = await generateMemo(s, 'PLAN-001', { llm: fake({ recommendation: 'reject', memo: '{{nonexistent}} 이다.' }) });
  assert.equal(bad.mode, 'template');
});

test('R2-7 불확실한 AI 해석은 확정으로 반영되지 않는다(확인값 → 가정으로 낮춤)', async () => {
  const s = run([]);
  const r = await parseEventText('월말 지급인 것 같지만 확인 못 함', s, { llm: fake({ type: 'assumption.changed', actor: 'contract_mgr', payload_json: JSON.stringify({ key: 'feeSchedule', value: 'monthly_after', confirmed: true }), explanation: '추정', uncertain: true, missing: ['지급 방식 증빙'] }) });
  assert.equal(r.event.payload.confirmed, false);
  const g = await parseEventText('지급 방식은 연 선지급인 듯', s, { llm: fake({ type: 'gap.answered', actor: 'contract_mgr', payload_json: JSON.stringify({ gapId: 'feeSchedule', answer: '연 선지급인 듯', value: 'annual_prepay' }), explanation: '추정', uncertain: true, missing: ['증빙'] }) });
  assert.ok(g.errors.length > 0); // 불확실한 내용으로 정보 공백을 닫을 수 없다
});

test('R2-8 AI 기록 사건(ai.memo·ai.parse)은 외부 제출로 만들 수 없다', () => {
  const s = run([]);
  const forged = E('ai.memo', { itemId: 'PLAN-001', judgmentVersion: 1, text: '위조', mode: 'ai', valid: true, recommendation: 'approve' }, 'marketing');
  assert.equal(validateEvent(s, forged).ok, false);
  assert.equal(validateEvent(s, { ...forged, actor: 'system' }).ok, true);
});

test('R2-9 호출 상한은 실제 AI 호출마다 차감', async () => {
  const lim = createLimiter({ perWorkspace: 1, globalDaily: 1 });
  let calls = 0;
  const llm = limitedLLM(async () => { calls += 1; return { ok: true, model: 'f', text: JSON.stringify({ recommendation: 'hold', memo: '{{nonexistent}}' }) }; }, lim, 'ws');
  const m = await generateMemo(run([]), 'PLAN-001', { llm });
  assert.equal(calls, 1);
  assert.equal(m.mode, 'template');
  assert.equal(lim.stats().used, 1);
});

test('R2-11 잘못된 입력 구조는 500 대신 422', () => {
  const s = run([]);
  assert.equal(validateEvent(s, E('decision.made', { itemId: 'PLAN-001', decision: 'conditional', judgmentVersion: 1, reason: '시험', conditions: 123 }, 'group_ceo')).code, 422);
  assert.equal(validateEvent(s, E('finance.reforecast', { changes: [null] })).code, 422);
  assert.equal(validateEvent(s, E('decision.made', null, 'group_ceo')).code, 422);
  assert.equal(validateEvent(s, E('bundle.resubmitted', { items: [null] }, 'marketing')).code, 422);
});

test('G12 특정 매출채권의 만기 연기(미확정)는 불리한 시나리오로 보수 반영', () => {
  const s0 = run([]);
  const s = run([E('finance.reforecast', { changes: [{ kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate: '2026-10-15', label: '[모의] 거래처 만기 연기 요청', certainty: 'unconfirmed' }] })]);
  assert.deepEqual(s.route.windows, s0.route.windows); // 기본 전망은 그대로(미확정)
  assert.equal(s.judgments['PLAN-004'].effective.level, 2);
  assert.equal(s.judgments['PLAN-011'].effective.level, 2); // 8/31 집행 — 연기 시나리오에서 하회
  assert.ok(s.judgments['PLAN-011'].dependsOn.includes('unconfirmedAdverse'));
  const c = run([E('finance.reforecast', { changes: [{ kind: 'ar_shift', arIds: ['MAR-0004', 'MAR-0005'], toDate: '2026-10-15', label: '확정 연기', certainty: 'confirmed' }] })]);
  assert.ok(c.route.windows[0].end > '2026-08-21');
});

test('G07 미리보기: 이미 보수 상신 중인 건과 가정 시나리오의 하회 구간을 보여 준다', () => {
  const pv = previewImpact(B, [], { type: 'assumption.changed', actor: 'finance', payload: { key: 'feeSchedule', value: 'annual_prepay', confirmed: false }, requestKey: 'p' });
  assert.ok(pv.alreadyConservative.some((x) => x.id === 'PLAN-018'));
  assert.ok(pv.scenarios.some((sc) => sc.windows.some((w) => w.start === '2026-09-01')));
});

test('리허설2 미리보기: 전망과 무관한 입력(의견)에는 보수 상신·시나리오 목록을 붙이지 않는다', () => {
  const pv = previewImpact(B, [], { type: 'opinion.added', actor: 'marketing', payload: { itemId: 'PLAN-001', text: '의견' }, requestKey: 'p' });
  assert.deepEqual(pv.alreadyConservative, []);
  assert.deepEqual(pv.scenarios, []);
});

test('리허설2 해석 지침: 면접 조건([가정])은 불확실이 아니고, 확정 여부는 certainty·confirmed 로', async () => {
  let sys = '';
  await parseEventText('PLAN-007 집행일을 [가정] 2026-07-28로', run([]), { llm: async (m) => { sys = m[0].content; return { ok: true, model: 'f', text: JSON.stringify({ type: 'opinion.added', actor: 'marketing', payload_json: JSON.stringify({ itemId: 'PLAN-007', text: 'x' }), explanation: 'x', uncertain: false, missing: [] }) }; } });
  assert.match(sys, /\[가정\]/);
  assert.match(sys, /uncertain 은 .*특정할 수 없을 때만/);
});
