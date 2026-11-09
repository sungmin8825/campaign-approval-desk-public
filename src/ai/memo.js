// AI 판단 메모 — 엔진이 정한 사실만 근거로 설명·권고한다. 승인권자는 바꾸지 않는다(정책: Agent 는 경계를 넘는 결정을 자동 확정하지 않는다).
const { AUTH_LABEL, ASSUMPTION_INFO } = require('../engine/policy');
const { inWindow } = require('../engine/windows');
const { CONTRACT_ID, CONTRACT_FACTS } = require('../workflow/contract');

const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const r2 = (x) => (x == null ? '—' : x.toFixed(2));
const RECS = ['approve', 'reduce', 'conditional', 'hold', 'reject'];
// 구조화 출력 스키마(Claude output_config.format)
const MEMO_SCHEMA = {
  type: 'object',
  properties: {
    recommendation: { type: 'string', enum: RECS },
    memo: { type: 'string' },
  },
  required: ['recommendation', 'memo'],
  additionalProperties: false,
};
const REC_LABEL = { approve: '승인', reduce: '감액 후 승인', conditional: '조건부(조건변경)', hold: '보류', reject: '부결(해지)' };

function fact(key, label, value, display, source) {
  return { key, label, value, display: String(display), source };
}

function windowFacts(state) {
  const w = state.route.windows;
  if (!w.length) return [fact('window', '하회 구간', null, '없음', '계산(계산 정의 1.2)')];
  return [
    fact('window', '하회 구간', null, w.map((x) => `${x.start}~${x.end}`).join(', '), '계산(계산 정의 1.2)'),
    fact('windowMin', '하회 구간 최저 잔액', Math.min(...w.map((x) => x.minBalance)), won(Math.min(...w.map((x) => x.minBalance))), '계산'),
  ];
}

function perfFacts(state, infId, prefix = '') {
  const p = state.perf.byInfluencer[infId];
  return [
    fact(`${prefix}spendShare`, '광고비 비중', p.spendShare, pct(p.spendShare), '표본(mkt_ad_spend_ms) 비중'),
    fact(`${prefix}rankSpend`, '광고비 순위', p.rankSpend, `${p.rankSpend}위`, '표본 순위'),
    fact(`${prefix}rankProfit`, '실질 공헌이익 순위', p.rankProfit, `${p.rankProfit}위`, '표본 순위 [가정] 비용'),
    fact(`${prefix}realRoas`, '실질 ROAS', p.realRoas, r2(p.realRoas), '표본 [가정] 비용, A05 §5'),
    fact(`${prefix}rankRoas`, '실질 ROAS 순위', p.rankRoas, `${p.rankRoas}위`, '표본 순위'),
    fact(`${prefix}stackedShare`, '쿠폰 중복 사용률', p.stackedShare, pct(p.stackedShare), '표본(mkt_coupons_ms)'),
    fact(`${prefix}inversion`, '배분 역전', state.perf.inversion.includes(infId), state.perf.inversion.includes(infId) ? '해당(광고비 상위·공헌이익 하위)' : '아님', '계산'),
  ];
}

function buildFacts(state, itemId) {
  const j = state.judgments[itemId];
  const common = [
    fact('authority', '필요 승인권자', j.effective.level, AUTH_LABEL[j.effective.level], '규칙 엔진(R1~R4, R14)'),
    fact('reasons', '판정 근거', null, j.effective.reasons.map((r) => `${r.rule} ${r.text}`).join(' / '), 'approval_authority_policy.md'),
    fact('bizDate', '업무일', null, state.bizDate, '시스템'),
    ...windowFacts(state),
  ];
  if (j.dependsOn.length) {
    common.push(fact('dependsOn', '가정 의존', null, j.dependsOn.map((k) => (ASSUMPTION_INFO[k] ? ASSUMPTION_INFO[k].label : k)).join(', '), 'R14'));
    common.push(fact('alternatives', '대안 가정 결과', null, j.alternatives.map((a) => `${a.value} → ${AUTH_LABEL[a.level]}`).join(' / '), 'R14'));
  }
  if (itemId === CONTRACT_ID) {
    const c = state.contract;
    return [
      ...common,
      fact('fee', '연 고정 피', c.terms.fixedFeeKrw, won(c.terms.fixedFeeKrw), 'inf001_exclusive_contract_notice.md'),
      fact('noticeDeadline', '통보 기한', null, CONTRACT_FACTS.noticeDeadline, '원본'),
      fact('expiry', '현 계약 만료', null, CONTRACT_FACTS.expiry, '원본'),
      fact('penalty', '갱신 후 중도 해지 위약금', CONTRACT_FACTS.penaltyRatio, '잔여 고정 피의 50%', '원본'),
      fact('status', '계약 상태', null, c.status, '시스템'),
      fact('perfFee', '성과 피 정산 조건', null, state.gapAnswers.perfFee ? state.gapAnswers.perfFee.answer : '미확인', '정보 공백'),
      fact('feeSchedule', '고정 피 지급 방식', null, ASSUMPTION_INFO.feeSchedule.values[state.assumptions.feeSchedule], state.assumptionStatus.feeSchedule === 'confirmed' ? '확인됨' : '[가정]'),
      ...perfFacts(state, CONTRACT_FACTS.influencerId),
    ];
  }
  const p = state.plans[itemId];
  const infId = state.campaignInfluencer[p.campaign_id];
  const camp = state.perf.byCampaign[p.campaign_id];
  const win = inWindow(state.route.windows, p.settlement_date);
  return [
    ...common,
    fact('amount', '요청액', p.requested_budget_krw, won(p.requested_budget_krw), 'mkt_budget_plan_ms'),
    fact('expectedGmv', '예상 GMV(승인 근거 아님, R9)', p.expected_gmv_krw, won(p.expected_gmv_krw), 'mkt_budget_plan_ms'),
    fact('settlement', '집행일(현금 유출)', null, p.settlement_date, 'mkt_budget_plan_ms'),
    fact('deadline', '확정기한', null, p.contract_deadline, 'mkt_budget_plan_ms'),
    fact('inWindow', '집행일 하회 구간 여부', Boolean(win), win ? '구간 안' : '구간 밖', '계산'),
    fact('bundleTotal', '기안 묶음 총액', state.bundles[p.bundleId].total, won(state.bundles[p.bundleId].total), '회의록·R15'),
    fact('status', '상태', null, p.status, '시스템'),
    fact('influencer', '인플루언서', null, state.perf.byInfluencer[infId].name, 'm_influencer_ms'),
    ...perfFacts(state, infId),
    fact('campaignRoas', '이 캠페인 실질 ROAS', camp.realRoas, r2(camp.realRoas), '표본 [가정] 비용'),
    fact('contractStatus', '전속계약 상태(혜인 건)', null, infId === CONTRACT_FACTS.influencerId ? state.contract.status : '해당 없음', '시스템'),
  ];
}

// ---- 숫자 검증: 메모에 쓴 숫자는 사실 목록 안에 있어야 한다 ----
const strip = (t) => t.replace(/,/g, '').replace(/^0+(?=\d)/, '');

function allowedNumbers(facts) {
  const set = new Set();
  const addDigits = (str) => { for (const m of String(str).match(/\d+(?:,\d{3})*(?:\.\d+)?/g) || []) set.add(strip(m)); };
  for (const f of facts) {
    addDigits(f.display);
    addDigits(f.label);
    if (typeof f.value === 'number') {
      const v = f.value;
      set.add(strip(String(Math.round(v))));
      set.add((v / 1e8).toFixed(1));
      set.add(strip((v / 1e8).toFixed(0)));
      if (Math.abs(v) <= 1) { set.add((v * 100).toFixed(1)); set.add(String(Math.round(v * 100))); set.add(v.toFixed(2)); }
    }
  }
  return set;
}

function validateNumbers(text, facts) {
  const allowed = allowedNumbers(facts);
  const unknown = [];
  const re = /(\d+(?:,\d{3})*(?:\.\d+)?)\s*(억|만|원|%|퍼센트)?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const token = strip(m[1]);
    if (allowed.has(token)) continue;
    // 단위가 붙지 않은 작은 정수(규칙 번호·목록 번호)는 허용, 금액·비율 단위가 붙으면 엄격히 본다.
    if (!m[2] && /^\d+$/.test(token) && Number(token) <= 15) continue;
    unknown.push(token);
  }
  return { ok: unknown.length === 0, unknown };
}

// ---- AI 메모: 숫자는 직접 쓰지 못하고 {{사실키}} 로만 — 서버가 값으로 바꾼다 ----
// 그럴듯한 허위 수치(2026억원, +0.20, 1위)가 우연히 허용 숫자와 겹쳐 통과하는 일을 막는다.
const PH = /\{\{\s*([A-Za-z]+)\s*\}\}/g;
function renderAiMemo(text, facts) {
  const F = new Map(facts.map((f) => [f.key, f]));
  const unknown = [];
  const keys = [];
  const rendered = text.replace(PH, (m, k, offset) => {
    if (!F.has(k)) { unknown.push(`{{${k}}}`); return m; }
    keys.push(k);
    const f = F.get(k);
    // 값만 끼우면 다른 지표 이름에 붙여 허위 주장을 만들 수 있다 → 서버가 '이름 값'으로 함께 쓴다.
    // 바로 앞에 같은 이름을 이미 썼으면(요청액 {{amount}}) 이름은 반복하지 않는다.
    const before = text.slice(Math.max(0, offset - 24), offset);
    if (before.includes(f.label)) return f.display;
    // 이름 앞부분을 이미 썼으면(이 캠페인 {{campaignRoas}}) 이름의 나머지만 붙인다.
    const tail = before.replace(/\s+$/, '');
    for (let n = Math.min(f.label.length - 1, tail.length); n >= 2; n -= 1) {
      if (tail.endsWith(f.label.slice(0, n))) {
        const rest = f.label.slice(n).trim();
        return rest ? `${rest} ${f.display}` : f.display;
      }
    }
    return `${f.label} ${f.display}`;
  });
  // 치환 자리 뒤에 크기 단위를 덧붙이면(예: {{windowMin}}억원) 값이 달라 보인다 → 거부
  const unit = text.match(/\}\}\s*(억|만|천|조|%|퍼센트)/);
  if (unit) unknown.push(`단위 덧붙임 '${unit[1]}'`);
  // 남은 글에는 숫자가 없어야 한다(규칙 번호 R1~R15·자료 A05·기안/계약 ID 는 제외)
  const rest = text
    .replace(PH, ' ')
    .replace(/\b[RA]\d{1,2}\b/g, ' ')
    .replace(/\b[A-Z]{2,4}(?:-[A-Z]{2,4})?-\d{3,4}\b/g, ' ');
  for (const m of rest.match(/\d+(?:[.,]\d+)*/g) || []) unknown.push(strip(m));
  return { ok: unknown.length === 0 && keys.length > 0, unknown, text: rendered, keys: [...new Set(keys)] };
}

// ---- 템플릿(규칙 기반) 메모: AI 미연결·검증 실패 때 대신 쓴다 ----
function templateMemo(state, itemId, facts) {
  const F = Object.fromEntries(facts.map((f) => [f.key, f]));
  if (itemId === CONTRACT_ID) {
    const weak = F.rankProfit.value >= 9;
    const rec = weak ? 'conditional' : 'approve';
    const lines = [
      `혜인 전속계약은 연 고정 피 ${F.fee.display}, 통보 기한 ${F.noticeDeadline.display}이며 기한 안에 도달한 통보가 없으면 동일 조건으로 자동 갱신(체결로 간주)됩니다 [fee][noticeDeadline].`,
      `필요 승인권자는 ${F.authority.display}입니다 [authority].`,
      `혜인은 광고비 비중 ${F.spendShare.display}(${F.rankSpend.display})인데 실질 공헌이익은 ${F.rankProfit.display}, 실질 ROAS ${F.realRoas.display}입니다 [spendShare][rankProfit][realRoas]. 쿠폰 중복 사용률은 ${F.stackedShare.display}입니다 [stackedShare].`,
      weak ? '배분이 성과와 반대 방향이므로 동일 조건 갱신보다 고정 피 감액·성과 연동 조건변경 제안 또는 해지 검토를 권합니다.' : '성과 순위가 상위권이라 갱신 승인을 검토할 수 있습니다.',
      `성과 피 정산 조건은 ${F.perfFee.display}이고 고정 피 지급 방식은 ${F.feeSchedule.display}입니다 [perfFee][feeSchedule]. 미확인 항목은 승인 조건에 명시하거나 확인 요청이 필요합니다.`,
      '표본 성과는 비중·순위로만 보았고 연간 고정 피와 곱하지 않았습니다(R10).',
    ];
    return { rec, text: lines.join('\n') };
  }
  const neg = F.realRoas.value != null && F.realRoas.value < 0;
  const rec = neg ? 'reject' : F.rankProfit.value >= 7 ? 'reduce' : 'approve';
  const lines = [
    `${itemId}(${F.influencer.display}) 요청액 ${F.amount.display}, 집행일 ${F.settlement.display}, 확정기한 ${F.deadline.display}입니다 [amount][settlement][deadline].`,
    `집행일은 하회 구간 ${F.window.display} 기준 ${F.inWindow.display}이며 필요 승인권자는 ${F.authority.display}입니다 [inWindow][authority].`,
    `예상 GMV ${F.expectedGmv.display}는 승인 근거로 쓰지 않습니다(R9) [expectedGmv].`,
    `인플루언서 실질 공헌이익은 ${F.rankProfit.display}, 실질 ROAS ${F.realRoas.display}(${F.rankRoas.display}), 광고비 비중 ${F.spendShare.display}, 쿠폰 중복 ${F.stackedShare.display}입니다 [rankProfit][realRoas][spendShare][stackedShare].`,
    neg ? '실질 공헌이익이 음수라 확대 집행은 부결을 권합니다.' : F.rankProfit.value >= 7 ? '성과가 하위권이라 감액 후 승인을 권합니다.' : '성과가 상위권이라 승인을 권합니다.',
  ];
  if (F.dependsOn) lines.push(`이 판정은 ${F.dependsOn.display}에 따라 달라집니다(${F.alternatives.display}). 확인 전까지 높은 승인권자에게 올립니다(R14) [dependsOn].`);
  if (F.contractStatus.display !== '해당 없음') lines.push(`혜인 전속계약 상태(${F.contractStatus.display})와 별개로 판단해야 하며, 기안 부결이 계약 갱신을 막지 않습니다(R8) [contractStatus].`);
  return { rec, text: lines.join('\n') };
}

function parseLLM(text) {
  const cleaned = text.replace(/```(?:json)?/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < 0) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    if (!RECS.includes(obj.recommendation) || typeof obj.memo !== 'string' || !obj.memo.trim()) return null;
    return obj;
  } catch (e) {
    return null;
  }
}

function prompt(itemId, facts, feedback) {
  const system = [
    '너는 Masil Commerce 결재 보조 AI 다. 결재권자가 읽을 판단 메모를 한국어로 쓴다.',
    '규칙: 1) 숫자(금액·비율·순위·날짜)는 절대 직접 쓰지 않는다. 사실 목록의 값이 필요하면 {{키}} 로 적는다(예: "{{amount}} 기안은 {{authority}} 결재 대상"). 서버가 「이름 값」(예: {{amount}} → "요청액 ○○원")으로 바꾸니 지표 이름·단위를 따로 붙이지 않는다. 규칙 번호(R1~R15)와 기안·계약 ID 외의 숫자가 있으면 메모 전체가 거부된다.',
    '2) 필요 승인권자는 규칙 엔진이 정했다 — 바꾸거나 다른 권자를 권하지 않는다. 3) 새 숫자를 계산하거나 지어내지 않는다. 4) 마케팅 표본 성과는 비중·순위로만 말하고 회사 전체 금액으로 환산하지 않는다. 5) [가정]·미확인 항목은 그렇다고 밝힌다.',
    `6) 출력은 JSON 하나: {"recommendation": "${RECS.join('|')}", "memo": "4~7문장"}.`,
  ].join('\n');
  const keyList = facts.map((f) => f.key).join(', ');
  const user = `대상: ${itemId}\n사실 목록(키 | 이름 | 값 | 출처):\n${facts.map((f) => `${f.key} | ${f.label} | ${f.display} | ${f.source}`).join('\n')}\n\n쓸 수 있는 키: ${keyList} (철자 그대로, 이 밖의 키는 거부된다)${feedback ? `\n\n직전 메모가 거부됐다(직접 쓴 숫자·없는 키·덧붙인 단위: ${feedback.join(', ')}). 숫자는 쓰지 말고 위 키만 {{키}} 로 써서 다시 써라.` : ''}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

async function generateMemo(state, itemId, { llm }) {
  const facts = buildFacts(state, itemId);
  const base = { itemId, judgmentVersion: state.judgments[itemId].version, factsUsed: facts.map((f) => f.key) };
  let aiRejected = null;
  let aiError = null;
  if (llm) {
    let feedback = null;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const r = await llm(prompt(itemId, facts, feedback), { schema: MEMO_SCHEMA });
      if (!r.ok) { aiError = r.error; break; }
      const parsed = parseLLM(r.text);
      if (!parsed) { aiError = 'parse_failed'; feedback = null; continue; }
      const check = renderAiMemo(parsed.memo, facts);
      if (check.ok) {
        return { ...base, mode: 'ai', model: r.model, recommendation: parsed.recommendation, recommendationLabel: REC_LABEL[parsed.recommendation], text: check.text, rawText: parsed.memo, keysUsed: check.keys, valid: true, attempts: attempt };
      }
      aiRejected = { unknown: check.unknown, model: r.model, attempt, history: [...((aiRejected && aiRejected.history) || []), { attempt, unknown: check.unknown }] };
      feedback = check.unknown;
    }
  }
  const t = templateMemo(state, itemId, facts);
  return { ...base, mode: 'template', model: null, recommendation: t.rec, recommendationLabel: REC_LABEL[t.rec], text: t.text, valid: validateNumbers(t.text, facts).ok, aiRejected, aiError };
}

module.exports = { buildFacts, validateNumbers, renderAiMemo, generateMemo, templateMemo, REC_LABEL, MEMO_SCHEMA };
