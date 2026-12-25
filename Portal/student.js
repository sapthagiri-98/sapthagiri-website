/* student.js — Student / Parent portal pages. School records are only read; the one thing sent is a parent's own message. */
(function () {
  "use strict";
  var SS = window.StudentSession, sess = SS.get();
  if (!sess) { location.replace("login.html#parent"); return; }
  var $ = function (id) { return document.getElementById(id); }, main = $("main");
  var SCHOOL = (window.PORTAL_CONFIG || {}).SCHOOL || {};

  /* ---------------- helpers ---------------- */
  function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function icon(n) { return '<i class="material-icons" aria-hidden="true">' + n + "</i>"; }
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function utc(d) { return new Date(d + "T00:00:00Z"); }
  function add(d, n) { return new Date(utc(d).getTime() + n * 86400000).toISOString().slice(0, 10); }
  function dow(d) { return utc(d).getUTCDay(); }
  function gap(a, b) { return Math.round((utc(b) - utc(a)) / 86400000); }
  function day(d, year) { if (!d) return ""; var x = utc(d); return DAYS[x.getUTCDay()].slice(0, 3) + ", " + x.getUTCDate() + " " + MON[x.getUTCMonth()].slice(0, 3) + (year ? " " + x.getUTCFullYear() : ""); }
  function short(d) { var x = utc(d); return x.getUTCDate() + " " + MON[x.getUTCMonth()].slice(0, 3); }
  function span(a, b) { return a === b ? day(a) : short(a) + " to " + short(b); }
  function monthName(m) { return MON[+m.slice(5) - 1] + " " + m.slice(0, 4); }
  function shiftMonth(m, n) { return new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).toISOString().slice(0, 7); }
  function money(n) { return "₹" + Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 }); }
  function clock(t) { if (!t) return ""; var h = +t.slice(0, 2); return ((h + 11) % 12 + 1) + ":" + t.slice(3) + (h < 12 ? " am" : " pm"); }
  function title(s) { s = String(s || ""); return s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(\-])([a-z])/g, function (_, a, b) { return a + b.toUpperCase(); }) : s; }
  function when(from, to, today) { var n = gap(today, from); return n > 1 ? "in " + n + " days" : n === 1 ? "tomorrow" : n === 0 ? "today" : to >= today ? "going on now" : ""; }
  function bar(p) { return '<div class="bar" aria-hidden="true"><span style="width:' + Math.max(0, Math.min(100, p || 0)) + '%"></span></div>'; }
  function empty(i, t, s) { return '<div class="card empty">' + icon(i) + "<b>" + esc(t) + "</b>" + esc(s || "") + "</div>"; }
  function note(t) { return '<div class="note">' + icon("info") + "<span>" + esc(t) + "</span></div>"; }
  function nowMin() { var d = new Date(Date.now() + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }
  function mins(t) { return +t.slice(0, 2) * 60 + +t.slice(3); }
  function each(sel, fn) { Array.prototype.forEach.call(main.querySelectorAll(sel), fn); }

  function two(n) { return String(n || "").split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w.charAt(0); }).join("").toUpperCase(); }
  /* every subject keeps one colour and mark on all pages */
  var SUBJ = [[/telugu/i, "అ", "#b4460e", "#ffe9dc"], [/hindi/i, "अ", "#a3195b", "#fde4ef"], [/english|grammar|spoken/i, "Aa", "#1f56b5", "#e2ecfd"], [/math/i, "π", "#6a35b8", "#eee6fc"], [/phy|chem|science/i, "*science", "#04707f", "#d9f3f6"],
    [/bio|evs|environment/i, "*eco", "#1c7430", "#e0f4e2"], [/social|hist|geo/i, "*public", "#8a5300", "#fdeecb"], [/^g\.?k|general/i, "*lightbulb", "#8f4a00", "#fff0c2"], [/^cs$|comput/i, "*computer", "#3d4a63", "#e6eaf2"], [/draw|colou?r|art|craft/i, "*palette", "#a8231c", "#fde6e3"], [/game|sport|p\.?e\.?t?$|yoga/i, "*sports_soccer", "#1c7430", "#e0f4e2"]];
  function hue(s) { for (var i = 0; i < SUBJ.length; i++) if (SUBJ[i][0].test(s)) return SUBJ[i]; return [0, "*auto_stories", "#8a1618", "#fbe9e9"]; }
  function mark(s) { var h = hue(String(s || "")), g = h[1].charAt(0) === "*"; return '<span class="mark" aria-hidden="true" style="color:' + h[2] + ";background:" + h[3] + '">' + (g ? icon(h[1].slice(1)) : h[1]) + "</span>"; }
  function sbar(s, p) { return '<div class="bar" aria-hidden="true"><span style="width:' + Math.max(0, Math.min(100, p || 0)) + "%;background:" + hue(s)[2] + '"></span></div>'; }
  function ring(p, text) { var c = 2 * Math.PI * 42, v = Math.max(0, Math.min(100, p || 0)); return '<div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42"/><circle class="v" cx="50" cy="50" r="42" stroke-dasharray="' + c * v / 100 + " " + c + '"/></svg><div><b class="num">' + (p == null ? "–" : p + "%") + "</b><span>" + text + "</span></div></div>"; }

  /* ---------------- data: kept for two minutes while moving between pages ---------------- */
  var store = {};
  function load(fn, args) {
    var k = fn + JSON.stringify(args || []), hit = store[k];
    if (hit && Date.now() - hit.at < 120000) return hit.p;
    var p = SS.call(fn, args); store[k] = { at: Date.now(), p: p };
    p.catch(function () { delete store[k]; });
    return p;
  }

  /* ---------------- pages ---------------- */
  var PAGES = {
    home: ["Home", "home"], attendance: ["Attendance", "event_available"], diary: ["Diary", "menu_book"], exams: ["Exams", "edit_note"], fees: ["Fees", "account_balance_wallet"],
    timetable: ["Timetable", "schedule"], holidays: ["Holidays", "beach_access"], feedback: ["Feedback", "forum"], profile: ["Profile", "person"]
  }, LIST = Object.keys(PAGES), TABS = ["home", "attendance", "diary", "exams", "fees"], state = {};

  function classRow(p, on) { return '<div class="slot' + (on ? " on" : "") + '">' + mark(p.subject) + '<time><b>' + clock(p.start) + "</b>to " + clock(p.end) + '</time><div class="grow"><b>' + esc(p.subject) + "</b>" + (p.teacher ? '<div class="muted">' + esc(p.teacher) + "</div>" : "") + "</div>" + (on ? '<span class="pill bad">Now</span>' : "") + "</div>"; }
  function homework(e) { var none = /^no\s*(home\s*work|hw)\.?$/i.test(e.text.trim()); return '<div class="hw' + (none ? " none" : "") + '">' + mark(e.subject) + '<div class="grow"><h4>' + esc(e.subject) + "</h4><p>" + esc(none ? "No homework" : e.text) + "</p></div></div>"; }
  function attendanceWord(d) {
    if (!d) return ["t-off", "hourglass_empty", "Attendance not marked yet", "It appears here once the school marks it"];
    var parts = [], w = { P: "present", A: "absent" };
    if (d.m) parts.push("Morning " + w[d.m]); if (d.a) parts.push("Afternoon " + w[d.a]);
    var all = [d.m, d.a].filter(Boolean), p = all.filter(function (x) { return x === "P"; }).length;
    return p === all.length ? ["t-good", "check_circle", "Present", parts.join(" · ")] : p ? ["t-half", "timelapse", "Present for half the day", parts.join(" · ")] : ["t-bad", "cancel", "Absent", parts.join(" · ")];
  }

  var draw = {
    home: function () {
      return load("spHome").then(function (d) {
        var p = d.profile, fam = d.family || [], hr = new Date(Date.now() + 330 * 60000).getUTCHours(), a = d.holiday && !d.attendance.today ? ["t-off", "beach_access", title(d.holiday.reason)] : attendanceWord(d.attendance.today), due = d.fee.balance > 0, billed = d.fee.charged || d.fee.collected;
        var h = '<section class="hero">';
        if (fam.length > 1) h += '<div class="kids" role="group" aria-label="Choose a child">' + fam.map(function (k) { return '<button data-kid="' + esc(k.id) + '" aria-pressed="' + (k.id === p.id) + '"><span aria-hidden="true">' + esc(two(k.name)) + "</span>" + esc(title(k.name).split(" ")[0]) + "</button>"; }).join("") + "</div>";
        h += '<div class="who"><div class="grow"><p>' + (hr < 12 ? "Good morning" : hr < 16 ? "Good afternoon" : "Good evening") + "</p><h2>" + esc(title(p.name)) + "</h2><p>" + esc(p.className) + (p.roll ? " · Roll " + esc(p.roll) : "") + '</p><a class="state ' + a[0] + '" href="#attendance">' + icon(a[1]) + esc(a[2]) + '</a></div><a href="#attendance" aria-label="Attendance ' + (d.attendance.percent == null ? "not marked yet" : d.attendance.percent + " percent") + '">' + ring(d.attendance.percent, "attendance") + "</a></div></section>";
        h += '<div class="grid cols lift"><div class="stack">';
        if (!d.holiday && d.timetable.length) {
          var t = nowMin(), cur = d.timetable.filter(function (x) { return mins(x.start) <= t && mins(x.end) > t; })[0], nx = d.timetable.filter(function (x) { return mins(x.start) > t; })[0], f = cur || nx;
          if (f) h += '<a class="card live" href="#timetable">' + mark(f.subject) + '<div class="grow"><small>' + (cur ? "Now · ends " + clock(f.end) : "Next · " + clock(f.start)) + "</small><b>" + esc(f.subject) + "</b>" + (cur ? bar((t - mins(f.start)) / (mins(f.end) - mins(f.start)) * 100) : "") + "</div>" + (cur && nx ? '<div class="then"><small>Then</small>' + esc(nx.subject) + "</div>" : icon("chevron_right")) + "</a>";
        }
        h += '<div class="two"><a class="card fee' + (due ? "" : " clear") + '" href="#fees">' + icon(due || !billed ? "account_balance_wallet" : "verified") + "<small>" + (due ? "Fee due" : billed ? "Fees" : "Fees") + '</small><b class="num">' + (due ? money(d.fee.balance) : billed ? "All paid" : "–") + "</b>" + (d.fee.charged > 0 ? bar(d.fee.collected / d.fee.charged * 100) + '<span class="num">' + money(d.fee.collected) + " paid</span>" : "<span>Not entered yet</span>") + "</a>";
        var e = d.nextExam, x = e && e.papers[0], n = e ? gap(d.today, x.date) : 0;
        h += '<a class="card next" href="#exams">' + icon("event") + "<small>" + (e ? esc(e.name) : "Next exam") + '</small><b class="num">' + (!e ? "None" : n > 1 ? n + " days" : n === 1 ? "Tomorrow" : "Today") + "</b>" + (e ? "<span>" + esc(x.subject) + "<br>" + day(x.date) + "</span>" : "<span>No dates yet</span>") + "</a></div>";
        h += '<section><div class="card-h"><h3>Homework</h3><a class="more" href="#diary">Diary</a></div>' + (d.diary.length ? '<div class="reel" tabindex="0" aria-label="Homework today">' + d.diary.map(function (q) { return '<a class="card" href="#diary">' + mark(q.subject) + "<b>" + esc(q.subject) + "</b><p>" + esc(q.text) + "</p></a>"; }).join("") + "</div>" : '<a class="card quiet" href="#diary">' + icon(d.holiday ? "beach_access" : "hourglass_empty") + "<span>" + (d.holiday ? "No homework today" : "Not entered yet today") + (d.lastDiaryDate && d.lastDiaryDate < d.today ? '<br><small>Last entry ' + day(d.lastDiaryDate) + "</small>" : "") + "</span></a>") + "</section></div>";
        h += '<div class="stack">';
        if (d.latest) h += '<a class="card" href="#exams/marks"><div class="card-h"><div><small class="muted">Latest marks</small><h3>' + esc(d.latest.label) + '</h3></div><b class="score num">' + d.latest.percent + '%</b></div><div class="cols-c" aria-hidden="true">' + (d.latest.papers || []).slice(0, 8).map(function (q) { var v = q.absent || !q.max ? 0 : q.scored / q.max * 100; return '<div><span class="num">' + (q.absent ? "Ab" : q.scored) + '</span><i style="height:' + Math.max(4, v * .7) + "px;background:" + hue(q.subject)[2] + '"></i><small>' + esc(q.subject.slice(0, 3)) + "</small></div>"; }).join("") + "</div></a>";
        h += '<nav class="tiles" aria-label="More pages">' + ["timetable", "holidays", "feedback", "profile"].map(function (k) { return '<a href="#' + k + '">' + icon(PAGES[k][1]) + PAGES[k][0] + "</a>"; }).join("") + "</nav>";
        if (d.holidays.length) h += '<section><div class="card-h"><h3>Holidays ahead</h3><a class="more" href="#holidays">All</a></div><div class="reel days" tabindex="0" aria-label="Holidays ahead">' + d.holidays.map(function (q) { return '<a class="card" href="#holidays"><small>' + MON[utc(q.from).getUTCMonth()].slice(0, 3) + '</small><b class="num">' + utc(q.from).getUTCDate() + "</b><p>" + esc(title(q.reason)) + "</p></a>"; }).join("") + "</div></section>";
        main.innerHTML = h + "</div></div>";
        each("[data-kid]", function (b) { b.onclick = function () {
          var id = b.getAttribute("data-kid"); if (id === p.id) return;
          each("[data-kid]", function (o) { o.disabled = true; o.setAttribute("aria-pressed", String(o === b)); });
          SS.call("spSwitch", [id]).then(function (r) { enter(SS.save(r)); }).catch(fail);
        }; });
        /* fetch the other tabs quietly so that they open at once */
        setTimeout(function () { ["spAttendance", "spExams", "spFees"].forEach(function (f) { load(f).catch(function () {}); }); load("spDiary", [d.today.slice(0, 7)]).catch(function () {}); }, 500);
      });
    },

    attendance: function () {
      return load("spAttendance").then(function (d) {
        var m = state.attMonth || d.today.slice(0, 7), sel = state.attDay || "", first = m + "-01", sum = d.months.filter(function (x) { return x.month === m; })[0];
        function off(x) { return d.holidays.filter(function (h) { return h.from <= x && h.to >= x; })[0]; }
        var h = '<div class="grid cols"><section class="card"><div class="step"><button id="prev" aria-label="Previous month"' + (m <= d.start.slice(0, 7) ? " disabled" : "") + ">" + icon("chevron_left") + "</button><h3>" + monthName(m) + '</h3><button id="next" aria-label="Next month"' + (m >= d.today.slice(0, 7) ? " disabled" : "") + ">" + icon("chevron_right") + '</button></div><div class="cal">' + "SMTWTFS".split("").map(function (c) { return "<span>" + c + "</span>"; }).join("");
        for (var i = 0; i < dow(first); i++) h += "<div></div>";
        for (var x = first; x.slice(0, 7) === m; x = add(x, 1)) {
          var v = d.days[x], hol = off(x), all = v ? [v.m, v.a].filter(Boolean) : [], p = all.filter(function (q) { return q === "P"; }).length;
          var k = all.length ? (p === all.length ? "P" : p ? "H" : "A") : hol && hol.session === "Full Day" ? "O" : dow(x) === 0 ? "S" : x > d.today ? "F" : "";
          var word = { P: "present", H: "half day", A: "absent", O: "holiday", S: "Sunday", F: "", "": "not marked" }[k];
          h += '<button class="' + k + (x === d.today ? " now" : "") + '" data-day="' + x + '" aria-pressed="' + (x === sel) + '" aria-label="' + day(x) + (word ? ", " + word : "") + '">' + +x.slice(8) + (/[PAHO]/.test(k) ? "<small>" + { P: "P", A: "A", H: "½", O: "Hol" }[k] + "</small>" : "") + "</button>";
        }
        h += "</div>";
        if (sel && sel.slice(0, 7) === m) { var w = d.days[sel] ? attendanceWord(d.days[sel]) : null, hs = off(sel); h += '<p class="sp"><b>' + day(sel) + ":</b> " + esc(w ? w[2] + ". " + w[3] : hs ? "" : dow(sel) === 0 ? "Sunday" : sel > d.today ? "Not yet" : "Not marked") + (hs ? (w ? ". " : "") + esc(title(hs.reason)) + (hs.session === "Full Day" ? " holiday" : " (" + hs.session.toLowerCase() + " off)") : "") + "</p>"; }
        h += '<div class="key"><span><i style="background:#0b7a55"></i>Present</span><span><i style="background:#b42318"></i>Absent</span><span><i style="background:#d99a1c"></i>Half day</span><span><i style="background:#7d92bd"></i>Holiday</span></div></section>';
        h += '<div class="stack"><section class="card"><div class="card-h"><h3>' + monthName(m) + "</h3>" + (sum ? '<span class="pill">' + sum.percent + "%</span>" : "") + "</div>" + (sum ? '<div class="sum num"><div><b>' + sum.present + "</b><span>Days present</span></div><div><b>" + sum.absentDays + "</b><span>Full days absent</span></div><div><b>" + sum.halfDays + "</b><span>Half days</span></div></div>" : '<p class="muted">No attendance marked in this month.</p>') + "</section>";
        h += '<section class="card"><div class="card-h"><h3>This year</h3><span class="pill">' + (d.total.percent == null ? "–" : d.total.percent + "%") + '</span></div><p class="muted">' + d.total.present + " days present out of " + d.total.marked + ' marked</p><div class="sp">' + d.months.map(function (q) { return '<div class="mk"><div><span>' + monthName(q.month) + '</span><span class="num"><b>' + q.percent + '%</b> <span class="muted">' + q.present + "/" + q.marked + "</span></span></div>" + bar(q.percent) + "</div>"; }).join("") + "</div></section></div></div>";
        main.innerHTML = h;
        function go(n) { state.attMonth = shiftMonth(m, n); state.attDay = ""; draw.attendance(); }
        $("prev").onclick = function () { go(-1); }; $("next").onclick = function () { go(1); };
        each("[data-day]", function (b) { b.onclick = function () { state.attDay = b.getAttribute("data-day"); draw.attendance().then(function () { var n = main.querySelector('[data-day="' + state.attDay + '"]'); if (n) n.focus(); }); }; });
      });
    },

    diary: function () {
      var today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
      if (!state.diaryDay) state.diaryDay = dow(today) === 0 ? add(today, -1) : today;
      var sel = state.diaryDay, mon = add(sel, -((dow(sel) + 6) % 7)), sat = add(mon, 5), months = [mon.slice(0, 7)];
      if (sat.slice(0, 7) !== months[0] && sat.slice(0, 7) <= today.slice(0, 7)) months.push(sat.slice(0, 7));
      return Promise.all(months.map(function (m) { return load("spDiary", [m]); })).then(function (r) {
        if (state.diaryDay !== sel) return;
        var list = [], hols = []; r.forEach(function (x) { list = list.concat(x.entries); hols = hols.concat(x.holidays); });
        var end = r[0].today, start = r[0].start, own = list.filter(function (e) { return e.date === sel; }), hol = hols.filter(function (h) { return h.from <= sel && h.to >= sel && h.session === "Full Day"; })[0];
        var h = '<div class="narrow"><div class="step"><button id="prev" aria-label="Previous week"' + (mon <= start ? " disabled" : "") + ">" + icon("chevron_left") + "</button><h3>" + short(mon) + " to " + short(sat) + '</h3><button id="next" aria-label="Next week"' + (add(mon, 7) > end ? " disabled" : "") + ">" + icon("chevron_right") + '</button></div><div class="week">';
        for (var i = 0; i < 6; i++) { var x = add(mon, i), has = list.some(function (e) { return e.date === x; }); h += '<button data-day="' + x + '" class="' + (has ? "has" : "") + '" aria-pressed="' + (x === sel) + '" aria-label="' + day(x) + (has ? ", has homework entries" : "") + '"' + (x > end ? " disabled" : "") + ">" + DAYS[dow(x)].slice(0, 3) + "<b>" + +x.slice(8) + "</b><em></em></button>"; }
        h += '</div><div class="card-h"><h3>' + (sel === end ? "Today, " : "") + day(sel) + "</h3>" + (own.length ? '<span class="muted">' + own.length + (own.length === 1 ? " subject" : " subjects") + "</span>" : "") + "</div>";
        h += own.length ? '<div class="stack">' + own.map(homework).join("") + "</div>" : empty("menu_book", hol ? title(hol.reason) : dow(sel) === 0 ? "Sunday" : "Nothing entered for this day", hol ? "School holiday" : sel === end ? "Teachers usually enter homework by the evening." : "");
        main.innerHTML = h + '<div class="pick"><label for="dp">Go to a date</label><input type="date" id="dp" value="' + sel + '" min="' + start + '" max="' + end + '"></div></div>';
        function go(d) { state.diaryDay = d > end ? end : d < start ? start : d; draw.diary().catch(fail); }
        $("prev").onclick = function () { go(add(sat, -7)); }; $("next").onclick = function () { go(add(mon, 7)); };
        $("dp").onchange = function () { if (/^\d{4}-\d\d-\d\d$/.test(this.value)) go(this.value); };
        each("[data-day]", function (b) { b.onclick = function () { go(b.getAttribute("data-day")); }; });
      });
    },

    exams: function (sub) {
      return load("spExams").then(function (d) {
        var marks = sub === "marks", h = '<div class="narrow"><div class="seg"><button data-go="exams" aria-pressed="' + !marks + '">Upcoming</button><button data-go="exams/marks" aria-pressed="' + marks + '">Marks</button></div><div class="stack">';
        if (!marks) h += d.upcoming.length ? d.upcoming.map(function (e, i) {
          return '<details class="card"' + (i === 0 ? " open" : "") + '><summary class="exam-h"><div class="grow"><h3>' + esc(e.name) + '</h3><span class="muted">' + span(e.from, e.to) + " · " + e.papers.length + (e.papers.length === 1 ? " paper" : " papers") + '</span></div><span class="pill' + (gap(d.today, e.from) <= 7 ? " warn" : "") + '">' + when(e.from, e.to, d.today) + "</span>" + icon("expand_more") + '</summary><div class="body">' +
            e.papers.map(function (p) { return '<div class="paper"><div class="date"><b>' + +p.date.slice(8) + "</b>" + MON[+p.date.slice(5, 7) - 1].slice(0, 3) + "<br>" + DAYS[dow(p.date)].slice(0, 3) + '</div><div class="grow"><b>' + esc(p.subject) + "</b>" + (p.max ? ' <span class="muted">' + p.max + " marks</span>" : "") + (p.syllabus.length ? "<ul>" + p.syllabus.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ul>" : '<div class="muted">Syllabus not given yet</div>') + "</div></div>"; }).join("") + "</div></details>";
        }).join("") : empty("event", "No exams announced", "Dates and syllabus appear here when the school schedules them.");
        else h += d.results.length ? d.results.map(function (e, i) {
          return '<details class="card"' + (i === 0 ? " open" : "") + '><summary class="exam-h"><div class="grow"><h3>' + esc(e.label) + '</h3><span class="muted num">' + (e.date ? day(e.date) + " · " : "") + e.scored + " out of " + e.max + '</span></div><b class="num">' + e.percent + "%</b>" + icon("expand_more") + '</summary><div class="body">' +
            e.papers.map(function (p) { return '<div class="mk sm">' + mark(p.subject) + '<div class="grow"><div><span>' + esc(p.subject) + "</span>" + (p.absent ? '<span class="pill bad">Absent</span>' : '<span class="num"><b>' + p.scored + '</b> <span class="muted">/ ' + p.max + "</span></span>") + "</div>" + sbar(p.subject, p.max ? p.scored / p.max * 100 : 0) + "</div></div>"; }).join("") + (e.pending ? '<p class="muted sp">Marks for ' + e.pending + (e.pending === 1 ? " more subject are" : " more subjects are") + " not entered yet.</p>" : "") + "</div></details>";
        }).join("") : empty("edit_note", "No marks yet", "Marks appear here after teachers enter them.");
        main.innerHTML = h + "</div></div>";
        each("[data-go]", function (b) { b.onclick = function () { location.hash = b.getAttribute("data-go"); }; });
      });
    },

    fees: function () {
      return load("spFees").then(function (d) {
        var y = d.years.filter(function (x) { return x.year === (state.feeYear || d.currentYear); })[0] || d.years[0], any = y.heads.length || y.receipts.length;
        var h = d.years.length > 1 ? '<div class="seg" style="max-width:420px">' + d.years.map(function (x) { return '<button data-year="' + esc(x.year) + '" aria-pressed="' + (x === y) + '">' + esc(x.year) + "</button>"; }).join("") + "</div>" : "";
        if (!any) { main.innerHTML = h + empty("account_balance_wallet", "Fees not entered yet", "The fee details for " + y.year + " appear here when the office enters them."); }
        else {
          var due = y.balance > 0, n = y.receipts.length, byDate = state.feeView === "date", moved = !!y.carriedTo;
          var FEE = { OLD_DUE: ["history", "#8a5300", "#fdeecb"], STUDY_MAT: ["menu_book", "#1f56b5", "#e2ecfd"], TUITION: ["school", "#8a1618", "#fbe9e9"], TRANSPORT: ["directions_bus", "#04707f", "#d9f3f6"] };
          function pays(l) {   // every payment made towards this fee, newest first
            var out = [];
            d.years.forEach(function (q) { q.receipts.forEach(function (r) { r.parts.forEach(function (x) { if (x.label === l.label && (l.code === "OLD_DUE" ? q === y : x.year === y.year)) out.push({ date: r.date, mode: r.mode, amount: x.amount }); }); }); });
            return out.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
          }
          function payRow(x) { return "<li>" + icon("check_circle") + '<span class="grow">' + (x.date ? day(x.date, true) : "Date not recorded") + (x.mode ? " · " + esc(x.mode) : "") + '</span><b class="num">' + money(x.amount) + "</b></li>"; }
          /* total - paid = due, set out like a bill */
          h += '<div class="grid cols"><div class="stack"><section class="card bill' + (due ? "" : " clear") + '"><div class="bill-h"><span>' + (!due ? "Fees " + esc(y.year) : moved ? "Unpaid in " + esc(y.year) : "To pay now") + '</span><b class="num">' + (due ? money(y.balance) : "All paid") + "</b>" + (due ? "" : icon("verified")) + '</div><dl class="num"><div><dt>Total fee, ' + esc(y.year) + "</dt><dd>" + money(y.charged) + "</dd></div><div><dt>Paid" + (n ? ", " + n + (n === 1 ? " payment" : " payments") : "") + "</dt><dd>" + (y.collected > 0 ? "− " : "") + money(y.collected) + '</dd></div><div class="tot"><dt>' + (moved ? "Unpaid" : "Due") + "</dt><dd>" + money(y.balance) + "</dd></div></dl></section>";
          if (moved) h += '<button class="card quiet moved" data-year="' + esc(y.carriedTo) + '">' + icon("arrow_forward") + "<span>Moved to " + esc(y.carriedTo) + '<br><small>This amount is now the Old Due of ' + esc(y.carriedTo) + ". It is not extra.</small></span></button>";
          if (SCHOOL.phone) h += '<a class="ask wide-only" href="tel:' + esc(SCHOOL.phone) + '">' + icon("call") + "Question about fees? Call " + esc(SCHOOL.phone) + "</a>";
          h += '</div><div class="stack"><div class="seg" style="margin:0"><button data-view="fee" aria-pressed="' + !byDate + '">Each fee</button><button data-view="date" aria-pressed="' + byDate + '">Payments' + (n ? " (" + n + ")" : "") + "</button></div>";
          if (!byDate) h += y.heads.map(function (l) {
            var f = FEE[l.code] || ["receipt_long", "#6a35b8", "#eee6fc"], list = pays(l), open = state.feeOpen === l.code, some = open ? list : list.slice(0, 3);
            return '<section class="card feeh"><div class="feeh-t"><span class="mark" aria-hidden="true" style="color:' + f[1] + ";background:" + f[2] + '">' + icon(f[0]) + '</span><div class="grow"><h3>' + esc(l.label) + "</h3>" + (l.code === "OLD_DUE" ? "<small>Balance from last year</small>" : "") + "</div>" + (l.balance > 0 ? '<span class="pill bad">' + (l.paid > 0 ? "Part paid" : "Not paid") + "</span>" : '<span class="pill good">Paid</span>') +
              '</div><div class="three num"><div><small>Fee</small><b>' + money(l.assigned) + "</b></div><div><small>Paid</small><b>" + money(l.paid) + '</b></div><div class="' + (l.balance > 0 ? "due" : "nil") + '"><small>' + (moved ? "Unpaid" : "Due") + "</small><b>" + money(l.balance) + "</b></div></div>" + (l.assigned > 0 ? bar(l.paid / l.assigned * 100) : "") +
              (list.length ? '<ul class="paid">' + some.map(payRow).join("") + "</ul>" + (list.length > some.length ? '<button class="more" data-open="' + esc(l.code) + '">Show all ' + list.length + " payments</button>" : "") : '<p class="none">No payment yet</p>') + "</section>";
          }).join("");
          else h += n ? '<section class="card"><ol class="recs">' + y.receipts.map(function (r) { return '<li><div class="recs-t"><b>' + (r.date ? day(r.date, true) : "Date not recorded") + '</b><b class="num">' + money(r.amount) + "</b></div>" + r.parts.map(function (x) { return '<div class="recs-p"><span>' + esc(x.label) + '</span><span class="num">' + money(x.amount) + "</span></div>"; }).join("") + "<small>" + esc(r.mode) + (r.receiptId ? " · Receipt " + esc(r.receiptId) : "") + "</small></li>"; }).join("") + "</ol></section>" : empty("receipt_long", "No payments yet", "Payments in " + y.year + " appear here.");
          if (SCHOOL.phone) h += '<a class="ask phone-only" href="tel:' + esc(SCHOOL.phone) + '">' + icon("call") + "Question about fees? Call " + esc(SCHOOL.phone) + "</a>";
          main.innerHTML = h + "</div></div>";
          each("[data-view]", function (b) { b.onclick = function () { state.feeView = b.getAttribute("data-view"); draw.fees(); }; });
          each("[data-open]", function (b) { b.onclick = function () { state.feeOpen = b.getAttribute("data-open"); draw.fees(); }; });
        }
        each("[data-year]", function (b) { b.onclick = function () { state.feeYear = b.getAttribute("data-year"); state.feeOpen = ""; window.scrollTo(0, 0); draw.fees(); }; });
      });
    },

    timetable: function () {
      return load("spTimetable").then(function (d) {
        var td = dow(d.today), w = state.ttDay || (td || 1), list = d.days[w] || [], isToday = w === td, t = nowMin();
        var hol = isToday && d.holidays.filter(function (h) { return h.from <= d.today && h.to >= d.today; })[0];
        var h = '<div class="narrow"><div class="seg">' + [1, 2, 3, 4, 5, 6].map(function (n) { return '<button data-w="' + n + '" aria-pressed="' + (n === w) + '" aria-label="' + DAYS[n] + '" style="padding:0 6px">' + DAYS[n].slice(0, 3) + "</button>"; }).join("") + '</div><div class="card-h"><h3>' + DAYS[w] + (isToday ? " (today)" : "") + '</h3><span class="muted">' + list.length + " periods</span></div>";
        if (hol) h += note(title(hol.reason) + (hol.session === "Full Day" ? ": no classes today." : ": " + hol.session.toLowerCase() + " off today.")) + '<div class="sp"></div>';
        h += list.length ? '<div class="stack" style="gap:8px">' + list.map(function (p, i) { var b = list[i + 1], g = b && p.end && b.start ? mins(b.start) - mins(p.end) : 0; return classRow(p, isToday && !(hol && hol.session === "Full Day") && p.start && mins(p.start) <= t && mins(p.end) > t) + (g >= 5 ? '<div class="brk">' + (g >= 30 ? "Lunch" : "Break") + ", " + g + " minutes</div>" : ""); }).join("") + "</div>" : empty("schedule", "No timetable yet", "It appears here when the school enters it.");
        main.innerHTML = h + "</div>";
        each("[data-w]", function (b) { b.onclick = function () { state.ttDay = +b.getAttribute("data-w"); draw.timetable(); }; });
      });
    },

    holidays: function () {
      return load("spHolidays").then(function (d) {
        var up = d.holidays.filter(function (h) { return h.to >= d.today; }), past = d.holidays.filter(function (h) { return h.to < d.today; }).reverse();
        main.innerHTML = '<div class="grid cols"><section class="card"><div class="card-h"><h3>Coming up</h3></div>' + (up.length ? holidayRows(up) : '<p class="muted">No more holidays announced.</p>') + "</section>" + (past.length ? '<section class="card"><div class="card-h"><h3>Earlier this year</h3></div>' + holidayRows(past) + "</section>" : "") + "</div>";
      });
    },

    feedback: function () {
      var kinds = [["Complaint", "Complaint"], ["Suggestion", "Suggestion"], ["Other", "Other"]], fb = state.fb || (state.fb = { kind: "Suggestion", text: "" });
      main.innerHTML = '<div class="narrow stack">' + '<p class="private">' + icon("lock") + "Private. Only the school management reads this.</p>" +
        (sess.children > 1 ? '<p class="muted">About <b>' + esc(title(sess.name)) + "</b></p>" : "") + '<form class="card" id="fbForm"><div class="seg" role="group" aria-label="Type of message">' + kinds.map(function (k) { return '<button type="button" data-kind="' + k[0] + '" aria-pressed="' + (k[0] === fb.kind) + '">' + k[1] + "</button>"; }).join("") +
        '</div><textarea id="fbText" aria-label="Your message" rows="7" maxlength="2000" placeholder="Type here, in any language"></textarea><p class="err" id="fbErr" role="alert"></p><button class="btn wide" id="fbSend">' + icon("send") + "Send to management</button></form></div>";
      var box = $("fbText"), send = $("fbSend"), err = $("fbErr"); box.value = fb.text;
      box.oninput = function () { fb.text = box.value; err.textContent = ""; };
      each("[data-kind]", function (b) { b.onclick = function () { fb.kind = b.getAttribute("data-kind"); each("[data-kind]", function (o) { o.setAttribute("aria-pressed", String(o === b)); }); }; });
      $("fbForm").onsubmit = function (ev) {
        ev.preventDefault(); if (send.disabled) return;
        if (!fb.text.trim()) { err.textContent = "Please write your message."; box.focus(); return; }
        send.disabled = true; send.innerHTML = "Sending…"; err.textContent = "";
        SS.call("spSendFeedback", [fb.kind, fb.text]).then(function () {
          state.fb = null; if (!$("fbForm")) return;
          main.innerHTML = '<div class="narrow"><div class="card empty">' + icon("mark_email_read") + '<b>Message sent</b>The school management will read it. Thank you.<p class="sp"><a class="btn" href="#home">Back to home</a></p></div></div>';
        }).catch(function (e) { if (e.signedOut) return signOut(); if (!$("fbForm")) return; send.disabled = false; send.innerHTML = icon("send") + "Send to management"; err.textContent = e.message; });
      };
      return Promise.resolve();
    },

    profile: function () {
      return load("spHome").then(function (d) {
        var p = d.profile, r = [["Student ID", p.id], ["Admission number", p.admissionNo], ["Class", p.className], ["Roll number", p.roll], ["Academic year", p.year], ["Father", p.father], ["Mother", p.mother]];
        main.innerHTML = '<div class="narrow stack"><section class="card"><h2 style="font-size:20px;margin-bottom:12px">' + esc(p.name) + '</h2><div class="rows">' + r.filter(function (x) { return x[1]; }).map(function (x) { return '<div><span class="muted">' + x[0] + '</span><b style="text-align:right">' + esc(x[1]) + "</b></div>"; }).join("") + '</div></section><p class="muted">If anything here is wrong, please tell the school office' + (SCHOOL.phone ? ": " + '<a class="more" href="tel:' + esc(SCHOOL.phone) + '">' + esc(SCHOOL.phone) + "</a>" : "") + '</p><a class="card pw-link" href="#password">' + icon("key") + '<b>Change password</b></a><button class="btn alt wide" id="out">' + icon("logout") + "Sign out</button></div>";
        $("out").onclick = signOut;
      });
    },

    password: function () {
      var first = sess.mustChange, easy = first || sess.ownPassword === false;
      function box(id, label, ac) { return '<label for="' + id + '"><b>' + label + '</b></label><input type="password" id="' + id + '" autocomplete="' + ac + '" maxlength="64">'; }
      main.innerHTML = '<div class="narrow stack">' + (first ? note("Choose your own password to continue.") : "") +
        '<form class="card pw" id="pwForm">' + (easy ? "" : box("pwOld", "Present password", "current-password")) + box("pwNew", "New password", "new-password") + '<p class="muted">6 or more letters or numbers</p>' + box("pwAgain", "New password again", "new-password") +
        '<label class="tick"><input type="checkbox" id="pwShow"> Show password</label><p class="err" id="pwErr" role="alert"></p><button class="btn wide" id="pwGo">Save password</button></form>' + (first ? '<button class="more" id="pwOut">Sign out</button>' : "") + "</div>";
      var err = $("pwErr"), go = $("pwGo");
      $("pwShow").onchange = function () { each(".pw input:not([type=checkbox])", function (i) { i.type = $("pwShow").checked ? "text" : "password"; }); };
      if (first) $("pwOut").onclick = signOut;
      $("pwForm").onsubmit = function (ev) {
        ev.preventDefault(); if (go.disabled) return;
        var a = $("pwNew").value.trim();
        err.textContent = !easy && !$("pwOld").value ? "Please enter your present password." : a.length < 6 ? "Please choose at least 6 letters or numbers." : a !== $("pwAgain").value.trim() ? "The two new passwords are not the same." : "";
        if (err.textContent) return;
        go.disabled = true; go.textContent = "Saving…";
        SS.call("spSetPassword", [a, easy ? "" : $("pwOld").value.trim()]).then(function (r) {
          SS.save(r); if (first) return enter(r);
          sess = SS.get(); if ($("pwForm")) main.innerHTML = '<div class="narrow"><div class="card empty">' + icon("check_circle") + '<b>Password changed</b><p class="sp"><a class="btn" href="#home">Back to home</a></p></div></div>';
        }).catch(function (e) { if (e.signedOut) return signOut(); if (!$("pwForm")) return; go.disabled = false; go.textContent = "Save password"; err.textContent = e.message; });
      };
      return Promise.resolve();
    }
  };
  PAGES.password = ["Password", "key"];   // opened from Profile, or by itself at the first sign-in
  function holidayRows(l) { return '<div class="rows">' + l.map(function (h) { return '<div><span class="grow"><b>' + esc(title(h.reason)) + "</b>" + (h.session === "Full Day" ? "" : '<br><span class="muted">' + h.session + " only</span>") + '</span><span class="muted right">' + span(h.from, h.to) + "</span></div>"; }).join("") + "</div>"; }

  /* ---------------- frame ---------------- */
  function initials() { $("avatar").textContent = two(sess.name); }
  /* start again with another child, or after the first password */
  function enter() { sess = SS.get(); store = {}; state = {}; initials(); if (/^#?(home)?$/.test(location.hash)) show(); else location.hash = "home"; }
  window.addEventListener("storage", function (e) { if (e.key === "sp_session") location.reload(); });   // another tab changed the child or signed out
  function signOut() { store = {}; SS.clear(); location.replace("login.html#parent"); }
  function fail(e) {
    if (e && e.signedOut) return signOut();
    main.innerHTML = '<div class="card empty">' + icon("cloud_off") + "<b>Could not load this page</b>" + esc((e && e.message) || "") + '<p class="sp"><button class="btn" id="again">Try again</button></p></div>';
    $("again").onclick = show;
  }
  function links(keys, cur) { return keys.map(function (k) { return '<a href="#' + k + '"' + (k === cur ? ' aria-current="page"' : "") + ">" + icon(PAGES[k][1]) + "<span>" + PAGES[k][0] + "</span></a>"; }).join(""); }
  var turn = 0;
  function show() {
    var h = location.hash.slice(1).split("/"), page = sess.mustChange ? "password" : PAGES[h[0]] ? h[0] : "home", mine = ++turn;
    document.body.className = "p-" + page; $("title").textContent = page === "home" ? SCHOOL.name || "Sapthagiri High School" : PAGES[page][0] + (sess.children > 1 && page !== "home" && page !== "password" ? " · " + title(sess.name).split(" ")[0] : ""); $("back").hidden = sess.mustChange || TABS.indexOf(page) >= 0; document.title = PAGES[page][0] + " · Sapthagiri High School";
    $("tabs").innerHTML = sess.mustChange ? "" : links(TABS, page); $("side").innerHTML = sess.mustChange ? "" : links(LIST, page);
    window.scrollTo(0, 0); main.classList.remove("in"); void main.offsetWidth; main.classList.add("in");
    var wait = setTimeout(function () { if (mine === turn) main.innerHTML = '<div class="stack" aria-label="Loading"><div class="sk tall"></div><div class="sk"></div><div class="sk"></div></div>'; }, 60);   // pages already fetched open without a flash
    draw[page](h[1]).then(function () { clearTimeout(wait); if (mine !== turn) show(); }).catch(function (e) { clearTimeout(wait); if (mine === turn) fail(e); });
  }
  initials();
  $("back").onclick = function () { location.hash = "home"; };
  window.addEventListener("hashchange", show);
  window.addEventListener("pageshow", function (e) { if (e.persisted && !SS.get()) location.replace("login.html#parent"); });
  show();
})();
