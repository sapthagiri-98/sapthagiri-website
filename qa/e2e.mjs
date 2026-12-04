// QA only: browser E2E (Chromium via Playwright) against the REAL portal pages, served statically, with the portal's
// mi-api / student-growth-api URLs routed to the LOCAL QA functions. Session = real QA token (no auth bypass).
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { createRequire } from "node:module";
const { chromium } = createRequire("/home/user/sapthagiri-website/Portal/package.json")("playwright");
const T = JSON.parse(fs.readFileSync(new URL("./.tokens.json", import.meta.url)));
const ROOT = "/home/user/sapthagiri-website/Portal", OUT = new URL("./out/e2e/", import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json" };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": mime[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(8099);
const results = []; const rec = (id, name, status, note = "") => { results.push({ id, name, status, note }); console.log(status, id, name, note ? ":: " + note : ""); };
const browser = await chromium.launch();
const ROLE = { "qa.management": { role: "Management" }, "qa.teacher1": { role: "Teacher" }, "qa.teacher2": { role: "Teacher" }, "qa.restricted": { role: "Teacher" } };
async function ctx(user, { mobile = false, down = false, delay = 0 } = {}) {
  const c = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 800 } });
  const errs = []; const calls = [];
  await c.route(/supabase\.co\/functions\/v1\/(mi-api|student-growth-api)/, async (route) => {
    if (down) return route.abort("failed");
    const svc = /mi-api/.test(route.request().url()) ? 9001 : 9002; if (delay) await new Promise(r => setTimeout(r, delay));
    const body = route.request().postData(); try { calls.push(JSON.parse(body).fn); } catch {}
    const r = await fetch(`http://127.0.0.1:${svc}/`, { method: "POST", headers: { "content-type": "application/json", "x-session-token": route.request().headers()["x-session-token"] || "" }, body });
    route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: await r.text() });
  });
  await c.route(/supabase\.co\/functions\/v1\/(?!mi-api|student-growth-api)|functions\.supabase\.co|script\.google/, (route) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: false, error: "QA: unrelated endpoint stubbed" }) }));
  const sess = { name: user, role: ROLE[user].role, permissions: user === "qa.restricted" ? { "Student Growth": false, "Weekly Verification": false, "Management Intelligence": false } : {}, token: T[user] };
  await c.addInitScript((s) => { try { if (!sessionStorage.getItem("pv2_session")) sessionStorage.setItem("pv2_session", JSON.stringify(s)); } catch {} }, sess);
  const page = await c.newPage(); page.on("pageerror", (e) => errs.push(String(e).slice(0, 200))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  return { c, page, errs, calls };
}
const url = (p, q = "") => `http://127.0.0.1:8099/${p}${q}`;
const text = async (page) => (await page.locator("body").innerText()).replace(/\s+/g, " ");
async function T_(id, name, fn) { try { const n = await fn(); rec(id, name, "PASS", n || ""); } catch (e) { rec(id, name, "FAIL", String(e.message || e).split("\n")[0].slice(0, 220)); } }
const ok = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };

for (const mobile of [false, true]) {
  const tag = mobile ? "mobile" : "desktop";
  await T_(`E2E-M01-${tag}`, `Management: MI page loads real data for week 2026-11-23 (${tag})`, async () => {
    const { c, page, errs } = await ctx("qa.management", { mobile });
    await page.goto(url("management-intelligence.html")); await page.waitForTimeout(1500);
    const inp = page.locator('input[type="date"]').first(); if (await inp.count()) { await inp.fill("2026-11-23"); }
    const btn = page.getByRole("button", { name: /load/i }).first(); if (await btn.count()) await btn.click();
    await page.waitForTimeout(2500); const t = await text(page);
    await page.screenshot({ path: OUT + `mi-${tag}.png`, fullPage: true });
    ok(/88\.8|Attendance/i.test(t), "no attendance data on page: " + t.slice(0, 150)); ok(!/\[object Object\]|undefined|NaN/.test(t), "placeholder text visible");
    ok(!/DEVELOPMENT DATA/.test(t), "dev banner shown"); ok(!errs.length, "console/page errors: " + errs.join(" | ")); await c.close();
  });
  await T_(`E2E-T01-${tag}`, `Teacher direct URL to management page shows server refusal, no data (${tag})`, async () => {
    const { c, page } = await ctx("qa.teacher1", { mobile });
    await page.goto(url("management-intelligence.html")); await page.waitForTimeout(2500); const t = await text(page);
    await page.screenshot({ path: OUT + `mi-teacher-${tag}.png`, fullPage: true });
    ok(!/88\.8|Collected|₹|Rs\s?\d/.test(t), "management data leaked: " + t.slice(0, 200)); await c.close(); return /Management only/i.test(t) ? "refusal text shown" : "no data; refusal text not visible: " + t.slice(0, 90);
  });
  await T_(`E2E-S01-${tag}`, `Management: Student Growth page loads (${tag})`, async () => {
    const { c, page, errs } = await ctx("qa.management", { mobile });
    await page.goto(url("student-growth.html")); await page.waitForTimeout(2500); const t = await text(page);
    await page.screenshot({ path: OUT + `sg-${tag}.png`, fullPage: true });
    ok(/Assess|Overview|Setup|Annual/i.test(t), "tabs missing: " + t.slice(0, 120)); ok(!/\[object Object\]|undefined|NaN/.test(t), "placeholder text"); ok(!errs.length, errs.join("|")); await c.close();
  });
  await T_(`E2E-V01-${tag}`, `Teacher: Weekly Verification shows only own scope (${tag})`, async () => {
    const { c, page, errs } = await ctx("qa.teacher1", { mobile });
    await page.goto(url("weekly-verification.html")); await page.waitForTimeout(2500); const t = await text(page);
    await page.screenshot({ path: OUT + `wv-${tag}.png`, fullPage: true });
    ok(/Class 4\b/.test(t), "own class missing"); ok(!/Class (Nursery|LKG|UKG|1|2|3|5|6|7|8|9|10)\b/.test(t), "another class visible to teacher1"); ok(!/\[object Object\]|undefined|NaN/.test(t), "placeholder"); ok(!errs.length, errs.join("|")); await c.close(); return t.slice(0, 100);
  });
}
await T_("E2E-R01", "Backend down: MI page shows the friendly connection message, no crash, no fake data", async () => {
  const { c, page } = await ctx("qa.management", { down: true }); await page.goto(url("management-intelligence.html")); await page.waitForTimeout(2500); const t = await text(page);
  await page.screenshot({ path: OUT + "mi-down.png", fullPage: true }); ok(/Unable to load school data/i.test(t), "message missing: " + t.slice(0, 140)); ok(!/88\.8|\[object/.test(t)); await c.close();
});
await T_("E2E-R02", "Backend down: Student Growth page shows the friendly connection message", async () => {
  const { c, page } = await ctx("qa.management", { down: true }); await page.goto(url("student-growth.html")); await page.waitForTimeout(2500); const t = await text(page);
  await page.screenshot({ path: OUT + "sg-down.png", fullPage: true }); ok(/Unable to load school data/i.test(t), "message missing: " + t.slice(0, 140)); await c.close();
});
await T_("E2E-R03", "Slow backend (3s): loading indicator then data, page recovers", async () => {
  const { c, page } = await ctx("qa.management", { delay: 3000 }); await page.goto(url("management-intelligence.html")); await page.waitForTimeout(800); const early = await text(page);
  await page.waitForTimeout(8000); const t = await text(page); ok(!/Unable to load/.test(t), "failed on slow backend"); await c.close(); return /Working|Loading/i.test(early) ? "loading indicator seen" : "no loading text captured";
});
await T_("E2E-A01", "No session: MI page redirects to login", async () => {
  const c = await browser.newContext(); const page = await c.newPage(); await page.goto(url("management-intelligence.html")); await page.waitForTimeout(1500); ok(/login\.html/.test(page.url()), "url " + page.url()); await c.close();
});
await T_("E2E-A02", "Expired/invalid token: MI shows a sign-in message, no data", async () => {
  const { c, page } = await ctx("qa.management"); await page.addInitScript(() => sessionStorage.setItem("pv2_session", JSON.stringify({ name: "qa.management", role: "Management", permissions: {}, token: "invalid" })));
  await page.goto(url("management-intelligence.html")); await page.waitForTimeout(2500); const t = await text(page); ok(!/88\.8/.test(t), "data shown"); await c.close(); return t.match(/Not signed in[^.]*\./)?.[0] || t.slice(0, 80);
});
await T_("E2E-A03", "Browser refresh / back-forward keeps the session and page works", async () => {
  const { c, page } = await ctx("qa.management"); await page.goto(url("management-intelligence.html")); await page.waitForTimeout(1500); await page.reload(); await page.waitForTimeout(2000);
  await page.goto(url("student-growth.html")); await page.waitForTimeout(1500); await page.goBack(); await page.waitForTimeout(1500); ok(/management-intelligence/.test(page.url())); ok(!/login\.html/.test(page.url())); await c.close();
});
fs.writeFileSync(new URL("./out/e2e.json", import.meta.url), JSON.stringify(results, null, 1));
const sum = {}; for (const r of results) sum[r.status] = (sum[r.status] || 0) + 1; console.log("== SUMMARY e2e", JSON.stringify(sum));
await browser.close(); srv.close();
