// ファイルシステム保存（Docker 用）。1プロセスなので素直にJSONを1枚持つ。
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export async function fsStore(dataDir) {
  const DOCS = path.join(dataDir, "docs.json");
  const BLOBDIR = path.join(dataDir, "blobs");
  const META = path.join(dataDir, "blobs.json");
  await fsp.mkdir(BLOBDIR, { recursive: true });
  const read = async (f, d) => { try { return JSON.parse(await fsp.readFile(f, "utf8")); } catch { return d; } };
  let docs = await read(DOCS, {});
  let meta = await read(META, {});
  let queue = Promise.resolve();
  const persist = (file, obj) => (queue = queue.then(async () => {
    const tmp = file + ".tmp";
    await fsp.writeFile(tmp, JSON.stringify(obj));
    await fsp.rename(tmp, file);
  }).catch(e => console.error("persist failed", e)));

  return {
    async getDoc(p) { return docs[p] || null; },
    async setDoc(p, data) { docs[p] = data; await persist(DOCS, docs); },
    async updateDoc(p, patch) { docs[p] = { ...(docs[p] || {}), ...patch }; await persist(DOCS, docs); },
    async delDoc(p) { delete docs[p]; await persist(DOCS, docs); },
    async listCol(cp) {
      const depth = cp.split("/").length + 1, out = [];
      for (const k of Object.keys(docs)) {
        if (!k.startsWith(cp + "/")) continue;
        const segs = k.split("/");
        if (segs.length === depth) out.push({ id: segs[segs.length - 1], data: docs[k] });
      }
      return out;
    },
    async putAsset(buf, contentType) {
      const id = crypto.randomBytes(16).toString("hex");
      await fsp.writeFile(path.join(BLOBDIR, id), buf);
      meta[id] = { contentType, sizeBytes: buf.length, createdAt: new Date().toISOString() };
      await persist(META, meta);
      return { id, ...meta[id] };
    },
    async getAsset(id) {
      const m = meta[id];
      if (!m) return null;
      const f = path.join(BLOBDIR, id);
      let st; try { st = await fsp.stat(f); } catch { return null; }
      return { contentType: m.contentType, size: st.size, nodeStream: fs.createReadStream(f) };
    },
    async listAssets() { return Object.entries(meta).map(([id, m]) => ({ id, ...m })); },
    async delAsset(id) {
      if (!meta[id]) return;
      delete meta[id];
      await fsp.rm(path.join(BLOBDIR, id), { force: true });
      await persist(META, meta);
    }
  };
}
