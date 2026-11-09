// 권한·정책·가정의 기본값. 근거: approval_authority_policy.md, 설계 §5.4·§9.3.
const AUTH = { marketing: 0, masil_ceo: 1, group_ceo: 2 };
const AUTH_LABEL = ['마케팅팀', 'Masil 대표', '그룹 CEO/이사회'];
const ROLES = ['marketing', 'masil_ceo', 'group_ceo', 'finance', 'contract_mgr'];
const ROLE_LABEL = {
  marketing: '마케팅팀',
  masil_ceo: 'Masil 대표',
  group_ceo: '그룹 CEO/이사회',
  finance: '재무팀',
  contract_mgr: '계약 담당',
};

const DEFAULT_POLICY = {
  campaignItemLimit: 10000000, // R1 건별 1천만원 이하 마케팅팀 전결
  campaignBundleLimit: 100000000, // R2 기안 총액 1억원 초과 → Masil 대표
  contractLimit: 1000000000, // R3 연 10억원 초과 → CEO/이사회
};

const HORIZON = { start: '2026-07-01', end: '2026-09-30' };

const DEFAULT_ASSUMPTIONS = {
  overdue: 'exclude', // 재예정일 없는 연체 행은 제외
  feeSchedule: 'monthly_after', // 전속계약 고정 피 월할 후지급
  costFeeBase: 'gmv', // 채널 수수료 = GMV × 수수료율
};

const ALTERNATIVES = {
  overdue: ['exclude', 'all_at_start', 'ap_only_at_start'],
  feeSchedule: ['monthly_after', 'quarterly_prepay', 'annual_prepay'],
  costFeeBase: ['gmv', 'net'],
};

const ASSUMPTION_INFO = {
  overdue: {
    label: '기준일 전 만기 연체 채권·채무 처리',
    owner: 'finance',
    values: { exclude: '재예정일이 없어 제외', all_at_start: '7/1 에 모두 회수·지급', ap_only_at_start: '채무만 7/1 지급, 채권 미회수' },
  },
  feeSchedule: {
    label: '전속계약 고정 피 지급 방식',
    owner: 'contract_mgr',
    values: { monthly_after: '월할 후지급(월말)', quarterly_prepay: '분기 선지급(9/1)', annual_prepay: '연 선지급(9/1)' },
  },
  contractOutcome: {
    label: '전속계약 결과(갱신 여부)',
    owner: 'contract_mgr',
    values: { renewed: '갱신', not_renewed: '종료' },
  },
  policy: {
    label: '결의 전 정책 변경안',
    owner: 'group_ceo',
    values: {},
  },
  unconfirmedAdverse: {
    label: '미확정 불리 정보(연기 요청·추가 유출 예상)',
    owner: 'finance',
    values: { excluded: '기본 전망에서 제외', included: '포함(불리 시나리오)' },
  },
  costFeeBase: {
    label: '채널 수수료 기준',
    owner: 'finance',
    values: { gmv: 'GMV 기준', net: '환불 차감 후 기준' },
  },
};

module.exports = { AUTH, AUTH_LABEL, ROLES, ROLE_LABEL, DEFAULT_POLICY, HORIZON, DEFAULT_ASSUMPTIONS, ALTERNATIVES, ASSUMPTION_INFO };
