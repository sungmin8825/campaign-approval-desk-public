const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { routeAll } = require('../src/engine/routing');
const { DEFAULT_POLICY, DEFAULT_ASSUMPTIONS } = require('../src/engine/policy');

const raw = loadRaw();

function input(over = {}) {
  const plans = {};
  for (const p of raw.plans) plans[p.plan_id] = { ...p, bundleId: 'BND-원안', status: 'pending' };
  return {
    raw,
    plans,
    bundles: { 'BND-원안': { total: 180803272, planIds: Object.keys(plans) } },
    contract: { status: 'received', terms: { fixedFeeKrw: 2800000000 } },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    assumptionStatus: {},
    overlays: [],
    policy: { ...DEFAULT_POLICY },
    ...over,
  };
}

function count(items, field) {
  const c = { 0: 0, 1: 0, 2: 0 };
  for (const [id, it] of Object.entries(items)) if (id.startsWith('PLAN')) c[it[field].level] += 1;
  return c;
}

test('T2 기본 가정 판정: CEO 12 · Masil 대표 13 · 마케팅팀 0', () => {
  const r = routeAll(input());
  assert.deepEqual(count(r.items, 'base'), { 0: 0, 1: 13, 2: 12 });
});

test('T2 마감일별 판정 3/2, 6/6, 3/5', () => {
  const r = routeAll(input());
  const by = {};
  for (const p of raw.plans) {
    const k = p.contract_deadline;
    by[k] = by[k] || { 1: 0, 2: 0 };
    by[k][r.items[p.plan_id].base.level] += 1;
  }
  assert.deepEqual(by, { '2026-07-17': { 1: 2, 2: 3 }, '2026-08-14': { 1: 6, 2: 6 }, '2026-09-11': { 1: 5, 2: 3 } });
});

test('R14 연체 가정·계약 결과 미확정 → PLAN-004·024(연체), PLAN-018·025(계약 갱신·연 선지급) CEO 상신, 총 16', () => {
  const r = routeAll(input());
  for (const id of ['PLAN-004', 'PLAN-024']) {
    assert.equal(r.items[id].base.level, 1);
    assert.equal(r.items[id].effective.level, 2);
    assert.ok(r.items[id].dependsOn.includes('overdue'));
  }
  for (const id of ['PLAN-018', 'PLAN-025']) {
    assert.equal(r.items[id].effective.level, 2);
    assert.ok(r.items[id].dependsOn.includes('contractOutcome'));
  }
  assert.equal(count(r.items, 'effective')[2], 16);
});

test('연체 가정이 확인되면 연체 의존이 풀리고, 계약 결과 의존(PLAN-018·025)만 남아 14', () => {
  const r = routeAll(input({ assumptionStatus: { overdue: 'confirmed' } }));
  assert.equal(count(r.items, 'effective')[2], 14);
  assert.deepEqual(r.items['PLAN-004'].dependsOn, []);
});

test('T6 계약 갱신 + 지급 방식 미확인 → PLAN-018·025 CEO(가정 의존)', () => {
  const r = routeAll(input({ contract: { status: 'renewed', terms: { fixedFeeKrw: 2800000000 } }, assumptionStatus: { overdue: 'confirmed' } }));
  for (const id of ['PLAN-018', 'PLAN-025']) {
    assert.equal(r.items[id].effective.level, 2);
    assert.ok(r.items[id].dependsOn.includes('feeSchedule'));
  }
});

test('T6 연 선지급 확인 → 기본 판정부터 CEO, 월할 확인 → Masil 대표', () => {
  const annual = routeAll(input({
    contract: { status: 'auto_renewed', terms: { fixedFeeKrw: 2800000000 } },
    assumptions: { ...DEFAULT_ASSUMPTIONS, feeSchedule: 'annual_prepay' },
    assumptionStatus: { overdue: 'confirmed', feeSchedule: 'confirmed' },
  }));
  assert.equal(annual.items['PLAN-018'].base.level, 2);
  assert.equal(annual.windows.length, 2);
  const monthly = routeAll(input({
    contract: { status: 'renewed', terms: { fixedFeeKrw: 2800000000 } },
    assumptionStatus: { overdue: 'confirmed', feeSchedule: 'confirmed' },
  }));
  assert.equal(monthly.items['PLAN-018'].effective.level, 1);
});

test('계약 해지가 확정되면 계약 갱신·지급 방식 시나리오를 보지 않음', () => {
  const r = routeAll(input({ contract: { status: 'terminated', terms: { fixedFeeKrw: 2800000000 } }, assumptionStatus: { overdue: 'confirmed' } }));
  assert.deepEqual(r.items['PLAN-018'].dependsOn, []);
  assert.equal(count(r.items, 'effective')[2], 12);
});

test('R15 묶음 총액 보존: PLAN-020 이 거절돼도 PLAN-025 는 Masil 대표 이상', () => {
  const i = input({ assumptionStatus: { overdue: 'confirmed' } });
  i.plans['PLAN-020'].status = 'rejected';
  const r = routeAll(i);
  assert.ok(r.items['PLAN-025'].base.level >= 1);
  assert.ok(r.items['PLAN-025'].base.reasons.some((x) => x.rule === 'R2'));
});

test('R3 전속계약 연 28억원 → CEO/이사회', () => {
  const r = routeAll(input());
  assert.equal(r.items['CT-INF-001'].base.level, 2);
  assert.ok(r.items['CT-INF-001'].base.reasons.some((x) => x.rule === 'R3'));
});

test('결의 전 정책안(묶음 한도 2억원)은 시나리오로만 — 원본 권한 유지', () => {
  const r = routeAll(input({ policyScenario: { campaignBundleLimit: 200000000 }, contract: { status: 'terminated', terms: { fixedFeeKrw: 2800000000 } }, assumptionStatus: { overdue: 'confirmed' } }));
  assert.equal(r.items['PLAN-025'].effective.level, 1);
  assert.ok(r.items['PLAN-025'].alternatives.some((a) => a.key === 'policy' && a.level === 0));
});

test('이사회가 결의한 정책(기준 정책 변경): 묶음 한도 2억원이면 1천만원 이하·구간 밖 건은 마케팅팀', () => {
  const r = routeAll(input({ policy: { ...DEFAULT_POLICY, campaignBundleLimit: 200000000 }, contract: { status: 'terminated', terms: { fixedFeeKrw: 2800000000 } }, assumptionStatus: { overdue: 'confirmed' } }));
  assert.equal(r.items['PLAN-025'].base.level, 0);
  assert.equal(r.items['PLAN-004'].base.level, 1); // 10,180,328원 > 1천만원
});
