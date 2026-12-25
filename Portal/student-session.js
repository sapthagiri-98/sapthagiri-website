/* student-session.js — sign-in, session and server calls for the Student / Parent portal.
   Kept apart from the staff session in portal.js: neither can be used in place of the other. */
(function () {
  "use strict";
  var KEY = "sp_session", CONFIG = window.PORTAL_CONFIG || {};
  var UNAVAILABLE = "Unable to reach the school server. Please check your internet connection and try again.";
  function read() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function get() {
    var s = read(); if (!s || !s.token) return null;
    if (!(Number(String(s.token).split(".")[1]) > Date.now())) { clear(); return null; }
    return s;
  }
  function clear() { try { localStorage.removeItem(KEY); } catch (e) {} }
  function call(fn, args) {
    return fetch(CONFIG.SUPABASE_SP_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (CONFIG.SUPABASE_ANON || ""), "apikey": CONFIG.SUPABASE_ANON || "", "x-session-token": (get() || {}).token || "" },
      body: JSON.stringify({ fn: fn, args: args || [] })
    }).then(function (r) { return r.json(); }).catch(function () { throw new Error(UNAVAILABLE); }).then(function (j) {
      if (j && j.ok) return j.data;
      var e = new Error((j && j.error) || UNAVAILABLE); e.signedOut = /sign in again/i.test(e.message); throw e;
    });
  }
  function save(r) { localStorage.setItem(KEY, JSON.stringify({ token: r.token, name: r.profile.name, id: r.profile.id, mustChange: !!r.mustChange, ownPassword: r.ownPassword, children: r.children })); return r; }
  function signIn(phone, password) {
    if (!String(phone || "").trim()) return Promise.reject(new Error("Please enter your mobile number."));
    if (!password) return Promise.reject(new Error("Please enter your password."));
    return call("spLogin", [String(phone).trim(), password]).then(save);
  }
  window.StudentSession = { get: get, clear: clear, call: call, signIn: signIn, save: save };

  /* login page: someone already signed in on this phone can carry on without typing again */
  var field = document.getElementById("studentField"), s = field && get();
  if (s) {
    var a = document.createElement("a");
    a.href = "student.html"; a.id = "studentContinue"; a.textContent = "Continue as " + s.name + " →";
    a.style.cssText = "display:block;margin-bottom:14px;padding:12px 14px;border-radius:12px;background:#fdf3f3;color:#8a1618;font-weight:700;font-size:14px";
    field.insertBefore(a, field.firstChild);
  }
})();
