import fs from "node:fs"; import { execFileSync } from "node:child_process";
export const results = []; let suiteName = "x";
export function suite(n) { suiteName = n; }
export async function test(id, title, fn) {
  try { const note = await fn(); results.push({ suite: suiteName, id, title, status: "PASS", note: note || "" }); console.log("PASS", id, title); }
  catch (e) { results.push({ suite: suiteName, id, title, status: "FAIL", note: String(e?.message || e).slice(0, 400) }); console.log("FAIL", id, title, "::", String(e?.message || e).slice(0, 300)); }
}
export function blocked(id, title, why) { results.push({ suite: suiteName, id, title, status: "BLOCKED", note: why }); console.log("BLOCKED", id, title, "::", why); }
export const assert = (c, m) => { if (!c) throw new Error(m || "assertion failed"); };
export const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "not equal") + ": got " + JSON.stringify(a).slice(0, 200) + " want " + JSON.stringify(b).slice(0, 200)); };
export function sql(q) { return execFileSync("psql", ["-h", "127.0.0.1", "-p", "54322", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-q", "-t", "-A", "-F", "|", "-c", q], { env: { ...process.env, PGPASSWORD: "postgres" }, encoding: "utf8" }).trim(); }
export const rows = (q) => sql(q).split("\n").filter(Boolean).map((l) => l.split("|"));
export function save() { fs.mkdirSync(new URL("./out/", import.meta.url), { recursive: true }); fs.writeFileSync(new URL(`./out/${suiteName}.json`, import.meta.url), JSON.stringify(results.filter(r => r.suite === suiteName), null, 1)); const c = results.filter(r => r.suite === suiteName).reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {}); console.log("== SUMMARY", suiteName, JSON.stringify(c)); }
export const expectDenied = (r, re = /Management only|Not signed in|Not allowed|not (one of )?your|assess|only open|no assessment responsibilit/i) => { assert(r.ok === false, "expected a refusal but call succeeded"); assert(re.test(r.error || ""), "unexpected error text: " + r.error); };
