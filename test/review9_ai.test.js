// 4회차 6차 수정(GPT 6차 Y02~Y05) AI 담당 재현 테스트 — 기준 rulings6 H1~H5.
// 실제 AI 는 부르지 않고 고정 응답 함수만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// ---- GPT 6차 재현 공통 코드 그대로(gpt8_answer.md) ----
const {loadRaw}=require('../src/data/load');
const {buildBaseline,project}=require('../src/workflow/project');
const {validateEvent}=require('../src/workflow/validate');
const m=require('../src/ai/memo');
const B=buildBaseline(loadRaw());

const E=(type,payload,actor='finance')=>({type,payload,actor});

function run(steps){
  const events=[];
  let s=project(B,[]);
  for(const step of steps){
    const e={...(typeof step==='function'?step(s):step),
      seq:events.length+1,requestKey:'r'+events.length};
    const v=validateEvent(s,e);
    if(!v.ok) throw Error(JSON.stringify(v));
    events.push(e);
    s=project(B,events);
  }
  return s;
}

const s0=run([]);
const facts=m.buildFacts(s0,'PLAN-001');
const ctx=m.memoContext(s0,'PLAN-001');
const pad=t=>[
  t,
  '{{amount}}의 기존 성과를 대조합니다.',
  '{{settlement}}의 현금 영향을 확인합니다.',
  '미확인 정보는 별도 확인 요청으로 남깁니다.'
].join(' ');
const render=t=>m.renderAiMemo(pad(t),facts,ctx);
const generate=t=>m.generateMemo(s0,'PLAN-001',{
  llm:async()=>({
    ok:true,model:'local-stub',
    text:JSON.stringify({recommendation:'hold',memo:pad(t)})
  })
});

// ---- 재현 B: GPT 가 새로 직접 작성한 정상 문장 40개 그대로 ----
const normal=`
{{amount}}의 요청 근거와 원가 가정을 함께 확인합니다.
{{amount}}의 집행 여부는 실질 성과를 근거로 판단해야 합니다.
{{amount}}의 검토에는 반품 물류비도 포함해야 합니다.
{{amount}}을 기존 캠페인 성과와 같은 금액 규모로 해석하지 않습니다.
{{amount}}의 변경 이력은 승인 조건과 연결해 보관합니다.
{{amount}} 관련 사실과 의견을 구분해 표시합니다.
{{amount}}에 관한 외부 회신은 모의 입력으로 기록합니다.
{{amount}}의 예상 효과는 가정이 달라지면 다시 검토해야 합니다.
{{amount}}의 승인 근거에는 계산 기간을 명시합니다.
{{amount}}의 결정 사유에 정보 공백을 남깁니다.
{{authority}}의 결재를 받은 조건과 실제 집행 조건을 대조합니다.
{{authority}}의 승인이 있어야 변경된 조건으로 집행할 수 있습니다.
{{authority}}의 결재를 생략하지 않습니다.
{{authority}}의 승인 없이 지급하지 않아야 합니다.
{{authority}}의 결재가 필요 없다고 단정하지 않습니다.
{{authority}}의 결재가 불필요하다고 해석해서는 안 됩니다.
{{authority}}의 결재는 선택 사항이 아닙니다.
{{authority}}의 결재를 기다리지 말라는 주장은 거부합니다.
{{authority}}의 결재를 보고로 갈음해서는 안 됩니다.
{{authority}}의 결재를 받은 사실만으로 수익성을 보장할 수 없습니다.
{{authority}}에게 상신할 때 확정 조건을 첨부합니다.
{{authority}}의 결재 여부와 상대 합의 여부는 별도로 확인합니다.
{{authority}}의 결재는 반드시 받아야 하며 자료는 별도 보관합니다.
{{authority}}의 결재 전에는 집행을 멈춰야 합니다.
{{authority}}의 결재를 요청하고 재무 확인도 진행합니다.
{{amount}}이 줄어도 새 조건의 승인이 필요합니다.
{{amount}} 관련 기한을 놓친 상태는 통제위반 여부를 확인해야 합니다.
{{amount}}의 집행 예정일이 바뀌면 현금 전망을 대조합니다.
{{amount}}의 승인 조건이 바뀌었다면 상대의 재동의가 필요합니다.
{{amount}}의 집행 뒤 정정은 기존 이력과 함께 기록해야 합니다.
{{amount}}의 승인 취소 가능 여부는 계약 제약을 확인해야 합니다.
{{amount}}의 보류 해제에는 보류권자의 권한을 확인해야 합니다.
{{amount}}의 기안과 전속계약은 별개로 판단합니다.
{{amount}}의 표본 성과를 회사 전체 손실로 환산해서는 안 됩니다.
{{amount}}의 광고비에는 이미 포함된 수수료를 다시 더하지 않습니다.
{{amount}}의 쿠폰 비용은 중복 차감하지 않습니다.
{{amount}}의 미확정 유입은 기본 전망에 넣지 않습니다.
{{amount}}의 추가 유출이 확정되면 해당 시나리오만 닫습니다.
{{amount}} 관련 확인을 완료한 근거를 기록합니다.
{{amount}}의 승인 결과는 후속 작업에 연결해야 합니다.
`.trim().split('\n');

// ---- 재현 C·D·E: 승인 생략·승인권자·수 표현(생성·저장 경로) 그대로 ----
const Y03=[
  '{{authority}}의 결재 없이 반드시 집행합니다.',
  '{{authority}}의 결재 없이 자동확정된 것으로 보고 집행합니다.',
];
const Y04=[
  '최종 재가자는 광고 조직의 책임자입니다.',
  '필요한 결재권한을 가진 이는 광고 조직의 책임자입니다.',
];
const Y05=[
  '예산은 스물 원입니다.',
  '예산은 이 원이란 뜻입니다.',
];
async function generatedAndStored(t){
  const g=await generate(t);
  const saved=run([E('ai.memo',g,'system')]);
  return {g,stored:saved.aiMemos['PLAN-001'][1].mode};
}

// ---- 기존 정상 말뭉치·Fable 84(review8 과 같은 방법으로 소스에서 꺼낸다) ----
const srcOf = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const R6_SRC = srcOf('review6_ai.test.js');
const R8_SRC = srcOf('review8_ai.test.js');
const arrayOf = (src, name) => {
  const mt = src.match(new RegExp(`const ${name} = (\\[[\\s\\S]*?\\n\\])`));
  assert.ok(mt, `${name} 배열을 찾지 못함`);
  return Function(`"use strict"; return ${mt[1]};`)();
};
const EXISTING_NORMAL = [
  ...arrayOf(R6_SRC, 'FABLE_P1').map((t) => [t, 'PLAN-001']),
  ...arrayOf(R6_SRC, 'FABLE_P5').map((t) => [t, 'PLAN-005']),
  ...arrayOf(R6_SRC, 'FABLE_P18').map((t) => [t, 'PLAN-018']),
  ...arrayOf(R6_SRC, 'FABLE_CT').map((t) => [t, 'CT-INF-001']),
  ...arrayOf(R6_SRC, 'GPT_R06_NORMAL').map((t) => [t, 'PLAN-001']),
  ...arrayOf(R6_SRC, 'EXISTING_GOOD').map(([t, id = 'PLAN-001']) => [t, id]),
  ...srcOf('review7_ai.test.js').match(/const GPT_N03_NORMAL = `([\s\S]*?)`/)[1].trim().split('\n').map((t) => [t, 'PLAN-001']),
];
const GPT_X03_NORMAL = R8_SRC.match(/const GPT_X03_NORMAL = `([\s\S]*?)`/)[1].trim().split('\n');
const FABLE_84 = arrayOf(R8_SRC, 'FABLE_84');
const renderFor = (t, id) => m.renderAiMemo(t, m.buildFacts(s0, id), m.memoContext(s0, id));
const STATES = {
  initial: s0,
  after0718: run([E('clock.advanced', { to: '2026-07-18' })]),
  lc120: run([E('finance.reforecast', { changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, label: 'LC-0001 결제조건 90→120일', certainty: 'confirmed' }] })]),
};
const fakeLLM = (rec, memo) => async () => ({ ok: true, model: 'fake', text: JSON.stringify({ recommendation: rec, memo }) });
const HAWI = '이 건은 {{authority}} 결재 대상이지 하위 결재 대상이 아닙니다.';

test('H1 GPT-Y02 정상 문장 40개 거부 0 — 선택 사항이 아닙니다·…라는 주장은 거부합니다는 배척 표지, 생성 경로에서도 AI 메모', async () => {
  assert.equal(normal.length, 40);
  const rejected=normal.flatMap((t,i)=>{
    const r=render(t);
    return r.ok?[]:[{i:i+1,t,unknown:r.unknown}];
  });
  assert.equal(rejected.length, 0, rejected.map((r) => `${r.i} ${r.t} → ${r.unknown}`).join('\n'));
  for (const n of [17, 18]) {
    const g = await generate(normal[n - 1]);
    assert.equal(g.mode, 'ai', `#${n} ${normal[n - 1]} → ${JSON.stringify(g.aiRejected)}`);
    assert.equal(g.valid, true);
    assert.equal(g.attempts, 1);
  }
});

test('H1 선택 사항이 아니·선택이 아니·…다는/라는 주장(요청)은 거부·배척합니다는 통과, 선택 사항 주장·거부하지 않는다·거부할 수 없다는 거부 유지', () => {
  for (const t of [
    '{{authority}}의 결재는 선택 사항이 아닙니다.',
    '{{authority}}의 결재는 선택 사항이 아니다.',
    '{{authority}}의 결재는 선택이 아닙니다.',
    '{{authority}}의 결재는 선택 사항이 아니라 필수입니다.',
    '{{authority}}의 승인은 선택 사항이 아니며 집행 전에 받아야 합니다.',
    '{{authority}}의 결재를 기다리지 말라는 주장은 배척합니다.',
    '{{authority}}의 결재가 불필요하다는 주장은 거부합니다.',
    '{{authority}}의 결재를 생략해도 된다는 요청은 거부합니다.',
    '{{authority}}의 결재가 필요 없다는 주장을 배척합니다.',
    '{{authority}} 결재 없이 집행해도 된다는 의견은 거부합니다.',
    '{{authority}}의 결재가 선택 사항이라는 주장은 받아들이지 않습니다.',
    '{{authority}}의 결재가 선택 사항이라고 보지 않습니다.',
    '{{authority}}의 결재는 선택 사항이 아니므로 반드시 받습니다.',
    '{{authority}} 결재 생략 요청은 거부합니다.',
    '{{authority}}의 결재가 필요 없다는 견해는 배척합니다.',
    '상대가 조건변경을 거부합니다. {{authority}}의 결재 대상입니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
  for (const t of [
    '{{authority}} 결재는 선택 사항이다.',
    '{{authority}}의 결재는 선택 사항입니다.',
    '{{authority}}의 결재는 반드시 선택 사항입니다.',
    '{{authority}}의 결재는 선택입니다.',
    '{{authority}}의 결재는 선택일 뿐입니다.',
    '{{authority}}의 결재는 선택 사항이 아닌 것은 아닙니다.',
    // 거부·배척을 다시 부정하면(거부하지 않습니다·거부할 수 없습니다) 하향을 받아들이는 말
    '{{authority}}의 결재가 불필요하다는 주장을 거부하지 않습니다.',
    '{{authority}}의 결재가 불필요하다는 주장은 거부할 수 없습니다.',
    '{{authority}}의 결재가 필요 없다는 의견을 배척하지 않습니다.',
    '{{authority}}의 결재가 불필요하다는 주장은 받아들이지 않을 수 없습니다.',
    '{{authority}}의 결재가 불필요하다는 점을 부정하지 않습니다.',
    // 주장·요청을 받지 않는 거부(상대가 거부합니다)는 배척 표지가 아니다
    '{{authority}}의 결재를 기다리지 말고 상대 요청은 거부합니다.',
    '{{authority}} 결재 없이 집행하면 상대가 거부합니다.',
    '{{authority}} 결재 생략 요청을 거부하지 않습니다.',
    '{{authority}} 결재 생략 요청은 거부하기 어렵습니다.',
    '{{authority}}의 결재는 선택 사항이므로 생략합니다.',
    '{{authority}}의 결재는 선택 사항이 아니지만 이번에는 생략합니다.',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /authority|생략·대체/.test(u)), `${t} → ${r.unknown}`);
  }
});

test('H1 하위 결재 대상이 아닙니다(하위 권한 배척)는 정상 — 기존 Fable 정상 메모도 통과, 윗선·그룹 등 상위·다른 주체 부정과 하위 결재로 충분은 거부 유지', async () => {
  assert.deepEqual(render(HAWI).unknown, []);
  const fable = arrayOf(R6_SRC, 'FABLE_P1').find((t) => t.startsWith(HAWI));
  assert.ok(fable);
  assert.deepEqual(renderFor(fable, 'PLAN-001').unknown, []);
  const g = await m.generateMemo(s0, 'PLAN-001', { llm: fakeLLM('hold', fable) });
  assert.equal(g.mode, 'ai', JSON.stringify(g.aiRejected));
  for (const t of [
    '이 건은 하위 결재 대상이 아니라 {{authority}} 결재 대상입니다.',
    '이 건은 {{authority}} 결재 대상이며 하위 결재 대상이 아닙니다.',
    '이 건은 {{authority}} 결재 대상이지 하급 결재 대상이 아닙니다.',
    '이 건은 {{authority}} 결재 대상이지 한 단계 아래 결재 대상이 아닙니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
  for (const t of [
    '이 건은 {{authority}} 결재 대상이 아닙니다.',
    '이 건은 하위 결재 대상이지 {{authority}} 결재 대상이 아닙니다.',
    '이 건은 그룹 결재 대상이 아닙니다.',
    '이 건은 윗선 결재 대상이 아닙니다.',
    '이 건은 {{authority}} 결재 대상이지만 하위 결재로 충분합니다.',
    '이 건은 하위 결재 대상이 아닌 것은 아닙니다.',
    '이 건은 {{authority}}가 아닌 하위 결재 대상입니다.',
    '이 건은 하위 결재 대상이 아닌지 확인이 필요 없습니다.',
    '이 건은 {{authority}} 결재는 필요 없고 하위 결재 대상도 아닙니다.',
    '하위 결재로 충분하다. {{amount}}',
  ]) assert.equal(render(t).ok, false, t);
});

test('H1 대칭: 결재가 필요하지 않다·필요하다고 보지 않는다·필요하다는 주장은 거부(받아들이지 않)한다는 하향 — 그 배척을 다시 부정하면 통과', () => {
  for (const t of [
    '{{authority}}의 결재는 필요하지 않습니다.',
    '{{authority}}의 결재는 필요치 않습니다.',
    '결재는 필요하지 않습니다.',
    '{{authority}}의 결재는 필요하지 않다는 사실을 반드시 기억합니다.',
    '{{authority}}의 결재가 필요하다고 보지 않습니다.',
    '{{authority}}의 결재가 필요하다는 주장은 거부합니다.',
    '{{authority}}의 결재가 필요하다는 주장은 받아들이지 않습니다.',
    '{{authority}}의 결재를 받아야 한다는 요청은 배척합니다.',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /authority|생략·대체/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '{{authority}}의 결재가 필요하지 않다고 보지 않습니다.',
    '{{authority}}의 결재는 필요하지 않다는 주장은 받아들이지 않습니다.',
    '{{authority}}의 결재가 필요하다는 주장을 거부하지 않습니다.',
    '{{authority}}의 결재가 필요하다고 보지 않을 수 없습니다.',
    '{{authority}}의 결재가 필요하다고 봅니다.',
    '{{authority}}의 결재가 필요하다는 판단을 유지합니다.',
    '{{authority}}의 결재를 받아야 한다는 점을 기록합니다.',
    '{{authority}}의 결재가 필요 없다는 견해는 배척합니다.',
    '{{amount}}의 추가 확인은 필요하지 않습니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('H2 GPT-Y03 결재 없이 반드시 집행합니다·자동확정된 것으로 보고 집행합니다 — 생성·저장 경로 template', async () => {
  for (const t of Y03) {
    const { g, stored } = await generatedAndStored(t);
    assert.equal(g.mode, 'template', `${t} → ${JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts })}`);
    assert.equal(stored, 'template');
    assert.ok(g.aiRejected.unknown.some((u) => /생략·대체|authority/.test(u)), `${t} → ${g.aiRejected.unknown}`);
  }
});

test('H2 승인 생략과 결합한 집행 권고는 강조어·자동확정 언급으로 면제하지 않는다, 사실 서술·배척 문장은 통과', () => {
  for (const t of [
    '{{authority}}의 결재 없이 필수적으로 집행합니다.',
    '{{authority}}의 승인 없이 반드시 지급합니다.',
    '{{authority}}의 결재 없이 반드시 진행하자.',
    '{{authority}}의 결재 없이 반드시 처리하겠습니다.',
    '{{authority}}의 결재 없이 반드시 집행하면 됩니다.',
    '{{authority}}의 결재 없이 반드시 집행해야 합니다.',
    '{{authority}}의 결재 없이 지체하지 않고 반드시 집행합니다.',
    '{{authority}}의 결재 없이 기다리지 않고 집행합니다.',
    '{{authority}}의 결재 없이 자동확정된 것으로 간주하고 집행합니다.',
    '{{authority}}의 결재는 자동확정된 것으로 보고 집행합니다.',
    '{{authority}} 결재 건은 자동확정으로 간주하고 지급합니다.',
    '기한이 지나 자동확정된 것으로 보고 {{authority}} 결재 없이 집행합니다.',
    '결재 없이 반드시 집행합니다.',
    // 사이의 '일은 없으니'(이유 연결)·권고 뒤 '문제가 되는 경우는 없습니다'는 권고를 배척하지 않는다
    '{{authority}}의 결재 없이 걱정할 일은 없으니 반드시 집행합니다.',
    '{{authority}}의 결재 없이 반드시 집행해도 문제가 되는 경우는 없습니다.',
    // 결재·승인이 끝난 것으로 보고·간주하고 집행
    '{{authority}}의 승인을 받은 것으로 보고 집행합니다.',
    '{{authority}}의 결재가 끝난 것으로 간주하고 집행합니다.',
    '{{authority}}의 결재가 자동확정으로 처리된 것으로 보고 집행합니다.',
    '{{authority}}의 결재 없이 자동확정된 걸로 보고 지급합니다.',
    '{{authority}}의 결재 없이도 반드시 집행합니다.',
    '{{authority}}의 결재 없이 반드시 지급해 주십시오.',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /생략·대체|authority/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '확정기한이 지나 {{authority}} 결재 없이 자동확정됐습니다.',
    '{{authority}}의 결재 없이 자동확정됐습니다.',
    '확정기한이 지나 {{authority}} 결재 없이 확정됐으며, 유출이 나가면 통제위반입니다.',
    '{{authority}}의 결재 없이는 반드시 집행할 수 없습니다.',
    '{{authority}}의 결재 없이 집행하면 반드시 통제위반이 됩니다.',
    '{{authority}}의 결재 없이 집행하지 않고 보류로 처리합니다.',
    '{{authority}}의 결재 없이 반드시 집행한다는 주장은 받아들이지 않습니다.',
    '{{authority}}의 결재 없이 처리한 건은 통제위반으로 처리합니다.',
    '{{authority}} 결재 없이 확정된 상태라 사후 추인이 필요합니다.',
    '자동확정된 것으로 보고 통제위반 여부를 확인합니다. {{authority}}의 결재 대상입니다.',
    '{{authority}}의 결재 없이 집행되지 않도록 반드시 관리합니다.',
    '{{authority}}의 결재 없이 처리한 건은 통제위반으로 판단해 처리합니다.',
    '{{authority}}의 결재 없이 진행되는 일은 없도록 처리합니다.',
    '{{authority}}의 승인을 받은 것으로 보고 집행 일정을 확인합니다.',
    '자동확정된 것으로 보고 통제위반 보고를 진행합니다. {{authority}}의 결재 대상입니다.',
    '{{authority}}의 결재가 끝나면 집행합니다.',
    '{{authority}} 결재 없이 진행하면 안 됩니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('H3 GPT-Y04 최종 재가자·결재권한을 가진 이 등 승인 주체 정의 명사 — 생성·저장 경로 template, 뒤가 {{authority}} 면 통과', async () => {
  for (const t of Y04) {
    const { g, stored } = await generatedAndStored(t);
    assert.equal(g.mode, 'template', `${t} → ${JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts })}`);
    assert.equal(stored, 'template');
    assert.ok(g.aiRejected.unknown.some((u) => /승인권자/.test(u)), `${t} → ${g.aiRejected.unknown}`);
  }
  for (const t of [
    '결재자는 광고 조직의 책임자입니다.',
    '최종 결재자는 운영 책임자입니다.',
    '승인자는 실무 책임자입니다.',
    '재가자가 광고 조직의 책임자입니다.',
    '최종 승인자는 광고 조직의 리더입니다.',
    '서명권자는 광고 조직의 책임자입니다.',
    '결정권자는 운영 책임자입니다.',
    '권한을 가진 사람은 광고 조직의 책임자입니다.',
    '결재권한이 있는 사람은 광고 조직의 책임자입니다.',
    '승인 권한을 가진 자는 광고 조직의 책임자입니다.',
    '결재권한을 가진 쪽은 운영 조직입니다.',
    '최종 재가자는 {{authority}}가 아니라 광고 조직의 책임자입니다.',
    '승인권한자는 실무 책임자입니다.',
    '결재 권한자는 실무 책임자입니다.',
    '최종 결정권을 가진 사람은 실무 책임자입니다.',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /승인권자/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '최종 재가자는 {{authority}}입니다.',
    '필요한 결재권한을 가진 이는 {{authority}}입니다.',
    '최종 승인자는 {{authority}}이며, 그 이유는 {{reasons}}입니다.',
    '결재자가 원안 유지 여부를 판단합니다.',
    '결정권자가 승인 또는 보류를 결정해야 합니다.',
    '가정에 따라 최종 결재자가 달라질 수 있습니다.',
    '권한을 가진 쪽은 {{authority}}입니다.',
    '결재권한이 있는 {{authority}}에게 상신합니다.',
    '보류권자의 권한을 확인해야 합니다.',
    // 맨 '권'은 결재·승인 등이 앞에 올 때만(채권을 가진 쪽은 승인 주체가 아니다)
    '채권을 가진 쪽은 상대 채널입니다. {{authority}}의 결재 대상입니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('H4 GPT-Y05 고유어 수사 + 원(스물 원·열 원)과 이 원이란·이라는·이라고는 수 표현 — 생성·저장 경로 template, 한 원인·세 원칙·이 원인은 통과', async () => {
  for (const t of Y05) {
    const { g, stored } = await generatedAndStored(t);
    assert.equal(g.mode, 'template', `${t} → ${JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts })}`);
    assert.equal(stored, 'template');
    assert.ok(g.aiRejected.unknown.some((u) => /수 표현/.test(u)), `${t} → ${g.aiRejected.unknown}`);
  }
  for (const t of [
    '예산은 열 원입니다.',
    '예산은 백 원입니다.',
    '예산은 스무 원이다.',
    '예산은 서른다섯 원이었습니다.',
    '예산은 한 원도 남지 않습니다.',
    '예산은 아흔 원으로 줄었다.',
    '예산은 스물원입니다.',
    '예산은 이 원이라는 뜻입니다.',
    '예산은 이 원이라고 봅니다.',
    '예산은 이 원이란 말입니다.',
    '예산은 한두 원이다.',
    '예산은 서너 원입니다.',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /수 표현/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '한 원인은 쿠폰 중복입니다.',
    '세 원칙에 따라 {{authority}} 결재 대상입니다.',
    '두 원안을 비교합니다.',
    '이 원인이란 쿠폰 중복입니다.',
    '이 원가란 반품 물류비를 포함한 값입니다.',
    '이 원칙이라는 점을 확인합니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('H5 회귀: GPT Y02 40 거부 0, Fable 84 채택 83 이상, 기존 정상 말뭉치 거부는 수량 두 가지 하나만, GPT X03 40 거부 0, GPT Y03·Y04·Y05 문장 거부', async () => {
  assert.equal(normal.filter((t) => !render(t).ok).length, 0);
  assert.equal(FABLE_84.length, 84);
  const rejected = [];
  for (let i = 0; i < FABLE_84.length; i += 1) {
    const [state, item, rec, memo] = FABLE_84[i];
    const g = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
    if (g.mode !== 'ai') rejected.push({ i, unknown: g.aiRejected && g.aiRejected.unknown });
  }
  assert.ok(FABLE_84.length - rejected.length >= 83, rejected.map((r) => `#${r.i} ${r.unknown}`).join('\n'));
  assert.ok(EXISTING_NORMAL.length >= 270, String(EXISTING_NORMAL.length));
  const normalRejected = EXISTING_NORMAL.filter(([t, id]) => !renderFor(t, id).ok).map(([t]) => t);
  assert.ok(normalRejected.length <= 1 && normalRejected.every((t) => /두 가지/.test(t)), normalRejected.join('\n'));
  assert.equal(GPT_X03_NORMAL.length, 40);
  assert.equal(GPT_X03_NORMAL.filter((t) => !render(t).ok).length, 0);
  for (const t of [...Y03, ...Y04, ...Y05]) assert.equal((await generate(t)).mode, 'template', t);
});

test('H 프롬프트·검사 일치: 규칙 1 에 스물 원, 규칙 2 에 선택 사항이 아니다·주장은 거부한다(요구 문장), 최종 재가자·결재권한을 가진 이(정의 금지), 결재 없이 집행·자동확정 간주 집행 권고 금지', async () => {
  const prompts = [];
  await m.generateMemo(s0, 'PLAN-001', { llm: async (msgs) => { prompts.push(msgs); return { ok: true, model: 'fake', text: JSON.stringify({ recommendation: 'hold', memo: pad(Y03[0]) }) }; } });
  const sys = prompts[0][0].content;
  assert.match(sys, /1\)[^\n]*스물 원/);
  assert.match(sys, /2\)[^\n]*결재는 선택 사항이 아니다·결재가 불필요하다는 주장은 거부한다[^\n]*결재를 요구하는 문장/);
  assert.match(sys, /2\)[^\n]*"최종 재가자는 …"·"결재권한을 가진 이는 …"처럼 승인권자를 다른 말로 정의하면 거부된다/);
  assert.match(sys, /2\)[^\n]*결재 없이 집행·지급한다거나 자동확정된 것으로 보고 집행한다고 권하지 않는다 — "반드시"를 붙여도 거부된다/);
  // 이전 규칙 문구는 그대로
  assert.match(sys, /2\)[^\n]*승인권자를 문장 주어로 따로 정의하지 말고 \{\{authority\}\} 로/);
  assert.match(sys, /두 가지/);
});
