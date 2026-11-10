// 원본 CSV 를 읽기만 한다. 파이프(|) 구분, UTF-8, 헤더 1행.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULT_ROOT = path.join(__dirname, '..', '..', '01_참가자_배포용', '04_원본데이터');
// 원본 폴더는 RAW_DATA_DIR 로 바꿀 수 있다(압축을 다른 곳에 풀었거나 폴더 이름이 깨진 경우).
const rawRoot = () => process.env.RAW_DATA_DIR || DEFAULT_ROOT;

// 원본 폴더나 그 안의 CSV 가 없으면 스택트레이스 대신 안내를 남기고 종료한다(부분 압축 해제·경로 오타).
function ensureRoot(rootDir) {
  if (!fs.existsSync(rootDir)) {
    console.error(`원본 폴더를 찾지 못했어요: ${rootDir}`);
    console.error('압축을 다시 풀었는지(한글 폴더 이름) 확인하거나 RAW_DATA_DIR 에 04_원본데이터 폴더 경로를 넣어 주세요.');
    process.exit(1);
  }
  const missing = Object.values(FILES).map((rel) => path.join(rootDir, rel)).filter((f) => !fs.existsSync(f));
  if (!missing.length) return;
  for (const f of missing) console.error(`원본 파일을 찾지 못했어요: ${f} (RAW_DATA_DIR 확인)`);
  process.exit(1);
}

const FILES = {
  cashDaily: '02_masil/financials/fin_cash_daily_ms.csv',
  ar: '02_masil/financials/fin_ar_aging_ms.csv',
  ap: '02_masil/financials/fin_ap_aging_ms.csv',
  po: '02_masil/inventory/sc_purchase_orders_ms.csv',
  forecast: '02_masil/financials/fin_cash_forecast_ms.csv',
  plans: '02_masil/marketing/mkt_budget_plan_ms.csv',
  campaigns: '02_masil/master/m_campaign_ms.csv',
  influencers: '02_masil/master/m_influencer_ms.csv',
  channels: '02_masil/master/m_channel_ms.csv',
  orders: '02_masil/marketing/mkt_orders_ms.csv',
  returns: '02_masil/marketing/mkt_returns_ms.csv',
  coupons: '02_masil/marketing/mkt_coupons_ms.csv',
  adSpend: '02_masil/marketing/mkt_ad_spend_ms.csv',
  costMaster: '02_masil/marketing/mkt_cost_master_ms.csv',
};

const NUMERIC = /^-?\d+(\.\d+)?$/;

function parseCsv(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.length > 0);
  const header = lines[0].split('|');
  const rows = lines.slice(1).map((line) => {
    const cells = line.split('|');
    const row = {};
    header.forEach((h, i) => { row[h] = cells[i]; });
    return row;
  });
  // 열의 모든 값이 숫자면 숫자 열로 본다(NONE 은 해당 없음 코드라 그대로 둔다).
  for (const h of header) {
    const values = rows.map((r) => r[h]).filter((v) => v !== 'NONE');
    if (values.length > 0 && values.every((v) => NUMERIC.test(v))) {
      for (const r of rows) if (r[h] !== 'NONE') r[h] = Number(r[h]);
    }
  }
  return rows;
}

function loadRaw(rootDir = rawRoot()) {
  ensureRoot(rootDir);
  const raw = {};
  for (const [key, rel] of Object.entries(FILES)) {
    raw[key] = parseCsv(fs.readFileSync(path.join(rootDir, rel), 'utf8'));
  }
  raw.sources = { ...FILES };
  return raw;
}

function rawChecksum(rootDir = rawRoot()) {
  ensureRoot(rootDir);
  const h = crypto.createHash('sha256');
  for (const rel of Object.values(FILES).sort()) {
    h.update(rel);
    h.update(fs.readFileSync(path.join(rootDir, rel)));
  }
  return h.digest('hex');
}

module.exports = { loadRaw, rawChecksum, parseCsv, FILES, DEFAULT_ROOT };
