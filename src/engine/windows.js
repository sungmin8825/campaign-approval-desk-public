// 하회 구간: 영업일 일말 잔액 < covenant 최소. 주말은 구간을 끊지 않는다.
function findWindows(days, minKrw = 3000000000) {
  const windows = [];
  let cur = null;
  for (const d of days) {
    if (!d.business) continue;
    if (d.closing < minKrw) {
      if (!cur) cur = { start: d.date, end: d.date, businessDays: 0, minBalance: d.closing, minDate: d.date };
      cur.end = d.date;
      cur.businessDays += 1;
      if (d.closing < cur.minBalance) {
        cur.minBalance = d.closing;
        cur.minDate = d.date;
      }
    } else if (cur) {
      windows.push(cur);
      cur = null;
    }
  }
  if (cur) windows.push(cur);
  return windows;
}

function inWindow(windows, date) {
  return windows.find((w) => date >= w.start && date <= w.end) || null;
}

module.exports = { findWindows, inWindow };
