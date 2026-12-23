// Supabase Edge Function: hall-ticket-api — what the Hall Tickets tab needs beyond exams-api. Read-only.
//  hallTicketGetSign: the principal's signature. The image lives only in app.system_settings
//    (key HallTicketPrincipalSign); never put it in this repository or on the website.
//  hallTicketLongAbsent: enrolled students absent without a break for 30+ days, so their ticket can be left out to save paper.
// Management sign-in required. verify_jwt: keep ON.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { longAbsent } from "./long-absent.ts";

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

async function rows(q: any): Promise<any[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data || [];
}
const canon = (c: unknown) => String(c ?? "").toUpperCase().replace("GRADE", "").replace("CLASS", "").trim().replace(/\.0$/, "");
const chunk = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function getLongAbsent(classes: unknown) {
  const want = new Set((Array.isArray(classes) ? classes : []).map(canon));
  const year = (await rows(db.from("system_settings").select("value").eq("key", "CurrentYear")))[0]?.value || "2026-27";
  const uuids = (await rows(db.from("student_enrollments").select("student_uuid, class").eq("academic_year", year).is("leaving_date", null)))
    .filter((e) => want.has(canon(e.class))).map((e) => e.student_uuid);
  const latest = (await rows(db.from("attendance_records").select("att_date").order("att_date", { ascending: false }).limit(1)))[0]?.att_date;
  if (!uuids.length || !latest) return [];
  // Anyone present in the last week is fine; only the few left need their own history read.
  const week = new Date(Date.parse(latest) - 6 * 864e5).toISOString().slice(0, 10);
  const seen = new Set((await Promise.all(chunk(uuids, 40).map((ids) =>
    rows(db.from("attendance_records").select("student_uuid").in("student_uuid", ids).eq("status", "P").gte("att_date", week).limit(1000))))).flat().map((r) => r.student_uuid));
  const found = (await Promise.all(uuids.filter((u) => !seen.has(u)).map(async (u) => {
    const last = (await rows(db.from("attendance_records").select("att_date").eq("student_uuid", u).eq("status", "P").order("att_date", { ascending: false }).limit(1)))[0]?.att_date || "";
    let q = db.from("attendance_records").select("att_date").eq("student_uuid", u).eq("status", "A");
    if (last) q = q.gt("att_date", last);
    const absent = (await rows(q.order("att_date", { ascending: false }).limit(1000))).map((r) => r.att_date);
    const hit = longAbsent(last, absent, latest);
    return hit && { uuid: u, ...hit };
  }))).filter(Boolean) as any[];
  if (!found.length) return [];
  const ids = await rows(db.from("students").select("student_uuid, student_id").in("student_uuid", found.map((f) => f.uuid)));
  return found.map((f) => ({ ...f, id: ids.find((s) => s.student_uuid === f.uuid)?.student_id ?? "" }));
}

const FNS: Record<string, (a: any[]) => Promise<unknown>> = {
  hallTicketGetSign: async () => {
    const v = (await rows(db.from("system_settings").select("value").eq("key", "HallTicketPrincipalSign")))[0]?.value;
    if (!v) throw new Error("not stored");
    return v;
  },
  hallTicketLongAbsent: (a) => getLongAbsent(a[0]),
};
const FAILED: Record<string, string> = {
  hallTicketGetSign: "The principal's signature could not be loaded.",
  hallTicketLongAbsent: "Attendance could not be checked.",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("POST only");
  let body: any; try { body = await req.json(); } catch { return fail("Invalid JSON body"); }
  const fn = String(body?.fn || "");
  if (!Object.prototype.hasOwnProperty.call(FNS, fn)) return fail("Unknown function");
  const token = (req.headers.get("x-session-token") || "").trim();
  const { data: who, error: whoError } = token ? await db.rpc("whoami", { p_token: token }) : { data: null, error: null };
  if (whoError || !who || who.is_active === false) return fail("Not signed in or session expired.");
  if (who.role !== "Management") return fail("Only management can print hall tickets.");
  try { return reply({ ok: true, data: await FNS[fn](Array.isArray(body.args) ? body.args : []) }); }
  catch (e) { console.error(fn, e); return fail(FAILED[fn]); }
});
