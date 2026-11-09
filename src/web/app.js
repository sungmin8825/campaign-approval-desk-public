const path = require('node:path');
const express = require('express');
const { createStore } = require('../store');
const { loadRaw } = require('../data/load');
const { buildBaseline } = require('../workflow/project');
const { loadState, submitEvent } = require('../workflow/service');
const { view } = require('./view');
const { generateMemo } = require('../ai/memo');
const { parseEventText } = require('../ai/parse');
const { previewImpact } = require('../workflow/service');
const { makeClaudeLLM, isConfigured, DEFAULT_MODEL } = require('../ai/claude');
const { createLimiter } = require('../ai/limiter');
const { limitedLLM } = require('../ai/budget');

const INTERNAL_TYPES = new Set(['ai.memo', 'ai.parse']);

const COOKIE = 'ws';
const COOKIE_OPTS = 'Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000';

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

function createApp({ store, baseline, ai = {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // 상태 확인은 DB 와 무관하게 즉시 응답한다(AXHub 60초 기동 규칙).
  app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));
  app.get('/readyz', (req, res) => {
    // 내부 오류 원문(DB 주소·계정 등)은 공개 응답에 싣지 않는다 — 원문은 서버 로그에만.
    res.json({ store: store.mode, ready: Boolean(store.ready), error: store.lastError ? '저장소 연결 실패' : null });
  });

  // AI: ANTHROPIC_API_KEY 가 있으면 Claude API, 없으면 템플릿(시연이 AI 장애로 멈추지 않게)
  const llm = ai.llm !== undefined ? ai.llm : (isConfigured() ? makeClaudeLLM() : null);
  const limiter = ai.limiter || createLimiter();
  const meta = () => ({
    storeMode: store.mode,
    aiMode: llm ? 'ai' : 'template',
    aiModel: llm ? (process.env.ANTHROPIC_MODEL || DEFAULT_MODEL) : null,
    aiLimit: limiter.stats(),
  });

  // 작업 공간: 브라우저(쿠키)마다 따로. 없거나 모르는 값이면 새로 만든다.
  async function workspace(req, res) {
    let ws = readCookie(req);
    if (!ws || !(await store.hasWorkspace(ws))) {
      ws = await store.createWorkspace();
      res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(ws)}; ${COOKIE_OPTS}`);
    }
    return ws;
  }

  const api = express.Router();
  api.use((req, res, next) => {
    if (!store.ready) return res.status(503).json({ error: '저장소를 준비하는 중이에요. 잠시 뒤 다시 시도해 주세요.' });
    return next();
  });

  api.get('/state', async (req, res, next) => {
    try {
      const ws = await workspace(req, res);
      const { state } = await loadState({ store, ws, baseline });
      res.json(view(state, meta()));
    } catch (err) { next(err); }
  });

  api.post('/events', async (req, res, next) => {
    try {
      const ws = await workspace(req, res);
      const { type, actor, payload, requestKey, sourceKind } = req.body || {};
      if (typeof requestKey !== 'string' || !requestKey) return res.status(422).json({ error: '요청키가 필요해요.' });
      // AI 기록·시스템 사건은 서버만 만든다. AI 해석 반영은 /api/parse/:seq/apply 로만(서버에 남은 해석 그대로).
      if (actor === 'system' || INTERNAL_TYPES.has(type)) return res.status(403).json({ error: '내부 기록 사건은 직접 제출할 수 없어요.' });
      const kind = ['면접입력', '모의회신'].includes(sourceKind) ? sourceKind : '면접입력';
      const r = await submitEvent({ store, ws, baseline, event: { type, actor, payload, requestKey, sourceKind: kind } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta()) });
      return res.json({ ok: true, seq: r.seq, state: view(r.state, meta()) });
    } catch (err) { return next(err); }
  });

  api.post('/workspace/reset', async (req, res, next) => {
    try {
      const ws = await store.createWorkspace();
      res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(ws)}; ${COOKIE_OPTS}`);
      const { state } = await loadState({ store, ws, baseline });
      res.json(view(state, meta()));
    } catch (err) { next(err); }
  });

  api.post('/items/:id/memo', async (req, res, next) => {
    try {
      const ws = await workspace(req, res);
      const { state } = await loadState({ store, ws, baseline });
      const id = req.params.id;
      if (!Object.prototype.hasOwnProperty.call(state.judgments, id)) return res.status(404).json({ error: `없는 대상: ${id}` });
      if ((req.body || {}).judgmentVersion !== state.judgments[id].version) {
        return res.status(409).json({ error: '판정이 바뀌었어요. 새 판정으로 다시 만들어 주세요.', state: view(state, meta()) });
      }
      // 예산 보호: 실제 AI 호출(재시도 포함)마다 하루 상한을 차감 — 넘으면 템플릿으로 대체한다.
      const memo = await generateMemo(state, id, { llm: llm ? limitedLLM(llm, limiter, ws) : null });
      const r = await submitEvent({ store, ws, baseline, event: { type: 'ai.memo', actor: 'system', sourceKind: 'AI', requestKey: req.body.requestKey || `memo:${id}:${Date.now()}`, payload: memo } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta()) });
      return res.json({ ok: true, memo, state: view(r.state, meta()) });
    } catch (err) { return next(err); }
  });

  // 자유 문장 → 사건 해석(미리보기). 반영은 사람이 /api/events 로 확인 제출해야 한다.
  api.post('/parse', async (req, res, next) => {
    try {
      const ws = await workspace(req, res);
      const text = String((req.body || {}).text || '').trim();
      if (!text) return res.status(422).json({ error: '해석할 문장을 입력해 주세요.' });
      if (text.length > 1000) return res.status(422).json({ error: '문장이 너무 길어요(1,000자 이내).' });
      const { events, state } = await loadState({ store, ws, baseline });
      if (!llm) return res.status(503).json({ error: 'AI 가 연결되지 않아 해석할 수 없어요. 아래 양식으로 직접 입력해 주세요.', state: view(state, meta()) });
      const parsed = await parseEventText(text, state, { llm: limitedLLM(llm, limiter, ws) });
      if (!parsed.ok && parsed.error === 'daily_limit') return res.status(429).json({ error: '오늘 AI 호출 한도를 다 썼어요. 아래 양식으로 직접 입력해 주세요.', state: view(state, meta()) });
      const preview = parsed.ok && parsed.errors.length === 0 ? previewImpact(baseline, events, { ...parsed.event, requestKey: 'preview' }) : null;
      const record = { input: text, ok: parsed.ok, model: parsed.model || null, error: parsed.error || null, event: parsed.event || null, explanation: parsed.explanation || null, uncertain: parsed.uncertain || false, missing: parsed.missing || [], warnings: parsed.warnings || [], errors: parsed.errors || [] };
      const r = await submitEvent({ store, ws, baseline, event: { type: 'ai.parse', actor: 'system', sourceKind: 'AI', requestKey: (req.body || {}).requestKey || `parse:${Date.now()}`, payload: record } });
      return res.json({ ok: parsed.ok, parse: parsed, parseSeq: r.ok ? r.seq : null, preview, state: view(r.ok ? r.state : state, meta()) });
    } catch (err) { return next(err); }
  });

  // AI 해석 반영: 클라이언트가 보낸 내용이 아니라 서버에 기록된 해석(불확실 낮춤 포함)을 그대로 제출한다.
  api.post('/parse/:seq/apply', async (req, res, next) => {
    try {
      const ws = await workspace(req, res);
      const seq = Number(req.params.seq);
      const { events, state } = await loadState({ store, ws, baseline });
      const rec = events.find((e) => e.seq === seq && e.type === 'ai.parse');
      if (!rec) return res.status(404).json({ error: '해석 기록을 찾지 못했어요.', state: view(state, meta()) });
      const p = rec.payload;
      if (!p.ok || !p.event || (p.errors || []).length) return res.status(422).json({ error: '반영할 수 없는 해석이에요.', state: view(state, meta()) });
      if (events.length !== seq) return res.status(409).json({ error: '해석 뒤 다른 변경이 반영됐어요. 새 상태로 다시 해석해 주세요.', state: view(state, meta()) });
      const r = await submitEvent({ store, ws, baseline, expectedSeq: seq, event: { type: p.event.type, actor: p.event.actor, payload: p.event.payload, requestKey: `parse-apply:${seq}`, sourceKind: '면접입력(AI 해석)' } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta()) });
      return res.json({ ok: true, seq: r.seq, state: view(r.state, meta()) });
    } catch (err) { return next(err); }
  });

  app.use('/api', api);
  // 배포 뒤 브라우저가 옛 화면(app.js)을 캐시해 쓰지 않도록 매번 서버에 확인(ETag 로 바뀐 것만 내려받음).
  app.use(express.static(path.join(__dirname, '..', '..', 'public'), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: '서버 오류가 났어요. 잠시 뒤 다시 시도해 주세요.' });
  });
  return app;
}

let cachedBaseline = null;
function getBaseline() {
  if (!cachedBaseline) cachedBaseline = buildBaseline(loadRaw());
  return cachedBaseline;
}

function start({ port = Number(process.env.PORT) || 3000, store = createStore({ databaseUrl: process.env.DATABASE_URL }), ai } = {}) {
  const baseline = getBaseline(); // 원본 읽기·기준 성과 계산은 시작 시 1회
  const app = createApp({ store, baseline, ai });
  return new Promise((resolve) => {
    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`listening on ${server.address().port} (store: ${store.mode})`);
      resolve(server);
    });
    // 저장소 초기화는 listen 뒤 배경에서. 실패해도 /healthz 는 살아 있다.
    store.init().catch((err) => console.error(`저장소 초기화 실패: ${err.message}`));
  });
}

module.exports = { createApp, start };
