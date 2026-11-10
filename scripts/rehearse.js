#!/usr/bin/env node
// 면접 리허설: 면접관 발화(JSON 배열)를 앱의 "말로 입력"에 넣고 해석·미리보기·반영 결과를 기록한다.
// 사용: node scripts/rehearse.js <발화.json> <결과.md> [앱 주소]
// 발화마다 새 작업 공간(쿠키)을 쓰므로 서로 섞이지 않는다. AI 호출 1회/발화.
// 개발 중 리허설 도구(앱 실행에는 필요 없음). 주의: 운영 앱 주소를 주면 발화마다 실제 AI 호출(과금)이 일어난다.
const fs = require('node:fs');

const [inFile, outFile, base = 'http://localhost:3000'] = process.argv.slice(2);
if (!inFile || !outFile) {
  console.error('사용: node scripts/rehearse.js <발화.json> <결과.md> [앱 주소]');
  process.exit(2);
}

const LV = ['마케팅팀', 'Masil 대표', '그룹 CEO/이사회'];
const win = (ws) => (ws && ws.length ? ws.map((w) => `${w.start}~${w.end}(최저 ${(w.minBalance / 1e8).toFixed(1)}억)`).join(', ') : '하회 없음');

async function call(path, cookie, body) {
  const r = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = r.headers.get('set-cookie');
  return { status: r.status, body: await r.json().catch(() => ({})), cookie: set ? set.split(';')[0] : cookie };
}

async function main() {
  const items = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  const lines = [`# 면접 리허설 결과 (${new Date().toISOString().slice(0, 16)}Z, ${base})`, '', '발화마다 새 작업 공간에서 말로 입력 → 해석 → 미리보기 → (오류가 없으면) 반영.', ''];
  for (const it of items) {
    const first = await call('/api/state');
    const cookie = first.cookie;
    const ws = first.body.meta ? first.body.meta.ws : undefined; // 변경 요청마다 작업 공간 세대(expectedWs)를 보낸다
    const parsed = await call('/api/parse', cookie, { text: it.utterance, requestKey: `rh-${it.id}-${Date.now()}`, expectedWs: ws });
    const p = parsed.body.parse || {};
    const pv = parsed.body.preview || {};
    lines.push(`## ${it.id} [${it.category}] ${it.utterance}`, '');
    lines.push(`- 면접관 기대: ${it.expected}`);
    lines.push(`- 흔한 오답: ${it.trap}`);
    if (parsed.status !== 200 || !p.ok) {
      lines.push(`- **해석 실패** (HTTP ${parsed.status}) ${parsed.body.error || p.error || ''}`, '');
      continue;
    }
    lines.push(`- 해석: \`${p.event.type}\` · ${p.event.actor} · ${JSON.stringify(p.event.payload)}`);
    lines.push(`- 설명: ${p.explanation}`);
    if (p.uncertain || (p.missing || []).length) lines.push(`- 불확실·부족 정보: ${(p.missing || []).join(' / ') || '—'}`);
    for (const w of p.warnings || []) lines.push(`- 경고: ${w}`);
    for (const e of p.errors || []) lines.push(`- **반영 불가**: ${e}`);
    if (pv.ok) {
      lines.push(`- 미리보기: 하회 ${win(pv.windowsBefore)} → ${win(pv.windowsAfter)}`);
      if (pv.changed.length) lines.push(`- 승인권자 변화: ${pv.changed.map((c) => `${c.id} ${LV[c.from]}→${LV[c.to]}`).join(', ')}`);
      if (pv.statusChanged.length) lines.push(`- 상태 변화: ${pv.statusChanged.map((c) => `${c.id} ${c.from}→${c.to}`).join(', ')}`);
      if (pv.contract.from !== pv.contract.to) lines.push(`- 계약: ${pv.contract.from} → ${pv.contract.to}`);
      if (pv.rejected.length) lines.push(`- 거부: ${pv.rejected.map((x) => `${x.rule} ${x.reason}`).join(' / ')}`);
      if ((pv.alreadyConservative || []).length) lines.push(`- 이미 보수 상신 중: ${pv.alreadyConservative.map((x) => `${x.id} ${LV[x.base]}→${LV[x.effective]}`).join(', ')}`);
      for (const sc of pv.scenarios || []) lines.push(`- 시나리오 ${sc.label}: 하회 ${win(sc.windows)}`);
    }
    if (!(p.errors || []).length && parsed.body.parseSeq) {
      const applied = await call(`/api/parse/${parsed.body.parseSeq}/apply`, parsed.cookie, { expectedWs: ws });
      lines.push(`- 반영: HTTP ${applied.status}${applied.body.error ? ` ${applied.body.error}` : ''}${applied.body.state ? ` → 업무일 ${applied.body.state.meta.bizDate}, 결재 대기 CEO ${applied.body.state.counts.pendingByLevel[2]}·대표 ${applied.body.state.counts.pendingByLevel[1]}·마케팅 ${applied.body.state.counts.pendingByLevel[0]}, 경고 ${applied.body.state.warnings.length}` : ''}`);
    }
    lines.push('');
  }
  fs.writeFileSync(outFile, `${lines.join('\n')}\n`);
  console.log(`기록: ${outFile} (${items.length}건)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
