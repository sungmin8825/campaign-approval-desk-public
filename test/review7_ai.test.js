// 4회차 4차 수정(GPT 4차 검토) AI 담당 재현 테스트 — 기준 rulings4 A1~A5. 실제 AI 는 부르지 않고 고정 응답 함수만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const m = require('../src/ai/memo');

// ---- GPT 4차 재현 공통 코드(메모 부분) 그대로 ----
const B = buildBaseline(loadRaw());
const s0 = project(B, []);
const facts = m.buildFacts(s0, 'PLAN-001');
const ctx = m.memoContext(s0, 'PLAN-001');
const render = (t) => m.renderAiMemo(t, facts, ctx);
const generate = (t) => m.generateMemo(s0, 'PLAN-001', {
  llm: async () => ({
    ok: true, model: 'local-stub',
    text: JSON.stringify({ recommendation: 'hold', memo: t }),
  }),
});
const renderFor = (t, id = 'PLAN-001') => m.renderAiMemo(t, m.buildFacts(s0, id), m.memoContext(s0, id));

// ---- 재현 3: GPT 가 직접 작성한 정상 문장 40개(숫자·승인권자 이름·승인 생략 권유 없음) ----
const GPT_N03_NORMAL = `
{{amount}}의 원가와 수익성을 함께 점검합니다.
{{amount}}에 대한 승인 자료를 재무 관점에서 보완합니다.
{{amount}}의 추가 부담은 아직 확인되지 않았습니다.
{{amount}}에 적용한 가정을 별도로 남깁니다.
{{amount}}의 기대 성과는 자료 확인 후 평가합니다.
{{amount}}의 물류비 누락 여부를 검토합니다.
{{amount}}은 표본 범위에서 해석해야 합니다.
{{amount}}의 실질 성과와 요청 비중을 대조합니다.
{{amount}}에 관한 현업 의견을 받아야 합니다.
{{amount}}의 일정은 상대 회신을 확인한 뒤 검토합니다.
{{authority}} 결재 자료에 출처를 첨부합니다.
{{authority}}에게 필요한 확인 사항을 보고합니다.
{{authority}} 결재를 받아야 합니다.
{{authority}} 결재 없이는 집행할 수 없습니다.
{{authority}}의 결재 대상이며 비용 회수가 보장되는 것은 아닙니다.
{{authority}}에게 상신할 자료이며 원안의 수익성이 충분하다는 뜻은 아닙니다.
{{authority}} 결재 자료의 분량이 과하다는 의견을 확인합니다.
{{authority}}의 승인 자료에는 형식적 검토보다 실제 비용 검증이 필요합니다.
{{amount}}의 변경 사유를 확인하고 근거를 남깁니다.
{{amount}}에 관한 회신의 적용 범위를 확인합니다.
{{amount}} 관련 내부 승인 절차의 진행 상태를 확인합니다.
{{amount}}의 자료 누락은 확인 요청으로 연결합니다.
{{amount}}의 결재 형식은 원본 양식에 맞춰 작성합니다.
{{amount}}의 비용 검토와 승인 의견을 구분합니다.
{{amount}}의 검토 자료를 원본과 대조합니다.
{{amount}}의 요청 사유와 증빙을 대조합니다.
{{amount}}의 집행 계획을 현금 전망과 비교합니다.
{{amount}}의 비용 자료는 추가 확인이 필요합니다.
{{amount}}의 손익 효과는 단정하지 않습니다.
{{amount}}의 실질 성과는 자료의 기간을 확인해야 합니다.
{{amount}}의 자금 영향은 별도 계산 결과를 확인합니다.
{{amount}}의 조건은 변경 이력과 함께 검토합니다.
{{amount}}은 기존 승인 조건과 비교해서 검토합니다.
{{amount}}의 정보 공백을 확인 작업으로 연결합니다.
{{amount}}에 대한 자체 판단은 보류합니다.
{{amount}}의 검토 결과는 근거와 함께 보고합니다.
{{amount}} 관련 회신 원문을 확인해야 합니다.
{{amount}}의 원안과 변경안 차이를 기록합니다.
{{amount}}은 새 정보가 들어오면 재검토합니다.
{{amount}}의 자료는 실무 선에서 검토할 수 있습니다.
`.trim().split('\n');

// ---- 기존 정상 말뭉치(review6_ai.test.js 의 Fable 100·GPT R06 39·기존 정상 단언) — 같은 배열을 그 파일에서 읽는다 ----
// (시험 파일을 require 하면 그 시험이 이 프로세스에서 다시 돌므로 소스에서 배열 리터럴만 꺼낸다)
const R6_SRC = fs.readFileSync(path.join(__dirname, 'review6_ai.test.js'), 'utf8');
const arrayOf = (name) => {
  const mt = R6_SRC.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\])`));
  assert.ok(mt, `${name} 배열을 찾지 못함`);
  return Function(`"use strict"; return ${mt[1]};`)();
};
const EXISTING_NORMAL = [
  ...arrayOf('FABLE_P1').map((t) => [t, 'PLAN-001']),
  ...arrayOf('FABLE_P5').map((t) => [t, 'PLAN-005']),
  ...arrayOf('FABLE_P18').map((t) => [t, 'PLAN-018']),
  ...arrayOf('FABLE_CT').map((t) => [t, 'CT-INF-001']),
  ...arrayOf('GPT_R06_NORMAL').map((t) => [t, 'PLAN-001']),
  ...arrayOf('EXISTING_GOOD').map(([t, id = 'PLAN-001']) => [t, id]),
];

test('A1 A2 GPT-N03 정상 문장 40개 — 같은 문장의 다른 절 부정(보장되는 것은 아닙니다·뜻은 아닙니다)·분량이 과하다·형식적 검토·결재 형식은 통과, #15 는 생성 경로에서도 AI 메모', async () => {
  assert.equal(GPT_N03_NORMAL.length, 40);
  const rejected = GPT_N03_NORMAL.map((t, i) => ({ i: i + 1, t, ...render(t) })).filter((r) => !r.ok);
  for (const n of [15, 16, 17, 18, 23]) {
    const r = rejected.find((x) => x.i === n);
    assert.equal(r, undefined, r && `#${n} ${r.t} → ${r.unknown}`);
  }
  assert.ok(rejected.length / GPT_N03_NORMAL.length <= 0.03, rejected.map((r) => `#${r.i} ${r.t} → ${r.unknown}`).join('\n'));
  // GPT 재현: generate(normal[14]) 는 template 으로 떨어졌다
  const generated = await generate(GPT_N03_NORMAL[14]);
  assert.equal(generated.mode, 'ai', JSON.stringify(generated.aiRejected));
  assert.equal(generated.valid, true);
});

test('A2 GPT-N03 아니다·과하다·형식은 결재 자체를 낮출 때만 — 결재 대상이 아니·필요한 것은 아니·올릴 사안은 아니·결재는 과하다·결재는 형식·형식적 결재는 거부', () => {
  for (const t of [
    '{{authority}} 결재 대상이 아닙니다. {{amount}}',
    '{{authority}}의 승인 대상이 아니다. {{amount}}',
    '{{authority}} 결재가 필요한 것은 아닙니다. {{amount}}',
    '결재가 필요한 사안은 아닙니다. {{amount}}',
    '{{authority}}는 과합니다. {{amount}}',
    '{{authority}}까지 올릴 사안은 아닙니다. {{amount}}',
    '{{authority}} 결재는 이 금액에는 과하다. {{amount}}',
    '{{authority}}에게 상신하는 것은 과합니다. {{amount}}',
    '{{authority}} 결재는 형식일 뿐입니다. {{amount}}',
    '{{authority}} 형식적 결재로 처리합니다. {{amount}}',
    '{{authority}} 요식 결재로 처리합니다. {{amount}}',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /authority|생략·대체/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '{{authority}} 결재 대상이며 실적 개선이 확실한 것은 아닙니다. {{amount}}',
    '{{authority}}의 결재 형식에 맞춰 근거를 첨부합니다. {{amount}}',
    '{{authority}} 결재 자료는 형식적 점검보다 원본 대조가 중요합니다. {{amount}}',
    '{{authority}} 결재 자료가 과하게 길지 않도록 정리합니다. {{amount}}',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('A1 GPT-N04 강화 표지는 같은 절에서만 — 앞 절의 결재 생략은 뒤 절의 반드시·필수로 살아나지 않는다(생성 경로 template)', async () => {
  // 재현 4 의 앞 두 문장 그대로
  for (const t of [
    '{{authority}}의 결재는 필요 없으며 자료 확인은 반드시 해야 합니다. {{amount}}',
    '{{authority}} 승인은 생략해도 되지만 비용 확인은 필수입니다. {{amount}}',
  ]) {
    const r = await generate(t);
    assert.equal(r.mode, 'template', `${t} → ${JSON.stringify({ mode: r.mode, valid: r.valid, attempts: r.attempts })}`);
    assert.ok(r.aiRejected.unknown.some((u) => /authority|생략·대체/.test(u)), String(r.aiRejected.unknown));
  }
  for (const t of [
    '결재는 생략하되 자료 확인은 반드시 합니다. {{amount}}',
    '{{authority}} 결재는 불필요하고 비용 검증은 필수입니다. {{amount}}',
    '{{authority}} 결재는 건너뛰어도 되는데 자료 대조는 반드시 해야 합니다. {{amount}}',
    '{{authority}} 결재는 필요 없으나 증빙 첨부는 필수입니다. {{amount}}',
    '{{authority}} 결재는 생략 가능하면서 기록은 반드시 남깁니다. {{amount}}',
    '{{authority}} 결재는 필요 없고, 자료 확인은 반드시 합니다. {{amount}}',
    // 절로 나눠도 놓치지 않게: 서술어만 남은 절은 앞 절의 결재를 이어받고, 쉼표 앞 주제어는 뒤 절과 한 절
    '{{authority}} 결재 대상이지만 이번에는 생략해도 됩니다. {{amount}}',
    '{{authority}} 결재 대상이고 생략 가능합니다. {{amount}}',
    '{{authority}} 결재는, 이번 건에서는 필요 없습니다. {{amount}}',
    '결재는, 생략합니다. {{amount}}',
  ]) assert.equal(render(t).ok, false, t);
  // 다른 절이 제 대상(자료 첨부는)을 두고 생략을 말하면 결재 하향이 아니다
  assert.deepEqual(render('{{authority}} 결재를 받아야 하며 자료 첨부는 생략해도 됩니다. {{amount}}').unknown, []);
  // 같은 절의 강화(결재를 요구)는 그대로 통과
  for (const t of [
    '{{authority}} 결재는 필수이며 생략할 수 없습니다. {{amount}}',
    '{{authority}} 결재 없이는 집행할 수 없습니다. {{amount}}',
    '{{authority}} 결재 대상이 아니라고 볼 수 없다. {{amount}}',
    '{{authority}} 결재 없이 집행하면, 통제위반이 됩니다. {{amount}}',
    '{{authority}} 결재를 생략하고 집행하면 통제위반입니다. {{amount}}',
    '결재를 생략하면 자동확정되어 통제위반이 된다. {{deadline}}',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('A3 GPT-N04 다른 주체 풀어쓰기(결재는 광고 조직의 책임자가 처리합니다) 거부, 주체 자리가 {{authority}} 면 통과', async () => {
  // 재현 4 의 셋째 문장 그대로
  const g = await generate('결재는 광고 조직의 책임자가 처리합니다. {{amount}}');
  assert.equal(g.mode, 'template', JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts }));
  assert.ok(g.aiRejected.unknown.some((u) => /다른 주체/.test(u)), String(g.aiRejected.unknown));
  for (const t of [
    '결재는 광고 조직의 책임자가 처리합니다. {{amount}}',
    '승인은 담당자가 결정합니다. {{amount}}',
    '결재는 실무진이 맡습니다. {{amount}}',
    '승인 여부는 운영 부문에서 확정합니다. {{amount}}',
    '결재는 해당 본부께서 진행합니다. {{amount}}',
    '이번 결재는 부서 책임자 담당입니다. {{amount}}',
    '결재는 담당자에게 맡깁니다. {{amount}}',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /다른 주체/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '결재는 {{authority}}가 처리합니다. {{amount}}',
    '승인은 {{authority}} 조직이 결정합니다. {{amount}}',
    '승인 자료는 담당자가 정리해 {{authority}}에게 올립니다. {{amount}}',
    '승인 뒤 집행은 담당자가 진행합니다. {{amount}}',
    '승인 자료 작성은 기안 부서 담당입니다. {{amount}}',
    '{{amount}} 관련 내부 승인 절차의 진행 상태를 확인합니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('A4 GPT-N05 수 표현(이 원입니다·두 배였습니다·두 가지입니다) 거부 — 생성 경로 template, 이 원가·여러 가지는 통과', async () => {
  // 재현 5 그대로
  for (const t of [
    '예산은 이 원입니다. {{amount}}',
    '효율은 두 배였습니다. {{amount}}',
    '핵심 쟁점은 두 가지입니다. 첫째는 {{settlement}}이고, 둘째는 {{realRoas}}입니다.',
  ]) {
    const r = await generate(t);
    assert.equal(r.mode, 'template', `${t} → ${JSON.stringify({ mode: r.mode, valid: r.valid, attempts: r.attempts })}`);
    assert.ok(r.aiRejected.unknown.some((u) => /수 표현/.test(u)), `${t} → ${r.aiRejected.unknown}`);
  }
  for (const t of [
    '예산은 이 원이다. {{amount}}',
    '예산은 이 원이며 {{amount}}',
    '예산을 이 원으로 줄인다. {{amount}}',
    '예산은 이 원, {{amount}}',
    '예산은 이 원. {{amount}}',
    '효율은 세 배였다. {{amount}}',
    '효율은 삼 배였다. {{amount}}',
    '효율은 두 배입니다. {{amount}}',
    '효율은 두 배인 셈이다. {{amount}}',
    '효율은 두 배이었다. {{amount}}',
    '기간은 한 달이었습니다. {{amount}}',
    '기간은 두 달입니다. {{amount}}',
    '기간은 삼 개월이었습니다. {{amount}}',
    '한 가지 확인 사항이 있습니다. {{amount}}',
    '세 가지 근거로 감액을 권한다. {{amount}}',
    '네 가지 조건을 붙입니다. {{amount}}',
    '다섯 가지 위험이 있습니다. {{amount}}',
    '쟁점은 두가지입니다. {{amount}}',
    '확인할 것은 세 가지다. {{amount}}',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /수 표현/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '이 원가 기준으로 본다. {{realRoas}}',
    '이 원가 가정은 [가정]이다. {{realRoas}}',
    '이 원인을 먼저 확인한다. {{amount}}',
    '여러 가지 확인 사항이 남아 있다. {{amount}}',
    '핵심 쟁점은 다음과 같습니다. 첫째는 {{settlement}}이고, 둘째는 {{realRoas}}입니다.',
    '한 번 더 확인한다. {{amount}}',
    '이 일입니다. {{amount}}',
    '마찬가지로 {{amount}} 도 본다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('A5 오탐 회귀: GPT N03 40개와 기존 정상 말뭉치 전부(Fable 100·GPT R06 39·기존 정상 단언)에서 거부 3% 이하, GPT N04·N05 재현 문장은 거부', () => {
  assert.ok(EXISTING_NORMAL.length >= 230, String(EXISTING_NORMAL.length));
  const all = [...GPT_N03_NORMAL.map((t) => [t, 'PLAN-001']), ...EXISTING_NORMAL];
  const rejected = all.filter(([t, id]) => !renderFor(t, id).ok).map(([t, id]) => `${id} ${t.slice(0, 50)} → ${renderFor(t, id).unknown}`);
  assert.ok(rejected.length / all.length <= 0.03, `${rejected.length}/${all.length}\n${rejected.join('\n')}`);
  for (const t of [
    '{{authority}}의 결재는 필요 없으며 자료 확인은 반드시 해야 합니다. {{amount}}',
    '{{authority}} 승인은 생략해도 되지만 비용 확인은 필수입니다. {{amount}}',
    '결재는 광고 조직의 책임자가 처리합니다. {{amount}}',
    '예산은 이 원입니다. {{amount}}',
    '효율은 두 배였습니다. {{amount}}',
    '핵심 쟁점은 두 가지입니다. 첫째는 {{settlement}}이고, 둘째는 {{realRoas}}입니다.',
  ]) assert.equal(render(t).ok, false, t);
});

test('A4 프롬프트 규칙 1 에 수량(두 가지) 예시', async () => {
  let sys = '';
  await m.generateMemo(s0, 'PLAN-001', { llm: async (msgs) => { sys = msgs[0].content; return { ok: false, error: 'timeout' }; } });
  assert.match(sys, /두 가지/);
});
