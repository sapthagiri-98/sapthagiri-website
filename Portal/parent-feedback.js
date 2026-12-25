/* parent-feedback.js — private messages from parents. Management login plus the payroll password; the server checks both on every call.
   The password stays in this page's memory only and is asked again whenever the page is opened. */
(function () {
  "use strict";
  var P = window.Portal, session = P.bootPage("parentfb"); if (!session) return;
  var root = document.getElementById("pfRoot"), esc = P.esc, pw = "", list = [], view = "new";
  var HEAD = '<h1>Parent Feedback</h1><p class="pf-sub">Private messages from parents to the management. Teachers cannot open this page.</p>';
  function when(t) { return new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }); }

  function lock() {
    root.innerHTML = HEAD + '<form class="pf-card pf-lock" id="pfForm"><label for="pfPw">Payroll password</label><input type="password" id="pfPw" autocomplete="off"><button class="pf-btn" id="pfGo">Open messages</button><p class="pf-err" id="pfErr" role="alert"></p></form>';
    var input = document.getElementById("pfPw"), go = document.getElementById("pfGo"), err = document.getElementById("pfErr"); input.focus();
    document.getElementById("pfForm").onsubmit = function (e) {
      e.preventDefault(); var v = input.value.trim(); if (!v) { err.textContent = "Enter the payroll password."; return; }
      go.disabled = true; err.textContent = "";
      P.api("pfList", [v], { text: "Opening messages…" }).then(function (r) { pw = v; list = r || []; view = unread() ? "new" : "all"; render(); }).catch(function (x) { go.disabled = false; err.textContent = x.message; input.select(); });
    };
  }
  function unread() { return list.filter(function (f) { return !f.readAt; }).length; }
  function render() {
    var show = list.filter(function (f) { return view === "all" || !f.readAt; });
    root.innerHTML = HEAD + '<div class="pf-tabs"><button class="pf-btn alt" data-view="new" aria-pressed="' + (view === "new") + '">New (' + unread() + ')</button><button class="pf-btn alt" data-view="all" aria-pressed="' + (view === "all") + '">All (' + list.length + ")</button></div>" +
      (show.length ? show.map(function (f) {
        return '<article class="pf-card' + (f.readAt ? "" : " new") + '"><div class="pf-top"><span class="pf-tag ' + esc(f.kind) + '">' + esc(f.kind) + '</span><span class="pf-who">' + when(f.at) + '</span></div><p class="pf-msg">' + esc(f.message) + '</p><div class="pf-top"><div class="pf-who"><strong>' + esc(f.student) + "</strong> · " + esc(f.className) + " · " + esc(f.studentId) + "<br>" + (f.father ? "Father: " + esc(f.father) + " · " : "") + (f.phone ? '<a href="tel:' + esc(f.phone) + '">' + esc(f.phone) + "</a>" : "") + "</div>" +
          (f.readAt ? '<span class="pf-who">Read by ' + esc(f.readBy) + ", " + when(f.readAt) + "</span>" : '<button class="pf-btn alt" data-read="' + esc(f.id) + '">Mark as read</button>') + "</div></article>";
      }).join("") : '<div class="pf-card">' + (view === "new" ? "No new messages." : "No messages yet.") + "</div>") + '<p class="pf-err" id="pfErr" role="alert"></p>';
    Array.prototype.forEach.call(root.querySelectorAll("[data-view]"), function (b) { b.onclick = function () { view = b.getAttribute("data-view"); render(); }; });
    Array.prototype.forEach.call(root.querySelectorAll("[data-read]"), function (b) {
      b.onclick = function () {
        b.disabled = true;
        P.api("pfMarkRead", [pw, Number(b.getAttribute("data-read"))], { text: "Saving…" }).then(function () { return P.api("pfList", [pw], { text: "Saving…" }); }).then(function (r) { list = r || []; render(); })
          .catch(function (x) { b.disabled = false; document.getElementById("pfErr").textContent = x.message; });
      };
    });
  }
  lock();
})();
