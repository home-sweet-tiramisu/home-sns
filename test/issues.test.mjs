import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../config.js';
import { createGitHub } from '../src/github.js';
import { appendIssueToText, buildIssueBody, defaultTitle, draftFor, ISSUE_KINDS, issueUrl, parseIssueNumbers } from '../src/issues.js';
import { parseEntry } from '../src/names.js';
import { createIssueFrom, listFiles, publish } from '../src/repo.js';
import { createFakeGitHub } from './fake-github.mjs';

const ME = 'corgi-dog-dog';
const HER = 'kanojo-test';
const cfg = { ...CONFIG, users: [{ login: ME, color: '#dcf3dc' }, { login: HER, color: '#d8ecfb' }] };

function setup() {
  const fake = createFakeGitHub({ tokens: { tokA: ME, tokB: HER } });
  const mk = (token) => createGitHub({ token, owner: cfg.repo.owner, repo: cfg.repo.name, fetch: fake.fetch });
  return { fake, me: mk('tokA'), her: mk('tokB') };
}

let clock = Date.UTC(2026, 11, 24, 6, 30, 0);
const tick = () => new Date((clock += 60000));

async function fileOf(gh, id, kind) {
  const { files } = await listFiles(gh, cfg.repo);
  return files.find((f) => f.id === id && f.kind === kind);
}

// home-sweet-home の .github/ISSUE_TEMPLATE/ の見出し
const TEMPLATE_HEADINGS = ['## 概要', '## やらないと起きること', '## 期限'];
const INCIDENT_HEADINGS = ['## 概要', '## 元の記事の日時', '## 重要度', '## コメント'];
const headings = (body) => body.split('\n').filter((l) => l.startsWith('## '));

test('下書きのタイトルと概要は空で始め、本文はひな形の見出しどおりになる', () => {
  const file = { id: '2026-12-24_153000_corgi-dog-dog' };
  const entry = { body: '洗面所の電球が切れた\n2行目' };
  for (const kind of ISSUE_KINDS) {
    const d = draftFor(kind, file, entry);
    assert.equal(d.title, '', '記事の内容を入れない');
    assert.equal(d.summary, '', '記事の内容を入れない');
    const body = buildIssueBody({ ...d, summary: '洗面所の電球が切れた\n2行目', consequence: '暗い', deadline: '12/31' });
    assert.deepEqual(headings(body), TEMPLATE_HEADINGS);
    assert.equal(body, '## 概要\n洗面所の電球が切れた\n2行目\n\n## やらないと起きること\n暗い\n\n## 期限\n12/31\n');
  }
  const inc = draftFor('インシデント', file, entry);
  assert.equal(inc.title, '');
  assert.equal(inc.summary, '');
  assert.equal(inc.originalTime, '2026-12-24 15:30', '元の記事の日時だけは入れる');
  assert.deepEqual(headings(buildIssueBody({ ...inc, severity: '中' })), INCIDENT_HEADINGS);
  assert.match(buildIssueBody({ ...inc, severity: '中' }), /## 元の記事の日時\n2026-12-24 15:30\n\n## 重要度\n中\n/);
  // 重要度を選ばなければ、ひな形と同じ文を残す
  assert.match(buildIssueBody(inc), /## 重要度\n高・中・低・0のいずれか\n/);
  assert.throws(() => buildIssueBody({ ...inc, kind: '定期' }), /種類/);
});

test('タイトルの初めの値は本文の頭の一部', () => {
  assert.equal(defaultTitle('\n  玄関の鍵  \n二行目'), '玄関の鍵');
  assert.equal(defaultTitle('あ'.repeat(40)), `${'あ'.repeat(30)}…`);
  assert.equal(defaultTitle(''), '');
});

test('Issue の番号の書き足しは、ほかの行を変えず、2回目は後ろに並べる', () => {
  const src = '---\n投稿者: a\n日時: x\n返信先: y\n---\n本文\n---\n続き\n';
  const once = appendIssueToText(src, 12);
  assert.equal(once, '---\n投稿者: a\n日時: x\n返信先: y\nIssue: 12\n---\n本文\n---\n続き\n');
  assert.equal(appendIssueToText(once, 15), '---\n投稿者: a\n日時: x\n返信先: y\nIssue: 12, 15\n---\n本文\n---\n続き\n');
  assert.deepEqual(parseIssueNumbers(parseEntry(appendIssueToText(once, 15)).issue), [12, 15]);
  assert.equal(issueUrl(cfg.repo, 7), 'https://github.com/home-sweet-tiramisu/home-sweet-home/issues/7');
});

test('マスト・ベター・ナイスのそれぞれで、同じ名前のラベルを付けて立て、番号を元のファイルに書き足す', async () => {
  const { fake, me } = setup();
  for (const kind of ISSUE_KINDS) {
    const a = await publish(me, cfg, { login: ME, body: `${kind}の記事`, now: tick() });
    const target = await fileOf(me, a.id, 'post');
    const entry = parseEntry(fake.api.fileText(target.path));
    const before = fake.api.commitCount();
    const res = await createIssueFrom(me, cfg, { target, draft: { ...draftFor(kind, target, entry), title: `${kind}の記事`, summary: `${kind}の記事`, deadline: '年内' } });
    const issue = fake.api.issues.at(-1);
    assert.equal(issue.number, res.number);
    assert.deepEqual(issue.labels, [kind]);
    assert.equal(issue.title, `${kind}の記事`);
    assert.deepEqual(headings(issue.body), TEMPLATE_HEADINGS);
    assert.match(issue.body, new RegExp(`## 概要\\n${kind}の記事\\n`));
    assert.equal(fake.api.commitCount(), before + 1, '書き足しは1コミット');
    const after = parseEntry(fake.api.fileText(target.path));
    assert.equal(after.issue, String(res.number));
    assert.equal(after.body, `${kind}の記事`, '本文は変わらない');
  }
  assert.ok(!fake.api.issues.some((i) => i.labels.includes('定期')));
});

test('相手の返信からインシデントを立てられる。元の記事の日時が入り、ラベルはインシデント', async () => {
  const { fake, me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '記事', now: tick() });
  const r = await publish(her, cfg, { login: HER, body: '鍵を閉め忘れた', replyTo: { id: a.id, rootId: a.id }, now: new Date(Date.UTC(2026, 11, 24, 15, 30, 0)) });
  const target = await fileOf(me, r.id, 'reply');
  const entry = parseEntry(fake.api.fileText(target.path));
  const res = await createIssueFrom(me, cfg, { target, draft: { ...draftFor('インシデント', target, entry), title: '鍵', severity: '高', comment: '次から気をつける' } });
  const issue = fake.api.issues.at(-1);
  assert.deepEqual(issue.labels, ['インシデント']);
  assert.deepEqual(headings(issue.body), INCIDENT_HEADINGS);
  assert.match(issue.body, /## 元の記事の日時\n2026-12-25 00:30\n/, '日本時間の日時');
  assert.match(issue.body, /## 重要度\n高\n/);
  const after = parseEntry(fake.api.fileText(target.path));
  assert.equal(after.issue, String(res.number));
  assert.equal(after.replyTo, a.id, '返信先は変わらない');
  assert.equal(after.author, HER, '相手のファイルのまま');
});

test('同じ記事から2回立てると番号が並ぶ。間に相手の書き込みがあっても作り直して両方残る', async () => {
  const { fake, me, her } = setup();
  const a = await publish(her, cfg, { login: HER, body: '相手の記事', now: tick() });
  const target = await fileOf(me, a.id, 'post');
  const entry = parseEntry(fake.api.fileText(target.path));
  const first = await createIssueFrom(me, cfg, { target, draft: { ...draftFor('マスト', target, entry), title: 'マスト' } });
  // 2回目の書き足しの直前に、相手も同じ記事から Issue を立てて書き足した、というまね
  fake.api.hooks.beforePatch = (api) => {
    const text = api.fileText(target.path);
    api.pushOther(target.path, appendIssueToText(text, 99));
  };
  const second = await createIssueFrom(her, cfg, { target, draft: { ...draftFor('インシデント', target, entry), title: 'インシデント' } });
  assert.deepEqual(parseIssueNumbers(parseEntry(fake.api.fileText(target.path)).issue), [first.number, 99, second.number]);
});

test('タイトルが空なら立てない', async () => {
  const { fake, me } = setup();
  const a = await publish(me, cfg, { login: ME, body: 'x', now: tick() });
  const target = await fileOf(me, a.id, 'post');
  await assert.rejects(createIssueFrom(me, cfg, { target, draft: { ...draftFor('ナイス', target, {}), title: '  ' } }), /タイトル/);
  assert.equal(fake.api.issues.length, 0);
});
