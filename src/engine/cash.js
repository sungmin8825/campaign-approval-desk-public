// Masil 현금 전망 — 계산 정의 1.2 를 일별로. 표본(mkt_*) 금액은 넣지 않는다(R10).
const dates = require('../data/dates');
const { HORIZON } = require('./policy');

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

  const termsChanges = overlays.filter((o) => o.kind === 'terms_change');
  const arShifts = overlays.filter((o) => o.kind === 'ar_shift');
  const overdue = assumptions.overdue;

  for (const r of raw.ar) {
    // 결제조건 변경은 사건 순서대로 행의 '현재 조건'에 적용한다(90→45→90 이면 원래대로).
    // 이미 바뀐 조건이 반영된 행은 다시 옮기지 않는다(LC-0001 MAR-0004~0006 은 이미 90일).
    let days = dates.diffDays(r.due_date, r.invoice_date);
    for (const t of termsChanges) {
      if (r.channel_id === t.channelId && days === t.fromDays) days = t.toDays;
    }
    let due = dates.addDays(r.invoice_date, days);
    // 특정 채권 만기 연기(거래처 요청 등) — 사건 순서대로, 마지막 것이 적용된다.
    for (const sh of arShifts) if (sh.arIds.includes(r.ar_id)) due = sh.toDate;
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

module.exports = { simulateCash };
