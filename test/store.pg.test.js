// 실제 PostgreSQL 로 저장소를 시험한다. TEST_DATABASE_URL 이 있을 때만 돈다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPgStore } = require('../src/store/pg');

const url = process.env.TEST_DATABASE_URL;

function ev(requestKey) {
  return { requestKey, at: '2026-11-10T00:00:00Z', bizDate: '2026-07-01', type: 'clock.advanced', actor: 'finance', sourceKind: '면접입력', payload: { to: '2026-07-02' } };
}

test('pg 저장소: 빈 DB 초기화·추가·중복·충돌·작업공간 분리', { skip: !url && 'TEST_DATABASE_URL 없음' }, async () => {
  const store = createPgStore({ databaseUrl: url });
  await store.init();
  await store.init(); // 두 번 불러도 안전
  assert.equal(store.ready, true);
  const a = await store.createWorkspace();
  const b = await store.createWorkspace();
  assert.deepEqual(await store.append(a, 0, ev('k1')), { ok: true, seq: 1 });
  assert.deepEqual(await store.append(a, 1, ev('k1')), { ok: false, reason: 'duplicate' });
  assert.deepEqual(await store.append(a, 0, ev('k2')), { ok: false, reason: 'conflict' });
  const list = await store.listEvents(a);
  assert.equal(list.length, 1);
  assert.equal(list[0].bizDate, '2026-07-01');
  assert.deepEqual(list[0].payload, { to: '2026-07-02' });
  assert.equal((await store.listEvents(b)).length, 0);
  assert.equal(await store.hasWorkspace(a), true);
  await store.close();
});
