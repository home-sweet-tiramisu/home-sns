// 投稿の日時の見せ方。日本の普通のSNS（X・Instagram・LINE）にならう。ブラウザにもNodeにも依存しない。
//   1分未満：たった今 ／ 1時間未満：5分 ／ 24時間未満：3時間 ／ 昨日：昨日
//   それより前の今年：12月20日 ／ 去年より前：2025年12月20日
// 正確な日時は「2026年12月25日 12:30」。日付はその土地の時刻（offsetMinutes）で数える。

function local(date, offsetMinutes) {
  const d = new Date(date.getTime() + offsetMinutes * 60000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() };
}

// その土地の日付の通し番号（日の数）
function dayNumber(date, offsetMinutes) {
  return Math.floor((date.getTime() + offsetMinutes * 60000) / 86400000);
}

export function relativeTime(date, now, offsetMinutes) {
  const sec = (now.getTime() - date.getTime()) / 1000;
  if (sec < 60) return 'たった今';
  if (sec < 3600) return `${Math.floor(sec / 60)}分`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}時間`;
  if (dayNumber(now, offsetMinutes) - dayNumber(date, offsetMinutes) === 1) return '昨日';
  const a = local(date, offsetMinutes);
  const b = local(now, offsetMinutes);
  if (a.y === b.y) return `${a.m}月${a.d}日`;
  return `${a.y}年${a.m}月${a.d}日`;
}

export function exactTime(date, offsetMinutes) {
  const a = local(date, offsetMinutes);
  return `${a.y}年${a.m}月${a.d}日 ${a.h}:${String(a.mi).padStart(2, '0')}`;
}
