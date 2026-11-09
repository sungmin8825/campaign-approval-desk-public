const crypto = require('node:crypto');

function createMemoryStore() {
  const spaces = new Map();
  return {
    mode: 'memory',
    ready: true,
    async init() {},
    async createWorkspace() {
      const id = crypto.randomUUID();
      spaces.set(id, []);
      return id;
    },
    async hasWorkspace(ws) {
      return spaces.has(ws);
    },
    async listEvents(ws) {
      return (spaces.get(ws) || []).map((e) => ({ ...e }));
    },
    async append(ws, expectedSeq, event) {
      if (!spaces.has(ws)) spaces.set(ws, []);
      const list = spaces.get(ws);
      if (event.requestKey && list.some((e) => e.requestKey === event.requestKey)) {
        return { ok: false, reason: 'duplicate' };
      }
      if (list.length !== expectedSeq) return { ok: false, reason: 'conflict' };
      const seq = list.length + 1;
      list.push({ ...event, seq });
      return { ok: true, seq };
    },
  };
}

module.exports = { createMemoryStore };
