// Supabase Edge Function: mi-api — Management Intelligence + weekly verification.
// Same conventions as followup-api (POST {fn,args}, x-session-token -> whoami, {ok,data|error}).
// Server-side authorisation lives in sg-service.ts. Secret MI_CRON_SECRET (function secret) guards the cron entry.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createMiService } from "./mi-service.ts";
import { createRedesignService } from "./redesign-service.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" },
    // QA D-012: a hung database/storage call must fail fast with a clean error instead of holding the request open.
    global: { fetch: (input: any, init: any = {}) => fetch(input, { ...init, signal: init.signal ?? AbortSignal.timeout(30000) }) } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const okJson = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { headers: CORS });
const errJson = (e: string) => new Response(JSON.stringify({ ok: false, error: e }), { headers: CORS });
// Renderer is optional: if the PDF/PPTX libraries cannot load in this runtime the run stops at ANALYSED
// and the GitHub Actions fallback (scripts/mi-render) completes it. See DEPLOYMENT_GUIDE.md.
let render: any = undefined;
try { render = (await import("./render.ts")).renderWeekly; } catch (e) { console.warn("renderer unavailable:", String((e as any)?.message || e)); }
const service = createMiService(db, { render });
// Management Home (redesign): staff presence is read from the existing biometric function with the CALLER's own session token
// (that function enforces Management itself). Any failure is surfaced as "unavailable", never as a value.
const staffFetch = async (fn: string, args: any[], token: string) => {
  const r = await fetch(Deno.env.get("SUPABASE_URL")! + "/functions/v1/staff-attendance-api", {
    method: "POST", signal: AbortSignal.timeout(25000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, apikey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, "x-session-token": token },
    body: JSON.stringify({ fn, args }),
  });
  const j = await r.json().catch(() => null); if (!j?.ok) throw new Error(j?.error || "staff service error"); return j.data;
};
const redesign = createRedesignService(db, { staffFetch });
const HANDLERS: Record<string, (a: any[], w: any) => Promise<any>> = { ...service.handlers, ...redesign.handlers };

function safeEq(a: string, b: string) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return errJson("POST only");
  let body: any; try { body = await req.json(); } catch { return errJson("Invalid JSON body"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return errJson("Invalid request body");
  const h = Object.prototype.hasOwnProperty.call(HANDLERS, body.fn) ? HANDLERS[body.fn] : null;
  if (!h) return errJson("Unknown function: " + body.fn);
  try {
    const cron = req.headers.get("x-cron-secret") || "", secret = Deno.env.get("MI_CRON_SECRET") || "";
    if (body.fn === "miRenderModel" || body.fn === "miStoreReports") {
      if (!secret || !safeEq(cron, secret)) return errJson("Not allowed.");
      return okJson(await h(Array.isArray(body.args) ? body.args : [], { name: "system-cron", role: "System" }));
    }
    // miRunWeek: cron (valid secret header) runs as System; WITHOUT the header it falls through to the normal session check so the
    // Management "Generate now" button works (the handler itself enforces Management). A wrong secret is still refused (QA defect D-005).
    if (body.fn === "miRunWeek" && cron) {
      if (!secret || !safeEq(cron, secret)) return errJson("Not allowed.");
      return okJson(await h([{ requireSchedule: body.args?.[0]?.requireSchedule, weekStart: body.args?.[0]?.weekStart }], { name: "system-cron", role: "System" }));
    }
    const token = (req.headers.get("x-session-token") || "").trim();
    const who = token ? (await db.rpc("whoami", { p_token: token })).data : null;
    if (!who || who.is_active === false) return errJson("Not signed in or session expired.");
    return okJson(await h(Array.isArray(body.args) ? body.args : [], { ...(await service.withId(who)), _token: token }));
  } catch (e) { return errJson(String((e as any)?.message || e)); }
});
