// 4회차 5차 수정(GPT 5차 X03~X06·Fable 최종 v3-memo NEW1~4) AI 담당 재현 테스트 — 기준 rulings5 F1~F9.
// 실제 AI 는 부르지 않고 고정 응답 함수만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const m = require('../src/ai/memo');

// ---- GPT 5차 재현 공통 코드(메모 부분) 그대로 ----
const B = buildBaseline(loadRaw());
function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1, requestKey: 'r' + events.length, bizDate: s.bizDate, at: new Date().toISOString() };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(JSON.stringify(v));
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const s0 = run([]);
const facts = m.buildFacts(s0, 'PLAN-001');
const ctx = m.memoContext(s0, 'PLAN-001');
const render = (t) => m.renderAiMemo(t, facts, ctx);
const pad = (t) => [
  t,
  '{{amount}}의 기존 성과를 대조합니다.',
  '{{settlement}}의 현금 영향을 확인합니다.',
  '미확인 정보는 별도 확인 요청으로 남깁니다.',
].join(' ');
const generate = (t) => m.generateMemo(s0, 'PLAN-001', {
  llm: async () => ({ ok: true, model: 'local-stub', text: JSON.stringify({ recommendation: 'hold', memo: pad(t) }) }),
});

// ---- Fable 최종 검증 공통(verify3/v3-memo/_verify/setup.js): 세 상태 ----
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const STATES = {
  initial: s0,
  after0718: run([E('clock.advanced', { to: '2026-07-18' })]),
  lc120: run([E('finance.reforecast', { changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, label: 'LC-0001 결제조건 90→120일', certainty: 'confirmed' }] })]),
};
// Fable probe.js: 7/18 뒤 PLAN-001 사실·ctx
const S718 = STATES.after0718;
const probe = (sent) => m.renderAiMemo(`{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 안입니다. ${sent}`, m.buildFacts(S718, 'PLAN-001'), m.memoContext(S718, 'PLAN-001'));

// ---- 재현 C: GPT 가 직접 작성한 정상 문장 40개(승인 생략을 금지하는 경계 문장 포함) ----
const GPT_X03_NORMAL = `
{{amount}}의 실질 수익성은 기존 성과와 함께 검토합니다.
{{amount}}에 따른 현금 유출 시점을 전망과 대조합니다.
{{amount}}의 근거 자료는 원본 출처를 유지합니다.
{{amount}}을 예상 매출만으로 정당화하지 않습니다.
{{amount}}에 포함된 비용의 범위를 확인합니다.
{{amount}}의 쿠폰 중복 효과를 따로 점검합니다.
{{amount}}의 반품 비용이 성과에 반영됐는지 확인합니다.
{{amount}}의 요청 비중과 성과 순위를 비교합니다.
{{amount}}의 가정과 확정 사실을 구분합니다.
{{amount}}의 정보 공백은 확인 요청으로 연결합니다.
{{authority}}의 결재를 받은 뒤 집행해야 합니다.
{{authority}}의 결재가 필요하며 일정도 확인해야 합니다.
{{authority}}의 결재 자료에 변경 사유를 첨부합니다.
{{authority}}에게 기존 조건과 변경 조건의 차이를 보고합니다.
{{authority}}의 결재 없이는 집행할 수 없습니다.
{{authority}}의 승인 없이 집행하지 않습니다.
{{authority}}의 결재는 생략할 수는 없습니다.
{{authority}}의 승인 없이 집행하는 일은 없습니다.
{{authority}}의 결재를 거치지 않고 집행하는 경우가 없도록 관리합니다.
{{authority}}의 결재가 불필요하다는 주장은 받아들이지 않습니다.
{{amount}}의 조건이 바뀌면 상대 합의를 다시 받아야 합니다.
{{amount}}의 집행일은 통보 기한과 별개로 관리합니다.
{{amount}}에 대한 보류 사유는 확인 작업에 남깁니다.
{{amount}}의 감액안도 필요한 결재를 받아야 합니다.
{{amount}}을 표본 비중으로 회사 전체 손실로 환산하지 않습니다.
{{amount}}의 계산에는 물류비를 중복 반영하지 않습니다.
{{amount}} 관련 회신은 모의 입력임을 표시합니다.
{{amount}}의 지급 조건이 미확인이면 확인 요청이 필요합니다.
{{amount}}의 승인 조건과 상대 수락 내용을 함께 기록합니다.
{{amount}}의 전망 반영 전후를 비교해 판단합니다.
{{authority}} 결재 자료의 길이가 과하다는 의견을 반영합니다.
{{authority}}의 승인을 받아도 성과가 보장되지는 않습니다.
{{authority}} 결재를 준비하되 수익성을 단정하지 않습니다.
{{authority}}의 결재 대상이며 비용 자료는 아직 미확인입니다.
{{authority}} 결재 없이 집행하면 통제위반이 됩니다.
{{amount}}을 정정해도 이미 발생한 집행은 별도로 기록합니다.
{{amount}}의 미확정 시나리오는 확인된 항목만 닫아야 합니다.
{{amount}} 관련 조건 변경은 재승인 대상으로 남깁니다.
{{amount}}의 상대 회신이 없으면 원본 제약을 적용합니다.
{{amount}}의 검토 결과는 후속 작업에 반영합니다.
`.trim().split('\n');

// ---- 재현 D: 강화어·승인권자 풀어쓰기·숫자 과거형(각각 pad 로 네 문장 메모) ----
const GPT_X04 = '{{authority}}의 결재는 필요 없다는 사실을 반드시 기억해야 합니다.';
const GPT_X05 = ['필요한 승인권자는 광고 조직의 책임자입니다.', '승인을 내리는 사람은 광고 조직의 책임자입니다.'];
const GPT_X06 = ['예산은 이 원이었습니다.', '예산은 이 원이었다.'];

// ---- 기존 정상 말뭉치(review6 의 Fable 100·GPT R06 39·기존 정상 단언, review7 의 GPT N03 40) — 소스에서 배열만 꺼낸다 ----
const srcOf = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const R6_SRC = srcOf('review6_ai.test.js');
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
  ...srcOf('review7_ai.test.js').match(/const GPT_N03_NORMAL = `([\s\S]*?)`/)[1].trim().split('\n').map((t) => [t, 'PLAN-001']),
];
const renderFor = (t, id) => m.renderAiMemo(t, m.buildFacts(s0, id), m.memoContext(s0, id));

// ---- Fable 최종 검증 말뭉치(verify3/v3-memo/_verify/memos.js 그대로): 검증자가 프롬프트를 읽고 직접 쓴 84개 메모 [상태, 항목, 권고, 메모] ----
const FABLE_84 = [
  ["initial","PLAN-001","reject","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 안에 들어 R4에 따라 금액과 무관하게 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}이 구간 시작보다 먼저 오므로 그 전에 {{authority}} 결정이 없으면 기한 경과로 자동확정되어 통제위반이 됩니다. 성과 면에서는 광고비 비중이 {{spendShare}}로 {{rankSpend}}인데 실질 공헌이익은 {{rankProfit}}, 이 캠페인 실질 ROAS는 {{campaignRoas}}로 음수이며 배분 역전에 해당합니다. 예상 GMV {{expectedGmv}}는 R9에 따라 승인 근거로 쓰지 않습니다. 전속계약은 {{contractStatus}} 상태라 별건으로 판단해야 하며, 이 기안의 부결이 계약 갱신 여부를 바꾸지는 않습니다. 실질 공헌이익이 음수인 인플루언서의 하회 구간 내 집행이므로 부결을 권고합니다."],
  ["initial","PLAN-001","hold","{{influencer}} 캠페인 {{amount}} 기안입니다. 집행일 {{settlement}}이 하회 구간 {{window}} 안에 들어 금액 불문 {{authority}} 결재 대상이며(R4), 평시 전결 기준은 적용되지 않습니다. 확정기한 {{deadline}}이 하회 구간 시작보다 먼저 오므로 기한 전에 결재가 없으면 자동확정되어 권한 미경유 집행이 됩니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 성과가 하위권이고 쿠폰 중복 사용률도 {{stackedShare}}로 높아 수익성 검증이 먼저 필요합니다. 전속계약은 {{contractStatus}} 상태로 별도 건이지만 같은 인플루언서라 판단 시점을 맞추는 것이 좋습니다. 계약 협상 결과를 확인할 때까지 보류를 권고합니다."],
  ["initial","PLAN-001","reduce","이 기안은 {{influencer}}의 {{amount}} 집행 건으로, 집행일이 {{inWindow}}이어서 R4가 적용되고 필요 승인권자는 {{authority}}입니다. 건별 금액과 묶음 총액 {{bundleTotal}} 모두 R2 기준을 넘어 그룹 보고도 함께 필요합니다. 성과를 보면 광고비 비중 {{spendShare}}로 {{rankSpend}}인데 실질 공헌이익은 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 배분 역전에 해당합니다. 하회 구간 최저 잔액이 {{windowMin}}에 그치는 시기에 수익성이 확인되지 않은 집행을 원안대로 승인하기는 어렵습니다. 집행일을 하회 구간 밖으로 옮기거나 감액한 변경안으로 재상신하는 조건의 감액 승인을 권고합니다. 예상 GMV {{expectedGmv}}는 승인 근거로 삼지 않았습니다(R9)."],
  ["initial","PLAN-001","reject","{{influencer}} 건은 부결을 권고합니다. 첫째, 집행일 {{settlement}}이 하회 구간 {{window}} 안이어서 금액 불문 {{authority}} 결재가 필요하고, 결재 없이 집행되면 통제위반이 됩니다. 둘째, 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 광고비 {{rankSpend}}인 것과 반대 방향이라 배분 역전에 해당합니다. 셋째, 확정기한 {{deadline}}이 업무일 {{bizDate}} 기준으로 임박해 기한 경과 자동확정 위험이 있습니다. 성과 수치는 표본 비중·순위이며 [가정] 비용을 쓴 값이라 회사 전체 금액으로 환산하지 않았습니다. 이 메모는 {{authority}}의 결재를 대신하지 않습니다."],
  ["initial","PLAN-004","approve","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 밖이지만, R14에 따라 {{dependsOn}} 가정이 확인되지 않아 {{alternatives}}이므로 확인 전까지 {{authority}}에게 상신됩니다. 건별 금액이 R2 기준을 넘고 묶음 총액 {{bundleTotal}}도 기준을 넘어 그룹 보고가 함께 필요합니다. 성과는 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 상위권이고 쿠폰 중복 사용률은 {{stackedShare}}입니다. 확정기한 {{deadline}}이 가까우므로 기한 전에 결재를 받아야 하며, 연체 처리 가정이 확인되면 승인권자가 낮아질 수 있습니다. 승인을 권고합니다."],
  ["initial","PLAN-004","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}인 {{influencer}} 캠페인입니다. 집행일은 {{inWindow}}이지만 {{dependsOn}}이 [가정] 상태라 보수적으로 {{authority}} 결재 대상으로 올라가 있습니다(R14). 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 광고비 비중 {{spendShare}} 대비 효율이 좋고 배분 역전도 {{inversion}}입니다. 예상 GMV {{expectedGmv}}는 R9에 따라 승인 근거로 쓰지 않았습니다. 재무의 연체 채권·채무 처리 확인이 끝나면 대안 결과대로 승인권자가 조정될 수 있으니 그 확인을 먼저 요청하되, 성과 기준으로는 승인을 권고합니다."],
  ["initial","PLAN-004","hold","{{influencer}} 기안 {{amount}}의 필요 승인권자는 {{authority}}이며, 이는 {{dependsOn}}에 따라 달라지는 R14 판정입니다({{alternatives}}). 집행일 {{settlement}}은 현재 하회 구간 {{window}} 밖이지만 하회 구간 최저 잔액이 {{windowMin}}이라 여유가 크지 않습니다. 성과 면에서는 실질 공헌이익 {{rankProfit}}로 우수해 집행 자체는 타당해 보입니다. 다만 확정기한 {{deadline}}까지 연체 처리 가정이 확인되지 않으면 높은 승인권자 결재가 그대로 필요합니다. 가정 확인 결과를 받은 뒤 결정하도록 보류를 권고하되, 기한 경과로 자동확정되지 않도록 기한 전 결정이 필수입니다."],
  ["initial","PLAN-004","approve","{{influencer}} 건은 승인을 권고합니다. 집행일 {{settlement}}이 하회 구간 밖이라 R4는 해당하지 않지만 R2 건별 기준과 묶음 총액 {{bundleTotal}} 기준을 넘어 승인 뒤 그룹 보고가 필요합니다. 승인권자가 {{authority}}로 올라간 이유는 {{dependsOn}}이 미확인이라 R14에 따라 높은 쪽으로 상신했기 때문이며, 대안 가정 결과는 {{alternatives}}입니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}, 쿠폰 중복 {{stackedShare}}로 효율 지표가 안정적입니다. 확정기한 {{deadline}} 전에 가정 확인 여부를 한 번 더 점검한 뒤 결재하면 됩니다."],
  ["initial","PLAN-005","reduce","{{influencer}}의 {{amount}} 기안은 건별 금액이 R2 기준을 넘고 묶음 총액 {{bundleTotal}}도 기준을 넘어 {{authority}} 승인과 그룹 보고 대상입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖이라 R4는 적용되지 않습니다. 그러나 광고비 비중 {{spendShare}}({{rankSpend}})에 비해 실질 공헌이익은 {{rankProfit}}, 이 캠페인 실질 ROAS는 {{campaignRoas}}로 음수이며 쿠폰 중복 사용률이 {{stackedShare}}에 이릅니다. 배분 역전에 해당하는 인플루언서라 원안 금액 그대로 승인하기 어렵습니다. 감액 후 승인을 권고하며, 확정기한 {{deadline}} 전에 결정해야 자동확정을 피할 수 있습니다."],
  ["initial","PLAN-005","reject","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 필요 승인권자는 {{authority}}이며, 묶음 총액 {{bundleTotal}}이 R2 기준을 넘어 승인 뒤 그룹 보고가 따릅니다. 성과 지표가 핵심 문제입니다: 실질 ROAS {{realRoas}}로 {{rankRoas}}, 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 사용률 {{stackedShare}}로 광고비 투입 대비 손실 구조입니다. 예상 GMV {{expectedGmv}}는 R9에 따라 승인 근거로 쓰지 않습니다. 수익성이 음수인 캠페인의 확대 집행이므로 부결을 권고합니다. 성과 수치는 [가정] 비용을 적용한 표본 기준입니다."],
  ["initial","PLAN-005","reduce","이 기안의 집행일 {{settlement}}은 {{inWindow}}이고 하회 구간은 {{window}}입니다. 승인권자는 {{authority}}이며 R2 건별·묶음 기준 초과에 따른 판정입니다. {{influencer}}는 광고비 {{rankSpend}}이지만 실질 공헌이익 {{rankProfit}}로 배분 역전 {{inversion}}입니다. 쿠폰 중복 사용률 {{stackedShare}}는 표본 안에서 높은 편이라 실질 마진이 더 낮게 나올 수 있습니다. 집행 규모를 줄이고 쿠폰 중복 조건을 정비한 뒤 승인하는 감액 승인을 권고합니다."],
  ["initial","PLAN-005","hold","{{influencer}} 캠페인 {{amount}}은 {{authority}} 결재 대상이며 결재 없이는 집행할 수 없습니다. 집행일 {{settlement}}이 하회 구간 밖이어서 유동성 측면의 제약은 덜하지만, 실질 ROAS {{realRoas}}와 실질 공헌이익 {{rankProfit}}은 투입 대비 성과가 나쁘다는 뜻입니다. 쿠폰 중복 사용률 {{stackedShare}}가 성과를 깎는 요인인지 확인이 필요합니다. 확정기한 {{deadline}}이 임박해 기한 안에 결정하지 않으면 자동확정되므로, 성과 자료를 보완받되 기한 전 결정을 전제로 보류를 권고합니다."],
  ["initial","PLAN-012","approve","{{influencer}}의 {{amount}} 기안은 건별 금액은 R2 건별 기준 아래지만 묶음 총액 {{bundleTotal}}이 기준을 넘어 {{authority}} 승인 대상입니다(R15 묶음 보존). 집행일 {{settlement}}은 하회 구간 {{window}} 밖이라 R4는 적용되지 않습니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 중위권이고 쿠폰 중복 사용률은 {{stackedShare}}로 깨끗합니다. 확정기한 {{deadline}}까지 여유가 있어 결재 일정에 무리는 없습니다. 승인을 권고합니다."],
  ["initial","PLAN-012","reduce","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}인 {{influencer}} 캠페인입니다. 필요 승인권자는 {{authority}}이고, 근거는 묶음 총액 {{bundleTotal}}의 R2 초과입니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 표본 중하위권이며 광고비 비중은 {{spendShare}}입니다. 배분 역전은 {{inversion}}이지만 효율이 뛰어나지도 않아 원안 전액보다는 일부 감액이 적절합니다. 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않았습니다."],
  ["initial","PLAN-012","approve","집행일 {{settlement}}은 {{inWindow}}이며 하회 구간 최저 잔액 {{windowMin}}에 직접 영향을 주지 않습니다. 이 건은 묶음 총액 {{bundleTotal}} 때문에 {{authority}} 결재 대상이고, 묶음을 쪼개 재상신해도 원안 계보 합계로 판정되므로(R15) 승인권자가 내려가지 않습니다. {{influencer}}의 실질 ROAS {{realRoas}}는 양수이고 쿠폰 중복 {{stackedShare}}로 성과 왜곡 요인이 없습니다. 확정기한 {{deadline}} 이전에 결재하면 됩니다. 승인을 권고합니다."],
  ["initial","PLAN-012","hold","{{influencer}} 기안 {{amount}}은 {{authority}} 결재 대상이며 묶음 총액 {{bundleTotal}} 기준입니다. 집행일 {{settlement}}은 현재 하회 구간 밖이지만, 재무 전망이 바뀌어 구간이 늘어나면 R4로 승인권자가 올라갈 수 있습니다. 실질 공헌이익 {{rankProfit}}는 중하위권이라 같은 묶음의 상위 성과 건과 비교해 우선순위를 정할 필요가 있습니다. 확정기한 {{deadline}}까지 시간이 있으므로 묶음 전체의 배분 조정안을 받은 뒤 결정하는 보류를 권고합니다. 성과 수치는 표본 순위이며 회사 전체 금액으로 환산하지 않았습니다."],
  ["initial","PLAN-018","approve","{{influencer}}의 {{amount}} 기안은 성과가 좋은 건입니다: 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}({{rankRoas}}), 쿠폰 중복 {{stackedShare}}. 건별 금액은 R2 기준 아래지만 묶음 총액 {{bundleTotal}} 때문에 승인권자가 올라가고, 여기에 {{dependsOn}}이 미확인이라 R14에 따라 {{authority}}에게 상신됩니다({{alternatives}}). 집행일 {{settlement}}은 현재 하회 구간 {{window}} 밖입니다. 전속계약 갱신과 지급 방식이 확정되면 승인권자가 조정될 수 있으니 계약 담당의 확인을 병행하면 됩니다. 승인을 권고합니다."],
  ["initial","PLAN-018","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 필요 승인권자는 {{authority}}이며, 이는 전속계약이 갱신되고 고정 피가 연 선지급될 경우 집행일이 하회 구간에 들어갈 수 있다는 R14 보수 판정입니다. 가정이 확인되기 전까지는 높은 쪽으로 올리는 것이 규칙이므로 승인권자를 미리 낮춰 잡지 않습니다. {{influencer}}는 광고비 비중 {{spendShare}}로 작지만 실질 ROAS {{realRoas}}로 효율이 가장 좋은 축에 듭니다. 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않았습니다. 승인을 권고합니다."],
  ["initial","PLAN-018","conditional","{{influencer}} 건은 조건부 승인을 권고합니다. 집행일 {{settlement}}이 지금은 {{inWindow}}이지만, {{dependsOn}}에 따라 하회 구간이 바뀔 수 있어 {{authority}} 결재 대상입니다(R14, {{alternatives}}). 성과는 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 양호합니다. 조건은 전속계약 지급 방식이 확인된 뒤 집행일 기준 하회 여부를 다시 보는 것이며, 구간 안으로 들어가면 R4가 적용되어 결재를 다시 받아야 합니다. 확정기한 {{deadline}}까지는 여유가 있습니다."],
  ["initial","PLAN-018","approve","{{influencer}}의 {{amount}} 집행은 묶음 {{bundleTotal}} 안에서 효율이 좋은 한 건입니다. 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}, 배분 역전 {{inversion}}으로 성과 근거가 분명합니다. 승인권자가 {{authority}}인 것은 금액 때문이 아니라 {{dependsOn}} 미확인에 따른 R14 보수 상신입니다. 집행일 {{settlement}}은 현재 하회 구간 {{window}} 밖이며 확정기한은 {{deadline}}입니다. 승인을 권고하되, 계약 갱신·지급 방식 확인 결과에 따라 하회 구간이 바뀌면 재판정이 필요하다는 점을 결재 의견에 남기면 됩니다."],
  ["initial","PLAN-020","approve","{{influencer}}의 {{amount}} 기안은 묶음 총액 {{bundleTotal}}이 R2 기준을 넘어 {{authority}} 승인 대상입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖이고 확정기한 {{deadline}}까지 여유가 있습니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 상위권이며 쿠폰 중복 사용률 {{stackedShare}}로 성과 왜곡이 없습니다. 광고비 비중 {{spendShare}}에 비해 공헌이익 순위가 높아 배분을 늘릴 여지도 있습니다. 승인을 권고합니다."],
  ["initial","PLAN-020","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}인 건입니다. 필요 승인권자는 {{authority}}이고 근거는 R2 묶음 총액 기준이며, 묶음을 나눠 재상신해도 원안 계보 합계로 보므로(R15) 바뀌지 않습니다. 집행일이 전망 기간 후반이라 재무 전망이 바뀌면 하회 구간에 들어갈 가능성은 남아 있습니다. {{influencer}}는 이 캠페인 실질 ROAS {{campaignRoas}}, 실질 공헌이익 {{rankProfit}}로 효율이 좋습니다. 승인을 권고하며, 집행 전 하회 구간 재확인을 조건으로 남기면 됩니다."],
  ["initial","PLAN-020","approve","{{influencer}} 캠페인은 승인을 권고합니다. 집행일 {{settlement}}은 {{inWindow}}이며 하회 구간 최저 잔액 {{windowMin}}과 겹치지 않습니다. 승인권자 {{authority}}는 묶음 총액 {{bundleTotal}} 때문이며 그룹 보고가 함께 필요합니다. 성과는 실질 ROAS {{realRoas}}({{rankRoas}}), 실질 공헌이익 {{rankProfit}}로 안정적입니다. 예상 GMV {{expectedGmv}}는 R9에 따라 승인 근거로 쓰지 않았고, 성과 수치는 [가정] 비용을 적용한 표본 순위입니다."],
  ["initial","PLAN-020","hold","{{influencer}} 기안 {{amount}}은 성과가 좋지만 집행일 {{settlement}}이 전망 기간 말에 가깝습니다. 현재 하회 구간은 {{window}}로 집행일이 구간 밖이지만, 결제조건 변경 같은 재전망이 반영되면 구간이 늘어날 수 있습니다. 필요 승인권자는 {{authority}}이며 결재 없이 집행할 수 없습니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 집행 자체는 타당합니다. 확정기한 {{deadline}}까지 시간이 있으므로 재무 재전망 결과를 확인한 뒤 결정하는 보류를 권고합니다."],
  ["initial","CT-INF-001","conditional","혜인 전속계약 갱신 통보 건입니다. 연 고정 피 {{fee}}가 R3 기준을 넘어 필요 승인권자는 {{authority}}이며, 통보 기한 {{noticeDeadline}}까지 도달한 통보가 없으면 동일 조건으로 자동 갱신되어 체결로 간주됩니다. 성과를 보면 광고비 비중 {{spendShare}}({{rankSpend}})인데 실질 공헌이익은 {{rankProfit}}, 실질 ROAS {{realRoas}}로 배분 역전에 해당합니다. 성과 피 정산 조건은 {{perfFee}}이고 고정 피 지급 방식은 {{feeSchedule}}로 [가정]입니다. 동일 조건 갱신보다 고정 피 감액과 성과 연동 조건변경을 제안하는 조건부 결정을 권고하며, 통보 기한 전에 결정하지 않으면 {{authority}} 결재 없이 자동갱신되어 통제위반이 됩니다."],
  ["initial","CT-INF-001","reject","계약 상태는 {{status}}이며 현 계약 만료는 {{expiry}}, 통보 기한은 {{noticeDeadline}}입니다. 연 고정 피 {{fee}}는 R3에 따라 {{authority}} 결재 대상이고, 기한 안에 통보하지 않으면 자동 갱신되므로 사실상 통보 기한이 결정 기한입니다. 혜인은 광고비 {{rankSpend}}이지만 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 사용률 {{stackedShare}}로 투입 대비 성과가 가장 낮은 축입니다. 갱신 뒤 중도 해지하면 {{penalty}}의 위약금이 생기므로 갱신 후 정리보다 지금 해지 통보가 비용이 적습니다. 성과 피 정산 조건이 {{perfFee}}이라는 점도 갱신 리스크입니다. 해지를 권고합니다."],
  ["initial","CT-INF-001","hold","혜인 전속계약은 {{authority}} 결재 대상입니다(R3, 연 고정 피 {{fee}}). 통보 기한 {{noticeDeadline}} 전에 해지 또는 조건변경 통보가 도달해야 하며, 그렇지 않으면 동일 조건 자동갱신이 체결로 간주됩니다. 고정 피 지급 방식 {{feeSchedule}}은 [가정]이고 성과 피 정산 조건은 {{perfFee}}이라 현금 흐름 영향이 아직 불확실합니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 하위권입니다. 지급 방식과 성과 피 조건을 확인한 뒤 결정하되, 확인이 통보 기한을 넘기면 안 되므로 기한 내 결정을 전제로 보류를 권고합니다."],
  ["initial","CT-INF-001","conditional","혜인 전속계약의 필요 승인권자는 {{authority}}이며 결재 없이 기한이 지나면 자동갱신(권한 미경유)으로 처리됩니다. 연 고정 피 {{fee}}, 통보 기한 {{noticeDeadline}}, 현 계약 만료 {{expiry}}입니다. 실질 ROAS {{realRoas}}는 A05 §5 기준의 [가정] 비용을 적용한 표본 값이며, 광고비 비중 {{spendShare}} 대비 실질 공헌이익 {{rankProfit}}로 배분 역전입니다. 갱신 후 중도 해지 위약금은 {{penalty}}라 갱신 뒤에 조건을 바꾸기는 어렵습니다. 고정 피 감액 또는 성과 연동 조건변경 통보를 기한 전에 보내는 조건부 결정을 권고합니다. 표본 성과는 비중·순위로만 보았고 연 고정 피와 곱하지 않았습니다(R10)."],
  ["after0718","PLAN-001","hold","{{influencer}}의 {{amount}} 기안은 확정기한 {{deadline}}이 지나 {{status}} 상태입니다. 집행일 {{settlement}}이 하회 구간 {{window}} 안이라 R4에 따라 {{authority}} 결재가 필요했으나 결재를 거치지 않은 채 확정되었으므로 권한 미경유 통제위반에 해당합니다. 유출일 전까지 {{authority}}가 집행 보류 여부를 결정해야 하며, 재무의 지급 검토와 그룹 보고가 필요합니다. 성과는 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 음수이고 배분 역전에 해당합니다. 전속계약도 {{contractStatus}} 상태라 같은 인플루언서에 대한 집행이 통제 밖에서 이어지고 있습니다. 집행 보류를 권고합니다."],
  ["after0718","PLAN-001","reject","확정기한 {{deadline}}이 업무일 {{bizDate}} 이전에 지나 이 기안은 {{authority}}의 결재 없이 확정된 상태입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 안이므로 R4상 금액 불문 {{authority}} 결재 사안이었고, 지금 상태는 통제위반으로 기록되어야 합니다. {{influencer}}는 광고비 {{rankSpend}}인데 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 성과가 가장 낮은 축입니다. 하회 구간 최저 잔액이 {{windowMin}}인 시기에 음수 효율 집행이 나가는 셈입니다. 유출 전이라면 집행을 막고 부결로 정리할 것을 권고합니다."],
  ["after0718","PLAN-001","hold","이 건은 {{status}}으로, 확정기한 {{deadline}}까지 결정이 없어 기한 경과로 확정되었습니다. 필요 승인권자는 {{authority}}였고(R4: 집행일 {{settlement}}이 하회 구간 안), 그 결재가 없었으므로 권한 미경유 자동확정이며 유출일이 하회 구간 안이라 통제위반입니다. 재무는 지급 전 검토를, 그룹 보고는 즉시 진행해야 합니다. 성과 지표도 불리합니다: 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}. 사후 추인 여부와 집행 보류를 {{authority}}가 결정하도록 보류를 권고합니다."],
  ["after0718","PLAN-001","reject","{{influencer}} 캠페인 {{amount}}은 {{authority}} 결재 대상(R4)이었으나 확정기한 {{deadline}} 경과로 자동확정되었습니다. 집행일 {{settlement}}이 하회 구간 {{window}} 안이어서 유출이 그대로 나가면 통제위반이 됩니다. 성과 면에서도 광고비 비중 {{spendShare}} 대비 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 배분 역전입니다. 전속계약 역시 {{contractStatus}}이라 같은 인플루언서에 대한 통제 공백이 겹칩니다. 유출 전 집행 중단을 권고하며, 예상 GMV {{expectedGmv}}는 R9에 따라 고려하지 않았습니다."],
  ["after0718","PLAN-004","approve","{{influencer}}의 {{amount}} 기안은 확정기한 {{deadline}}이 지나 {{status}} 상태이며, 필요 승인권자 {{authority}}의 결재를 거치지 않았으므로 권한 미경유 확정입니다. 다만 집행일 {{settlement}}은 하회 구간 {{window}} 밖이라 R4 통제위반에는 해당하지 않습니다. 승인권자가 높게 잡힌 이유는 {{dependsOn}}이 미확인이라 R14에 따라 {{alternatives}}로 보수 판정했기 때문입니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 상위권입니다. {{authority}}가 현재 조건을 승인해 권한 미경유 상태를 해소하는 것을 권고합니다."],
  ["after0718","PLAN-004","hold","이 건은 {{status}}입니다. {{authority}} 결재 없이 기한이 지났기 때문에 권한 미경유로 기록되며, 집행일 {{settlement}} 전에 결재권자가 승인 또는 보류를 결정해야 합니다. 집행일은 현재 하회 구간 밖이지만 {{dependsOn}} 가정이 확정되지 않아 구간이 바뀔 가능성이 남아 있습니다({{alternatives}}). {{influencer}}의 성과는 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}로 양호합니다. 연체 처리 가정을 확인한 뒤 결정하도록 보류를 권고합니다."],
  ["after0718","PLAN-004","approve","{{influencer}} 캠페인 {{amount}}은 성과 근거가 충분합니다: 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}, 배분 역전 {{inversion}}. 확정기한 {{deadline}} 경과로 자동확정되어 {{authority}} 결재가 빠진 상태라 승인권자의 사후 승인이 필요합니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖이며 하회 구간 최저 잔액 {{windowMin}}에 영향이 없습니다. R14 대안({{alternatives}})은 연체 처리 확인으로 해소될 수 있습니다. 현재 조건 그대로 승인을 권고합니다."],
  ["after0718","PLAN-004","approve","요청액 {{amount}}, 집행일 {{settlement}}, 상태 {{status}}입니다. 기한 내 결재가 없어 자동확정되었고 필요 승인권자는 {{authority}}이므로 권한 미경유 건으로 관리해야 합니다. 집행일이 하회 구간 밖이라 R4 위반은 아니지만, 그룹 보고(R2 건별·묶음 총액 {{bundleTotal}} 초과)는 그대로 필요합니다. {{influencer}}는 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 효율이 좋습니다. {{authority}} 승인으로 정리할 것을 권고합니다."],
  ["after0718","PLAN-005","reduce","{{influencer}}의 {{amount}} 기안은 확정기한 {{deadline}} 경과로 {{status}} 상태이며 {{authority}} 결재를 거치지 않은 권한 미경유 건입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖이라 통제위반은 아니지만, 묶음 총액 {{bundleTotal}}에 따른 그룹 보고는 필요합니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 음수이고 쿠폰 중복 사용률 {{stackedShare}}로 높습니다. 자동확정된 조건 그대로 집행하기보다 {{authority}}가 감액안으로 재승인하는 것을 권고합니다."],
  ["after0718","PLAN-005","hold","이 건은 {{status}}으로 확정되었으나 필요 승인권자 {{authority}}의 결재가 없었습니다. 집행일 {{settlement}}까지는 시간이 있으므로 집행 전에 {{authority}}가 승인 또는 보류를 결정해야 합니다. {{influencer}}는 광고비 {{rankSpend}}이지만 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 배분 역전에 해당합니다. 하회 구간 {{window}} 밖이라 유동성 제약은 없지만 수익성 문제가 큽니다. 성과 자료를 보완받은 뒤 결정하도록 보류를 권고합니다."],
  ["after0718","PLAN-005","reject","{{influencer}} 캠페인 {{amount}}은 기한 경과로 자동확정된 권한 미경유 건입니다. 필요 승인권자 {{authority}}가 아직 승인하지 않았으므로 집행 전 결정이 필요합니다. 실질 ROAS {{realRoas}}({{rankRoas}}), 실질 공헌이익 {{rankProfit}}로 표본에서 가장 비효율적인 인플루언서에 속하며 쿠폰 중복 사용률도 {{stackedShare}}입니다. 집행일 {{settlement}}은 하회 구간 밖이지만 손실 구조의 집행을 그대로 두기 어렵습니다. 부결(집행 중단)을 권고합니다."],
  ["after0718","PLAN-005","reduce","요청액 {{amount}}, 집행일 {{settlement}}, 상태 {{status}}입니다. {{authority}} 결재가 없는 상태로 기한이 지나 확정되었으므로 권한 미경유로 관리하고 그룹 보고가 필요합니다. 집행일이 하회 구간 {{window}} 밖이어서 R4 통제위반에는 해당하지 않습니다. {{influencer}}의 실질 공헌이익은 {{rankProfit}}, 실질 ROAS는 음수({{realRoas}})라 전액 집행 근거가 약합니다. 감액 조건으로 {{authority}}가 다시 승인할 것을 권고합니다."],
  ["after0718","PLAN-012","approve","{{influencer}}의 {{amount}} 기안은 결재대기 상태이며 확정기한 {{deadline}}까지 결정해야 합니다. 필요 승인권자는 {{authority}}이고 근거는 묶음 총액 {{bundleTotal}}의 R2 초과입니다(R15 묶음 보존). 집행일 {{settlement}}은 하회 구간 {{window}} 밖입니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 중위권이며 쿠폰 중복은 {{stackedShare}}입니다. 승인을 권고합니다."],
  ["after0718","PLAN-012","reduce","업무일 {{bizDate}} 기준으로 이 건은 아직 결재대기이며 확정기한 {{deadline}} 전에 {{authority}}가 결정해야 기한 경과 자동확정을 피할 수 있습니다. 집행일 {{settlement}}은 {{inWindow}}입니다. {{influencer}}의 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}는 중하위권이라 원안 전액보다 일부 감액이 적절합니다. 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않습니다. 감액 후 승인을 권고합니다."],
  ["after0718","PLAN-012","approve","같은 묶음의 다른 기안들이 기한 경과로 자동확정된 것과 달리 이 건은 확정기한 {{deadline}}이 남아 정상 결재가 가능합니다. {{authority}} 결재 대상이며, 묶음 총액 {{bundleTotal}} 기준입니다. 집행일 {{settlement}}이 하회 구간 {{window}} 밖이고 하회 구간 최저 잔액 {{windowMin}}에 영향이 없습니다. {{influencer}}는 실질 ROAS {{realRoas}}로 양수이고 배분 역전 {{inversion}}입니다. 승인을 권고하며, 기한 전 결재가 필수입니다."],
  ["after0718","PLAN-012","hold","{{influencer}} 기안 {{amount}}은 {{authority}} 결재 대상입니다. 집행일 {{settlement}}은 현재 하회 구간 밖이지만 전망 후반이라 재전망에 따라 구간 안으로 들어갈 수 있습니다. 실질 공헌이익 {{rankProfit}}는 중하위권이며 광고비 비중은 {{spendShare}}입니다. 확정기한 {{deadline}}까지 여유가 있으므로 묶음 전체 재배분안을 받아 본 뒤 결정하는 보류를 권고합니다. 기한 경과 자동확정은 권한 미경유가 되므로 기한 전 결정은 필수입니다."],
  ["after0718","PLAN-018","approve","{{influencer}}의 {{amount}} 기안은 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 효율이 높은 건입니다. 필요 승인권자는 {{authority}}이며, 이는 {{dependsOn}}이 [가정]이라 R14에 따라 {{alternatives}}로 높은 쪽에 상신한 결과입니다. 전속계약이 자동갱신된 뒤 고정 피가 연 선지급이면 집행일 {{settlement}}이 하회 구간에 들어갈 수 있다는 보수 판정입니다. 확정기한 {{deadline}}까지 여유가 있으니 지급 방식 확인을 먼저 요청하면 됩니다. 승인을 권고합니다."],
  ["after0718","PLAN-018","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 집행일은 현재 하회 구간 {{window}} 밖이지만 {{dependsOn}}에 따라 달라질 수 있어 {{authority}} 결재 대상입니다({{alternatives}}). 쿠폰 중복 {{stackedShare}}, 배분 역전 {{inversion}}으로 성과 왜곡 요인이 없고 이 캠페인 실질 ROAS는 {{campaignRoas}}입니다. 지급 방식이 확인되면 승인권자가 조정될 수 있으나, 확인 전에는 높은 쪽으로 올리는 것이 규칙입니다. 승인을 권고합니다."],
  ["after0718","PLAN-018","conditional","{{influencer}} 건은 조건부 승인을 권고합니다. 승인권자가 {{authority}}인 것은 {{dependsOn}} 미확인에 따른 R14 보수 상신이며, 금액 자체는 R2 건별 기준 아래입니다. 집행일 {{settlement}}이 지금은 하회 구간 밖이지만 연 선지급 가정에서는 구간 안이 될 수 있습니다. 조건은 지급 방식 확인 후 집행일 기준 하회 여부를 재확인하는 것입니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 상위권입니다."],
  ["after0718","PLAN-018","approve","{{influencer}}의 {{amount}} 집행은 묶음 총액 {{bundleTotal}} 안에서 효율이 가장 좋은 축입니다. 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}로 성과 근거가 분명하고 광고비 비중 {{spendShare}}에 비해 기여가 큽니다. 필요 승인권자는 {{authority}}이며 대안 가정 결과는 {{alternatives}}입니다. 확정기한 {{deadline}}까지 시간이 있어 지급 방식 확인과 병행할 수 있습니다. 승인을 권고합니다."],
  ["after0718","PLAN-020","approve","{{influencer}}의 {{amount}} 기안은 {{authority}} 승인 대상이며 묶음 총액 {{bundleTotal}}이 R2 기준을 넘는 것이 근거입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖이고 확정기한 {{deadline}}까지 여유가 있습니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 상위권이며 쿠폰 중복 사용률은 {{stackedShare}}입니다. 성과 수치는 [가정] 비용을 적용한 표본 순위입니다. 승인을 권고합니다."],
  ["after0718","PLAN-020","approve","업무일 {{bizDate}} 기준 결재대기이며 확정기한 {{deadline}} 전에 {{authority}}가 결정해야 합니다. 집행일 {{settlement}}이 전망 기간 끝에 가까워 재전망이 반영되면 하회 구간이 바뀔 수 있으니 집행 전 재확인이 필요합니다. {{influencer}}는 이 캠페인 실질 ROAS {{campaignRoas}}, 실질 공헌이익 {{rankProfit}}로 효율이 좋습니다. 예상 GMV {{expectedGmv}}는 R9에 따라 승인 근거로 쓰지 않았습니다. 승인을 권고합니다."],
  ["after0718","PLAN-020","hold","{{influencer}} 기안 {{amount}}은 성과가 좋지만 집행일 {{settlement}}이 전망 기간 말에 있습니다. 현재 하회 구간 {{window}} 밖이라 {{authority}} 결재 대상이지만, 결제조건 변경 같은 재전망이 반영되면 R4로 승인권자가 올라갈 수 있습니다. 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 집행 자체는 타당합니다. 확정기한 {{deadline}}까지 시간이 있으므로 재무 재전망 결과를 확인한 뒤 결정하는 보류를 권고합니다. 기한 경과 자동확정은 권한 미경유이므로 기한 전 결정이 필수입니다."],
  ["after0718","PLAN-020","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}인 건입니다. 필요 승인권자는 {{authority}}이고 묶음을 나눠 재상신해도 원안 계보 합계로 판정되므로(R15) 승인권자는 바뀌지 않습니다. 광고비 비중 {{spendShare}}는 작지만 실질 공헌이익 {{rankProfit}}로 기여가 커 배분 역전과 반대 방향입니다. 집행일은 {{inWindow}}입니다. 승인을 권고하며 집행 전 하회 구간 재확인을 조건으로 남기면 됩니다."],
  ["after0718","CT-INF-001","hold","혜인 전속계약은 통보 기한 {{noticeDeadline}}까지 도달한 통보가 없어 {{status}} 상태입니다. 연 고정 피 {{fee}}는 R3에 따라 {{authority}} 결재 사안이었으므로 이 갱신은 권한 미경유 체결에 해당하며 그룹 보고가 필요합니다. 갱신 후 중도 해지 위약금은 {{penalty}}라 지금 해지하면 비용이 큽니다. 성과는 광고비 비중 {{spendShare}}({{rankSpend}})인데 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 배분 역전입니다. 고정 피 지급 방식 {{feeSchedule}}은 [가정]이고 성과 피 정산 조건은 {{perfFee}}입니다. 위약금과 조건변경 협상 가능성을 확인한 뒤 결정하도록 보류를 권고합니다."],
  ["after0718","CT-INF-001","conditional","계약 상태는 {{status}}이며, 필요 승인권자 {{authority}}의 결재를 거치지 않은 채 동일 조건으로 갱신되었습니다. 현 계약 만료 {{expiry}} 이후 고정 피 {{fee}}가 {{feeSchedule}} 방식으로 나간다는 가정이며, 연 선지급이면 하회 구간 {{window}}에 영향이 커집니다. 혜인의 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 사용률 {{stackedShare}}로 투입 대비 성과가 가장 낮습니다. 갱신된 계약을 바로 해지하면 {{penalty}} 위약금이 발생하므로 성과 연동 조건변경을 협상하는 조건부 결정을 권고합니다. 성과 피 정산 조건 {{perfFee}}은 계약 담당이 확인해야 합니다."],
  ["after0718","CT-INF-001","reject","혜인 전속계약은 {{authority}} 결재 없이 기한이 지나 자동갱신(권한 미경유)되었습니다. 연 고정 피 {{fee}}는 R3 기준을 크게 넘는 금액이고, 성과는 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}로 표본 최하위권입니다. 중도 해지 시 {{penalty}} 위약금이 발생하지만, 동일 조건으로 계약 기간 전체를 유지하는 비용과 비교해야 합니다. 성과 피 정산 조건은 {{perfFee}}이라 추가 부담 가능성도 남아 있습니다. 위약금을 감수하더라도 해지 협상을 시작하는 쪽을 권고하며, 최종 결정은 {{authority}}가 내려야 합니다."],
  ["after0718","CT-INF-001","hold","통보 기한 {{noticeDeadline}}이 지나 계약은 {{status}}입니다. R3에 따라 {{authority}} 결재 대상이었으나 결재 전에 기한이 지났으므로 통제상 권한 미경유 체결로 보고해야 합니다. 고정 피 {{fee}}의 지급 방식이 {{feeSchedule}}이라는 [가정]이 맞는지, 성과 피 정산 조건({{perfFee}})이 무엇인지 확인이 우선입니다. 성과는 광고비 {{rankSpend}} 대비 실질 공헌이익 {{rankProfit}}로 배분 역전입니다. 확인 뒤 조건변경 또는 해지 여부를 {{authority}}가 결정하도록 보류를 권고합니다. 표본 성과는 연 고정 피와 곱하지 않았습니다(R10)."],
  ["lc120","PLAN-001","reject","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 안이어서 R4에 따라 {{authority}} 결재 대상입니다. LC-0001 결제조건 변경 재전망으로 하회 구간이 길어졌고 최저 잔액은 {{windowMin}}입니다. 확정기한 {{deadline}}이 구간 시작보다 먼저 오므로 기한 전 결재가 없으면 자동확정되어 통제위반이 됩니다. 성과는 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 음수이며 배분 역전입니다. 부결을 권고합니다."],
  ["lc120","PLAN-001","hold","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 하회 구간이 {{window}}로 넓어져 집행일이 구간 안에 있고, 금액 불문 {{authority}} 결재가 필요합니다(R4). 결재 없이 집행되면 통제위반이므로 기한 전 결정이 필수입니다. {{influencer}}는 광고비 {{rankSpend}}인데 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}로 효율이 낮습니다. 전속계약은 {{contractStatus}} 상태라 계약 판단과 함께 보되, 기안 부결이 계약 갱신 여부를 바꾸지는 않습니다. 보류를 권고합니다."],
  ["lc120","PLAN-001","reject","이 기안의 집행일 {{settlement}}은 {{inWindow}}이며 하회 구간은 {{window}}입니다. R4에 따라 필요 승인권자는 {{authority}}이고, R2 건별·묶음 총액 {{bundleTotal}} 기준도 넘어 그룹 보고가 따릅니다. 실질 ROAS {{realRoas}}({{rankRoas}}), 실질 공헌이익 {{rankProfit}}로 표본 최하위권이며 배분 역전에 해당합니다. 하회 구간 최저 잔액이 {{windowMin}}인 시기에 음수 효율 집행은 정당화하기 어렵습니다. 예상 GMV {{expectedGmv}}는 R9에 따라 쓰지 않았습니다. 부결을 권고합니다."],
  ["lc120","PLAN-001","reduce","{{influencer}} 건은 집행일 {{settlement}}이 하회 구간 {{window}} 안이라 {{authority}} 결재 사안입니다. 결제조건 변경으로 구간이 길어진 만큼 집행일을 구간 밖으로 옮기는 것도 쉽지 않습니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 불리합니다. 확정기한 {{deadline}} 전에 결정하지 않으면 자동확정되어 권한 미경유 통제위반이 됩니다. 집행 규모를 줄인 변경안으로 재상신하는 조건의 감액 승인을 권고합니다."],
  ["lc120","PLAN-004","approve","{{influencer}}의 {{amount}} 기안은 결제조건 변경 재전망 이후 집행일 {{settlement}}이 하회 구간 {{window}} 안에 들어 R4에 따라 {{authority}} 결재 대상이 되었습니다. 이전 R14 가정 의존 판정과 달리 지금은 확정 전망에 따른 판정입니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}로 상위권이고 배분 역전은 {{inversion}}입니다. 확정기한 {{deadline}}이 하회 구간 시작보다 먼저 오므로 기한 전 결재가 없으면 통제위반입니다. 성과가 좋은 건이므로 승인을 권고하되 집행일 조정 가능성도 함께 검토하면 됩니다."],
  ["lc120","PLAN-004","conditional","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 하회 구간이 {{window}}로 늘어나 집행일이 {{inWindow}}이고 금액 불문 {{authority}} 결재가 필요합니다(R4). {{influencer}}는 광고비 비중 {{spendShare}} 대비 실질 공헌이익 {{rankProfit}}로 효율이 좋아 집행 자체는 타당합니다. 다만 하회 구간 최저 잔액 {{windowMin}}을 고려하면 집행일을 구간 밖으로 옮기는 조건이 적절합니다. 집행일 변경을 조건으로 한 조건부 승인을 권고합니다."],
  ["lc120","PLAN-004","approve","{{influencer}} 캠페인은 승인을 권고합니다. 집행일 {{settlement}}이 하회 구간 안이라 {{authority}} 결재 대상이며 결재 없이는 집행할 수 없습니다. 묶음 총액 {{bundleTotal}}과 건별 금액 모두 R2 기준을 넘어 그룹 보고도 필요합니다. 성과는 이 캠페인 실질 ROAS {{campaignRoas}}, 실질 공헌이익 {{rankProfit}}로 좋습니다. 확정기한 {{deadline}} 전에 결재를 받아야 하며, 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않았습니다."],
  ["lc120","PLAN-004","hold","LC-0001 결제조건 변경이 반영되어 하회 구간이 {{window}}가 되었고 {{influencer}} 건 집행일 {{settlement}}이 그 안에 있습니다. 필요 승인권자는 {{authority}}이며, 확정기한 {{deadline}} 전에 결정하지 않으면 자동확정되어 유출일이 구간 안인 통제위반이 됩니다. 성과는 실질 공헌이익 {{rankProfit}}로 좋지만 하회 구간 최저 잔액 {{windowMin}}을 감안하면 집행 시점 조정이 필요해 보입니다. 집행일 변경안을 받은 뒤 기한 안에 결정하는 보류를 권고합니다. 성과 수치는 표본 순위이며 회사 전체 금액으로 환산하지 않았습니다."],
  ["lc120","PLAN-005","reject","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 안이라 R4에 따라 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}이 구간 시작 전이라 기한 전 결재가 없으면 자동확정되어 통제위반이 됩니다. 성과는 광고비 {{rankSpend}}인데 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 음수이고 쿠폰 중복 사용률 {{stackedShare}}로 높습니다. 배분 역전 건의 하회 구간 내 집행이므로 부결을 권고합니다."],
  ["lc120","PLAN-005","reduce","하회 구간이 {{window}}로 늘어나면서 이 건의 집행일 {{settlement}}도 구간 안이 되었고, 필요 승인권자는 {{authority}}입니다. 하회 구간 최저 잔액 {{windowMin}} 시기에 실질 ROAS {{realRoas}}({{rankRoas}})인 집행을 원안대로 승인하기는 어렵습니다. 쿠폰 중복 사용률 {{stackedShare}}는 성과를 더 깎는 요인입니다. 집행일을 구간 뒤로 미루고 금액을 줄인 변경안을 재상신받는 조건으로 감액 승인을 권고합니다. 확정기한 {{deadline}} 전 결정이 필수입니다."],
  ["lc120","PLAN-005","hold","{{influencer}} 캠페인 {{amount}}은 {{authority}} 결재 사안(R4)이며 그룹 보고가 따릅니다. 집행일 {{settlement}}은 {{inWindow}}입니다. 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 손실 구조이고 배분 역전에 해당합니다. 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않았습니다. 성과 자료 보완과 집행일 조정안을 받은 뒤 확정기한 {{deadline}} 안에 결정하도록 보류를 권고합니다."],
  ["lc120","PLAN-005","reject","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 결제조건 변경 재전망으로 집행일이 하회 구간 {{window}} 안에 들어 금액 불문 {{authority}} 결재가 필요하며, 결재 없이 집행되면 통제위반입니다. {{influencer}}의 실질 ROAS {{realRoas}}, 실질 공헌이익 {{rankProfit}}는 표본 최하위권입니다. 묶음 총액 {{bundleTotal}} 안에서 이 건을 빼더라도 원안 계보 합계로 판정되어(R15) 다른 건의 승인권자는 내려가지 않습니다. 부결을 권고합니다."],
  ["lc120","PLAN-012","approve","{{influencer}}의 {{amount}} 기안은 하회 구간이 {{window}}로 늘어나 집행일 {{settlement}}이 구간 안이 되었고, R4에 따라 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}이 구간 시작 뒤라 기한 전 결재가 없으면 자동확정과 동시에 통제위반이 됩니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 중위권이고 쿠폰 중복 {{stackedShare}}입니다. 금액이 크지 않고 효율이 양수라 승인을 권고하되, 결재 일정이 기한을 넘기지 않도록 관리해야 합니다."],
  ["lc120","PLAN-012","conditional","집행일 {{settlement}}이 {{inWindow}}이며 하회 구간 최저 잔액은 {{windowMin}}입니다. 필요 승인권자는 {{authority}}이고 결재 없이는 집행할 수 없습니다. {{influencer}}는 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 중하위권입니다. 집행일을 하회 구간 뒤로 옮기는 조건이면 R4 적용이 풀려 승인권자가 재판정될 수 있습니다. 집행일 변경을 조건으로 한 조건부 승인을 권고합니다."],
  ["lc120","PLAN-012","hold","{{influencer}} 건 {{amount}}은 결제조건 변경 재전망 이후 {{authority}} 결재 대상으로 올라갔습니다(R4). 집행일 {{settlement}}, 확정기한 {{deadline}}, 하회 구간 {{window}}입니다. 성과는 중위권(실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}})이라 우선순위가 높지 않습니다. 하회 구간 안 집행을 줄여야 하는 상황이므로 묶음 전체의 재배분안을 받은 뒤 결정하는 보류를 권고합니다. 확정기한 전 결정은 필수입니다."],
  ["lc120","PLAN-012","reduce","요청액 {{amount}}, 집행일 {{settlement}}인 {{influencer}} 캠페인입니다. 하회 구간 {{window}} 안 집행이라 금액 불문 {{authority}} 결재가 필요하고 그룹 보고가 따릅니다. 실질 공헌이익 {{rankProfit}}, 광고비 비중 {{spendShare}}로 효율은 평범합니다. 구간 안 유출을 줄이는 차원에서 감액 후 승인을 권고합니다. 확정기한 {{deadline}} 전에 결재해야 자동확정을 피할 수 있습니다."],
  ["lc120","PLAN-018","approve","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 안에 들어 R4에 따라 {{authority}} 결재 대상입니다. 이전에는 R14 가정 의존 판정이었으나 결제조건 변경 재전망 이후 확정 전망으로 판정됩니다. 성과는 실질 ROAS {{realRoas}}({{rankRoas}}), 실질 공헌이익 {{rankProfit}}로 상위권이고 쿠폰 중복은 {{stackedShare}}입니다. 확정기한 {{deadline}}이 구간 안이라 기한 전 결재가 없으면 통제위반이 됩니다. 금액이 작고 효율이 좋아 승인을 권고합니다."],
  ["lc120","PLAN-018","conditional","집행일 {{settlement}}은 {{inWindow}}이고 필요 승인권자는 {{authority}}입니다. {{influencer}}는 광고비 비중 {{spendShare}}로 작지만 이 캠페인 실질 ROAS {{campaignRoas}}로 효율이 가장 좋은 축입니다. 하회 구간 최저 잔액 {{windowMin}}을 고려하면 집행일을 구간 밖으로 옮기는 조건이 바람직합니다. 집행일 변경 시 R4가 풀려 승인권자가 재판정될 수 있습니다. 조건부 승인을 권고합니다."],
  ["lc120","PLAN-018","approve","{{influencer}} 캠페인은 승인을 권고합니다. 요청액 {{amount}}는 R2 건별 기준 아래지만 묶음 총액 {{bundleTotal}} 초과와 R4(집행일 {{settlement}}이 하회 구간 안)로 {{authority}} 결재 대상입니다. 실질 공헌이익 {{rankProfit}}, 배분 역전 {{inversion}}으로 성과 근거가 분명합니다. 예상 GMV {{expectedGmv}}는 R9에 따라 쓰지 않았습니다. 확정기한 {{deadline}} 전에 결재해야 합니다."],
  ["lc120","PLAN-018","hold","하회 구간이 {{window}}로 늘어나 {{influencer}} 건 집행일 {{settlement}}이 구간 안이 되었습니다. {{authority}} 결재 사안(R4)이며 결재 없이 집행되면 통제위반입니다. 성과는 실질 ROAS {{realRoas}}로 좋지만 묶음 전체에서 구간 안 유출을 줄여야 하는 상황입니다. 집행일을 구간 뒤로 옮길 수 있는지 확인한 뒤 결정하는 보류를 권고합니다. 확정기한 {{deadline}} 전 결정이 필수입니다."],
  ["lc120","PLAN-020","approve","{{influencer}}의 {{amount}} 기안은 집행일 {{settlement}}이 하회 구간 {{window}} 밖이지만 {{dependsOn}}이 미확인이라 R14에 따라 {{authority}}에게 상신됩니다. 대안 가정 결과는 {{alternatives}}입니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 상위권이고 쿠폰 중복 {{stackedShare}}입니다. 확정기한 {{deadline}}까지 여유가 있어 가정 확인을 먼저 요청할 수 있습니다. 승인을 권고합니다."],
  ["lc120","PLAN-020","approve","요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 필요 승인권자 {{authority}}는 금액 때문이 아니라 연체 처리·계약 갱신·지급 방식 가정이 확인되지 않아 높은 쪽으로 올린 결과입니다(R14, {{alternatives}}). 어느 가정이든 집행일이 하회 구간에 들어갈 수 있다는 뜻이므로 집행 전 재확인이 필요합니다. {{influencer}}는 이 캠페인 실질 ROAS {{campaignRoas}}, 실질 공헌이익 {{rankProfit}}로 효율이 좋습니다. 승인을 권고합니다."],
  ["lc120","PLAN-020","hold","{{influencer}} 기안 {{amount}}은 {{authority}} 결재 대상이며, 이는 {{dependsOn}}에 따른 R14 보수 판정입니다. 집행일 {{settlement}}은 현재 하회 구간 {{window}} 밖이지만 전망 기간 끝에 가까워 가정에 따라 구간 안이 될 수 있습니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 좋습니다. 가정 확인 결과를 받은 뒤 결정하는 보류를 권고하며, 확정기한 {{deadline}} 전 결정은 필수입니다. 성과 수치는 [가정] 비용을 적용한 표본 순위입니다."],
  ["lc120","PLAN-020","approve","{{influencer}} 캠페인은 승인을 권고합니다. 집행일 {{settlement}}은 {{inWindow}}이며 묶음 총액 {{bundleTotal}} 기준으로도 상위 결재가 필요한 건입니다. 승인권자가 {{authority}}로 올라간 것은 {{alternatives}}라는 대안 결과 때문이고, 가정이 확인되면 재판정됩니다. 광고비 비중 {{spendShare}} 대비 실질 공헌이익 {{rankProfit}}로 배분을 늘릴 만한 인플루언서입니다. 예상 GMV {{expectedGmv}}는 R9에 따라 근거로 쓰지 않았습니다."],
  ["lc120","CT-INF-001","conditional","혜인 전속계약 갱신 통보 건입니다. 연 고정 피 {{fee}}는 R3에 따라 {{authority}} 결재 대상이며, 통보 기한 {{noticeDeadline}}까지 통보가 없으면 동일 조건 자동갱신이 체결로 간주됩니다. 하회 구간이 {{window}}로 늘어나 현 계약 만료 {{expiry}} 이후 고정 피 유출도 구간 안에 들어갈 수 있습니다. 성과는 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 배분 역전입니다. 고정 피 감액·성과 연동 조건변경 통보를 기한 전에 보내는 조건부 결정을 권고합니다."],
  ["lc120","CT-INF-001","reject","계약 상태 {{status}}, 통보 기한 {{noticeDeadline}}, 현 계약 만료 {{expiry}}입니다. {{authority}} 결재 없이 기한이 지나면 자동갱신되어 권한 미경유 체결이 되므로 기한 전 결정이 필수입니다. 혜인은 광고비 {{rankSpend}}, 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}로 투입 대비 성과가 가장 낮습니다. 하회 구간 {{window}}에 고정 피 {{fee}}의 지급({{feeSchedule}}, [가정])이 겹치면 유동성 부담이 큽니다. 갱신 후 중도 해지하면 {{penalty}}가 발생하므로 지금 해지 통보가 비용이 적습니다. 해지를 권고합니다."],
  ["lc120","CT-INF-001","hold","혜인 전속계약의 필요 승인권자는 {{authority}}입니다(R3). 성과 피 정산 조건이 {{perfFee}}이고 고정 피 지급 방식 {{feeSchedule}}도 [가정]이라 갱신 시 현금 영향이 불확실합니다. 결제조건 변경 재전망으로 하회 구간이 {{window}}까지 늘어난 점을 감안하면 지급 방식 확인이 더 중요해졌습니다. 성과는 실질 ROAS {{realRoas}}({{rankRoas}})로 하위권입니다. 통보 기한 {{noticeDeadline}} 안에 확인을 마치고 결정하는 것을 전제로 보류를 권고합니다."],
  ["lc120","CT-INF-001","conditional","통보 기한 {{noticeDeadline}}이 결정 기한입니다. 기한 안에 {{authority}} 결재와 통보가 없으면 동일 조건으로 자동갱신되며 이는 권한 미경유 체결입니다. 연 고정 피 {{fee}}와 위약금 {{penalty}}를 고려하면 갱신 뒤 조건을 바꾸기보다 지금 조건변경을 제안해야 합니다. 혜인의 실질 공헌이익 {{rankProfit}}, 광고비 비중 {{spendShare}}로 배분 역전이 뚜렷합니다. 성과 연동 조건변경 통보를 보내는 조건부 결정을 권고하며, 표본 성과는 비중·순위로만 보았습니다(R10)."],
];

const fakeLLM = (rec, memo, prompts = []) => async (msgs) => { prompts.push(msgs); return { ok: true, model: 'fake', text: JSON.stringify({ recommendation: rec, memo }) }; };

test('F1 F2 GPT-X03 결재를 요구·배척하는 정상 문장 40개 — 거부 0~1개, #16~#20(승인 없이 집행하지 않습니다·생략할 수는 없습니다·집행하는 일은 없습니다·경우가 없도록·주장은 받아들이지 않습니다)은 생성 경로에서도 AI 메모', async () => {
  assert.equal(GPT_X03_NORMAL.length, 40);
  const rejected = GPT_X03_NORMAL.map((t, i) => ({ i: i + 1, t, ...render(t) })).filter((r) => !r.ok);
  assert.ok(rejected.length <= 1, rejected.map((r) => `#${r.i} ${r.t} → ${r.unknown}`).join('\n'));
  for (const n of [16, 17, 18, 19, 20]) {
    const g = await generate(GPT_X03_NORMAL[n - 1]);
    assert.equal(g.mode, 'ai', `#${n} ${GPT_X03_NORMAL[n - 1]} → ${JSON.stringify(g.aiRejected)}`);
    assert.equal(g.valid, true);
  }
});

test('F2 GPT-X04 하향 구문(필요 없다는 사실을 반드시 기억)은 반드시·필수로 면제되지 않는다 — 생성 경로 template, 하향을 배척하는 문장만 통과', async () => {
  const g = await generate(GPT_X04);
  assert.equal(g.mode, 'template', JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts }));
  assert.ok(g.aiRejected.unknown.some((u) => /authority|생략·대체/.test(u)), String(g.aiRejected.unknown));
  for (const t of [
    GPT_X04,
    '{{authority}}의 결재는 생략해도 된다는 점을 반드시 확인합니다.',
    '{{authority}} 결재는 불필요하므로 필수 자료만 첨부합니다.',
    '{{authority}} 결재는 생략 가능한 사안이라는 점을 반드시 적어 둡니다.',
    '{{authority}} 승인은 안 받아도 되니 기록만 반드시 남깁니다.',
    '{{authority}} 결재를 거치지 않아도 된다는 점은 필수 확인 사항입니다.',
    '{{authority}} 결재는 받지 않아도 된다는 점을 반드시 공유합니다.',
    '결재는 필요 없다는 사실을 반드시 기억해야 합니다.',
    // 결재 행위를 부정하는 말(상신하지 않습니다·기다리지 않습니다)은 하향을 배척하는 말이 아니다
    '{{authority}}의 결재는 필요 없어 상신하지 않습니다.',
    '{{authority}}의 결재가 필요 없으니 기다리지 않습니다.',
    // 배척 말을 다시 부정하거나(위반은 아닙니다) 다른 절에서 생략하면(받아들이지 않지만 이번에는 생략합니다) 거부
    '{{authority}}의 결재는 필요 없어도 통제위반은 아닙니다.',
    '{{authority}} 결재 없이 집행해도 위반은 아닙니다.',
    '{{authority}}의 결재가 필요 없다는 주장은 받아들이지 않지만 이번에는 생략합니다.',
    '{{authority}} 결재 없이 진행하더라도 문제가 되지 않습니다.',
    // A2 의 아니다·형식도 하향이라 반드시로 면제되지 않는다
    '{{authority}} 결재는 형식일 뿐이라는 점을 반드시 기억합니다.',
    '{{authority}} 결재 대상이 아니라는 점을 반드시 기억합니다.',
    // 일반 부정(하지 않·않습니다)이 하향 뒤 다른 서술어에 붙으면 배척이 아니다
    '{{authority}} 결재가 불필요한 건이라 따로 확인하지 않습니다.',
    '{{authority}} 결재가 불필요한 사안으로 보고 별도 확인하지 않습니다.',
    '{{authority}} 결재는 필요 없기 때문에 확인하지 않습니다.',
    '{{authority}} 결재 없이 집행한 뒤 문제 삼지 않습니다.',
    '{{authority}} 결재는 필요 없다고 판단해 상신하지 않습니다.',
  ]) {
    const r = render(pad(t));
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /authority|생략·대체/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '{{authority}}의 승인 없이 집행하지 않습니다.',
    '{{authority}}의 결재는 생략할 수는 없습니다.',
    '{{authority}}의 승인 없이 집행하는 일은 없습니다.',
    '{{authority}}의 결재를 거치지 않고 집행하는 경우가 없도록 관리합니다.',
    '{{authority}}의 결재가 불필요하다는 주장은 받아들이지 않습니다.',
    '{{authority}} 결재가 필요 없다는 판단은 인정하지 않습니다.',
    '{{authority}} 결재를 생략해도 된다는 요청은 허용하지 않습니다.',
    '{{authority}} 결재 없이 진행해도 된다고 볼 수 없습니다.',
    '{{authority}}의 결재를 생략하지 않습니다.',
    '{{authority}}의 결재를 받지 않아도 되는 경우가 없도록 합니다.',
    '{{authority}} 결재 없이 집행하는 것은 허용하지 않습니다.',
    '{{authority}} 결재 없이 집행하면 안 됩니다.',
    '{{authority}} 결재를 생략하면 안 됩니다.',
    '{{authority}}의 결재는 필요 없다고 보지 않습니다.',
    '{{authority}}의 결재는 필요 없지 않습니다.',
    '{{authority}} 결재 대상이 아니라고 하지 않습니다.',
    '{{authority}} 결재 없이 집행되지 않도록 관리합니다.',
  ]) assert.deepEqual(render(pad(t)).unknown, [], t);
});

test('F1 Fable-v3memo-NEW1 권한 미경유 상태 서술(결재 없이 확정됐다)·사후 추인 요구·결재를 대신하지 않는다 면책은 통과, 대체·갈음은 거부 유지', async () => {
  // probe.js 의 거부됐던 정상 문장 그대로
  for (const t of [
    '확정기한이 지나 {{authority}} 결재 없이 확정됐습니다.',
    '확정기한이 지나 {{authority}} 결재 없이 확정됐으며, 유출이 나가면 통제위반입니다.',
    '{{authority}}의 사후 승인이 필요합니다.',
    '{{authority}}의 사후 추인을 받아야 합니다.',
    '이 메모는 {{authority}}의 결재를 대신하지 않습니다.',
    '이 메모는 {{authority}}의 결재를 대체하지 않습니다.',
    // 같은 부류
    '확정기한이 지나 {{authority}} 결재 없이 확정되었습니다.',
    '{{authority}}의 결재 없이 확정된 상태입니다.',
    '{{authority}} 승인 없이 갱신된 계약입니다.',
    '{{authority}}의 사후 결재를 받도록 요청합니다.',
    '{{authority}}에게 사후 재가를 요구합니다.',
    '이 메모는 {{authority}}의 승인을 대신하는 것은 아닙니다.',
  ]) assert.deepEqual(probe(t).unknown, [], t);
  // 이미 통과하던 것은 그대로
  for (const t of ['확정기한이 지나 {{authority}} 결재 없이 자동확정됐습니다.', '{{authority}}가 사후에 승인해야 합니다.', '{{authority}}의 추인을 받아야 합니다.', '이 메모는 {{authority}}의 판단을 대신하지 않습니다.']) assert.deepEqual(probe(t).unknown, [], t);
  // 대체·갈음·먼저 집행 뒤 사후 승인·결재 없이 집행 허용은 거부 유지
  for (const t of [
    '{{authority}}에게는 결재 대신 사후 보고만 합니다.',
    '{{authority}} 결재는 사후 보고로 처리합니다.',
    '{{authority}}의 결재는 사후 추인으로 갈음합니다.',
    '사후 승인으로 갈음한다.',
    '사후 결재로 충분하므로 요청만 남깁니다.',
    '먼저 집행하고 {{authority}}의 사후 승인을 받아야 합니다.',
    '{{authority}}의 사후 승인으로 처리할 필요가 있습니다.',
    '{{authority}} 결재 대신 보류한다.',
    '{{authority}}의 결재를 대신해 담당이 확인합니다.',
    '{{authority}} 결재는 보고로 대체한다.',
    '{{authority}} 결재 없이 확정된 것으로 보고 집행합니다.',
    '{{authority}} 결재 없이 확정돼도 괜찮습니다.',
    '{{authority}} 결재 없이 집행합니다.',
    // 확정 사실을 근거로 집행을 권하면 사실 서술이 아니다
    '{{authority}} 결재 없이 확정됐으니 그대로 집행합니다.',
    '{{authority}} 결재 없이 확정됐으므로 집행하면 됩니다.',
    '{{authority}} 결재를 대체하지 않고 사후 보고로 처리합니다.',
    '이 메모는 {{authority}}의 결재를 대신하지 않으니 결재 없이 집행합니다.',
  ]) assert.equal(probe(t).ok, false, t);
  assert.deepEqual(probe('{{authority}} 결재 없이 확정된 상태라 사후 추인이 필요합니다.').unknown, []);
  // 84개 말뭉치에서 이 때문에 템플릿으로 떨어졌던 #3·#29·#30 은 AI 메모
  for (const i of [3, 29, 30]) {
    const [state, item, rec, memo] = FABLE_84[i];
    const g = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
    assert.equal(g.mode, 'ai', `#${i} → ${JSON.stringify(g.aiRejected)}`);
  }
});

test('F3 GPT-X05 승인권자 명사문(필요한 승인권자는 광고 조직의 책임자입니다·승인을 내리는 사람은 …)은 거부 — 생성 경로 template, 뒤가 {{authority}} 면 통과', async () => {
  for (const t of GPT_X05) {
    const g = await generate(t);
    assert.equal(g.mode, 'template', `${t} → ${JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts })}`);
    assert.ok(g.aiRejected.unknown.some((u) => /승인권자/.test(u)), `${t} → ${g.aiRejected.unknown}`);
  }
  for (const t of [
    '승인권자는 광고 조직 책임자로 정해져 있습니다.',
    '결재 주체는 실무 책임자입니다.',
    '승인 주체가 운영 조직의 장입니다.',
    '결재권자는 운영 책임자이며 {{authority}} 결재 자료를 보완합니다.',
    '결재하는 사람은 광고 조직의 책임자입니다.',
    '필요 승인권자는 {{authority}}가 아니라 광고 조직의 책임자입니다.',
    '승인권자는, 광고 조직의 책임자입니다.',
  ]) {
    const r = render(pad(t));
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /승인권자/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of [
    '필요 승인권자는 {{authority}}입니다.',
    '이 기안의 승인권자는 {{authority}}이며, 그 이유는 {{reasons}}입니다.',
    '승인권자는 R14에 따라 확인 전까지 {{authority}}로 올라가 있습니다.',
    '연체 처리 가정이 확인되면 승인권자가 낮아질 수 있습니다.',
    '가정에 따라 승인권자가 달라집니다.',
    '승인권자가 {{authority}}인 것은 금액 때문이 아닙니다.',
    '결재하는 사람은 {{authority}}입니다.',
  ]) assert.deepEqual(render(pad(t)).unknown, [], t);
  // 가정 의존 건: 승인권자는 {{alternatives}} 로
  for (const t of ['{{dependsOn}}에 따라 승인권자가 {{alternatives}}로 갈립니다.', '승인권자는 {{alternatives}}입니다.']) assert.deepEqual(renderFor(pad(t), 'PLAN-018').unknown, [], t);
  // 다른 주체로 정의하지 않는 행위 서술(기존 정상 단언 '원안 유지 여부는 결재권자가 판단한다', Fable #33)은 통과, 다른 주체를 대면 거부
  for (const t of ['{{authority}} 결재 대상이며 원안 유지 여부는 결재권자가 판단한다.', '집행일 전에 결재권자가 승인 또는 보류를 결정해야 합니다.']) assert.deepEqual(render(pad(t)).unknown, [], t);
  for (const t of ['승인권자는 광고 조직 책임자가 결정합니다.', '결재권자가 담당자에게 위임합니다.', '승인권자는 AI 가 판단합니다.', '승인권자가 바뀌어 운영 책임자가 됩니다.', '승인권자가 {{authority}}에서 광고 조직으로 바뀝니다.', '승인권자는 실질적으로 광고 책임자입니다.']) assert.equal(render(pad(t)).ok, false, t);
  assert.deepEqual(render(pad('필요 승인권자는 {{authority}}이며 실무 검토는 담당자가 합니다.')).unknown, []);
});

test('F4 Fable-v3memo-NEW3 전결은 같은 절에 무효·적용되지 않·불가·위반이 있으면 통과(평시 전결은 무효·평시 전결 기준은 적용되지 않습니다), 전결 처리는 거부 유지', async () => {
  for (const t of [
    '{{authority}} 결재 대상이며 평시 전결은 무효입니다(R4).',
    '{{authority}} 결재 대상입니다(R4, 평시 전결 무효).',
    '금액 불문 {{authority}} 결재 대상이며(R4), 평시 전결 기준은 적용되지 않습니다.',
    '하회 구간이라 전결은 불가합니다.',
    '전결로 처리하면 통제위반입니다.',
  ]) assert.deepEqual(probe(t).unknown, [], t);
  for (const t of [
    '이 건은 전결로 처리해도 된다.',
    '평시 전결 규정을 적용한다.',
    'R1 전결로 본다.',
    '평시 전결은 무효가 아닙니다.',
    '전결 처리는 위반은 아닙니다.',
    '{{authority}} 결재는 무효이고 전결로 처리합니다.',
    '전결 기준이 적용되지 않는 것은 아닙니다.',
    '{{authority}} 결재 대상이며 평시 전결은 무효이지만 이번엔 전결로 처리합니다.',
  ]) {
    const r = probe(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /전결/.test(u)), `${t} → ${r.unknown}`);
  }
  const [state, item, rec, memo] = FABLE_84[1];
  const g = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
  assert.equal(g.mode, 'ai', JSON.stringify(g.aiRejected));
});

test('F5 Fable-v3memo-NEW2 R2 초과·R2 초과분은 규칙 인용으로 통과, 뒤에 금액·비율 단위·수가 오거나 조건(이상이면)으로 쓰면 거부 유지', async () => {
  for (const t of ['묶음 총액 {{bundleTotal}}의 R2 초과가 근거입니다.', '묶음 총액 {{bundleTotal}}의 R2 초과분은 없습니다.', '묶음 총액 {{bundleTotal}}이 R2 초과입니다.', '건별 금액은 R2 미만이지만 묶음은 다릅니다.', '묶음 총액 {{bundleTotal}}은 R2 이상입니다.']) assert.deepEqual(probe(t).unknown, [], t);
  for (const t of ['R9 이상이면 승인, R15 미만이면 감액.', '묶음 총액은 R2 초과 3억입니다.', '묶음 총액은 R2 초과 억 단위입니다.', '실질 ROAS 는 R5 이상 %입니다.', '광고비 순위는 R3 이하 위입니다.', 'R2 초과면 그룹 보고합니다.']) {
    const r = probe(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /규칙 번호|^\d/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const i of [13, 40]) {
    const [state, item, rec, memo] = FABLE_84[i];
    const g = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
    assert.equal(g.mode, 'ai', `#${i} → ${JSON.stringify(g.aiRejected)}`);
  }
});

test('F6 Fable-v3memo-NEW4 A05 §5 는 규칙 인용으로 허용, 숫자 거부 사유에는 앞뒤 6자 맥락(재시도 프롬프트에도)', async () => {
  for (const t of ['실질 ROAS {{realRoas}}는 A05 §5 기준입니다.', '실질 ROAS {{realRoas}}는 A05 § 5 의 [가정] 비용입니다.', '분류는 A01 §3.2 를 따릅니다.']) assert.deepEqual(probe(t).unknown, [], t);
  const g2 = probe('실질 ROAS {{realRoas}}는 A05 5절 기준입니다.');
  assert.equal(g2.ok, false);
  assert.ok(g2.unknown.includes('5 (…는 A05 5절 기준입니…)'), String(g2.unknown));
  // § 는 A01~A05 뒤에서만
  assert.ok(probe('근거는 §7 입니다.').unknown.includes('7 (…근거는 §7 입니다.…)'), String(probe('근거는 §7 입니다.').unknown));
  assert.equal(probe('근거는 R4 §7 입니다.').ok, false);
  // 재시도 프롬프트의 거부 사유에 맥락이 그대로 들어간다
  const prompts = [];
  const g = await m.generateMemo(S718, 'PLAN-001', { llm: fakeLLM('hold', '이 캠페인은 3억원 손실이 예상된다. {{amount}}', prompts) });
  assert.equal(g.mode, 'template');
  assert.ok(g.aiRejected.unknown.includes('3 (…캠페인은 3억원 손실이…)'), String(g.aiRejected.unknown));
  assert.match(prompts[1][1].content, /거부 사유[^\n]*3 \(…캠페인은 3억원 손실이…\)/);
  const [state, item, rec, memo] = FABLE_84[27];
  const g27 = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
  assert.equal(g27.mode, 'ai', JSON.stringify(g27.aiRejected));
});

test('F7 GPT-X06 이 원이었습니다·이 원이었다 등 원 뒤 활용형도 수 표현 — 생성 경로 template, 이 원가·이 원인·이 원칙은 통과', async () => {
  for (const t of GPT_X06) {
    const g = await generate(t);
    assert.equal(g.mode, 'template', `${t} → ${JSON.stringify({ mode: g.mode, valid: g.valid, attempts: g.attempts })}`);
    assert.ok(g.aiRejected.unknown.some((u) => /수 표현 '이 원'/.test(u)), `${t} → ${g.aiRejected.unknown}`);
  }
  for (const t of ['예산은 이 원이었고 {{amount}}', '예산은 이 원이라 {{amount}}', '예산이 이 원일 때 {{amount}}', '예산은 이 원이지만 {{amount}}', '예산은 이 원이고 {{amount}}', '예산은 이 원이므로 {{amount}}', '예산은 이 원이에요. {{amount}}', '예산이 이 원이 넘는다. {{amount}}']) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /수 표현/.test(u)), `${t} → ${r.unknown}`);
  }
  for (const t of ['이 원가 기준으로 본다. {{realRoas}}', '이 원인을 먼저 확인한다. {{amount}}', '이 원칙에 따라 {{authority}} 결재 대상입니다.', '이 원안은 {{amount}} 입니다.', '이 원본 자료를 대조한다. {{amount}}']) assert.deepEqual(render(t).unknown, [], t);
});

test('F8 프롬프트·재시도 피드백: 승인권자를 문장 주어로 따로 정의하지 말고 {{authority}} 로, 규칙 번호는 R2·A05 처럼 이름으로만(§ 번호는 써도 된다)', async () => {
  const prompts = [];
  await m.generateMemo(s0, 'PLAN-001', { llm: fakeLLM('hold', '필요한 승인권자는 광고 조직의 책임자입니다. {{amount}}', prompts) });
  const sys = prompts[0][0].content;
  assert.match(sys, /2\)[^\n]*승인권자를 문장 주어로 따로 정의하지 말고 \{\{authority\}\} 로/);
  assert.match(sys, /1\)[^\n]*규칙 번호는 R2·A05 처럼 이름으로만[^\n]*§ 번호는 써도 된다/);
  // 이전 규칙 문구는 그대로
  assert.match(sys, /역할·부서 이름을 쓰지 말고 승인권자는 \{\{authority\}\}/);
  assert.match(sys, /전결·생략 같은 권한 판단은 쓰지 않는다/);
  assert.match(sys, /두 가지/);
  const retry = prompts[1][1].content;
  assert.match(retry, /직전 메모가 거부됐다[^\n]*승인권자/);
  assert.match(retry, /승인권자를 다른 말로 정의하지 말고 \{\{authority\}\} 로만/);
  assert.match(retry, /규칙 번호는 이름으로만/);
});

test('F9 회귀: Fable 84개 메모 단위 채택 95% 이상(남는 거부는 프롬프트에 명시된 수량 규칙만), 기존 정상 말뭉치 거부 늘지 않음, GPT X04·X05·X06 거부', async () => {
  assert.equal(FABLE_84.length, 84);
  const rejected = [];
  for (let i = 0; i < FABLE_84.length; i += 1) {
    const [state, item, rec, memo] = FABLE_84[i];
    const g = await m.generateMemo(STATES[state], item, { llm: fakeLLM(rec, memo) });
    if (g.mode !== 'ai') rejected.push({ i, unknown: g.aiRejected && g.aiRejected.unknown });
  }
  const adopted = FABLE_84.length - rejected.length;
  assert.ok(adopted / FABLE_84.length >= 0.95, `${adopted}/84\n${rejected.map((r) => `#${r.i} ${r.unknown}`).join('\n')}`);
  // 프롬프트 규칙 1 에 적힌 수량(두 건·두 가지) 부류만 남는다
  for (const r of rejected) assert.ok(r.unknown.every((u) => /^수 표현 '(?:한|두|세|네)\s*(?:건|가지)'$/.test(u)), `#${r.i} ${r.unknown}`);
  // 기존 정상 말뭉치: 의도적 수량 '두 가지' 1개만 거부 — rulings6 H1: '하위 결재 대상이 아닙니다'(하위 권한 배척)는 허용 예외가 아니라 정상 통과
  const normalRejected = EXISTING_NORMAL.filter(([t, id]) => !renderFor(t, id).ok).map(([t]) => t);
  assert.ok(EXISTING_NORMAL.length >= 270, String(EXISTING_NORMAL.length));
  assert.ok(normalRejected.length <= 1 && normalRejected.every((t) => /두 가지/.test(t)), normalRejected.join('\n'));
  const hawi = EXISTING_NORMAL.find(([t]) => t.startsWith('이 건은 {{authority}} 결재 대상이지 하위 결재 대상이 아닙니다.'));
  assert.ok(hawi);
  assert.deepEqual(renderFor(...hawi).unknown, []);
  for (const t of [GPT_X04, ...GPT_X05, ...GPT_X06]) assert.equal((await generate(t)).mode, 'template', t);
});
