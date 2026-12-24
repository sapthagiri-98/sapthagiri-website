/* =====================================================================
   class-followup.js — "Fee Follow-up" page (simplified).
   TEACHER mode: the signed-in class in-charge's own class; the server decides the class and returns
   rows with NO amounts. ADMIN mode (Management): all classes, student detail, configuration.
   The page never computes fees. Payment status always comes from followup-api (re-evaluated on every
   load from the real ledger). The server also decides the state of every student (row.workflow:
   Need a call / On hold / Payment requirement met / Action pending by administration); this page only displays it.
   Parent phone numbers are never rendered.
   ===================================================================== */
(function () {
  "use strict";
  var P = window.Portal; if (!P) return;
  var FP = window.FollowupPresentation; if (!FP) { console.error("followup-presentation.js is missing"); return; }
  var esc = P.esc;
  function $(id) { return document.getElementById(id); }
  var ROOT = null, ME = null;
  var STATE = { rows: [], filter: "call", q: "", admin: false, incharge: "", classLabel: "", loadedAt: 0, detail: null };
  var money = function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); };
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MAX_TEACHER_DAYS = 14;   // teachers can promise / postpone at most 2 weeks from the call date; administration has no limit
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
  var OUT = { REACHED: "Spoke to parent", PROMISED: "Payment commitment", NO_ANSWER: "No answer", REFUSED: "Parent refused", REFERRED: "Referred to administration", WRONG_NUMBER: "Wrong number", OTHER: "Other", ADMIN_AMOUNT: "Administration: amount to be paid", ADMIN_HOLD: "Administration: on hold" };
  var ADMIN_ACT = { REMINDER_SENT: "WhatsApp reminder sent", ADMIN_DECIDE_AMOUNT: "Decision: amount to be paid", ADMIN_DECIDE_HOLD: "Decision: on hold", SET_HOLD: "Hold set", CLEAR_HOLD: "Hold cleared", SET_OVERRIDE: "Override set", CLEAR_OVERRIDE: "Override cleared", PROPOSE_RESTRICTION: "Restriction proposed", RESTRICTION_AUTHORISED: "Restriction authorised", RESTRICTION_REJECTED: "Restriction rejected", RESTRICTION_LIFTED: "Restriction lifted", SAVE_POLICY: "Policy saved", ASSIGN_INCHARGE: "In-charge assigned", REMOVE_INCHARGE: "In-charge removed", LOG_CONTACT: "Follow-up logged", REFER_TO_ADMIN: "Sent to administration" };
  var OVR_LABEL = { NONE: "No action needed", FOLLOW_UP: "Call parent", PRIORITY_FOLLOW_UP: "Call parent (priority)", REVIEW_LATER: "Wait and review later", REFER_ADMIN: "Send to administration" };

  // ---------------- presentation (the server decides the state; see followup-presentation.js) ----------------
  function keyOf(r) { return r._p.group; }
  function annotate(rows, remarks) { var t = today(); rows.forEach(function (r) { r._p = FP.present(r, t, remarks && remarks[r.studentUuid]); }); return rows; }
  function tally(rows) { return FP.tally(rows); }

  // ---------------- timeline (used for teacher history and admin student detail) ----------------
  function contactItem(x) {
    var bits = [];
    if (x.admin_decision) {
      if (x.outcome === "ADMIN_AMOUNT") { bits.push("Amount to be paid: " + money(x.committed_amount)); if (x.promised_on) bits.push("Follow-up on " + fmtD(x.promised_on)); }
      else { if (x.response) bits.push(FP.HOLD_LABEL[x.response] || x.response); if (x.promised_on) bits.push("Review on " + fmtD(x.promised_on)); }
    } else {
      if (x.promised_on) bits.push(x.outcome === "PROMISED" ? "Payment date: " + fmtD(x.promised_on) : "Follow-up on " + fmtD(x.promised_on));
      if (x.committed_amount != null && x.outcome === "PROMISED") bits.push("Committed amount: " + money(x.committed_amount));
      if (x.response) bits.push(FP.REFER_LABEL[x.response] || FP.COMMIT_LABEL[x.response] || x.response);
    }
    if (x.remark) bits.push(x.remark);
    if (x.referred && x.outcome !== "REFERRED") bits.push("Sent to administration");
    return { sort: String(x.created_at || x.contacted_on), date: x.contacted_on, who: x.created_by, title: OUT[x.outcome] || x.outcome, text: bits.join(" · "), admin: !!x.admin_decision };
  }
  function timeline(items) {
    if (!items.length) return "<p class='fu-muted'>No follow-ups have been logged yet.</p>";
    items.sort(function (a, b) { return a.sort < b.sort ? 1 : -1; });
    return "<ol class='fu-tl'>" + items.map(function (i) {
      return "<li class='" + (i.admin ? "adm" : "") + "'><div class='tl-d'>" + esc(fmtD(i.date)) + "</div><div class='tl-t'><b>" + esc(i.title) + "</b>" + (i.who ? " <span class='fu-muted'>· " + esc(i.who) + "</span>" : "") + "</div>" + (i.text ? "<div class='tl-x'>" + esc(i.text) + "</div>" : "") + "</li>";
    }).join("") + "</ol>";
  }

  // ---------------- student cards ----------------
  function badge(p) { return "<span class='fu-badge t-" + p.tone + "'>" + esc(p.state) + "</span>" + (p.overdue ? " <span class='fu-od'>OVERDUE</span>" : p.dueToday ? " <span class='fu-od due'>DUE TODAY</span>" : ""); }
  function nextLine(p) { return p.group === "met" || p.nextDate === "—" || p.nextDate === "None" ? "" : "<div class='fu-next'>" + esc(p.nextLabel) + ": <b>" + esc(p.nextDate) + "</b></div>"; }
  function teacherCard(r) {
    var p = r._p, u = esc(r.studentUuid);
    return "<div class='fu-card g-" + p.group + "'><div class='fu-main'><div class='fu-name'>" + esc(r.name) + "</div><div class='fu-sub'>ID " + esc(r.studentId) + " | " + esc(r.classLabel) + "</div>" +
      "<div>" + badge(p) + "</div><p class='fu-reason'>" + esc(p.why) + "</p>" + (p.extra ? "<p class='fu-extra'>" + esc(p.extra) + "</p>" : "") + nextLine(p) +
      (r.restrictionNote ? "<div class='fu-restrict'>" + esc(r.restrictionNote) + "</div>" : "") + "</div>" +
      "<div class='fu-act'>" + (p.verifyPending || p.group === "admin" || p.group === "met" ? "" : "<button class='fu-btn primary' data-a='log' data-u='" + u + "'>Log Follow-up</button>") + "<button class='fu-btn' data-a='hist' data-u='" + u + "'>History</button></div></div>";
  }
  function adminRow(r) {
    var p = r._p, why = p.group === "admin" && p.referral ? "Reason: " + p.referral.reason : p.why;
    return "<button class='fu-row g-" + p.group + "' data-a='open' data-u='" + esc(r.studentUuid) + "'><span class='fu-rl'><span class='fu-name'>" + esc(r.name) + "</span><span class='fu-sub'>ID " + esc(r.studentId) + (STATE.showClass ? " | " + esc(r.classLabel) : "") + "</span><span class='fu-why'>" + esc(why) + "</span></span><span class='fu-rb'>" + badge(p) + "</span></button>";
  }

  // ---------------- filters: three categories, the administration queue on its own, and All ----------------
  function matches(r) {
    var q = STATE.q.trim().toLowerCase();
    return !q || (r.name + " " + r.studentId).toLowerCase().indexOf(q) >= 0;
  }
  function tilesHtml(c) {
    var T = [["call", "Need a call", c.call], ["hold", "On hold", c.hold], ["met", "Payment requirement met", c.met]];
    if (c.review) T.push(["review", "Needs review", c.review]);
    return "<div class='fu-tiles'>" + T.map(function (x) {
      return "<button class='fu-tile g-" + x[0] + (STATE.filter === x[0] ? " on" : "") + "' data-f='" + x[0] + "'><b>" + x[2] + "</b><span>" + esc(x[1]) + "</span>" +
        (x[0] === "call" && c.overdue ? "<i class='fu-od'>" + c.overdue + " OVERDUE</i>" : "") + "</button>"; }).join("") + "</div>" +
      "<div class='fu-allrow'><button class='fu-link" + (STATE.filter === "admin" ? " on" : "") + "' data-f='admin'>" + (STATE.admin ? "Action pending by administration" : "Sent to administration") + " (" + c.admin + ")</button>" +
      "<button class='fu-link" + (STATE.filter === "all" ? " on" : "") + "' data-f='all'>All students (" + c.all + ")</button></div>";
  }
  var EMPTY = { call: "No calls needed right now.", hold: "Nobody is on hold.", met: "No student has met the requirement yet.", admin: "Nothing is waiting for administration.", review: "Nothing to review.", all: "No students found." };
  function listHtml() {
    var c = tally(STATE.rows.filter(matches));
    var rows = STATE.rows.filter(function (r) { return matches(r) && (STATE.filter === "all" || keyOf(r) === STATE.filter); });
    if (STATE.filter === "call") rows = rows.filter(function (r) { return r._p.overdue; }).concat(rows.filter(function (r) { return !r._p.overdue; }));   // overdue first
    return tilesHtml(c) + "<div class='fu-bar'><input type='text' id='fuQ' placeholder='Search name or ID' value='" + esc(STATE.q) + "'></div>" +
      (STATE.filter === "admin" && STATE.admin ? "<p class='fu-muted'>These cases are waiting for an administration decision. Open a student to decide.</p>" : "") +
      (rows.length ? "<div class='fu-list'>" + rows.map(STATE.admin ? adminRow : teacherCard).join("") + "</div>" : "<div class='fu-empty'>" + esc(EMPTY[STATE.filter] || EMPTY.all) + "</div>");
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
    var decide = async function (payload, msg) { await P.api("fuAdminDecide", [payload]); ACTIVITY_CACHE = null; toast(msg); await reload(); };
    var quick = function (list) { return "<div class='fu-quick'>" + list.map(function (q) { return "<button type='button' class='fu-btn' data-add='" + q[0] + "'>" + q[1] + "</button>"; }).join("") + "</div>"; };
    var wireQuick = function (d) { d.addEventListener("click", function (e) { var ad = e.target.closest && e.target.closest("[data-add]"); if (ad) d.querySelector("#d3").value = addDays(today(), +ad.getAttribute("data-add")); }); };
    if (act === "dAmt") { var da = dialog("Specify amount to be paid — " + r.name,
      "<label>Amount the parent must pay (₹) *</label><input type='number' id='d1' min='1' step='1' inputmode='numeric'>" +
      "<label>Follow-up date (optional)</label><input type='date' id='d3' min='" + addDays(today(), 1) + "'>" + quick([[7, "1 week"], [14, "2 weeks"], [30, "1 month"]]) +
      "<p class='fu-muted'>With a date: no call until that date, then the teacher calls. Without a date: the teacher is asked to call straight away.</p>" +
      "<label>Note for the teacher (optional)</label><textarea id='d2' rows='2' maxlength='450'></textarea>", "Save decision",
      function (d) { var amt = Number(d.querySelector("#d1").value); if (!amt || amt <= 0) throw new Error("Enter the amount the parent must pay."); var on = d.querySelector("#d3").value; if (on && on <= today()) throw new Error("Choose a follow-up date after today.");
        return decide({ studentUuid: uuid, decision: "REQUIRE_AMOUNT", amount: amt, reviewOn: on, note: d.querySelector("#d2").value }, on ? "Saved. The case waits until " + fmtD(on) + ", then returns to Need a call." : "Saved. The teacher will see it under Need a call."); }); wireQuick(da); return; }
    if (act === "dHold") { var dh = dialog("Put on hold — " + r.name,
      "<label>Why is it on hold? *</label><div class='fu-opts'>" + ["RECENT_PAYMENT", "MEET_PRINCIPAL", "HARDSHIP", "CONCESSION", "OTHER"].map(function (k) { return "<label class='fu-opt'><input type='radio' name='hr' value='" + k + "'><span>" + esc(FP.HOLD_LABEL[k]) + "</span></label>"; }).join("") + "</div>" +
      "<label>Review date *</label><input type='date' id='d3' min='" + addDays(today(), 1) + "'>" + quick([[7, "1 week"], [30, "1 month"], [60, "2 months"], [90, "3 months"]]) +
      "<p class='fu-muted'>The teacher is told there is no need to call. The case returns to Need a call on the review date, unless the fee record already shows the requirement met.</p>" +
      "<label>Note (optional)</label><textarea id='d2' rows='2' maxlength='450'></textarea>", "Save decision",
      function (d) { var rr = d.querySelector("input[name=hr]:checked"); if (!rr) throw new Error("Choose why the case is on hold."); var on = d.querySelector("#d3").value; if (!on || on <= today()) throw new Error("Choose a review date after today.");
        return decide({ studentUuid: uuid, decision: "HOLD", reason: rr.value, reviewOn: on, note: d.querySelector("#d2").value }, "Case put on hold until " + fmtD(on) + "."); }); wireQuick(dh); return; }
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
    var h = await P.api("fuContactHistory", [r.studentUuid]), p = r._p;
    sheet("Follow-up history — " + r.name, "<div class='fu-dsec'>" + badge(p) + "<p class='fu-reason'>" + esc(p.why) + "</p>" + (p.extra ? "<p class='fu-extra'>" + esc(p.extra) + "</p>" : "") +
      kv("Last contacted", esc(p.lastContact)) + kv(p.nextLabel, esc(p.nextDate)) + kv("Sent to administration", p.sentToAdmin ? "Yes" : "No") + "</div>" + timeline(h.map(contactItem)));
  }

  // ---- logging a follow-up: three outcomes only, each saved with an existing outcome code (NO_ANSWER, PROMISED, REFERRED).
  // A parent's word is never treated as payment: the student moves to "Payment requirement met" only when the fee record shows it.
  var NOTE_KEYS = ["PAY_FULL", "PAY_INSTALMENTS", "MORE_TIME", "OTHER"], REASON_KEYS = ["REFUSED_TO_PAY", "WILL_SEE_PRINCIPAL", "CLAIMS_PAID", "STOP_CALLING", "DISPUTES_AMOUNT", "OTHER"];
  function logDlg(r, reload) {
    var t = today(), tomorrow = addDays(t, 1), maxD = STATE.admin ? "" : addDays(t, MAX_TEACHER_DAYS);
    var radios = function (name, keys, labels) { return "<div class='fu-opts'>" + keys.map(function (k) { return "<label class='fu-opt'><input type='radio' name='" + name + "' value='" + k + "'><span>" + esc(labels[k]) + "</span></label>"; }).join("") + "</div>"; };
    var d = dialog("Log follow-up — " + r.name,
      "<p class='fu-muted'>Please use the school's official phone to contact the parent. What happened?</p>" +
      "<div class='fu-opts' id='lgOut'>" +
      "<label class='fu-opt'><input type='radio' name='oc' value='NO_ANSWER'><span>No answer</span></label>" +
      "<label class='fu-opt'><input type='radio' name='oc' value='PROMISED'><span>Payment commitment</span></label>" +
      "<label class='fu-opt'><input type='radio' name='oc' value='REFERRED'><span>Refer to administration</span></label></div>" +
      "<div id='lgNa' hidden><p class='fu-muted'>The student stays in Need a call. You will be reminded to call again in " + RETRY_DAYS + " days.</p></div>" +
      "<div id='lgPr' hidden><label class='fu-q'>Payment date *</label><input type='date' id='lgD' min='" + tomorrow + "'" + (maxD ? " max='" + maxD + "'" : "") + " value=''>" + (maxD ? "<p class='fu-muted'>You can set a date up to 2 weeks from today (until " + fmtD(maxD) + "). For longer, send the case to administration.</p>" : "") +
      "<div class='fu-quick'><button type='button' class='fu-btn' data-add='3'>3 days</button><button type='button' class='fu-btn' data-add='7'>1 week</button><button type='button' class='fu-btn' data-add='10'>10 days</button><button type='button' class='fu-btn' data-add='14'>2 weeks</button></div>" +
      "<label class='fu-q'>Committed amount, if the parent said (optional)</label><input type='number' id='lgAmt' min='1' step='1' inputmode='numeric' placeholder='₹'>" +
      "<label class='fu-q'>What did the parent say? (optional)</label>" + radios("cn", NOTE_KEYS, FP.COMMIT_LABEL) + "</div>" +
      "<div id='lgRf' hidden><label class='fu-q'>Why are you referring this case? *</label>" + radios("rr", REASON_KEYS, FP.REFER_LABEL) + "</div>" +
      "<label class='fu-q' id='lgNL'>Remarks (optional)</label><textarea id='lgN' rows='2' maxlength='450' placeholder='Anything else the administrator or the next caller should know'></textarea>", "Save",
      async function (dd) {
        var oc = dd.querySelector("input[name=oc]:checked"); if (!oc) throw new Error("Please choose what happened.");
        var p = { studentUuid: r.studentUuid, outcome: oc.value, remark: dd.querySelector("#lgN").value.trim() };
        if (oc.value === "PROMISED") {
          p.promisedOn = dd.querySelector("#lgD").value; if (!p.promisedOn || p.promisedOn < tomorrow) throw new Error("Please choose a payment date after today.");
          if (maxD && p.promisedOn > maxD) throw new Error("Teachers can set a date up to 2 weeks from today (" + fmtD(maxD) + "). For longer, send the case to administration.");
          var amt = dd.querySelector("#lgAmt").value; if (amt !== "") { if (!(Number(amt) > 0)) throw new Error("The committed amount must be more than zero."); p.committedAmount = Number(amt); }
          var cn = dd.querySelector("input[name=cn]:checked"); if (cn) p.response = cn.value;
        }
        if (oc.value === "REFERRED") { var rr = dd.querySelector("input[name=rr]:checked"); if (!rr) throw new Error("Please choose the reason for referring this case."); p.response = rr.value;
          if (p.remark.replace(/\s+/g, " ").length < 5) throw new Error("Please type the problem in your own words. Administration needs it to act on this case."); }
        await P.api("fuLogContact", [p]); toast("Saved."); await reload();
      });
    var sync = function () {
      var c = d.querySelector("input[name=oc]:checked"), v = c ? c.value : "";
      d.querySelector("#lgNa").hidden = v !== "NO_ANSWER"; d.querySelector("#lgPr").hidden = v !== "PROMISED"; d.querySelector("#lgRf").hidden = v !== "REFERRED";
      var ref = v === "REFERRED"; d.querySelector("#lgNL").textContent = ref ? "Explain the problem in your own words *" : "Remarks (optional)";
      d.querySelector("#lgN").placeholder = ref ? "Type what the problem is, e.g. parent lost job, disputes the amount, wants to meet the principal" : "Anything else the administrator or the next caller should know"; d.querySelector("#lgN").required = ref;
    };
    d.addEventListener("click", function (e) { var ad = e.target.closest && e.target.closest("[data-add]"); if (ad) d.querySelector("#lgD").value = addDays(t, +ad.getAttribute("data-add")); });
    d.addEventListener("change", sync); sync();
  }

  // ---------------- teacher page ----------------
  async function loadTeacher() {
    var d = await P.api("fuMyClass", []);
    STATE.admin = false; STATE.rows = annotate(d.students); STATE.loadedAt = Date.now();
    var c = tally(STATE.rows);
    ROOT.innerHTML = "<div class='fu-title'><h2>My Class – Fee Follow-up</h2><span class='fu-badge t-hold'>" + esc(d.classLabel) + "</span><button class='fu-btn' id='fuRef' title='Check again'>Refresh</button></div>" +
      "<p class='fu-note'>Please use the school's official phone to contact the parent.</p><div id='fuList'></div>";
    var list = $("fuList"); list.innerHTML = listHtml(); wireList(list);
    $("fuRef").addEventListener("click", function () { loadTeacher().catch(function (e) { toast(e.message, false); }); });
  }

  // ---------------- admin ----------------
  var ADMIN_TAB = "overview", ADMIN_CLASS = "Nursery";
  var CLASSES = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
  function adminShell(inner) {
    var tabs = [["overview", "Overview"], ["class", "Class detail"], ["reminders", "Payment reminders"], ["policy", "Policy & calendar"], ["activity", "Activity & audit"]];
    ROOT.innerHTML = "<div class='fu-title'><h2>Fee Follow-up</h2><span class='fu-badge t-hold'>Administration</span></div><p class='fu-note'>Recommendations only. Nothing here changes fees, payments, attendance or exam eligibility.</p>" +
      "<div class='fu-tabs'>" + tabs.map(function (t) { return "<button class='fu-tab" + (ADMIN_TAB === t[0] ? " on" : "") + "' data-t='" + t[0] + "'>" + t[1] + "</button>"; }).join("") + "</div><div id='fuTab'>" + inner + "</div>";
    ROOT.querySelectorAll(".fu-tab").forEach(function (t) { t.addEventListener("click", function () { ADMIN_TAB = t.getAttribute("data-t"); loadAdmin().catch(function (e) { toast(e.message, false); }); }); });
  }
  function cardsHtml(items) { return "<div class='fu-stats'>" + items.map(function (s) { return "<div class='fu-stat" + (s[2] ? " " + s[2] : "") + "'><b>" + s[0] + "</b><span>" + esc(s[1]) + "</span></div>"; }).join("") + "</div>"; }
  async function loadAdmin() {
    STATE.admin = true;
    if (ADMIN_TAB === "overview") {
      var o = await P.api("fuAdminOverview", []);   // one call: compact per-student rows for every class (each row carries the server's workflow state)
      var per = {};
      o.forEach(function (c) { per[c.code] = tally(annotate(c.rows || [])); });
      var T = FP.merge(CLASSES.map(function (c) { return per[c] || FP.tally([]); }));
      var ok = T.call + T.hold + T.met + T.admin + T.review === T.all;
      var rowsOrdered = o.slice(); if (STATE.ovSort === "calls") rowsOrdered.sort(function (x, y) { return per[y.code].call - per[x.code].call; });
      var cell = function (code, g, n, label, extra) { return "<td class='n g-" + g + "' data-label='" + esc(label) + "'><button class='fu-num' data-open='" + esc(code) + "' data-g='" + g + "' aria-label='" + n + " students'>" + n + "</button>" + (extra || "") + "</td>"; };
            var callCell = function (code, q, bar) {
        return "<td class='n g-call' data-label='Need a call'><span class='fu-cc'><button class='fu-num hot' data-open='" + esc(code) + "' data-g='call'>" + q.call + "</button><span class='fu-odslot'>" + (q.overdue ? "<em class='fu-od'>" + q.overdue + " overdue</em>" : "") + "</span><span class='fu-bar2'" + (bar ? "" : " style='visibility:hidden'") + ">" + (bar && q.call ? "<i style='width:" + Math.round(q.call / q.all * 100) + "%'></i>" : "") + "</span></span></td>";
      };
      var metCell = function (code, q, bar) {
        return "<td class='n g-met' data-label='Payment requirement met'><span class='fu-cc'><button class='fu-num' data-open='" + esc(code) + "' data-g='met' aria-label='" + q.met + " students'>" + q.met + "</button><span class='fu-bar2 green'" + (bar ? "" : " style='visibility:hidden'") + ">" + (bar && q.met ? "<i style='width:" + Math.round(q.met / q.all * 100) + "%'></i>" : "") + "</span></span></td>";
      };
      adminShell(
        "<div class='fu-sum'>" +
        "<div class='fu-sc tot'><b>" + T.all + "</b><span>Total students</span></div>" +
        "<button class='fu-sc g-call' data-open='ALL' data-g='call'><b>" + T.call + "</b><span>Need a call</span><i>" + (T.overdue ? "<em class='fu-od'>" + T.overdue + " OVERDUE</em> " : "") + (T.dueToday ? T.dueToday + " due today" : "&nbsp;") + "</i></button>" +
        "<button class='fu-sc g-hold' data-open='ALL' data-g='hold'><b>" + T.hold + "</b><span>On hold</span><i>No immediate action</i></button>" +
        "<button class='fu-sc g-met' data-open='ALL' data-g='met'><b>" + T.met + "</b><span>Payment requirement met</span><i>From the fee ledger</i></button>" +
        "<button class='fu-sc g-admin' data-open='ALL' data-g='admin'><b>" + T.admin + "</b><span>Action pending by administration</span><i>Separate queue · needs a decision</i></button></div>" +
        "<div class='fu-bar'><button class='fu-btn' id='fuDue'>Refresh</button><button class='fu-btn' id='fuSort'>" + (STATE.ovSort === "calls" ? "Sorted by most calls" : "Sort by most calls") + "</button><span class='fu-muted'>Updated " + new Date().toTimeString().slice(0, 5) + " · " +
        (ok ? "✓ " + T.call + " + " + T.hold + " + " + T.met + " + " + T.admin + (T.review ? " + " + T.review : "") + " = " + T.all + " students" : "<b class='bad'>Categories do not add up to the total (" + (T.call + T.hold + T.met + T.admin + T.review) + " ≠ " + T.all + ") — please report this.</b>") + "</span></div>" +
        "<div class='fu-tw'><table class='fu-tbl'><thead><tr><th>Class</th><th>In-charge</th><th class='n'>Students</th><th class='n g-call'>Need a call</th><th class='n g-hold'>On hold</th><th class='n g-met'>Payment requirement met</th><th class='n g-admin'>Pending administration</th></tr></thead><tbody>" +
        rowsOrdered.map(function (c) {
          var q = per[c.code];
          return "<tr class='fu-trow'><td data-label='Class'><button class='fu-cname' data-open='" + esc(c.code) + "' data-g='all'>" + esc(c.label) + "</button></td><td data-label='In-charge'>" + (c.incharge ? esc(c.incharge) : "<span class='bad'>No in-charge assigned</span>") + "</td>" +
            "<td class='n' data-label='Students'><b>" + q.all + "</b></td>" + callCell(c.code, q, true) +
            cell(c.code, "hold", q.hold, "On hold") + metCell(c.code, q, true) + cell(c.code, "admin", q.admin, "Pending administration") + "</tr>"; }).join("") +
        "</tbody><tfoot><tr><td colspan='2'>School total</td><td class='n'>" + T.all + "</td>" + callCell("ALL", T, false) +
        cell("ALL", "hold", T.hold, "On hold") + metCell("ALL", T, false) + cell("ALL", "admin", T.admin, "Pending administration") + "</tr></tfoot></table></div>" +
        "<p class='fu-muted'>“Action pending by administration” is a separate queue, not a finished state. Students there are waiting for an administration decision.</p>" +
        (T.review ? "<p class='fu-muted'><b>" + T.review + "</b> student(s) have a state this page does not recognise. They are not counted in the groups above.</p>" : ""));
      $("fuTab").addEventListener("click", function (e) {
        var b = e.target.closest && e.target.closest("[data-open]");
        if (b) { ADMIN_CLASS = b.getAttribute("data-open"); ADMIN_TAB = "class"; STATE.filter = b.getAttribute("data-g") || "call"; STATE.q = ""; loadAdmin().catch(function (er) { toast(er.message, false); }); return; }
        if (e.target.id === "fuSort") { STATE.ovSort = STATE.ovSort === "calls" ? "" : "calls"; loadAdmin().catch(function (er) { toast(er.message, false); }); return; }
        if (e.target.id === "fuDue") { loadAdmin().catch(function (er) { toast(er.message, false); }); }
      });
    } else if (ADMIN_TAB === "class") { await loadAdminClass(); }
    else if (ADMIN_TAB === "reminders") { await loadReminders(); }
    else if (ADMIN_TAB === "policy") { await loadPolicy(); }
    else { await loadActivity(); }
  }
  async function loadAdminClass() {
    var all = ADMIN_CLASS === "ALL", rows = [], inch = {}, d;
    if (all) {   // school-wide list: read every class (4 at a time)
      var i = 0, parts = new Array(CLASSES.length);
      var worker = async function () { while (i < CLASSES.length) { var k = i++, x = await P.api("fuAdminClass", [CLASSES[k]]); parts[k] = x; } };
      await Promise.all([worker(), worker(), worker(), worker()]);
      parts.forEach(function (x) { rows = rows.concat(x.students); inch[x.classLabel] = x.incharge || ""; });
      d = { classLabel: "All classes", incharge: "" };
    } else { d = await P.api("fuAdminClass", [ADMIN_CLASS]); rows = d.students; inch[d.classLabel] = d.incharge || ""; }
    STATE.admin = true; STATE.showClass = all; STATE.inchargeBy = inch; STATE.rows = annotate(rows); STATE.incharge = d.incharge || ""; STATE.classLabel = d.classLabel; ADMIN_TAB = "class";
    var sel = "<option value='ALL'" + (all ? " selected" : "") + ">All classes</option>" + CLASSES.map(function (c) { return "<option value='" + c + "'" + (c === ADMIN_CLASS ? " selected" : "") + ">" + (/^\d/.test(c) ? "Class " + c : c) + "</option>"; }).join("");
    adminShell("<div class='fu-bar'><select id='fuCls'>" + sel + "</select><span class='fu-muted'>" + (all ? "Every class" : "In-charge: <b>" + (d.incharge ? esc(d.incharge) : "not assigned") + "</b>") + "</span></div><div id='fuList'></div>");
    $("fuCls").addEventListener("change", function (e) { ADMIN_CLASS = e.target.value; STATE.filter = "call"; loadAdminClass().catch(function (er) { toast(er.message, false); }); });
    var list = $("fuList"); list.innerHTML = listHtml(); wireList(list);
  }

  // ---- admin student detail ----
  var ACTIVITY_CACHE = null;
  function kv(k, v) { return "<div class='fu-kv'><span>" + esc(k) + "</span><b>" + v + "</b></div>"; }
  async function openDetail(uuid) {
    var r = rowOf(uuid); if (!r) return; STATE.detail = uuid;
    var a = r.admin || {}, p = r._p, yn = function (v) { return v ? "Yes" : "No"; }, queue = p.group === "admin";
    var incharge = (STATE.inchargeBy && STATE.inchargeBy[r.classLabel]) || STATE.incharge;
    var req = r.requirement === "MET" ? "Met" : r.requirement === "NOT_MET" ? "Not met" : r.requirement === "VERIFY" ? "Needs checking" : "On hold";
    var dec = a.decision;
    var body = "<div class='fu-dsec'><div class='fu-name big'>" + esc(r.name) + "</div><div class='fu-sub'>ID " + esc(r.studentId) + " | " + esc(r.classLabel) + "</div>" + kv("In-charge teacher", incharge ? esc(incharge) : "Not assigned") + "</div>" +
      "<div class='fu-dsec g-" + p.group + "'><h4>Current situation</h4><div class='fu-sit'>" + badge(p) + "</div>" +
      "<h4 class='fu-h4b'>Why is the student here?</h4><p class='fu-reason'>" + esc(p.why) + "</p>" + (p.extra ? "<p class='fu-extra'>" + esc(p.extra) + "</p>" : "") + "</div>" +
      (queue ? "<div class='fu-dsec g-admin'><h4>Referral from the teacher</h4>" + kv("Sent on", esc(p.referral ? p.referral.on : "")) + kv("Reason", esc(p.referral ? p.referral.reason : "Not recorded")) + kv("Teacher's remarks", "<span id='fuLastRemark'>Loading…</span>") +
        "<h4 class='fu-h4b'>Your decision</h4><div class='fu-act wrap'><button class='fu-btn primary' data-a='dAmt' data-u='" + esc(r.studentUuid) + "'>Specify amount to be paid</button><button class='fu-btn' data-a='dHold' data-u='" + esc(r.studentUuid) + "'>On hold</button></div>" +
        "<p class='fu-muted'>Specify amount: the case returns to Need a call so the teacher can tell the parent. On hold: it returns to Need a call on the review date.</p></div>" : "") +
      "<div class='fu-dsec'><h4>Contact history and next step</h4>" +
      kv("Last contacted", esc(p.lastContact)) + (queue ? "" : kv("Last remark", "<span id='fuLastRemark'>Loading…</span>")) +
      kv(p.nextLabel, esc(p.nextDate)) + kv("Call needed now", p.callNow ? (p.overdue ? "Yes — overdue" : "Yes") : "No") +
      (p.commit ? kv("Payment commitment", esc((p.commit.date || "") + (p.commit.amount != null ? " · " + money(p.commit.amount) : "") + (p.commit.note ? " · " + p.commit.note : ""))) : "") +
      (dec ? kv("Administration decision", esc(dec.decision === "HOLD" ? "On hold until " + fmtD(dec.reviewOn) + (dec.reason ? " · " + (FP.HOLD_LABEL[dec.reason] || dec.reason) : "") : "Amount to be paid " + money(dec.amount) + (dec.reviewOn ? " · follow-up " + fmtD(dec.reviewOn) : "")) + (dec.note ? " — " + esc(dec.note) : "") + " (" + esc(dec.decidedBy) + ")") : "") +
      kv("Sent to administration", yn(p.sentToAdmin)) + kv("Verification pending", yn(p.verifyPending)) +
      (a.hold ? kv("On hold until", esc(fmtD(a.hold.until)) + " — " + esc(a.hold.reason)) : "") +
      (a.override ? kv("Administration override", esc(OVR_LABEL[a.override.action] || a.override.action) + " — " + esc(a.override.reason)) : "") +
      (a.restriction ? kv("Restriction", esc(a.restriction.status)) : "") + "</div>" +
      "<div class='fu-dsec' id='fuFeeSec'><h4>Fee summary</h4><div id='fuFee'><p class='fu-muted'>Loading…</p></div></div>" +
      "<div class='fu-dsec'><details><summary><b>More administration actions</b> (hold, override, restriction)</summary><div class='fu-act wrap'>" + adminBtns(r) + "</div><p class='fu-muted'>Restrictions need administrator approval. Nothing is applied automatically.</p></details></div>" +
      "<div class='fu-dsec'><h4>Follow-up history</h4><div id='fuHist'><p class='fu-muted'>Loading…</p></div></div>";
    var s = sheet("Student details", body);
    s.querySelector(".fu-sb").addEventListener("click", function (e) { var bt = e.target.closest && e.target.closest("[data-a]"); if (bt) rowAction(bt.getAttribute("data-a"), bt); });
    loadFee(r, a);
    try {
      var h = await P.api("fuContactHistory", [uuid]);
      var items = h.map(contactItem);
      var lr = $("fuLastRemark"), lastC = h.filter(function (x) { return !x.admin_decision; })[0]; if (lr && STATE.detail === uuid) lr.textContent = (lastC && lastC.remark) ? lastC.remark : "Not recorded";
      try {
        if (!ACTIVITY_CACHE || Date.now() - ACTIVITY_CACHE.at > 60000) { ACTIVITY_CACHE = await P.api("fuAdminActivity", []); ACTIVITY_CACHE.at = Date.now(); }
        var rid = a.restriction && String(a.restriction.id);
        ACTIVITY_CACHE.audit.forEach(function (x) {
          if (!ADMIN_ACT[x.action] || x.action === "LOG_CONTACT" || x.action === "REFER_TO_ADMIN" || /^ADMIN_DECIDE_/.test(x.action)) return;
          var nv = x.new_value || {};
          if (nv.student !== uuid && !(rid && /^RESTRICTION_/.test(x.action) && String(x.entity_id) === rid)) return;
          items.push({ sort: String(x.ts), date: String(x.ts).slice(0, 10), who: x.user_name, title: "Administration: " + ADMIN_ACT[x.action], text: [nv.reason, nv.why, nv.until ? "until " + fmtD(nv.until) : ""].filter(Boolean).join(" · "), admin: true });
        });
      } catch (e2) { /* admin actions are a bonus; contacts still show */ }
      var host = $("fuHist"); if (host && STATE.detail === uuid) host.innerHTML = timeline(items);
    } catch (e) { var hh = $("fuHist"); if (hh) hh.innerHTML = "<p class='fu-muted'>" + esc(e.message || e) + "</p>"; var l2 = $("fuLastRemark"); if (l2) l2.textContent = "Not recorded"; }
  }
  // ---- fee picture for administrators (read-only; same figures as the fee ledger, so no need to leave this page) ----
  function catName(c) { return FEE_NAMES[c] || c; }
  function payCats(p) { return p.categories.length ? p.categories.map(function (c) { return catName(c.code) + (p.categories.length > 1 ? " " + money(c.amount) : ""); }).join(", ") : "Not allocated"; }
  async function loadFee(r, a) {
    var host = $("fuFee"); if (!host) return;
    try {
      var f = await P.api("fuAdminFeeDetail", [r.studentUuid]); if (STATE.detail !== r.studentUuid || !$("fuFee")) return;
      var lp = f.lastPayment, req = r.requirement === "MET" ? "Met" : r.requirement === "NOT_MET" ? "Not met" : r.requirement === "VERIFY" ? "Needs checking" : "On hold";
      var rowsHtml = function (n) { return f.payments.slice(0, n).map(function (p) {
        return "<tr class='" + (p.void ? "void" : "") + "'><td>" + (p.date ? esc(fmtD(p.date)) : "<span class='bad'>No date</span>") + "</td><td>" + esc(p.receipt || "—") + "</td><td>" + esc(payCats(p)) + (p.void ? " <span class='fu-od'>CANCELLED</span>" : "") + "</td><td>" + esc(p.mode || "—") + "</td><td class='n'>" + money(p.amount) + "</td></tr>"; }).join(""); };
      host.innerHTML =
        "<div class='fu-fee3'><div><b>" + money(f.assigned) + "</b><span>Total assigned (" + esc(f.year) + ")</span></div><div><b class='ok'>" + money(f.paid) + "</b><span>Paid</span></div><div><b class='bad'>" + money(f.outstanding) + "</b><span>Outstanding</span></div></div>" +
        kv("Last payment", lp ? esc(fmtD(lp.date)) + " · " + money(lp.amount) + " · " + esc(payCats(lp)) + (lp.mode ? " (" + esc(lp.mode) + ")" : "") : "No payment recorded") +
        kv("Payment requirement", esc(req)) + (a.minimum ? kv("Monthly minimum / paid in review period", money(a.minimum) + " / " + money(a.paidInWindow)) : "") +
        "<h5 class='fu-h5'>By fee type</h5><table class='fu-mt'><thead><tr><th>Fee type</th><th class='n'>Assigned</th><th class='n'>Paid</th><th class='n'>Balance</th></tr></thead><tbody>" +
        f.byType.map(function (t) { return "<tr><td>" + esc(catName(t.code)) + "</td><td class='n'>" + money(t.assigned) + "</td><td class='n'>" + money(t.paid) + "</td><td class='n " + (t.balance > 0 ? "bad" : "") + "'>" + money(t.balance) + "</td></tr>"; }).join("") + "</tbody></table>" +
        "<h5 class='fu-h5'>Payment history" + (f.payments.length ? " (" + f.payments.length + ")" : "") + "</h5>" +
        (f.payments.length ? "<table class='fu-mt' id='fuPay'><thead><tr><th>Date</th><th>Receipt</th><th>Paid towards</th><th>Mode</th><th class='n'>Amount</th></tr></thead><tbody>" + rowsHtml(5) + "</tbody></table>" +
          (f.payments.length > 5 ? "<button class='fu-btn' id='fuPayAll'>Show all " + f.payments.length + " payments</button>" : "") : "<p class='fu-muted'>No payments recorded.</p>") +
        "<p><a class='fu-btn' href='fee-ledger-view.html?student=" + encodeURIComponent(f.studentId) + "&from=followup'>Open in Fee Management →</a></p>";
      var all = $("fuPayAll"); if (all) all.addEventListener("click", function () { $("fuPay").querySelector("tbody").innerHTML = rowsHtml(f.payments.length); all.remove(); });
    } catch (e) { var h2 = $("fuFee"); if (h2) h2.innerHTML = "<p class='fu-muted'>" + esc(e.message || e) + "</p>"; }
  }
  function adminBtns(r) {
    var u = esc(r.studentUuid), a = r.admin || {};
    return (a.hold ? "<button class='fu-btn' data-a='clrhold' data-u='" + u + "'>Clear hold</button>" : "<button class='fu-btn' data-a='hold' data-u='" + u + "'>Hold</button>") +
      (a.override ? "<button class='fu-btn' data-a='clrov' data-u='" + u + "'>Clear override</button>" : "<button class='fu-btn' data-a='ov' data-u='" + u + "'>Override</button>") +
      (a.restriction && a.restriction.status === "proposed" ? "<button class='fu-btn' data-a='decide' data-u='" + u + "' data-id='" + a.restriction.id + "'>Decide restriction</button>" :
        a.restriction && a.restriction.status === "authorised" ? "<button class='fu-btn' data-a='lift' data-u='" + u + "' data-id='" + a.restriction.id + "'>Lift restriction</button>" : "<button class='fu-btn' data-a='restrict' data-u='" + u + "'>Propose restriction</button>");
  }

  // ---------------- payment reminders: the administrator sends WhatsApp messages by hand (no automation) ----------------
  // The list is worked out from the fee records each time it loads, so anyone whose payment is entered drops off.
  var REMIND_AT = 0, REMIND_FRESH = 2 * 60000;
  async function loadReminders() {
    var d = await P.api("fuReminderQueue", []), t = d.today, list = d.reminders || [];
    if (ADMIN_TAB !== "reminders") return list;   // another tab was opened while this was loading
    REMIND_AT = Date.now();
    var block = function (stage, title, hint) {
      var rows = list.filter(function (x) { return x.stage === stage; }), todo = rows.filter(function (x) { return !x.sent; }).length;
      var byClass = {}; rows.forEach(function (x) { (byClass[x.classLabel] = byClass[x.classLabel] || []).push(x); });
      return "<h3>" + esc(title) + " <span class='fu-muted'>· " + todo + " to send, " + (rows.length - todo) + " sent</span></h3><p class='fu-muted'>" + esc(hint) + "</p>" +
        (rows.length ? Object.keys(byClass).map(function (c) {
          return "<div class='fu-muted' style='margin:8px 0 4px'><b>" + esc(c) + "</b></div>" + byClass[c].map(function (x) {
            var idx = list.indexOf(x), ok = !!FP.waNumber(x.phone);
            return "<div class='fu-row' style='cursor:default;flex-wrap:wrap" + (x.sent ? ";opacity:.65" : "") + "'><span class='fu-rl'><span class='fu-name'>" + esc(x.name) + "</span><span class='fu-sub'>" + (x.stage === 3 ? "Teacher called, no answer on " + esc(fmtD(x.contactedOn)) : "Promised " + esc(fmtD(x.promisedOn)) +
              (x.committedAmount != null ? " (" + money(x.committedAmount) + ")" : "")) + " · Pending <b>" + money(x.outstanding) + "</b> · Teacher call from " + esc(fmtD(x.callOn)) + "</span></span>" +
              "<span style='display:flex;gap:6px;align-items:center'>" + (x.sent ? "<span class='fu-badge t-met'>Sent \u2713 " + esc(x.sentBy || "") + "</span>" : "") +
              "<span class='fu-muted'>" + esc(x.phone || "") + "</span>" +
              "<button class='fu-btn" + (x.sent ? "" : " primary") + "' data-send='" + idx + "'" + (ok ? "" : " disabled") + ">" + (x.sent ? "Send again" : ok ? "Send on WhatsApp" : "No number") + "</button></span></div>";
          }).join("");
        }).join("") : "<div class='fu-empty'>Nothing to send.</div>");
    };
    adminShell("<p class='fu-note'>Parents who promised a date and have not paid, and parents who did not answer the teacher's call. You open each WhatsApp message and press Send yourself; nothing is sent automatically. Teachers are asked to call only after both reminders.</p>" +
      "<p class='fu-muted'>Fee entries checked at <b>" + esc(new Date(REMIND_AT).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true })) + "</b> <button class='fu-btn' data-recheck='1'>Check again</button></p>" +
      block(2, "Reminder 2", "Second reminder (the working day after the promise date, from 4:30 PM).") + block(1, "Reminder 1", "Promise date, from 4:30 PM.") +
      block(3, "No answer", "The teacher called and the parent did not answer. Send the notice once; the teacher is not asked to call again for 3 days."));
    $("fuTab").addEventListener("click", async function (e) {
      if (e.target.closest && e.target.closest("[data-recheck]")) { try { await loadReminders(); toast("Checked just now."); } catch (er) { toast(er.message, false); } return; }
      var b = e.target.closest && e.target.closest("[data-send]"); if (!b) return;
      if (Date.now() - REMIND_AT > REMIND_FRESH) {   // open for a while: a payment may have been entered since
        var old = list[Number(b.getAttribute("data-send"))];
        try {
          var still = (await loadReminders()).some(function (y) { return y.studentUuid === old.studentUuid && y.contactId === old.contactId && y.stage === old.stage; });
          toast(still ? "Checked again: " + old.name + " is still pending. Press Send now." : "List updated: this reminder to " + old.name + " is no longer needed.");
        } catch (er) { toast(er.message, false); }
        return;
      }
      var x = list[Number(b.getAttribute("data-send"))], num = x.phone;
      var url = FP.waLink(num, FP.reminderText(x, t)); if (!url) { toast("This number is not valid.", false); return; }
      window.open(url, "_blank", "noopener");
      try { await P.api("fuMarkReminderSent", [x.studentUuid, x.contactId, x.stage]); toast("Marked as sent."); await loadReminders(); } catch (er) { toast(er.message, false); }
    });
    return list;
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
      if (document.visibilityState === "visible" && ME && ME.isAdmin && ADMIN_TAB === "reminders" && Date.now() - REMIND_AT > REMIND_FRESH) loadReminders().catch(function () {});
    });
  }
  window.__fuPresent = function (r) { return annotate([r])[0]._p; };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
