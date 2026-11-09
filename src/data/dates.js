// 날짜는 'YYYY-MM-DD' 문자열로만 다룬다(시간대 영향 없음).
const DAY = 86400000;

function toUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;
}

function addDays(iso, n) {
  return fromUtc(toUtc(iso) + n * DAY);
}

function weekday(iso) {
  return new Date(toUtc(iso)).getUTCDay(); // 0 일 ~ 6 토
}

function isBusinessDay(iso) {
  const w = weekday(iso);
  return w !== 0 && w !== 6;
}

function nextBusinessDay(iso) {
  let d = iso;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}

function eachDay(fromIso, toIso) {
  const out = [];
  for (let d = fromIso; d <= toIso; d = addDays(d, 1)) out.push(d);
  return out;
}

function diffDays(aIso, bIso) {
  return Math.round((toUtc(aIso) - toUtc(bIso)) / DAY);
}

function mondayOf(iso) {
  const w = weekday(iso);
  return addDays(iso, w === 0 ? -6 : 1 - w);
}

module.exports = { isIsoDate, addDays, weekday, isBusinessDay, nextBusinessDay, eachDay, diffDays, mondayOf };
