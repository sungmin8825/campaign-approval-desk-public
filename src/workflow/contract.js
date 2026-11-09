// 전속계약(CT-INF-001). 근거: inf001_exclusive_contract_notice.md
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

module.exports = { CONTRACT_ID, CONTRACT_FACTS, isRenewed, contractOutflows };

// ---- 상태 전이 (Task 8 에서 테스트와 함께 채운다) ----
function applyDecision(state, entry, p) {
  const c = state.contract;
  c.log.push({ kind: 'decision', ...entry });
  c.decision = p.decision;
  c.approvals = [...(c.approvals || []), entry];
}

function applyReply(state, e) {
  state.contract.log.push({ kind: 'reply', reply: e.payload.reply, at: state.bizDate, seq: e.seq });
}

function applyTaskUpdate() {}

module.exports.applyDecision = applyDecision;
module.exports.applyReply = applyReply;
module.exports.applyTaskUpdate = applyTaskUpdate;
