// ファイル名・日時・ファイルの中身（頭の部分）を扱う。ブラウザにもNodeにも依存しない。
//
// ファイル名の決まり（ID は YYYY-MM-DD_HHMMSS_アカウント名）
//   記事： 記事/YYYY-MM/<ID>.md
//   返信： 記事/YYYY-MM/<ID>_返信_<元の記事のID>.md
//   写真： 記事/YYYY-MM/<ID>_<1〜4>.jpg
// YYYY-MM はその記事・返信を書いた月。返信は元の記事と別の月のフォルダに入ることがある。
// GitHub のアカウント名には英数字とハイフンしか使えないので、区切りの _ と混ざらない。

import { REACTION_FOLDER, emojiFromCode } from './reactions.js';

const ID_RE = '(\\d{4}-\\d{2}-\\d{2})_(\\d{6})_([A-Za-z0-9-]+)';
const POST_RE = new RegExp(`^${ID_RE}\\.md$`);
const REPLY_RE = new RegExp(`^${ID_RE}_返信_${ID_RE}\\.md$`);
const PHOTO_RE = new RegExp(`^${ID_RE}_([1-9])\\.jpg$`);
const ID_ONLY_RE = new RegExp(`^${ID_RE}$`);

export const REPLY_MARK = '_返信_';

// 2人のアイコンを置くフォルダ。記事/アイコン/<アカウント名>.jpg
export const ICON_FOLDER = 'アイコン';

export function iconPath(dir, login) {
  return `${dir}/${ICON_FOLDER}/${login}.jpg`;
}

function pad(n, w = 2) {
  return String(n).padStart(w, '0');
}

// 時差を付けた「その土地の時刻」の部品を返す
function localParts(date, offsetMinutes) {
  const d = new Date(date.getTime() + offsetMinutes * 60000);
  return {
    y: d.getUTCFullYear(),
    mo: pad(d.getUTCMonth() + 1),
    d: pad(d.getUTCDate()),
    h: pad(d.getUTCHours()),
    mi: pad(d.getUTCMinutes()),
    s: pad(d.getUTCSeconds()),
  };
}

function offsetString(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const a = Math.abs(offsetMinutes);
  return `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

export function makeId(date, login, offsetMinutes) {
  const p = localParts(date, offsetMinutes);
  return `${p.y}-${p.mo}-${p.d}_${p.h}${p.mi}${p.s}_${login}`;
}

export function isoTime(date, offsetMinutes) {
  const p = localParts(date, offsetMinutes);
  return `${p.y}-${p.mo}-${p.d}T${p.h}:${p.mi}:${p.s}${offsetString(offsetMinutes)}`;
}

export function parseId(id) {
  const m = ID_ONLY_RE.exec(id);
  if (!m) return null;
  return { id, date: m[1], time: m[2], author: m[3], sortKey: `${m[1]}_${m[2]}` };
}

export function monthOfId(id) {
  return id.slice(0, 7);
}

// ID の時刻（その土地の時刻）を Date にする
export function dateOfId(id, offsetMinutes) {
  const p = parseId(id);
  if (!p) return null;
  const [y, mo, d] = p.date.split('-').map(Number);
  const [h, mi, s] = [p.time.slice(0, 2), p.time.slice(2, 4), p.time.slice(4, 6)].map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s) - offsetMinutes * 60000);
}

// ID から表示用の時刻「2026-12-24 15:30」を作る
export function displayTimeOfId(id) {
  const p = parseId(id);
  if (!p) return '';
  return `${p.date} ${p.time.slice(0, 2)}:${p.time.slice(2, 4)}`;
}

export function postFileName(id) {
  return `${id}.md`;
}

export function replyFileName(id, rootId) {
  return `${id}${REPLY_MARK}${rootId}.md`;
}

export function photoFileName(id, n) {
  return `${id}_${n}.jpg`;
}

// パスを見分ける。記事・返信・写真のどれでもなければ null
export function classifyPath(path, dir) {
  const prefix = `${dir}/`;
  if (!path.startsWith(prefix)) return null;
  const rest = path.slice(prefix.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return null;
  const folder = rest.slice(0, slash);
  const name = rest.slice(slash + 1);
  if (folder === REACTION_FOLDER) {
    // リアクション/<記事か返信のID>/<アカウント名>_<絵文字の符号>.json
    const m = new RegExp(`^${ID_RE}/([A-Za-z0-9-]+)_([0-9a-f]+(?:-[0-9a-f]+)*)\\.json$`).exec(name);
    if (!m) return null;
    const emoji = emojiFromCode(m[5]);
    if (!emoji) return null;
    return { kind: 'reaction', path, folder, name, entryId: `${m[1]}_${m[2]}_${m[3]}`, author: m[4], emoji };
  }
  if (name.includes('/')) return null;
  if (folder === ICON_FOLDER) {
    const m = /^([A-Za-z0-9-]+)\.jpg$/.exec(name);
    return m ? { kind: 'icon', path, folder, name, author: m[1] } : null;
  }
  if (!/^\d{4}-\d{2}$/.test(folder)) return null;
  let m;
  if ((m = REPLY_RE.exec(name))) {
    const id = `${m[1]}_${m[2]}_${m[3]}`;
    const rootId = `${m[4]}_${m[5]}_${m[6]}`;
    return { kind: 'reply', path, folder, name, id, rootId, author: m[3] };
  }
  if ((m = POST_RE.exec(name))) {
    const id = `${m[1]}_${m[2]}_${m[3]}`;
    return { kind: 'post', path, folder, name, id, rootId: id, author: m[3] };
  }
  if ((m = PHOTO_RE.exec(name))) {
    const id = `${m[1]}_${m[2]}_${m[3]}`;
    return { kind: 'photo', path, folder, name, id, index: Number(m[4]), author: m[3] };
  }
  return null;
}

// ---- ファイルの中身 ----

export function serializeEntry({ author, time, photos = [], replyTo = null, body }) {
  const lines = ['---', `投稿者: ${author}`, `日時: ${time}`];
  if (photos.length) {
    lines.push('写真:');
    for (const p of photos) lines.push(`  - ${p}`);
  }
  if (replyTo) lines.push(`返信先: ${replyTo}`);
  lines.push('---');
  const text = (body ?? '').replace(/\r\n?/g, '\n');
  return `${lines.join('\n')}\n${text}${text.endsWith('\n') || text === '' ? '' : '\n'}`;
}

export function parseEntry(text) {
  const src = text.replace(/\r\n?/g, '\n');
  const out = { author: null, time: null, photos: [], replyTo: null, issue: null, body: src };
  if (!src.startsWith('---\n')) return out;
  const end = src.indexOf('\n---\n', 3);
  const endAtEof = end < 0 && src.endsWith('\n---');
  if (end < 0 && !endAtEof) return out;
  const headEnd = end < 0 ? src.length - 4 : end;
  const head = src.slice(4, headEnd);
  out.body = end < 0 ? '' : src.slice(end + 5).replace(/\n$/, '');
  let listKey = null;
  for (const line of head.split('\n')) {
    const item = /^\s+-\s*(.*)$/.exec(line);
    if (item && listKey === '写真') {
      if (item[1].trim()) out.photos.push(item[1].trim());
      continue;
    }
    const kv = /^([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].trim();
    const value = kv[2].trim();
    listKey = value === '' ? key : null;
    if (key === '投稿者') out.author = value;
    else if (key === '日時') out.time = value;
    else if (key === '返信先') out.replyTo = value || null;
    else if (key === 'Issue') out.issue = value || null;
  }
  return out;
}
