/* Workspace layout controller for the overview page (#/).
   Owns: category switching (rail ⇄ tabs ⇄ workspaces), the right slide-out
   panel, the Filters popover, the off-canvas rail on small screens, the rail's
   page history and the collapsed time-range picker.
   View state persists in localStorage only — filters.js owns the URL hash.
   Charts measure their containers at render time, so every visibility change
   (workspace switch, diagnostic toggle) triggers renderAll() to repaint. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const overview = $("page-overview");
  if (!overview) return;

  const CATS = ["overview", "fleet", "live", "routing", "memory", "conv"];
  const LABELS = { overview: "Overview", fleet: "Fleet", live: "Live ops", routing: "Routing & roles", memory: "Memory & KV", conv: "Conversations" };
  const LS_KEY = "hermesMetricsWorkspace";
  const HIST_KEY = "hermesMetricsHistory";

  function repaint() {
    if (typeof renderAll === "function") renderAll();
  }

  /* ---------- category switching ---------- */
  function go(cat, skipRender) {
    if (!CATS.includes(cat)) cat = "overview";
    // On Benchmark/Events: remember the choice and route back to the overview
    // hash; main.js syncRoute then calls restore(), which lands here again.
    const page = document.body.dataset.page;
    if (page && page !== "overview") {
      try { localStorage.setItem(LS_KEY, cat); } catch (e) {}
      location.hash = typeof lastOverviewHash === "string" ? lastOverviewHash : "#/";
      return;
    }
    overview.querySelectorAll(".ws-nav a[data-cat]").forEach(a =>
      a.classList.toggle("on", a.dataset.cat === cat));
    overview.querySelectorAll(".workspace").forEach(w =>
      w.classList.toggle("on", w.dataset.ws === cat));
    const crumb = $("wscrumb");
    if (crumb) crumb.textContent = LABELS[cat] || "Overview";
    try { localStorage.setItem(LS_KEY, cat); } catch (e) {}
    pushHist(cat);
    if (!skipRender) repaint();
  }

  /* ---------- page history (most recent first, current view on top) ---------- */
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem(HIST_KEY)) || []; } catch (e) {}
  if (!Array.isArray(hist)) hist = [];
  hist = hist.filter(h => h && CATS.includes(h.cat));
  function ago(t) {
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return "just now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return Math.floor(s / 86400) + "d ago";
  }
  function renderHist() {
    const ul = $("wshist");
    if (!ul) return;
    ul.textContent = "";
    if (!hist.length) {
      const li = document.createElement("li");
      li.className = "ws-hist-empty";
      li.textContent = "No pages visited yet";
      ul.appendChild(li);
      return;
    }
    hist.forEach((h, i) => {
      const li = document.createElement("li");
      if (i === 0) li.className = "cur";
      const a = document.createElement("a");
      a.href = "#/";
      a.dataset.hist = h.cat;
      const v = document.createElement("span"); v.className = "v"; v.textContent = LABELS[h.cat];
      const t = document.createElement("span"); t.className = "t"; t.textContent = i === 0 ? "current" : ago(h.t);
      a.append(v);
      if (h.r) { const r = document.createElement("span"); r.className = "r"; r.textContent = h.r; a.append(r); }
      a.append(t);
      li.appendChild(a);
      ul.appendChild(li);
    });
  }
  function pushHist(cat) {
    const on = document.querySelector("#rangesel button.on");
    const r = on ? on.textContent.trim() : "";
    if (hist[0] && hist[0].cat === cat) Object.assign(hist[0], { t: Date.now(), r });
    else hist.unshift({ cat, t: Date.now(), r });
    hist = hist.slice(0, 8);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch (e) {}
    renderHist();
  }
  const histList = $("wshist");
  if (histList) histList.addEventListener("click", ev => {
    const a = ev.target.closest("a[data-hist]");
    if (!a) return;
    ev.preventDefault();
    go(a.dataset.hist);
    railToggle(false);
  });
  const histClear = $("wshistclear");
  if (histClear) histClear.addEventListener("click", () => {
    hist = [];
    try { localStorage.removeItem(HIST_KEY); } catch (e) {}
    renderHist();
  });

  overview.querySelectorAll("[data-cat]").forEach(el => {
    el.addEventListener("click", ev => {
      ev.preventDefault();           // keep filters.js hash state untouched
      go(el.dataset.cat);
      railToggle(false);
    });
  });

  /* ---------- diagnostic <details> toggle → repaint charts ---------- */
  overview.querySelectorAll(".workspace details").forEach(d => {
    d.addEventListener("toggle", () => { if (d.open) repaint(); });
  });

  /* Buttons inside a <summary> (help, heartbeat toggle, CSV export) must not
     collapse/expand the card — cancel the summary's activation behavior. */
  overview.querySelectorAll(".workspace details.card > summary").forEach(s => {
    s.addEventListener("click", ev => {
      if (ev.target.closest("button")) ev.preventDefault();
    });
  });

  /* ---------- Filters + settings popovers ---------- */
  [["wsfilterwrap", "wsfilterbtn"], ["wssetwrap", "wssetbtn"]].forEach(([w, b]) => {
    const popwrap = $(w), popbtn = $(b);
    if (!popwrap || !popbtn) return;
    popbtn.addEventListener("click", ev => {
      ev.stopPropagation();
      const open = popwrap.classList.toggle("open");
      popbtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("click", ev => {
      if (!popwrap.contains(ev.target)) {
        popwrap.classList.remove("open");
        popbtn.setAttribute("aria-expanded", "false");
      }
    });
  });

  /* ---------- right slide-out panel ---------- */
  const panel = $("wspanel"), scrim = $("wsscrim");
  function panelOpen(open) {
    if (!panel) return;
    panel.classList.toggle("open", open);
    if (scrim) scrim.classList.toggle("on", open);
  }
  const actbtn = $("wsact");
  if (actbtn) actbtn.addEventListener("click", () => panelOpen(!panel.classList.contains("open")));
  const pclose = $("wspclose");
  if (pclose) pclose.addEventListener("click", () => panelOpen(false));
  if (scrim) scrim.addEventListener("click", () => { panelOpen(false); railToggle(false); });
  if (panel) {
    panel.querySelectorAll(".ws-tabs button[data-pane]").forEach(b => {
      b.addEventListener("click", () => {
        panel.querySelectorAll(".ws-tabs button").forEach(x => x.classList.toggle("on", x === b));
        panel.querySelectorAll(".ws-pane").forEach(p =>
          p.classList.toggle("on", p.dataset.pane === b.dataset.pane));
      });
    });
  }

  /* ---------- off-canvas rail (mobile) ---------- */
  const rail = $("wsrail"), ham = $("wsham");
  function railToggle(open) {
    if (!rail) return;
    rail.classList.toggle("open", open);
    if (scrim) scrim.classList.toggle("nav", open);
  }
  if (ham) ham.addEventListener("click", () => railToggle(!rail.classList.contains("open")));

  /* ---------- collapsed time-range picker ----------
     Only the active range shows; the first click expands the group and is
     swallowed here (capture phase) so filters.js only sees real choices. */
  const rangesel = $("rangesel");
  function rangeOpen(open) {
    if (!rangesel) return;
    rangesel.classList.toggle("collapsed", !open);
    rangesel.querySelectorAll("button").forEach(b => {
      b.tabIndex = open || b.classList.contains("on") ? 0 : -1;
    });
  }
  if (rangesel) {
    rangesel.addEventListener("click", ev => {
      if (!ev.target.closest("button")) return;
      if (rangesel.classList.contains("collapsed")) {
        ev.stopPropagation();
        rangeOpen(true);
      } else {
        setTimeout(() => rangeOpen(false));   // after filters.js moves .on
      }
    }, true);
    document.addEventListener("click", ev => {
      if (!rangesel.contains(ev.target)) rangeOpen(false);
    });
    rangeOpen(false);
  }

  /* filters.js moves the .on marker when applying hash state; if the picker
     is collapsed at that moment the roving tabIndex would stay on the old
     button — resync keeps the visible button keyboard-reachable. */
  function rangeResync() {
    if (!rangesel || !rangesel.classList.contains("collapsed")) return;
    rangesel.querySelectorAll("button").forEach(b => {
      b.tabIndex = b.classList.contains("on") ? 0 : -1;
    });
  }

  /* ---------- escape closes panel + rail + range picker ---------- */
  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape") { panelOpen(false); railToggle(false); rangeOpen(false); }
  });

  /* ---------- restore last workspace ---------- */
  let saved = "overview";
  try { saved = localStorage.getItem(LS_KEY) || "overview"; } catch (e) {}
  go(saved, true);   // no repaint here; main.js renders at boot
  window.HermesWorkspace = {
    restore() {
      let cat = "overview";
      try { cat = localStorage.getItem(LS_KEY) || "overview"; } catch (e) {}
      go(cat);
    },
    rangeResync,
  };
})();
