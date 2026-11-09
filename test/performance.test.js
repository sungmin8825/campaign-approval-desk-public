const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { computePerformance } = require('../src/engine/performance');

const raw = loadRaw();
const perf = computePerformance(raw, {});

test('T3 INF-001 광고비 비중 40.6%, 실질 ROAS −0.198, 공헌이익 최하위, 쿠폰 중복률 35.9%', () => {
  const p = perf.byInfluencer['INF-001'];
  assert.ok(Math.abs(p.spendShare - 0.40577) < 0.0001, `spendShare ${p.spendShare}`);
  assert.ok(Math.abs(p.realRoas - -0.198) < 0.002, `realRoas ${p.realRoas}`);
  assert.equal(p.rankProfit, 10);
  assert.equal(p.rankSpend, 1);
  assert.ok(Math.abs(p.stackedShare - 0.359) < 0.001, `stackedShare ${p.stackedShare}`);
});

test('T25 INF-003 공헌이익 31,962,708원 2위, 실질 ROAS 7위 — 두 순위가 따로 보임', () => {
  const p = perf.byInfluencer['INF-003'];
  assert.ok(Math.abs(p.profitAfterSpend - 31962708) <= 1, `profit ${p.profitAfterSpend}`);
  assert.equal(p.rankProfit, 2);
  assert.equal(p.rankRoas, 7);
});

test('배분 역전: 광고비 상위 3명 중 공헌이익 하위 3명 — INF-001·INF-005', () => {
  assert.deepEqual([...perf.inversion].sort(), ['INF-001', 'INF-005']);
});

test('쿠폰 중복은 INF-001·INF-005 에만, INF-002 는 0', () => {
  assert.equal(perf.byInfluencer['INF-002'].stackedShare, 0);
  assert.ok(perf.byInfluencer['INF-005'].stackedShare > 0.37);
});

test('캠페인별 성과도 계산(CMP-0003 = 혜인)', () => {
  const c = perf.byCampaign['CMP-0003'];
  assert.equal(c.influencerId, 'INF-001');
  assert.equal(typeof c.realRoas, 'number');
});

test('[가정] 캠페인 추가 비용은 그 캠페인과 인플루언서 공헌이익만 낮춘다', () => {
  const adj = computePerformance(raw, { adjustments: [{ campaignId: 'CMP-0003', extraCostKrw: 5000000 }] });
  assert.equal(adj.byCampaign['CMP-0003'].profitAfterSpend, perf.byCampaign['CMP-0003'].profitAfterSpend - 5000000);
  assert.equal(adj.byInfluencer['INF-002'].profitAfterSpend, perf.byInfluencer['INF-002'].profitAfterSpend);
});

test('수수료 기준을 순매출로 바꾸면 공헌이익이 늘어남', () => {
  const net = computePerformance(raw, { costFeeBase: 'net' });
  assert.ok(net.byInfluencer['INF-001'].profitAfterSpend > perf.byInfluencer['INF-001'].profitAfterSpend);
});
