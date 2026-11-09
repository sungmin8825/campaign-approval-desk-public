// 승인권자 판정(R1~R4, R12, R14, R15). AI 가 아니라 규칙으로만 정한다.
const { simulateCash } = require('./cash');
const { findWindows, inWindow } = require('./windows');
const { AUTH_LABEL, ALTERNATIVES } = require('./policy');
const { CONTRACT_ID, CONTRACT_FACTS, isRenewed, contractOutflows } = require('../workflow/contract');

const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;

function routePlan(plan, { windows, bundleTotal, policy }) {
  const reasons = [];
  let level = 0;
  if (plan.requested_budget_krw > policy.campaignItemLimit) {
    level = 1;
    reasons.push({ rule: 'R2', text: `건별 ${won(plan.requested_budget_krw)} > ${won(policy.campaignItemLimit)} → Masil 대표 승인 + 그룹 보고` });
  }
  if (bundleTotal > policy.campaignBundleLimit) {
    level = Math.max(level, 1);
    reasons.push({ rule: 'R2', text: `기안 묶음 총액 ${won(bundleTotal)} > ${won(policy.campaignBundleLimit)} → Masil 대표 승인 + 그룹 보고(R15 묶음 보존)` });
  }
  if (level === 0) reasons.push({ rule: 'R1', text: `건별 ${won(plan.requested_budget_krw)} ≤ ${won(policy.campaignItemLimit)} → 마케팅팀 전결` });
  const w = inWindow(windows, plan.settlement_date);
  if (w) {
    level = 2;
    reasons.push({ rule: 'R4', text: `집행일 ${plan.settlement_date} 이 하회 구간 ${w.start}~${w.end} 안 → 금액 불문 그룹 CEO(평시 전결 무효)` });
  }
  return { level, reasons };
}

function routeContract(contract, { policy }) {
  const fee = (contract.terms && contract.terms.fixedFeeKrw) || CONTRACT_FACTS.fixedFeeKrw;
  if (fee > policy.contractLimit) {
    return { level: 2, reasons: [{ rule: 'R3', text: `연 고정 피 ${won(fee)} > ${won(policy.contractLimit)} → CEO/이사회 (미통보 자동 갱신도 체결)` }] };
  }
  return { level: 1, reasons: [{ rule: 'R3', text: `연 고정 피 ${won(fee)} ≤ ${won(policy.contractLimit)} → Masil 대표` }] };
}

function windowsFor(input, assumptions) {
  const overlays = [...input.overlays, ...contractOutflows(input.contract, assumptions)];
  const cash = simulateCash(input.raw, { assumptions, overlays });
  return { cash, windows: findWindows(cash.days, cash.covenantMin) };
}

// 판정에 영향을 주는 가정만 대안을 본다. 수수료 기준은 승인권자가 아니라 성과에만 영향.
function alternativeSets(input) {
  const sets = [];
  for (const key of ['overdue', 'feeSchedule']) {
    if (input.assumptionStatus[key] === 'confirmed') continue;
    if (key === 'feeSchedule' && !isRenewed(input.contract)) continue;
    for (const value of ALTERNATIVES[key]) {
      if (value === input.assumptions[key]) continue;
      sets.push({ key, value, assumptions: { ...input.assumptions, [key]: value } });
    }
  }
  return sets;
}

function routeAll(input) {
  const { cash, windows } = windowsFor(input, input.assumptions);
  const items = {};
  const ctx = (ws, plan) => ({ windows: ws, bundleTotal: input.bundles[plan.bundleId].total, policy: input.policy });

  for (const [id, plan] of Object.entries(input.plans)) {
    const base = routePlan(plan, ctx(windows, plan));
    items[id] = { base, effective: { level: base.level, reasons: [...base.reasons] }, dependsOn: [], alternatives: [] };
  }
  const contractBase = routeContract(input.contract, { policy: input.policy });
  items[CONTRACT_ID] = { base: contractBase, effective: contractBase, dependsOn: [], alternatives: [] };

  const alts = [];
  for (const set of alternativeSets(input)) {
    const alt = windowsFor(input, set.assumptions);
    alts.push({ key: set.key, value: set.value, windows: alt.windows });
    for (const [id, plan] of Object.entries(input.plans)) {
      const r = routePlan(plan, ctx(alt.windows, plan));
      const it = items[id];
      if (r.level !== it.base.level) {
        it.alternatives.push({ key: set.key, value: set.value, level: r.level });
        if (!it.dependsOn.includes(set.key)) it.dependsOn.push(set.key);
        if (r.level > it.effective.level) {
          it.effective = {
            level: r.level,
            reasons: [...it.base.reasons, { rule: 'R14', text: `가정 '${set.key}=${set.value}' 이면 ${AUTH_LABEL[r.level]} 대상 → 확인 전까지 높은 쪽으로 상신` }],
          };
        }
      }
    }
  }
  return { items, windows, cash, alternatives: alts };
}

module.exports = { routePlan, routeContract, routeAll };
