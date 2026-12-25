/* =========================================================================
   portal.js — the ONE shared script. Plain (no framework).
   Reads settings from config.js (window.PORTAL_CONFIG).
   Exposes a single global: window.Portal  (and window.perf for the console)
   ========================================================================= */
(function () {
  "use strict";

  var CONFIG = window.PORTAL_CONFIG || {};
  if (!CONFIG.APPS_SCRIPT_URL) console.warn("[Portal] Missing config.js / APPS_SCRIPT_URL");
  var S = CONFIG.SCHOOL || {};
  var WA = "https://wa.me/" + (S.whatsapp || "") +
    "?text=" + encodeURIComponent("Hello, I would like to know more about " + (S.name || "the school") + ".");

  /* ---------------- helpers ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayIso() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function thisMonth() { var d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1); }
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function prettyDate(iso) { if (!iso) return ""; var p = String(iso).split("-"); if (p.length !== 3) return iso; return p[2] + " " + MON[+p[1] - 1] + " " + p[0]; }
  function monthLabel(m) { var p = String(m || "").split("-"); if (p.length !== 2) return m; return ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][+p[1] - 1] + " " + p[0]; }
  function isSunday(iso) { var p = String(iso).split("-"); if (p.length !== 3) return false; return new Date(+p[0], +p[1] - 1, +p[2]).getDay() === 0; }
  var GRADE_ORDER = { NURSERY: 1, LKG: 2, UKG: 3 };
  function gradeWeight(n) { var k = String(n).toUpperCase().trim(); if (GRADE_ORDER[k] !== undefined) return GRADE_ORDER[k]; var m = k.match(/Grade[- ]?(\d+)/i) || k.match(/\d+/); return m ? 100 + parseInt(m[1] || m[0], 10) : 999; }
  function sortGrades(arr, get) { return arr.sort(function (a, b) { return gradeWeight(get ? get(a) : a) - gradeWeight(get ? get(b) : b); }); }
  // Opens the WhatsApp DESKTOP app (not the browser). No phone = chat picker.
  function waLink(phone, message) {
    var p = String(phone || "").replace(/\D/g, "");
    if (p.length === 10) p = "91" + p;              // add India code if missing
    return "whatsapp://send?" + (p ? "phone=" + p + "&" : "") + "text=" + encodeURIComponent(message || "");
  }

  /* ---------------- overlay ---------------- */
  var _ovEl = null, _ovCount = 0;
  function _ovEnsure() { if (_ovEl) return _ovEl; _ovEl = document.createElement("div"); _ovEl.id = "pv2-overlay"; _ovEl.innerHTML = '<div class="pv2-overlay-card"><i class="material-icons">sync</i><span id="pv2-overlay-text">Working…</span></div>'; document.body.appendChild(_ovEl); return _ovEl; }
  function overlay(on, text) { _ovEnsure(); if (on) { _ovCount++; if (text) _ovEl.querySelector("#pv2-overlay-text").textContent = text; _ovEl.classList.add("show"); document.documentElement.classList.add("pv2-locked"); } else { _ovCount = Math.max(0, _ovCount - 1); if (_ovCount === 0) { _ovEl.classList.remove("show"); document.documentElement.classList.remove("pv2-locked"); } } }

  /* ---------------- perf: real before/after measurement (no badge) ---------- */
  var perf = {
    marks: [],
    baseline: (function () { try { return JSON.parse(localStorage.getItem("pv2_perf_base")) || {}; } catch (e) { return {}; } })(),
    _saveBase: function () { try { localStorage.setItem("pv2_perf_base", JSON.stringify(this.baseline)); } catch (e) {} },
    record: function (label, ms, mode) {
      mode = mode || "cold";
      this.marks.push({ label: label, ms: ms, mode: mode, at: Date.now() });
      if (mode === "cold" && this.baseline[label] == null) { this.baseline[label] = ms; this._saveBase(); }
      var base = this.baseline[label], extra = "";
      if (base && ms < base) extra = " (baseline " + base + "ms → " + Math.round((1 - ms / base) * 100) + "% faster)";
      else if (base && ms > base) extra = " (baseline " + base + "ms)";
      if (CONFIG.PERF) console.info("[PERF] " + label + ": " + ms + "ms" + extra + " [" + mode + "]");
      return { ms: ms, baseline: base || null, improvement: (base && ms < base) ? Math.round((1 - ms / base) * 100) : 0 };
    },
    resetBaseline: function (label) { if (label) delete this.baseline[label]; else this.baseline = {}; this._saveBase(); console.info("[PERF] baseline reset", label || "(all)"); },
    report: function () {
      var by = {}; this.marks.forEach(function (r) { (by[r.label] = by[r.label] || []).push(r); });
      var self = this;
      var rows = Object.keys(by).map(function (label) {
        var arr = by[label];
        var cold = arr.filter(function (r) { return r.mode === "cold"; }).map(function (r) { return r.ms; });
        var warm = arr.filter(function (r) { return r.mode === "warm"; }).map(function (r) { return r.ms; });
        var avg = function (a) { return a.length ? Math.round(a.reduce(function (x, y) { return x + y; }, 0) / a.length) : "-"; };
        var base = self.baseline[label], bestWarm = warm.length ? Math.min.apply(null, warm) : null;
        return { operation: label, baseline_ms: base != null ? base : "-", cold_avg_ms: avg(cold), warm_avg_ms: avg(warm), best_warm_ms: bestWarm != null ? bestWarm : "-", improvement: (base && bestWarm != null) ? (Math.round((1 - bestWarm / base) * 100) + "%") : "-", samples: arr.length };
      });
      console.table(rows); return rows;
    },
    clear: function () { this.marks = []; }
  };

  /* ---------------- api: routed fetch() to the right backend ---------------- */
  function rpc(fn, args) {
    var attFns   = CONFIG.SUPABASE_ATT_FNS   || [];
    var smFns    = CONFIG.SUPABASE_FNS       || [];
    var ttFns    = CONFIG.SUPABASE_TT_FNS    || [];
    var hwFns    = CONFIG.SUPABASE_HW_FNS    || [];
    var usersFns = CONFIG.SUPABASE_USERS_FNS || [];   // Users Management
    var saFns    = CONFIG.SUPABASE_SA_FNS    || [];   // Staff Attendance (biometric)
    var sylFns   = CONFIG.SUPABASE_SYL_FNS   || [];   // Syllabus Tracker
    var examFns  = CONFIG.SUPABASE_EXAM_FNS  || [];   // Examinations
    var feeFns = CONFIG.SUPABASE_FEE_FNS || [];
    var dashFns = CONFIG.SUPABASE_DASH_FNS || [];
    var fuFns = CONFIG.SUPABASE_FU_FNS || [];            // Class In-charge & Fee Follow-up
    var miFns = CONFIG.SUPABASE_MI_FNS || [];            // Management Intelligence + Weekly Verification
    var flnFns = CONFIG.SUPABASE_FLN_FNS || [];          // FLN Audit
    var base = null;

    if (attFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_ATT_BASE) base = CONFIG.SUPABASE_ATT_BASE;
    else if (smFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_FN_BASE) base = CONFIG.SUPABASE_FN_BASE;
    if (!base && ttFns.indexOf(fn)    >= 0 && CONFIG.SUPABASE_TT_BASE)    base = CONFIG.SUPABASE_TT_BASE;
    if (!base && hwFns.indexOf(fn)    >= 0 && CONFIG.SUPABASE_HW_BASE)    base = CONFIG.SUPABASE_HW_BASE;
    if (!base && usersFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_USERS_BASE) base = CONFIG.SUPABASE_USERS_BASE;
    if (!base && saFns.indexOf(fn)    >= 0 && CONFIG.SUPABASE_SA_BASE)    base = CONFIG.SUPABASE_SA_BASE;
    if (!base && sylFns.indexOf(fn)   >= 0 && CONFIG.SUPABASE_SYL_BASE)   base = CONFIG.SUPABASE_SYL_BASE;
    if (!base && (examFns.indexOf(fn) >= 0 || fn === "marksGetAcademicClasses") && CONFIG.SUPABASE_EXAM_BASE) { base = CONFIG.SUPABASE_EXAM_BASE;}
    if (!base && feeFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_FEE_BASE) base = CONFIG.SUPABASE_FEE_BASE;
    if (!base && dashFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_DASH_BASE) base = CONFIG.SUPABASE_DASH_BASE;
    if (!base && (CONFIG.SUPABASE_HT_FNS || []).indexOf(fn) >= 0) base = CONFIG.SUPABASE_HT_BASE;
    if (!base && fuFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_FU_BASE) base = CONFIG.SUPABASE_FU_BASE;
    if (!base && miFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_MI_BASE) base = CONFIG.SUPABASE_MI_BASE;
    if (!base && (CONFIG.SUPABASE_PF_FNS || []).indexOf(fn) >= 0) base = CONFIG.SUPABASE_SP_BASE;   // Parent Feedback, Parent Logins
    if (!base && flnFns.indexOf(fn) >= 0 && CONFIG.SUPABASE_FLN_BASE) base = CONFIG.SUPABASE_FLN_BASE;

    if (base) {
      var sess = Session.get();
      var headers = { "Content-Type": "application/json",
        "Authorization": "Bearer " + (CONFIG.SUPABASE_ANON || ""),
        "apikey": (CONFIG.SUPABASE_ANON || ""),
        "x-session-token": ((sess && sess.token) || "") };
      var UNAVAIL = "Unable to load school data. Please check the connection or contact the administrator.";
      var isNew = (base === CONFIG.SUPABASE_MI_BASE || base === CONFIG.SUPABASE_FLN_BASE);
      return fetch(base, { method: "POST", headers: headers, body: JSON.stringify({ fn: fn, args: args || [] }) })
        .catch(function (e) { if (isNew) throw new Error(UNAVAIL); throw e; })
        .then(function (r) { return r.text(); }).then(function (text) {
          var json; try { json = JSON.parse(text); } catch (e) { throw new Error(isNew ? UNAVAIL : "Unexpected server response: " + text.slice(0, 160)); }
          if (!json.ok) throw new Error(json.error || "Request failed");
          return json.data;
        });
    }
    // ---- original Apps Script path (unchanged) ----
    return fetch(CONFIG.APPS_SCRIPT_URL + "?api=1", {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ fn: fn, args: args || [] }), redirect: "follow"
    }).then(function (r) { return r.text(); }).then(function (text) {
      var json; try { json = JSON.parse(text); } catch (e) { throw new Error("Unexpected server response: " + text.slice(0, 160)); }
      if (!json.ok) throw new Error(json.error || "Request failed");
      return json.data;
    });
  }
  /* Lists that rarely change (class names, exam names, subjects of a class) are kept for 5 minutes in this browser tab, per
     signed-in user, and dropped as soon as anything is saved from here. Never used for marks, fees, attendance or locks. */
  var REF_TTL = 5 * 60 * 1000, REF_KEY = "pv2_ref";
  var REF_FNS = ["progressGetClasses", "marksGetAcademicClasses", "marksGetHighSchoolClasses", "examGetScheduleFilters", "getExamNamePresets", "getAdminSubjectsForGrade"];
  var REF_CHANGES = /save|create|update|delete|add|import|set|bulk|publish|sync/i;
  function refAll() { try { return JSON.parse(sessionStorage.getItem(REF_KEY)) || {}; } catch (e) { return {}; } }
  function refClear() { try { sessionStorage.removeItem(REF_KEY); } catch (e) {} }
  function cachedRpc(fn, args) {
    if (REF_FNS.indexOf(fn) < 0) {
      if (!REF_CHANGES.test(fn)) return rpc(fn, args);
      refClear(); return rpc(fn, args).finally(refClear);
    }
    var key = ((Session.get() || {}).token || "") + "|" + fn + "|" + JSON.stringify(args || []), hit = refAll()[key];
    if (hit && hit.exp > Date.now()) return Promise.resolve(hit.v);
    return rpc(fn, args).then(function (v) {
      var usable = Array.isArray(v) ? v.length > 0 : !!v && Object.keys(v).every(function (k) { return !Array.isArray(v[k]) || v[k].length > 0; });
      if (usable) { try { var all = refAll(); all[key] = { v: v, exp: Date.now() + REF_TTL }; sessionStorage.setItem(REF_KEY, JSON.stringify(all)); } catch (e) {} }
      return v;
    });
  }
  function api(fn, args, opts) {
    opts = opts || {};
    var ov = opts.overlay !== false, t0 = performance.now();
    if (ov) overlay(true, opts.text || "Working…");
    return cachedRpc(fn, args).finally(function () {
      if (ov) overlay(false);
      if (opts.perf) perf.record(opts.perf, Math.round(performance.now() - t0), opts.mode || "cold");
    });
  }

  /* ---------------- session ---------------- */
  var Session = {
    get: function () { try { return JSON.parse(sessionStorage.getItem("pv2_session")); } catch (e) { return null; } },
    set: function (s) { sessionStorage.setItem("pv2_session", JSON.stringify(s)); },
    clear: function () { sessionStorage.removeItem("pv2_session"); refClear(); },
    require: function () { var s = this.get(); if (!s) { location.replace("login.html"); return null; } return s; },
    logout: function () { this.clear(); location.href = "login.html"; }
  };

  /* ---------------- tiny TTL cache ---------------- */
  var Cache = {
    set: function (k, v, ttl) { try { localStorage.setItem("pv2_" + k, JSON.stringify({ v: v, exp: Date.now() + ttl })); } catch (e) {} },
    get: function (k) { try { var r = JSON.parse(localStorage.getItem("pv2_" + k)); if (!r) return null; if (Date.now() > r.exp) { localStorage.removeItem("pv2_" + k); return null; } return r.v; } catch (e) { return null; } },
    clear: function (k) { try { localStorage.removeItem("pv2_" + k); } catch (e) {} }
  };

  /* ---------------- site chrome ---------------- */
  function _logo() { return '<img src="header-logo-web.webp" alt="' + esc(S.name) + '" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\';"><span class="fallback" style="display:none;"><i class="material-icons">school</i>' + esc(S.name) + '</span>'; }
  /* Google/Microsoft-style avatar initials: "Srinivas Vallakati" -> "SV",
     "Thirupathi" -> "T". Uses first + last word initials (max 2 letters). */
  function _initials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
  function renderChrome(opts) {
  opts = opts || {};

  /*
   * Chrome must be a singleton.
   * bootPage() can be called more than once during page/module
   * initialisation. Remove any previously rendered chrome first,
   * otherwise the school topbar/header gets duplicated.
   */
  var oldChrome = document.getElementById("pv2-site-chrome");
  if (oldChrome) oldChrome.remove();

  var oldFooter = document.getElementById("pv2-site-footer");
  if (oldFooter) oldFooter.remove();

  // Tag app (portal) pages so the mobile CSS can hide the marketing topbar,
  // footer and WhatsApp FAB — giving a clean, native app shell. The login
  // page (app:false) keeps the full marketing chrome.
  if (opts.app) document.body.classList.add("pv2-app");

  var right = opts.app
    ? '<div class="header-actions"><a class="header-back" href="' + CONFIG.WEBSITE_URL + '"><i class="material-icons hicon">public</i><span class="hlabel">Website</span></a><span class="header-user profile-chip" title="' + esc(opts.userName || "") + '"><span class="avatar">' + esc(_initials(opts.userName)) + '</span><strong>' + esc(opts.userName || "") + '</strong></span><button class="header-logout" id="pv2Logout"><i class="material-icons hicon">logout</i><span class="hlabel">Log Out</span></button></div>'
    : '<div class="header-actions"><a class="header-back" href="' + CONFIG.WEBSITE_URL + '">← Back to Website</a></div>';

  var head = document.createElement("div");
  head.id = "pv2-site-chrome";

  head.innerHTML =
    '<div class="site-topbar"><div class="wrap"><a href="tel:' + S.phone + '">📞 ' + S.phone + '</a><span class="tb-hide-mobile">' + esc(S.address) + '</span><span class="tb-spacer tb-hide-mobile"></span><a class="tb-hide-mobile" href="mailto:' + S.email + '">✉️ ' + S.email + '</a><a class="tb-wa" href="' + WA + '" target="_blank" rel="noopener">💬 WhatsApp</a></div></div>' +
    '<header class="site-header"><div class="wrap"><a class="site-brand" href="' + CONFIG.WEBSITE_URL + '">' + _logo() + '</a>' + right + '</div></header>';

  document.body.insertBefore(head, document.body.firstChild);

  var foot = document.createElement("div");
  foot.id = "pv2-site-footer";

  foot.innerHTML =
    '<footer class="site-footer"><div class="wrap"><div class="f-brand"><img class="f-logo" loading="lazy" decoding="async" src="header-logo-web.webp" alt="' + esc(S.name) + '" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'inline-flex\';"><span class="f-fallback" style="display:none;align-items:center;gap:8px;"><i class="material-icons" style="color:#fff;">school</i>' + esc(S.name) + '</span></div><nav class="f-links"><a href="' + CONFIG.WEBSITE_URL + '">Home</a><a href="' + WA + '" target="_blank" rel="noopener">WhatsApp</a><a href="tel:' + S.phone + '">' + S.phone + '</a></nav><div class="f-copy">© <span>' + new Date().getFullYear() + '</span> ' + esc(S.name) + ', ' + esc(S.city) + '. Digital Portal.</div></div></footer>' +
    '<a class="fab-wa" href="' + WA + '" target="_blank" rel="noopener" title="Chat on WhatsApp">💬</a>';

  document.body.appendChild(foot);

  var lo = document.getElementById("pv2Logout");
  if (lo) {
    lo.addEventListener("click", function () {
      Session.logout();
    });
  }
}

  /* ---------------- navigation ----------------
     Real pages: attendance (+ attendance-month & attendance-report via sub-tabs),
     homework, attendance-log, staff-attendance, holidays, syllabus, examinations,
     examinations-tracker, fees. Others → coming-soon.html.
     mgmt hides from teachers; teacherOnly hides from Management. */
  var MENU = [
    { id: "attendance",  label: "Student Attendance",       icon: "assignment_turned_in", href: "attendance.html",           perm: "Daily Student Attendance", desc: "Daily attendance · Monthly sheets · Reports" },
    { id: "homework",    label: "Digital Homework Diary",   icon: "menu_book",            href: "homework.html",             perm: "Digital Homework Diary", desc: "Assign homework · Review submissions" },
    { id: "schedule",    label: "My Schedule",              icon: "calendar_today",       href: "my-schedule.html",          perm: "My Schedule", teacherOnly: true, desc: "Daily teaching schedule · Timings & classes" },
    { id: "attlog",      label: "My Attendance Log",        icon: "pending_actions",      href: "staff-attendance.html",       perm: "My Attendance Log", teacherOnly: true, desc: "Your punches · Monthly timesheet" },
    { id: "stafftrack",  label: "Staff Attendance",         icon: "groups",               href: "staff-attendance.html",     perm: "Staff Attendance Tracker", mgmt: true, desc: "Monitor punches · Attendance summary" },
    { id: "holidays",    label: "Holidays Management",       icon: "event_busy",           href: "holidays.html",             perm: "Holidays Management", mgmt: true, desc: "Holiday calendar · Add & manage" },
    { id: "syllabus",    label: "Syllabus Tracker",         icon: "fact_check",           href: "syllabus.html",             perm: "Syllabus Tracker", desc: "Lesson progress · Completion tracking" },
    { id: "exams",       label: "Examinations Management",  icon: "emoji_events",         href: "examinations.html",         perm: "Examinations Management", mgmt: true, desc: "Schedule exams · Set syllabus" },
    { id: "examstrack",  label: "Examinations Tracker",     icon: "event_available",      href: "examinations.html", perm: "Examinations Tracker", teacherOnly: true, desc: "Upcoming exams · Syllabus readiness" },
    { id: "feemgmt",     label: "Fee Management System",    icon: "account_balance_wallet", href: "fee-management.html",     perm: "Fee Management System", mgmt: true, desc: "Collect fees · Students · Reports" },
    { id: "studentmgmt", label: "Student Management",        icon: "badge",                  href: "student-management.html", perm: "Student Management", mgmt: true, desc: "Central student database · Admissions · Promotions" },
    { id: "parentlogin", label: "Parent Logins",            icon: "family_restroom",        href: "parent-logins.html",      perm: "Student Management", mgmt: true, desc: "Student portal passwords · One login per mobile number" },
    { id: "usermgmt",    label: "User Management",           icon: "manage_accounts",        href: "user-management.html",    perm: "User Management", mgmt: true, desc: "Logins · Shift profiles · Campus & module access" },
    { id: "payroll", label: "Payroll Management", icon: "payments", href: "salary-management.html", perm: "Payroll Management", mgmt: true, desc: "Salary assignments · Monthly payroll · Salary slips" },
    { id: "parentfb", label: "Parent Feedback", icon: "forum", href: "parent-feedback.html", perm: "Payroll Management", mgmt: true, desc: "Private messages from parents · Payroll password" },
    { id: "timetable", label: "Timetable Management", icon: "calendar_view_week", href: "timetable.html", perm: "Timetable Management", mgmt: true, desc: "Master class timetable · Drives Homework & Exams" },
    { id: "followup", label: "Fee Follow-up", icon: "support_agent", href: "class-followup.html", perm: "Fee Follow-up", fu: true, desc: "My class · Parent follow-up (no fee amounts)" },
    { id: "fln", label: "FLN Audit", icon: "auto_stories", href: "fln-audit.html", perm: "FLN Audit", explicit: true, desc: "Reading, writing and maths check · Nursery to Class 9" },
    /* Hidden through CONFIG.REDESIGN_HIDE_LEGACY_MENUS (reversible). */
    { id: "mi", label: "Management Intelligence", icon: "insights", href: "management-intelligence.html", perm: "Management Intelligence", mgmt: true, desc: "Weekly review · Actions · Reports" },
    { id: "weekverify", label: "Weekly Verification", icon: "task_alt", href: "weekly-verification.html", perm: "Weekly Verification", teacherOnly: true, desc: "Confirm your weekly records" }
  ];

  /* Fee Follow-up is shown to Management and to the authorised class in-charge only.
     The in-charge flag is a UI hint cached per tab session; the server re-checks every request. */
  function _fuKey(session) { return "pv2_fu:" + ((session && session.name) || ""); }
  /* Resolves true only when this call newly learns the user IS a class in-charge (so callers can repaint).
     Management and already-cached users resolve false immediately. Any failure leaves the item hidden. */
  function fuReady(session) {
    if (!session || session.role === "Management") return Promise.resolve(false);
    var k = _fuKey(session), seen = null;
    try { seen = sessionStorage.getItem(k); } catch (e) {}
    if (seen === "1") return Promise.resolve(false);
    if (seen && seen.indexOf("0:") === 0 && Date.now() - Number(seen.slice(2)) < 60000) return Promise.resolve(false); // re-check "no" after 1 min
    return api("fuWhoAmI", []).then(function (w) {
      var yes = !!(w && w.classCode);
      try { sessionStorage.setItem(k, yes ? "1" : "0:" + Date.now()); } catch (e) {}
      return yes;
    }).catch(function (e) { if (window.console) console.warn("[Fee Follow-up] in-charge check failed:", e && e.message); return false; });
  }
  function _fuInCharge(session) { try { return sessionStorage.getItem(_fuKey(session)) === "1"; } catch (e) { return false; } }

  /* Sub-tabs group two+ pages under one sidebar module. Key = sidebar nav id. */
  var SUBTABS = {
    attendance: [
      { id: "attendance", label: "Daily Entry",    icon: "assignment_turned_in", href: "attendance.html" },
      { id: "attmonth",   label: "Monthly Sheet",  icon: "edit_calendar",        href: "attendance-month.html",  mgmt: true },
      { id: "attreport",  label: "Monthly Report", icon: "summarize",            href: "attendance-report.html", mgmt: true },
      { id: "attabsent", label: "Absentee WhatsApp", icon: "chat", href: "attendance-absentee.html", mgmt: true }
    ],
    feemgmt: [
      { id: "feemgmt", label: "Fee Management", icon: "account_balance_wallet", href: "fee-management.html", mgmt: true },
      { id: "feeview", label: "View Fees & Ledger", icon: "visibility", href: "fee-ledger-view.html", mgmt: true }
    ]
  };
  function _groupOf(activeId) {
    var found = null;
    Object.keys(SUBTABS).forEach(function (k) { if (SUBTABS[k].some(function (t) { return t.id === activeId; })) found = k; });
    return found;
  }

  function _visibleMenu(session) {
    var isMgmt = session.role === "Management", perms = session.permissions || {};
    var isMob = (window.innerWidth || document.documentElement.clientWidth || 0) < MOBILE_ADMIN_BP;
    var hideLegacy = (CONFIG.REDESIGN_HIDE_LEGACY_MENUS !== false), showLegacy = false;
    try { showLegacy = localStorage.getItem("pv2_show_legacy") === "1"; } catch (e) {}
    return MENU.filter(function (m) {
      if (hideLegacy && !showLegacy && (m.id === "mi" || m.id === "weekverify")) return false;
      // Audit: full Management logins (not limited ones), and anyone who was given the permission. fln-api checks the same rule.
      if (m.explicit) return perms[m.perm] === true || (isMgmt && perms[m.perm] !== false && perms["Student Management"] !== false);
      if (m.fu) return isMgmt || (perms[m.perm] !== false && _fuInCharge(session));   // checkbox OFF hides it; ON still needs the in-charge assignment
      // Hide Users page in mobile admin view
      if (isMob && isMgmt && m.id === "usermgmt") return false;

      /*
       * Explicit user permissions are authoritative.
       *
       * Management modules are hidden by default from Staff/Teachers,
       * but an administrator can explicitly grant one of those modules
       * (for example Fee Management System) to a Staff/Teacher account.
       *
       * Therefore, do NOT reject m.mgmt merely because the role is not
       * Management when an explicit permission entry exists.
       */
      if (Object.prototype.hasOwnProperty.call(perms, m.perm)) {
        if (m.teacherOnly && isMgmt) return false;
        return !!perms[m.perm];
      }

      /* No explicit permission entry: preserve the role defaults. */
      if (m.mgmt) return isMgmt;
      if (m.teacherOnly) return !isMgmt;
      return true;
    });
  }
  function _href(m) {
    if (m && m.id === "feemgmt" &&
        (window.innerWidth || document.documentElement.clientWidth || 9999) < MOBILE_ADMIN_BP) {
      return "fee-ledger-view.html";
    }
    return m.soon ? ("coming-soon.html?m=" + encodeURIComponent(m.label)) : m.href;
  }
  function renderNav(activeId, session) {
    var items = _visibleMenu(session);
    var eff = _groupOf(activeId) || activeId; // sub-tab pages highlight their group's sidebar item
    var side = document.getElementById("nav");
    /* Management gets a "Dashboard" entry at the top of the sidebar so the new overview home is always one click away. */
    var homeLink = session.role === "Management" ? '<a class="pv2-navitem ' + (activeId === "home" ? "active" : "") + '" href="dashboard.html"><i class="material-icons">space_dashboard</i><span>Dashboard</span></a>' : "";
    if (side) side.innerHTML = '<div class="pv2-sidebar-inner"><div class="pv2-sidebar-title">Portal Modules</div>' + homeLink + items.map(function (m) { return '<a class="pv2-navitem ' + (m.id === eff ? "active" : "") + '" href="' + _href(m) + '"><i class="material-icons">' + m.icon + '</i><span>' + m.label + '</span>' + (m.soon ? '<em class="pv2-soon">Soon</em>' : "") + '</a>'; }).join("") + '</div>';
    var mob = document.getElementById("mobileNav");
    var SHORT = { home: "Home", attendance: "Attendance", homework: "Homework", schedule: "Schedule", attlog: "My Log", stafftrack: "Staff", holidays: "Holidays", syllabus: "Syllabus", exams: "Exams", examstrack: "Exam Track", fees: "Fees", feemgmt: "Fee Mgmt", studentmgmt: "Students", usermgmt: "Users", payroll: "Payroll", parentfb: "Feedback", parentlogin: "Parents", timetable: "Timetable", followup: "Follow-up", fln: "FLN Audit" };
    // Mobile bottom navigation: a permanent "Home" (dashboard launcher) followed
    // by the same permission-filtered modules used on desktop. No duplicate logic.
    var homeItem = '<a class="' + (activeId === "home" ? "active" : "") + '" href="dashboard.html"><i class="material-icons">home</i><span>Home</span></a>';
    if (mob) mob.innerHTML = homeItem + items.filter(function (m) { return !m.soon; }).map(function (m) { return '<a class="' + (m.id === eff ? "active" : "") + '" href="' + _href(m) + '"><i class="material-icons">' + m.icon + '</i><span>' + (SHORT[m.id] || m.label) + '</span></a>'; }).join("");
  }

  /* Inject a Daily/Monthly-style sub-tab bar above #view (no page-script change). */
  function _subtabCss() {
    if (document.getElementById("pv2-subtab-css")) return;
    var css = ".pv2-subtabs{display:inline-flex;gap:6px;background:#f1f5f9;border:1px solid var(--border);border-radius:999px;padding:4px;margin:0 0 18px}" +
      "@media(max-width:900px){.pv2-subtabs{display:none!important}}" +
      ".pv2-subtab{display:inline-flex;align-items:center;gap:6px;padding:9px 16px;border-radius:999px;font-weight:700;font-size:13px;color:var(--text-muted)}" +
      ".pv2-subtab i{font-size:17px}.pv2-subtab:hover{color:var(--maroon)}.pv2-subtab.active{background:var(--maroon);color:#fff}.pv2-subtab.active i{color:#fff}";
    var st = document.createElement("style"); st.id = "pv2-subtab-css"; st.textContent = css; document.head.appendChild(st);
  }
  function renderSubtabs(activeId, session) {
    var isMob = (window.innerWidth || document.documentElement.clientWidth || 0) <= 900;
    if (isMob) return; // Keep mobile pages single-purpose and clutter-free
    var group = _groupOf(activeId); if (!group) return;
    var isMgmt = session.role === "Management";
    var isAttendanceEntry = String(session.name || "").trim().toLowerCase() === "attendance entry";
    // Attendance Entry is intentionally restricted to the Daily Entry page.
    // Do not expose Monthly Sheet / Report / Absentee tabs to this account.
    var tabs = isAttendanceEntry
      ? SUBTABS[group].filter(function (t) { return t.id === "attendance"; })
      : SUBTABS[group].filter(function (t) {
          if (isMobileAdmin(session) && t.id === "feemgmt") return false;

          /*
           * Sub-tabs normally follow their role restriction, but an
           * explicitly granted module permission must also grant access
           * to its corresponding sub-tab.
           */
          if (group === "feemgmt") {
            if (t.id === "feemgmt") {
              return !!(session.permissions &&
                Object.prototype.hasOwnProperty.call(session.permissions, "Fee Management System") &&
                session.permissions["Fee Management System"]);
            }
            if (t.id === "feeview") {
              return isMgmt || !!(session.permissions &&
                session.permissions["Fee Management System"]);
            }
          }

          return t.mgmt ? isMgmt : (t.teacherOnly ? !isMgmt : true);
        });
    if (tabs.length < 2) return; // nothing to switch between
    var main = document.querySelector(".app-main"), view = document.getElementById("view");
    if (!main || !view) return;
    _subtabCss();
    var bar = document.createElement("nav"); bar.className = "pv2-subtabs";
    bar.innerHTML = tabs.map(function (t) { return '<a class="pv2-subtab ' + (t.id === activeId ? "active" : "") + '" href="' + t.href + '"><i class="material-icons">' + t.icon + '</i>' + t.label + '</a>'; }).join("");
    main.insertBefore(bar, view);
  }

  function openModal(id) { var m = document.getElementById(id); if (m) m.classList.add("show"); }
  function closeModal(id) { var m = document.getElementById(id); if (m) m.classList.remove("show"); }

  /* ---------------- shared module helper (single source of truth) ----------
     Returns ONLY the modules the logged-in user may see, reusing the exact
     permission logic (_visibleMenu) that drives the desktop sidebar. The
     dashboard launcher and the mobile bottom-nav both consume this, so the
     permission rules are never duplicated. `soon` modules are excluded
     because they are not launchable yet. */
  function getVisibleModules(session) {
    session = session || Session.get() || {};
    return _visibleMenu(session).filter(function (m) { return !m.soon; });
  }

  /* Mobile Admin = Management role on a small screen. On phones the admin
     dashboard is monitoring-only, so every write control is hidden via the
     `mobile-admin` body class (presentation layer only — backend untouched). */
  var MOBILE_ADMIN_BP = 900;
  function isMobileAdmin(session) {
    session = session || Session.get();
    // Attendance Entry is a dedicated daily-entry Management account.
    // It must retain its attendance write controls on phones; the normal
    // Management mobile read-only behavior remains unchanged for everyone else.
    var isAttendanceEntry = !!(session && String(session.name || "").trim().toLowerCase() === "attendance entry");
    return !!(session && session.role === "Management" && !isAttendanceEntry &&
      (window.innerWidth || document.documentElement.clientWidth) < MOBILE_ADMIN_BP);
  }
  function _applyReadOnlyClass(session) {
    var on = isMobileAdmin(session);
    document.body.classList.toggle("mobile-admin", on);
    return on;
  }

  function bootPage(activeId) {
    var session = Session.require(); if (!session) return null;
    var isMob = (window.innerWidth || document.documentElement.clientWidth || 0) < MOBILE_ADMIN_BP;
    if (activeId === "usermgmt" && isMob && session.role === "Management") {
      location.replace("dashboard.html");
      return null;
    }
    renderChrome({ app: true, userName: session.name });
    renderNav(activeId, session); renderSubtabs(activeId, session);
    fuReady(session).then(function (found) { if (found) renderNav(activeId, session); });
    _applyReadOnlyClass(session);
    window.addEventListener("resize", function () { _applyReadOnlyClass(session); });
    return session;
  }

  /* Boot helper for the Dashboard (Home) launcher. The dashboard IS the
     navigation, so we deliberately DO NOT populate the left sidebar here and
     tag <body> with `dash-home` — CSS then hides the sidebar and lets the
     module grid use the full width. Opening any module calls bootPage()
     instead, which restores the normal sidebar. The mobile bottom-nav still
     renders (with Home highlighted) for quick thumb navigation. */
  function bootDashboard() {
    var session = Session.require(); if (!session) return null;
    document.body.classList.add("dash-home");
    renderChrome({ app: true, userName: session.name });
    renderNav("home", session); // fills the mobile bottom-nav (Home active) + desktop sidebar
    var side = document.getElementById("nav"); if (side) side.innerHTML = ""; // no duplicate sidebar on Home
    _applyReadOnlyClass(session);
    window.addEventListener("resize", function () { _applyReadOnlyClass(session); });
    return session;
  }

  window.Portal = {
    CONFIG: CONFIG, WA: WA, api: api, overlay: overlay, perf: perf,
    Session: Session, Cache: Cache,
    renderChrome: renderChrome, renderNav: renderNav, bootPage: bootPage, fuReady: fuReady,
    bootDashboard: bootDashboard, getVisibleModules: getVisibleModules, isMobileAdmin: isMobileAdmin,
    openModal: openModal, closeModal: closeModal,
    esc: esc, todayIso: todayIso, thisMonth: thisMonth, prettyDate: prettyDate, monthLabel: monthLabel, isSunday: isSunday, sortGrades: sortGrades, waLink: waLink
  };
  window.perf = perf; // console access
})();
