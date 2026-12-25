// 「issue」「インシデント」のタブに出す、開いている Issue の一覧。ブラウザにもNodeにも依存しない。
// 閉じた Issue は出さない（state=open だけを読む）。

import { INCIDENT, ISSUE_KINDS } from './issues.js';

// タブごとに出すラベル。issue のタブは定期も出す
export const TAB_LABELS = {
  issue: [...ISSUE_KINDS, '定期'],
  incident: [INCIDENT],
};

// GitHub の labels の絞り込みは「全部を持つもの」なので、ラベルごとに読んで合わせる
export async function listOpenIssues(gh, tab) {
  const labels = TAB_LABELS[tab];
  if (!labels) throw new Error(`タブが正しくありません。（${tab}）`);
  const seen = new Map();
  for (const label of labels) {
    for (const it of await gh.listIssues({ state: 'open', labels: label })) {
      if (it.pull_request || it.state !== 'open') continue;
      seen.set(it.number, it);
    }
  }
  return [...seen.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.number - a.number));
}

// 一覧の1行に出すもの
export function issueRow(it, tab) {
  const want = TAB_LABELS[tab];
  const labels = (it.labels || []).map((l) => (typeof l === 'string' ? { name: l, color: '' } : l));
  return {
    number: it.number,
    title: it.title,
    author: it.user?.login || '',
    created: new Date(it.created_at),
    labels: labels.filter((l) => want.includes(l.name)),
    url: it.html_url,
  };
}

// 本文（Markdown）を、見出しと文の並びにする。画面では見出しと文だけを出す
export function issueSections(body) {
  const out = [];
  let cur = null;
  for (const line of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      cur = { heading: h[1].trim(), text: '' };
      out.push(cur);
      continue;
    }
    if (!cur) {
      cur = { heading: '', text: '' };
      out.push(cur);
    }
    cur.text += `${line}\n`;
  }
  return out.map((s) => ({ heading: s.heading, text: s.text.trim() })).filter((s) => s.heading || s.text);
}

// ラベルの色（GitHub は 6桁の16進）を、小さな印の色にする
export function labelColor(color) {
  return /^[0-9a-fA-F]{6}$/.test(color || '') ? `#${color}` : 'var(--muted)';
}
