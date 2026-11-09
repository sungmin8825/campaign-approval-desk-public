// Claude API(공식 SDK) — 판단 메모·사건 해석을 JSON 스키마로 받는다.
// 키(ANTHROPIC_API_KEY)는 AXHub 비밀 환경변수로만 넣고, 코드·로그에 남기지 않는다.
const AnthropicModule = require('@anthropic-ai/sdk');

const Anthropic = AnthropicModule.default || AnthropicModule;
const DEFAULT_MODEL = 'claude-opus-5-5';

function errorCode(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'auth';
  if (err instanceof Anthropic.PermissionDeniedError) return 'permission';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'network';
  if (err instanceof Anthropic.APIError) return `http_${err.status}`;
  return 'unknown';
}

// messages: [{role:'system', content}, {role:'user', content}] (memo.js 의 prompt 형식)
function makeClaudeLLM({
  client = new Anthropic({ timeout: 60000, maxRetries: 0 }),
  model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
  effort = 'medium',
} = {}) {
  return async function callClaude(messages, { schema } = {}) {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const rest = messages.filter((m) => m.role !== 'system');
    try {
      const res = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system,
        messages: rest,
        // 안전 분류기가 거절하면 서버가 권장 모델로 다시 실행한다.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
      });
      if (res.stop_reason === 'refusal') {
        const cat = res.stop_details && res.stop_details.category;
        return { ok: false, error: `refusal${cat ? `:${cat}` : ''}`, model: res.model };
      }
      if (res.stop_reason === 'max_tokens') return { ok: false, error: 'max_tokens', model: res.model };
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (!text) return { ok: false, error: 'empty', model: res.model };
      return { ok: true, text, model: res.model, usage: res.usage };
    } catch (err) {
      return { ok: false, error: errorCode(err), model };
    }
  };
}

function isConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

module.exports = { makeClaudeLLM, isConfigured, DEFAULT_MODEL };
