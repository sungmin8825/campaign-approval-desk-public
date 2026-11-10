// 사건 검증 — 스키마·대상 존재·권한(R12)·판정 버전. 통과하지 못한 사건은 기록하지 않는다.
const dates = require('../data/dates');
const { AUTH, AUTH_LABEL, ROLES, ROLE_LABEL, ALTERNATIVES, ASSUMPTION_INFO, DEFAULT_POLICY, HORIZON } = require('../engine/policy');
const { termsDaysOf } = require('../engine/cash');
const { requiredContractLevel } = require('../engine/routing');
const { CONTRACT_ID, CONTRACT_FACTS } = require('./contract');
const { GAPS } = require('./tasks');
const { scenarioClosedBy } = require('./project');

const TYPES = new Set([
  'plan.corrected', 'bundle.resubmitted', 'finance.reforecast', 'external.reply', 'performance.corrected', 'cost.changed',
  'policy.changed', 'assumption.changed', 'gap.answered', 'clock.advanced', 'decision.made', 'opinion.added', 'task.updated',
  'ai.memo', 'ai.parse',
]);
const PLAN_DECISIONS = new Set(['approve', 'conditional', 'reject', 'hold']);
const CONTRACT_DECISIONS = new Set(['renew', 'change', 'terminate', 'hold']);
const GAP_IDS = new Set(['feeSchedule', 'perfFee', 'contractText', 'noticeEvidence', 'bundleId', 'scheduleMismatch', 'overdue', 'costAssumptions', 'lcTerms']);

const fail = (code, message) => ({ ok: false, code, message });
const has = (obj, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(obj, k);
const ok = { ok: true };
// 원 단위 금액: 안전 정수, 0 초과 1조원 이하(B6) — 1e308·비안전 정수는 계산·표시를 깨뜨린다
const MAX_KRW = 1000000000000;
const isAmount = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_KRW;
const amountMsg = (v) => (Number.isInteger(v) && v > MAX_KRW ? '금액이 너무 커요(최대 1조원).' : '금액은 양의 정수(원)예요.');
const isDays = (v) => Number.isInteger(v) && v >= 1 && v <= 730;
// 재전망 입력 규모(Q4): 한 사건 변경 20개, 반영 유출·유입 누적 합 10조원
const MAX_CHANGES = 20;
const MAX_FLOW_SUM = 10000000000000;
const flowSum = (list) => list.reduce((s, o) => s + (o.kind === 'outflow' || o.kind === 'inflow' ? Math.abs(o.amountKrw) : 0), 0);
const SOURCES = new Set(['finance', 'operating', 'group_support']);
// 미확정 시나리오 항목 식별자 sid = '<사건 seq>.<항목 순번>'(K1)
const SID = /^\d{1,9}\.\d{1,2}$/;
const CORRECTABLE = new Set(['planId', 'settlement_date', 'requested_budget_krw', 'note']);
// 결재 외 사건도 담당만(B4) — 아니면 403
const ownerOnly = (e, owner, what) => (e.actor === owner ? null : fail(403, `${what} ${ROLE_LABEL[owner]}만 처리할 수 있어요.`));
const isDate = (v) => dates.isIsoDate(v) && v >= '2026-01-01' && v <= '2027-12-31';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const optStr = (v) => v === undefined || v === null || typeof v === 'string';
const filled = (v) => typeof v === 'string' && v.trim() !== '';
const INTERNAL = new Set(['ai.memo', 'ai.parse']);
// 업무일 이전 집행일로 정정·재상신 거부 — 현재 승인이 과거 집행 승인처럼 작동하지 않게(P8)
const PAST_DATE = '업무일 이전 날짜로는 바꿀 수 없어요(과거 실적 정정은 증빙과 함께 별도 처리)';
// 금액·집행일 중 하나라도 현재 값과 다른가(같은 값 정정·무변경 재상신 거부)
const termsChanged = (plan, v) => (v.settlement_date !== undefined && v.settlement_date !== plan.settlement_date)
  || (v.requested_budget_krw !== undefined && v.requested_budget_krw !== plan.requested_budget_krw);

function validateDecision(state, e) {
  const p = e.payload;
  const isContract = p.itemId === CONTRACT_ID;
  if (!isContract && !has(state.plans, p.itemId)) return fail(422, `없는 대상: ${p.itemId}`);
  if (!(e.actor in AUTH)) return fail(403, `${e.actor} 역할은 결재 권한이 없어요.`);
  const allowed = isContract ? CONTRACT_DECISIONS : PLAN_DECISIONS;
  if (!allowed.has(p.decision)) return fail(422, `허용되지 않은 결정: ${p.decision}`);
  if (!filled(p.reason)) return fail(422, '결정 사유가 필요해요.');
  if (!optStr(p.conditions)) return fail(422, '조건은 글자로 적어 주세요.');
  const j = state.judgments[p.itemId];
  if (p.judgmentVersion !== j.version) return fail(409, `판정이 바뀌었어요(현재 버전 ${j.version}). 새 판정을 보고 다시 결정해 주세요.`);
  // 계약 조건변경(상대 수락 필요)·역제안 금액 그대로의 갱신은 그 고정 피로만 판단(아래) — 현재 판정을 바닥으로 쓰지 않는다(C4).
  // 해지·보류·조건 없는(또는 현재 조건 그대로의) 갱신은 현재 판정 권한이 바닥(원본 '자동 갱신도 체결').
  const counterFee = isContract && state.contract.counter ? state.contract.counter.fixedFeeKrw : null;
  const currentFee = isContract ? ((state.contract.terms && state.contract.terms.fixedFeeKrw) || CONTRACT_FACTS.fixedFeeKrw) : null;
  const byProposedFee = isContract && (p.decision === 'change'
    || (p.decision === 'renew' && isObj(p.terms) && counterFee != null && p.terms.fixedFeeKrw === counterFee));
  // 상대 합의 없는 금액의 갱신(K2): 현재 조건도, 지금 유효한 상대 역제안도 아닌 고정 피 — 내부 권한은 상대 합의를 대신하지 못하므로
  // 권한과 무관하게 아래에서 거부(409·422)한다. 그래서 판정 권한 바닥(403)으로 먼저 막지 않는다.
  const unagreedRenew = isContract && p.decision === 'renew' && p.terms != null
    && !(isObj(p.terms) && (p.terms.fixedFeeKrw === currentFee || (counterFee != null && p.terms.fixedFeeKrw === counterFee)));
  if (!byProposedFee && !unagreedRenew && AUTH[e.actor] < j.effective.level) return fail(403, `이 건은 더 높은 승인권자가 결재해야 해요.`);
  if (isContract) {
    const c = state.contract;
    // 체결 뒤 권한상향(Q2)이면 상위 추인(갱신 승인, 체결 조건 그대로)만
    const ratify = Boolean(c.flags.elevate) && ['renewed', 'changed_agreed'].includes(c.status);
    if (ratify) {
      if (p.decision !== 'renew' || p.terms != null) return fail(409, '체결된 계약이라 상위 추인(갱신 승인, 체결 조건 그대로)만 할 수 있어요.');
    } else if (!['received', 'pending', 'effect_unknown'].includes(c.status)) return fail(409, `계약이 이미 '${c.status}' 상태예요.`);
    if (p.decision === 'change' && !(isObj(p.terms) && isAmount(p.terms.fixedFeeKrw))) {
      return fail(422, isObj(p.terms) && p.terms.fixedFeeKrw !== undefined ? amountMsg(p.terms.fixedFeeKrw) : '조건변경에는 제안 고정 피(원)가 필요해요.');
    }
    if (p.decision === 'renew' && p.terms != null && !(isObj(p.terms) && isAmount(p.terms.fixedFeeKrw))) {
      return fail(422, `체결 고정 피: ${isObj(p.terms) ? amountMsg(p.terms.fixedFeeKrw) : '금액은 양의 정수(원)예요.'}`);
    }
    // 갱신(체결)의 고정 피는 현재 조건이거나 지금 유효한 상대 역제안과 같을 때만 — 그 밖 금액은 조건변경 절차(통보·회신)로(K2).
    // 권한 검사(requiredContractLevel)는 그 다음.
    if (unagreedRenew) return fail(422, '상대 합의 없는 금액 변경은 조건변경 제안(통보·회신)으로 해 주세요.');
    if (p.decision === 'renew' || p.decision === 'change') {
      // 필요 권한은 그 결정이 체결·제안하려는 고정 피로 다시 계산(Q1·C4)
      const fee = p.terms != null ? p.terms.fixedFeeKrw : ((c.terms && c.terms.fixedFeeKrw) || CONTRACT_FACTS.fixedFeeKrw);
      const need = requiredContractLevel(state, fee);
      if (AUTH[e.actor] < need) return fail(403, `${fee.toLocaleString('ko-KR')}원 조건으로 체결·제안하려면 ${AUTH_LABEL[need]} 결재가 필요해요.`);
    }
    if ((p.decision === 'renew' || p.decision === 'change') && !state.gapAnswers.perfFee && !filled(p.conditions)) {
      return fail(422, '성과 피 정산 조건이 미확인이에요. 승인 조건을 적거나 먼저 확인을 요청해 주세요.');
    }
    return ok;
  }
  const plan = state.plans[p.itemId];
  const f = plan.flags;
  const settled = ['confirmed', 'auto_confirmed'].includes(plan.status);
  // 재결재: 권한상향·승인 뒤 조건 변경(현재 조건 미승인)·확정 건 보류 동결일 때만
  const reopen = (['approved', 'conditional'].includes(plan.status) || settled) && (f.elevate || f.amended || (settled && f.heldFrozen));
  if (!['pending', 'hold'].includes(plan.status) && !reopen) return fail(409, `이 기안은 이미 '${plan.status}' 상태예요.`);
  if (reopen && settled && !['approve', 'hold'].includes(p.decision)) {
    return fail(409, '이미 확정된 건(철회 불가)이라 상위 추가 승인 또는 보류(집행 동결 유지)만 할 수 있어요.');
  }
  const heldLevel = plan.heldLevel == null ? -1 : plan.heldLevel;
  if (reopen && settled && f.heldFrozen && p.decision === 'approve') {
    // 보류로 동결한 확정 건은 마지막 승인 이후 보류들의 최고 권한 이상만 풀 수 있다(P2)
    if (AUTH[e.actor] < heldLevel) return fail(403, `보류한 결재권자(${AUTH_LABEL[heldLevel]}) 이상만 동결을 풀 수 있어요.`);
  }
  // 확정 여부와 무관: 마지막 승인 이후 보류가 있으면 승인·조건부·거절은 그 보류 최고 권한 이상만(C1)
  if (p.decision !== 'hold' && AUTH[e.actor] < heldLevel) return fail(403, `보류한 결재권자(${AUTH_LABEL[heldLevel]}) 이상만 결정할 수 있어요.`);
  if (p.decision === 'conditional' && !filled(p.conditions)) return fail(422, '조건부 승인에는 조건이 필요해요.');
  return ok;
}

function validateEvent(state, e) {
  if (!e || !TYPES.has(e.type)) return fail(422, `알 수 없는 사건 종류: ${e && e.type}`);
  if (!ROLES.includes(e.actor) && e.actor !== 'system') return fail(422, `알 수 없는 역할: ${e.actor}`);
  // AI 기록 사건은 서버만 만든다(외부 제출로 메모·해석을 위조할 수 없게).
  if (INTERNAL.has(e.type) !== (e.actor === 'system')) return fail(403, 'AI 기록 사건은 시스템만 기록할 수 있어요.');
  if (!isObj(e.payload)) return fail(422, '사건 내용(payload)이 비어 있거나 형식이 틀렸어요.');
  const p = e.payload;
  switch (e.type) {
    case 'decision.made':
      return validateDecision(state, e);
    case 'clock.advanced':
      if (!isDate(p.to)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
      if (p.to <= state.bizDate) return fail(422, '업무일은 앞으로만 진행해요.');
      if (p.to > HORIZON.end) return fail(422, `업무일은 ${HORIZON.end} 까지예요.`);
      return ok;
    case 'plan.corrected': {
      if (!has(state.plans, p.planId)) return fail(422, `없는 기안: ${p.planId}`);
      const notOwner = ownerOnly(e, 'marketing', '기안 정정은 상신 부서인');
      if (notOwner) return notOwner;
      if (Object.keys(p).some((k) => !CORRECTABLE.has(k))) return fail(422, '정정할 수 있는 값은 집행일·요청액뿐이에요(확정기한·통보 기한·고정 피는 원본 제약).');
      if (p.settlement_date === undefined && p.requested_budget_krw === undefined) return fail(422, '바꿀 값이 없어요.');
      if (p.settlement_date !== undefined && !isDate(p.settlement_date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
      if (p.settlement_date !== undefined && p.settlement_date < state.bizDate) return fail(422, PAST_DATE);
      if (p.requested_budget_krw !== undefined && !isAmount(p.requested_budget_krw)) return fail(422, amountMsg(p.requested_budget_krw));
      if (!termsChanged(state.plans[p.planId], p)) return fail(422, '바뀐 값이 없어요.');
      return ok;
    }
    case 'bundle.resubmitted': {
      // R15: 낮추려면 변경안을 새 묶음으로 — 상신 주체(마케팅팀)만, 금액이나 집행일을 바꾼 건만
      if (e.actor !== 'marketing') return fail(403, '재상신은 상신 부서(마케팅팀)만 할 수 있어요.');
      if (!Array.isArray(p.items) || p.items.length === 0) return fail(422, '재상신할 기안이 없어요.');
      const seen = new Set();
      for (const it of p.items) {
        if (!isObj(it)) return fail(422, '재상신 항목 형식이 틀렸어요.');
        if (!has(state.plans, it.planId)) return fail(422, `없는 기안: ${it.planId}`);
        if (seen.has(it.planId)) return fail(422, `${it.planId} 가 두 번 들어 있어요.`);
        seen.add(it.planId);
        const plan = state.plans[it.planId];
        if (!['pending', 'hold', 'rejected'].includes(plan.status)) return fail(409, `${it.planId} 는 '${plan.status}' 라 재상신할 수 없어요.`);
        if (it.requested_budget_krw !== undefined && !isAmount(it.requested_budget_krw)) return fail(422, amountMsg(it.requested_budget_krw));
        if (it.settlement_date !== undefined && !isDate(it.settlement_date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
        if (it.settlement_date !== undefined && it.settlement_date < state.bizDate) return fail(422, PAST_DATE);
        if (!termsChanged(plan, it)) return fail(422, `변경 없는 재상신은 할 수 없어요 — 금액이나 집행일을 바꾼 변경안만 새 묶음으로 올려요(${it.planId}).`);
      }
      return ok;
    }
    case 'finance.reforecast': {
      if (e.actor !== 'finance') return fail(403, '재전망은 재무팀만 입력할 수 있어요.');
      if (!Array.isArray(p.changes) || p.changes.length === 0) return fail(422, '바뀐 내용이 없어요.');
      if (p.changes.length > MAX_CHANGES) return fail(422, `재전망 한 번에 넣을 수 있는 변경은 ${MAX_CHANGES}개까지예요.`);
      let applied = state.overlays; // 같은 사건 안의 앞선 확정 결제조건 변경까지 반영한 현재 조건
      for (const c of p.changes) {
        if (!isObj(c)) return fail(422, '변경 항목 형식이 틀렸어요.');
        if (!optStr(c.label)) return fail(422, '설명은 글자로 적어 주세요.');
        // 확실성은 꼭 고른다 — 빠진 항목을 확정으로 반영하지 않게(R13·R14, GPT D01)
        if (!['confirmed', 'unconfirmed'].includes(c.certainty)) return fail(422, '확실성(확정/미확정)을 골라 주세요.');
        if (c.source !== undefined && !SOURCES.has(c.source)) return fail(422, `출처는 ${[...SOURCES].join(', ')} 중 하나예요.`);
        if (c.resolves != null) {
          // 이 확정 입력이 해소하는 미확정 시나리오 항목(sid '<seq>.<순번>') — 선택, 반영되는 확정 항목에만(C3·K1).
          // 사건 seq(숫자)는 받지 않는다 — 같은 사건의 다른 항목까지 닫지 않게.
          if (!Array.isArray(c.resolves) || !c.resolves.every((q) => typeof q === 'string' && SID.test(q))) return fail(422, '해소할 미확정 정보(resolves)는 시나리오 항목 번호(예: 3.0) 목록이에요.');
          if (c.certainty !== 'confirmed' || (c.kind === 'inflow' && c.source === 'group_support')) return fail(422, '해소할 미확정 정보는 반영되는 확정 항목에만 지정할 수 있어요.');
          const missing = c.resolves.filter((q) => !state.scenarioOverlays.some((o) => o.sid === q));
          if (missing.length) return fail(422, `열려 있는 미확정 시나리오가 아니에요: ${missing.join(', ')}`);
        }
        if (c.kind === 'ar_shift') {
          // 연기는 전망 기간 밖 날짜도 허용(기간 밖으로 밀리는 것이 맞는 불리 효과)
          if (!Array.isArray(c.arIds) || c.arIds.length === 0 || !c.arIds.every((id) => state.raw.ar.some((r) => r.ar_id === id))) return fail(422, '연기할 매출채권 ID 가 없거나 틀렸어요.');
          if (!isDate(c.toDate)) return fail(422, '새 만기일 형식은 YYYY-MM-DD 예요.');
        } else if (c.kind === 'terms_change') {
          if (!state.raw.channels.some((ch) => ch.channel_id === c.channelId)) return fail(422, `없는 채널: ${c.channelId}`);
          if (!isDays(c.fromDays) || !isDays(c.toDays)) return fail(422, '결제조건 일수는 1~730일 정수예요.');
          // 현재 그 일수인 채권이 없으면 아무것도 바뀌지 않는다 — 성공처럼 받지 않는다(Fable #17)
          const now = {};
          for (const r of state.raw.ar.filter((x) => x.channel_id === c.channelId)) {
            const d = termsDaysOf(r, applied);
            now[d] = (now[d] || 0) + 1;
          }
          if (!now[c.fromDays]) {
            const cur = Object.entries(now).map(([d, n]) => `${d}일 ${n}건`).join(', ') || '이 채널 채권 없음';
            return fail(422, `현재 ${c.fromDays}일 조건인 채권이 없어요(현재 ${cur}).`);
          }
          if (c.certainty === 'confirmed') applied = [...applied, c];
        } else if (c.kind === 'outflow' || c.kind === 'inflow') {
          if (!isDate(c.date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
          if (c.date < HORIZON.start || c.date > HORIZON.end) return fail(422, '전망 기간 7/1~9/30 안 날짜만 넣을 수 있어요.');
          if (!isAmount(c.amountKrw)) return fail(422, amountMsg(c.amountKrw));
        } else {
          return fail(422, `알 수 없는 변경: ${c.kind}`);
        }
      }
      // 반영되는 유출·유입(확정 전망 + 미확정 불리 시나리오) 누적 합 상한 — 일별 잔액이 안전 정수를 넘지 않게(Q4)
      // 합은 '반영 뒤' 기준: 이 사건의 확정 항목이 닫을 시나리오는 뺀다(C5, 재생과 같은 닫기 규칙)
      let scen = state.scenarioOverlays;
      const stored = [];
      for (const c of p.changes) {
        if (c.certainty === 'unconfirmed') {
          if (c.kind === 'outflow') scen = [...scen, c];
          continue;
        }
        if (c.kind === 'inflow' && c.source === 'group_support') continue; // R13 거부 — 반영·해소 없음
        if (c.kind === 'outflow' || c.kind === 'inflow') stored.push(c);
        scen = scen.filter((o) => !scenarioClosedBy(o, c));
      }
      if (flowSum(state.overlays) + flowSum(scen) + flowSum(stored) > MAX_FLOW_SUM) {
        return fail(422, '반영된 유출·유입 금액 누적 합이 10조원을 넘어요(계산 범위) — 입력 금액을 확인해 주세요.');
      }
      return ok;
    }
    case 'external.reply': {
      const isContract = p.target === CONTRACT_ID;
      if (!isContract && !has(state.plans, p.target)) return fail(422, `없는 대상: ${p.target}`);
      const notOwner = ownerOnly(e, isContract ? 'contract_mgr' : 'marketing', isContract ? '계약 상대(에이전시) 회신 반영은' : '기안 상대 회신 반영은');
      if (notOwner) return notOwner;
      if (isContract && state.contract.status !== 'negotiating') {
        return fail(409, '조건변경 통보가 기한 안에 도달한 뒤(협상중)에만 에이전시 회신을 반영할 수 있어요. 먼저 통보 도달을 확인해 주세요.');
      }
      if (!isContract && state.plans[p.target].status !== 'conditional') {
        return fail(422, `${p.target} 는 조건부 승인 건이 아니라(현재 '${state.plans[p.target].status}') 상대 회신을 반영할 곳이 없어요.`);
      }
      if (!['accept', 'reject', 'counter', 'no_reply'].includes(p.reply)) return fail(422, `알 수 없는 회신: ${p.reply}`);
      if (p.reply === 'counter' && isContract && !(isObj(p.terms) && isAmount(p.terms.fixedFeeKrw))) {
        return fail(422, isObj(p.terms) && p.terms.fixedFeeKrw !== undefined ? amountMsg(p.terms.fixedFeeKrw) : '역제안 고정 피가 필요해요.');
      }
      return ok;
    }
    case 'performance.corrected':
      if (!state.raw.campaigns.some((c) => c.campaign_id === p.campaignId)) return fail(422, `없는 캠페인: ${p.campaignId}`);
      if (!Number.isSafeInteger(p.extraCostKrw) || Math.abs(p.extraCostKrw) > MAX_KRW) return fail(422, '추가 비용은 정수(원, ±1조원 이내)예요.');
      return ok;
    case 'cost.changed': {
      if (!state.raw.campaigns.some((c) => c.country === p.country)) return fail(422, `없는 국가: ${p.country}`);
      if (typeof p.shippingPctDelta !== 'number' || !Number.isFinite(p.shippingPctDelta) || Math.abs(p.shippingPctDelta) > 300) return fail(422, '배송비 변화율(%)이 필요해요.');
      // 누적 변화율이 -100% 아래면 배송비가 음수(수익)가 된다 — 받지 않는다(GPT D09)
      const sum = state.perfAdjustments.filter((a) => a.country === p.country).reduce((s, a) => s + (a.shippingPctDelta || 0), 0);
      if (sum + p.shippingPctDelta < -100) return fail(422, `${p.country} 배송비 누적 변화율이 ${sum + p.shippingPctDelta}% 가 돼 음수 배송비가 생겨요(누적 -100% 까지).`);
      return ok;
    }
    case 'policy.changed':
      if (!has(DEFAULT_POLICY, p.key)) return fail(422, `알 수 없는 정책: ${p.key}`);
      if (!isAmount(p.value)) return fail(422, `정책 값: ${amountMsg(p.value)}`);
      if (p.resolved && e.actor !== 'group_ceo') return fail(403, '승인 한도 변경 결의는 그룹 CEO/이사회만 할 수 있어요.');
      return ok;
    case 'assumption.changed':
      if (!has(ALTERNATIVES, p.key)) return fail(422, `알 수 없는 가정: ${p.key}`);
      if (!ALTERNATIVES[p.key].includes(p.value)) return fail(422, `허용되지 않은 값: ${p.value}`);
      // '확인'은 그 가정 담당만, 확인 전 가정(시나리오)은 누구나
      if (p.confirmed && e.actor !== ASSUMPTION_INFO[p.key].owner) {
        return fail(403, `가정 확인(${ASSUMPTION_INFO[p.key].label})은 ${ROLE_LABEL[ASSUMPTION_INFO[p.key].owner]}만 할 수 있어요 — 확인 전이면 가정으로 입력해 주세요.`);
      }
      return ok;
    case 'gap.answered': {
      if (!GAP_IDS.has(p.gapId)) return fail(422, `알 수 없는 공백: ${p.gapId}`);
      const gap = GAPS.find((g) => g.id === p.gapId);
      const notOwner = ownerOnly(e, gap.owner, `이 정보 공백(${gap.title}) 회신은`);
      if (notOwner) return notOwner;
      if (!filled(p.answer)) return fail(422, '회신 내용이 필요해요.');
      if (p.answer.length > 300 || /[\r\n]/.test(p.answer)) return fail(422, '회신 내용은 300자 안의 한 줄로 적어 주세요.');
      if ((p.gapId === 'overdue' || p.gapId === 'feeSchedule') && !ALTERNATIVES[p.gapId].includes(p.value)) {
        return fail(422, `계산에 쓰이는 회신이라 값을 골라야 해요(${ALTERNATIVES[p.gapId].join(', ')}).`);
      }
      return ok;
    }
    case 'opinion.added':
      if (p.itemId !== CONTRACT_ID && !has(state.plans, p.itemId)) return fail(422, `없는 대상: ${p.itemId}`);
      if (!filled(p.text)) return fail(422, '의견 내용이 필요해요.');
      return ok;
    case 'task.updated': {
      const task = state.tasks.find((t) => t.id === p.taskId);
      if (!task) return fail(422, `없는 작업: ${p.taskId}`);
      if (['done', 'cancelled'].includes(task.status)) return fail(409, '이미 끝난 작업이에요.');
      const notOwner = ownerOnly(e, task.owner, '이 작업은');
      if (notOwner) return notOwner;
      // 통보 작업은 발송·도달·취소로만(도달 증빙 없이 '완료'로 닫지 않게), 그 밖 작업은 완료·취소
      const actions = task.kind.startsWith('notice_') ? ['sent', 'delivered', 'cancel'] : ['done', 'cancel'];
      if (!actions.includes(p.action)) return fail(422, `이 작업에는 '${p.action}' 처리를 할 수 없어요(가능: ${actions.join(', ')}).`);
      if (!optStr(p.evidence)) return fail(422, '증빙은 글자로 적어 주세요.');
      if (p.action === 'delivered' && !filled(p.evidence)) return fail(422, '도달 증빙(모의)을 적어 주세요.');
      return ok;
    }
    case 'ai.memo':
      if (!has(state.judgments, p.itemId)) return fail(422, `없는 대상: ${p.itemId}`);
      if (p.judgmentVersion !== state.judgments[p.itemId].version) return fail(409, '판정이 바뀌었어요.');
      if (!filled(p.text)) return fail(422, '메모 내용이 없어요.');
      if (!['ai', 'template'].includes(p.mode) || typeof p.valid !== 'boolean') return fail(422, '메모 형식이 틀렸어요.');
      if (p.aiRejected != null && !(isObj(p.aiRejected) && Array.isArray(p.aiRejected.unknown))) return fail(422, '메모 형식이 틀렸어요.');
      return ok;
    case 'ai.parse':
      return ok;
    default:
      return fail(422, `처리하지 않는 사건: ${e.type}`);
  }
}

module.exports = { validateEvent, GAP_IDS };
