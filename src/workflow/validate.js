// 사건 검증 — 스키마·대상 존재·권한(R12)·판정 버전. 통과하지 못한 사건은 기록하지 않는다.
const dates = require('../data/dates');
const { AUTH, AUTH_LABEL, ROLES, ALTERNATIVES, DEFAULT_POLICY, HORIZON } = require('../engine/policy');
const { CONTRACT_ID } = require('./contract');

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
const isPosInt = (v) => Number.isInteger(v) && v > 0;
const isDate = (v) => dates.isIsoDate(v) && v >= '2026-01-01' && v <= '2027-12-31';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const optStr = (v) => v === undefined || v === null || typeof v === 'string';
const filled = (v) => typeof v === 'string' && v.trim() !== '';
const INTERNAL = new Set(['ai.memo', 'ai.parse']);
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
  if (AUTH[e.actor] < j.effective.level) return fail(403, `이 건은 더 높은 승인권자가 결재해야 해요.`);
  if (isContract) {
    const c = state.contract;
    if (!['received', 'pending', 'effect_unknown'].includes(c.status)) return fail(409, `계약이 이미 '${c.status}' 상태예요.`);
    if (p.decision === 'change' && !(isObj(p.terms) && isPosInt(p.terms.fixedFeeKrw))) return fail(422, '조건변경에는 제안 고정 피(원)가 필요해요.');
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
  if (reopen && settled && f.heldFrozen && p.decision === 'approve') {
    // 보류로 동결한 확정 건은 그 보류권자 이상만 풀 수 있다
    const hold = [...plan.approvals].reverse().find((a) => a.decision === 'hold');
    if (hold && AUTH[e.actor] < hold.level) return fail(403, `보류한 결재권자(${AUTH_LABEL[hold.level]}) 이상만 동결을 풀 수 있어요.`);
  }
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
      if (p.settlement_date === undefined && p.requested_budget_krw === undefined) return fail(422, '바꿀 값이 없어요.');
      if (p.settlement_date !== undefined && !isDate(p.settlement_date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
      if (p.requested_budget_krw !== undefined && !isPosInt(p.requested_budget_krw)) return fail(422, '금액은 양의 정수(원)예요.');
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
        if (it.requested_budget_krw !== undefined && !isPosInt(it.requested_budget_krw)) return fail(422, '금액은 양의 정수(원)예요.');
        if (it.settlement_date !== undefined && !isDate(it.settlement_date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
        if (!termsChanged(plan, it)) return fail(422, `변경 없는 재상신은 할 수 없어요 — 금액이나 집행일을 바꾼 변경안만 새 묶음으로 올려요(${it.planId}).`);
      }
      return ok;
    }
    case 'finance.reforecast': {
      if (!Array.isArray(p.changes) || p.changes.length === 0) return fail(422, '바뀐 내용이 없어요.');
      for (const c of p.changes) {
        if (!isObj(c)) return fail(422, '변경 항목 형식이 틀렸어요.');
        if (!optStr(c.label)) return fail(422, '설명은 글자로 적어 주세요.');
        if (c.certainty !== undefined && !['confirmed', 'unconfirmed'].includes(c.certainty)) return fail(422, '확실성은 confirmed 또는 unconfirmed 예요.');
        if (c.kind === 'ar_shift') {
          if (!Array.isArray(c.arIds) || c.arIds.length === 0 || !c.arIds.every((id) => state.raw.ar.some((r) => r.ar_id === id))) return fail(422, '연기할 매출채권 ID 가 없거나 틀렸어요.');
          if (!isDate(c.toDate)) return fail(422, '새 만기일 형식은 YYYY-MM-DD 예요.');
        } else if (c.kind === 'terms_change') {
          if (!state.raw.channels.some((ch) => ch.channel_id === c.channelId)) return fail(422, `없는 채널: ${c.channelId}`);
          if (!isPosInt(c.fromDays) || !isPosInt(c.toDays)) return fail(422, '결제조건 일수는 양의 정수예요.');
        } else if (c.kind === 'outflow' || c.kind === 'inflow') {
          if (!isDate(c.date)) return fail(422, '날짜 형식은 YYYY-MM-DD 예요.');
          if (!isPosInt(c.amountKrw)) return fail(422, '금액은 양의 정수(원)예요.');
        } else {
          return fail(422, `알 수 없는 변경: ${c.kind}`);
        }
      }
      return ok;
    }
    case 'external.reply':
      if (p.target !== CONTRACT_ID && !has(state.plans, p.target)) return fail(422, `없는 대상: ${p.target}`);
      if (p.target === CONTRACT_ID && state.contract.status !== 'negotiating') {
        return fail(409, '조건변경 통보가 기한 안에 도달한 뒤(협상중)에만 에이전시 회신을 반영할 수 있어요. 먼저 통보 도달을 확인해 주세요.');
      }
      if (!['accept', 'reject', 'counter', 'no_reply'].includes(p.reply)) return fail(422, `알 수 없는 회신: ${p.reply}`);
      if (p.reply === 'counter' && p.target === CONTRACT_ID && !(isObj(p.terms) && isPosInt(p.terms.fixedFeeKrw))) return fail(422, '역제안 고정 피가 필요해요.');
      return ok;
    case 'performance.corrected':
      if (!state.raw.campaigns.some((c) => c.campaign_id === p.campaignId)) return fail(422, `없는 캠페인: ${p.campaignId}`);
      if (!Number.isInteger(p.extraCostKrw)) return fail(422, '추가 비용은 정수(원)예요.');
      return ok;
    case 'cost.changed':
      if (!state.raw.campaigns.some((c) => c.country === p.country)) return fail(422, `없는 국가: ${p.country}`);
      if (typeof p.shippingPctDelta !== 'number' || Math.abs(p.shippingPctDelta) > 300) return fail(422, '배송비 변화율(%)이 필요해요.');
      return ok;
    case 'policy.changed':
      if (!has(DEFAULT_POLICY, p.key)) return fail(422, `알 수 없는 정책: ${p.key}`);
      if (!isPosInt(p.value)) return fail(422, '정책 값은 양의 정수(원)예요.');
      if (p.resolved && e.actor !== 'group_ceo') return fail(403, '승인 한도 변경 결의는 그룹 CEO/이사회만 할 수 있어요.');
      return ok;
    case 'assumption.changed':
      if (!has(ALTERNATIVES, p.key)) return fail(422, `알 수 없는 가정: ${p.key}`);
      if (!ALTERNATIVES[p.key].includes(p.value)) return fail(422, `허용되지 않은 값: ${p.value}`);
      return ok;
    case 'gap.answered':
      if (!GAP_IDS.has(p.gapId)) return fail(422, `알 수 없는 공백: ${p.gapId}`);
      if (!filled(p.answer)) return fail(422, '회신 내용이 필요해요.');
      if ((p.gapId === 'overdue' || p.gapId === 'feeSchedule') && !ALTERNATIVES[p.gapId].includes(p.value)) {
        return fail(422, `계산에 쓰이는 회신이라 값을 골라야 해요(${ALTERNATIVES[p.gapId].join(', ')}).`);
      }
      return ok;
    case 'opinion.added':
      if (p.itemId !== CONTRACT_ID && !has(state.plans, p.itemId)) return fail(422, `없는 대상: ${p.itemId}`);
      if (!filled(p.text)) return fail(422, '의견 내용이 필요해요.');
      return ok;
    case 'task.updated':
      {
        const task = state.tasks.find((t) => t.id === p.taskId);
        if (!task) return fail(422, `없는 작업: ${p.taskId}`);
        if (['done', 'cancelled'].includes(task.status)) return fail(409, '이미 끝난 작업이에요.');
      }
      if (!['sent', 'delivered', 'done', 'cancel'].includes(p.action)) return fail(422, `알 수 없는 처리: ${p.action}`);
      if (!optStr(p.evidence)) return fail(422, '증빙은 글자로 적어 주세요.');
      if (p.action === 'delivered' && !filled(p.evidence)) return fail(422, '도달 증빙(모의)을 적어 주세요.');
      return ok;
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
