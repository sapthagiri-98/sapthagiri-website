/* teacher-dashboard.js — the teacher's home: what needs doing today, at a glance, built for a phone.
   READ-ONLY. Uses the same existing APIs as the modules (attendance, fee follow-up, exams/marks, syllabus). Each card loads on
   its own with its own placeholder, so one slow or failing source never blanks the rest. Rules live in teacher-dashboard-logic.js. */
(function () {
  "use strict";
  var P = window.Portal, H = window.HomeLogic, TL = window.TeacherLogic, esc = P.esc;
  var STATE;

  function api(fn, args) { return P.api(fn, args || [], { overlay: false }); }
  function $(id) { return document.getElementById(id); }
  var LOADING = "<div class='td-skel' role='status' aria-label='Loading'><i></i><i></i></div>";
  var ORDER = ["att", "fee", "exam", "syl"];

  function frame(id, icon, title, href) {
    return "<section class='td-card' id='td-" + id + "'><a class='td-head' href='" + esc(href) + "'><span class='td-ic'><i class='material-icons'>" + icon + "</i></span><span class='td-t'>" + esc(title) +
      "</span><span class='td-pill' id='td-" + id + "-p'></span><i class='material-icons td-go'>chevron_right</i></a><div class='td-body' id='td-" + id + "-b'>" + LOADING + "</div></section>";
  }
  function body(id, html) { var b = $("td-" + id + "-b"); if (b) b.innerHTML = html; }
  function pill(id, n, word) {
    var p = $("td-" + id + "-p"); if (!p) return;
    p.className = "td-pill " + (n > 0 ? "bad" : "ok"); p.textContent = n > 0 ? n + " " + word : "All clear";
  }
  function done(id, n) { STATE.counts[id] = n; strip(); }
  function drop(id) { var c = $("td-" + id); if (c && c.parentNode) c.parentNode.removeChild(c); delete STATE.counts[id]; STATE.dropped[id] = true; strip(); }
  function fail(id, e, retry) {
    var raw = String((e && e.message) || ""), unknown = /unknown function/i.test(raw);
    body(id, "<div class='td-err' title='" + esc(raw) + "'><i class='material-icons'>cloud_off</i><span>" + (unknown ? "Not available yet" : "Couldn't load") + "</span>" + (unknown ? "" : "<button type='button' data-retry>Retry</button>") + "</div>");
    var b = $("td-" + id + "-b"), btn = b && b.querySelector("[data-retry]");
    if (btn) btn.addEventListener("click", function () { body(id, LOADING); run(id); });
    STATE.counts[id] = undefined; STATE.bad[id] = true; strip();
  }
  function run(id) { delete STATE.bad[id]; try { Promise.resolve(LOADERS[id]()).catch(function (e) { fail(id, e); }); } catch (e) { fail(id, e); } }

  /* ---- the strip at the top: one line saying what is pending ---- */
  var NAMES = { att: ["Attendance", "event_available"], fee: ["Fee calls", "support_agent"], exam: ["Exams & marks", "emoji_events"], syl: ["Syllabus", "fact_check"] };
  function strip() {
    var el = $("tdStrip"); if (!el) return;
    var ids = ORDER.filter(function (k) { return STATE.mine[k] && !STATE.dropped[k]; }), waiting = ids.some(function (k) { return STATE.counts[k] === undefined && !STATE.failed(k); });
    var pend = ids.filter(function (k) { return STATE.counts[k] > 0; });
    if (waiting && !pend.length) { el.className = "td-strip"; el.innerHTML = "<span class='td-sk'></span>"; return; }
    if (!pend.length && ids.some(function (k) { return STATE.bad[k]; })) { el.className = "td-strip"; el.innerHTML = "<i class='material-icons'>cloud_off</i><b>Some sections couldn't load</b><span>Tap Retry on the card</span>"; return; }
    if (!pend.length) { el.className = "td-strip ok"; el.innerHTML = "<i class='material-icons'>check_circle</i><b>You're all caught up</b><span>Nothing pending right now</span>"; return; }
    el.className = "td-strip";
    el.innerHTML = pend.map(function (k) { return "<a class='td-chip' href='#td-" + k + "'><i class='material-icons'>" + NAMES[k][1] + "</i>" + esc(NAMES[k][0]) + "<b>" + STATE.counts[k] + "</b></a>"; }).join("");
  }

  /* ---- shared lookups (one call each, reused by several cards) ---- */
  function who() { return STATE._who || (STATE._who = api("fuWhoAmI", []).catch(function () { return null; })); }
  function holidaysToday() { return STATE._hol || (STATE._hol = api("getHolidaysForDate", [STATE.now.date]).catch(function () { return { perClass: {} }; })); }

  /* ---------------- attendance ---------------- */
  var SLABEL = { done: ["check_circle", "Marked", "ok"], pending: ["pending_actions", "Not marked yet", "bad"], later: ["schedule", "Not started", "mute"], holiday: ["beach_access", "Holiday", "mute"], closed: ["event_busy", "No school today", "mute"] };
  function attendance() {
    var now = STATE.now;
    return Promise.all([api("getClassAttendanceSummary", [now.date]), holidaysToday(), who()]).then(function (r) {
      var summary = r[0], hol = r[1], me = r[2], per = (hol && hol.perClass) || {}, all = per.ALL;
      var school = now.weekday !== 0 && !(all && all.blocksMorning && all.blocksAfternoon);
      var mine = me && me.classCode ? TL.classAttendance(summary, me.classCode, hol, now.minutes, school) : null;
      if (mine) {
        var row = function (k, lab) { var s = mine[k], d = SLABEL[s.state] || SLABEL.later; return "<div class='td-row'><i class='material-icons " + d[2] + "'>" + d[0] + "</i><span>" + lab + "</span><b class='" + d[2] + "'>" + esc(s.state === "holiday" && s.reason ? s.reason : d[1]) + "</b></div>"; };
        body("att", "<div class='td-sub'>" + esc(H.classLabel(mine.className)) + "</div>" + row("morning", "Morning") + row("afternoon", "Afternoon") + (mine.pending ? "<a class='td-btn' href='attendance.html'>Mark attendance</a>" : ""));
        pill("att", mine.pending, "to mark"); return done("att", mine.pending);
      }
      var list = TL.campusAttendance(summary, TL.normCampus(P.Session.get().campus), hol, now.minutes, school);
      if (!school) body("att", "<div class='td-ok'><i class='material-icons'>event_busy</i>No school today</div>");
      else if (!list.length) body("att", "<div class='td-ok'><i class='material-icons'>check_circle</i>Nothing pending</div>");
      else body("att", "<div class='td-sub'>Classes still to mark</div><div class='td-chips'>" + list.slice(0, 12).map(function (x) { return "<span class='td-c bad'>" + esc(H.shortClass(x.className)) + "<small>" + (x.sessions.length === 2 ? "Both" : x.sessions[0] === "Morning" ? "AM" : "PM") + "</small></span>"; }).join("") + (list.length > 12 ? "<span class='td-c mute'>+" + (list.length - 12) + "</span>" : "") + "</div><a class='td-btn' href='attendance.html'>Mark attendance</a>");
      pill("att", school ? list.length : 0, "to mark"); done("att", school ? list.length : 0);
    });
  }

  /* ---------------- fee follow-up ---------------- */
  function fees() {
    var FP = window.FollowupPresentation; if (!FP) { drop("fee"); return Promise.resolve(); }
    return who().then(function (me) {
      if (!me || !me.classCode) { drop("fee"); return; }
      return api("fuMyClass", []).then(function (d) {
        var rows = d.students || []; rows.forEach(function (r) { r._p = FP.present(r, STATE.now.date); });
        var v = TL.feeView(rows), c = v.counts;
        var num = function (n, l, cls) { return "<div class='td-num " + (cls || "") + "'><b>" + n + "</b><span>" + l + "</span></div>"; };
        body("fee", "<div class='td-sub'>" + esc(d.classLabel || H.classLabel(me.classCode)) + "</div><div class='td-nums'>" + num(c.call, "Need a call", c.call ? "bad" : "") + num(c.overdue, "Overdue", c.overdue ? "bad" : "") + num(c.admin, "With admin", "") + "</div>" +
          (v.list.length ? "<ul class='td-list'>" + v.list.slice(0, 4).map(function (x) { return "<li><span>" + esc(x.name) + "</span><em class='" + (x.rank < 2 ? "bad" : "mute") + "'>" + x.tag + "</em></li>"; }).join("") + (v.list.length > 4 ? "<li class='more'>+" + (v.list.length - 4) + " more</li>" : "") + "</ul>" : "<div class='td-ok'><i class='material-icons'>check_circle</i>No calls pending</div>") +
          (v.pending ? "<a class='td-btn' href='class-followup.html'>Open follow-ups</a>" : ""));
        pill("fee", v.pending, "to call"); done("fee", v.pending);
      });
    });
  }

  /* ---------------- exams & marks ---------------- */
  function dayWord(d) { return d <= 0 ? "Today" : d === 1 ? "Tomorrow" : d + " days"; }
  var MAX_GRIDS = 40;
  function exams() {
    var me = STATE.me, bad = 0, today = H.istNow().date;
    var safe = function (p) { return p.catch(function () { bad++; return null; }); };
    return Promise.all([safe(api("getTeacherAssignedExamsForSyllabus", [me])), safe(api("marksGetTeacherExamOptions", [me]))]).then(function (r) {
      if (bad === 2) throw new Error("Exams unavailable");
      var targets = TL.marksTargets(r[1]), budget = MAX_GRIDS;
      /* check each assessment's real marks grid, so exams whose marks are already entered are not listed */
      var checks = targets.map(function (t) {
        var comps = t.components.length ? t.components : ["DIRECT"];
        return Promise.all(comps.map(function (c) { if (budget-- <= 0) return null; return api("marksGetGrid", [t.className, t.subject, t.bucket, c]).catch(function () { return null; }); }));
      });
      return Promise.all(checks).then(function (grids) { return { assigned: r[0], marks: TL.marksPending(targets, grids), marksKnown: r[1] != null }; });
    }).then(function (x) {
      var v = TL.examsView(x.assigned || [], x.marks, today), html = "";
      if (v.marks.length) html += "<div class='td-sub'>Marks to enter</div><div class='td-chips'>" + v.marks.slice(0, 6).map(function (m) { return "<span class='td-c bad'>" + esc(H.shortClass(m.className)) + "<small>" + esc(m.subject) + " \u00B7 " + esc(m.bucket) + "</small></span>"; }).join("") + (v.marks.length > 6 ? "<span class='td-c mute'>+" + (v.marks.length - 6) + "</span>" : "") + "</div>";
      if (v.upcoming.length) html += "<div class='td-sub'>Upcoming</div><ul class='td-list'>" + v.upcoming.slice(0, 3).map(function (e) { return "<li><span>" + esc(H.shortClass(e.grade)) + " \u00B7 " + esc(e.subject) + (e.hasSyllabus ? "" : "<small class='warn'>syllabus not added</small>") + "</span><em class='" + (e.daysLeft <= 1 ? "bad" : "mute") + "'>" + dayWord(e.daysLeft) + "</em></li>"; }).join("") + "</ul>";
      if (!html) html = "<div class='td-ok'><i class='material-icons'>check_circle</i>No exams or marks pending</div>";
      else if (v.pending) html += "<a class='td-btn' href='examinations-tracker.html'>Open exams</a>";
      body("exam", html); pill("exam", v.pending, "pending"); done("exam", v.pending);
    });
  }

  /* ---------------- syllabus ---------------- */
  function syllabus() {
    return api("getTeacherClassSubjects", [STATE.me]).then(function (pairs) {
      pairs = (pairs || []).slice(0, 14);
      if (!pairs.length) { drop("syl"); return; }
      return Promise.all(pairs.map(function (p) { return api("getSyllabusAndPlansCatalog", [p.className, p.subject, STATE.me]).catch(function () { return null; }); })).then(function (cats) {
        var v = TL.syllabusView(pairs, cats, STATE.now.date);
        if (!v.checked) throw new Error("Syllabus unavailable");
        body("syl", v.rows.length ? "<ul class='td-list'>" + v.rows.slice(0, 4).map(function (x) { return "<li><span>" + esc(H.shortClass(x.classCode)) + " \u00B7 " + esc(x.subject) + "<small>" + x.doneDue + " of " + x.due + " due lessons done</small></span><em class='bad'>" + x.overdue + " overdue<small>since " + esc(x.since) + "</small></em></li>"; }).join("") + (v.rows.length > 4 ? "<li class='more'>+" + (v.rows.length - 4) + " more</li>" : "") + "</ul><a class='td-btn' href='syllabus.html'>Open syllabus</a>"
          : "<div class='td-ok'><i class='material-icons'>check_circle</i>On track" + (v.checked < v.asked ? " <small>(" + v.checked + " of " + v.asked + " checked)</small>" : "") + "</div>");
        pill("syl", v.overdue, "overdue"); done("syl", v.overdue);
      });
    });
  }
  var LOADERS = { att: attendance, fee: fees, exam: exams, syl: syllabus };

  /* host: the element to fill. session: P.Session.get(). Only the cards for modules this teacher can open are shown. */
  function mount(session, host) {
    var ids = (P.getVisibleModules(session) || []).map(function (m) { return m.id; });
    var mine = { att: ids.indexOf("attendance") >= 0, fee: true, exam: ids.indexOf("examstrack") >= 0, syl: ids.indexOf("syllabus") >= 0 };
    STATE = { mine: mine, counts: {}, dropped: {}, now: H.istNow(), me: TL.cleanName(session.name) || session.name, bad: {}, failed: function (k) { return !!STATE.bad[k]; } };
    var shown = ORDER.filter(function (k) { return mine[k]; });
    host.innerHTML = "<div class='td-strip' id='tdStrip'><span class='td-sk'></span></div><div class='td-grid'>" +
      shown.map(function (k) { return k === "att" ? frame("att", "event_available", "Attendance", "attendance.html") : k === "fee" ? frame("fee", "support_agent", "Fee follow-up", "class-followup.html") : k === "exam" ? frame("exam", "emoji_events", "Exams & marks", "examinations-tracker.html") : frame("syl", "fact_check", "Syllabus", "syllabus.html"); }).join("") + "</div>";
    shown.forEach(run);
  }
  window.TeacherDashboard = { mount: mount };
})();
