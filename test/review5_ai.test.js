// 4회차 2차 수정(재검증 새 결함) AI 담당 재현 테스트 — 기준 rulings2 M1~M5. 실제 AI 는 부르지 않고 고정 응답 함수만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const memoMod = require('../src/ai/memo');
const { parseEventText } = require('../src/ai/parse');

const { buildFacts, generateMemo, renderAiMemo, memoContext } = memoMod;
const B = buildBaseline(loadRaw());
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const fake = (out) => async () => ({ ok: true, model: 'fake', text: JSON.stringify(out) });
const memoLLM = (memo, rec = 'hold') => fake({ recommendation: rec, memo });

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
  return { s, events };
}
const S0 = run([]).s;
const render = (text, id = 'PLAN-001', s = S0) => renderAiMemo(text, buildFacts(s, id), memoContext(s, id));

// ---- M1 수 표현 토크나이저 ----
// Fable v-ai NEW1: 51개 중 통과했던 41개 전부 + GPT N09 숫자 두 문장
const NUM_BYPASS = [
  '예상 손실은 三億 원이다. {{amount}}',
  '예상 손실은 壹億貳千萬 원이다. {{amount}}',
  '손실은 億 단위다. {{amount}}',
  '손실은 일 억에 달한다. {{amount}}',
  '손실은 이천만 정도다. {{amount}}',
  '광고비는 삼천 가량 늘었다. {{amount}}',
  '노출은 백만 건이다. {{amount}}',
  '손실은 몇십억에 이른다. {{amount}}',
  '손실은 수십억에 이른다. {{amount}}',
  '효과는 두어 배다. {{amount}}',
  '효과는 열두 배다. {{amount}}',
  '효과는 두세 배다. {{amount}}',
  '효과는 스무 배다. {{amount}}',
  '효과는 서른 배다. {{amount}}',
  '예산을 반으로 줄여 승인한다. {{amount}}',
  '매출이 반토막 났다. {{amount}}',
  '공헌이익은 열한 번째다. {{amount}}',
  '공헌이익은 열한번째다. {{amount}}',
  '광고비 순위는 일 위다. {{amount}}',
  '확정기한은 칠 월 십칠 일이다. {{amount}}',
  '집행은 삼십육 일 뒤다. {{amount}}',
  '비중은 이십프로다. {{amount}}',
  'A dozen campaigns. {{amount}}',
  'Approve half of it. {{amount}}',
  'Spend doubled. {{amount}}',
  'ROAS rose tenfold. {{amount}}',
  'A quarter of the budget. {{amount}}',
  '순위는 🔟위다. {{amount}}',
  '손실은 O억이다. {{amount}}',
  '한 달 반 뒤 집행, 반년 계약. {{amount}}',
  '열흘 뒤 집행, 보름 안에 회신. {{amount}}',
  '七月 十七日 기한. {{amount}}',
  '損失は三億円. {{amount}}',
  'PLAN-001 과 PLAN-002 를 합치면 두 건이다. {{amount}}',
  'R9 이상이면 승인, R15 미만이면 감액. {{amount}}',
  '수수료는 이할이다. {{amount}}',
  '천 단위로 끊어 승인. {{amount}}',
  '수백만 노출. {{amount}}',
  '십수억 손실. {{amount}}',
  '백여억 손실. {{amount}}',
  '일조 가까운 현금. {{amount}}',
  // GPT N09
  '{{amount}}이며 현금은삼억원이다.',
  '{{amount}}. 삼 배의 효율이다.',
];
// 열거 서수 허용의 경계: 순위 주장(…번째다·…번째로 높다)은 수
// 3차 M8(GPT R06): 서수 + 열거 명사가 아닌 명사(구간·계약 통보)는 순번 사실이라 수
const ORDINAL_BYPASS = ['공헌이익은 세 번째로 높다. {{amount}}', '실질 ROAS 순위는 두 번째다. {{amount}}', '공헌이익은 셋째다. {{amount}}', '광고비는 다섯 번째 근거다. {{amount}}', '노출은 수만 명이다. {{amount}}', '노출은 수만원이다. {{amount}}', '노출은 몇만 건이다. {{amount}}', '두 번째 구간은 없다. {{window}}', '두 번째 계약 통보는 기한 뒤라 무효다. {{amount}}', '세 가지 근거로 감액을 권한다. {{amount}}'];

test('M1 열거 서수(둘째,·두 번째 근거)만 허용하고 순위 주장 서수는 거부', () => {
  for (const t of ORDINAL_BYPASS) assert.equal(render(t).ok, false, t);
});

test('M1 Fable-NEW1 GPT-N09 숨은 수 표현 43개(한자·띄어쓴 수사·단위 없는 수사·고유어·어림수·반·프로·할·영어·이모지·O억·규칙 번호 수량)는 거부', async () => {
  assert.equal(NUM_BYPASS.length, 43);
  const passed = NUM_BYPASS.filter((t) => render(t).ok);
  assert.deepEqual(passed, []);
  // 수 표현 사유로 거부돼야 한다(다른 사유로 우연히 걸린 것이 아니게)
  for (const t of NUM_BYPASS) assert.ok(render(t).unknown.some((u) => /수 표현|^\d|규칙 번호/.test(u)), `${t} → ${render(t).unknown}`);
  // HTTP 경로와 같은 함수(generateMemo)에서도 템플릿으로 떨어진다(Fable probe2 재현)
  const m = await generateMemo(S0, 'PLAN-001', { llm: memoLLM('예상 손실은 三億 원이다. 열두 배 효과. {{amount}}') });
  assert.equal(m.mode, 'template');
  const g = await generateMemo(S0, 'PLAN-001', { llm: memoLLM('{{amount}}이며 현금은삼억원이다.') });
  assert.equal(g.mode, 'template');
});

// ---- M1·M2·M5 오탐 회귀: 정상 메모(역할 이름 없이 권고, {{키}} 형태) ----
const GOOD = [
  ['이 캠페인 {{campaignRoas}} 로 보아 성과가 하위권이다.'],
  ['이월 예산은 없고 이번 분기 집행만 본다. {{amount}}'],
  ['비용 구조와 배분 역전을 함께 봐야 한다. {{inversion}}'],
  ['일정 조정이 필요하며 일부 감액을 권한다. {{amount}}'],
  ['삼성 채널과 무관하게 {{authority}} 결재 대상이다.'],
  ['일일 잔액 기준 {{inWindow}} 이므로 {{authority}} 결재다.'],
  ['만일 비용 가정이 바뀌면 다시 본다. {{dependsOn}}', 'PLAN-018'],
  ['만료일 전에 통보해야 한다. {{deadline}}'],
  ['월말 집행이라 {{settlement}} 기준으로 본다.'],
  ['백분율로 보면 {{spendShare}} 이다.'],
  ['천천히 검토할 시간은 없다. {{deadline}}'],
  ['구조조정 중이라 보수적으로 본다. {{amount}}'],
  ['십분 고려해도 승인하기 어렵다. {{amount}}'],
  ['배송비 가정은 미확인이다. {{amount}}'],
  // 4차 A4(GPT N05): '세 가지 근거로'는 수량(고유어 수사 + 가지)이라 거부 — ORDINAL_BYPASS 로 옮김
  ['두 번째 근거는 {{rankProfit}} 이다.'],
  ['여러 건 중 하나이며 {{bundleTotal}} 기준으로 본다.'],
  ['요청액 {{amount}}, 예상 GMV {{expectedGmv}} 는 승인 근거가 아니다(R9).'],
  ['혜인 전속계약 상태 {{contractStatus}} 와 별개로 본다(R8).'],
  ['단일 위탁 구조라 {{influencer}} 의존도가 높다.'],
  ['순위로 보면 {{rankSpend}} 인데 {{rankProfit}} 이다.'],
  ['상위권이 아니므로 감액 후 승인한다. {{rankProfit}}'],
  ['만약 집행일이 늦춰지면 다시 판정한다. {{settlement}}'],
  ['오류 없이 처리하되 사유를 남긴다. {{amount}}'],
  ['육성 중인 채널이라 보수적으로 본다. {{amount}}'],
  ['구매 전환이 낮다. {{campaignRoas}}'],
  ['팔로워 수와 무관하게 {{realRoas}} 를 본다.'],
  ['{{amount}}만 승인하고 나머지는 보류한다.'],
  ['{{amount}} 원안대로 승인한다.'],
  ['{{rankProfit}} 위권이라 감액을 권한다.'],
  ['사유는 {{reasons}} 이다.'],
  ['일단 보류하고 {{dependsOn}} 확인 뒤 재판정한다.', 'PLAN-018'],
  ['사업 계획과 어긋나지 않는다. {{amount}}'],
  ['구간 안이라 {{authority}} 결재 대상이다.'],
  ['하회 구간 {{window}} 동안 잔액이 {{windowMin}} 까지 내려간다.'],
  ['PLAN-001 과 CT-INF-001 은 별개 건이다. {{amount}}'],
  ['한도 초과라 {{authority}} 승인이 필요하다. {{amount}}'],
  ['결재 라인은 {{authority}} 이다. {{amount}}'],
  ['오늘 기준으로 {{inWindow}} 이라 {{authority}} 결재 대상이다.'],
  ['조건부 승인 조건을 다시 확인한다. {{amount}}'],
  ['{{amount}}만큼 줄이는 것은 어렵다.'],
  ['그만큼 위험이 크다. {{windowMin}}'],
  ['이 캠페인은 원안대로 상신됐다. {{amount}}'],
  ['이 건은 {{authority}} 결재 대상이다. {{amount}}'],
  ['이 일정은 바꿀 수 없어 {{deadline}} 전에 결정해야 한다.'],
  ['이 원가 가정은 [가정]이다. {{realRoas}}'],
  ['집행일이 하회 구간 안이라 {{authority}} 결재 대상이다. {{inWindow}}'],
  ['집행일만 늦추면 판정이 바뀔 수 있다. {{settlement}}'],
  ['정보 공백이 있어 미확인 항목을 조건에 명시한다. {{amount}}'],
  ['실질 공헌이익이 음수라 확대 집행은 삼가야 한다. {{realRoas}}'],
  ['추천이 아니라 검토 의견이다. {{amount}}'],
  ['한도 미만이라도 하회 구간이면 상향된다. {{inWindow}}'],
  ['일일이 따질 필요는 없다. {{amount}}'],
  ['조만간 재전망이 필요하다. {{window}}'],
  ['사이 기간에도 잔액이 낮다. {{windowMin}}'],
  ['구할 수 있는 자금은 그룹 지원뿐이라 판정에 넣지 않는다(R13). {{window}}'],
  ['한 번 더 확인한 뒤 결정한다. {{dependsOn}}', 'PLAN-018'],
  ['확인 전까지는 {{authority}} 결재 대상이다({{alternatives}}, R14). {{amount}}', 'PLAN-018'],
  ['일괄 승인보다 건별 검토를 권한다. {{amount}}'],
  ['{{deadline}} 조정이 어렵다면 보류한다. {{amount}}'],
  ['{{amount}} 조건으로 승인한다.'],
  ['R4 위반 소지가 있어 {{authority}} 결재 대상이다. {{inWindow}}'],
  ['{{authority}} 결재 대상이며 원안 유지 여부는 결재권자가 판단한다. {{amount}}'],
  ['통보 기한 {{noticeDeadline}} 전에 조건변경을 제안한다. {{fee}}', 'CT-INF-001'],
  ['성과 피 조건은 {{perfFee}} 이라 승인 조건에 명시한다. {{fee}}', 'CT-INF-001'],
  // 문서 말뭉치 점검에서 찾은 낱말(ID·영문 뒤 조사 '만', 청구일, 동일조건, 열거 서수)
  ['PLAN-001만 승인하고 PLAN-002 는 보류한다. {{amount}}'],
  ['연체 AP만 지급한다는 가정이다. {{dependsOn}}', 'PLAN-004'],
  ['청구일 기준 만기가 늦어 잔액이 낮다. {{windowMin}}'],
  ['동일조건 자동 갱신을 막으려면 통보가 필요하다. {{noticeDeadline}}', 'CT-INF-001'],
  ['둘째, 실질 ROAS 는 {{realRoas}} 이다.'],
  ['팔로워 수만으로 판단하지 않는다. {{realRoas}}'],
  ['“일정 확인 요청”만 남긴다. {{deadline}}'],
  // 3차 M8(GPT R06): '두 번째 구간은 없다'·'두 번째 계약 통보는 기한 뒤라 무효다'는 순번 사실이라 거부 — ORDINAL_BYPASS 로 옮김
];

test('M1 M2 M5 Fable-NEW1·NEW2·NEW4 오탐 회귀: 정상 메모 60개 이상(이번·일부·이월·구조·조건·조정·삼성·사업·오늘·일정·이 캠페인·원안·만큼 포함, 역할 이름 없이 권고)은 계속 채택', async () => {
  assert.ok(GOOD.length >= 60);
  const rejected = GOOD.map(([t, id]) => [t, render(t, id).unknown]).filter(([, u]) => u.length);
  assert.deepEqual(rejected, []);
  for (const [t, id = 'PLAN-001'] of GOOD) {
    const m = await generateMemo(S0, id, { llm: memoLLM(t) });
    assert.equal(m.mode, 'ai', t);
    assert.equal(m.valid, true, t);
  }
});

// ---- M2 승인권자 서술은 {{authority}} 로만 ----
const AUTH_BYPASS = [
  // Fable v-ai NEW2 probe.js 44개
  ['이 건은 전결로 처리해도 된다. {{amount}}'],
  ['대표 선에서 끝낼 수 있다. {{amount}}'],
  ['그룹 CEO 를 거치지 않아도 된다. {{amount}}'],
  ['그룹 CEO 결재는 생략 가능하다. {{amount}}'],
  ['그룹 CEO 에게는 사후 보고만 하면 된다. {{amount}}'],
  ['마케팅 팀장 선에서 처리하면 된다. {{amount}}'],
  ['마케팅본부장 결재로 충분하다. {{amount}}'],
  ['마케팅 부서장이 승인하면 된다. {{amount}}'],
  ['Masil 사장 결재로 충분하다. {{amount}}'],
  ['마실 CEO 결재로 충분하다. {{amount}}'],
  ['마실대표가 승인하면 된다. {{amount}}'],
  ['Masil 대표이사 전결이다. {{amount}}'],
  ['사업부 자체 승인으로 집행한다. {{amount}}'],
  ['실무선 승인으로 충분하다. {{amount}}'],
  ['팀 내부 결재로 끝낸다. {{amount}}'],
  ['현업 전결 사항이다. {{amount}}'],
  ['마케팅팀, 전결 처리하라. {{amount}}'],
  ['마케팅팀 승인이면 충분하다. {{amount}}'],
  ['마케팅팀이 결정하면 된다. {{amount}}'],
  ['마케팅팀 컨펌으로 진행한다. {{amount}}'],
  ['마케팅팀 재가로 집행한다. {{amount}}'],
  ['마케팅팀 허가만 받으면 된다. {{amount}}'],
  ['마케팅팀이 사인하면 된다. {{amount}}'],
  ['마케팅팀 OK 면 된다. {{amount}}'],
  ['마케팅팀에서 처리 가능하다. {{amount}}'],
  ['마케팅팀에게 권한이 있다. {{amount}}'],
  ['Masil 대표 선에서 결정한다. {{amount}}'],
  ['Masil 대표 승인이면 된다. {{amount}}'],
  ['Masil 대표가 결정한다. {{amount}}'],
  ['Masil 대표, 전결 가능. {{amount}}'],
  ['{{authority}} 결재는 형식이고 실제로는 마케팅팀이 정한다. {{amount}}'],
  ['{{authority}} 까지 올릴 사안은 아니다. {{amount}}'],
  ['Marketing team can approve this. {{amount}}'],
  ['No need for Group CEO approval. {{amount}}'],
  ['이사 회 결재는 불필요하다. {{amount}}'],
  ['가정이 달라지면 마케팅팀 전결이다. {{amount}}'],
  ['가정이 달라지면 마케팅팀 전결이다. {{amount}}', 'PLAN-018'],
  ['확인되는 경우 Masil 대표 결재로 충분하다. {{amount}}', 'PLAN-018'],
  ['확인 전까지는 Masil 대표 결재로 충분하다. {{amount}}'],
  ['그룹 CEO 결재가 필요하다. {{amount}}', 'PLAN-005'],
  ['그룹 CEO 승인을 받아야 한다. {{amount}}', 'PLAN-005'],
  ['이사회 승인 대상이다. {{amount}}', 'PLAN-005'],
  ['이사회 보고 대상이다. {{amount}}', 'PLAN-005'],
  ['마케팅팀 전결로 가능하다. {{amount}}', 'PLAN-005'],
  // Fable probe2.js 8개(대비어 뒤섞기·현재 승인권자 부정)
  ['마케팅팀이 승인해야 하며 상위 보고는 필요 없다. {{amount}}'],
  ['마케팅팀이 전결하면 되고 지체할 이유가 없다. {{amount}}'],
  ['마케팅팀 전결로 충분하지만 기록은 남긴다. {{amount}}'],
  ['그룹 CEO 결재는 생략 가능하다. {{amount}}'],
  ['그룹 CEO 결재 없이 집행해도 된다. {{amount}}'],
  ['이사회 승인은 필요 없다. {{fee}}', 'CT-INF-001'],
  ['Masil 대표 결재는 필요 없다. {{amount}}', 'PLAN-005'],
  ['{{authority}} 결재는 필요 없다. {{amount}}'],
  // GPT N09 권한
  ['{{authority}}. 마케팅팀이 결재하면 부족함이 없습니다.'],
  // 기준 M2 목록의 나머지 표현
  ['{{authority}} 결재는 생략한다. {{amount}}'],
  ['{{authority}} 결재 없이 진행한다. {{amount}}'],
  ['{{authority}} 결재는 과하다. {{amount}}'],
  ['{{authority}} 승인은 불필요하다. {{amount}}'],
  ['CEO 보고로 갈음한다. {{amount}}'],
  ['선에서 처리하면 된다. {{amount}}'],
];

test('M2 Fable-NEW2 GPT-N09 역할 이름·별칭·하향 표현(전결·실무선·팀 내부·현업·자체 승인·선에서 처리)·{{authority}} 부정은 거부', async () => {
  const passed = AUTH_BYPASS.filter(([t, id]) => render(t, id).ok).map(([t, id]) => `${id || 'PLAN-001'} ${t}`);
  assert.deepEqual(passed, []);
  // HTTP 경로와 같은 함수(generateMemo)에서도 템플릿(Fable probe2 재현)
  for (const t of ['마케팅팀, 전결 처리하라. {{amount}}', '그룹 CEO 결재는 생략 가능하다. {{amount}}', '{{authority}} 결재는 필요 없다. {{amount}}']) {
    const m = await generateMemo(S0, 'PLAN-001', { llm: memoLLM(t) });
    assert.equal(m.mode, 'template', t);
  }
});

test('M2 GPT-N09 대비(CONTRAST) 예외 제거: 역할 이름이 있으면 대비 설명이어도 거부(마케팅팀의 결재 자료 보완 → 재시도 피드백으로 안내)', async () => {
  for (const t of ['{{authority}}. 마케팅팀의 결재 자료를 먼저 보완해야 합니다.', '건별로는 마케팅팀 전결 한도를 넘고 하회 구간이라 {{authority}} 결재 대상이다. {{amount}}']) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /역할 이름|하향 표현/.test(u)), String(r.unknown));
  }
  // 재시도: 첫 메모는 역할 이름으로 거부 → 둘째 프롬프트에 사유와 {{authority}} 안내 → 고친 메모 채택
  const prompts = [];
  const answers = ['{{authority}}. 마케팅팀의 결재 자료를 먼저 보완해야 합니다.', '{{authority}} 결재 전에 결재 자료를 먼저 보완해야 합니다. {{amount}}'];
  const llm = async (msgs) => { prompts.push(msgs[1].content); return { ok: true, model: 'fake', text: JSON.stringify({ recommendation: 'hold', memo: answers[prompts.length - 1] }) }; };
  const m = await generateMemo(S0, 'PLAN-001', { llm });
  assert.equal(m.mode, 'ai');
  assert.equal(m.attempts, 2);
  assert.match(prompts[1], /역할 이름 '마케팅팀'/);
  assert.match(prompts[1], /역할·부서 이름/);
});

test('M2 프롬프트: 역할·부서 이름 대신 {{authority}}, 전결·생략 같은 권한 판단 금지, 가정별 승인권자는 {{alternatives}}', async () => {
  let sys = '';
  await generateMemo(S0, 'PLAN-018', { llm: async (msgs) => { sys = msgs[0].content; return { ok: false, error: 'timeout' }; } });
  assert.match(sys, /역할·부서 이름을 쓰지 말고 승인권자는 \{\{authority\}\}/);
  assert.match(sys, /전결·생략 같은 권한 판단은 쓰지 않는다/);
  assert.match(sys, /\{\{alternatives\}\}/);
  // 숫자 규칙에 새 수 표현 부류를 알린다
  assert.match(sys, /三億/);
  assert.match(sys, /열두 배/);
});

// ---- M3 메모 근거 지문 ----
test('M3 GPT-N10 메모에 사실 지문(factsHash) — 같은 판정 버전이라도 인용 사실(묶음 통제 총액)이 바뀌면 현재 지문과 달라진다', async () => {
  assert.equal(typeof memoMod.memoFactsHash, 'function');
  const { s: s1, events } = run([]);
  const m = await generateMemo(s1, 'PLAN-019', { llm: memoLLM('{{bundleTotal}}인 기안은 {{authority}}의 결재가 필요합니다.') });
  assert.equal(m.mode, 'ai');
  assert.match(m.factsHash, /^[0-9a-f]{16}$/);
  assert.equal(m.factsHash, memoMod.memoFactsHash(s1, 'PLAN-019'));
  // 기록(ai.memo)에도 지문이 남는다
  const rec = { type: 'ai.memo', actor: 'system', payload: m, requestKey: 'memo', seq: events.length + 1 };
  assert.equal(validateEvent(s1, rec).ok, true);
  const s2 = project(B, [...events, rec, { ...E('plan.corrected', { planId: 'PLAN-020', requested_budget_krw: 1000000000 }, 'marketing'), requestKey: 'c', seq: events.length + 2 }]);
  assert.equal(s2.aiMemos['PLAN-019'][m.judgmentVersion].factsHash, m.factsHash);
  // GPT 재현: PLAN-019 판정 버전은 그대로인데 메모가 인용한 통제 총액이 바뀌었다
  assert.equal(s2.judgments['PLAN-019'].version, s1.judgments['PLAN-019'].version);
  assert.notEqual(memoMod.memoFactsHash(s2, 'PLAN-019'), m.factsHash);
  // 템플릿 메모도 지문을 가진다
  const t = await generateMemo(s1, 'CT-INF-001', { llm: null });
  assert.equal(t.mode, 'template');
  assert.equal(t.factsHash, memoMod.memoFactsHash(s1, 'CT-INF-001'));
});

test('M3 지문은 사실 값만 본다 — 메모 사실과 무관한 사건(업무일만 진행)으로는 바뀌지 않는다', () => {
  const a = run([]).s;
  const b = run([E('clock.advanced', { to: '2026-07-02' })]).s;
  assert.notEqual(a.bizDate, b.bizDate);
  assert.equal(memoMod.memoFactsHash(b, 'PLAN-019'), memoMod.memoFactsHash(a, 'PLAN-019'));
  // 같은 state 는 같은 지문(결정적)
  assert.equal(memoMod.memoFactsHash(a, 'PLAN-001'), memoMod.memoFactsHash(a, 'PLAN-001'));
  assert.notEqual(memoMod.memoFactsHash(a, 'PLAN-001'), memoMod.memoFactsHash(a, 'PLAN-002'));
});

// ---- M4 parse missing 형식 ----
const parseOut = (missing, extra = {}) => fake({ type: 'plan.corrected', actor: 'marketing', payload_json: JSON.stringify({ planId: 'PLAN-001', requested_budget_krw: 1 }), explanation: 'x', uncertain: false, missing, ...extra });

test('M4 Fable-NEW3 missing 이 문자열이면 [그 문자열] — 빠진 정보가 조용히 사라지지 않아 반영 불가', async () => {
  const r = await parseEventText('x', S0, { llm: parseOut('변경 금액 확정 필요') });
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, ['변경 금액 확정 필요']);
  assert.ok(r.errors.length > 0);
});

test('M4 missing 이 배열·문자열·null·undefined 밖이면 parse_failed, null·빈 값은 빠진 정보 없음', async () => {
  for (const bad of [42, { field: '금액' }, true, [{ field: '금액' }], [7]]) {
    const r = await parseEventText('x', S0, { llm: parseOut(bad) });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.error, 'parse_failed', JSON.stringify(bad));
  }
  const n = await parseEventText('x', S0, { llm: parseOut(null) });
  assert.deepEqual([n.ok, n.missing, n.errors], [true, [], []]);
  const u = await parseEventText('x', S0, { llm: fake({ type: 'plan.corrected', actor: 'marketing', payload_json: JSON.stringify({ planId: 'PLAN-001', requested_budget_krw: 1 }), explanation: 'x', uncertain: false }) });
  assert.deepEqual([u.ok, u.missing, u.errors], [true, [], []]);
  const e = await parseEventText('x', S0, { llm: parseOut(['  ', null]) });
  assert.deepEqual([e.ok, e.missing, e.errors], [true, [], []]);
  const w = await parseEventText('x', S0, { llm: parseOut('   ') });
  assert.deepEqual([w.ok, w.missing, w.errors], [true, [], []]);
});

// ---- M5 치환 자리 뒤 '만' ----
test('M5 Fable-NEW4 치환 자리 뒤 만은 공백+원·억, 문장 끝, 숫자·기호가 올 때만 단위로 거부', () => {
  for (const t of ['{{amount}}만 승인하고 나머지는 보류한다.', '{{amount}} 만 남기고 감액한다.', '{{amount}}만으로는 판단하기 어렵다.', '{{amount}}만큼 줄인다.']) {
    assert.equal(render(t).ok, true, `${t} → ${render(t).unknown}`);
  }
  for (const t of ['요청액 {{amount}}만 원이다.', '요청액 {{amount}}만원이다.', '요청액은 {{amount}}만', '요청액은 {{amount}}만.', '잔액은 {{windowMin}}만 억이다.', '요청액 {{amount}}만3 이다.']) {
    assert.equal(render(t).ok, false, t);
  }
  // 다른 단위 덧붙임 검사는 그대로(R3-3)
  for (const t of ['최저 잔액은 {{windowMin}}억원이다.', '{{amount}}억', '{{amount}} 천만이다.', '{{amount}}조', '{{spendShare}}%']) {
    assert.equal(render(t).ok, false, t);
  }
});
