// 재무팀 공식 전망(주간)과 재계산(일별)을 같은 주 기준으로 나란히 둔다 — 계산 정의 1.2 "반드시 대조".
const dates = require('../data/dates');

function compareOfficial(raw, days) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const lastDay = days[days.length - 1].date;
  return raw.forecast.map((f) => {
    // 그 주의 마지막 영업일(금요일), 전망 기간 밖이면 마지막 날
    let friday = dates.addDays(f.week, 4);
    if (friday > lastDay) friday = lastDay;
    const rec = byDate.get(friday);
    return {
      week: f.week,
      at: friday,
      official: f.projected_closing_krw,
      recomputed: rec ? rec.closing : null,
      diff: rec ? rec.closing - f.projected_closing_krw : null,
    };
  });
}

module.exports = { compareOfficial };
