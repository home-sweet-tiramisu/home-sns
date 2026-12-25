import { test } from 'node:test';
import assert from 'node:assert/strict';

import { exactTime, relativeTime } from '../src/time.js';
import { classifyPath, dateOfId, iconPath } from '../src/names.js';
import { squareCrop } from '../src/image.js';

const JST = 540;
// 日本時間の y-m-d h:mi を Date にする
const jst = (y, m, d, h = 0, mi = 0, s = 0) => new Date(Date.UTC(y, m - 1, d, h, mi, s) - JST * 60000);
const now = jst(2026, 12, 25, 12, 30);

test('日時の見せ方：日本の普通のSNSと同じ', () => {
  const cases = [
    [jst(2026, 12, 25, 12, 29, 30), 'たった今'],
    [jst(2026, 12, 25, 12, 30, 5), 'たった今'], // 時計のずれで少し先でも
    [jst(2026, 12, 25, 12, 25), '5分'],
    [jst(2026, 12, 25, 11, 31), '59分'],
    [jst(2026, 12, 25, 9, 30), '3時間'],
    [jst(2026, 12, 24, 13, 0), '23時間'],
    [jst(2026, 12, 24, 12, 0), '昨日'],
    [jst(2026, 12, 24, 0, 0), '昨日'],
    [jst(2026, 12, 23, 23, 59), '12月23日'],
    [jst(2026, 1, 1, 0, 0), '1月1日'],
    [jst(2025, 12, 20, 10, 0), '2025年12月20日'],
  ];
  for (const [d, want] of cases) assert.equal(relativeTime(d, now, JST), want, d.toISOString());
  // 日本時間で日付を数える：UTC では同じ日でも、日本時間で前の日なら「昨日」
  assert.equal(relativeTime(jst(2026, 12, 25, 0, 30), jst(2026, 12, 26, 1, 0), JST), '昨日');
});

test('正確な日時は「2026年12月25日 12:30」', () => {
  assert.equal(exactTime(jst(2026, 12, 25, 12, 30), JST), '2026年12月25日 12:30');
  assert.equal(exactTime(jst(2026, 1, 5, 9, 5), JST), '2026年1月5日 9:05');
  assert.equal(exactTime(dateOfId('2026-12-24_153000_corgi-dog-dog', JST), JST), '2026年12月24日 15:30');
});

test('アイコンのファイル：記事/アイコン/<アカウント名>.jpg', () => {
  assert.equal(iconPath('記事', 'corgi-dog-dog'), '記事/アイコン/corgi-dog-dog.jpg');
  assert.deepEqual(classifyPath('記事/アイコン/corgi-dog-dog.jpg', '記事'), { kind: 'icon', path: '記事/アイコン/corgi-dog-dog.jpg', folder: 'アイコン', name: 'corgi-dog-dog.jpg', author: 'corgi-dog-dog' });
  assert.equal(classifyPath('記事/アイコン/a/b.jpg', '記事'), null);
  assert.equal(classifyPath('記事/アイコン/x.png', '記事'), null);
});

test('アイコンは真ん中を正方形に切り抜く', () => {
  assert.deepEqual(squareCrop(4032, 3024), { sx: 504, sy: 0, s: 3024 });
  assert.deepEqual(squareCrop(3024, 4032), { sx: 0, sy: 504, s: 3024 });
  assert.deepEqual(squareCrop(500, 500), { sx: 0, sy: 0, s: 500 });
});
