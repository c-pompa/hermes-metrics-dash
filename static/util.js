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
/* Interpolated quantile over a numeric sample (p50/p95 latency per model). */
function quantile(values, q) {
  const a = values.filter(v => v != null && Number.isFinite(Number(v))).map(Number).sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = (a.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return a[base + 1] !== undefined ? a[base] + rest * (a[base + 1] - a[base]) : a[base];
}
const fmtDateShort = ts => new Date(ts*1000).toLocaleString([], {month:"short", day:"numeric", hour:"2-digit", minute:"2-digit"});
const fmtDayShort = ts => new Date(ts*1000).toLocaleString([], {month:"short", day:"numeric"});
/* Relative age ("4s ago" / "18m ago" / "6h ago" / "3d ago"); null → "never". */
function fmtAgo(ts, now = Date.now()/1000) {
  if (ts == null) return "never";
  const s = Math.max(0, now - ts);
  if (s < 90) return `${Math.round(s)}s ago`;
  if (s < 5400) return `${Math.round(s/60)}m ago`;
  if (s < 129600) return `${Math.round(s/3600)}h ago`;
  return `${Math.round(s/86400)}d ago`;
}
/* Load uptime for model chips ("up 3d" / "up 5h" / "up 12m"). */
function fmtUptime(since, now = Date.now()/1000) {
  const s = Math.max(0, now - since);
  if (s < 3600) return `up ${Math.max(1, Math.round(s/60))}m`;
  if (s < 86400) return `up ${Math.round(s/3600)}h`;
  return `up ${Math.round(s/86400)}d`;
}
const fmtBytes = n => n == null ? "?" : n >= 1e9 ? (n/1e9).toFixed(1)+" GB" : n >= 1e6 ? Math.round(n/1e6)+" MB" : n >= 1e3 ? Math.round(n/1e3)+" kB" : n+" B";
/* Small dollar amounts: $0.42 / $0.31 / $0.003 — trims noise, keeps precision. */
const fmtCost = n => n == null || !(n > 0) ? "–" : "$" + (n >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4))));
function csvCell(v) {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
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
