// Masil 현금 전망 — 계산 정의 1.2 를 일별로. 표본(mkt_*) 금액은 넣지 않는다(R10).
const dates = require('../data/dates');
const { HORIZON } = require('./policy');

// 채권의 현재 결제 일수 — 확정 결제조건 변경을 사건 순서대로 그 행의 현재 일수에 적용(재전망 검증도 이 값을 쓴다).
// 미확정 연장 시나리오(R14 대안 계산에서만 overlays 에 섞인다)는 '그 채널의 결제 일수가 toDays 까지 늘 수 있다'는 후보:
// 같은 채널의 열린 미확정 terms_change 중 toDays 최대값이 확정 반영 일수보다 크면 그 일수, 이하면 불리하지 않아 무시.
// 후보는 기존 일수(fromDays)를 보지 않는다 — 다른 일수 확정(해소 아님)이 들어와도 열린 가능성이 사라지지 않게(G1),
// 먼저 들어온 덜 불리한 요청이 뒤의 더 불리한 가능성을 지우지 못하게(입력 순서 무관, ar_shift adverseOnly 와 같은 원칙, E1).
const isUnconfirmedTerms = (o) => o.kind === 'terms_change' && o.certainty === 'unconfirmed';
function termsDaysOf(r, overlays) {
  let days = dates.diffDays(r.due_date, r.invoice_date);
  let candidate = -Infinity;
  for (const t of overlays) {
    if (t.kind !== 'terms_change' || r.channel_id !== t.channelId) continue;
    if (isUnconfirmedTerms(t)) candidate = Math.max(candidate, t.toDays);
    else if (days === t.fromDays) days = t.toDays;
  }
  return Math.max(days, candidate);
}

// 채권의 현재 만기: 결제조건 변경(사건 순서대로 행의 현재 조건에 적용) → 만기 변경.
// 미확정 연기 시나리오(adverseOnly)는 만기를 늦추기만 한다 — 뒤의 덜 불리한 요청이 앞의 불리한 가능성을 지우지 못하게.
function dueOf(r, overlays) {
  let due = dates.addDays(r.invoice_date, termsDaysOf(r, overlays));
  for (const sh of overlays) {
    if (sh.kind !== 'ar_shift' || !sh.arIds.includes(r.ar_id)) continue;
    due = sh.adverseOnly ? (sh.toDate > due ? sh.toDate : due) : sh.toDate;
  }
  return due;
}

function simulateCash(raw, { assumptions, overlays = [] }) {
  const flows = new Map(); // date → { inflow, outflow, items: [] }
  const add = (date, amount, label, source) => {
    if (date < HORIZON.start || date > HORIZON.end) return;
    const d = dates.nextBusinessDay(date);
    if (d > HORIZON.end) return;
    const f = flows.get(d) || { inflow: 0, outflow: 0, items: [] };
    if (amount >= 0) f.inflow += amount; else f.outflow += -amount;
    f.items.push({ label, amount, source });
    flows.set(d, f);
  };

  const overdue = assumptions.overdue;

  for (const r of raw.ar) {
    // 이미 바뀐 조건이 반영된 행은 다시 옮기지 않는다(LC-0001 MAR-0004~0006 은 이미 90일).
    const due = dueOf(r, overlays);
    if (due < HORIZON.start) {
      if (overdue === 'all_at_start') add(HORIZON.start, r.outstanding_krw, `연체 채권 ${r.ar_id}`, 'fin_ar_aging_ms');
      continue;
    }
    add(due, r.outstanding_krw, `매출채권 ${r.ar_id}`, 'fin_ar_aging_ms');
  }

  for (const r of raw.ap) {
    if (r.po_id !== 'NONE') continue; // 발주 연결분은 PO 에서 한 번만 뺀다(이중계상 금지)
    if (r.payment_due_date < HORIZON.start) {
      if (overdue === 'all_at_start' || overdue === 'ap_only_at_start') add(HORIZON.start, -r.amount_krw, `연체 채무 ${r.ap_id}`, 'fin_ap_aging_ms');
      continue;
    }
    add(r.payment_due_date, -r.amount_krw, `매입채무 ${r.ap_id}`, 'fin_ap_aging_ms');
  }

  for (const r of raw.po) add(r.payment_due_date, -r.amount_krw, `발주 ${r.po_id}`, 'sc_purchase_orders_ms');

  for (const o of overlays) {
    if (o.kind === 'outflow') add(o.date, -o.amountKrw, o.label, o.source);
    if (o.kind === 'inflow') add(o.date, o.amountKrw, o.label, o.source);
  }

  const last = raw.cashDaily[raw.cashDaily.length - 1];
  const opening = last.closing_balance;
  let balance = opening;
  const days = dates.eachDay(HORIZON.start, HORIZON.end).map((date) => {
    const f = flows.get(date) || { inflow: 0, outflow: 0, items: [] };
    balance += f.inflow - f.outflow;
    return { date, inflow: f.inflow, outflow: f.outflow, closing: balance, business: dates.isBusinessDay(date), items: f.items };
  });
  return { opening, openingDate: last.date, covenantMin: last.covenant_min_krw, days };
}

module.exports = { simulateCash, dueOf, termsDaysOf };
