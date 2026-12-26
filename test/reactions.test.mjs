import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../config.js';
import { createGitHub } from '../src/github.js';
import { classifyPath } from '../src/names.js';
import { QUICK, emojiCode, emojiFromCode, firstEmoji, reactionPath, reactionsByEntry } from '../src/reactions.js';
import { listFiles, publish, react, remove } from '../src/repo.js';
import { createFakeGitHub } from './fake-github.mjs';

const ME = 'corgi-dog-dog';
const HER = 'kanojo-test';
const cfg = { ...CONFIG, users: [{ login: ME, color: '#dcf3dc' }, { login: HER, color: '#d8ecfb' }] };
let clock = Date.UTC(2026, 11, 26, 3, 0, 0);
const tick = () => new Date((clock += 60000));

function setup() {
  const fake = createFakeGitHub({ tokens: { a: ME, b: HER } });
  const mk = (t) => createGitHub({ token: t, owner: cfg.repo.owner, repo: cfg.repo.name, fetch: fake.fetch });
  return { fake, me: mk('a'), her: mk('b') };
}
const files = async (gh) => (await listFiles(gh, cfg.repo)).files;

test('すぐ選べる絵文字は 👍 ❤️ 😮 🎊', () => {
  assert.deepEqual(QUICK, ['👍', '❤️', '😮', '🎊']);
});

test('絵文字を符号にしてファイル名に入れ、戻せる', () => {
  for (const e of ['👍', '❤️', '😮', '🎊', '👨‍👩‍👧', '🇯🇵', '1️⃣', '👍🏽']) assert.equal(emojiFromCode(emojiCode(e)), e);
  assert.equal(emojiCode('❤️'), '2764-fe0f');
  const p = reactionPath('記事', '2026-12-24_153000_corgi-dog-dog', HER, '🎊');
  assert.equal(p, '記事/リアクション/2026-12-24_153000_corgi-dog-dog/kanojo-test_1f38a.json');
  assert.deepEqual(classifyPath(p, '記事'), { kind: 'reaction', path: p, folder: 'リアクション', name: '2026-12-24_153000_corgi-dog-dog/kanojo-test_1f38a.json', entryId: '2026-12-24_153000_corgi-dog-dog', author: HER, emoji: '🎊' });
  assert.equal(classifyPath('記事/リアクション/x/y.json', '記事'), null);
});

test('絵文字の入力欄は、頭の1文字が絵文字のときだけ受け付ける', () => {
  assert.equal(firstEmoji('😂'), '😂');
  assert.equal(firstEmoji('👨‍👩‍👧あ'), '👨‍👩‍👧');
  assert.equal(firstEmoji('🇯🇵'), '🇯🇵');
  assert.equal(firstEmoji('❤️'), '❤️');
  for (const s of ['あ', 'a', '1', '!', '', ' ', '♪']) assert.equal(firstEmoji(s), null, s);
});

test('付ける・付け替える・外すは1コミット。1人1つ。2人のものは別のファイル', async () => {
  const { fake, me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '記事', now: tick() });
  let before = fake.api.commitCount();
  await react(her, cfg, { login: HER, entryId: a.id, emoji: '👍', files: await files(her) });
  await react(me, cfg, { login: ME, entryId: a.id, emoji: '👍', files: await files(me) });
  assert.equal(fake.api.commitCount(), before + 2);
  let r = reactionsByEntry(await files(me)).get(a.id);
  assert.deepEqual(r.map((x) => ({ ...x, authors: [...x.authors].sort() })), [{ emoji: '👍', authors: [ME, HER].sort() }]);
  // 付け替え：前の絵文字は外れ、新しいものだけが残る（1人1つ）
  before = fake.api.commitCount();
  await react(me, cfg, { login: ME, entryId: a.id, emoji: '🎊', files: await files(me) });
  assert.equal(fake.api.commitCount(), before + 1);
  r = reactionsByEntry(await files(me)).get(a.id);
  assert.deepEqual(r, [{ emoji: '👍', authors: [HER] }, { emoji: '🎊', authors: [ME] }]);
  // 同じものをもう一度押すと外れる。相手のものは残る
  const res = await react(me, cfg, { login: ME, entryId: a.id, emoji: '🎊', files: await files(me) });
  assert.equal(res.removing, true);
  r = reactionsByEntry(await files(me)).get(a.id);
  assert.deepEqual(r, [{ emoji: '👍', authors: [HER] }]);
  const body = JSON.parse(fake.api.fileText(reactionPath('記事', a.id, HER, '👍')));
  assert.equal(body.絵文字, '👍');
});

test('返信にも付けられる。記事を消すと、その記事のリアクションも同じコミットで消え、返信のものは残る', async () => {
  const { fake, me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '記事', now: tick() });
  const r1 = await publish(her, cfg, { login: HER, body: '返信', replyTo: { id: a.id, rootId: a.id }, now: tick() });
  await react(her, cfg, { login: HER, entryId: a.id, emoji: '❤️', files: await files(her) });
  await react(me, cfg, { login: ME, entryId: r1.id, emoji: '😮', files: await files(me) });
  const fs = await files(me);
  const before = fake.api.commitCount();
  await remove(me, cfg, { login: ME, target: fs.find((f) => f.id === a.id && f.kind === 'post'), files: fs });
  assert.equal(fake.api.commitCount(), before + 1);
  const after = reactionsByEntry(await files(me));
  assert.equal(after.get(a.id), undefined);
  assert.deepEqual(after.get(r1.id), [{ emoji: '😮', authors: [ME] }]);
});

test('リアクションは一覧（Git Trees の recursive）の1回の読み込みで拾える', async () => {
  const { fake, me } = setup();
  const a = await publish(me, cfg, { login: ME, body: 'x', now: tick() });
  await react(me, cfg, { login: ME, entryId: a.id, emoji: '👍', files: await files(me) });
  fake.api.log.length = 0;
  const fs = await files(me);
  assert.equal(fake.api.log.length, 2);
  assert.equal(fs.filter((f) => f.kind === 'reaction').length, 1);
});
