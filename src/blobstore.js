// 記事・返信・写真の中身を sha で取ってくる。一度取ったものは端末の中にとっておく。
// git の blob は中身で sha が決まるので、同じ sha の中身は変わらない。期限なしでとっておける。

import { parseEntry } from './names.js';

// テストや Cache Storage が使えないときの入れ物
export function memoryCache() {
  const m = new Map();
  return {
    async get(key) {
      return m.has(key) ? m.get(key).slice(0) : undefined;
    },
    async put(key, buf) {
      m.set(key, buf.slice(0));
    },
    size: () => m.size,
  };
}

// ブラウザの Cache Storage を使う入れ物。トークンは入れない
export function cacheStorageCache(caches, name = 'home-sns-blobs-v1') {
  const url = (sha) => `https://home-sns.invalid/blob/${sha}`;
  let opened;
  const open = () => (opened ||= caches.open(name));
  return {
    async get(sha) {
      const c = await open();
      const res = await c.match(url(sha));
      return res ? res.arrayBuffer() : undefined;
    },
    async put(sha, buf) {
      const c = await open();
      await c.put(url(sha), new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }));
    },
  };
}

export function createBlobStore(gh, cache) {
  const inflight = new Map();
  async function bytes(sha) {
    const hit = await cache.get(sha);
    if (hit) return hit;
    if (inflight.has(sha)) return inflight.get(sha);
    const p = (async () => {
      const buf = await gh.getBlobRaw(sha);
      await cache.put(sha, buf);
      return buf;
    })();
    inflight.set(sha, p);
    try {
      return await p;
    } finally {
      inflight.delete(sha);
    }
  }
  return {
    bytes,
    async entry(sha) {
      const buf = await bytes(sha);
      return parseEntry(new TextDecoder().decode(buf));
    },
  };
}

// 並列の数を絞って順に処理する
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}
