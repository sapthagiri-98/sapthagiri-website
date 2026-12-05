/* management-home.js — Management Home (Blueprint §4, UX Spec screens 1–7). Exceptions first; every number comes from mi-api (rd* handlers),
   computed on the server from existing school data. Nothing is typed in here except the one-time exam-name confirmation.
   Areas are views of ONE destination (hash routing) — no sub-tabs inside a view; click a row for supporting records. */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var RD = window.RD, esc = RD.esc, ROOT, AREAS = [["home", "Home"], ["attendance", "Attendance"], ["marks", "Exams & marks"], ["syllabus", "Syllabus"], ["fees", "Fee follow-up"], ["teachers", "Teachers"], ["spoken", "Spoken English & FLN"]];
  var CARD_AREA = { attendance: "attendance", marks: "marks", syllabus: "syllabus", fees: "fees", fln: "spoken", staff: "teachers" };
  function api(fn, args) { return P.api(fn, args || [], { overlay: false }); }
  function pills(cur) { return "<div class='rd-pills no-print'>" + AREAS.map(function (a) { return "<a class='rd-pill" + (a[0] === cur ? " on" : "") + "' href='#" + a[0] + "'>" + esc(a[1]) + "</a>"; }).join("") + "</div>"; }
  function frame(cur, title, note) { ROOT.innerHTML = "<h2>" + esc(title) + "</h2><p class='x-note'>" + esc(note || "") + "</p>" + pills(cur) + "<div id='area'></div>"; return RD.$("area"); }

  /* ---------- 1. Home ---------- */
  function home() {
    var el = frame("home", "Management Home", "Only things that need a decision are shown. Click a card for the evidence."); var cards = "<div class='rd-cards' id='cards'></div><div id='trend'></div><div id='homehow'></div>";
    el.innerHTML = cards;
    RD.load(RD.$("cards"), api("rdHome"), function (d) {
      RD.$("cards").innerHTML = d.cards.concat([{ id: "staff", label: "Staff: repeated gaps", value: null, detail: "Loading…", available: true, loading: true }]).map(card).join("");
      RD.$("trend").innerHTML = d.missedByMonth && d.missedByMonth.length ? "<div class='x-card'><h4>Attendance sessions never saved, by month</h4>" + RD.bars(d.missedByMonth.map(function (m) { return [m.month.slice(5) + "/" + m.month.slice(2, 4), m.missed]; })) + "<div class='x-muted'>Class-sessions with no attendance saved (Sundays, holidays and half-days excluded). Open Attendance for the full year audit.</div></div>" : "";
      RD.$("homehow").innerHTML = RD.how("Each card counts items that break its rule (see the area page for the exact rule). Nothing is scored or ranked.", Object.keys(d.sources).map(function (k) { return k + ": " + d.sources[k]; }).join(" · "));
      api("rdTeachers", [{ months: 1 }]).then(function (t) {
        var n = t.staff.available ? t.staff.rows.filter(function (r) { return r.repeatedGap; }).length : null, c = RD.$("card-staff"); if (!c) return;
        c.outerHTML = card({ id: "staff", label: "Staff: repeated gaps", value: n, detail: t.staff.available ? (n ? "Same weekday absent 3+ times (last month)" : "None this month") : t.staff.reason, available: t.staff.available });
      }).catch(function () { var c = RD.$("card-staff"); if (c) c.outerHTML = card({ id: "staff", label: "Staff: repeated gaps", value: null, detail: "", available: false, reason: "Staff service unavailable" }); });
    });
  }
  function card(c) {
    var cls = !c.available ? "na" : c.value > 0 && c.id !== "fln" ? "hot" : c.value > 0 ? "warn" : "";
    return "<button class='rd-card " + cls + "' id='card-" + c.id + "' onclick=\"location.hash='" + (CARD_AREA[c.id] || "home") + "'\"><div class='l'>" + esc(c.label) + "</div><div class='v'>" + (c.available ? (c.value == null ? "…" : esc(c.value)) : "Not available") + "</div><div class='d'>" + esc(c.available ? c.detail : (c.reason || "")) + "</div></button>";
  }

  /* ---------- 2. Attendance ---------- */
  function attendance() {
    var el = frame("attendance", "Attendance — exceptions and year audit", "Expected = every class × Morning/Afternoon on working days (Sundays, holidays and closures excluded; a half-day holiday removes only its session).");
    el.innerHTML = "<div id='a1'></div>";
    RD.load(el, api("rdAttendance"), function (a) {
      var rows = a.today.map(function (m) { return { cells: [esc(RD.cls(m.classCode)), esc(m.session), esc(m.responsible || "—"), RD.badge("Not saved", "bad")], detail: "Class in-charge: " + esc(m.responsible || "not assigned") + ". Nothing has been saved for " + esc(m.session) + " on " + esc(m.date) + "." }; });
      var t = a.totals;
      el.innerHTML = "<div class='x-stats'><div class='x-stat " + (a.today.length ? "hot" : "ok") + "'><b>" + a.today.length + "</b><span>not saved today</span></div><div class='x-stat'><b>" + t.missing + "</b><span>sessions never saved (year)</span></div><div class='x-stat'><b>" + t.genuineLate + "</b><span>late by the teacher</span></div><div class='x-stat'><b>" + t.bulk + "</b><span>bulk / import / correction</span></div><div class='x-stat'><b>" + t.unclassified + "</b><span>cannot be classified</span></div></div>" +
        "<div class='x-card'><h4>Today's exceptions</h4>" + RD.drill(["Class", "Session", "Responsible", "Issue"], rows, "Every due session has been saved.") + (a.recent.length ? "<div class='x-muted'>" + a.recent.length + " earlier session(s) in the last 7 days were never saved — see the year audit below.</div>" : "") + "</div>" +
        "<div class='x-card'><h4>Academic-year audit (" + esc(a.period.from) + " → " + esc(a.period.to) + ")</h4><div class='x-bar'><label>Show <select id='af'><option value='all'>All classes</option><option value='issue'>Only classes with issues</option></select></label></div><div id='ayear'></div>" + (a.note ? "<div class='x-muted'>" + esc(a.note) + "</div>" : "") + "</div>" +
        "<div class='x-card'><h4>Repeated omissions this term</h4>" + (a.repeated.length ? RD.drill(["Class in-charge", "Sessions never saved", "Pattern"], a.repeated.map(function (p) { return { cells: [esc(p.person), esc(p.count), esc(Object.keys(p.weekdays).map(function (k) { return p.weekdays[k] + " " + k; }).join(", "))] }; })) : "<div class='x-empty'>No one has 3 or more missed sessions this term.</div>") + "</div>" +
        RD.how("expected sessions = working days × 2 sessions per class (from the holiday list); missing = expected with no row; a late entry is counted only when the first-save time and its source (teacher / office bulk / import / correction) are recorded — older entries are 'cannot be classified' and are never counted against a teacher.", "attendance_records (att_date, class, session, first_marked_at, entry_source), holidays, class_incharge");
      function draw() { var f = RD.$("af").value, list = a.byClass.filter(function (c) { return f === "all" || c.missing + c.genuineLate > 0; });
        RD.$("ayear").innerHTML = RD.drill(["Class", "In-charge", "Expected", "Missing", "Late (teacher)", "Bulk / correction", "Coverage"], list.map(function (c) { return { cells: [esc(RD.cls(c.classCode)), esc(c.incharge || "—"), esc(c.expected), c.missing ? RD.badge(c.missing, "warn") : "0", esc(c.genuineLate), esc(c.bulkOrCorrection), c.coverage == null ? "—" : RD.meter(c.coverage) + esc(c.coverage) + "%"], detail: c.missing ? "<b>Sessions never saved:</b> " + esc(c.missingDates.join(", ") + (c.missing > c.missingDates.length ? " … and " + (c.missing - c.missingDates.length) + " more" : "")) : "Every expected session was saved." + (c.unclassified ? " " + esc(c.unclassified) + " entries predate first-entry tracking and cannot be classified." : "") }; }), "No class has issues.");
      }
      RD.$("af").onchange = draw; draw();
    });
  }

  /* ---------- 3. Exams & marks ---------- */
  function marks() {
    var el = frame("marks", "Exams and marks entry", "How quickly marks reach the system after each exam, and which entries are still missing."); el.innerHTML = "";
    RD.load(el, api("rdMarks"), function (m) {
      if (!m.available) return mapping(el, m);
      var t = m.totals, rows = m.rows.map(function (r) { return { cells: [esc(RD.cls(r.classCode)), esc(r.subject), esc(r.bucket), esc(r.teacher || "—"), esc(r.examEnd), r.firstEntry ? esc(r.firstEntry) : RD.badge("No marks yet", r.missingEntirely ? "bad" : ""), r.turnaroundDays != null ? RD.badge(r.turnaroundDays + " days", r.late ? "bad" : "ok") : RD.badge(r.daysWaiting + " days waiting", r.late ? "bad" : ""), r.completeness == null ? "—" : RD.meter(r.completeness) + esc(r.completeness) + "%"], detail: esc(r.studentsWithMarks) + " of " + esc(r.roster) + " students have a mark or an absent flag." + (r.incompleteAfterWeek ? " Some students are still missing after a week." : "") }; });
      el.innerHTML = "<div class='x-stats'><div class='x-stat'><b>" + t.classSubjects + "</b><span>exams held (class-subject)</span></div><div class='x-stat " + (t.late ? "warn" : "ok") + "'><b>" + t.late + "</b><span>late or incomplete (&gt; 7 days)</span></div><div class='x-stat " + (t.missingEntirely ? "hot" : "ok") + "'><b>" + t.missingEntirely + "</b><span>no marks at all</span></div></div>" +
        "<div class='x-card'><h4>Marks entry — slowest first</h4>" + RD.drill(["Class", "Subject", "Exam", "Teacher", "Exam ended", "First marks", "Turnaround", "Entered"], rows, "No exam in the confirmed mapping has been held yet.") + "</div>" +
        "<div class='rd-two'><div class='x-card'><h4>Repeat delays (evidence, not a ranking)</h4>" + (m.repeatNeedsBuckets ? "<div class='x-empty rd-na'>Needs marks from at least 3 exams.</div>" : m.repeat.length ? RD.drill(["Teacher", "Late in"], m.repeat.map(function (r) { return { cells: [esc(r.teacher), esc(r.lateBuckets.length + " of " + r.ofBuckets + " recent exams (" + r.lateBuckets.join(", ") + ")")] }; })) : "<div class='x-empty'>No teacher was late in 2 of the last 3 exams.</div>") + "</div>" +
        "<div class='x-card'><h4>Median days to first marks, by exam</h4>" + (m.trend.some(function (x) { return x.medianDays != null; }) ? RD.bars(m.trend.filter(function (x) { return x.medianDays != null; }).map(function (x) { return [x.bucket, x.medianDays]; })) : "<div class='x-empty'>No turnaround yet.</div>") + "</div></div>" +
        (t.notTrackedSubjects ? "<div class='x-muted'>" + t.notTrackedSubjects + " planned class-subject(s) have no marks rows at all and are not tracked here.</div>" : "") +
        RD.how("turnaround = date of first marks entry − exam end date (first-entry time where recorded, otherwise last-save time — treat as approximate for older rows); entered % = students with a mark or an absent flag ÷ students on roll; late = more than 7 days.", "exam_plan (dates), exam_bucket_map (confirmed names), exam_marks (entered_at, first_entered_at), student_enrollments");
    });
  }
  function mapping(el, m) {
    RD.load(el, api("rdExamMapGet"), function (g) {
      el.innerHTML = "<div class='x-card'><h4>One-time step: confirm how exam names match the marks columns</h4><p class='x-note'>Marks can only be monitored after you confirm which exam on the timetable each marks column belongs to. This is shown once; you can change it later.</p>" +
        "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Exam name on the plan</th><th>Marks column</th></tr></thead><tbody>" + g.map.map(function (r, i) { return "<tr><td>" + esc(r.plan_exam_name) + "</td><td><input data-i='" + i + "' value='" + esc(r.bucket) + "' maxlength='20' style='width:110px'></td></tr>"; }).join("") + "</tbody></table></div>" +
        (g.unmapped.length ? "<div class='x-muted'>Not mapped (ignored for monitoring): " + esc(g.unmapped.join(", ")) + "</div>" : "") + "<div class='x-muted'>Marks columns in use: " + esc(g.marksBuckets.join(", ")) + "</div><div class='x-bar'><button class='x-btn primary' id='mapok'>Confirm this mapping</button></div></div>";
      RD.$("mapok").onclick = function () { var items = g.map.map(function (r, i) { return { plan_exam_name: r.plan_exam_name, bucket: el.querySelector("input[data-i='" + i + "']").value.trim() }; });
        RD.$("mapok").disabled = true; api("rdExamMapConfirm", [{ items: items }]).then(function () { RD.toast("Mapping confirmed"); marks(); }).catch(function (e) { RD.$("mapok").disabled = false; RD.toast(e.message, false); }); };
    });
  }

  /* ---------- 4. Syllabus ---------- */
  function syllabus() {
    var el = frame("syllabus", "Syllabus against exams", "Is each subject where it should be today — compared with its own lesson plan, not a flat percentage."); el.innerHTML = "";
    RD.load(el, api("rdSyllabus"), function (s) {
      if (!s.available) { el.innerHTML = RD.na(s.reason); return; }
      var st = { BEHIND: ["Behind", "bad"], SLIGHTLY_BEHIND: ["Slightly behind", "warn"], ON_TRACK: ["On track", "ok"] };
      var rows = s.rows.map(function (r) { return { cells: [esc(RD.cls(r.classCode)), esc(r.subject), esc(r.teacher || "—"), r.nextExam ? esc(r.nextExam.name + " · " + r.nextExam.date) : "—", esc(r.expectedPct) + "%", esc(r.actualPct) + "%", RD.badge(st[r.status][0] + (r.status === "ON_TRACK" ? "" : " (" + r.gapPts + " pts)"), st[r.status][1])], detail: "<div class='rd-two'><div>Expected by today " + RD.meter(r.expectedPct, true) + "</div><div>Actual " + RD.meter(r.actualPct) + "</div></div>" + esc(r.lessonsWithTarget) + " of " + esc(r.lessons) + " lessons have a planned month. Last update: " + (r.lastUpdate ? esc(r.lastUpdate.slice(0, 10)) + " (" + r.daysSinceUpdate + " days ago)" : "no update recorded") + (r.staleWhileBehind ? ". <b>Behind and not updated for 3+ weeks.</b>" : "") }; });
      el.innerHTML = "<div class='x-stats'><div class='x-stat " + (s.totals.behind ? "hot" : "ok") + "'><b>" + s.totals.behind + "</b><span>behind plan (&gt; 10 pts)</span></div><div class='x-stat'><b>" + s.totals.slightlyBehind + "</b><span>slightly behind</span></div><div class='x-stat ok'><b>" + s.totals.onTrack + "</b><span>on track</span></div></div>" +
        "<div class='x-card'><h4>Class-subjects, most behind first</h4>" + RD.drill(["Class", "Subject", "Teacher", "Next exam", "Expected", "Actual", "Status"], rows) + "</div>" +
        "<div class='x-card'><h4>Syllabus finished before exams</h4>" + (s.finishedBeforeExam.length ? RD.drill(["Exam", "Class-subjects", "Finished 7+ days before"], s.finishedBeforeExam.map(function (e) { return { cells: [esc(e.exam), esc(e.total), esc(e.ready + " (" + Math.round(e.ready / e.total * 100) + "%)")] }; })) : "<div class='x-empty rd-na'>" + (s.mappingConfirmed ? "No mapped exam has been held yet." : "Confirm the exam mapping on the Exams & marks view to see this.") + "</div>") + "</div>" +
        "<div class='x-card' id='scope'></div>" + (s.totals.withoutTargets ? "<div class='x-muted'>" + s.totals.withoutTargets + " class-subject(s) have no planned month on any lesson and are not shown (Not available).</div>" : "") +
        RD.how("expected % = lessons whose planned month has passed (the current month counts in proportion to the days gone) ÷ lessons with a planned month; actual % = lessons marked completed ÷ the same lessons; behind = more than 10 points under expected. Spoken English lessons are tracked separately.", "syllabus_lessons (target_month), syllabus_lesson_progress, exam_plan, optional exam_syllabus_scope");
      scopeUI(RD.$("scope"));
    });
  }

  /* ---------- 5. Fees ---------- */
  var FR = { NEVER_CONTACTED: "Never contacted", NO_ANSWER_X3: "No answer 3 times", REFUSED: "Refused", REFERRED: "Referred", PROMISE_OVERDUE: "Promise overdue" };
  function fees() {
    var el = frame("fees", "Fee follow-up", "Reads the follow-up records staff already make. Nothing new to type."); el.innerHTML = "";
    RD.load(el, api("rdFees"), function (f) {
      var t = f.totals, flt = "all";
      function table() { var rows = f.cases.filter(function (c) { return flt === "all" || (flt === "mgmt" && c.needsManagement) || (flt === "overdue" && c.promiseState === "OVERDUE"); }).slice(0, 200).map(function (c) { return { cells: [esc(c.name), esc(RD.cls(c.classCode)), esc(RD.money(c.outstanding)), esc(c.contacts), c.lastContact ? esc(c.lastContact + " · " + (c.lastOutcome || "")) : "—", c.promisedOn ? esc(c.promisedOn) + (c.promiseState === "OVERDUE" ? " " + RD.badge("overdue", "bad") : "") : "—", c.reasons.length ? c.reasons.map(function (r) { return RD.badge(FR[r], "warn"); }).join(" ") : RD.badge("On track", "ok")], detail: c.history.length ? "<b>Recent contacts:</b> " + esc(c.history.map(function (h) { return h.date + " " + h.outcome + (h.by ? " (" + h.by + ")" : ""); }).join(" · ")) : "No contact has been recorded for this student." }; });
        RD.$("ft").innerHTML = RD.drill(["Student", "Class", "Outstanding", "Contacts", "Last contact", "Promised for", "Status"], rows, "No cases match."); }
      el.innerHTML = "<div class='x-stats'><div class='x-stat'><b>" + t.contactsThisWeek + "</b><span>contacts this week</span></div><div class='x-stat " + (t.overduePromises ? "hot" : "ok") + "'><b>" + t.overduePromises + "</b><span>promises overdue</span></div><div class='x-stat'><b>" + t.neverContacted + "</b><span>with dues, never contacted</span></div><div class='x-stat " + (t.needsManagement ? "warn" : "ok") + "'><b>" + t.needsManagement + "</b><span>need management</span></div></div>" +
        "<div class='x-card'><h4>Cases</h4><div class='x-bar'><select id='ff'><option value='all'>All students with dues</option><option value='mgmt'>Needs management</option><option value='overdue'>Promise overdue</option></select></div><div id='ft'></div></div>" +
        "<div class='x-card'><h4>Contacts by staff (this month)</h4>" + RD.drill(["Staff", "Contacts", "Reached", "Promises"], f.byStaff.map(function (s) { return { cells: [esc(s.staff), esc(s.contacts), esc(s.reached), esc(s.promised)] }; }), "No contacts logged this month.") + "</div><div class='x-muted'>" + esc(f.note) + "</div>" +
        RD.how("outstanding = charges − non-void payments (current year); needs management = never contacted, last 3 contacts all 'no answer', refused, referred, or a promised date has passed with no payment since the promise.", "fee_charges, fee_payments, fu_contacts");
      RD.$("ff").onchange = function () { flt = this.value; table(); }; table();
    });
  }

  /* ---------- 6. Teachers ---------- */
  function teachers() {
    var el = frame("teachers", "Teachers — responsibilities and evidence", "Counts, dates and trends only. No scores and no rankings."); el.innerHTML = "";
    RD.load(el, api("rdTeachers", [{ months: 3 }]), function (t) {
      var s = t.staff, punct;
      if (!s.available) punct = RD.na(s.reason);
      else punct = RD.drill(["Teacher", "Present", "Late arrivals", "Absent", "Leave", "Half days", "Repeated pattern"], s.rows.map(function (r) { return { cells: [esc(r.name), esc(r.present), r.late ? esc(r.late + " (" + r.lateMinutes + " min)") : "0", r.absent ? RD.badge(r.absent, "warn") : "0", esc(r.leave), esc(r.halfDay), r.repeatedGap ? RD.badge(r.repeatedGap, "warn") : "—"], detail: (r.lateDates.length ? "<b>Late on:</b> " + esc(r.lateDates.join(", ")) + ". " : "") + (r.absentDates.length ? "<b>Absent on:</b> " + esc(r.absentDates.join(", ")) + ". " : "") + (r.unpaidLeaveMonths ? "Unpaid leave in payroll: " + esc(r.unpaidLeaveMonths) + " day(s)." : "") }; }), "No staff attendance in this period.");
      el.innerHTML = "<div class='x-card'><h4>Punctuality and leave" + (s.available ? " — " + esc(s.months.slice().reverse().join(", ")) : "") + "</h4>" + punct + (s.available ? "<div class='x-muted'>" + esc(s.plannedVsUnplanned.reason) + (s.unresolvedPunches ? " " + esc(s.unresolvedPunches) + " biometric punch(es) could not be matched to a person." : "") + "</div>" : "") + "</div>" +
        "<div class='x-card'><h4>Responsibilities (independent facts)</h4>" + RD.drill(["Teacher", "Attendance missed (class in-charge, this term)", "Marks entries late", "Subjects behind plan"], t.responsibilities.rows.map(function (r) { return { cells: [esc(r.teacher), r.attendanceMissed == null ? "—" : esc(r.attendanceMissed), r.marksTracked ? esc((r.marksLate || 0) + " of " + r.marksTracked) + (r.marksRepeat ? " · " + esc(r.marksRepeat) : "") : "—", r.syllabusTracked ? esc((r.syllabusBehind || 0) + " of " + r.syllabusTracked) : "—"] }; }), "No teacher responsibilities could be matched.") +
        (t.responsibilities.unmatchedTimetableNames.length ? "<div class='x-muted'>Timetable names not linked to a user (not assigned to anyone): " + esc(t.responsibilities.unmatchedTimetableNames.map(function (u) { return u.name; }).join(", ")) + "</div>" : "") + "</div>" +
        RD.how("late arrival = first biometric punch after shift start + grace, counted only when a punch exists (a missing punch is 'absent', never 'late'); student-attendance times are never used; planned vs unplanned leave needs a leave-notice record, which does not exist, so it is not shown.", "staff-attendance-api (TeamOffice punches, shifts, adjustments), payroll_monthly, class_incharge, teaching assignments");
    });
  }

  /* ---------- 7. Spoken English & FLN ---------- */
  var SE_NAMES = { SILENT: "Silent", WORDS: "Words", SENTENCES: "Sentences", FLUENT: "Fluent" };
  var DOM = { "FLN-READ": "Reading", "FLN-ARITH": "Arithmetic", "FLN-WRITE": "Writing", "FLN-SENT": "Sentences", "FLN-NUM": "Numbers" };
  function spoken() {
    var el = frame("spoken", "Spoken English and FLN", "Is each programme running, and are children moving up — without testing every child on everything."); el.innerHTML = "";
    RD.load(el, api("rdSpokenFln"), function (d) {
      var se = d.spoken.rows, fl = d.fln;
      el.innerHTML = "<div class='rd-two'><div class='x-card'><h4>Spoken English</h4>" + RD.drill(["Class", "Lessons taught", "Checked", "Speaking sentences+", "Movement"], se.map(function (r) { return { cells: [esc(RD.cls(r.classCode)), r.adherencePct == null ? "<span class='rd-na'>not available</span>" : esc(r.lessonsTaught + " of " + r.lessonsPlanned + " (" + r.adherencePct + "%)"), r.checked ? esc(r.checked + " of " + r.students) : RD.badge("not checked", "warn"), r.checked ? esc(r.speaking + " of " + r.checked) : "—", r.comparable ? esc(r.rose + " of " + r.comparable + " moved up") : "<span class='rd-na'>needs 2 checks</span>"], detail: r.checked ? esc(Object.keys(r.distribution).map(function (k) { return SE_NAMES[k] + ": " + r.distribution[k]; }).join(" · ")) + ". Last check: " + esc(r.lastCheckMonth) + "." + (r.stale ? " <b>Not re-checked for 6+ weeks.</b>" : "") : "No monthly speaking check has been recorded for this class." }; })) + "<div class='x-muted'>" + esc(d.spoken.note) + "</div></div>" +
        "<div class='x-card'><h4>Foundational learning (Classes 1–5)</h4>" + (fl.ladderConfigured ? RD.drill(["Class", "Assessed", "At grade level", "Below", "Improved", "Last check"], fl.rows.map(function (r) { return { cells: [esc(RD.cls(r.classCode)), r.assessed ? esc(r.assessed + " of " + r.students) : RD.badge("not assessed", "warn"), esc(r.atGradeLevel), r.belowGradeLevel ? RD.badge(r.belowGradeLevel, "warn") : "0", esc(r.competenciesImproved), r.lastAssessment ? esc(r.lastAssessment) + (r.belowNotRechecked ? " " + RD.badge(r.belowNotRechecked + " not re-checked", "bad") : "") : "—"], detail: r.supportList.length ? "<b>Children needing support:</b> <span class='rd-names'>" + r.supportList.map(function (x) { return esc(x.name) + " (" + x.domains.map(function (c) { return DOM[c] || c; }).join(", ") + (x.notRechecked ? ", not re-checked" : "") + ")"; }).join("; ") + "</span>" : r.assessed ? "No child is below grade level." : "No FLN assessment has been recorded for this class yet — class teachers record the baseline from My Work." }; })) + "<div class='x-muted'>" + esc(fl.definition) + "</div>" : RD.na("the FLN ladder has not been installed in the database yet")) + "</div></div>" +
        RD.how("Spoken English: lessons marked taught ÷ lessons planned by their month; speaking level = the teacher's monthly 4-level check. FLN: five-step ladder; a child is below grade level when the latest Reading or Arithmetic step is lower than the class's expected step; children not yet assessed are 'not assessed', never counted as below.", "syllabus_lessons (SpokenEnglish), se_checks, sg_results (FLN ladders)") + "<div class='x-card' id='ladder'></div>";
      ladderUI(RD.$("ladder"));
    });
  }


  /* Exam coverage: which lessons each exam covers (falls back to the planned month when not set). */
  function scopeUI(box) {
    var cur = { exam: "", cls: "" };
    function shell(g) {
      box.innerHTML = "<h4>Exam coverage — which lessons does each exam cover?</h4><p class='x-muted'>Optional. Where nothing is set, the lesson plan's months decide what an exam covers. Setting the last lesson an exam covers makes the 'syllabus finished before exam' count exact.</p>" +
        "<div class='x-bar'><select id='sce'><option value=''>Choose an exam…</option>" + g.exams.map(function (e) { return "<option" + (e === cur.exam ? " selected" : "") + ">" + esc(e) + "</option>"; }).join("") + "</select> <select id='scc'><option value=''>Class…</option>" + g.classes.map(function (c) { return "<option value='" + c + "'" + (c === cur.cls ? " selected" : "") + ">" + esc(RD.cls(c)) + "</option>"; }).join("") + "</select></div><div id='scb'></div>";
      RD.$("sce").onchange = RD.$("scc").onchange = function () { cur.exam = RD.$("sce").value; cur.cls = RD.$("scc").value; body(); };
      if (cur.exam && cur.cls) body();
    }
    function body() {
      var b = RD.$("scb"); if (!cur.exam || !cur.cls) { b.innerHTML = ""; return; }
      RD.load(b, api("rdScopeGet", [{ examName: cur.exam, classCode: cur.cls }]), function (g) {
        if (!g.subjects.length) { b.innerHTML = "<div class='x-empty rd-na'>This exam has no subjects planned for " + esc(RD.cls(cur.cls)) + ".</div>"; return; }
        b.innerHTML = "<div class='x-scroll'><table class='x-tbl'><thead><tr><th>Subject</th><th>Exam date</th><th>Exam covers lessons up to</th></tr></thead><tbody>" + g.subjects.map(function (s, i) {
          return "<tr><td><b>" + esc(s.subject) + "</b></td><td>" + esc(s.examDate || "—") + "</td><td>" + (s.lessons.length ? "<select data-i='" + i + "'><option value=''>Use the lesson plan's months (default)</option>" + s.lessons.map(function (l) { return "<option value='" + l.sort + "'" + (s.lastLessonSort === l.sort ? " selected" : "") + ">" + esc(l.sort + ". " + l.name) + "</option>"; }).join("") + "</select>" : "<span class='rd-na'>no lessons in the syllabus</span>") + "</td></tr>"; }).join("") + "</tbody></table></div><div class='x-bar'><button class='x-btn primary' id='scs'>Save coverage</button></div>";
        RD.$("scs").onclick = function () {
          var items = g.subjects.filter(function (s) { return s.lessons.length; }).map(function (s) { var i = g.subjects.indexOf(s), v = b.querySelector("select[data-i='" + i + "']").value; return { subject: s.subject, lastLessonSort: v === "" ? null : Number(v) }; });
          RD.$("scs").disabled = true; api("rdScopeSave", [{ examName: cur.exam, classCode: cur.cls, items: items }]).then(function (r) { RD.toast("Saved (" + r.set + " set, " + r.cleared + " back to default)"); syllabus(); }).catch(function (e) { RD.$("scs").disabled = false; RD.toast(e.message, false); });
        };
      });
    }
    api("rdScopeGet", []).then(shell).catch(function (e) { box.innerHTML = RD.na(e.message); });
  }

  /* FLN ladder: the five steps and the expected (grade-level) step per class — Management can adjust the expected step. */
  function ladderUI(box) {
    api("rdFlnLadder", []).then(function (g) {
      if (!g.available) { box.innerHTML = "<h4>FLN ladder</h4>" + RD.na(g.reason); return; }
      var rows = g.domains.map(function (d) { return { cells: [esc(d.name), g.classes.map(function (c) { var x = d.byClass[c]; return x ? esc(RD.cls(c)) + ": step " + esc(x.expected) : ""; }).join(" · ")], detail: "<table class='x-tbl'><tr><th>Class</th><th>Step 1</th><th>Step 2</th><th>Step 3</th><th>Step 4</th><th>Step 5</th><th>Expected step</th></tr>" + g.classes.map(function (c) { var x = d.byClass[c]; return x ? "<tr><td>" + esc(RD.cls(c)) + "</td>" + x.steps.map(function (t) { return "<td>" + esc(t) + "</td>"; }).join("") + "<td><select data-d='" + esc(d.code) + "' data-c='" + c + "'>" + [1, 2, 3, 4, 5].map(function (n) { return "<option" + (n === x.expected ? " selected" : "") + ">" + n + "</option>"; }).join("") + "</select></td></tr>" : ""; }).join("") + "</table>" }; });
      box.innerHTML = "<h4>FLN ladder and expected steps</h4><p class='x-muted'>Five observable steps per skill. 'Expected step' is what a child in that class should be able to do; below it counts as below grade level. " + esc(g.note) + "</p>" + RD.drill(["Skill", "Expected step by class"], rows) + "<div class='x-bar'><button class='x-btn' id='lds'>Save expected steps</button></div>";
      RD.$("lds").onclick = function () { var items = [].slice.call(box.querySelectorAll("select[data-d]")).map(function (sel) { return { code: sel.getAttribute("data-d"), classCode: sel.getAttribute("data-c"), expected: Number(sel.value) }; }); RD.$("lds").disabled = true; api("rdFlnExpectSave", [{ items: items }]).then(function (r) { RD.toast("Saved " + r.saved + " expected step(s)"); spoken(); }).catch(function (e) { RD.$("lds").disabled = false; RD.toast(e.message, false); }); };
    }).catch(function (e) { box.innerHTML = RD.na(e.message); });
  }

  var VIEWS = { home: home, attendance: attendance, marks: marks, syllabus: syllabus, fees: fees, teachers: teachers, spoken: spoken };
  function route() { var h = (location.hash || "#home").slice(1); (VIEWS[h] || home)(); }
  function boot() {
    var s = P.bootPage("mgmthome"); if (!s) return; ROOT = RD.$("root");
    if (s.role !== "Management") { ROOT.innerHTML = "<div class='x-empty'>Management Home is for Management only.</div>"; return; }
    window.addEventListener("hashchange", route); route();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
