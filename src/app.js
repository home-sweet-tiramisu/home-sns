// 画面。ブラウザでだけ動く。中の判断は repo.js・timeline.js・names.js に任せる。

import { CONFIG } from '../config.js';
import { checkAccount, findUser } from './auth.js';
import { cacheStorageCache, createBlobStore, mapLimit, memoryCache } from './blobstore.js';
import { AuthError, createGitHub } from './github.js';
import { fillIcons, iconSvg } from './icons.js';
import { loadImage, rectToJpeg, resizeToJpeg } from './image.js';
import * as crop from './crop.js';
import { exactTime, relativeTime } from './time.js';
import { dateOfId, iconPath } from './names.js';
import { INCIDENT, draftFor, issueUrl, parseIssueNumbers } from './issues.js';
import { createIssueFrom, listFiles, publish, react, remove, setIcon } from './repo.js';
import { issueRow, issueSections, labelColor, listOpenIssues } from './issuelist.js';
import { QUICK, firstEmoji, reactionsByEntry } from './reactions.js';
import { classifyPath } from './names.js';
import { buildThreads, page, replyRowIndex, threadRows, threadTextFiles } from './timeline.js';

const TOKEN_KEY = 'home-sns-token';
const $ = (sel) => document.querySelector(sel);

const state = {
  gh: null,
  store: null,
  me: null, // { login, color }
  files: [],
  filesByPath: new Map(),
  threads: [],
  offset: 0,
  entries: new Map(),
  loading: false,
  urls: new Map(), // sha → blob URL
  compose: null, // { replyTo, photos: File[] }
  issue: null, // { file, entry, kind }
  menu: null, // その他のメニューを開いた行 { file, entry }
  tab: 'posts', // 上のタブ：posts・issue・incident
  scrollOf: { posts: 0, issue: 0, incident: 0 }, // タブを切り替えても位置を覚えておく
  issueLoaded: { issue: false, incident: false },
  reactions: new Map(), // 記事か返信の ID → [{ emoji, authors }]
  reacting: null, // リアクションを選んでいる記事か返信
};

// ---- 小さな道具 ----

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'style') n.setAttribute('style', v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

function showScreen(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}

function handleError(e) {
  console.error(e);
  if (e instanceof AuthError) {
    showSetup(e.message);
    return;
  }
  toast(e.message || String(e));
}

// 投稿者ごとの地の色を、昼と夜の2つの CSS 変数で渡す
function userColorStyle(login) {
  const u = findUser(CONFIG.users, login);
  if (!u) return '';
  // 夜の色がなければ、夜は地の色を付けない（昼の薄い色の上に夜の白い字が乗らないようにする）
  return `--user-bg:${u.color}${u.darkColor ? `;--user-bg-dark:${u.darkColor}` : ''}`;
}

// ---- 初回の設定 ----

function showSetup(message = '') {
  $('#setup-message').textContent = message;
  $('#token-input').value = '';
  showScreen('setup');
}

async function saveToken(ev) {
  ev.preventDefault();
  const token = $('#token-input').value.trim();
  if (!token) return;
  localStorage.setItem(TOKEN_KEY, token);
  await start();
}

// ---- 起動 ----

async function start() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    showSetup();
    return;
  }
  state.gh = createGitHub({ token, owner: CONFIG.repo.owner, repo: CONFIG.repo.name });
  const cache = 'caches' in window ? cacheStorageCache(window.caches) : memoryCache();
  state.store = createBlobStore(state.gh, cache);
  showScreen('loading');
  try {
    const acc = await checkAccount(state.gh, CONFIG.users);
    if (!acc.allowed) {
      $('#denied-login').textContent = acc.login;
      showScreen('denied');
      return;
    }
    state.me = acc;
    showScreen('main');
    if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
    await refresh();
  } catch (e) {
    if (e instanceof AuthError) showSetup(e.message);
    else {
      $('#error-message').textContent = e.message || String(e);
      showScreen('error');
    }
  }
}

// ---- タイムライン ----

async function refresh() {
  // 続きを読み込んでいる最中なら、終わるのを待ってから読み直す
  while (state.loading) await new Promise((r) => setTimeout(r, 100));
  state.loading = true;
  $('#list-error').hidden = true;
  $('#more-error').hidden = true;
  try {
    const { files } = await listFiles(state.gh, CONFIG.repo);
    state.files = files;
    state.filesByPath = new Map(files.map((f) => [f.path, f]));
    state.reactions = reactionsByEntry(files);
    state.threads = buildThreads(files);
    state.offset = 0;
    $('#timeline').replaceChildren();
    $('#empty').hidden = state.threads.length > 0;
    state.loading = false;
    await loadMore();
  } catch (e) {
    if (e instanceof AuthError) handleError(e);
    else {
      // 一覧の場所に理由と「やり直す」を出す。記事が0件の「まだ記事がありません」とは出し分ける
      console.error(e);
      $('#timeline').replaceChildren();
      $('#empty').hidden = true;
      $('#more').hidden = true;
      $('#list-error-message').textContent = `記事を読み込めませんでした。${e.message || ''}`;
      $('#list-error').hidden = false;
    }
  } finally {
    state.loading = false;
  }
}

async function loadMore() {
  if (state.loading || state.offset >= state.threads.length) return;
  state.loading = true;
  $('#more').hidden = false;
  $('#more-error').hidden = true;
  let ok = false;
  try {
    const batch = page(state.threads, state.offset, CONFIG.pageSize);
    const need = batch.flatMap(threadTextFiles).filter((f) => !state.entries.has(f.path));
    await mapLimit(need, 4, async (f) => {
      state.entries.set(f.path, await state.store.entry(f.sha));
    });
    const tl = $('#timeline');
    for (const t of batch) tl.append(renderThread(t));
    state.offset += batch.length;
    ok = true;
  } catch (e) {
    if (e instanceof AuthError) handleError(e);
    else {
      console.error(e);
      $('#more-error').hidden = false;
    }
  } finally {
    state.loading = false;
    $('#more').hidden = !ok || state.offset >= state.threads.length;
  }
  // 画面が短くて一番下がまだ見えているなら、続きを読む
  const s = $('#sentinel').getBoundingClientRect();
  if (ok && state.offset < state.threads.length && s.top < innerHeight + 400) setTimeout(loadMore, 0);
}

// ---- 投稿者のアイコン ----

// 記事/アイコン/<アカウント名>.jpg があればそれを、なければ GitHub のアバターを出す
function avatar(login, size = 'm') {
  const img = el('img', { class: `avatar ${size}`, alt: login, width: 40, height: 40, decoding: 'async' });
  const f = state.filesByPath.get(iconPath(CONFIG.repo.dir, login));
  const fallback = () => {
    img.onerror = () => img.classList.add('broken');
    img.src = `https://github.com/${encodeURIComponent(login)}.png?size=96`;
  };
  if (f) photoUrl(f.sha).then((u) => (img.src = u)).catch(fallback);
  else fallback();
  return el('span', { class: 'avatar-wrap', style: userColorStyle(login) }, img);
}

// ---- 日時 ----

function timeButton(id) {
  const d = dateOfId(id, CONFIG.utcOffsetMinutes);
  const exact = exactTime(d, CONFIG.utcOffsetMinutes);
  const t = el('time', { datetime: d.toISOString() }, relativeTime(d, new Date(), CONFIG.utcOffsetMinutes));
  // 押すと正確な日時と切り替わる
  return el('button', { type: 'button', class: 'time', title: exact, 'data-id': id, onclick: (ev) => {
    const b = ev.currentTarget;
    b.classList.toggle('exact');
    updateTime(b);
  } }, t);
}

function updateTime(b) {
  const d = dateOfId(b.dataset.id, CONFIG.utcOffsetMinutes);
  b.querySelector('time').textContent = b.classList.contains('exact') ? exactTime(d, CONFIG.utcOffsetMinutes) : relativeTime(d, new Date(), CONFIG.utcOffsetMinutes);
}


// 返信のボタンは、そのスレッドで一番新しい記事か返信にだけ付ける
function renderThread(thread) {
  const rows = threadRows(thread, state.entries);
  const last = replyRowIndex(rows);
  return el('article', { class: 'thread' }, rows.map((r, i) => renderRow(r, thread, i === last)));
}

function iconButton(attrs, svg) {
  const b = el('button', { type: 'button', class: 'icon-button', ...attrs });
  b.innerHTML = svg;
  return b;
}

function renderRow(row, thread, canReply) {
  const cls = `row depth-${row.depth}`;
  if (row.kind === 'deleted') {
    return el('div', { class: `${cls} deleted` }, CONFIG.deletedText);
  }
  const { file, entry } = row;
  const mine = state.me && file.author.toLowerCase() === state.me.login.toLowerCase();
  // 「…」は、Xと同じくアイコンと時刻の並びの右端に置く
  const more = iconButton({ class: 'icon-button plain more', 'aria-label': 'その他', 'aria-haspopup': 'menu', onclick: () => openMenu(file, entry, mine) }, iconSvg('more'));
  const smile = iconButton({ class: 'icon-button plain react-open', 'aria-label': 'リアクション', 'aria-haspopup': 'dialog', onclick: (ev) => openReactPicker(file, ev.currentTarget.closest('.row')) }, iconSvg('smile'));
  smile.style.marginLeft = 'auto';
  const head = el('header', { class: 'row-head' }, avatar(file.author), timeButton(file.id), smile, more);
  const parts = [head];
  if (entry?.body) parts.push(el('div', { class: 'body' }, entry.body));
  const photos = photoFilesOf(file, entry);
  if (photos.length) parts.push(el('div', { class: `photos n${photos.length}` }, photos.map(renderPhoto)));
  // Issue の番号は、本文と写真の直下に小さく並べる
  const nums = parseIssueNumbers(entry?.issue);
  if (nums.length) {
    parts.push(el('div', { class: 'issues' }, nums.map((n) => el('a', { href: issueUrl(CONFIG.repo, n), target: '_blank', rel: 'noopener', 'aria-label': `Issue #${n}` }, `#${n}`))));
  }
  // 付いたリアクション：絵文字と人数、付けた人のアイコン。押すと自分のものを付ける・外す
  const rs = state.reactions.get(file.id) || [];
  if (rs.length) parts.push(el('div', { class: 'reactions' }, rs.map((r) => renderReaction(file, r))));
  // 返信の矢印は、本文の下の操作の並びに左寄せで置く。返信できない行には並びを作らない
  if (canReply) {
    parts.push(el('div', { class: 'actions' }, iconButton({ class: 'icon-button plain reply', 'aria-label': '返信', onclick: () => openCompose({ id: file.id, rootId: thread.rootId, author: file.author }) }, iconSvg('reply'))));
  }
  const rowEl = el('div', { class: cls, style: userColorStyle(file.author), 'data-id': file.id }, parts);
  wireLongPress(rowEl, () => openReactPicker(file, rowEl));
  return rowEl;
}

function photoFilesOf(file, entry) {
  const names = entry?.photos?.length ? entry.photos : [];
  const out = [];
  for (const n of names) {
    const f = state.filesByPath.get(`${CONFIG.repo.dir}/${file.folder}/${n}`);
    if (f) out.push(f);
  }
  if (out.length) return out;
  // 中身に一覧がなくても、ファイル名で見つかるものは出す
  return state.files
    .filter((f) => f.kind === 'photo' && f.id === file.id && f.folder === file.folder)
    .sort((a, b) => a.index - b.index);
}

function renderPhoto(f) {
  const img = el('img', { alt: '', loading: 'lazy' });
  const btn = el('button', { type: 'button', class: 'photo', onclick: () => img.src && openViewer(img.src) }, img);
  photoUrl(f.sha)
    .then((u) => (img.src = u))
    .catch(handleError);
  return btn;
}

async function photoUrl(sha) {
  if (state.urls.has(sha)) return state.urls.get(sha);
  const buf = await state.store.bytes(sha);
  const u = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' }));
  state.urls.set(sha, u);
  return u;
}

function openViewer(src) {
  $('#viewer-img').src = src;
  $('#viewer').showModal();
  $('#viewer-area').focus();
}

// ---- その他のメニュー ----

function openMenu(file, entry, mine) {
  state.menu = { file, entry };
  $('#menu-delete-group').hidden = !mine;
  $('#menu').showModal();
}

function fromMenu(fn) {
  const m = state.menu;
  $('#menu').close();
  if (m) fn(m.file, m.entry);
}

// ---- 書く ----

function openCompose(replyTo = null) {
  state.compose = { replyTo, photos: [] };
  $('#compose-body').value = '';
  showComposeError('');
  $('#compose-status').hidden = true;
  $('#compose-send').disabled = false;
  $('#compose-send').setAttribute('aria-label', sendLabel());
  $('#compose').setAttribute('aria-label', sendLabel());
  renderComposePhotos();
  $('#compose').showModal();
}

function showComposeError(msg) {
  $('#compose-error').textContent = msg;
  $('#compose-error').hidden = !msg;
}

function sendLabel() {
  return state.compose?.replyTo ? '返信' : '投稿';
}

// 本文か写真があるときは、閉じる前に確かめる
function closeCompose() {
  const c = state.compose;
  const dirty = c && ($('#compose-body').value.trim() || c.photos.length);
  if (dirty) {
    const what = c.replyTo ? '返信' : '記事';
    if (!confirm(`書きかけの${what}を破棄しますか？`)) return;
  }
  $('#compose').close();
}

function renderComposePhotos() {
  const box = $('#compose-photos');
  for (const img of box.querySelectorAll('img')) URL.revokeObjectURL(img.src);
  box.replaceChildren(
    ...state.compose.photos.map((file, i) =>
      el(
        'div',
        { class: 'thumb' },
        el('img', { src: URL.createObjectURL(file), alt: '' }),
        (() => {
          const b = el('button', { type: 'button', 'aria-label': '写真を外す', onclick: () => { state.compose.photos.splice(i, 1); renderComposePhotos(); } });
          b.innerHTML = `<span>${iconSvg('close')}</span>`;
          return b;
        })(),
      ),
    ),
  );
  $('#compose-add').hidden = state.compose.photos.length >= CONFIG.photo.maxCount;
}

function addPhotos(ev) {
  const max = CONFIG.photo.maxCount;
  const picked = [...ev.target.files];
  const room = max - state.compose.photos.length;
  if (picked.length > room) toast(`写真は${max}枚までです。先の${room}枚だけ添付しました。`);
  state.compose.photos.push(...picked.slice(0, Math.max(0, room)));
  ev.target.value = '';
  renderComposePhotos();
}

async function send(ev) {
  ev.preventDefault();
  const c = state.compose;
  const body = $('#compose-body').value;
  if (!body.trim() && c.photos.length === 0) {
    showComposeError('本文か写真を入れてください。');
    return;
  }
  const btn = $('#compose-send');
  btn.disabled = true;
  showComposeError('');
  $('#compose-status').hidden = false;
  try {
    const photos = [];
    for (const f of c.photos) photos.push(await resizeToJpeg(f, CONFIG.photo));
    await publish(state.gh, CONFIG, { login: state.me.login, body, photos, replyTo: c.replyTo });
    $('#compose').close();
    await refresh();
  } catch (e) {
    if (e instanceof AuthError) {
      $('#compose').close();
      handleError(e);
    } else {
      showComposeError(e.message || String(e));
    }
  } finally {
    btn.disabled = false;
    $('#compose-status').hidden = true;
  }
}

// ---- Issue・インシデントにする ----

// kind が null なら、まずマスト・ベター・ナイスを選ばせる
function openIssue(file, entry, kind) {
  state.issue = { file, entry, kind: null };
  $('#issue-error').textContent = '';
  $('#issue-send').disabled = false;
  $('#issue-send').textContent = '作成';
  if (kind) showIssueDraft(kind);
  else {
    $('#issue-title-bar').textContent = 'Issueの作成';
    $('#issue-choose').hidden = false;
    $('#issue-fields').hidden = true;
    $('#issue-send').hidden = true;
  }
  $('#issue').showModal();
}

function showIssueDraft(kind) {
  const { file, entry } = state.issue;
  state.issue.kind = kind;
  const d = draftFor(kind, file, entry);
  const incident = kind === INCIDENT;
  $('#issue-title-bar').textContent = incident ? 'インシデントの作成' : `Issueの作成：${kind}`;
  $('#issue-choose').hidden = true;
  $('#issue-fields').hidden = false;
  $('#issue-send').hidden = false;
  $('#issue-task-fields').hidden = incident;
  $('#issue-incident-fields').hidden = !incident;
  $('#issue-title').value = d.title;
  $('#issue-summary').value = d.summary;
  $('#issue-consequence').value = '';
  $('#issue-deadline').value = '';
  $('#issue-original-time').value = d.originalTime || '';
  $('#issue-severity').value = '';
  $('#issue-comment').value = '';
}

async function sendIssue(ev) {
  ev.preventDefault();
  const { file, kind } = state.issue;
  if (!kind) return;
  const draft = {
    kind,
    title: $('#issue-title').value,
    summary: $('#issue-summary').value,
    consequence: $('#issue-consequence').value,
    deadline: $('#issue-deadline').value,
    originalTime: $('#issue-original-time').value,
    severity: $('#issue-severity').value,
    comment: $('#issue-comment').value,
  };
  if (!draft.title.trim()) {
    $('#issue-error').textContent = 'タイトルを入れてください。';
    return;
  }
  const btn = $('#issue-send');
  btn.disabled = true;
  btn.textContent = '送信しています…';
  try {
    const res = await createIssueFrom(state.gh, CONFIG, { target: file, draft });
    $('#issue').close();
    toast(`Issue #${res.number}を作成しました。`);
    state.issueLoaded.issue = state.issueLoaded.incident = false;
    await refresh();
  } catch (e) {
    const msg = e.issueNumber && !/^Issue #/.test(e.message) ? `Issue #${e.issueNumber}は作成しましたが、記事に番号を書き足せませんでした。${e.message}` : e.message || String(e);
    if (e instanceof AuthError) {
      $('#issue').close();
      showSetup(e.issueNumber ? msg : e.message);
    } else {
      $('#issue-error').textContent = msg;
    }
    if (e.issueNumber) btn.hidden = true; // 同じ Issue を2回作らないよう、作成のボタンを隠す
  } finally {
    btn.disabled = false;
    btn.textContent = '作成';
  }
}

// ---- 消す ----

async function doDelete(file, entry) {
  if (!confirm('削除しますか？')) return;
  try {
    await remove(state.gh, CONFIG, { login: state.me.login, target: file, files: state.files, entry });
    await refresh();
  } catch (e) {
    handleError(e);
  }
}

// ---- 設定：アイコンを変更 ----

// 写真を選んだら切り抜きの画面を出す。丸い枠の中を、指1本で動かし、2本指で広げ縮めする
const cropper = { img: null, st: null, pointers: new Map(), last: null };

async function changeIcon(ev) {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  $('#settings-sheet').close();
  try {
    const img = await loadImage(file);
    cropper.img = img;
    $('#crop-frame').querySelector('img')?.remove();
    $('#crop-frame').prepend(img);
    $('#cropper').showModal();
    layoutCropper();
  } catch (e) {
    handleError(e);
  }
}

function layoutCropper() {
  const stage = $('#crop-stage').getBoundingClientRect();
  const frame = Math.floor(Math.min(stage.width, stage.height) - 32);
  const f = $('#crop-frame');
  f.style.width = f.style.height = `${frame}px`;
  const img = cropper.img;
  cropper.st = crop.initial(img.naturalWidth, img.naturalHeight, frame);
  drawCropper();
}

function drawCropper() {
  const { st, img } = cropper;
  img.style.width = `${st.w}px`;
  img.style.height = `${st.h}px`;
  img.style.transform = `translate(${st.x}px, ${st.y}px) scale(${st.scale})`;
  $('#crop-zoom').value = String(Math.round(crop.zoomLevel(st) * 1000));
}

// 枠の左上を原点にした指の位置
function framePoint(e) {
  const r = $('#crop-frame').getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

function cropGesture() {
  const pts = [...cropper.pointers.values()];
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, d: 0 };
  const [a, b] = pts;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
}

function wireCropper() {
  const stage = $('#crop-stage');
  stage.addEventListener('pointerdown', (e) => {
    cropper.pointers.set(e.pointerId, framePoint(e));
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* 捕まえられない指でも、動きは追える */
    }
    cropper.last = cropGesture();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!cropper.pointers.has(e.pointerId) || !cropper.st) return;
    cropper.pointers.set(e.pointerId, framePoint(e));
    const g = cropGesture();
    const last = cropper.last;
    let st = crop.pan(cropper.st, g.x - last.x, g.y - last.y);
    if (g.d && last.d) st = crop.zoomAt(st, g.d / last.d, g.x, g.y);
    cropper.st = st;
    cropper.last = g;
    drawCropper();
  });
  const up = (e) => {
    cropper.pointers.delete(e.pointerId);
    cropper.last = cropper.pointers.size ? cropGesture() : null;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  // 指を使えないときのための拡大・縮小
  $('#crop-zoom').addEventListener('input', (e) => {
    if (!cropper.st) return;
    cropper.st = crop.setZoomLevel(cropper.st, Number(e.target.value) / 1000);
    drawCropper();
  });
  $('#crop-cancel').addEventListener('click', () => $('#cropper').close());
  $('#cropper').addEventListener('close', () => {
    cropper.pointers.clear();
    cropper.st = null;
  });
  $('#crop-done').addEventListener('click', async () => {
    if (!cropper.st) return;
    const btn = $('#crop-done');
    btn.disabled = true;
    try {
      const jpeg = await rectToJpeg(cropper.img, crop.sourceRect(cropper.st), CONFIG.icon);
      $('#cropper').close();
      await setIcon(state.gh, CONFIG, { login: state.me.login, jpeg });
      toast('アイコンを変更しました。');
      await refresh();
    } catch (e) {
      handleError(e);
    } finally {
      btn.disabled = false;
    }
  });
}

// ---- リアクション ----

function isMe(login) {
  return state.me && login.toLowerCase() === state.me.login.toLowerCase();
}

function renderReaction(file, r) {
  const mine = r.authors.some(isMe);
  return el(
    'button',
    { type: 'button', class: 'reaction', 'aria-pressed': String(mine), onclick: () => doReact(file, r.emoji) },
    el('span', { class: 'reaction-emoji' }, r.emoji),
    el('span', { class: 'reaction-count' }, String(r.authors.length)),
    el('span', { class: 'reaction-who' }, r.authors.map((a) => avatar(a))),
  );
}

// 長押しでリアクションを選ぶ（iMessage・LINE と同じ）。動かしたら長押しにしない
function wireLongPress(rowEl, fn) {
  let timer = null;
  let start = null;
  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  rowEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || e.target.closest('button, a, input, textarea')) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, 500);
  }, { passive: true });
  rowEl.addEventListener('touchmove', (e) => {
    if (timer && Math.hypot(e.touches[0].clientX - start.x, e.touches[0].clientY - start.y) > 10) cancel();
  }, { passive: true });
  rowEl.addEventListener('touchend', cancel);
  rowEl.addEventListener('touchcancel', cancel);
  rowEl.addEventListener('contextmenu', (e) => {
    if (e.target.closest('a')) return;
    e.preventDefault();
    fn();
  });
}

function openReactPicker(file, rowEl) {
  state.reacting = file;
  const mineNow = (state.reactions.get(file.id) || []).find((r) => r.authors.some(isMe))?.emoji;
  const quick = $('#react-quick');
  quick.replaceChildren(
    ...QUICK.map((e) => el('button', { type: 'button', class: 'react-choice', 'aria-pressed': String(e === mineNow), onclick: () => chooseReaction(e) }, e)),
    iconButton({ class: 'icon-button plain react-more', 'aria-label': 'ほかの絵文字', onclick: showEmojiInput }, iconSvg('plus')),
  );
  $('#react-input').hidden = true;
  $('#react-input').value = '';
  const d = $('#react-picker');
  d.showModal();
  // 行の上に出す。上が狭ければ行の下に出す
  const r = rowEl.getBoundingClientRect();
  const h = d.getBoundingClientRect().height;
  const topLimit = (parseFloat(getComputedStyle(document.querySelector('.top-cover')).height) || 0) + 8;
  let top = r.top - h - 8;
  if (top < topLimit) top = Math.min(r.bottom + 8, innerHeight - h - 8);
  d.style.top = `${Math.max(topLimit, top)}px`;
}

function showEmojiInput() {
  const input = $('#react-input');
  input.hidden = false;
  input.value = '';
  input.focus();
}

function chooseReaction(emoji) {
  const file = state.reacting;
  $('#react-picker').close();
  if (file) doReact(file, emoji);
}

async function doReact(file, emoji) {
  try {
    const res = await react(state.gh, CONFIG, { login: state.me.login, entryId: file.id, emoji, files: state.files });
    // 一覧を読み直さずに、手元のファイルの一覧を直して、その記事のまとまりだけを描き直す
    const gone = new Set(res.changes.filter((c) => c.delete).map((c) => c.path));
    state.files = state.files.filter((f) => !gone.has(f.path));
    for (const c of res.changes) if (!c.delete) state.files.push(classifyPath(c.path, CONFIG.repo.dir));
    state.filesByPath = new Map(state.files.map((f) => [f.path, f]));
    state.reactions = reactionsByEntry(state.files);
    const thread = state.threads.find((t) => t.rootId === (file.rootId || file.id));
    const old = document.querySelector(`#timeline .row[data-id="${file.id}"]`)?.closest('.thread');
    if (thread && old) old.replaceWith(renderThread(thread));
  } catch (e) {
    handleError(e);
  }
}

// ---- 上のタブ：記事・issue・インシデント ----

function switchTab(tab) {
  if (tab === state.tab) return;
  state.scrollOf[state.tab] = scrollY;
  state.tab = tab;
  for (const b of document.querySelectorAll('#tabs [role="tab"]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const t of ['posts', 'issue', 'incident']) $(`#view-${t}`).hidden = t !== tab;
  if (tab !== 'posts' && !state.issueLoaded[tab]) loadIssueTab(tab);
  requestAnimationFrame(() => scrollTo(0, state.scrollOf[tab] || 0));
}

function refreshCurrent() {
  return state.tab === 'posts' ? refresh() : loadIssueTab(state.tab);
}

async function loadIssueTab(tab) {
  const view = $(`#view-${tab}`);
  const err = view.querySelector('.list-error');
  const empty = view.querySelector('.empty');
  const list = view.querySelector('.issue-list');
  err.hidden = true;
  try {
    const issues = await listOpenIssues(state.gh, tab);
    list.replaceChildren(...issues.map((it) => renderIssueRow(it, tab)));
    empty.hidden = issues.length > 0;
    state.issueLoaded[tab] = true;
  } catch (e) {
    if (e instanceof AuthError) return handleError(e);
    console.error(e);
    list.replaceChildren();
    empty.hidden = true;
    const what = tab === 'incident' ? 'インシデント' : 'Issue';
    err.querySelector('.error').textContent = `${what}を読み込めませんでした。${e.message || ''}`;
    err.hidden = false;
  }
}

function issueTime(date) {
  return el('time', { class: 'issue-time', datetime: date.toISOString(), title: exactTime(date, CONFIG.utcOffsetMinutes) }, relativeTime(date, new Date(), CONFIG.utcOffsetMinutes));
}

function labelDots(labels) {
  return labels.map((l) => el('span', { class: 'label-dot', style: `--dot:${labelColor(l.color)}` }, l.name));
}

function renderIssueRow(it, tab) {
  const r = issueRow(it, tab);
  return el(
    'button',
    { type: 'button', class: 'issue-row', onclick: () => openIssueDetail(it, tab) },
    avatar(r.author),
    el('span', { class: 'issue-main' }, el('span', { class: 'issue-title' }, r.title), el('span', { class: 'issue-meta' }, labelDots(r.labels), `#${r.number}`)),
    issueTime(r.created),
  );
}

// Issue の中身を読む画面。閉じる・書き換えるなどの操作は置かない
function openIssueDetail(it, tab) {
  const r = issueRow(it, tab);
  $('#issue-detail-number').textContent = `Issue #${r.number}`;
  $('#issue-detail-title').textContent = r.title;
  $('#issue-detail-meta').replaceChildren(avatar(r.author), ...labelDots(r.labels), issueTime(r.created));
  $('#issue-detail-sections').replaceChildren(
    ...issueSections(it.body)
      .flatMap((sec) => [sec.heading ? el('h3', {}, sec.heading) : null, sec.text ? el('p', {}, sec.text) : null])
      .filter(Boolean), // replaceChildren は null を「null」という字にしてしまうので除く
  );
  $('#issue-detail-github').href = r.url;
  // 元の記事：番号が書き足された記事か返信が、読み込んだ中にあれば、そこへ飛べるようにする
  const post = findPostOfIssue(r.number);
  const b = $('#issue-detail-post');
  b.hidden = !post;
  b.onclick = () => {
    $('#issue-detail').close();
    switchTab('posts');
    requestAnimationFrame(() => {
      const row = document.querySelector(`#timeline .row[data-id="${post}"]`);
      if (!row) return;
      row.scrollIntoView({ block: 'center' });
      row.classList.add('flash');
      setTimeout(() => row.classList.remove('flash'), 1500);
    });
  };
  $('#issue-detail').showModal();
}

function findPostOfIssue(number) {
  for (const [path, entry] of state.entries) {
    if (!parseIssueNumbers(entry?.issue).includes(number)) continue;
    const f = state.filesByPath.get(path);
    if (f && document.querySelector(`#timeline .row[data-id="${f.id}"]`)) return f.id;
  }
  return null;
}

// ---- 引っ張って読み直す ----
// ホーム画面のアプリではブラウザの引っ張りが効かないので、ここで作る

function wirePullToRefresh() {
  const ptr = $('#ptr');
  const THRESHOLD = 70;
  let startY = null;
  let pull = 0;
  addEventListener('touchstart', (e) => {
    if ($('#main').hidden || document.querySelector('dialog[open]') || scrollY > 0) return;
    startY = e.touches[0].clientY;
    pull = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (startY == null) return;
    pull = Math.max(0, e.touches[0].clientY - startY);
    if (pull > 0 && scrollY <= 0) {
      ptr.style.height = `${Math.min(pull * 0.5, THRESHOLD)}px`;
      ptr.classList.toggle('ready', pull * 0.5 >= THRESHOLD * 0.8);
    }
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (startY == null) return;
    const go = pull * 0.5 >= THRESHOLD * 0.8;
    startY = null;
    if (!go) {
      ptr.style.height = '0px';
      return;
    }
    ptr.style.height = '48px';
    ptr.classList.add('spinning');
    await refreshCurrent();
    ptr.classList.remove('spinning', 'ready');
    ptr.style.height = '0px';
  });
}

function keepFocusedVisible(el) {
  const body = el?.closest?.('.sheet')?.querySelector('.sheet-body');
  if (!body || !body.contains(el)) return;
  const b = body.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.bottom > b.bottom - 8) body.scrollTop += r.bottom - b.bottom + 8;
  else if (r.top < b.top + 8) body.scrollTop -= b.top + 8 - r.top;
}

// ---- つなぐ ----

function wire() {
  fillIcons(document);
  $('#setup-form').addEventListener('submit', saveToken);
  $('#denied-retry').addEventListener('click', () => showSetup());
  $('#error-retry').addEventListener('click', () => start());
  $('#new-post').addEventListener('click', () => openCompose(null));
  $('#settings').addEventListener('click', () => {
    // 自分のアイコンは、設定の「アイコンを変更」の右に出す
    const b = $('#settings-icon');
    b.querySelector('svg.icon, .avatar-wrap')?.remove();
    if (state.me) b.append(avatar(state.me.login));
    $('#settings-sheet').showModal();
  });
  $('#settings-cancel').addEventListener('click', () => $('#settings-sheet').close());
  $('#settings-sheet').addEventListener('click', (ev) => {
    if (ev.target === $('#settings-sheet')) $('#settings-sheet').close();
  });
  $('#settings-token').addEventListener('click', () => {
    if (confirm('トークンを変更しますか？　いまのトークンはこの端末から消えます。')) {
      $('#settings-sheet').close();
      localStorage.removeItem(TOKEN_KEY);
      showSetup();
    }
  });
  $('#settings-icon').addEventListener('click', () => $('#icon-file').click());
  $('#icon-file').addEventListener('change', changeIcon);
  $('#compose-form').addEventListener('submit', send);
  $('#compose-cancel').addEventListener('click', closeCompose);
  // iPhoneにはないが、Escキーで閉じるときも確かめる
  $('#compose').addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeCompose();
  });
  // 後ろの半透明の部分を押したら、×と同じ動きにする
  $('#compose').addEventListener('click', (ev) => {
    const r = $('#compose').getBoundingClientRect();
    const outside = ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
    if (ev.target === $('#compose') && outside) closeCompose();
  });
  $('#compose-file').addEventListener('change', addPhotos);
  $('#compose-add').addEventListener('click', () => $('#compose-file').click());
  $('#viewer').addEventListener('click', () => $('#viewer').close());
  $('#list-error-retry').addEventListener('click', () => refresh());
  $('#more-error-retry').addEventListener('click', () => loadMore());
  $('#menu-issue').addEventListener('click', () => fromMenu((f, e) => openIssue(f, e, null)));
  $('#menu-incident').addEventListener('click', () => fromMenu((f, e) => openIssue(f, e, INCIDENT)));
  $('#menu-delete').addEventListener('click', () => fromMenu((f, e) => doDelete(f, e)));
  $('#menu-cancel').addEventListener('click', () => $('#menu').close());
  // メニューの外を押したら閉じる
  $('#menu').addEventListener('click', (ev) => {
    if (ev.target === $('#menu')) $('#menu').close();
  });
  // キーボードが出ても入力欄が隠れないよう、見えている範囲を CSS に渡す。
  // iPhone はキーボードを出すと見えている範囲を縮め、さらに上へずらす（offsetTop）ので、resize と scroll の両方で直す
  const vv = window.visualViewport;
  if (vv) {
    const setVv = () => {
      const st = document.documentElement.style;
      st.setProperty('--vvh', `${vv.height}px`);
      st.setProperty('--vvt', `${vv.offsetTop}px`);
      st.setProperty('--vvb', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
      // キーボードが出ている間は、下の safe-area の余白は要らない
      document.documentElement.classList.toggle('kb-open', window.innerHeight - vv.height > 120);
    };
    vv.addEventListener('resize', setVv);
    vv.addEventListener('scroll', setVv);
    vv.addEventListener('resize', () => requestAnimationFrame(() => keepFocusedVisible(document.activeElement)));
    setVv();
  }
  // 触った入力欄が見えるよう、シートの中だけをスクロールする。後ろの画面は動かさない。
  // キーボードは触ったあと少し遅れて出るので、見えている範囲が変わったときにも直す
  document.addEventListener('focusin', (ev) => setTimeout(() => keepFocusedVisible(ev.target), 300));
  for (const b of document.querySelectorAll('#tabs [role="tab"]')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  for (const t of ['issue', 'incident']) $(`#view-${t} .retry`).addEventListener('click', () => loadIssueTab(t));
  $('#issue-detail-close').addEventListener('click', () => $('#issue-detail').close());
  // リアクションの選び方：外を押したら閉じる。＋のあとは絵文字だけを受け付ける
  $('#react-picker').addEventListener('click', (ev) => {
    if (ev.target === $('#react-picker')) $('#react-picker').close();
  });
  $('#react-input').addEventListener('input', (ev) => {
    const e = firstEmoji(ev.target.value);
    if (e) chooseReaction(e);
    else ev.target.value = '';
  });
  $('#issue-form').addEventListener('submit', sendIssue);
  $('#issue-cancel').addEventListener('click', () => $('#issue').close());
  for (const b of document.querySelectorAll('#issue-choose button')) b.addEventListener('click', () => showIssueDraft(b.dataset.kind));
  new IntersectionObserver((es) => {
    if (es.some((e) => e.isIntersecting)) loadMore();
  }, { rootMargin: '400px' }).observe($('#sentinel'));

  if ('serviceWorker' in navigator) {
    const sw = navigator.serviceWorker;
    // sw.js 自体も HTTP キャッシュを通さずに確かめる
    sw.register('./sw.js', { updateViaCache: 'none' }).catch((e) => console.warn('service worker', e));
    // 新しい service worker に替わったら、1回だけ読み直す。初めて入ったとき（もとの controller がない）は読み直さない
    const hadController = !!sw.controller;
    let reloading = false;
    sw.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });
    // 今の版を画面に出す
    sw.addEventListener('message', (ev) => {
      if (ev.data?.type === 'version') for (const n of document.querySelectorAll('.app-version')) n.textContent = `バージョン：${ev.data.version}`;
    });
    sw.ready.then((r) => (sw.controller || r.active)?.postMessage({ type: 'version' })).catch(() => {});
  }
}

wire();
wirePullToRefresh();
wireCropper();
// 日時の「5分」などを、開いている間も1分おきに直す
setInterval(() => {
  for (const b of document.querySelectorAll('.time:not(.exact)')) updateTime(b);
  for (const t of document.querySelectorAll('.issue-time')) t.textContent = relativeTime(new Date(t.getAttribute('datetime')), new Date(), CONFIG.utcOffsetMinutes);
}, 60000);
start();
