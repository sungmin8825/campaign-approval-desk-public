const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { submitEvent } = require('../src/workflow/service');
const { createStore } = require('../src/store');

const baseline = buildBaseline(loadRaw());
let n = 0;
const ev = (type, payload, actor = 'group_ceo') => ({ requestKey: `t${(n += 1)}`, type, actor, payload });

function countLevels(state, field = 'effective') {
  const c = { 0: 0, 1: 0, 2: 0 };
  for (const [id, j] of Object.entries(state.judgments)) if (id.startsWith('PLAN')) c[j[field].level] += 1;
  return c;
}

test('사건이 없으면 기안 25건 결재대기, 업무일 7/1, 계약 통보접수', () => {
  const s = project(baseline, []);
  assert.equal(Object.keys(s.plans).length, 25);
  assert.ok(Object.values(s.plans).every((p) => p.status === 'pending'));
  assert.equal(s.bizDate, '2026-07-01');
  assert.equal(s.contract.status, 'received');
  assert.equal(s.bundles['BND-원안'].total, 180803272);
  assert.deepEqual(countLevels(s), { 0: 0, 1: 11, 2: 14 });
});

test('R12 권한이 낮은 역할의 승인은 403, 상위 권한은 승인', () => {
  const s = project(baseline, []);
  const v = s.judgments['PLAN-001'].version;
  const low = validateEvent(s, ev('decision.made', { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: v, reason: '테스트' }, 'masil_ceo'));
  assert.equal(low.ok, false);
  assert.equal(low.code, 403);
  const e = ev('decision.made', { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: v, reason: '실질 성과 확인' });
  assert.equal(validateEvent(s, e).ok, true);
  const s2 = project(baseline, [{ ...e, seq: 1, bizDate: '2026-07-01' }]);
  assert.equal(s2.plans['PLAN-001'].status, 'approved');
  assert.equal(s2.plans['PLAN-001'].approvals[0].role, 'group_ceo');
});

test('결재권 없는 역할(재무팀·계약 담당)의 결정은 403', () => {
  const s = project(baseline, []);
  const v = s.judgments['PLAN-010'].version;
  for (const role of ['finance', 'contract_mgr']) {
    const r = validateEvent(s, ev('decision.made', { itemId: 'PLAN-010', decision: 'approve', judgmentVersion: v, reason: 'x' }, role));
    assert.equal(r.code, 403);
  }
});

test('낡은 판정 버전으로 결정하면 409', () => {
  const s = project(baseline, []);
  const r = validateEvent(s, ev('decision.made', { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: 999, reason: 'x' }));
  assert.equal(r.code, 409);
});

test('없는 기안·잘못된 날짜·과거로 시계 이동은 422', () => {
  const s = project(baseline, []);
  assert.equal(validateEvent(s, ev('plan.corrected', { planId: 'PLAN-999', settlement_date: '2026-07-28' }, 'marketing')).code, 422);
  assert.equal(validateEvent(s, ev('plan.corrected', { planId: 'PLAN-005', settlement_date: '2026/07/28' }, 'marketing')).code, 422);
  assert.equal(validateEvent(s, ev('clock.advanced', { to: '2026-06-30' }, 'finance')).code, 422);
  assert.equal(validateEvent(s, ev('unknown.type', {}, 'finance')).code, 422);
});

test('T20 그룹 지원 유입은 stand-alone 원칙(R13)으로 전망 반영 거부, 판정 불변', () => {
  const before = project(baseline, []);
  const e = { ...ev('finance.reforecast', { changes: [{ kind: 'inflow', date: '2026-07-20', amountKrw: 1500000000, label: '그룹 운영자금 대여', source: 'group_support', certainty: 'confirmed' }] }, 'finance'), seq: 1, bizDate: '2026-07-01' };
  assert.equal(validateEvent(before, e).ok, true);
  const s = project(baseline, [e]);
  assert.equal(s.overlays.length, 0);
  assert.equal(s.rejected.length, 1);
  assert.equal(s.rejected[0].rule, 'R13');
  assert.deepEqual(countLevels(s), countLevels(before));
});

test('미확정 유입도 확정 반영하지 않음(R13)', () => {
  const e = { ...ev('finance.reforecast', { changes: [{ kind: 'inflow', date: '2026-07-20', amountKrw: 900000000, label: '조기 회수 협의 중', source: 'operating', certainty: 'unconfirmed' }] }, 'finance'), seq: 1, bizDate: '2026-07-01' };
  const s = project(baseline, [e]);
  assert.equal(s.overlays.length, 0);
  assert.equal(s.rejected[0].rule, 'R13');
});

test('제출: 같은 요청키 두 번이면 두 번째는 중복, 작업 공간 분리', async () => {
  const store = createStore({});
  const ws = await store.createWorkspace();
  const s0 = project(baseline, []);
  const e = { requestKey: 'dup-1', type: 'decision.made', actor: 'group_ceo', payload: { itemId: 'PLAN-001', decision: 'approve', judgmentVersion: s0.judgments['PLAN-001'].version, reason: '확인' } };
  const r1 = await submitEvent({ store, ws, baseline, event: e });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.plans['PLAN-001'].status, 'approved');
  const r2 = await submitEvent({ store, ws, baseline, event: e });
  assert.equal(r2.ok, false);
  assert.equal(r2.code, 409);
  assert.equal((await store.listEvents(ws)).length, 1);
  const other = await store.createWorkspace();
  assert.equal((await store.listEvents(other)).length, 0);
});
