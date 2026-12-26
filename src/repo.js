// home-sweet-home の 記事/ を読み書きする。
// 書き込みは Git Data API（blob → tree → commit → ref の更新）で、1回の操作を1つのコミットにまとめる。

import { ApiError, ConflictError, base64ToText, bytesToBase64, textToBase64 } from './github.js';
import { appendIssueToText, buildIssueBody, labelFor } from './issues.js';
import { reactionChanges } from './reactions.js';
import {
  classifyPath,
  iconPath,
  isoTime,
  makeId,
  monthOfId,
  photoFileName,
  postFileName,
  replyFileName,
  serializeEntry,
} from './names.js';

const MAX_RETRY = 5;

// 記事/ の下のファイルを一覧にする。Git Trees API の recursive で読む。
// 戻り値の files は classifyPath の結果に sha を足したもの。
export async function listFiles(gh, { branch, dir }) {
  const root = await gh.getTree(branch, false);
  const entry = root.tree.find((e) => e.path === dir && e.type === 'tree');
  if (!entry) return { files: [], headTree: root.sha };
  const sub = await gh.getTree(entry.sha, true);
  let items = sub.tree;
  if (sub.truncated) {
    // 件数が多すぎて切れたときは、月のフォルダごとに読み直す
    items = [];
    const months = await gh.getTree(entry.sha, false);
    for (const m of months.tree) {
      if (m.type !== 'tree') continue;
      const t = await gh.getTree(m.sha, true);
      for (const e of t.tree) items.push({ ...e, path: `${m.path}/${e.path}` });
    }
  }
  const files = [];
  for (const e of items) {
    if (e.type !== 'blob') continue;
    const c = classifyPath(`${dir}/${e.path}`, dir);
    if (c) files.push({ ...c, sha: e.sha });
  }
  return { files, headTree: root.sha };
}

// ファイルの追加・削除を1つのコミットにする。
// changes: [{ path, base64 }]（足す）または [{ path, delete: true }]（消す）。
// changes の代わりに、親のコミットの sha を受け取って changes を返す関数も渡せる。
// 書き足しのように、最新の中身から作り直す必要があるときに使う。
// ref の更新が競合したら、最新のコミットの上に作り直してやり直す。
export async function commitChanges(gh, { branch }, changes, message, { maxRetry = MAX_RETRY } = {}) {
  // blob は中身だけで決まるので、同じ中身なら作り直さない
  const blobOf = new Map();
  async function toEntries(list) {
    const entries = [];
    for (const c of list) {
      if (c.delete) {
        entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
        continue;
      }
      if (!blobOf.has(c.base64)) blobOf.set(c.base64, (await gh.createBlob(c.base64)).sha);
      entries.push({ path: c.path, mode: '100644', type: 'blob', sha: blobOf.get(c.base64) });
    }
    return entries;
  }
  const fixed = typeof changes === 'function' ? null : await toEntries(changes);
  let lastErr;
  for (let attempt = 0; attempt < maxRetry; attempt++) {
    const ref = await gh.getRef(branch);
    const parentSha = ref.object.sha;
    const entries = fixed || (await toEntries(await changes(parentSha)));
    const parent = await gh.getCommit(parentSha);
    const tree = await gh.createTree(parent.tree.sha, entries);
    const commit = await gh.createCommit(message, tree.sha, [parentSha]);
    try {
      await gh.updateRef(branch, commit.sha);
      return { commitSha: commit.sha, attempts: attempt + 1 };
    } catch (e) {
      if (!(e instanceof ConflictError)) throw e;
      lastErr = e;
    }
  }
  throw lastErr || new ConflictError();
}

// 記事か返信を1つ送る。photos は JPEG のバイト列（Uint8Array か ArrayBuffer）の配列。
// replyTo は返信先のエントリ（{ id, rootId }）。記事なら null。
export async function publish(gh, cfg, { login, body, photos = [], replyTo = null, now = new Date() }) {
  const max = cfg.photo.maxCount;
  if (photos.length > max) throw new Error(`写真は${max}枚までです。`);
  const text = (body ?? '').trim();
  if (!text && photos.length === 0) throw new Error('本文か写真を入れてください。');

  const id = makeId(now, login, cfg.utcOffsetMinutes);
  const folder = `${cfg.repo.dir}/${monthOfId(id)}`;
  const photoNames = photos.map((_, i) => photoFileName(id, i + 1));
  const rootId = replyTo ? replyTo.rootId : null;
  const name = replyTo ? replyFileName(id, rootId) : postFileName(id);
  const content = serializeEntry({
    author: login,
    time: isoTime(now, cfg.utcOffsetMinutes),
    photos: photoNames,
    replyTo: replyTo ? replyTo.id : null,
    body: text,
  });
  const changes = [
    { path: `${folder}/${name}`, base64: textToBase64(content) },
    ...photos.map((p, i) => ({ path: `${folder}/${photoNames[i]}`, base64: bytesToBase64(p) })),
  ];
  const kind = replyTo ? '返信' : '記事';
  const res = await commitChanges(gh, cfg.repo, changes, `${kind}：${id}`);
  return { ...res, id, path: `${folder}/${name}` };
}

// 自分の記事か返信を消す。写真も同じコミットで消す。
// target は listFiles の files の1つ（kind が post か reply）。entry は中身を読んだもの（写真の一覧）。省略可。
export async function remove(gh, cfg, { login, target, files, entry = null }) {
  if (!target || (target.kind !== 'post' && target.kind !== 'reply')) throw new Error('消せるのは記事と返信だけです。');
  if (target.author.toLowerCase() !== String(login).toLowerCase()) throw new Error('相手の記事と返信は消せません。');
  const paths = new Set([target.path]);
  // 写真はファイル名の ID で探す。中身の写真の一覧も合わせる
  for (const f of files) {
    if (f.kind === 'photo' && f.id === target.id && f.folder === target.folder) paths.add(f.path);
  }
  if (entry && entry.photos) {
    for (const p of entry.photos) {
      const path = `${cfg.repo.dir}/${target.folder}/${p}`;
      if (files.some((f) => f.path === path)) paths.add(path);
    }
  }
  // その記事か返信に付いたリアクションも、同じコミットで消す
  for (const f of files) if (f.kind === 'reaction' && f.entryId === target.id) paths.add(f.path);
  const changes = [...paths].map((path) => ({ path, delete: true }));
  const kind = target.kind === 'reply' ? '返信' : '記事';
  const res = await commitChanges(gh, cfg.repo, changes, `${kind}を消す：${target.id}`);
  return { ...res, deleted: [...paths] };
}

// 記事か返信から Issue を立て、その番号を元のファイルの頭の Issue: に書き足す。
// 相手の記事・返信でもよい。書き足しは1つのコミットにする。
// target は listFiles の files の1つ。draft は issues.js の draftFor の形を直したもの。
export async function createIssueFrom(gh, cfg, { target, draft }) {
  if (!target || (target.kind !== 'post' && target.kind !== 'reply')) throw new Error('Issueを作成できるのは記事と返信だけです。');
  const title = (draft.title || '').trim();
  if (!title) throw new Error('タイトルを入れてください。');
  const issue = await gh.createIssue(title, buildIssueBody(draft), [labelFor(draft.kind)]);
  const number = issue.number;
  try {
    await commitChanges(
      gh,
      cfg.repo,
      async (parentSha) => {
        const cur = await gh.getContent(target.path, parentSha);
        return [{ path: target.path, base64: textToBase64(appendIssueToText(base64ToText(cur.content), number)) }];
      },
      `Issue #${number} を書き足す：${target.id}`,
    );
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) {
      const err = new Error(`Issue #${number}は作成しましたが、元の記事が消されていたため、番号を書き足せませんでした。`);
      err.issueNumber = number;
      throw err;
    }
    e.issueNumber = number; // 立てたあとに書き足しで失敗したことを画面に伝える
    throw e;
  }
  return { number, url: issue.html_url };
}

// 自分のアイコンを置く。記事/アイコン/<アカウント名>.jpg を1つのコミットで置き換える
export async function setIcon(gh, cfg, { login, jpeg }) {
  if (!login) throw new Error('アカウント名がありません。');
  const path = iconPath(cfg.repo.dir, login);
  return commitChanges(gh, cfg.repo, [{ path, base64: bytesToBase64(jpeg) }], `アイコン：${login}`);
}

// 自分のリアクションを付ける・付け替える・外す。1つのコミットにする。
// 中身は人が読むためのもので、アプリはファイル名だけを見る
export async function react(gh, cfg, { login, entryId, emoji, files, now = new Date() }) {
  if (!login) throw new Error('アカウント名がありません。');
  const { changes, removing } = reactionChanges(files, { dir: cfg.repo.dir, entryId, login, emoji });
  const body = JSON.stringify({ 投稿者: login, 絵文字: emoji, 日時: now.toISOString() }, null, 2) + '\n';
  const list = changes.map((c) => (c.delete ? c : { path: c.path, base64: textToBase64(body) }));
  const res = await commitChanges(gh, cfg.repo, list, `リアクション：${entryId}`);
  return { ...res, removing, changes: list.map((c) => ({ path: c.path, delete: !!c.delete })) };
}
