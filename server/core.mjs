// Drawing Hub — リクエスト処理の本体。
// 保存先（ファイルシステム / Vercel Blob）は store として外から渡す。
// Docker も Vercel も Node の (req,res) なので、同じハンドラをそのまま使える。
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";

const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
export function validPath(p, wantDoc) {
  if (typeof p !== "string" || !p || p.length > 1000) return null;
  const segs = p.split("/");
  if (segs.length > 16) return null;
  for (const s of segs) if (!SEG.test(s) || s === "." || s === "..") return null;
  if (wantDoc != null && (segs.length % 2 === 0) !== wantDoc) return null;
  return segs;
}
// 非公開の工事は vault/ 以下に置く。編集権限が無ければ存在しないものとして扱う。
const needsEditor = (p) => p === "vault" || p.startsWith("vault/");
const canRead = (p, role) => !needsEditor(p) || role === "editor";

const json = (res, code, obj) => {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": b.length });
  res.end(b);
};
const text = (res, code, s, type = "text/plain; charset=utf-8") => {
  const b = Buffer.from(s);
  res.writeHead(code, { "content-type": type, "content-length": b.length });
  res.end(b);
};
function body(req, limit) {
  return new Promise((ok, ng) => {
    const chunks = []; let n = 0;
    req.on("data", c => { n += c.length; if (n > limit) { ng(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => ok(Buffer.concat(chunks)));
    req.on("error", ng);
  });
}
const LOGIN_PAGE = (err) => `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Drawing Hub</title>
<style>:root{color-scheme:light dark;--bg:#F1F2F6;--card:#fff;--ink:#131C28;--ink3:#8593A4;--line:#D2D9E3;--accent:#234B85}
@media(prefers-color-scheme:dark){:root{--bg:#0B0E13;--card:#171D26;--ink:#E5EBF3;--ink3:#6B7A8D;--line:#2B3441;--accent:#7FA8E8}}
body{background:var(--bg);color:var(--ink);margin:0;min-height:100dvh;display:grid;place-items:center;
font-family:-apple-system,"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif;padding:20px}
form{background:var(--card);border-radius:16px;padding:26px;width:min(380px,100%);
box-shadow:0 1px 2px rgba(19,28,40,.06),0 8px 24px rgba(19,28,40,.08)}
h1{font-size:20px;margin:0 0 4px}p{color:var(--ink3);font-size:13px;margin:0 0 18px;line-height:1.7}
input{width:100%;padding:11px 13px;border:1px solid var(--line);border-radius:9px;background:transparent;
color:inherit;font-size:16px;box-sizing:border-box}
button{width:100%;margin-top:12px;padding:12px;border:0;border-radius:9px;background:var(--accent);
color:#fff;font-size:15px;font-weight:500;cursor:pointer}
.err{color:#BC3B2B;font-size:13px;margin-top:10px}</style></head><body>
<form method="post" action="/api/login">
<h1>Drawing Hub</h1><p>合言葉を入力してください。編集用の合言葉なら図面の取り込みとプライベートな工事の閲覧ができます。</p>
<input type="password" name="password" placeholder="合言葉" autofocus required>
<button type="submit">開く</button>${err ? '<div class="err">合言葉が違います。</div>' : ""}</form></body></html>`;

// OPEN_ACCESS を editor / viewer にすると、合言葉を聞かずに全員をその権限として扱う。
// 人に試してもらう期間だけの一時設定。URL を知っていれば誰でも読み書きできる状態になる。
const OPEN_ROLE = (v) => (["editor", "viewer"].includes((v || "").trim()) ? v.trim() : null);

export function createHandler({ store, cfg, rootDir }) {
  const openRole = OPEN_ROLE(cfg.openAccess);
  if (openRole) console.warn(`[Drawing Hub] OPEN_ACCESS=${openRole} — 合言葉なしで誰でも利用できます`);
  const ROOT = rootDir || process.cwd();
  const MAX_ASSET = 20 * 1024 * 1024;
  const pageCache = {};

  const sign = (role) => {
    const b = `${role}.${Date.now()}`;
    const mac = crypto.createHmac("sha256", cfg.secret).update(b).digest("base64url");
    return `${Buffer.from(b).toString("base64url")}.${mac}`;
  };
  const verify = (cookie) => {
    if (!cookie) return null;
    const [b, mac] = cookie.split(".");
    if (!b || !mac) return null;
    let bodyStr;
    try { bodyStr = Buffer.from(b, "base64url").toString("utf8"); } catch { return null; }
    const want = crypto.createHmac("sha256", cfg.secret).update(bodyStr).digest("base64url");
    const x = Buffer.from(mac), y = Buffer.from(want);
    if (x.length !== y.length || !crypto.timingSafeEqual(x, y)) return null;
    const [role, ts] = bodyStr.split(".");
    if (!["editor", "viewer"].includes(role)) return null;
    if (Date.now() - +ts > 1000 * 60 * 60 * 24 * 30) return null;
    return role;
  };
  const roleOf = (req) => {
    const raw = req.headers.cookie || "";
    const hit = raw.split(";").map(s => s.trim()).find(s => s.startsWith("dh="));
    return hit ? verify(decodeURIComponent(hit.slice(3))) : null;
  };
  const eq = (a, b) => {
    if (!a || !b) return false;
    const x = crypto.createHash("sha256").update(a).digest();
    const y = crypto.createHash("sha256").update(b).digest();
    return crypto.timingSafeEqual(x, y);
  };
  async function page(file) {
    if (!pageCache[file]) {
      let inner = null;
      for (const base of [ROOT, process.cwd(), path.join(process.cwd(), "..")]) {
        try { inner = await fsp.readFile(path.join(base, file), "utf8"); break; } catch {}
      }
      if (inner == null) throw new Error("page not found: " + file);
      pageCache[file] = `<!doctype html>
<html lang="ja"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>:root{color-scheme:light dark}body{margin:0;font:14px system-ui,sans-serif;background:#fafafa}
img{max-width:100%}[hidden]{display:none!important}</style>
<script src="/claude-shim.js"></script>
</head><body>
${inner}
</body></html>`;
    }
    return pageCache[file];
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, "http://x");
      const p = url.pathname;
      const role = openRole || roleOf(req);

      if (p === "/claude-shim.js") {
        let js = null;
        for (const base of [ROOT, process.cwd()]) {
          try { js = await fsp.readFile(path.join(base, "server", "shim.js")); break; } catch {}
        }
        if (!js) return text(res, 500, "shim missing");
        res.writeHead(200, { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-cache" });
        return res.end(js);
      }
      if (p === "/healthz") return text(res, 200, "ok");

      if (p === "/api/login" && req.method === "POST") {
        const raw = (await body(req, 4096)).toString();
        let pw = new URLSearchParams(raw).get("password");
        if (!pw) { try { pw = JSON.parse(raw).password; } catch { pw = ""; } }
        let r = null;
        if (eq(pw, cfg.editorPassword)) r = "editor";
        else if (cfg.viewerPassword && eq(pw, cfg.viewerPassword)) r = "viewer";
        if (!r) {
          if ((req.headers.accept || "").includes("application/json")) return json(res, 401, { error: "bad_password" });
          return text(res, 401, LOGIN_PAGE(true), "text/html; charset=utf-8");
        }
        res.writeHead(303, {
          "set-cookie": `dh=${encodeURIComponent(sign(r))}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`,
          location: "/"
        });
        return res.end();
      }
      if (p === "/api/logout") {
        res.writeHead(303, { "set-cookie": "dh=; Path=/; Max-Age=0", location: "/" });
        return res.end();
      }

      if (!role) {
        if (p === "/" || p === "/guide" || p === "/login")
          return text(res, 200, LOGIN_PAGE(false), "text/html; charset=utf-8");
        return json(res, 401, { error: "not_authenticated" });
      }

      if (p === "/") return text(res, 200, await page("index.html"), "text/html; charset=utf-8");
      if (p === "/guide") return text(res, 200, await page("guide.html"), "text/html; charset=utf-8");
      if (p === "/api/me") return json(res, 200, {
        role, open: !!openRole,
        caps: { db: true, assets: role === "editor", downloads: true, sample: !!cfg.aiKey }
      });

      /* ---- 文書ストア ---- */
      if (p === "/api/db/doc") {
        const dp = url.searchParams.get("path") || "";
        if (!validPath(dp, true)) return json(res, 400, { code: "invalid_argument", message: "bad path" });
        if (req.method === "GET") {
          if (!canRead(dp, role)) return json(res, 200, { exists: false });
          const d = await store.getDoc(dp);
          return json(res, 200, d ? { exists: true, data: d } : { exists: false });
        }
        if (req.method === "POST") {
          if (!canRead(dp, role)) return json(res, 403, { code: "invalid_argument", message: "not permitted" });
          const { op, data } = JSON.parse((await body(req, 2 * 1024 * 1024)).toString() || "{}");
          if (op === "delete") await store.delDoc(dp);
          else if (op === "update") await store.updateDoc(dp, data || {});
          else await store.setDoc(dp, data || {});
          return json(res, 200, { ok: true });
        }
      }
      if (p === "/api/db/col") {
        const cp = url.searchParams.get("path") || "";
        if (!validPath(cp, false)) return json(res, 400, { code: "invalid_argument", message: "bad path" });
        if (req.method === "GET") {
          if (!canRead(cp, role)) return json(res, 200, { docs: [] });
          return json(res, 200, { docs: await store.listCol(cp) });
        }
        if (req.method === "POST") {
          if (!canRead(cp, role)) return json(res, 403, { code: "invalid_argument", message: "not permitted" });
          const { data } = JSON.parse((await body(req, 2 * 1024 * 1024)).toString() || "{}");
          const id = crypto.randomBytes(10).toString("hex");
          await store.setDoc(`${cp}/${id}`, data || {});
          return json(res, 200, { id });
        }
      }

      /* ---- ファイル ---- */
      if (p.startsWith("/_blob/")) {
        const id = p.slice(7);
        if (!/^[0-9a-f]{32}$/.test(id)) return text(res, 404, "not found");
        const a = await store.getAsset(id);
        if (!a) return text(res, 404, "not found");
        res.writeHead(200, {
          "content-type": a.contentType,
          ...(a.size ? { "content-length": a.size } : {}),
          "cache-control": "private, max-age=31536000, immutable"
        });
        if (a.stream) return Readable.fromWeb(a.stream).pipe(res);
        if (a.nodeStream) return a.nodeStream.pipe(res);
        return res.end(a.buffer);
      }
      if (p === "/api/assets" && req.method === "GET") {
        const list = await store.listAssets();
        return json(res, 200, {
          assets: list.map(a => ({ ...a, url: "/_blob/" + a.id })),
          usage: { files: list.length, bytes: list.reduce((n, a) => n + a.sizeBytes, 0), maxFiles: 10000, maxBytes: 5e9 }
        });
      }
      if (p === "/api/assets" && req.method === "POST") {
        if (role !== "editor") return json(res, 403, { code: "not_granted", message: "editor only" });
        const ct = (req.headers["content-type"] || "application/octet-stream").split(";")[0].trim();
        let buf;
        try { buf = await body(req, MAX_ASSET); } catch { return json(res, 413, { code: "too_large", message: "over 20MB" }); }
        if (!buf.length) return json(res, 400, { code: "invalid_request", message: "empty" });
        const a = await store.putAsset(buf, ct);
        return json(res, 200, { ...a, url: "/_blob/" + a.id });
      }
      if (p.startsWith("/api/assets/") && req.method === "DELETE") {
        if (role !== "editor") return json(res, 403, { code: "not_granted", message: "editor only" });
        await store.delAsset(p.slice(12));
        return json(res, 200, { ok: true });
      }

      /* ---- AI ---- */
      if (p === "/api/sample" && req.method === "POST") {
        if (!cfg.aiKey) return json(res, 503, { code: "not_granted", message: "no api key" });
        const { prompt, image, imageType, tier } = JSON.parse((await body(req, 25 * 1024 * 1024)).toString() || "{}");
        const content = [];
        if (image) content.push({ type: "image", source: { type: "base64", media_type: imageType || "image/jpeg", data: image } });
        content.push({ type: "text", text: String(prompt || "") });
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": cfg.aiKey, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({ model: cfg.aiModel, max_tokens: tier === "quick" ? 1200 : 4000, messages: [{ role: "user", content }] })
        });
        if (!r.ok) {
          console.error("anthropic", r.status, (await r.text()).slice(0, 300));
          return json(res, 502, { code: r.status === 429 ? "rate_limited" : "unavailable", message: "ai call failed" });
        }
        const j = await r.json();
        return json(res, 200, { text: (j.content || []).filter(b => b.type === "text").map(b => b.text).join("") });
      }

      return text(res, 404, "not found");
    } catch (e) {
      console.error(e);
      if (res.headersSent) return;
      // 保管領域そのものが落ちているときは、それと分かる形で返す。
      // 画面側はこのコードを見て「保管領域が停止しています」と出す。
      const kind = String((e && e.name) || "") + " " + String((e && e.message) || "");
      if (/Blob|blob|store/i.test(kind)) {
        return json(res, 503, { code: "storage_unavailable", message: "図面の保管領域に接続できません" });
      }
      json(res, 500, { error: "server_error", code: "server_error", message: "サーバー側で処理に失敗しました" });
    }
  };
}
export { fs };
