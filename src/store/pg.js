const crypto = require('node:crypto');

const DDL = `
CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS events (
  workspace_id text NOT NULL,
  seq integer NOT NULL,
  request_key text,
  at timestamptz NOT NULL,
  biz_date date NOT NULL,
  type text NOT NULL,
  actor text,
  source_kind text,
  payload jsonb NOT NULL,
  PRIMARY KEY (workspace_id, seq),
  UNIQUE (workspace_id, request_key)
);`;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} 시간 초과(${ms}ms)`)), ms);
    }),
  ]);
}

function toEvent(row) {
  return {
    seq: row.seq,
    requestKey: row.request_key,
    at: row.at instanceof Date ? row.at.toISOString() : row.at,
    bizDate: row.biz_date instanceof Date ? row.biz_date.toISOString().slice(0, 10) : String(row.biz_date).slice(0, 10),
    type: row.type,
    actor: row.actor,
    sourceKind: row.source_kind,
    payload: row.payload,
  };
}

function createPgStore({ databaseUrl, Pool = require('pg').Pool, initTimeoutMs = 10000, retries = 3 }) {
  // AXHub DB 는 SSL 을 쓰지 않는다(sslmode=disable).
  const pool = new Pool({ connectionString: databaseUrl, ssl: false, max: 5 });
  const store = {
    mode: 'pg',
    ready: false,
    lastError: null,
    async init() {
      for (let attempt = 1; attempt <= retries; attempt += 1) {
        try {
          await withTimeout(pool.query(DDL), initTimeoutMs, 'DB 초기화');
          store.ready = true;
          store.lastError = null;
          return;
        } catch (err) {
          store.lastError = err.message;
          if (attempt === retries) throw err;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    },
    async createWorkspace() {
      const id = crypto.randomUUID();
      await pool.query('INSERT INTO workspaces (id) VALUES ($1)', [id]);
      return id;
    },
    async hasWorkspace(ws) {
      const r = await pool.query('SELECT 1 FROM workspaces WHERE id = $1', [ws]);
      return r.rowCount > 0;
    },
    async listEvents(ws) {
      // date 를 JS Date 로 받으면 시간대 변환으로 하루가 밀린다 → 문자열로 읽는다.
      const r = await pool.query(
        `SELECT seq, request_key, at, biz_date::text AS biz_date, type, actor, source_kind, payload
         FROM events WHERE workspace_id = $1 ORDER BY seq`,
        [ws],
      );
      return r.rows.map(toEvent);
    },
    async close() {
      await pool.end();
    },
    async append(ws, expectedSeq, event) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [ws]);
        if (event.requestKey) {
          const dup = await client.query('SELECT 1 FROM events WHERE workspace_id = $1 AND request_key = $2', [ws, event.requestKey]);
          if (dup.rowCount > 0) {
            await client.query('ROLLBACK');
            return { ok: false, reason: 'duplicate' };
          }
        }
        const cur = await client.query('SELECT COALESCE(MAX(seq), 0) AS n FROM events WHERE workspace_id = $1', [ws]);
        if (Number(cur.rows[0].n) !== expectedSeq) {
          await client.query('ROLLBACK');
          return { ok: false, reason: 'conflict' };
        }
        const seq = expectedSeq + 1;
        await client.query(
          `INSERT INTO events (workspace_id, seq, request_key, at, biz_date, type, actor, source_kind, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [ws, seq, event.requestKey || null, event.at, event.bizDate, event.type, event.actor || null, event.sourceKind || null, JSON.stringify(event.payload || {})],
        );
        await client.query('COMMIT');
        return { ok: true, seq };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        if (err.code === '23505') return { ok: false, reason: 'duplicate' };
        throw err;
      } finally {
        client.release();
      }
    },
  };
  return store;
}

module.exports = { createPgStore, DDL };
