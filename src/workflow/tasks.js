// 후속 작업·정보 공백·경고 — 상태에서 파생(결정적 id → 재생해도 중복 생성 없음). 설계 §9.1·§9.3.
const dates = require('../data/dates');
const { ASSUMPTION_INFO } = require('../engine/policy');
const { CONTRACT_ID, CONTRACT_FACTS } = require('./contract');

const GAPS = [
  { id: 'feeSchedule', title: '전속계약 고정 피 지급 방식·일정', owner: 'contract_mgr', blocks: '계약 결정의 현금 영향, 9월 집행 기안 승인권자', fallback: '[가정] 월할 후지급, 갱신 시 R14' },
  { id: 'perfFee', title: '성과 피 정산 조건', owner: 'contract_mgr', blocks: '계약 총비용·갱신 판단', fallback: '갱신·조건변경 승인 시 승인 조건 입력 필수' },
  { id: 'contractText', title: '계약 원문(결렬 시 효력·해지 조항)', owner: 'contract_mgr', blocks: '조건변경 결렬 후 계약 상태', fallback: '계약효력 미확인으로 유지' },
  { id: 'noticeEvidence', title: '통보 도달 증빙', owner: 'contract_mgr', blocks: '해지·조건변경 효력', fallback: '도달 처리 시 증빙 텍스트 필수' },
  { id: 'bundleId', title: '기안 묶음 식별자', owner: 'marketing', blocks: '기안 총액 1억원 기준(R2)', fallback: '회의록 근거로 25건 한 묶음(R15)' },
  { id: 'scheduleMismatch', title: '집행일이 확정기한보다 빠른 12건의 실제 일정', owner: 'marketing', blocks: '집행 시점·운영 기한', fallback: '운영 기한 = 집행일, 일정 확인 요청' },
  { id: 'overdue', title: '기준일 전 만기 연체 채권·채무 처리', owner: 'finance', blocks: '하회 구간', fallback: '[가정] 재예정일 없으면 제외, 대안 2안(R14)' },
  { id: 'costAssumptions', title: '비용 가정(원가 단위·수수료 기준·환불 시 회수·반품 물류)', owner: 'finance', blocks: '실질 공헌이익·순위', fallback: '[가정] 주문당 1개·GMV 기준·회수 없음·반품 1회' },
  { id: 'lcTerms', title: 'LC-0001 결제조건(마스터 45일 vs 통보 90일)', owner: 'finance', blocks: '현금 전망·공식 전망 대조', fallback: '매출채권은 이미 90일 반영 → 그대로' },
];

function deriveGaps(state) {
  return GAPS.map((g) => ({ ...g, status: state.gapAnswers[g.id] ? 'answered' : 'open', answer: state.gapAnswers[g.id] || null }));
}

function statusOf(state, t) {
  const log = state.taskLog[t.id] || [];
  const last = log[log.length - 1];
  if (last && (last.action === 'done' || last.action === 'delivered')) return 'done';
  if (last && last.action === 'cancel') return 'cancelled';
  if (t.due && state.bizDate > t.due) return 'overdue';
  if (last && last.action === 'sent') return 'in_progress';
  return 'open';
}

function deriveTasks(state) {
  const out = [];
  const add = (t) => out.push({ ...t, log: state.taskLog[t.id] || [] });

  for (const [id, p] of Object.entries(state.plans)) {
    const masilApproved = p.approvals.some((a) => a.role === 'masil_ceo' && a.decision !== 'reject' && a.decision !== 'hold');
    if (masilApproved && ['approved', 'confirmed', 'conditional'].includes(p.status)) {
      add({ id: `group_report:${id}`, kind: 'group_report', title: `${id} Masil 대표 승인 그룹 보고`, owner: 'masil_ceo', itemId: id, due: p.contract_deadline });
    }
    if (p.status === 'conditional') {
      add({ id: `agreement_request:${id}`, kind: 'agreement_request', title: `${id} 상대 합의 요청(조건: ${p.conditions})`, owner: 'marketing', itemId: id, due: dates.addDays(p.contract_deadline, -1) });
    }
    if (p.status === 'rejected') {
      add({ id: `reallocation:${id}`, kind: 'reallocation', title: `${id} 거절 — 예산 재배분 검토`, owner: 'marketing', itemId: id, due: null });
    }
    if (p.status === 'hold') {
      add({ id: `info_request:${id}`, kind: 'info_request', title: `${id} 보류 — 정보 확인 요청(기한 내 미해결 시 자동확정)`, owner: 'marketing', itemId: id, due: dates.addDays(p.contract_deadline, -1) });
    }
    if (p.settlement_date < p.contract_deadline && !['rejected'].includes(p.status)) {
      add({ id: `schedule_check:${id}`, kind: 'schedule_check', title: `${id} 집행일(${p.settlement_date})이 확정기한(${p.contract_deadline})보다 빠름 — 일정 확인`, owner: 'marketing', itemId: id, due: p.settlement_date });
    }
    if (p.flags.violation) {
      add({ id: `violation_finance:${id}`, kind: 'violation_finance', title: `${id} 하회 구간 무승인 자동확정 — 지급 일정 검토`, owner: 'finance', itemId: id, due: p.settlement_date });
      add({ id: `violation_report:${id}`, kind: 'violation_report', title: `${id} 통제위반 그룹 보고`, owner: 'group_ceo', itemId: id, due: null });
    }
    if (p.flags.elevate) {
      add({ id: `elevation:${id}`, kind: 'elevation', title: `${id} 권한 상향 — 상위 결재 필요(집행 동결)`, owner: 'group_ceo', itemId: id, due: p.settlement_date });
    }
  }

  const c = state.contract;
  if (c.notice && c.notice.kind === 'terminate') {
    add({ id: `notice_terminate:${CONTRACT_ID}`, kind: 'notice_terminate', title: '전속계약 해지 통보서 발송·도달 확인', owner: 'contract_mgr', itemId: CONTRACT_ID, due: CONTRACT_FACTS.noticeDeadline });
  }
  if (c.notice && c.notice.kind === 'change') {
    add({ id: `notice_change:${CONTRACT_ID}`, kind: 'notice_change', title: '전속계약 조건변경 제안서 발송·도달 확인', owner: 'contract_mgr', itemId: CONTRACT_ID, due: CONTRACT_FACTS.noticeDeadline });
  }
  if (['renewed', 'auto_renewed', 'changed_agreed'].includes(c.status)) {
    add({ id: `fee_schedule:${CONTRACT_ID}`, kind: 'fee_schedule', title: '고정 피 지급 일정 확인 → 재무 전망 반영', owner: 'contract_mgr', itemId: CONTRACT_ID, due: '2026-08-31' });
  }
  if (c.status === 'auto_renewed') {
    add({ id: `unauthorized_report:${CONTRACT_ID}`, kind: 'unauthorized_report', title: '전속계약 미통보 자동갱신(권한 미경유) 그룹 보고', owner: 'group_ceo', itemId: CONTRACT_ID, due: null });
  }
  if (c.status === 'effect_unknown') {
    add({ id: `contract_review:${CONTRACT_ID}`, kind: 'contract_review', title: '계약 원문 확인 — 결렬 후 효력, CEO 재상신', owner: 'contract_mgr', itemId: CONTRACT_ID, due: null });
  }
  if (c.status !== 'received') {
    for (const [id, p] of Object.entries(state.plans)) {
      if (state.campaignInfluencer[p.campaign_id] === CONTRACT_FACTS.influencerId && ['pending', 'hold'].includes(p.status)) {
        add({ id: `inf_review:${id}`, kind: 'inf_review', title: `${id} 전속계약 상태 변경(${c.status}) 반영 재검토`, owner: 'marketing', itemId: id, due: p.contract_deadline });
      }
    }
  }

  // 가정에 따라 승인권자가 갈리는 건 → 가정별 확인 요청(R14, 필수 확장)
  const byKey = {};
  for (const [id, j] of Object.entries(state.judgments)) for (const k of j.dependsOn || []) (byKey[k] = byKey[k] || []).push(id);
  for (const [k, items] of Object.entries(byKey)) {
    add({ id: `assumption_check:${k}`, kind: 'assumption_check', title: `가정 확인: ${ASSUMPTION_INFO[k].label} — 확인 전까지 ${items.join('·')} 높은 권한 상신`, owner: ASSUMPTION_INFO[k].owner, itemId: null, items: items.sort(), due: null });
  }

  for (const r of state.overlays.filter((o) => o.source === 'finance')) {
    add({ id: `reforecast_report:${r.seq}`, kind: 'reforecast_report', title: `재전망 반영(${r.label}) — 영향 판정 재검토·재무 보고 갱신`, owner: 'finance', itemId: null, due: null });
  }

  return out
    .filter((t, i) => out.findIndex((x) => x.id === t.id) === i)
    .map((t) => ({ ...t, status: statusOf(state, t) }));
}

function deriveWarnings(state) {
  const w = [];
  for (const [id, p] of Object.entries(state.plans)) {
    if (p.status === 'conditional' && state.bizDate >= dates.addDays(p.contract_deadline, -2) && state.bizDate <= p.contract_deadline) {
      w.push({ kind: 'conditional_deadline', itemId: id, text: `${id} 조건부 승인 — ${p.contract_deadline} 까지 상대 합의가 없으면 원안대로 자동확정` });
    }
    if (['pending', 'hold'].includes(p.status) && state.bizDate >= dates.addDays(p.contract_deadline, -3) && state.bizDate <= p.contract_deadline) {
      w.push({ kind: 'deadline', itemId: id, text: `${id} 확정기한 ${p.contract_deadline} — 미결정 시 권한 미경유 자동확정` });
    }
    if (p.flags.blocked) w.push({ kind: 'blocked', itemId: id, text: `${id} 집행일 ${p.settlement_date} 까지 승인 없음 — 집행차단` });
    if (p.flags.violation) w.push({ kind: 'violation', itemId: id, text: `${id} 하회 구간 무승인 자동확정 — 통제위반` });
    if (p.flags.elevate) w.push({ kind: 'elevate', itemId: id, text: `${id} 권한 상향 필요 — 집행 동결` });
  }
  const c = state.contract;
  if (['received', 'pending', 'notice_pending'].includes(c.status) && state.bizDate <= CONTRACT_FACTS.noticeDeadline) {
    w.push({ kind: 'contract_deadline', itemId: CONTRACT_ID, text: `전속계약 통보 기한 ${CONTRACT_FACTS.noticeDeadline} — 도달한 통보가 없으면 연 28억원 동일 조건 자동 갱신(체결로 간주)` });
  }
  if (c.status === 'auto_renewed') w.push({ kind: 'unauthorized', itemId: CONTRACT_ID, text: '전속계약 미통보 자동갱신 — CEO/이사회 권한을 거치지 않은 체결' });
  if (c.status === 'effect_unknown') w.push({ kind: 'effect_unknown', itemId: CONTRACT_ID, text: '전속계약 효력 미확인 — 계약 원문 확인과 CEO 재상신 필요' });
  return w;
}

module.exports = { deriveTasks, deriveGaps, deriveWarnings, GAPS };
