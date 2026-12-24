// Supabase Edge Function: student-portal-api — Student / Parent portal. READ ONLY; rules in student-service.ts. verify_jwt: keep ON.
// NOT ENABLED until both secrets exist: STUDENT_PORTAL_SECRET (long random text that signs sessions) and STUDENT_PORTAL_PASSWORD.
// Before real use, replace the one shared password with a password per student: student IDs are easy to guess.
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
const service = createStudentService(db, { secret: Deno.env.get("STUDENT_PORTAL_SECRET") || "", password: Deno.env.get("STUDENT_PORTAL_PASSWORD") || "" });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false, error: "POST only" });
  let body: any; try { body = await req.json(); } catch { return reply({ ok: false, error: "Invalid JSON body" }); }
  try {
    return reply({ ok: true, data: await service.call(String(body?.fn || ""), Array.isArray(body?.args) ? body.args : [], req.headers.get("x-session-token") || "") });
  } catch (e) { return reply({ ok: false, error: String((e as any)?.message || e) }); }
});
