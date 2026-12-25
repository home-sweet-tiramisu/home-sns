// 画面。ブラウザでだけ動く。中の判断は repo.js・timeline.js・names.js に任せる。

import { CONFIG } from '../config.js';
import { checkAccount, findUser } from './auth.js';
import { cacheStorageCache, createBlobStore, mapLimit, memoryCache } from './blobstore.js';
import { AuthError, createGitHub } from './github.js';
import { resizeToJpeg } from './image.js';
import { displayTimeOfId } from './names.js';
import { INCIDENT, draftFor, issueUrl, parseIssueNumbers } from './issues.js';
import { createIssueFrom, listFiles, publish, remove } from './repo.js';
import { buildThreads, page, threadRows, threadTextFiles } from './timeline.js';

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
    $('#me').textContent = acc.login;
    $('#me').setAttribute('style', userColorStyle(acc.login));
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
  if (state.loading) return;
  state.loading = true;
  $('#refresh').disabled = true;
  $('#list-error').hidden = true;
  $('#more-error').hidden = true;
  try {
    const { files } = await listFiles(state.gh, CONFIG.repo);
    state.files = files;
    state.filesByPath = new Map(files.map((f) => [f.path, f]));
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
    $('#refresh').disabled = false;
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

function renderThread(thread) {
  const rows = threadRows(thread, state.entries);
  return el('article', { class: 'thread' }, rows.map((r) => renderRow(r, thread)));
}

function renderRow(row, thread) {
  const cls = `row depth-${row.depth}`;
  if (row.kind === 'deleted') {
    return el('div', { class: `${cls} deleted` }, CONFIG.deletedText);
  }
  const { file, entry } = row;
  const mine = state.me && file.author.toLowerCase() === state.me.login.toLowerCase();
  const head = el(
    'header',
    { class: 'row-head' },
    el('span', { class: 'author' }, file.author),
    el('time', { datetime: entry?.time || '' }, displayTimeOfId(file.id)),
  );
  const parts = [head];
  if (row.parentAuthor) parts.push(el('div', { class: 'reply-to' }, `${row.parentAuthor}への返信`));
  if (entry?.body) parts.push(el('div', { class: 'body' }, entry.body));
  const nums = parseIssueNumbers(entry?.issue);
  if (nums.length) {
    parts.push(el('div', { class: 'issues' }, nums.map((n) => el('a', { href: issueUrl(CONFIG.repo, n), target: '_blank', rel: 'noopener', 'aria-label': `Issue #${n}` }, `#${n}`))));
  }
  const photos = photoFilesOf(file, entry);
  if (photos.length) parts.push(el('div', { class: `photos n${photos.length}` }, photos.map(renderPhoto)));
  const actions = el(
    'div',
    { class: 'actions' },
    el('button', { type: 'button', onclick: () => openCompose({ id: file.id, rootId: thread.rootId, author: file.author }) }, '返信'),
    el('button', { type: 'button', class: 'more', 'aria-label': 'その他', 'aria-haspopup': 'menu', onclick: () => openMenu(file, entry, mine) }, '…'),
  );
  parts.push(actions);
  return el('div', { class: cls, style: userColorStyle(file.author) }, parts);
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
  $('#compose-title').textContent = replyTo ? `${replyTo.author}への返信` : '記事の投稿';
  $('#compose-body').value = '';
  $('#compose-error').textContent = '';
  $('#compose-send').disabled = false;
  $('#compose-send').textContent = sendLabel();
  renderComposePhotos();
  $('#compose').showModal();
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
        el('button', { type: 'button', 'aria-label': '写真を外す', onclick: () => { state.compose.photos.splice(i, 1); renderComposePhotos(); } }, el('span', { 'aria-hidden': 'true' }, '×')),
      ),
    ),
  );
  const max = CONFIG.photo.maxCount;
  $('#compose-add').hidden = state.compose.photos.length >= max;
  $('#compose-count').textContent = `写真 ${state.compose.photos.length}/${max}`;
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
    $('#compose-error').textContent = '本文か写真を入れてください。';
    return;
  }
  const btn = $('#compose-send');
  btn.disabled = true;
  btn.textContent = '送信しています…';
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
      $('#compose-error').textContent = e.message || String(e);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = sendLabel();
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
  const what = file.kind === 'reply' ? 'この返信' : 'この記事';
  if (!confirm(`${what}を消しますか？写真も消えます。直すことはできません。`)) return;
  try {
    await remove(state.gh, CONFIG, { login: state.me.login, target: file, files: state.files, entry });
    await refresh();
  } catch (e) {
    handleError(e);
  }
}

// ---- つなぐ ----

function wire() {
  $('#setup-form').addEventListener('submit', saveToken);
  $('#denied-retry').addEventListener('click', () => showSetup());
  $('#error-retry').addEventListener('click', () => start());
  $('#refresh').addEventListener('click', () => refresh());
  $('#new-post').addEventListener('click', () => openCompose(null));
  $('#settings').addEventListener('click', () => {
    if (confirm('トークンを変更しますか？いまのトークンはこの端末から消えます。')) {
      localStorage.removeItem(TOKEN_KEY);
      showSetup();
    }
  });
  $('#compose-form').addEventListener('submit', send);
  $('#compose-cancel').addEventListener('click', closeCompose);
  // iPhoneにはないが、Escキーで閉じるときも確かめる
  $('#compose').addEventListener('cancel', (ev) => {
    ev.preventDefault();
    closeCompose();
  });
  $('#compose-file').addEventListener('change', addPhotos);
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
  // キーボードが出ても入力欄が隠れないよう、見えている高さを CSS に渡す
  const vv = window.visualViewport;
  if (vv) {
    const setVvh = () => document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    vv.addEventListener('resize', setVvh);
    setVvh();
  }
  document.addEventListener('focusin', (ev) => {
    if (ev.target.closest?.('.sheet')) setTimeout(() => ev.target.scrollIntoView({ block: 'nearest' }), 300);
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
start();
