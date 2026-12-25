// Supabase Edge Function: student-portal-api — Student / Parent portal and the management's Parent Feedback page. verify_jwt: keep ON.
// Rules: student-service.ts. Student sessions are signed with a key derived from the service key, so no extra secret is needed.
// Parent Feedback uses the payroll password already set for payroll-api (PAYROLL_MODULE_PASSWORD).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createStudentService } from "./student-service.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false }, db: { schema: "app" } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "7200",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (o: unknown) => new Response(JSON.stringify(o), { headers: CORS });
const service = createStudentService(db, { secret: "student-portal:" + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, adminPassword: Deno.env.get("PAYROLL_MODULE_PASSWORD") || "" });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false, error: "POST only" });
  let body: any; try { body = await req.json(); } catch { return reply({ ok: false, error: "Invalid JSON body" }); }
  try {
    const fn = String(body?.fn || ""), args = Array.isArray(body?.args) ? body.args : [], token = (req.headers.get("x-session-token") || "").trim();
    if (!service.adminFunctions.includes(fn)) return reply({ ok: true, data: await service.call(fn, args, token) });
    const { data: who, error } = token ? await db.rpc("whoami", { p_token: token }) : { data: null, error: null };   // staff session
    return reply({ ok: true, data: await service.adminCall(fn, args, error ? null : who) });
  } catch (e) { return reply({ ok: false, error: String((e as any)?.message || e) }); }
});
