/* =====================================================================
   followup-presentation.js — PRESENTATION MAPPING ONLY (no network, no storage, no fee maths).

   Translates what the server already returns for each student (requirement, action, referred, last contact,
   promised date, hold date, admin override marker) into THREE display groups:

       call  = "Call needed"
       wait  = "Waiting / On hold"
       done  = "Resolved / Administrative review"
       review= "Needs review"   (only if a stored combination is not recognised — never guessed)

   The stored values are never changed and always remain available (the detail panel shows the real state).
   Input `b` is the row classification produced by bucketOf() in class-followup.js.
   ===================================================================== */
(function (root) {
  "use strict";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var REQ = { MET: 1, NOT_MET: 1, HOLD: 1, VERIFY: 1 };
  var ACT = { NONE: 1, FOLLOW_UP: 1, PRIORITY_FOLLOW_UP: 1, REVIEW_LATER: 1, REFER_ADMIN: 1, VERIFY: 1 };
  var GROUP_LABEL = { call: "Call needed", wait: "Waiting / On hold", done: "Resolved / Administrative review", review: "Needs review" };
  var GROUP_SHORT = { call: "Call needed", wait: "Waiting", done: "Resolved", review: "Needs review" };

  function fmt(iso, t) {
    if (!iso) return ""; var p = String(iso).slice(0, 10).split("-"); if (p.length !== 3) return String(iso);
    var s = (+p[2]) + " " + MON[+p[1] - 1]; return t && p[0] !== String(t).slice(0, 4) ? s + " " + p[0] : s;
  }
  function isOverride(r) { return String(r.reason || "").indexOf("Set by administration") === 0; }
  function adminNote(r) { return isOverride(r) ? String(r.reason).replace(/^Set by administration\.?\s*/, "").trim() : ""; }

  /** Which of the three groups a classified row belongs to. */
  function groupOf(r, b) {
    if (!REQ[r.requirement] || !ACT[r.action]) return "review";
    if (b.key === "call") return "call";
    if (b.tag === "verify" || b.tag === "referred" || b.key === "done") return "done";
    return "wait";
  }

  /** The real, human-readable state (shown as the badge; keeps the underlying meaning visible). */
  function stateOf(r, b, group) {
    if (group === "review") return { label: "Needs review", tone: "ver" };
    if (group === "call") return { label: "Call needed", tone: "call" };
    if (b.tag === "verify") return { label: "Awaiting verification", tone: "ver" };
    if (b.tag === "referred") return { label: "Sent to administration", tone: "ref" };
    if (b.key === "done") return { label: "Requirement met", tone: "met" };
    if (r.requirement === "HOLD" || b.tone === "hold") return { label: "On hold", tone: "hold" };
    return { label: "Waiting", tone: "wait" };
  }

  /**
   * Everything the screens need to explain a student, built ONLY from recorded facts.
   * remark (optional) = the latest recorded remark, when the caller has the contact history.
   */
  function present(r, b, today, remark) {
    var g = groupOf(r, b), st = stateOf(r, b, g), t = today;
    var last = r.lastContactOn, out = r.lastContactOutcome, pr = r.promisedOn, ov = isOverride(r), note = adminNote(r);
    var overdue = g === "call" && !!b.missed && !!b.dueOn && b.dueOn < t;
    var dueToday = g === "call" && b.key === "call" && b.dueOn === t;
    var why, extra = "", next = "", nextLabel = "Next follow-up";

    if (g === "review") {
      why = "This student's recorded state is not one the page recognises. Please ask administration to review it.";
    } else if (b.tag === "verify") {
      why = "The office is checking this student's payment record. Please do not call about fees yet."; next = "";
    } else if (b.tag === "referred") {
      why = "Sent to administration" + (last ? " on " + fmt(last, t) : "") + ". No call is needed from the class teacher."; next = "";
    } else if (b.key === "done") {
      why = "The payment requirement is met. Nothing more to do right now.";
    } else if (g === "call") {
      if (ov) {
        why = "Administration has asked for a call.";
        extra = (pr ? "Payment was promised for " + fmt(pr, t) + (pr > t ? " (a future date)" : "") + ", but administration's instruction to call takes priority." : "") + (note ? " Note: " + note : "");
        next = "Call now";
      } else if (overdue) {
        why = "Payment promised for " + fmt(b.dueOn, t) + " was not received. Please call the parent again."; next = "Call now";
      } else if (b.missed) {
        why = "Payment was promised for today (" + fmt(b.dueOn, t) + "). Please check and call if it has not arrived."; next = "Today";
      } else if (out === "NO_ANSWER" || out === "WRONG_NUMBER") {
        why = "The parent did not answer on " + fmt(last, t) + ". Please call again."; next = "Call now";
      } else if (r.action === "REFER_ADMIN") {
        why = "Still unpaid after earlier calls. Please call once more or send this to administration."; next = "Call now";
      } else if (r.requirement === "MET") {
        why = "The monthly minimum is paid, but other dues are pending. A reminder is advised."; next = "Call now";
      } else {
        why = "Payment is pending." + (last ? " Last contacted on " + fmt(last, t) + "." : " No contact has been recorded yet."); next = "Call now";
      }
    } else {   // waiting / on hold
      if (r.requirement === "HOLD") {
        why = "Follow-up is on hold" + (r.holdUntil ? " until " + fmt(r.holdUntil, t) : "") + ". No call is needed until then."; next = r.holdUntil ? fmt(r.holdUntil, t) : ""; nextLabel = "Review after";
      } else if (ov) {
        why = "Administration paused follow-up for this student." + (note ? " Note: " + note : ""); next = "";
      } else if (pr && pr > t) {
        why = (out === "PROMISED" ? "The parent promised" + (last ? " on " + fmt(last, t) : "") + " to pay on " + fmt(pr, t) + "." : "The parent was contacted" + (last ? " on " + fmt(last, t) : "") + ". A follow-up is planned for " + fmt(pr, t) + ".") + " No call is needed until then.";
        next = fmt(pr, t);
      } else if ((out === "NO_ANSWER" || out === "WRONG_NUMBER") && last && b.dueOn) {
        why = "The parent did not answer on " + fmt(last, t) + ". The next call is planned for " + fmt(b.dueOn, t) + "."; next = fmt(b.dueOn, t); nextLabel = "Next call";
      } else if (last) {
        why = "The parent was contacted on " + fmt(last, t) + ". No call is needed at present."; next = "";
      } else {
        why = "A follow-up is already scheduled. No call is needed at present."; next = "";
      }
    }
    return {
      group: g, groupLabel: GROUP_LABEL[g], groupShort: GROUP_SHORT[g], state: st.label, tone: st.tone,
      overdue: overdue, dueToday: dueToday, why: why, extra: extra,
      lastContact: last ? fmt(last, t) : "Not recorded", lastOutcome: out || "",
      remark: remark || "", nextDate: next || "Not recorded", nextLabel: nextLabel, nextIso: pr || b.dueOn || r.holdUntil || "",
      callNow: g === "call", sentToAdmin: !!r.referred || b.tag === "referred", verifyPending: r.requirement === "VERIFY" || b.tag === "verify",
      adminOverride: ov, adminNote: note
    };
  }

  /** Count a set of annotated rows (each with ._p) into the three groups + breakdown. Always reconciles: call+wait+done+review === all. */
  function tally(rows) {
    var c = { all: rows.length, call: 0, wait: 0, done: 0, review: 0, overdue: 0, dueToday: 0, met: 0, verify: 0, referred: 0, hold: 0 };
    rows.forEach(function (r) {
      var p = r._p; c[p.group]++;
      if (p.overdue) c.overdue++; if (p.dueToday) c.dueToday++;
      if (p.group === "done") { if (p.state === "Awaiting verification") c.verify++; else if (p.state === "Sent to administration") c.referred++; else c.met++; }
      if (p.group === "wait" && p.state === "On hold") c.hold++;
    });
    return c;
  }
  function merge(list) {
    var c = { all: 0, call: 0, wait: 0, done: 0, review: 0, overdue: 0, dueToday: 0, met: 0, verify: 0, referred: 0, hold: 0 };
    list.forEach(function (x) { Object.keys(c).forEach(function (k) { c[k] += x[k] || 0; }); }); return c;
  }

  var api = { groupOf: groupOf, present: present, tally: tally, merge: merge, GROUP_LABEL: GROUP_LABEL, GROUP_SHORT: GROUP_SHORT, fmt: fmt };
  root.FollowupPresentation = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
