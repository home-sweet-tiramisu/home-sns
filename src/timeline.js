// タイムラインの並びを決める。ブラウザにもNodeにも依存しない。

import { parseId } from './names.js';

function keyOf(id) {
  const p = parseId(id);
  return p ? `${p.sortKey}_${p.author}` : id;
}

// ファイルの一覧から、記事ごとのまとまり（スレッド）を作り、
// 投稿か最後の返信の新しい順に並べる。
// 元の記事が消されていても、返信が残っていればスレッドとして残す。
export function buildThreads(files) {
  const byRoot = new Map();
  const get = (rootId) => {
    if (!byRoot.has(rootId)) byRoot.set(rootId, { rootId, root: null, replies: [] });
    return byRoot.get(rootId);
  };
  for (const f of files) {
    if (f.kind === 'post') get(f.id).root = f;
    else if (f.kind === 'reply') get(f.rootId).replies.push(f);
  }
  const threads = [];
  for (const t of byRoot.values()) {
    t.replies.sort((a, b) => (keyOf(a.id) < keyOf(b.id) ? -1 : keyOf(a.id) > keyOf(b.id) ? 1 : 0));
    const keys = t.replies.map((r) => keyOf(r.id));
    if (t.root) keys.push(keyOf(t.root.id));
    else keys.push(keyOf(t.rootId));
    t.latestKey = keys.reduce((a, b) => (a > b ? a : b));
    threads.push(t);
  }
  threads.sort((a, b) => (a.latestKey < b.latestKey ? 1 : a.latestKey > b.latestKey ? -1 : 0));
  return threads;
}

// 先頭から offset 件目より後ろを size 件だけ返す
export function page(threads, offset, size) {
  return threads.slice(offset, offset + size);
}

// 1つのスレッドを画面に出す行の並びにする。
// entries は path → 中身（parseEntry の結果）の Map。
// 返り値の各行：
//   { kind: 'entry', file, entry, depth, parentAuthor }   記事（depth 0）か返信（depth 1）
//   { kind: 'deleted', id, depth }                         消された記事・返信の場所
// 返信は返信への返信も含めて、すべて depth 1 にし、時刻の古い順に並べる。
export function threadRows(thread, entries) {
  const rows = [];
  if (thread.root) {
    rows.push({ kind: 'entry', file: thread.root, entry: entries.get(thread.root.path) || null, depth: 0, parentAuthor: null });
  } else {
    rows.push({ kind: 'deleted', id: thread.rootId, depth: 0 });
  }
  const present = new Set(thread.replies.map((r) => r.id));
  present.add(thread.rootId);
  const authorOf = new Map(thread.replies.map((r) => [r.id, r.author]));

  // 返信先が消された返信を探し、その時刻の場所に「消されました」を差し込む
  const missingParents = new Set();
  for (const r of thread.replies) {
    const e = entries.get(r.path);
    const to = e && e.replyTo;
    if (to && !present.has(to) && parseId(to)) missingParents.add(to);
  }
  const items = [
    ...thread.replies.map((r) => ({ key: keyOf(r.id), row: r })),
    ...[...missingParents].map((id) => ({ key: keyOf(id), missing: id })),
  ].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const it of items) {
    if (it.missing) {
      rows.push({ kind: 'deleted', id: it.missing, depth: 1 });
      continue;
    }
    const r = it.row;
    const e = entries.get(r.path) || null;
    const to = e && e.replyTo;
    // 元の記事への返信なら親の表示は要らない。返信への返信なら、誰への返信かを出す
    let parentAuthor = null;
    if (to && to !== thread.rootId) parentAuthor = authorOf.get(to) || parseId(to)?.author || null;
    rows.push({ kind: 'entry', file: r, entry: e, depth: 1, parentAuthor, replyTo: to || thread.rootId });
  }
  return rows;
}

// そのスレッドで中身を読む必要があるファイル（記事と返信）
export function threadTextFiles(thread) {
  return [...(thread.root ? [thread.root] : []), ...thread.replies];
}

// 返信のボタンを付ける行：スレッドで一番新しい記事か返信。消された場所には付けない
export function replyRowIndex(rows) {
  return rows.findLastIndex((r) => r.kind === 'entry');
}
