const test = require('node:test');
const assert = require('node:assert/strict');
const { createStore } = require('../src/store');

function ev(requestKey, type = 'clock.advanced') {
  return { requestKey, at: '2026-11-10T00:00:00Z', bizDate: '2026-07-01', type, actor: 'finance', sourceKind: '면접입력', payload: {} };
}

test('메모리 저장소: 첫 사건은 seq 1', async () => {
  const store = createStore({});
  assert.equal(store.mode, 'memory');
  await store.init();
  const ws = await store.createWorkspace();
  const r = await store.append(ws, 0, ev('k1'));
  assert.deepEqual(r, { ok: true, seq: 1 });
  const events = await store.listEvents(ws);
  assert.equal(events.length, 1);
  assert.equal(events[0].seq, 1);
  assert.equal(events[0].requestKey, 'k1');
});

test('같은 요청키는 한 번만 반영', async () => {
  const store = createStore({});
  const ws = await store.createWorkspace();
  await store.append(ws, 0, ev('k1'));
  const r = await store.append(ws, 1, ev('k1'));
  assert.deepEqual(r, { ok: false, reason: 'duplicate' });
  assert.equal((await store.listEvents(ws)).length, 1);
});

test('기대 seq 가 다르면 충돌', async () => {
  const store = createStore({});
  const ws = await store.createWorkspace();
  await store.append(ws, 0, ev('k1'));
  const r = await store.append(ws, 0, ev('k2'));
  assert.deepEqual(r, { ok: false, reason: 'conflict' });
});

test('작업 공간끼리 사건이 섞이지 않음', async () => {
  const store = createStore({});
  const a = await store.createWorkspace();
  const b = await store.createWorkspace();
  assert.notEqual(a, b);
  await store.append(a, 0, ev('k1'));
  assert.equal((await store.listEvents(b)).length, 0);
  const r = await store.append(b, 0, ev('k1'));
  assert.deepEqual(r, { ok: true, seq: 1 });
});
