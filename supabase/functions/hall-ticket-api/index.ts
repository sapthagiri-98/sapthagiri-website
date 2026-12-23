// Supabase Edge Function: hall-ticket-api — returns the principal's signature for printing hall tickets.
// The image lives only in app.system_settings (key HallTicketPrincipalSign); never put it in this repository or on the website.
// Management sign-in required. Read-only. verify_jwt: keep ON.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false }, db: { schema: "app" } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-session-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: CORS });
const fail = (error: string) => reply({ ok: false, error });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST only");
  let body: any; try { body = await req.json(); } catch { return fail("Invalid JSON body"); }
  if (body?.fn !== "hallTicketGetSign") return fail("Unknown function");
  const token = (req.headers.get("x-session-token") || "").trim();
  const { data: who, error: whoError } = token ? await db.rpc("whoami", { p_token: token }) : { data: null, error: null };
  if (whoError || !who || who.is_active === false) return fail("Not signed in or session expired.");
  if (who.role !== "Management") return fail("Only management can print hall tickets.");
  const { data, error } = await db.from("system_settings").select("value").eq("key", "HallTicketPrincipalSign").maybeSingle();
  if (error || !data?.value) return fail("The principal's signature could not be loaded.");
  return reply({ ok: true, data: data.value });
});
