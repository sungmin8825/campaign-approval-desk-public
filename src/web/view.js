// 상태 → 화면용 JSON. 원본/가정/모의/AI 구분을 그대로 넘긴다.
const { compareOfficial } = require('../engine/forecastCompare');
const { ASSUMPTION_INFO, ALTERNATIVES, AUTH_LABEL, ROLE_LABEL, DEFAULT_POLICY } = require('../engine/policy');
const { CONTRACT_ID, CONTRACT_FACTS } = require('../workflow/contract');

const OPEN = new Set(['pending', 'hold']);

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
  const memoFor = (id, v) => (state.aiMemos[id] || {})[v] || null;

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
      bundleId: p.bundleId,
      status: p.status,
      flags: p.flags,
      approvals: p.approvals,
      conditions: p.conditions,
      agreement: p.agreement,
      judgment: judgmentView(j),
      perf: perfRow(c.influencer_id, perf),
      campaignPerf: { spend: camp.spend, profitAfterSpend: camp.profitAfterSpend, realRoas: camp.realRoas, stackedShare: camp.stackedShare, returnRate: camp.returnRate },
      inversion: state.perf.inversion.includes(c.influencer_id),
      underContract: c.influencer_id === CONTRACT_FACTS.influencerId,
      opinions: state.opinions.filter((o) => o.itemId === id),
      memo: memoFor(id, j.version),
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
    approvals: c.approvals || [],
    judgment: judgmentView(cj),
    opinions: state.opinions.filter((o) => o.itemId === CONTRACT_ID),
    memo: memoFor(CONTRACT_ID, cj.version),
    log: c.log,
  };

  const pendingByLevel = { 0: 0, 1: 0, 2: 0 };
  for (const p of plans) if (OPEN.has(p.status) || p.flags.elevate) pendingByLevel[p.judgment.effective.level] += 1;
  if (['received', 'pending', 'effect_unknown'].includes(c.status)) pendingByLevel[cj.effective.level] += 1;

  const cashDays = state.route.cash.days.map((d) => ({ date: d.date, closing: d.closing, inflow: d.inflow, outflow: d.outflow, business: d.business }));

  return {
    meta: { bizDate: state.bizDate, seq: state.seq, horizon: { start: '2026-07-01', end: '2026-09-30' }, ...meta },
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
    },
    plans,
    contract,
    bundles: Object.values(state.bundles),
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
      stale: plans.filter((p) => p.flags.stale && OPEN.has(p.status)).length,
      dependent: plans.filter((p) => p.judgment.dependsOn.length > 0).length,
      violations: plans.filter((p) => p.flags.violation).length,
      blocked: plans.filter((p) => p.flags.blocked).length,
      elevate: plans.filter((p) => p.flags.elevate).length,
      openGaps: state.gaps.filter((g) => g.status === 'open').length,
      openTasks: state.tasks.filter((t) => ['open', 'in_progress', 'overdue'].includes(t.status)).length,
    },
  };
}

module.exports = { view };
