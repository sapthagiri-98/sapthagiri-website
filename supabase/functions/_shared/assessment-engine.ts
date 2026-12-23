export type AssessmentCode = "A1" | "A2" | "A3";
export interface AssessmentDef { code: AssessmentCode; title: string; dayFrom: number; dayTo: number; gatesFromDay: number | null; requires: AssessmentCode[]; }

export const ASSESSMENTS: AssessmentDef[] = [
  { code: "A1", title: "Assessment 1 · Days 1-5", dayFrom: 1, dayTo: 5, gatesFromDay: 6, requires: [] },
  { code: "A2", title: "Assessment 2 · Days 6-10", dayFrom: 6, dayTo: 10, gatesFromDay: 11, requires: ["A1"] },
  { code: "A3", title: "Assessment 3 · Cumulative Days 1-10", dayFrom: 1, dayTo: 10, gatesFromDay: null, requires: ["A1", "A2"] },
];
export const ASSESSMENT_BY_CODE: Record<string, AssessmentDef> = Object.fromEntries(ASSESSMENTS.map((a) => [a.code, a]));

export const DEFAULT_SETTINGS = {
  pass_mark_pct: 70,
  time_limit_minutes: { A1: 15, A2: 15, A3: 25 },
  question_count: { A1: 20, A2: 20, A3: 30 },
  submit_grace_seconds: 20,
  max_attempts: 0,
  retake_wait_minutes: 0,
  speaking_max_marks: 10,
  speaking_required_for_pass: false,
  speaking_min_marks_pct: 50,
};
export type Settings = typeof DEFAULT_SETTINGS;

export function mergeSettings(stored: Record<string, any> | null | undefined): Settings {
  const s: any = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const [k, v] of Object.entries(stored || {})) {
    if (v == null || (!(k in s) && !/^pass_mark_pct_A[123]$/.test(k))) continue;
    if (typeof s[k] === "object") s[k] = { ...s[k], ...(v as any) }; else s[k] = v;
  }
  return s;
}
export function passMarkFor(settings: Settings, code: string): number {
  const o = (settings as any)["pass_mark_pct_" + code];
  const v = Number(o != null ? o : settings.pass_mark_pct);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : DEFAULT_SETTINGS.pass_mark_pct;
}

export function classCode(raw: unknown): string {
  const s = String(raw == null ? "" : raw).trim().toLowerCase().replace(/\s+/g, "");
  if (s === "nursery") return "Nursery";
  if (s === "lkg") return "LKG";
  if (s === "ukg") return "UKG";
  const m = /^(?:class|grade)?-?0?(\d{1,2})(?:st|nd|rd|th)?$/.exec(s);
  return m && +m[1] >= 1 && +m[1] <= 12 ? String(+m[1]) : "";
}
export function classLabel(code: string): string { return /^\d+$/.test(code) ? "Class " + code : code; }
export function classVariantsOf(code: string): string[] {
  if (!/^\d+$/.test(code)) return [code, code.toUpperCase(), code.toLowerCase()];
  return [code, "Class " + code, "Grade " + code, "Class-" + code, "Grade-" + code, "0" + code];
}
export function dayOfLessonName(name: unknown): number {
  const m = /day\s*(\d{1,3})/i.exec(String(name || "")); return m ? +m[1] : NaN;
}

export interface Passes { A1?: boolean; A2?: boolean; A3?: boolean }
export interface GateResult { allowed: boolean; requires: AssessmentCode | null; reason: string }
export function gateForDay(day: number, passes: Passes): GateResult {
  if (!Number.isFinite(day) || day < 1) return { allowed: true, requires: null, reason: "" };
  if (day <= 5) return { allowed: true, requires: null, reason: "" };
  if (day <= 10) return passes.A1 ? { allowed: true, requires: null, reason: "" }
    : { allowed: false, requires: "A1", reason: "Pass Assessment 1 (Days 1-5) to unlock Day " + day + "." };
  if (!passes.A1) return { allowed: false, requires: "A1", reason: "Pass Assessment 1 (Days 1-5) first." };
  return passes.A2 ? { allowed: true, requires: null, reason: "" }
    : { allowed: false, requires: "A2", reason: "Pass Assessment 2 (Days 6-10) to unlock Day " + day + "." };
}

export function eligibility(code: AssessmentCode, doneDays: Iterable<number>, lessonDays: Iterable<number>, passes: Passes, activeQuestions: number, minQuestions = 1) {
  const def = ASSESSMENT_BY_CODE[code];
  const done = new Set(doneDays), lessons = new Set(lessonDays);
  const required: number[] = [];
  for (let d = def.dayFrom; d <= def.dayTo; d++) if (lessons.has(d)) required.push(d);
  const missing = required.filter((d) => !done.has(d));
  const missingPrereq = def.requires.filter((r) => !(passes as any)[r]);
  const reasons: string[] = [];
  if (!required.length) reasons.push("No lessons are published for Days " + def.dayFrom + "-" + def.dayTo + " yet.");
  if (missing.length) reasons.push("Complete the checklist for Day " + missing.join(", ") + ".");
  if (missingPrereq.length) reasons.push("Pass " + missingPrereq.join(" and ") + " first.");
  const contentPending = activeQuestions < minQuestions;
  if (contentPending) reasons.push("Approved questions are not available yet.");
  const absentDays: number[] = []; for (let d = def.dayFrom; d <= def.dayTo; d++) if (!lessons.has(d)) absentDays.push(d);
  return { code, eligible: reasons.length === 0, reasons, requiredDays: required, missingDays: missing, daysWithoutLessons: absentDays, contentPending };
}

const CONTR: Array<[RegExp, string]> = [
  [/\bcan['’]t\b/g, "cannot"], [/\bcan not\b/g, "cannot"], [/\bwon['’]t\b/g, "will not"], [/\bshan['’]t\b/g, "shall not"],
  [/\bi['’]m\b/g, "i am"], [/\blet['’]s\b/g, "let us"],
  [/\b(he|she|it|that|what|who|where|there|here|how)['’]s\b/g, "$1 is"],
  [/(\w)n['’]t\b/g, "$1 not"], [/(\w)['’]re\b/g, "$1 are"], [/(\w)['’]ve\b/g, "$1 have"], [/(\w)['’]ll\b/g, "$1 will"],
];
export function canon(s: unknown): string {
  let t = String(s == null ? "" : s).toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"');
  for (const [re, to] of CONTR) t = t.replace(re, to);
  return t.replace(/[^a-z0-9'\s]/g, " ").replace(/'/g, "").replace(/\s+/g, " ").trim();
}
export function gradeOrder(given: unknown, accepted: string[]): boolean {
  const g = canon(Array.isArray(given) ? given.join(" ") : given);
  return !!g && accepted.some((a) => canon(a) === g);
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffle<T>(arr: T[], r: () => number): T[] {
  const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a;
}

export interface PoolQ { id: number; class_code: string; day: number; qtype: string; topic: string }
export const TYPE_MIX: Array<[string, number]> = [["TR_EN", 0.35], ["MISTAKE", 0.25], ["QA", 0.2], ["ORDER", 0.2]];
export function buildPaper(pool: PoolQ[], count: number, seen: Set<number>, seed: number): PoolQ[] {
  const r = rng(seed);
  const n = Math.min(count, pool.length);
  const chosen: PoolQ[] = [], used = new Set<number>();
  const quota = TYPE_MIX.map(([t, f]) => [t, Math.round(n * f)] as [string, number]);
  let sum = quota.reduce((s, [, q]) => s + q, 0);
  while (sum > n) { const i = quota.findIndex(([, q]) => q > 0); quota[i][1]--; sum--; }
  const takeFrom = (cands: PoolQ[], want: number) => {
    const buckets = new Map<string, PoolQ[]>();
    for (const q of shuffle(cands, r)) { const k = q.class_code + "|" + q.day; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k)!.push(q); }
    for (const b of buckets.values()) b.sort((x, y) => Number(seen.has(x.id)) - Number(seen.has(y.id)));
    const keys = shuffle([...buckets.keys()], r);
    let got = 0, progress = true;
    while (got < want && progress) {
      progress = false;
      for (const k of keys) {
        const b = buckets.get(k)!; const q = b.shift();
        if (q) { progress = true; if (!used.has(q.id)) { used.add(q.id); chosen.push(q); if (++got >= want) break; } }
      }
    }
  };
  for (const [t, q] of quota) takeFrom(pool.filter((p) => p.qtype === t), q);
  if (chosen.length < n) takeFrom(pool.filter((p) => !used.has(p.id)), n - chosen.length);
  return shuffle(chosen, r);
}

export interface GradedAnswer { questionId: number; correct: boolean; topic: string; day: number; qtype: string }
export function scoreAttempt(graded: GradedAnswer[], passMark: number) {
  const total = graded.length, correct = graded.filter((g) => g.correct).length;
  const pct = total ? Math.round((correct / total) * 1000) / 10 : 0;
  const byTopic = new Map<string, { topic: string; day: number; correct: number; total: number }>();
  const byType: Record<string, { correct: number; total: number }> = {};
  for (const g of graded) {
    const k = g.day + "|" + g.topic; const t = byTopic.get(k) || { topic: g.topic, day: g.day, correct: 0, total: 0 };
    t.total++; if (g.correct) t.correct++; byTopic.set(k, t);
    const y = byType[g.qtype] || (byType[g.qtype] = { correct: 0, total: 0 }); y.total++; if (g.correct) y.correct++;
  }
  const topics = [...byTopic.values()].map((t) => ({ ...t, pct: Math.round((t.correct / t.total) * 100) })).sort((a, b) => a.day - b.day);
  return { total, correct, pct, passed: total > 0 && pct >= passMark, topics, byType, revise: topics.filter((t) => t.pct < 70) };
}

export function finalPass(written: boolean, settings: Settings, speaking: { marks: number | null; max: number } | null): boolean {
  if (!written) return false;
  if (!settings.speaking_required_for_pass) return true;
  if (!speaking || speaking.marks == null) return false;
  return speaking.max > 0 && (speaking.marks / speaking.max) * 100 >= settings.speaking_min_marks_pct;
}
