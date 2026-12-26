// 記事と返信へのリアクション（絵文字）。ブラウザにもNodeにも依存しない。
// 置き場所：記事/リアクション/<記事か返信のID>/<アカウント名>_<絵文字の符号>.json
//   1人1記事1ファイル。2人が同時に付けても、自分のフォルダの中の自分のファイルしか触らないので上書きし合わない。
//   絵文字はファイル名に符号で入れるので、Git Trees の一覧だけで、中身を読まずに並べられる。
// 1人が1つの記事に付けられるのは1つ（iMessage の Tapback と LINE と同じ）。別の絵文字を選ぶと付け替わる。

export const REACTION_FOLDER = 'リアクション';
export const QUICK = ['👍', '❤️', '😮', '🎊'];

// 絵文字を、ファイル名に使える符号にする。❤️ は 2764-fe0f
export function emojiCode(emoji) {
  return [...emoji].map((c) => c.codePointAt(0).toString(16)).join('-');
}

export function emojiFromCode(code) {
  if (!/^[0-9a-f]+(-[0-9a-f]+)*$/.test(code)) return null;
  try {
    return String.fromCodePoint(...code.split('-').map((h) => parseInt(h, 16)));
  } catch {
    return null;
  }
}

export function reactionPath(dir, entryId, login, emoji) {
  return `${dir}/${REACTION_FOLDER}/${entryId}/${login}_${emojiCode(emoji)}.json`;
}

// 文字列の頭の1文字が絵文字なら、その絵文字を返す。絵文字でなければ null
export function firstEmoji(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  let first;
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    first = new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next().value?.segment;
  } else {
    first = [...s][0];
  }
  if (!first) return null;
  // 絵文字の絵の文字・国旗（地域の文字2つ）・キーキャップ（1️⃣ など）だけを受け付ける
  if (/\p{Extended_Pictographic}/u.test(first)) return first;
  if (/^\p{Regional_Indicator}{2}$/u.test(first)) return first;
  if (/^[0-9#*]️?⃣$/u.test(first)) return first;
  return null;
}

// 記事か返信ごとに、付いているリアクションを並べる：Map<ID, [{ emoji, authors: [..], paths }]>
export function reactionsByEntry(files) {
  const out = new Map();
  for (const f of files) {
    if (f.kind !== 'reaction') continue;
    if (!out.has(f.entryId)) out.set(f.entryId, new Map());
    const byEmoji = out.get(f.entryId);
    if (!byEmoji.has(f.emoji)) byEmoji.set(f.emoji, { emoji: f.emoji, authors: [] });
    byEmoji.get(f.emoji).authors.push(f.author);
  }
  const result = new Map();
  for (const [id, m] of out) {
    // 早く付いた順ではなく、すぐ選べる並びの順、そのあとほかの絵文字
    const list = [...m.values()].sort((a, b) => order(a.emoji) - order(b.emoji));
    result.set(id, list);
  }
  return result;
}

function order(e) {
  const i = QUICK.indexOf(e);
  return i < 0 ? QUICK.length : i;
}

// 自分のリアクションを付ける・付け替える・外すときの、ファイルの足し引き。
// emoji と同じものが付いていれば外す。違うものが付いていれば付け替える
export function reactionChanges(files, { dir, entryId, login, emoji }) {
  const mine = files.filter((f) => f.kind === 'reaction' && f.entryId === entryId && f.author.toLowerCase() === login.toLowerCase());
  const same = mine.some((f) => f.emoji === emoji);
  const changes = mine.map((f) => ({ path: f.path, delete: true }));
  if (!same) changes.push({ path: reactionPath(dir, entryId, login, emoji), add: true });
  return { changes, removing: same };
}
