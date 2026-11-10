// 사건 제출: 현재 상태로 검증 → 기대 seq 로 기록 → 새 상태. 같은 요청키·동시 제출은 한 번만 반영.
const { project } = require('./project');
const { validateEvent } = require('./validate');

// 재생 예외 원문(내부 변수명·영어 예외문)은 응답에 싣지 않는다 — 원문은 서버 로그에만.
const REPLAY_FAILED = '처리할 수 없는 사건이에요 — 입력 값을 확인해 주세요';

async function loadState({ store, ws, baseline }) {
  const events = await store.listEvents(ws);
  return { events, state: project(baseline, events) };
}

async function submitEvent({ store, ws, baseline, event, sourceKind = '면접입력', expectedSeq = null }) {
  const { events, state } = await loadState({ store, ws, baseline });
  // 미리보기(해석) 뒤 다른 사건이 끼었으면 반영하지 않는다 — 검증·저장 모두 같은 기준 seq 로(append 가 기준 seq 를 다시 확인)
  if (expectedSeq != null && events.length !== expectedSeq) {
    return { ok: false, code: 409, error: '해석 뒤 다른 변경이 반영됐어요. 새 상태로 다시 해석해 주세요.', state };
  }
  const v = validateEvent(state, event);
  if (!v.ok) return { ok: false, code: v.code, error: v.message, state };
  const record = {
    requestKey: event.requestKey,
    at: new Date().toISOString(),
    bizDate: state.bizDate,
    type: event.type,
    actor: event.actor,
    sourceKind: event.sourceKind || sourceKind,
    payload: event.payload || {},
  };
  // 저장 전에 후보 사건을 넣어 재생해 본다 — 재생이 깨지는 사건은 저장하지 않는다.
  let next;
  try {
    next = project(baseline, [...events, { ...record, seq: events.length + 1 }]);
  } catch (err) {
    console.error(`사건 재생 실패(${event.type}): ${err.stack || err.message}`);
    return { ok: false, code: 422, error: REPLAY_FAILED, state };
  }
  const r = await store.append(ws, events.length, record);
  if (!r.ok) {
    // 그사이 다른 요청이 먼저 저장됐다 — 요청 전 상태가 아니라 다시 읽은 최신 상태를 돌려준다(화면이 낡은 상태로 덮이지 않게).
    const latest = (await loadState({ store, ws, baseline })).state;
    return { ok: false, code: 409, error: r.reason === 'duplicate' ? '이미 처리된 요청이에요.' : '다른 변경이 먼저 반영됐어요. 새 상태를 보고 다시 시도해 주세요.', state: latest };
  }
  return { ok: true, seq: r.seq, state: next };
}

// 반영 전 미리보기: 후보 사건을 넣었을 때 하회 구간·승인권자·계약·작업이 어떻게 바뀌는지.
function previewImpact(baseline, events, candidate) {
  const before = project(baseline, events);
  let after;
  try {
    after = project(baseline, [...events, { ...candidate, seq: events.length + 1, bizDate: before.bizDate }]);
  } catch (err) {
    console.error(`미리보기 재생 실패(${candidate.type}): ${err.stack || err.message}`);
    return { ok: false, error: REPLAY_FAILED };
  }
  const changed = [];
  for (const [id, j] of Object.entries(after.judgments)) {
    const b = before.judgments[id];
    if (b && b.effective.level !== j.effective.level) changed.push({ id, from: b.effective.level, to: j.effective.level });
  }
  const statusChanged = [];
  for (const [id, p] of Object.entries(after.plans)) {
    if (before.plans[id].status !== p.status) statusChanged.push({ id, from: before.plans[id].status, to: p.status });
  }
  const beforeTasks = new Set(before.tasks.map((t) => t.id));
  // 입력이 건드리는 가정 — 이미 그 가정 때문에 높은 쪽으로 올라가 있는 건은 '변화 없음'이 아니라 '이미 보수 반영'
  const p = candidate.payload || {};
  const touched = ['assumption.changed', 'gap.answered'].includes(candidate.type) ? [p.key || p.gapId] : null;
  // 전망·가정에 닿는 입력에만 보여 준다(의견·업무일 진행 등에는 목록을 붙이지 않음)
  const forecastInput = ['assumption.changed', 'gap.answered', 'finance.reforecast', 'policy.changed', 'plan.corrected', 'bundle.resubmitted'].includes(candidate.type);
  const related = (keys) => !touched || keys.some((k) => touched.includes(k) || (touched.includes('feeSchedule') && k === 'contractOutcome'));
  const alreadyConservative = !forecastInput ? [] : Object.entries(after.judgments)
    .filter(([id, j]) => j.effective.level > j.base.level && related(j.dependsOn) && !changed.some((c) => c.id === id))
    .map(([id, j]) => ({ id, base: j.base.level, effective: j.effective.level, dependsOn: j.dependsOn }));
  const sig = (ws) => ws.map((w) => `${w.start}~${w.end}`).join(',');
  const baseSig = sig(after.route.windows);
  const seen = new Set();
  const scenarios = [];
  for (const a of forecastInput ? after.route.alternatives || [] : []) {
    const s = sig(a.windows);
    if (s === baseSig || seen.has(s) || !related(a.key.split('+'))) continue;
    seen.add(s);
    scenarios.push({ key: a.key, label: a.value, windows: a.windows });
  }
  return {
    ok: true,
    windowsBefore: before.route.windows,
    windowsAfter: after.route.windows,
    changed,
    statusChanged,
    contract: { from: before.contract.status, to: after.contract.status },
    rejected: after.rejected.slice(before.rejected.length),
    // 이 입력으로 닫히는 미확정 시나리오(U3·K1 — 고른 해소 항목(sid)·서버 자동 규칙 결과를 반영 전에 보여 준다)
    closedScenarios: (after.closedScenarios || []).slice((before.closedScenarios || []).length)
      .map((x) => ({ ...x, sid: x.scenario && x.scenario.sid != null ? x.scenario.sid : null })),
    newTasks: after.tasks.filter((t) => !beforeTasks.has(t.id)).map((t) => t.title).slice(0, 10),
    bizDate: { from: before.bizDate, to: after.bizDate },
    alreadyConservative,
    scenarios: scenarios.slice(0, 6),
  };
}

module.exports = { loadState, submitEvent, previewImpact, REPLAY_FAILED };
