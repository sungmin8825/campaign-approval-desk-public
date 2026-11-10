// 4회차 6차(마지막) 검토 — 엔진(기준 rulings6 G1) 재현 시험.
// 재현 코드는 gpt8_answer.md 공통 코드(매 사건 validateEvent 통과 뒤 project 재생)와 재현 A 를 그대로 쓴다.
// G1: 미확정 결제조건 시나리오는 '그 채널의 결제 일수가 toDays 까지 늘 수 있다'는 후보 — R14 대안 계산에서
// 같은 채널의 열린 미확정 terms_change 중 toDays 최대값이 현재(확정 반영) 일수보다 크면 그 일수(fromDays 무관),
// 이하면 불리하지 않으므로 무시. 확정 terms_change 의 해소 규칙(같은 채널·fromDays·toDays, 또는 resolves)은 그대로.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');
const { termsDaysOf } = require('../src/engine/cash');

const B = buildBaseline(loadRaw());

// ---- gpt8_answer.md 공통 코드(재현 A 에 쓰는 부분 그대로) ----
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const RF = (...changes) => E('finance.reforecast', { changes });
const T = (to) => E('clock.advanced', { to });
const G = (gapId, value) => E('gap.answered', {
  gapId, value, answer: '확인: ' + value,
}, gapId === 'feeSchedule' ? 'contract_mgr' : 'finance');
const gaps = [G('overdue', 'exclude'), G('feeSchedule', 'monthly_after')];
const tc = (toDays, certainty = 'unconfirmed') => ({
  kind: 'terms_change', channelId: 'CH-03',
  fromDays: 90, toDays, certainty,
});
const D = (id, actor = 'masil_ceo') => (s) => E('decision.made', {
  itemId: id, decision: 'approve',
  judgmentVersion: s.judgments[id].version, reason: '재현',
}, actor);

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { ...(typeof step === 'function' ? step(s) : step),
      seq: events.length + 1, requestKey: 'r' + events.length };
    const v = validateEvent(s, e);
    if (!v.ok) throw Error(JSON.stringify(v));
    events.push(e);
    s = project(B, events);
  }
  return s;
}

// ---- 보조 ----
const tcFrom = (fromDays, toDays, certainty = 'unconfirmed') => ({ kind: 'terms_change', channelId: 'CH-03', fromDays, toDays, certainty });
const UA_TASK = 'assumption_check:unconfirmedAdverse';
const HIGHER = /이 건은 더 높은 승인권자가 결재해야 해요/;
const levels = (s) => Object.fromEntries(Object.entries(s.judgments).map(([id, j]) => [id, j.effective.level]));
const alts = (s) => s.route.alternatives.map((x) => [x.key, x.windows.map((w) => [w.start, w.end])]);
const uaEnds = (s) => s.route.alternatives.filter((a) => a.key === 'unconfirmedAdverse').flatMap((a) => a.windows.map((w) => w.end));
const baseEnds = (s) => s.route.windows.map((w) => w.end);
const uaDeps = (s) => Object.entries(s.judgments).filter(([, j]) => j.dependsOn.includes('unconfirmedAdverse')).map(([id]) => id).sort();

// ---- G1 재현 A ----

test('G1 GPT-Y01 재현 A: 150일 미확정 연장 뒤 120일 확정 — 열린 150 시나리오가 계속 평가돼 PLAN-020 그룹 CEO·Masil 승인 403, 대안 하회 종료 9/30', () => {
  const a = run([...gaps, RF(tc(150))]);
  const b = run([...gaps, RF(tc(150)), RF(tc(120, 'confirmed'))]);

  assert.equal(a.judgments['PLAN-020'].effective.level, 2);
  assert.equal(b.judgments['PLAN-020'].effective.level, 2);
  // 120 확정은 150 시나리오를 닫지 않는다(해소 규칙 그대로) — 열린 채 남고 닫힌 기록 0
  assert.deepEqual(b.scenarioOverlays.map((o) => [o.sid, o.fromDays, o.toDays]), [['3.0', 90, 150]]);
  assert.equal(b.closedScenarios.length, 0);
  // 확정 전망은 120일 기준(9/21), 미확정 포함 대안은 150일 기준(9/30)
  assert.deepEqual(baseEnds(b), ['2026-09-21']);
  assert.deepEqual(uaEnds(b), ['2026-09-30']);
  assert.deepEqual(b.judgments['PLAN-020'].dependsOn, ['unconfirmedAdverse']);
  assert.ok(b.judgments['PLAN-020'].effective.reasons.some((r) => r.rule === 'R14'));
  // Masil 대표 승인은 403, 그룹 CEO 는 가능
  const r = validateEvent(b, D('PLAN-020')(b));
  assert.equal(r.ok, false);
  assert.equal(r.code, 403);
  assert.match(r.message, HIGHER);
  assert.deepEqual(validateEvent(b, D('PLAN-020', 'group_ceo')(b)), { ok: true });
  // 확인 작업은 '영향 없음'이 아니라 PLAN-020 을 높은 권한으로 상신
  const title = b.tasks.find((t) => t.id === UA_TASK).title;
  assert.doesNotMatch(title, /현재 승인권자 영향 없음/);
  assert.match(title, /확인 전까지 [^—]*PLAN-020[^—]* 높은 권한 상신/);
});

test('G1 GPT-Y01 재현 A 끝부분: 150 미확정·120 확정 뒤 Masil 승인 사건 자체가 403 — Masil 승인만으로 PLAN-020 이 확정까지 가지 않음', () => {
  assert.throws(() => run([
    ...gaps, RF(tc(150)), RF(tc(120, 'confirmed')),
    D('PLAN-020'), T('2026-09-12'),
  ]), /"code":403/);
  // 그룹 CEO 승인이면 확정
  const c = run([...gaps, RF(tc(150)), RF(tc(120, 'confirmed')), D('PLAN-020', 'group_ceo'), T('2026-09-12')]);
  assert.equal(c.plans['PLAN-020'].status, 'confirmed');
  assert.equal(c.plans['PLAN-020'].flags.elevate, false);
});

// ---- G1 fromDays 무관·현재 일수 비교 ----

test('G1 열린 미확정 연장은 fromDays 가 지금 일수와 달라도 적용 — 150 미확정→120 확정 은 120 확정→120→150 미확정 과 같은 판정·대안 구간', () => {
  const b = run([...gaps, RF(tc(150)), RF(tc(120, 'confirmed'))]);
  const same = run([...gaps, RF(tc(120, 'confirmed')), RF(tcFrom(120, 150))]);
  assert.deepEqual(levels(b), levels(same));
  assert.deepEqual(alts(b), alts(same));
  assert.deepEqual(uaDeps(b), uaDeps(same));
  assert.ok(uaDeps(b).includes('PLAN-020'));
});

test('G1 확정 조건을 되돌려도(120→90) 열린 120→150 미확정은 남아 150 후보로 계산 — 150 미확정만 넣은 것과 같은 판정·대안 구간', () => {
  const only = run([...gaps, RF(tc(150))]);
  const s = run([...gaps, RF(tc(120, 'confirmed')), RF(tcFrom(120, 150)), RF(tcFrom(120, 90, 'confirmed'))]);
  assert.deepEqual(s.scenarioOverlays.map((o) => [o.fromDays, o.toDays]), [[120, 150]]);
  assert.deepEqual(baseEnds(s), baseEnds(only));
  assert.deepEqual(levels(s), levels(only));
  assert.deepEqual(alts(s), alts(only));
  assert.equal(validateEvent(s, D('PLAN-020')(s)).code, 403);
});

test('G1 같은 채널의 열린 미확정 연장이 여럿이면(기존 일수 달라도) toDays 최대값 하나 — 90→150·120→125 미확정 + 120 확정 = 150 후보(125 의 9/25 가 아님)', () => {
  const only = run([...gaps, RF(tc(150))]);
  const s = run([...gaps, RF(tc(150)), RF(tc(120, 'confirmed')), RF(tcFrom(120, 125))]);
  assert.equal(s.scenarioOverlays.length, 2);
  assert.deepEqual(uaEnds(s), ['2026-09-30']);
  // 대안 전망(150일)은 150 미확정만 넣은 것과 같다 — 승인권자 = 확정 120일 판정과 150일 대안 중 높은 쪽
  const alt150 = (x) => alts(x).filter(([k]) => k.includes('unconfirmedAdverse'));
  assert.deepEqual(alt150(s), alt150(only));
  assert.equal(s.judgments['PLAN-020'].effective.level, 2);
  assert.equal(validateEvent(s, D('PLAN-020')(s)).code, 403);
});

test('G1 열린 미확정 연장이 현재(확정 반영) 일수 이하면 불리하지 않아 무시 — 120 미확정 뒤 150 확정: 시나리오는 열린 채, 승인권자 영향 없음', () => {
  const s = run([...gaps, RF(tc(120)), RF(tc(150, 'confirmed'))]);
  // 해소 규칙 그대로 — 다른 일수 확정은 닫지 않음
  assert.deepEqual(s.scenarioOverlays.map((o) => o.toDays), [120]);
  assert.equal(s.closedScenarios.length, 0);
  // 대안은 확정 전망과 같고(150일), 어떤 판정도 미확정 정보에 의존하지 않는다
  assert.deepEqual(uaEnds(s), baseEnds(s));
  assert.deepEqual(baseEnds(s), ['2026-09-30']);
  assert.deepEqual(uaDeps(s), []);
  assert.match(s.tasks.find((t) => t.id === UA_TASK).title, /현재 승인권자 영향 없음/);
  // 150 확정만 넣은 것과 같은 판정
  assert.deepEqual(levels(s), levels(run([...gaps, RF(tc(150, 'confirmed'))])));
});

test('G1 확정 해소 규칙은 그대로 — 같은 채널·일수 확정(90→150)은 150 시나리오를 닫고, 그 뒤엔 대안 의존 없음', () => {
  const s = run([...gaps, RF(tc(150)), RF(tc(150, 'confirmed'))]);
  assert.equal(s.scenarioOverlays.length, 0);
  assert.equal(s.closedScenarios.length, 1);
  assert.deepEqual(uaDeps(s), []);
  // resolves 로 닫은 뒤에도 같은 결과(120 확정이 150 을 명시해 닫음)
  const r = run([...gaps, RF(tc(150)), RF({ ...tc(120, 'confirmed'), resolves: ['3.0'] })]);
  assert.equal(r.scenarioOverlays.length, 0);
  assert.deepEqual(uaDeps(r), []);
  assert.deepEqual(baseEnds(r), ['2026-09-21']);
  assert.equal(validateEvent(r, D('PLAN-020')(r)).ok, true);
});

// ---- 단위: termsDaysOf ----

test('G1 termsDaysOf: 확정은 사건 순서대로(기존 일수 일치 행만), 미확정은 같은 채널 toDays 최대값이 확정 일수보다 클 때만', () => {
  const raw = loadRaw();
  const ch03 = raw.ar.find((r) => r.channel_id === 'CH-03');
  const ch04 = raw.ar.find((r) => r.channel_id === 'CH-04');
  const C = (from, to) => ({ kind: 'terms_change', channelId: 'CH-03', fromDays: from, toDays: to, certainty: 'confirmed' });
  const U = (from, to) => ({ kind: 'terms_change', channelId: 'CH-03', fromDays: from, toDays: to, certainty: 'unconfirmed' });
  assert.equal(termsDaysOf(ch03, []), 90);
  // 확정 계산은 그대로(90→45→90, 맞지 않는 기존 일수 무시)
  assert.equal(termsDaysOf(ch03, [C(90, 45), C(45, 90)]), 90);
  assert.equal(termsDaysOf(ch03, [C(45, 120)]), 90);
  // 미확정 후보(입력 순서·기존 일수 무관)
  assert.equal(termsDaysOf(ch03, [U(90, 150), C(90, 120)]), 150);
  assert.equal(termsDaysOf(ch03, [C(90, 120), U(90, 150)]), 150);
  assert.equal(termsDaysOf(ch03, [U(90, 150), U(90, 120)]), 150);
  assert.equal(termsDaysOf(ch03, [U(90, 120), U(90, 150)]), 150);
  assert.equal(termsDaysOf(ch03, [U(90, 150), C(90, 120), U(120, 140)]), 150);
  // 현재 일수 이하 후보는 무시
  assert.equal(termsDaysOf(ch03, [U(90, 120), C(90, 150)]), 150);
  assert.equal(termsDaysOf(ch03, [U(90, 110), C(90, 120)]), 120);
  // 다른 채널 행에는 적용하지 않음
  assert.equal(termsDaysOf(ch04, [U(90, 150), C(90, 120)]), 30);
});
