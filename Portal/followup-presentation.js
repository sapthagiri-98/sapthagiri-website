/* =====================================================================
   followup-presentation.js — PRESENTATION ONLY (no network, no storage, no fee maths).

   The server (followup-api) decides, on every load and from the real fee ledger, which of four states a student is in
   (row.workflow.group). This file only turns that into wording:

       call  = Need a call                         (teacher action pending)
       hold  = On hold                             (no immediate action until the shown date)
       met   = Payment requirement met             (decided by the fee ledger; a teacher can never set it)
       admin = Action pending by administration    (separate queue — NOT a resolved state)

   If a row has no recognised workflow it is shown as "Needs review" and never guessed.
   ===================================================================== */
(function (root) {
  "use strict";
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var G = { CALL: "call", HOLD: "hold", MET: "met", ADMIN: "admin" };
  var GROUP_LABEL = { call: "Need a call", hold: "On hold", met: "Payment requirement met", admin: "Action pending by administration", review: "Needs review" };
  var REFER_LABEL = {
    REFUSED_TO_PAY: "Parent refused to pay",
    WILL_SEE_PRINCIPAL: "Parent said they would speak to the principal",
    CLAIMS_PAID: "Parent claims payment has already been made, but it is not reflected in the records",
    STOP_CALLING: "Parent requested that teachers stop calling and wants to deal directly with management",
    DISPUTES_AMOUNT: "Parent disputes the amount or fee calculation",
    OTHER: "Other"
  };
  var COMMIT_LABEL = { PAY_FULL: "Parent will pay the full amount", PAY_INSTALMENTS: "Parent will pay in instalments", MORE_TIME: "Parent requested more time", OTHER: "Other" };
  var HOLD_LABEL = { RECENT_PAYMENT: "Recent substantial payment", MEET_PRINCIPAL: "Parent will meet the principal", HARDSHIP: "Family hardship or emergency", CONCESSION: "Concession or fee adjustment under review", OTHER: "Other" };
  var money = function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); };

  function fmt(iso, t) {
    if (!iso) return ""; var p = String(iso).slice(0, 10).split("-"); if (p.length !== 3) return String(iso);
    var s = (+p[2]) + " " + MON[+p[1] - 1]; return t && p[0] !== String(t).slice(0, 4) ? s + " " + p[0] : s;
  }

  function present(r, today, remark) {
    var w = r && r.workflow, g = w && G[w.group];
    var F = function (d) { return fmt(d, today); };
    var last = r.lastContactOn ? F(r.lastContactOn) : "Not recorded";
    var p = { group: g || "review", groupLabel: GROUP_LABEL[g || "review"], state: GROUP_LABEL[g || "review"], tone: g || "review", overdue: false, dueToday: false,
      why: "", extra: "", lastContact: last, nextLabel: "Next step", nextDate: "—", callNow: false, code: w ? w.code : "", lastRemark: remark || "",
      referral: null, instruction: null, commit: null, retryOn: null, sentToAdmin: false, verifyPending: false };
    if (!g) { p.why = "This student's state could not be worked out. Please tell administration."; return p; }

    p.overdue = !!w.overdue; p.dueToday = !!w.dueToday; p.retryOn = w.retryOn || null;
    p.sentToAdmin = g === "admin"; p.verifyPending = w.code === "NEEDS_VERIFICATION";
    if (w.referral) p.referral = { on: F(w.referral.on), reason: REFER_LABEL[w.referral.reason] || (w.referral.reason ? "Other" : "Not recorded"), remark: w.referral.remark || "" };
    if (w.instruction) p.instruction = { kind: w.instruction.kind, amount: w.instruction.amount, note: w.instruction.note || "", decidedOn: F(w.instruction.decidedOn), reason: HOLD_LABEL[w.instruction.reason] || "", followUpOn: w.instruction.followUpOn ? F(w.instruction.followUpOn) : "" };
    if (w.committedAmount != null || w.commitNote || w.code === "COMMITMENT" || w.code === "COMMITMENT_DUE")
      p.commit = { amount: w.committedAmount, note: COMMIT_LABEL[w.commitNote] || "", date: F(r.promisedOn) };
    var lastOn = F(r.lastContactOn), note = w.instruction && w.instruction.note ? w.instruction.note : "";

    switch (w.code) {
      case "LEDGER_MET": p.why = "The fee record shows the payment requirement is met. No call is needed."; p.nextLabel = "Next step"; p.nextDate = "None"; break;
      case "DECISION_CLEARED": p.why = "The amount specified by administration has been paid, according to the fee record."; p.nextDate = "None"; break;
      case "NEEDS_VERIFICATION": p.why = "The office is checking this student's payment record. Please do not call about fees yet."; p.nextDate = "After the office has checked"; break;
      case "REFERRED":
        p.why = "Sent to administration on " + lastOn + ". Waiting for an administration decision. No call is needed from the class teacher.";
        p.extra = p.referral ? "Reason: " + p.referral.reason + (p.referral.remark ? ". " + p.referral.remark : "") : ""; p.nextLabel = "Next step"; p.nextDate = "Administration decision"; break;
      case "ADMIN_REVIEW_HOLD":
        p.why = "Administration has asked for no call for now" + (p.instruction && p.instruction.reason ? " (" + p.instruction.reason.toLowerCase() + ")" : "") + ". Review on " + F(w.until) + ".";
        p.extra = note; p.nextLabel = "Back in Need a call on"; p.nextDate = F(w.until); break;
      case "ADMIN_AMOUNT_WAIT":
        p.why = "Administration has decided the amount to be paid (" + money(w.instruction.amount) + "). No call is needed until " + F(w.until) + ".";
        p.extra = note; p.nextLabel = "Back in Need a call on"; p.nextDate = F(w.until); break;
      case "ADMIN_AMOUNT":
        p.why = (w.dueToday ? "The follow-up date set by administration is today. " : w.overdue ? "The follow-up date set by administration has passed. " : "") + "Administration has decided the amount to be paid. Please tell the parent and follow up.";
        p.extra = "Amount to be paid: " + money(w.instruction.amount) + (note ? ". Note: " + note : ""); p.callNow = true; p.nextLabel = "Next step"; p.nextDate = w.dueToday ? "Call today" : w.overdue ? "Call now (overdue)" : "Call now"; break;
      case "ADMIN_REVIEW_DUE":
        p.why = (w.dueToday ? "Administration's review date has arrived" : "Administration's review date has passed") + " and the requirement is not met. Please call the parent.";
        p.extra = note; p.callNow = true; p.nextDate = w.dueToday ? "Call today" : "Call now (overdue)"; break;
      case "COMMITMENT":
        p.why = "The parent committed to pay on " + F(w.until) + (w.committedAmount != null ? " (" + money(w.committedAmount) + ")" : "") + ". No call is needed until then.";
        p.extra = (COMMIT_LABEL[w.commitNote] || "") + (remark ? (COMMIT_LABEL[w.commitNote] ? ". " : "") + remark : ""); p.nextLabel = "Back in Need a call on"; p.nextDate = F(w.until); break;
      case "PROMISE_GRACE": {
        var rm = w.reminder || {}, st = rm.stage || 0;
        p.why = "The parent promised to pay on " + F(rm.promisedOn || r.promisedOn) + (w.committedAmount != null ? " (" + money(w.committedAmount) + ")" : "") + ". No call is needed yet \u2014 the office sends the parent WhatsApp reminders first. Call only if it is still unpaid from " + F(w.until) + ".";
        p.extra = st === 0 ? "Promise date: waiting for payment." : st === 1 ? "Reminder 1 " + (rm.sent ? "sent." : "is with the office.") : "Reminder 2 " + (rm.sent ? "sent." : "is with the office.");
        p.nextLabel = "Call needed from"; p.nextDate = F(w.until); break;
      }
      case "NO_ANSWER_NOTICE": {
        var rn = w.reminder || {};
        p.why = "The parent did not answer on " + lastOn + ". No call is needed now \u2014 the office sends the parent a WhatsApp notice first. Call again only if it is still unpaid from " + F(w.until) + ".";
        p.extra = rn.sent ? "No-answer notice sent." : "No-answer notice is with the office.";
        p.nextLabel = "Call again on"; p.nextDate = F(w.until); break;
      }
      case "COMMITMENT_DUE":
        p.why = w.dueToday ? "The parent's payment date is today and the payment is not recorded yet. Please call the parent." : "Payment promised for " + F(r.promisedOn) + " was not received. Please call the parent again.";
        p.callNow = true; p.nextDate = w.dueToday ? "Call today" : "Call now (overdue)"; break;
      case "NO_ANSWER":
        p.callNow = true;
        if (w.retryOn && w.retryOn > today) { p.why = "The parent did not answer on " + lastOn + ". The next call is planned for " + F(w.retryOn) + "."; p.nextLabel = "Call again on"; p.nextDate = F(w.retryOn); }
        else { p.why = "The parent did not answer on " + lastOn + ". Please call again."; p.nextDate = "Call now"; }
        break;
      case "ADMIN_HOLD": case "SUBSTANTIAL_PAYMENT_HOLD":
        p.why = (w.code === "ADMIN_HOLD" ? "Follow-up is on hold" : "A recent substantial payment was received. No call is needed") + (w.until ? " until " + F(w.until) : "") + ".";
        p.nextLabel = "Back in Need a call on"; p.nextDate = w.until ? F(w.until) : "—"; break;
      case "YEAR_END": p.why = "The school year has ended. Administration will handle any remaining cases."; p.nextDate = "—"; break;
      case "ADMIN_OVERRIDE":
        if (g === "call") { p.why = "Administration has asked for a call."; p.extra = (r.reason || "").replace(/^Set by administration\.?\s*/, ""); p.callNow = true; p.nextDate = "Call now"; }
        else { p.why = "Administration has asked for no call for now."; p.extra = (r.reason || "").replace(/^Set by administration\.?\s*/, ""); }
        break;
      default:
        p.why = r.lastContactOn ? "Payment is pending. Last contacted on " + lastOn + "." : "Payment is pending. No contact has been recorded yet.";
        p.callNow = g === "call"; p.nextDate = "Call now";
    }
    if (g === "hold" && p.nextDate === "—" && w.until) p.nextDate = F(w.until);
    return p;
  }

  function tally(rows) {
    var c = { all: rows.length, call: 0, hold: 0, met: 0, admin: 0, review: 0, overdue: 0, dueToday: 0 };
    rows.forEach(function (r) {
      var k = r._p ? r._p.group : "review"; c[k]++;
      if (k === "call" && r._p.overdue) c.overdue++; if (k === "call" && r._p.dueToday) c.dueToday++;
    });
    return c;
  }
  function merge(list) {
    var t = { all: 0, call: 0, hold: 0, met: 0, admin: 0, review: 0, overdue: 0, dueToday: 0 };
    list.forEach(function (c) { Object.keys(t).forEach(function (k) { t[k] += c[k] || 0; }); });
    return t;
  }

  // ---- WhatsApp payment reminder (sent by hand by the administrator; nothing is sent automatically) ----
  function waNumber(raw) {
    var d = String(raw || "").replace(/\D/g, ""); if (d.length === 11 && d.charAt(0) === "0") d = d.slice(1);
    if (d.length === 10) d = "91" + d; return d.length >= 11 && d.length <= 13 ? d : "";
  }
  function reminderText(x, today) {
    var dt = fmt(x.promisedOn, today), pend = money(x.outstanding), has = x.committedAmount != null, amt = has ? money(x.committedAmount) : "", second = x.stage === 2;
    var who = x.name + " (" + x.classLabel + ")";
    var tail = "ప్రస్తుతం మొత్తం బకాయి " + pend + ". ", okTe = "వీలైనంత త్వరగా చెల్లించగలరు. ఇప్పటికే చెల్లించి ఉంటే ఈ మెసేజ్\u200cను పట్టించుకోకండి.";
    var okEn = "Kindly pay at the earliest. If you have already paid, please ignore this message.";
    if (x.stage === 3) {
      return "Dear Parent,\n\nనమస్కారం. " + who + " ఫీజు విషయమై టీచర్ గారు మిమ్మల్ని ఫోన్‌లో సంప్రదించడానికి ప్రయత్నించారు, కానీ మాట్లాడటం సాధ్యపడలేదు. " + tail + okTe +
        "\n\nThe class teacher tried to reach you by phone regarding the fee of " + who + ", but could not speak with you. The total pending balance is " + pend + ". " + okEn + "\n\n\u2013 Principal\nSapthagiri High School E/M";
    }
    var te = "నమస్కారం. " + (second ? "ఫీజు గురించి మళ్ళీ గుర్తు చేస్తున్నాము. " : "") +
      who + " ఫీజు" + (has ? "లో " + amt : "") + " " + dt + " నాటికి చెల్లిస్తామని చెప్పారు. ప్రస్తుతం మొత్తం బకాయి " + pend + ". వీలైనంత త్వరగా చెల్లించగలరు. ఇప్పటికే చెల్లించి ఉంటే ఈ మెసేజ్‌ను పట్టించుకోకండి.";
    var en = (second ? "This is the second reminder about the fee. " : "This is a reminder about the fee. ") +
      "For " + who + ", you said " + (has ? amt + " would be paid" : "the fee would be paid") + " by " + dt + ". The total pending balance is " + pend + ". Kindly pay at the earliest. If you have already paid, please ignore this message.";
    return "Dear Parent,\n\n" + te + "\n\n" + en + "\n\n– Principal\nSapthagiri High School E/M";
  }
  function waLink(phone, text) { var n = waNumber(phone); return n ? "https://wa.me/" + n + "?text=" + encodeURIComponent(text) : ""; }

  var api = { present: present, waNumber: waNumber, reminderText: reminderText, waLink: waLink, tally: tally, merge: merge, GROUP_LABEL: GROUP_LABEL, REFER_LABEL: REFER_LABEL, COMMIT_LABEL: COMMIT_LABEL, HOLD_LABEL: HOLD_LABEL, fmt: fmt, money: money };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.FollowupPresentation = api;
})(typeof window !== "undefined" ? window : globalThis);
