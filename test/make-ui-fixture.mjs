// 画面の見た目を手元で確かめるための材料を作る。
// node test/make-ui-fixture.mjs 写真1.jpg 写真2.jpg
// テスト用の GitHub のまねに記事・返信・写真を置き、GET の答えを test/ui-fixture.json に書き出す。
// test/ui.html はこの答えだけを返す fetch に差し替えて app.js を動かす。api.github.com には出ていかない。
import { readFileSync, writeFileSync } from 'node:fs';
import { CONFIG } from '../config.js';
import { createGitHub } from '../src/github.js';
import { draftFor } from '../src/issues.js';
import { listOpenIssues } from '../src/issuelist.js';
import { createIssueFrom, listFiles, publish, react, remove } from '../src/repo.js';
import { createFakeGitHub } from './fake-github.mjs';

const ME = 'corgi-dog-dog';
const HER = 'kanojo-test';
const cfg = { ...CONFIG, users: [{ ...CONFIG.users[0], login: ME }, { ...CONFIG.users[1], login: HER }] };
const photos = process.argv.slice(2).map((p) => new Uint8Array(readFileSync(p)));

const fake = createFakeGitHub({ tokens: { preview: ME, her: HER } });
const me = createGitHub({ token: 'preview', owner: cfg.repo.owner, repo: cfg.repo.name, fetch: fake.fetch });
const her = createGitHub({ token: 'her', owner: cfg.repo.owner, repo: cfg.repo.name, fetch: fake.fetch });

let t = Date.UTC(2026, 11, 20, 1, 0, 0);
const at = (min) => new Date((t += min * 60000));

const a = await publish(me, cfg, { login: ME, body: '朝ごはんを作った。\n2行目です。', photos: photos.slice(0, 1), now: at(0) });
const b = await publish(her, cfg, { login: HER, body: '写真2枚', photos: photos.slice(0, 2), now: at(60) });
const r1 = await publish(her, cfg, { login: HER, body: 'おいしそう', replyTo: { id: a.id, rootId: a.id }, now: at(60) });
await publish(me, cfg, { login: ME, body: 'ありがとう（返信への返信）', replyTo: { id: r1.id, rootId: a.id }, now: at(5) });
const c = await publish(me, cfg, { login: ME, body: '消される記事', now: at(10) });
await publish(her, cfg, { login: HER, body: '消された記事への返信', replyTo: { id: c.id, rootId: c.id }, now: at(10) });
const { files } = await listFiles(me, cfg.repo);
await remove(me, cfg, { login: ME, target: files.find((f) => f.id === c.id && f.kind === 'post'), files });
{
  const t0 = (await listFiles(me, cfg.repo)).files.find((f) => f.id === a.id && f.kind === 'post');
  await createIssueFrom(me, cfg, { target: t0, draft: { ...draftFor('マスト', t0, { body: '朝ごはん' }), title: '朝ごはんの材料を買う', summary: '卵がない' } });
  await createIssueFrom(her, cfg, { target: t0, draft: { ...draftFor('インシデント', t0, { body: '朝ごはん' }), title: '卵を落とした', summary: '台所で1個', severity: '低' } });
}
for (let i = 0; i < 40; i++) await publish(i % 2 ? her : me, cfg, { login: i % 2 ? HER : ME, body: `古い記事 ${i}`, now: new Date(Date.UTC(2026, 10, 1 + (i % 28), i % 24, 0, 0)) });

// GET の答えを集める
// リアクション：記事に2人、返信に1人
{
  const fs = (await listFiles(me, cfg.repo)).files;
  await react(her, cfg, { login: HER, entryId: a.id, emoji: '❤️', files: fs });
  await react(me, cfg, { login: ME, entryId: a.id, emoji: '❤️', files: (await listFiles(me, cfg.repo)).files });
  await react(me, cfg, { login: ME, entryId: r1.id, emoji: '🎊', files: (await listFiles(me, cfg.repo)).files });
}
const out = {};
const record = async (path, accept) => {
  const res = await fake.fetch(`https://api.github.com${path}`, { headers: { Authorization: 'Bearer preview', Accept: accept } });
  const buf = Buffer.from(await res.arrayBuffer());
  out[`${accept === 'application/vnd.github.raw+json' ? 'RAW ' : ''}${path}`] = { status: res.status, body: buf.toString('base64') };
};
const base = `/repos/${cfg.repo.owner}/${cfg.repo.name}/git`;
await record('/user');
await record(`${base}/trees/main`);
const root = JSON.parse(Buffer.from(out[`${base}/trees/main`].body, 'base64'));
const dir = root.tree.find((e) => e.path === cfg.repo.dir);
await record(`${base}/trees/${dir.sha}?recursive=1`);
for (const f of (await listFiles(me, cfg.repo)).files) await record(`${base}/blobs/${f.sha}`, 'application/vnd.github.raw+json');
// issue・インシデントのタブ：開いている Issue を足し、アプリと同じ URL で読んだ答えをとっておく
fake.api.addIssue({ title: '換気扇の掃除', labels: ['定期'], user: HER, created_at: new Date(Date.UTC(2026, 11, 18)).toISOString(), body: '## やること\nフィルターを洗う\n\n## 前回やった日\n11月\n' });
fake.api.addIssue({ title: '棚のぐらつきを直す', labels: ['ベター'], created_at: new Date(Date.UTC(2026, 11, 19, 12)).toISOString(), body: '## 概要\n本棚が揺れる\n\n## やらないと起きること\n倒れる\n\n## 期限\n年内\n' });
fake.api.addIssue({ title: '閉じたIssue（出ないはず）', labels: ['マスト'], state: 'closed', created_at: new Date(Date.UTC(2026, 11, 21)).toISOString() });
const recordingFetch = async (url, init) => {
  const res = await fake.fetch(url, init);
  const u = new URL(url);
  const buf = Buffer.from(await res.clone().arrayBuffer());
  out[`${decodeURIComponent(u.pathname)}${u.search}`] = { status: res.status, body: buf.toString('base64') };
  return res;
};
const rec = createGitHub({ token: 'preview', owner: cfg.repo.owner, repo: cfg.repo.name, fetch: recordingFetch });
await listOpenIssues(rec, 'issue');
await listOpenIssues(rec, 'incident');
writeFileSync(new URL('./ui-fixture.json', import.meta.url), JSON.stringify({ users: cfg.users, responses: out }));
console.log(`test/ui-fixture.json: ${Object.keys(out).length} 件`);
