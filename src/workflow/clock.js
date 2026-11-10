// 업무 시계 — 앞으로만 하루씩 진행하며 그날의 기한 규칙을 적용한다(R7, 운영 기한).
const dates = require('../data/dates');
const { inWindow } = require('../engine/windows');
const contractFlow = require('./contract');

const FINAL = new Set(['confirmed', 'auto_confirmed', 'rejected']);

// 현재 조건(termsRev)을 승인한 결재 중 가장 높은 권한(-1 이면 없음). 보류·거절은 승인이 아니다(R12).
function currentTop(plan) {
  let top = -1;
  for (const a of plan.approvals) {
    if ((a.decision === 'approve' || a.decision === 'conditional') && (a.termsRev || 0) === plan.termsRev && a.level > top) top = a.level;
  }
  return top;
}

function onDayPlans(state, day) {
  const windows = state.route ? state.route.windows : [];
  for (const [id, plan] of Object.entries(state.plans)) {
    if (FINAL.has(plan.status)) continue;
    // 확정기한 다음 날: 결정대로 확정, 그 밖은 자동확정(철회 불가)
    if (day <= plan.contract_deadline) continue;
    const need = state.judgments[id] ? state.judgments[id].effective.level : 0;
    // 현재 조건을 필요 권한 이상이 승인했고 동결이 아니어야 '권한을 거친 확정'
    const authorized = currentTop(plan) >= need && !plan.flags.frozen;
    // 상대 합의는 그 시점 조건 판에만 유효 — 정정 뒤 옛 합의는 합의로 보지 않는다(P6)
    const accepted = plan.status === 'conditional' && Boolean(plan.agreement && plan.agreement.accepted && plan.agreement.termsRev === plan.termsRev);
    // 승인 뒤 정정했지만 재승인 없이 기한 경과 — 미결정 건과 같이 자동확정하되 기록(P9)
    const amendedUnapproved = Boolean(plan.flags.amended);
    if (plan.status === 'approved' && authorized) {
      plan.status = 'confirmed';
    } else if (accepted && authorized) {
      plan.status = 'confirmed';
      plan.confirmedWith = plan.conditions;
    } else {
      if (accepted) plan.confirmedWith = plan.conditions; // 상대가 수락한 조건대로 집행
      else if (plan.status === 'conditional') plan.flags.autoOriginal = true; // 상대 합의 없이 기한 도래 → 원안대로
      plan.status = 'auto_confirmed';
      plan.flags.unauthorized = true; // 필요한 권한을 거치지 않은 확정(원안을 누구도 그대로 승인하지 않음 포함)
      if (amendedUnapproved) plan.flags.amendedUnapproved = true;
      if (inWindow(windows, dates.nextBusinessDay(plan.settlement_date))) plan.flags.violation = true; // 하회 구간 무승인 약정
    }
    plan.committed = { termsRev: plan.termsRev, requested_budget_krw: plan.requested_budget_krw, settlement_date: plan.settlement_date, at: day };
    plan.amendedAt = null;
    plan.log.push({ kind: 'deadline', at: day, result: plan.status, ...(amendedUnapproved ? { amendedUnapproved: true } : {}) });
  }
}

function advanceClock(state, to, recompute) {
  for (const day of dates.eachDay(dates.addDays(state.bizDate, 1), to)) {
    state.bizDate = day;
    contractFlow.onDay(state, day);
    if (recompute) recompute(state); // 계약 상태가 바뀌면 고정 피 지급 → 하회 구간이 바뀔 수 있다
    onDayPlans(state, day);
  }
}

module.exports = { advanceClock, currentTop };
