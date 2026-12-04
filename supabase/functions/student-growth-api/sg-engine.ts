// =============================================================================
// sg-engine.ts — PURE logic for the Student Growth Passport (no I/O, fully unit-tested).
//  * assignment resolution (single assessor / distributed / hybrid)
//  * assessment-cycle & task generation (baseline / rotating monthly / term / final)
//  * progress classification (improved / same / regressed) — never inflates levels
//  * aggregate indicators for the management overview
// ABSENT and NOT ASSESSED are TASK states. They are never converted into a level.
// =============================================================================
import { ROTATION_GROUPS } from "./sg-library.ts";

export const LEVELS = ["L1", "L2", "L3", "L4"];
export const lvNum = (l: string) => LEVELS.indexOf(l) + 1;      // 0 when invalid
export const isLevel = (l: any) => LEVELS.includes(String(l));

export interface Assignment { id?: number; academic_year: string; class_code: string; area_code: string; competency_id?: number | null; user_id: number; valid_from: string; valid_to?: string | null; }
export const activeOn = (a: Assignment, date: string) => a.valid_from <= date && (!a.valid_to || a.valid_to >= date);

/** The assignee for a competency: an assignment naming the competency wins over a whole-area one. */
export function resolveAssignee(asg: Assignment[], q: { academic_year: string; class_code: string; area_code: string; competency_id: number }, date: string): number | null {
  const m = asg.filter((a) => a.academic_year === q.academic_year && a.class_code === q.class_code && a.area_code === q.area_code && activeOn(a, date));
  const one = m.find((a) => a.competency_id === q.competency_id) || m.find((a) => a.competency_id == null);
  return one ? one.user_id : null;
}

/** "Single assessor" convenience: expand one teacher into whole-area assignments for every area of a class. */
export function singleAssessorRows(year: string, cls: string, userId: number, areas: string[], from: string): Assignment[] {
  return areas.map((area_code) => ({ academic_year: year, class_code: cls, area_code, competency_id: null, user_id: userId, valid_from: from, valid_to: null }));
}

// ---------------- cycles ----------------
export interface Cfg {
  rolloutStart: string;          // first day assessments are collected this year (never back-filled)
  yearStart: string; yearEnd: string;
  termEnds: string[];            // ISO dates of end-of-term assessments (e.g. Sep 30, Jan 31)
  rotationGroups: number;
  windowDays: number;            // how long a cycle stays open
  monthlyEnabled: boolean;
}
export const DEFAULT_CFG: Cfg = { rolloutStart: "2026-12-07", yearStart: "2026-06-15", yearEnd: "2027-03-31", termEnds: ["2026-09-30", "2027-01-31"], rotationGroups: ROTATION_GROUPS, windowDays: 14, monthlyEnabled: true };
export const mergeCfg = (v: any): Cfg => ({ ...DEFAULT_CFG, ...(v && typeof v === "object" ? v : {}) });

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const ym = (d: string) => d.slice(0, 7);
export interface CycleDef { kind: "BASELINE" | "MONTHLY" | "TERM" | "FINAL"; period_key: string; label: string; opens_on: string; closes_on: string; rotation_index: number | null; }

/**
 * Cycles that should exist on `today`. Nothing before `rolloutStart` is generated (no fabricated history).
 *  - BASELINE: one window starting at rolloutStart (the first assessment each student gets this year)
 *  - MONTHLY: from the month AFTER the baseline month; one rotation group per month
 *  - TERM: each configured term end that is >= rolloutStart (window opens 14 days before)
 *  - FINAL: window opens 21 days before yearEnd
 */
export function cyclesDue(cfgIn: any, today: string): CycleDef[] {
  const cfg = mergeCfg(cfgIn), out: CycleDef[] = [];
  if (today < cfg.rolloutStart) return out;
  out.push({ kind: "BASELINE", period_key: "BASE", label: "Baseline " + cfg.rolloutStart.slice(0, 4), opens_on: cfg.rolloutStart, closes_on: addDays(cfg.rolloutStart, cfg.windowDays + 14), rotation_index: null });
  if (cfg.monthlyEnabled) {
    let cur = ym(addDays(cfg.rolloutStart.slice(0, 7) + "-01", 32));           // the month AFTER the baseline month
    for (let guard = 0; guard < 14; guard++) {
      const first = cur + "-01";
      if (first > cfg.yearEnd || first > today) break;
      const idx = monthsBetween(cfg.rolloutStart.slice(0, 7), cur) - 1;
      out.push({ kind: "MONTHLY", period_key: cur, label: "Monthly " + cur, opens_on: first, closes_on: addDays(first, 27), rotation_index: idx % cfg.rotationGroups });
      cur = ym(addDays(first, 32));
    }
  }
  cfg.termEnds.filter((t) => t >= cfg.rolloutStart).forEach((t, i) => {
    const opens = addDays(t, -14);
    if (opens <= today) out.push({ kind: "TERM", period_key: "T" + (i + 1) + "-" + t.slice(0, 7), label: "End of term " + (i + 1), opens_on: opens, closes_on: addDays(t, 7), rotation_index: null });
  });
  const fo = addDays(cfg.yearEnd, -21);
  if (fo <= today) out.push({ kind: "FINAL", period_key: "FINAL", label: "Final annual assessment", opens_on: fo, closes_on: cfg.yearEnd, rotation_index: null });
  return out;
}
export function monthsBetween(a: string, b: string): number { // 'YYYY-MM'
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

export interface GradeComp { competency_id: number; is_core: boolean; rotation_slot: number; active?: boolean; }
/** Which competencies a class is asked in a given cycle. Baseline/term: every CORE one. Final: every applicable one. Monthly: the rotation group. */
export function competenciesForCycle(kind: CycleDef["kind"], rotationIndex: number | null, grade: GradeComp[]): number[] {
  const g = grade.filter((x) => x.active !== false);
  if (kind === "FINAL") return g.map((x) => x.competency_id);
  if (kind === "MONTHLY") return g.filter((x) => x.rotation_slot === rotationIndex).map((x) => x.competency_id);
  return g.filter((x) => x.is_core).map((x) => x.competency_id);
}

// ---------------- results & progress ----------------
export interface Result { id: number; student_uuid: string; competency_id: number; cycle_id: number; cycle_kind: string; level: string; assessed_on: string; supersedes_id?: number | null; }
/** Drop results that a later correction supersedes. History itself is untouched (this is a read-time view). */
export function effectiveResults(rs: Result[]): Result[] {
  const gone = new Set(rs.filter((r) => r.supersedes_id).map((r) => r.supersedes_id));
  return rs.filter((r) => !gone.has(r.id)).sort((a, b) => a.assessed_on.localeCompare(b.assessed_on) || a.id - b.id);
}
export type Trend = "IMPROVED" | "SAME" | "REGRESSED" | "INSUFFICIENT";
export interface Progress { baseline: string | null; current: string | null; trend: Trend; delta: number; regressed: boolean; points: { on: string; level: string; kind: string }[]; reviewFlag: boolean; }
/** progress for ONE student & ONE competency (results already filtered to that pair). */
export function progressOf(rs: Result[]): Progress {
  const e = effectiveResults(rs), pts = e.map((r) => ({ on: r.assessed_on, level: r.level, kind: r.cycle_kind }));
  const base = e.find((r) => r.cycle_kind === "BASELINE") || e[0] || null, cur = e[e.length - 1] || null;
  if (!base || !cur || e.length < 2) return { baseline: base?.level ?? null, current: cur?.level ?? null, trend: "INSUFFICIENT", delta: 0, regressed: false, points: pts, reviewFlag: false };
  const delta = lvNum(cur.level) - lvNum(base.level);
  const last = lvNum(cur.level) - lvNum(e[e.length - 2].level);
  const regressed = last < 0;       // L3 -> L2 : flag for REVIEW, not "failure"
  return { baseline: base.level, current: cur.level, trend: delta > 0 ? "IMPROVED" : delta < 0 ? "REGRESSED" : "SAME", delta, regressed, points: pts, reviewFlag: regressed || (delta < 0) };
}

/** learning-support rule (documented, transparent): latest level L1 in a core competency, OR dropped since last assessment,
 *  OR no gain over >=3 assessments while still below L3. Missing data is never counted as L1. */
export function needsSupport(p: Progress, isCore: boolean): { flag: boolean; reason: string } {
  if (!p.current) return { flag: false, reason: "" };
  if (p.regressed) return { flag: true, reason: "Level dropped since the previous assessment" };
  if (p.current === "L1" && isCore) return { flag: true, reason: "Currently at L1 in a core competency" };
  if (p.points.length >= 3 && p.delta <= 0 && lvNum(p.current) < 3) return { flag: true, reason: "No improvement across 3 or more assessments (below L3)" };
  return { flag: false, reason: "" };
}

// ---------------- aggregates ----------------
export function levelDistribution(levels: string[]) {
  const d: Record<string, number> = { L1: 0, L2: 0, L3: 0, L4: 0 };
  for (const l of levels) if (l in d) d[l]++;
  return d;
}
export function completion(tasks: { status: string }[]) {
  const total = tasks.length, done = tasks.filter((t) => t.status === "DONE").length, absent = tasks.filter((t) => t.status === "ABSENT").length;
  const pending = total - done - absent;
  return { total, done, absent, pending, pct: total ? Math.round((done / total) * 1000) / 10 : null };
}

/** Latest effective level per (student, competency) from a flat result list. */
export function latestLevels(rs: Result[]): Map<string, Result> {
  const m = new Map<string, Result>(), groups = new Map<string, Result[]>();
  for (const r of rs) { const k = r.student_uuid + "|" + r.competency_id; (groups.get(k) || groups.set(k, []).get(k)!).push(r); }
  for (const [k, g] of groups) { const e = effectiveResults(g); if (e.length) m.set(k, e[e.length - 1]); }
  return m;
}
export const ymd = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
