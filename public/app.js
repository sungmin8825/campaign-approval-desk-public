/* 캠페인 승인 데스크 — 화면. 서버 상태(/api/state)를 그리고, 모든 변경은 사건(/api/events)으로 보낸다. */
(function () {
  'use strict';

  const AUTH = { marketing: 0, masil_ceo: 1, group_ceo: 2 };
  const ROLE_LABEL = { marketing: '마케팅팀', masil_ceo: 'Masil 대표', group_ceo: '그룹 CEO/이사회', finance: '재무팀', contract_mgr: '계약 담당' };
  const LV = ['마케팅팀', 'Masil 대표', '그룹 CEO/이사회'];
  const STATUS = {
    pending: '결재대기', approved: '승인', conditional: '조건부승인', rejected: '거절', hold: '보류', confirmed: '확정', auto_confirmed: '자동확정',
  };
  const CSTATUS = {
    received: '통보접수', pending: '검토(보류)', notice_pending: '통보 준비', negotiating: '협상중', effect_unknown: '계약효력 미확인',
    renewed: '갱신 체결', changed_agreed: '조건변경 체결', terminated: '해지확정(8/31 만료)', auto_renewed: '자동갱신(권한 미경유)',
  };
  const CDECISION = { renew: '갱신 승인', change: '조건변경 제안', terminate: '해지 결정', hold: '보류' };
  // 계약 결정의 최소 권한(R3: 연 고정 피 한도 이하도 Masil 대표) — 그 아래 역할에는 결정 양식을 열지 않는다
  const CONTRACT_MIN_LEVEL = 1;
  const FEE_RECHECK = '제안·체결 금액으로 승인권자를 다시 확인해요';
  // 상대 회신(통보 도달)을 기다리는 계약 상태 — 끝난 결정이 아니다
  const CWAITING = new Set(['notice_pending', 'negotiating']);
  const CWAIT_TEXT = '상대 회신(통보 도달) 대기 중 — 회신이 오면 다시 결정해요';
  const REPLY = { accept: '수락', reject: '거절', counter: '역제안', no_reply: '무응답' };
  const TASK_STATUS = { open: '열림', in_progress: '진행', done: '완료', cancelled: '취소', overdue: '지연' };
  const MAX_KRW = 1000000000000; // 금액 상한 1조원(서버와 같은 기준)
  const HORIZON = { start: '2026-07-01', end: '2026-09-30' };

  let data = null;
  let role = safeGet('role') || 'group_ceo';
  let selected = null; // 결재함에서 고른 건
  let inboxScope = 'mine';
  let parseResult = null; // 자유 문장 해석 결과(미리보기)
  let rfPreview = null; // 재전망 반영 전 확인(미리보기)
  let rbRows = 1; // 재상신 양식 행 수(최대 5)
  let busy = false; // 요청 중에는 다른 변경을 받지 않는다(연타 방지)

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 무시 */ } }

  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (n) => (n == null ? '—' : `${Math.round(n).toLocaleString('ko-KR')}원`);
  const eok = (n) => (n == null ? '—' : `${(n / 1e8).toFixed(1)}억원`);
  const pct = (x, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
  const num = (x, d = 2) => (x == null ? '—' : Number(x).toFixed(d));
  const md = (iso) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : '—');
  const lvBadge = (lv) => `<span class="b lv${lv}">${LV[lv]}</span>`;
  const rid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `r${Date.now()}${Math.random()}`);
  const n = (s) => ($(s) && $(s).value !== '' ? Number($(s).value) : undefined);
  const win = (ws) => (ws && ws.length ? ws.map((w) => `${md(w.start)}~${md(w.end)} 최저 ${eok(w.minBalance)}`).join(', ') : '하회 없음');
  // 받침이 있으면 '으로', 없거나 ㄹ 받침이면 '로'
  function ro(word) {
    const ch = word.charCodeAt(word.length - 1);
    if (ch < 0xac00 || ch > 0xd7a3) return `${word}로`;
    const jong = (ch - 0xac00) % 28;
    return `${word}${jong === 0 || jong === 8 ? '로' : '으로'}`;
  }

  function toast(msg, err) {
    const el = document.createElement('div');
    el.className = `t${err ? ' err' : ''}`;
    el.textContent = msg;
    $('#toast').appendChild(el);
    setTimeout(() => el.remove(), err ? 7000 : 3500);
  }

  // 작업 공간이 바뀌면(다른 탭 초기화 등) 이 화면에만 있던 임시 상태는 버린다.
  // 고른 건은 새 상태에도 있으면 그대로 둔다(U2 — 같은 건을 다시 확인하게).
  function setData(s) {
    if (data && data.meta.ws !== s.meta.ws) {
      parseResult = null; rfPreview = null; rbRows = 1;
      const still = selected && ((s.contract && s.contract.id === selected) || (s.plans || []).some((p) => p.id === selected));
      if (!still) selected = null;
    }
    data = s;
  }

  async function reload() {
    const r = await fetch('/api/state');
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.meta) { toast(body.error || '불러오기 실패', true); return false; }
    setData(body);
    return true;
  }

  async function load() {
    if (await reload()) render();
  }

  // 응답 state 는 같은 작업 공간이고 더 새것(seq 같거나 큼)일 때만 쓴다. 아니면 서버에서 다시 읽는다.
  async function adopt(s) {
    if (!s || !s.meta) return;
    if (!data || (s.meta.ws === data.meta.ws && s.meta.seq >= data.meta.seq)) { setData(s); return; }
    await reload();
  }

  // 모든 변경 요청: 하나씩만, 작업 공간 세대(expectedWs)를 함께 보낸다.
  async function post(url, body, lock) {
    if (busy) return null;
    busy = true;
    const btns = lock ? (lock.tagName === 'BUTTON' ? [lock] : Array.from(lock.querySelectorAll('button'))).filter((b) => !b.disabled) : [];
    btns.forEach((b) => { b.disabled = true; });
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, expectedWs: data && data.meta ? data.meta.ws : undefined }),
      });
      const b = await r.json().catch(() => ({}));
      if (r.status === 401) await reload(); // 작업 공간이 없어짐 — 새로 받아 온다
      else await adopt(b.state);
      return { ok: r.ok, status: r.status, body: b };
    } catch (e) {
      toast('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
      return null;
    } finally {
      busy = false;
      btns.forEach((b) => { b.disabled = false; });
    }
  }

  async function send(type, payload, okMsg, opts = {}) {
    const res = await post('/api/events', { type, actor: opts.actor || role, payload, requestKey: rid(), sourceKind: opts.sourceKind }, opts.lock);
    if (!res) return false;
    if (!res.ok) { toast(res.body.error || '처리하지 못했어요.', true); render({ keep: true }); return false; }
    toast(okMsg || '반영했어요.');
    render();
    return true;
  }

  // 양식 하나 안의 입력 검사(min·max·required 등) — 막히면 그 칸에 안내를 띄운다.
  function validIn(scope) {
    if (!scope) return true;
    for (const el of scope.querySelectorAll('input, select, textarea')) {
      if (el.disabled) continue;
      if (!el.checkValidity()) { el.reportValidity(); return false; }
    }
    return true;
  }
  function need(el, msg) {
    if (!el) return false;
    el.setCustomValidity(msg);
    el.reportValidity();
    el.addEventListener('input', () => el.setCustomValidity(''), { once: true });
    return false;
  }

  // ---------- 공통 ----------
  function flagBadges(p) {
    const f = p.flags || {};
    const out = [];
    if (f.stale) out.push('<span class="b warn">낡음·재판정</span>');
    if (p.judgment && p.judgment.dependsOn.length) out.push('<span class="b asm">가정 의존</span>');
    if (f.elevate) out.push('<span class="b bad">권한상향·집행동결</span>');
    if (f.amended) out.push('<span class="b bad">변경 재승인 필요·집행동결</span>');
    if (f.heldFrozen && !f.elevate && !f.amended) out.push(`<span class="b warn">보류·집행동결${p.heldLevel != null ? `(${esc(LV[p.heldLevel])} 이상만 해제)` : ''}</span>`);
    if (f.postExecution) out.push('<span class="b warn">집행 뒤 변경 — 사후 재승인</span>');
    if (f.blocked) out.push('<span class="b bad">집행차단</span>');
    if (f.violation) out.push('<span class="b bad">통제위반</span>');
    if (f.unauthorized && !f.violation) out.push('<span class="b warn">권한 미경유</span>');
    if (f.autoOriginal) out.push('<span class="b warn">원안 자동확정</span>');
    if (agreementStale(p)) out.push('<span class="b warn">이전 조건 합의(무효)</span>');
    if (p.corrected) out.push('<span class="b mock">정정됨</span>');
    return out.join('');
  }

  function contractBadges(c) {
    const f = c.flags || {};
    const out = [];
    if (f.elevate) out.push('<span class="b bad">권한상향(체결 뒤)</span>');
    if (c.lateNotice || f.lateNotice) out.push('<span class="b warn">기한 뒤 통보 도달</span>');
    return out.join('');
  }

  // 상대 합의가 그 뒤 바뀐 조건의 것인가(서버 값이 없으면 조건 판으로 계산, 판이 없으면 현재로 봄)
  function agreementStale(p) {
    const a = p.agreement;
    if (!a) return false;
    if (typeof a.stale === 'boolean') return a.stale;
    return a.termsRev != null && p.termsRev != null && a.termsRev !== p.termsRev;
  }

  // 에이전시 역제안: 서버가 contract.counter 를 주면 그것을, 없으면 마지막 결정 뒤 회신 기록에서
  function counterOf(c) {
    if (c.counter !== undefined) return c.counter;
    const log = c.log || [];
    for (let i = log.length - 1; i >= 0; i -= 1) {
      if (log[i].kind === 'decision') return null;
      if (log[i].kind === 'reply') return log[i].reply === 'counter' ? log[i].terms : null;
    }
    return null;
  }

  function statusText(p) { return STATUS[p.status] || p.status; }

  function isOpen(p) { return ['pending', 'hold'].includes(p.status) || Boolean(p.flags && (p.flags.elevate || p.flags.amended)); }
  function contractOpen(c) { return ['received', 'pending', 'effect_unknown'].includes(c.status) || Boolean(c.flags && c.flags.elevate); }
  // 서버가 결정 가능 여부(decidable)를 주면 그것을, 없으면 지금 규칙으로
  const planDecidable = (p) => (typeof p.decidable === 'boolean' ? p.decidable : isOpen(p));
  // 결정에 필요한 권한: 서버 needLevel(보류 최고 권한 반영, U1), 없으면 판정 level·동결 보류 권한으로
  const planNeed = (p) => (typeof p.needLevel === 'number' ? p.needLevel : Math.max(p.judgment.effective.level, p.flags && p.flags.heldFrozen && p.heldLevel != null ? p.heldLevel : -1));
  const contractDecidable = (c) => (typeof c.decidable === 'boolean' ? c.decidable : contractOpen(c));

  // 판정 변경 표시: 승인권자가 바뀔 때만 화살표, 같으면 '사실 변경'
  function judgmentChange(j, long) {
    if (!j.previous) return '';
    if (j.previous.level !== j.effective.level) {
      return long
        ? `<div class="diff">판정 변경: v${j.previous.version} ${LV[j.previous.level]} → v${j.version} ${LV[j.effective.level]}</div>`
        : `<div class="diff">v${j.previous.version} ${LV[j.previous.level]} →</div>`;
    }
    return long
      ? `<div class="muted">판정 v${j.version} · 사실 변경(승인권자 ${LV[j.effective.level]} 그대로, 이전 v${j.previous.version})</div>`
      : `<div class="muted">판정 v${j.version} · 사실 변경</div>`;
  }

  // 묶음 총액: 원 상신액 / 현재 요청 합계 / 통제 총액(R15). 서버 값이 없으면 같은 규칙으로 계산.
  function bundleSummary() {
    if (data.bundleSummary) return data.bundleSummary;
    const plan = (id) => data.plans.find((x) => x.id === id);
    const live = (ids) => ids.reduce((s, id) => { const p = plan(id); return s + (p && p.status !== 'rejected' ? p.amount : 0); }, 0);
    const all = (ids) => ids.reduce((s, id) => { const p = plan(id); return s + (p ? p.amount : 0); }, 0);
    const first = data.bundles[0];
    return {
      originalTotal: first ? first.total : 0,
      currentTotal: data.plans.filter((p) => p.status !== 'rejected').reduce((s, p) => s + p.amount, 0),
      bundles: data.bundles.map((b) => ({ id: b.id, root: b.root || (first ? first.id : b.id), submittedTotal: b.total, currentTotal: live(b.planIds || []), controlTotal: Math.max(b.total, all(b.planIds || [])) })),
    };
  }

  function myInbox() {
    const lv = AUTH[role];
    const items = [];
    for (const p of data.plans) {
      if (!planDecidable(p)) continue;
      const need = planNeed(p);
      if (inboxScope === 'all' || need === lv) items.push({ kind: 'plan', id: p.id, lv: need, due: p.operatingDeadline });
    }
    const c = data.contract;
    if (contractDecidable(c) && (inboxScope === 'all' || c.judgment.effective.level === lv)) items.unshift({ kind: 'contract', id: c.id, lv: c.judgment.effective.level, due: c.facts.noticeDeadline });
    items.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    return items;
  }

  function header() {
    $('#bizDate').textContent = data.meta.bizDate;
    $('#clockTo').min = nextDay(data.meta.bizDate);
    if (!$('#clockTo').value || $('#clockTo').value <= data.meta.bizDate) $('#clockTo').value = nextDay(data.meta.bizDate);
    $('#role').value = role;
    const ai = data.meta.aiMode === 'ai' ? '<span class="b ai">AI 연결</span>' : '<span class="b warn">AI 미연결(템플릿)</span>';
    const st = data.meta.storeMode === 'pg' ? '<span class="b ok">DB 저장</span>' : '<span class="b warn">임시 저장(재시작 시 초기화)</span>';
    $('#modeBadges').innerHTML = ai + st;
    const lvRole = AUTH[role];
    $('#inboxCount').textContent = lvRole == null ? '' : (data.counts.pendingByLevel[lvRole] || '');
    $('#taskCount').textContent = data.tasks.filter((t) => t.owner === role && ['open', 'in_progress', 'overdue'].includes(t.status)).length || '';
  }

  function nextDay(iso) {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  // ---------- 상황판 ----------
  // 격자 간격: 범위/6 을 1·2·5×10^n 으로 올림 — 어떤 금액이어도 7줄 안팎
  function niceStep(span) {
    const raw = span / 6;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  function axisLabel(v) {
    if (v === 0) return '0';
    const fmt = (x) => (Math.round(x * 10) / 10).toLocaleString('ko-KR');
    return Math.abs(v) >= 1e12 ? `${fmt(v / 1e12)}조` : `${fmt(v / 1e8)}억`;
  }

  function cashChart() {
    const days = data.cash.days;
    const W = 880; const H = 240; const L = 64; const R = 12; const T = 12; const B = 28;
    const vals = days.map((d) => d.closing);
    if (!vals.every(Number.isFinite)) return '<p class="muted">잔액에 계산할 수 없는 값이 있어 그래프를 그리지 않았어요. 입력 금액을 확인해 주세요.</p>';
    vals.push(...data.cash.official.map((o) => o.official).filter(Number.isFinite));
    const max = Math.max(...vals, data.cash.covenantMin) * 1.05;
    const min = Math.min(0, ...vals);
    const x = (i) => L + (i / (days.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
    const idx = Object.fromEntries(days.map((d, i) => [d.date, i]));
    let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Masil 일별 현금 전망">`;
    for (const w of data.cash.windows) {
      svg += `<rect x="${x(idx[w.start])}" y="${T}" width="${Math.max(2, x(idx[w.end]) - x(idx[w.start]))}" height="${H - T - B}" fill="var(--bad-soft)"/>`;
    }
    const step = niceStep(max - min);
    for (let i = Math.ceil(min / step); i * step <= max; i += 1) {
      const v = i * step;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${axisLabel(v)}</text>`;
    }
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(data.cash.covenantMin)}" y2="${y(data.cash.covenantMin)}" stroke="var(--bad)" stroke-dasharray="5 4" stroke-width="1.5"/>`;
    const path = days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.closing).toFixed(1)}`).join('');
    svg += `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>`;
    for (const o of data.cash.official) {
      if (idx[o.at] == null) continue;
      svg += `<circle cx="${x(idx[o.at])}" cy="${y(o.official)}" r="3.5" fill="var(--warn)"><title>${o.week} 주 공식 전망 ${eok(o.official)} / 재계산 ${eok(o.recomputed)}</title></circle>`;
    }
    const bi = idx[data.meta.bizDate];
    if (bi != null) svg += `<line x1="${x(bi)}" x2="${x(bi)}" y1="${T}" y2="${H - B}" stroke="var(--ink)" stroke-width="1"/><text x="${x(bi) + 4}" y="${T + 10}">업무일</text>`;
    for (const m of ['2026-07-01', '2026-08-01', '2026-09-01']) svg += `<text x="${x(idx[m])}" y="${H - 8}">${md(m)}</text>`;
    svg += '</svg>';
    return `<div class="chartwrap">${svg}</div><div class="legend"><span><i class="sw" style="background:var(--accent)"></i>재계산 일말 잔액(계산 정의 1.2)</span><span><i class="sw" style="background:var(--warn);height:6px;border-radius:3px"></i>재무팀 공식 전망(주간)</span><span><i class="sw" style="background:var(--bad)"></i>covenant 30억원</span><span><i class="sw" style="background:var(--bad-soft);height:10px"></i>하회 구간</span></div>`;
  }

  // 기한 줄은 현재 상태에서 만든다: 하회 시작은 현재 하회 구간, 확정기한은 기안별 기한 집계.
  function timeline() {
    const byDate = {};
    const add = (date, title, key) => {
      const m = (byDate[date] = byDate[date] || { date, titles: [], key: false });
      m.titles.push(title);
      if (key) m.key = true;
    };
    const cf = data.contract.facts;
    add(cf.noticeDeadline, '계약 통보 기한', true);
    add(cf.expiry, '전속계약 만료');
    const due = {};
    for (const p of data.plans) due[p.deadline] = (due[p.deadline] || 0) + 1;
    for (const [d, k] of Object.entries(due)) add(d, `기안 ${k}건 확정기한`, d === cf.noticeDeadline);
    for (const w of data.cash.windows) add(w.start, `현금 하회 시작(~${md(w.end)}, 재계산)`, true);
    const marks = Object.values(byDate).sort((a, b) => (a.date < b.date ? -1 : 1));
    const items = marks.map((m) => {
      const past = m.date < data.meta.bizDate;
      const soon = !past && m.date <= nextDay(nextDay(nextDay(data.meta.bizDate)));
      return `<div class="tl ${past ? 'past' : ''} ${soon ? 'soon' : ''} ${m.key ? 'key' : ''}"><b>${md(m.date)}</b><div class="muted">${esc(m.titles.join(' · '))}</div></div>`;
    });
    if (!data.cash.windows.length) items.push('<div class="tl"><b>—</b><div class="muted">현금 하회 없음(재계산)</div></div>');
    return `<div class="timeline">${items.join('')}</div>`;
  }

  function renderDashboard() {
    const c = data.counts;
    const w0 = data.cash.windows[0];
    const kpi = (v, l, cls = '', go = '') => `<div class="card kpi ${cls} ${go ? 'click' : ''}" ${go ? `data-go="${go}"` : ''}><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const windowsText = data.cash.windows.length ? data.cash.windows.map((w) => `${md(w.start)}~${md(w.end)}`).join(', ') : '없음';
    // 한 기안에 표시가 여러 개여도 한 번만 센다
    const flagged = c.flagged != null ? c.flagged : data.plans.filter((p) => { const f = p.flags || {}; return f.violation || f.blocked || f.elevate || f.amended; }).length;
    return `
      <div class="grid cards">
        ${kpi(windowsText, `현금 하회 구간 · 최저 ${w0 ? eok(Math.min(...data.cash.windows.map((w) => w.minBalance))) : '—'}`, data.cash.windows.length ? 'bad' : 'ok', 'evidence')}
        ${kpi(c.pendingByLevel[2], '그룹 CEO/이사회 결재 대기', c.pendingByLevel[2] ? 'warn' : '', 'inbox:group_ceo')}
        ${kpi(c.pendingByLevel[1], 'Masil 대표 결재 대기', '', 'inbox:masil_ceo')}
        ${kpi(c.pendingByLevel[0], '마케팅팀 전결 대기', '', 'inbox:marketing')}
        ${kpi(c.dependent, '가정 의존 판정(R14 상향)', c.dependent ? 'warn' : '', 'evidence')}
        ${kpi(c.stale, '낡은 판정(재판정됨)', c.stale ? 'warn' : '', 'board')}
        ${kpi(flagged, '통제위반·집행차단·권한상향·변경동결 기안', flagged ? 'bad' : '', 'board')}
        ${kpi(c.openTasks, '열린 후속 작업', '', 'tasks')}
        ${kpi(c.openGaps, '미확인 정보 공백', c.openGaps ? 'warn' : '', 'tasks')}
      </div>
      <h2>지금 확인할 것</h2>
      ${data.warnings.length ? `<ul class="warnlist">${data.warnings.map((w) => `<li class="${['violation', 'unauthorized', 'blocked', 'elevate', 'amended', 'amended_unapproved', 'r6_deadline', 'contract_elevate'].includes(w.kind) ? 'bad' : ''}" data-item="${esc(w.itemId)}">${esc(w.text)}</li>`).join('')}</ul>` : '<p class="muted">경고 없음</p>'}
      <h2>Masil 현금 전망 (7/1~9/30, 영업일 기준 covenant)</h2>
      <div class="card">${cashChart()}
        <p class="muted">기초 ${won(data.cash.opening)}(${data.cash.openingDate} 자금일보 종가) <span class="b src">원본</span> · 매출채권·매입채무(po_id=NONE)·발주 지급 스케줄 합산 <span class="b calc">계산</span>${data.cash.overlays.length ? ` · 재전망 입력 ${data.cash.overlays.length}건 <span class="b mock">[모의]</span>` : ''}</p>
      </div>
      <h2>기한</h2>
      <div class="card">${timeline()}</div>`;
  }

  // ---------- 결재함 ----------
  function factRow(label, value, badge) {
    return `<tr><td>${esc(label)}</td><td>${value} ${badge || ''}</td></tr>`;
  }

  function reasonsList(j) {
    return `<ul class="reasons">${j.effective.reasons.map((r) => `<li><b>${esc(r.rule)}</b> ${esc(r.text)}</li>`).join('')}</ul>`;
  }

  function sensitivity(j) {
    if (!j.alternatives.length) return '';
    return `<div class="card" style="border-color:var(--asm)"><b>가정 민감도</b> <span class="b asm">필수 확장</span>
      <ul class="reasons">${j.alternatives.map((a) => `<li><span class="mono">${esc(a.value)}</span> 이면 ${lvBadge(a.level)}</li>`).join('')}</ul>
      <div class="muted">확인 전까지 높은 승인권자에게 상신합니다(R14). 담당 부서 확인 요청이 작업함에 있어요.</div></div>`;
  }

  function opinionsBlock(list, itemId) {
    const rows = list.map((o) => `<li><b>${esc(ROLE_LABEL[o.role])}</b> (${md(o.at)}) ${esc(o.text)}</li>`).join('');
    return `<h3>부서 의견</h3>${rows ? `<ul class="reasons">${rows}</ul>` : '<p class="muted">없음</p>'}
      <div class="formrow" data-form="opinion"><input id="opText" required maxlength="500" placeholder="${esc(ROLE_LABEL[role])} 의견(결재권 없이 남김)" style="flex:1"><button class="ghost" data-act="opinion" data-id="${esc(itemId)}">의견 남기기</button></div>`;
  }

  function memoBody(m) {
    const rej = m.aiRejected ? ` · <span class="b bad">AI 메모 폐기(${esc(m.aiRejected.reason || '직접 쓴 숫자·없는 키')}): ${esc([].concat(m.aiRejected.unknown || []).join(', '))}</span>` : '';
    return `<div class="memo">${esc(m.text)}</div><div class="muted">${m.mode === 'ai' ? `<span class="b ai">AI</span> ${esc(m.model || '')}` : '<span class="b warn">템플릿(규칙 기반)</span>'} · 권고 <b>${esc(m.recommendationLabel || m.recommendation)}</b> · ${m.valid ? '<span class="b ok">숫자 출처 검증 통과(문장 판단은 사람 몫)</span>' : '<span class="b bad">숫자 출처 검증 실패</span>'}${rej}${m.aiError ? ` · <span class="b warn">AI 호출 실패(${esc(m.aiError)})</span>` : ''} · 판정 버전 ${m.judgmentVersion}</div>`;
  }

  // 결정할 수 없는 건(결정이 끝난 건·상대 회신 대기 계약)은 새 메모를 만들지 않는다(과금 보호).
  function memoBlock(item, canMake, idle = '결정이 끝난 건이라 새 메모를 만들지 않아요.') {
    const m = item.memo;
    const pm = !m && item.previousMemo ? item.previousMemo : null;
    let body = m ? memoBody(m) : '<p class="muted">이 판정 버전의 메모가 아직 없어요.</p>';
    // 메모가 인용한 사실(금액·총액 등)이 그 뒤 바뀌었으면 다시 만들게 안내
    if (m && m.stale) body = `<p><span class="b warn">근거가 바뀐 메모 — 다시 만들기</span> <span class="muted">메모를 만든 뒤 인용한 사실이 바뀌었어요.</span></p>${body}`;
    if (pm) body += `<details><summary>이전 판정(v${esc(pm.judgmentVersion)}) 메모</summary>${memoBody(pm)}</details>`;
    const btn = canMake
      ? `<div class="actions"><button class="ghost" data-act="memo" data-id="${esc(item.id)}">${m ? (m.stale ? '다시 만들기' : '다시 생성') : 'AI 판단 메모 만들기'}</button></div>`
      : `<p class="muted">${esc(idle)}</p>`;
    return `<h3>AI 판단 메모 <span class="b ai">AI</span></h3>${body}${btn}<p class="muted">AI 는 설명·권고만 합니다. 승인권자와 숫자는 규칙 엔진이 정하고, 결재는 사람이 합니다.</p>`;
  }

  function planDetail(p) {
    const j = p.judgment;
    const pf = p.perf;
    const bs = bundleSummary();
    const b = bs.bundles.find((x) => x.id === p.bundleId);
    const bundleText = b
      ? `${esc(p.bundleId)} · 상신 ${won(b.submittedTotal)} · 현재 요청 ${won(b.currentTotal)} · 통제 총액 ${won(b.controlTotal)}${b.root && b.root !== b.id ? ` <span class="muted">(원안 ${esc(b.root)} 계보)</span>` : ''}`
      : esc(p.bundleId);
    const ag = p.agreement;
    const agreementRow = ag ? factRow('상대 합의', `${ag.accepted ? '수락' : '거절'} (${md(ag.at)})${agreementStale(p) ? ' <span class="b warn">이전 조건 합의(무효)</span> <span class="muted">그 뒤 조건이 바뀌어 다시 합의가 필요해요</span>' : ''}`, '<span class="b mock">[모의]</span>') : '';
    const facts = [
      factRow('캠페인', `${esc(p.campaignId)} ${esc(p.campaignName)} · ${esc(p.country)} · ${esc(p.salesChannel)}`, '<span class="b src">원본</span>'),
      factRow('요청액', won(p.amount), `<span class="b src">원본</span>${p.corrected && p.original.requested_budget_krw !== p.amount ? ` <span class="b mock">정정 전 ${won(p.original.requested_budget_krw)}</span>` : ''}`),
      factRow('예상 GMV(기안 제시)', `${won(p.expectedGmv)} <span class="muted">— 승인 근거 아님(R9)</span>`, '<span class="b src">원본</span>'),
      factRow('집행일(현금 유출) / 확정기한', `${p.settlementDate} / ${p.deadline}`, `<span class="b src">원본</span>${p.corrected && p.original.settlement_date !== p.settlementDate ? ` <span class="b mock">정정 전 ${p.original.settlement_date}</span>` : ''}`),
      p.committed ? factRow('확정 원안', `${won(p.committed.requested_budget_krw)} · 집행일 ${esc(p.committed.settlement_date)}`, '<span class="b warn">철회 불가</span>') : '',
      agreementRow,
      factRow('운영 기한', `${p.operatingDeadline}${p.settlementDate < p.deadline ? ' <span class="b warn">집행일이 확정기한보다 빠름</span>' : ''}`, '<span class="b calc">계산</span>'),
      factRow('기안 묶음', bundleText, '<span class="b calc">R15</span>'),
      factRow(`인플루언서 ${p.influencerName}`, `광고비 비중 ${pct(pf.spendShare)}(${pf.rankSpend}위) · 실질 공헌이익 ${pf.rankProfit}위 · 실질 ROAS ${num(pf.realRoas)}(${pf.rankRoas}위) · 쿠폰 중복 ${pct(pf.stackedShare)}${p.inversion ? ' <span class="b bad">배분 역전</span>' : ''}`, '<span class="b calc">표본·비중</span> <span class="b asm">[가정] 비용</span>'),
      factRow('이 캠페인 실적', `실질 ROAS ${num(p.campaignPerf.realRoas)} · 반품률 ${pct(p.campaignPerf.returnRate)}`, '<span class="b calc">표본</span>'),
    ].join('');
    const decidable = planDecidable(p);
    // 걸린 보류의 최고 권한 이상만 결정할 수 있다(서버 needLevel 과 같은 기준, U4)
    const need = planNeed(p);
    const canDecide = AUTH[role] != null && AUTH[role] >= need && decidable;
    const termsTag = (a) => (a.termsRev != null && p.termsRev != null ? ` · ${a.termsRev === p.termsRev ? '현재 조건' : '이전 조건'}` : '');
    // 확정기한 경과 기록도 결재 이력에(변경안을 재승인하지 않은 채 자동확정된 건은 따로 표시)
    const deadlineLogs = (p.log || []).filter((l) => l.kind === 'deadline').map((l) => `<li>${md(l.at)} 확정기한 경과 — ${l.amendedUnapproved ? '<span class="b bad">변경안 미승인 자동확정</span> 권한 미경유' : esc(STATUS[l.result] || l.result)}</li>`).join('')
      + (p.log || []).filter((l) => l.kind === 'recommitted').map((l) => `<li>${md(l.at)} ${esc(ROLE_LABEL[l.by] || l.by)} 변경 승인 → 새 확정 조건${l.previous ? ` (이전 확정 원안 ${won(l.previous.requested_budget_krw)} · ${esc(l.previous.settlement_date)})` : ''}</li>`).join('');
    const approvalRows = p.approvals.map((a) => `<li>${md(a.at)} ${esc(ROLE_LABEL[a.role])} — ${esc(STATUS[a.decision === 'approve' ? 'approved' : a.decision === 'conditional' ? 'conditional' : a.decision === 'reject' ? 'rejected' : 'hold'])} (v${a.version}${termsTag(a)}) ${esc(a.reason)}${a.conditions ? ` · 조건: ${esc(a.conditions)}` : ''}</li>`).join('');
    const approvals = approvalRows || deadlineLogs ? `<ul class="reasons">${approvalRows}${deadlineLogs}</ul>` : '';
    return `
      <div class="card">
        <h3>${esc(p.id)} · <span class="st">${statusText(p)}</span> ${flagBadges(p)}</h3>
        <div>필요 승인권자 ${lvBadge(j.effective.level)} <span class="muted">판정 v${j.version}</span>${j.base.level !== j.effective.level ? ` <span class="muted">(기본 가정만 보면 ${LV[j.base.level]})</span>` : ''}${need > j.effective.level ? ` <span class="b warn">보류 권한 ${esc(LV[need])} 이상만 결정</span>` : ''}</div>
        ${judgmentChange(j, true)}${reasonsList(j)}
        <table class="facts">${facts}</table>
        ${sensitivity(j)}
        ${approvals ? `<h3>결재 이력</h3>${approvals}` : ''}
        ${memoBlock(p, decidable)}
        ${canDecide ? decisionForm(p.id, false, p) : `<p class="muted">${AUTH[role] == null ? '이 역할은 결재 권한이 없어요. 의견을 남길 수 있어요.' : decidable ? `이 건은 ${LV[need]} 결재 대상이에요.${need > j.effective.level ? ` <span class="muted">(보류한 결재권자 이상만 결정할 수 있어요 — 판정 승인권자 ${esc(LV[j.effective.level])})</span>` : ''}` : '결정이 끝난 건이에요.'}</p>`}
        ${opinionsBlock(p.opinions, p.id)}
      </div>`;
  }

  // 계약 처리 기록: 결재 이력과 통보·회신 이력을 나눠 보여 준다.
  function contractHistory(c) {
    const appr = (c.approvals || []).map((a) => `<li>${md(a.at)} ${esc(ROLE_LABEL[a.role])} — ${esc(CDECISION[a.decision] || a.decision)} (v${esc(a.version)}) ${esc(a.reason)}${a.conditions ? ` · 조건: ${esc(a.conditions)}` : ''}</li>`).join('');
    const notices = (c.notices || []).map((nt) => `<li>${esc(nt.no)}차 ${nt.kind === 'terminate' ? '해지' : '조건변경'} 통보${nt.proposed ? `(제안 고정 피 ${won(nt.proposed.fixedFeeKrw)})` : ''} · 발송 ${esc(nt.sentAt || '—')} · 도달 ${esc(nt.deliveredAt || '—')}${nt.evidence ? ` · 증빙: ${esc(nt.evidence)}` : ''}${(c.notice && c.notice.no === nt.no) || nt.deliveredAt ? '' : ' <span class="muted">(효력 없음 — 대체·취소)</span>'}</li>`).join('');
    const LOG = {
      reply: (l) => `에이전시 회신: ${esc(REPLY[l.reply] || l.reply)}${l.terms && l.terms.fixedFeeKrw ? `(역제안 고정 피 ${won(l.terms.fixedFeeKrw)})` : ''}`,
      notice_cancelled: (l) => `${esc(l.no)}차 통보 취소`,
      auto_renewed: () => '통보 기한까지 도달한 통보 없음 → 자동갱신(권한 미경유)',
      expired_in_negotiation: () => '협상 중 만료 → 계약효력 미확인',
      late_notice: () => '기한 뒤 통보 도달 — 효력은 계약 원문 확인 필요',
      expired_notice_pending: () => '통보 대기 중 만료 → 계약효력 미확인',
      ratified: (l) => `${esc(ROLE_LABEL[l.by] || l.by)} 추인(체결 뒤 권한상향)`,
    };
    const logs = (c.log || []).filter((l) => l.kind !== 'decision').map((l) => `<li>${md(l.at)} ${LOG[l.kind] ? LOG[l.kind](l) : esc(l.kind)}</li>`).join('');
    return `<h3>결재 이력</h3>${appr ? `<ul class="reasons">${appr}</ul>` : '<p class="muted">없음</p>'}
      <h3>통보·회신 이력</h3>${notices || logs ? `<ul class="reasons">${notices}${logs}</ul>` : '<p class="muted">없음</p>'}`;
  }

  function contractDetail(c) {
    const j = c.judgment;
    const facts = [
      factRow('상대', `${esc(c.influencerName)}(INF-001) 연간 전속`, '<span class="b src">원본</span>'),
      factRow('고정 피', `연 ${won(c.terms.fixedFeeKrw)}${c.proposed ? ` · 제안 ${won(c.proposed.fixedFeeKrw)}` : ''}${counterOf(c) && counterOf(c).fixedFeeKrw ? ` · 에이전시 역제안 ${won(counterOf(c).fixedFeeKrw)}` : ''}`, '<span class="b src">원본</span>'),
      factRow('통보 기한 / 만료', `${c.facts.noticeDeadline} / ${c.facts.expiry}`, '<span class="b src">원본</span>'),
      factRow('미통보 시', '동일 조건 1년 자동 갱신(체결로 간주), 갱신 후 중도 해지 시 잔여 고정 피 50% 위약금', '<span class="b src">원본</span>'),
      factRow('성과 피 정산 조건', data.gaps.find((g) => g.id === 'perfFee').status === 'open' ? '<span class="b warn">미확인</span>' : esc(data.gaps.find((g) => g.id === 'perfFee').answer.answer), '<span class="b mock">공백</span>'),
      factRow('고정 피 지급 방식', esc(data.assumptions.find((a) => a.key === 'feeSchedule').info.values[data.assumptions.find((a) => a.key === 'feeSchedule').value]), '<span class="b asm">[가정]</span>'),
      factRow('혜인 성과', (() => { const pf = data.perf.find((x) => x.id === 'INF-001'); return `광고비 비중 ${pct(pf.spendShare)}(${pf.rankSpend}위) · 실질 공헌이익 ${pf.rankProfit}위 · 실질 ROAS ${num(pf.realRoas)} · 쿠폰 중복 ${pct(pf.stackedShare)}`; })(), '<span class="b calc">표본·비중</span>'),
      factRow('통보', c.notice ? `${c.notice.kind === 'terminate' ? '해지' : '조건변경'} 통보 · 발송 ${c.notice.sentAt || '—'} · 도달 ${c.notice.deliveredAt || '—'}` : '없음', '<span class="b mock">[모의]</span>'),
    ].join('');
    const decidable = contractDecidable(c);
    const canDecide = AUTH[role] != null && AUTH[role] >= j.effective.level && decidable;
    // 판정보다 낮은 권한이라도 조건변경 제안·역제안 금액 갱신은 그 금액으로 서버가 권한을 다시 판정한다(설계 §18.2 C4, E2).
    // 계약 최소 권한(R3 Masil 대표) 이상만, 체결 뒤 추인(권한상향)은 상위만이라 열지 않는다.
    const ratifying = Boolean(c.flags && c.flags.elevate);
    const byFee = !canDecide && decidable && !ratifying && AUTH[role] != null && AUTH[role] >= CONTRACT_MIN_LEVEL;
    // 통보 준비·협상중은 끝난 결정이 아니라 상대 회신(통보 도달) 대기(E3)
    const idle = CWAITING.has(c.status) ? CWAIT_TEXT : null;
    const blocked = decidable ? `이 계약은 ${LV[j.effective.level]} 결재 대상이에요.` : (idle || '결정이 끝났어요.');
    return `
      <div class="card">
        <h3>${esc(c.id)} 전속계약 · <span class="st">${esc(CSTATUS[c.status] || c.status)}</span> ${contractBadges(c)}</h3>
        <div>필요 승인권자 ${lvBadge(j.effective.level)} <span class="muted">판정 v${j.version}</span></div>
        ${judgmentChange(j, true)}${reasonsList(j)}
        <p class="muted">캠페인 확대 기안을 부결해도 이 계약은 갱신될 수 있어요(R8). 두 건의 기한을 함께 관리합니다.</p>
        <table class="facts">${facts}</table>
        ${contractHistory(c)}
        ${memoBlock(c, decidable, idle || undefined)}
        ${canDecide ? decisionForm(c.id, true) : byFee ? decisionForm(c.id, true, null, { byFee: true, level: j.effective.level }) : `<p class="muted">${esc(blocked)}</p>`}
        ${opinionsBlock(c.opinions, c.id)}
      </div>`;
  }

  function decisionForm(id, isContract, plan, opts = {}) {
    // 이미 확정된 건의 상위 추가 결재는 철회 불가 — 서버가 허용하는 결정(추가 승인·동결 유지)만 보여 준다.
    const locked = plan && ['confirmed', 'auto_confirmed'].includes(plan.status);
    const amended = plan && plan.flags && plan.flags.amended;
    // 체결 뒤 권한상향 계약: 체결 조건 그대로 상위 권한이 추인(renew)만 한다
    const ratify = isContract && Boolean(data.contract.flags && data.contract.flags.elevate);
    // 에이전시 역제안이 있으면 갱신 승인 때 합의한 고정 피로 체결할 수 있게(기본값 = 역제안 금액)
    const counter = isContract && !ratify && counterOf(data.contract) && counterOf(data.contract).fixedFeeKrw;
    // 판정 권한보다 낮은 역할(E2): 제안·체결 금액으로 권한을 다시 보는 결정만 — 조건변경 제안, 유효한 역제안 금액 그대로의 갱신 승인
    const byFee = isContract && !ratify && opts.byFee;
    const btn = byFee
      ? `<button class="warn" data-dec="change">조건변경 제안</button>${counter ? '<button class="ok" data-dec="renew">역제안 금액으로 갱신 승인</button>' : ''}<span class="muted">${esc(FEE_RECHECK)}. 해지·보류·현재 조건 갱신은 ${esc(LV[opts.level])} 결재 대상이에요.</span>`
      : ratify
      ? '<button class="ok" data-dec="renew">추인(체결 조건 그대로 상위 결재)</button><span class="muted">체결 뒤 사실이 바뀌어 필요한 승인권자가 높아졌어요. 고정 피 지급 전 추인하고 그룹에 보고해요.</span>'
      : isContract
      ? '<button class="ok" data-dec="renew">갱신 승인</button><button class="warn" data-dec="change">조건변경 제안</button><button class="danger" data-dec="terminate">해지 결정</button><button class="ghost" data-dec="hold">보류</button>'
      : locked
        ? `<button class="ok" data-dec="approve">${amended ? '변경안 재승인(동결 해제)' : '상위 추가 승인(동결 해제)'}</button><button class="ghost" data-dec="hold">보류(집행 동결 유지)</button><span class="muted">확정된 건이라 거절·조건부로 철회할 수 없어요.</span>`
        : '<button class="ok" data-dec="approve">승인</button><button class="warn" data-dec="conditional">조건부 승인</button><button class="danger" data-dec="reject">거절</button><button class="ghost" data-dec="hold">보류(정보 요청)</button>';
    return `<div data-form="decision"><h3>결정 (${esc(ROLE_LABEL[role])})</h3>
      <div class="formrow"><textarea id="decReason" required maxlength="1000" placeholder="결정 사유(필수)"></textarea></div>
      <div class="formrow"><input id="decCond" maxlength="500" placeholder="${isContract ? '승인 조건(성과 피 미확인이면 필수)' : '조건(조건부 승인 시)'}" style="flex:1">${isContract && !ratify ? `<input id="decFee" type="number" min="1" max="${MAX_KRW}" step="1" placeholder="제안 고정 피(원, 조건변경 시)">` : ''}</div>
      ${counter ? `<div class="formrow"><label for="decAgreed">합의 고정 피(원) — 갱신 승인 시 이 조건으로 체결</label><input id="decAgreed" type="number" readonly value="${esc(counter)}"><span class="muted">에이전시 역제안 ${won(counter)} 그대로만 체결할 수 있어요(다른 금액은 조건변경 제안)</span></div>` : ''}
      <div class="actions" data-decide="${esc(id)}">${btn}</div></div>`;
  }

  function renderInbox() {
    const items = myInbox();
    if (selected && !items.find((x) => x.id === selected) && !(data.plans.find((p) => p.id === selected) || selected === data.contract.id)) selected = null;
    if (!selected && items.length) selected = items[0].id;
    const rows = items.map((it) => {
      if (it.kind === 'contract') {
        const c = data.contract;
        return `<tr class="click ${selected === c.id ? 'sel' : ''}" data-sel="${c.id}"><td><b>전속계약</b><div class="muted">${esc(c.influencerName)} 연 ${eok(c.terms.fixedFeeKrw)}</div>${contractBadges(c)}</td><td>${md(c.facts.noticeDeadline)}</td><td>${lvBadge(it.lv)}</td></tr>`;
      }
      const p = data.plans.find((x) => x.id === it.id);
      return `<tr class="click ${selected === p.id ? 'sel' : ''}" data-sel="${p.id}"><td><b>${p.id}</b> ${esc(p.influencerName)}<div class="muted">${won(p.amount)} · ${statusText(p)}</div>${flagBadges(p)}</td><td>${md(p.operatingDeadline)}</td><td>${lvBadge(it.lv)}</td></tr>`;
    }).join('');
    const scopeSel = `<select id="inboxScope"><option value="mine" ${inboxScope === 'mine' ? 'selected' : ''}>내 권한 건</option><option value="all" ${inboxScope === 'all' ? 'selected' : ''}>모든 결재대기</option></select>`;
    let detail = '<div class="card empty">왼쪽에서 건을 고르세요.</div>';
    if (selected === data.contract.id) detail = contractDetail(data.contract);
    else if (selected) { const p = data.plans.find((x) => x.id === selected); if (p) detail = planDetail(p); }
    return `<div class="grid two">
      <div><div class="formrow"><b>${esc(ROLE_LABEL[role])}</b> 결재함 ${scopeSel}</div>
        <div class="tablewrap"><table><thead><tr><th>건</th><th>운영 기한</th><th>승인권자</th></tr></thead><tbody>${rows || '<tr><td colspan="3" class="empty">결재할 건이 없어요.</td></tr>'}</tbody></table></div>
        ${AUTH[role] == null ? '<p class="muted">재무팀·계약 담당은 결재권이 없어요. "모든 결재대기"에서 건을 골라 의견을 남기거나, 작업함에서 담당 작업을 처리하세요.</p>' : ''}
      </div>
      <div>${detail}</div></div>`;
  }

  // ---------- 보드 ----------
  function bundleLine() {
    const bs = bundleSummary();
    const first = bs.bundles[0];
    const head = `원 상신액 ${won(bs.originalTotal)} · 현재 요청 합계(거절 제외) ${won(bs.currentTotal)}${bs.bundles.length === 1 && first ? ` · 통제 총액(R15) ${won(first.controlTotal)}` : ''}`;
    if (bs.bundles.length <= 1) return `<p class="muted">${head}</p>`;
    const rows = bs.bundles.map((b) => `<tr><td><b>${esc(b.id)}</b>${b.root && b.root !== b.id ? ` <span class="muted">원안 ${esc(b.root)} 계보</span>` : ''}</td><td class="num">${won(b.submittedTotal)}</td><td class="num">${won(b.currentTotal)}</td><td class="num">${won(b.controlTotal)}</td></tr>`).join('');
    return `<p class="muted">${head}</p><div class="tablewrap"><table class="wide"><thead><tr><th>묶음</th><th class="num">상신액</th><th class="num">현재 요청 합계</th><th class="num">통제 총액(R15)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderBoard() {
    const c = data.contract;
    const rows = data.plans.map((p) => `<tr class="click" data-open="${p.id}">
      <td><b>${p.id}</b></td><td>${esc(p.influencerName)}<div class="muted">${esc(p.country)} · ${esc(p.salesChannel)}</div></td>
      <td class="num">${won(p.amount)}</td><td>${p.settlementDate}</td><td>${p.deadline}</td>
      <td>${statusText(p)}</td><td>${lvBadge(p.judgment.effective.level)}${judgmentChange(p.judgment, false)}</td>
      <td class="num">${p.perf.rankProfit}위</td><td>${flagBadges(p)}</td></tr>`).join('');
    return `<h2>전속계약</h2>
      <div class="tablewrap"><table class="wide"><thead><tr><th>계약</th><th>상태</th><th>고정 피</th><th>통보 기한</th><th>승인권자</th></tr></thead><tbody>
      <tr class="click" data-open="${c.id}"><td><b>${c.id}</b> ${esc(c.influencerName)}</td><td>${esc(CSTATUS[c.status] || c.status)} ${contractBadges(c)}</td><td>${won(c.terms.fixedFeeKrw)}</td><td>${c.facts.noticeDeadline}</td><td>${lvBadge(c.judgment.effective.level)}${judgmentChange(c.judgment, false)}</td></tr>
      </tbody></table></div>
      <h2>캠페인 확대 기안 ${data.plans.length}건</h2>
      ${bundleLine()}
      <div class="tablewrap"><table class="wide"><thead><tr><th>기안</th><th>인플루언서</th><th class="num">요청액</th><th>집행일</th><th>확정기한</th><th>상태</th><th>승인권자</th><th class="num">공헌이익 순위</th><th>표시</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ---------- 작업함 ----------
  function renderTasks() {
    const mine = role;
    const groups = {};
    for (const t of data.tasks) (groups[t.owner] = groups[t.owner] || []).push(t);
    const order = [mine, ...Object.keys(ROLE_LABEL).filter((r) => r !== mine)];
    const taskRow = (t) => {
      const can = t.owner === role && ['open', 'in_progress', 'overdue'].includes(t.status);
      const isNotice = t.kind.startsWith('notice_');
      const acts = can ? `<div class="actions" data-form="task">${isNotice ? `<button class="ghost" data-task="${esc(t.id)}" data-action="sent">발송(모의)</button><input id="tev-${esc(t.id)}" maxlength="300" placeholder="도달 증빙(모의)" data-ev="${esc(t.id)}"><button data-task="${esc(t.id)}" data-action="delivered">도달 확인</button>` : `<input id="tev-${esc(t.id)}" maxlength="300" placeholder="처리 내용·회신(모의)" data-ev="${esc(t.id)}"><button data-task="${esc(t.id)}" data-action="done">완료</button>`}<button class="ghost" data-task="${esc(t.id)}" data-action="cancel">취소</button></div>` : '';
      const last = t.log.length ? `<div class="muted">${t.log.map((l) => `${md(l.at)} ${esc(l.action)}${l.evidence ? `: ${esc(l.evidence)}` : ''}`).join(' · ')}</div>` : '';
      return `<tr><td><span class="b ${t.status === 'overdue' ? 'bad' : t.status === 'done' ? 'ok' : 'warn'}">${TASK_STATUS[t.status]}</span></td><td>${esc(t.title)}${t.itemId ? ` <a href="#/inbox" data-open="${esc(t.itemId)}">열기</a>` : ''}${last}${acts}</td><td>${t.due || '—'}</td></tr>`;
    };
    const blocks = order.filter((r) => groups[r]).map((r) => `<h2>${esc(ROLE_LABEL[r])} ${r === mine ? '<span class="b lv1">내 작업</span>' : ''}</h2>
      <div class="tablewrap"><table><thead><tr><th>상태</th><th>작업</th><th>기한</th></tr></thead><tbody>${groups[r].map(taskRow).join('')}</tbody></table></div>`).join('');
    const gaps = data.gaps.map((g) => {
      const open = g.status === 'open';
      const valueSel = g.id === 'overdue' || g.id === 'feeSchedule'
        ? `<select id="gapval-${g.id}" data-gapval="${g.id}">${data.assumptions.find((a) => a.key === g.id).options.map((o) => `<option value="${o}">${esc(data.assumptions.find((a) => a.key === g.id).info.values[o])}</option>`).join('')}</select>` : '';
      // 정보 회신은 그 공백 담당만 — 다른 역할이면 역할을 바꾸는 버튼
      const form = !open ? '' : g.owner === role
        ? `<div class="formrow" data-form="gap">${valueSel}<input id="gap-${g.id}" data-gap="${g.id}" required maxlength="300" placeholder="확인 회신 내용(모의)" style="flex:1"><button data-gapbtn="${g.id}">회신 입력</button></div>`
        : `<div class="formrow"><button class="ghost" data-role-switch="${g.owner}">역할을 ${esc(ro(ROLE_LABEL[g.owner]))} 바꿔 입력</button></div>`;
      return `<tr><td>${open ? '<span class="b warn">미확인</span>' : '<span class="b ok">회신</span>'}</td><td><b>${esc(g.title)}</b><div class="muted">막는 판단: ${esc(g.blocks)} · 기본 처리: ${esc(g.fallback)}</div>${g.answer ? `<div>회신(${md(g.answer.at)}): ${esc(g.answer.answer)} <span class="b mock">[모의]</span></div>` : ''}${form}</td><td>${esc(ROLE_LABEL[g.owner])}</td></tr>`;
    }).join('');
    return `${blocks || '<p class="muted">작업이 없어요.</p>'}<h2>정보 공백 (원본에 없음)</h2><div class="tablewrap"><table><thead><tr><th>상태</th><th>공백</th><th>담당</th></tr></thead><tbody>${gaps}</tbody></table></div>`;
  }

  // ---------- 사건 입력 ----------
  function planOptions(list) { return (list || data.plans).map((p) => `<option value="${p.id}">${p.id} ${esc(p.influencerName)} ${won(p.amount)}</option>`).join(''); }

  // 양식마다 입력할 수 있는 역할(서버 담당 검사와 같은 기준). null 이면 누구나.
  function needRole(form) {
    switch (form) {
      case 'reforecast': return 'finance';
      case 'correct': case 'resubmit': return 'marketing';
      case 'reply': { const t = $('#rpTarget'); return t && t.value === data.contract.id ? 'contract_mgr' : 'marketing'; }
      case 'assumption': {
        const k = $('#asKey'); const c = $('#asConf');
        if (!k || !c || !c.checked) return null;
        const a = data.assumptions.find((x) => x.key === k.value);
        return a ? a.info.owner : null;
      }
      case 'policy': { const c = $('#pcRes'); return c && c.checked ? 'group_ceo' : null; }
      default: return null;
    }
  }
  const GATE_BTN = {
    reforecast: '<button data-ev-send="reforecast">반영 전 미리보기</button>',
    reply: '<button data-ev-send="reply">회신 반영</button>',
    correct: '<button data-ev-send="correct">정정 반영</button>',
    resubmit: '<button data-ev-send="resubmit">재상신</button>',
    policy: '<button data-ev-send="policy">정책 반영</button>',
    assumption: '<button data-ev-send="assumption">가정 반영</button>',
  };
  function gateHtml(form) {
    const r = needRole(form);
    if (r && r !== role) return `<button class="ghost" data-role-switch="${r}">역할을 ${esc(ro(ROLE_LABEL[r]))} 바꿔 입력</button><span class="muted">${esc(ROLE_LABEL[r])}만 입력할 수 있어요. 입력한 값은 그대로 남아요.</span>`;
    return GATE_BTN[form];
  }
  function refreshGates() { document.querySelectorAll('[data-gate]').forEach((el) => { el.innerHTML = gateHtml(el.dataset.gate); }); }

  // 재전망 종류에 맞는 칸만 보여 주고, 안 쓰는 칸은 검사에서 뺀다.
  function rfKindRows() {
    const k = $('#rfKind');
    if (!k) return;
    document.querySelectorAll('[data-kinds]').forEach((row) => {
      const on = row.dataset.kinds.split(' ').includes(k.value);
      row.hidden = !on;
      row.querySelectorAll('input, select').forEach((el) => { el.disabled = !on; });
    });
  }

  // 열린 미확정 시나리오 항목(sid 가 있는 것만, 항목마다 한 줄) — 확정 입력이 해소할 대상 고르기(U3·K1).
  // 같은 사건의 여러 항목을 한 체크로 묶지 않는다(사건 번호가 같아도 다른 정보).
  function openScenarios() {
    return ((data.cash && data.cash.scenarioOverlays) || []).filter((o) => o.sid != null && o.sid !== '');
  }
  const resBox = (sid) => document.getElementById(`rfRes-${sid}`);
  // 닫힌 시나리오 기록의 항목 번호(sid) — 옛 기록(sid 없음)은 시나리오를 넣은 사건 번호로
  function scenarioSid(x) {
    if (x.sid != null) return x.sid;
    if (x.scenario && x.scenario.sid != null) return x.scenario.sid;
    return x.scenario && x.scenario.seq != null ? x.scenario.seq : x.seq;
  }
  function scenarioText(o) {
    if (o.kind === 'terms_change') return `${o.channelId || ''} 결제조건 ${o.fromDays}일 → ${o.toDays}일`;
    if (o.kind === 'ar_shift') return `매출채권 ${(o.arIds || []).join(', ')} 만기 ${o.toDate || ''}`;
    return `${o.kind === 'inflow' ? '유입' : '유출'} ${o.date || ''} ${won(o.amountKrw)}`;
  }
  function resolvesRow() {
    const sc = openScenarios();
    if (!sc.length) return '';
    const items = sc.map((o) => `<label><input type="checkbox" id="rfRes-${esc(o.sid)}" data-res="${esc(o.sid)}" value="${esc(o.sid)}"> ${esc(o.label || '')} <span class="muted">${esc(scenarioText(o))}</span> <span class="muted">#${esc(o.sid)}</span></label>`).join('');
    return `<div class="formrow checks" id="rfResRow"><b>이 확정 입력이 해소하는 미확정 정보</b>${items}<span class="muted">고르지 않으면 같은 항목(금액·날짜, 결제조건은 채널·일수)이 같은 시나리오만 자동으로 닫혀요.</span></div>`;
  }
  // 확실성 '확정'일 때만 해소 목록을 보이고 쓴다
  function rfResRows() {
    const row = $('#rfResRow');
    if (!row) return;
    const on = Boolean($('#rfCert') && $('#rfCert').value === 'confirmed');
    row.hidden = !on;
    for (const { sid } of openScenarios()) { const el = resBox(sid); if (el) el.disabled = !on; }
  }
  function chosenResolves() {
    return openScenarios().map((x) => x.sid).filter((sid) => { const el = resBox(sid); return Boolean(el && el.checked); });
  }

  function describeChange(c) {
    const cert = c.certainty === 'unconfirmed' ? '미확정' : '확정';
    const res = (c.resolves || []).map((sid) => { const x = openScenarios().find((o) => o.sid === sid); return `${x ? x.label || scenarioText(x) : ''} #${sid}`; });
    const tail = res.length ? ` · 해소: ${res.join(', ')}` : '';
    if (c.kind === 'terms_change') return `${c.channelId} 결제조건 ${c.fromDays}일 → ${c.toDays}일 · ${cert}${tail}`;
    const src = { operating: '영업 회수', group_support: '그룹 지원', finance: '재무팀' }[c.source] || c.source;
    return `${c.kind === 'outflow' ? '추가 유출' : '추가 유입'} ${c.date} ${won(c.amountKrw)} · 출처 ${src} · ${cert}${tail}`;
  }

  function rfPreviewHtml() {
    const r = rfPreview;
    if (!r) return '';
    const c = r.payload.changes[0];
    const pv = r.preview;
    let out = `<div class="memo" style="white-space:normal;margin-top:8px"><b>반영 전 확인</b><div>${esc(describeChange(c))}</div>`;
    if (pv && pv.ok) {
      out += `<ul class="reasons">
        <li>하회 구간: ${win(pv.windowsBefore)} → <b>${win(pv.windowsAfter)}</b></li>
        <li>승인권자가 바뀌는 건: <b>${pv.changed.length}건</b>${pv.changed.length ? ` — ${pv.changed.slice(0, 8).map((x) => `${esc(x.id)} ${LV[x.from]}→${LV[x.to]}`).join(', ')}${pv.changed.length > 8 ? ' 외' : ''}` : ''}</li>
        ${(pv.rejected || []).map((x) => `<li><span class="b bad">${esc(x.rule)} 반영 거부</span> ${esc(x.reason)} — 전망에 넣지 않고 기록만 해요</li>`).join('')}
        ${(pv.closedScenarios || []).map((x) => `<li><span class="b asm">해소</span> 미확정 정보 ${esc((x.scenario && (x.scenario.label || x.scenario.kind)) || '')} 닫힘 — ${esc(x.reason || '')} <span class="muted">#${esc(scenarioSid(x))}</span></li>`).join('')}
        ${(pv.newTasks || []).map((t) => `<li>새 작업: ${esc(t)}</li>`).join('')}
      </ul>`;
      if (r.gone) out += '<p><span class="b bad">하회 구간이 사라져요</span> 그룹 CEO 상신 대상이 줄어드는 입력이라 근거를 꼭 적어 주세요.</p>';
    } else {
      out += '<p class="muted">영향 미리보기를 불러오지 못했어요. 입력 내용을 한 번 더 확인하고 반영하세요.</p>';
    }
    out += `<div class="formrow"><label for="rfWhy">설명(근거)${r.gone ? ' — 필수' : ''}</label><input id="rfWhy" maxlength="200" style="flex:1" placeholder="무엇을 보고 넣었는지(예: 거래처 통보 메일 7/20)" value="${esc(r.why || '')}" ${r.gone ? 'required' : ''}></div>
      <div class="actions"><button class="ok" data-ev-send="reforecastApply">이대로 반영</button><button class="ghost" data-ev-send="reforecastCancel">다시 고치기</button></div></div>`;
    return out;
  }
  function showRfPreview() { const box = $('#rfPreviewBox'); if (box) box.innerHTML = rfPreviewHtml(); }
  // 입력을 바꾸면 이전 미리보기는 버린다(미리 본 내용과 다른 값이 반영되지 않게)
  function invalidateRf(el) {
    if (!rfPreview || !el.closest || !el.closest('[data-form="reforecast"]')) return;
    rfPreview = null;
    showRfPreview();
  }

  function resubmitRows() {
    const elig = data.plans.filter((p) => ['pending', 'hold', 'rejected'].includes(p.status));
    if (!elig.length) return '<p class="muted">재상신할 수 있는 건(결재대기·보류·거절)이 없어요.</p>';
    const opts = elig.map((p) => `<option value="${p.id}">${p.id} ${esc(p.influencerName)} ${won(p.amount)} · ${p.settlementDate} · ${statusText(p)}</option>`).join('');
    let rows = '';
    for (let i = 0; i < rbRows; i += 1) {
      rows += `<div class="formrow"><select id="rbPlan${i}" aria-label="재상신 기안 ${i + 1}"><option value="">기안 선택</option>${opts}</select><label>새 금액(원)</label><input id="rbAmt${i}" type="number" min="1" max="${MAX_KRW}" step="1" style="width:150px"><label>새 집행일</label><input id="rbDate${i}" type="date" min="2026-07-01" max="2026-12-31"></div>`;
    }
    return `${rows}<div class="actions">${rbRows < 5 ? '<button class="ghost" data-ev-send="rbAdd">행 추가</button>' : ''}<span data-gate="resubmit"></span></div>`;
  }

  function parsePanel() {
    const ai = data.meta.aiMode === 'ai';
    let out = `<div class="card" style="border-color:var(--ai)"><h3>말로 입력 — AI 해석 <span class="b ai">AI</span></h3>
      <p class="muted">상황을 문장으로 적으면 AI 가 사건으로 바꾸고, 반영하면 무엇이 바뀌는지 먼저 보여 줘요. 반영은 확인 버튼을 눌러야 해요. 결재는 결재함에서 권한자가 직접 해요.</p>
      <div data-form="parse"><textarea id="ptText" required maxlength="1000" placeholder="예) 재무팀: LC-0001 정산이 30일 더 늦어져 결제조건이 120일이 됐다고 통보받음" ${ai ? '' : 'disabled'}></textarea>
      <div class="actions"><button id="ptBtn" data-ev-send="parse" ${ai ? '' : 'disabled'}>해석</button>${ai ? '' : '<span class="muted">AI 미연결 — 아래 양식으로 직접 입력해 주세요.</span>'}</div></div>`;
    const r = parseResult;
    if (r) {
      const p = r.parse || {};
      if (!p.ok) {
        out += `<p class="b bad">해석 실패: ${esc(p.message || r.error || p.error || '')}</p>`;
      } else {
        const ev = p.event;
        out += `<div class="memo" style="white-space:normal"><b>${esc(ev.type)}</b> · ${esc(ROLE_LABEL[ev.actor] || ev.actor)}<div>${esc(p.explanation)}</div>${ev.type === 'policy.changed' ? `<div>이사회 결의: <b>${ev.payload && ev.payload.resolved ? '예(기준 정책)' : '아니오(시나리오)'}</b></div>` : ''}<pre class="mono" style="white-space:pre-wrap;margin:6px 0">${esc(JSON.stringify(ev.payload, null, 1))}</pre></div>`;
        if (p.uncertain || (p.missing || []).length) out += `<p><span class="b warn">불확실</span> 부족한 정보: ${esc((p.missing || []).join(', ') || '—')}</p>`;
        for (const w of p.warnings || []) out += `<p><span class="b asm">경고</span> ${esc(w)}</p>`;
        for (const e of p.errors || []) out += `<p><span class="b bad">반영 불가</span> ${esc(e)}</p>`;
        const pv = r.preview;
        if (pv && pv.ok) {
          out += `<h3>반영하면 바뀌는 것 (미리보기)</h3><ul class="reasons">
            <li>하회 구간: ${win(pv.windowsBefore)} → <b>${win(pv.windowsAfter)}</b></li>
            ${pv.changed.length ? pv.changed.map((c) => `<li>${esc(c.id)} 승인권자 ${LV[c.from]} → <b>${LV[c.to]}</b></li>`).join('') : `<li>승인권자 변화 없음${(pv.alreadyConservative || []).length ? ' — 아래 건은 이 가정 때문에 이미 높은 쪽으로 올라가 있어요(R14)' : ''}</li>`}
            ${(pv.alreadyConservative || []).length ? `<li>이미 보수 상신 중: ${pv.alreadyConservative.map((x) => `${esc(x.id)}(${LV[x.base]}→<b>${LV[x.effective]}</b>)`).join(', ')}</li>` : ''}
            ${(pv.scenarios || []).map((sc) => `<li><span class="b asm">시나리오</span> ${esc(sc.label)}: ${win(sc.windows)}</li>`).join('')}
            ${pv.statusChanged.map((c) => `<li>${esc(c.id)} 상태 ${esc(STATUS[c.from] || c.from)} → <b>${esc(STATUS[c.to] || c.to)}</b></li>`).join('')}
            ${pv.contract.from !== pv.contract.to ? `<li>전속계약 ${esc(CSTATUS[pv.contract.from])} → <b>${esc(CSTATUS[pv.contract.to])}</b></li>` : ''}
            ${pv.rejected.map((x) => `<li><span class="b bad">${esc(x.rule)}</span> ${esc(x.reason)}</li>`).join('')}
            ${pv.newTasks.map((t) => `<li>새 작업: ${esc(t)}</li>`).join('')}
          </ul>`;
        }
        if (!(p.errors || []).length && r.parseSeq) out += '<div class="actions"><button class="ok" data-ev-send="parseApply">이대로 반영</button><button class="ghost" data-ev-send="parseClear">취소</button></div>';
        else out += '<div class="actions"><button class="ghost" data-ev-send="parseClear">닫기</button></div>';
      }
    }
    return `${out}</div>`;
  }

  function replyForm() {
    // 회신을 받을 수 있는 건만: 협상중인 계약, 조건부 승인 기안
    const c = data.contract;
    const opts = [];
    if (c.status === 'negotiating') opts.push(`<option value="${c.id}">전속계약(에이전시) — 협상중</option>`);
    for (const p of data.plans) if (p.status === 'conditional') opts.push(`<option value="${p.id}">${p.id} ${esc(p.influencerName)} — 조건부 승인</option>`);
    if (!opts.length) return '<p class="muted">지금 회신을 받을 건이 없어요. 협상중인 계약이나 조건부 승인 기안만 상대 회신을 받아요.</p>';
    return `<div class="formrow"><select id="rpTarget">${opts.join('')}</select><select id="rpReply"><option value="accept">수락</option><option value="reject">거절</option><option value="counter">역제안</option><option value="no_reply">무응답</option></select><input id="rpFee" type="number" min="1" max="${MAX_KRW}" step="1" placeholder="역제안 고정 피(원)"></div>
        <div class="actions" data-gate="reply"></div>`;
  }

  function renderEvents() {
    const hist = data.history.filter((h) => h.kind === 'event').slice(-20).reverse()
      .map((h) => `<li>#${h.seq} ${md(h.bizDate)} ${esc(ROLE_LABEL[h.actor] || h.actor)} — ${esc(h.type)}</li>`).join('');
    const jhist = data.history.filter((h) => h.kind === 'judgment').slice(-15).reverse()
      .map((h) => `<li>#${h.seq} ${esc(h.itemId)} v${h.version}: ${h.from !== h.to ? `${LV[h.from]} → ${LV[h.to]}` : `사실 변경(${LV[h.to]} 그대로)`}</li>`).join('');
    return `${parsePanel()}<div class="grid two"><div>
      <div class="card"><h3>재무 재전망 <span class="b mock">[모의]</span></h3>
        <div data-form="reforecast">
        <div class="formrow"><label>종류</label><select id="rfKind"><option value="terms_change">결제조건 변경</option><option value="outflow">추가 유출</option><option value="inflow">추가 유입</option></select></div>
        <div class="formrow" data-kinds="terms_change"><label>채널</label><select id="rfChannel"><option value="CH-03">CH-03 (LC-0001)</option><option value="CH-02">CH-02</option><option value="CH-04">CH-04</option><option value="CH-05">CH-05</option></select><label>기존 일수</label><input id="rfFrom" type="number" min="1" max="730" step="1" required value="90" style="width:80px"><label>변경 일수</label><input id="rfTo" type="number" min="1" max="730" step="1" required value="120" style="width:80px"></div>
        <div class="formrow" data-kinds="outflow inflow"><label>날짜</label><input id="rfDate" type="date" min="${HORIZON.start}" max="${HORIZON.end}" required value="2026-07-24"><label>금액(원)</label><input id="rfAmt" type="number" min="1" max="${MAX_KRW}" step="1" required placeholder="예: 500000000"></div>
        <div class="formrow" data-kinds="inflow"><label>유입 출처</label><select id="rfSource"><option value="operating">영업 회수</option><option value="group_support">그룹 지원</option></select></div>
        <div class="formrow"><label>확실성</label><select id="rfCert" required><option value="">골라 주세요</option><option value="confirmed">확정</option><option value="unconfirmed">미확정</option></select><input id="rfLabel" maxlength="200" placeholder="설명(근거)" style="flex:1"></div>
        ${resolvesRow()}
        <div class="actions" data-gate="reforecast"></div>
        </div>
        <div id="rfPreviewBox">${rfPreviewHtml()}</div>
        <p class="muted">반영 전에 하회 구간과 바뀌는 승인권자를 먼저 보여 줘요. 그룹 지원·미확정 유입은 stand-alone 원칙(R13)으로 기록만 하고 전망에 넣지 않아요.</p></div>
      <div class="card" data-form="reply"><h3>외부 회신 <span class="b mock">[모의]</span></h3>
        ${replyForm()}</div>
      <div class="card" data-form="correct"><h3>기안 정정</h3>
        <div class="formrow"><select id="pcPlan">${planOptions()}</select><label>집행일</label><input id="pcDate" type="date" min="2026-07-01" max="2026-12-31"><label>요청액</label><input id="pcAmt" type="number" min="1" max="${MAX_KRW}" step="1"></div>
        <input id="pcNote" maxlength="300" placeholder="정정 사유" style="width:100%"><div class="actions" data-gate="correct"></div></div>
      <div class="card" data-form="resubmit"><h3>변경 기안 재상신(새 묶음, R15)</h3>
        <p class="muted">금액이나 집행일을 바꾼 변경안만 새 묶음으로 올려요(한 번에 5건까지). 바꾼 값이 없는 행은 올리지 않아요.</p>
        ${resubmitRows()}</div>
    </div><div>
      <div class="card" data-form="policy"><h3>정책 변경 (면접 조건)</h3>
        <div class="formrow"><select id="pcKey"><option value="campaignItemLimit">캠페인 건별 전결 한도</option><option value="campaignBundleLimit">기안 총액 기준</option><option value="contractLimit">전속계약 CEO 기준</option></select><input id="pcVal" type="number" min="1" max="${MAX_KRW}" step="1" required placeholder="금액(원)"><label><input type="checkbox" id="pcRes"> 이사회 결의(그룹 CEO만)</label><span data-gate="policy"></span></div>
        <p class="muted">결의가 아니면 '정책안' 시나리오로만 계산해요 — 원본 승인 통제를 낮추지 않고, 더 엄격해지는 건만 반영해요(A05 §6).</p></div>
      <div class="card" data-form="assumption"><h3>가정 변경</h3>
        <div class="formrow"><select id="asKey">${data.assumptions.map((a) => `<option value="${a.key}">${esc(a.info.label)}</option>`).join('')}</select><select id="asVal"></select><label><input type="checkbox" id="asConf"> 확인된 값(가정 담당만)</label><span data-gate="assumption"></span></div></div>
      <div class="card"><h3>실적·비용 정정 <span class="b asm">[가정]</span></h3>
        <div class="formrow" data-form="perf"><select id="pfCamp">${Array.from(new Set(data.plans.map((p) => p.campaignId))).map((c) => `<option>${c}</option>`).join('')}</select><input id="pfCost" type="number" min="-${MAX_KRW}" max="${MAX_KRW}" step="1" required placeholder="추가 비용(원, 표본 기준)"><button data-ev-send="perf">실적 정정</button></div>
        <div class="formrow" data-form="cost"><select id="ccCountry"><option>미국</option><option>일본</option><option>동남아</option><option>국내</option></select><input id="ccPct" type="number" min="-100" max="300" step="any" required placeholder="배송비 변화(%)" style="width:140px"><button data-ev-send="cost">비용 변경</button></div></div>
      <div class="card"><h3>최근 사건</h3><ul class="reasons">${hist || '<li class="muted">없음</li>'}</ul><h3>판정 변경 이력</h3><ul class="reasons">${jhist || '<li class="muted">없음</li>'}</ul></div>
    </div></div>`;
  }

  function fillAssumptionValues() {
    const key = $('#asKey');
    if (!key) return;
    const a = data.assumptions.find((x) => x.key === key.value);
    $('#asVal').innerHTML = a.options.map((o) => `<option value="${o}" ${o === a.value ? 'selected' : ''}>${esc(a.info.values[o])}</option>`).join('');
  }

  // ---------- 근거·가정 ----------
  function renderEvidence() {
    const asm = data.assumptions.map((a) => `<tr><td><b>${esc(a.info.label)}</b><div class="muted">담당 ${esc(ROLE_LABEL[a.info.owner])}</div></td><td>${esc(a.info.values[a.value])}</td><td>${a.status === 'confirmed' ? '<span class="b ok">확인됨</span>' : '<span class="b asm">[가정]</span>'}</td></tr>`).join('');
    const alts = data.cash.alternatives.map((a) => `<tr><td class="mono">${esc(a.value)}</td><td>${a.windows.length ? a.windows.map((w) => `${md(w.start)}~${md(w.end)} 최저 ${eok(w.minBalance)}`).join(', ') : '하회 없음'}</td></tr>`).join('');
    const dep = data.plans.filter((p) => p.judgment.dependsOn.length).map((p) => `<li>${p.id}: 기본 ${LV[p.judgment.base.level]} → 상신 ${LV[p.judgment.effective.level]} (${p.judgment.dependsOn.join(', ')})</li>`).join('');
    const off = data.cash.official.map((o) => `<tr><td>${o.week}</td><td class="num">${eok(o.official)}</td><td class="num">${eok(o.recomputed)}</td><td class="num ${o.recomputed < data.cash.covenantMin ? 'diff' : ''}">${eok(o.diff)}</td></tr>`).join('');
    const perf = data.perf.map((p) => `<tr ${data.inversion.includes(p.id) ? 'style="background:var(--bad-soft)"' : ''}><td>${esc(p.name)} <span class="muted">${p.id}</span></td><td class="num">${pct(p.spendShare)} (${p.rankSpend})</td><td class="num">${num(p.nominalRoas)}</td><td class="num">${won(p.profitAfterSpend)} (${p.rankProfit})</td><td class="num">${num(p.realRoas)} (${p.rankRoas})</td><td class="num">${pct(p.stackedShare)}</td></tr>`).join('');
    const rej = data.cash.rejected.map((r) => `<li><b>${esc(r.rule)}</b> ${esc(r.change.label || '')} ${won(r.change.amountKrw)} — ${esc(r.reason)}</li>`).join('');
    const pol = data.policy;
    const polRows = Object.keys(pol.defaults).map((k) => `<tr><td class="mono">${esc(k)}</td><td class="num">${won(pol.defaults[k])}</td><td class="num">${won(pol.current[k])}${pol.current[k] !== pol.defaults[k] ? ' <span class="b mock">결의 [모의]</span>' : ''}</td><td class="num">${pol.scenario[k] != null ? `${won(pol.scenario[k])} <span class="b asm">정책안</span>` : '—'}</td></tr>`).join('');
    return `<h2>승인 한도 (원본 approval_authority_policy.md)</h2><div class="tablewrap"><table class="wide"><thead><tr><th>정책</th><th class="num">원본</th><th class="num">현재 기준</th><th class="num">결의 전 정책안</th></tr></thead><tbody>${polRows}</tbody></table></div>
      <h2>가정과 확인 상태</h2><div class="tablewrap"><table><thead><tr><th>가정</th><th>현재 값</th><th>상태</th></tr></thead><tbody>${asm}</tbody></table></div>
      <h2>민감도 — 가정이 바뀌면 하회 구간이 어떻게 바뀌나 <span class="b asm">필수 확장</span></h2>
      <div class="tablewrap"><table><thead><tr><th>대안 가정</th><th>하회 구간</th></tr></thead><tbody><tr><td><b>현재</b></td><td>${data.cash.windows.length ? data.cash.windows.map((w) => `${md(w.start)}~${md(w.end)} 최저 ${eok(w.minBalance)}`).join(', ') : '하회 없음'}</td></tr>${alts}</tbody></table></div>
      ${dep ? `<p>가정에 따라 승인권자가 갈리는 건(R14로 높은 쪽 상신):</p><ul class="reasons">${dep}</ul>` : '<p class="muted">가정 의존 건 없음</p>'}
      <h2>공식 전망 대조 (계산 정의 1.2 "반드시 대조")</h2>
      <p class="muted">재무팀 공식 전망은 주간 값이라 일별 covenant 를 증명하지 못해요. 7~8월 하회는 LC-0001(CH-03) 매출채권 3건(약 44억원)이 90일 조건으로 8월 말 이후 만기이기 때문이며, 같은 3건을 마스터의 45일로 두면 하회가 없어요 <span class="b calc">계산</span>. 공식 전망이 45일을 썼는지는 확인되지 않았어요.</p>
      <div class="tablewrap"><table class="wide"><thead><tr><th>주</th><th class="num">공식 전망</th><th class="num">재계산(주 마지막 영업일)</th><th class="num">차이</th></tr></thead><tbody>${off}</tbody></table></div>
      <h2>인플루언서 성과 (표본, 비중·순위로만) <span class="b asm">[가정] 비용</span></h2>
      <div class="tablewrap"><table class="wide"><thead><tr><th>인플루언서</th><th class="num">광고비 비중(순위)</th><th class="num">명목 ROAS</th><th class="num">실질 공헌이익(순위)</th><th class="num">실질 ROAS(순위)</th><th class="num">쿠폰 중복</th></tr></thead><tbody>${perf}</tbody></table></div>
      <p class="muted">공헌이익 = GMV − 환불 − 원가 − 채널 수수료 − 배송비 − 반품 물류비 − 광고비(각 1회, A05 §5). 붉은 행 = 광고비 상위 3명 중 공헌이익 하위 3명(배분 역전).</p>
      <h2>반영 거부된 입력</h2>${rej ? `<ul class="reasons">${rej}</ul>` : '<p class="muted">없음</p>'}
      <h2>닫힌 미확정 시나리오</h2>${(data.cash.closedScenarios || []).length ? `<ul class="reasons">${data.cash.closedScenarios.map((x) => `<li>${md(x.at)} ${esc((x.scenario && x.scenario.label) || (x.scenario && x.scenario.kind) || '')} — ${esc(x.reason)} <span class="muted">#${esc(scenarioSid(x))}${x.seq != null ? ` · 사건 #${esc(x.seq)}` : ''}</span></li>`).join('')}</ul>` : '<p class="muted">없음</p>'}
      <h2>원본 파일</h2><p class="muted mono">02_masil/financials/fin_cash_daily_ms · fin_ar_aging_ms · fin_ap_aging_ms · fin_cash_forecast_ms · inventory/sc_purchase_orders_ms · marketing/mkt_budget_plan_ms · mkt_orders_ms · mkt_returns_ms · mkt_coupons_ms · mkt_ad_spend_ms · mkt_cost_master_ms · master/m_campaign_ms · m_influencer_ms · m_channel_ms · inf001_exclusive_contract_notice.md · 00_common/approval_authority_policy.md · covenant_terms_ms.md</p>`;
  }

  // ---------- 그리기·이벤트 ----------
  function route() { return (location.hash.replace('#/', '') || 'dashboard').split('?')[0]; }

  // 다시 그려도 입력하던 값은 남긴다(오류 뒤·역할 바꾼 뒤)
  const ITEM_FIELDS = new Set(['decReason', 'decCond', 'decFee', 'decAgreed', 'opText']); // 고른 건마다 다른 입력
  function snapshotInputs() {
    const m = {};
    document.querySelectorAll('#view input[id], #view select[id], #view textarea[id]').forEach((el) => { m[el.id] = el.type === 'checkbox' ? el.checked : el.value; });
    return { values: m, sel: selected };
  }
  function restoreInputs(snap) {
    const m = snap.values;
    for (const [id, v] of Object.entries(m)) {
      if (ITEM_FIELDS.has(id) && snap.sel !== selected) continue; // 다른 건의 사유가 옮겨 가지 않게
      const el = document.getElementById(id);
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = v;
      else if (el.tagName === 'SELECT') { if (Array.from(el.options).some((o) => o.value === v)) el.value = v; } else el.value = v;
      if (id === 'asKey') fillAssumptionValues();
    }
    if (m.asVal != null && $('#asVal') && Array.from($('#asVal').options).some((o) => o.value === m.asVal)) $('#asVal').value = m.asVal;
  }

  function render(opts = {}) {
    if (!data) return;
    const kept = opts.keep ? snapshotInputs() : null;
    header();
    const tab = route();
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    const screens = { dashboard: renderDashboard, inbox: renderInbox, board: renderBoard, tasks: renderTasks, events: renderEvents, evidence: renderEvidence };
    $('#view').innerHTML = (screens[tab] || renderDashboard)();
    if (tab === 'events') fillAssumptionValues();
    if (kept) restoreInputs(kept);
    rfKindRows();
    rfResRows();
    refreshGates();
  }

  function openItem(id) {
    if (!id) return;
    selected = id;
    inboxScope = 'all';
    if (location.hash !== '#/inbox') location.hash = '#/inbox'; else render();
  }

  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-go],[data-item],[data-sel],[data-open],[data-dec],[data-act],[data-task],[data-gapbtn],[data-ev-send],[data-role-switch]');
    if (!t) return;
    if (t.dataset.go) {
      const [tab, r] = t.dataset.go.split(':');
      if (r) { role = r; safeSet('role', role); inboxScope = 'mine'; selected = null; }
      location.hash = `#/${tab}`;
      render();
      return;
    }
    if (t.dataset.item) return openItem(t.dataset.item);
    if (t.dataset.sel) { selected = t.dataset.sel; render(); return; }
    if (t.dataset.open) { ev.preventDefault(); openItem(t.dataset.open); return; }
    if (t.dataset.roleSwitch) {
      role = t.dataset.roleSwitch;
      safeSet('role', role);
      rfPreview = null;
      render({ keep: true });
      toast(`역할을 ${ro(ROLE_LABEL[role])} 바꿨어요. 입력한 값은 그대로예요.`);
      return;
    }
    if (busy) return; // 앞 요청이 끝나기 전에는 다른 변경을 보내지 않는다
    const form = t.closest('[data-form]');
    if (t.dataset.dec) {
      if (!validIn(form)) return;
      const id = t.parentElement.dataset.decide;
      const item = id === data.contract.id ? data.contract : data.plans.find((p) => p.id === id);
      const dec = t.dataset.dec;
      const payload = { itemId: id, decision: dec, judgmentVersion: item.judgment.version, reason: $('#decReason').value.trim(), conditions: $('#decCond').value.trim() || undefined };
      if (!payload.reason) return need($('#decReason'), '결정 사유를 적어 주세요.');
      if (dec === 'conditional' && !payload.conditions) return need($('#decCond'), '조건부 승인에는 조건이 필요해요.');
      if (dec === 'change') {
        if (!n('#decFee')) return need($('#decFee'), '조건변경에는 제안 고정 피(원)가 필요해요.');
        payload.terms = { fixedFeeKrw: n('#decFee') };
      }
      if (dec === 'renew' && n('#decAgreed')) payload.terms = { fixedFeeKrw: n('#decAgreed') };
      await send('decision.made', payload, '결정을 기록했어요. 후속 작업을 확인하세요.', { lock: form });
      return;
    }
    if (t.dataset.act === 'opinion') {
      if (!validIn(form)) return;
      const text = $('#opText').value.trim();
      if (!text) return need($('#opText'), '의견 내용을 적어 주세요.');
      await send('opinion.added', { itemId: t.dataset.id, text }, '의견을 남겼어요.', { lock: form });
      return;
    }
    if (t.dataset.act === 'memo') {
      const item = t.dataset.id === data.contract.id ? data.contract : data.plans.find((p) => p.id === t.dataset.id);
      t.textContent = '만드는 중…';
      const res = await post(`/api/items/${encodeURIComponent(t.dataset.id)}/memo`, { judgmentVersion: item.judgment.version, requestKey: rid() }, t);
      if (!res) { render({ keep: true }); return; }
      if (!res.ok) toast(res.body.error || '메모를 만들지 못했어요.', true); else toast('판단 메모를 기록했어요.');
      render({ keep: true });
      return;
    }
    if (t.dataset.task) {
      if (!validIn(form)) return;
      const evInput = document.querySelector(`[data-ev="${CSS.escape(t.dataset.task)}"]`);
      const evidence = evInput ? evInput.value.trim() : undefined;
      if (t.dataset.action === 'delivered' && !evidence) return need(evInput, '도달 증빙(모의)을 적어 주세요.');
      await send('task.updated', { taskId: t.dataset.task, action: t.dataset.action, evidence: evidence || undefined }, '작업을 처리했어요.', { lock: form });
      return;
    }
    if (t.dataset.gapbtn) {
      if (!validIn(form)) return;
      const g = t.dataset.gapbtn;
      const valEl = document.querySelector(`[data-gapval="${g}"]`);
      const ansEl = document.querySelector(`[data-gap="${g}"]`);
      if (!ansEl.value.trim()) return need(ansEl, '확인 회신 내용을 적어 주세요.');
      await send('gap.answered', { gapId: g, answer: ansEl.value.trim(), value: valEl ? valEl.value : undefined }, '확인 회신을 반영했어요. 관련 판정을 다시 계산했어요.', { lock: form });
      return;
    }
    const kind = t.dataset.evSend;
    if (!kind) return;
    if (kind === 'parse') {
      if (!validIn(form)) return;
      t.textContent = '해석 중…';
      const res = await post('/api/parse', { text: $('#ptText').value, requestKey: rid() }, form);
      if (!res) { render({ keep: true }); return; }
      parseResult = res.ok ? res.body : { parse: { ok: false }, error: res.body.error };
      if (!res.ok) toast(res.body.error || '해석하지 못했어요.', true);
      render({ keep: true });
      return;
    }
    if (kind === 'parseClear') { parseResult = null; render({ keep: true }); return; }
    if (kind === 'parseApply') {
      const res = await post(`/api/parse/${encodeURIComponent(parseResult.parseSeq)}/apply`, {}, t.parentElement);
      if (!res) return;
      if (!res.ok) toast(res.body.error || '반영하지 못했어요.', true);
      else { toast('AI 해석 사건을 반영했어요. 바뀐 판정을 확인하세요.'); parseResult = null; }
      render({ keep: true });
      return;
    }
    if (kind === 'rbAdd') { rbRows = Math.min(5, rbRows + 1); render({ keep: true }); return; }
    if (kind === 'reforecastCancel') { rfPreview = null; showRfPreview(); return; }
    if (kind === 'reforecastApply') {
      if (!rfPreview) return;
      if (rfPreview.seq !== data.meta.seq) { rfPreview = null; showRfPreview(); toast('그사이 상태가 바뀌었어요. 미리보기를 다시 봐 주세요.', true); return; }
      const why = $('#rfWhy');
      if (why && !why.checkValidity()) { why.reportValidity(); return; }
      const change = { ...rfPreview.payload.changes[0] };
      if (why && why.value.trim()) change.label = why.value.trim();
      const lock = t.parentElement;
      rfPreview = null;
      await send('finance.reforecast', { changes: [change] }, '재전망을 반영했어요. 바뀐 판정은 상황판·보드에서 확인하세요.', { lock });
      return;
    }
    if (!validIn(form)) return;
    if (kind === 'reforecast') {
      const k = $('#rfKind').value;
      const cert = $('#rfCert').value;
      const label = $('#rfLabel').value.trim();
      let change;
      if (k === 'terms_change') {
        if (n('#rfFrom') === n('#rfTo')) return need($('#rfTo'), '기존 일수와 변경 일수가 같아요.');
        change = { kind: k, channelId: $('#rfChannel').value, fromDays: n('#rfFrom'), toDays: n('#rfTo'), certainty: cert, label: label || `결제조건 ${n('#rfFrom')}→${n('#rfTo')}일` };
      } else {
        change = { kind: k, date: $('#rfDate').value, amountKrw: n('#rfAmt'), certainty: cert, source: k === 'inflow' ? $('#rfSource').value : 'finance', label: label || (k === 'outflow' ? '추가 유출' : '추가 유입') };
      }
      // 확정 입력이 해소하는 미확정 시나리오 항목을 골랐으면 그 sid 를 함께(고르지 않으면 서버 자동 규칙)
      if (cert === 'confirmed') { const resolves = chosenResolves(); if (resolves.length) change.resolves = resolves; }
      const payload = { changes: [change] };
      const res = await post('/api/preview', { type: 'finance.reforecast', actor: role, payload }, form);
      if (!res) return;
      // 실패(409 등)면 받아 온 새 상태로 다시 그리되 입력값은 남긴다(send 경로와 같게)
      if (!res.ok && res.status !== 404) { toast(res.body.error || '미리보기를 만들지 못했어요.', true); render({ keep: true }); return; }
      const pv = res.ok ? res.body.preview : null; // 서버에 미리보기가 없으면(404) 확인 단계만
      if (pv && pv.ok === false) { toast(pv.error || '미리보기를 만들지 못했어요.', true); return; }
      const gone = Boolean(pv && pv.windowsBefore.length > 0 && pv.windowsAfter.length === 0);
      rfPreview = { payload, preview: pv, seq: data.meta.seq, gone, why: label };
      showRfPreview();
      return;
    }
    if (kind === 'reply') {
      const target = $('#rpTarget').value;
      const fee = n('#rpFee');
      if ($('#rpReply').value === 'counter' && target === data.contract.id && !fee) return need($('#rpFee'), '역제안 고정 피(원)를 적어 주세요.');
      await send('external.reply', { target, reply: $('#rpReply').value, terms: fee ? { fixedFeeKrw: fee } : undefined }, '회신을 반영했어요.', { lock: form });
    } else if (kind === 'correct') {
      const p = data.plans.find((x) => x.id === $('#pcPlan').value);
      const date = $('#pcDate').value || undefined;
      const amt = n('#pcAmt');
      if (date === undefined && amt === undefined) return need($('#pcAmt'), '바꿀 집행일이나 요청액을 넣어 주세요.');
      if (p && (date === undefined || date === p.settlementDate) && (amt === undefined || amt === p.amount)) return need($('#pcAmt'), '지금 값과 같아요. 바뀐 값이 없어요.');
      await send('plan.corrected', { planId: $('#pcPlan').value, settlement_date: date, requested_budget_krw: amt, note: $('#pcNote').value.trim() || undefined }, '정정을 반영했어요.', { lock: form });
    } else if (kind === 'resubmit') {
      const items = [];
      const seen = new Set();
      for (let i = 0; i < rbRows; i += 1) {
        const id = $(`#rbPlan${i}`) && $(`#rbPlan${i}`).value;
        if (!id) continue;
        if (seen.has(id)) return need($(`#rbPlan${i}`), '같은 기안을 두 번 골랐어요.');
        seen.add(id);
        const p = data.plans.find((x) => x.id === id);
        const amt = n(`#rbAmt${i}`);
        const date = $(`#rbDate${i}`).value || undefined;
        const it = { planId: id };
        if (amt !== undefined && amt !== p.amount) it.requested_budget_krw = amt;
        if (date !== undefined && date !== p.settlementDate) it.settlement_date = date;
        if (!it.requested_budget_krw && !it.settlement_date) return need($(`#rbAmt${i}`), `${id}: 금액이나 집행일을 바꾼 변경안만 새 묶음으로 올려요.`);
        items.push(it);
      }
      if (!items.length) return need($('#rbPlan0'), '재상신할 기안을 고르세요.');
      if (await send('bundle.resubmitted', { items }, '새 묶음으로 재상신했어요.', { lock: form })) { rbRows = 1; render(); }
    } else if (kind === 'policy') {
      const resolved = $('#pcRes').checked;
      await send('policy.changed', { key: $('#pcKey').value, value: n('#pcVal'), resolved }, resolved ? '정책 변경 결의를 반영했어요. 승인권자를 다시 판정했어요.' : '정책안을 시나리오로 반영했어요(원본 통제 유지).', { lock: form });
    } else if (kind === 'assumption') {
      await send('assumption.changed', { key: $('#asKey').value, value: $('#asVal').value, confirmed: $('#asConf').checked }, '가정을 바꿨어요.', { lock: form });
    } else if (kind === 'perf') {
      await send('performance.corrected', { campaignId: $('#pfCamp').value, extraCostKrw: n('#pfCost') }, '실적 정정[가정]을 반영했어요.', { lock: form });
    } else if (kind === 'cost') {
      await send('cost.changed', { country: $('#ccCountry').value, shippingPctDelta: n('#ccPct') }, '비용 변경[가정]을 반영했어요.', { lock: form });
    }
  });

  document.addEventListener('change', (ev) => {
    const id = ev.target.id;
    if (id === 'inboxScope') { inboxScope = ev.target.value; selected = null; render(); return; }
    if (id === 'asKey') fillAssumptionValues();
    if (id === 'rfKind') rfKindRows();
    if (id === 'rfCert') rfResRows();
    if (['rpTarget', 'asKey', 'asConf', 'pcRes'].includes(id)) refreshGates();
    invalidateRf(ev.target);
  });
  document.addEventListener('input', (ev) => invalidateRf(ev.target));

  $('#role').addEventListener('change', (ev) => { role = ev.target.value; safeSet('role', role); selected = null; inboxScope = 'mine'; rfPreview = null; render({ keep: true }); });
  $('#clockForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const to = $('#clockTo').value;
    await send('clock.advanced', { to }, `업무일을 ${to} 로 옮겼어요. 기한 규칙을 적용했어요.`, { lock: ev.target });
  });
  $('#resetBtn').addEventListener('click', async (ev) => {
    if (busy) return;
    if (!window.confirm('이 브라우저의 작업 공간을 처음 상태(7/1)로 되돌릴까요?')) return;
    busy = true;
    ev.currentTarget.disabled = true;
    const btn = ev.currentTarget;
    try {
      const r = await fetch('/api/workspace/reset', { method: 'POST' });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || !body.meta) { toast(body.error || '초기화하지 못했어요.', true); return; }
      data = body; // 초기화 응답은 새 작업 공간 — 그대로 쓴다
      selected = null; parseResult = null; rfPreview = null; rbRows = 1;
      toast('처음 상태로 되돌렸어요.');
      render();
    } catch (e) {
      toast('서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.', true);
    } finally {
      busy = false;
      btn.disabled = false;
    }
  });
  window.addEventListener('hashchange', () => render());
  load();
}());
