// 전속계약(CT-INF-001). 근거: inf001_exclusive_contract_notice.md
const dates = require('../data/dates');

const CONTRACT_ID = 'CT-INF-001';
const CONTRACT_FACTS = {
  influencerId: 'INF-001',
  fixedFeeKrw: 2800000000,
  expiry: '2026-08-31',
  noticeDeadline: '2026-07-17',
  penaltyRatio: 0.5, // 갱신 후 중도 해지 시 잔여 고정 피의 50%
  source: 'inf001_exclusive_contract_notice.md',
};

const RENEWED = new Set(['renewed', 'auto_renewed', 'changed_agreed']);

function isRenewed(contract) {
  return RENEWED.has(contract.status);
}

// 갱신된 계약의 고정 피 지급을 현금 전망 덮어쓰기로 만든다. 계약×회차 고유 키라 중복되지 않는다.
function contractOutflows(contract, assumptions) {
  if (!isRenewed(contract)) return [];
  const fee = (contract.terms && contract.terms.fixedFeeKrw) || CONTRACT_FACTS.fixedFeeKrw;
  const tag = '[가정] 전속계약 고정 피';
  switch (assumptions.feeSchedule) {
    case 'annual_prepay':
      return [{ kind: 'outflow', key: `${CONTRACT_ID}:Y1`, date: '2026-09-01', amountKrw: fee, label: `${tag} 연 선지급`, source: 'contract' }];
    case 'quarterly_prepay':
      return [{ kind: 'outflow', key: `${CONTRACT_ID}:Q1`, date: '2026-09-01', amountKrw: Math.round(fee / 4), label: `${tag} 1분기 선지급`, source: 'contract' }];
    case 'monthly_after':
    default:
      return [{ kind: 'outflow', key: `${CONTRACT_ID}:M09`, date: '2026-09-30', amountKrw: Math.round(fee / 12), label: `${tag} 9월분 후지급`, source: 'contract' }];
  }
}

// ---- 상태 전이 ----
// 결정: renew(갱신 승인 = 체결) / change(조건변경 제안 → 통보) / terminate(해지 → 통보) / hold
function applyDecision(state, entry, p) {
  const c = state.contract;
  c.log.push({ kind: 'decision', ...entry });
  c.approvals = [...(c.approvals || []), entry];
  c.decision = p.decision;
  c.conditions = p.conditions || c.conditions;
  c.flags.stale = false;
  if (c.flags.elevate && ['renewed', 'changed_agreed'].includes(c.status)) {
    // 체결 뒤 권한상향의 상위 추인 — 체결 상태·조건·통보는 그대로(Q2)
    c.log.push({ kind: 'ratified', by: entry.role, level: entry.level, at: entry.at, seq: entry.seq });
    return;
  }
  if (p.decision === 'renew') {
    c.status = 'renewed';
    // 합의 고정 피(역제안 수락 등)로 체결하면 그 조건으로 — 없으면 기존 조건 그대로
    if (p.terms && p.terms.fixedFeeKrw) c.terms = { fixedFeeKrw: p.terms.fixedFeeKrw };
    c.proposed = null;
    c.notice = null; // 옛 통보·회신은 더는 계약을 바꾸지 못한다
  } else if (p.decision === 'change' || p.decision === 'terminate') {
    // 통보는 결정마다 새 판(번호)으로 — 두 번째 조건변경 제안은 새 작업, 옛 작업은 대체됨
    c.status = 'notice_pending';
    c.proposed = p.decision === 'change' ? { fixedFeeKrw: p.terms.fixedFeeKrw } : null;
    const no = (c.notices || []).length + 1;
    c.notice = { no, kind: p.decision, taskId: `notice_${p.decision}:${CONTRACT_ID}:${no}`, proposed: c.proposed, sentAt: null, deliveredAt: null, evidence: null };
    c.notices = [...(c.notices || []), c.notice];
  } else {
    c.status = 'pending';
    c.flags.hold = true;
  }
}

// 통보서 작업: 발송·도달을 따로 기록한다. 도달이 통보 기한(7/17) 안이어야 효력이 있다.
function applyTaskUpdate(state, p) {
  const c = state.contract;
  if (!c.notice || p.taskId !== c.notice.taskId) return; // 대체된 옛 통보 작업은 효력 없음
  if (p.action === 'cancel') {
    // 보내지 않기로 한 통보 — 계약은 다시 결정할 수 있는 상태로(기한 안에 다시 정하지 않으면 자동 갱신)
    if (c.status === 'notice_pending') c.status = 'pending';
    c.log.push({ kind: 'notice_cancelled', no: c.notice.no, at: state.bizDate });
    c.notice = null;
    c.proposed = null;
    return;
  }
  if (p.action === 'sent') c.notice.sentAt = state.bizDate;
  if (p.action !== 'delivered') return;
  c.notice.deliveredAt = state.bizDate;
  c.notice.evidence = p.evidence;
  const inTime = state.bizDate <= CONTRACT_FACTS.noticeDeadline;
  if (!inTime) {
    // 기한 뒤 도달 — 효력은 계약 원문 확인 필요. 갇히지 않게: 조건변경은 상대 회신을 받는 협상중, 해지는 효력 미확인(재결정 가능)
    c.flags.lateNotice = true;
    c.log.push({ kind: 'late_notice', no: c.notice.no, notice: c.notice.kind, at: state.bizDate });
    if (c.status === 'notice_pending') c.status = c.notice.kind === 'change' ? 'negotiating' : 'effect_unknown';
    return;
  }
  if (c.notice.kind === 'terminate') c.status = 'terminated';
  if (c.notice.kind === 'change') c.status = 'negotiating';
}

function applyReply(state, e) {
  const c = state.contract;
  const p = e.payload;
  c.log.push({ kind: 'reply', reply: p.reply, terms: p.terms || null, at: state.bizDate, seq: e.seq });
  // 회신은 기한 안에 도달한 조건변경 통보(협상중)에만 효력이 있다.
  if (c.status !== 'negotiating') return;
  if (p.reply === 'accept') {
    c.status = 'changed_agreed';
    c.terms = { ...c.proposed };
  } else if (p.reply === 'reject' || p.reply === 'counter') {
    c.status = 'effect_unknown'; // 결렬 — 계약 원문이 없어 효력 미확인, CEO 재상신
    c.counter = p.reply === 'counter' ? p.terms : null;
  }
}

// 체결 결정(renewed 는 마지막 갱신, changed_agreed 는 수락된 마지막 조건변경)과 그 뒤 추인(renew) 중 최고 권한(-1 이면 없음)
function concludedLevel(contract) {
  const apps = contract.approvals || [];
  const i = apps.map((a) => a.decision).lastIndexOf(contract.status === 'changed_agreed' ? 'change' : 'renew');
  if (i < 0) return -1;
  return Math.max(...apps.slice(i).filter((a, k) => k === 0 || a.decision === 'renew').map((a) => a.level));
}

// 다음 고정 피 유출일(영업일 보정) — 지났으면 마지막 유출일
function nextFeeDate(contract, assumptions, bizDate) {
  const days = contractOutflows({ ...contract, status: 'renewed' }, assumptions).map((o) => dates.nextBusinessDay(o.date)).sort();
  return days.find((d) => d >= bizDate) || days[days.length - 1] || null;
}

// 업무일이 하루 지날 때 계약 기한 규칙
function onDay(state, day) {
  const c = state.contract;
  // 상태 이름이 아니라 사실로 판정: 기한 안에 도달한 통보가 없으면 자동 갱신(체결로 간주).
  const deliveredInTime = (c.notices || []).some((n) => n.deliveredAt && n.deliveredAt <= CONTRACT_FACTS.noticeDeadline);
  if (day > CONTRACT_FACTS.noticeDeadline && !deliveredInTime && !['renewed', 'changed_agreed', 'auto_renewed'].includes(c.status)) {
    c.status = 'auto_renewed'; // 미통보 자동 갱신 = 체결(권한 미경유)
    c.flags.unauthorized = true;
    c.log.push({ kind: 'auto_renewed', at: day });
  }
  if (day > CONTRACT_FACTS.expiry && c.status === 'negotiating') {
    c.status = 'effect_unknown';
    c.log.push({ kind: 'expired_in_negotiation', at: day });
  }
  if (day > CONTRACT_FACTS.expiry && c.status === 'notice_pending') {
    c.status = 'effect_unknown'; // 도달 확인 없이 만료 — 효력 미확인으로 다시 결정
    c.log.push({ kind: 'expired_notice_pending', at: day });
  }
}

module.exports = { CONTRACT_ID, CONTRACT_FACTS, isRenewed, contractOutflows, applyDecision, applyTaskUpdate, applyReply, onDay, concludedLevel, nextFeeDate };
