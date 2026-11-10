const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRaw } = require('../src/data/load');
const { buildBaseline, project } = require('../src/workflow/project');
const { parseEventText, PARSE_SCHEMA } = require('../src/ai/parse');
const { previewImpact } = require('../src/workflow/service');

const B = buildBaseline(loadRaw());
const s = project(B, []);
const reply = (obj) => async () => ({ ok: true, model: 'fake', text: JSON.stringify(obj) });

test('구조화 출력 스키마: 종류는 허용 목록, 내용은 JSON 문자열', () => {
  assert.ok(PARSE_SCHEMA.properties.type.enum.includes('finance.reforecast'));
  assert.ok(!PARSE_SCHEMA.properties.type.enum.includes('decision.made')); // 결재는 사람이 결재함에서
  assert.equal(PARSE_SCHEMA.properties.payload_json.type, 'string');
});

test('결제조건 연장 문장 → 재전망 사건, 검증 통과, 미리보기에 하회 구간 변화', async () => {
  const llm = reply({
    type: 'finance.reforecast', actor: 'finance',
    payload_json: JSON.stringify({ changes: [{ kind: 'terms_change', channelId: 'CH-03', fromDays: 90, toDays: 120, label: 'LC-0001 결제조건 90→120일', certainty: 'confirmed' }] }),
    explanation: 'LC-0001(CH-03) 결제조건을 90일에서 120일로 늘리는 재전망', uncertain: false, missing: [],
  });
  const r = await parseEventText('재무팀: LC-0001 정산이 30일 더 늦어져 120일 조건이 됐다고 통보받음', s, { llm });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.equal(r.event.type, 'finance.reforecast');
  const pv = previewImpact(B, [], { ...r.event, requestKey: 'p1' });
  assert.ok(pv.windowsAfter.length >= 1);
  assert.notDeepEqual(pv.windowsAfter, pv.windowsBefore);
  assert.ok(Array.isArray(pv.changed));
});

test('T17 없는 기안 ID 를 내면 오류, 반영 불가', async () => {
  const llm = reply({ type: 'plan.corrected', actor: 'marketing', payload_json: JSON.stringify({ planId: 'PLAN-999', settlement_date: '2026-07-28' }), explanation: 'x', uncertain: false, missing: [] });
  const r = await parseEventText('PLAN-999 집행일을 7/28 로', s, { llm });
  assert.equal(r.ok, true);
  assert.ok(r.errors.length > 0);
});

test('그룹 지원 유입은 해석해도 stand-alone 원칙 경고(R13)', async () => {
  const llm = reply({
    type: 'finance.reforecast', actor: 'finance',
    payload_json: JSON.stringify({ changes: [{ kind: 'inflow', date: '2026-07-25', amountKrw: 1500000000, label: '그룹 운영자금 대여', source: 'group_support', certainty: 'confirmed' }] }),
    explanation: '그룹이 15억원 대여', uncertain: false, missing: [],
  });
  const r = await parseEventText('그룹이 7/25 에 15억 빌려주기로 함', s, { llm });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => w.includes('R13')));
});

test('모호한 문장은 불확실 표시와 부족한 정보를 돌려준다', async () => {
  const llm = reply({ type: 'finance.reforecast', actor: 'finance', payload_json: '{}', explanation: '금액·날짜가 없어 확정할 수 없음', uncertain: true, missing: ['금액', '날짜'] });
  const r = await parseEventText('돈이 좀 늦게 들어올 것 같대요', s, { llm });
  assert.equal(r.uncertain, true);
  assert.deepEqual(r.missing, ['금액', '날짜']);
  assert.ok(r.errors.length > 0); // 빈 변경은 검증 실패
});

test('AI 미연결이면 해석 불가(직접 입력 안내)', async () => {
  const r = await parseEventText('아무 문장', s, { llm: null });
  assert.equal(r.ok, false);
  assert.equal(r.error, 'not_configured');
});

test('JSON 이 깨진 응답은 해석 실패로 처리', async () => {
  const llm = async () => ({ ok: true, model: 'fake', text: '{"type":"finance.reforecast","payload_json":"{broken' });
  const r = await parseEventText('x', s, { llm });
  assert.equal(r.ok, false);
});

test('재전망 내용을 changes 로 감싸지 않은 응답도 정해진 모양으로 바로잡는다(운영 실측 사례)', async () => {
  const llm = reply({
    type: 'finance.reforecast', actor: 'finance', // 4회차 B4: 재전망은 재무팀만(운영 실측 응답은 masil_ceo)
    payload_json: JSON.stringify({ kind: 'inflow', date: '2026-07-25', amountKrw: 1500000000, label: '그룹 운영자금 대여', source: 'group_support', certainty: 'unconfirmed' }),
    explanation: '그룹 대여', uncertain: true, missing: [],
  });
  const r = await parseEventText('그룹에서 7월 25일에 15억을 빌려준대요', s, { llm });
  assert.deepEqual(r.errors, []);
  assert.equal(r.event.payload.changes.length, 1);
  assert.ok(r.warnings.some((w) => w.includes('R13')));
});
