// Standalone HTTP server for the Ludo & Carrom Real Platform.
//
// Serves the built client (public/) and implements POST /actions with the
// exact envelope the @hatch/space-sdk client expects:
//
//   Request:  POST /actions  { "action": "<name>", "args": {...}, "actionCallId": "<uuid>" }
//   Success:  HTTP 200  { "data": <action response> }
//   Failure:  HTTP 400  { "error": "<Bangla message>" }          (business error)
//             HTTP 400  { "error": "invalid args: <zod issues>" } (bad request)
//             HTTP 404  { "error": "অজানা অ্যাকশন: <name>" }      (unknown action)
//
// The client surfaces the `error` string verbatim when it is a short
// single-line message, so business errors keep their exact Bangla wording.
// Nothing secret is ever logged: only the action name, HTTP status and
// duration — never tokens, passwords or request bodies.

import { randomUUID } from "node:crypto";
import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { ActionError, dispatch } from "./src/actions.js";
import "./src/db.js"; // opens + migrates the SQLite file on import

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const RATE_LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN || 600);

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");

const app = express();
app.set("trust proxy", 1); // behind Railway/Render proxies, req.ip is real
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

// Malformed JSON → JSON error, not Express's default HTML page.
app.use((err, _req, res, next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "invalid JSON" });
  }
  return next(err);
});

// ---- tiny in-memory rate limiter (per IP, per minute) ----
const hits = new Map();
setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [key, times] of hits) {
    if (times.length === 0 || times[times.length - 1] < cutoff) hits.delete(key);
  }
}, 10 * 60_000).unref();
app.use((req, res, next) => {
  if (!RATE_LIMIT_PER_MIN) return next();
  const now = Date.now();
  const key = req.ip || "unknown";
  const windowStart = now - 60_000;
  const times = (hits.get(key) || []).filter((t) => t > windowStart);
  times.push(now);
  hits.set(key, times);
  if (times.length > RATE_LIMIT_PER_MIN) {
    return res
      .status(429)
      .json({ error: "অনেক বেশি রিকোয়েস্ট — একটু পরে আবার চেষ্টা করুন" });
  }
  return next();
});

// The HTML shell must never be cached: after a deploy, every phone must
// fetch the fresh page, or it keeps showing the old UI (e.g. a removed
// Admin Panel row) until its cache expires.
const NO_STORE = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
};

app.get("/healthz", (_req, res) => res.json({ ok: true }));

// ---- standalone admin page (no framework, plain HTML/JS) ----
// Must come before the SPA fallback so /admin never falls through
// to the player shell. The player UI has no admin button or link;
// the admin is reached only by typing /admin after the site address.
app.get(["/admin", "/admin/"], (_req, res) =>
  res.set(NO_STORE).sendFile(join(PUBLIC_DIR, "admin.html")),
);

app.post("/actions", (req, res) => {
  const started = Date.now();
  const body = req.body ?? {};
  const action = typeof body.action === "string" ? body.action : "";
  try {
    if (!action) throw new ActionError(400, "invalid args: []");
    if (body.args !== undefined && (typeof body.args !== "object" || body.args === null || Array.isArray(body.args))) {
      throw new ActionError(400, "invalid args: []");
    }
    const data = dispatch(action, body.args ?? {});
    console.log(
      `[${new Date().toISOString()}] ${action} 200 ${Date.now() - started}ms`,
    );
    return res.json({ data });
  } catch (err) {
    if (err instanceof ActionError) {
      console.log(
        `[${new Date().toISOString()}] ${action || "?"} ${err.status} ${Date.now() - started}ms`,
      );
      return res.status(err.status).json({ error: err.message });
    }
    console.error(`[${new Date().toISOString()}] ${action || "?"} 500`, err);
    return res.status(500).json({ error: "Something went wrong" });
  }
});

// ---- static client (the player UI: adapted v11 HTML file) ----
// HTML is never cached (see NO_STORE above); other assets keep 1h.
app.use(
  express.static(PUBLIC_DIR, {
    index: "index.html",
    maxAge: "1h",
    setHeaders: (res, path) => {
      if (path.endsWith(".html")) res.set(NO_STORE);
    },
  }),
);
// SPA fallback: any other GET that wants HTML gets the app shell.
app.get(/.*/, (req, res, next) => {
  if (req.accepts("html"))
    return res.set(NO_STORE).sendFile(join(PUBLIC_DIR, "index.html"));
  return next();
});

app.listen(PORT, HOST, () => {
  console.log(`Ludo & Carrom server listening on http://${HOST}:${PORT}`);
  console.log(`Actions endpoint: POST /actions — ${randomUUID().slice(0, 8)} boot id`);
});
