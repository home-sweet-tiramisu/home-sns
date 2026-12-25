import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../config.js';
import { checkAccount, findUser } from '../src/auth.js';
import { createBlobStore, memoryCache } from '../src/blobstore.js';
import { AuthError, createGitHub } from '../src/github.js';
import { fitSize } from '../src/image.js';
import { classifyPath, isoTime, makeId, parseEntry, serializeEntry } from '../src/names.js';
import { listFiles, publish, remove, setIcon } from '../src/repo.js';
import { buildThreads, page, replyRowIndex, threadRows } from '../src/timeline.js';
import { createFakeGitHub } from './fake-github.mjs';

const ME = 'corgi-dog-dog';
const HER = 'kanojo-test';
const cfg = { ...CONFIG, users: [{ login: ME, color: '#dcf3dc' }, { login: HER, color: '#d8ecfb' }] };

function setup() {
  const fake = createFakeGitHub({ tokens: { tokA: ME, tokB: HER, tokX: 'stranger' } });
  const mk = (token) => createGitHub({ token, owner: cfg.repo.owner, repo: cfg.repo.name, fetch: fake.fetch });
  return { fake, me: mk('tokA'), her: mk('tokB'), stranger: mk('tokX'), mk };
}

// 時刻を秒ずつ進める
let clock = Date.UTC(2026, 11, 24, 6, 30, 0); // 2026-12-24 15:30:00 JST
const tick = (sec = 60) => new Date((clock += sec * 1000));

const jpeg = (n) => new Uint8Array([0xff, 0xd8, 0xff, n, 1, 2, 3, 0xff, 0xd9]);

async function load(gh) {
  const { files } = await listFiles(gh, cfg.repo);
  const threads = buildThreads(files);
  const store = createBlobStore(gh, memoryCache());
  const entries = new Map();
  for (const f of files) if (f.kind !== 'photo') entries.set(f.path, await store.entry(f.sha));
  return { files, threads, entries };
}

// ---- ファイル名と中身 ----

test('ID とファイル名を日本時間で作り、見分けられる', () => {
  const d = new Date(Date.UTC(2026, 11, 24, 6, 30, 0));
  const id = makeId(d, ME, 540);
  assert.equal(id, '2026-12-24_153000_corgi-dog-dog');
  assert.equal(isoTime(d, 540), '2026-12-24T15:30:00+09:00');
  // 月をまたぐ（UTC では前の日）
  assert.equal(makeId(new Date(Date.UTC(2026, 11, 31, 15, 0, 0)), ME, 540), '2027-01-01_000000_corgi-dog-dog');

  const post = classifyPath('記事/2026-12/2026-12-24_153000_corgi-dog-dog.md', '記事');
  assert.equal(post.kind, 'post');
  const reply = classifyPath('記事/2027-01/2027-01-01_090000_kanojo-test_返信_2026-12-24_153000_corgi-dog-dog.md', '記事');
  assert.deepEqual([reply.kind, reply.id, reply.rootId, reply.author], ['reply', '2027-01-01_090000_kanojo-test', '2026-12-24_153000_corgi-dog-dog', 'kanojo-test']);
  const photo = classifyPath('記事/2026-12/2026-12-24_153000_corgi-dog-dog_3.jpg', '記事');
  assert.deepEqual([photo.kind, photo.id, photo.index], ['photo', '2026-12-24_153000_corgi-dog-dog', 3]);
  assert.equal(classifyPath('記事/README.md', '記事'), null);
  assert.equal(classifyPath('経験・事件/2026-12.md', '記事'), null);
});

test('ファイルの中身を書いて読み戻せる', () => {
  const text = serializeEntry({ author: ME, time: '2026-12-24T15:30:00+09:00', photos: ['a_1.jpg', 'a_2.jpg'], replyTo: 'x', body: '一行目\n---\n三行目' });
  const e = parseEntry(text);
  assert.equal(e.author, ME);
  assert.deepEqual(e.photos, ['a_1.jpg', 'a_2.jpg']);
  assert.equal(e.replyTo, 'x');
  assert.equal(e.body, '一行目\n---\n三行目');
  // 第2段で書き足す Issue も読める
  assert.equal(parseEntry('---\n投稿者: a\nIssue: 12\n---\n本文\n').issue, '12');
});

test('写真は長い辺を1600ピクセルに縮める大きさを出す', () => {
  assert.deepEqual(fitSize(4032, 3024, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitSize(3024, 4032, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitSize(800, 600, 1600), { width: 800, height: 600 });
  assert.equal(cfg.photo.maxLongSide, 1600);
});

// ---- 使える人 ----

test('使える人と使えない人を見分ける。空のアカウント名は誰とも一致しない', async () => {
  const { me, her, stranger } = setup();
  assert.deepEqual(await checkAccount(me, cfg.users), { allowed: true, login: ME, color: '#dcf3dc' });
  assert.equal((await checkAccount(her, cfg.users)).allowed, true);
  assert.deepEqual(await checkAccount(stranger, cfg.users), { allowed: false, login: 'stranger' });
  assert.equal(findUser(CONFIG.users, ''), null);
  assert.equal(findUser(CONFIG.users, 'CORGI-DOG-DOG').login, ME);
});

test('トークンが切れたら（401）AuthError を投げる', async () => {
  const { fake, me } = setup();
  await checkAccount(me, cfg.users);
  fake.api.expire('tokA');
  await assert.rejects(checkAccount(me, cfg.users), AuthError);
  await assert.rejects(listFiles(me, cfg.repo), AuthError);
  await assert.rejects(publish(me, cfg, { login: ME, body: 'x', now: tick() }), AuthError);
});

// ---- 投稿 ----

test('記事と写真4枚を1つのコミットで置く', async () => {
  const { fake, me } = setup();
  const before = fake.api.commitCount();
  const now = new Date(Date.UTC(2026, 11, 24, 6, 30, 0));
  const res = await publish(me, cfg, { login: ME, body: '今日はケーキ', photos: [jpeg(1), jpeg(2), jpeg(3), jpeg(4)], now });
  assert.equal(fake.api.commitCount(), before + 1);
  const paths = [...fake.api.files().keys()].filter((p) => p.startsWith('記事/'));
  assert.deepEqual(paths.sort(), [
    '記事/2026-12/2026-12-24_153000_corgi-dog-dog.md',
    '記事/2026-12/2026-12-24_153000_corgi-dog-dog_1.jpg',
    '記事/2026-12/2026-12-24_153000_corgi-dog-dog_2.jpg',
    '記事/2026-12/2026-12-24_153000_corgi-dog-dog_3.jpg',
    '記事/2026-12/2026-12-24_153000_corgi-dog-dog_4.jpg',
  ]);
  assert.deepEqual([...fake.api.fileBytes('記事/2026-12/2026-12-24_153000_corgi-dog-dog_2.jpg')], [...jpeg(2)]);
  const e = parseEntry(fake.api.fileText(res.path));
  assert.equal(e.author, ME);
  assert.equal(e.time, '2026-12-24T15:30:00+09:00');
  assert.equal(e.body, '今日はケーキ');
  assert.equal(e.photos.length, 4);
  assert.equal(e.replyTo, null);
  assert.ok(fake.api.files().has('README.md'), '他のファイルは残る');
  // Git Data API の順に呼んでいる
  const writes = fake.api.log.filter((l) => !l.startsWith('GET'));
  assert.deepEqual(writes.map((l) => l.split(' ')[0] + ' ' + l.split('/git/')[1].split('/')[0]), [
    'POST blobs', 'POST blobs', 'POST blobs', 'POST blobs', 'POST blobs', 'POST trees', 'POST commits', 'PATCH refs',
  ]);
});

test('写真5枚と、空の投稿は送らない', async () => {
  const { fake, me } = setup();
  const before = fake.api.commitCount();
  await assert.rejects(publish(me, cfg, { login: ME, body: 'x', photos: [1, 2, 3, 4, 5].map(jpeg), now: tick() }), /4枚まで/);
  await assert.rejects(publish(me, cfg, { login: ME, body: '  ', now: tick() }), /本文か写真/);
  assert.equal(fake.api.commitCount(), before);
});

test('ref の更新が競合したら、最新の上に作り直して相手の書き込みを消さない', async () => {
  const { fake, me } = setup();
  fake.api.hooks.beforePatch = (api) => api.pushOther('記事/2026-12/2026-12-24_120000_kanojo-test.md', '---\n投稿者: kanojo-test\n---\n先に書いた\n');
  const res = await publish(me, cfg, { login: ME, body: 'あとから', now: tick() });
  assert.equal(res.attempts, 2);
  assert.ok(fake.api.files().has('記事/2026-12/2026-12-24_120000_kanojo-test.md'));
  assert.ok(fake.api.files().has(res.path));
});

// ---- 返信とタイムライン ----

test('返信・返信への返信・返信の写真。返信が付いた記事が上に上がり、字下げは1段まで', async () => {
  const { me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '記事A', now: tick() });
  const b = await publish(her, cfg, { login: HER, body: '記事B', now: tick() });
  let { threads } = await load(me);
  assert.deepEqual(threads.map((t) => t.rootId), [b.id, a.id], 'はじめは新しい順');

  const r1 = await publish(her, cfg, { login: HER, body: 'Aへの返信', photos: [jpeg(9), jpeg(8)], replyTo: { id: a.id, rootId: a.id }, now: tick() });
  assert.match(r1.path, /_返信_/);
  const r2 = await publish(me, cfg, { login: ME, body: '返信への返信', replyTo: { id: r1.id, rootId: a.id }, now: tick() });

  const loaded = await load(me);
  threads = loaded.threads;
  assert.deepEqual(threads.map((t) => t.rootId), [a.id, b.id], '返信が付いたAが上に上がる');

  const rows = threadRows(threads[0], loaded.entries);
  assert.deepEqual(rows.map((r) => [r.kind, r.depth, r.file?.id]), [
    ['entry', 0, a.id],
    ['entry', 1, r1.id],
    ['entry', 1, r2.id],
  ]);
  assert.equal(rows[1].parentAuthor, null, '記事への返信には「〜への返信」を出さない');
  assert.equal(rows[2].parentAuthor, HER, '返信への返信は誰への返信かを出す');
  assert.equal(rows[2].entry.replyTo, r1.id);
  assert.deepEqual(rows[1].entry.photos, [`${r1.id}_1.jpg`, `${r1.id}_2.jpg`]);
  const photoFiles = loaded.files.filter((f) => f.kind === 'photo');
  assert.equal(photoFiles.length, 2);
  assert.ok(photoFiles.every((f) => f.id === r1.id));
});

test('一覧は30件ずつ読む', async () => {
  const files = [];
  for (let i = 0; i < 35; i++) {
    const id = `2026-12-${String(1 + Math.floor(i / 10)).padStart(2, '0')}_${String(100000 + i).slice(0)}_${ME}`;
    files.push(classifyPath(`記事/2026-12/${id}.md`, '記事'));
  }
  const threads = buildThreads(files);
  assert.equal(page(threads, 0, cfg.pageSize).length, 30);
  assert.equal(page(threads, 30, cfg.pageSize).length, 5);
  assert.equal(threads[0].rootId, files[34].id, '一番新しいものが先頭');
});

test('一覧は Git Trees API の recursive で読む', async () => {
  const { fake, me } = setup();
  await publish(me, cfg, { login: ME, body: 'x', now: tick() });
  fake.api.log.length = 0;
  await listFiles(me, cfg.repo);
  assert.equal(fake.api.log.length, 2);
  assert.match(fake.api.log[1], /\/git\/trees\/[0-9a-f]+\?recursive=1$/);
});

test('記事/ がまだなければ空のタイムライン', async () => {
  const { me } = setup();
  const { files } = await listFiles(me, cfg.repo);
  assert.deepEqual(files, []);
});

// ---- 消す ----

test('自分の記事を消すと、写真も同じコミットで消える。相手のものは消せない', async () => {
  const { fake, me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '消す記事', photos: [jpeg(1), jpeg(2)], now: tick() });
  const keep = await publish(her, cfg, { login: HER, body: '残る記事', photos: [jpeg(3)], now: tick() });
  let { files, entries } = await load(me);
  const target = files.find((f) => f.id === a.id && f.kind === 'post');
  const before = fake.api.commitCount();
  const res = await remove(me, cfg, { login: ME, target, files, entry: entries.get(target.path) });
  assert.equal(fake.api.commitCount(), before + 1);
  assert.equal(res.deleted.length, 3);
  const left = [...fake.api.files().keys()].filter((p) => p.startsWith('記事/'));
  assert.deepEqual(left.sort(), [keep.path, keep.path.replace('.md', '_1.jpg')].sort());

  ({ files } = await load(me));
  const hers = files.find((f) => f.id === keep.id && f.kind === 'post');
  await assert.rejects(remove(me, cfg, { login: ME, target: hers, files }), /相手/);
  const photo = files.find((f) => f.kind === 'photo');
  await assert.rejects(remove(her, cfg, { login: HER, target: photo, files }), /記事と返信だけ/);
  assert.ok(fake.api.files().has(keep.path));
});

test('返信が付いた記事を消すと、返信は残り、元の場所に「元の記事は消されました」が出る', async () => {
  const { me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '元の記事', photos: [jpeg(1)], now: tick() });
  const r = await publish(her, cfg, { login: HER, body: '返信', replyTo: { id: a.id, rootId: a.id }, now: tick() });
  let { files, entries } = await load(me);
  const target = files.find((f) => f.id === a.id && f.kind === 'post');
  await remove(me, cfg, { login: ME, target, files, entry: entries.get(target.path) });

  const loaded = await load(me);
  assert.equal(loaded.files.filter((f) => f.kind === 'photo').length, 0);
  assert.equal(loaded.threads.length, 1);
  const rows = threadRows(loaded.threads[0], loaded.entries);
  assert.deepEqual(rows.map((x) => [x.kind, x.depth, x.id || x.file.id]), [
    ['deleted', 0, a.id],
    ['entry', 1, r.id],
  ]);
});

test('返信が付いた返信を消すと、その時刻の場所に「消されました」が出る。返信のない記事は跡を残さず消える', async () => {
  const { me, her } = setup();
  const a = await publish(her, cfg, { login: HER, body: '記事', now: tick() });
  const r1 = await publish(me, cfg, { login: ME, body: '消す返信', photos: [jpeg(5)], replyTo: { id: a.id, rootId: a.id }, now: tick() });
  const r2 = await publish(her, cfg, { login: HER, body: '返信への返信', replyTo: { id: r1.id, rootId: a.id }, now: tick() });
  const lone = await publish(me, cfg, { login: ME, body: '返信のない記事', now: tick() });

  let { files, entries } = await load(me);
  const t1 = files.find((f) => f.id === r1.id && f.kind === 'reply');
  await remove(me, cfg, { login: ME, target: t1, files, entry: entries.get(t1.path) });
  ({ files, entries } = await load(me));
  const t2 = files.find((f) => f.id === lone.id && f.kind === 'post');
  await remove(me, cfg, { login: ME, target: t2, files, entry: entries.get(t2.path) });

  const loaded = await load(me);
  assert.equal(loaded.files.filter((f) => f.kind === 'photo').length, 0);
  assert.deepEqual(loaded.threads.map((t) => t.rootId), [a.id]);
  const rows = threadRows(loaded.threads[0], loaded.entries);
  assert.deepEqual(rows.map((x) => [x.kind, x.depth, x.id || x.file.id]), [
    ['entry', 0, a.id],
    ['deleted', 1, r1.id],
    ['entry', 1, r2.id],
  ]);
});

// ---- 写真の取得 ----

test('写真はトークン付きで取り、sha をキーにとっておく', async () => {
  const { fake, me } = setup();
  const a = await publish(me, cfg, { login: ME, body: 'x', photos: [jpeg(7)], now: tick() });
  const { files } = await listFiles(me, cfg.repo);
  const photo = files.find((f) => f.kind === 'photo' && f.id === a.id);
  const cache = memoryCache();
  const store = createBlobStore(me, cache);
  fake.api.log.length = 0;
  const b1 = await store.bytes(photo.sha);
  const b2 = await store.bytes(photo.sha);
  assert.deepEqual([...new Uint8Array(b1)], [...jpeg(7)]);
  assert.deepEqual([...new Uint8Array(b2)], [...jpeg(7)]);
  assert.equal(fake.api.log.length, 1, '2回目は端末の中から出す');
  assert.match(fake.api.log[0], new RegExp(`/git/blobs/${photo.sha}$`));
});

test('返信のボタンは、スレッドで一番新しい記事か返信の1件にだけ付く', async () => {
  const { me, her } = setup();
  const a = await publish(me, cfg, { login: ME, body: '返信のない記事', now: tick() });
  const b = await publish(her, cfg, { login: HER, body: '返信のある記事', now: tick() });
  const r1 = await publish(me, cfg, { login: ME, body: '返信1', replyTo: { id: b.id, rootId: b.id }, now: tick() });
  const r2 = await publish(her, cfg, { login: HER, body: '返信2', replyTo: { id: r1.id, rootId: b.id }, now: tick() });
  const { threads, entries } = await load(me);
  const byRoot = Object.fromEntries(threads.map((t) => [t.rootId, threadRows(t, entries)]));
  const ra = byRoot[a.id];
  assert.equal(ra[replyRowIndex(ra)].file.id, a.id, '返信がなければ記事に付く');
  const rb = byRoot[b.id];
  assert.equal(rb[replyRowIndex(rb)].file.id, r2.id, '一番新しい返信に付く');
  // 消された場所が一番後ろにあっても、そこには付けない
  const rows = [{ kind: 'entry', file: { id: 'x' } }, { kind: 'deleted', id: 'y' }];
  assert.equal(replyRowIndex(rows), 0);
});

test('アイコンを置くと記事/アイコン/<アカウント名>.jpg が1コミットで置き換わり、タイムラインの並びには入らない', async () => {
  const { fake, me, her } = setup();
  await publish(me, cfg, { login: ME, body: '記事', now: tick() });
  const before = fake.api.commitCount();
  await setIcon(me, cfg, { login: ME, jpeg: jpeg(1) });
  await setIcon(me, cfg, { login: ME, jpeg: jpeg(2) });
  await setIcon(her, cfg, { login: HER, jpeg: jpeg(3) });
  assert.equal(fake.api.commitCount(), before + 3);
  assert.deepEqual([...fake.api.fileBytes('記事/アイコン/corgi-dog-dog.jpg')], [...jpeg(2)]);
  const { files, threads } = await load(me);
  assert.equal(files.filter((f) => f.kind === 'icon').length, 2);
  assert.equal(threads.length, 1);
});
