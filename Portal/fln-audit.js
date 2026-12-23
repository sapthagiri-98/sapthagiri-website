/* fln-audit.js — FLN Audit (Foundational Literacy and Numeracy), Nursery to Class 9.
   #home · #class/<c> plan and student list · #mark/<c> mark the papers · #report/<c>[/<student>] · #school
   The question papers and all rules live in fln-api; this page only shows them and sends the answers. */
(function () {
  "use strict";
  var P = window.Portal, F = window.FlnFlow, esc = P.esc, ROOT;
  var SUB = { en: "English", te: "Telugu", hi: "Hindi", ma: "Maths" }, PT = { ok: "On track", mid: "Needs practice", low: "Needs help" }, SIGN = { ok: "✓", mid: "△", low: "✗" };
  var round = 0, cur = null, unsavedMarks = false;
  function api(fn, args) { return P.api(fn, args, { overlay: false }); }
  function $(s, el) { return (el || document).querySelector(s); }
  function ic(n) { return '<i class="material-icons">' + n + "</i>"; }
  function btn(act, text, kind, extra) { return '<button type="button" class="fl-btn ' + (kind || "") + '" data-a="' + act + '"' + (extra || "") + ">" + text + "</button>"; }
  function go(h) { if (location.hash === "#" + h) route(); else location.hash = h; }
  function dmy(d) { return d ? d.split("-").reverse().join("-") : ""; }
  function mins(n) { return n < 60 ? n + " min" : Math.floor(n / 60) + " h" + (n % 60 ? " " + n % 60 + " min" : ""); }
  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function lang(l) { return l === "te" ? ' lang="te"' : l === "hi" ? ' lang="hi"' : ""; }
  function busy(t) { ROOT.innerHTML = '<div class="fl-empty" role="status">' + esc(t || "Loading…") + "</div>"; }
  function fail(e) { ROOT.innerHTML = '<div class="fl-empty">' + esc(e.message || e) + "<div>" + btn("retry", "Try again") + btn("home", "All classes") + "</div></div>"; }
  function load(run, draw) { var h = location.hash; busy(); run().then(function (d) { if (location.hash === h) { draw(d); window.scrollTo(0, 0); } }).catch(function (e) { if (location.hash === h) fail(e); }); }

  /* ---- results that could not be sent (no network) stay on this device and are sent again later ---- */
  var KEEP = "fln.unsent", DRAFT = "fln.draft";
  function me() { return (P.Session.get() || {}).name || ""; }
  function unsent() { try { return JSON.parse(localStorage.getItem(KEEP)) || []; } catch (e) { return []; } }
  function setUnsent(a) { try { if (a.length) localStorage.setItem(KEEP, JSON.stringify(a)); else localStorage.removeItem(KEEP); } catch (e) { /* storage off */ } }
  function same(a, b) { return a.p.student === b.p.student && a.p.round === b.p.round; }
  function drop(x) { setUnsent(unsent().filter(function (u) { return !same(u, x); })); }
  function send(p) {
    var x = { who: me(), p: p }; setUnsent(unsent().filter(function (u) { return !same(u, x); }).concat([x]));
    return api("flnSaveOral", [p]).then(function (r) { drop(x); return r; });
  }
  function resend() {
    return unsent().filter(function (u) { return u.who === me(); }).reduce(function (c, u) { return c.then(function () { return send(u.p).catch(function () { /* still kept */ }); }); }, Promise.resolve());
  }
  function draft() { try { var d = JSON.parse(sessionStorage.getItem(DRAFT)); return d && d.who === me() ? d : null; } catch (e) { return null; } }
  function setDraft(d) { try { if (d) { d.who = me(); sessionStorage.setItem(DRAFT, JSON.stringify(d)); } else sessionStorage.removeItem(DRAFT); } catch (e) { /* storage off */ } }

  /* ================= all classes ================= */
  function home() {
    load(function () { return resend().then(function () { return api("flnHome", [round || null]); }); }, function (d) {
      if (!d.round) { ROOT.innerHTML = '<div class="fl-empty">No audit has been started yet.' + (d.admin ? "<div>" + btn("new", "Start an audit", "pri") + "</div>" : "") + "</div>"; return; }
      round = d.round.id;
      var st = d.classes.reduce(function (a, c) { return [a[0] + c.oral, a[1] + c.students]; }, [0, 0]);
      ROOT.innerHTML = '<div class="fl-head"><div><h1>FLN Audit</h1><p>Foundational Literacy and Numeracy · can every child read, write, understand and calculate at their class level?</p></div>' +
        '<div class="fl-tools"><label class="fl-pick">Audit <select id="flRound">' + d.rounds.map(function (r) { return '<option value="' + r.id + '"' + (r.id === round ? " selected" : "") + ">" + esc(r.name) + "</option>"; }).join("") + "</select></label>" +
        (d.admin ? btn("school", ic("summarize") + "School report") + btn("new", "New audit") : "") + "</div></div>" +
        (unsent().length ? '<div class="fl-note warn">' + plural(unsent().length, "result") + " could not be sent yet and " + (unsent().length === 1 ? "is" : "are") + " kept on this device. " + btn("retry", "Send now") + "</div>" : "") +
        '<div class="fl-sum"><b>' + st[0] + " of " + st[1] + "</b> students audited one by one" + (d.round.open ? "" : " · this audit is over, reports only") + "</div>" +
        '<div class="fl-grid">' + d.classes.map(function (c) {
          var pc = Math.round(100 * c.oral / c.students), full = c.oral === c.students && c.papers === c.papersOf;
          return '<div class="fl-card' + (c.teaches ? " off" : "") + '"><div class="fl-ct"><b>' + esc(c.label) + "</b><span>" + plural(c.students, "student") + "</span></div>" +
            '<div class="fl-bar" role="img" aria-label="' + pc + '% audited"><i style="width:' + pc + '%"></i></div>' +
            '<div class="fl-cs">' + (c.teaches ? "You teach this class, so another person must audit it." : full ? "Completed" : c.oral || c.papers ? c.oral + " of " + c.students + " audited" + (c.papers ? " · papers " + Math.round(100 * c.papers / c.papersOf) + "% marked" : "") : "Not started · about " + mins(c.minutes)) + "</div>" +
            (c.teaches ? "" : '<div class="fl-ca">' + (d.round.open ? btn("open", c.oral || c.papers ? "Continue" : "Start", full ? "" : "pri", ' data-c="' + c.cls + '"') : "") + (c.oral || c.papers ? btn("report", "Report", "", ' data-c="' + c.cls + '"') : "") + "</div>") + "</div>";
        }).join("") + "</div>" +
        '<details class="fl-det"><summary>What each class is expected to read</summary><div class="fl-scroll"><table class="fl-t"><thead><tr><th>Class</th><th>English</th><th>Telugu</th><th>Hindi</th></tr></thead><tbody>' + d.classes.map(function (c) {
          var e = {}; c.expect.forEach(function (x) { e[x[0]] = x[1]; });
          return "<tr><th>" + esc(c.label) + "</th>" + ["en", "te", "hi"].map(function (l) { return "<td>" + esc(e[l] || "Not taught") + "</td>"; }).join("") + "</tr>";
        }).join("") + "</tbody></table></div><p>Writing follows the same steps. Maths starts from the basics and goes up to the class level.</p></details>";
      $("#flRound").addEventListener("change", function () { round = +this.value; home(); });
    });
  }
  function newRound() {
    ROOT.innerHTML = '<div class="fl-panel fl-narrow"><h2>Start a new audit</h2><p>Every student is checked again with a different question paper. The present audit closes for new entries, and its reports stay available.</p><label>Name of the audit<input id="flName" maxlength="40" placeholder="For example, February 2027"></label><div class="fl-err" role="alert"></div><div class="fl-row">' + btn("newgo", "Start audit", "pri") + btn("home", "Cancel") + "</div></div>";
    $("#flName").focus();
  }

  /* ================= one class: plan and students ================= */
  function klass(c) {
    load(function () { return resend().then(function () { return api("flnClass", [round || null, c]); }); }, function (d) {
      cur = d; var s = d.students, done = s.filter(function (x) { return x.oral; }), left = s.length - done.length;
      var timed = done.filter(function (x) { return x.secs > 30; }), each = timed.length >= 3 ? timed.reduce(function (a, x) { return a + x.secs; }, 0) / timed.length / 60 : d.paper.minutes.each;
      var total = Math.round(d.paper.minutes.together + d.paper.minutes.each * s.length), cells = s.length * d.subs.length, marked = s.reduce(function (a, x) { return a + Object.keys(x.papers).length; }, 0), dr = draft();
      ROOT.innerHTML = '<div class="fl-head"><div>' + btn("home", ic("arrow_back") + "All classes", "link") + "<h1>" + esc(d.label) + "</h1><p>" + plural(s.length, "student") + " · about " + mins(total) + " in all" + (total > 80 ? ". To finish within an hour, two people can audit from step 2 on two phones; the results join automatically." : "") + "</p></div></div>" +
        '<ol class="fl-steps">' +
        '<li><div class="fl-sn">1</div><div class="fl-sb"><b>Writing, all together</b><span>About ' + d.paper.minutes.together + " min. You read aloud, every child writes on a sheet with name and roll number.</span></div>" + btn("together", "Start", marked ? "" : "pri") + "</li>" +
        '<li><div class="fl-sn">2</div><div class="fl-sb"><b>Reading, speaking and maths, one by one</b><span>' + (left ? done.length + " of " + s.length + " done · about " + mins(Math.max(1, Math.round(left * each))) + " left. Call each child to your phone or computer." : "All students are done.") + "</span></div>" + (left ? btn("next", done.length ? "Next student" : "Start", marked || done.length ? "pri" : "") : ic("check_circle")) + "</li>" +
        '<li><div class="fl-sn">3</div><div class="fl-sb"><b>Mark the papers</b><span>' + (marked === cells ? "All papers are marked." : Math.round(100 * marked / cells) + "% marked. This can be done after the class.") + "</span></div>" + btn("mark", marked === cells ? "View" : "Mark", !left && marked < cells ? "pri" : "") + "</li>" +
        '<li><div class="fl-sn">4</div><div class="fl-sb"><b>Report</b><span>For the class and for each student, ready to print.</span></div>' + btn("report", "Open", "", ' data-c="' + d.cls + '"' + (done.length || marked ? "" : " disabled")) + "</li></ol>" +
        '<h2 class="fl-h2">Students</h2><div class="fl-list">' + s.map(function (x, i) {
          var isDraft = dr && dr.round === d.round.id && dr.student === x.id && !x.oral;
          return '<div class="fl-li"><span class="fl-roll">' + (x.roll || "–") + "</span><b>" + esc(x.name) + '</b><span class="fl-st">' + (x.oral ? ic("check_circle") + "Done" : isDraft ? "Half done" : "") + "</span>" + btn("one", x.oral ? "Audit again" : isDraft ? "Continue" : "Start", x.oral ? "link" : "", ' data-i="' + i + '" aria-label="Audit ' + esc(x.name) + '"') + "</div>";
        }).join("") + "</div>";
    });
  }

  /* ================= full screen: shared shell ================= */
  var FULL = null;
  function full(cls) { close(); FULL = document.createElement("div"); FULL.className = "fl fl-full " + (cls || ""); FULL.setAttribute("role", "dialog"); FULL.setAttribute("aria-modal", "true"); document.body.appendChild(FULL); document.documentElement.classList.add("fl-lock"); return FULL; }
  function close() { if (FULL) { FULL.remove(); FULL = null; } document.documentElement.classList.remove("fl-lock"); document.onkeydown = null; }

  /* ---- step 1: dictation. Only the auditor sees this screen; answers are never shown here ---- */
  function together() {
    var list = [], el = full("dark"), i = -1;
    cur.paper.write.forEach(function (w) { w.items.forEach(function (t, n) { list.push({ sub: w.sub, n: n + 1, of: w.items.length, t: t }); }); });
    function draw() {
      var x = list[i], end = i >= list.length;
      el.innerHTML = '<div class="fl-top"><b>' + (x ? SUB[x.sub] + " · " + x.n + " of " + x.of : "Writing, all together") + "</b><span>" + ic("visibility_off") + "Keep this screen facing you</span>" + btn("x", "Close", "ghost") + "</div>" +
        '<div class="fl-mid">' + (i < 0 ? '<div class="fl-say"><h2>Before you start</h2><ol><li>Give every child one sheet of paper and seat them apart.</li><li>They write name, class and roll number at the top.</li><li>For each subject they write the subject name and number 1 to 5.</li><li>Read each item aloud twice, slowly. Do not spell it or help.</li></ol></div>'
          : end ? '<div class="fl-say"><h2>Collect all the sheets</h2><p>Next, call the students one by one. Mark the sheets later in step 3.</p></div>'
          : '<div class="fl-hint">' + (x.sub === "ma" ? esc(x.t.q) + ". Say it, or write only the sum on the board." : "Say this twice, slowly.") + '</div><div class="fl-big' + (x.t.show.length > 28 ? " long" : "") + '"' + lang(x.sub) + ">" + esc(x.t.show) + "</div>") + "</div>" +
        '<div class="fl-foot"><div class="fl-row">' + (i >= 0 ? btn("b", "Back", "ghost") : "") + btn("n", i < 0 ? "Start" : end ? "Finish" : "Next", "pri big") + "</div></div>";
    }
    el.onclick = function (e) { var b = e.target.closest("[data-a]"); if (!b) return; var a = b.getAttribute("data-a"); if (a === "x" || (a === "n" && i >= list.length)) { close(); return klass(cur.cls); } i += a === "n" ? 1 : -1; draw(); };
    document.onkeydown = function (e) { if (e.key === "ArrowRight" && i < list.length) { i++; draw(); } if (e.key === "ArrowLeft" && i >= 0) { i--; draw(); } };
    draw();
  }

  /* ---- step 2: one child. The child sees this screen, so wording stays neutral and answers stay hidden until asked for ---- */
  function child(i) {
    var who = cur.students[i], paper = cur.paper, dr = draft(), el = full(), missed = [], shown = false, tick = null;
    var s = dr && dr.round === cur.round.id && dr.student === who.id && !who.oral ? dr.s : F.start(paper, who.v, Date.now());
    var flow = ["Talk"].concat(paper.langs.map(function (l) { return SUB[l]; }), ["Maths"]);
    function at() { var k = s.step.k; return k === "speak" ? 0 : k === "maths" ? flow.length - 1 : k === "done" ? flow.length : 1 + paper.langs.indexOf(s.step.l); }
    function next(a) { s = F.answer(s, paper, a); missed = []; shown = false; if (s.step.k === "done") { setDraft({ round: cur.round.id, student: who.id, s: s }); return finish(); } setDraft({ round: cur.round.id, student: who.id, s: s }); draw(); }
    function words(it, l, tap) {
      var small = it.level >= 3;
      return '<div class="' + (small ? "fl-text" : it.words.length < 7 ? "fl-tiles six" : "fl-tiles") + '"' + lang(l) + ">" + it.words.map(function (w, n) { return tap ? '<button type="button" class="fl-w' + (missed.indexOf(n) >= 0 ? " on" : "") + '" data-w="' + n + '" aria-pressed="' + (missed.indexOf(n) >= 0) + '">' + esc(w) + "</button>" : '<span class="fl-w">' + esc(w) + "</span>"; }).join(small ? " " : "") + "</div>";
    }
    function key(a) { return shown ? '<div class="fl-key">' + ic("key") + "<span>" + esc(a) + "</span></div>" : ""; }
    function rw() { return '<div class="fl-row">' + btn("no", "Not correct", "big") + btn("yes", "Correct", "big") + "</div>" + (shown ? "" : btn("key", "Student has answered · show the answer", "link")); }
    function draw() {
      clearInterval(tick); var st = s.step, v = paper.versions[s.v], body, foot, tip;
      if (st.k === "speak") {
        var q = v.speak[st.i]; tip = "Ask in English. Any sensible answer is fine.";
        body = '<div class="fl-q">' + esc(q[0]) + "</div>" + key("For example: " + q[1]);
        foot = '<div class="fl-row">' + btn("s0", "No answer", "big") + btn("s1", "One word, or with help", "big") + btn("s2", "Full sentence", "big") + "</div>" + (shown ? "" : btn("key", "Show a sample answer", "link"));
      } else if (st.k === "read") {
        var it = F.item(s, paper); tip = it.level === 1 ? "Point to each letter. Tap a letter the child misses." : "Ask the child to read aloud. Tap each word read wrongly.";
        body = words(it, st.l, true);
        foot = '<div class="fl-row">' + btn("r-no", "Could not read", "big") + (it.level >= 3 ? btn("r-slow", "Read slowly", "big") : "") + btn("r-ok", it.level >= 3 ? "Read well" : "Finished", "big") + "</div>";
      } else if (st.k === "ask") {
        var r = F.item(s, paper), qa = r.qa[st.i]; tip = "Ask the question. The child may look at the text again.";
        body = words(r, st.l, false) + '<div class="fl-q sm"' + lang(st.l) + ">" + esc(qa[0]) + "</div>" + key(qa[1]); foot = rw();
      } else {
        var m = v.maths[st.i]; tip = m.q; body = '<div class="fl-big' + (m.show.length > 22 ? " long" : "") + '">' + esc(m.show) + "</div>" + key(m.a) + '<div class="fl-time" aria-hidden="true"><i></i></div>'; foot = rw();
      }
      el.innerHTML = '<div class="fl-top"><b>' + esc(who.name) + '</b><div class="fl-flow">' + flow.map(function (f, n) { return '<span class="' + (n < at() ? "done" : n === at() ? "now" : "") + '">' + esc(f) + "</span>"; }).join("") + "</div>" + btn("x", "Stop", "ghost") + "</div>" +
        '<div class="fl-mid"><div class="fl-hint">' + esc(tip) + "</div>" + body + '</div><div class="fl-foot">' + foot + (s.back.length ? btn("b", ic("undo") + "Go back one step", "link") : "") + "</div>";
      var bar = $(".fl-time i", el); if (bar) { void bar.offsetWidth; bar.style.width = "0"; }
    }
    function finish() {
      var p = F.payload(s, Date.now()); p.round = cur.round.id; p.cls = cur.cls; p.student = who.id;
      var rest = cur.students.map(function (x, n) { return n; }).filter(function (n) { return n !== i && !cur.students[n].oral; });
      var nx = rest.filter(function (n) { return n > i; })[0]; if (nx === undefined) nx = rest[0];
      function view(state, msg) {
        el.innerHTML = '<div class="fl-mid"><div class="fl-done">' + ic("sentiment_very_satisfied") + "<h2>Thank you, " + esc(who.name) + "!</h2><p>You may go back to your seat.</p></div></div>" +
          '<div class="fl-foot"><div class="fl-hint" role="status">' + esc(msg) + '</div><div class="fl-row">' + (state === "bad" ? btn("again", "Try again", "big") : "") + (nx === undefined ? btn("x2", "Finish", "pri big") : btn("x2", "Student list", "big") + btn("nx", "Call " + esc(cur.students[nx].name), "pri big")) + "</div>" + (state === "wait" ? btn("b", ic("undo") + "Go back one step", "link") : "") + "</div>";
      }
      function save() {
        view("wait", "Saving…");
        send(p).then(function () { who.oral = true; who.secs = p.secs; setDraft(null); if (FULL === el && s.step.k === "done") view("ok", "Saved."); })
          .catch(function (e) { if (FULL === el) view("bad", "Not sent yet: " + (e.message || e) + " The result is kept on this device."); });
      }
      s.save = save; s.nx = nx; save();
    }
    el.onclick = function (e) {
      var w = e.target.closest("[data-w]"); if (w) { var n = +w.getAttribute("data-w"), ix = missed.indexOf(n); if (ix >= 0) missed.splice(ix, 1); else missed.push(n); w.classList.toggle("on"); w.setAttribute("aria-pressed", ix < 0); return; }
      var b = e.target.closest("[data-a]"); if (!b) return; var a = b.getAttribute("data-a");
      if (a === "x") { close(); return klass(cur.cls); }
      if (a === "x2") { close(); return klass(cur.cls); }
      if (a === "nx") { var t = s.nx; setDraft(null); who.oral = true; return child(t); }
      if (a === "again") return s.save();
      if (a === "b") { s = F.back(s); missed = []; shown = false; return draw(); }
      if (a === "key") { shown = true; return draw(); }
      if (a[0] === "s" && a.length === 2) return next(+a[1]);
      if (a.slice(0, 2) === "r-") return next({ mode: a.slice(2), missed: missed.slice().sort(function (x, y) { return x - y; }) });
      if (a === "yes" || a === "no") return next(a === "yes");
    };
    if (s.step.k === "done") finish(); else draw();
  }

  /* ================= step 3: mark the papers ================= */
  function mark(c, sub) {
    load(function () { return api("flnClass", [round || null, c]); }, function (d) {
      cur = d; sub = sub || d.subs[0]; var dirty = {}, timer = null, sending = false;
      function status(t, bad) { var x = $(".fl-save"); if (x) { x.textContent = t; x.classList.toggle("bad", !!bad); } }
      function flush() {
        clearTimeout(timer); if (sending) return sending; if (!Object.keys(dirty).length) return Promise.resolve(); var g = dirty, s0 = sub; dirty = {}; status("Saving…");
        sending = api("flnSavePapers", [{ round: d.round.id, cls: d.cls, sub: s0, marks: Object.keys(g).map(function (id) { return { student: id, ok: g[id] }; }) }])
          .then(function () { sending = false; unsavedMarks = Object.keys(dirty).length > 0; status(unsavedMarks ? "Saving…" : "Saved"); return flush(); })
          .catch(function (e) { sending = false; Object.keys(g).forEach(function (id) { if (!dirty[id]) dirty[id] = g[id]; }); status("Not saved: " + (e.message || e) + " Tap here to try again.", true); });
        return sending;
      }
      ROOT.flush = flush;
      function row(x) {
        var m = x.papers[sub];
        return '<div class="fl-li mk" data-s="' + x.id + '"><span class="fl-roll">' + (x.roll || "–") + "</span><b>" + esc(x.name) + '</b><div class="fl-chips">' + [0, 1, 2, 3, 4].map(function (n) { return '<button type="button" class="' + (m ? (m[n] ? "ok" : "no") : "") + '" data-n="' + n + '" aria-label="Answer ' + (n + 1) + (m ? (m[n] ? ", right" : ", wrong") : ", not marked") + '">' + (n + 1) + "</button>"; }).join("") + '</div><span class="fl-sc">' + (m ? m.filter(Boolean).length + "/5" : "") + "</span>" + (m ? "" : btn("all", "All right")) + "</div>";
      }
      function draw() {
        var w = d.paper.write.filter(function (x) { return x.sub === sub; })[0], n = d.students.filter(function (x) { return x.papers[sub]; }).length;
        ROOT.innerHTML = '<div class="fl-head"><div>' + btn("open", ic("arrow_back") + esc(d.label), "link", ' data-c="' + d.cls + '"') + "<h1>Mark the papers</h1><p>Tap the answers that are wrong, or “All right”. Leave a child unmarked if there is no paper.</p></div></div>" +
          '<div class="fl-tabs" role="tablist">' + d.subs.map(function (x) { return '<button type="button" role="tab" aria-selected="' + (x === sub) + '" data-sub="' + x + '">' + SUB[x] + "</button>"; }).join("") + "</div>" +
          '<div class="fl-panel key"><b>' + (sub === "ma" ? "Answers" : "What you read aloud") + "</b><ol" + lang(sub) + ">" + w.items.map(function (t) { return "<li>" + esc(t.show) + (t.a && t.a !== t.show ? " <strong>" + esc(t.a) + "</strong>" : "") + "</li>"; }).join("") + "</ol>" + (sub === "ma" ? "" : "<p>A word must be spelt correctly. A sentence is right if it can be read clearly and has at most one small mistake.</p>") + "</div>" +
          '<div class="fl-marked"><span>' + n + " of " + d.students.length + ' marked</span><button type="button" class="fl-save" role="status">' + (d.round.open ? "" : "This audit is over") + '</button></div><div class="fl-list">' + d.students.map(row).join("") + "</div>";
      }
      function set(x, ok) { x.papers[sub] = ok; dirty[x.id] = ok; unsavedMarks = true; $('[data-s="' + x.id + '"]').outerHTML = row(x); $(".fl-marked span").textContent = d.students.filter(function (y) { return y.papers[sub]; }).length + " of " + d.students.length + " marked"; status("Saving…"); clearTimeout(timer); timer = setTimeout(flush, 700); }
      draw();
      ROOT.onmark = function (e) {
        var t = e.target.closest("[data-sub]"), li = e.target.closest("[data-s]"), n = e.target.closest("[data-n]");
        if (e.target.closest(".fl-save")) { flush(); return true; }
        if (t) { if (sending || Object.keys(dirty).length) { flush(); status("Saving. Please wait a moment.", true); return true; } sub = t.getAttribute("data-sub"); draw(); return true; }
        if (!li || !d.round.open) return !!li; var x = d.students.filter(function (y) { return y.id === li.getAttribute("data-s"); })[0];
        if (n) { var m = (x.papers[sub] || [true, true, true, true, true]).slice(); m[+n.getAttribute("data-n")] = !m[+n.getAttribute("data-n")]; set(x, m); }
        else if (e.target.closest('[data-a="all"]')) set(x, [true, true, true, true, true]);
        return true;
      };
    });
  }

  /* ================= reports ================= */
  function sheetHead(title, d, extra) {
    return '<header class="fl-rh"><img src="header-logo.png" alt="Sapthagiri High School"><div><h1>' + esc(title) + "</h1><p>FLN Audit · " + esc(d.round.name) + (extra ? " · " + extra : "") + "</p></div></header>";
  }
  function who(d) { return (d.from ? (d.from === d.to ? dmy(d.from) : dmy(d.from) + " to " + dmy(d.to)) : "") + (d.auditors.length ? " · Audited by " + esc(d.auditors.join(", ")) : ""); }
  function bars(rows) {
    return '<table class="fl-t fl-bt"><thead><tr><th>Subject</th><th>Checked</th><th class="n">On track</th><th class="n">Needs practice</th><th class="n">Needs help</th><th class="w" aria-hidden="true"></th></tr></thead><tbody>' + rows.map(function (r, i) {
      var t = r.ok + r.mid + r.low, first = !i || rows[i - 1].sub !== r.sub;
      return '<tr class="' + (first ? "f" : "") + '"><th>' + (first ? esc(r.sub) : "") + "</th><td>" + esc(r.part) + "</td>" + (t ? '<td class="n">' + r.ok + '</td><td class="n">' + r.mid + '</td><td class="n">' + r.low + '</td><td class="w"><div class="fl-sb3">' + ["ok", "mid", "low"].map(function (k) { return r[k] ? '<i class="' + k + '" style="flex:' + r[k] + '"></i>' : ""; }).join("") + "</div></td>" : '<td colspan="4" class="mut">Not checked yet</td>') + "</tr>";
    }).join("") + "</tbody></table>";
  }
  function legend() { return '<p class="fl-lg">' + ["ok", "mid", "low"].map(function (k) { return '<span class="fl-tn ' + k + '">' + SIGN[k] + "</span> " + PT[k]; }).join(" &nbsp; ") + " &nbsp; – not checked</p>"; }
  function bar(back, c, label) { return '<div class="fl-head fl-np"><div>' + btn(back, ic("arrow_back") + label, "link", c ? ' data-c="' + c + '"' : "") + '</div><div class="fl-tools">'; }

  function studentSheet(d, s) {
    var read = s.levels || {}, last = "";
    var gaps = Object.keys(read).map(function (l) { var m = read[l].missed; return m.length ? "<li><b>" + SUB[l] + " reading:</b> <span" + lang(l) + ">" + esc(m.join(" · ")) + "</span></li>" : ""; }).join("") +
      Object.keys(read).map(function (l) { return read[l].wrong.length ? "<li><b>" + SUB[l] + " questions not answered:</b> <span" + lang(l) + ">" + esc(read[l].wrong.join(" · ")) + "</span></li>" : ""; }).join("") +
      Object.keys(s.missedWriting).map(function (l) { return s.missedWriting[l].length ? "<li><b>" + SUB[l] + " writing:</b> <span" + lang(l) + ">" + esc(s.missedWriting[l].join(" · ")) + "</span></li>" : ""; }).join("") +
      s.skills.filter(function (k) { return k.wrong.length; }).map(function (k) { return "<li><b>Maths, " + esc(k.skill.toLowerCase()) + ":</b> " + k.wrong.map(function (w) { return esc(w.q) + " <em>(" + esc(w.a) + ")</em>"; }).join(" · ") + "</li>"; }).join("");
    var seen = s.oral || s.papers;
    return '<section class="fl-sheet">' + sheetHead("Student report", d, s.dates.length ? dmy(s.dates.slice().sort().pop()) : "") +
      '<div class="fl-id"><div><small>Name</small><b>' + esc(s.name) + "</b></div><div><small>Class</small><b>" + esc(d.label) + "</b></div><div><small>Roll No.</small><b>" + (s.roll || "–") + "</b></div></div>" +
      (!seen ? "<p>This student has not been audited yet.</p>" : '<table class="fl-t"><thead><tr><th>Subject</th><th>Checked</th><th>What we saw</th><th>Result</th></tr></thead><tbody>' + s.cells.map(function (c) { var f = c.sub !== last; last = c.sub; return '<tr class="' + (f ? "f" : "") + '"><th>' + (f ? esc(c.sub) : "") + "</th><td>" + esc(c.part) + "</td><td>" + esc(c.text) + "</td><td>" + (c.tone ? '<span class="fl-tn ' + c.tone + '">' + SIGN[c.tone] + "</span> " + PT[c.tone] : "–") + "</td></tr>"; }).join("") + "</tbody></table>" +
        (gaps ? '<h2>What was missed</h2><ul class="fl-gaps">' + gaps + "</ul>" : "") +
        "<h2>What to practise now</h2>" + (s.advice.length ? '<ul class="fl-gaps">' + s.advice.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ul>" : "<p>" + (s.cells.every(function (c) { return c.tone; }) ? "On track in everything checked. Keep reading every day." : "Nothing to correct in what has been checked so far.") + "</p>")) +
      '<div class="fl-sg"><span>Audited by: ' + esc(s.auditors.join(", ")) + "</span><span>Class teacher</span><span>Principal</span></div></section>";
  }
  function report(c, sid) {
    load(function () { return api("flnReport", [round || null, c]); }, function (d) {
      round = d.round.id; var one = sid && d.students.filter(function (s) { return s.id === sid; });
      if (sid) {
        var list = sid === "all" ? d.students.filter(function (s) { return s.oral || s.papers; }) : one;
        ROOT.innerHTML = bar("report", c, esc(d.label) + " report") + btn("print", ic("print") + "Print", "pri") + "</div></div>" + (list.length ? list.map(function (s) { return studentSheet(d, s); }).join("") : '<div class="fl-empty">No student has been audited yet.</div>'); return;
      }
      ROOT.innerHTML = bar("home", "", "All classes") + btn("allst", ic("groups") + "All student reports", "", ' data-c="' + c + '"') + btn("print", ic("print") + "Print", "pri") + "</div></div>" +
        '<section class="fl-sheet">' + sheetHead(d.label + " report", d, who(d)) +
        '<p class="fl-lead"><b>' + d.audited + " of " + d.total + "</b> students were audited one by one." + (d.audited < d.total ? " Not yet: " + esc(d.students.filter(function (s) { return !s.oral; }).map(function (s) { return s.name; }).join(", ")) + "." : "") + "</p>" + bars(d.count) +
        d.groups.map(function (g) { return g.steps.length ? '<div class="fl-grp"><h2>' + SUB[g.lang] + " reading groups</h2><table class=\"fl-t\"><tbody>" + g.steps.map(function (x) { return "<tr><th>" + esc(x.title) + (x.step >= g.expected ? "<small>class level</small>" : "") + '</th><td class="n">' + x.names.length + "</td><td>" + esc(x.names.join(", ")) + "</td></tr>"; }).join("") + "</tbody></table></div>" : ""; }).join("") +
        (d.skills.length ? '<div class="fl-grp"><h2>Maths skills</h2><table class="fl-t"><tbody>' + d.skills.map(function (k) { var p = Math.round(100 * k.right / k.asked); return "<tr><th>" + esc(k.skill) + '</th><td class="n">' + p + '% right</td><td class="w"><div class="fl-bar"><i style="width:' + p + '%"></i></div></td></tr>'; }).join("") + "</tbody></table></div>" : "") +
        '<div class="fl-grp"><h2>Every student</h2>' + legend() + '<div class="fl-scroll">' + matrix(d) + "</div></div></section>";
    });
  }
  function headCells(cells) {
    var g = []; cells.forEach(function (c) { var l = g[g.length - 1]; if (l && l[0] === c.sub) l[1]++; else g.push([c.sub, 1]); });
    return [g.map(function (x) { return '<th class="c f" colspan="' + x[1] + '">' + esc(x[0]) + "</th>"; }).join(""), cells.map(function (c, i) { return '<th class="c' + (!i || cells[i - 1].sub !== c.sub ? " f" : "") + '">' + esc(c.part).replace("Understanding", "Under&shy;standing") + "</th>"; }).join("")];
  }
  function matrix(d) {
    var h = headCells(d.count);
    return '<table class="fl-t fl-mx"><thead><tr><th rowspan="2">Student</th>' + h[0] + "</tr><tr>" + h[1] + "</tr></thead><tbody>" + d.students.map(function (s) {
      return '<tr><th><button type="button" data-a="st" data-c="' + d.cls + '" data-id="' + s.id + '">' + (s.roll ? s.roll + ". " : "") + esc(s.name) + "</button></th>" + s.cells.map(function (c, i) { return '<td class="c' + (!i || s.cells[i - 1].sub !== c.sub ? " f" : "") + '">' + (c.tone ? '<span class="fl-tn ' + c.tone + '" title="' + esc(c.text) + '">' + SIGN[c.tone] + "</span>" : "–") + "</td>"; }).join("") + "</tr>";
    }).join("") + "</tbody></table>";
  }
  function school() {
    load(function () { return api("flnSchool", [round || null]); }, function (d) {
      var cols = [], sum = {}, need = [], done = 0, all = 0;
      [["en", "English", ["read", "und", "speak", "write"]], ["te", "Telugu", ["read", "und", "write"]], ["hi", "Hindi", ["read", "und", "write"]], ["ma", "Maths", ["oral", "write"]]].forEach(function (s) { s[2].forEach(function (k) { cols.push({ key: s[0] + "." + k, sub: s[1], part: { read: "Reading", und: "Understanding", speak: "Speaking", write: s[0] === "ma" ? "On paper" : "Writing", oral: "Quick answers" }[k] }); }); });
      d.classes.forEach(function (c) { done += c.audited; all += c.total; c.count.forEach(function (x) { var t = x.ok + x.mid + x.low, o = sum[x.key] = sum[x.key] || [0, 0]; o[0] += x.ok; o[1] += t; if (t >= 5 && x.ok < t) need.push({ c: c.label, x: x, t: t, p: x.ok / t }); }); });
      need.sort(function (a, b) { return a.p - b.p || b.x.low - a.x.low; });
      function pc(a, t) { return t ? '<span class="fl-pc" style="--p:' + Math.round(100 * a / t) + '%">' + Math.round(100 * a / t) + "%</span>" : "–"; }
      var h = headCells(cols);
      ROOT.innerHTML = bar("home", "", "All classes") + btn("print", ic("print") + "Print", "pri") + "</div></div>" +
        '<section class="fl-sheet wide">' + sheetHead("School report", d, "") + '<p class="fl-lead"><b>' + done + " of " + all + "</b> students were audited one by one. Each figure is the share of the checked students who are on track for their own class.</p>" +
        (done || need.length ? '<div class="fl-scroll"><table class="fl-t fl-mx"><thead><tr><th rowspan="2">Class</th><th rowspan="2" class="c">Audited</th>' + h[0] + "</tr><tr>" + h[1] + "</tr></thead><tbody>" + d.classes.map(function (c) {
          var by = {}; c.count.forEach(function (x) { by[x.key] = x; });
          return '<tr><th><button type="button" data-a="report" data-c="' + c.cls + '">' + esc(c.label) + '</button></th><td class="c">' + c.audited + "/" + c.total + "</td>" + cols.map(function (k, i) { var x = by[k.key]; return '<td class="c' + (!i || cols[i - 1].sub !== k.sub ? " f" : "") + '">' + (x ? pc(x.ok, x.ok + x.mid + x.low) : "") + "</td>"; }).join("") + "</tr>";
        }).join("") + '<tr class="tot"><th>School</th><td class="c">' + done + "/" + all + "</td>" + cols.map(function (k, i) { var x = sum[k.key]; return '<td class="c' + (!i || cols[i - 1].sub !== k.sub ? " f" : "") + '">' + (x ? pc(x[0], x[1]) : "") + "</td>"; }).join("") + "</tr></tbody></table></div>" : '<div class="fl-empty">Nothing has been audited yet.</div>') +
        (need.length ? '<div class="fl-grp"><h2>Where help is needed first</h2><ol class="fl-gaps">' + need.slice(0, 5).map(function (n) { return "<li><b>" + esc(n.c) + ", " + esc(n.x.sub) + " " + esc(n.x.part.toLowerCase()) + ":</b> " + n.x.ok + " of " + n.t + " on track" + (n.x.low ? ", " + n.x.low + " need" + (n.x.low === 1 ? "s" : "") + " help" : "") + "</li>"; }).join("") + "</ol></div>" : "") + "</section>";
    });
  }

  /* ================= wiring ================= */
  function route() {
    close(); ROOT.onmark = null; $("#flPage").textContent = location.hash === "#school" ? "@media print{@page{size:A4 landscape}}" : ""; unsavedMarks = false; var h = location.hash.slice(1).split("/").map(decodeURIComponent);
    if (h[0] === "class" && h[1]) return klass(h[1]); if (h[0] === "mark" && h[1]) return mark(h[1]);
    if (h[0] === "report" && h[1]) return report(h[1], h[2]); if (h[0] === "school") return school(); home();
  }
  function click(e) {
    if (ROOT.onmark && ROOT.onmark(e)) return;
    var b = e.target.closest("[data-a]"); if (!b || b.disabled) return; var a = b.getAttribute("data-a"), c = b.getAttribute("data-c");
    if (unsavedMarks) { ROOT.flush().then(function () { if (!unsavedMarks) b.click(); }); return; }   // save first, then leave
    if (a === "home") go("home"); else if (a === "retry") route(); else if (a === "school") go("school"); else if (a === "open") go("class/" + c);
    else if (a === "report") go("report/" + c); else if (a === "allst") go("report/" + c + "/all"); else if (a === "st") go("report/" + c + "/" + b.getAttribute("data-id"));
    else if (a === "mark") go("mark/" + cur.cls); else if (a === "print") window.print(); else if (a === "new") newRound();
    else if (a === "newgo") { b.disabled = true; api("flnNewRound", [$("#flName").value]).then(function (r) { round = r.id; go("home"); }).catch(function (x) { b.disabled = false; $(".fl-err").textContent = x.message || x; }); }
    else if (a === "together") together(); else if (a === "one") child(+b.getAttribute("data-i"));
    else if (a === "next") { var n = cur.students.map(function (s, i) { return s.oral ? -1 : i; }).filter(function (i) { return i >= 0; })[0]; if (n !== undefined) child(n); }
  }
  function boot() {
    if (!P.bootPage("fln")) return; ROOT = document.getElementById("flRoot");
    var pg = document.createElement("style"); pg.id = "flPage"; document.head.appendChild(pg);
    ROOT.addEventListener("click", click); window.addEventListener("hashchange", route);
    window.addEventListener("beforeunload", function (e) { if (unsavedMarks) { e.preventDefault(); e.returnValue = ""; } });
    route();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
