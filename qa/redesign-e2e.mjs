// Automated browser tests (Chromium via Playwright) for the redesign: Management Home, My Work (FLN, Spoken English, PET activity), Student profile
// and printable A4 report. Runs against scripts/dev-api.ts (real service code, in-memory SYNTHETIC data with Telugu/Hindi/English names) and the
// static Portal files. No production access. Run from repo root:  node qa/redesign-e2e.mjs      Exit code 1 on any failure.
import fs from "node:fs"; import http from "node:http"; import path from "node:path"; import { spawn, execFileSync } from "node:child_process"; import { createRequire } from "node:module";
const ROOT = new URL("../Portal/", import.meta.url).pathname, OUT = new URL("./out/redesign-e2e/", import.meta.url).pathname; fs.mkdirSync(OUT, { recursive: true });
const { chromium } = createRequire(ROOT + "package.json")("playwright");
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end("nf"); } r.writeHead(200, { "content-type": mime[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" }); fs.createReadStream(f).pipe(r); }).listen(8081);
const api = spawn("npx", ["vite-node", "../scripts/dev-api.ts"], { cwd: ROOT, stdio: "ignore", shell: true, detached: true });
const stop = () => { try { process.kill(-api.pid); } catch {} srv.close(); };
const call = async (fn, args, tok, base = "student-growth-api") => (await fetch("http://localhost:8787/" + base, { method: "POST", headers: { "x-session-token": tok }, body: JSON.stringify({ fn, args }) })).json();
for (let i = 0; i < 60; i++) { try { await call("x", [], "t"); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
const results = []; let cur = "";
const ok = (name, cond, note = "") => { results.push({ name, pass: !!cond }); console.log((cond ? "PASS " : "FAIL ") + name + (cond ? "" : " :: " + note)); };
const USERS = { admin: ["Principal", "Management", {}], c1: ["Sanjana", "Teacher", {}], c2: ["Anusha", "Teacher", {}], pet: ["Spare Teacher", "Teacher", { "Activity Entry": true }], dtp: ["Operator", "DTP", {}], bad: ["Nobody", "Teacher", {}] };
const TOK = { admin: "tok-admin", c1: "tok-c1", c2: "tok-c2", pet: "tok-pet", dtp: "tok-dtp", bad: "tok-invalid" };
const browser = await chromium.launch();
async function open(user, page_, hash = "", { mobile = false, down = false, delay = 0, noSession = false } = {}) {
  const c = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 800 } });
  const errs = [];
  if (!noSession) { const [name, role, permissions] = USERS[user]; await c.addInitScript((s) => { try { sessionStorage.setItem("pv2_devapi", "1"); sessionStorage.setItem("pv2_session", JSON.stringify(s)); } catch {} }, { name, role, permissions, token: TOK[user] }); }
  else await c.addInitScript(() => { try { sessionStorage.setItem("pv2_devapi", "1"); } catch {} });
  if (down || delay) await c.route(/localhost:8787/, async (r) => { if (down) return r.abort("failed"); await new Promise((x) => setTimeout(x, delay)); r.continue(); });
  const p = await c.newPage(); p.on("pageerror", (e) => errs.push(String(e).slice(0, 160))); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|net::ERR|favicon/.test(m.text())) errs.push(m.text().slice(0, 160)); });
  await p.goto(`http://localhost:8081/${page_}.html?devapi=1${hash}`, { waitUntil: "load" }); return { c, p, errs };
}
const text = (p) => p.evaluate(() => (document.querySelector("main") || document.body).innerText);
const settle = (p, ms = 900) => p.waitForTimeout(ms);
const clean = (t) => !/undefined|NaN|\[object|null%/.test(t);
const noOverflow = (p) => p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const uuidOfName = async (q, tok = "tok-admin") => (await call("stuSearch", [{ q }], tok)).data.students[0].uuid;

try {
  // ---------------- Management: navigation, every view, mobile layout ----------------
  { const { c, p, errs } = await open("admin", "management-home"); await settle(p);
    const menu = await p.evaluate(() => document.body.innerText);
    ok("M1 menu: Management Home visible; legacy MI / Weekly Verification / Student Growth hidden", /Management Home/.test(menu) && !/Management Intelligence|Weekly Verification|Student Growth/.test(menu));
    const home = await text(p); ok("M2 home shows exception cards, no undefined/NaN", /Attendance not saved today/.test(home) && /Subjects behind plan/.test(home) && clean(home), home.slice(0, 200));
    ok("M3 unconfirmed exam mapping reads 'Not available', not a guessed zero", /Marks overdue\s*\n?\s*Not available/.test(home.replace(/\n+/g, "\n")), home.slice(0, 300));
    for (const v of ["attendance", "marks", "syllabus", "fees", "teachers", "spoken"]) { await p.evaluate((h) => { location.hash = "#" + h; }, v); await settle(p); const t = await text(p); ok(`M4 view ${v} renders without error text`, t.length > 200 && clean(t) && !/Management only|Not signed in/.test(t), t.slice(0, 160)); }
    // attendance drill-down
    await p.evaluate(() => { location.hash = "#attendance"; }); await settle(p); const rows = p.locator("tr.rd-clk"); const n = await rows.count();
    if (n) { await rows.first().click(); await settle(p, 300); ok("M5 attendance row expands to the missing dates", (await p.locator("tr.rd-det:visible").count()) > 0); } else ok("M5 attendance has rows", false);
    // exam mapping confirmation workflow
    await p.evaluate(() => { location.hash = "#marks"; }); await settle(p); ok("M6 marks asks for the one-time mapping", /confirm how exam names match/i.test(await text(p)));
    await p.click("#mapok"); await settle(p, 1200); ok("M7 after confirming, marks monitoring is available", /Median days|late|entered/i.test(await text(p)) && !/confirm how exam names match/i.test(await text(p)));
    // exam syllabus scope configuration
    await p.evaluate(() => { location.hash = "#syllabus"; }); await settle(p); await p.waitForSelector("#sce");
    const exam = await p.locator("#sce option").nth(1).textContent(); await p.selectOption("#sce", { label: exam }); await p.selectOption("#scc", "6"); await settle(p, 800);
    const sel = p.locator("#scb select").first(); const had = await sel.count();
    if (had) { await sel.selectOption({ index: 3 }); await p.click("#scs"); await settle(p, 1000);
      const g = await call("rdScopeGet", [{ examName: exam, classCode: "6" }], "tok-admin", "mi-api"); ok("M8 exam coverage saved and persisted", g.data.subjects.some((s) => s.lastLessonSort != null), JSON.stringify(g).slice(0, 200));
      await p.selectOption("#sce", { label: exam }); await p.selectOption("#scc", "6"); await settle(p, 800); await p.locator("#scb select").first().selectOption({ index: 0 }); await p.click("#scs"); await settle(p, 800);
      ok("M9 exam coverage can be cleared back to the default", (await call("rdScopeGet", [{ examName: exam, classCode: "6" }], "tok-admin", "mi-api")).data.subjects.every((s) => s.lastLessonSort == null)); } else ok("M8 exam coverage form shows subjects", false);
    // FLN ladder + expected step
    await p.evaluate(() => { location.hash = "#spoken"; }); await settle(p, 1200); const sp = await text(p);
    ok("M10 FLN section explains five steps and the unverified curriculum limitation", /FLN ladder and expected steps/.test(sp) && /not been checked against SCERT/i.test(sp));
    const dd = await call("rdFlnLadder", [], "tok-admin", "mi-api"); ok("M11 ladder has 5 domains x 5 classes x 5 steps", dd.data.domains.length === 5 && dd.data.domains.every((d) => Object.values(d.byClass).every((x) => x.steps.length === 5 && x.steps.every(Boolean))));
    await p.locator("tr.rd-clk").last().click().catch(() => {});
    ok("M12 no console/page errors across the management views", errs.length === 0, errs.join(" | ")); await c.close(); }
  for (const v of ["home", "attendance", "marks", "syllabus", "fees", "teachers", "spoken"]) { const { c, p } = await open("admin", "management-home", "#" + v, { mobile: true }); await settle(p, 1100); ok(`M13 390 px: ${v} has no horizontal scroll`, await noOverflow(p)); if (v === "home") await p.screenshot({ path: OUT + "m-home-390.png" }); await c.close(); }

  // ---------------- Teacher (class in-charge): My Work, FLN baseline then monthly, Spoken English ----------------
  { const { c, p, errs } = await open("c1", "my-work"); await settle(p); const t = await text(p), menu = await p.evaluate(() => document.body.innerText);
    ok("T1 teacher menu: My Work, no Management Home / legacy pages", /My Work/.test(menu) && !/Management Home|Management Intelligence|Weekly Verification/.test(menu));
    ok("T2 My Work lists the FLN and Spoken English tasks for the teacher's own class only", /FLN/.test(t) && /Class 1/.test(t) && !/Class 5/.test(t), t.slice(0, 300));
    await p.evaluate(() => { location.hash = "#fln/1"; }); await settle(p); await p.waitForSelector("#flall");
    await p.click("#flsave"); await settle(p, 400); ok("T3 baseline cannot be saved until every level is set (warning shown, nothing saved)", /Set a level for every child/.test(await p.evaluate(() => document.body.innerText)) && (await call("flnRoster", ["1"], "tok-c1")).data.mode === "BASELINE");
    await p.click("#flall"); await p.locator("button[data-c='FLN-READ'][data-l='L1']").first().click(); await p.click("#flsave"); await settle(p, 1200);
    const prof = await call("flnRoster", ["1"], "tok-c1"); ok("T4 baseline saved: 25 levels, mode becomes MONTHLY, one child below level", prof.data.mode === "MONTHLY" && prof.data.students.filter((s) => s.belowLevel).length === 1, JSON.stringify(prof.data.mode));
    await p.reload(); await settle(p, 1200); const t2 = await text(p); ok("T5 monthly check shows only the below-level child (defaults-then-exceptions)", /Monthly check/.test(t2) && (await p.locator("tr", { has: p.locator("button[data-l]") }).count()) === 1, t2.slice(0, 200));
    await p.locator("button[data-c='FLN-READ'][data-l='L2']").first().click(); await p.click("#flsave"); await settle(p, 1000);
    ok("T6 re-assessment is a new dated record; the earlier one is kept (append-only)", (await call("stuProfile", [await uuidOfName("సాయి కుమార్", "tok-admin")], "tok-admin")).data.foundational.find((f) => f.code === "FLN-READ").baseline === "L1");
    await p.evaluate(() => { location.hash = "#se/1"; }); await settle(p, 1000); await p.waitForSelector("#ssave");
    await p.locator("button[data-l='WORDS']").nth(0).click(); await p.locator("button[data-l='SENTENCES']").nth(1).click(); await p.click("#ssave"); await settle(p, 1000);
    const se = await call("seRoster", ["1"], "tok-c1"); const sp1 = (await call("rdSpokenFln", [], "tok-admin", "mi-api")).data.spoken.rows.find((r) => r.classCode === "1"); ok("T7 Spoken English: two children saved, the other three stay 'not checked' (never Silent); Management sees it", se.ok && sp1.checked === 2 && sp1.notChecked === 3 && !sp1.distribution.SILENT, JSON.stringify(sp1).slice(0, 240));
    ok("T8 no console/page errors in My Work", errs.length === 0, errs.join(" | ")); await c.close(); }
  { const { c, p } = await open("c1", "my-work", "#fln/1", { mobile: true }); await settle(p, 1200); ok("T9 390 px: FLN screen has no horizontal scroll", await noOverflow(p)); await p.screenshot({ path: OUT + "fln-390.png", fullPage: true }); await c.close(); }
  { const { c, p } = await open("c2", "my-work", "#fln/2", { mobile: true }); await settle(p, 1200); ok("T12 390 px: a fresh FLN baseline (five steps per skill, many rows) has no horizontal scroll and 5 step buttons per skill", (await noOverflow(p)) && (await p.locator("button[data-c='FLN-READ']").count()) >= 25, ""); await p.screenshot({ path: OUT + "fln-baseline-390.png" }); await c.close(); }
  { const { c, p } = await open("c2", "my-work", "#fln/5"); await settle(p, 1000); ok("T10 a teacher cannot open FLN for a class they do not run", /do not have the FLN/.test(await text(p))); await c.close(); }
  { const { c, p } = await open("c1", "management-home"); await settle(p, 1000); const t = await text(p); ok("T11 teacher opening Management Home sees the refusal, no data", /for Management only/.test(t) && !/Attendance not saved today|Fee follow/.test(t), t.slice(0, 160)); await c.close(); }

  // ---------------- PET: whole-class activity with exceptions, duplicates, restricted access ----------------
  { const { c, p, errs } = await open("pet", "my-work", "#activity"); await settle(p, 1000); const menu = await p.evaluate(() => document.body.innerText);
    ok("P1 PET menu shows Activity Entry and Student; no Management / assessment pages", /Activity Entry/.test(menu) && /Student/.test(menu) && !/Management Home/.test(menu));
    await p.selectOption("#ac2", "5"); await settle(p, 600); await p.selectOption("#at", "DANCE"); await p.fill("#ae", "Annual day"); await p.click("#aall");
    await p.locator("#achips input").nth(0).uncheck(); ok("P2 whole class selected, one exception removed", /4 selected/.test(await p.locator("#acnt").innerText()));
    await p.click("#asave"); await settle(p, 900); ok("P3 saves for the 4 selected children", /4 profile\(s\) updated/.test(await text(p)), (await text(p)).slice(-200));
    await p.click("#asave"); await settle(p, 900); ok("P4 saving the same group again changes nothing (duplicates skipped)", /4 already had this record/.test(await text(p)));
    const first = await uuidOfName("అనన్య", "tok-admin"); const pr = (await call("stuProfile", [first], "tok-pet")).data; ok("P5 PET sees the profile read-only; the excluded child has no record, the others do", pr.activities.length === 0 && pr.permissions.canRemark === false, JSON.stringify(pr.permissions));
    const other = (await call("actRoster", ["5"], "tok-pet")).data.students[1]; ok("P6 selected child's profile shows the event", (await call("stuProfile", [other.uuid], "tok-admin")).data.activities.some((a) => a.event === "Annual day"));
    ok("P7 PET is refused assessments, remarks and Management data", (await call("flnSave", [{ classCode: "5", entries: [{ uuid: other.uuid, code: "FLN-READ", level: "L2" }] }], "tok-pet")).error && (await call("seSave", [{ classCode: "5", entries: [] }], "tok-pet")).error && (await call("stuSaveRemark", [{ studentUuid: other.uuid, remark: "x" }], "tok-pet")).error && (await call("rdHome", [], "tok-pet", "mi-api")).error);
    ok("P8 no console/page errors in activity entry", errs.length === 0, errs.join(" | ")); await c.close(); }
  { const { c, p } = await open("pet", "my-work", "#activity", { mobile: true }); await settle(p, 1000); ok("P9 390 px: activity entry has no horizontal scroll", await noOverflow(p)); await c.close(); }
  { const { c, p } = await open("c1", "my-work", "#activity"); await settle(p, 1000); ok("P10 a class teacher without the Activity Entry permission cannot use it", /not enabled/.test(await text(p))); await c.close(); }

  // ---------------- Student profile and printable A4 report: Telugu / Hindi / English ----------------
  for (const [label, q] of [["Telugu", "అనన్య"], ["Hindi", "कार्तिक"], ["English", "Zoya"]]) {
    const uuid = await uuidOfName(q); const { c, p, errs } = await open("admin", "student-profile", "#r/" + uuid); await settle(p, 1200);
    const t = await text(p); ok(`S1 ${label}: report shows the name and the three strands`, t.includes(q) && /1\. Academic/.test(t) && /2\. Foundational/.test(t) && /3\. Creative/.test(t), t.slice(0, 200));
    ok(`S2 ${label}: missing data reads 'Not assessed' / 'No record', not a low result`, /Not assessed|No record/.test(t) || /Step \d/.test(t));
    await p.emulateMedia({ media: "print" }); await p.setViewportSize({ width: 794, height: 1123 }); const pdf = OUT + `report-${label}.pdf`; await p.pdf({ path: pdf, format: "A4", printBackground: true });
    const info = execFileSync("pdfinfo", [pdf], { encoding: "utf8" }), txt = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" });
    ok(`S3 ${label}: prints on A4 (1 page) with the name rendered as text`, /Page size:\s+595\.\d+ x 84\d/.test(info) && /Pages:\s+1\b/.test(info) && txt.includes(q), info.split("\n").filter((l) => /Pages|Page size/.test(l)).join(" "));
    ok(`S4 ${label}: print hides the buttons and remark editor`, !/Print \/ save as PDF|Mark as released|Save remark/.test(txt));
    ok(`S5 ${label}: no console/page errors`, errs.length === 0, errs.join(" | ")); await c.close(); }
  { // results appear once recorded; remark + deliberate release; nothing sent
    const uuid = await uuidOfName("అనన్య"); const { c, p } = await open("admin", "student-profile", "#r/" + uuid); await settle(p, 1000);
    await p.fill("#rm", "ఈ విద్యార్థి చాలా చురుకుగా ఉన్నారు. बहुत अच्छा. Very attentive."); await p.click("#rms"); await settle(p, 900);
    const t = await text(p); ok("S6 class in-charge remark (Telugu + Hindi + English) is saved and shown on the report", /చురుకుగా/.test(t) && /बहुत अच्छा/.test(t) && /Very attentive/.test(t));
    await p.click("#rel"); await settle(p, 400); ok("S7 release needs a deliberate confirmation dialog stating that nothing is sent", /Nothing is sent to anyone/.test(await p.locator(".x-dlg").innerText())); await p.click(".x-dlg [data-x]"); ok("S8 cancelling the dialog does not release", !(await call("stuProfile", [uuid], "tok-admin")).data.report.released);
    await p.click("#rel"); await p.click(".x-dlg [data-ok]"); await settle(p, 1200); ok("S9 confirming marks the report released and locks the remark", (await call("stuProfile", [uuid], "tok-admin")).data.report.released === true && (await p.locator("#rm").count()) === 0);
    ok("S10 release without confirm:true is refused by the API", !!(await call("stuReleaseReport", [{ studentUuid: await uuidOfName("Zoya") }], "tok-admin")).error);
    const prof = (await call("stuProfile", [await uuidOfName("సాయి కుమార్")], "tok-admin")).data; ok("S11 FLN results saved earlier appear on the profile with baseline and movement", prof.foundational.find((f) => f.code === "FLN-READ").steps >= 1);
    await c.close(); }
  { const uuid = await uuidOfName("అనన్య"); const { c, p } = await open("admin", "student-profile", "#s/" + uuid, { mobile: true }); await settle(p, 1200); ok("S12 390 px: profile has no horizontal scroll and shows the Telugu name", (await noOverflow(p)) && (await text(p)).includes("అనన్య")); await p.screenshot({ path: OUT + "profile-390.png", fullPage: true }); await c.close(); }
  { const { c, p } = await open("admin", "student-profile"); await settle(p, 800); await p.fill("#q", "రవి"); await p.click("#go"); await settle(p, 900); ok("S13 search finds a Telugu name", /రవి కుమార్/.test(await text(p))); await p.fill("#q", "आरव"); await p.click("#go"); await settle(p, 900); ok("S14 search finds a Hindi name", /आरव/.test(await text(p))); await c.close(); }
  { const { c, p } = await open("c2", "student-profile"); await settle(p, 800); await p.selectOption("#c", { index: 1 }).catch(() => {}); await settle(p, 900); const t = await text(p); ok("S15 a teacher's search lists only their own classes", !/Class 5/.test(t), t.slice(0, 200)); await c.close(); }
  ok("S16 a teacher cannot read a student outside their class (API)", !!(await call("stuProfile", [await uuidOfName("అనన్య")], "tok-c1")).error);

  // ---------------- access control, failure modes, concurrency ----------------
  { const { c, p } = await open("admin", "management-home", "", { noSession: true }); await settle(p, 1000); ok("A1 anonymous visitor is sent to the login page", /login\.html/.test(p.url())); await c.close(); }
  { const { c, p, errs } = await open("bad", "management-home"); await settle(p, 1500); const t = await text(p); ok("A2 an invalid session shows a clear message or the login page, no crash", /login\.html/.test(p.url()) || /session|Not signed in|expired|only/i.test(t), p.url() + t.slice(0, 120)); await c.close(); }
  { const { c, p, errs } = await open("admin", "management-home", "#attendance", { down: true }); await settle(p, 1500); const t = await text(p); ok("A3 API unreachable: the screen shows an error state, not a blank page or exception", t.length > 40 && !/undefined/.test(t) && errs.filter((e) => /TypeError|ReferenceError/.test(e)).length === 0, t.slice(0, 200) + errs.join("|")); await c.close(); }
  { const { c, p } = await open("admin", "management-home", "#fees", { delay: 1200 }); await settle(p, 300); const t = await text(p); ok("A4 slow API shows a loading state first", /Loading/.test(t)); await settle(p, 2500); ok("A5 and then the real result", /Fee follow-up/.test(await text(p)) && !/Loading…/.test(await text(p))); await c.close(); }
  for (const [name, args] of [["stuProfile", ["not-a-uuid"]], ["stuSearch", [{ q: "a" }]], ["flnSave", [{ classCode: "1", entries: "x" }]], ["actSave", [null]], ["seSave", [{}]], ["rdScopeSave", [{ examName: "x", classCode: "zz", items: [] }]]]) {
    const r = await call(name, args, "tok-admin", /^rd/.test(name) ? "mi-api" : "student-growth-api"); ok(`A6 malformed ${name} request returns a clean error (no crash)`, ((r.ok === false && typeof r.error === "string" && !/TypeError|undefined/.test(r.error)) || (name === "stuSearch" && r.ok && r.data.students.length === 0 && /at least 2/.test(r.data.note))), JSON.stringify(r).slice(0, 160)); }
  { const stu = (await call("flnRoster", ["1"], "tok-c1")).data.students[2]; const save = (lv) => call("flnSave", [{ classCode: "1", kind: "MONTHLY", entries: [{ uuid: stu.uuid, code: "FLN-ARITH", level: lv }] }], "tok-c1");
    const rs = await Promise.all(["L1", "L2", "L3", "L4", "L5"].map(save)); const prof = (await call("stuProfile", [stu.uuid], "tok-admin")).data.foundational.find((f) => f.code === "FLN-ARITH");
    ok("A7 five concurrent saves of one assessment never corrupt the chain (every request answered, one current level)", rs.every((r) => r.ok) && prof.status === "ASSESSED" && /^L[1-5]$/.test(prof.level), JSON.stringify(rs.map((r) => r.ok ? r.data.saved + "/" + r.data.unchanged + "/" + r.data.skipped.length : r.error))); }
  { const target = (await call("actRoster", ["5"], "tok-pet")).data.students[3].uuid, one = () => call("actSave", [{ classCode: "5", activityCode: "ATHLETICS", date: "2026-12-03", eventName: "Races", studentUuids: [target] }], "tok-pet");
    const rs = await Promise.all([one(), one(), one()]); const n = (await call("stuProfile", [target], "tok-admin")).data.activities.filter((x) => x.event === "Races").length;
    ok("A8 three concurrent identical activity saves leave exactly one record", rs.every((r) => r.ok) && n === 1, JSON.stringify(rs).slice(0, 240) + " n=" + n); }
} catch (e) { ok("harness: unexpected exception", false, String(e && e.stack || e).slice(0, 400)); }
await browser.close(); stop();
const failed = results.filter((r) => !r.pass); fs.writeFileSync(OUT + "results.json", JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} passed`); process.exit(failed.length ? 1 : 0);
