// OpenAI 호환 /chat/completions 한 곳만 부른다. 키가 없으면 호출하지 않는다(템플릿 모드).
function config() {
  const baseUrl = process.env.LLM_BASE_URL;
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  return baseUrl && apiKey && model ? { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey, model } : null;
}

function isConfigured() {
  return Boolean(config());
}

async function callLLM(messages, { timeoutMs = 20000 } = {}) {
  const c = config();
  if (!c) return { ok: false, error: 'not_configured' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${c.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${c.apiKey}` },
      body: JSON.stringify({ model: c.model, messages, temperature: 0.2 }),
      signal: ctrl.signal,
    });
    if (!r.ok) return { ok: false, error: `http_${r.status}`, model: c.model };
    const body = await r.json();
    const text = body.choices && body.choices[0] && body.choices[0].message && body.choices[0].message.content;
    if (!text) return { ok: false, error: 'empty', model: c.model };
    return { ok: true, text, model: body.model || c.model };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'timeout' : 'network', model: c.model };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { callLLM, isConfigured };
