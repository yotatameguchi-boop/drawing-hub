// Neon（Postgres）保存。サーバーレスでも Docker でも使える。
//
// Vercel Blob 版と違い、文書の併合をサーバー側の 1 文で行える（jsonb の ||）。
// 読んで直して書き戻す往復が無いので、2人が同時に別の項目を更新しても潰れない。
import pg from "pg";
import crypto from "node:crypto";

export function neonStore(connectionString) {
  // 接続文字列の sslmode/channel_binding は外し、証明書の検証は下の ssl 指定で行う。
  // 両方書くと node-postgres が警告を出すうえ、どちらが効いているか分かりにくい。
  let dsn = connectionString;
  try {
    const u = new URL(connectionString);
    u.searchParams.delete("sslmode");
    u.searchParams.delete("channel_binding");
    dsn = u.toString();
  } catch {}
  const pool = new pg.Pool({
    connectionString: dsn,
    ssl: { rejectUnauthorized: true },   // 証明書を検証する（verify-full 相当）
    max: 3,                       // サーバーレスの1インスタンスが抱える上限
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000
  });
  pool.on("error", (e) => console.error("[neon pool]", e.message));
  const q = (text, params) => pool.query(text, params);

  // コレクションの直下だけを引く。
  // '/' の次の文字が '0' なので [prefix, prefix までの範囲) で索引が効く。
  const childRange = (cp) => [cp + "/", cp + "0"];

  return {
    async getDoc(p) {
      const r = await q("SELECT data FROM docs WHERE path = $1", [p]);
      return r.rows.length ? r.rows[0].data : null;
    },
    async setDoc(p, data) {
      await q(`INSERT INTO docs (path, data) VALUES ($1, $2)
               ON CONFLICT (path) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [p, JSON.stringify(data)]);
    },
    async updateDoc(p, patch) {
      // 既にある項目は残し、渡された項目だけ上書きする（浅い併合）
      await q(`INSERT INTO docs (path, data) VALUES ($1, $2)
               ON CONFLICT (path) DO UPDATE SET data = docs.data || EXCLUDED.data, updated_at = now()`,
        [p, JSON.stringify(patch)]);
    },
    async delDoc(p) {
      await q("DELETE FROM docs WHERE path = $1", [p]);
    },
    async listCol(cp) {
      const [lo, hi] = childRange(cp);
      const r = await q(
        `SELECT path, data FROM docs
          WHERE path >= $1 AND path < $2
            AND strpos(substr(path, length($1) + 1), '/') = 0
          ORDER BY path`, [lo, hi]);
      return r.rows.map(row => ({ id: row.path.slice(lo.length), data: row.data }));
    },
    async putAsset(buf, contentType) {
      const id = crypto.randomBytes(16).toString("hex");
      await q("INSERT INTO assets (id, content_type, size_bytes, bytes) VALUES ($1, $2, $3, $4)",
        [id, contentType, buf.length, buf]);
      return { id, contentType, sizeBytes: buf.length, createdAt: new Date().toISOString() };
    },
    async getAsset(id) {
      const r = await q("SELECT content_type, size_bytes, bytes FROM assets WHERE id = $1", [id]);
      if (!r.rows.length) return null;
      const row = r.rows[0];
      return { contentType: row.content_type, size: row.size_bytes, buffer: row.bytes };
    },
    async listAssets() {
      const r = await q("SELECT id, content_type, size_bytes, created_at FROM assets ORDER BY created_at");
      return r.rows.map(x => ({
        id: x.id, contentType: x.content_type, sizeBytes: x.size_bytes,
        createdAt: x.created_at.toISOString()
      }));
    },
    async delAsset(id) {
      await q("DELETE FROM assets WHERE id = $1", [id]);
    }
  };
}
