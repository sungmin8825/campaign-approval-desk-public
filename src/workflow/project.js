// 사건 재생 → 현재 상태. 순수 함수: 같은 사건이면 같은 상태, DB 에 쓰지 않는다.
const dates = require('../data/dates');
const { computePerformance } = require('../engine/performance');
const { routeAll } = require('../engine/routing');
const { dueOf } = require('../engine/cash');
const { inWindow } = require('../engine/windows');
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
    // termsRev: 승인 대상 조건(금액·집행일) 판 — 결재는 그 판을 승인한 것으로만 센다(A1)
    plans[p.plan_id] = { ...p, original: { settlement_date: p.settlement_date, requested_budget_krw: p.requested_budget_krw }, bundleId: BUNDLE_ID, termsRev: 0, committed: null, status: 'pending', approvals: [], conditions: null, agreement: null, flags: {}, log: [] };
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
    closedScenarios: [], // 확정 입력·확인 완료로 닫힌 미확정 시나리오 기록(Q3)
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
    bundles: { [BUNDLE_ID]: { id: BUNDLE_ID, root: BUNDLE_ID, planIds: Object.keys(plans), total: raw.plans.reduce((s, p) => s + p.requested_budget_krw, 0), submittedAt: '2026-07-01' } },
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
  // 판정이 바뀐 건은 '낡음'(결재대기면 재상신)
  for (const [id, j] of Object.entries(state.judgments)) {
    if (!before[id] || before[id].version === j.version) continue;
    const item = id === CONTRACT_ID ? state.contract : state.plans[id];
    item.flags.stale = true;
    state.history.push({ seq: state.seq, bizDate: state.bizDate, kind: 'judgment', itemId: id, from: before[id].effective.level, to: j.effective.level, version: j.version });
  }
  refreshControl(state);
  refreshBlocked(state);
}

// 권한상향·변경 재승인·동결·통제위반은 매 재생마다 현재 사실로 계산한다(사건 순서와 무관, A2~A4).
function refreshControl(state) {
  const windows = state.route.windows;
  for (const [id, plan] of Object.entries(state.plans)) {
    const need = state.judgments[id].effective.level;
    const top = clock.currentTop(plan);
    const outflow = dates.nextBusinessDay(plan.settlement_date);
    const f = plan.flags;
    // 권한상향필요: 현재 조건을 낮은 권한이 승인했는데 필요한 권한이 올라감. 권한 미경유 자동확정 건은 제외.
    // '집행 전' 조건은 확정 건에만 — 미확정(승인·조건부)은 집행일이 지나도 상위 결재 전까지 동결·결재 가능(P1).
    f.elevate = (['approved', 'conditional'].includes(plan.status) || (plan.status === 'confirmed' && outflow >= state.bizDate)) && top >= 0 && top < need;
    // 변경 재승인 필요: 승인·확정 뒤 금액·집행일이 바뀌었는데 필요 권한이 현재 조건을 승인하지 않음
    let decidedRev = null;
    if (['confirmed', 'auto_confirmed'].includes(plan.status)) decidedRev = plan.committed ? plan.committed.termsRev : null;
    else if (['approved', 'conditional'].includes(plan.status)) {
      const last = [...plan.approvals].reverse().find((a) => a.decision === 'approve' || a.decision === 'conditional');
      decidedRev = last ? last.termsRev || 0 : null;
    }
    f.amended = decidedRev !== null && plan.termsRev > decidedRev && top < need;
    f.frozen = f.elevate || f.amended || Boolean(f.heldFrozen);
    // 통제위반: 권한 미경유 자동확정 건의 유출일이 현재 하회 구간 안 — 한 번 켜지면 유지.
    // 미승인 변경이 있으면 확정 조건의 유출일로 본다(정정만으로 약정이 옮겨지지 않음, P3).
    const vOutflow = f.amended && plan.committed ? dates.nextBusinessDay(plan.committed.settlement_date) : outflow;
    // 구간 안 약정은 그룹 CEO 결재 대상(R4) — 그룹 CEO 가 승인해 다시 확정한 조건은 무승인 약정이 아니다
    const ceoCommit = Boolean(plan.committed && plan.committed.level >= AUTH.group_ceo);
    if (plan.status === 'auto_confirmed' && !ceoCommit && inWindow(windows, vOutflow)) f.violation = true;
  }
  // 계약 권한상향: 체결(갱신·수락된 조건변경)과 그 뒤 추인의 최고 권한보다 현재 필요 권한이 높으면(Q2)
  const c = state.contract;
  const top = ['renewed', 'changed_agreed'].includes(c.status) ? contractFlow.concludedLevel(c) : -1;
  c.concludedLevel = top >= 0 ? top : null;
  c.flags.elevate = top >= 0 && top < state.judgments[CONTRACT_ID].effective.level;
}

// 집행차단은 현재 사실로 계산한다: 집행일(영업일 보정)이 지났거나 오늘인데, 확정기한 전 집행이고, 유효한 승인이 없으면 차단.
function refreshBlocked(state) {
  for (const plan of Object.values(state.plans)) {
    const outflow = dates.nextBusinessDay(plan.settlement_date);
    const f = plan.flags;
    // 집행 뒤(유출일 < 변경 업무일) 들어온 변경은 재승인 필요만 — 집행차단을 소급하지 않는다(P7)
    f.postExecution = Boolean(f.amended && plan.amendedAt && plan.amendedAt > outflow);
    const frozen = f.elevate || Boolean(f.heldFrozen) || (f.amended && !f.postExecution);
    const approvedOk = (['approved', 'confirmed', 'auto_confirmed'].includes(plan.status) || (plan.status === 'conditional' && agreedNow(plan))) && !frozen;
    const blocked = plan.status !== 'rejected' && plan.settlement_date < plan.contract_deadline && outflow <= state.bizDate && !approvedOk;
    if (blocked && !plan.flags.blocked) plan.log.push({ kind: 'blocked', at: state.bizDate });
    plan.flags.blocked = blocked;
  }
}

// 미확정 시나리오 닫기 — 지우지 않고 기록으로 옮긴다(Q3)
const UA_TASK = 'assumption_check:unconfirmedAdverse';
function closeScenarios(state, pred, reason, seq) {
  const keep = [];
  for (const o of state.scenarioOverlays) {
    if (pred(o)) state.closedScenarios.push({ seq, at: state.bizDate, scenario: o, reason });
    else keep.push(o);
  }
  state.scenarioOverlays = keep;
}

// 미확정 시나리오 식별자는 항목 단위(K1): sid = '<사건 seq>.<그 사건 changes 안 순번(0부터)>' — 같은 사건의 다른 항목을 함께 닫지 않게.
// ar_shift 처럼 채권이 나뉘어도 원 항목 순번을 유지한다.
const sidOf = (seq, i) => `${seq}.${i}`;
// 확정 항목이 닫는 미확정 시나리오(C3·K1): resolves(시나리오 sid)가 있으면 그것만, 없으면 '같은 항목'만 —
// 유출·유입은 종류·날짜·금액, 결제조건은 채널·일수가 모두 같을 때(날짜만 같다고 닫지 않는다). 검증(C5 상한)도 같은 규칙.
// 숫자(옛 사건 seq)는 검증이 받지 않는다 — 이미 기록된 옛 사건을 같은 결과로 재생할 때만 그 사건의 시나리오로 본다.
const resolvesOf = (c) => (Array.isArray(c.resolves) && c.resolves.length ? c.resolves : null);
function scenarioClosedBy(o, c) {
  const r = resolvesOf(c);
  if (r) return r.some((q) => (typeof q === 'number' ? o.seq === q : o.sid === q));
  if (c.kind === 'terms_change') return o.kind === 'terms_change' && o.channelId === c.channelId && o.fromDays === c.fromDays && o.toDays === c.toDays;
  if (c.kind === 'outflow' || c.kind === 'inflow') return o.kind === c.kind && o.date === c.date && o.amountKrw === c.amountKrw;
  return false;
}
const RESOLVED_REASON = '확정 입력이 해소한다고 명시(resolves)한 미확정 정보';

// 상대 합의는 그 시점 조건 판에만 유효(P6)
const agreedNow = (plan) => Boolean(plan.agreement && plan.agreement.accepted && plan.agreement.termsRev === plan.termsRev);

// 금액·집행일이 실제로 바뀌면 승인 대상 조건 판을 올린다(A1).
// amendedAt: 마지막 승인·확정 뒤 처음 조건이 바뀐 업무일(집행 뒤 변경 판정, P7)
function bumpTerms(plan, from, bizDate) {
  if (plan.settlement_date === from.settlement_date && plan.requested_budget_krw === from.requested_budget_krw) return;
  plan.termsRev += 1;
  if (!plan.amendedAt) plan.amendedAt = bizDate;
}

const APPLY = {
  'decision.made'(state, e) {
    const p = e.payload;
    const entry = { role: e.actor, level: AUTH[e.actor], decision: p.decision, version: p.judgmentVersion, reason: p.reason, conditions: p.conditions || null, at: state.bizDate, seq: e.seq };
    if (p.itemId === CONTRACT_ID) return contractFlow.applyDecision(state, entry, p);
    const plan = state.plans[p.itemId];
    plan.approvals.push({ ...entry, termsRev: plan.termsRev });
    plan.flags.stale = false;
    if (p.decision === 'approve' || p.decision === 'conditional') {
      // 승인 스냅샷 — 묶음 통제 총액이 미승인 감액을 바로 인정하지 않게(P4)
      plan.approvedTerms = { termsRev: plan.termsRev, requested_budget_krw: plan.requested_budget_krw, settlement_date: plan.settlement_date };
      plan.amendedAt = null;
      plan.heldLevel = null; // 승인·조건부 → 보류 최고 권한 초기화(C1)
    }
    // 보류 최고 권한은 확정 여부와 무관 — 마지막 승인 이후 보류들의 최고 권한(C1, 하위 보류가 낮추지 못함)
    if (p.decision === 'hold') plan.heldLevel = Math.max(plan.heldLevel == null ? -1 : plan.heldLevel, entry.level);
    // 상향·변경·동결 표시는 재생 계산(refreshControl)이 현재 조건의 결재로 다시 정한다.
    if (['confirmed', 'auto_confirmed'].includes(plan.status)) {
      // 이미 확정된 건(철회 불가)의 상위 추가 결재: 승인이면 보류 동결 해제, 보류면 확정 유지 + 동결.
      if (p.decision === 'approve') {
        plan.flags.heldFrozen = false;
        // 확정 건의 변경을 필요 권한 이상이 승인 → 그 조건이 새 확정 조건(이전 확정 조건은 기록, P3)
        const need = state.judgments[p.itemId].effective.level;
        if (plan.committed && plan.committed.termsRev !== plan.termsRev && entry.level >= need) {
          plan.log.push({ seq: e.seq, kind: 'recommitted', previous: plan.committed, termsRev: plan.termsRev, by: e.actor, at: state.bizDate });
          plan.committed = { termsRev: plan.termsRev, requested_budget_krw: plan.requested_budget_krw, settlement_date: plan.settlement_date, at: state.bizDate, level: entry.level };
        }
      } else {
        plan.flags.heldFrozen = true; // 해제 기준 heldLevel 은 위에서 갱신(P2·C1)
        plan.holdReason = p.reason;
      }
    } else if (p.decision === 'approve') {
      plan.status = 'approved';
      plan.flags.blocked = false;
    } else if (p.decision === 'conditional') {
      plan.status = 'conditional';
      plan.conditions = p.conditions;
      plan.agreement = null;
      plan.flags.blocked = false;
    } else if (p.decision === 'reject') {
      plan.status = 'rejected';
    } else {
      plan.status = 'hold';
      plan.holdReason = p.reason;
    }
  },
  'plan.corrected'(state, e) {
    const p = e.payload;
    const plan = state.plans[p.planId];
    const from = { settlement_date: plan.settlement_date, requested_budget_krw: plan.requested_budget_krw };
    if (p.settlement_date !== undefined) plan.settlement_date = p.settlement_date;
    if (p.requested_budget_krw !== undefined) plan.requested_budget_krw = p.requested_budget_krw;
    bumpTerms(plan, from, state.bizDate);
    plan.log.push({ seq: e.seq, kind: 'corrected', note: p.note || null, from, termsRev: plan.termsRev, at: state.bizDate });
  },
  'bundle.resubmitted'(state, e) {
    const id = `BND-변경${Object.keys(state.bundles).length}`;
    const items = e.payload.items;
    // 계보: 파생 묶음은 옮겨 온 기안의 이전 묶음 뿌리(원안)를 잇는다(R15)
    const first = state.bundles[state.plans[items[0].planId].bundleId];
    const root = first.root || first.id;
    for (const it of items) {
      const plan = state.plans[it.planId];
      const old = state.bundles[plan.bundleId];
      old.planIds = old.planIds.filter((x) => x !== it.planId); // 원 묶음 총액은 보존(R15)
      const from = { settlement_date: plan.settlement_date, requested_budget_krw: plan.requested_budget_krw };
      if (it.requested_budget_krw !== undefined) plan.requested_budget_krw = it.requested_budget_krw;
      if (it.settlement_date !== undefined) plan.settlement_date = it.settlement_date;
      bumpTerms(plan, from, state.bizDate);
      // 이전 결재는 지우지 않고 이력으로 — 거절했던 권한 이상만 재심(R15)
      const rejectedBy = plan.approvals.filter((a) => a.decision === 'reject').map((a) => a.level);
      if (rejectedBy.length) plan.reviewFloor = Math.max(plan.reviewFloor === undefined ? -1 : plan.reviewFloor, ...rejectedBy);
      plan.log.push({ seq: e.seq, kind: 'resubmitted', from: old.id, to: id, prior: plan.approvals, status: plan.status, termsRev: plan.termsRev, at: state.bizDate });
      plan.bundleId = id;
      plan.status = 'pending';
      plan.approvals = [];
      plan.conditions = null;
      plan.agreement = null;
      plan.flags = {};
    }
    state.bundles[id] = { id, root, planIds: items.map((x) => x.planId), total: items.reduce((s, x) => s + state.plans[x.planId].requested_budget_krw, 0), submittedAt: state.bizDate };
  },
  'finance.reforecast'(state, e) {
    for (const [i, c] of e.payload.changes.entries()) {
      const sid = sidOf(e.seq, i);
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
          // 확정 만기: 같은 채권의 이전 미확정 연기 시나리오는 해소된다(닫힌 채권은 기록, Q3).
          for (const o of state.scenarioOverlays) {
            const closed = o.kind === 'ar_shift' ? o.arIds.filter((id) => c.arIds.includes(id)) : [];
            if (closed.length) state.closedScenarios.push({ seq: e.seq, at: state.bizDate, scenario: { ...o, arIds: closed }, reason: '같은 채권 확정 만기 입력으로 해소' });
          }
          state.scenarioOverlays = state.scenarioOverlays
            .map((o) => (o.kind === 'ar_shift' ? { ...o, arIds: o.arIds.filter((id) => !c.arIds.includes(id)) } : o))
            .filter((o) => o.kind !== 'ar_shift' || o.arIds.length > 0);
          if (resolvesOf(c)) closeScenarios(state, (o) => scenarioClosedBy(o, c), RESOLVED_REASON, e.seq);
          state.overlays.push({ ...c, label, source: c.source || 'finance', seq: e.seq });
          continue;
        }
        // 미확정: 채권마다 현재(확정 반영) 만기와 비교 — 앞당김은 반영하지 않고(R13), 연기는 시나리오로(R14).
        const rows = state.raw.ar.filter((r) => c.arIds.includes(r.ar_id));
        const earlier = rows.filter((r) => c.toDate < dueOf(r, state.overlays)).map((r) => r.ar_id);
        const later = rows.filter((r) => c.toDate > dueOf(r, state.overlays)).map((r) => r.ar_id);
        if (earlier.length) state.rejected.push({ seq: e.seq, rule: 'R13', change: { ...c, arIds: earlier }, reason: '미확정 유리 정보(회수 앞당김)는 확정 전망에 넣지 않는다 — 확인되면 다시 입력' });
        if (later.length) state.scenarioOverlays.push({ ...c, arIds: later, adverseOnly: true, label, source: c.source || 'finance', seq: e.seq, sid });
        continue;
      }
      const favorable = c.kind === 'terms_change' && c.toDays < c.fromDays;
      if (unconfirmed && favorable) {
        state.rejected.push({ seq: e.seq, rule: 'R13', change: c, reason: '미확정 유리 정보(회수 앞당김)는 확정 전망에 넣지 않는다 — 확인되면 다시 입력' });
        continue;
      }
      const item = { ...c, label: c.label || '[재전망] 재무팀 입력', source: c.source || 'finance', seq: e.seq };
      // 미확정 불리 정보는 기본 전망 대신 시나리오로 — 승인권자는 높은 쪽으로(R14)
      if (unconfirmed) {
        state.scenarioOverlays.push({ ...item, sid });
        continue;
      }
      state.overlays.push(item);
      // 확정 반영: 명시한 시나리오, 없으면 같은 항목의 미확정 시나리오만 해소(C3)
      const reason = resolvesOf(c) ? RESOLVED_REASON
        : (c.kind === 'terms_change' ? '같은 채널·일수 확정 결제조건 입력으로 해소' : '같은 종류·날짜·금액 확정 입력으로 해소');
      closeScenarios(state, (o) => scenarioClosedBy(o, c), reason, e.seq);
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
    // 합의는 그 시점 조건 판에 묶는다 — 조건이 바뀌면 무효(P6)
    if (p.reply === 'accept') plan.agreement = { accepted: true, at: state.bizDate, termsRev: plan.termsRev };
    if (p.reply === 'reject' || p.reply === 'counter') {
      plan.agreement = { accepted: false, at: state.bizDate, termsRev: plan.termsRev };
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
    // 재무팀이 미확정 불리 정보 확인을 완료(해당 없음)하면 남은 시나리오를 모두 닫는다(Q3)
    if (p.taskId === UA_TASK && p.action === 'done') closeScenarios(state, () => true, '재무팀 확인 완료(해당 없음)로 해소', e.seq);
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

module.exports = { buildBaseline, project, BUNDLE_ID, scenarioClosedBy };
