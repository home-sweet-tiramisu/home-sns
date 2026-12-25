// 記事・返信から立てる Issue の下書きと、元のファイルへの番号の書き足し。ブラウザにもNodeにも依存しない。
// 本文の見出しは home-sweet-home の .github/ISSUE_TEMPLATE/ のひな形に合わせる。

import { displayTimeOfId } from './names.js';

// 選べる種類。ラベルは種類と同じ名前。定期はここからは立てない
export const ISSUE_KINDS = ['マスト', 'ベター', 'ナイス'];
export const INCIDENT = 'インシデント';
export const SEVERITIES = ['高', '中', '低', '0'];
const SEVERITY_PLACEHOLDER = '高・中・低・0のいずれか';

// タイトルの初めの値：本文の最初の行の頭 maxLen 文字
export function defaultTitle(body, maxLen = 30) {
  const first = (body || '').split('\n').map((l) => l.trim()).find((l) => l) || '';
  const chars = [...first];
  return chars.length > maxLen ? `${chars.slice(0, maxLen).join('')}…` : first;
}

// 下書きの初めの値
// タイトルと概要は空で始める（ユーザーの指示、2026-12-26）。記事とのつながりは、Issue の番号を元の記事に書き足して残す。
// インシデントの「元の記事の日時」だけは入れておく。経験・事件の日付に使うため
export function draftFor(kind, file, entry) {
  const d = { kind, title: '', summary: '' };
  if (kind === INCIDENT) return { ...d, originalTime: displayTimeOfId(file.id), severity: '', comment: '' };
  return { ...d, consequence: '', deadline: '' };
}

const section = (h, text) => `## ${h}\n${(text || '').trim()}\n`;

// ひな形と同じ見出しの本文を作る
export function buildIssueBody(d) {
  if (d.kind === INCIDENT) {
    const sev = SEVERITIES.includes(d.severity) ? d.severity : SEVERITY_PLACEHOLDER;
    return [section('概要', d.summary), section('元の記事の日時', d.originalTime), section('重要度', sev), section('コメント', d.comment)].join('\n');
  }
  if (!ISSUE_KINDS.includes(d.kind)) throw new Error(`種類が正しくありません。（${d.kind}）`);
  return [section('概要', d.summary), section('やらないと起きること', d.consequence), section('期限', d.deadline)].join('\n');
}

export function labelFor(kind) {
  if (kind === INCIDENT || ISSUE_KINDS.includes(kind)) return kind;
  throw new Error(`種類が正しくありません。（${kind}）`);
}

// 「Issue: 12, 15」を [12, 15] にする
export function parseIssueNumbers(value) {
  if (!value) return [];
  return String(value)
    .split(/[,\s、]+/)
    .map((s) => s.replace(/^#/, ''))
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

// ファイルの頭に Issue の番号を書き足す。すでに番号があれば後ろに並べる。ほかの行は変えない
export function appendIssueToText(text, number) {
  const src = text.replace(/\r\n?/g, '\n');
  if (!src.startsWith('---\n')) throw new Error('ファイルの頭の形が正しくありません。');
  const end = src.indexOf('\n---', 3);
  if (end < 0) throw new Error('ファイルの頭の形が正しくありません。');
  const head = src.slice(4, end).split('\n');
  const rest = src.slice(end);
  const i = head.findIndex((l) => /^Issue:/.test(l));
  if (i >= 0) {
    const nums = parseIssueNumbers(head[i].slice('Issue:'.length));
    if (!nums.includes(number)) nums.push(number);
    head[i] = `Issue: ${nums.join(', ')}`;
  } else {
    head.push(`Issue: ${number}`);
  }
  return `---\n${head.join('\n')}${rest}`;
}

export function issueUrl(repo, number) {
  return `https://github.com/${repo.owner}/${repo.name}/issues/${number}`;
}
