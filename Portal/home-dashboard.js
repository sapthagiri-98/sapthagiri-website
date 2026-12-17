/* home-dashboard.js — Management home: one glanceable page (attendance, staff, fees, exams, cover, syllabus).
   READ-ONLY. It calls the same existing APIs the individual modules use and only reshapes what they return
   (rules live in home-dashboard-logic.js). Every section loads on its own, so one slow or failing source never blanks the page. */
(function () {
  "use strict";
  var P = window.Portal, L = window.HomeLogic, esc = P.esc;
  var COL = { ok: "#10b981", late: "#f59e0b", bad: "#ef4444", half: "#3b82f6", grey: "#cbd5e1", maroon: "#8a1618", hold: "#f59e0b", call: "#ef4444", met: "#10b981", admin: "#6366f1" };
  var ROOT, NOW, STATE = { session: null, staff: null, timer: null };

  function api(fn, args) { return P.api(fn, args || [], { overlay: false }); }
  function $(id) { return document.getElementById(id); }
  function fmtINR(n) { return "\u20B9" + Math.round(n || 0).toLocaleString("en-IN"); }
  function greeting(min) { var h = Math.floor(min / 60); return h < 12 ? "Good Morning" : h < 17 ? "Good Afternoon" : "Good Evening"; }
  function prettyDate(iso) { var d = new Date(iso + "T00:00:00Z"); return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }); }
  function hhmm(min) { var h = Math.floor(min / 60), m = min % 60; return (h % 12 || 12) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? " AM" : " PM"); }

  /* ---------------- tiny chart kit (inline SVG, no libraries) ---------------- */
  function donut(segs, center, sub, size) {
    var total = segs.reduce(function (s, x) { return s + x.v; }, 0), off = 25, arcs = "";
    if (total <= 0) arcs = "<circle cx='18' cy='18' r='15.9155' fill='none' stroke='#eef0f4' stroke-width='4'/>";
    else segs.forEach(function (x) { if (x.v <= 0) return; var p = x.v / total * 100; arcs += "<circle cx='18' cy='18' r='15.9155' fill='none' stroke='" + x.c + "' stroke-width='4' stroke-dasharray='" + p.toFixed(2) + " " + (100 - p).toFixed(2) + "' stroke-dashoffset='" + off.toFixed(2) + "'><title>" + esc(x.l || "") + "</title></circle>"; off -= p; });
    return "<div class='hd-donut' style='width:" + (size || 132) + "px;height:" + (size || 132) + "px'><svg viewBox='0 0 36 36'>" + arcs + "</svg><div class='hd-dc'><b>" + esc(center) + "</b>" + (sub ? "<span>" + esc(sub) + "</span>" : "") + "</div></div>";
  }
  function ring(p, label) {
    var has = p != null, c = !has ? COL.grey : p >= 90 ? COL.ok : p >= 75 ? COL.late : COL.bad;
    return "<div class='hd-ring'>" + donut([{ v: has ? p : 0, c: c, l: label }, { v: has ? 100 - p : 100, c: "#eef0f4" }], has ? p + "%" : "\u2014", "", 92) + "<span>" + esc(label) + "</span></div>";
  }
  function stackbar(segs) {
    var t = segs.reduce(function (s, x) { return s + x.v; }, 0) || 1;
    return "<div class='hd-stack'>" + segs.map(function (x) { return x.v > 0 ? "<i style='width:" + (x.v / t * 100).toFixed(2) + "%;background:" + x.c + "' title='" + esc(x.l + ": " + x.v) + "'></i>" : ""; }).join("") + "</div>";
  }
  function legend(items) { return "<ul class='hd-leg'>" + items.map(function (x) { return "<li><i style='background:" + x.c + "'></i><span>" + esc(x.l) + "</span><b>" + esc(x.v) + "</b></li>"; }).join("") + "</ul>"; }
  function line(points) {
    if (points.length < 2) return "<div class='hd-na'>Trend appears after two school days</div>";
    var W = 300, H = 110, pl = 16, pr = 16, pt = 14, pb = 22, lo = 100, hi = 0;
    points.forEach(function (p) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); });
    lo = Math.max(0, Math.floor((lo - 10) / 5) * 5); hi = Math.min(100, Math.max(lo + 20, Math.ceil((hi + 3) / 5) * 5));
    var xs = function (i) { return pl + i * (W - pl - pr) / (points.length - 1); }, ys = function (v) { return pt + (hi - v) / (hi - lo) * (H - pt - pb); };
    var d = points.map(function (p, i) { return (i ? "L" : "M") + xs(i).toFixed(1) + " " + ys(p.v).toFixed(1); }).join(" ");
    var area = d + " L" + xs(points.length - 1).toFixed(1) + " " + (H - pb) + " L" + xs(0).toFixed(1) + " " + (H - pb) + " Z";
    return "<svg class='hd-line' viewBox='0 0 " + W + " " + H + "'><path d='" + area + "' fill='rgba(138,22,24,.07)'/><path d='" + d + "' fill='none' stroke='" + COL.maroon + "' stroke-width='2' stroke-linejoin='round' stroke-linecap='round' vector-effect='non-scaling-stroke'/>" +
      points.map(function (p, i) { return "<circle cx='" + xs(i).toFixed(1) + "' cy='" + ys(p.v).toFixed(1) + "' r='2.6' fill='#fff' stroke='" + COL.maroon + "' stroke-width='1.6'><title>" + esc(p.label + ": " + p.v + "%") + "</title></circle>"; }).join("") +
      points.map(function (p, i) { return "<text class='v' x='" + xs(i).toFixed(1) + "' y='" + (ys(p.v) - 6).toFixed(1) + "' text-anchor='middle'>" + p.v + "</text>"; }).join("") +
      points.map(function (p, i) { return "<text x='" + xs(i).toFixed(1) + "' y='" + (H - 6) + "' text-anchor='middle'>" + esc(p.label) + "</text>"; }).join("") + "</svg>";
  }
  function bar(p, mark, color) { return "<div class='hd-pbar'><i style='width:" + Math.max(0, Math.min(100, p)) + "%;background:" + color + "'></i>" + (mark != null ? "<u style='left:" + Math.max(0, Math.min(100, mark)) + "%'></u>" : "") + "</div>"; }
  function chips(list, cls) { return list.map(function (x) { return "<span class='hd-chip " + (cls || "") + "'>" + esc(x) + "</span>"; }).join(""); }

  /* ---------------- section frame ---------------- */
  function card(id, icon, title, href, span, meta) {
    return "<section class='hd-card " + (span || "") + "' id='hd-" + id + "'><header><h3><i class='material-icons'>" + icon + "</i>" + esc(title) + "</h3><div class='hd-meta'>" + (meta || "") + (href ? "<a href='" + esc(href) + "' class='hd-open' title='Open module'>Open<i class='material-icons'>arrow_forward</i></a>" : "") + "</div></header><div class='hd-body' id='hd-" + id + "-b'>" + LOADING + "</div></section>";
  }
  function setBody(id, html) { var b = $("hd-" + id + "-b"); if (b) b.innerHTML = html; }
  var LOADING = "<div class='hd-skel' role='status' aria-label='Loading'><i></i><i></i><i></i></div>";
  function fail(id, e, retry) {
    var raw = String((e && e.message) || ""), unknown = /unknown function/i.test(raw);
    setBody(id, "<div class='hd-err' title='" + esc(raw) + "'><i class='material-icons'>cloud_off</i><span>" + (unknown ? "This section isn't available yet" : "Couldn't load this section") + "</span>" + (unknown ? "" : "<button type='button' data-retry='" + id + "'>Retry</button>") + "</div>");
    var b = $("hd-" + id + "-b"), btn = b && b.querySelector("[data-retry]"); if (btn) btn.addEventListener("click", function () { setBody(id, LOADING); retry(); });
  }
  function guard(id, fn) { return function () { try { return Promise.resolve(fn()).catch(function (e) { fail(id, e, guard(id, fn)); }); } catch (e) { fail(id, e, guard(id, fn)); return Promise.resolve(); } }; }

  /* ---------------- 1. student attendance ---------------- */
  var schoolDay = true, closedReason = "", HOL = null;
  function holidays() { return HOL || (HOL = api("getHolidaysForDate", [NOW.date]).catch(function () { return { perClass: {} }; })); }
  /* which campuses a holiday covers, from getHolidaysForDate().perClass (ALL = both) */
  function holidayNote(h) {
    var pc = (h && h.perClass) || {}, keys = Object.keys(pc).filter(function (k) { return pc[k] && (pc[k].blocksMorning || pc[k].blocksAfternoon); });
    if (!keys.length) return "";
    var cs = {}; keys.forEach(function (k) { if (k === "ALL") { cs.Primary = cs["High School"] = 1; } else { var c = L.campusOf(k); if (c) cs[c] = 1; } });
    var names = []; if (cs.Primary) names.push("Primary"); if (cs["High School"]) names.push("High School");
    return (names.length === 2 ? "" : names.join("") + " ") + "holiday \u00B7 " + holidayReason(h);
  }
  function holidayReason(h) { var pc = (h && h.perClass) || {}, k = Object.keys(pc).filter(function (x) { return pc[x] && pc[x].reason; })[0]; return k ? pc[k].reason : ""; }
  function attendance() {
    return Promise.all([api("getClassAttendanceSummary", [NOW.date]), holidays()]).then(function (r) {
      var hol = r[1] || { perClass: {} }, all = (hol.perClass || {}).ALL;
      schoolDay = NOW.weekday !== 0 && !(all && all.blocksMorning && all.blocksAfternoon);
      closedReason = NOW.weekday === 0 ? "Sunday" : (all && all.reason) || "Holiday";
      if (!schoolDay) { setBody("att", "<div class='hd-closed'><i class='material-icons'>event_busy</i><b>No classes today</b><span>" + esc(closedReason) + "</span></div>"); return; }
      var v = L.attendanceView(r[0] || [], hol, NOW.minutes, schoolDay), t = v.total;
      var rows = ["Primary", "High School"].map(function (name) {
        var c = v.campuses[name];
        function cell(s) {
          if (s.holiday) return "<td class='hd-dim'><i class='material-icons hd-hi'>beach_access</i>Holiday \u00B7 " + esc(s.holiday) + "</td>";
          if (!s.classes) return "<td class='hd-dim'>\u2014</td>";
          if (s.notStarted) return "<td class='hd-dim'>Not started</td>";
          var head = "<div class='hd-cellh'><b>" + (s.pct == null ? "\u2014" : s.pct + "%") + "</b><span>" + s.done + "/" + s.classes + " classes</span></div>";
          return "<td>" + head + (s.allDone ? "<div class='hd-allok'><i class='material-icons'>check_circle</i>All entered</div>" : s.pending.length ? "<div class='hd-pend'><em>Pending classes</em>" + chips(s.pending.map(L.shortClass), "bad") + "</div>" : "") + "</td>";
        }
        return "<tr><th>" + esc(name) + "</th>" + cell(c.morning) + cell(c.afternoon) + "</tr>";
      }).join("");
      setBody("att", "<div class='hd-attgrid'><div class='hd-rings'>" + ring(t.all.pct, "Today") + ring(t.morning.pct, "Morning") + ring(t.afternoon.pct, "Afternoon") + "</div>" +
        "<div class='hd-trend'><div class='hd-sub'>Present % \u00B7 last school days</div><div id='hd-trend'><div class='hd-skel s'><i></i></div></div></div></div>" +
        "<table class='hd-tbl hd-atttbl'><thead><tr><th>Campus</th><th>Morning</th><th>Afternoon</th></tr></thead><tbody>" + rows + "</tbody></table>");
      trend(r[0] || []);
    });
  }
  function trend(todaySummary) {
    var days = [], d = NOW.date;
    for (var i = 1; days.length < 6 && i < 14; i++) { d = L.addDays(NOW.date, -i); if (new Date(d + "T00:00:00Z").getUTCDay() !== 0) days.push(d); }
    days.reverse();
    Promise.all(days.map(function (x) { return api("getClassAttendanceSummary", [x]).then(function (s) { return { d: x, p: L.dayPct(s) }; }).catch(function () { return { d: x, p: null }; }); })).then(function (rs) {
      var pts = rs.filter(function (x) { return x.p != null; }); var tp = L.dayPct(todaySummary); if (tp != null) pts.push({ d: NOW.date, p: tp });
      var el = $("hd-trend"); if (!el) return;
      el.innerHTML = line(pts.slice(-7).map(function (x) { return { label: new Date(x.d + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }), v: x.p }; }));
    });
  }

  /* ---------------- 2. staff attendance + 5. cover ---------------- */
  function staff() {
    return api("getManagementMonthlyBulkPayload", [NOW.month]).catch(function (e) { fail("cover", new Error("Needs today's staff attendance"), cover); throw e; }).then(function (res) {
      var map = (res && res.calendarMap && res.calendarMap[NOW.date]) || {}, v = L.staffView(map, NOW.minutes);
      STATE.staff = { v: v, names: ((res && res.staffDirectory) || []).map(function (x) { return x.name; }) };
      if (NOW.weekday === 0 || !v.total && !v.notDue.length) {
        return holidays().then(function (h) { var why = NOW.weekday === 0 ? "Sunday" : holidayReason(h);
          STATE.staff.empty = true; setBody("staff", "<div class='hd-na'>" + (why ? "No staff attendance \u2014 holiday today<br><b>" + esc(why) + "</b>" : "No staff attendance recorded yet today") + "</div>"); return cover(); });
      }
      var segs = [{ l: "On time", v: v.onTime.length, c: COL.ok }, { l: "Late", v: v.late.length, c: COL.late }, { l: "Absent / leave", v: v.absent.length, c: COL.bad }, { l: "Half day", v: v.halfDay.length, c: COL.half }];
      setBody("staff", "<div class='hd-staff'>" + donut(segs, String(v.total), "staff", 128) + legend(segs.map(function (s) { return { l: s.l, v: s.v, c: s.c }; })) + "</div>" +
        (v.notDue.length ? "<div class='hd-foot'><i class='material-icons'>schedule</i>" + v.notDue.length + " not due yet</div>" : ""));
      holidays().then(function (h) { var n = NOW.weekday === 0 ? "" : holidayNote(h), b = $("hd-staff-b"); if (n && b) b.insertAdjacentHTML("beforeend", "<div class='hd-foot'><i class='material-icons'>beach_access</i>" + esc(n) + " \u2014 staff there are not counted</div>"); });
      cover();
    });
  }
  function cover() {
    var s = STATE.staff; if (!s) return Promise.resolve();
    if (s.empty) { setBody("cover", "<div class='hd-na'>No staff attendance today</div>"); return Promise.resolve(); }
    var absent = s.v.absent;
    if (!absent.length) { setBody("cover", "<div class='hd-allok big'><i class='material-icons'>check_circle</i>No absences \u2014 no cover needed</div>"); return Promise.resolve(); }
    return Promise.all(["Primary", "High"].map(function (c) { return api("ttGetGrid", [c, NOW.weekday]).then(function (g) { return (g && g.rows) || []; }).catch(function () { return null; }); })).then(function (g) {
      if (g[0] === null && g[1] === null) throw new Error("Timetable not available");
      var list = L.coverView(absent, { Primary: g[0] || [], High: g[1] || [] }, s.names);
      if (!list.length) { setBody("cover", "<div class='hd-na'>" + absent.length + " absent \u2014 none have classes today</div>"); return; }
      var tot = list.reduce(function (n, t) { return n + t.periods; }, 0);
      setBody("cover", "<table class='hd-tbl hd-cover'><thead><tr><th>Absent</th><th>Classes \u00B7 periods</th><th class='r'>Periods</th></tr></thead><tbody>" + list.map(function (t) {
        return "<tr><th>" + esc(t.teacher) + "</th><td>" + t.items.map(function (it) { return "<span class='hd-chip c'><b>" + esc(L.shortClass(it.cls)) + "</b>" + it.periods.sort(function (a, b) { return a - b; }).map(function (p) { return "P" + p; }).join(" ") + "</span>"; }).join("") + "</td><td class='r'><b>" + t.periods + "</b></td></tr>";
      }).join("") + "</tbody></table><div class='hd-foot'>" + tot + " period" + (tot === 1 ? "" : "s") + " to cover today</div>");
    });
  }

  /* ---------------- 3. fees ---------------- */
  function fees() {
    var coll = api("feeBootstrap", []).then(function (b) { return b && b.currentYear; }).catch(function () { return null; }).then(function (yr) {
      var y = NOW.date.slice(0, 4) * 1, m = +NOW.date.slice(5, 7), s = m >= 4 ? y : y - 1, fb = s + "-" + String(s + 1).slice(2);
      return api("feeDailyCollection", [NOW.date, yr || fb]).catch(function () { return null; });
    });
    return Promise.all([api("fuAdminOverview", []), coll]).then(function (r) {
      var v = L.feeView(r[0], r[1], NOW.date), segs = [{ l: "Need a call", v: v.call, c: COL.call }, { l: "On hold", v: v.hold, c: COL.hold }, { l: "With administration", v: v.admin, c: COL.admin }, { l: "Requirement met", v: v.met, c: COL.met }];
      var pay = r[1] ? "<div class='hd-tile'><span>Payments today</span><b>" + v.payments.count + "</b><em>" + fmtINR(v.payments.amount) + "</em>" + (v.payments.modes.length ? "<div class='hd-modes'>" + v.payments.modes.slice(0, 3).map(function (x) { return "<span>" + esc(x.mode) + " " + fmtINR(x.amount) + "</span>"; }).join("") + "</div>" : "") + "</div>" : "<div class='hd-tile na'><span>Payments today</span><b>\u2014</b></div>";
      setBody("fees", stackbar(segs) + legend(segs.map(function (s) { return { l: s.l, v: s.v, c: s.c }; })) +
        "<div class='hd-tiles'>" +
        "<div class='hd-tile " + (v.overdue ? "flag" : "") + "'><span>Follow-up overdue</span><b>" + v.overdue + "</b>" + (v.overdue ? "<div class='hd-modes'>" + v.overdueClasses.slice(0, 4).map(function (x) { return "<span>" + esc(L.shortClass(x.cls)) + " \u00B7 " + x.n + "</span>"; }).join("") + "</div>" : "<em>on track</em>") + "</div>" +
        "<div class='hd-tile'><span>Contacted today</span><b>" + v.contactedToday + "</b>" + (v.dueToday ? "<em>" + v.dueToday + " due today</em>" : "") + "</div>" + pay + "</div>");
    });
  }

  /* ---------------- 4. exams today ---------------- */
  function exams() {
    return api("getAdminExamsForDate", [NOW.date]).then(function (list) {
      var v = L.examsView(list);
      if (!v.length) { setBody("exams", "<div class='hd-na'>No exams today</div>"); return; }
      setBody("exams", "<table class='hd-tbl'><thead><tr><th>Class</th><th>Subject</th><th>Exam</th></tr></thead><tbody>" + v.map(function (x) { return "<tr><th>" + esc(L.shortClass(x.cls)) + "</th><td>" + esc(x.subjects.join(", ")) + "</td><td class='hd-dim'>" + esc(x.exam) + "</td></tr>"; }).join("") + "</tbody></table>");
    });
  }

  /* ---------------- 6. syllabus ---------------- */
  var SYL_ALL = false;
  function syllabus() {
    return api("getManagementTimelineAuditReport", []).then(function (rep) {
      var v = L.syllabusView(rep || [], NOW.date);
      if (!v.tracked) { setBody("syl", "<div class='hd-na'>No lessons have a target month yet</div>"); return; }
      if (!v.rows.length) { setBody("syl", "<div class='hd-allok big'><i class='material-icons'>check_circle</i>Every lesson due so far is completed</div>"); return; }
      draw(v);
    });
    function draw(v) {
      var rows = SYL_ALL ? v.rows : v.rows.slice(0, 8);
      setBody("syl", "<table class='hd-tbl hd-syl'><thead><tr><th>Class</th><th>Subject</th><th>Teacher</th><th>Due lessons done</th><th class='r'>Overdue</th></tr></thead><tbody>" + rows.map(function (r) {
        var p = Math.round(r.doneDue / r.due * 100);
        return "<tr><th>" + esc(L.shortClass(r.classCode)) + "</th><td>" + esc(r.subject) + "</td><td class='hd-dim'>" + esc(r.teacher || "Unassigned") + "</td><td><div class='hd-dd'>" + bar(p, null, COL.late) + "<span>" + r.doneDue + " of " + r.due + "</span></div></td><td class='r'><b class='hd-bad'>" + r.overdue + "</b><span class='hd-since'> since " + esc(r.since) + "</span></td></tr>";
      }).join("") + "</tbody></table>" + (v.rows.length > 8 ? "<button type='button' class='hd-more' id='hd-synmore'>" + (SYL_ALL ? "Show fewer" : "Show all " + v.rows.length) + "</button>" : ""));
      var b = $("hd-synmore"); if (b) b.addEventListener("click", function () { SYL_ALL = !SYL_ALL; draw(v); });
    }
  }

  /* ---------------- page ---------------- */
  var LOADERS = { att: attendance, staff: staff, fees: fees, exams: exams, syl: syllabus };
  function run(ids) { ids.forEach(function (id) { guard(id, LOADERS[id])(); }); }
  function stamp() { var e = $("hd-upd"); if (e) e.textContent = "Updated " + hhmm(NOW.minutes); }
  function refresh(all) {
    NOW = L.istNow(); HOL = null; stamp();
    var head = $("hd-hello"); if (head) head.textContent = greeting(NOW.minutes) + ", " + STATE.first;
    run(all ? ["att", "staff", "fees", "exams", "syl"] : ["att", "staff", "fees", "exams"]);
  }
  function mount(session) {
    STATE.session = session; STATE.first = String(session.name || "").trim().split(/\s+/)[0] || "there";
    ROOT = document.getElementById("view"); NOW = L.istNow();
    ROOT.innerHTML = "<div class='hd'><div class='hd-head'><div><h1 id='hd-hello'>" + esc(greeting(NOW.minutes) + ", " + STATE.first) + "</h1><p>" + esc(prettyDate(NOW.date)) + "</p></div><div class='hd-tools'><span id='hd-upd'></span><button type='button' id='hd-ref' title='Refresh'><i class='material-icons'>refresh</i></button></div></div>" +
      "<div class='hd-grid'>" +
      card("att", "assignment_turned_in", "Student attendance", "attendance.html", "w12") +
      card("staff", "groups", "Staff today", "staff-attendance.html", "w5") +
      card("fees", "account_balance_wallet", "Fees & follow-up", "class-followup.html", "w7") +
      card("exams", "emoji_events", "Exams today", "examinations.html", "w5") +
      card("cover", "swap_horiz", "Classes needing cover", "timetable.html", "w7") +
      card("syl", "fact_check", "Syllabus overdue", "syllabus.html", "w12") + "</div></div>";
    stamp(); $("hd-ref").addEventListener("click", function () { refresh(true); });
    run(["att", "staff", "fees", "exams", "syl"]);
    clearInterval(STATE.timer); STATE.timer = setInterval(function () { refresh(false); }, 5 * 60 * 1000);
  }
  window.HomeDashboard = { mount: mount };
})();
