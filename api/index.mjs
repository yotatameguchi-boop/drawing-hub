// Drawing Hub — Vercel の関数エントリ。保存先だけ Blob に差し替える。
import path from "node:path";
import { createHandler } from "../server/core.mjs";
import { blobStore } from "../server/store-blob.mjs";
import { neonStore } from "../server/store-neon.mjs";

const cfg = {
  secret: process.env.SESSION_SECRET || "",
  editorPassword: process.env.EDITOR_PASSWORD || "",
  viewerPassword: process.env.VIEWER_PASSWORD || "",
  aiKey: process.env.ANTHROPIC_API_KEY || "",
  aiModel: process.env.ANTHROPIC_MODEL || "claude-opus-5",
  openAccess: process.env.OPEN_ACCESS || ""
};
// DATABASE_URL があれば Neon、無ければ従来の Vercel Blob
const store = process.env.DATABASE_URL
  ? neonStore(process.env.DATABASE_URL)
  : blobStore(process.env.BLOB_READ_WRITE_TOKEN);

const handler = createHandler({
  store,
  cfg,
  rootDir: path.join(process.cwd())
});
export default function (req, res) {
  if (!cfg.secret || (!cfg.editorPassword && !cfg.openAccess)) {
    res.statusCode = 500;
    return res.end("SESSION_SECRET and EDITOR_PASSWORD must be set in the project's environment variables.");
  }
  return handler(req, res);
}
