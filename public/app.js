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
  const TASK_STATUS = { open: '열림', in_progress: '진행', done: '완료', cancelled: '취소', overdue: '지연' };

  let data = null;
  let role = safeGet('role') || 'group_ceo';
  let selected = null; // 결재함에서 고른 건
  let inboxScope = 'mine';
  let parseResult = null; // 자유 문장 해석 결과(미리보기)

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

  function toast(msg, err) {
    const el = document.createElement('div');
    el.className = `t${err ? ' err' : ''}`;
    el.textContent = msg;
    $('#toast').appendChild(el);
    setTimeout(() => el.remove(), err ? 7000 : 3500);
  }

  async function load() {
    const r = await fetch('/api/state');
    const body = await r.json();
    if (!r.ok) { toast(body.error || '불러오기 실패', true); return; }
    data = body;
    render();
  }

  async function send(type, payload, okMsg, opts = {}) {
    const r = await fetch('/api/events', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type, actor: opts.actor || role, payload, requestKey: rid(), sourceKind: opts.sourceKind }),
    });
    const body = await r.json();
    if (body.state) data = body.state;
    if (!r.ok) { toast(body.error || '처리하지 못했어요.', true); render(); return false; }
    toast(okMsg || '반영했어요.');
    render();
    return true;
  }

  // ---------- 공통 ----------
  function flagBadges(p) {
    const f = p.flags || {};
    const out = [];
    if (f.stale) out.push('<span class="b warn">낡음·재판정</span>');
    if (p.judgment && p.judgment.dependsOn.length) out.push('<span class="b asm">가정 의존</span>');
    if (f.elevate) out.push('<span class="b bad">권한상향·집행동결</span>');
    if (f.blocked) out.push('<span class="b bad">집행차단</span>');
    if (f.violation) out.push('<span class="b bad">통제위반</span>');
    if (f.unauthorized && !f.violation) out.push('<span class="b warn">권한 미경유</span>');
    if (f.autoOriginal) out.push('<span class="b warn">원안 자동확정</span>');
    if (p.corrected) out.push('<span class="b mock">정정됨</span>');
    return out.join('');
  }

  function statusText(p) { return STATUS[p.status] || p.status; }

  function isOpen(p) { return ['pending', 'hold'].includes(p.status) || (p.flags && p.flags.elevate); }
  function contractOpen(c) { return ['received', 'pending', 'effect_unknown'].includes(c.status); }

  function myInbox() {
    const lv = AUTH[role];
    const items = [];
    for (const p of data.plans) {
      if (!isOpen(p)) continue;
      if (inboxScope === 'all' || p.judgment.effective.level === lv) items.push({ kind: 'plan', id: p.id, lv: p.judgment.effective.level, due: p.operatingDeadline });
    }
    const c = data.contract;
    if (contractOpen(c) && (inboxScope === 'all' || c.judgment.effective.level === lv)) items.unshift({ kind: 'contract', id: c.id, lv: c.judgment.effective.level, due: c.facts.noticeDeadline });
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
  function cashChart() {
    const days = data.cash.days;
    const W = 880; const H = 240; const L = 56; const R = 12; const T = 12; const B = 28;
    const vals = days.map((d) => d.closing).concat(data.cash.official.map((o) => o.official));
    const max = Math.max(...vals, data.cash.covenantMin) * 1.05;
    const min = Math.min(0, ...vals);
    const x = (i) => L + (i / (days.length - 1)) * (W - L - R);
    const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
    const idx = Object.fromEntries(days.map((d, i) => [d.date, i]));
    let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Masil 일별 현금 전망">`;
    for (const w of data.cash.windows) {
      svg += `<rect x="${x(idx[w.start])}" y="${T}" width="${Math.max(2, x(idx[w.end]) - x(idx[w.start]))}" height="${H - T - B}" fill="var(--bad-soft)"/>`;
    }
    for (let v = 0; v <= max; v += 2e9) {
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v / 1e8}억</text>`;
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
    return `${svg}<div class="legend"><span><i class="sw" style="background:var(--accent)"></i>재계산 일말 잔액(계산 정의 1.2)</span><span><i class="sw" style="background:var(--warn);height:6px;border-radius:3px"></i>재무팀 공식 전망(주간)</span><span><i class="sw" style="background:var(--bad)"></i>covenant 30억원</span><span><i class="sw" style="background:var(--bad-soft);height:10px"></i>하회 구간</span></div>`;
  }

  function timeline() {
    const marks = [
      { date: '2026-07-17', title: '계약 통보 기한 · 기안 5건 확정', key: true },
      { date: '2026-07-21', title: '현금 하회 시작(재계산)', key: true },
      { date: '2026-08-14', title: '기안 12건 확정기한' },
      { date: '2026-08-31', title: '전속계약 만료' },
      { date: '2026-09-11', title: '기안 8건 확정기한' },
    ];
    return `<div class="timeline">${marks.map((m) => {
      const past = m.date < data.meta.bizDate;
      const soon = !past && m.date <= nextDay(nextDay(nextDay(data.meta.bizDate)));
      return `<div class="tl ${past ? 'past' : ''} ${soon ? 'soon' : ''} ${m.key ? 'key' : ''}"><b>${md(m.date)}</b><div class="muted">${esc(m.title)}</div></div>`;
    }).join('')}</div>`;
  }

  function renderDashboard() {
    const c = data.counts;
    const w0 = data.cash.windows[0];
    const kpi = (v, l, cls = '', go = '') => `<div class="card kpi ${cls} ${go ? 'click' : ''}" ${go ? `data-go="${go}"` : ''}><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const windowsText = data.cash.windows.length ? data.cash.windows.map((w) => `${md(w.start)}~${md(w.end)}`).join(', ') : '없음';
    return `
      <div class="grid cards">
        ${kpi(windowsText, `현금 하회 구간 · 최저 ${w0 ? eok(Math.min(...data.cash.windows.map((w) => w.minBalance))) : '—'}`, data.cash.windows.length ? 'bad' : 'ok', 'evidence')}
        ${kpi(c.pendingByLevel[2], '그룹 CEO/이사회 결재 대기', c.pendingByLevel[2] ? 'warn' : '', 'inbox:group_ceo')}
        ${kpi(c.pendingByLevel[1], 'Masil 대표 결재 대기', '', 'inbox:masil_ceo')}
        ${kpi(c.pendingByLevel[0], '마케팅팀 전결 대기', '', 'inbox:marketing')}
        ${kpi(c.dependent, '가정 의존 판정(R14 상향)', c.dependent ? 'warn' : '', 'evidence')}
        ${kpi(c.stale, '낡은 판정(재판정됨)', c.stale ? 'warn' : '', 'board')}
        ${kpi(c.violations + c.blocked + c.elevate, '통제위반·집행차단·권한상향', c.violations + c.blocked + c.elevate ? 'bad' : '', 'board')}
        ${kpi(c.openTasks, '열린 후속 작업', '', 'tasks')}
        ${kpi(c.openGaps, '미확인 정보 공백', c.openGaps ? 'warn' : '', 'tasks')}
      </div>
      <h2>지금 확인할 것</h2>
      ${data.warnings.length ? `<ul class="warnlist">${data.warnings.map((w) => `<li class="${['violation', 'unauthorized', 'blocked', 'elevate'].includes(w.kind) ? 'bad' : ''}" data-item="${esc(w.itemId)}">${esc(w.text)}</li>`).join('')}</ul>` : '<p class="muted">경고 없음</p>'}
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
      <div class="formrow"><input id="opText" placeholder="${esc(ROLE_LABEL[role])} 의견(결재권 없이 남김)" style="flex:1"><button class="ghost" data-act="opinion" data-id="${esc(itemId)}">의견 남기기</button></div>`;
  }

  function memoBlock(item) {
    const m = item.memo;
    const body = m
      ? `<div class="memo">${esc(m.text)}</div><div class="muted">${m.mode === 'ai' ? `<span class="b ai">AI</span> ${esc(m.model || '')}` : '<span class="b warn">템플릿(규칙 기반)</span>'} · 권고 <b>${esc(m.recommendationLabel || m.recommendation)}</b> · 숫자 검증 ${m.valid ? '<span class="b ok">통과</span>' : '<span class="b bad">실패</span>'}${m.aiRejected ? ` · <span class="b bad">AI 메모 폐기: 직접 쓴 숫자·없는 키 ${esc([].concat(m.aiRejected.unknown || []).join(', '))}</span>` : ''}${m.aiError ? ` · <span class="b warn">AI 호출 실패(${esc(m.aiError)})</span>` : ''} · 판정 버전 ${m.judgmentVersion}</div>`
      : '<p class="muted">이 판정 버전의 메모가 아직 없어요.</p>';
    return `<h3>AI 판단 메모 <span class="b ai">AI</span></h3>${body}<div class="actions"><button class="ghost" data-act="memo" data-id="${esc(item.id)}">${m ? '다시 생성' : 'AI 판단 메모 만들기'}</button></div><p class="muted">AI 는 설명·권고만 합니다. 승인권자와 숫자는 규칙 엔진이 정하고, 결재는 사람이 합니다.</p>`;
  }

  function planDetail(p) {
    const j = p.judgment;
    const pf = p.perf;
    const facts = [
      factRow('캠페인', `${esc(p.campaignId)} ${esc(p.campaignName)} · ${esc(p.country)} · ${esc(p.salesChannel)}`, '<span class="b src">원본</span>'),
      factRow('요청액', won(p.amount), `<span class="b src">원본</span>${p.corrected && p.original.requested_budget_krw !== p.amount ? ` <span class="b mock">정정 전 ${won(p.original.requested_budget_krw)}</span>` : ''}`),
      factRow('예상 GMV(기안 제시)', `${won(p.expectedGmv)} <span class="muted">— 승인 근거 아님(R9)</span>`, '<span class="b src">원본</span>'),
      factRow('집행일(현금 유출) / 확정기한', `${p.settlementDate} / ${p.deadline}`, `<span class="b src">원본</span>${p.corrected && p.original.settlement_date !== p.settlementDate ? ` <span class="b mock">정정 전 ${p.original.settlement_date}</span>` : ''}`),
      factRow('운영 기한', `${p.operatingDeadline}${p.settlementDate < p.deadline ? ' <span class="b warn">집행일이 확정기한보다 빠름</span>' : ''}`, '<span class="b calc">계산</span>'),
      factRow('기안 묶음', `${esc(p.bundleId)} 총 ${won((data.bundles.find((b) => b.id === p.bundleId) || {}).total)}`, '<span class="b calc">R15</span>'),
      factRow(`인플루언서 ${p.influencerName}`, `광고비 비중 ${pct(pf.spendShare)}(${pf.rankSpend}위) · 실질 공헌이익 ${pf.rankProfit}위 · 실질 ROAS ${num(pf.realRoas)}(${pf.rankRoas}위) · 쿠폰 중복 ${pct(pf.stackedShare)}${p.inversion ? ' <span class="b bad">배분 역전</span>' : ''}`, '<span class="b calc">표본·비중</span> <span class="b asm">[가정] 비용</span>'),
      factRow('이 캠페인 실적', `실질 ROAS ${num(p.campaignPerf.realRoas)} · 반품률 ${pct(p.campaignPerf.returnRate)}`, '<span class="b calc">표본</span>'),
    ].join('');
    const prev = j.previous ? `<div class="diff">판정 변경: v${j.previous.version} ${LV[j.previous.level]} → v${j.version} ${j.effectiveLabel}</div>` : '';
    const canDecide = AUTH[role] != null && AUTH[role] >= j.effective.level && isOpen(p);
    const approvals = p.approvals.length ? `<ul class="reasons">${p.approvals.map((a) => `<li>${md(a.at)} ${esc(ROLE_LABEL[a.role])} — ${esc(STATUS[a.decision === 'approve' ? 'approved' : a.decision === 'conditional' ? 'conditional' : a.decision === 'reject' ? 'rejected' : 'hold'])} (v${a.version}) ${esc(a.reason)}${a.conditions ? ` · 조건: ${esc(a.conditions)}` : ''}</li>`).join('')}</ul>` : '';
    return `
      <div class="card">
        <h3>${esc(p.id)} · <span class="st">${statusText(p)}</span> ${flagBadges(p)}</h3>
        <div>필요 승인권자 ${lvBadge(j.effective.level)} <span class="muted">판정 v${j.version}</span>${j.base.level !== j.effective.level ? ` <span class="muted">(기본 가정만 보면 ${LV[j.base.level]})</span>` : ''}</div>
        ${prev}${reasonsList(j)}
        <table class="facts">${facts}</table>
        ${sensitivity(j)}
        ${approvals ? `<h3>결재 이력</h3>${approvals}` : ''}
        ${memoBlock(p)}
        ${canDecide ? decisionForm(p.id, false, p) : `<p class="muted">${AUTH[role] == null ? '이 역할은 결재 권한이 없어요. 의견을 남길 수 있어요.' : isOpen(p) ? `이 건은 ${LV[j.effective.level]} 결재 대상이에요.` : '결정이 끝난 건이에요.'}</p>`}
        ${opinionsBlock(p.opinions, p.id)}
      </div>`;
  }

  function contractDetail(c) {
    const j = c.judgment;
    const facts = [
      factRow('상대', `${esc(c.influencerName)}(INF-001) 연간 전속`, '<span class="b src">원본</span>'),
      factRow('고정 피', `연 ${won(c.terms.fixedFeeKrw)}${c.proposed ? ` · 제안 ${won(c.proposed.fixedFeeKrw)}` : ''}`, '<span class="b src">원본</span>'),
      factRow('통보 기한 / 만료', `${c.facts.noticeDeadline} / ${c.facts.expiry}`, '<span class="b src">원본</span>'),
      factRow('미통보 시', '동일 조건 1년 자동 갱신(체결로 간주), 갱신 후 중도 해지 시 잔여 고정 피 50% 위약금', '<span class="b src">원본</span>'),
      factRow('성과 피 정산 조건', data.gaps.find((g) => g.id === 'perfFee').status === 'open' ? '<span class="b warn">미확인</span>' : esc(data.gaps.find((g) => g.id === 'perfFee').answer.answer), '<span class="b mock">공백</span>'),
      factRow('고정 피 지급 방식', esc(data.assumptions.find((a) => a.key === 'feeSchedule').info.values[data.assumptions.find((a) => a.key === 'feeSchedule').value]), '<span class="b asm">[가정]</span>'),
      factRow('혜인 성과', (() => { const pf = data.perf.find((x) => x.id === 'INF-001'); return `광고비 비중 ${pct(pf.spendShare)}(1위) · 실질 공헌이익 ${pf.rankProfit}위 · 실질 ROAS ${num(pf.realRoas)} · 쿠폰 중복 ${pct(pf.stackedShare)}`; })(), '<span class="b calc">표본·비중</span>'),
      factRow('통보', c.notice ? `${c.notice.kind === 'terminate' ? '해지' : '조건변경'} 통보 · 발송 ${c.notice.sentAt || '—'} · 도달 ${c.notice.deliveredAt || '—'}` : '없음', '<span class="b mock">[모의]</span>'),
    ].join('');
    const canDecide = AUTH[role] != null && AUTH[role] >= j.effective.level && contractOpen(c);
    return `
      <div class="card">
        <h3>${esc(c.id)} 전속계약 · <span class="st">${esc(CSTATUS[c.status] || c.status)}</span></h3>
        <div>필요 승인권자 ${lvBadge(j.effective.level)} <span class="muted">판정 v${j.version}</span></div>
        ${reasonsList(j)}
        <p class="muted">캠페인 확대 기안을 부결해도 이 계약은 갱신될 수 있어요(R8). 두 건의 기한을 함께 관리합니다.</p>
        <table class="facts">${facts}</table>
        ${memoBlock(c)}
        ${canDecide ? decisionForm(c.id, true) : `<p class="muted">${contractOpen(c) ? `이 계약은 ${LV[j.effective.level]} 결재 대상이에요.` : '결정이 끝났어요.'}</p>`}
        ${opinionsBlock(c.opinions, c.id)}
      </div>`;
  }

  function decisionForm(id, isContract, plan) {
    // 이미 확정된 건의 상위 추가 결재는 철회 불가 — 서버가 허용하는 결정(추가 승인·동결 유지)만 보여 준다.
    const locked = plan && ['confirmed', 'auto_confirmed'].includes(plan.status);
    const btn = isContract
      ? '<button class="ok" data-dec="renew">갱신 승인</button><button class="warn" data-dec="change">조건변경 제안</button><button class="danger" data-dec="terminate">해지 결정</button><button class="ghost" data-dec="hold">보류</button>'
      : locked
        ? '<button class="ok" data-dec="approve">상위 추가 승인(동결 해제)</button><button class="ghost" data-dec="hold">보류(집행 동결 유지)</button><span class="muted">확정된 건이라 거절·조건부로 철회할 수 없어요.</span>'
        : '<button class="ok" data-dec="approve">승인</button><button class="warn" data-dec="conditional">조건부 승인</button><button class="danger" data-dec="reject">거절</button><button class="ghost" data-dec="hold">보류(정보 요청)</button>';
    return `<h3>결정 (${esc(ROLE_LABEL[role])})</h3>
      <div class="formrow"><textarea id="decReason" placeholder="결정 사유(필수)"></textarea></div>
      <div class="formrow"><input id="decCond" placeholder="${isContract ? '승인 조건(성과 피 미확인이면 필수)' : '조건(조건부 승인 시)'}" style="flex:1">${isContract ? '<input id="decFee" type="number" min="1" placeholder="제안 고정 피(원)">' : ''}</div>
      <div class="actions" data-decide="${esc(id)}">${btn}</div>`;
  }

  function renderInbox() {
    const items = myInbox();
    if (selected && !items.find((x) => x.id === selected) && !(data.plans.find((p) => p.id === selected) || selected === data.contract.id)) selected = null;
    if (!selected && items.length) selected = items[0].id;
    const rows = items.map((it) => {
      if (it.kind === 'contract') {
        const c = data.contract;
        return `<tr class="click ${selected === c.id ? 'sel' : ''}" data-sel="${c.id}"><td><b>전속계약</b><div class="muted">${esc(c.influencerName)} 연 ${eok(c.terms.fixedFeeKrw)}</div></td><td>${md(c.facts.noticeDeadline)}</td><td>${lvBadge(it.lv)}</td></tr>`;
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
  function renderBoard() {
    const c = data.contract;
    const rows = data.plans.map((p) => `<tr class="click" data-open="${p.id}">
      <td><b>${p.id}</b></td><td>${esc(p.influencerName)}<div class="muted">${esc(p.country)} · ${esc(p.salesChannel)}</div></td>
      <td class="num">${won(p.amount)}</td><td>${p.settlementDate}</td><td>${p.deadline}</td>
      <td>${statusText(p)}</td><td>${lvBadge(p.judgment.effective.level)}${p.judgment.previous ? `<div class="diff">v${p.judgment.previous.version} ${LV[p.judgment.previous.level]} →</div>` : ''}</td>
      <td class="num">${p.perf.rankProfit}위</td><td>${flagBadges(p)}</td></tr>`).join('');
    return `<h2>전속계약</h2>
      <div class="tablewrap"><table><thead><tr><th>계약</th><th>상태</th><th>고정 피</th><th>통보 기한</th><th>승인권자</th></tr></thead><tbody>
      <tr class="click" data-open="${c.id}"><td><b>${c.id}</b> ${esc(c.influencerName)}</td><td>${esc(CSTATUS[c.status] || c.status)}</td><td>${won(c.terms.fixedFeeKrw)}</td><td>${c.facts.noticeDeadline}</td><td>${lvBadge(c.judgment.effective.level)}</td></tr>
      </tbody></table></div>
      <h2>캠페인 확대 기안 25건 <span class="muted">(묶음 총액 ${won(data.bundles[0].total)})</span></h2>
      <div class="tablewrap"><table><thead><tr><th>기안</th><th>인플루언서</th><th class="num">요청액</th><th>집행일</th><th>확정기한</th><th>상태</th><th>승인권자</th><th class="num">공헌이익 순위</th><th>표시</th></tr></thead><tbody>${rows}</tbody></table></div>`;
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
      const acts = can ? `<div class="actions">${isNotice ? `<button class="ghost" data-task="${esc(t.id)}" data-action="sent">발송(모의)</button><input placeholder="도달 증빙(모의)" data-ev="${esc(t.id)}"><button data-task="${esc(t.id)}" data-action="delivered">도달 확인</button>` : `<input placeholder="처리 내용·회신(모의)" data-ev="${esc(t.id)}"><button data-task="${esc(t.id)}" data-action="done">완료</button>`}<button class="ghost" data-task="${esc(t.id)}" data-action="cancel">취소</button></div>` : '';
      const last = t.log.length ? `<div class="muted">${t.log.map((l) => `${md(l.at)} ${esc(l.action)}${l.evidence ? `: ${esc(l.evidence)}` : ''}`).join(' · ')}</div>` : '';
      return `<tr><td><span class="b ${t.status === 'overdue' ? 'bad' : t.status === 'done' ? 'ok' : 'warn'}">${TASK_STATUS[t.status]}</span></td><td>${esc(t.title)}${t.itemId ? ` <a href="#/inbox" data-open="${esc(t.itemId)}">열기</a>` : ''}${last}${acts}</td><td>${t.due || '—'}</td></tr>`;
    };
    const blocks = order.filter((r) => groups[r]).map((r) => `<h2>${esc(ROLE_LABEL[r])} ${r === mine ? '<span class="b lv1">내 작업</span>' : ''}</h2>
      <div class="tablewrap"><table><thead><tr><th>상태</th><th>작업</th><th>기한</th></tr></thead><tbody>${groups[r].map(taskRow).join('')}</tbody></table></div>`).join('');
    const gaps = data.gaps.map((g) => {
      const can = g.status === 'open' && g.owner === role;
      const valueSel = g.id === 'overdue' || g.id === 'feeSchedule'
        ? `<select data-gapval="${g.id}">${data.assumptions.find((a) => a.key === g.id).options.map((o) => `<option value="${o}">${esc(data.assumptions.find((a) => a.key === g.id).info.values[o])}</option>`).join('')}</select>` : '';
      return `<tr><td>${g.status === 'open' ? '<span class="b warn">미확인</span>' : '<span class="b ok">회신</span>'}</td><td><b>${esc(g.title)}</b><div class="muted">막는 판단: ${esc(g.blocks)} · 기본 처리: ${esc(g.fallback)}</div>${g.answer ? `<div>회신(${md(g.answer.at)}): ${esc(g.answer.answer)} <span class="b mock">[모의]</span></div>` : ''}${can ? `<div class="formrow">${valueSel}<input data-gap="${g.id}" placeholder="확인 회신 내용(모의)" style="flex:1"><button data-gapbtn="${g.id}">회신 입력</button></div>` : ''}</td><td>${esc(ROLE_LABEL[g.owner])}</td></tr>`;
    }).join('');
    return `${blocks || '<p class="muted">작업이 없어요.</p>'}<h2>정보 공백 (원본에 없음)</h2><div class="tablewrap"><table><thead><tr><th>상태</th><th>공백</th><th>담당</th></tr></thead><tbody>${gaps}</tbody></table></div>`;
  }

  // ---------- 사건 입력 ----------
  function planOptions() { return data.plans.map((p) => `<option value="${p.id}">${p.id} ${esc(p.influencerName)} ${won(p.amount)}</option>`).join(''); }

  function parsePanel() {
    const ai = data.meta.aiMode === 'ai';
    let out = `<div class="card" style="border-color:var(--ai)"><h3>말로 입력 — AI 해석 <span class="b ai">AI</span></h3>
      <p class="muted">상황을 문장으로 적으면 AI 가 사건으로 바꾸고, 반영하면 무엇이 바뀌는지 먼저 보여 줘요. 반영은 확인 버튼을 눌러야 해요. 결재는 결재함에서 권한자가 직접 해요.</p>
      <textarea id="ptText" placeholder="예) 재무팀: LC-0001 정산이 30일 더 늦어져 결제조건이 120일이 됐다고 통보받음" ${ai ? '' : 'disabled'}></textarea>
      <div class="actions"><button id="ptBtn" data-ev-send="parse" ${ai ? '' : 'disabled'}>해석</button>${ai ? '' : '<span class="muted">AI 미연결 — 아래 양식으로 직접 입력해 주세요.</span>'}</div>`;
    const r = parseResult;
    if (r) {
      const p = r.parse || {};
      if (!p.ok) {
        out += `<p class="b bad">해석 실패: ${esc(r.error || p.error || '')}</p>`;
      } else {
        const ev = p.event;
        out += `<div class="memo" style="white-space:normal"><b>${esc(ev.type)}</b> · ${esc(ROLE_LABEL[ev.actor] || ev.actor)}<div>${esc(p.explanation)}</div><pre class="mono" style="white-space:pre-wrap;margin:6px 0">${esc(JSON.stringify(ev.payload, null, 1))}</pre></div>`;
        if (p.uncertain || (p.missing || []).length) out += `<p><span class="b warn">불확실</span> 부족한 정보: ${esc((p.missing || []).join(', ') || '—')}</p>`;
        for (const w of p.warnings || []) out += `<p><span class="b asm">경고</span> ${esc(w)}</p>`;
        for (const e of p.errors || []) out += `<p><span class="b bad">반영 불가</span> ${esc(e)}</p>`;
        const pv = r.preview;
        if (pv && pv.ok) {
          const win = (ws) => (ws.length ? ws.map((w) => `${md(w.start)}~${md(w.end)} 최저 ${eok(w.minBalance)}`).join(', ') : '하회 없음');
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

  function renderEvents() {
    const hist = data.history.filter((h) => h.kind === 'event').slice(-20).reverse()
      .map((h) => `<li>#${h.seq} ${md(h.bizDate)} ${esc(ROLE_LABEL[h.actor] || h.actor)} — ${esc(h.type)}</li>`).join('');
    const jhist = data.history.filter((h) => h.kind === 'judgment').slice(-15).reverse()
      .map((h) => `<li>#${h.seq} ${esc(h.itemId)} v${h.version}: ${LV[h.from]} → ${LV[h.to]}</li>`).join('');
    return `${parsePanel()}<div class="grid two"><div>
      <div class="card"><h3>재무 재전망 <span class="b mock">[모의]</span></h3>
        <div class="formrow"><select id="rfKind"><option value="terms_change">결제조건 변경</option><option value="outflow">추가 유출</option><option value="inflow">추가 유입</option></select></div>
        <div class="formrow"><label>채널</label><select id="rfChannel"><option value="CH-03">CH-03 (LC-0001)</option><option value="CH-02">CH-02</option><option value="CH-04">CH-04</option><option value="CH-05">CH-05</option></select><label>기존 일수</label><input id="rfFrom" type="number" value="90" style="width:80px"><label>변경 일수</label><input id="rfTo" type="number" value="120" style="width:80px"></div>
        <div class="formrow"><label>날짜</label><input id="rfDate" type="date" min="2026-07-01" max="2026-09-30" value="2026-07-24"><label>금액(원)</label><input id="rfAmt" type="number" min="1" placeholder="예: 500000000"></div>
        <div class="formrow"><label>유입 출처</label><select id="rfSource"><option value="operating">영업 회수</option><option value="group_support">그룹 지원</option></select><label>확실성</label><select id="rfCert"><option value="confirmed">확정</option><option value="unconfirmed">미확정</option></select><input id="rfLabel" placeholder="설명" style="flex:1"></div>
        <button data-ev-send="reforecast">재전망 반영</button>
        <p class="muted">그룹 지원·미확정 유입은 stand-alone 원칙(R13)으로 기록만 하고 전망에 넣지 않아요.</p></div>
      <div class="card"><h3>외부 회신 <span class="b mock">[모의]</span></h3>
        <div class="formrow"><select id="rpTarget"><option value="CT-INF-001">전속계약(에이전시)</option>${planOptions()}</select><select id="rpReply"><option value="accept">수락</option><option value="reject">거절</option><option value="counter">역제안</option><option value="no_reply">무응답</option></select><input id="rpFee" type="number" placeholder="역제안 고정 피(원)"></div>
        <button data-ev-send="reply">회신 반영</button></div>
      <div class="card"><h3>기안 정정</h3>
        <div class="formrow"><select id="pcPlan">${planOptions()}</select><label>집행일</label><input id="pcDate" type="date" min="2026-07-01" max="2026-12-31"><label>요청액</label><input id="pcAmt" type="number" min="1"></div>
        <input id="pcNote" placeholder="정정 사유" style="width:100%"><div class="actions"><button data-ev-send="correct">정정 반영</button></div></div>
      <div class="card"><h3>변경 기안 재상신(새 묶음, R15)</h3>
        <input id="rbPlans" placeholder="기안 ID 쉼표 구분 (예: PLAN-020,PLAN-021)" style="width:100%"><div class="actions"><button data-ev-send="resubmit">재상신</button></div></div>
    </div><div>
      <div class="card"><h3>정책 변경 (면접 조건)</h3>
        <div class="formrow"><select id="pcKey"><option value="campaignItemLimit">캠페인 건별 전결 한도</option><option value="campaignBundleLimit">기안 총액 기준</option><option value="contractLimit">전속계약 CEO 기준</option></select><input id="pcVal" type="number" min="1" placeholder="금액(원)"><label><input type="checkbox" id="pcRes"> 이사회 결의(그룹 CEO만)</label><button data-ev-send="policy">정책 반영</button></div>
        <p class="muted">결의가 아니면 '정책안' 시나리오로만 계산해요 — 원본 승인 통제를 낮추지 않고, 더 엄격해지는 건만 반영해요(A05 §6).</p></div>
      <div class="card"><h3>가정 변경</h3>
        <div class="formrow"><select id="asKey">${data.assumptions.map((a) => `<option value="${a.key}">${esc(a.info.label)}</option>`).join('')}</select><select id="asVal"></select><label><input type="checkbox" id="asConf"> 확인된 값</label><button data-ev-send="assumption">가정 반영</button></div></div>
      <div class="card"><h3>실적·비용 정정 <span class="b asm">[가정]</span></h3>
        <div class="formrow"><select id="pfCamp">${Array.from(new Set(data.plans.map((p) => p.campaignId))).map((c) => `<option>${c}</option>`).join('')}</select><input id="pfCost" type="number" placeholder="추가 비용(원, 표본 기준)"><button data-ev-send="perf">실적 정정</button></div>
        <div class="formrow"><select id="ccCountry"><option>미국</option><option>일본</option><option>동남아</option><option>국내</option></select><input id="ccPct" type="number" placeholder="배송비 변화(%)" style="width:140px"><button data-ev-send="cost">비용 변경</button></div></div>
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
    return `<h2>승인 한도 (원본 approval_authority_policy.md)</h2><div class="tablewrap"><table><thead><tr><th>정책</th><th class="num">원본</th><th class="num">현재 기준</th><th class="num">결의 전 정책안</th></tr></thead><tbody>${polRows}</tbody></table></div>
      <h2>가정과 확인 상태</h2><div class="tablewrap"><table><thead><tr><th>가정</th><th>현재 값</th><th>상태</th></tr></thead><tbody>${asm}</tbody></table></div>
      <h2>민감도 — 가정이 바뀌면 하회 구간이 어떻게 바뀌나 <span class="b asm">필수 확장</span></h2>
      <div class="tablewrap"><table><thead><tr><th>대안 가정</th><th>하회 구간</th></tr></thead><tbody><tr><td><b>현재</b></td><td>${data.cash.windows.length ? data.cash.windows.map((w) => `${md(w.start)}~${md(w.end)} 최저 ${eok(w.minBalance)}`).join(', ') : '하회 없음'}</td></tr>${alts}</tbody></table></div>
      ${dep ? `<p>가정에 따라 승인권자가 갈리는 건(R14로 높은 쪽 상신):</p><ul class="reasons">${dep}</ul>` : '<p class="muted">가정 의존 건 없음</p>'}
      <h2>공식 전망 대조 (계산 정의 1.2 "반드시 대조")</h2>
      <p class="muted">재무팀 공식 전망은 주간 값이라 일별 covenant 를 증명하지 못해요. 7~8월 하회는 LC-0001(CH-03) 매출채권 3건(약 44억원)이 90일 조건으로 8월 말 이후 만기이기 때문이며, 같은 3건을 마스터의 45일로 두면 하회가 없어요 <span class="b calc">계산</span>. 공식 전망이 45일을 썼는지는 확인되지 않았어요.</p>
      <div class="tablewrap"><table><thead><tr><th>주</th><th class="num">공식 전망</th><th class="num">재계산(주 마지막 영업일)</th><th class="num">차이</th></tr></thead><tbody>${off}</tbody></table></div>
      <h2>인플루언서 성과 (표본, 비중·순위로만) <span class="b asm">[가정] 비용</span></h2>
      <div class="tablewrap"><table><thead><tr><th>인플루언서</th><th class="num">광고비 비중(순위)</th><th class="num">명목 ROAS</th><th class="num">실질 공헌이익(순위)</th><th class="num">실질 ROAS(순위)</th><th class="num">쿠폰 중복</th></tr></thead><tbody>${perf}</tbody></table></div>
      <p class="muted">공헌이익 = GMV − 환불 − 원가 − 채널 수수료 − 배송비 − 반품 물류비 − 광고비(각 1회, A05 §5). 붉은 행 = 광고비 상위 3명 중 공헌이익 하위 3명(배분 역전).</p>
      <h2>반영 거부된 입력</h2>${rej ? `<ul class="reasons">${rej}</ul>` : '<p class="muted">없음</p>'}
      <h2>원본 파일</h2><p class="muted mono">02_masil/financials/fin_cash_daily_ms · fin_ar_aging_ms · fin_ap_aging_ms · fin_cash_forecast_ms · inventory/sc_purchase_orders_ms · marketing/mkt_budget_plan_ms · mkt_orders_ms · mkt_returns_ms · mkt_coupons_ms · mkt_ad_spend_ms · mkt_cost_master_ms · master/m_campaign_ms · m_influencer_ms · m_channel_ms · inf001_exclusive_contract_notice.md · 00_common/approval_authority_policy.md · covenant_terms_ms.md</p>`;
  }

  // ---------- 그리기·이벤트 ----------
  function route() { return (location.hash.replace('#/', '') || 'dashboard').split('?')[0]; }

  function render() {
    if (!data) return;
    header();
    const tab = route();
    document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    const screens = { dashboard: renderDashboard, inbox: renderInbox, board: renderBoard, tasks: renderTasks, events: renderEvents, evidence: renderEvidence };
    $('#view').innerHTML = (screens[tab] || renderDashboard)();
    if (tab === 'events') fillAssumptionValues();
  }

  function openItem(id) {
    if (!id) return;
    selected = id;
    inboxScope = 'all';
    if (location.hash !== '#/inbox') location.hash = '#/inbox'; else render();
  }

  document.addEventListener('click', async (ev) => {
    const t = ev.target.closest('[data-go],[data-item],[data-sel],[data-open],[data-dec],[data-act],[data-task],[data-gapbtn],[data-ev-send]');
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
    if (t.dataset.dec) {
      const id = t.parentElement.dataset.decide;
      const item = id === data.contract.id ? data.contract : data.plans.find((p) => p.id === id);
      const payload = { itemId: id, decision: t.dataset.dec, judgmentVersion: item.judgment.version, reason: $('#decReason').value.trim(), conditions: $('#decCond').value.trim() || undefined };
      if (t.dataset.dec === 'change') payload.terms = { fixedFeeKrw: Number($('#decFee').value) };
      await send('decision.made', payload, '결정을 기록했어요. 후속 작업을 확인하세요.');
      return;
    }
    if (t.dataset.act === 'opinion') {
      const text = $('#opText').value.trim();
      await send('opinion.added', { itemId: t.dataset.id, text }, '의견을 남겼어요.');
      return;
    }
    if (t.dataset.act === 'memo') {
      t.disabled = true;
      t.textContent = '만드는 중…';
      const item = t.dataset.id === data.contract.id ? data.contract : data.plans.find((p) => p.id === t.dataset.id);
      const r = await fetch(`/api/items/${encodeURIComponent(t.dataset.id)}/memo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ judgmentVersion: item.judgment.version, requestKey: rid() }) });
      const body = await r.json().catch(() => ({}));
      if (body.state) data = body.state;
      if (!r.ok) toast(body.error || '메모를 만들지 못했어요.', true); else toast('판단 메모를 기록했어요.');
      render();
      return;
    }
    if (t.dataset.task) {
      const evInput = document.querySelector(`[data-ev="${CSS.escape(t.dataset.task)}"]`);
      await send('task.updated', { taskId: t.dataset.task, action: t.dataset.action, evidence: evInput ? evInput.value.trim() : undefined }, '작업을 처리했어요.');
      return;
    }
    if (t.dataset.gapbtn) {
      const g = t.dataset.gapbtn;
      const valEl = document.querySelector(`[data-gapval="${g}"]`);
      await send('gap.answered', { gapId: g, answer: document.querySelector(`[data-gap="${g}"]`).value.trim(), value: valEl ? valEl.value : undefined }, '확인 회신을 반영했어요. 관련 판정을 다시 계산했어요.');
      return;
    }
    const kind = t.dataset.evSend;
    if (!kind) return;
    const n = (s) => (s && $(s).value !== '' ? Number($(s).value) : undefined);
    if (kind === 'parse') {
      t.disabled = true;
      t.textContent = '해석 중…';
      const r = await fetch('/api/parse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: $('#ptText').value, requestKey: rid() }) });
      const body = await r.json().catch(() => ({}));
      if (body.state) data = body.state;
      parseResult = r.ok ? body : { parse: { ok: false }, error: body.error };
      if (!r.ok) toast(body.error || '해석하지 못했어요.', true);
      const keep = $('#ptText') ? $('#ptText').value : '';
      render();
      if ($('#ptText')) $('#ptText').value = keep;
      return;
    }
    if (kind === 'parseClear') { parseResult = null; render(); return; }
    if (kind === 'parseApply') {
      const r = await fetch(`/api/parse/${encodeURIComponent(parseResult.parseSeq)}/apply`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      const body = await r.json().catch(() => ({}));
      if (body.state) data = body.state;
      if (!r.ok) toast(body.error || '반영하지 못했어요.', true);
      else { toast('AI 해석 사건을 반영했어요. 바뀐 판정을 확인하세요.'); parseResult = null; }
      render();
      return;
    }
    if (kind === 'reforecast') {
      const k = $('#rfKind').value;
      const change = k === 'terms_change'
        ? { kind: k, channelId: $('#rfChannel').value, fromDays: n('#rfFrom'), toDays: n('#rfTo'), label: $('#rfLabel').value || `결제조건 ${n('#rfFrom')}→${n('#rfTo')}일` }
        : { kind: k, date: $('#rfDate').value, amountKrw: n('#rfAmt'), label: $('#rfLabel').value || (k === 'outflow' ? '추가 유출' : '추가 유입'), source: k === 'inflow' ? $('#rfSource').value : 'finance', certainty: $('#rfCert').value };
      await send('finance.reforecast', { changes: [change] }, '재전망을 반영했어요. 바뀐 판정은 상황판·보드에서 확인하세요.');
    } else if (kind === 'reply') {
      const fee = n('#rpFee');
      await send('external.reply', { target: $('#rpTarget').value, reply: $('#rpReply').value, terms: fee ? { fixedFeeKrw: fee } : undefined }, '회신을 반영했어요.');
    } else if (kind === 'correct') {
      await send('plan.corrected', { planId: $('#pcPlan').value, settlement_date: $('#pcDate').value || undefined, requested_budget_krw: n('#pcAmt'), note: $('#pcNote').value || undefined }, '정정을 반영했어요.');
    } else if (kind === 'resubmit') {
      const items = $('#rbPlans').value.split(',').map((s) => s.trim()).filter(Boolean).map((planId) => ({ planId }));
      await send('bundle.resubmitted', { items }, '새 묶음으로 재상신했어요.');
    } else if (kind === 'policy') {
      const resolved = $('#pcRes').checked;
      await send('policy.changed', { key: $('#pcKey').value, value: n('#pcVal'), resolved }, resolved ? '정책 변경 결의를 반영했어요. 승인권자를 다시 판정했어요.' : '정책안을 시나리오로 반영했어요(원본 통제 유지).');
    } else if (kind === 'assumption') {
      await send('assumption.changed', { key: $('#asKey').value, value: $('#asVal').value, confirmed: $('#asConf').checked }, '가정을 바꿨어요.');
    } else if (kind === 'perf') {
      await send('performance.corrected', { campaignId: $('#pfCamp').value, extraCostKrw: n('#pfCost') }, '실적 정정[가정]을 반영했어요.');
    } else if (kind === 'cost') {
      await send('cost.changed', { country: $('#ccCountry').value, shippingPctDelta: n('#ccPct') }, '비용 변경[가정]을 반영했어요.');
    }
  });

  document.addEventListener('change', (ev) => {
    if (ev.target.id === 'inboxScope') { inboxScope = ev.target.value; selected = null; render(); }
    if (ev.target.id === 'asKey') fillAssumptionValues();
  });

  $('#role').addEventListener('change', (ev) => { role = ev.target.value; safeSet('role', role); selected = null; inboxScope = 'mine'; render(); });
  $('#clockForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await send('clock.advanced', { to: $('#clockTo').value }, `업무일을 ${$('#clockTo').value} 로 옮겼어요. 기한 규칙을 적용했어요.`);
  });
  $('#resetBtn').addEventListener('click', async () => {
    if (!window.confirm('이 브라우저의 작업 공간을 처음 상태(7/1)로 되돌릴까요?')) return;
    const r = await fetch('/api/workspace/reset', { method: 'POST' });
    data = await r.json();
    selected = null;
    toast('처음 상태로 되돌렸어요.');
    render();
  });
  window.addEventListener('hashchange', render);
  load();
}());
