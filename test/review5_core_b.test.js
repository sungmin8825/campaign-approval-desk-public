// 4회차 2차 검토(GPT N01·N11, Fable v-core-b NEW1~NEW3, v-interview NEW1·NEW2) — 계약·재전망(기준 Q1~Q4) 재현 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { validateEvent } = require('../src/workflow/validate');

const B = buildBaseline(loadRaw());
const CT = 'CT-INF-001';
const E = (type, payload, actor = 'finance') => ({ type, payload, actor });
const D = (id, decision, actor = 'group_ceo', extra = {}) => (s) => E('decision.made', { itemId: id, decision, judgmentVersion: s.judgments[id].version, reason: '재현', ...extra }, actor);
const T = (to) => E('clock.advanced', { to });
const POLICY = (key, value, resolved = true) => E('policy.changed', { key, value, resolved }, 'group_ceo');
const FEE_OK = (value) => E('assumption.changed', { key: 'feeSchedule', value, confirmed: true }, 'contract_mgr');
const OVERDUE = E('gap.answered', { gapId: 'overdue', answer: '확인: exclude', value: 'exclude' }, 'finance');
const PERF = E('gap.answered', { gapId: 'perfFee', answer: '성과 피 없음(에이전시 확인)' }, 'contract_mgr');
const DELIVER = (s) => E('task.updated', { taskId: s.contract.notice.taskId, action: 'delivered', evidence: '모의 수령증' }, 'contract_mgr');
const ACCEPT = E('external.reply', { target: CT, reply: 'accept' }, 'contract_mgr');
const RF = (...changes) => E('finance.reforecast', { changes });
const OUT = (date, amountKrw, certainty = 'confirmed', extra = {}) => ({ kind: 'outflow', date, amountKrw, label: '[모의] 유출', certainty, ...extra });
const TC = (fromDays, toDays, certainty) => ({ kind: 'terms_change', channelId: 'CH-03', fromDays, toDays, certainty, label: `CH-03 ${fromDays}→${toDays}일` });
const UA_TASK = 'assumption_check:unconfirmedAdverse';
const UA_DONE = E('task.updated', { taskId: UA_TASK, action: 'done', evidence: '해당 없음 확인' }, 'finance');

function run(steps) {
  const events = [];
  let s = project(B, []);
  for (const step of steps) {
    const e = { requestKey: `c5b-${events.length}`, bizDate: s.bizDate, ...(typeof step === 'function' ? step(s) : step), seq: events.length + 1 };
    const v = validateEvent(s, e);
    if (!v.ok) throw new Error(`${e.type}: ${JSON.stringify(v)}`);
    events.push(e);
    s = project(B, events);
  }
  return s;
}
const check = (s, step) => validateEvent(s, { requestKey: 'x', ...(typeof step === 'function' ? step(s) : step) });
// 상대 역제안을 받은 상태(그룹 CEO 조건변경 18억 → 도달 → 역제안 fee, 효력 미확인) — 갱신 체결 금액의 합의 근거(K2)
const withCounter = (steps, fee) => run([...steps, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 1800000000 }, conditions: 'x' }), DELIVER,
  E('external.reply', { target: CT, reply: 'counter', terms: { fixedFeeKrw: fee } }, 'contract_mgr')]);
const ct = (s) => s.judgments[CT];
const lv = (s, id) => s.judgments[id].effective.level;
const task = (s, id) => s.tasks.find((t) => t.id === id);
const uaDeps = (s) => Object.entries(s.judgments).filter(([, j]) => j.dependsOn.includes('unconfirmedAdverse')).map(([id]) => id);

// ---- Q1 계약 결정의 필요 권한 = 체결·제안하려는 고정 피로 계산 ----

test('Q1 GPT-N01 한도 30억 결의 + 월할 확인 → Masil 대표의 40억 조건변경 제안은 403(제안 금액 R3), 그룹 CEO 는 가능', () => {
  const s = run([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after')]);
  assert.equal(ct(s).effective.level, 1);
  const r = check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 4000000000 }, conditions: '성과 피 확인' }));
  assert.equal(r.code, 403);
  assert.match(r.message, /4,000,000,000원 조건으로 체결·제안하려면 그룹 CEO\/이사회 결재가 필요해요/);
  assert.equal(check(s, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 4000000000 }, conditions: '성과 피 확인' })).ok, true);
});

test('Q1 Fable-v-core-b-NEW1 한도 30억 + 가정 확인 → Masil change 80억 403, change 27억 가능, 그룹 CEO change 80억 가능', () => {
  const s = run([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after'), OVERDUE, PERF]);
  assert.equal(ct(s).effective.level, 1);
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 8000000000 } })).code, 403);
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 2700000000 } })).ok, true);
  assert.equal(check(s, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 8000000000 } })).ok, true);
  // 제안 단계에서 막히므로 Masil 대표 제안 → 수락으로 한도 초과 계약이 체결되는 경로가 없다
  const agreed = run([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after'), OVERDUE, PERF, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 2700000000 } }), DELIVER, ACCEPT]);
  assert.equal(agreed.contract.status, 'changed_agreed');
  assert.equal(agreed.contract.terms.fixedFeeKrw, 2700000000);
});

// K2(rulings4, GPT N02): 갱신 체결 금액은 현재 조건 또는 지금 유효한 역제안만 — 역제안을 먼저 받은 시나리오로 권한 판단을 본다
test('Q1 Fable-v-core-b-NEW2 역제안 29억(한도 이하·구간 밖) 갱신 체결은 Masil 대표 가능(판정 기준 28억보다 높아도), 역제안 35억(한도 초과)은 403 — 역제안 없는 금액은 422', () => {
  const s = run([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after')]);
  assert.equal(check(withCounter([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after')], 2900000000), D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인', terms: { fixedFeeKrw: 2900000000 } })).ok, true);
  const r = check(withCounter([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after')], 3500000000), D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인', terms: { fixedFeeKrw: 3500000000 } }));
  assert.equal(r.code, 403);
  assert.match(r.message, /3,500,000,000원 조건으로 체결·제안하려면 그룹 CEO\/이사회 결재가 필요해요/);
  for (const fee of [2900000000, 3500000000]) assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { conditions: '성과 피 확인', terms: { fixedFeeKrw: fee } })).code, 422, String(fee));
});

test('Q1 제안 금액의 R4(갱신 가정 전망 구간 안)·R14(대안 조합)도 본다 — 한도 100억·분기 선지급 확인', () => {
  const s = run([POLICY('contractLimit', 10000000000), FEE_OK('quarterly_prepay')]);
  assert.equal(ct(s).effective.level, 1);
  // 80억 분기 선지급 20억(9/1)이 갱신 가정 전망의 하회 구간 안 → R4
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 8000000000 } })).code, 403);
  // 60억은 기본 전망 구간 밖이지만 연체 처리 대안에서 구간 안 → R14(갱신 체결은 역제안 60억을 받은 경우 — K2)
  assert.equal(check(withCounter([POLICY('contractLimit', 10000000000), FEE_OK('quarterly_prepay')], 6000000000), D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 6000000000 } })).code, 403);
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 6000000000 } })).code, 403);
  assert.equal(check(s, D(CT, 'change', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 5000000000 } })).ok, true);
  // 결의 전 한도 축소안(40억) 시나리오에서 50억은 한도 초과 → R14 로 그룹 CEO
  const scBase = [POLICY('contractLimit', 10000000000), FEE_OK('monthly_after'), POLICY('contractLimit', 4000000000, false)];
  const sc = run(scBase);
  assert.equal(ct(sc).effective.level, 1);
  assert.equal(check(withCounter(scBase, 5000000000), D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 5000000000 } })).code, 403);
  assert.equal(check(withCounter(scBase, 4000000000), D(CT, 'renew', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 4000000000 } })).ok, true);
  assert.equal(check(sc, D(CT, 'change', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 5000000000 } })).code, 403);
  assert.equal(check(sc, D(CT, 'change', 'masil_ceo', { conditions: 'x', terms: { fixedFeeKrw: 4000000000 } })).ok, true);
});

test('Q1 조건 없는 갱신은 현재 고정 피로 — 기본 상태(28억 > 10억) Masil 403, 판정 권한 바닥은 해지·보류와 같이 유지', () => {
  const s = project(B, []);
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo', { conditions: 'x' })).code, 403);
  assert.equal(check(s, D(CT, 'renew', 'group_ceo', { conditions: 'x' })).ok, true);
  assert.equal(check(s, D(CT, 'terminate', 'masil_ceo')).code, 403);
});

// ---- Q2 계약 권한상향(체결 뒤 필요 권한 상승) ----

const masilRenewed = [POLICY('contractLimit', 3000000000), FEE_OK('monthly_after'), PERF, D(CT, 'renew', 'masil_ceo')];

test('Q2 Fable-v-interview-NEW2 Masil 갱신 뒤 연 선지급 확인으로 그룹 CEO 대상 → 계약 권한상향 경고·작업, Masil 추인 403·다른 결정 409', () => {
  const ok = run(masilRenewed);
  assert.equal(ok.contract.status, 'renewed');
  assert.ok(!ok.contract.flags.elevate);
  const s = run([...masilRenewed, FEE_OK('annual_prepay')]);
  assert.equal(ct(s).effective.level, 2);
  assert.equal(s.contract.flags.elevate, true);
  const w = s.warnings.find((x) => x.kind === 'contract_elevate');
  assert.ok(w);
  assert.equal(w.itemId, CT);
  assert.match(w.text, /체결 뒤 사실이 바뀌어 필요한 승인권자가 그룹 CEO\/이사회/);
  assert.match(w.text, /고정 피 지급 전 상위 결재·그룹 보고/);
  const t = task(s, `elevation:${CT}`);
  assert.ok(t);
  assert.equal(t.kind, 'elevation');
  assert.equal(t.owner, 'group_ceo');
  assert.equal(t.itemId, CT);
  assert.equal(t.due, '2026-09-01');
  assert.equal(check(s, D(CT, 'renew', 'masil_ceo')).code, 403);
  assert.equal(check(s, D(CT, 'change', 'group_ceo', { terms: { fixedFeeKrw: 2000000000 } })).code, 409);
  assert.equal(check(s, D(CT, 'terminate', 'group_ceo')).code, 409);
  assert.equal(check(s, D(CT, 'renew', 'group_ceo', { terms: { fixedFeeKrw: 2000000000 } })).code, 409);
  assert.equal(check(s, D(CT, 'renew', 'group_ceo')).ok, true);
});

test('Q2 그룹 CEO 추인(renew, 조건 없음)으로 해제 — 체결 조건 그대로, 다시 결정 불가', () => {
  const r = run([...masilRenewed, FEE_OK('annual_prepay'), D(CT, 'renew', 'group_ceo')]);
  assert.equal(r.contract.status, 'renewed');
  assert.equal(r.contract.terms.fixedFeeKrw, 2800000000);
  assert.equal(r.contract.flags.elevate, false);
  assert.ok(!r.warnings.some((x) => x.kind === 'contract_elevate'));
  assert.ok(!task(r, `elevation:${CT}`));
  assert.ok(r.contract.log.some((l) => l.kind === 'ratified' && l.by === 'group_ceo'));
  assert.equal(check(r, D(CT, 'renew', 'group_ceo')).code, 409);
});

test('Q2 수락된 조건변경(changed_agreed)도 체결 권한보다 필요 권한이 오르면 상향, 추인 뒤 상태·합의 조건 유지', () => {
  const steps = [POLICY('contractLimit', 3000000000), FEE_OK('monthly_after'), PERF, D(CT, 'change', 'masil_ceo', { terms: { fixedFeeKrw: 2700000000 } }), DELIVER, ACCEPT];
  const a = run(steps);
  assert.equal(a.contract.status, 'changed_agreed');
  assert.ok(!a.contract.flags.elevate);
  const s = run([...steps, FEE_OK('annual_prepay')]);
  assert.equal(ct(s).effective.level, 2);
  assert.equal(s.contract.flags.elevate, true);
  assert.equal(task(s, `elevation:${CT}`).due, '2026-09-01');
  const r = run([...steps, FEE_OK('annual_prepay'), D(CT, 'renew', 'group_ceo')]);
  assert.equal(r.contract.status, 'changed_agreed');
  assert.equal(r.contract.terms.fixedFeeKrw, 2700000000);
  assert.equal(r.contract.flags.elevate, false);
});

test('Q2 한도 원복(10억) 결의로 상향, 사실이 되돌아오면 매 재생 계산으로 해제 / 자동 갱신·CEO 체결은 상향 없음', () => {
  const s = run([...masilRenewed, POLICY('contractLimit', 1000000000)]);
  assert.equal(s.contract.flags.elevate, true);
  assert.equal(task(s, `elevation:${CT}`).due, '2026-09-30');
  assert.equal(task(s, `elevation:${CT}`).owner, 'group_ceo');
  const back = run([...masilRenewed, FEE_OK('annual_prepay'), FEE_OK('monthly_after')]);
  assert.equal(back.contract.flags.elevate, false);
  const auto = run([T('2026-07-18')]);
  assert.equal(auto.contract.status, 'auto_renewed');
  assert.ok(!auto.contract.flags.elevate);
  const ceo = run([POLICY('contractLimit', 3000000000), FEE_OK('monthly_after'), PERF, D(CT, 'renew', 'group_ceo'), FEE_OK('annual_prepay')]);
  assert.ok(!ceo.contract.flags.elevate);
});

// ---- Q3 미확정 시나리오 해소 ----

test('Q3 Fable-v-interview-NEW1 미확정 예상 유출을 같은 날 확정으로 입력하면 시나리오 해소 — 이중 반영·R14 상향 없음, 기록 남김', () => {
  const s = run([OVERDUE, FEE_OK('monthly_after'), RF(OUT('2026-09-09', 2000000000, 'unconfirmed')), RF(OUT('2026-09-09', 2000000000))]);
  assert.equal(s.scenarioOverlays.length, 0);
  assert.deepEqual(uaDeps(s), []);
  assert.equal(lv(s, 'PLAN-012'), 1);
  assert.equal(lv(s, 'PLAN-019'), 1);
  assert.equal(check(s, D('PLAN-012', 'approve', 'masil_ceo')).ok, true);
  assert.equal(s.closedScenarios.length, 1);
  assert.equal(s.closedScenarios[0].scenario.date, '2026-09-09');
  assert.equal(s.closedScenarios[0].seq, 4);
  // 다른 날 확정 유출은 그 시나리오를 닫지 않는다
  const other = run([OVERDUE, FEE_OK('monthly_after'), RF(OUT('2026-09-09', 2000000000, 'unconfirmed')), RF(OUT('2026-09-10', 100000000))]);
  assert.equal(other.scenarioOverlays.length, 1);
  assert.equal(other.closedScenarios.length, 0);
});

test('Q3 Fable-v-core-b-NEW3 미확정 결제조건 변경을 같은 채널·일수로 확정하면 해소 — 되돌린 뒤 옛 시나리오가 살아나지 않음', () => {
  const s = run([OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 120, 'unconfirmed')), RF(TC(90, 120, 'confirmed'))]);
  assert.equal(s.scenarioOverlays.length, 0);
  assert.equal(s.closedScenarios.length, 1);
  assert.equal(s.closedScenarios[0].scenario.kind, 'terms_change');
  const back = run([OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 120, 'unconfirmed')), RF(TC(90, 120, 'confirmed')), RF(TC(120, 90, 'confirmed'))]);
  assert.deepEqual(back.judgments['PLAN-019'].dependsOn, []);
  assert.deepEqual(uaDeps(back), []);
  // 다른 일수로의 확정은 그 시나리오를 닫지 않는다
  const diff = run([OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 120, 'unconfirmed')), RF(TC(90, 100, 'confirmed'))]);
  assert.equal(diff.scenarioOverlays.length, 1);
  // 남은 시나리오의 승인권자 영향(G1): 확정 100일 위에서도 '120일까지 늘 수 있다'는 후보로 계속 평가 —
  // 확정 100일이면 Masil 대표인 PLAN-019 가 120일 대안 때문에 그룹 CEO(R14), Masil 승인 403
  const conf100 = run([OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 100, 'confirmed'))]);
  assert.equal(lv(conf100, 'PLAN-019'), 1);
  assert.equal(lv(diff, 'PLAN-019'), 2);
  assert.ok(uaDeps(diff).includes('PLAN-019'));
  assert.equal(check(diff, D('PLAN-019', 'approve', 'masil_ceo')).code, 403);
  assert.match(task(diff, UA_TASK).title, /PLAN-019/);
  // 기존 일수를 지금 일수(100)로 넣은 미확정 100→120 과 같은 판정
  const same = run([OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 100, 'confirmed')), RF(TC(100, 120, 'unconfirmed'))]);
  const levels = (s) => Object.fromEntries(Object.entries(s.judgments).map(([id, j]) => [id, j.effective.level]));
  assert.deepEqual(levels(diff), levels(same));
  assert.deepEqual(uaDeps(diff), uaDeps(same));
});

test('Q3 재무팀이 미확정 불리 정보 확인 작업을 완료하면 남은 시나리오를 모두 닫음, 새 시나리오가 오면 작업이 다시 열림', () => {
  const steps = [OVERDUE, FEE_OK('monthly_after'), RF(TC(90, 120, 'unconfirmed'))];
  const s = run(steps);
  const t = task(s, UA_TASK);
  assert.ok(t);
  assert.match(t.title, /확정 입력 또는 완료\(해당 없음\)로 해소/);
  assert.equal(lv(s, 'PLAN-019'), 2);
  const d = run([...steps, UA_DONE]);
  assert.equal(d.scenarioOverlays.length, 0);
  assert.deepEqual(uaDeps(d), []);
  assert.equal(lv(d, 'PLAN-019'), 1);
  assert.equal(d.closedScenarios.length, 1);
  assert.equal(d.closedScenarios[0].seq, 4);
  // 완료 뒤 새 미확정 시나리오 → 같은 작업이 다시 열리고 다시 완료할 수 있다
  const again = run([...steps, UA_DONE, RF(TC(90, 120, 'unconfirmed'))]);
  assert.equal(task(again, UA_TASK).status, 'open');
  assert.equal(check(again, UA_DONE).ok, true);
  const closed = run([...steps, UA_DONE, RF(TC(90, 120, 'unconfirmed')), UA_DONE]);
  assert.equal(closed.scenarioOverlays.length, 0);
  assert.equal(closed.closedScenarios.length, 2);
});

// ---- Q4 재전망 입력 규모 ----

test('Q4 GPT-N11 재전망 한 사건의 변경 항목은 20개까지(21개 422)', () => {
  const s = project(B, []);
  const many = (n) => E('finance.reforecast', { changes: Array.from({ length: n }, () => OUT('2026-08-03', 1000000)) });
  assert.equal(check(s, many(20)).ok, true);
  const r = check(s, many(21));
  assert.equal(r.code, 422);
  assert.match(r.message, /20개/);
  assert.equal(check(s, many(2500)).code, 422);
});

test('Q4 GPT-N11 반영된 유출·유입 금액 누적 합(절대값)이 10조원을 넘으면 422', () => {
  const tenT = RF(...Array.from({ length: 10 }, (_, i) => OUT(`2026-08-${String(3 + i).padStart(2, '0')}`, 1000000000000)));
  const s = run([tenT]);
  const one = check(s, RF(OUT('2026-08-20', 1)));
  assert.equal(one.code, 422);
  assert.match(one.message, /10조원/);
  assert.equal(check(s, RF({ kind: 'inflow', date: '2026-08-20', amountKrw: 1, certainty: 'confirmed', label: 'x' })).code, 422);
  // 미확정 유출도 대안 전망 계산에 들어가므로 같은 합에 센다
  assert.equal(check(s, RF(OUT('2026-08-20', 1, 'unconfirmed'))).code, 422);
  // 반영되지 않는 입력(그룹 지원 유입)·금액 없는 변경은 막지 않는다
  assert.equal(check(s, RF({ kind: 'inflow', date: '2026-08-20', amountKrw: 1, certainty: 'confirmed', source: 'group_support', label: 'x' })).ok, true);
  assert.equal(check(s, RF(TC(90, 120, 'confirmed'))).ok, true);
  // 한 사건 안에서 합이 넘어도 422
  assert.equal(check(project(B, []), RF(...Array.from({ length: 11 }, () => OUT('2026-08-03', 1000000000000)))).code, 422);
  const d = s.route.cash.days.find((x) => x.date === '2026-08-12');
  assert.ok(Number.isSafeInteger(d.closing));
});
