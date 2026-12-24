// home-sweet-home の 記事/ を読み書きする。
// 書き込みは Git Data API（blob → tree → commit → ref の更新）で、1回の操作を1つのコミットにまとめる。

import { ConflictError } from './github.js';
import { bytesToBase64, textToBase64 } from './github.js';
import {
  classifyPath,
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
// changes: [{ path, base64 }]（足す）または [{ path, delete: true }]（消す）
// ref の更新が競合したら、最新のコミットの上に作り直してやり直す。
export async function commitChanges(gh, { branch }, changes, message, { maxRetry = MAX_RETRY } = {}) {
  // blob は中身だけで決まるので、やり直しのたびに作り直さなくてよい
  const entries = [];
  for (const c of changes) {
    if (c.delete) {
      entries.push({ path: c.path, mode: '100644', type: 'blob', sha: null });
    } else {
      const blob = await gh.createBlob(c.base64);
      entries.push({ path: c.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
  }
  let lastErr;
  for (let attempt = 0; attempt < maxRetry; attempt++) {
    const ref = await gh.getRef(branch);
    const parentSha = ref.object.sha;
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
  if (photos.length > max) throw new Error(`写真は${max}枚までです`);
  const text = (body ?? '').trim();
  if (!text && photos.length === 0) throw new Error('本文か写真を入れてください');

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
  if (!target || (target.kind !== 'post' && target.kind !== 'reply')) throw new Error('消せるのは記事と返信だけです');
  if (target.author.toLowerCase() !== String(login).toLowerCase()) throw new Error('相手の記事と返信は消せません');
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
  const changes = [...paths].map((path) => ({ path, delete: true }));
  const kind = target.kind === 'reply' ? '返信' : '記事';
  const res = await commitChanges(gh, cfg.repo, changes, `${kind}を消す：${target.id}`);
  return { ...res, deleted: [...paths] };
}
