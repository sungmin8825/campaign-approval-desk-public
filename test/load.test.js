const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw, rawChecksum } = require('../src/data/load');
const dates = require('../src/data/dates');

test('원본 기안 25건, 요청 총액 180,803,272원', () => {
  const raw = loadRaw();
  assert.equal(raw.plans.length, 25);
  assert.equal(raw.plans.reduce((s, p) => s + p.requested_budget_krw, 0), 180803272);
});

test('마케팅 주문 15,650건, 자금일보 마지막 종가 5,148,063,540원', () => {
  const raw = loadRaw();
  assert.equal(raw.orders.length, 15650);
  const last = raw.cashDaily[raw.cashDaily.length - 1];
  assert.equal(last.date, '2026-06-30');
  assert.equal(last.closing_balance, 5148063540);
  assert.equal(last.covenant_min_krw, 3000000000);
});

test('숫자 열은 숫자, 코드 열은 문자열', () => {
  const raw = loadRaw();
  const ar = raw.ar.find((r) => r.ar_id === 'MAR-0004');
  assert.equal(ar.outstanding_krw, 1406743856);
  assert.equal(ar.channel_id, 'CH-03');
  const ch = raw.channels.find((c) => c.channel_id === 'CH-03');
  assert.equal(ch.partner_code, 'LC-0001');
  assert.equal(ch.payment_terms_days, 45);
  const cm = raw.costMaster[0];
  assert.equal(typeof cm.channel_fee_pct, 'number');
  assert.equal(raw.coupons[0].stacked_flag, 'True');
});

test('날짜 도우미: 영업일·다음 영업일·하루씩', () => {
  assert.equal(dates.nextBusinessDay('2026-08-23'), '2026-08-24');
  assert.equal(dates.nextBusinessDay('2026-08-24'), '2026-08-24');
  assert.equal(dates.isBusinessDay('2026-07-18'), false);
  assert.equal(dates.addDays('2026-07-31', 1), '2026-08-01');
  assert.deepEqual(dates.eachDay('2026-07-30', '2026-08-02'), ['2026-07-30', '2026-07-31', '2026-08-01', '2026-08-02']);
});

test('원본 파일은 읽어도 바뀌지 않음 (T19)', () => {
  const before = rawChecksum();
  loadRaw();
  assert.equal(rawChecksum(), before);
  assert.match(before, /^[0-9a-f]{64}$/);
});

test('원본 자료는 받은 그대로 — SHA-256 이 제출 버전 기록과 같다', () => {
  const { rawChecksum } = require('../src/data/load');
  assert.equal(rawChecksum(), '08ca4a2baa94502cad1a86f52e11573ed3e559af853a1e5e13a46b6fa9f22998');
});
