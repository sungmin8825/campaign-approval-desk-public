# 캠페인 승인 데스크 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** W02 설계 2판을 axhub 앱(campaign-approval-desk)으로 구현한다 — 원본 기반 판정 엔진, 사건 재생 상태, 결재·작업·시계, 화면, AI 판단 메모.

**Architecture:** 원본 CSV 를 시작 시 1회 읽어 기준선을 만들고, 작업 공간별 사건(append-only)을 재생해 상태를 만든다. 판정 엔진은 순수 함수이며 AI 는 메모·해석만 한다. 저장은 PostgreSQL(없으면 메모리), 화면은 빌드 없는 정적 HTML/JS.

**Tech Stack:** Node 22, Express 4, pg 8, node:test, 정적 HTML/CSS/JS(SVG 직접 그림).

**Spec:** `docs/superpowers/specs/2026-11-09-w02-campaign-approval-desk-design.md` (2판). 규칙 번호(R1~R15)·시험 번호(T1~T27)는 설계서와 같다.

## Global Constraints
- 원본 폴더 `01_참가자_배포용/04_원본데이터/` 는 읽기만 한다. CSV 는 `|` 구분, UTF-8, 헤더 1행.
- `.claude`·`.codex`·`.agents`·`.gitignore` 수정 금지. 커밋 전 `git check-ignore .claude/settings.local.json .codex/hooks.json .agents/hooks.json` 이 세 줄을 출력해야 한다.
- 표본 계열(mkt_*) 금액을 현금 전망에 넣지 않는다(R10). 그룹 지원·미확정 유입도 넣지 않는다(R13).
- 기간: 업무일 2026-07-01 ~ 2026-09-30, 영업일 월~금, 주말 만기는 다음 영업일.
- 금액은 원 정수. 화면 표기는 한국어, 출처 배지 `원본`·`[가정]`·`[모의]`·`AI`.
- 서버는 `process.env.PORT`, `0.0.0.0`, `/healthz` 즉시 200. DB 는 `DATABASE_URL`(SSL 끔), 없으면 메모리.
- AI 는 `LLM_BASE_URL`·`LLM_API_KEY`·`LLM_MODEL`(OpenAI 호환), 20초 제한, 실패 시 템플릿.
- 커밋 메시지는 한국어, 끝에 `Co-Authored-By: Claude Opus 5.5 <redacted@noreply.invalid>`.

## Review Focus
- 결재 버튼 두 번 클릭·느린 네트워크 재전송 → 같은 요청키는 한 번만 반영 (Task 6 테스트).
- 시계를 여러 기한 너머로 한 번에 진행(예: 7/1 → 9/1) → 지나간 날짜 순서대로 모든 기한 규칙이 적용 (Task 8 테스트).
- 권한이 낮은 역할이 상위 건을 승인 → 거부, 상태 불변 (Task 6 테스트).
- 없는 PLAN ID·잘못된 날짜 형식·과거로 시계 이동 → 422, 사건 미기록 (Task 6 테스트).
- 쿠키 없는 첫 방문·초기화 → 새 작업 공간, 다른 작업 공간과 섞이지 않음 (Task 6·10 테스트).

---

## File Structure
```
server.js                      진입점: require('./src/web/app').start()
src/data/dates.js              날짜 도우미
src/data/load.js               원본 읽기 → Raw
src/engine/policy.js           권한 수준·정책 기본값·가정 기본값
src/engine/cash.js             현금 전망(일별)
src/engine/windows.js          하회 구간
src/engine/forecastCompare.js  공식 전망 대조
src/engine/performance.js      인플루언서·캠페인 성과
src/engine/routing.js          승인권자 판정 + 민감도(R14)
src/workflow/project.js        사건 재생 → State
src/workflow/judge.js          판정·지문·낡음·상향
src/workflow/contract.js       전속계약 상태 전이·고정 피 지급 파생
src/workflow/clock.js          시계 진행·기한 규칙
src/workflow/tasks.js          작업·경고 파생
src/workflow/validate.js       사건 검증(스키마·권한·버전·R13)
src/store/index.js             저장소 선택(pg/memory)
src/store/memory.js, src/store/pg.js
src/ai/llm.js, src/ai/memo.js, src/ai/parse.js
src/web/app.js                 Express, 작업 공간 쿠키, 라우트
src/web/view.js                State → 화면용 JSON
public/index.html, public/app.js, public/style.css
test/*.test.js
```

## 공통 타입 (모든 Task 가 이 이름을 쓴다)
- 권한 수준 `AUTH = { marketing: 0, masil_ceo: 1, group_ceo: 2 }`, 역할 `ROLES = ['marketing','masil_ceo','group_ceo','finance','contract_mgr']`.
- `Raw`: `{ cashDaily, ar, ap, po, forecast, plans, campaigns, influencers, channels, orders, returns, coupons, adSpend, costMaster }` (각 CSV 행 배열, 숫자 열은 Number 로 변환).
- `Assumptions` 기본값: `{ overdue: 'exclude', feeSchedule: 'monthly_after', costFeeBase: 'gmv' }`, 대안: `overdue ∈ {exclude, all_at_start, ap_only_at_start}`, `feeSchedule ∈ {monthly_after, quarterly_prepay, annual_prepay}`, `costFeeBase ∈ {gmv, net}`.
- `Policy` 기본값: `{ campaignItemLimit: 10_000_000, campaignBundleLimit: 100_000_000, contractLimit: 1_000_000_000 }`.
- `Event`: `{ seq, requestKey, at, bizDate, type, actor, sourceKind, payload }`.
- 사건 `type`: `plan.corrected`, `bundle.resubmitted`, `finance.reforecast`, `external.reply`, `performance.corrected`, `cost.changed`, `policy.changed`, `assumption.changed`, `gap.answered`, `clock.advanced`, `decision.made`, `opinion.added`, `task.updated`, `ai.memo`, `ai.parse`.

---

### Task 1: 서버 뼈대·저장소·빈 DB 배포 확인

**Files:**
- Create: `src/web/app.js`, `src/store/index.js`, `src/store/memory.js`, `src/store/pg.js`, `test/store.test.js`
- Modify: `server.js`, `package.json`(express, pg, `"test": "node --test"`), `axhub.yaml`(`database:\n  engine: postgres`), `.dockerignore`

**Interfaces:**
- Produces: `createStore({ databaseUrl }) -> Store`; `Store = { mode: 'pg'|'memory', init(): Promise<void>, createWorkspace(): Promise<string>, listEvents(ws): Promise<Event[]>, append(ws, expectedSeq, event): Promise<{ok:true, seq}|{ok:false, reason:'conflict'|'duplicate'}> }`; `start({ port, store })`.
- pg 테이블: `workspaces(id text primary key, created_at timestamptz default now())`, `events(workspace_id text, seq int, request_key text, at timestamptz, biz_date date, type text, actor text, source_kind text, payload jsonb, primary key(workspace_id, seq), unique(workspace_id, request_key))`.

- [ ] **Step 1: 실패하는 테스트** `test/store.test.js`: 메모리 저장소에서 `append(ws, 0, e)` → seq 1, 같은 requestKey 재전송 → `{ok:false, reason:'duplicate'}`, `expectedSeq` 가 다르면 `'conflict'`, 다른 작업 공간 사건은 섞이지 않는다.
- [ ] **Step 2:** `node --test test/store.test.js` → FAIL.
- [ ] **Step 3:** 메모리·pg 저장소 구현. pg 는 트랜잭션 안에서 `max(seq)` 확인 후 insert, unique 위반 → duplicate. `init()` 은 `CREATE TABLE IF NOT EXISTS`, 10초 제한·3회 재시도.
- [ ] **Step 4:** `app.js`: `/healthz` 즉시 `ok`, `/readyz` 는 `{ store: mode, ready: boolean }`, 정적 `public/`. `server.js` 는 `start()` 호출. 저장소 init 은 listen 뒤 배경 실행.
- [ ] **Step 5:** `node --test` PASS, 로컬 `PORT=3917 node server.js` 에서 `/healthz` 200·`/readyz` `memory`.
- [ ] **Step 6:** 커밋 후 `git push origin main` → `axhub deploy verify <id> --app campaign-approval-desk --wait` 성공, 배포 주소 `/readyz` 가 `"store":"pg","ready":true`. 실패하면 diagnosis 로 원인 확인 후 고친다.

### Task 2: 원본 로딩

**Files:** Create `src/data/dates.js`, `src/data/load.js`, `test/load.test.js`

**Interfaces:**
- Produces: `loadRaw(rootDir = '01_참가자_배포용/04_원본데이터') -> Raw`; `dates = { addDays(iso, n), isBusinessDay(iso), nextBusinessDay(iso), eachDay(fromIso, toIso) }`; `rawChecksum(rootDir) -> string`(사용하는 CSV 의 sha256 결합).

- [ ] **Step 1: 실패하는 테스트**: `plans.length === 25`, 합계 180803272; `orders.length === 15650`; `cashDaily` 마지막 `closing_balance === 5148063540`; `nextBusinessDay('2026-08-23') === '2026-08-24'`; 로딩 전후 `rawChecksum` 동일(T19).
- [ ] **Step 2:** FAIL 확인. **Step 3:** 구현(숫자 열은 이름이 `_krw`, `_qty`, `_pct`, `_days`, `_balance` 로 끝나거나 `amount` 포함이면 Number). **Step 4:** PASS. **Step 5:** 커밋.

### Task 3: 현금 전망·하회 구간·공식 전망 대조

**Files:** Create `src/engine/policy.js`, `src/engine/cash.js`, `src/engine/windows.js`, `src/engine/forecastCompare.js`, `test/cash.test.js`

**Interfaces:**
- Consumes: `Raw`, `dates`.
- Produces: `simulateCash(raw, { assumptions, overlays = [] }) -> { opening, days: [{ date, inflow, outflow, closing, business }] }`; overlay 종류 `{ kind:'terms_change', channelId, fromDays, toDays }`, `{ kind:'outflow', date, amountKrw, label, source }`, `{ kind:'inflow', date, amountKrw, label, source }`(유효한 것만 전달됨); `findWindows(days, minKrw = 3_000_000_000) -> [{ start, end, businessDays, minBalance, minDate }]`(영업일 하회가 연속인 묶음, 주말은 이어짐); `compareOfficial(raw, days) -> [{ week, official, recomputed, diff }]`(recomputed = 그 주 마지막 영업일 closing).

- [ ] **Step 1: 실패하는 테스트** (T1·T4·T22):
  - 기본: windows `[{start:'2026-07-21', end:'2026-08-21', businessDays:24, minBalance:1921839555, minDate:'2026-07-27'}]`.
  - `overdue:'all_at_start'`: 같은 구간, minBalance 1647835595. `overdue:'ap_only_at_start'`: end `'2026-08-28'`, businessDays 29, minBalance 1467664440.
  - overlay `terms_change {channelId:'CH-03', fromDays:90, toDays:45}`: windows `[]`. 이미 90일인 행에 `fromDays:45,toDays:90` 를 주면 결과가 기본과 같다(중복 연장 없음).
  - overlay `outflow {date:'2026-09-01', amountKrw:2_800_000_000}`: 두 번째 구간 `{start:'2026-09-01', end:'2026-09-04'}`.
  - compareOfficial: official 최저 5468884369, 7/20 주 recomputed < 3e9.
- [ ] **Step 2:** FAIL. **Step 3:** 구현(설계 §6-1). **Step 4:** PASS. **Step 5:** 커밋.

### Task 4: 성과 엔진

**Files:** Create `src/engine/performance.js`, `test/performance.test.js`

**Interfaces:**
- Produces: `computePerformance(raw, { costFeeBase = 'gmv', adjustments = [] }) -> { byInfluencer: { [infId]: { name, spend, spendShare, gmv, refund, contribution, profitAfterSpend, nominalRoas, realRoas, stackedShare, returnRate, rankProfit, rankRoas, rankSpend } }, inversion: [infId] }`. 산식 R11: 주문당 원가·배송비 1회, 수수료 = gmv(또는 gmv−환불)×pct, 반품 행마다 환불·반품물류 1회, 마케팅비 = ad_cost_krw 합(1회). `adjustments` = `{ campaignId, extraCostKrw }` 또는 `{ country, shippingPctDelta }`.
- `inversion`: 광고비 상위 3명 중 profitAfterSpend 하위 3명에 드는 인플루언서.

- [ ] **Step 1: 실패하는 테스트** (T3·T25): INF-001 spendShare ≈ 0.4058(±0.0001), realRoas ≈ −0.198(±0.002), stackedShare ≈ 0.359(±0.001), rankProfit 10; INF-003 profitAfterSpend 31962708(±1), rankProfit 2, rankRoas 7; inversion 에 INF-001·INF-005 포함; INF-002 stackedShare 0.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 5: 라우팅·민감도

**Files:** Create `src/engine/routing.js`, `test/routing.test.js`

**Interfaces:**
- Consumes: `simulateCash`, `findWindows`, `Policy`, `Assumptions`.
- Produces: `routePlan(plan, ctx) -> { level, reasons: [{ rule, text }] }`, `routeContract(contract, ctx) -> { level, reasons }`, `ctx = { windows, bundleTotal, policy }`; `routeAll(input) -> { items: { [id]: { base: {level, reasons}, effective: {level, reasons}, dependsOn: [assumptionKey], alternatives: [{ key, value, level }] } } }`, `input = { raw, plans, bundles, contract, assumptions, assumptionStatus, overlays, policy }`. 민감도: `assumptionStatus[key] !== 'confirmed'` 인 가정의 대안마다 다시 계산, level 이 다르면 `dependsOn` 에 넣고 effective = 최대(R14). `feeSchedule` 대안은 계약이 갱신 상태(`renewed`·`auto_renewed`·`changed_agreed`)일 때만 본다.

- [ ] **Step 1: 실패하는 테스트** (T2·T5·T6·T9):
  - base 집계 group_ceo 12 · masil_ceo 13 · marketing 0, 마감일별 7/17 {2:3,1:2}, 8/14 {2:6,1:6}, 9/11 {2:3,1:5}.
  - effective: PLAN-004·PLAN-024 level 2, `dependsOn` 에 `'overdue'`, 총 group_ceo 14. `assumptionStatus.overdue='confirmed'` 이면 12.
  - 계약 갱신 + feeSchedule 미확인 → PLAN-018·025 effective 2(`dependsOn` 'feeSchedule'); `feeSchedule:'annual_prepay'` 확인 → base 2; `'monthly_after'` 확인 → 1.
  - 개별 해석은 라우팅에 쓰지 않는다: 묶음 총액 180803272 유지. PLAN-020 거절 뒤에도 PLAN-025 level 1 이상(R15).
  - 계약 level 2 (28억 > 10억, R3).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 6: 사건 재생·검증·결정

**Files:** Create `src/workflow/project.js`, `src/workflow/validate.js`, `test/project.test.js`

**Interfaces:**
- Consumes: Task 3~5 엔진, Store.
- Produces: `buildBaseline(raw) -> Baseline`(성과 기본값 캐시 포함); `project(baseline, events) -> State`; `validateEvent(state, event) -> { ok: true } | { ok: false, code: 422|409|403, message }`; `State = { bizDate, policy, assumptions, assumptionStatus, overlays, rejected: [], plans: { [id]: PlanState }, bundles, contract: ContractState, judgments, tasks, gaps, opinions, warnings, history }`; `PlanState = { ...원본열, bundleId, status, approvals: [{ role, level, decision, version, at }], conditions, flags: { stale, elevate, frozen, blocked, violation, autoConfirmed } }`. 상태값: `pending`, `approved`, `conditional`, `rejected`, `hold`, `confirmed`, `auto_confirmed`.
- 결정 규칙: 역할 level ≥ effective level(R12), payload.judgmentVersion === 현재 버전, 확정·거절 건은 재결정 불가.

- [ ] **Step 1: 실패하는 테스트** (T18·T21·Review Focus):
  - 빈 사건 → 25건 `pending`, bizDate `'2026-07-01'`.
  - PLAN-001 을 masil_ceo 가 approve → 403, 사건 미기록. group_ceo approve(현재 버전) → `approved`.
  - 같은 requestKey 두 번 → 두 번째 duplicate. 낡은 judgmentVersion → 409.
  - `PLAN-999`, `'2026/07/20'`, 과거로 `clock.advanced` → 422.
  - `finance.reforecast` 에 `{kind:'inflow', source:'group_support'}` → 사건은 기록되지만 overlay 미반영, `rejected` 에 사유, 라우팅 불변(T20).
- [ ] **Step 2:** FAIL. **Step 3:** 구현(재생은 순수, DB 쓰기 없음). **Step 4:** PASS. **Step 5:** 커밋.

### Task 7: 판정 버전·낡음·권한 상향

**Files:** Create `src/workflow/judge.js`, `test/judge.test.js`

**Interfaces:**
- Produces: `judgeAll(state, routeResult) -> judgments`; `judgments[id] = { version, base, effective, dependsOn, fingerprint, previous: { effective, reasons } | null }`. 지문 = 그 건의 금액·집행일·유출일 하회 여부(기본·대안)·묶음 총액·정책값·(INF-001 건) 계약 상태·인플루언서 순위·관련 공백 상태의 sha1. 지문이 바뀌면 version+1.
- 상향: 승인·조건부 건의 최고 승인 level < 새 effective → `flags.elevate=true, frozen=true`. 결재대기 건은 `stale` 표시 후 새 버전으로 재상신.

- [ ] **Step 1: 실패하는 테스트** (T7·T8·T26):
  - `assumption.changed overdue→ap_only_at_start` → PLAN-004·024 version 2, 나머지 version 1 유지.
  - PLAN-004 를 masil_ceo 가 먼저 승인(overdue confirmed 상태) → 이후 가정 변경 → `elevate·frozen`.
  - 승인된 PLAN-005 의 `plan.corrected settlement_date:'2026-07-28'` → effective 2, `elevate`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 8: 전속계약·시계·기한

**Files:** Create `src/workflow/contract.js`, `src/workflow/clock.js`, `test/clock.test.js`

**Interfaces:**
- Produces: `ContractState = { status, decision, noticeKind, sentAt, deliveredAt, terms: { fixedFeeKrw }, flags }`, 상태 `received`, `pending`, `notice_pending`, `negotiating`, `effect_unknown`, `renewed`, `changed_agreed`, `terminated`, `auto_renewed`; 계약 결정 값 `renew|change|terminate|hold`. `contractOutflows(contract, assumptions) -> overlay[]`(월할: 9/30 2.33억 / 분기: 9/1 7억 / 연: 9/1 28억; 계약×회차 고유). `advanceClock(state, toIso)`: 하루씩 진행하며 그날 규칙 적용.
- 기한 규칙: 확정기한 다음 날 — approved·conditional(합의)→`confirmed`, conditional(미합의)→`auto_confirmed`(원안), pending·hold→`auto_confirmed`+`violation`(유출일이 구간 안이면). 집행일 당일 미승인이고 집행일 < 확정기한 → `blocked`. 7/18 — 도달한 해지 통보→`terminated`, 도달한 조건변경→`negotiating`, 없음→`auto_renewed`. 9/1 — `negotiating` 미합의→`effect_unknown`. 상대 회신 reject→`effect_unknown`+재상신.

- [ ] **Step 1: 실패하는 테스트** (T10·T11·T12·T23·T24·T27·T6·Review Focus):
  - 아무 결정 없이 7/1→7/18: 계약 `auto_renewed`(권한 미경유 경고), PLAN-001~005 `auto_confirmed`, PLAN-001·002·003 `violation`.
  - 7/1→9/1 한 번에 진행 = 날짜별로 나눠 진행한 결과와 같은 상태.
  - PLAN-002 conditional, 회신 없이 7/18 → `auto_confirmed`(원안).
  - PLAN-021(집행 7/21, 기한 9/11) 미승인으로 7/21 → `blocked`.
  - 계약 change → 통보 작업 delivered 7/16 → 7/18 `negotiating` → reply reject → `effect_unknown`, CEO 재상신 작업.
  - 계약 auto_renewed + feeSchedule annual_prepay 확인 → PLAN-018·025 level 2.
  - 혜인 기안 3건 거절 + 계약 미결정 → 계약 통보 작업·경고 유지(R8).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 9: 작업·정보 공백·경고 파생

**Files:** Create `src/workflow/tasks.js`, `test/tasks.test.js`

**Interfaces:**
- Produces: `deriveTasks(state) -> Task[]`, `Task = { id, kind, owner, itemId, due, status, evidence }`(id 는 `kind:itemId[:회차]` 로 결정적), `task.updated` 사건은 id 로 상태 갱신. 설계 §9.1 표의 모든 행. `GAPS` 초기 목록 = 설계 §9.3(키: `feeSchedule`, `perfFee`, `contractText`, `noticeEvidence`, `bundleId`, `scheduleMismatch`, `overdue`, `costAssumptions`, `lcTerms`). 계약 renew/change 결정 시 `perfFee` 미해결이면 `conditions` 필수(T13). 거절 → `reallocation` 작업(T14).

- [ ] **Step 1: 실패하는 테스트**: 초기 상태 작업에 `schedule_check` 12건; 계약 terminate → `notice_terminate`(due 7/17, owner contract_mgr); renew + conditions 없음 → 422; PLAN-001 reject → `reallocation`; 가정 의존 건마다 `assumption_check`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 10: API

**Files:** Modify `src/web/app.js`; Create `src/web/view.js`, `test/api.test.js`

**Interfaces:**
- `GET /api/state` → `view(state)`(상황판·보드·결재함·작업함·근거에 필요한 요약, `aiMode`, `storeMode`).
- `POST /api/events { type, payload, requestKey, actor }` → 검증 후 기록 → `200 view` | 403/409/422 `{ error }`.
- `POST /api/items/:id/memo { judgmentVersion }` → 메모(Task 12).
- `POST /api/parse { text }` → 해석 미리보기(Task 13).
- `POST /api/workspace/reset` → 새 작업 공간 쿠키 `ws`.
- 쿠키 `ws` 없으면 새 작업 공간.

- [ ] **Step 1: 실패하는 테스트**(서버를 임의 포트로 띄워 fetch): 쿠키 없이 GET → `ws` 설정; 결정 POST → 상태 반영; 다른 쿠키 작업 공간은 불변; reset 뒤 25건 pending.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋 + 배포 확인.

### Task 11: 화면

**Files:** Create `public/index.html`, `public/app.js`, `public/style.css`

- 해시 라우트 `#/dashboard`, `#/inbox`, `#/board`, `#/tasks`, `#/events`, `#/evidence`. 머리글: 업무일·날짜 진행 입력·역할 전환·초기화·AI/저장 모드 배지.
- 상황판: 일별 현금 SVG(30억 선, 구간 음영, 공식 전망 주간 점), 기한 타임라인, 카드(권한별 대기·낡음·가정 의존·통제위반·공백) 클릭 → 결재함/작업함 필터.
- 결재함: 역할별 건 목록 → 사실 표(출처 배지), 판정 차이(이전→현재), 민감도 경고, 부서 의견, AI 메모 버튼, 결정 버튼(사유·조건 입력, 요청키는 버튼마다 새로 생성, 판정 버전 동봉).
- 작업함: 담당별, 발송·도달·회신 입력(증빙 텍스트).
- 사건 입력: 사건 종류별 양식(재전망·회신·정정·정책·가정·정보 회신·실적/비용[가정]) + 자유 문장 해석(Task 13).
- 근거·가정: 가정 목록·전환, 민감도 표, 공식 전망 대조 표, 성과 표(두 순위·쿠폰 중복률).
- [ ] **Step 1:** 화면 구현. **Step 2:** 로컬에서 브라우저로 정상 흐름(7/17 전 결재 → 통보 작업 → 시계 7/18) 직접 실행, 콘솔 오류 0. **Step 3:** 커밋 + 배포 + 배포 주소에서 같은 흐름 확인.

### Task 12: AI 판단 메모

**Files:** Create `src/ai/llm.js`, `src/ai/memo.js`, `test/memo.test.js`

**Interfaces:**
- `callLLM(messages, { timeoutMs = 20000 }) -> { ok, text, model } | { ok:false, error }`(env 없으면 `{ok:false, error:'not_configured'}`).
- `buildFacts(state, itemId) -> [{ key, label, value, display, source }]`; `validateNumbers(text, facts) -> { ok, unknown: [string] }`(본문 숫자 토큰 — 쉼표 정수·억/만원·%·날짜 — 이 facts 의 display/value 에 없으면 unknown); `generateMemo(state, itemId) -> { text, recommendation, mode: 'ai'|'template', model, valid }`. recommendation ∈ `approve|reduce|conditional|hold|reject`. AI 실패·검증 실패 2회 → 템플릿. 결과는 `ai.memo` 사건으로 기록.

- [ ] **Step 1: 실패하는 테스트**(T15·T16): 가짜 LLM 이 facts 에 없는 "3억" 을 쓰면 템플릿으로 대체·`valid:false` 기록; env 없음 → mode `template`; 템플릿 메모의 숫자는 모두 facts 에 있음.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS. **Step 5:** 커밋.

### Task 13: 자유 문장 사건 해석 (후순위)

**Files:** Create `src/ai/parse.js`, `test/parse.test.js`

- `parseEventText(text, state) -> { event, errors }`: LLM 에 사건 스키마를 주고 JSON 하나만 받는다 → `validateEvent` 로 검사. 미확정 표현·그룹 지원은 R13 경고. 결과는 미리보기만, 사람이 확인해야 기록.
- [ ] **Step 1: 실패하는 테스트**(T17): 가짜 LLM 이 `PLAN-999` 를 내면 errors 비어 있지 않음, 기록 안 함. **Step 2~5:** 구현·PASS·커밋.

### Task 14: 마무리 배포·문서

- [ ] GPT 에 전체 diff 적대적 검토(A05 포함) → 원본으로 확인한 지적만 수정.
- [ ] Gemini 면접 공격(배포 주소) → 깨진 곳 수정.
- [ ] README 실행 안내(2,000자 이내), 설계 설명 6+1문항, 원본/가정 구분 표.
- [ ] 배포 확인, 배포 주소에서 정상·변경·거절 세 흐름 직접 실행.
