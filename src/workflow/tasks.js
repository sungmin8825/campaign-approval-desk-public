// 후속 작업·정보 공백·경고 — 상태에서 파생(결정적 id → 재생해도 중복 생성 없음). 설계 §9.1·§9.3.
const dates = require('../data/dates');
const { ASSUMPTION_INFO, AUTH_LABEL, HORIZON } = require('../engine/policy');
const { inWindow } = require('../engine/windows');
const { CONTRACT_ID, CONTRACT_FACTS, nextFeeDate } = require('./contract');

const LEVEL_ROLE = ['marketing', 'masil_ceo', 'group_ceo'];
const beyondHorizon = (p) => dates.nextBusinessDay(p.settlement_date) > HORIZON.end;
const SETTLED = new Set(['confirmed', 'auto_confirmed']);
// 상향·변경 재승인 기한: 미확정 건은 min(확정기한, 집행일)(기한을 넘기면 자동확정), 확정 건은 집행일(P5)
const reDue = (p) => (SETTLED.has(p.status) || p.settlement_date < p.contract_deadline ? p.settlement_date : p.contract_deadline);
// 결정 대기: 결재대기·보류, 또는 상향·변경으로 재결재가 필요한 미확정 건(P5)
const awaiting = (p) => ['pending', 'hold'].includes(p.status) || (['approved', 'conditional'].includes(p.status) && Boolean(p.flags.elevate || p.flags.amended));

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
  // since: 그 뒤에 들어온 사실로 다시 열린 작업 — 그 전 처리 기록은 상태에 세지 않는다
  const log = (state.taskLog[t.id] || []).filter((l) => !t.since || l.seq > t.since);
  const last = log[log.length - 1];
  if (last && (last.action === 'done' || last.action === 'delivered')) return 'done';
  if (last && last.action === 'cancel') return 'cancelled';
  if (t.superseded) return 'cancelled'; // 새 결정으로 대체된 통보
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
      add({ id: `elevation:${id}`, kind: 'elevation', title: `${id} 권한 상향 — 상위 결재 필요(집행 동결)`, owner: 'group_ceo', itemId: id, due: reDue(p) });
    }
    if (p.flags.amended) {
      // 보류권자가 더 높으면 그 이상만 결정할 수 있다(validate 와 같은 기준) — 담당·제목도 그 기준
      const need = Math.max(state.judgments[id].effective.level, p.heldLevel == null ? -1 : p.heldLevel);
      add({ id: `reapproval:${id}`, kind: 'reapproval', title: `${id} 승인·확정 뒤 금액·집행일 변경 — ${AUTH_LABEL[need]} 재승인 필요(집행 동결)`, owner: LEVEL_ROLE[need], itemId: id, due: reDue(p) });
    }
    if (p.status !== 'rejected' && beyondHorizon(p)) {
      add({ id: `forecast_extend:${id}`, kind: 'forecast_extend', title: `전망 기간 연장 — ${id} 집행일 ${p.settlement_date} 하회 여부 확인(전망 ~9/30)`, owner: 'finance', itemId: id, due: p.contract_deadline });
    }
  }

  const c = state.contract;
  for (const n of c.notices || []) {
    const what = n.kind === 'terminate' ? '해지 통보서' : `조건변경 제안서(연 ${Math.round(n.proposed.fixedFeeKrw / 1e8 * 10) / 10}억원)`;
    add({ id: n.taskId, kind: `notice_${n.kind}`, title: `전속계약 ${what} ${n.no}차 발송·도달 확인`, owner: 'contract_mgr', itemId: CONTRACT_ID, due: CONTRACT_FACTS.noticeDeadline, superseded: !c.notice || c.notice.no !== n.no });
  }
  if (['renewed', 'auto_renewed', 'changed_agreed'].includes(c.status)) {
    add({ id: `fee_schedule:${CONTRACT_ID}`, kind: 'fee_schedule', title: '고정 피 지급 일정 확인 → 재무 전망 반영', owner: 'contract_mgr', itemId: CONTRACT_ID, due: '2026-08-31' });
  }
  if (c.flags.elevate) {
    // 체결 뒤 필요 권한 상승 — 필요 권한의 추인, 기한은 다음 고정 피 유출일(Q2)
    const need = state.judgments[CONTRACT_ID].effective.level;
    add({ id: `elevation:${CONTRACT_ID}`, kind: 'elevation', title: `전속계약 체결 뒤 권한 상향 — ${AUTH_LABEL[need]} 추인(갱신 승인) 필요, 고정 피 지급 전`, owner: LEVEL_ROLE[need], itemId: CONTRACT_ID, due: nextFeeDate(c, state.assumptions, state.bizDate) });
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
  // 미확정 시나리오가 남아 있으면 지금 영향이 없어도 확인 작업은 늘 둔다 — 완료(해당 없음)로 닫을 길(C6)
  if ((state.scenarioOverlays || []).length && !byKey.unconfirmedAdverse) byKey.unconfirmedAdverse = [];
  for (const [k, items] of Object.entries(byKey)) {
    // 미확정 불리 정보는 확정 입력 또는 완료(해당 없음)로 닫힌다 — 완료 뒤 새 시나리오가 들어오면 다시 연다(Q3)
    const ua = k === 'unconfirmedAdverse';
    const since = ua ? Math.max(0, ...state.scenarioOverlays.map((o) => o.seq || 0)) : 0;
    const scope = items.length ? `확인 전까지 ${items.join('·')} 높은 권한 상신` : '현재 승인권자 영향 없음';
    add({ id: `assumption_check:${k}`, kind: 'assumption_check', title: `가정 확인: ${ASSUMPTION_INFO[k].label} — ${scope}${ua ? ' — 확정 입력 또는 완료(해당 없음)로 해소' : ''}`, owner: ASSUMPTION_INFO[k].owner, itemId: null, items: items.sort(), due: null, ...(since ? { since } : {}) });
  }

  // 확정 반영된 재전망 항목은 출처(재무·영업 회수 등)와 무관하게 재무팀 재검토(설계 §9.1)
  for (const r of state.overlays.filter((o) => o.seq != null)) {
    add({ id: `reforecast_report:${r.seq}`, kind: 'reforecast_report', title: `재전망 반영(${r.label}) — 영향 판정 재검토·재무 보고 갱신`, owner: 'finance', itemId: null, due: null });
  }

  return out
    .filter((t, i) => out.findIndex((x) => x.id === t.id) === i)
    .map((t) => ({ ...t, status: statusOf(state, t) }));
}

// 이 건 유출일을 덮는 하회 구간: 기본 구간, 없으면 R14 로 그룹 CEO 가 된 대안 구간
function r6Window(state, id, p) {
  const outflow = dates.nextBusinessDay(p.settlement_date);
  const base = inWindow(state.route.windows, outflow);
  if (base) return base;
  const j = state.judgments[id];
  if (j.effective.level !== 2) return null;
  for (const a of j.alternatives) {
    if (a.level !== 2) continue;
    const alt = state.route.alternatives.find((x) => x.key === a.key && x.value === a.value);
    const w = alt && inWindow(alt.windows, outflow);
    if (w) return w;
  }
  return null;
}

function deriveWarnings(state) {
  const w = [];
  for (const [id, p] of Object.entries(state.plans)) {
    if (p.status === 'conditional' && state.bizDate >= dates.addDays(p.contract_deadline, -2) && state.bizDate <= p.contract_deadline) {
      w.push({ kind: 'conditional_deadline', itemId: id, text: `${id} 조건부 승인 — ${p.contract_deadline} 까지 상대 합의가 없으면 원안대로 자동확정` });
    }
    if (awaiting(p) && state.bizDate >= dates.addDays(p.contract_deadline, -3) && state.bizDate <= p.contract_deadline) {
      const what = ['pending', 'hold'].includes(p.status) ? '미결정 시' : '필요 권한 재결재 없으면';
      w.push({ kind: 'deadline', itemId: id, text: `${id} 확정기한 ${p.contract_deadline} — ${what} 권한 미경유 자동확정` });
    }
    // R6: 확정기한이 하회 구간보다 먼저 오면 기한 전 그룹 CEO 결재가 끝나야 한다
    const r6 = awaiting(p) && state.bizDate <= p.contract_deadline ? r6Window(state, id, p) : null;
    if (r6 && p.contract_deadline < r6.start) {
      w.push({ kind: 'r6_deadline', itemId: id, text: `${id} 집행일 ${p.settlement_date} 이 하회 구간 ${r6.start}~${r6.end} 안 — 확정기한 ${p.contract_deadline} 이 구간보다 먼저 와서 기한 전 그룹 CEO 결재 필수(R6)` });
    }
    if (p.status !== 'rejected' && beyondHorizon(p)) {
      w.push({ kind: 'cash_unknown', itemId: id, text: `${id} 집행일 ${p.settlement_date} 이 전망 기간(~9/30) 밖 — 하회 여부 미확인, 확인 전 그룹 CEO 상신` });
    }
    if (p.flags.blocked) w.push({ kind: 'blocked', itemId: id, text: `${id} 집행일 ${p.settlement_date} 까지 승인 없음 — 집행차단` });
    if (p.flags.violation) w.push({ kind: 'violation', itemId: id, text: `${id} 하회 구간 무승인 자동확정 — 통제위반` });
    if (p.flags.elevate) w.push({ kind: 'elevate', itemId: id, text: `${id} 권한 상향 필요 — 집행 동결` });
    if (p.flags.amended) {
      // 집행 뒤 변경은 차단 대신 사후 재승인·차액 보고(P7)
      w.push({ kind: 'amended', itemId: id, text: p.flags.postExecution ? `${id} 집행 뒤 조건 변경 — 사후 재승인·차액 보고` : `${id} 승인·확정 뒤 금액·집행일 변경 — 현재 조건 재승인 필요(집행 동결)` });
    }
    if (p.flags.amendedUnapproved) w.push({ kind: 'amended_unapproved', itemId: id, text: `${id} 변경안 미승인 상태로 자동확정 — 권한 미경유(확정 조건 = 변경안)` });
  }
  const c = state.contract;
  if (['received', 'pending', 'notice_pending'].includes(c.status) && state.bizDate <= CONTRACT_FACTS.noticeDeadline) {
    w.push({ kind: 'contract_deadline', itemId: CONTRACT_ID, text: `전속계약 통보 기한 ${CONTRACT_FACTS.noticeDeadline} — 도달한 통보가 없으면 연 28억원 동일 조건 자동 갱신(체결로 간주)` });
  }
  if (c.flags.elevate) {
    const need = state.judgments[CONTRACT_ID].effective.level;
    w.push({ kind: 'contract_elevate', itemId: CONTRACT_ID, text: `전속계약 체결 뒤 사실이 바뀌어 필요한 승인권자가 ${AUTH_LABEL[need]}(체결 결재 ${AUTH_LABEL[c.concludedLevel]}) — 고정 피 지급 전 상위 결재·그룹 보고` });
  }
  if (c.status === 'auto_renewed') w.push({ kind: 'unauthorized', itemId: CONTRACT_ID, text: '전속계약 미통보 자동갱신 — CEO/이사회 권한을 거치지 않은 체결' });
  if (c.status === 'effect_unknown') w.push({ kind: 'effect_unknown', itemId: CONTRACT_ID, text: '전속계약 효력 미확인 — 계약 원문 확인과 CEO 재상신 필요' });
  return w;
}

module.exports = { deriveTasks, deriveGaps, deriveWarnings, GAPS };
