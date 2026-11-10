const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { buildFacts, validateNumbers, generateMemo } = require('../src/ai/memo');

const B = buildBaseline(loadRaw());
const s = project(B, []);

test('사실 목록: 요청액·승인권자·하회 구간·인플루언서 순위가 출처와 함께', () => {
  const facts = buildFacts(s, 'PLAN-001');
  const keys = facts.map((f) => f.key);
  for (const k of ['amount', 'authority', 'settlement', 'window', 'rankProfit', 'realRoas']) assert.ok(keys.includes(k), k);
  assert.ok(facts.every((f) => f.source));
  assert.equal(facts.find((f) => f.key === 'amount').display, '18,962,703원');
});

test('숫자 검증: 사실에 없는 숫자는 걸러낸다', () => {
  const facts = buildFacts(s, 'PLAN-001');
  assert.equal(validateNumbers('요청액 18,962,703원, 하회 구간 2026-07-21~2026-08-21.', facts).ok, true);
  const bad = validateNumbers('예상 손실은 3억원이다.', facts);
  assert.equal(bad.ok, false);
  assert.ok(bad.unknown.includes('3'));
});

test('T16 AI 미연결 → 템플릿 메모, 숫자는 모두 사실 안에', async () => {
  const m = await generateMemo(s, 'PLAN-001', { llm: null });
  assert.equal(m.mode, 'template');
  assert.equal(validateNumbers(m.text, buildFacts(s, 'PLAN-001')).ok, true);
  assert.ok(['approve', 'reduce', 'conditional', 'hold', 'reject'].includes(m.recommendation));
});

test('T15 AI 가 사실에 없는 숫자를 쓰면 두 번까지 시도 후 템플릿으로 대체하고 거부 기록', async () => {
  let calls = 0;
  const llm = async () => { calls += 1; return { ok: true, model: 'fake', text: JSON.stringify({ recommendation: 'reject', memo: '이 캠페인은 3억원 손실이 예상된다.' }) }; };
  const m = await generateMemo(s, 'PLAN-001', { llm });
  assert.equal(calls, 2);
  assert.equal(m.mode, 'template');
  // rulings5 F6: 숫자 거부 사유에 앞뒤 6자 맥락(재시도 때 자리를 알 수 있게)
  assert.ok(m.aiRejected && m.aiRejected.unknown.includes('3 (…캠페인은 3억원 손실이…)'), String(m.aiRejected && m.aiRejected.unknown));
});

test('AI 가 사실 키만 쓰면 AI 메모로 채택(서버가 값으로 바꿈)', async () => {
  const llm = async () => ({ ok: true, model: 'fake-model', text: '```json\n{"recommendation":"reject","memo":"요청액 {{amount}}. PLAN-001 은 집행일이 하회 구간 안이라 {{authority}} 결재(R4). 실질 공헌이익 {{rankProfit}}."}\n```' });
  const m = await generateMemo(s, 'PLAN-001', { llm });
  assert.equal(m.mode, 'ai');
  assert.match(m.text, /요청액 18,962,703원/);
  assert.deepEqual(m.keysUsed, ['amount', 'authority', 'rankProfit']);
  assert.equal(m.model, 'fake-model');
  assert.equal(m.recommendation, 'reject');
  assert.equal(m.valid, true);
});

test('AI 호출 실패 → 템플릿, 실패 사유 기록', async () => {
  const m = await generateMemo(s, 'CT-INF-001', { llm: async () => ({ ok: false, error: 'timeout' }) });
  assert.equal(m.mode, 'template');
  assert.equal(m.aiError, 'timeout');
});
