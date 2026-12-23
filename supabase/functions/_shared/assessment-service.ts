import {
  ASSESSMENTS, ASSESSMENT_BY_CODE, DEFAULT_SETTINGS, mergeSettings, passMarkFor, classCode, classLabel, classVariantsOf,
  dayOfLessonName, gateForDay, eligibility, buildPaper, scoreAttempt, gradeOrder, finalPass, rng, shuffle,
  type AssessmentCode, type Passes, type Settings,
} from "./assessment-engine.ts";

export const SPEAKING_BUCKET = "teacher-speaking";
export const SPEAKING_MAX_BYTES = 4 * 1024 * 1024;
const AUDIO_EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav" };
const MIN_QUESTIONS = 8;
const SPOKEN_SUBJECTS = ["Spoken English", "Spoken Skills"];

export function createAssessmentService(db: any, opts: { now?: () => Date } = {}) {
  const now = opts.now || (() => new Date());
  const S = (v: any) => (v == null ? "" : String(v)).trim();
  const isAdmin = (w: any) => !!w && w.role === "Management";
  const must = (r: any, what: string) => { if (r.error) throw new Error(what + ": " + r.error.message); return r.data; };
  async function withId(w: any) {
    if (!w || w.id != null || !w.name || w.role === "SyncAgent") return w;
    const r = must(await db.from("users").select("id").eq("name", w.name), "User") || [];
    return r.length === 1 ? { ...w, id: r[0].id } : w;
  }
  const requireAdmin = (w: any) => { if (!isAdmin(w)) throw new Error("Only Management can do this."); };
  const requireTeacher = (w: any) => { if (!w || isAdmin(w)) throw new Error("This is available to teachers only."); if (!w.id) throw new Error("Not signed in."); };

  async function fetchAll(table: string, cols: string, build?: (q: any) => any): Promise<any[]> {
    const out: any[] = [];
    for (let from = 0; ; from += 1000) {
      let q = db.from(table).select(cols); if (build) q = build(q);
      const data = must(await q.range(from, from + 999), table);
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  async function audit(who: any, action: string, entityId: string, value: any) {
    try { await db.rpc("audit", { p_user: who?.name || "", p_action: action, p_entity: "teacher_assessment", p_entity_id: entityId, p_new: JSON.stringify(value).slice(0, 2000), p_module: "Teacher Assessments" }); } catch { /* audit is best effort */ }
  }

  async function getSettings(): Promise<Settings> {
    const rows = must(await db.from("ta_settings").select("key,value"), "Settings") || [];
    return mergeSettings(Object.fromEntries(rows.map((r: any) => [r.key, r.value])));
  }

  async function teacherClasses(name: string, userId?: number): Promise<string[]> {
    const me = S(name).toLowerCase();
    const tt = (await fetchAll("hw_timetable", "class,subject,teacher_name,is_activity")).filter((r) => S(r.teacher_name).toLowerCase() === me);
    const set = new Set<string>();
    for (const r of tt) { if (r.is_activity === true) continue; if (/spoken/i.test(S(r.subject)) && classCode(r.class)) set.add(classCode(r.class)); }
    if (!set.size && userId != null) {
      const ci = must(await db.from("class_incharge").select("class_code,user_id,active").eq("user_id", userId).eq("active", true), "In-charge") || [];
      for (const r of ci) if (classCode(r.class_code)) set.add(classCode(r.class_code));
    }
    return [...set].sort(classSort);
  }
  const classSort = (a: string, b: string) => classRank(a) - classRank(b);
  const classRank = (c: string) => (c === "Nursery" ? -3 : c === "LKG" ? -2 : c === "UKG" ? -1 : +c);

  async function loadChecklistDays(): Promise<Map<string, Map<number, boolean>>> {
    const rows = await fetchAll("syllabus_session_tasks", "class,subject,lesson_name,task_key,checked", (q) => q.in("subject", SPOKEN_SUBJECTS));
    const per = new Map<string, Map<string, Map<string, { rows: number; ticked: number }>>>();
    for (const r of rows) {
      const c = classCode(r.class), d = dayOfLessonName(r.lesson_name), k = S(r.task_key); if (!c || !Number.isFinite(d) || !k) continue;
      const L = per.get(c) || new Map(); per.set(c, L);
      const key = String(d); const T = L.get(key) || new Map(); L.set(key, T);
      const t = T.get(k) || { rows: 0, ticked: 0 }; t.rows++; if (r.checked === true) t.ticked++; T.set(k, t);
    }
    const out = new Map<string, Map<number, boolean>>();
    for (const [c, L] of per) { const m = new Map<number, boolean>(); for (const [d, T] of L) m.set(+d, T.size > 0 && [...T.values()].every((t) => t.ticked === t.rows)); out.set(c, m); }
    return out;
  }
  function progressFor(classes: string[], days: Map<string, Map<number, boolean>>) {
    const lessonDays = new Set<number>(), doneDays = new Set<number>();
    for (const c of classes) for (const d of (days.get(c) || new Map()).keys()) lessonDays.add(d);
    for (const d of lessonDays) if (classes.filter((c) => (days.get(c) || new Map()).has(d)).every((c) => days.get(c)!.get(d) === true)) doneDays.add(d);
    return { lessonDays, doneDays };
  }

  async function poolFor(classes: string[], dayFrom: number, dayTo: number, build?: (q: any) => any) {
    if (!classes.length) return [];
    return await fetchAll("ta_questions", "id,class_code,day,qtype,topic", (q) => { q = q.eq("status", "ACTIVE").in("class_code", classes); return build ? build(q) : q; })
      .then((rows) => rows.filter((r) => r.day >= dayFrom && r.day <= dayTo));
  }
  async function passesOf(userId: number): Promise<Passes> {
    const rows = must(await db.from("ta_passes").select("assessment_code").eq("user_id", userId), "Passes") || [];
    const p: any = {}; for (const r of rows) p[r.assessment_code] = true; return p;
  }

  async function gateStatus(who: any, dayList?: number[]) {
    who = await withId(who);
    const settings = await getSettings();
    if (isAdmin(who) || !who || who.id == null) return { enforced: false, passes: {} as Passes, effective: { A1: true, A2: true, A3: true } as Passes, ready: {}, settings };
    const passes = await passesOf(who.id);
    const classes = await teacherClasses(who.name, who.id);
    const ready: any = {};
    for (const a of ASSESSMENTS.slice(0, 2)) ready[a.code] = (await poolFor(classes, a.dayFrom, a.dayTo)).length >= MIN_QUESTIONS;
    const effective: any = { A1: !!passes.A1 || !ready.A1, A2: !!passes.A2 || !ready.A2 };
    return { enforced: true, passes, effective, ready, settings, classes };
  }
  async function lessonAccess(args: any[], who: any) {
    const day = Number(args[0]);
    const g = await gateStatus(who);
    const r = gateForDay(day, g.effective);
    return { allowed: r.allowed, requires: r.requires, reason: r.reason, day };
  }
  async function assertLessonAllowed(who: any, lessonName: string) {
    const d = dayOfLessonName(lessonName); if (!Number.isFinite(d)) return;
    const r = await lessonAccess([d], who);
    if (!r.allowed) throw new Error(r.reason || "This lesson is locked until you pass the assessment.");
  }

  async function expireStale(userId?: number) {
    const s = await getSettings(); const cutoff = new Date(now().getTime() - s.submit_grace_seconds * 1000).toISOString();
    const rows = must(await db.from("ta_attempts").select("id,user_id,due_at,status").eq("status", "IN_PROGRESS"), "Attempts") || [];
    for (const a of rows) if ((userId == null || a.user_id === userId) && a.due_at < cutoff) await gradeAttempt(a.id, null, "AUTO_SUBMITTED");
  }
  async function loadAttempt(id: number) {
    const a = must(await db.from("ta_attempts").select("*").eq("id", id).maybeSingle(), "Attempt");
    if (!a) throw new Error("Attempt not found."); return a;
  }
  async function ownAttempt(id: number, who: any, allowAdmin = false) {
    const a = await loadAttempt(id);
    if (a.user_id !== who.id && !(allowAdmin && isAdmin(who))) throw new Error("Attempt not found.");
    return a;
  }

  async function paperView(a: any) {
    const ans = must(await db.from("ta_answers").select("*").eq("attempt_id", a.id), "Answers") || [];
    ans.sort((x: any, y: any) => x.position - y.position);
    const qs = must(await db.from("ta_questions").select("id,qtype,prompt,prompt_hint").in("id", ans.map((x: any) => x.question_id)), "Questions") || [];
    const opts = must(await db.from("ta_options").select("id,question_id,text").in("question_id", ans.map((x: any) => x.question_id)), "Options") || [];
    const qById = new Map(qs.map((q: any) => [q.id, q])), oById = new Map(opts.map((o: any) => [o.id, o.text]));
    return {
      attemptId: a.id, assessment: a.assessment_code, title: ASSESSMENT_BY_CODE[a.assessment_code].title, attemptNo: a.attempt_no, status: a.status,
      startedAt: a.started_at, dueAt: a.due_at, serverNow: now().toISOString(), total: ans.length,
      questions: ans.map((x: any) => {
        const q: any = qById.get(x.question_id);
        const base: any = { id: q.id, position: x.position, qtype: q.qtype, prompt: q.prompt, hint: q.prompt_hint || "", given: x.given ?? null };
        if (q.qtype === "ORDER") base.tokens = (x.option_order || []);
        else base.options = (x.option_order || []).map((id: number) => ({ id, text: oById.get(id) }));
        return base;
      }),
      speakingPrompt: a.speaking_prompt || null,
    };
  }

  async function gradeAttempt(attemptId: number, submitted: any[] | null, status: "SUBMITTED" | "AUTO_SUBMITTED") {
    const a = await loadAttempt(attemptId);
    if (a.status !== "IN_PROGRESS") return a;
    const settings = await getSettings();
    if (Array.isArray(submitted)) await saveDrafts(a, submitted);
    const ans = must(await db.from("ta_answers").select("*").eq("attempt_id", a.id), "Answers") || [];
    const ids = ans.map((x: any) => x.question_id);
    const qs = must(await db.from("ta_questions").select("id,qtype,topic,day,accepted").in("id", ids), "Questions") || [];
    const opts = must(await db.from("ta_options").select("id,question_id,is_correct").in("question_id", ids), "Options") || [];
    const qById = new Map(qs.map((q: any) => [q.id, q])), correctOpt = new Map<number, Set<number>>();
    for (const o of opts) if (o.is_correct) { const s = correctOpt.get(o.question_id) || new Set(); s.add(o.id); correctOpt.set(o.question_id, s); }
    const graded = [];
    for (const x of ans) {
      const q: any = qById.get(x.question_id); let ok = false;
      if (q.qtype === "ORDER") {
        const tok = new Map((x.option_order || []).map((t: any) => [t.i, t.t]));
        if (Array.isArray(x.given) && x.given.length === (x.option_order || []).length && x.given.every((i: any) => tok.has(i))) ok = gradeOrder(x.given.map((i: number) => tok.get(i)).join(" "), q.accepted || []);
      } else ok = x.given != null && (correctOpt.get(x.question_id)?.has(Number(x.given)) ?? false);
      await db.from("ta_answers").update({ is_correct: ok }).eq("attempt_id", a.id).eq("question_id", x.question_id);
      graded.push({ questionId: x.question_id, correct: ok, topic: q.topic, day: q.day, qtype: q.qtype });
    }
    const passMark = passMarkFor(settings, a.assessment_code);
    const sc = scoreAttempt(graded, passMark);
    const needsSpeaking = settings.speaking_required_for_pass;
    const passed = finalPass(sc.passed, settings, needsSpeaking ? { marks: null, max: settings.speaking_max_marks } : null);
    must(await db.from("ta_attempts").update({
      status, submitted_at: now().toISOString(), correct: sc.correct, score_pct: sc.pct, pass_mark_used: passMark, passed,
      topic_scores: { topics: sc.topics, byType: sc.byType, revise: sc.revise, writtenPassed: sc.passed },
    }).eq("id", a.id), "Save result");
    if (passed) await recordPass(a.user_id, a.assessment_code, a.id, sc.pct);
    return await loadAttempt(a.id);
  }
  async function recordPass(userId: number, code: string, attemptId: number, pct: number) {
    const ex = must(await db.from("ta_passes").select("user_id").eq("user_id", userId).eq("assessment_code", code).maybeSingle(), "Pass");
    if (!ex) must(await db.from("ta_passes").insert({ user_id: userId, assessment_code: code, attempt_id: attemptId, score_pct: pct, passed_at: now().toISOString() }), "Record pass");
  }
  async function saveDrafts(a: any, items: any[]) {
    const ans = must(await db.from("ta_answers").select("question_id,option_order").eq("attempt_id", a.id), "Answers") || [];
    const byQ = new Map(ans.map((x: any) => [x.question_id, x]));
    for (const it of items || []) {
      const row: any = byQ.get(Number(it?.questionId)); if (!row) continue;
      let given: any = null;
      if (Array.isArray(it.order)) given = it.order.map(Number).filter((n: number) => Number.isInteger(n));
      else if (it.optionId != null) given = Number(it.optionId);
      await db.from("ta_answers").update({ given, saved_at: now().toISOString() }).eq("attempt_id", a.id).eq("question_id", row.question_id);
    }
  }

  async function resultView(a: any, forAdmin = false) {
    const settings = await getSettings(); const def = ASSESSMENT_BY_CODE[a.assessment_code];
    const base: any = { attemptId: a.id, assessment: a.assessment_code, title: def.title, attemptNo: a.attempt_no, status: a.status, startedAt: a.started_at, submittedAt: a.submitted_at, total: a.total };
    if (a.status === "IN_PROGRESS") return { ...base, inProgress: true };
    const ans = must(await db.from("ta_answers").select("*").eq("attempt_id", a.id), "Answers") || []; ans.sort((x: any, y: any) => x.position - y.position);
    const ids = ans.map((x: any) => x.question_id);
    const qs = must(await db.from("ta_questions").select("id,qtype,prompt,topic,day,accepted,explanation").in("id", ids), "Questions") || [];
    const opts = must(await db.from("ta_options").select("id,question_id,text,is_correct").in("question_id", ids), "Options") || [];
    const qById = new Map(qs.map((q: any) => [q.id, q]));
    const mistakes = ans.filter((x: any) => x.is_correct !== true).map((x: any) => {
      const q: any = qById.get(x.question_id); const os = opts.filter((o: any) => o.question_id === q.id);
      let yours = "—";
      if (q.qtype === "ORDER") { const tok = new Map((x.option_order || []).map((t: any) => [t.i, t.t])); if (Array.isArray(x.given) && x.given.length) yours = x.given.map((i: number) => tok.get(i)).join(" "); }
      else if (x.given != null) yours = os.find((o: any) => o.id === Number(x.given))?.text || "—";
      const correct = q.qtype === "ORDER" ? (q.accepted || [])[0] : os.filter((o: any) => o.is_correct).map((o: any) => o.text).join(" / ");
      return { day: q.day, topic: q.topic, qtype: q.qtype, prompt: q.prompt, yourAnswer: yours, correctAnswer: correct, explanation: q.explanation || "" };
    });
    const sp = must(await db.from("ta_speaking").select("id,submitted_at,marks,max_marks,comments,evaluated_by,evaluated_at").eq("attempt_id", a.id).maybeSingle(), "Speaking");
    const t = a.topic_scores || {};
    return { ...base, correct: a.correct, scorePct: Number(a.score_pct), passMark: Number(a.pass_mark_used), passed: !!a.passed, writtenPassed: !!t.writtenPassed,
      speakingPending: !!(settings.speaking_required_for_pass && t.writtenPassed && !a.passed),
      topics: t.topics || [], byType: t.byType || {}, revise: (t.revise || []).map((x: any) => ({ ...x, lesson: "Day " + x.day })), mistakes, speaking: sp || null,
      speakingPrompt: a.speaking_prompt || null, ...(forAdmin ? { userId: a.user_id, userName: a.user_name } : {}) };
  }

  const handlers: Record<string, (a: any[], w: any) => Promise<any>> = {
    taWhoAmI: async (_a, w) => {
      const classes = isAdmin(w) ? [] : await teacherClasses(w.name, w.id);
      return { id: w.id, name: w.name, role: w.role, isAdmin: isAdmin(w), isTeacher: !isAdmin(w), classes: classes.map(classLabel) };
    },
    taLessonAccess: async (a, w) => lessonAccess(a, w),
    taGateSummary: async (_a, w) => {
      const g = await gateStatus(w);
      const days: Record<number, any> = {}; for (let d = 1; d <= 14; d++) days[d] = gateForDay(d, g.effective);
      return { enforced: g.enforced, passes: g.passes, days };
    },

    taOverview: async (_a, w) => {
      requireTeacher(w); await expireStale(w.id);
      const settings = await getSettings(), classes = await teacherClasses(w.name, w.id);
      const passes = await passesOf(w.id), days = await loadChecklistDays(), prog = progressFor(classes, days);
      const attempts = must(await db.from("ta_attempts").select("*").eq("user_id", w.id).order("started_at", { ascending: false }), "Attempts") || [];
      const items = [];
      for (const def of ASSESSMENTS) {
        const pool = await poolFor(classes, def.dayFrom, def.dayTo);
        const el = eligibility(def.code, prog.doneDays, prog.lessonDays, passes, pool.length, MIN_QUESTIONS);
        const mine = attempts.filter((x: any) => x.assessment_code === def.code);
        const open = mine.find((x: any) => x.status === "IN_PROGRESS");
        const sub = mine.filter((x: any) => x.status !== "IN_PROGRESS");
        const best = sub.reduce((m: number, x: any) => Math.max(m, Number(x.score_pct) || 0), 0);
        const last = sub[0]; let wait = 0;
        if (last && settings.retake_wait_minutes > 0) wait = Math.max(0, Math.ceil((new Date(last.submitted_at).getTime() + settings.retake_wait_minutes * 60000 - now().getTime()) / 60000));
        const limitHit = settings.max_attempts > 0 && sub.length >= settings.max_attempts;
        items.push({ code: def.code, title: def.title, dayFrom: def.dayFrom, dayTo: def.dayTo, unlocksFromDay: def.gatesFromDay,
          passMark: passMarkFor(settings, def.code), minutes: settings.time_limit_minutes[def.code], questions: Math.min(settings.question_count[def.code], pool.length),
          passed: !!(passes as any)[def.code], eligible: el.eligible && !limitHit && wait === 0 && !(passes as any)[def.code], reasons: [...el.reasons, ...(limitHit ? ["Maximum attempts reached."] : []), ...(wait ? ["You can retake in " + wait + " min."] : [])],
          missingDays: el.missingDays, contentPending: el.contentPending, openAttemptId: open ? open.id : null, best: sub.length ? best : null,
          attempts: mine.map((x: any) => ({ id: x.id, no: x.attempt_no, status: x.status, scorePct: x.score_pct == null ? null : Number(x.score_pct), passed: x.passed, at: x.submitted_at || x.started_at })) });
      }
      const g = await gateStatus(w);
      const lessons: any[] = []; for (let d = 1; d <= Math.max(10, ...prog.lessonDays); d++) {
        const gate = gateForDay(d, g.effective);
        lessons.push({ day: d, hasLesson: prog.lessonDays.has(d), done: prog.doneDays.has(d), locked: !gate.allowed, unlock: gate.reason || "" });
      }
      const weak = new Map<string, any>();
      for (const it of items) { const lastSub = attempts.find((x: any) => x.assessment_code === it.code && x.status !== "IN_PROGRESS"); for (const t of (lastSub?.topic_scores?.revise || [])) weak.set(t.day + "|" + t.topic, t); }
      return { classes: classes.map(classLabel), assessments: items, lessons, passes, recommendedRevision: [...weak.values()].sort((x, y) => x.day - y.day).map((t) => ({ day: t.day, topic: t.topic, pct: t.pct })) };
    },

    taStart: async (a, w) => {
      requireTeacher(w); await expireStale(w.id);
      const code = S(a[0]) as AssessmentCode, def = ASSESSMENT_BY_CODE[code]; if (!def) throw new Error("Unknown assessment.");
      const open = must(await db.from("ta_attempts").select("*").eq("user_id", w.id).eq("assessment_code", code).eq("status", "IN_PROGRESS").maybeSingle(), "Attempt");
      if (open) return await paperView(open);
      const settings = await getSettings(), classes = await teacherClasses(w.name, w.id);
      if (!classes.length) throw new Error("No Spoken English class is assigned to you yet. Please contact Management.");
      const passes = await passesOf(w.id), days = await loadChecklistDays(), prog = progressFor(classes, days);
      const pool = await poolFor(classes, def.dayFrom, def.dayTo);
      const el = eligibility(code, prog.doneDays, prog.lessonDays, passes, pool.length, MIN_QUESTIONS);
      if ((passes as any)[code]) throw new Error("You have already passed this assessment.");
      if (!el.eligible) throw new Error(el.reasons.join(" "));
      const prev = must(await db.from("ta_attempts").select("*").eq("user_id", w.id).eq("assessment_code", code), "Attempts") || [];
      if (settings.max_attempts > 0 && prev.length >= settings.max_attempts) throw new Error("Maximum attempts reached. Please contact Management.");
      const last = prev.filter((x: any) => x.submitted_at).sort((x: any, y: any) => (x.submitted_at < y.submitted_at ? 1 : -1))[0];
      if (last && settings.retake_wait_minutes > 0 && now().getTime() < new Date(last.submitted_at).getTime() + settings.retake_wait_minutes * 60000) throw new Error("Please wait before retaking this assessment.");

      const seen = new Set<number>();
      if (prev.length) for (const x of must(await db.from("ta_answers").select("attempt_id,question_id").in("attempt_id", prev.map((p: any) => p.id)), "Answers") || []) seen.add(x.question_id);
      const seed = Math.floor(Math.random() * 2 ** 31) ^ (now().getTime() & 0x7fffffff);
      const count = settings.question_count[code] || 20;
      const picked = buildPaper(pool, count, seen, seed);
      if (picked.length < MIN_QUESTIONS) throw new Error("Not enough approved questions yet. Please contact Management.");
      const opts = must(await db.from("ta_options").select("id,question_id,text").in("question_id", picked.map((q) => q.id)), "Options") || [];
      const qs = must(await db.from("ta_questions").select("id,qtype,accepted").in("id", picked.map((q) => q.id)), "Questions") || [];
      const r = rng(seed ^ 0x9e3779b9);
      const attemptNo = prev.length + 1, due = new Date(now().getTime() + (settings.time_limit_minutes[code] || 15) * 60000);
      const sentences = qs.filter((q: any) => q.qtype === "ORDER").map((q: any) => (q.accepted || [])[0]).filter(Boolean);
      const qaPrompts = must(await db.from("ta_questions").select("id,prompt").in("id", picked.filter((q) => q.qtype === "QA").map((q) => q.id)), "QA") || [];
      const speakingPrompt = { instructions: "Record one short clip (about 30-60 seconds): read the sentences aloud clearly, then answer the question aloud in English.",
        readAloud: shuffle(sentences, r).slice(0, 3), answerAloud: qaPrompts.length ? shuffle(qaPrompts, r)[0].prompt : null };
      const att = must(await db.from("ta_attempts").insert({ user_id: w.id, user_name: w.name, assessment_code: code, attempt_no: attemptNo, class_codes: classes, status: "IN_PROGRESS",
        started_at: now().toISOString(), due_at: due.toISOString(), total: picked.length, seed, speaking_prompt: speakingPrompt }).select("*").single(), "Start attempt");
      const rows = picked.map((q, i) => {
        const base: any = { attempt_id: att.id, question_id: q.id, position: i + 1, given: null, is_correct: null };
        if (q.qtype === "ORDER") {
          const sentence = (qs.find((x: any) => x.id === q.id)?.accepted || [])[0] || "";
          let tok = sentence.split(" ").map((t: string, k: number) => ({ i: k, t })); let tries = 0;
          do { tok = shuffle(tok, r); } while (tok.length > 1 && tok.every((x: any, k: number) => x.i === k) && ++tries < 5);
          base.option_order = tok;
        } else base.option_order = shuffle(opts.filter((o: any) => o.question_id === q.id).map((o: any) => o.id), r);
        return base;
      });
      must(await db.from("ta_answers").insert(rows), "Create paper");
      await audit(w, "Assessment started", String(att.id), { code, attemptNo });
      return await paperView(att);
    },

    taGetAttempt: async (a, w) => {
      requireTeacher(w); await expireStale(w.id);
      const at = await ownAttempt(Number(a[0]), w);
      return at.status === "IN_PROGRESS" ? { open: true, paper: await paperView(at) } : { open: false, result: await resultView(at) };
    },
    taSaveAnswers: async (a, w) => {
      requireTeacher(w); const at = await ownAttempt(Number(a[0]), w);
      const s = await getSettings();
      if (at.status !== "IN_PROGRESS" || now().getTime() > new Date(at.due_at).getTime() + s.submit_grace_seconds * 1000) return { saved: false, closed: true };
      await saveDrafts(at, a[1] as any[]); return { saved: true, serverNow: now().toISOString() };
    },
    taSubmit: async (a, w) => {
      requireTeacher(w); const at = await ownAttempt(Number(a[0]), w);
      if (at.status !== "IN_PROGRESS") return await resultView(at);
      const s = await getSettings(), late = now().getTime() > new Date(at.due_at).getTime() + s.submit_grace_seconds * 1000;
      const done = await gradeAttempt(at.id, late ? null : (a[1] as any[]), late ? "AUTO_SUBMITTED" : (now().getTime() >= new Date(at.due_at).getTime() ? "AUTO_SUBMITTED" : "SUBMITTED"));
      await audit(w, "Assessment submitted", String(at.id), { score: done.score_pct, passed: done.passed });
      return await resultView(done);
    },
    taMyAttempts: async (_a, w) => {
      requireTeacher(w); await expireStale(w.id);
      const rows = must(await db.from("ta_attempts").select("*").eq("user_id", w.id).order("started_at", { ascending: false }), "Attempts") || [];
      return rows.map((x: any) => ({ id: x.id, assessment: x.assessment_code, attemptNo: x.attempt_no, status: x.status, scorePct: x.score_pct == null ? null : Number(x.score_pct), passed: x.passed, at: x.submitted_at || x.started_at }));
    },

    taSubmitSpeaking: async (a, w) => {
      requireTeacher(w); const at = await ownAttempt(Number(a[0]), w);
      if (at.status === "IN_PROGRESS") throw new Error("Submit the written test first, then record your speaking task.");
      const mime = S(a[1]).toLowerCase().split(";")[0]; const ext = AUDIO_EXT[mime]; if (!ext) throw new Error("Unsupported audio type.");
      const b64 = S(a[2]); if (!b64) throw new Error("No recording received.");
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      if (bin.length < 500) throw new Error("The recording is empty."); if (bin.length > SPEAKING_MAX_BYTES) throw new Error("The recording is too large (max 4 MB).");
      const ex = must(await db.from("ta_speaking").select("id,marks").eq("attempt_id", at.id).maybeSingle(), "Speaking");
      if (ex && ex.marks != null) throw new Error("Your recording has already been marked.");
      await ensureBucket();
      const path = "attempt-" + at.id + "-" + crypto.randomUUID().replace(/-/g, "").slice(0, 12) + "." + ext;
      const up = await db.storage.from(SPEAKING_BUCKET).upload(path, bin, { contentType: mime, upsert: false }); if (up.error) throw new Error("Could not store the recording: " + up.error.message);
      const s = await getSettings();
      if (ex) must(await db.from("ta_speaking").update({ storage_path: path, mime, bytes: bin.length, submitted_at: now().toISOString() }).eq("id", ex.id), "Speaking");
      else must(await db.from("ta_speaking").insert({ attempt_id: at.id, user_id: w.id, storage_path: path, mime, bytes: bin.length, max_marks: s.speaking_max_marks, submitted_at: now().toISOString() }), "Speaking");
      return { saved: true };
    },

    taAdminOverview: async (_a, w) => {
      requireAdmin(w); await expireStale();
      const settings = await getSettings();
      const users = await fetchAll("users", "id,name,role,is_active", (q) => q.eq("role", "Teacher").eq("is_active", true));
      const tt = await fetchAll("hw_timetable", "class,subject,teacher_name,is_activity");
      const ci = await fetchAll("class_incharge", "class_code,user_id,active", (q) => q.eq("active", true));
      const days = await loadChecklistDays();
      const attempts = await fetchAll("ta_attempts", "id,user_id,assessment_code,status,score_pct,passed,submitted_at,started_at");
      const passes = await fetchAll("ta_passes", "user_id,assessment_code");
      const speaking = await fetchAll("ta_speaking", "id,user_id,marks,max_marks");
      const pools = await fetchAll("ta_questions", "id,class_code,day", (q) => q.eq("status", "ACTIVE"));
      const rows = [];
      for (const u of users) {
        const set = new Set<string>();
        for (const r of tt) if (!r.is_activity && S(r.teacher_name).toLowerCase() === S(u.name).toLowerCase() && /spoken/i.test(S(r.subject)) && classCode(r.class)) set.add(classCode(r.class));
        if (!set.size) for (const r of ci) if (r.user_id === u.id && classCode(r.class_code)) set.add(classCode(r.class_code));
        const classes = [...set].sort(classSort); if (!classes.length) continue;
        const prog = progressFor(classes, days); const my = attempts.filter((x: any) => x.user_id === u.id);
        const pp: any = {}; for (const p of passes) if (p.user_id === u.id) pp[p.assessment_code] = true;
        const per: any = {};
        for (const def of ASSESSMENTS) {
          const mine = my.filter((x: any) => x.assessment_code === def.code && x.status !== "IN_PROGRESS");
          const poolN = pools.filter((q: any) => classes.includes(q.class_code) && q.day >= def.dayFrom && q.day <= def.dayTo).length;
          const el = eligibility(def.code, prog.doneDays, prog.lessonDays, pp, poolN, MIN_QUESTIONS);
          per[def.code] = { eligible: el.eligible && !pp[def.code], reasons: el.reasons, attempts: mine.length, open: my.some((x: any) => x.assessment_code === def.code && x.status === "IN_PROGRESS"),
            best: mine.length ? Math.max(...mine.map((x: any) => Number(x.score_pct) || 0)) : null, last: mine.length ? Number(mine.sort((x: any, y: any) => (x.submitted_at < y.submitted_at ? 1 : -1))[0].score_pct) : null,
            passed: !!pp[def.code], status: pp[def.code] ? "PASSED" : mine.length ? "FAILED" : el.eligible ? "READY" : "NOT_READY" };
        }
        const spk = speaking.filter((s: any) => s.user_id === u.id);
        rows.push({ userId: u.id, name: u.name, classes: classes.map(classLabel), daysDone: [...prog.doneDays].sort((x, y) => x - y), lessonCount: prog.lessonDays.size,
          progressPct: prog.lessonDays.size ? Math.round((prog.doneDays.size / prog.lessonDays.size) * 100) : 0, assessments: per, speakingPending: spk.filter((s: any) => s.marks == null).length });
      }
      const summary: any = { teachers: rows.length, assessments: {} };
      for (const def of ASSESSMENTS) {
        const att = rows.map((r) => r.assessments[def.code]); const best = att.filter((x: any) => x.best != null).map((x: any) => x.best);
        summary.assessments[def.code] = { passed: att.filter((x: any) => x.passed).length, failed: att.filter((x: any) => x.status === "FAILED").length, ready: att.filter((x: any) => x.status === "READY").length,
          avgBest: best.length ? Math.round((best.reduce((s: number, v: number) => s + v, 0) / best.length) * 10) / 10 : null, passRatePct: att.length ? Math.round((att.filter((x: any) => x.passed).length / att.length) * 100) : 0 };
      }
      return { settings, rows: rows.sort((x, y) => x.name.localeCompare(y.name)), summary };
    },
    taAdminTeacher: async (a, w) => {
      requireAdmin(w); const uid = Number(a[0]);
      const u = must(await db.from("users").select("id,name,role").eq("id", uid).maybeSingle(), "User"); if (!u) throw new Error("Teacher not found.");
      const at = must(await db.from("ta_attempts").select("*").eq("user_id", uid).order("started_at", { ascending: false }), "Attempts") || [];
      const sp = must(await db.from("ta_speaking").select("id,attempt_id,submitted_at,marks,max_marks,comments,evaluated_by").eq("user_id", uid), "Speaking") || [];
      return { teacher: { id: u.id, name: u.name }, attempts: at.map((x: any) => ({ id: x.id, assessment: x.assessment_code, attemptNo: x.attempt_no, status: x.status, scorePct: x.score_pct == null ? null : Number(x.score_pct), passMark: x.pass_mark_used == null ? null : Number(x.pass_mark_used),
        passed: x.passed, submittedAt: x.submitted_at, topics: x.topic_scores?.topics || [], speaking: sp.find((s: any) => s.attempt_id === x.id) || null })) };
    },
    taAdminAttempt: async (a, w) => { requireAdmin(w); return await resultView(await loadAttempt(Number(a[0])), true); },

    taGetSettings: async (_a, w) => { const s = await getSettings(); return isAdmin(w) ? s : { pass_mark_pct: s.pass_mark_pct, time_limit_minutes: s.time_limit_minutes }; },
    taSaveSettings: async (a, w) => {
      requireAdmin(w); const inp = a[0] || {}; const cur = await getSettings(); const next: any = JSON.parse(JSON.stringify(cur));
      const num = (v: any, lo: number, hi: number, label: string) => { const n = Number(v); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(label + " must be between " + lo + " and " + hi + "."); return n; };
      if (inp.pass_mark_pct != null) next.pass_mark_pct = num(inp.pass_mark_pct, 1, 100, "Pass mark");
      for (const c of ["A1", "A2", "A3"]) {
        if (inp["pass_mark_pct_" + c] === "" || inp["pass_mark_pct_" + c] === null) delete next["pass_mark_pct_" + c];
        else if (inp["pass_mark_pct_" + c] != null) next["pass_mark_pct_" + c] = num(inp["pass_mark_pct_" + c], 1, 100, "Pass mark " + c);
        if (inp.time_limit_minutes?.[c] != null) next.time_limit_minutes[c] = num(inp.time_limit_minutes[c], 1, 180, "Time limit");
        if (inp.question_count?.[c] != null) next.question_count[c] = Math.round(num(inp.question_count[c], MIN_QUESTIONS, 100, "Question count"));
      }
      if (inp.max_attempts != null) next.max_attempts = Math.round(num(inp.max_attempts, 0, 50, "Maximum attempts"));
      if (inp.retake_wait_minutes != null) next.retake_wait_minutes = Math.round(num(inp.retake_wait_minutes, 0, 10080, "Retake wait"));
      if (inp.speaking_max_marks != null) next.speaking_max_marks = num(inp.speaking_max_marks, 1, 100, "Speaking marks");
      if (inp.speaking_required_for_pass != null) next.speaking_required_for_pass = inp.speaking_required_for_pass === true;
      if (inp.speaking_min_marks_pct != null) next.speaking_min_marks_pct = num(inp.speaking_min_marks_pct, 1, 100, "Speaking minimum");
      for (const [k, v] of Object.entries(next)) must(await db.from("ta_settings").upsert({ key: k, value: v, updated_by: w.name, updated_at: now().toISOString() }, { onConflict: "key" }), "Save settings");
      await audit(w, "Assessment settings changed", "settings", next);
      return next;
    },

    taBankStats: async (_a, w) => {
      requireAdmin(w); const rows = await fetchAll("ta_questions", "class_code,day,qtype,status");
      const by: any = { total: rows.length, status: {}, qtype: {}, classes: {} };
      for (const r of rows) { by.status[r.status] = (by.status[r.status] || 0) + 1; by.qtype[r.qtype] = (by.qtype[r.qtype] || 0) + 1;
        const c = by.classes[r.class_code] || (by.classes[r.class_code] = { DRAFT: 0, ACTIVE: 0, RETIRED: 0, days: {} }); c[r.status]++; c.days[r.day] = (c.days[r.day] || 0) + 1; }
      return by;
    },
    taImportBank: async (a, w) => {
      requireAdmin(w); const list: any[] = Array.isArray(a[0]) ? a[0] : []; if (!list.length) throw new Error("No questions were sent.");
      if (list.length > 200) throw new Error("Send at most 200 questions per request.");
      const keys = list.map((q) => S(q.source_key)); if (keys.some((k) => !k)) throw new Error("Every question needs a source_key.");
      const have = new Set((must(await db.from("ta_questions").select("source_key").in("source_key", keys), "Existing") || []).map((r: any) => r.source_key));
      const fresh = list.filter((q) => !have.has(S(q.source_key)));
      for (const q of fresh) {
        if (!["TR_EN", "MISTAKE", "QA", "ORDER"].includes(q.qtype)) throw new Error("Bad question type.");
        if (q.qtype !== "ORDER" && !(Array.isArray(q.options) && q.options.filter((o: any) => o.is_correct).length === 1 && q.options.length >= 3)) throw new Error("A multiple-choice question needs 3+ options and exactly one correct option.");
      }
      let added = 0;
      if (fresh.length) {
        const ins = must(await db.from("ta_questions").insert(fresh.map((q) => ({ source_key: S(q.source_key), class_code: S(q.class_code), day: Number(q.day), qtype: q.qtype, topic: S(q.topic), prompt: S(q.prompt),
          prompt_hint: S(q.prompt_hint), accepted: q.accepted || [], explanation: S(q.explanation), source: S(q.source), status: "DRAFT" }))).select("id,source_key"), "Import");
        const idBy = new Map(ins.map((r: any) => [r.source_key, r.id])); const opts: any[] = [];
        for (const q of fresh) for (const o of q.options || []) opts.push({ question_id: idBy.get(S(q.source_key)), text: S(o.text), is_correct: o.is_correct === true });
        if (opts.length) must(await db.from("ta_options").insert(opts), "Import options");
        added = fresh.length;
      }
      return { added, skipped: list.length - added };
    },
    taSetQuestionStatus: async (a, w) => {
      requireAdmin(w); const f = a[0] || {}, status = S(f.status);
      if (!["ACTIVE", "DRAFT", "RETIRED"].includes(status)) throw new Error("Bad status.");
      const rows = await fetchAll("ta_questions", "id,class_code,day,qtype,status");
      const sel = rows.filter((r) => (!f.ids || f.ids.includes(r.id)) && (!f.classCodes || f.classCodes.includes(r.class_code)) && (!f.dayFrom || r.day >= f.dayFrom) && (!f.dayTo || r.day <= f.dayTo)
        && (!f.qtypes || f.qtypes.includes(r.qtype)) && (!f.fromStatus || r.status === f.fromStatus));
      if (!sel.length) return { changed: 0 };
      for (let i = 0; i < sel.length; i += 200) must(await db.from("ta_questions").update({ status, approved_by: status === "ACTIVE" ? w.name : null, approved_at: status === "ACTIVE" ? now().toISOString() : null }).in("id", sel.slice(i, i + 200).map((r) => r.id)), "Update status");
      await audit(w, "Question status changed", "bank", { status, count: sel.length, filter: { ...f, ids: f.ids ? f.ids.length : undefined } });
      return { changed: sel.length };
    },
    taBankList: async (a, w) => {
      requireAdmin(w); const f = a[0] || {};
      const rows = (await fetchAll("ta_questions", "id,class_code,day,qtype,topic,prompt,accepted,explanation,source,status", (q) => (f.classCode ? q.eq("class_code", S(f.classCode)) : q)))
        .filter((r) => (!f.day || r.day === Number(f.day)) && (!f.status || r.status === f.status) && (!f.qtype || r.qtype === f.qtype)).slice(0, 60);
      const opts = rows.length ? must(await db.from("ta_options").select("question_id,text,is_correct").in("question_id", rows.map((r) => r.id)), "Options") || [] : [];
      return rows.map((r) => ({ ...r, options: opts.filter((o: any) => o.question_id === r.id).map((o: any) => ({ text: o.text, isCorrect: o.is_correct })) }));
    },

    taSpeakingQueue: async (a, w) => {
      requireAdmin(w); const pendingOnly = a[0] !== false;
      const rows = await fetchAll("ta_speaking", "id,attempt_id,user_id,submitted_at,marks,max_marks,comments,evaluated_by,evaluated_at,bytes", (q) => (pendingOnly ? q.is("marks", null) : q));
      const users = rows.length ? must(await db.from("users").select("id,name").in("id", [...new Set(rows.map((r) => r.user_id))]), "Users") || [] : [];
      const att = rows.length ? must(await db.from("ta_attempts").select("id,assessment_code,attempt_no,speaking_prompt").in("id", rows.map((r) => r.attempt_id)), "Attempts") || [] : [];
      return rows.map((r) => ({ ...r, teacher: users.find((u: any) => u.id === r.user_id)?.name || "", assessment: att.find((x: any) => x.id === r.attempt_id)?.assessment_code, attemptNo: att.find((x: any) => x.id === r.attempt_id)?.attempt_no, prompt: att.find((x: any) => x.id === r.attempt_id)?.speaking_prompt || null }))
        .sort((x, y) => (x.submitted_at < y.submitted_at ? 1 : -1));
    },
    taSpeakingAudio: async (a, w) => {
      requireAdmin(w); const sp = must(await db.from("ta_speaking").select("storage_path,mime").eq("id", Number(a[0])).maybeSingle(), "Speaking"); if (!sp) throw new Error("Recording not found.");
      const r = await db.storage.from(SPEAKING_BUCKET).createSignedUrl(sp.storage_path, 600); if (r.error) throw new Error("Could not open the recording: " + r.error.message);
      return { url: r.data.signedUrl, mime: sp.mime, expiresInSeconds: 600 };
    },
    taSpeakingScore: async (a, w) => {
      requireAdmin(w); const id = Number(a[0]); const sp = must(await db.from("ta_speaking").select("*").eq("id", id).maybeSingle(), "Speaking"); if (!sp) throw new Error("Recording not found.");
      const marks = Number(a[1]); if (!Number.isFinite(marks) || marks < 0 || marks > Number(sp.max_marks)) throw new Error("Marks must be between 0 and " + sp.max_marks + ".");
      must(await db.from("ta_speaking").update({ marks, comments: S(a[2]), evaluated_by: w.name, evaluated_at: now().toISOString() }).eq("id", id), "Save marks");
      const settings = await getSettings(); const at = await loadAttempt(sp.attempt_id);
      if (settings.speaking_required_for_pass && at.status !== "IN_PROGRESS" && at.topic_scores?.writtenPassed) {
        const ok = finalPass(true, settings, { marks, max: Number(sp.max_marks) });
        must(await db.from("ta_attempts").update({ passed: ok }).eq("id", at.id), "Update pass");
        if (ok) await recordPass(at.user_id, at.assessment_code, at.id, Number(at.score_pct));
      }
      await audit(w, "Speaking marked", String(id), { marks });
      return { saved: true };
    },
  };

  async function ensureBucket() {
    const g = await db.storage.getBucket(SPEAKING_BUCKET);
    if (!g.data) {
      const c = await db.storage.createBucket(SPEAKING_BUCKET, { public: false, fileSizeLimit: SPEAKING_MAX_BYTES, allowedMimeTypes: Object.keys(AUDIO_EXT) });
      if (c.error && !/already exists/i.test(c.error.message)) throw new Error("Could not prepare recording storage: " + c.error.message);
    }
  }

  for (const k of Object.keys(handlers)) { const h = handlers[k]; handlers[k] = async (a, w) => h(a, await withId(w)); }
  return { handlers, assertLessonAllowed, lessonAccess, gateStatus, getSettings };
}
