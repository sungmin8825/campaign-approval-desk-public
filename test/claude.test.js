const test = require('node:test');
const assert = require('node:assert/strict');
const AnthropicModule = require('@anthropic-ai/sdk');
const { makeClaudeLLM, DEFAULT_MODEL } = require('../src/ai/claude');
const { createLimiter } = require('../src/ai/limiter');

const Anthropic = AnthropicModule.default || AnthropicModule;
const messages = [{ role: 'system', content: '규칙' }, { role: 'user', content: '사실 목록' }];
const schema = { type: 'object', properties: { recommendation: { type: 'string' }, memo: { type: 'string' } }, required: ['recommendation', 'memo'], additionalProperties: false };

function fakeClient(respond) {
  const calls = [];
  return { calls, beta: { messages: { create: async (params) => { calls.push(params); return respond(params); } } } };
}

test('요청: Claude Opus 5.5, 거절 시 기본 대체 모델, JSON 스키마 출력, system 분리', async () => {
  const client = fakeClient(() => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"recommendation":"hold","memo":"x"}' }], usage: { input_tokens: 10, output_tokens: 5 } }));
  const llm = makeClaudeLLM({ client });
  const r = await llm(messages, { schema });
  assert.equal(r.ok, true);
  assert.equal(r.text, '{"recommendation":"hold","memo":"x"}');
  const p = client.calls[0];
  assert.equal(DEFAULT_MODEL, 'claude-opus-5-5');
  assert.equal(p.model, 'claude-opus-5-5');
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(p.fallbacks, 'default');
  assert.deepEqual(p.output_config.format, { type: 'json_schema', schema });
  assert.equal(p.system, '규칙');
  assert.deepEqual(p.messages, [{ role: 'user', content: '사실 목록' }]);
  assert.ok(p.max_tokens >= 4000);
});

test('거절(refusal)·길이 초과는 실패로 돌려 템플릿으로 대체되게 한다', async () => {
  const refused = makeClaudeLLM({ client: fakeClient(() => ({ model: 'm', stop_reason: 'refusal', content: [], stop_details: { category: 'cyber' } })) });
  assert.deepEqual(await refused(messages, { schema }), { ok: false, error: 'refusal:cyber', model: 'm' });
  const cut = makeClaudeLLM({ client: fakeClient(() => ({ model: 'm', stop_reason: 'max_tokens', content: [{ type: 'text', text: '{' }] })) });
  assert.equal((await cut(messages, { schema })).error, 'max_tokens');
});

test('오류는 종류별로 구분(인증·한도·연결)', async () => {
  const throwing = (err) => makeClaudeLLM({ client: fakeClient(() => { throw err; }) });
  const auth = new Anthropic.AuthenticationError(401, { type: 'error' }, 'bad key', new Headers());
  assert.equal((await throwing(auth)(messages, { schema })).error, 'auth');
  const rate = new Anthropic.RateLimitError(429, { type: 'error' }, 'slow down', new Headers());
  assert.equal((await throwing(rate)(messages, { schema })).error, 'rate_limited');
  const conn = new Anthropic.APIConnectionError({ message: 'down' });
  assert.equal((await throwing(conn)(messages, { schema })).error, 'network');
});

test('호출 상한: 작업 공간별·전체 하루 한도, 날짜가 바뀌면 초기화', () => {
  let today = '2026-11-10';
  const lim = createLimiter({ perWorkspace: 2, globalDaily: 3, today: () => today });
  assert.equal(lim.take('a'), true);
  assert.equal(lim.take('a'), true);
  assert.equal(lim.take('a'), false); // 작업 공간 한도
  assert.equal(lim.take('b'), true);
  assert.equal(lim.take('c'), false); // 전체 한도
  today = '2026-11-11';
  assert.equal(lim.take('a'), true);
  assert.deepEqual(lim.stats(), { day: '2026-11-11', used: 1, globalDaily: 3, perWorkspace: 2 });
});
