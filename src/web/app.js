const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { createStore } = require('../store');
const { loadRaw } = require('../data/load');
const { buildBaseline } = require('../workflow/project');
const { loadState, submitEvent } = require('../workflow/service');
const { validateEvent } = require('../workflow/validate');
const { ROLES } = require('../engine/policy');
const { view, decidable } = require('./view');
const { generateMemo } = require('../ai/memo');
const { parseEventText, PARSABLE } = require('../ai/parse');
const { previewImpact } = require('../workflow/service');
const { makeClaudeLLM, isConfigured, DEFAULT_MODEL } = require('../ai/claude');
const { createLimiter } = require('../ai/limiter');
const { limitedLLM } = require('../ai/budget');

const INTERNAL_TYPES = new Set(['ai.memo', 'ai.parse']);
// AI 기록·시스템 사건은 서버만 만든다
const isInternal = (type, actor) => actor === 'system' || INTERNAL_TYPES.has(type) || (typeof type === 'string' && type.startsWith('ai.'));

const COOKIE = 'ws';
const COOKIE_OPTS = 'Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000';
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const NO_WS = '작업 공간이 없어요. 화면을 새로고침해 주세요.';
const WS_CHANGED = '다른 탭에서 작업 공간을 초기화했어요. 새 상태를 불러왔어요 — 다시 확인해 주세요.';
const WS_MISSING = '화면이 오래됐어요. 새 상태를 불러왔어요 — 다시 확인해 주세요.';
const DUPLICATE = '이미 처리된 요청이에요.';

// 화면에 주는 작업 공간 세대 토큰(작업 공간 id 를 그대로 내보내지 않음)
const wsToken = (ws) => crypto.createHash('sha256').update(String(ws)).digest('hex').slice(0, 16);
// 요청키: 1~128자 글자(DB 색인 한도·로그 크기 보호)
const keyOk = (k) => typeof k === 'string' && k.length >= 1 && k.length <= 128;
const BAD_KEY = '요청키(1~128자 글자)가 필요해요.';

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) {
      try { return decodeURIComponent(v.join('=')); } catch (e) { return null; }
    }
  }
  return null;
}

// https 역프록시(AXHub) 뒤면 Secure 쿠키
function cookieFor(req, ws) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return `${COOKIE}=${encodeURIComponent(ws)}; ${COOKIE_OPTS}${req.secure || proto === 'https' ? '; Secure' : ''}`;
}

// 출처(스킴+호스트+포트) 정규화: 기본 포트(http 80·https 443)는 뺀다. 못 읽으면 null.
function normOrigin(v) {
  try {
    const u = new URL(String(v).trim());
    if (!['http:', 'https:'].includes(u.protocol) || !u.host) return null;
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch (e) { return null; }
}
const firstOf = (h) => String(h || '').split(',')[0].trim();

// 허용 출처: (a) 전달 스킴(X-Forwarded-Proto 첫 값, 없으면 http·https) + X-Forwarded-Host 첫 값,
// (b) 같은 스킴 + Host, (c) PUBLIC_ORIGIN(쉼표 목록). 전달 호스트 목록 전체는 믿지 않는다.
function allowedOrigins(req) {
  const proto = firstOf(req.headers['x-forwarded-proto']).toLowerCase();
  const schemes = ['http', 'https'].includes(proto) ? [proto] : ['http', 'https'];
  const hosts = [firstOf(req.headers['x-forwarded-host']), String(req.headers.host || '').trim()].filter(Boolean);
  const out = new Set();
  for (const s of schemes) for (const h of hosts) { const o = normOrigin(`${s}://${h}`); if (o) out.add(o); }
  for (const p of String(process.env.PUBLIC_ORIGIN || '').split(',')) { const o = normOrigin(p); if (o) out.add(o); }
  return out;
}

// 교차 사이트 변경 요청 차단: 브라우저가 밝힌 출처(Sec-Fetch-Site)를 먼저 보고, 없으면 Origin 을 허용 출처와 비교.
// 둘 다 없으면 브라우저가 아닌 도구(curl·시험)라 통과.
function sameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site === 'same-origin' || site === 'none';
  const origin = req.headers.origin;
  if (!origin) return true;
  const o = normOrigin(origin);
  return Boolean(o) && allowedOrigins(req).has(o);
}

function createApp({ store, baseline, ai = {} }) {
  const app = express();
  app.disable('x-powered-by');
  // 보안 헤더: 다른 사이트 프레임 금지·형식 추측 금지·CSP(인라인 스크립트 금지, 화면의 인라인 style 은 허용)
  app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CSP);
    next();
  });
  // 다른 사이트에서 보낸 변경 요청(숨은 폼 자동 제출 등)은 본문을 읽기 전에 막는다.
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || sameOrigin(req)) return next();
    return res.status(403).json({ error: '다른 사이트에서 보낸 요청은 받지 않아요.' });
  });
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
  const meta = (ws) => ({
    storeMode: store.mode,
    aiMode: llm ? 'ai' : 'template',
    aiModel: llm ? (process.env.ANTHROPIC_MODEL || DEFAULT_MODEL) : null,
    aiLimit: limiter.stats(),
    ws: ws ? wsToken(ws) : null,
  });

  // 작업 공간: 브라우저(쿠키)마다 따로. 새로 만드는 곳은 상태 조회와 초기화뿐이다(그 밖 요청이 작업 공간을 마구 만들지 않게).
  async function workspaceForState(req, res) {
    let ws = readCookie(req);
    if (!ws || !(await store.hasWorkspace(ws))) {
      ws = await store.createWorkspace();
      res.setHeader('Set-Cookie', cookieFor(req, ws));
    }
    return ws;
  }

  // 변경 요청: 유효한 작업 공간 쿠키가 없으면 401, 화면이 본 작업 공간 세대(expectedWs)가 없거나 다르면 409 + 새 상태.
  async function openWorkspace(req, res) {
    const ws = readCookie(req);
    if (!ws || !(await store.hasWorkspace(ws))) {
      res.status(401).json({ error: NO_WS });
      return null;
    }
    const expected = (req.body || {}).expectedWs;
    const missing = expected == null || expected === '';
    if (missing || expected !== wsToken(ws)) {
      const { state } = await loadState({ store, ws, baseline });
      res.status(409).json({ error: missing ? WS_MISSING : WS_CHANGED, state: view(state, meta(ws)) });
      return null;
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
      const ws = await workspaceForState(req, res);
      const { state } = await loadState({ store, ws, baseline });
      res.json(view(state, meta(ws)));
    } catch (err) { next(err); }
  });

  api.post('/events', async (req, res, next) => {
    try {
      const ws = await openWorkspace(req, res);
      if (!ws) return undefined;
      const { type, actor, payload, requestKey, sourceKind } = req.body || {};
      if (!keyOk(requestKey)) return res.status(422).json({ error: BAD_KEY });
      // AI 기록·시스템 사건은 서버만 만든다. AI 해석 반영은 /api/parse/:seq/apply 로만(서버에 남은 해석 그대로).
      if (isInternal(type, actor)) return res.status(403).json({ error: '내부 기록 사건은 직접 제출할 수 없어요.' });
      const kind = ['면접입력', '모의회신'].includes(sourceKind) ? sourceKind : '면접입력';
      const r = await submitEvent({ store, ws, baseline, event: { type, actor, payload, requestKey, sourceKind: kind } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta(ws)) });
      return res.json({ ok: true, seq: r.seq, state: view(r.state, meta(ws)) });
    } catch (err) { return next(err); }
  });

  // 반영 전 미리보기: 검증만 하고 기록하지 않는다(재전망 양식의 '이대로 반영' 전 확인용).
  api.post('/preview', async (req, res, next) => {
    try {
      const ws = await openWorkspace(req, res);
      if (!ws) return undefined;
      const { type, actor, payload } = req.body || {};
      if (isInternal(type, actor)) return res.status(403).json({ error: '내부 기록 사건은 미리볼 수 없어요.' });
      const { events, state } = await loadState({ store, ws, baseline });
      const event = { type, actor, payload, requestKey: 'preview', sourceKind: '면접입력' };
      const v = validateEvent(state, event);
      if (!v.ok) return res.status(v.code).json({ error: v.message });
      const preview = previewImpact(baseline, events, event);
      if (!preview.ok) return res.status(422).json({ error: preview.error });
      return res.json({ ok: true, preview });
    } catch (err) { return next(err); }
  });

  api.post('/workspace/reset', async (req, res, next) => {
    try {
      const ws = await store.createWorkspace();
      res.setHeader('Set-Cookie', cookieFor(req, ws));
      const { state } = await loadState({ store, ws, baseline });
      res.json(view(state, meta(ws)));
    } catch (err) { next(err); }
  });

  api.post('/items/:id/memo', async (req, res, next) => {
    try {
      const ws = await openWorkspace(req, res);
      if (!ws) return undefined;
      const body = req.body || {};
      if (body.requestKey != null && !keyOk(body.requestKey)) return res.status(422).json({ error: BAD_KEY });
      const { events, state } = await loadState({ store, ws, baseline });
      const id = req.params.id;
      if (!Object.prototype.hasOwnProperty.call(state.judgments, id)) return res.status(404).json({ error: `없는 대상: ${id}` });
      // 같은 요청키 재전송은 AI 를 부르기 전에 막는다(과금 보호)
      if (body.requestKey && events.some((e) => e.requestKey === body.requestKey)) return res.status(409).json({ error: DUPLICATE, state: view(state, meta(ws)) });
      if (body.judgmentVersion !== state.judgments[id].version) {
        return res.status(409).json({ error: '판정이 바뀌었어요. 새 판정으로 다시 만들어 주세요.', state: view(state, meta(ws)) });
      }
      if (!decidable(state, id)) return res.status(422).json({ error: '이미 결정이 끝난 건이라 메모를 만들지 않아요.', state: view(state, meta(ws)) });
      // 예산 보호: 실제 AI 호출(재시도 포함)마다 하루 상한을 차감 — 넘으면 템플릿으로 대체한다.
      const memo = await generateMemo(state, id, { llm: llm ? limitedLLM(llm, limiter, ws) : null });
      const r = await submitEvent({ store, ws, baseline, event: { type: 'ai.memo', actor: 'system', sourceKind: 'AI', requestKey: body.requestKey || `memo:${id}:${Date.now()}`, payload: memo } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta(ws)) });
      return res.json({ ok: true, memo, state: view(r.state, meta(ws)) });
    } catch (err) { return next(err); }
  });

  // 자유 문장 → 사건 해석(미리보기). 반영은 사람이 /api/events 로 확인 제출해야 한다.
  api.post('/parse', async (req, res, next) => {
    try {
      const ws = await openWorkspace(req, res);
      if (!ws) return undefined;
      const body = req.body || {};
      if (body.requestKey != null && !keyOk(body.requestKey)) return res.status(422).json({ error: BAD_KEY });
      const text = String(body.text || '').trim();
      if (!text) return res.status(422).json({ error: '해석할 문장을 입력해 주세요.' });
      if (text.length > 1000) return res.status(422).json({ error: '문장이 너무 길어요(1,000자 이내).' });
      const { events, state } = await loadState({ store, ws, baseline });
      // 같은 요청키 재전송은 AI 를 부르기 전에 막는다(과금 보호)
      if (body.requestKey && events.some((e) => e.requestKey === body.requestKey)) return res.status(409).json({ error: DUPLICATE, state: view(state, meta(ws)) });
      if (!llm) return res.status(503).json({ error: 'AI 가 연결되지 않아 해석할 수 없어요. 아래 양식으로 직접 입력해 주세요.', state: view(state, meta(ws)) });
      const parsed = await parseEventText(text, state, { llm: limitedLLM(llm, limiter, ws) });
      if (!parsed.ok && parsed.error === 'daily_limit') return res.status(429).json({ error: '오늘 AI 호출 한도를 다 썼어요. 아래 양식으로 직접 입력해 주세요.', state: view(state, meta(ws)) });
      const preview = parsed.ok && parsed.errors.length === 0 ? previewImpact(baseline, events, { ...parsed.event, requestKey: 'preview' }) : null;
      const record = { input: text, ok: parsed.ok, model: parsed.model || null, error: parsed.error || null, event: parsed.event || null, explanation: parsed.explanation || null, uncertain: parsed.uncertain || false, missing: parsed.missing || [], warnings: parsed.warnings || [], errors: parsed.errors || [] };
      const r = await submitEvent({ store, ws, baseline, event: { type: 'ai.parse', actor: 'system', sourceKind: 'AI', requestKey: body.requestKey || `parse:${Date.now()}`, payload: record } });
      return res.json({ ok: parsed.ok, parse: parsed, parseSeq: r.ok ? r.seq : null, preview, state: view(r.ok ? r.state : state, meta(ws)) });
    } catch (err) { return next(err); }
  });

  // AI 해석 반영: 클라이언트가 보낸 내용이 아니라 서버에 기록된 해석(불확실 낮춤 포함)을 그대로 제출한다.
  api.post('/parse/:seq/apply', async (req, res, next) => {
    try {
      const ws = await openWorkspace(req, res);
      if (!ws) return undefined;
      const seq = Number(req.params.seq);
      const { events, state } = await loadState({ store, ws, baseline });
      const rec = events.find((e) => e.seq === seq && e.type === 'ai.parse');
      if (!rec) return res.status(404).json({ error: '해석 기록을 찾지 못했어요.', state: view(state, meta(ws)) });
      const p = rec.payload;
      if (!p.ok || !p.event || (p.errors || []).length) return res.status(422).json({ error: '반영할 수 없는 해석이에요.', state: view(state, meta(ws)) });
      // 심층 방어: 기록에 남은 해석이라도 해석 대상 밖 종류(결재·AI 기록)나 시스템 행위자는 반영하지 않는다.
      if (!PARSABLE.includes(p.event.type) || !ROLES.includes(p.event.actor)) {
        return res.status(422).json({ error: '해석으로 반영할 수 없는 사건 종류예요(결재·AI 기록·시스템 사건은 사람이 직접 처리).', state: view(state, meta(ws)) });
      }
      if (events.length !== seq) return res.status(409).json({ error: '해석 뒤 다른 변경이 반영됐어요. 새 상태로 다시 해석해 주세요.', state: view(state, meta(ws)) });
      const r = await submitEvent({ store, ws, baseline, expectedSeq: seq, event: { type: p.event.type, actor: p.event.actor, payload: p.event.payload, requestKey: `parse-apply:${seq}`, sourceKind: '면접입력(AI 해석)' } });
      if (!r.ok) return res.status(r.code).json({ error: r.error, state: view(r.state, meta(ws)) });
      return res.json({ ok: true, seq: r.seq, state: view(r.state, meta(ws)) });
    } catch (err) { return next(err); }
  });

  app.use('/api', api);
  // 배포 뒤 브라우저가 옛 화면(app.js)을 캐시해 쓰지 않도록 매번 서버에 확인(ETag 로 바뀐 것만 내려받음).
  app.use(express.static(path.join(__dirname, '..', '..', 'public'), {
    setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
  }));
  // 오류 처리: 요청 잘못(4xx)은 그 코드와 한 줄 로그(본문은 찍지 않음), 서버 오류(5xx)만 일반 문구.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number(err.status || err.statusCode);
    if (status >= 400 && status < 500) {
      const msg = err.type === 'entity.parse.failed' ? '요청 형식(JSON)이 틀렸어요.'
        : err.type === 'entity.too.large' ? '요청이 너무 커요(256KB 이내).'
          : '요청을 처리할 수 없어요.';
      console.warn(`요청 오류 ${status} ${req.method} ${String(req.path).slice(0, 200)} ${err.type || err.name || ''}`.trim());
      return res.status(status).json({ error: msg });
    }
    console.error(err);
    return res.status(500).json({ error: '서버 오류가 났어요. 잠시 뒤 다시 시도해 주세요.' });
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
