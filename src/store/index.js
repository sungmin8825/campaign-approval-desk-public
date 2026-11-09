const { createMemoryStore } = require('./memory');

function createStore({ databaseUrl } = {}) {
  if (databaseUrl) {
    const { createPgStore } = require('./pg');
    return createPgStore({ databaseUrl });
  }
  return createMemoryStore();
}

module.exports = { createStore };
