// Drawing Hub — Docker 用の起動口。
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "./core.mjs";
import { fsStore } from "./store-fs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cfg = {
  secret: process.env.SESSION_SECRET || "",
  editorPassword: process.env.EDITOR_PASSWORD || "",
  viewerPassword: process.env.VIEWER_PASSWORD || "",
  aiKey: process.env.ANTHROPIC_API_KEY || "",
  aiModel: process.env.ANTHROPIC_MODEL || "claude-opus-5",
  openAccess: process.env.OPEN_ACCESS || ""
};
if (!cfg.secret) { console.error("SESSION_SECRET is required"); process.exit(1); }
if (!cfg.editorPassword && !cfg.openAccess) { console.error("EDITOR_PASSWORD is required"); process.exit(1); }

const DATA = process.env.DATA_DIR || "/data";
const PORT = +(process.env.PORT || 8080);
const handler = createHandler({ store: await fsStore(DATA), cfg, rootDir: ROOT });
http.createServer(handler).listen(PORT, () => console.log(`Drawing Hub listening on :${PORT} (data: ${DATA})`));
