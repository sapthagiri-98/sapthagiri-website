// GitHub Actions fallback renderer for the weekly Management Intelligence report.
// Use when the Edge Function cannot load pdf-lib / pptxgenjs under Deno (run status stays ANALYSED).
// Env: MI_BASE (edge function URL), MI_CRON_SECRET, SUPABASE_ANON_KEY, optional WEEK_START (Monday, YYYY-MM-DD).
import { useLibs, renderWeekly } from "../supabase/functions/mi-api/render.ts";
import * as pdfLib from "pdf-lib";
import * as pptx from "pptxgenjs";

const { MI_BASE, MI_CRON_SECRET, SUPABASE_ANON_KEY, WEEK_START } = process.env;
if (!MI_BASE || !MI_CRON_SECRET || !SUPABASE_ANON_KEY) { console.error("MI_BASE, MI_CRON_SECRET and SUPABASE_ANON_KEY are required."); process.exit(2); }
useLibs({ "pdf-lib": pdfLib, pptxgenjs: pptx.default || pptx });

const call = async (fn, arg) => {
  const r = await fetch(MI_BASE, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + SUPABASE_ANON_KEY, apikey: SUPABASE_ANON_KEY, "x-cron-secret": MI_CRON_SECRET }, body: JSON.stringify({ fn, args: [arg] }) });
  const j = await r.json(); if (!j.ok) throw new Error(fn + ": " + j.error); return j.data;
};

// 1. make sure the week is analysed (idempotent; a SUCCESS week returns skipped)
const run = await call("miRunWeek", { requireSchedule: false, ...(WEEK_START ? { weekStart: WEEK_START } : {}) });
console.log("run:", JSON.stringify(run));
if (run.skipped && run.status === "SUCCESS") { console.log("Already complete - nothing to do."); process.exit(0); }
if (run.status === "FAILED") { console.error("Analysis failed:", run.error); process.exit(1); }
const weekStart = WEEK_START || run.weekStart;

// 2. fetch the immutable model, render locally, hand back the files
const { model } = await call("miRenderModel", { weekStart });
const { pdf, pptx: deck } = await renderWeekly(model);
const b64 = (u8) => Buffer.from(u8).toString("base64");
console.log("store:", JSON.stringify(await call("miStoreReports", { weekStart: model.week.start, pdfBase64: b64(pdf), pptxBase64: b64(deck) })));
