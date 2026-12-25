/* parent-logins.js — the office creates or replaces a family's portal password and sends it on WhatsApp.
   A password is shown once, when it is created; the server keeps only a hash and checks Management on every call. */
(function () {
  "use strict";
  var P = window.Portal, session = P.bootPage("parentlogin"); if (!session) return;
  var root = document.getElementById("plRoot"), esc = P.esc, data = null, view = "none", find = "";
  var TAG = { none: "Not sent", first: "Waiting for parent", expired: "Password expired", own: "Using the portal" }, VIEWS = [["none", "To send"], ["first", "Waiting"], ["own", "Using"], ["all", "All"]];
  function when(t) { return new Date(t).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }); }
  function inView(f, v) { return v === "all" || (v === "none" ? f.status === "none" || f.status === "expired" : f.status === v); }
  function hit(f) { var q = find.trim().toLowerCase(); return !q || (f.phone + " " + f.children.map(function (c) { return c.name + " " + c.studentId + " " + c.father + " " + c.className; }).join(" ")).toLowerCase().indexOf(q) >= 0; }

  function load() {
    return P.api("plList", [], { text: "Loading parent logins…" }).then(function (r) { data = r; render(); }).catch(function (e) {
      root.innerHTML = '<h1>Parent Logins</h1><p class="pl-err" role="alert">' + esc(e.message) + '</p><button class="pl-btn" id="plAgain">Try again</button>'; document.getElementById("plAgain").onclick = load;
    });
  }
  function render() {
    root.innerHTML = '<h1>Parent Logins</h1><p class="pl-sub">One login for each registered mobile number (Phone 1 in Student Management). It opens all the children of that family.</p><div class="pl-bar">' +
      VIEWS.map(function (v) { return '<button class="pl-btn" data-view="' + v[0] + '" aria-pressed="' + (v[0] === view) + '">' + v[1] + " (" + data.families.filter(function (f) { return inView(f, v[0]); }).length + ")</button>"; }).join("") +
      '</div><input type="search" id="plFind" placeholder="Search name, class, ID or mobile number" aria-label="Search"><div id="plList"></div>' +
      (data.noPhone.length ? '<div class="pl-warn"><b>No valid mobile number:</b> ' + data.noPhone.map(function (c) { return esc(c.name) + " (" + esc(c.className) + ")"; }).join(", ") + ". Please add it in Student Management.</div>" : "");
    var f = document.getElementById("plFind"); f.value = find; f.oninput = function () { find = f.value; list(); };
    Array.prototype.forEach.call(root.querySelectorAll("[data-view]"), function (b) { b.onclick = function () { view = b.getAttribute("data-view"); render(); }; });
    list();
  }
  function list() {
    var l = data.families.filter(function (f) { return (find.trim() || inView(f, view)) && hit(f); }), el = document.getElementById("plList");
    el.innerHTML = l.length ? l.map(function (f) {
      var meta = [f.issuedAt ? "Password created " + when(f.issuedAt) + " by " + esc(f.issuedBy) : "", f.lastLogin ? "last signed in " + when(f.lastLogin) : ""].filter(Boolean).join(", ");
      return '<article class="pl-card"><div><span class="pl-phone">' + esc(f.phone) + '</span><span class="pl-tag ' + f.status + '">' + TAG[f.status] + "</span>" + (f.locked ? '<span class="pl-tag locked">Locked for 10 minutes</span>' : "") +
        f.children.map(function (c) { return '<div class="pl-kid">' + esc(c.name) + " <span>" + esc(c.className) + " · " + esc(c.studentId) + (c.father ? " · Father: " + esc(c.father) : "") + "</span></div>"; }).join("") +
        (meta ? '<div class="pl-meta">' + meta + "</div>" : "") + (f.confirm ? '<div class="pl-warn">These children have different father names. Check that they are one family before you send a password.</div>' : "") +
        '</div><button class="pl-btn' + (f.status === "none" ? " main" : "") + '" data-phone="' + esc(f.phone) + '">' + (f.status === "none" ? "Create password" : "New password") + "</button></article>";
    }).join("") : '<div class="pl-card">' + (find.trim() ? "Nothing found." : "No families here.") + "</div>";
    Array.prototype.forEach.call(el.querySelectorAll("[data-phone]"), function (b) { b.onclick = function () { ask(data.families.filter(function (f) { return f.phone === b.getAttribute("data-phone"); })[0]); }; });
  }

  function dialog(html) {
    var d = document.createElement("dialog"); d.className = "pl-dlg"; d.innerHTML = html; document.body.appendChild(d);
    d.addEventListener("close", function () { d.remove(); }); d.showModal(); return d;
  }
  function ask(f) {
    if (!f.confirm && f.status !== "own" && f.status !== "first") return issue(f, false);
    var d = dialog("<h3>" + (f.confirm ? "Is this one family?" : "Create a new password?") + "</h3>" + (f.confirm ? "<p>" + f.children.map(function (c) { return "<b>" + esc(c.name) + "</b>, " + esc(c.className) + ", father " + esc(c.father || "not entered"); }).join("<br>") + "</p><p>The login will show the fees, marks and attendance of all of them. If a number is wrong, correct it in Student Management first.</p>" : "") +
      (f.status === "own" || f.status === "first" ? "<p>The present password will stop working at once.</p>" : "") + '<div class="pl-acts"><button class="pl-btn main" id="plYes">' + (f.confirm ? "Yes, one family" : "Create new password") + '</button><button class="pl-btn" id="plNo">Cancel</button></div>');
    d.querySelector("#plNo").onclick = function () { d.close(); }; d.querySelector("#plYes").onclick = function () { d.close(); issue(f, f.confirm); };
  }
  function message(f, r) {
    var kids = f.children.map(function (c) { return c.name + " (" + c.className + ")"; }).join(", ");
    return "Dear Parent,\n\nYour Sapthagiri High School parent login is ready for " + kids + ".\n\nOpen: https://sapthagirischool.in/Portal/login.html\nChoose: Student\nMobile number: " + r.phone + "\nFirst-time password: " + r.code +
      "\n\nYou will be asked to set your own password. This one works for " + r.days + " days. Please do not share it with anyone.\n\n– Sapthagiri High School E/M";
  }
  function issue(f, confirmed) {
    P.api("plIssue", [f.phone, confirmed], { text: "Creating password…" }).then(function (r) {
      var text = message(f, r), d = dialog("<h3>First-time password</h3><p>" + f.children.map(function (c) { return esc(c.name); }).join(", ") + " · " + esc(r.phone) + '</p><div class="pl-code">' + esc(r.code) + "</div><p>It is shown only now. If it is lost, create a new one.</p>" +
        '<div class="pl-acts"><a class="pl-btn main" id="plWa" target="_blank" rel="noopener" href="https://wa.me/91' + esc(r.phone) + "?text=" + encodeURIComponent(text) + '">Send on WhatsApp</a><button class="pl-btn" id="plCopy">Copy message</button><button class="pl-btn" id="plDone">Done</button></div>');
      d.querySelector("#plCopy").onclick = function () { var b = this; navigator.clipboard.writeText(text).then(function () { b.textContent = "Copied"; }, function () { b.textContent = "Could not copy"; }); };
      d.querySelector("#plDone").onclick = function () { d.close(); };
      d.addEventListener("close", load);
    }).catch(function (e) { var d = dialog("<h3>Password not created</h3><p>" + esc(e.message) + '</p><div class="pl-acts"><button class="pl-btn" id="plOk">Close</button></div>'); d.querySelector("#plOk").onclick = function () { d.close(); }; });
  }
  load();
})();
