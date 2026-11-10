// 상태 → 화면용 JSON. 원본/가정/모의/AI 구분을 그대로 넘긴다.
const { compareOfficial } = require('../engine/forecastCompare');
const { ASSUMPTION_INFO, ALTERNATIVES, AUTH_LABEL, ROLE_LABEL, DEFAULT_POLICY } = require('../engine/policy');
const { CONTRACT_ID, CONTRACT_FACTS } = require('../workflow/contract');
const { BUNDLE_ID } = require('../workflow/project');
// 메모 근거 해시(memoFactsHash)는 모듈 객체에서 그때그때 찾는다 — 없으면 낡음 판정 안 함
const memoMod = require('../ai/memo');

const OPEN = new Set(['pending', 'hold']);
const CONTRACT_OPEN = new Set(['received', 'pending', 'effect_unknown']);

// 지금 결재(결정)할 수 있는 건인가 — 메모 생성·결정 양식·대기 수가 같은 기준을 쓴다.
function decidable(state, id) {
  // 체결 뒤 권한상향(elevate) 계약은 상위 권한의 추인(renew)을 받을 수 있다
  if (id === CONTRACT_ID) return CONTRACT_OPEN.has(state.contract.status) || Boolean(state.contract.flags && state.contract.flags.elevate);
  const p = state.plans[id];
  if (!p) return false;
  // 확정 건을 상위자가 보류해 동결했으면(heldFrozen) 권한이 내려와도 그 상위자의 승인으로만 풀 수 있다(validate 와 같은 기준).
  const settled = p.status === 'confirmed' || p.status === 'auto_confirmed';
  return OPEN.has(p.status) || Boolean(p.flags.elevate || p.flags.amended || (settled && p.flags.heldFrozen));
}

// 결정에 필요한 권한(U1): 걸린 보류의 최고 권한(heldLevel)이 판정보다 높으면 그 권한 — 확정 건은 동결(heldFrozen)일 때만,
// 미확정 건(결재대기·보류·승인·조건부)은 heldLevel 이 있으면(엔진 C1). 그 밖에는 판정 level.
const HELD_OPEN = new Set(['pending', 'hold', 'approved', 'conditional']);
function needLevel(p, level) {
  if (p.heldLevel == null) return level;
  const settled = p.status === 'confirmed' || p.status === 'auto_confirmed';
  const held = settled ? Boolean(p.flags && p.flags.heldFrozen) : HELD_OPEN.has(p.status);
  return held ? Math.max(level, p.heldLevel) : level;
}

function judgmentView(j) {
  return {
    version: j.version,
    base: j.base,
    effective: j.effective,
    effectiveLabel: AUTH_LABEL[j.effective.level],
    dependsOn: j.dependsOn,
    alternatives: j.alternatives,
    previous: j.previous ? { version: j.previous.version, level: j.previous.effective.level, label: AUTH_LABEL[j.previous.effective.level] } : null,
  };
}

function perfRow(id, p) {
  return {
    id, name: p.name, country: p.country, spend: p.spend, spendShare: p.spendShare, gmv: p.gmv,
    nominalRoas: p.nominalRoas, realRoas: p.realRoas, profitAfterSpend: p.profitAfterSpend,
    rankSpend: p.rankSpend, rankProfit: p.rankProfit, rankRoas: p.rankRoas, stackedShare: p.stackedShare, returnRate: p.returnRate,
  };
}

function view(state, meta = {}) {
  const raw = state.raw;
  const campaigns = Object.fromEntries(raw.campaigns.map((c) => [c.campaign_id, c]));
  const infName = Object.fromEntries(raw.influencers.map((i) => [i.influencer_id, i.influencer_name]));
  // 메모가 인용한 사실이 지금과 다르면 stale(옛 메모는 해시가 없어 false). 사본이라 상태 원본은 그대로.
  const memoFor = (id, v) => {
    const m = (state.aiMemos[id] || {})[v] || null;
    if (!m) return null;
    let stale = false;
    if (m.factsHash && typeof memoMod.memoFactsHash === 'function') {
      try { stale = memoMod.memoFactsHash(state, id) !== m.factsHash; } catch (e) { stale = false; }
    }
    return { ...m, stale };
  };
  // 판정이 바뀌기 전 버전의 가장 최근 메모(화면에 '이전 판정(vN) 메모'로)
  const previousMemoFor = (id, v) => {
    const olds = Object.values(state.aiMemos[id] || {}).filter((m) => m.judgmentVersion < v);
    return olds.length ? olds.reduce((a, b) => (b.judgmentVersion > a.judgmentVersion || (b.judgmentVersion === a.judgmentVersion && b.seq > a.seq) ? b : a)) : null;
  };

  const plans = Object.entries(state.plans).map(([id, p]) => {
    const c = campaigns[p.campaign_id];
    const j = state.judgments[id];
    const perf = state.perf.byInfluencer[c.influencer_id];
    const camp = state.perf.byCampaign[p.campaign_id];
    return {
      id,
      campaignId: p.campaign_id,
      campaignName: c.campaign_name,
      influencerId: c.influencer_id,
      influencerName: infName[c.influencer_id],
      country: c.country,
      salesChannel: c.sales_channel,
      amount: p.requested_budget_krw,
      expectedGmv: p.expected_gmv_krw,
      settlementDate: p.settlement_date,
      deadline: p.contract_deadline,
      operatingDeadline: p.settlement_date < p.contract_deadline ? p.settlement_date : p.contract_deadline,
      corrected: p.settlement_date !== p.original.settlement_date || p.requested_budget_krw !== p.original.requested_budget_krw,
      original: p.original,
      termsRev: p.termsRev || 0,
      committed: p.committed || null,
      reviewFloor: p.reviewFloor == null ? null : p.reviewFloor,
      heldLevel: p.heldLevel == null ? null : p.heldLevel,
      needLevel: needLevel(p, j.effective.level),
      bundleId: p.bundleId,
      status: p.status,
      // 낡음(재판정 필요)은 결재대기·보류 건에만 의미가 있다 — 확정·거절 건에는 표시하지 않는다(사본, 상태 원본은 그대로)
      flags: { ...p.flags, stale: Boolean(p.flags.stale) && OPEN.has(p.status) },
      decidable: decidable(state, id),
      approvals: p.approvals,
      conditions: p.conditions,
      // 합의가 그 뒤 바뀐 조건(termsRev)의 것이 아니면 무효(이전 조건 합의). 조건 판이 없는 옛 기록은 현재로 본다.
      agreement: p.agreement ? { ...p.agreement, stale: p.agreement.termsRev != null && p.agreement.termsRev !== (p.termsRev || 0) } : null,
      judgment: judgmentView(j),
      perf: perfRow(c.influencer_id, perf),
      campaignPerf: { spend: camp.spend, profitAfterSpend: camp.profitAfterSpend, realRoas: camp.realRoas, stackedShare: camp.stackedShare, returnRate: camp.returnRate },
      inversion: state.perf.inversion.includes(c.influencer_id),
      underContract: c.influencer_id === CONTRACT_FACTS.influencerId,
      opinions: state.opinions.filter((o) => o.itemId === id),
      memo: memoFor(id, j.version),
      previousMemo: previousMemoFor(id, j.version),
      log: p.log,
    };
  });

  const cj = state.judgments[CONTRACT_ID];
  const c = state.contract;
  const contract = {
    id: CONTRACT_ID,
    facts: CONTRACT_FACTS,
    influencerName: infName[CONTRACT_FACTS.influencerId],
    status: c.status,
    decision: c.decision,
    terms: c.terms,
    proposed: c.proposed,
    notice: c.notice,
    notices: c.notices || [],
    conditions: c.conditions,
    flags: c.flags,
    counter: c.counter || null,
    lateNotice: Boolean(c.flags.lateNotice),
    decidable: decidable(state, CONTRACT_ID),
    concludedLevel: c.concludedLevel == null ? null : c.concludedLevel,
    approvals: c.approvals || [],
    judgment: judgmentView(cj),
    opinions: state.opinions.filter((o) => o.itemId === CONTRACT_ID),
    memo: memoFor(CONTRACT_ID, cj.version),
    previousMemo: previousMemoFor(CONTRACT_ID, cj.version),
    log: c.log,
  };

  const pendingByLevel = { 0: 0, 1: 0, 2: 0 };
  for (const p of plans) if (p.decidable) pendingByLevel[p.needLevel] += 1;
  if (contract.decidable) pendingByLevel[cj.effective.level] += 1;

  // 묶음 총액: 원 상신액(보존) · 현재 요청 합계(거절 제외) · 통제 총액(R15, 엔진 계산값)을 따로 준다
  const live = (ids) => ids.reduce((sum, pid) => sum + (state.plans[pid] && state.plans[pid].status !== 'rejected' ? state.plans[pid].requested_budget_krw : 0), 0);
  const control = (state.route && state.route.bundleControl) || {};
  const bundleSummary = {
    originalTotal: state.bundles[BUNDLE_ID].total,
    currentTotal: live(Object.keys(state.plans)),
    bundles: Object.values(state.bundles).map((b) => ({
      id: b.id,
      root: b.root || BUNDLE_ID,
      submittedTotal: b.total,
      currentTotal: live(b.planIds),
      controlTotal: control[b.id] != null ? control[b.id] : b.total,
    })),
  };

  const cashDays = state.route.cash.days.map((d) => ({ date: d.date, closing: d.closing, inflow: d.inflow, outflow: d.outflow, business: d.business }));

  return {
    meta: { bizDate: state.bizDate, seq: state.seq, horizon: { start: '2026-07-01', end: '2026-09-30' }, ws: null, ...meta },
    labels: { auth: AUTH_LABEL, roles: ROLE_LABEL },
    cash: {
      opening: state.route.cash.opening,
      openingDate: state.route.cash.openingDate,
      covenantMin: state.route.cash.covenantMin,
      days: cashDays,
      windows: state.route.windows,
      alternatives: state.route.alternatives.map((a) => ({ key: a.key, value: a.value, windows: a.windows })),
      official: compareOfficial(raw, state.route.cash.days),
      overlays: state.overlays,
      rejected: state.rejected,
      // 닫힌 미확정 시나리오 기록 — 닫힌 항목의 sid(K1)를 함께(seq 는 닫은 사건 번호)
      closedScenarios: (state.closedScenarios || []).map((x) => ({ ...x, sid: x.scenario && x.scenario.sid != null ? x.scenario.sid : null })),
      // 열린 미확정 시나리오(U3·K1) — 확정 입력이 해소할 항목(sid)을 고르게 식별 정보만 사본으로(seq 는 그 시나리오를 넣은 사건 번호)
      scenarioOverlays: (state.scenarioOverlays || []).map((o) => ({
        sid: o.sid == null ? null : o.sid, seq: o.seq == null ? null : o.seq, kind: o.kind, date: o.date || null, amountKrw: o.amountKrw == null ? null : o.amountKrw,
        label: o.label || null, certainty: o.certainty || 'unconfirmed',
        channelId: o.channelId || null, fromDays: o.fromDays == null ? null : o.fromDays, toDays: o.toDays == null ? null : o.toDays,
        arIds: o.arIds ? [...o.arIds] : null, toDate: o.toDate || null,
      })),
    },
    plans,
    contract,
    bundles: Object.values(state.bundles),
    bundleSummary,
    tasks: state.tasks,
    gaps: state.gaps,
    warnings: state.warnings,
    assumptions: Object.keys(ALTERNATIVES).map((k) => ({
      key: k, value: state.assumptions[k], status: state.assumptionStatus[k] || 'assumed', info: ASSUMPTION_INFO[k], options: ALTERNATIVES[k],
    })),
    policy: { current: state.policy, defaults: DEFAULT_POLICY, scenario: state.policyScenario },
    perf: Object.entries(state.perf.byInfluencer).map(([id, p]) => perfRow(id, p)).sort((a, b) => a.rankSpend - b.rankSpend),
    perfAdjustments: state.perfAdjustments,
    inversion: state.perf.inversion,
    history: state.history.slice(-80),
    counts: {
      pendingByLevel,
      stale: plans.filter((p) => p.flags.stale).length,
      dependent: plans.filter((p) => p.judgment.dependsOn.length > 0).length,
      violations: plans.filter((p) => p.flags.violation).length,
      blocked: plans.filter((p) => p.flags.blocked).length,
      elevate: plans.filter((p) => p.flags.elevate).length,
      amended: plans.filter((p) => p.flags.amended).length,
      // 상황판 카드용: 통제위반·집행차단·권한상향·변경재승인 중 하나라도 있는 기안 수(한 건을 두 번 세지 않음)
      flagged: plans.filter((p) => p.flags.violation || p.flags.blocked || p.flags.elevate || p.flags.amended).length,
      openGaps: state.gaps.filter((g) => g.status === 'open').length,
      openTasks: state.tasks.filter((t) => ['open', 'in_progress', 'overdue'].includes(t.status)).length,
    },
  };
}

module.exports = { view, decidable };
