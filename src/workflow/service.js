// 사건 제출: 현재 상태로 검증 → 기대 seq 로 기록 → 새 상태. 같은 요청키·동시 제출은 한 번만 반영.
const { project } = require('./project');
const { validateEvent } = require('./validate');

async function loadState({ store, ws, baseline }) {
  const events = await store.listEvents(ws);
  return { events, state: project(baseline, events) };
}

async function submitEvent({ store, ws, baseline, event, sourceKind = '면접입력' }) {
  const { events, state } = await loadState({ store, ws, baseline });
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
    return { ok: false, code: 422, error: `처리할 수 없는 사건이에요: ${err.message}`, state };
  }
  const r = await store.append(ws, events.length, record);
  if (!r.ok) {
    return { ok: false, code: 409, error: r.reason === 'duplicate' ? '이미 처리된 요청이에요.' : '다른 변경이 먼저 반영됐어요. 새 상태를 보고 다시 시도해 주세요.', state };
  }
  return { ok: true, seq: r.seq, state: next };
}

module.exports = { loadState, submitEvent };
