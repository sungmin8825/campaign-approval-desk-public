// 판정 버전과 '낡음' — 그 건이 실제로 쓰는 사실의 지문이 바뀔 때만 새 버전.
const crypto = require('node:crypto');
const { CONTRACT_ID } = require('./contract');

function sha1(obj) {
  return crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 16);
}

function planFacts(state, id, r) {
  const p = state.plans[id];
  const inf = state.campaignInfluencer[p.campaign_id];
  const perf = state.perf.byInfluencer[inf];
  return {
    amount: p.requested_budget_krw,
    settlement: p.settlement_date,
    deadline: p.contract_deadline,
    bundleTotal: state.bundles[p.bundleId].total,
    base: r.base.level,
    effective: r.effective.level,
    // 문구(구간 날짜 범위)는 넣지 않는다 — 구간 끝이 바뀌어도 이 건이 여전히 안에 있으면 같은 판정이다.
    rules: r.effective.reasons.map((x) => x.rule),
    dependsOn: r.dependsOn,
    alternatives: r.alternatives.map((a) => `${a.key}=${a.value}:${a.level}`),
    contract: inf === state.contractFacts.influencerId ? state.contract.status : null,
    perf: perf ? [perf.rankProfit, perf.rankRoas, Math.round(perf.profitAfterSpend)] : null,
  };
}

function contractFacts(state, r) {
  const c = state.contract;
  const perf = state.perf.byInfluencer[state.contractFacts.influencerId];
  return {
    base: r.base.level,
    effective: r.effective.level,
    rules: r.effective.reasons.map((x) => x.rule),
    dependsOn: r.dependsOn,
    alternatives: r.alternatives.map((a) => `${a.key}=${a.value}:${a.level}`),
    status: c.status,
    terms: c.terms,
    proposed: c.proposed || null,
    counter: c.counter || null,
    notice: c.notice ? [c.notice.no, c.notice.kind, c.notice.deliveredAt] : null,
    // 결정 근거가 되는 값 자체 — 회신 내용·지급 방식·성과가 바뀌면 새 판정
    gaps: ['perfFee', 'feeSchedule', 'contractText'].map((g) => (state.gapAnswers[g] ? state.gapAnswers[g].answer : null)),
    feeSchedule: [state.assumptions.feeSchedule, (state.assumptionStatus || {}).feeSchedule || null],
    perf: perf ? [perf.rankProfit, perf.rankRoas, Math.round(perf.profitAfterSpend)] : null,
  };
}

function judgeAll(state, route) {
  const out = {};
  for (const [id, r] of Object.entries(route.items)) {
    const facts = id === CONTRACT_ID ? contractFacts(state, r) : planFacts(state, id, r);
    const fingerprint = sha1(facts);
    const prev = state.judgments[id];
    if (!prev) {
      out[id] = { version: 1, base: r.base, effective: r.effective, dependsOn: r.dependsOn, alternatives: r.alternatives, fingerprint, previous: null, changedAtSeq: 0 };
    } else if (prev.fingerprint !== fingerprint) {
      out[id] = {
        version: prev.version + 1,
        base: r.base,
        effective: r.effective,
        dependsOn: r.dependsOn,
        alternatives: r.alternatives,
        fingerprint,
        previous: { version: prev.version, effective: prev.effective, base: prev.base },
        changedAtSeq: state.seq,
      };
    } else {
      out[id] = { ...prev, base: r.base, effective: r.effective, dependsOn: r.dependsOn, alternatives: r.alternatives };
    }
  }
  return out;
}

module.exports = { judgeAll };
