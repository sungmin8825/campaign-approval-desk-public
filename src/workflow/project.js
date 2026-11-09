// 사건 재생 → 현재 상태. 순수 함수: 같은 사건이면 같은 상태, DB 에 쓰지 않는다.
const dates = require('../data/dates');
const { computePerformance } = require('../engine/performance');
const { routeAll } = require('../engine/routing');
const { dueOf } = require('../engine/cash');
const { DEFAULT_POLICY, DEFAULT_ASSUMPTIONS, AUTH } = require('../engine/policy');
const { CONTRACT_ID, CONTRACT_FACTS } = require('./contract');
const { judgeAll } = require('./judge');
const contractFlow = require('./contract');
const clock = require('./clock');
const { deriveTasks, deriveGaps, deriveWarnings } = require('./tasks');

const BUNDLE_ID = 'BND-원안';

function buildBaseline(raw) {
  const perfDefault = computePerformance(raw, {});
  const campaignInfluencer = Object.fromEntries(raw.campaigns.map((c) => [c.campaign_id, c.influencer_id]));
  return { raw, perfDefault, campaignInfluencer };
}

function initialState(baseline) {
  const { raw } = baseline;
  const plans = {};
  for (const p of raw.plans) {
    plans[p.plan_id] = { ...p, original: { settlement_date: p.settlement_date, requested_budget_krw: p.requested_budget_krw }, bundleId: BUNDLE_ID, status: 'pending', approvals: [], conditions: null, agreement: null, flags: {}, log: [] };
  }
  return {
    raw,
    campaignInfluencer: baseline.campaignInfluencer,
    contractFacts: CONTRACT_FACTS,
    seq: 0,
    bizDate: '2026-07-01',
    policy: { ...DEFAULT_POLICY },
    policyScenario: {},
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    assumptionStatus: {},
    overlays: [],
    scenarioOverlays: [], // 미확정 불리 정보(연기 요청·추가 유출 예상) — 기본 전망에는 넣지 않고 R14 시나리오로만
    perfAdjustments: [],
    perf: baseline.perfDefault,
    perfKey: 'default',
    rejected: [],
    opinions: [],
    gapAnswers: {},
    taskLog: {},
    aiMemos: {},
    aiParses: [],
    plans,
    bundles: { [BUNDLE_ID]: { id: BUNDLE_ID, planIds: Object.keys(plans), total: raw.plans.reduce((s, p) => s + p.requested_budget_krw, 0), submittedAt: '2026-07-01' } },
    contract: { status: 'received', decision: null, terms: { fixedFeeKrw: CONTRACT_FACTS.fixedFeeKrw }, proposed: null, notice: null, conditions: null, flags: {}, log: [] },
    judgments: {},
    route: null,
    tasks: [],
    warnings: [],
    history: [],
  };
}

function refreshPerf(state, baseline) {
  const key = JSON.stringify([state.assumptions.costFeeBase, state.perfAdjustments]);
  if (key === state.perfKey) return;
  state.perf = state.assumptions.costFeeBase === 'gmv' && state.perfAdjustments.length === 0
    ? baseline.perfDefault
    : computePerformance(state.raw, { costFeeBase: state.assumptions.costFeeBase, adjustments: state.perfAdjustments });
  state.perfKey = key;
}

function recompute(state) {
  const route = routeAll({
    raw: state.raw,
    plans: state.plans,
    bundles: state.bundles,
    contract: state.contract,
    assumptions: state.assumptions,
    assumptionStatus: state.assumptionStatus,
    overlays: state.overlays,
    scenarioOverlays: state.scenarioOverlays,
    policy: state.policy,
    policyScenario: state.policyScenario,
  });
  state.route = route;
  const before = state.judgments;
  state.judgments = judgeAll(state, route);
  // 판정이 바뀐 건: 결재대기면 '낡음 → 재상신', 승인됐는데 권한이 올라가면 '권한상향필요·집행동결'(R12)
  for (const [id, j] of Object.entries(state.judgments)) {
    if (!before[id] || before[id].version === j.version) continue;
    const item = id === CONTRACT_ID ? state.contract : state.plans[id];
    item.flags.stale = true;
    // 보류·거절은 승인이 아니다 — 실제 승인·조건부 승인만 권한 충족으로 센다(R12).
    const top = Math.max(-1, ...(item.approvals || []).filter((a) => a.decision === 'approve' || a.decision === 'conditional').map((a) => a.level));
    const notExecuted = id !== CONTRACT_ID && dates.nextBusinessDay(item.settlement_date) >= state.bizDate;
    if (id !== CONTRACT_ID && ['approved', 'conditional', 'confirmed', 'auto_confirmed'].includes(item.status) && notExecuted && top < j.effective.level) {
      item.flags.elevate = true;
      item.flags.frozen = true;
    }
    state.history.push({ seq: state.seq, bizDate: state.bizDate, kind: 'judgment', itemId: id, from: before[id].effective.level, to: j.effective.level, version: j.version });
  }
  refreshBlocked(state);
}

// 집행차단은 현재 사실로 계산한다: 집행일(영업일 보정)이 지났거나 오늘인데, 확정기한 전 집행이고, 유효한 승인이 없으면 차단.
function refreshBlocked(state) {
  for (const plan of Object.values(state.plans)) {
    const outflow = dates.nextBusinessDay(plan.settlement_date);
    const approvedOk = (['approved', 'confirmed', 'auto_confirmed'].includes(plan.status) || (plan.status === 'conditional' && plan.agreement && plan.agreement.accepted)) && !plan.flags.frozen;
    const blocked = plan.status !== 'rejected' && plan.settlement_date < plan.contract_deadline && outflow <= state.bizDate && !approvedOk;
    if (blocked && !plan.flags.blocked) plan.log.push({ kind: 'blocked', at: state.bizDate });
    plan.flags.blocked = blocked;
  }
}

const APPLY = {
  'decision.made'(state, e) {
    const p = e.payload;
    const entry = { role: e.actor, level: AUTH[e.actor], decision: p.decision, version: p.judgmentVersion, reason: p.reason, conditions: p.conditions || null, at: state.bizDate, seq: e.seq };
    if (p.itemId === CONTRACT_ID) return contractFlow.applyDecision(state, entry, p);
    const plan = state.plans[p.itemId];
    plan.approvals.push(entry);
    plan.flags.stale = false;
    if (['confirmed', 'auto_confirmed'].includes(plan.status)) {
      // 이미 확정된 건(철회 불가)의 상위 추가 결재: 승인이면 동결 해제, 보류면 확정 유지 + 동결 유지.
      if (p.decision === 'approve') {
        plan.flags.elevate = false;
        plan.flags.frozen = false;
      } else {
        plan.flags.frozen = true;
        plan.holdReason = p.reason;
      }
    } else if (p.decision === 'approve') {
      plan.status = 'approved';
      plan.flags.elevate = false;
      plan.flags.frozen = false;
      plan.flags.blocked = false;
    } else if (p.decision === 'conditional') {
      plan.status = 'conditional';
      plan.conditions = p.conditions;
      plan.agreement = null;
      plan.flags.elevate = false;
      plan.flags.frozen = false;
      plan.flags.blocked = false;
    } else if (p.decision === 'reject') {
      plan.status = 'rejected';
      plan.flags.frozen = false;
    } else {
      plan.status = 'hold';
      plan.holdReason = p.reason;
    }
  },
  'plan.corrected'(state, e) {
    const p = e.payload;
    const plan = state.plans[p.planId];
    if (p.settlement_date !== undefined) plan.settlement_date = p.settlement_date;
    if (p.requested_budget_krw !== undefined) plan.requested_budget_krw = p.requested_budget_krw;
    plan.log.push({ seq: e.seq, kind: 'corrected', note: p.note || null });
  },
  'bundle.resubmitted'(state, e) {
    const id = `BND-변경${Object.keys(state.bundles).length}`;
    const items = e.payload.items;
    for (const it of items) {
      const plan = state.plans[it.planId];
      const old = state.bundles[plan.bundleId];
      old.planIds = old.planIds.filter((x) => x !== it.planId); // 원 묶음 총액은 보존(R15)
      plan.bundleId = id;
      if (it.requested_budget_krw !== undefined) plan.requested_budget_krw = it.requested_budget_krw;
      plan.status = 'pending';
      plan.approvals = [];
      plan.flags = {};
    }
    state.bundles[id] = { id, planIds: items.map((x) => x.planId), total: items.reduce((s, x) => s + state.plans[x.planId].requested_budget_krw, 0), submittedAt: state.bizDate };
  },
  'finance.reforecast'(state, e) {
    for (const c of e.payload.changes) {
      if (c.kind === 'inflow' && (c.source === 'group_support' || c.certainty === 'unconfirmed')) {
        state.rejected.push({
          seq: e.seq,
          rule: 'R13',
          change: c,
          reason: c.source === 'group_support'
            ? 'covenant 판정은 stand-alone 기준 — 그룹 지원 가정은 포함하지 않는다(covenant_terms_ms.md)'
            : '미확정 유입은 확정 전망에 넣지 않는다 — 확인되면 다시 입력',
        });
        continue;
      }
      const unconfirmed = c.certainty === 'unconfirmed';
      if (c.kind === 'ar_shift') {
        const label = c.label || '[재전망] 매출채권 만기 변경';
        if (!unconfirmed) {
          // 확정 만기: 같은 채권의 이전 미확정 연기 시나리오는 해소된다.
          state.scenarioOverlays = state.scenarioOverlays
            .map((o) => (o.kind === 'ar_shift' ? { ...o, arIds: o.arIds.filter((id) => !c.arIds.includes(id)) } : o))
            .filter((o) => o.kind !== 'ar_shift' || o.arIds.length > 0);
          state.overlays.push({ ...c, label, source: c.source || 'finance', seq: e.seq });
          continue;
        }
        // 미확정: 채권마다 현재(확정 반영) 만기와 비교 — 앞당김은 반영하지 않고(R13), 연기는 시나리오로(R14).
        const rows = state.raw.ar.filter((r) => c.arIds.includes(r.ar_id));
        const earlier = rows.filter((r) => c.toDate < dueOf(r, state.overlays)).map((r) => r.ar_id);
        const later = rows.filter((r) => c.toDate > dueOf(r, state.overlays)).map((r) => r.ar_id);
        if (earlier.length) state.rejected.push({ seq: e.seq, rule: 'R13', change: { ...c, arIds: earlier }, reason: '미확정 유리 정보(회수 앞당김)는 확정 전망에 넣지 않는다 — 확인되면 다시 입력' });
        if (later.length) state.scenarioOverlays.push({ ...c, arIds: later, adverseOnly: true, label, source: c.source || 'finance', seq: e.seq });
        continue;
      }
      const favorable = c.kind === 'terms_change' && c.toDays < c.fromDays;
      if (unconfirmed && favorable) {
        state.rejected.push({ seq: e.seq, rule: 'R13', change: c, reason: '미확정 유리 정보(회수 앞당김)는 확정 전망에 넣지 않는다 — 확인되면 다시 입력' });
        continue;
      }
      const item = { ...c, label: c.label || '[재전망] 재무팀 입력', source: c.source || 'finance', seq: e.seq };
      // 미확정 불리 정보는 기본 전망 대신 시나리오로 — 승인권자는 높은 쪽으로(R14)
      if (unconfirmed) state.scenarioOverlays.push(item);
      else state.overlays.push(item);
    }
  },
  'external.reply'(state, e) {
    const p = e.payload;
    if (p.target === CONTRACT_ID) return contractFlow.applyReply(state, e);
    const plan = state.plans[p.target];
    if (plan.status !== 'conditional') {
      plan.log.push({ seq: e.seq, kind: 'reply_ignored', reply: p.reply });
      return;
    }
    if (p.reply === 'accept') plan.agreement = { accepted: true, at: state.bizDate };
    if (p.reply === 'reject' || p.reply === 'counter') {
      plan.agreement = { accepted: false, at: state.bizDate };
      plan.status = 'pending'; // 상대가 조건을 거부 → 기한 전 재결정 필요(기한 경과 시 원안 자동확정)
      plan.flags.counterRejected = true;
    }
  },
  'performance.corrected'(state, e) {
    state.perfAdjustments.push({ campaignId: e.payload.campaignId, extraCostKrw: e.payload.extraCostKrw, seq: e.seq });
  },
  'cost.changed'(state, e) {
    state.perfAdjustments.push({ country: e.payload.country, shippingPctDelta: e.payload.shippingPctDelta, seq: e.seq });
  },
  'policy.changed'(state, e) {
    // 그룹 CEO/이사회 결의로 표시된 변경만 기준 정책을 바꾼다. 그 밖에는 시나리오(높은 쪽으로만 반영).
    if (e.payload.resolved) state.policy[e.payload.key] = e.payload.value;
    else state.policyScenario[e.payload.key] = e.payload.value;
  },
  'assumption.changed'(state, e) {
    state.assumptions[e.payload.key] = e.payload.value;
    state.assumptionStatus[e.payload.key] = e.payload.confirmed ? 'confirmed' : 'assumed';
  },
  'gap.answered'(state, e) {
    const p = e.payload;
    state.gapAnswers[p.gapId] = { answer: p.answer, at: state.bizDate, by: e.actor, seq: e.seq };
    if (p.gapId === 'overdue' || p.gapId === 'feeSchedule') {
      if (p.value) state.assumptions[p.gapId] = p.value;
      state.assumptionStatus[p.gapId] = 'confirmed';
    }
  },
  'clock.advanced'(state, e) {
    clock.advanceClock(state, e.payload.to, (s) => recompute(s));
  },
  'opinion.added'(state, e) {
    state.opinions.push({ itemId: e.payload.itemId, role: e.actor, text: e.payload.text, at: state.bizDate, seq: e.seq });
  },
  'task.updated'(state, e) {
    const p = e.payload;
    (state.taskLog[p.taskId] = state.taskLog[p.taskId] || []).push({ action: p.action, evidence: p.evidence || null, at: state.bizDate, seq: e.seq, by: e.actor });
    contractFlow.applyTaskUpdate(state, p);
  },
  'ai.memo'(state, e) {
    const p = e.payload;
    (state.aiMemos[p.itemId] = state.aiMemos[p.itemId] || {})[p.judgmentVersion] = { ...p, seq: e.seq };
  },
  'ai.parse'(state, e) {
    state.aiParses.push({ ...e.payload, seq: e.seq });
  },
};

function derive(state) {
  state.gaps = deriveGaps(state);
  state.tasks = deriveTasks(state);
  state.warnings = deriveWarnings(state);
}

function project(baseline, events) {
  const state = initialState(baseline);
  recompute(state);
  derive(state);
  for (const e of events) {
    state.seq = e.seq;
    APPLY[e.type](state, e);
    refreshPerf(state, baseline);
    recompute(state);
    derive(state);
    state.history.push({ seq: e.seq, bizDate: state.bizDate, kind: 'event', type: e.type, actor: e.actor, sourceKind: e.sourceKind || null });
  }
  return state;
}

module.exports = { buildBaseline, project, BUNDLE_ID };
