/* fln-flow.js — FLN Audit: the order of steps for one child. Pure logic, no screen and no network.
   Reading starts at the class level. If the child cannot read that text, the next text is chosen halfway between the
   highest step read so far and the lowest step failed, so the real level is found in two or three short tries. */
(function (root, make) {
  if (typeof module === "object" && module.exports) module.exports = make(); else root.FlnFlow = make();
})(this, function () {
  "use strict";
  function start(paper, v, now) {
    return { v: v, at: now, speak: [], read: {}, maths: [], step: { k: "speak", i: 0 }, back: [] };
  }
  function nextLevel(tries, expected) {
    var lo = 0, hi = expected + 1;
    tries.forEach(function (t) { if (t.pass) lo = Math.max(lo, t.level); else hi = Math.min(hi, t.level); });
    if (!tries.length) return expected;
    return hi - lo <= 1 ? 0 : Math.floor((lo + hi) / 2);
  }
  function openLang(s, paper, from) {
    for (var i = from; i < paper.langs.length; i++) {
      var l = paper.langs[i], lv = nextLevel(s.read[l] || [], paper.expected[l]);
      if (lv) { s.read[l] = s.read[l] || []; return { k: "read", l: l, level: lv }; }
    }
    return { k: "maths", i: 0 };
  }
  function item(s, paper) { return paper.versions[s.v].read[s.step.l][s.step.level - 1]; }
  /* Returns a new state; the old one is kept so a wrong tap can be taken back. */
  function answer(s, paper, a) {
    var n = JSON.parse(JSON.stringify(s)), st = n.step, prev = JSON.parse(JSON.stringify(s)); prev.back = [];
    n.back = s.back.concat([prev]).slice(-40);
    if (st.k === "speak") {
      n.speak[st.i] = a; n.step = st.i === 0 ? { k: "speak", i: 1 } : openLang(n, paper, 0);
    } else if (st.k === "read") {
      var it = item(s, paper), pass = a.mode !== "no" && a.missed.length <= it.limit;
      n.read[st.l].push({ level: st.level, missed: a.missed, mode: a.mode, pass: pass, ans: [] });
      n.step = pass && it.qa.length ? { k: "ask", l: st.l, level: st.level, i: 0 } : openLang(n, paper, paper.langs.indexOf(st.l));
    } else if (st.k === "ask") {
      var tries = n.read[st.l]; tries[tries.length - 1].ans[st.i] = a;
      n.step = st.i + 1 < item(s, paper).qa.length ? { k: "ask", l: st.l, level: st.level, i: st.i + 1 } : openLang(n, paper, paper.langs.indexOf(st.l));
    } else if (st.k === "maths") {
      n.maths[st.i] = a; n.step = st.i + 1 < paper.versions[s.v].maths.length ? { k: "maths", i: st.i + 1 } : { k: "done" };
    }
    return n;
  }
  function back(s) { var p = s.back[s.back.length - 1]; if (!p) return s; p = JSON.parse(JSON.stringify(p)); p.back = s.back.slice(0, -1); return p; }
  function payload(s, now) {
    var read = {}; Object.keys(s.read).forEach(function (l) { read[l] = s.read[l].map(function (t) { return { level: t.level, missed: t.missed, mode: t.mode, ans: t.ans }; }); });
    return { v: s.v, read: read, speak: s.speak, maths: s.maths, secs: Math.round((now - s.at) / 1000) };
  }
  return { start: start, answer: answer, back: back, item: item, payload: payload, nextLevel: nextLevel };
});
