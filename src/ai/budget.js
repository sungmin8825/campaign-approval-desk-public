// 실제 AI 호출마다 하루 상한을 차감한다(재시도·재생성 포함). 상한을 넘으면 호출하지 않는다.
function limitedLLM(llm, limiter, ws) {
  if (!llm) return null;
  return async (messages, opts) => {
    if (!limiter.take(ws)) return { ok: false, error: 'daily_limit' };
    return llm(messages, opts);
  };
}

module.exports = { limitedLLM };
