/* =====================================================================
   class-followup.js — "Fee Follow-up" page (simplified).
   TEACHER mode: the signed-in class in-charge's own class; the server decides the class and returns
   rows with NO amounts. ADMIN mode (Management): all classes, student detail, configuration.
   The page never computes fees. Payment status always comes from followup-api (re-evaluated on every
   load from the real ledger). The only thing decided here is HOW a row is grouped for the teacher
   (bucketOf) — a presentation rule built from fields the server already returns.
   Parent phone numbers are never rendered.
   ===================================================================== */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var esc = P.esc;
  function $(id) { return document.getElementById(id); }
  var ROOT = null, ME = null;
  var STATE = { rows: [], filter: "call", q: "", admin: false, incharge: "", classLabel: "", loadedAt: 0, detail: null };
  var money = function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); };
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var RETRY_DAYS = 2;   // "No answer" -> call again after this many days (teachers cannot read the policy, so this is a fixed default)

  // "today" is the school's IST date, exactly like the server. Tests can pin it with window.__fuToday.
  function today() { return window.__fuToday || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); }
  function addDays(iso, n) { var p = iso.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)).toISOString().slice(0, 10); }
  function fmtD(iso) {
    if (!iso) return ""; var p = String(iso).slice(0, 10).split("-"); if (p.length !== 3) return String(iso);
    var s = (+p[2]) + " " + MON[+p[1] - 1]; return p[0] !== today().slice(0, 4) ? s + " " + p[0] : s;
  }
  function toast(m, ok) {
    var t = document.createElement("div"); t.textContent = m; t.className = "fu-toast" + (ok === false ? " bad" : "");
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3500);
  }
  function dialog(title, bodyHtml, okLabel, onOk) {
    var d = document.createElement("div"); d.className = "fu-dlg";
    d.innerHTML = "<div><h3 class='fu-dh'>" + esc(title) + "</h3>" + bodyHtml + "<div class='row'><button class='fu-btn' data-x>" + (okLabel ? "Cancel" : "Close") + "</button>" + (okLabel ? "<button class='fu-btn primary' data-ok>" + esc(okLabel) + "</button>" : "") + "</div></div>";
    document.body.appendChild(d);
    var close = function () { d.remove(); };
    d.addEventListener("click", function (e) { if (e.target === d || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) close(); });
    var ok = d.querySelector("[data-ok]");
    if (ok) ok.addEventListener("click", async function () { ok.disabled = true; try { await onOk(d); close(); } catch (err) { toast(err.message || String(err), false); ok.disabled = false; } });
    return d;
  }
  /** Bottom sheet (mobile) / side panel (desktop). Returns the element; content is replaced by the caller. */
  function sheet(title, bodyHtml) {
    var old = document.querySelector(".fu-sheet"); if (old) old.remove();
    var s = document.createElement("div"); s.className = "fu-sheet";
    s.innerHTML = "<div class='fu-sp'><div class='fu-sh'><b>" + esc(title) + "</b><button class='fu-btn' data-x>Close</button></div><div class='fu-sb'>" + bodyHtml + "</div></div>";
    document.body.appendChild(s);
    s.addEventListener("click", function (e) { if (e.target === s || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) { s.remove(); STATE.detail = null; } });
    return s;
  }

  // ---------------- wording ----------------
  var OUT = { REACHED: "Spoke to parent", PROMISED: "Payment promised", NO_ANSWER: "No answer", REFUSED: "Parent refused", REFERRED: "Sent to administration", WRONG_NUMBER: "Wrong number", OTHER: "Other" };
  var ADMIN_ACT = { SET_HOLD: "Hold set", CLEAR_HOLD: "Hold cleared", SET_OVERRIDE: "Override set", CLEAR_OVERRIDE: "Override cleared", PROPOSE_RESTRICTION: "Restriction proposed", RESTRICTION_AUTHORISED: "Restriction authorised", RESTRICTION_REJECTED: "Restriction rejected", RESTRICTION_LIFTED: "Restriction lifted", SAVE_POLICY: "Policy saved", ASSIGN_INCHARGE: "In-charge assigned", REMOVE_INCHARGE: "In-charge removed", LOG_CONTACT: "Follow-up logged", REFER_TO_ADMIN: "Sent to administration" };
  var OVR_LABEL = { NONE: "No action needed", FOLLOW_UP: "Call parent", PRIORITY_FOLLOW_UP: "Call parent (priority)", REVIEW_LATER: "Wait and review later", REFER_ADMIN: "Send to administration" };

  // ---------------- ONE place that decides where a student belongs ----------------
  // key: call | wait | done | hold ; tag: "" | verify | referred (admin shows these as their own groups)
  // Built only from fields the server already returns for teachers (no amounts).
  function bucketOf(r, t) {
    t = t || today();
    var o = { key: "hold", tag: "", tone: "hold", badge: "On hold", line: "", next: "No action needed", dueOn: null, missed: false };
    var set = function (key, tone, badge, line, next) { o.key = key; o.tone = tone; o.badge = badge; o.line = line; o.next = next; return o; };
    var ovr = String(r.reason || "").indexOf("Set by administration") === 0;
    var adminNote = ovr ? String(r.reason).replace(/^Set by administration\.?\s*/, "").trim() : "";
    var last = r.lastContactOn, out = r.lastContactOutcome, pr = r.promisedOn;

    if (r.requirement === "VERIFY") { o.tag = "verify"; return set("hold", "ver", "Check payment", "The office is checking this payment. Please do not call about fees yet.", "No action needed"); }
    if (r.requirement === "HOLD") return set("hold", "hold", "On hold", "Follow-up is postponed.", r.holdUntil ? "Review after " + fmtD(r.holdUntil) : "No action needed");
    if (r.requirement === "MET" && r.action === "NONE") return set("done", "met", "Payment requirement met", "Nothing more to do.", "No action needed");
    if (!ovr && r.referred && (r.action === "REVIEW_LATER" || r.action === "REFER_ADMIN")) { o.tag = "referred"; return set("wait", "ref", "Sent to administration", "You sent this to administration on " + fmtD(last) + ".", "No call needed"); }
    if (r.action === "NONE") return set("hold", "hold", "On hold", adminNote || "No follow-up needed at the moment.", "No action needed");

    if (r.action === "REVIEW_LATER") {
      if (ovr) return set("hold", "hold", "On hold", adminNote || "Follow-up paused by administration.", "No action needed");
      if (pr && pr <= t && r.requirement !== "MET") { o.dueOn = pr; o.missed = true; return set("call", "call", "Call parent", "Payment not received. Please call the parent again.", "Call parent"); }
      if (pr && pr > t) { o.dueOn = pr; return set("wait", "wait", "Payment promised", "Parent promised to pay on " + fmtD(pr) + ".", "Check payment on " + fmtD(pr)); }
      if ((out === "NO_ANSWER" || out === "WRONG_NUMBER") && last) {
        var due = addDays(last, RETRY_DAYS); o.dueOn = due;
        if (due <= t) return set("call", "call", "Call parent", "Parent did not answer last time. Please call again.", "Call parent");
        return set("wait", "wait", "Call on " + fmtD(due), "Parent did not answer on " + fmtD(last) + ".", "Call on " + fmtD(due));
      }
      return set("wait", "wait", "Follow-up scheduled", last ? "Parent was contacted on " + fmtD(last) + "." : "A follow-up is already scheduled.", "No call needed yet");
    }
    // FOLLOW_UP / PRIORITY_FOLLOW_UP / REFER_ADMIN => the teacher should act today
    if (ovr) return set("call", "call", "Call parent", "Call the parent." + (adminNote ? " Note from administration: " + adminNote : ""), r.action === "REFER_ADMIN" ? "Send to administration" : "Call parent");
    if (pr && pr <= t && out === "PROMISED" && r.requirement !== "MET") { o.dueOn = pr; o.missed = true; return set("call", "call", "Call parent", "Payment not received. Please call the parent again.", "Call parent"); }
    if (r.action === "REFER_ADMIN") return set("call", "call", "Call parent", "Still unpaid after earlier calls. Please send this to administration.", "Send to administration");
    if (r.requirement === "MET") return set("call", "call", "Call parent", "The monthly minimum is paid, but other dues are pending. A reminder is advised.", "Call parent");
    return set("call", "call", "Call parent", "Payment pending." + (last ? " Last contact " + fmtD(last) + "." : ""), "Call parent");
  }
  function keyOf(r) { var b = r._b; return STATE.admin ? (b.tag || b.key) : (b.tag === "referred" ? "wait" : b.tag === "verify" ? "hold" : b.key); }
  function annotate(rows) { var t = today(); rows.forEach(function (r) { r._b = bucketOf(r, t); }); return rows; }
  function tally(rows) { var c = { all: rows.length, call: 0, wait: 0, done: 0, hold: 0, verify: 0, referred: 0 }; rows.forEach(function (r) { c[keyOf(r)]++; }); return c; }

  // ---------------- timeline (used for teacher history and admin student detail) ----------------
  function contactItem(x) {
    var bits = [];
    if (x.promised_on) bits.push(x.outcome === "PROMISED" ? "Payment promised for " + fmtD(x.promised_on) : "Follow-up on " + fmtD(x.promised_on));
    if (x.response) bits.push(x.response);
    if (x.remark) bits.push(x.remark);
    if (x.referred && x.outcome !== "REFERRED") bits.push("Sent to administration");
    return { sort: String(x.created_at || x.contacted_on), date: x.contacted_on, who: x.created_by, title: OUT[x.outcome] || x.outcome, text: bits.join(" · "), admin: false };
  }
  function timeline(items) {
    if (!items.length) return "<p class='fu-muted'>No follow-ups have been logged yet.</p>";
    items.sort(function (a, b) { return a.sort < b.sort ? 1 : -1; });
    return "<ol class='fu-tl'>" + items.map(function (i) {
      return "<li class='" + (i.admin ? "adm" : "") + "'><div class='tl-d'>" + esc(fmtD(i.date)) + "</div><div class='tl-t'><b>" + esc(i.title) + "</b>" + (i.who ? " <span class='fu-muted'>· " + esc(i.who) + "</span>" : "") + "</div>" + (i.text ? "<div class='tl-x'>" + esc(i.text) + "</div>" : "") + "</li>";
    }).join("") + "</ol>";
  }

  // ---------------- student cards ----------------
  function badge(b) { return "<span class='fu-badge t-" + b.tone + "'>" + esc(b.badge) + "</span>"; }
  function teacherCard(r) {
    var b = r._b, u = esc(r.studentUuid);
    return "<div class='fu-card'><div class='fu-main'><div class='fu-name'>" + esc(r.name) + "</div><div class='fu-sub'>ID " + esc(r.studentId) + " | " + esc(r.classLabel) + "</div>" +
      "<div>" + badge(b) + "</div><p class='fu-reason'>" + esc(b.line) + "</p><div class='fu-next'>Next action: <b>" + esc(b.next) + "</b></div>" +
      (r.restrictionNote ? "<div class='fu-restrict'>" + esc(r.restrictionNote) + "</div>" : "") + "</div>" +
      "<div class='fu-act'>" + (b.tag === "verify" ? "" : "<button class='fu-btn primary' data-a='log' data-u='" + u + "'>Log Follow-up</button>") + "<button class='fu-btn' data-a='hist' data-u='" + u + "'>History</button></div></div>";
  }
  function adminRow(r) {
    var b = r._b;
    return "<button class='fu-row' data-a='open' data-u='" + esc(r.studentUuid) + "'><span class='fu-rl'><span class='fu-name'>" + esc(r.name) + "</span><span class='fu-sub'>ID " + esc(r.studentId) + "</span><span class='fu-sub'>" + esc(b.next) + "</span></span>" + badge(b) + "</button>";
  }

  // ---------------- filters ----------------
  var T_FILTERS = [["call", "Call Today"], ["wait", "Waiting"], ["done", "Completed"], ["hold", "On Hold"], ["all", "All Students"]];
  var A_FILTERS = [["call", "Call Today"], ["wait", "Waiting"], ["done", "Completed"], ["hold", "On Hold"], ["verify", "Check payment"], ["referred", "Sent to admin"], ["all", "All"]];
  function matches(r) {
    var q = STATE.q.trim().toLowerCase();
    return !q || (r.name + " " + r.studentId).toLowerCase().indexOf(q) >= 0;
  }
  function listHtml() {
    var filters = STATE.admin ? A_FILTERS : T_FILTERS, c = tally(STATE.rows.filter(matches));
    var chips = "<div class='fu-chips'>" + filters.map(function (f) { return "<button class='fu-chip" + (STATE.filter === f[0] ? " on" : "") + "' data-f='" + f[0] + "'>" + esc(f[1]) + "<b>" + c[f[0]] + "</b></button>"; }).join("") + "</div>";
    var rows = STATE.rows.filter(function (r) { return matches(r) && (STATE.filter === "all" || keyOf(r) === STATE.filter); });
    var empty = { call: "No calls needed today.", wait: "Nobody is waiting.", done: "No students here yet.", hold: "Nobody is on hold.", verify: "Nothing to check.", referred: "Nothing sent to administration.", all: "No students found." }[STATE.filter];
    return chips + "<div class='fu-bar'><input type='text' id='fuQ' placeholder='Search name or ID' value='" + esc(STATE.q) + "'></div>" +
      (rows.length ? "<div class='fu-list'>" + rows.map(STATE.admin ? adminRow : teacherCard).join("") + "</div>" : "<div class='fu-empty'>" + esc(empty) + "</div>");
  }
  function wireList(host) {
    if (host._w) return; host._w = 1;
    host.addEventListener("click", function (e) {
      var c = e.target.closest && e.target.closest("[data-f]"); if (c) { STATE.filter = c.getAttribute("data-f"); redraw(); return; }
      var b = e.target.closest && e.target.closest("[data-a]"); if (b) rowAction(b.getAttribute("data-a"), b);
    });
    host.addEventListener("input", function (e) {
      if (e.target.id === "fuQ") { STATE.q = e.target.value; var pos = e.target.selectionStart; redraw(); var q = $("fuQ"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }
    });
  }
  function redraw() { var h = $("fuList"); if (h) h.innerHTML = listHtml(); }
  function rowOf(uuid) { return STATE.rows.filter(function (r) { return r.studentUuid === uuid; })[0]; }

  // ---------------- actions ----------------
  async function rowAction(act, btn) {
    var uuid = btn.getAttribute("data-u"), id = btn.getAttribute("data-id"), r = uuid ? rowOf(uuid) : null;
    var reload = function () { return STATE.admin ? loadAdminClass().then(function () { if (STATE.detail) return openDetail(STATE.detail); }) : loadTeacher(); };
    if (act === "open") return openDetail(uuid);
    if (act === "log") return logDlg(r, reload);
    if (act === "hist") return showHistory(r);
    var run = async function (fn, args, msg) { await P.api(fn, args); ACTIVITY_CACHE = null; toast(msg); await reload(); };
    if (act === "hold") return dialog("Set follow-up hold — " + r.name, "<label>Hold until</label><input type='date' id='d1'><label>Reason *</label><input id='d2' maxlength='300'>", "Set hold", function (d) { return run("fuSetHold", [uuid, d.querySelector("#d1").value, d.querySelector("#d2").value], "Hold set."); });
    if (act === "clrhold") return run("fuClearHold", [uuid], "Hold cleared.");
    if (act === "clrov") return run("fuClearOverride", [uuid], "Override cleared.");
    if (act === "ov") return dialog("Override recommendation — " + r.name,
      "<label>Set recommendation to</label><select id='d1'>" + Object.keys(OVR_LABEL).map(function (k) { return "<option value='" + k + "'>" + esc(OVR_LABEL[k]) + "</option>"; }).join("") + "</select>" +
      "<label>Internal reason * (admin only)</label><input id='d2' maxlength='300'><label>Note shown to teacher (no amounts)</label><input id='d3' maxlength='160'><label>Expires on (optional)</label><input type='date' id='d4'>", "Save override",
      function (d) { return run("fuSetOverride", [uuid, d.querySelector("#d1").value, d.querySelector("#d2").value, d.querySelector("#d3").value, d.querySelector("#d4").value], "Override saved."); });
    if (act === "restrict") return dialog("Propose restriction — " + r.name,
      "<p class='fu-muted'>Nothing is restricted until an administrator authorises it. Attendance, exams and eligibility are never changed automatically.</p><label>Scope</label>" +
      ["classes:Classroom attendance", "games:Games and sports", "exams:FA/SA examinations", "tests:Slip, revision and class tests"].map(function (s) { var p = s.split(":"); return "<label class='fu-chk'><input type='checkbox' class='sc' value='" + p[0] + "'> " + p[1] + "</label>"; }).join("") + "<label>Reason *</label><input id='d2' maxlength='300'>", "Propose",
      function (d) { var sc = Array.prototype.map.call(d.querySelectorAll(".sc:checked"), function (x) { return x.value; }); return run("fuProposeRestriction", [uuid, sc, d.querySelector("#d2").value], "Restriction proposed (not yet in force)."); });
    if (act === "decide" || act === "lift") {
      var opts = act === "decide" ? "<option value='authorised'>Authorise</option><option value='rejected'>Reject</option>" : "<option value='lifted'>Lift restriction</option>";
      return dialog(act === "decide" ? "Decide restriction" : "Lift restriction", "<label>Decision</label><select id='d1'>" + opts + "</select><label>Reason *</label><input id='d2' maxlength='300'>", "Confirm",
        function (d) { return run("fuDecideRestriction", [Number(id), d.querySelector("#d1").value, d.querySelector("#d2").value], "Decision recorded."); });
    }
  }
  async function showHistory(r) {
    var h = await P.api("fuContactHistory", [r.studentUuid]);
    sheet("Follow-up history — " + r.name, timeline(h.map(contactItem)));
  }

  // ---- logging a follow-up: outcome -> (date only when needed) -> optional note ----
  var LOG_OPTS = [["REACHED", "Spoke to parent"], ["PROMISED", "Payment promised"], ["NO_ANSWER", "No answer"], ["REFUSED", "Parent refused"], ["REFERRED", "Refer to administration"]];
  function logDlg(r, reload) {
    var t = today(), pre = r._b && r._b.next === "Send to administration" ? "REFERRED" : "";
    var d = dialog("Log follow-up — " + r.name,
      "<p class='fu-muted'>Please use the school's official phone to contact the parent.</p><label class='fu-q'>What happened when you called?</label>" +
      "<div class='fu-opts'>" + LOG_OPTS.map(function (o) { return "<label class='fu-opt'><input type='radio' name='oc' value='" + o[0] + "'" + (o[0] === pre ? " checked" : "") + "><span>" + esc(o[1]) + "</span></label>"; }).join("") + "</div>" +
      "<div id='lgDate' hidden><label class='fu-q'>Promised payment date</label><input type='date' id='lgD' min='" + t + "' value='" + addDays(t, 3) + "'></div>" +
      "<label id='lgRef' class='fu-chk' hidden><input type='checkbox' id='lgR'> Also send to administration</label>" +
      "<p id='lgNa' class='fu-muted' hidden>You will be reminded to call again in " + RETRY_DAYS + " days.</p>" +
      "<label class='fu-q'>Note (optional)</label><textarea id='lgN' rows='2' maxlength='500' placeholder='Anything important to remember'></textarea>", "Save",
      async function (dd) {
        var oc = dd.querySelector("input[name=oc]:checked"); if (!oc) throw new Error("Please choose what happened.");
        var p = { studentUuid: r.studentUuid, outcome: oc.value, remark: dd.querySelector("#lgN").value };
        if (oc.value === "PROMISED") { p.promisedOn = dd.querySelector("#lgD").value; if (!p.promisedOn || p.promisedOn < t) throw new Error("Please choose a payment date from today onwards."); }
        if (oc.value === "REFUSED" && dd.querySelector("#lgR").checked) p.referred = true;
        await P.api("fuLogContact", [p]); toast("Saved."); await reload();
      });
    var sync = function () {
      var c = d.querySelector("input[name=oc]:checked"), v = c ? c.value : "";
      d.querySelector("#lgDate").hidden = v !== "PROMISED"; d.querySelector("#lgRef").hidden = v !== "REFUSED"; d.querySelector("#lgNa").hidden = v !== "NO_ANSWER";
    };
    d.addEventListener("change", sync); sync();
  }

  // ---------------- teacher page ----------------
  var STATS = [["all", "Total students"], ["call", "Need a call"], ["done", "Payment completed"], ["wait", "Follow-up scheduled"]];
  function statsHtml(c, label) {
    return "<div class='fu-stats'>" + STATS.map(function (s) { return "<div class='fu-stat" + (s[0] === "call" ? " hot" : "") + "'><b>" + c[s[0]] + "</b><span>" + esc(s[1]) + "</span></div>"; }).join("") + "</div>";
  }
  async function loadTeacher() {
    var d = await P.api("fuMyClass", []);
    STATE.admin = false; STATE.rows = annotate(d.students); STATE.loadedAt = Date.now();
    var c = tally(STATE.rows);
    ROOT.innerHTML = "<div class='fu-title'><h2>My Class – Fee Follow-up</h2><span class='fu-badge t-hold'>" + esc(d.classLabel) + "</span><button class='fu-btn' id='fuRef' title='Check again'>Refresh</button></div>" +
      "<p class='fu-note'>Please use the school's official phone to contact the parent.</p>" + statsHtml(c) + "<div id='fuList'></div>";
    var list = $("fuList"); list.innerHTML = listHtml(); wireList(list);
    $("fuRef").addEventListener("click", function () { loadTeacher().catch(function (e) { toast(e.message, false); }); });
  }

  // ---------------- admin ----------------
  var ADMIN_TAB = "overview", ADMIN_CLASS = "Nursery";
  var CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
  function adminShell(inner) {
    var tabs = [["overview", "Overview"], ["class", "Class detail"], ["policy", "Policy & calendar"], ["activity", "Activity & audit"]];
    ROOT.innerHTML = "<div class='fu-title'><h2>Fee Follow-up</h2><span class='fu-badge t-hold'>Administration</span></div><p class='fu-note'>Recommendations only. Nothing here changes fees, payments, attendance or exam eligibility.</p>" +
      "<div class='fu-tabs'>" + tabs.map(function (t) { return "<button class='fu-tab" + (ADMIN_TAB === t[0] ? " on" : "") + "' data-t='" + t[0] + "'>" + t[1] + "</button>"; }).join("") + "</div><div id='fuTab'>" + inner + "</div>";
    ROOT.querySelectorAll(".fu-tab").forEach(function (t) { t.addEventListener("click", function () { ADMIN_TAB = t.getAttribute("data-t"); loadAdmin().catch(function (e) { toast(e.message, false); }); }); });
  }
  function cardsHtml(items) { return "<div class='fu-stats'>" + items.map(function (s) { return "<div class='fu-stat" + (s[2] ? " " + s[2] : "") + "'><b>" + s[0] + "</b><span>" + esc(s[1]) + "</span></div>"; }).join("") + "</div>"; }
  async function loadAdmin() {
    STATE.admin = true;
    if (ADMIN_TAB === "overview") {
      var o = await P.api("fuAdminOverview", []);   // one call: compact per-student rows for every class, tallied below with bucketOf so it matches Class detail
      STATE.admin = true;
      var t0 = today(), per = {}, due = 0, over = 0;
      o.forEach(function (c) {
        var rows = annotate(c.rows || []); per[c.code] = tally(rows);
        rows.forEach(function (r) { if (r._b.key === "call" && r._b.dueOn === t0) due++; if (r._b.missed && r._b.dueOn < t0) over++; });
      });
      var D = { per: per, dueToday: due, overdue: over, at: new Date().toTimeString().slice(0, 5) };
      var sum = function (k) { return CLASSES.reduce(function (a, c) { return a + ((per[c] || {})[k] || 0); }, 0); };
      // Every active student is in exactly ONE of these six groups, so they add up to Total students (here and in every class row).
      var GROUPS = [["call", "Need a call", sum("call") ? "hot" : ""], ["wait", "Follow-up scheduled", ""], ["done", "Payment requirement met", "ok"], ["hold", "On hold / no action", ""], ["referred", "Sent to administration", ""], ["verify", "Awaiting verification", sum("verify") ? "warn" : ""]];
      adminShell(cardsHtml([[sum("all"), "Total students", "tot"]].concat(GROUPS.map(function (g) { return [sum(g[0]), g[1], g[2]]; }))) +
        cardsHtml([[D.dueToday, "Follow-ups due today"], [D.overdue, "Overdue promised payments", D.overdue ? "hot" : ""]]) +
        "<div class='fu-bar'><button class='fu-btn' id='fuDue'>Refresh</button><span class='fu-muted'>Updated " + D.at + " · the six groups add up to Total students</span></div>" +
        "<div class='fu-tw'><table class='fu-tbl'><thead><tr><th>Class</th><th>In-charge</th><th class='n'>Students</th>" + GROUPS.map(function (g) { return "<th class='n'>" + esc(g[1]) + "</th>"; }).join("") + "</tr></thead><tbody>" +
        o.map(function (c) {
          var t = per[c.code];
          return "<tr class='fu-trow' data-open='" + esc(c.code) + "' tabindex='0'><td><b>" + esc(c.label) + "</b></td><td>" + (c.incharge ? esc(c.incharge) : "<span class='bad'>No in-charge assigned</span>") + "</td><td class='n'><b>" + t.all + "</b></td>" +
            GROUPS.map(function (g) { return "<td class='n" + (g[0] === "call" && t.call ? " hot" : "") + "'>" + (t[g[0]] || "–") + "</td>"; }).join("") + "</tr>"; }).join("") +
        "</tbody><tfoot><tr><td colspan='2'>School total</td><td class='n'>" + sum("all") + "</td>" + GROUPS.map(function (g) { return "<td class='n'>" + sum(g[0]) + "</td>"; }).join("") + "</tr></tfoot></table></div>");
      $("fuTab").addEventListener("click", function (e) {
        var b = e.target.closest && e.target.closest("[data-open]"); if (b) { ADMIN_CLASS = b.getAttribute("data-open"); ADMIN_TAB = "class"; STATE.filter = "call"; loadAdmin().catch(function (er) { toast(er.message, false); }); }
        if (e.target.id === "fuDue") { loadAdmin().catch(function (er) { toast(er.message, false); }); }
      });
    } else if (ADMIN_TAB === "class") { await loadAdminClass(); }
    else if (ADMIN_TAB === "policy") { await loadPolicy(); }
    else { await loadActivity(); }
  }
  async function loadAdminClass() {
    var d = await P.api("fuAdminClass", [ADMIN_CLASS]);
    STATE.admin = true; STATE.rows = annotate(d.students); STATE.incharge = d.incharge || ""; STATE.classLabel = d.classLabel; ADMIN_TAB = "class";
    var sel = CLASSES.map(function (c) { return "<option value='" + c + "'" + (c === ADMIN_CLASS ? " selected" : "") + ">" + (/^\d/.test(c) ? "Class " + c : c) + "</option>"; }).join("");
    var c = tally(STATE.rows);
    adminShell("<div class='fu-bar'><select id='fuCls'>" + sel + "</select><span class='fu-muted'>In-charge: <b>" + (d.incharge ? esc(d.incharge) : "not assigned") + "</b></span></div>" +
      cardsHtml([[c.all, "Students"], [c.call, "Need a call", "hot"], [c.done, "Payment completed", "ok"], [c.verify, "Check payment", c.verify ? "warn" : ""]]) + "<div id='fuList'></div>");
    $("fuCls").addEventListener("change", function (e) { ADMIN_CLASS = e.target.value; STATE.filter = "call"; loadAdminClass().catch(function (er) { toast(er.message, false); }); });
    var list = $("fuList"); list.innerHTML = listHtml(); wireList(list);
  }

  // ---- admin student detail ----
  var ACTIVITY_CACHE = null;
  function kv(k, v) { return "<div class='fu-kv'><span>" + esc(k) + "</span><b>" + v + "</b></div>"; }
  async function openDetail(uuid) {
    var r = rowOf(uuid); if (!r) return; STATE.detail = uuid;
    var a = r.admin || {}, b = r._b;
    var req = r.requirement === "MET" ? "Met" : r.requirement === "NOT_MET" ? "Not met" : r.requirement === "VERIFY" ? "Needs checking" : "On hold";
    var body = "<div class='fu-dsec'><div class='fu-name big'>" + esc(r.name) + "</div><div class='fu-sub'>ID " + esc(r.studentId) + " | " + esc(r.classLabel) + "</div>" + kv("In-charge teacher", STATE.incharge ? esc(STATE.incharge) : "Not assigned") + "</div>" +
      "<div class='fu-dsec'><h4>Current status</h4><div>" + badge(b) + "</div><p class='fu-reason'>" + esc(b.line) + "</p>" +
      kv("Payment requirement", esc(req)) + kv("Next action", esc(b.next)) + (b.dueOn ? kv("Next follow-up date", esc(fmtD(b.dueOn))) : "") +
      (r.requirement === "VERIFY" ? kv("Verification", "Required") : "") + (a.hold ? kv("On hold until", esc(fmtD(a.hold.until)) + " — " + esc(a.hold.reason)) : r.holdUntil ? kv("Review after", esc(fmtD(r.holdUntil))) : "") +
      kv("Sent to administration", r.referred ? "Yes" : "No") + (a.override ? kv("Override", esc(OVR_LABEL[a.override.action] || a.override.action) + " — " + esc(a.override.reason)) : "") +
      (a.restriction ? kv("Restriction", esc(a.restriction.status)) : "") + "</div>" +
      "<div class='fu-dsec'><h4>Payment summary</h4>" + kv("Monthly minimum", money(a.minimum)) + kv("Paid in review period", money(a.paidInWindow)) + kv("Total outstanding", money(a.outstanding)) + kv("Last payment", r.lastPaymentDate ? esc(fmtD(r.lastPaymentDate)) : "None") +
      "<details><summary>Detailed calculation</summary>" + kv("Priority fees pending", money(a.priorityBalance)) + kv("Deferrable fees pending", money(a.deferrableBalance)) +
      Object.keys(a.byCode || {}).map(function (k) { return kv(k, money(a.byCode[k])); }).join("") + (a.reasonCode ? kv("Rule applied", esc(a.reasonCode)) : "") + "</details></div>" +
      "<div class='fu-dsec'><h4>Administration actions</h4><div class='fu-act wrap'>" + adminBtns(r) + "</div><p class='fu-muted'>Restrictions need administrator approval. Nothing is applied automatically.</p></div>" +
      "<div class='fu-dsec'><h4>Follow-up history</h4><div id='fuHist'><p class='fu-muted'>Loading…</p></div></div>";
    var s = sheet("Student details", body);
    s.querySelector(".fu-sb").addEventListener("click", function (e) { var bt = e.target.closest && e.target.closest("[data-a]"); if (bt) rowAction(bt.getAttribute("data-a"), bt); });
    try {
      var h = await P.api("fuContactHistory", [uuid]);
      var items = h.map(contactItem);
      try {
        if (!ACTIVITY_CACHE || Date.now() - ACTIVITY_CACHE.at > 60000) { ACTIVITY_CACHE = await P.api("fuAdminActivity", []); ACTIVITY_CACHE.at = Date.now(); }
        var rid = a.restriction && String(a.restriction.id);
        ACTIVITY_CACHE.audit.forEach(function (x) {
          if (!ADMIN_ACT[x.action] || x.action === "LOG_CONTACT" || x.action === "REFER_TO_ADMIN") return;
          var nv = x.new_value || {};
          if (nv.student !== uuid && !(rid && /^RESTRICTION_/.test(x.action) && String(x.entity_id) === rid)) return;
          items.push({ sort: String(x.ts), date: String(x.ts).slice(0, 10), who: x.user_name, title: "Administration: " + ADMIN_ACT[x.action], text: [nv.reason, nv.why, nv.until ? "until " + fmtD(nv.until) : ""].filter(Boolean).join(" · "), admin: true });
        });
      } catch (e2) { /* admin actions are a bonus; contacts still show */ }
      var host = $("fuHist"); if (host && STATE.detail === uuid) host.innerHTML = timeline(items);
    } catch (e) { var hh = $("fuHist"); if (hh) hh.innerHTML = "<p class='fu-muted'>" + esc(e.message || e) + "</p>"; }
  }
  function adminBtns(r) {
    var u = esc(r.studentUuid), a = r.admin || {};
    return (a.hold ? "<button class='fu-btn' data-a='clrhold' data-u='" + u + "'>Clear hold</button>" : "<button class='fu-btn' data-a='hold' data-u='" + u + "'>Hold</button>") +
      (a.override ? "<button class='fu-btn' data-a='clrov' data-u='" + u + "'>Clear override</button>" : "<button class='fu-btn' data-a='ov' data-u='" + u + "'>Override</button>") +
      (a.restriction && a.restriction.status === "proposed" ? "<button class='fu-btn' data-a='decide' data-u='" + u + "' data-id='" + a.restriction.id + "'>Decide restriction</button>" :
        a.restriction && a.restriction.status === "authorised" ? "<button class='fu-btn' data-a='lift' data-u='" + u + "' data-id='" + a.restriction.id + "'>Lift restriction</button>" : "<button class='fu-btn' data-a='restrict' data-u='" + u + "'>Propose restriction</button>");
  }

  async function loadActivity() {
    var a = await P.api("fuAdminActivity", []);
    adminShell("<h3>Teacher follow-ups</h3>" + (a.contacts.length ? "<ol class='fu-tl'>" + a.contacts.map(function (c) {
      var extra = c.promised_on ? (c.outcome === "PROMISED" ? "Payment promised for " : "Follow-up on ") + fmtD(c.promised_on) : "";
      return "<li><div class='tl-d'>" + esc(fmtD(c.contacted_on || String(c.created_at).slice(0, 10))) + " · " + esc(c.classLabel) + "</div><div class='tl-t'><b>" + esc(OUT[c.outcome] || c.outcome) + "</b> <span class='fu-muted'>· " + esc(c.created_by) + "</span></div>" + (extra || c.referred ? "<div class='tl-x'>" + esc([extra, c.referred ? "Sent to administration" : ""].filter(Boolean).join(" · ")) + "</div>" : "") + "</li>"; }).join("") + "</ol>" : "<p class='fu-muted'>None yet.</p>") +
      "<h3>Administration actions</h3>" + (a.audit.length ? "<ol class='fu-tl'>" + a.audit.map(function (x) {
        return "<li class='adm'><div class='tl-d'>" + esc(String(x.ts).slice(0, 16).replace("T", " ")) + "</div><div class='tl-t'><b>" + esc(ADMIN_ACT[x.action] || x.action) + "</b> <span class='fu-muted'>· " + esc(x.user_name) + "</span></div><details><summary>Details</summary><div class='tl-x'>" + esc(JSON.stringify(x.new_value || {})) + "</div></details></li>"; }).join("") + "</ol>" : "<p class='fu-muted'>None yet.</p>") +
      "<p class='fu-muted'>Shows the most recent 200 entries across the school.</p>");
  }

  // ---------------- policy: friendly groups, same ids + same saved payload ----------------
  var FEE_NAMES = { STUDY_MAT: "Study material", MISC: "Miscellaneous", TUITION: "Tuition", OLD_DUE: "Previous year dues", TRANSPORT: "Transport" };
  function monthSel(id, val) { return "<select id='" + id + "'>" + MON.map(function (m, i) { return "<option value='" + (i + 1) + "'" + (+val === i + 1 ? " selected" : "") + ">" + m + "</option>"; }).join("") + "</select>"; }
  async function loadPolicy() {
    var p = await P.api("fuGetPolicy", []);
    var num = function (id, label, val, hint) { return "<div class='f'><label for='" + id + "'>" + esc(label) + "</label><input id='" + id + "' type='number' value='" + esc(val) + "'>" + (hint ? "<small>" + esc(hint) + "</small>" : "") + "</div>"; };
    var codes = []; ["STUDY_MAT", "MISC", "TUITION", "OLD_DUE", "TRANSPORT"].concat(p.priorityFeeTypes, p.deferrableFeeTypes).forEach(function (c) { if (codes.indexOf(c) < 0) codes.push(c); });
    var feeRow = function (c) { var v = p.priorityFeeTypes.indexOf(c) >= 0 ? "P" : p.deferrableFeeTypes.indexOf(c) >= 0 ? "D" : "N"; return "<div class='f fee'><label for='fee_" + esc(c) + "'>" + esc(FEE_NAMES[c] || c) + "</label><select id='fee_" + esc(c) + "' data-code='" + esc(c) + "'><option value='P'" + (v === "P" ? " selected" : "") + ">Priority – collect first</option><option value='D'" + (v === "D" ? " selected" : "") + ">Can wait</option><option value='N'" + (v === "N" ? " selected" : "") + ">Neither</option></select></div>"; };
    adminShell("<div class='fu-pgrp'><h3>Monthly minimum payment</h3><div class='fu-pol'>" + p.bands.map(function (b, i) { return num("pb" + i, b.name.replace(/ to /, "–").replace(/-/g, "–"), b.amount, "₹ per month"); }).join("") + "</div></div>" +
      "<div class='fu-pgrp'><h3>Follow-up rules</h3><div class='fu-pol'>" + num("pRev", "Review period", p.reviewDays, "days (7–90)") +
      "<div class='f'><label for='pHold'>Pause follow-up after a big payment</label><select id='pHold'><option value='1'" + (p.holdMonths === 1 ? " selected" : "") + ">1 month</option><option value='2'" + (p.holdMonths === 2 ? " selected" : "") + ">2 months</option></select></div>" +
      num("pSub", "Big payment means at least", p.substantialMultiple, "× the monthly minimum") + num("pLow", "Extra-attention month rule", p.lowBalanceMultiple, "Pause only if remaining dues are at most this × the minimum") + num("pRe", "Minimum gap between contacts", p.recontactDays, "days") + "</div></div>" +
      "<div class='fu-pgrp'><h3>Fee priorities</h3><div class='fu-pol'>" + codes.map(feeRow).join("") + "</div><div class='fu-pol'><div class='f'><label for='pNew'>Another fee code (optional)</label><input id='pNew' type='text' maxlength='30' placeholder='e.g. UNIFORM'></div><div class='f'><label for='pNewT'>Treat it as</label><select id='pNewT'><option value='P'>Priority – collect first</option><option value='D'>Can wait</option></select></div></div></div>" +
      "<div class='fu-pgrp'><h3>Academic year calendar</h3><div class='fu-pol'><div class='f'><label for='pPush'>Extra-attention month</label>" + monthSel("pPush", p.calendar.pushMonth) + "</div><div class='f'><label for='pTgt'>Target collection month</label>" + monthSel("pTgt", p.calendar.targetMonth) + "</div><div class='f'><label for='pEnd'>School year ends</label>" + monthSel("pEnd", p.calendar.yearEndMonth) + "</div></div></div>" +
      "<p><button class='fu-btn primary' id='pSave'>Save policy</button></p>");
    $("pSave").addEventListener("click", async function () {
      var v = function (id) { return $(id).value; }, pri = [], def = [];
      ROOT.querySelectorAll("select[data-code]").forEach(function (s) { if (s.value === "P") pri.push(s.getAttribute("data-code")); else if (s.value === "D") def.push(s.getAttribute("data-code")); });
      var extra = v("pNew").trim().toUpperCase(); if (extra && pri.concat(def).indexOf(extra) < 0) (v("pNewT") === "P" ? pri : def).push(extra);
      var np = { bands: p.bands.map(function (b, i) { return Object.assign({}, b, { amount: Number(v("pb" + i)) }); }), reviewDays: Number(v("pRev")), holdMonths: Number(v("pHold")), substantialMultiple: Number(v("pSub")), lowBalanceMultiple: Number(v("pLow")), recontactDays: Number(v("pRe")), priorityFeeTypes: pri, deferrableFeeTypes: def, calendar: { pushMonth: Number(v("pPush")), targetMonth: Number(v("pTgt")), yearEndMonth: Number(v("pEnd")) } };
      try { await P.api("fuSavePolicy", [np]); toast("Policy saved."); } catch (e) { toast(e.message, false); }
    });
  }

  async function boot() {
    P.bootPage("followup"); ROOT = $("fuRoot");
    try {
      ME = await P.api("fuWhoAmI", []);
      if (ME.isAdmin) { await loadAdmin(); }
      else if (ME.classCode) { await loadTeacher(); }
      else ROOT.innerHTML = "<div class='fu-empty'>You are not assigned as a class in-charge. Please contact administration.</div>";
    } catch (e) { ROOT.innerHTML = "<div class='fu-empty'>" + esc(e.message || e) + "</div>"; }
    // Reminders are evaluated whenever the page loads; also re-check when the teacher returns to a tab left open for a while.
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && ME && !ME.isAdmin && ME.classCode && Date.now() - STATE.loadedAt > 10 * 60000) loadTeacher().catch(function () {});
    });
  }
  window.__fuBucketOf = bucketOf;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
