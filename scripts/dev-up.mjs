// LOCAL DEV ONLY: one command that starts the synthetic dev API (port 8787) and a static server for Portal/ (port 8080).
// Run from the repo root or Portal/:   node ../scripts/dev-up.mjs   (or: node scripts/dev-up.mjs)
// Nothing here talks to production: the API uses an in-memory database with test fixtures; real login is not used (use the red bar's buttons).
import { spawn } from "node:child_process"; import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), portal = path.join(here, "..", "Portal");
const api = spawn("npx", ["vite-node", "../scripts/dev-api.ts"], { cwd: portal, stdio: "inherit", shell: true });
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => { const f = path.join(portal, decodeURIComponent(q.url.split("?")[0] === "/" ? "/login.html" : q.url.split("?")[0])); if (!f.startsWith(portal) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end("not found"); } r.writeHead(200, { "content-type": mime[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); fs.createReadStream(f).pipe(r); }).listen(8080, "127.0.0.1", () => {
  console.log("\nPortal (synthetic data):");
  for (const p of ["management-intelligence.html", "weekly-verification.html", "student-growth.html"]) console.log("  http://localhost:8080/" + p + "?devapi=1");
  console.log("Use the red bar at the bottom to switch between Management / Teacher 1 / Teacher 2. Ctrl+C stops both servers.\n");
});
const stop = () => { try { api.kill(); } catch {} srv.close(); process.exit(0); }; process.on("SIGINT", stop); process.on("SIGTERM", stop);
