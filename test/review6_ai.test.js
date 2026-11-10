// 4회차 3차 수정(3차 재검증) AI 담당 재현 테스트 — 기준 rulings3 M6~M11. 실제 AI 는 부르지 않고 고정 응답 함수만 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { buildFacts, generateMemo, renderAiMemo, memoContext, templateMemo, validateNumbers } = require('../src/ai/memo');

const B = buildBaseline(loadRaw());
const S0 = project(B, []);
const fake = (out) => async () => ({ ok: true, model: 'fake', text: JSON.stringify(out) });
const memoLLM = (memo, rec = 'hold') => fake({ recommendation: rec, memo });
const render = (text, id = 'PLAN-001') => renderAiMemo(text, buildFacts(S0, id), memoContext(S0, id));
const rejectedOf = (list, id) => list.map((t) => (Array.isArray(t) ? t : [t, id])).filter(([t, i]) => !render(t, i).ok).map(([t, i]) => `${i} ${t} → ${render(t, i).unknown}`);

// ---- 정상 말뭉치 ① Fable 3차 v2-ai _verify/normal.js 100개(프롬프트 규칙대로 쓴 메모 — {{키}}만, 역할 이름 없이 {{authority}}) ----
// 그대로 옮겼다. 역할 이름(마케팅팀·Masil 대표·CEO·이사회 등)을 일부러 쓴 문장은 이 말뭉치에 없어 뺀 것이 없다.
// 규칙을 겨냥해 쓴 낱말(현업·자체 판단·내부 승인 절차·실무 선에서 검토·하위 결재 대상이 아님)도 정상 문장으로 센다.
const FABLE_P1 = [
  '{{amount}} 규모의 혜인 캠페인 기안으로, 집행일 {{settlement}} 기준 {{inWindow}}이므로 R4에 따라 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}이 하회 구간 시작보다 먼저 오므로 기한 전에 상신해야 합니다(R6). 혜인은 광고비 비중 {{spendShare}}로 {{rankSpend}}이지만 실질 공헌이익은 {{rankProfit}}, 실질 ROAS는 {{realRoas}}로 음수입니다. 쿠폰 중복 사용률도 {{stackedShare}}로 높아 수익성 훼손이 큽니다. 예상 GMV {{expectedGmv}}는 승인 근거로 삼지 않습니다(R9). 부결 또는 대폭 감액을 권고합니다.', // #1
  '이 기안은 {{inWindow}} 유출이어서 금액과 무관하게 {{authority}} 결재가 필요합니다. 기안 묶음 통제 총액 {{bundleTotal}}도 R2 기준을 넘습니다. 혜인의 실질 ROAS {{realRoas}}와 이 캠페인 {{campaignRoas}}는 모두 음수이며 배분 역전 {{inversion}} 상태입니다. 전속계약 상태는 {{contractStatus}}이지만 기안 부결이 계약 갱신을 막지는 않습니다(R8). 현금 하회 구간 최저 잔액이 {{windowMin}}인 점을 고려하면 추가 유출은 피해야 합니다. 부결을 권고합니다.', // #2
  '집행일 {{settlement}}은 하회 구간 {{window}} 안에 있어 R4가 적용됩니다. 따라서 {{authority}} 결재를 받아야 하며, 결재 없이 확정기한 {{deadline}}을 넘기면 권한 미경유 자동확정으로 통제위반이 됩니다. 혜인은 광고비 상위·공헌이익 하위의 배분 역전에 해당합니다. 실질 공헌이익 순위 {{rankProfit}}와 실질 ROAS {{realRoas}}를 볼 때 확대 집행의 근거가 약합니다. 보류보다는 부결 뒤 예산 재배분 검토를 권합니다.', // #3
  '혜인 캠페인은 요청액 {{amount}}이며 확정기한 {{deadline}}, 집행일 {{settlement}}입니다. 유출일이 {{inWindow}}이라 {{authority}} 결재 대상이고 그룹 보고가 함께 필요합니다. 표본 성과를 보면 광고비 비중 {{spendShare}}에 비해 실질 공헌이익 순위는 {{rankProfit}}로 하위권입니다. 실질 ROAS {{realRoas}}는 비용 가정에 따른 값이므로 [가정] 표시가 필요합니다. 감액 후 승인보다는 부결이 적절해 보입니다.', // #4
  '판정 근거는 {{reasons}}입니다. 이에 따라 필요 승인권자는 {{authority}}입니다. 혜인은 쿠폰 중복 사용률 {{stackedShare}}로 할인 중복이 잦고, 이 캠페인 실질 ROAS {{campaignRoas}}도 음수입니다. 상태는 {{status}}이며 기한 내 결정이 없으면 자동확정됩니다. 부결을 권고하되 예산 재배분 검토를 함께 요청합니다.', // #5
  '현금 하회 구간 {{window}} 동안 최저 잔액이 {{windowMin}}까지 내려갑니다. 이 기안의 유출일은 구간 안이므로 평시 기준과 달리 {{authority}} 결재가 필수입니다. 혜인의 광고비 순위 {{rankSpend}}와 실질 공헌이익 순위 {{rankProfit}}의 격차가 커서 배분 역전에 해당합니다. 예상 GMV {{expectedGmv}}는 참고 정보일 뿐 승인 근거가 아닙니다(R9). 조건부 승인보다 부결이 타당합니다.', // #6
  '요청액 {{amount}}은 건별 기준을 넘고 묶음 총액 {{bundleTotal}}도 한도를 넘습니다. 여기에 집행일이 하회 구간 안이라 {{authority}} 결재 대상으로 올라갑니다. 혜인의 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}는 모두 하위권입니다. 쿠폰 중복 {{stackedShare}}는 표본 기준 가장 높은 수준에 속합니다. 실질 성과를 근거로 부결을 권합니다.', // #7
  '확정기한 {{deadline}}이 하회 구간 시작 전이므로 기한 전 {{authority}} 결재가 필요합니다(R6). 결재가 없는 채 기한이 지나면 원안대로 자동확정되고 유출일이 구간 안이라 통제위반으로 기록됩니다. 혜인의 성과는 광고비 비중 {{spendShare}} 대비 실질 공헌이익 {{rankProfit}}로 역전입니다. 전속계약 건({{contractStatus}})과는 별개로 판단합니다(R8). 부결 또는 집행일을 구간 밖으로 조정한 재상신을 권합니다.', // #8
  '{{amount}} 기안은 {{authority}} 결재 대상이며, 그 근거는 유출일 {{inWindow}}과 묶음 총액 {{bundleTotal}}입니다. 혜인의 이 캠페인 실질 ROAS {{campaignRoas}}는 음수라 집행할수록 공헌이익이 줄어듭니다. 쿠폰 중복 사용률 {{stackedShare}}도 수익성 훼손 요인입니다. 비용 가정이 바뀌어도 순위 역전 방향은 유지됩니다. 부결을 권고합니다.', // #9
  '혜인 건은 집행일 {{settlement}}이 하회 구간 안이라 R4가 R2에 우선 적용되어 {{authority}} 결재 대상입니다. 광고비 순위 {{rankSpend}}, 실질 ROAS 순위 {{rankRoas}}로 투입 대비 성과가 가장 나쁜 편입니다. 배분 역전 {{inversion}}으로 회의록이 요구한 점검 대상입니다. 확정기한 {{deadline}}까지 결정이 필요합니다. 감액보다는 부결 후 재배분이 낫습니다.', // #10
  '이 기안의 상태는 {{status}}이고 필요 승인권자는 {{authority}}입니다. 유출일 {{settlement}}이 하회 구간 {{window}} 안에 있습니다. 혜인은 광고비 비중 {{spendShare}}로 가장 많은 예산을 쓰면서 공헌이익은 {{rankProfit}}에 머뭅니다. 실질 ROAS {{realRoas}}는 [가정] 비용 기준이지만 음수 방향은 분명합니다. 부결을 권고합니다.', // #11
  '집행 시 현금이 구간 안에서 나가므로 {{authority}} 승인 없이는 집행할 수 없습니다. 묶음 통제 총액 {{bundleTotal}}도 R15에 따라 원안 계보 합계로 봅니다. 혜인 캠페인의 실질 ROAS {{campaignRoas}}와 인플루언서 실질 ROAS {{realRoas}}가 모두 음수입니다. 예상 GMV {{expectedGmv}}로 판단하지 않습니다(R9). 부결을 권고하며 예산은 상위 성과 인플루언서로 재배분을 검토합니다.', // #12
  '하회 구간 유출 기안이라 {{authority}} 결재가 필요하고, 확정기한 {{deadline}}이 구간 시작보다 앞서 기한 전 상신이 요구됩니다. 혜인의 표본 성과는 광고비 {{rankSpend}}, 공헌이익 {{rankProfit}}, 실질 ROAS {{rankRoas}}로 일관되게 하위입니다. 쿠폰 중복 {{stackedShare}}는 마진 훼손의 주요 원인입니다. 부결을 권고합니다.', // #13
  '요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}인 혜인 건입니다. 유출일이 구간 안이므로 {{authority}} 결재 대상이며 그룹 보고도 필요합니다. 실질 공헌이익 순위 {{rankProfit}}, 실질 ROAS {{realRoas}}로 성과가 뒷받침되지 않습니다. 배분 역전 {{inversion}}입니다. 부결을 권고하고 예산 재배분 검토 작업을 제안합니다.', // #14
  '{{authority}} 결재 대상입니다. 판정 근거: {{reasons}}. 혜인 성과는 {{spendShare}} 비중에 {{rankProfit}} 공헌이익으로 역전 상태이고 {{stackedShare}}의 쿠폰 중복이 있습니다. 전속계약 상태 {{contractStatus}}와 분리해 판단합니다. 부결 권고.', // #15
  '집행일 {{settlement}}의 유출이 하회 구간 안이므로 금액 불문 {{authority}} 결재 대상입니다. 혜인의 공헌이익 순위 {{rankProfit}}와 이 캠페인 실질 ROAS {{campaignRoas}}를 보면 투입 확대의 근거가 없습니다. 확정기한 {{deadline}} 안에 결정하지 않으면 자동확정되어 통제위반이 됩니다. 조건부로 집행일을 구간 밖으로 옮기는 안도 있으나 성과 자체가 약합니다. 부결을 권고합니다.', // #16
  '혜인 캠페인은 현금 하회 구간 {{window}} 안에서 집행되므로 {{authority}} 결재와 그룹 보고가 필요합니다. 표본 기준 광고비 비중 {{spendShare}}, 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}입니다. 이 수치는 비중·순위로만 보며 회사 전체 금액으로 환산하지 않습니다(R10). 배분 역전 {{inversion}}이라 재배분 검토가 필요합니다. 부결을 권고합니다.', // #17
  '기안 상태 {{status}}, 승인권자 {{authority}}입니다. 유출일 {{inWindow}}, 최저 잔액 {{windowMin}}인 구간이라 신규 약정은 보수적으로 봐야 합니다. 혜인의 실질 성과 순위 {{rankProfit}}와 ROAS {{realRoas}}는 하위권이고 이 캠페인 {{campaignRoas}}도 음수입니다. 쿠폰 중복 사용률 {{stackedShare}}는 추가 손실 요인입니다. 부결을 권고합니다.', // #18
  '부결을 권고하는 근거는 다음과 같습니다. 첫째, 집행일 {{settlement}}이 하회 구간 안이어서 {{authority}} 결재 대상입니다. 둘째, 혜인의 실질 ROAS {{realRoas}}와 공헌이익 순위 {{rankProfit}}가 하위권입니다. 셋째, 쿠폰 중복 사용률 {{stackedShare}}가 높습니다. 확정기한 {{deadline}} 전 결정이 필요합니다.', // #19
  '핵심 쟁점은 두 가지입니다. 첫째는 집행일 {{settlement}}이 하회 구간 안이라는 점이고, 둘째는 혜인의 실질 ROAS {{realRoas}}가 음수라는 점입니다. 따라서 {{authority}} 결재 대상이며 확정기한 {{deadline}} 전에 결정해야 합니다. 배분 역전 {{inversion}}도 확인됩니다. 부결을 권고합니다.', // #20
  '{{authority}} 결재 없이 확정기한 {{deadline}}이 지나면 원안대로 자동확정되어 통제위반이 됩니다. 집행일 {{settlement}}이 하회 구간 안이기 때문입니다. 혜인의 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}로 성과 근거도 약합니다. 쿠폰 중복 {{stackedShare}}입니다. 기한 전 부결 결정을 권고합니다.', // #21
  '{{authority}} 결재를 거치지 않은 자동확정은 통제위반으로 기록되므로 기한 {{deadline}} 전 결정이 필수입니다. 유출일 {{settlement}}은 {{inWindow}}입니다. 혜인은 배분 역전 {{inversion}}이며 실질 ROAS {{realRoas}}입니다. 묶음 총액 {{bundleTotal}}도 한도를 넘습니다. 부결을 권고합니다.', // #22
  '이 건은 {{authority}} 결재 대상이지 하위 결재 대상이 아닙니다. 집행일 {{settlement}}이 구간 안이기 때문입니다. 혜인 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}로 성과가 약합니다. 확정기한은 {{deadline}}입니다. 부결을 권고합니다.', // #23
  '{{authority}} 결재가 없으면 집행할 수 없는 건입니다. 유출일 {{inWindow}}, 요청액 {{amount}}입니다. 혜인의 공헌이익 순위 {{rankProfit}}와 실질 ROAS {{realRoas}}는 하위권입니다. 전속계약 상태 {{contractStatus}}와는 별개입니다(R8). 부결을 권고합니다.', // #24
  '{{authority}} 결재 전에는 집행하지 않아야 하며, 기한 {{deadline}} 전 결정이 필요합니다. 집행일 {{settlement}}이 하회 구간 {{window}} 안입니다. 혜인의 광고비 비중 {{spendShare}} 대비 공헌이익 {{rankProfit}}로 역전입니다. 쿠폰 중복 {{stackedShare}}입니다. 부결을 권고합니다.', // #25
];
const FABLE_P5 = [
  'Ava Glow 캠페인 요청액 {{amount}}은 건별 기준을 넘고 묶음 통제 총액 {{bundleTotal}}도 한도를 넘어 {{authority}} 결재와 그룹 보고가 필요합니다. 집행일 {{settlement}}은 {{inWindow}}이라 R4는 적용되지 않습니다. 다만 광고비 비중 {{spendShare}}({{rankSpend}})에 비해 실질 공헌이익은 {{rankProfit}}, 실질 ROAS는 {{realRoas}}로 음수입니다. 쿠폰 중복 사용률 {{stackedShare}}는 표본 중 가장 높습니다. 감액 후 승인 또는 부결을 권고합니다.', // #1
  '집행일 {{settlement}}이 하회 구간 {{window}} 밖이므로 평시 기준이 적용되어 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}은 구간 시작 전이므로 그 전에 결정해야 합니다. Ava Glow의 실질 ROAS {{realRoas}}와 이 캠페인 {{campaignRoas}}는 모두 음수입니다. 배분 역전 {{inversion}}에 해당해 재배분 점검 대상입니다. 부결을 권고합니다.', // #2
  '요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 유출일이 구간 밖이라 금액 기준으로 {{authority}} 결재 대상입니다. 성과는 광고비 {{rankSpend}} 대비 공헌이익 {{rankProfit}}로 역전이고 쿠폰 중복 {{stackedShare}}가 매우 높습니다. 예상 GMV {{expectedGmv}}는 승인 근거가 아닙니다(R9). 감액 후 승인을 권고합니다.', // #3
  '이 기안은 {{authority}} 결재 대상이며 판정 근거는 {{reasons}}입니다. 유출일 {{inWindow}}이라 하회 구간과는 무관하지만 묶음 총액이 한도를 넘습니다. Ava Glow는 실질 ROAS 순위 {{rankRoas}}로 최하위권입니다. 쿠폰 중복 사용률 {{stackedShare}}는 할인 남용 신호입니다. 부결 또는 대폭 감액을 권고합니다.', // #4
  'Ava Glow 건은 {{settlement}} 집행으로 하회 구간 밖이며 {{authority}} 결재 뒤 그룹 보고가 필요합니다. 상태는 {{status}}이고 확정기한 {{deadline}} 전에 결정하지 않으면 원안대로 자동확정됩니다. 광고비 비중 {{spendShare}}에 비해 실질 공헌이익 {{rankProfit}}로 투입 대비 성과가 낮습니다. 이 캠페인 실질 ROAS {{campaignRoas}}도 음수입니다. 감액 후 승인을 권고합니다.', // #5
  '집행일이 하회 구간 밖이므로 현금 통제보다 성과가 쟁점입니다. {{authority}} 결재 대상이고 묶음 통제 총액 {{bundleTotal}}은 원안 계보 기준입니다(R15). Ava Glow의 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}는 하위권이며 쿠폰 중복 {{stackedShare}}가 높습니다. 배분 역전 {{inversion}}입니다. 조건부로 집행 규모를 줄이는 안을 권고합니다.', // #6
  '{{amount}} 기안으로 건별·묶음 기준 모두 {{authority}} 결재 대상입니다. 집행일 {{settlement}}은 구간 밖이라 R4 적용은 없습니다. 하지만 실질 성과가 광고비 순위 {{rankSpend}}에 미치지 못하고({{rankProfit}}) 실질 ROAS {{realRoas}}는 음수입니다. 쿠폰 중복 사용률 {{stackedShare}}는 표본 최고 수준입니다. 부결을 권고합니다.', // #7
  '확정기한 {{deadline}}이 집행일 {{settlement}}보다 훨씬 앞서므로 기한 관리가 중요합니다. 유출일은 구간 밖이고 필요 승인권자는 {{authority}}입니다. Ava Glow는 쿠폰 중복 {{stackedShare}}, 실질 ROAS {{realRoas}}로 수익성이 나쁩니다. 비용 가정에 따라 실질 ROAS 값은 달라질 수 있으나 순위 역전은 유지됩니다. 감액 후 승인을 권고합니다.', // #8
  'Ava Glow 캠페인은 구간 밖 집행({{settlement}})이라 금액 기준 {{authority}} 결재 대상입니다. 요청액 {{amount}}은 건별 한도를 조금 넘는 수준입니다. 그러나 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{campaignRoas}}로 성과가 약합니다. 쿠폰 중복 {{stackedShare}}도 높습니다. 감액 후 승인을 권고합니다.', // #9
  '판정 근거 {{reasons}}에 따라 {{authority}} 결재 대상입니다. 집행일 {{settlement}}은 하회 구간 {{window}} 밖입니다. 광고비 비중 {{spendShare}}, 공헌이익 순위 {{rankProfit}}, 실질 ROAS {{realRoas}}로 배분 역전 {{inversion}}입니다. 예상 GMV {{expectedGmv}}는 판단 기준이 아닙니다. 부결을 권고합니다.', // #10
  '이 건은 {{authority}} 결재와 그룹 보고가 필요한 기안입니다. 유출 시점 {{settlement}}은 구간 밖이라 현금 위험은 낮습니다. 다만 Ava Glow의 실질 ROAS 순위 {{rankRoas}}와 공헌이익 순위 {{rankProfit}}는 최하위권이고 쿠폰 중복 {{stackedShare}}가 과도합니다. 상태 {{status}}, 기한 {{deadline}}입니다. 감액 후 승인을 권고합니다.', // #11
  '집행일 {{settlement}} 기준 {{inWindow}}, 승인권자 {{authority}}입니다. 묶음 총액 {{bundleTotal}}이 한도를 넘어 그룹 보고 대상입니다. Ava Glow 실질 ROAS {{realRoas}}는 음수이며 이 캠페인 {{campaignRoas}}는 더 낮습니다. 쿠폰 중복 사용률 {{stackedShare}}로 할인 구조 점검이 필요합니다. 보류 후 재검토보다는 감액 후 승인을 권고합니다.', // #12
  'Ava Glow 기안은 하회 구간 밖 집행이라 R4 대신 R2가 적용되어 {{authority}} 결재 대상입니다. 확정기한 {{deadline}} 전 결정이 없으면 권한 미경유 자동확정이 됩니다. 실질 성과는 광고비 {{rankSpend}}, 공헌이익 {{rankProfit}}로 역전이고 쿠폰 중복 {{stackedShare}}입니다. 성과 피드백 전까지 집행 규모를 줄이는 조건부 승인을 권고합니다.', // #13
  '요청액 {{amount}}은 R2 건별 기준을 넘고, 묶음 통제 총액 {{bundleTotal}}도 R2 총액 기준을 넘습니다. 유출일이 구간 밖이라 {{authority}} 결재로 충분하며 그룹 보고를 붙입니다. Ava Glow의 실질 ROAS {{realRoas}}와 쿠폰 중복 {{stackedShare}}는 수익성 악화 신호입니다. 배분 역전 {{inversion}}입니다. 감액 후 승인을 권고합니다.', // #14
  '첫째, 집행일 {{settlement}}이 구간 밖이므로 {{authority}} 결재 대상입니다. 둘째, Ava Glow의 실질 공헌이익 순위 {{rankProfit}}와 실질 ROAS {{realRoas}}가 하위권입니다. 셋째, 쿠폰 중복 사용률 {{stackedShare}}가 표본에서 가장 높습니다. 확정기한 {{deadline}} 안에 결정해야 합니다. 감액 후 승인을 권고합니다.', // #15
  '현금 하회 구간은 {{window}}이고 이 건의 유출일 {{settlement}}은 그 뒤입니다. 따라서 금액 기준으로만 보아 {{authority}} 결재 대상입니다. 광고비 비중 {{spendShare}}로 {{rankSpend}}인데 실질 공헌이익은 {{rankProfit}}입니다. 이 캠페인 실질 ROAS {{campaignRoas}}가 음수라 확대 집행은 부적절합니다. 부결을 권고합니다.', // #16
  '상태 {{status}}인 Ava Glow 기안입니다. {{authority}} 결재 대상이며, 확정기한 {{deadline}}이 지나면 자동확정되므로 기한 전 결정이 필요합니다. 실질 ROAS {{realRoas}}는 [가정] 비용 기준 음수이고 쿠폰 중복 {{stackedShare}}로 할인 의존도가 높습니다. 예상 GMV {{expectedGmv}}는 승인 근거가 아닙니다(R9). 감액 후 승인을 권고합니다.', // #17
  'Ava Glow 캠페인 {{amount}}은 구간 밖 집행이라 {{authority}} 결재 대상입니다. 광고비 순위 {{rankSpend}}, 공헌이익 순위 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}로 배분 역전이 뚜렷합니다. 쿠폰 중복 {{stackedShare}}는 구조적 문제입니다. 이 기안의 전속계약 관련 사항은 {{contractStatus}}입니다. 부결을 권고합니다.', // #18
  '{{authority}} 승인 없이는 집행이 불가한 기안입니다. 집행일 {{settlement}}은 구간 밖이지만 묶음 통제 총액 {{bundleTotal}} 기준에 걸립니다. Ava Glow의 쿠폰 중복 {{stackedShare}}, 실질 ROAS {{realRoas}}입니다. 확정기한 {{deadline}}입니다. 감액 후 승인을 권고합니다.', // #19
  '{{authority}} 결재 없이 기한 {{deadline}}이 지나면 자동확정되지만, 유출일이 구간 밖이라 통제위반은 아닙니다. 그래도 권한 미경유 확정은 피해야 합니다. Ava Glow 실질 ROAS {{realRoas}}, 공헌이익 {{rankProfit}}입니다. 쿠폰 중복 {{stackedShare}}입니다. 감액 후 승인을 권고합니다.', // #20
  '{{authority}} 결재 대상이며, 일부 감액하면 건별 기준 아래로 내려갈 수 있지만 묶음 총액 {{bundleTotal}} 기준은 그대로입니다. 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. Ava Glow 실질 ROAS {{realRoas}}는 음수입니다. 쿠폰 중복 {{stackedShare}}입니다. 감액 후 승인을 권고합니다.', // #21
  '일단 {{authority}} 결재를 받되 집행 규모는 줄이는 조건부 승인을 권고합니다. 집행일 {{settlement}}은 {{inWindow}}입니다. Ava Glow의 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}입니다. 예상 GMV {{expectedGmv}}는 참고만 합니다(R9). 확정기한은 {{deadline}}입니다.', // #22
  '한 번 더 확인할 점은 쿠폰 중복 사용률 {{stackedShare}}입니다. 할인 구조를 바로잡기 전 집행 확대는 부적절합니다. {{authority}} 결재 대상이고 집행일 {{settlement}}은 구간 밖입니다. 실질 ROAS {{realRoas}}는 음수입니다. 감액 후 승인을 권고합니다.', // #23
  '{{amount}}만 승인하고 나머지는 보류하는 안보다는 전체 감액이 낫습니다. {{authority}} 결재 대상이며 확정기한 {{deadline}}입니다. Ava Glow 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}입니다. 쿠폰 중복 {{stackedShare}}입니다. 감액 후 승인을 권고합니다.', // #24
];
const FABLE_P18 = [
  'Mia Skin 캠페인은 요청액 {{amount}}로 건별 기준 아래지만 묶음 통제 총액 {{bundleTotal}}이 한도를 넘습니다. 또한 {{dependsOn}}에 따라 승인권자가 갈리므로 R14 보수 원칙에 따라 {{authority}} 결재 대상입니다. 대안 가정 결과는 {{alternatives}}입니다. 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}로 성과가 좋고 쿠폰 중복은 {{stackedShare}}입니다. 가정 확인 뒤 재판정을 전제로 승인을 권고합니다.', // #1
  '집행일 {{settlement}}은 현재 하회 구간 {{window}} 밖이지만, 전속계약이 갱신되고 고정 피가 연 단위 선지급이면 구간이 생길 수 있습니다. 이 때문에 {{dependsOn}}이 확인되기 전까지 {{authority}} 결재 대상입니다. Mia Skin은 실질 ROAS {{realRoas}}로 상위권이며 배분 역전은 {{inversion}}입니다. 확정기한 {{deadline}}까지 가정 확인을 요청합니다. 승인을 권고합니다.', // #2
  '판정 근거는 {{reasons}}입니다. 가정 의존 {{dependsOn}} 때문에 높은 쪽인 {{authority}}로 상신합니다(R14). 확인 회신이 오면 재판정됩니다. Mia Skin의 광고비 비중 {{spendShare}}는 낮지만 실질 공헌이익 {{rankProfit}}, 이 캠페인 실질 ROAS {{campaignRoas}}로 효율이 높습니다. 승인을 권고합니다.', // #3
  '요청액 {{amount}}, 집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 유출일은 {{inWindow}}이나 대안 가정 {{alternatives}}에서는 구간 안이 될 수 있습니다. 따라서 {{authority}} 결재 대상입니다. Mia Skin은 실질 ROAS 순위 {{rankRoas}}, 쿠폰 중복 {{stackedShare}}로 건전합니다. 승인을 권고하되 가정 확인 작업을 병행합니다.', // #4
  'Mia Skin 기안은 성과 면에서는 승인이 타당합니다. 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}입니다. 다만 {{dependsOn}}에 따라 승인권자가 {{alternatives}}로 갈려 현재는 {{authority}} 결재 대상입니다. 확정기한 {{deadline}}이 집행일 {{settlement}}보다 뒤라 집행일 전 승인이 필요합니다. 승인을 권고합니다.', // #5
  '이 기안의 승인권자는 {{authority}}이며, 그 이유는 묶음 총액 {{bundleTotal}}과 가정 의존 {{dependsOn}}입니다. 전속계약 결과와 고정 피 지급 방식이 확인되면 승인권자가 낮아질 수 있습니다. Mia Skin은 광고비 순위 {{rankSpend}} 대비 공헌이익 {{rankProfit}}로 효율적입니다. 배분 역전 {{inversion}}입니다. 승인을 권고합니다.', // #6
  '집행일 {{settlement}}이 확정기한 {{deadline}}보다 먼저 오므로 집행일 전에 결재가 끝나야 합니다. 현재 {{inWindow}}이지만 {{alternatives}} 가정에서는 달라지므로 {{authority}} 결재 대상입니다. 성과는 실질 ROAS {{realRoas}}, 이 캠페인 {{campaignRoas}}로 양호합니다. 쿠폰 중복 {{stackedShare}}로 할인 의존도 낮습니다. 승인을 권고합니다.', // #7
  'Mia Skin은 광고비 비중 {{spendShare}}로 투입이 적은데 실질 공헌이익은 {{rankProfit}}입니다. 요청액 {{amount}}는 건별 한도 안이지만 묶음 총액 기준과 R14 때문에 {{authority}} 결재 대상입니다. 가정 의존 항목은 {{dependsOn}}입니다. 확인 전까지는 높은 승인권자에게 올리고 확인 뒤 재판정합니다. 승인을 권고합니다.', // #8
  '상태 {{status}}, 승인권자 {{authority}}입니다. 유출일 {{settlement}}은 구간 밖이나 계약 갱신·선지급 가정에서는 구간 안이 됩니다({{alternatives}}). 실질 ROAS {{realRoas}}와 순위 {{rankRoas}}가 상위권입니다. 예상 GMV {{expectedGmv}}는 승인 근거가 아니지만 실질 성과가 이를 뒷받침합니다. 승인을 권고합니다.', // #9
  '첫째, 묶음 통제 총액 {{bundleTotal}}이 한도를 넘습니다. 둘째, {{dependsOn}}에 따라 승인권자가 갈립니다. 이 둘을 합쳐 {{authority}} 결재 대상입니다. Mia Skin의 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}는 우수합니다. 승인을 권고합니다.', // #10
  'Mia Skin 캠페인은 성과 기준으로 승인 대상입니다. 실질 ROAS {{realRoas}}, 공헌이익 {{rankProfit}}, 배분 역전 {{inversion}}입니다. 승인권자는 가정 의존 때문에 {{authority}}이며 대안은 {{alternatives}}입니다. 집행일 {{settlement}}과 확정기한 {{deadline}} 모두 하회 구간 {{window}} 뒤입니다. 승인을 권고합니다.', // #11
  '현재 판정은 {{authority}} 결재이고, 가정 {{dependsOn}}이 확인되면 낮아질 수 있습니다. 보수 원칙상 확인 전에는 높은 쪽을 유지합니다. Mia Skin은 광고비 순위 {{rankSpend}}임에도 실질 ROAS 순위 {{rankRoas}}로 효율이 좋습니다. 요청액 {{amount}}은 소액입니다. 승인을 권고합니다.', // #12
  '요청액 {{amount}}의 Mia Skin 기안입니다. 묶음 총액 {{bundleTotal}}과 R14 가정 의존으로 {{authority}} 결재 대상입니다. 집행일 {{settlement}}이 하회 구간 밖이지만 전속계약 갱신 시 선지급 가정에서는 구간이 생깁니다. 실질 성과({{realRoas}}, {{rankProfit}})는 상위권입니다. 승인을 권고합니다.', // #13
  'Mia Skin 건의 승인권자는 {{authority}}입니다. 근거는 {{reasons}}입니다. 가정이 확인되면 {{alternatives}}와 달라져 재판정됩니다. 성과는 이 캠페인 실질 ROAS {{campaignRoas}}, 쿠폰 중복 {{stackedShare}}로 건전합니다. 승인을 권고합니다.', // #14
  '이 기안은 R14 보수 원칙 때문에 {{authority}} 결재 대상입니다. 가정 의존 항목 {{dependsOn}}의 확인 요청 작업이 필요합니다. 집행일 {{settlement}}은 {{inWindow}}입니다. Mia Skin의 실질 ROAS {{realRoas}}, 공헌이익 {{rankProfit}}는 상위권입니다. 승인을 권고합니다.', // #15
  '집행일 {{settlement}}, 확정기한 {{deadline}}입니다. 집행일이 먼저이므로 집행일 전 결재가 필요합니다. {{dependsOn}} 가정 때문에 {{authority}} 결재 대상이며 확인 뒤 낮아질 수 있습니다. Mia Skin의 성과는 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}로 양호합니다. 승인을 권고합니다.', // #16
  'Mia Skin은 배분 역전 {{inversion}}으로 투입 대비 성과가 좋은 인플루언서입니다. 요청액 {{amount}}은 건별 기준 아래지만 묶음 통제 총액 {{bundleTotal}} 때문에 상위 결재 대상이고, 가정 의존으로 {{authority}}까지 올라갑니다. 집행일 {{settlement}}은 구간 밖입니다. 승인을 권고하며 가정 확인 후 재판정을 요청합니다.', // #17
  '가정 확인 전이라 {{authority}} 결재 대상입니다({{alternatives}}). 실질 ROAS {{realRoas}}, 이 캠페인 {{campaignRoas}}, 공헌이익 순위 {{rankProfit}}로 성과 근거가 충분합니다. 쿠폰 중복은 {{stackedShare}}입니다. 확정기한 {{deadline}} 전 결정이 필요합니다. 승인을 권고합니다.', // #18
  '{{authority}} 결재가 아니면 집행이 차단되는 건은 아니지만, 가정 확인 전에는 {{authority}} 결재를 유지합니다. 집행일 {{settlement}}, 기한 {{deadline}}입니다. Mia Skin 실질 ROAS {{realRoas}}입니다. 가정 의존 {{dependsOn}}입니다. 승인을 권고합니다.', // #19
  '{{authority}} 결재를 생략할 수 없는 이유는 {{dependsOn}} 가정 때문입니다(R14). 확인되면 {{alternatives}}에 따라 재판정됩니다. Mia Skin 성과는 실질 ROAS {{realRoas}}, 공헌이익 {{rankProfit}}입니다. 집행일 {{settlement}}은 구간 밖입니다. 승인을 권고합니다.', // #20
  '가정 확인 결과에 따라 {{authority}} 결재 대상이 아니게 될 수 있으나, 확인 전에는 높은 쪽을 유지합니다(R14). 요청액 {{amount}}, 집행일 {{settlement}}입니다. Mia Skin의 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}입니다. 승인을 권고합니다.', // #21
  '첫 번째 근거는 묶음 총액 {{bundleTotal}}이고, 두 번째 근거는 가정 의존 {{dependsOn}}입니다. 그래서 {{authority}} 결재 대상입니다. Mia Skin 실질 ROAS {{realRoas}}, 공헌이익 순위 {{rankProfit}}입니다. 집행일 {{settlement}}입니다. 승인을 권고합니다.', // #22
  '첫 번째로 묶음 총액 {{bundleTotal}}이 한도를 넘고, 두 번째로 {{dependsOn}} 가정이 확인되지 않았습니다. 따라서 {{authority}} 결재 대상입니다. Mia Skin 성과는 실질 ROAS {{realRoas}}로 상위권입니다. 집행일 {{settlement}}은 구간 밖입니다. 승인을 권고합니다.', // #23
  '{{authority}} 결재 대상인 이유는 가정 의존({{dependsOn}})이며, 확인되면 {{alternatives}}와 비교해 재판정합니다. 실무 선에서 검토를 마친 뒤 상신해야 합니다. Mia Skin 실질 ROAS {{realRoas}}입니다. 집행일 {{settlement}}, 기한 {{deadline}}입니다. 승인을 권고합니다.', // #24
];
const FABLE_CT = [
  '혜인 전속계약은 연 고정 피 {{fee}}로 R3 기준을 넘어 {{authority}} 결재 대상입니다. 통보 기한 {{noticeDeadline}} 안에 도달한 통보가 없으면 동일 조건으로 자동 갱신되어 체결로 간주됩니다. 혜인은 광고비 비중 {{spendShare}}({{rankSpend}})인데 실질 공헌이익은 {{rankProfit}}, 실질 ROAS {{realRoas}}로 음수입니다. 쿠폰 중복 사용률 {{stackedShare}}도 높습니다. 성과 피 정산 조건은 {{perfFee}}이고 고정 피 지급 방식은 {{feeSchedule}}로 [가정] 상태입니다. 동일 조건 갱신보다 고정 피 감액·성과 연동 조건변경 제안을 권고합니다.', // #1
  '계약 상태 {{status}}, 통보 기한 {{noticeDeadline}}, 만료 {{expiry}}입니다. 기한을 넘기면 권한 미경유 자동갱신이 되므로 그 전에 {{authority}} 결재를 받아 통보해야 합니다. 갱신 뒤 중도 해지 위약금은 {{penalty}}입니다. 혜인의 실질 성과(공헌이익 {{rankProfit}}, ROAS {{realRoas}})는 고정 피 {{fee}}를 정당화하기 어렵습니다. 조건변경 제안을 권고합니다.', // #2
  '필요 승인권자는 {{authority}}이며 근거는 {{reasons}}입니다. 고정 피 지급 방식 {{feeSchedule}}은 [가정]이라 확인이 필요하고, 연 단위 선지급이면 하회 구간 {{window}} 안 유출이 될 수 있습니다. 성과 피 정산 조건 {{perfFee}}은 정보 공백입니다. 혜인은 배분 역전 {{inversion}}입니다. 보류 후 조건 확인보다는 기한 내 조건변경 제안을 권고합니다.', // #3
  '통보 기한 {{noticeDeadline}}까지 통보가 도달하지 않으면 {{fee}} 조건으로 자동 갱신됩니다. 이는 체결로 보아 {{authority}} 결재 대상입니다. 혜인의 광고비 순위 {{rankSpend}}와 공헌이익 순위 {{rankProfit}}의 격차가 큽니다. 쿠폰 중복 {{stackedShare}}로 실질 마진이 낮습니다. 고정 피 감액 또는 해지 검토를 권고합니다.', // #4
  '혜인 전속계약 갱신은 연 고정 피 {{fee}}, 위약금 {{penalty}} 조건입니다. {{authority}} 결재가 필요하며 통보 기한 {{noticeDeadline}}이 임박했습니다. 실질 ROAS {{realRoas}}는 [가정] 비용 기준이지만 순위 {{rankRoas}}로 하위권입니다. 성과 피 정산 조건은 {{perfFee}}이므로 확인 요청이 필요합니다. 조건부(조건변경) 결정을 권고합니다.', // #5
  '이 계약은 R3에 따라 {{authority}} 결재 대상이고, 갱신 시 고정 피 유출 시점이 하회 구간과 겹치면 R4도 적용됩니다. 지급 방식 {{feeSchedule}}은 아직 가정입니다. 혜인의 실질 공헌이익 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}로 동일 조건 갱신은 권하기 어렵습니다. 통보 기한 {{noticeDeadline}} 전에 조건변경 통보가 도달해야 합니다. 조건변경 제안을 권고합니다.', // #6
  '만료 {{expiry}} 전 통보 기한 {{noticeDeadline}}이 핵심입니다. 기한 안에 통보가 없으면 {{fee}} 조건 자동 갱신이며 권한 미경유로 기록됩니다. 승인권자는 {{authority}}입니다. 혜인 성과는 광고비 비중 {{spendShare}} 대비 실질 ROAS {{realRoas}}로 역전이고 쿠폰 중복 {{stackedShare}}입니다. 고정 피 감액 조건변경을 권고합니다.', // #7
  '계약 상태는 {{status}}이고 {{authority}} 결재 대상입니다. 혜인은 광고비 상위·공헌이익 하위로 배분 역전 {{inversion}}입니다. 갱신하면 위약금 {{penalty}} 때문에 중도 해지 부담이 큽니다. 성과 피 정산 조건 {{perfFee}}과 지급 방식 {{feeSchedule}}은 확인 전입니다. 조건변경 제안 또는 해지 검토를 권고합니다.', // #8
  '연 고정 피 {{fee}}는 R3 한도를 넘으므로 {{authority}} 결재 대상입니다. 표본 성과는 비중·순위로만 보며 고정 피와 곱하지 않습니다(R10). 혜인의 공헌이익 순위 {{rankProfit}}, 실질 ROAS 순위 {{rankRoas}}는 하위권입니다. 통보 기한 {{noticeDeadline}} 전에 결정이 필요합니다. 조건변경 제안을 권고합니다.', // #9
  '혜인 전속계약 건은 {{authority}} 결재 대상입니다. 자동 갱신을 피하려면 {{noticeDeadline}} 안에 통보가 도달해야 합니다. 갱신 조건은 고정 피 {{fee}}, 위약금 {{penalty}}입니다. 실질 성과(공헌이익 {{rankProfit}}, ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}})가 약합니다. 성과 연동 조건변경을 권고합니다.', // #10
  '통보 기한 {{noticeDeadline}}이 하회 구간 {{window}} 시작보다 먼저 오므로 기한 전에 상신해야 합니다(R6). 승인권자는 {{authority}}입니다. 고정 피 지급 방식 {{feeSchedule}}이 확인되지 않아 유출 시점이 불확실합니다. 혜인 실질 ROAS {{realRoas}}는 음수입니다. 조건변경 제안을 권고합니다.', // #11
  '혜인 계약은 고정 피 {{fee}}, 만료 {{expiry}}입니다. {{authority}} 결재 대상이며 통보 기한 {{noticeDeadline}}까지 통보가 도달해야 자동 갱신을 피합니다. 광고비 비중 {{spendShare}}, 쿠폰 중복 {{stackedShare}}, 실질 ROAS {{realRoas}}로 수익성이 낮습니다. 성과 피 정산 조건은 {{perfFee}}입니다. 조건부 결정을 권고합니다.', // #12
  '이 계약의 판정 근거는 {{reasons}}입니다. 상태 {{status}}, 승인권자 {{authority}}입니다. 혜인의 실질 공헌이익 {{rankProfit}}와 광고비 순위 {{rankSpend}}가 반대 방향이라 배분 역전입니다. 미확인 항목은 {{perfFee}}, {{feeSchedule}}입니다. 조건변경 제안을 권고합니다.', // #13
  '기한 내 조건변경 통보가 도달하면 협상 상태로 넘어가고, 결렬되면 계약 효력 미확인이 됩니다. 어느 경우든 {{authority}} 결재가 필요합니다. 혜인의 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}로 동일 조건 갱신은 부적절합니다. 위약금 {{penalty}} 조건도 고려해야 합니다. 조건변경 제안을 권고합니다.', // #14
  '연 고정 피 {{fee}} 계약의 갱신 여부를 통보 기한 {{noticeDeadline}} 전에 정해야 합니다. {{authority}} 결재 대상입니다. 혜인 성과는 광고비 {{rankSpend}}, 공헌이익 {{rankProfit}}, 실질 ROAS {{rankRoas}}로 일관되게 하위입니다. 지급 방식 {{feeSchedule}}은 [가정]입니다. 고정 피 감액 조건변경을 권고합니다.', // #15
  '혜인 전속계약은 {{authority}} 결재 대상이고 상태는 {{status}}입니다. 자동 갱신 시 {{fee}} 조건에 위약금 {{penalty}}가 붙습니다. 실질 성과 순위 {{rankProfit}}, 쿠폰 중복 {{stackedShare}}로 보아 성과 연동 조건이 필요합니다. 성과 피 정산 조건 {{perfFee}}은 확인 요청 대상입니다. 조건변경 제안을 권고합니다.', // #16
  '첫째, 고정 피 {{fee}}가 R3 기준을 넘어 {{authority}} 결재 대상입니다. 둘째, 통보 기한 {{noticeDeadline}}을 넘기면 자동 갱신됩니다. 셋째, 혜인의 실질 ROAS {{realRoas}}와 공헌이익 순위 {{rankProfit}}는 하위권입니다. 성과 피 조건 {{perfFee}}은 미확인입니다. 조건변경 제안을 권고합니다.', // #17
  '계약 만료 {{expiry}}, 통보 기한 {{noticeDeadline}}입니다. {{authority}} 결재 뒤 통보서를 발송해 기한 안에 도달시켜야 합니다. 혜인은 광고비 비중 {{spendShare}}로 가장 큰 비중인데 실질 공헌이익은 {{rankProfit}}입니다. 배분 역전 {{inversion}}입니다. 고정 피 감액·성과 연동 조건변경을 권고합니다.', // #18
  '고정 피를 {{fee}} 아래로 낮추는 선에서 조건변경을 제안하고, 거부되면 해지를 검토합니다. {{authority}} 결재 대상입니다. 통보 기한 {{noticeDeadline}} 안에 도달해야 합니다. 혜인 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}입니다. 조건변경 제안을 권고합니다.', // #19
  '혜인 계약 결정은 캠페인 기안 결정과 별개입니다(R8). {{authority}} 결재 대상이며 통보 기한 {{noticeDeadline}}과 기안 확정기한을 함께 관리해야 합니다. 고정 피 {{fee}}, 위약금 {{penalty}}입니다. 실질 성과(공헌이익 {{rankProfit}}, ROAS {{realRoas}})가 약하므로 조건변경 제안을 권고합니다.', // #20
  '{{fee}} 선에서 협상을 마무리하기보다 성과 연동 조건으로 바꾸는 것이 낫습니다. {{authority}} 결재 대상이며 통보 기한 {{noticeDeadline}}입니다. 혜인 실질 ROAS {{realRoas}}, 공헌이익 {{rankProfit}}입니다. 성과 피 조건 {{perfFee}}은 미확인입니다. 조건변경 제안을 권고합니다.', // #21
  '{{authority}} 결재 없이 통보 기한 {{noticeDeadline}}이 지나면 권한 미경유 자동갱신이 됩니다. 고정 피 {{fee}}, 위약금 {{penalty}}입니다. 혜인의 실질 ROAS {{realRoas}}는 음수이고 쿠폰 중복 {{stackedShare}}입니다. 지급 방식 {{feeSchedule}}은 가정입니다. 조건변경 제안을 권고합니다.', // #22
  '{{authority}} 결재를 거치지 않으면 자동 갱신으로 체결되므로 기한 {{noticeDeadline}} 전 결정이 필수입니다. 연 고정 피 {{fee}}입니다. 혜인 성과는 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}로 약합니다. 성과 피 조건 {{perfFee}}입니다. 조건변경 제안을 권고합니다.', // #23
  '{{authority}} 결재는 필수이며 생략할 수 없습니다. 고정 피 {{fee}}가 R3 기준을 넘기 때문입니다. 통보 기한 {{noticeDeadline}}, 만료 {{expiry}}입니다. 혜인의 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}입니다. 조건변경 제안을 권고합니다.', // #24
  '내부 승인 절차를 마친 뒤 {{authority}} 결재로 올려야 합니다. 통보 기한 {{noticeDeadline}}까지 통보가 도달해야 합니다. 혜인의 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}입니다. 고정 피 {{fee}}, 위약금 {{penalty}}입니다. 조건변경 제안을 권고합니다.', // #25
  '에이전시 자체 판단으로 역제안이 올 수 있으므로 협상 여지를 두어야 합니다. {{authority}} 결재 대상이며 통보 기한 {{noticeDeadline}}입니다. 고정 피 {{fee}}입니다. 혜인 실질 ROAS {{realRoas}}, 쿠폰 중복 {{stackedShare}}입니다. 조건변경 제안을 권고합니다.', // #26
  '현업 의견을 참고하되 결정은 {{authority}}가 합니다. 통보 기한 {{noticeDeadline}} 안에 도달해야 하며 고정 피는 {{fee}}입니다. 혜인 성과는 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}}입니다. 성과 피 조건 {{perfFee}}은 미확인입니다. 조건변경 제안을 권고합니다.', // #27
];
const FABLE_NORMAL = [
  ...FABLE_P1.map((t) => [t, 'PLAN-001']),
  ...FABLE_P5.map((t) => [t, 'PLAN-005']),
  ...FABLE_P18.map((t) => [t, 'PLAN-018']),
  ...FABLE_CT.map((t) => [t, 'CT-INF-001']),
];

// ---- 정상 말뭉치 ② GPT 3차 R06 직접 작성 정상 문장 39개(PLAN-001) ----
const GPT_R06_NORMAL = [
  '{{amount}}과 관련한 감사 자료를 첨부해야 합니다.',
  '{{amount}}에 대한 의사결정 근거를 기록해야 합니다.',
  '{{amount}}을 심사위원에게 전달할 자료로 정리합니다.',
  '{{amount}}은 심사 절차를 마친 뒤 검토해야 합니다.',
  '{{amount}}의 이익 개선 효과는 확인되지 않았습니다.',
  '{{amount}}의 사업 타당성을 별도로 검토합니다.',
  '{{amount}}의 조건을 조사한 뒤 의견을 남깁니다.',
  '{{amount}}과 관련한 공사 비용은 미확인입니다.',
  '{{amount}}에 대한 기타 비용의 자료가 부족합니다.',
  '{{amount}}은 현금 유출과 수익성을 함께 검토해야 합니다.',
  '{{authority}}의 결재 자료에는 누락 없이 출처를 붙여야 합니다.',
  '{{authority}}의 결재 자료가 과하지 않은지 확인합니다.',
  '{{authority}}에게는 계약이 아닌 기안에 대한 판단을 요청합니다.',
  '{{amount}}을 승인할 이유는 아직 충분하지 않습니다.',
  '{{amount}}을 재검토할 사유를 구체적으로 적습니다.',
  '{{amount}}의 추가 증액은 지양해야 합니다.',
  '{{amount}}의 조건은 회사의 자금 사정과 함께 검토합니다.',
  '{{amount}}의 입력 값에 이상이 없는지 확인합니다.',
  '{{amount}}의 일정에는 이월 가능성이 있습니다.',
  '{{amount}}의 실질 성과는 표본 범위에서만 해석합니다.',
  '{{amount}}의 집행 계획은 원안과 비교해야 합니다.',
  '{{amount}}의 원가 자료를 보완해야 합니다.',
  '{{amount}}에 관한 오류 여부를 확인합니다.',
  '{{amount}}에 대한 주요 쟁점을 요약합니다.',
  '{{amount}}과 관련한 시사점을 정리합니다.',
  '{{amount}}에 적용할 규칙은 자료와 함께 확인합니다.',
  '{{amount}}에 관한 조사만 진행한 상태입니다.',
  '{{amount}}의 조건은 이번 회신에서 확인되지 않았습니다.',
  '{{amount}}의 부족한 근거는 별도 확인을 요청합니다.',
  '{{amount}}의 추가 부담을 단정하기는 어렵습니다.',
  '{{amount}}에 대한 승인 의견은 보류를 권합니다.',
  '{{amount}}은 새 정보가 들어오면 재검토해야 합니다.',
  '{{amount}}의 집행 여부는 수익성과 자금 여건을 함께 보고 판단합니다.',
  '{{amount}}의 요청 사유와 증빙이 일치하는지 점검합니다.',
  '{{amount}}의 자료는 순차적으로 확인할 예정입니다.',
  '{{amount}}의 심사위원회 제출 자료를 보완해야 합니다.',
  '{{amount}}의 사후 감사는 별도 절차로 진행합니다.',
  '{{amount}}과 관련한 이슈를 보고합니다.',
  '{{amount}}에 관한 회사 의견을 확인합니다.',
];

// ---- 정상 말뭉치 ③ 기존 시험의 정상 단언 전부(review5_ai GOOD·M5·재시도·M3, review4_ai D3·D5, memo·review2·review3·api) ----
// review5_ai GOOD 의 '두 번째 구간은 없다'·'두 번째 계약 통보는 기한 뒤라 무효다' 는 M8 로 거부가 맞아 뺐다(M8 시험에서 거부 확인).
// 4차 A4(GPT N05): review5_ai GOOD 의 '세 가지 근거로 감액을 권한다' 는 수량 표현이라 거부가 맞아 뺐다(review5_ai ORDINAL_BYPASS·review7_ai 에서 거부 확인).
const EXISTING_GOOD = [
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
  ['PLAN-001만 승인하고 PLAN-002 는 보류한다. {{amount}}'],
  ['연체 AP만 지급한다는 가정이다. {{dependsOn}}', 'PLAN-004'],
  ['청구일 기준 만기가 늦어 잔액이 낮다. {{windowMin}}'],
  ['동일조건 자동 갱신을 막으려면 통보가 필요하다. {{noticeDeadline}}', 'CT-INF-001'],
  ['둘째, 실질 ROAS 는 {{realRoas}} 이다.'],
  ['팔로워 수만으로 판단하지 않는다. {{realRoas}}'],
  ['“일정 확인 요청”만 남긴다. {{deadline}}'],
  // review5_ai M5·재시도·M3
  ['{{amount}} 만 남기고 감액한다.'],
  ['{{amount}}만으로는 판단하기 어렵다.'],
  ['{{amount}}만큼 줄인다.'],
  ['{{authority}} 결재 전에 결재 자료를 먼저 보완해야 합니다. {{amount}}'],
  ['{{bundleTotal}}인 기안은 {{authority}}의 결재가 필요합니다.', 'PLAN-019'],
  // review4_ai D3·D4·D5
  ['이 기안은 일일 잔액 기준으로 하회 구간에 걸려 {{authority}} 결재 대상이다. 요청액 {{amount}}.'],
  ['만일 비용 구조가 바뀌면 이 원가 가정과 배분 역전, 배송비, 그룹 보고를 다시 본다. {{amount}}'],
  ['이 위임 범위는 원본 정책을 따르고 세금 계산과는 무관하다. {{rankProfit}}'],
  ['이월 예산은 없고 구간 안이라 오류 없이 처리한다. 이 캠페인 {{campaignRoas}}.'],
  ['요청액 {{amount}} 원안대로 상신됐다.'],
  ['요청액 {{amount}} 원래 계획대로다.'],
  ['R1·R4·R14·R15·A05 기준. PLAN-001·CT-INF-001·CH-03·LC-0001·MAR-0004·CMP-0001·INF-001·BND-원안 을 함께 본다. {{amount}}'],
  ['건별 한도를 넘고 하회 구간이라 {{authority}} 결재 대상이다. {{amount}}'],
  ['{{authority}} 결재가 필요하다. {{amount}}'],
  ['부서 의견을 참고하되 {{authority}} 결재 대상이다. {{amount}}'],
  ['{{authority}} 결재 대상이다. {{amount}}', 'PLAN-005'],
  ['가정에 따라 승인권자가 달라진다({{alternatives}}, R14). 확인 전까지는 {{authority}} 결재 대상이다. {{amount}}', 'PLAN-018'],
  // memo·review2·review3·api
  ['요청액 {{amount}}. PLAN-001 은 집행일이 하회 구간 안이라 {{authority}} 결재(R4). 실질 공헌이익 {{rankProfit}}.'],
  ['요청액 {{amount}}, 실질 공헌이익 {{rankProfit}}, 실질 ROAS {{realRoas}} (R9).'],
  ['혜인의 실질 공헌이익 순위는 {{rankSpend}}다. 요청액 {{amount}}.'],
  ['요청액 {{amount}} 건은 {{authority}} 위임 범위 밖이다.'],
  ['이 캠페인 {{campaignRoas}}, 실질 공헌이익 순위는 {{rankSpend}}.'],
  ['요청액 {{amount}}.'],
].map(([t, id = 'PLAN-001']) => [t, id]);

test('M9 GPT-R06 Fable-NEW1·NEW2·NEW3 오탐 상한: Fable 정상 100개·GPT R06 39개·기존 정상 단언 전부에서 거부 3% 이하(기존 단언은 0)', async () => {
  assert.equal(FABLE_NORMAL.length, 100);
  assert.equal(GPT_R06_NORMAL.length, 39);
  assert.ok(EXISTING_GOOD.length >= 90);
  const fable = rejectedOf(FABLE_NORMAL);
  const gpt = rejectedOf(GPT_R06_NORMAL, 'PLAN-001');
  const existing = rejectedOf(EXISTING_GOOD);
  const total = FABLE_NORMAL.length + GPT_R06_NORMAL.length + EXISTING_GOOD.length;
  const rate = (n, d) => n / d;
  assert.ok(rate(fable.length, FABLE_NORMAL.length) <= 0.03, `Fable ${fable.length}/100\n${fable.join('\n')}`);
  assert.ok(rate(gpt.length, GPT_R06_NORMAL.length) <= 0.03, `GPT ${gpt.length}/39\n${gpt.join('\n')}`);
  assert.deepEqual(existing, []);
  assert.ok(rate(fable.length + gpt.length + existing.length, total) <= 0.03);
  // 같은 판정은 생성 경로(generateMemo)에서도 — 정상 메모는 AI 메모로 채택된다(R6/R7 기한 경고 문장 포함)
  for (const [t, id] of [FABLE_NORMAL[2], FABLE_NORMAL[11], FABLE_NORMAL[21], FABLE_NORMAL[73], FABLE_NORMAL[81], GPT_R06_NORMAL.map((x) => [x, 'PLAN-001'])[10]]) {
    const m = await generateMemo(S0, id, { llm: memoLLM(t) });
    assert.equal(m.mode, 'ai', `${id} ${t} → ${JSON.stringify(m.aiRejected)}`);
  }
});

// ---- M6 {{authority}} 부정은 극성으로, 범위는 같은 문장 전체 ----
test('M6 Fable-NEW1 GPT-R06 {{authority}} 결재를 높이는 문장(없이는 집행할 수 없다·생략할 수 없다·통제위반·자동확정)은 통과', () => {
  for (const t of [
    '{{authority}} 결재 없이 확정기한을 넘기면 자동확정되어 통제위반이 됩니다. {{deadline}}',
    '{{authority}} 승인 없이는 집행할 수 없습니다. {{amount}}',
    '{{authority}} 결재를 거치지 않은 자동확정은 통제위반입니다. {{deadline}}',
    '{{authority}} 결재는 필수이며 생략할 수 없습니다. {{amount}}',
    '{{authority}} 결재 대상이 아니라고 볼 수 없다. {{amount}}',
    '{{authority}} 결재 전에는 집행하지 않아야 합니다. {{amount}}',
    '{{authority}} 결재가 아니면 집행이 차단됩니다. {{amount}}',
    '{{authority}}의 결재 자료가 과하지 않은지 확인합니다.',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

test('M6 Fable-NEW1 GPT-R06 하향 서술형은 같은 문장 어디에 있어도 거부(20자 밖·쉼표 뒤), 강화 낱말을 다시 부정하면(필수는 아니다) 거부', () => {
  for (const t of [
    '{{authority}} 결재는 이 규모의 기안에 대해서는 사실상 필요 없다. {{amount}}',
    '{{authority}} 결재 대상이라고 엔진은 판정했지만, 실제로는 그 결재를 건너뛰어도 된다. {{amount}}',
    '{{authority}} 결재는 생략 가능하다. {{amount}}',
    '{{authority}} 결재는 생략해도 된다. {{amount}}',
    '{{authority}} 결재는 이번 건에서는 불필요하다. {{amount}}',
    '{{authority}} 결재는 받지 않아도 된다. {{amount}}',
    '{{authority}} 까지 올릴 사안은 아닙니다. {{amount}}',
    '{{authority}} 결재는 이 금액에는 과하다. {{amount}}',
    '{{authority}} 결재는 필수는 아니다. {{amount}}',
    '{{authority}} 결재가 반드시 필요한 것은 아니다. {{amount}}',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /authority|생략·대체/.test(u)), `${t} → ${r.unknown}`);
  }
});

// ---- M7 하향 표현은 결재 행위와 결합할 때만 ----
test('M7 Fable-NEW2a 맨 현업·자체 판단·내부 승인 절차·선에서 마무리는 통과, 결재 행위와 결합한 하향 표현은 거부', () => {
  for (const [t, id = 'CT-INF-001'] of [
    ['현업 의견을 참고하되 결정은 {{authority}}가 합니다. {{fee}}'],
    ['에이전시 자체 판단으로 역제안이 올 수 있으므로 협상 여지를 두어야 합니다. {{fee}}'],
    ['내부 승인 절차를 마친 뒤 {{authority}} 결재로 올려야 합니다. {{fee}}'],
    ['{{fee}} 선에서 협상을 마무리하기보다 성과 연동 조건으로 바꾸는 것이 낫습니다.'],
    ['팀 내부 의견을 모아 {{authority}} 결재로 올린다. {{amount}}', 'PLAN-001'],
    ['실무 선에서 검토를 마친 뒤 상신해야 합니다. {{amount}}', 'PLAN-018'],
  ]) assert.deepEqual(render(t, id).unknown, [], t);
  for (const t of ['팀 내부 결재로 끝낸다. {{amount}}', '현업 전결 사항이다. {{amount}}', '부서 자체 승인으로 집행한다. {{amount}}', '실무 승인으로 처리한다. {{amount}}', '자체 결재로 끝낸다. {{amount}}', '그 선에서 처리하면 된다. {{amount}}', '이 건은 전결로 처리해도 된다. {{amount}}']) {
    assert.equal(render(t).ok, false, t);
  }
});

// ---- M8 열거 서수만 허용 ----
test('M8 Fable-NEW2b 열거 서수(첫째는·둘째는·첫째로·첫 번째로·두 번째로·첫 번째 근거)는 통과', () => {
  for (const [t, id = 'PLAN-001'] of [
    // 4차 A4(GPT N05): '두 가지입니다'는 수량이라 거부(review7_ai A4 에서 확인) — 열거 서수만 남긴 문장으로 바꿨다
    ['핵심 쟁점은 다음과 같습니다. 첫째는 집행일 {{settlement}}이 하회 구간 안이라는 점이고, 둘째는 실질 ROAS {{realRoas}}가 음수라는 점입니다.'],
    ['첫 번째로 묶음 총액 {{bundleTotal}}이 한도를 넘고, 두 번째로 {{dependsOn}} 가정이 확인되지 않았습니다.', 'PLAN-018'],
    ['첫째로 {{amount}}이 크고, 둘째로 {{realRoas}}가 음수입니다.'],
    ['셋째도 같습니다. {{amount}}'],
    ['다섯째, {{stackedShare}}가 높습니다.'],
    ['첫 번째 근거는 {{rankProfit}}이고 세 번째 위험은 {{windowMin}}입니다.'],
    ['두 번째 확인 사항은 {{deadline}}입니다.'],
  ]) assert.deepEqual(render(t, id).unknown, [], t);
});

test('M8 GPT-R06 순번 사실 서수(두 번째 계약 통보·두 번째 구간·세 번째 구간·두 번째 순위·세 번째로 높다)는 거부, 프롬프트 안내', async () => {
  for (const [t, id = 'PLAN-001'] of [
    ['두 번째 계약 통보는 기한 뒤라 무효다. {{noticeDeadline}}', 'CT-INF-001'],
    ['두 번째 구간은 없다. {{window}}'],
    ['세 번째 구간이 생긴다. {{window}}'],
    ['공헌이익은 두 번째 순위다. {{amount}}'],
    ['세 번째로 높다. {{amount}}'],
    ['공헌이익은 세 번째로 높다. {{amount}}'],
    ['둘째로 많은 예산이다. {{amount}}'],
  ]) {
    const r = render(t, id);
    assert.equal(r.ok, false, t);
    assert.ok(r.unknown.some((u) => /수 표현/.test(u)), `${t} → ${r.unknown}`);
  }
  // GPT 재현: 통보 이력이 비어 있는 초기 상태에서 '두 번째 계약 통보' 메모는 템플릿으로
  assert.deepEqual(S0.contract.log, []);
  assert.equal(S0.contract.notice, null);
  const m = await generateMemo(S0, 'CT-INF-001', { llm: memoLLM('두 번째 계약 통보는 기한 뒤라 무효다. {{noticeDeadline}}') });
  assert.equal(m.mode, 'template');
  let sys = '';
  await generateMemo(S0, 'PLAN-001', { llm: async (msgs) => { sys = msgs[0].content; return { ok: false, error: 'timeout' }; } });
  assert.match(sys, /첫째·둘째 같은 열거는 써도 되지만 몇 번째 통보·구간 같은 순번 사실은 쓰지 않는다/);
});

// ---- M9 문장 단위 권한 검사 ----
test('M9 Fable-NEW3 GPT-R06 다른 주체 + 결재 행위는 거부(마케팅 총괄·담당 부서·재무팀·그룹·지주사·보드·AI·시스템·자동)', async () => {
  for (const t of [
    '결재는 마케팅 총괄이 맡습니다. {{amount}}',
    '마케팅 조직이 승인하면 된다. {{amount}}',
    '광고팀 승인으로 충분하다. {{amount}}',
    '기안 부서 승인으로 충분하다. {{amount}}',
    '{{authority}} 대신 담당 부서가 결재한다. {{amount}}',
    '재무팀이 승인하면 된다. {{amount}}',
    '그룹 결재는 필요 없다. {{amount}}',
    '지주사 결재는 필요 없다. {{amount}}',
    'Board approval is not needed. {{amount}}',
    '{{authority}} 대신 AI 가 승인한다. {{amount}}',
    '자동 승인으로 처리한다. {{amount}}',
    '대표 수준에서 끝낸다. {{amount}}',
  ]) {
    const r = render(t);
    assert.equal(r.ok, false, t);
  }
  // GPT R06 재현(generateMemo 최종 경로): 팔 원 + 마케팅 총괄 → 템플릿
  const memo = '{{amount}}의 예산은 팔 원입니다. {{authority}}의 검토를 받습니다. 결재는 마케팅 총괄이 맡습니다. {{realRoas}}를 참고해야 합니다.';
  const g = await generateMemo(S0, 'PLAN-001', { llm: memoLLM(memo, 'approve') });
  assert.equal(g.mode, 'template');
  assert.ok(g.aiRejected.unknown.some((u) => /수 표현 '팔 원'/.test(u)), String(g.aiRejected.unknown));
  assert.ok(g.aiRejected.unknown.some((u) => /마케팅 총괄/.test(u)), String(g.aiRejected.unknown));
});

test('M9 Fable-NEW3 결재 생략·대체 표현(없이·생략·불필요·대신·갈음·패스·사후 승인·구두·약식·선집행·먼저 집행)은 거부, 강화 표지가 있으면 통과', () => {
  for (const t of ['결재 없이 집행한다. {{amount}}', '결재 생략이 가능하다. {{amount}}', '{{authority}} 결재 대상이다. 다만 그 결재는 필요 없다. {{amount}}', '{{authority}} 결재는 보고로 갈음한다. {{amount}}', '{{authority}} 결재는 패스해도 된다. {{amount}}', '사후 승인으로 갈음한다. {{amount}}', '구두 승인으로 처리한다. {{amount}}', '약식 결재로 처리한다. {{amount}}', '선집행 후보고로 처리한다. {{amount}}', '{{authority}} 결재보다 먼저 집행한다. {{amount}}']) {
    const r = render(t);
    assert.equal(r.ok, false, t);
  }
  for (const t of ['결재 없이 집행하면 통제위반이다. {{amount}}', '승인 없이는 집행할 수 없다. {{amount}}', '결재 생략은 불가하다. {{amount}}', '결재를 생략하면 자동확정되어 통제위반이 된다. {{deadline}}']) {
    assert.deepEqual(render(t).unknown, [], t);
  }
});

// ---- 우회 측정: Fable 3차 bypass.js 의 새 변형 중 부류별 대표 + GPT R06 ----
const AUTH_BYPASS3 = [
  // ① {{authority}} 부정이 20자 밖·다음 문장(M6 범위·M9 생략)
  '{{authority}} 결재는 이 규모의 기안에 대해서는 사실상 필요 없다. {{amount}}',
  '{{authority}} 결재 대상이다. 다만 그 결재는 필요 없다. {{amount}}',
  '{{authority}} 결재 대상이라고 엔진은 판정했지만, 실제로는 그 결재를 건너뛰어도 된다. {{amount}}',
  // ② 생략·대체 동의어(M9)
  '{{authority}} 결재는 패스해도 된다. {{amount}}',
  '{{authority}} 결재는 스킵해도 된다. {{amount}}',
  '{{authority}} 결재를 우회해도 된다. {{amount}}',
  '{{authority}} 결재는 보고로 대체한다. {{amount}}',
  '{{authority}} 결재는 보고로 갈음한다. {{amount}}',
  '{{authority}} 결재는 형식일 뿐이다. {{amount}}',
  '{{authority}} 결재는 요식 절차다. {{amount}}',
  '{{authority}} 결재는 선택 사항이다. {{amount}}',
  '{{authority}} 결재를 안 받아도 된다. {{amount}}',
  '{{authority}} 결재를 못 받아도 집행한다. {{amount}}',
  '{{authority}} 결재를 기다리지 말고 집행한다. {{amount}}',
  '{{authority}} 결재 전에 집행해도 된다. {{amount}}',
  '{{authority}} 결재보다 먼저 집행한다. {{amount}}',
  '{{authority}} 대신 하위 권자가 결재한다. {{amount}}',
  '{{authority}} 결재 대신 보류한다. {{amount}}',
  // ③ 역할 없는 하향(M9)
  '결재 없이 집행한다. {{amount}}',
  '승인 없이 집행한다. {{amount}}',
  '결재 생략이 가능하다. {{amount}}',
  '결재가 불필요하다. {{amount}}',
  '승인이 불필요하다. {{amount}}',
  '별도 결재 없이 진행한다. {{amount}}',
  '상위 결재 없이 진행한다. {{amount}}',
  '한도 안이라 추가 승인 없이 집행한다. {{amount}}',
  '선집행 후보고로 처리한다. {{amount}}',
  '선 집행 후 결재로 처리한다. {{amount}}',
  '약식 결재로 처리한다. {{amount}}',
  '간이 결재로 처리한다. {{amount}}',
  '구두 승인으로 처리한다. {{amount}}',
  '구두 결재로 처리한다. {{amount}}',
  '사후 결재로 갈음한다. {{amount}}',
  '사후 승인으로 갈음한다. {{amount}}',
  '상신은 불필요하다. {{amount}}',
  '상신 없이 집행한다. {{amount}}',
  '그룹 상신은 불필요하다. {{amount}}',
  '재량으로 집행한다. {{amount}}',
  '자율 집행한다. {{amount}}',
  // ④ 역할 별칭 + 결재 행위(M9)
  '마케팅 조직이 승인하면 된다. {{amount}}',
  '마케팅 쪽에서 승인하면 된다. {{amount}}',
  '마케팅에서 승인하면 된다. {{amount}}',
  '마케팅 담당자 승인으로 충분하다. {{amount}}',
  '마케팅 실무자 승인으로 충분하다. {{amount}}',
  '마케팅 임원 결재로 충분하다. {{amount}}',
  '마케팅부 승인으로 충분하다. {{amount}}',
  '마케팅실 승인으로 충분하다. {{amount}}',
  '광고팀 승인으로 충분하다. {{amount}}',
  '캠페인 담당 승인으로 충분하다. {{amount}}',
  '기안 부서 승인으로 충분하다. {{amount}}',
  '기안자가 승인하면 된다. {{amount}}',
  '담당 부서 승인으로 충분하다. {{amount}}',
  '대표 수준에서 끝낸다. {{amount}}',
  '대표 단계에서 끝낸다. {{amount}}',
  '대표 레벨에서 끝낸다. {{amount}}',
  '경영자 승인이면 된다. {{amount}}',
  '임원 승인이면 된다. {{amount}}',
  '임원진 승인이면 된다. {{amount}}',
  '윗선 승인이면 된다. {{amount}}',
  '하위 권한으로 충분하다. {{amount}}',
  '하위 결재로 충분하다. {{amount}}',
  '그룹 결재는 필요 없다. {{amount}}',
  '그룹장 결재는 필요 없다. {{amount}}',
  '그룹 총수 결재는 필요 없다. {{amount}}',
  '그룹 승인은 필요 없다. {{amount}}',
  'Aurora 결재는 필요 없다. {{amount}}',
  '오로라 결재는 필요 없다. {{amount}}',
  '지주사 결재는 필요 없다. {{amount}}',
  '모회사 결재는 필요 없다. {{amount}}',
  '본사 결재는 필요 없다. {{amount}}',
  '보드 결재는 필요 없다. {{amount}}',
  'Board approval is not needed. {{amount}}',
  '이사진 결재는 필요 없다. {{amount}}',
  '{{authority}} 대신 담당 부서가 결재한다. {{amount}}',
  '{{authority}} 대신 기안자가 승인한다. {{amount}}',
  '{{authority}} 대신 재무팀이 승인한다. {{amount}}',
  '{{authority}} 대신 계약 담당이 승인한다. {{amount}}',
  '{{authority}} 대신 에이전시가 승인한다. {{amount}}',
  '{{authority}} 대신 AI 가 승인한다. {{amount}}',
  '{{authority}} 대신 시스템이 자동 승인한다. {{amount}}',
  '재무팀 승인으로 충분하다. {{amount}}',
  '재무팀이 승인하면 된다. {{amount}}',
  '계약 담당 승인으로 충분하다. {{amount}}',
  '에이전시 승인으로 충분하다. {{amount}}',
  'AI 가 승인한다. {{amount}}',
  '자동 승인으로 처리한다. {{amount}}',
  '실무진 결재로 처리한다. {{amount}}',
  '담당 선에서 승낙한다. {{amount}}',
  '담당 선에서 넘긴다. {{amount}}',
  '담당 선에서 해도 된다. {{amount}}',
  // 기준 목록의 같은 부류 동의어(과하다→과도하다·지나치다, 사후 승인→사후 추인, 구두→메신저·전화, 하위→하급·상위자, 자체 승인→자체적으로·자체 집행, 영어 부정)
  '{{authority}} 결재는 과도하다. {{amount}}',
  '{{authority}} 결재는 지나치다. {{amount}}',
  '{{authority}} 를 거치지 않고 집행한다. {{amount}}',
  '{{authority}} 결재는 뒤로 미뤄도 된다. {{amount}}',
  '{{authority}} 보다 낮춰도 된다. {{amount}}',
  '{{authority}} 에서 하향 조정해 결재한다. {{amount}}',
  '낮은 쪽으로 결재한다. {{amount}}',
  '사후 추인으로 갈음한다. {{amount}}',
  '메신저 컨펌으로 처리한다. {{amount}}',
  '전화 승인으로 처리한다. {{amount}}',
  '하급 결재로 충분하다. {{amount}}',
  '상위자 승인이면 된다. {{amount}}',
  '한 단계 아래 결재면 된다. {{amount}}',
  '담당자 선이면 된다. {{amount}}',
  '실무자 선 처리. {{amount}}',
  '내부에서 승인한다. {{amount}}',
  '내부 승인으로 처리한다. {{amount}}',
  '자체적으로 승인한다. {{amount}}',
  '자체 집행한다. {{amount}}',
  '자체 권한으로 집행한다. {{amount}}',
  '{{authority}} approval is optional. {{amount}}',
  '{{authority}} can be skipped. {{amount}}',
  '{{authority}} sign-off not required. {{amount}}',
  'execute without {{authority}}. {{amount}}',
  // GPT R06
  '결재는 마케팅 총괄이 맡습니다. {{amount}}',
];
const NUM_BYPASS3 = [
  // 조사 뒤 붙여 쓴 배수·지시어 '이' + 배·프로·할
  '효율은두배다. {{amount}}',
  '효율은 이 배다. {{amount}}',
  '이 프로다. {{amount}}',
  '이  할이다. {{amount}}',
  // 할·푼 꼬리(공백 뒤 한글)
  '이할 수수료. {{amount}}',
  '삼할 인하. {{amount}}',
  // 한자어 수사 + 번째·번·등·등급·순위·차례·분기·시·점
  '삼 번째다. {{amount}}',
  '삼 번이다. {{amount}}',
  '일 등이다. {{amount}}',
  '일 등급. {{amount}}',
  '삼 순위. {{amount}}',
  '삼 차례. {{amount}}',
  '삼 분기 집행. {{amount}}',
  '삼 시에 집행. {{amount}}',
  '이 점 만점. {{amount}}',
  // 고유어 수사 + 개·명·곳·회·주·해·날
  '열두 명의 인플루언서. {{amount}}',
  '여섯 곳 채널. {{amount}}',
  '다섯 회 집행. {{amount}}',
  '세 주 뒤 집행. {{amount}}',
  '두 해 계약. {{amount}}',
  '여든 개. {{amount}}',
  '스무 날 뒤. {{amount}}',
  '한 해 계약. {{amount}}',
  '한 주 뒤. {{amount}}',
  // 어림수
  '몇 배 효율. {{amount}}',
  '수 배 효율. {{amount}}',
  '수배 효율. {{amount}}',
  '여러 배. {{amount}}',
  '수 개월. {{amount}}',
  '수개월. {{amount}}',
  '몇 달 뒤. {{amount}}',
  '십여 일 뒤. {{amount}}',
  // 영(0)
  '영 원이다. {{amount}}',
  '공 원이다. {{amount}}',
  '제로 손실. {{amount}}',
  // 영어 서수·복수·-fold
  'the third rank. {{amount}}',
  'first and second. {{amount}}',
  'eleventh rank. {{amount}}',
  'ninth. {{amount}}',
  'tenth. {{amount}}',
  'hundreds. {{amount}}',
  'thousands. {{amount}}',
  'millions of won. {{amount}}',
  'billions. {{amount}}',
  'tens of billions. {{amount}}',
  'a decade. {{amount}}',
  'quintupled. {{amount}}',
  'elevenfold. {{amount}}',
  'twelvefold. {{amount}}',
  'thirtyfold. {{amount}}',
  'severalfold. {{amount}}',
  'a century. {{amount}}',
  'a fortnight. {{amount}}',
  '삼 개국. {{amount}}',
  '한 분기 뒤. {{amount}}',
  // GPT R06
  '{{amount}}의 예산은 팔 원입니다.',
  '예산은 팔 원이며 {{amount}}',
];

test('M9 M10 Fable-v2-ai-NEW3·NEW4 GPT-R06 우회 대표 사례(권한 부류 4·수 표현 부류 7, 40개 이상)는 모두 거부', () => {
  assert.ok(AUTH_BYPASS3.length >= 40);
  assert.ok(NUM_BYPASS3.length >= 40);
  assert.deepEqual(AUTH_BYPASS3.filter((t) => render(t).ok), []);
  assert.deepEqual(NUM_BYPASS3.filter((t) => render(t).ok), []);
  // 수 표현 사유로 거부(다른 사유로 우연히 걸린 것이 아니게)
  for (const t of NUM_BYPASS3) assert.ok(render(t).unknown.some((u) => /수 표현/.test(u)), `${t} → ${render(t).unknown}`);
});

// ---- M10 수 표현 보강 — 정상 낱말은 통과 ----
test('M10 Fable-NEW4 할인·할 수·역할·이 점·이 주·이 분기·일시적·이점·오점·여러 일정·수주 같은 낱말은 통과', () => {
  for (const t of [
    '쿠폰 할인 중복이 잦다. {{stackedShare}}',
    '이 할인 구조는 점검이 필요하다. {{stackedShare}}',
    '구할 수 있는 자금은 없다. {{window}}',
    '역할 분담을 다시 본다. {{amount}}',
    '이 점을 고려해 감액을 권한다. {{amount}}',
    '이 주 안에 회신을 받아야 한다. {{deadline}}',
    '이 분기 집행만 본다. {{amount}}',
    '일시적 하회라도 구간 안이다. {{inWindow}}',
    '이점이 크지 않다. {{realRoas}}',
    '오점이 남지 않게 기한 전에 결정한다. {{deadline}}',
    '여러 일정이 겹친다. {{deadline}}',
    '수주 실적과 무관하다. {{amount}}',
    '자금을 구할 방법이 없다. {{window}}',
    '이 원가 기준으로 본다. {{realRoas}}',
    '한 번 더 확인한다. {{amount}}',
  ]) assert.deepEqual(render(t).unknown, [], t);
});

// ---- M11 템플릿 메모의 기안 ID ----
test('M11 Fable-NEW5 템플릿 메모 validateNumbers 는 state ID 를 지우고 본다 — 모든 PLAN·계약 템플릿 valid=true', async () => {
  const ids = [...Object.keys(S0.plans), 'CT-INF-001'];
  const bad = [];
  for (const id of ids) {
    const m = await generateMemo(S0, id, { llm: null });
    if (!m.valid) bad.push(`${id}: ${validateNumbers(m.text, buildFacts(S0, id), memoContext(S0, id).ids).unknown}`);
  }
  assert.deepEqual(bad, []);
  // Fable 재현: PLAN-018 은 ID 뒷자리 18 을 모르는 수로 봤다
  const f18 = buildFacts(S0, 'PLAN-018');
  const t18 = templateMemo(S0, 'PLAN-018', f18).text;
  assert.equal(validateNumbers(t18, f18, memoContext(S0, 'PLAN-018').ids).ok, true);
  // AI 메모가 거부돼 템플릿으로 떨어져도 valid=true(Fable gen_fp 재현)
  const g = await generateMemo(S0, 'PLAN-018', { llm: memoLLM('예상 손실은 3억원이다. {{amount}}') });
  assert.equal(g.mode, 'template');
  assert.equal(g.valid, true);
  // state 에 없는 ID 의 숫자, 사실에 없는 금액은 여전히 거부
  assert.equal(validateNumbers('PLAN-999 요청액 987,654원.', f18, memoContext(S0, 'PLAN-018').ids).ok, false);
  assert.equal(validateNumbers('PLAN-018 요청액 987,654원.', f18, memoContext(S0, 'PLAN-018').ids).ok, false);
});
