const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { simulateCash } = require('../src/engine/cash');
const { findWindows } = require('../src/engine/windows');
const { compareOfficial } = require('../src/engine/forecastCompare');
const { DEFAULT_ASSUMPTIONS } = require('../src/engine/policy');

const raw = loadRaw();
const windowsOf = (opts) => findWindows(simulateCash(raw, opts).days);
const base = { assumptions: DEFAULT_ASSUMPTIONS };

test('T1 기본 가정 하회 구간 7/21~8/21, 영업일 24일, 최저 1,921,839,555원', () => {
  assert.deepEqual(windowsOf(base), [
    { start: '2026-07-21', end: '2026-08-21', businessDays: 24, minBalance: 1921839555, minDate: '2026-07-27' },
  ]);
});

test('기초 현금은 6/30 자금일보 종가', () => {
  assert.equal(simulateCash(raw, base).opening, 5148063540);
});

test('연체 채권·채무 모두 7/1 처리: 같은 구간, 최저 1,647,835,595원', () => {
  const w = windowsOf({ assumptions: { ...DEFAULT_ASSUMPTIONS, overdue: 'all_at_start' } });
  assert.equal(w.length, 1);
  assert.equal(w[0].start, '2026-07-21');
  assert.equal(w[0].end, '2026-08-21');
  assert.equal(w[0].minBalance, 1647835595);
});

test('T4 연체 채무만 7/1 지급: 7/21~8/28, 29일, 최저 1,467,664,440원', () => {
  const w = windowsOf({ assumptions: { ...DEFAULT_ASSUMPTIONS, overdue: 'ap_only_at_start' } });
  assert.deepEqual(w, [
    { start: '2026-07-21', end: '2026-08-28', businessDays: 29, minBalance: 1467664440, minDate: w[0].minDate },
  ]);
});

test('LC-0001(CH-03) 결제조건을 45일로 되돌리면 하회 없음', () => {
  const overlays = [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 45 }];
  assert.deepEqual(windowsOf({ ...base, overlays }), []);
});

test('이미 90일로 반영된 행은 다시 연장하지 않음', () => {
  const overlays = [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 45, toDays: 90 }];
  assert.deepEqual(windowsOf({ ...base, overlays }), windowsOf(base));
});

test('9/1 28억원 유출이면 9/1~9/4 새 구간', () => {
  const overlays = [{ kind: 'outflow', date: '2026-09-01', amountKrw: 2800000000, label: '전속계약 고정 피(연 선지급)', source: 'contract' }];
  const w = windowsOf({ ...base, overlays });
  assert.equal(w.length, 2);
  assert.equal(w[1].start, '2026-09-01');
  assert.equal(w[1].end, '2026-09-04');
});

test('운영 유입 덮어쓰기는 반영', () => {
  const overlays = [{ kind: 'inflow', date: '2026-07-20', amountKrw: 1500000000, label: '[가정] 조기 회수', source: 'operating' }];
  const w = windowsOf({ ...base, overlays });
  assert.ok(w.length === 0 || w[0].minBalance > 1921839555);
});

test('T22 공식 전망 대조: 공식 최저 5,468,884,369원, 7/20 주 재계산은 30억 미만', () => {
  const rows = compareOfficial(raw, simulateCash(raw, base).days);
  assert.equal(Math.min(...rows.map((r) => r.official)), 5468884369);
  const w = rows.find((r) => r.week === '2026-07-20');
  assert.ok(w.recomputed < 3000000000);
  assert.equal(w.diff, w.recomputed - w.official);
});
