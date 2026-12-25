// GitHub の REST API を呼ぶ部分。fetch を外から渡すので、テストではモックに差し替えられる。

export class AuthError extends Error {
  constructor(message = 'トークンの期限が切れたか、トークンが正しくありません。作り直して貼り直してください。') {
    super(message);
    this.name = 'AuthError';
  }
}

export class RateLimitError extends Error {
  constructor(message = 'GitHubの呼び出しの上限に達しました。しばらく待ってから開き直してください。') {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export class ConflictError extends ApiError {
  constructor(message = '送信できませんでした。もう一度送信してください。') {
    super(409, message);
    this.name = 'ConflictError';
  }
}

const API = 'https://api.github.com';

// 日本語のパスを URL に入れられる形にする（/ はそのまま）
export function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function createGitHub({ token, owner, repo, fetch: fetchImpl = globalThis.fetch }) {
  const repoBase = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  async function request(method, path, { body, accept = 'application/vnd.github+json', raw = false } = {}) {
    const headers = {
      Accept: accept,
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    if (res.status === 401) throw new AuthError();
    if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')) {
      throw new RateLimitError();
    }
    if (!res.ok) {
      let msg = '';
      try {
        msg = (await res.json()).message || '';
      } catch {
        /* 中身がなければ空のまま */
      }
      if (res.status === 409 || (res.status === 422 && method === 'PATCH' && /fast.?forward|reference/i.test(msg))) {
        throw new ConflictError();
      }
      if (res.status === 403 || res.status === 404) {
        throw new ApiError(res.status, `リポジトリ${owner}/${repo}を読めません。トークンの対象リポジトリと権限を確かめてください。（${res.status} ${msg}）`);
      }
      throw new ApiError(res.status, `GitHubがエラーを返しました。（${res.status} ${msg}）`);
    }
    if (raw) return res.arrayBuffer();
    if (res.status === 204) return null;
    return res.json();
  }

  return {
    request,
    getUser: () => request('GET', '/user'),
    getRef: (branch) => request('GET', `${repoBase}/git/ref/heads/${encodePath(branch)}`),
    getCommit: (sha) => request('GET', `${repoBase}/git/commits/${sha}`),
    getTree: (sha, recursive = false) =>
      request('GET', `${repoBase}/git/trees/${sha}${recursive ? '?recursive=1' : ''}`),
    // 中身をそのままのバイト列で受け取る
    getBlobRaw: (sha) => request('GET', `${repoBase}/git/blobs/${sha}`, { accept: 'application/vnd.github.raw+json', raw: true }),
    createBlob: (base64) => request('POST', `${repoBase}/git/blobs`, { body: { content: base64, encoding: 'base64' } }),
    createTree: (baseTree, entries) => request('POST', `${repoBase}/git/trees`, { body: { base_tree: baseTree, tree: entries } }),
    createCommit: (message, tree, parents) => request('POST', `${repoBase}/git/commits`, { body: { message, tree, parents } }),
    // ある時点のファイルの中身と sha。中身は base64
    getContent: (path, ref) => request('GET', `${repoBase}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`),
    // 開いている Issue の一覧。新しい順に100件まで
    listIssues: ({ state = 'open', labels = '' } = {}) =>
      request('GET', `${repoBase}/issues?state=${encodeURIComponent(state)}&labels=${encodeURIComponent(labels)}&sort=created&direction=desc&per_page=100`),
    createIssue: (title, body, labels) => request('POST', `${repoBase}/issues`, { body: { title, body, labels } }),
    updateRef: (branch, sha) =>
      request('PATCH', `${repoBase}/git/refs/heads/${encodePath(branch)}`, { body: { sha, force: false } }),
  };
}

// ---- base64 ----

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

export function base64ToText(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function textToBase64(text) {
  return bytesToBase64(new TextEncoder().encode(text));
}
