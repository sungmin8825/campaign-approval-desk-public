// 승인권자 판정(R1~R4, R12, R14, R15). AI 가 아니라 규칙으로만 정한다.
const dates = require('../data/dates');
const { simulateCash } = require('./cash');
const { findWindows, inWindow } = require('./windows');
const { AUTH_LABEL, ALTERNATIVES, HORIZON } = require('./policy');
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
  const shifted = outflowDay !== plan.settlement_date ? `(유출 ${outflowDay})` : '';
  const w = inWindow(windows, outflowDay);
  if (w) {
    level = 2;
    reasons.push({ rule: 'R4', text: `집행일 ${plan.settlement_date}${shifted} 이 하회 구간 ${w.start}~${w.end} 안 → 금액 불문 그룹 CEO(평시 전결 무효)` });
  } else if (outflowDay > HORIZON.end) {
    // 전망이 없는 날은 '하회 없음'이 아니라 '미확인' — 확인 전까지 높은 쪽으로
    level = 2;
    reasons.push({ rule: 'R4', text: `집행일 ${plan.settlement_date}${shifted} 이 전망 기간(~9/30) 밖 — 하회 여부를 확인할 수 없어 확인 전 그룹 CEO(보수 상신)` });
  }
  // 재상신으로 되살린 거절 건은 직전 거절권자 이상만 다시 결재(R15)
  if (plan.reviewFloor > 0) {
    level = Math.max(level, plan.reviewFloor);
    reasons.push({ rule: 'R15', text: `재심 — 직전 거절권자(${AUTH_LABEL[plan.reviewFloor]}) 이상만 재결재` });
  }
  return { level, reasons };
}

// renewedWindows: 계약을 갱신한다고 가정한 전망의 하회 구간(assumptions 와 함께 넘기면 R4 를 본다)
function routeContract(contract, { policy, renewedWindows = null, assumptions = null }) {
  const fee = (contract.terms && contract.terms.fixedFeeKrw) || CONTRACT_FACTS.fixedFeeKrw;
  const r = fee > policy.contractLimit
    ? { level: 2, reasons: [{ rule: 'R3', text: `연 고정 피 ${won(fee)} > ${won(policy.contractLimit)} → CEO/이사회 (미통보 자동 갱신도 체결)` }] }
    : { level: 1, reasons: [{ rule: 'R3', text: `연 고정 피 ${won(fee)} ≤ ${won(policy.contractLimit)} → Masil 대표` }] };
  if (!renewedWindows || !assumptions) return r;
  // R4: 갱신 시 고정 피 유출일(다음 영업일)이 하회 구간 안이면 금액·종류 불문 그룹 CEO/이사회(평시 전결에 우선)
  for (const o of contractOutflows({ ...contract, status: 'renewed' }, assumptions)) {
    const day = dates.nextBusinessDay(o.date);
    const w = inWindow(renewedWindows, day);
    if (!w) continue;
    r.level = 2;
    r.reasons.push({ rule: 'R4', text: `갱신 시 고정 피 유출 ${o.date}${day !== o.date ? `(유출 ${day})` : ''} ${won(o.amountKrw)} 이 하회 구간 ${w.start}~${w.end} 안 → 금액 불문 그룹 CEO/이사회` });
  }
  return r;
}

const UNCERTAIN = new Set(['received', 'pending', 'notice_pending', 'negotiating', 'effect_unknown']);

// contractOverride: 'renewed' 면 갱신 시나리오(고정 피 지급 포함)로 계산
function windowsFor(input, assumptions, contractOverride, baseOverlays = input.overlays) {
  const contract = contractOverride ? { ...input.contract, status: contractOverride } : input.contract;
  const overlays = [...baseOverlays, ...contractOutflows(contract, assumptions)];
  const cash = simulateCash(input.raw, { assumptions, overlays });
  return { cash, windows: findWindows(cash.days, cash.covenantMin) };
}

// R15: 통제 총액 = 상신 총액(부분 부결로 줄지 않음)과 현재 묶음 금액 합 중 큰 값(증액은 반영).
// 원안에서 옮겨 온 파생 묶음은 같은 원안 계보 전체에서 거절되지 않은 기안의 현재 금액 합과 비교한다 —
// 이름만 바꾼 분리(단건·두 단계)로는 내려가지 않고, 원안에서 실제로 거절해 줄인 만큼만 내려간다.
// 통제 총액에 쓰는 기안 금액: 권한 있는 조건(확정 원안·승인 조건)보다 뒤의 변경은 승인 전까지 줄여 주지 않는다(P4).
// 판정 전 계산이라 amended 대신 조건 판(termsRev) 비교만 쓴다.
// 스냅샷은 상태와 무관 — 보류·결재대기(재상신 포함)로 바뀌어도 미승인 감액을 인정하지 않는다(C2). 거절 건은 계보 합에서 따로 뺀다.
function controlAmount(p) {
  const snap = (['confirmed', 'auto_confirmed'].includes(p.status) && p.committed) || p.approvedTerms;
  if (snap && snap.termsRev < (p.termsRev || 0)) return Math.max(p.requested_budget_krw, snap.requested_budget_krw);
  return p.requested_budget_krw;
}

function bundleControlTotal(bundle, plans, bundles = {}) {
  const current = bundle.planIds.reduce((sum, id) => sum + (plans[id] ? controlAmount(plans[id]) : 0), 0);
  if (!bundle.root || bundle.root === bundle.id) return Math.max(bundle.total, current);
  const root = bundle.root;
  let lineage = 0;
  for (const p of Object.values(plans)) {
    const b = bundles[p.bundleId];
    if (p.status !== 'rejected' && b && (b.root || b.id || p.bundleId) === root) lineage += controlAmount(p);
  }
  return Math.max(bundle.total, lineage);
}

// 판정에 영향을 주는 미확정 요소(차원)를 모두 조합해 본다 — 하나씩만 바꾸면 조합에서 생기는 하회를 놓친다.
// 차원: 연체 처리 · 계약 결과/고정 피 지급 방식 · 결의 전 정책안 · 미확정 불리 정보(연기 요청·추가 유출)
function dimensions(input) {
  const dims = [];
  const feeConfirmed = input.assumptionStatus.feeSchedule === 'confirmed';
  const feeOptions = feeConfirmed ? [input.assumptions.feeSchedule] : ALTERNATIVES.feeSchedule;
  if (input.assumptionStatus.overdue !== 'confirmed') {
    dims.push(ALTERNATIVES.overdue.map((v) => ({ keys: v === input.assumptions.overdue ? [] : ['overdue'], label: `연체=${v}`, apply: (c) => { c.assumptions.overdue = v; } })));
  }
  if (UNCERTAIN.has(input.contract.status)) {
    // 계약 결과가 불확실하면 '갱신 안 됨(현재)'과 '갱신 × 지급 방식'을 모두 본다 — 기한을 넘기면 자동 갱신이 기본값이다.
    const opts = [{ keys: [], label: '계약 미갱신', apply: () => {} }];
    for (const v of feeOptions) opts.push({ keys: feeConfirmed ? ['contractOutcome'] : ['contractOutcome', 'feeSchedule'], label: `계약 갱신·${v}`, apply: (c) => { c.contractOverride = 'renewed'; c.assumptions.feeSchedule = v; } });
    dims.push(opts);
  } else if (isRenewed(input.contract) && !feeConfirmed) {
    dims.push(ALTERNATIVES.feeSchedule.map((v) => ({ keys: v === input.assumptions.feeSchedule ? [] : ['feeSchedule'], label: `지급=${v}`, apply: (c) => { c.assumptions.feeSchedule = v; } })));
  }
  if (input.policyScenario && Object.keys(input.policyScenario).length) {
    const label = `정책안 ${Object.entries(input.policyScenario).map(([k, v]) => `${k}=${v}`).join(',')}`;
    dims.push([{ keys: [], label: '현행 정책', apply: () => {} }, { keys: ['policy'], label, apply: (c) => { c.policy = { ...input.policy, ...input.policyScenario }; } }]);
  }
  if (input.scenarioOverlays && input.scenarioOverlays.length) {
    dims.push([{ keys: [], label: '미확정 불리 정보 제외', apply: () => {} }, { keys: ['unconfirmedAdverse'], label: '미확정 불리 정보 포함', apply: (c) => { c.overlays = [...c.overlays, ...input.scenarioOverlays]; } }]);
  }
  return dims;
}

function alternativeSets(input) {
  let combos = [[]];
  for (const dim of dimensions(input)) combos = combos.flatMap((c) => dim.map((o) => [...c, o]));
  const sets = [];
  for (const combo of combos) {
    const keys = [...new Set(combo.flatMap((o) => o.keys))];
    if (keys.length === 0) continue; // 기본 조합은 이미 계산
    const ctx = { assumptions: { ...input.assumptions }, contractOverride: null, policy: input.policy, overlays: input.overlays };
    combo.forEach((o) => o.apply(ctx));
    const conds = combo.filter((o) => o.keys.length).map((o) => o.label);
    sets.push({ keys, conds, label: conds.join(' + '), ...ctx });
  }
  return sets;
}

function routeAll(input) {
  const { cash, windows } = windowsFor(input, input.assumptions);
  // '갱신 가정' 전망(계약 R4·R14) — 같은 가정·덮어쓰기 조합은 한 번만 계산(기안 대안 전망과 공유)
  const renewedNow = isRenewed(input.contract);
  const contractOpen = input.contract.status !== 'terminated'; // 해지 확정 뒤에는 갱신 가정을 보지 않는다
  const renewedMemo = new Map();
  const memoKey = (assumptions, overlays) => JSON.stringify([assumptions, overlays === input.overlays]);
  const renewedWindows = (assumptions, overlays) => {
    const k = memoKey(assumptions, overlays);
    if (!renewedMemo.has(k)) renewedMemo.set(k, windowsFor(input, assumptions, 'renewed', overlays).windows);
    return renewedMemo.get(k);
  };
  if (renewedNow) renewedMemo.set(memoKey(input.assumptions, input.overlays), windows);
  const items = {};
  // 묶음 통제 총액은 대안마다 같다 — 한 번만 계산(화면도 이 값을 쓴다)
  const bundleControl = {};
  for (const [bid, b] of Object.entries(input.bundles)) bundleControl[bid] = bundleControlTotal({ id: bid, ...b }, input.plans, input.bundles);
  const ctx = (ws, plan, policy = input.policy) => ({ windows: ws, bundleTotal: bundleControl[plan.bundleId], policy });

  for (const [id, plan] of Object.entries(input.plans)) {
    const base = routePlan(plan, ctx(windows, plan));
    items[id] = { base, effective: { level: base.level, reasons: [...base.reasons] }, dependsOn: [], alternatives: [] };
  }
  const contractCtx = (assumptions, overlays, policy) => (contractOpen
    ? { policy, assumptions, renewedWindows: renewedWindows(assumptions, overlays) }
    : { policy });
  const contractBase = routeContract(input.contract, contractCtx(input.assumptions, input.overlays, input.policy));
  items[CONTRACT_ID] = { base: contractBase, effective: { level: contractBase.level, reasons: [...contractBase.reasons] }, dependsOn: [], alternatives: [] };

  const alts = [];
  // 가정 수가 적은 조합부터 본다. 더 작은 조합이 이미 같은 결과를 내면 큰 조합은 중복이라 기록하지 않는다
  // (그 건과 무관한 가정이 '가정 의존'으로 붙거나, 무관한 가정 변경으로 판정 버전이 바뀌지 않게).
  const sets = alternativeSets(input).sort((x, y) => x.keys.length - y.keys.length);
  const note = (it, set, keys, r) => {
    if (r.level === it.base.level) return;
    // 같은 결과를 내는 더 작은 조합(조건 = 가정+값)이 이미 있으면 중복. 값이 다르면 별개 의존이다.
    if (it.alternatives.some((a) => a.level === r.level && a.conds.every((x) => set.conds.includes(x)))) return;
    it.alternatives.push({ key: keys.join('+'), keys, conds: set.conds, value: set.label, level: r.level });
    for (const k of keys) if (!it.dependsOn.includes(k)) it.dependsOn.push(k);
    if (r.level > it.effective.level) {
      it.effective = {
        level: r.level,
        reasons: [...it.base.reasons, { rule: 'R14', text: `'${set.label}' 이면 ${AUTH_LABEL[r.level]} 대상 → 확인 전까지 높은 쪽으로 상신` }],
      };
    }
  };
  for (const set of sets) {
    const altWindows = renewedNow || set.contractOverride === 'renewed'
      ? renewedWindows(set.assumptions, set.overlays)
      : windowsFor(input, set.assumptions, set.contractOverride, set.overlays).windows;
    alts.push({ key: set.keys.join('+'), value: set.label, windows: altWindows });
    for (const [id, plan] of Object.entries(input.plans)) {
      note(items[id], set, set.keys, routePlan(plan, ctx(altWindows, plan, set.policy || input.policy)));
    }
    // 계약은 항상 '갱신한다면'으로 본다 — 계약 결과(contractOutcome)는 의존 키에서 뺀다
    const keys = set.keys.filter((k) => k !== 'contractOutcome');
    if (contractOpen && keys.length) {
      note(items[CONTRACT_ID], set, keys, routeContract(input.contract, contractCtx(set.assumptions, set.overlays, set.policy || input.policy)));
    }
  }
  return { items, windows, cash, alternatives: alts, bundleControl };
}

// 계약 결정이 체결·제안하려는 고정 피의 필요 권한(Q1) — 판정과 같은 계산(R3 한도, '갱신한다면' 전망의 R4,
// 대안 조합 R14)을 그 금액으로 다시 한다. 결정 검증 때만 부른다.
function requiredContractLevel(input, fee) {
  const contract = { ...input.contract, terms: { fixedFeeKrw: fee } };
  const inp = { ...input, contract };
  const memo = new Map();
  const ctx = (assumptions, overlays, policy) => {
    const k = JSON.stringify([assumptions, overlays === input.overlays]);
    if (!memo.has(k)) memo.set(k, windowsFor(inp, assumptions, 'renewed', overlays).windows);
    return { policy, assumptions, renewedWindows: memo.get(k) };
  };
  let level = routeContract(contract, ctx(input.assumptions, input.overlays, input.policy)).level;
  for (const set of alternativeSets(inp)) {
    if (!set.keys.some((k) => k !== 'contractOutcome')) continue; // 판정과 같이 계약 결과 차원만 다른 조합은 뺀다
    level = Math.max(level, routeContract(contract, ctx(set.assumptions, set.overlays, set.policy || input.policy)).level);
  }
  return level;
}

module.exports = { routePlan, routeContract, routeAll, bundleControlTotal, requiredContractLevel };
