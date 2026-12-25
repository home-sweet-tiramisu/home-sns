// 画面の文言・色・字の大きさの決まりを、ファイルを読んで確かめる
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CONFIG } from '../config.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('styles.css');
const html = read('index.html');
const js = ['src/app.js', 'src/repo.js', 'src/github.js', 'src/issues.js', 'src/image.js'].map((p) => [p, read(p)]);

// ---- 色 ----

function vars(block) {
  const out = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2];
  return out;
}
const light = vars(css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {'))));
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const dark = vars(css.slice(darkStart, css.indexOf('}\n}', darkStart)));

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('字の色は、昼も夜も、どの地の色の上でも 4.5:1 以上', () => {
  for (const [name, v, users] of [
    ['昼', light, CONFIG.users.map((u) => u.color)],
    ['夜', dark, CONFIG.users.map((u) => u.darkColor)],
  ]) {
    const grounds = { bg: v.bg, surface: v.surface, 'btn-bg': v['btn-bg'], 'deleted-bg': v['deleted-bg'], 'compose-bg': v['compose-bg'], ...Object.fromEntries(users.map((c, i) => [`user${i}`, c])) };
    for (const fg of ['fg', 'muted', 'danger', 'link']) {
      for (const [g, gc] of Object.entries(grounds)) {
        const r = ratio(v[fg], gc);
        assert.ok(r >= 4.5, `${name}：--${fg} ${v[fg]} が ${g} ${gc} の上で ${r.toFixed(2)}:1`);
      }
    }
    assert.ok(ratio(v['on-accent'], v.accent) >= 4.5, `${name}：主ボタンの字`);
    assert.ok(ratio(v.bg, v.fg) >= 4.5, `${name}：書くボタンとトースト`);
  }
});

test('夜でも2人の地の色は見分けられ、どちらも夜の地とも違う', () => {
  const [a, b] = CONFIG.users.map((u) => u.darkColor);
  assert.ok(a && b && a !== b);
  const hue = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return g > bl ? 'green' : 'blue';
  };
  assert.equal(hue(a), 'green');
  assert.equal(hue(b), 'blue');
});

// ---- 字の大きさ ----

test('根の字の大きさは -apple-system-body で、ほかの字の大きさは rem で書く', () => {
  assert.match(css, /html \{[^}]*font: -apple-system-body;/);
  const px = [...css.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => m[0]);
  assert.deepEqual(px, []);
  assert.match(css, /body \{[^}]*font-size: 1rem;/, '本文は 1rem = 17pt 相当');
});

test('押せるものの最小の大きさは 44px', () => {
  assert.match(css, /--tap: 44px;/);
  assert.match(css, /button, \.button \{[^}]*min-height: var\(--tap\);[^}]*min-width: var\(--tap\);/);
  assert.match(css, /\.thumb button \{[^}]*width: var\(--tap\); height: var\(--tap\);/);
});

// ---- 文言 ----

test('ボタンの見える名前と読み上げ用の名前がそろっている', () => {
  for (const m of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    const label = /aria-label="([^"]*)"/.exec(m[1])?.[1];
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (!label) {
      assert.ok(text, `名前のないボタン：${m[0]}`);
      continue;
    }
    // 見える名前がアイコンだけのときに限り、読み上げ用の名前を付ける
    assert.equal(text, '', `見える名前「${text}」と読み上げ用の名前「${label}」が違う`);
    // 例外は、写真の拡大の画面全体を「閉じる」のボタンにしたもの
    if (/id="viewer-area"/.test(m[1])) continue;
    assert.match(m[1], /data-icon="[a-zA-Z]+"/, `アイコンのボタン「${label}」`);
  }
  assert.doesNotMatch(html, /aria-label="新しい記事"|aria-label="トークンを貼り直す"/);
});

test('文言の決まり', () => {
  const all = html + js.map(([, s]) => s).join('\n');
  // 画面に出る文字列だけを取り出す（注釈は除く）
  const shown = [...all.replace(/^\s*\/\/.*$/gm, '').replace(/<!--[\s\S]*?-->/g, '').matchAll(/'[^'\n]*'|`[^`\n]*`|>[^<\n]+</g)].map((m) => m[0]);
  // 三点の記号は「…」にそろえる
  for (const s of shown) assert.doesNotMatch(s, /[ぁ-んァ-ヶ一-龠]\.\.\./, s);
  const shownText = shown.join('\n');
  for (const s of ['>更新<', '>書く<', '>×<', '>…<', '保存する', '返信する', '立てる', 'どれにしますか', '写真を足す', '>設定<', '選ばない', 'Issueにする', 'インシデントにする', '今日のこと', '記事の投稿', '写真 ', '>消す<', 'を消しますか', '直すことはできません', 'この端末の中にだけ保存します', 'やらなければならないこと']) assert.ok(!shownText.includes(s), `古い文言：${s}`);
  for (const s of ['>保存<', 'トークンの作り方', '>トークン', 'ひな形を選んでください', '>作成<', 'issue化', 'インシデント化', 'aria-label="投稿"', 'aria-label="写真を添付"', 'aria-label="閉じる"', 'aria-label="書く"', 'aria-label="設定"', 'アイコンを変更', 'トークンを変更', "'aria-label': 'その他'", "'aria-label': '返信'", '>削除<', "'削除しますか？'"]) {
    assert.ok(all.includes(s), `ない文言：${s}`);
  }
  const app = js.find(([p]) => p === 'src/app.js')[1];
  for (const s of ["'Issueの作成'", '`Issueの作成：${kind}`', "'インシデントの作成'", "'返信' : '投稿'", '書きかけの${what}を破棄しますか？']) assert.ok(app.includes(s), s);
  // 「？」「！」のあとに文が続くときは全角の空白
  for (const s of shown) assert.doesNotMatch(s, /[？！](?=[^\s　'`<）」])/, s);
  // 要件で決めた文言は変えない
  assert.equal(CONFIG.deletedText, '元の記事は消されました');
});

test('エラーとトーストの文は句点で終える', () => {
  for (const [p, s] of js) {
    for (const m of s.matchAll(/(?:new (?:Error|ApiError)\((?:res\.status, )?|toast\(|super\(|message = )(['`])([^'`]*)\1/g)) {
      if (m[2]) assert.match(m[2], /[。）]$/, `${p}：${m[2]}`);
    }
    for (const m of s.matchAll(/textContent = (['`])([^'`]*)\1/g)) {
      if (/[ぁ-ん]/.test(m[2]) && /(さい|せん|した|です)$/.test(m[2].replace(/[。]$/, ''))) assert.match(m[2], /。$/, `${p}：${m[2]}`);
    }
  }
});

test('配り直したら新しい画面になる：HTTPキャッシュを通さず、替わったら1回だけ読み直す', () => {
  const sw = read('sw.js');
  const app = read('src/app.js');
  assert.match(sw, /cache: 'no-cache'/);
  assert.match(sw, /cache: 'reload'/, 'install でもサーバーから取り直す');
  assert.match(sw, /mode === 'navigate'/, '画面の読み込みは URL から Request を作る');
  assert.match(app, /register\('\.\/sw\.js', \{ updateViaCache: 'none' \}\)/);
  assert.match(app, /controllerchange[\s\S]*if \(!hadController \|\| reloading\) return;[\s\S]*reloading = true;[\s\S]*location\.reload\(\)/);
  assert.match(sw, /const VERSION = 'v\d+';/);
  assert.match(html, /class="app-version/);
});


test('アイコンは全部、同じ枠・同じ線の太さ・文字の色で描く。HTML に直に書いた SVG はない', async () => {
  const { iconSvg, ICON_NAMES, THICK, THIN } = await import('../src/icons.js');
  assert.deepEqual(THIN, ['gearFill', 'composeFill']);
  // 返信の＋だけは、ユーザーの指示で太い線にする
  assert.deepEqual(THICK, ['reply']);
  assert.match(iconSvg('reply'), /stroke-width="2.5"/);
  for (const n of ICON_NAMES) {
    const svg = iconSvg(n);
    assert.match(svg, /viewBox="0 0 24 24"/);
    if (!THICK.includes(n) && !THIN.includes(n)) assert.match(svg, /stroke-width="1.75"/);
    assert.match(svg, /stroke="currentColor"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.doesNotMatch(svg.replace(/^<svg[^>]*>/, ''), /stroke-width=/, `${n} だけ太さが違う`);
  }
  assert.doesNotMatch(html, /<svg/);
  for (const m of html.matchAll(/data-icon="([a-zA-Z]+)"/g)) assert.ok(ICON_NAMES.includes(m[1]), m[1]);
  for (const [, src] of js) for (const m of src.matchAll(/iconSvg\('([a-z]+)'\)/g)) assert.ok(ICON_NAMES.includes(m[1]), m[1]);
  assert.match(css, /\.icon \{ width: 1\.5rem; height: 1\.5rem;/);
});

test('角の丸みは、すべて :root の --radius- の変数から取る（いまは全部 0）', () => {
  const uses = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1].trim());
  for (const u of uses) assert.match(u, /^(0|var\(--radius-[a-z]+\)( var\(--radius-[a-z]+\))?( 0 0)?)$/, u);
  const vars = [...css.matchAll(/--(radius-[a-z]+):\s*([^;]+);/g)];
  assert.ok(vars.length >= 7);
  for (const [, name, v] of vars) assert.equal(v.trim(), '0', name);
});

test('写真の拡大に×はなく、画面全体が読み上げで「閉じる」のボタンになっている', () => {
  assert.doesNotMatch(html, /id="viewer-close"/);
  assert.match(html, /<dialog id="viewer"[^>]*>\s*<!--[^>]*-->\s*<button id="viewer-area" type="button" class="viewer-area" aria-label="閉じる"><img id="viewer-img"/);
  assert.match(read('src/app.js'), /\$\('#viewer'\)\.addEventListener\('click', \(\) => \$\('#viewer'\)\.close\(\)\)/);
});

test('上の帯はなく、設定は左下に塗りつぶしの歯車で浮かせる', async () => {
  assert.doesNotMatch(html, /<header class="bar">\s*<span id="me"/);
  assert.match(html, /<button id="settings" type="button" class="fab-left icon-button plain" data-icon="gearFill" aria-label="設定"><\/button>/);
  assert.match(css, /\.fab-left \{ left: calc\(16px \+ env\(safe-area-inset-left\)\); \}/);
  assert.match(css, /\.fab-right \{ right: calc\(16px \+ env\(safe-area-inset-right\)\); \}/);
  const { iconSvg } = await import('../src/icons.js');
  // 歯車は白で塗り、黒の枠線。穴も白で埋める（夜も同じ）
  // 歯車と書くは、白の塗りに細い枠線（--fab-line、チャコールグレー）。穴も白で埋める
  for (const n of ['gearFill', 'composeFill']) {
    const svg = iconSvg(n);
    assert.ok((svg.match(/fill="#fff"/g) || []).length >= 2, n);
    assert.match(svg, /stroke-width="1.1"/, n);
    assert.doesNotMatch(svg, /evenodd/);
  }
  assert.match(html, /<button id="new-post" type="button" class="fab-right icon-button plain" data-icon="composeFill" aria-label="書く"><\/button>/);
  assert.match(css, /--fab-line: #36454f;/);
  assert.match(css, /\.fab-left, \.fab-right \{[^}]*bottom: calc\(16px \+ env\(safe-area-inset-bottom\)\);[^}]*width: 56px;[^}]*height: 56px;[^}]*color: var\(--fab-line\);/);
  assert.match(css, /body \{[^}]*padding: env\(safe-area-inset-top\)/);
});

test('彼女のアカウント 8c6fwpvwgt-droid が使える人に入り、水色になる', async () => {
  const { findUser } = await import('../src/auth.js');
  const u = findUser(CONFIG.users, '8c6fwpvwgt-droid');
  assert.equal(u?.color, '#d8ecfb');
  assert.equal(findUser(CONFIG.users, 'corgi-dog-dog')?.color, '#dcf3dc');
  assert.ok(!CONFIG.users.some((x) => x.login === 'kanojo-test'), '仮の名前は config.js に入れない');
});

test('時計の帯は地の色で固定して塗り、その下に少し余白を取る', () => {
  assert.match(html, /<section id="main"[^>]*>\s*<div class="top-cover" aria-hidden="true"><\/div>\s*<nav id="tabs"/);
  assert.match(css, /\.top-cover \{[^}]*position: fixed;[^}]*top: 0;[^}]*height: calc\(env\(safe-area-inset-top\) \+ var\(--top-gap\)\);[^}]*background: var\(--bg\);/);
  assert.match(css, /--top-gap: 8px;/);
  assert.match(css, /\.tabs \{[^}]*position: sticky;[^}]*top: calc\(env\(safe-area-inset-top\) \+ var\(--top-gap\)\);[^}]*background: var\(--bg\);/);
});

test('入力欄は iPhone で拡大されず、iPhone の見た目を消し、キーボードが出たら見えている範囲に合わせる', () => {
  assert.match(css, /input, textarea, select \{[^}]*-webkit-appearance: none;[^}]*appearance: none;[^}]*font-size: max\(16px, 1rem\);[^}]*box-shadow: none;/);
  assert.match(css, /#compose-body \{[^}]*font-size: max\(16px, 1rem\);/);
  for (const m of css.matchAll(/(?:input|textarea|select|#compose-body)[^{]*\{([^}]*)\}/g)) {
    const fs = /font-size:\s*([^;]+);/.exec(m[1]);
    if (fs) assert.match(fs[1], /^max\(16px, /, m[0]);
  }
  assert.match(css, /\.sheet\.full \{[^}]*inset: var\(--vvt, 0px\) auto auto 0;/);
  assert.match(css, /\.sheet\.bottom \{[^}]*bottom: var\(--vvb, 0px\);/);
  const app = read('src/app.js');
  assert.match(app, /vv\.addEventListener\('resize', setVv\);\s*vv\.addEventListener\('scroll', setVv\);/);
});

test('上のタブは記事・issue・インシデントの3つ', () => {
  const tabs = [...html.matchAll(/<button id="tab-([a-z]+)" type="button" role="tab" data-tab="([a-z]+)"[^>]*>([^<]+)<\/button>/g)].map((m) => m[3]);
  assert.deepEqual(tabs, ['記事', 'issue', 'インシデント']);
  assert.match(html, /まだIssueがありません。/);
  assert.match(html, /まだインシデントがありません。/);
  // Issue の画面には、閉じる・書き換えるボタンを置かない
  const detail = /<dialog id="issue-detail"[\s\S]*?<\/dialog>/.exec(html)[0];
  assert.doesNotMatch(detail, />(閉じる|編集|削除|書き換え)</);
  assert.match(detail, /GitHubで開く/);
});
