import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../config.js';
import { createGitHub } from '../src/github.js';
import { issueRow, issueSections, labelColor, listOpenIssues } from '../src/issuelist.js';
import { createFakeGitHub } from './fake-github.mjs';

function setup() {
  const fake = createFakeGitHub({ tokens: { tok: 'corgi-dog-dog' } });
  const gh = createGitHub({ token: 'tok', owner: CONFIG.repo.owner, repo: CONFIG.repo.name, fetch: fake.fetch });
  const at = (d) => new Date(Date.UTC(2026, 11, d)).toISOString();
  const n = {
    must: fake.api.addIssue({ title: '電球を替える', labels: ['マスト'], created_at: at(3) }),
    better: fake.api.addIssue({ title: '棚を直す', labels: ['ベター'], created_at: at(5) }),
    nice: fake.api.addIssue({ title: '花を飾る', labels: ['ナイス'], created_at: at(1) }),
    teiki: fake.api.addIssue({ title: '換気扇の掃除', labels: ['定期'], created_at: at(4) }),
    closed: fake.api.addIssue({ title: '閉じたもの', labels: ['マスト'], state: 'closed', created_at: at(9) }),
    inc: fake.api.addIssue({ title: '鍵を閉め忘れた', labels: ['インシデント'], created_at: at(6), user: '8c6fwpvwgt-droid', body: '## 概要\n玄関\n\n## 元の記事の日時\n2026-12-06 23:00\n\n## 重要度\n中\n' }),
    incClosed: fake.api.addIssue({ title: '閉じたインシデント', labels: ['インシデント'], state: 'closed', created_at: at(7) }),
    other: fake.api.addIssue({ title: 'ラベルなし', labels: [], created_at: at(8) }),
  };
  return { fake, gh, n };
}

test('issue のタブ：開いているマスト・ベター・ナイス・定期を新しい順に。閉じたものとほかのラベルは出さない', async () => {
  const { fake, gh, n } = setup();
  fake.api.log.length = 0;
  const list = await listOpenIssues(gh, 'issue');
  assert.deepEqual(list.map((i) => i.number), [n.better, n.teiki, n.must, n.nice]);
  // ラベルごとに state=open で読む
  const gets = fake.api.log.filter((l) => l.includes('/issues?'));
  assert.equal(gets.length, 4);
  assert.ok(gets.every((l) => l.includes('state=open')));
});

test('インシデントのタブ：開いているインシデントだけ', async () => {
  const { gh, n } = setup();
  const list = await listOpenIssues(gh, 'incident');
  assert.deepEqual(list.map((i) => i.number), [n.inc]);
  const row = issueRow(list[0], 'incident');
  assert.equal(row.title, '鍵を閉め忘れた');
  assert.equal(row.author, '8c6fwpvwgt-droid');
  assert.deepEqual(row.labels.map((l) => l.name), ['インシデント']);
  assert.equal(labelColor(row.labels[0].color), '#5319e7');
  assert.equal(labelColor(''), 'var(--muted)');
});

test('Issue の本文を見出しと文に分ける', () => {
  assert.deepEqual(issueSections('前書き\n## 概要\n玄関\n\n## 重要度\n中\n## コメント\n'), [
    { heading: '', text: '前書き' },
    { heading: '概要', text: '玄関' },
    { heading: '重要度', text: '中' },
    { heading: 'コメント', text: '' },
  ]);
  assert.deepEqual(issueSections(''), []);
});
