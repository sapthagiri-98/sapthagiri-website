// Supabase Edge Function: fln-api — Foundational Literacy and Numeracy audit (Nursery to Class 9).
// Rules: fln-engine.ts · question bank: fln-bank.ts · access and saving: fln-service.ts. verify_jwt: keep ON.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { createFlnService } from "./fln-service.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (o: unknown) => new Response(JSON.stringify(o), { headers: CORS });
const service = createFlnService(db);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ ok: false, error: "POST only" });
  let body: any; try { body = await req.json(); } catch { return reply({ ok: false, error: "Invalid JSON body" }); }
  const fn = String(body?.fn || "");
  if (!Object.prototype.hasOwnProperty.call(service.handlers, fn)) return reply({ ok: false, error: "Unknown function" });
  try {
    const token = (req.headers.get("x-session-token") || "").trim();
    const { data: who, error } = token ? await db.rpc("whoami", { p_token: token }) : { data: null, error: null };
    if (error || !who || who.is_active === false) return reply({ ok: false, error: "Not signed in or session expired." });
    return reply({ ok: true, data: await service.handlers[fn](Array.isArray(body.args) ? body.args : [], who) });
  } catch (e) { return reply({ ok: false, error: String((e as any)?.message || e) }); }
});
