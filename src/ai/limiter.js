// AI 호출 상한 — 공개 심사 앱이라 예산(API 크레딧)을 지킨다. 프로세스 메모리 기준, 날짜가 바뀌면 초기화.
function createLimiter({
  perWorkspace = Number(process.env.AI_PER_WORKSPACE_DAILY) || 30,
  globalDaily = Number(process.env.AI_GLOBAL_DAILY) || 120,
  today = () => new Date().toISOString().slice(0, 10),
} = {}) {
  let day = today();
  let used = 0;
  let perWs = new Map();
  const roll = () => {
    const d = today();
    if (d !== day) { day = d; used = 0; perWs = new Map(); }
  };
  return {
    take(ws) {
      roll();
      const n = perWs.get(ws) || 0;
      if (n >= perWorkspace || used >= globalDaily) return false;
      perWs.set(ws, n + 1);
      used += 1;
      return true;
    },
    stats() {
      roll();
      return { day, used, globalDaily, perWorkspace };
    },
  };
}

module.exports = { createLimiter };
