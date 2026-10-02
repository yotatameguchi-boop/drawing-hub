// Vercel Blob 保存（サーバーレス用）。
// プロセスをまたいで状態を持てないので、文書は1件につき1 blob にする。
// こうすると同時に別の文書を書いても互いを潰さない（1枚のJSONに全部入れると潰し合う）。
// 非公開ストアなので、読み出しはサーバー側でトークンを付けて取得する。
import { put, list, del, head } from "@vercel/blob";
import crypto from "node:crypto";

const DOC = (p) => `db/${p}.json`;
const FILE = (id) => `files/${id}`;

export function blobStore(token) {
  let BASE = null;                       // 例: https://xxxx.private.blob.vercel-storage.com
  const cache = new Map();               // pathname -> {t, v}  暖まった関数内での読み出しを間引く
  const TTL = 2000;
  const opts = { token, access: "private" };
  const noteBase = (url) => { if (url && !BASE) { try { BASE = new URL(url).origin; } catch {} } };

  async function fetchAuth(url) {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(url, { headers: { authorization: "Bearer " + token } });
      if (r.ok) return r;
      if (r.status !== 404 || i === 2) return null;     // 書いた直後は見えないことがある
      await new Promise(s => setTimeout(s, 120 * (i + 1)));
    }
    return null;
  }
  async function urlOf(pathname) {
    if (BASE) return `${BASE}/${pathname}`;
    try { const h = await head(pathname, opts); noteBase(h.url); return h.downloadUrl || h.url; }
    catch { return null; }
  }
  async function readJson(pathname) {
    const c = cache.get(pathname);
    if (c && Date.now() - c.t < TTL) return c.v;
    const u = await urlOf(pathname);
    if (!u) { cache.set(pathname, { t: Date.now(), v: null }); return null; }
    const r = await fetchAuth(u);
    const v = r ? await r.json().catch(() => null) : null;
    cache.set(pathname, { t: Date.now(), v });
    return v;
  }
  const writeJson = async (pathname, data) => {
    const r = await put(pathname, JSON.stringify(data), {
      ...opts, contentType: "application/json", addRandomSuffix: false, allowOverwrite: true
    });
    noteBase(r.url);
    cache.set(pathname, { t: Date.now(), v: data });
  };

  return {
    async getDoc(p) { return await readJson(DOC(p)); },
    async setDoc(p, data) { await writeJson(DOC(p), data); },
    async updateDoc(p, patch) { await writeJson(DOC(p), { ...((await readJson(DOC(p))) || {}), ...patch }); },
    async delDoc(p) {
      cache.delete(DOC(p));
      try { await del(DOC(p), opts); } catch {}
    },
    async listCol(cp) {
      const prefix = `db/${cp}/`;
      const { blobs } = await list({ ...opts, prefix, limit: 1000 });
      const depth = prefix.split("/").length;          // 直下の文書だけを拾う
      const mine = blobs.filter(b => b.pathname.endsWith(".json") && b.pathname.split("/").length === depth);
      if (mine[0]) noteBase(mine[0].url);
      const out = await Promise.all(mine.map(async b => {
        const r = await fetchAuth(b.downloadUrl || b.url);
        const data = r ? await r.json().catch(() => null) : null;
        return data ? { id: b.pathname.split("/").pop().replace(/\.json$/, ""), data } : null;
      }));
      return out.filter(Boolean);
    },
    async putAsset(buf, contentType) {
      const id = crypto.randomBytes(16).toString("hex");
      const r = await put(FILE(id), buf, { ...opts, contentType, addRandomSuffix: false, allowOverwrite: true });
      noteBase(r.url);
      return { id, contentType, sizeBytes: buf.length, createdAt: new Date().toISOString() };
    },
    async getAsset(id) {
      let h;
      try { h = await head(FILE(id), opts); } catch { return null; }
      noteBase(h.url);
      const r = await fetchAuth(h.downloadUrl || h.url);
      if (!r) return null;
      return { contentType: h.contentType || "application/octet-stream", size: h.size, stream: r.body };
    },
    async listAssets() {
      const { blobs } = await list({ ...opts, prefix: "files/", limit: 1000 });
      return blobs.map(b => ({
        id: b.pathname.split("/").pop(),
        contentType: "application/octet-stream",
        sizeBytes: b.size,
        createdAt: b.uploadedAt
      }));
    },
    async delAsset(id) { try { await del(FILE(id), opts); } catch {} }
  };
}
