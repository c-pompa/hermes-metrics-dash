/* Hermes Metrics — shared DOM + formatting helpers (loads first). */
"use strict";

/* Apply the stored theme before first paint; the toggle itself is wired in filters.js. */
try { document.documentElement.dataset.theme = localStorage.getItem("hermesMetricsTheme") || "auto"; } catch (e) {}

const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmtInt = n => n == null ? "–" : Number(n).toLocaleString();
const fmtTok = n => n == null ? "–" : n >= 1e6 ? (n/1e6).toFixed(1)+"M" : n >= 1e4 ? Math.round(n/1e3)+"k" : n >= 1e3 ? (n/1e3).toFixed(1)+"k" : String(n);
const fmt1 = n => n == null ? "–" : Number(n).toFixed(1);
function fmtDuration(seconds) {
  if (seconds == null) return "–";
  const tenths = Math.round(Number(seconds) * 10);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)}s`;
  const minutes = Math.floor(tenths / 600);
  const remainder = (tenths % 600) / 10;
  return `${minutes}m ${remainder.toFixed(1)}s`;
}
const fmtTime = ts => new Date(ts*1000).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", second:"2-digit"});
const median = a => { if (!a.length) return null; const s=[...a].sort((x,y)=>x-y); const m=s.length>>1; return s.length%2 ? s[m] : (s[m-1]+s[m])/2; };
function shortSess(id) { return id ? String(id).slice(0, 22) : "?"; }
function setPressedState(control, pressed) {
  control.classList.toggle("on", pressed);
  control.setAttribute("aria-pressed", String(pressed));
}
function syncPressedGroup(group, activeControl) {
  for (const control of group.children) setPressedState(control, control === activeControl);
}
function focusKeyAttribute(scope, value) {
  return `data-focus-key="${esc(`${scope}:${value}`)}"`;
}
function captureFocusKey() {
  return document.activeElement?.dataset?.focusKey || null;
}
function restoreFocusKey(key) {
  if (!key) return false;
  const replacement = [...document.querySelectorAll("[data-focus-key]")]
    .find(control => control.dataset.focusKey === key);
  if (!replacement) return false;
  if (replacement.dataset.chartId) {
    const chartId = replacement.dataset.chartId;
    const marks = [...document.querySelectorAll(".chart-mark")]
      .filter(mark => mark.dataset.chartId === chartId);
    marks.forEach(mark => mark.setAttribute("tabindex", mark === replacement ? "0" : "-1"));
    chartRovingIndex.set(chartId, Number(replacement.dataset.pointIndex) || 0);
  }
  replacement.focus({ preventScroll: true });
  return true;
}
