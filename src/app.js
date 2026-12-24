// 画面。ブラウザでだけ動く。中の判断は repo.js・timeline.js・names.js に任せる。

import { CONFIG } from '../config.js';
import { checkAccount, findUser } from './auth.js';
import { cacheStorageCache, createBlobStore, mapLimit, memoryCache } from './blobstore.js';
import { AuthError, createGitHub } from './github.js';
import { resizeToJpeg } from './image.js';
import { displayTimeOfId } from './names.js';
import { listFiles, publish, remove } from './repo.js';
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

function colorOf(login) {
  return findUser(CONFIG.users, login)?.color || '#eeeeee';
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
    $('#me').style.background = acc.color;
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
    handleError(e);
  } finally {
    state.loading = false;
    $('#refresh').disabled = false;
  }
}

async function loadMore() {
  if (state.loading || state.offset >= state.threads.length) return;
  state.loading = true;
  $('#more').hidden = false;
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
    handleError(e);
  } finally {
    state.loading = false;
    $('#more').hidden = state.offset >= state.threads.length;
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
  if (row.parentAuthor) parts.push(el('div', { class: 'reply-to' }, `${row.parentAuthor} への返信`));
  if (entry?.body) parts.push(el('div', { class: 'body' }, entry.body));
  const photos = photoFilesOf(file, entry);
  if (photos.length) parts.push(el('div', { class: `photos n${photos.length}` }, photos.map(renderPhoto)));
  const actions = el(
    'div',
    { class: 'actions' },
    el('button', { type: 'button', onclick: () => openCompose({ id: file.id, rootId: thread.rootId, author: file.author }) }, '返信'),
    mine ? el('button', { type: 'button', class: 'danger', onclick: () => doDelete(file, entry) }, '消す') : null,
  );
  parts.push(actions);
  return el('div', { class: cls, style: `background:${colorOf(file.author)}` }, parts);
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

// ---- 書く ----

function openCompose(replyTo = null) {
  state.compose = { replyTo, photos: [] };
  $('#compose-title').textContent = replyTo ? `${replyTo.author} への返信` : '新しい記事';
  $('#compose-body').value = '';
  $('#compose-error').textContent = '';
  $('#compose-send').disabled = false;
  $('#compose-send').textContent = sendLabel();
  renderComposePhotos();
  $('#compose').showModal();
}

function sendLabel() {
  return state.compose?.replyTo ? '返信する' : '投稿する';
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
        el('button', { type: 'button', 'aria-label': '外す', onclick: () => { state.compose.photos.splice(i, 1); renderComposePhotos(); } }, '×'),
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
  if (picked.length > room) toast(`写真は${max}枚までです。先の${room}枚だけ付けました`);
  state.compose.photos.push(...picked.slice(0, Math.max(0, room)));
  ev.target.value = '';
  renderComposePhotos();
}

async function send(ev) {
  ev.preventDefault();
  const c = state.compose;
  const body = $('#compose-body').value;
  if (!body.trim() && c.photos.length === 0) {
    $('#compose-error').textContent = '本文か写真を入れてください';
    return;
  }
  const btn = $('#compose-send');
  btn.disabled = true;
  btn.textContent = '送信しています...';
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
    if (confirm('トークンを貼り直しますか？いまのトークンはこの端末から消えます。')) {
      localStorage.removeItem(TOKEN_KEY);
      showSetup();
    }
  });
  $('#compose-form').addEventListener('submit', send);
  $('#compose-cancel').addEventListener('click', () => $('#compose').close());
  $('#compose-file').addEventListener('change', addPhotos);
  $('#viewer').addEventListener('click', () => $('#viewer').close());
  new IntersectionObserver((es) => {
    if (es.some((e) => e.isIntersecting)) loadMore();
  }, { rootMargin: '400px' }).observe($('#sentinel'));

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('service worker', e));
  }
}

wire();
start();
