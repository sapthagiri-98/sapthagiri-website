/* parent-logins.js — the parents' portal passwords, one for each mobile number. The server makes the 6-digit passwords by itself;
   here the office shows, changes and sends them. A password a parent has chosen can only be replaced. Management is checked on every call. */
(function () {
  "use strict";
  var P = window.Portal, session = P.bootPage("parentlogin"); if (!session) return;
  var root = document.getElementById("plRoot"), esc = P.esc, data = null, view = "all", find = "", cls = "", showAll = false, seen = {};
  var VIEWS = [["all", "All"], ["send", "To send"], ["sent", "Sent"], ["in", "Signed in"]];
  function icon(n) { return '<i class="material-icons" aria-hidden="true">' + n + "</i>"; }
  function when(t) { return new Date(t).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }); }
  function state(f) { return f.lastLogin ? "in" : f.sentAt ? "sent" : "send"; }
  function hit(f) { var q = find.trim().toLowerCase(); return !q || (f.phone + " " + f.children.map(function (c) { return c.name + " " + c.studentId + " " + c.father + " " + c.className; }).join(" ")).toLowerCase().indexOf(q) >= 0; }
  /* a family is listed under the class of each of its children */
  function inClass(f) { return !cls || f.children.some(function (c) { return c.className === cls; }); }
  function rank(c) { var i = ["Nursery", "LKG", "UKG"].indexOf(c); return i >= 0 ? i : 10 + (parseInt(c.replace(/\D/g, ""), 10) || 50); }
  function classes() { var n = {}; data.families.forEach(function (f) { f.children.forEach(function (c) { n[c.className] = 1; }); }); return Object.keys(n).sort(function (a, b) { return rank(a) - rank(b); }); }
  function family(phone) { return data.families.filter(function (f) { return f.phone === phone; })[0]; }

  function load() {
    return P.api("plList", [], { text: "Loading…" }).then(function (r) { data = r; render(); }).catch(function (e) {
      root.innerHTML = '<h1>Parent Logins</h1><p class="pl-err" role="alert">' + esc(e.message) + '</p><button class="pl-btn" id="plAgain">Try again</button>'; document.getElementById("plAgain").onclick = load;
    });
  }
  function render() {
    root.innerHTML = '<div class="pl-head"><h1>Parent Logins</h1><button class="pl-btn" id="plAll">' + icon(showAll ? "visibility_off" : "visibility") + (showAll ? "Hide passwords" : "Show passwords") + '</button></div><div class="pl-row"><select id="plClass" aria-label="Class"><option value="">All classes</option>' + classes().map(function (c) { return "<option" + (c === cls ? " selected" : "") + ">" + esc(c) + "</option>"; }).join("") + '</select><div class="pl-find">' + icon("search") + '<input type="search" id="plFind" placeholder="Name or mobile" aria-label="Search"></div></div><div class="pl-bar">' +
      VIEWS.map(function (v) { return '<button data-view="' + v[0] + '" aria-pressed="' + (v[0] === view) + '">' + v[1] + " " + data.families.filter(function (f) { return inClass(f) && (v[0] === "all" || state(f) === v[0]); }).length + "</button>"; }).join("") + '</div><div id="plList"></div>' +
      (data.noPhone.length ? '<div class="pl-note"><b>No mobile number:</b> ' + data.noPhone.map(function (c) { return esc(c.name) + " (" + esc(c.className) + ")"; }).join(", ") + "</div>" : "");
    var f = document.getElementById("plFind"); f.value = find; f.oninput = function () { find = f.value; list(); };
    document.getElementById("plClass").onchange = function () { cls = this.value; render(); };
    document.getElementById("plAll").onclick = function () { showAll = !showAll; seen = {}; render(); };
    Array.prototype.forEach.call(root.querySelectorAll("[data-view]"), function (b) { b.onclick = function () { view = b.getAttribute("data-view"); render(); }; });
    list();
  }
  function meta(f) {
    var m = [esc(f.phone)];
    if (f.locked) m.push('<span class="bad">Locked after wrong tries</span>');
    m.push(f.lastLogin ? "<b>Signed in " + when(f.lastLogin) + "</b>" : f.sentAt ? "Sent " + when(f.sentAt) : "Not sent");
    if (f.fathersDiffer) m.push('<span class="odd">Fathers: ' + f.children.map(function (c) { return esc(c.father || "not entered"); }).join(", ") + "</span>");
    return m.join(" · ");
  }
  function list() {
    var l = data.families.filter(function (f) { return inClass(f) && (find.trim() || view === "all" || state(f) === view) && hit(f); }), el = document.getElementById("plList");
    el.innerHTML = l.length ? l.map(function (f) {
      var on = showAll !== !!seen[f.phone], d = ' data-phone="' + esc(f.phone) + '"';
      return '<article class="pl-card"><div>' + f.children.map(function (c) { return '<div class="pl-kid">' + esc(c.name) + " <span>" + esc(c.className) + "</span></div>"; }).join("") + '<div class="pl-meta">' + meta(f) + "</div></div>" +
        (f.own ? '<div class="pl-code own">' + icon("verified_user") + "Parent’s own password</div>" : f.code ? '<div class="pl-code"><span>' + (on ? esc(f.code) : "••••••") + '</span><button data-act="show"' + d + ' aria-label="' + (on ? "Hide" : "Show") + ' password">' + icon(on ? "visibility_off" : "visibility") + "</button></div>" : '<div class="pl-code own">Please change it</div>') +
        '<div class="pl-acts">' + (f.locked ? '<button class="pl-btn" data-act="unlock"' + d + ">Unlock</button>" : "") + '<button class="pl-btn" data-act="change"' + d + ">Change</button>" +
        (f.code ? '<a class="pl-btn wa sq" data-act="send"' + d + ' target="_blank" rel="noopener" aria-label="Send on WhatsApp" title="Send on WhatsApp" href="https://wa.me/91' + esc(f.phone) + "?text=" + encodeURIComponent(message(f)) + '">' + icon("send") + "</a>" : "") + "</div></article>";
    }).join("") : '<div class="pl-note">Nothing here.</div>';
    Array.prototype.forEach.call(el.querySelectorAll("[data-act]"), function (b) { b.onclick = function () { ACT[b.getAttribute("data-act")](family(b.getAttribute("data-phone"))); }; });
  }
  function message(f) {
    return "Dear Parent,\n\nSee attendance, homework, marks and fees of " + f.children.map(function (c) { return c.name; }).join(" and ") + " on your phone.\n\nOpen: https://sapthagirischool.in/Portal/login.html#" + f.phone + "\n\nMobile: " + f.phone + "\nPassword: " + f.code + "\n\nYou can change the password after you sign in. Please do not share it.\n\n– Sapthagiri High School E/M";
  }
  function fail(e) { var d = dialog("<h3>Not saved</h3><p>" + esc(e.message) + '</p><div class="pl-acts" style="margin-top:16px"><button class="pl-btn">Close</button></div>'); d.querySelector("button").onclick = function () { d.close(); }; }
  function dialog(html) { var d = document.createElement("dialog"); d.className = "pl-dlg"; d.innerHTML = html; document.body.appendChild(d); d.addEventListener("close", function () { d.remove(); }); d.showModal(); return d; }
  function six() { var a = new Uint32Array(1); crypto.getRandomValues(a); return String(100000 + a[0] % 900000); }

  var ACT = {
    show: function (f) { seen[f.phone] = !seen[f.phone]; list(); },
    /* the link itself opens WhatsApp; this only remembers it */
    send: function (f) { P.api("plSent", [f.phone], { overlay: false }).then(function () { f.sentAt = new Date().toISOString(); render(); }).catch(fail); },
    unlock: function (f) { P.api("plUnlock", [f.phone], { text: "Unlocking…" }).then(load).catch(fail); },
    change: function (f) {
      var d = dialog("<h3>Change password</h3><p>" + f.children.map(function (c) { return esc(c.name); }).join(", ") + '</p><form><div class="pl-new"><input id="plNew" maxlength="20" autocomplete="off" aria-label="New password"><button type="button" class="pl-btn" id="plMix" aria-label="Another number">' + icon("refresh") + '</button></div><p class="pl-err" role="alert"></p><div class="pl-acts"><button type="button" class="pl-btn" id="plNo">Cancel</button><button class="pl-btn main" id="plYes">Save</button></div></form>');
      var i = d.querySelector("#plNew"), err = d.querySelector(".pl-err"), yes = d.querySelector("#plYes"); i.value = six(); i.select();
      d.querySelector("#plMix").onclick = function () { i.value = six(); }; d.querySelector("#plNo").onclick = function () { d.close(); };
      d.querySelector("form").onsubmit = function (e) {
        e.preventDefault(); var v = i.value.trim(); if (v.length < 6) { err.textContent = "At least 6 letters or numbers."; return; }
        yes.disabled = true; P.api("plSet", [f.phone, v], { overlay: false }).then(function () { d.close(); seen = {}; seen[f.phone] = !showAll; return load(); }).catch(function (x) { yes.disabled = false; err.textContent = x.message; });
      };
    }
  };
  load();
})();
