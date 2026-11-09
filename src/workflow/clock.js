// 업무 시계 — 앞으로만 하루씩 진행하며 그날의 기한 규칙을 적용한다(R7, 운영 기한).
const dates = require('../data/dates');
const { inWindow } = require('../engine/windows');
const contractFlow = require('./contract');

const FINAL = new Set(['confirmed', 'auto_confirmed', 'rejected']);

function onDayPlans(state, day) {
  const windows = state.route ? state.route.windows : [];
  for (const plan of Object.values(state.plans)) {
    if (FINAL.has(plan.status)) continue;
    const approvedOk = (plan.status === 'approved' || (plan.status === 'conditional' && plan.agreement && plan.agreement.accepted)) && !plan.flags.frozen;

    // 운영 기한: 집행일이 확정기한보다 빠르면 집행일까지 필요한 승인이 있어야 한다.
    if (plan.settlement_date < plan.contract_deadline && day >= plan.settlement_date && !approvedOk) {
      plan.flags.blocked = true;
    }

    // 확정기한 다음 날: 결정대로 확정, 미결정·미합의는 자동확정(철회 불가)
    if (day > plan.contract_deadline) {
      if (approvedOk && plan.status === 'approved') {
        plan.status = 'confirmed';
      } else if (approvedOk) {
        plan.status = 'confirmed';
        plan.confirmedWith = plan.conditions;
      } else if (plan.status === 'conditional') {
        plan.status = 'auto_confirmed';
        plan.flags.autoOriginal = true; // 상대 합의 없이 기한 도래 → 원안대로
      } else {
        plan.status = 'auto_confirmed';
        plan.flags.unauthorized = true; // 필요한 권한을 거치지 않은 확정
        if (inWindow(windows, dates.nextBusinessDay(plan.settlement_date))) plan.flags.violation = true; // 하회 구간 무승인 약정
      }
      plan.log.push({ kind: 'deadline', at: day, result: plan.status });
    }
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

module.exports = { advanceClock };
