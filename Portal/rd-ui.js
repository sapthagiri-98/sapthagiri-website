/* rd-ui.js — tiny shared helpers for the redesign pages (Management Home, My Work, Student). No data lives here. */
(function () {
  "use strict";
  var P = window.Portal, esc = P ? P.esc : function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var RD = {
    esc: esc,
    $: function (id) { return document.getElementById(id); },
    toast: function (m, ok) { var t = document.createElement("div"); t.className = "x-toast" + (ok === false ? " bad" : ""); t.textContent = m; document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3800); },
    badge: function (t, c) { return "<span class='x-badge " + (c || "") + "'>" + esc(t) + "</span>"; },
    cls: function (c) { return /^\d+$/.test(String(c)) ? "Class " + c : String(c == null ? "" : c); },
    money: function (n) { return "₹" + Number(n || 0).toLocaleString("en-IN"); },
    meter: function (v, exp) { return "<div class='rd-meter" + (exp ? " exp" : "") + "'><i style='width:" + Math.max(0, Math.min(100, Number(v) || 0)) + "%'></i></div>"; },
    na: function (reason) { return "<div class='x-empty rd-na'>Not available — " + esc(reason || "no data") + "</div>"; },
    how: function (formula, source) { return "<details class='rd-how'><summary>How is this calculated?</summary><div><b>Formula:</b> " + esc(formula) + "</div><div><b>Source:</b> " + esc(source) + "</div></details>"; },
    bars: function (pairs) { var mx = Math.max.apply(null, pairs.map(function (p) { return p[1]; }).concat([1])); return "<div class='rd-bars'>" + pairs.map(function (p) { return "<div style='height:" + Math.max(4, p[1] / mx * 100) + "%' title='" + esc(p[0] + ": " + p[1]) + "'><span>" + esc(p[0]) + " " + esc(p[1]) + "</span></div>"; }).join("") + "</div>"; },
    /* table with click-to-expand supporting records. rows: [{cells:[html…], detail:html}] */
    drill: function (cols, rows, emptyMsg) {
      if (!rows.length) return "<div class='x-empty'>" + esc(emptyMsg || "Nothing to show.") + "</div>";
      return "<div class='x-scroll'><table class='x-tbl rd-stack'><thead><tr>" + cols.map(function (c) { return "<th>" + esc(c) + "</th>"; }).join("") + "</tr></thead><tbody>" +
        rows.map(function (r, i) { return "<tr class='rd-clk' data-rd='" + i + "' tabindex='0'>" + r.cells.map(function (c, j) { return "<td data-l='" + esc(cols[j] || "") + "'>" + c + "</td>"; }).join("") + "</tr>" + (r.detail ? "<tr class='rd-det' style='display:none'><td colspan='" + cols.length + "'>" + r.detail + "</td></tr>" : ""); }).join("") + "</tbody></table></div><div class='x-muted'>Click a row to see the supporting records.</div>";
    },
    dlg: function (title, body, ok, cb) {
      var d = document.createElement("div"); d.className = "x-dlg";
      d.innerHTML = "<div><h3 style='margin:0 0 6px'>" + esc(title) + "</h3>" + body + "<div class='row'><button class='x-btn' data-x>Cancel</button><button class='x-btn primary' data-ok>" + esc(ok) + "</button></div></div>";
      document.body.appendChild(d);
      d.addEventListener("click", function (e) { if (e.target === d || (e.target.hasAttribute && e.target.hasAttribute("data-x"))) d.remove(); });
      d.querySelector("[data-ok]").addEventListener("click", function () { Promise.resolve(cb(d)).then(function () { d.remove(); }).catch(function (e) { RD.toast(e.message || String(e), false); }); });
    },
    /* async section loader with clear loading / error states */
    load: function (el, promise, paint) {
      el.innerHTML = "<div class='x-empty'>Loading…</div>";
      return promise.then(function (d) { paint(d); }).catch(function (e) { el.innerHTML = "<div class='x-empty'>" + esc((e && e.message) || e) + "</div>"; });
    }
  };
  document.addEventListener("click", function (e) { var tr = e.target.closest && e.target.closest("tr.rd-clk"); if (tr && tr.nextElementSibling && tr.nextElementSibling.classList.contains("rd-det")) { var d = tr.nextElementSibling; d.style.display = d.style.display === "none" ? "table-row" : "none"; } });
  document.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && e.target.classList && e.target.classList.contains("rd-clk")) { e.preventDefault(); e.target.click(); } });
  window.RD = RD;
})();
