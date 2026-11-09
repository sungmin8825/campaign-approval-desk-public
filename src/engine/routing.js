// 승인권자 판정(R1~R4, R12, R14, R15). AI 가 아니라 규칙으로만 정한다.
const dates = require('../data/dates');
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
  // 주말 집행일은 다음 영업일에 현금이 나간다(현금 엔진과 같은 보정).
  const outflowDay = dates.nextBusinessDay(plan.settlement_date);
  const w = inWindow(windows, outflowDay);
  if (w) {
    level = 2;
    const shifted = outflowDay !== plan.settlement_date ? `(유출 ${outflowDay})` : '';
    reasons.push({ rule: 'R4', text: `집행일 ${plan.settlement_date}${shifted} 이 하회 구간 ${w.start}~${w.end} 안 → 금액 불문 그룹 CEO(평시 전결 무효)` });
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

const UNCERTAIN = new Set(['received', 'pending', 'notice_pending', 'negotiating', 'effect_unknown']);

// contractOverride: 'renewed' 면 갱신 시나리오(고정 피 지급 포함)로 계산
function windowsFor(input, assumptions, contractOverride) {
  const contract = contractOverride ? { ...input.contract, status: contractOverride } : input.contract;
  const overlays = [...input.overlays, ...contractOutflows(contract, assumptions)];
  const cash = simulateCash(input.raw, { assumptions, overlays });
  return { cash, windows: findWindows(cash.days, cash.covenantMin) };
}

// R15: 통제 총액 = 상신 총액(부분 부결로 줄지 않음)과 현재 묶음 금액 합 중 큰 값(증액은 반영)
function bundleControlTotal(bundle, plans) {
  const current = bundle.planIds.reduce((sum, id) => sum + (plans[id] ? plans[id].requested_budget_krw : 0), 0);
  return Math.max(bundle.total, current);
}

// 판정에 영향을 주는 가정·시나리오의 대안. 수수료 기준은 승인권자가 아니라 성과에만 영향.
function alternativeSets(input) {
  const sets = [];
  const feeConfirmed = input.assumptionStatus.feeSchedule === 'confirmed';
  if (input.assumptionStatus.overdue !== 'confirmed') {
    for (const value of ALTERNATIVES.overdue) {
      if (value === input.assumptions.overdue) continue;
      sets.push({ keys: ['overdue'], label: `overdue=${value}`, assumptions: { ...input.assumptions, overdue: value } });
    }
  }
  if (isRenewed(input.contract) && !feeConfirmed) {
    for (const value of ALTERNATIVES.feeSchedule) {
      if (value === input.assumptions.feeSchedule) continue;
      sets.push({ keys: ['feeSchedule'], label: `feeSchedule=${value}`, assumptions: { ...input.assumptions, feeSchedule: value } });
    }
  }
  // 계약 결과가 불확실하면(결정 전·협상중·효력 미확인) 갱신 시나리오를 함께 본다 — 기한을 넘기면 자동 갱신이 기본값이다.
  if (UNCERTAIN.has(input.contract.status)) {
    const options = feeConfirmed ? [input.assumptions.feeSchedule] : ALTERNATIVES.feeSchedule;
    for (const value of options) {
      const keys = ['contractOutcome'];
      if (!feeConfirmed) keys.push('feeSchedule');
      sets.push({ keys, label: `계약 갱신·${value}`, contractOverride: 'renewed', assumptions: { ...input.assumptions, feeSchedule: value } });
    }
  }
  // 결의되지 않은 정책 변경은 시나리오로만 — 원본 통제를 낮추지 않는다(A05 §6).
  if (input.policyScenario && Object.keys(input.policyScenario).length) {
    sets.push({ keys: ['policy'], label: `정책안 ${Object.entries(input.policyScenario).map(([k, v]) => `${k}=${v}`).join(',')}`, policy: { ...input.policy, ...input.policyScenario }, assumptions: input.assumptions });
  }
  return sets;
}

function routeAll(input) {
  const { cash, windows } = windowsFor(input, input.assumptions);
  const items = {};
  const ctx = (ws, plan, policy = input.policy) => ({ windows: ws, bundleTotal: bundleControlTotal(input.bundles[plan.bundleId], input.plans), policy });

  for (const [id, plan] of Object.entries(input.plans)) {
    const base = routePlan(plan, ctx(windows, plan));
    items[id] = { base, effective: { level: base.level, reasons: [...base.reasons] }, dependsOn: [], alternatives: [] };
  }
  const contractBase = routeContract(input.contract, { policy: input.policy });
  items[CONTRACT_ID] = { base: contractBase, effective: contractBase, dependsOn: [], alternatives: [] };

  const alts = [];
  for (const set of alternativeSets(input)) {
    const alt = windowsFor(input, set.assumptions, set.contractOverride);
    alts.push({ key: set.keys.join('+'), value: set.label, windows: alt.windows });
    for (const [id, plan] of Object.entries(input.plans)) {
      const r = routePlan(plan, ctx(alt.windows, plan, set.policy || input.policy));
      const it = items[id];
      if (r.level !== it.base.level) {
        it.alternatives.push({ key: set.keys.join('+'), value: set.label, level: r.level });
        for (const k of set.keys) if (!it.dependsOn.includes(k)) it.dependsOn.push(k);
        if (r.level > it.effective.level) {
          it.effective = {
            level: r.level,
            reasons: [...it.base.reasons, { rule: 'R14', text: `'${set.label}' 이면 ${AUTH_LABEL[r.level]} 대상 → 확인 전까지 높은 쪽으로 상신` }],
          };
        }
      }
    }
  }
  return { items, windows, cash, alternatives: alts };
}

module.exports = { routePlan, routeContract, routeAll, bundleControlTotal };
