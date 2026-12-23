/* =========================================================================
   hall-tickets.js — Examinations Management › Hall Tickets
   Prints four hall tickets on each A4 landscape sheet (cut into quarters).
   Ticked classes run on continuously, so only the very last sheet can have
   empty quarters. Read-only: uses the exam schedule and the class roster.
   The principal's signature is kept in this browser only (never uploaded).
   ========================================================================= */
(function (root, factory) {
  "use strict";
  var m = factory(root);
  if (typeof module === "object" && module.exports) module.exports = m;
  root.HallTickets = m;
})(typeof globalThis !== "undefined" ? globalThis : this, function (root) {
  "use strict";

  var PER_SHEET = 4, SIGN_KEY = "sapthagiri.hallTicket.principalSign";
  var JSPDF_URL = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
  var EXAMS = [
    ["FA-1", "Formative Assessment 1"], ["FA-2", "Formative Assessment 2"], ["SA-1", "Summative Assessment 1"],
    ["FA-3", "Formative Assessment 3"], ["MT", "Mid Term Examination"], ["FA-4", "Formative Assessment 4"], ["SA-2", "Summative Assessment 2"]
  ];
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  /* ---------------- pure helpers ---------------- */
  // Class tests, revision tests etc. return "" on purpose: they have no hall ticket.
  function examKey(name) {
    var s = String(name || "").trim(), m;
    if ((m = s.match(/^(?:formative\s*assessment|fa)[\s-]*([1-4])\b/i))) return "FA-" + m[1];
    if ((m = s.match(/^(?:summative\s*assessment|sa)[\s-]*([12])\b/i))) return "SA-" + m[1];
    return /^mid[\s.\-]*term/i.test(s) ? "MT" : "";
  }
  function classRank(c) {
    var s = String(c).toUpperCase(), i = ["NURSERY", "LKG", "UKG"].indexOf(s), m = s.match(/\d+/);
    return i >= 0 ? i : (m ? 10 + Number(m[0]) : 99);
  }
  function classLabel(c) {
    var s = String(c).trim();
    if (/^\d+$/.test(s)) return "Class " + s;
    return /^nursery$/i.test(s) ? "Nursery" : s.toUpperCase();
  }
  function dateParts(iso) {
    var m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return { date: "", day: "" };
    return { date: m[3] + "-" + m[2] + "-" + m[1], day: DAYS[new Date(+m[1], +m[2] - 1, +m[3]).getDay()] };
  }
  // schedule rows -> { "6": [{subject, date, day, iso}], ... } in date order
  function papersByClass(rows, key) {
    var out = {}, seen = {};
    (rows || []).forEach(function (r) {
      if (examKey(r.examName) !== key || !r.subject) return;
      var c = String(r.grade), id = c + "|" + String(r.subject).toLowerCase() + "|" + (r.date || "");
      if (seen[id]) return;
      seen[id] = true;
      var p = dateParts(r.date);
      (out[c] = out[c] || []).push({ subject: String(r.subject), iso: r.date || "", date: p.date, day: p.day });
    });
    Object.keys(out).forEach(function (c) {
      out[c].sort(function (a, b) { return (a.iso || "9999").localeCompare(b.iso || "9999") || a.subject.localeCompare(b.subject); });
    });
    return out;
  }
  function sheets(n) { return Math.ceil(n / PER_SHEET); }
  function blanks(n) { return sheets(n) * PER_SHEET - n; }
  // counts: [{cls, n, on}] -> totals, sheets saved by clubbing, and which one extra class fills the last sheet best
  function plan(counts) {
    var on = counts.filter(function (c) { return c.on; });
    var total = on.reduce(function (s, c) { return s + c.n; }, 0);
    var separate = on.reduce(function (s, c) { return s + sheets(c.n); }, 0);
    var gap = blanks(total);
    var tips = !gap ? [] : counts.filter(function (c) { return !c.on && c.n > 0 && blanks(total + c.n) < gap; })
      .map(function (c) { return { cls: c.cls, n: c.n, blanks: blanks(total + c.n) }; })
      .sort(function (a, b) { return a.blanks - b.blanks || classRank(a.cls) - classRank(b.cls); }).slice(0, 3);
    return { total: total, sheets: sheets(total), blanks: gap, saved: separate - sheets(total), tips: tips };
  }

  /* ---------------- PDF ---------------- */
  function fit(doc, text, size, width) {
    doc.setFontSize(size);
    while (size > 6 && doc.getTextWidth(text) > width) doc.setFontSize(size -= 0.5);
  }
  function drawTicket(doc, x, y, t, art) {
    var L = x + 7, R = x + 141.5, W = R - L, top = y + 7, bottom = y + 98;
    doc.setDrawColor(0); doc.setTextColor(0);
    doc.setLineWidth(0.45); doc.rect(L, top, W, bottom - top);

    // header: logo with the school name, then exam name and HALL TICKET
    if (art.logo) doc.addImage(art.logo.data, "JPEG", L + 3, top + 2.4, 62, 62 * art.logo.h / art.logo.w, "schoolLogo", "FAST");
    doc.setFont("helvetica", "bold");
    fit(doc, t.exam.toUpperCase(), 10.5, 60);
    doc.text(t.exam.toUpperCase(), R - 3, top + 6.4, { align: "right" });
    doc.setFillColor(0); doc.rect(R - 35, top + 8.6, 32, 5.6, "F");
    doc.setTextColor(255); doc.setFontSize(9.5);
    doc.text("HALL TICKET", R - 19, top + 12.6, { align: "center" });
    doc.setTextColor(0);

    // student
    var iy = top + 17;
    doc.setLineWidth(0.45); doc.line(L, iy, R, iy);
    [["NAME", t.name, L + 3, 78], ["CLASS", t.classLabel, L + 88, 20], ["ROLL NO.", t.roll, L + 114, 18]].forEach(function (f) {
      doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.text(f[0], f[2], iy + 3.6);
      doc.setFont("helvetica", "bold"); fit(doc, f[1], 11.5, f[3]); doc.text(f[1], f[2], iy + 8.4);
    });
    doc.setLineWidth(0.2); doc.line(L + 85, iy, L + 85, iy + 10.5); doc.line(L + 111, iy, L + 111, iy + 10.5);

    // timetable
    var ty = iy + 10.5, foot = 14, head = 6, cols = [0, 25, 50, 88, W];
    var rh = Math.min(7.6, (bottom - foot - ty - head) / Math.max(1, t.papers.length));
    var end = ty + head + rh * t.papers.length;
    doc.setLineWidth(0.45); doc.line(L, ty, R, ty);
    doc.setFont("helvetica", "bold"); doc.setFontSize(8);
    ["Date", "Day", "Subject", "Invigilator's Signature"].forEach(function (h, i) { doc.text(h, L + cols[i] + 3, ty + 4.2); });
    doc.line(L, ty + head, R, ty + head);
    var fs = Math.min(9.5, rh * 1.75);
    t.papers.forEach(function (p, i) {
      var by = ty + head + rh * i, b = by + rh / 2 + fs * 0.125;
      doc.setFont("helvetica", "normal"); doc.setFontSize(fs);
      doc.text(p.date, L + 3, b); doc.text(p.day, L + cols[1] + 3, b);
      doc.setFont("helvetica", "bold"); fit(doc, p.subject, fs, 33); doc.text(p.subject, L + cols[2] + 3, b);
      doc.setLineWidth(0.2); doc.line(L, by + rh, R, by + rh);
    });
    doc.setLineWidth(0.2);
    [1, 2, 3].forEach(function (i) { doc.line(L + cols[i], ty, L + cols[i], end); });

    // principal
    if (art.sign) {
      var s = Math.min(34 / art.sign.w, 8.6 / art.sign.h), sw = art.sign.w * s, sh = art.sign.h * s;
      doc.addImage(art.sign.data, "PNG", R - 21 - sw / 2, bottom - 4.6 - sh, sw, sh, "principalSign", "FAST");
    }
    doc.setFont("helvetica", "bold"); doc.setFontSize(8.5);
    doc.text("Principal", R - 21, bottom - 1.8, { align: "center" });
  }
  function buildPdf(JsPDF, tickets, art, title) {
    var doc = new JsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
    doc.setProperties({ title: title });
    tickets.forEach(function (t, i) {
      var q = i % PER_SHEET;
      if (i && !q) doc.addPage();
      if (!q) {   // cutting guides
        doc.setDrawColor(150); doc.setLineWidth(0.15); doc.setLineDashPattern([1.5, 1.5], 0);
        doc.line(148.5, 0, 148.5, 210); doc.line(0, 105, 297, 105);
        doc.setLineDashPattern([], 0);
      }
      drawTicket(doc, (q % 2) * 148.5, q > 1 ? 105 : 0, t, art || {});
    });
    return doc;
  }

  /* ---------------- browser helpers ---------------- */
  function loadJsPdf() {
    if (root.jspdf && root.jspdf.jsPDF) return Promise.resolve(root.jspdf.jsPDF);
    return new Promise(function (ok, bad) {
      var s = document.createElement("script");
      s.src = JSPDF_URL;
      s.onload = function () { root.jspdf && root.jspdf.jsPDF ? ok(root.jspdf.jsPDF) : bad(new Error("The PDF tool did not load. Please try again.")); };
      s.onerror = function () { s.remove(); bad(new Error("The PDF tool could not be downloaded. Check the internet connection and try again.")); };
      document.head.appendChild(s);
    });
  }
  function loadImage(src) {
    return new Promise(function (ok, bad) {
      var i = new Image();
      i.onload = function () { ok(i); };
      i.onerror = function () { bad(new Error("That image could not be opened. Use a JPG or PNG file.")); };
      i.src = src;
    });
  }
  function canvas(w, h) {
    var c = document.createElement("canvas"); c.width = w; c.height = h;
    var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h);
    return { c: c, g: g };
  }
  // Only the emblem and school name of the letterhead logo (without the phone/address line).
  function loadLogo() {
    return loadImage("logo-full.jpg").then(function (img) {
      var o = canvas(1240, 240);
      o.g.drawImage(img, 132, 32, 1653, 320, 0, 0, 1240, 240);
      return { data: o.c.toDataURL("image/jpeg", 0.92), w: 1240, h: 240 };
    });
  }
  // Turns a photo or scan of the signature into clean black ink on white and trims the empty paper around it.
  function inkOnly(px, w, h) {
    var lum = new Uint8Array(w * h), hist = new Array(256).fill(0), i, seen = 0, paper = 255;
    for (i = 0; i < lum.length; i++) { lum[i] = Math.round(0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2]); hist[lum[i]]++; }
    for (; paper > 0 && seen + hist[paper] < lum.length * 0.3; paper--) seen += hist[paper];
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (i = 0; i < lum.length; i++) {
      var d = Math.max(0, Math.min(1, (paper * 0.8 - lum[i]) / (paper * 0.25))), v = Math.round(255 * (1 - d));
      px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v; px[i * 4 + 3] = 255;
      if (d > 0.5) { var x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  function cleanSign(file) {
    var url = URL.createObjectURL(file);
    return loadImage(url).then(function (img) {
      var k = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      var o = canvas(w, h); o.g.drawImage(img, 0, 0, w, h);
      var d = o.g.getImageData(0, 0, w, h), box = inkOnly(d.data, w, h);
      if (!box) throw new Error("No signature was found in that image. Use a dark signature on plain white paper.");
      o.g.putImageData(d, 0, 0);
      var c = canvas(box.w, box.h); c.g.drawImage(o.c, -box.x, -box.y);
      return { data: c.c.toDataURL("image/png"), w: box.w, h: box.h };
    }).finally(function () { URL.revokeObjectURL(url); });
  }
  function readSign() {
    try { var s = JSON.parse(localStorage.getItem(SIGN_KEY) || "null"); return s && s.data && s.w && s.h ? s : null; } catch (e) { return null; }
  }

  /* ---------------- screen ---------------- */
  function mount(host, ctx) {
    var api = function (fn, args) { return ctx.api(fn, args, { overlay: false }); }, esc = ctx.esc, toast = ctx.toast;
    var st = { names: {}, key: "", papers: {}, classes: [], rosters: {}, sign: readSign(), run: 0, busy: false };
    var q = function (s) { return host.querySelector(s); };
    var title = function (key) { return EXAMS.filter(function (e) { return e[0] === key; })[0][1]; };

    host.innerHTML =
      '<div class="ht-panel"><p class="view-description" style="margin-top:0;">Four hall tickets print on each A4 sheet. Tick more than one class to continue them on the same sheets and save paper.</p>' +
      '<div class="ht-top"><div class="ex-field"><label for="htExam">Exam</label><select id="htExam" disabled><option value="">Loading…</option></select></div>' +
      '<div class="ht-sign"><span class="ht-signbox"></span><span class="ht-signact"></span><input type="file" accept="image/*" hidden></div></div>' +
      '<div class="ht-body"><div class="ex-empty"><i class="material-icons">confirmation_number</i>Choose an exam to see its classes.</div></div></div>';

    function drawSign() {
      q(".ht-signbox").innerHTML = st.sign ? '<img alt="Principal\'s signature" src="' + esc(st.sign.data) + '">' : "No principal signature yet";
      q(".ht-signact").innerHTML = '<button type="button" class="ex-abtn" data-a="pick"><i class="material-icons">upload</i> ' + (st.sign ? "Change" : "Upload signature") + "</button>" +
        (st.sign ? ' <button type="button" class="ex-abtn danger" data-a="drop">Remove</button>' : "");
    }
    q(".ht-signact").addEventListener("click", function (e) {
      var b = e.target.closest("[data-a]"); if (!b) return;
      if (b.getAttribute("data-a") === "pick") return q(".ht-sign input").click();
      try { localStorage.removeItem(SIGN_KEY); } catch (x) { /* storage off: nothing saved */ }
      st.sign = null; drawSign();
    });
    q(".ht-sign input").addEventListener("change", function () {
      var f = this.files[0]; this.value = ""; if (!f) return;
      cleanSign(f).then(function (s) {
        st.sign = s; drawSign();
        try { localStorage.setItem(SIGN_KEY, JSON.stringify(s)); toast("Signature saved on this computer.", "ok"); }
        catch (x) { toast("Signature added for now, but this browser could not save it.", "err"); }
      }).catch(function (x) { toast(x.message || String(x), "err"); });
    });
    drawSign();

    api("examGetScheduleFilters", []).then(function (f) {
      ((f && f.examNames) || []).forEach(function (n) { var k = examKey(n); if (k) (st.names[k] = st.names[k] || []).push(n); });
      q("#htExam").innerHTML = '<option value="">Select exam…</option>' + EXAMS.map(function (e) {
        return '<option value="' + e[0] + '"' + (st.names[e[0]] ? "" : " disabled") + ">" + e[1] + (st.names[e[0]] ? "" : " (not scheduled)") + "</option>";
      }).join("");
      q("#htExam").disabled = false;
    }).catch(function (e) { q(".ht-body").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; });

    q("#htExam").addEventListener("change", function () {
      var key = st.key = this.value, run = ++st.run;
      if (!key) { q(".ht-body").innerHTML = '<div class="ex-empty"><i class="material-icons">confirmation_number</i>Choose an exam to see its classes.</div>'; return; }
      q(".ht-body").innerHTML = '<div class="ex-loading"><i class="material-icons">sync</i><div style="margin-top:8px;">Loading classes…</div></div>';
      Promise.all(st.names[key].map(function (n) { return api("examGetScheduleTable", [n, ""]); })).then(function (all) {
        var papers = papersByClass([].concat.apply([], all.map(function (r) { return r || []; })), key);
        var list = Object.keys(papers).sort(function (a, b) { return classRank(a) - classRank(b); });
        return Promise.all(list.map(function (c) {
          if (st.rosters[c]) return null;
          return api("getHolisticStudents", [c, "FA-1", ""]).then(function (r) { st.rosters[c] = (r && r.rows) || []; }).catch(function () { /* shown as "could not load" */ });
        })).then(function () {
          if (run !== st.run) return;
          st.papers = papers;
          st.classes = list.map(function (c) { return { cls: c, n: (st.rosters[c] || []).length, on: false }; });
          drawClasses();
        });
      }).catch(function (e) { if (run === st.run) q(".ht-body").innerHTML = '<div class="ex-empty"><i class="material-icons">error_outline</i>' + esc(e.message || e) + "</div>"; });
    });

    function drawClasses() {
      q(".ht-body").innerHTML = '<div class="ht-classes">' + st.classes.map(function (c, i) {
        var p = st.papers[c.cls], miss = p.filter(function (x) { return !x.date; }).length;
        var note = !st.rosters[c.cls] ? "Students could not load" : !c.n ? "No students" : c.n + " students · " + p.length + " subjects";
        return '<label class="ht-class' + (c.n ? "" : " off") + '"><input type="checkbox" data-i="' + i + '"' + (c.n ? "" : " disabled") + "><span><b>" + esc(classLabel(c.cls)) + "</b><small>" + note + "</small>" +
          (miss ? '<small class="ht-miss">' + (miss === p.length ? "No dates set" : miss + " without a date") + "</small>" : "") + "</span></label>";
      }).join("") + '</div><button type="button" class="ex-abtn" data-a="all">Tick all classes</button><div class="ht-sum" aria-live="polite"></div>';
      drawSum();
    }
    function drawSum() {
      Array.prototype.forEach.call(host.querySelectorAll(".ht-class input"), function (b) {
        var on = st.classes[+b.getAttribute("data-i")].on; b.checked = on; b.closest(".ht-class").classList.toggle("on", on);
      });
      var can = st.classes.filter(function (c) { return c.n; });
      q("[data-a=all]").textContent = can.length && can.every(function (c) { return c.on; }) ? "Untick all" : "Tick all classes";
      var p = plan(st.classes), s = q(".ht-sum");
      if (!p.total) { s.innerHTML = '<div class="ht-line">Tick the classes to print.</div>'; return; }
      var filled = PER_SHEET - p.blanks;
      s.innerHTML = '<div class="ht-line"><b>' + p.total + " hall ticket" + (p.total > 1 ? "s" : "") + " on " + p.sheets + " sheet" + (p.sheets > 1 ? "s" : "") + "</b>" +
        (p.saved > 0 ? " · saves " + p.saved + " sheet" + (p.saved > 1 ? "s" : "") + " compared with printing each class separately" : "") + "</div>" +
        '<div class="ht-line' + (p.blanks > 1 ? " warn" : "") + '">' + (p.blanks ? "The last sheet has only " + filled + " of 4 hall tickets." : "Every sheet is full. No paper is wasted.") + "</div>" +
        (p.tips.length ? '<div class="ht-tips"><span>Fill it by adding:</span>' + p.tips.map(function (t) {
          return '<button type="button" class="ex-abtn" data-add="' + esc(t.cls) + '">+ ' + esc(classLabel(t.cls)) + " (" + (t.blanks ? (PER_SHEET - t.blanks) + " of 4 on last sheet" : "last sheet full") + ")</button>";
        }).join("") + "</div>" : "") +
        '<button type="button" class="btn btn-success" data-a="print" style="width:auto;padding:11px 20px;margin-top:12px;"' + (st.busy ? " disabled" : "") + '><i class="material-icons" style="color:#fff;">print</i> Print hall tickets</button>';
    }
    q(".ht-body").addEventListener("change", function (e) {
      if (!e.target.matches("[data-i]")) return;
      st.classes[+e.target.getAttribute("data-i")].on = e.target.checked; drawSum();
    });
    q(".ht-body").addEventListener("click", function (e) {
      var b = e.target.closest("[data-add],[data-a]"); if (!b) return;
      var add = b.getAttribute("data-add");
      if (add) st.classes.forEach(function (c) { if (c.cls === add) c.on = true; });
      else if (b.getAttribute("data-a") === "all") {
        var can = st.classes.filter(function (c) { return c.n; }), to = !can.every(function (c) { return c.on; });
        can.forEach(function (c) { c.on = to; });
      } else return print();
      drawSum();
    });

    function print() {
      if (st.busy) return;
      var exam = title(st.key), tickets = [];
      st.classes.forEach(function (c) {
        if (c.on) st.rosters[c.cls].forEach(function (s) {
          tickets.push({ exam: exam, name: String(s.name || ""), classLabel: classLabel(c.cls).replace(/^Class /, ""), roll: s.roll ? String(s.roll) : "", papers: st.papers[c.cls] });
        });
      });
      // Opened during the click so the browser does not block it; the PDF is loaded into it when ready.
      var win = root.open("", "_blank");
      if (win) win.document.write('<title>Hall tickets</title><p style="font:16px sans-serif;padding:32px">Preparing hall tickets…</p>');
      st.busy = true; drawSum();
      Promise.all([loadJsPdf(), loadLogo()]).then(function (r) {
        var doc = buildPdf(r[0], tickets, { logo: r[1], sign: st.sign }, "Hall Tickets - " + exam);
        if (win && !win.closed) { doc.autoPrint(); win.location.href = doc.output("bloburl"); }
        else { doc.save("Hall Tickets - " + exam + ".pdf"); toast("The PDF was downloaded because the browser blocked the new tab.", "ok"); }
      }).catch(function (e) { if (win) win.close(); toast(e.message || String(e), "err"); })
        .finally(function () { st.busy = false; if (st.classes.length && q(".ht-sum")) drawSum(); });
    }
  }

  return { mount: mount, examKey: examKey, papersByClass: papersByClass, plan: plan, classLabel: classLabel, inkOnly: inkOnly, buildPdf: buildPdf };
});
