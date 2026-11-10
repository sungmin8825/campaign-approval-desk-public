// 자유 문장 → 구조화 사건(미리보기). AI 는 해석만 하고, 반영은 사람이 확인해야 한다.
// 결재(decision.made)는 해석 대상이 아니다 — 결재는 결재함에서 권한자가 직접 한다.
const { validateEvent } = require('../workflow/validate');
const { ASSUMPTION_INFO, ALTERNATIVES, DEFAULT_POLICY, ROLE_LABEL, HORIZON } = require('../engine/policy');
const { GAPS } = require('../workflow/tasks');

const PARSABLE = ['finance.reforecast', 'external.reply', 'plan.corrected', 'policy.changed', 'assumption.changed', 'gap.answered', 'performance.corrected', 'cost.changed', 'clock.advanced', 'bundle.resubmitted', 'opinion.added'];
const ROLES = Object.keys(ROLE_LABEL);

const PARSE_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: PARSABLE },
    actor: { type: 'string', enum: ROLES },
    payload_json: { type: 'string' },
    explanation: { type: 'string' },
    uncertain: { type: 'boolean' },
    missing: { type: 'array', items: { type: 'string' } },
  },
  required: ['type', 'actor', 'payload_json', 'explanation', 'uncertain', 'missing'],
  additionalProperties: false,
};

const SHAPES = `사건 종류와 payload 모양(JSON):
- finance.reforecast(재무 재전망): 항상 {"changes":[변경, ...]} 로 감싼다. 모든 변경에 certainty("confirmed"|"unconfirmed")를 반드시 넣는다. 변경은 결제조건 변경 {"kind":"terms_change","channelId":"CH-03","fromDays":현재 결제 일수,"toDays":새 일수,"label":"...","certainty":"confirmed"|"unconfirmed"} (fromDays 는 그 채널 채권의 현재 조건 — LC-0001(CH-03) 은 이미 90일) 또는 {"kind":"outflow"|"inflow","date":"YYYY-MM-DD","amountKrw":정수,"label":"...","source":"finance"|"operating"|"group_support","certainty":"confirmed"|"unconfirmed"} (date 는 전망 기간 ${HORIZON.start}~${HORIZON.end} 안만, source 는 셋 중 하나이거나 생략) 또는 특정 매출채권 만기 변경 {"kind":"ar_shift","arIds":["MAR-nnnn",...],"toDate":"YYYY-MM-DD","label":"...","certainty":"confirmed"|"unconfirmed"} (채권 ID 는 아래 매출채권 목록에서 고른다)
- external.reply(외부 회신): {"target":"CT-INF-001" 또는 "PLAN-nnn","reply":"accept"|"reject"|"counter"|"no_reply","terms":{"fixedFeeKrw":정수}(역제안일 때)} — 계약은 협상중일 때만, 기안은 조건부 승인(conditional) 건만
- plan.corrected(기안 정정): {"planId":"PLAN-nnn","settlement_date":"YYYY-MM-DD"?,"requested_budget_krw":정수?,"note":"..."} — 정정할 수 있는 값은 집행일·요청액뿐(확정기한·통보 기한·고정 피는 원본 제약)
- policy.changed(정책 변경): {"key":"campaignItemLimit"|"campaignBundleLimit"|"contractLimit","value":정수,"resolved":true|false} — 이사회 결의가 명시된 경우만 resolved=true(그때 actor=group_ceo)
- assumption.changed(가정 변경): {"key":"overdue"|"feeSchedule"|"costFeeBase","value":허용값,"confirmed":true|false}
- gap.answered(정보 회신): {"gapId":공백ID,"answer":"...","value":허용값(overdue·feeSchedule 일 때 필수)}
- performance.corrected(실적 정정, 가정): {"campaignId":"CMP-nnnn","extraCostKrw":정수}
- cost.changed(비용 변경, 가정): {"country":"국내"|"일본"|"미국"|"동남아","shippingPctDelta":숫자}
- clock.advanced(업무일 진행): {"to":"YYYY-MM-DD"}
- bundle.resubmitted(변경 기안 재상신): {"items":[{"planId":"PLAN-nnn","requested_budget_krw":정수?,"settlement_date":"YYYY-MM-DD"?}]} — 결재대기·보류·거절 건 중 금액이나 집행일이 바뀐 변경안만(그대로인 건은 재상신하지 않는다), 한 기안은 한 번만
- opinion.added(부서 의견): {"itemId":"PLAN-nnn"|"CT-INF-001","text":"..."}`;

function context(state) {
  const plans = Object.entries(state.plans).map(([id, p]) => `${id} ${state.perf.byInfluencer[state.campaignInfluencer[p.campaign_id]].name} ${p.campaign_id} 요청 ${p.requested_budget_krw} 집행 ${p.settlement_date} 기한 ${p.contract_deadline} ${p.status}`).join('\n');
  const channels = state.raw.channels.map((c) => `${c.channel_id} ${c.channel_name} 파트너 ${c.partner_code} 결제 ${c.payment_terms_days}일`).join('\n');
  const assumptions = Object.keys(ALTERNATIVES).map((k) => `${k}(${ASSUMPTION_INFO[k].label}) 확정 담당 ${ASSUMPTION_INFO[k].owner}: ${ALTERNATIVES[k].join(', ')} / 현재 ${state.assumptions[k]}`).join('\n');
  const gaps = GAPS.map((g) => `${g.id}: ${g.title} (담당 ${g.owner})`).join('\n');
  const ar = state.raw.ar.filter((r) => r.outstanding_krw > 0).map((r) => `${r.ar_id} ${r.channel_id} 만기 ${r.due_date} 잔액 ${r.outstanding_krw}`).join('\n');
  return `업무일 ${state.bizDate}. 전속계약 CT-INF-001(혜인 INF-001, 연 28억원, 통보 기한 2026-07-17, 만료 2026-08-31) 상태 ${state.contract.status}.
LC-0001(CH-03) 매출채권은 이미 90일 조건으로 만기가 잡혀 있다(마스터는 45일).
기안:\n${plans}\n채널:\n${channels}\n매출채권(미회수):\n${ar}\n가정:\n${assumptions}\n정보 공백:\n${gaps}\n정책 기본값: ${JSON.stringify(DEFAULT_POLICY)}`;
}

function prompt(text, state) {
  const system = [
    '너는 Masil 운영 시스템의 사건 접수 보조 AI 다. 사람이 말한 상황을 사건 하나로 바꾼다.',
    '규칙: 1) 문장에 없는 금액·날짜·ID 를 지어내지 않는다. uncertain 은 사건에 필요한 값(ID·날짜·금액·대상)을 문장에서 특정할 수 없을 때만 true 로 하고, missing 에 무엇이 필요한지 적는다.',
    '   missing 에는 사건 값을 정하거나 확정하는 데 필요한 정보만 적는다(정보를 낸 부서 추정 같은 것은 적지 않는다). missing 이 있으면 시스템은 확정값으로 반영하지 않는다.',
    '   면접관이 주는 조건("[가정]", "~라고 하자", "~로 바뀌었다")은 지금 이 작업 공간에 넣을 입력이다 — [가정] 표시만으로 uncertain 으로 두지 않는다.',
    '2) 정보 자체의 확정 여부는 uncertain 이 아니라 값으로 표시한다: "~라고 한다", "검토 중", "요청을 받았다", "~인 것 같다" 같은 미확정 정보는 재전망이면 certainty="unconfirmed", 가정 변경이면 confirmed=false.',
    '3) 그룹(Aurora) 지원·대여는 source="group_support" 로 그대로 적는다(시스템이 stand-alone 원칙으로 판단한다).',
    '4) 결재(승인·거절)는 사건으로 만들지 않는다. 결재 요청이면 opinion.added 로 의견만 남긴다.',
    '5) actor 는 그 사건을 입력할 담당 역할이다(담당이 아니면 반영되지 않는다): 재전망(finance.reforecast)=finance, 기안 정정(plan.corrected)·재상신(bundle.resubmitted)=marketing, 계약(CT-INF-001) 회신(external.reply)=contract_mgr, 기안 회신(external.reply)=marketing, 정보 회신(gap.answered)=그 공백 담당(아래 정보 공백 목록), 가정 확정(assumption.changed confirmed=true)=그 가정 담당(아래 가정 목록의 확정 담당), 정책 결의(resolved=true)=group_ceo.',
    '   그 밖(확정 아닌 가정·결의 전 정책안·의견·실적 정정·비용 변경·업무일 진행)은 정보를 낸 부서: 재무팀=finance, 마케팅팀=marketing, 계약 담당·에이전시=contract_mgr, Masil 대표=masil_ceo, 그룹 CEO/이사회=group_ceo.',
    '6) payload_json 에는 아래 모양의 JSON 을 문자열로 넣는다. explanation 은 한국어 한두 문장.',
    SHAPES,
  ].join('\n');
  return [{ role: 'system', content: system }, { role: 'user', content: `현재 상태:\n${context(state)}\n\n입력 문장: ${text}` }];
}

function warningsFor(event) {
  const w = [];
  const p = event.payload || {};
  if (event.type === 'finance.reforecast') {
    for (const c of Array.isArray(p.changes) ? p.changes : []) {
      if (!c || typeof c !== 'object') continue;
      if (c.kind === 'inflow' && c.source === 'group_support') w.push('R13 그룹 지원 자금은 covenant 판정(stand-alone)에 넣지 않아요 — 기록만 하고 전망에는 반영되지 않아요.');
      if (c.kind === 'inflow' && c.certainty === 'unconfirmed') w.push('R13 미확정 유입은 확정 전망에 넣지 않아요 — 확인되면 다시 입력해 주세요.');
    }
  }
  if (event.type === 'performance.corrected' || event.type === 'cost.changed') w.push('[가정] 표본 성과에 대한 가정 입력이에요 — 회사 전체 금액으로 환산하지 않아요.');
  if (event.type === 'policy.changed' && !p.resolved) w.push('결의 전 정책안이라 시나리오로만 계산해요 — 원본 승인 통제를 낮추지 않아요(A05 §6).');
  return w;
}

// 불확실하거나 빠진 정보가 있는 해석은 확정 사실로 반영하지 않는다: 가정·시나리오로 낮출 수 있는 사건은 낮추고,
// 의견은 그대로 두고, 그 밖(정정·회신·재상신·업무일·실적·비용·정보 회신)은 반영할 수 없다.
const DOWNGRADABLE = new Set(['assumption.changed', 'finance.reforecast', 'policy.changed', 'opinion.added']);
function downgradeUncertain(event, { uncertain, missing }) {
  const p = event.payload && typeof event.payload === 'object' ? event.payload : {};
  const notes = [];
  const errors = [];
  if (!uncertain && missing.length === 0) return { notes, errors };
  const why = uncertain ? '해석이 불확실해서' : `빠진 정보(${missing.join(', ')})가 있어`;
  if (event.type === 'assumption.changed' && p.confirmed !== false) {
    p.confirmed = false;
    notes.push(`${why} 확인값이 아닌 [가정]으로 낮췄어요 — 확인되면 다시 입력해 주세요(R14 대안 유지).`);
  }
  if (event.type === 'finance.reforecast' && Array.isArray(p.changes)) {
    if (p.changes.some((c) => c && c.certainty !== 'unconfirmed')) notes.push(`${why} 재전망 항목을 미확정으로 낮췄어요 — 불리한 것은 시나리오로만, 유리한 것은 반영하지 않아요.`);
    // 미확정 항목은 시나리오를 닫을 수 없다(resolves 는 확정 항목에만) — 낮추면서 함께 지운다
    for (const c of p.changes) if (c && typeof c === 'object') { c.certainty = 'unconfirmed'; delete c.resolves; }
  }
  if (event.type === 'policy.changed' && p.resolved) {
    p.resolved = false;
    notes.push(`${why} 결의 전 정책안(시나리오)으로 낮췄어요.`);
  }
  if (!DOWNGRADABLE.has(event.type)) errors.push(`${why} 이 사건(사실을 확정하는 입력)은 반영할 수 없어요 — 빠진 정보를 채워 다시 입력해 주세요.`);
  return { notes, errors };
}

// 모델이 정해진 모양을 조금 벗어나도(예: 재전망 변경을 changes 로 감싸지 않음) 같은 뜻이면 바로잡는다.
function normalize(type, payload) {
  if (type === 'finance.reforecast' && payload && !Array.isArray(payload.changes) && payload.kind) {
    return { changes: [payload] };
  }
  if (type === 'finance.reforecast' && payload && payload.changes && !Array.isArray(payload.changes) && typeof payload.changes === 'object') {
    return { changes: [payload.changes] };
  }
  return payload;
}

async function parseEventText(text, state, { llm }) {
  if (!llm) return { ok: false, error: 'not_configured' };
  const r = await llm(prompt(text, state), { schema: PARSE_SCHEMA });
  if (!r.ok) return { ok: false, error: r.error, model: r.model };
  let out;
  let payload;
  try {
    out = JSON.parse(r.text);
    payload = JSON.parse(out.payload_json || '{}');
  } catch (e) {
    return { ok: false, error: 'parse_failed', model: r.model };
  }
  // 허용 목록은 API 스키마에만 맡기지 않고 서버도 다시 본다(결재·AI 기록·system 은 해석 대상이 아니다).
  if (!out || !PARSABLE.includes(out.type) || !ROLES.includes(out.actor)) {
    return { ok: false, error: 'disallowed_type', message: '결재·AI 기록 사건이나 정해진 역할 밖 입력은 말로 반영할 수 없어요 — 결재는 결재함에서 해 주세요.', model: r.model };
  }
  // 빠진 정보(M4): 문자열 하나도 받고, 배열·문자열·null 밖의 모양은 해석 실패 — 빠진 정보가 조용히 사라지지 않게
  const rawMissing = out.missing == null ? [] : typeof out.missing === 'string' ? [out.missing] : out.missing;
  if (!Array.isArray(rawMissing) || rawMissing.some((m) => m != null && typeof m !== 'string')) {
    return { ok: false, error: 'parse_failed', model: r.model };
  }
  const event = { type: out.type, actor: out.actor, payload: normalize(out.type, payload), sourceKind: '면접입력(AI 해석)' };
  const uncertain = Boolean(out.uncertain);
  const missing = rawMissing.filter((m) => typeof m === 'string' && m.trim());
  const down = downgradeUncertain(event, { uncertain, missing });
  const v = validateEvent(state, event);
  return {
    ok: true,
    model: r.model,
    input: text,
    event,
    explanation: out.explanation,
    uncertain,
    missing,
    warnings: [...down.notes, ...warningsFor(event)],
    errors: [...down.errors, ...(v.ok ? [] : [v.message])],
  };
}

module.exports = { parseEventText, PARSE_SCHEMA, PARSABLE };
