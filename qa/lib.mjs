import fs from "node:fs";
export const PORT = { mi: 9001, sg: 9002 };
export const T = JSON.parse(fs.readFileSync(new URL("./.tokens.json", import.meta.url)));
export async function call(svc, fn, args = [], token, extraHeaders = {}) {
  const h = { "Content-Type": "application/json", ...extraHeaders }; if (token) h["x-session-token"] = token;
  const r = await fetch(`http://127.0.0.1:${PORT[svc]}/`, { method: "POST", headers: h, body: JSON.stringify({ fn, args }) });
  const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = { ok: false, error: "NON-JSON: " + text.slice(0, 120) }; }
  return { status: r.status, ...j };
}
export const mgmt = () => T["qa.management"], t1 = () => T["qa.teacher1"], t2 = () => T["qa.teacher2"];
