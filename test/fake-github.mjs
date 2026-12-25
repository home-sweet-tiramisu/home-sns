// テスト用の GitHub のまね。fetch と同じ形の関数を返す。中で小さな git（blob・tree・commit・ref）を持つ。
import { createHash } from 'node:crypto';

const sha1 = (s) => createHash('sha1').update(s).digest('hex');

export function createFakeGitHub({ owner = 'home-sweet-tiramisu', repo = 'home-sweet-home', tokens = {} } = {}) {
  const blobs = new Map(); // sha → Buffer
  const trees = new Map(); // sha → [{ path, mode, type, sha }]
  const commits = new Map(); // sha → { tree, parents, message }
  const refs = new Map();
  const log = [];
  const hooks = { beforePatch: null };
  const issues = [];
  const issueOffset = 5; // home-sweet-home にはもう5件ある

  function putBlob(buf) {
    const sha = sha1(Buffer.concat([Buffer.from('blob\0'), buf]));
    blobs.set(sha, buf);
    return sha;
  }
  // path → blob sha の平らな形から、入れ子の tree を作る
  function buildTree(flat) {
    const children = new Map();
    const files = [];
    for (const [path, sha] of flat) {
      const i = path.indexOf('/');
      if (i < 0) files.push({ path, mode: '100644', type: 'blob', sha });
      else {
        const dir = path.slice(0, i);
        if (!children.has(dir)) children.set(dir, new Map());
        children.get(dir).set(path.slice(i + 1), sha);
      }
    }
    const entries = [...files];
    for (const [dir, sub] of children) entries.push({ path: dir, mode: '040000', type: 'tree', sha: buildTree(sub) });
    entries.sort((a, b) => (a.path < b.path ? -1 : 1));
    const sha = sha1('tree\0' + JSON.stringify(entries));
    trees.set(sha, entries);
    return sha;
  }
  function flatten(treeSha, prefix = '', out = new Map()) {
    for (const e of trees.get(treeSha) || []) {
      const p = prefix + e.path;
      if (e.type === 'tree') flatten(e.sha, `${p}/`, out);
      else out.set(p, e.sha);
    }
    return out;
  }
  function listRecursive(treeSha, prefix = '', out = []) {
    for (const e of trees.get(treeSha) || []) {
      out.push({ ...e, path: prefix + e.path });
      if (e.type === 'tree') listRecursive(e.sha, `${prefix}${e.path}/`, out);
    }
    return out;
  }
  function makeCommit(flat, message, parents) {
    const tree = buildTree(flat);
    const sha = sha1(`commit\0${tree}${parents.join()}${message}${commits.size}`);
    commits.set(sha, { tree, parents, message });
    return sha;
  }
  // 最初のコミット
  refs.set('main', makeCommit(new Map([['README.md', putBlob(Buffer.from('# home-sweet-home\n'))]]), 'init', []));

  // ---- テストから直接触る道具 ----
  const api = {
    log,
    hooks,
    issues,
    head: () => refs.get('main'),
    commitCount() {
      let n = 0;
      for (let c = refs.get('main'); c; c = commits.get(c).parents[0]) n++;
      return n;
    },
    files() {
      return flatten(commits.get(refs.get('main')).tree);
    },
    fileText(path) {
      const sha = api.files().get(path);
      return sha ? blobs.get(sha).toString('utf8') : undefined;
    },
    fileBytes(path) {
      const sha = api.files().get(path);
      return sha ? blobs.get(sha) : undefined;
    },
    lastCommit() {
      return commits.get(refs.get('main'));
    },
    // 外から別のコミットを積む（相手の書き込みのまね）
    pushOther(path, text) {
      const flat = api.files();
      flat.set(path, putBlob(Buffer.from(text)));
      refs.set('main', makeCommit(flat, 'other', [refs.get('main')]));
    },
    // テストから Issue を直に足す・閉じる
    addIssue({ title, labels, state = 'open', user = 'corgi-dog-dog', created_at, body = '' }) {
      const number = issues.length + 1 + issueOffset;
      issues.push({ number, title, labels, state, user: { login: user }, created_at: created_at || new Date(Date.UTC(2026, 11, 1, 0, 0, number)).toISOString(), body, html_url: `https://github.com/${owner}/${repo}/issues/${number}` });
      return number;
    },
    expire(token) {
      delete tokens[token];
    },
  };

  function json(status, body, headers = {}) {
    return new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  }

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method || 'GET';
    log.push(`${method} ${decodeURIComponent(u.pathname)}${u.search}`);
    const auth = init.headers?.Authorization || '';
    const token = auth.replace(/^Bearer /, '');
    if (!(token in tokens)) return json(401, { message: 'Bad credentials' });
    if (u.origin !== 'https://api.github.com') throw new Error(`unexpected origin ${u.origin}`);

    if (method === 'GET' && u.pathname === '/user') return json(200, { login: tokens[token] });

    const repoBase = `/repos/${owner}/${repo}/`;
    if (method === 'POST' && u.pathname === `${repoBase}issues`) {
      const body = JSON.parse(init.body);
      if (!body.title) return json(422, { message: 'Validation Failed' });
      const number = issues.length + 1 + issueOffset;
      const issue = { number, title: body.title, body: body.body, labels: body.labels, state: 'open', user: { login: tokens[token] }, created_at: new Date(Date.UTC(2026, 11, 20, 3, 0, number)).toISOString(), html_url: `https://github.com/${owner}/${repo}/issues/${number}` };
      issues.push(issue);
      return json(201, issue);
    }
    if (method === 'GET' && u.pathname === `${repoBase}issues`) {
      const state = u.searchParams.get('state') || 'open';
      const want = (u.searchParams.get('labels') || '').split(',').filter(Boolean);
      const COLORS = { マスト: 'd73a4a', ベター: 'fbca04', ナイス: '0e8a16', 定期: '1d76db', インシデント: '5319e7' };
      const list = issues
        .filter((i) => (state === 'all' ? true : (i.state || 'open') === state))
        .filter((i) => want.every((w) => i.labels.includes(w)))
        .map((i) => ({ ...i, state: i.state || 'open', labels: i.labels.map((n) => ({ name: n, color: COLORS[n] || 'cccccc' })) }))
        .reverse();
      return json(200, list);
    }
    if (method === 'GET' && u.pathname.startsWith(`${repoBase}contents/`)) {
      const path = decodeURIComponent(u.pathname.slice(`${repoBase}contents/`.length));
      const ref = u.searchParams.get('ref') || refs.get('main');
      const commit = commits.get(refs.has(ref) ? refs.get(ref) : ref);
      const sha = commit && flatten(commit.tree).get(path);
      if (!sha) return json(404, { message: 'Not Found' });
      // 本物と同じく、60文字ごとに改行を入れた base64 で返す
      const b64 = blobs.get(sha).toString('base64').replace(/(.{60})/g, '$1\n');
      return json(200, { path, sha, content: b64, encoding: 'base64' });
    }

    const base = `/repos/${owner}/${repo}/git/`;
    if (!u.pathname.startsWith(base)) return json(404, { message: 'Not Found' });
    const rest = decodeURIComponent(u.pathname.slice(base.length));
    const body = init.body ? JSON.parse(init.body) : null;

    if (method === 'GET' && rest.startsWith('ref/heads/')) {
      const name = rest.slice('ref/heads/'.length);
      if (!refs.has(name)) return json(404, { message: 'Not Found' });
      return json(200, { ref: `refs/heads/${name}`, object: { sha: refs.get(name), type: 'commit' } });
    }
    if (method === 'GET' && rest.startsWith('commits/')) {
      const c = commits.get(rest.slice('commits/'.length));
      if (!c) return json(404, { message: 'Not Found' });
      return json(200, { sha: rest.slice(8), tree: { sha: c.tree }, parents: c.parents.map((sha) => ({ sha })), message: c.message });
    }
    if (method === 'GET' && rest.startsWith('trees/')) {
      let sha = rest.slice('trees/'.length);
      if (refs.has(sha)) sha = commits.get(refs.get(sha)).tree;
      if (!trees.has(sha)) return json(404, { message: 'Not Found' });
      const recursive = u.searchParams.get('recursive');
      const tree = recursive ? listRecursive(sha) : trees.get(sha);
      return json(200, { sha, tree, truncated: false });
    }
    if (method === 'GET' && rest.startsWith('blobs/')) {
      const buf = blobs.get(rest.slice('blobs/'.length));
      if (!buf) return json(404, { message: 'Not Found' });
      if (init.headers?.Accept === 'application/vnd.github.raw+json') return new Response(buf, { status: 200 });
      return json(200, { content: buf.toString('base64'), encoding: 'base64' });
    }
    if (method === 'POST' && rest === 'blobs') {
      const sha = putBlob(Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8'));
      return json(201, { sha });
    }
    if (method === 'POST' && rest === 'trees') {
      const flat = body.base_tree ? flatten(body.base_tree) : new Map();
      for (const e of body.tree) {
        if (e.sha === null) {
          if (!flat.has(e.path)) return json(422, { message: `path ${e.path} does not exist` });
          flat.delete(e.path);
        } else flat.set(e.path, e.sha);
      }
      return json(201, { sha: buildTree(flat) });
    }
    if (method === 'POST' && rest === 'commits') {
      const sha = sha1(`commit\0${body.tree}${body.parents.join()}${body.message}${commits.size}`);
      commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message });
      return json(201, { sha });
    }
    if (method === 'PATCH' && rest.startsWith('refs/heads/')) {
      const name = rest.slice('refs/heads/'.length);
      if (hooks.beforePatch) {
        const h = hooks.beforePatch;
        hooks.beforePatch = null;
        h(api);
      }
      const cur = refs.get(name);
      const next = body.sha;
      // 早送りかどうか：新しいコミットの先祖に今の ref があるか
      let ok = false;
      for (let c = next; c; c = commits.get(c)?.parents[0]) if (c === cur) ok = true;
      if (!ok && !body.force) return json(422, { message: 'Update is not a fast forward' });
      refs.set(name, next);
      return json(200, { ref: `refs/heads/${name}`, object: { sha: next } });
    }
    return json(404, { message: `Not Found: ${method} ${rest}` });
  }

  return { fetch, api };
}
