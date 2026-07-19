/* Hermes Metrics — filter wiring, history refetch, feed sort, segmented controls. */
"use strict";

/* ---------- history refetch ---------- */
async function refetch() {
  const [a, b] = getWindow();
  const generation = ++refetchGeneration;
  const liveStart = liveSequence;
  if (activeHistoryRequest) activeHistoryRequest.abort();
  const controller = new AbortController();
  activeHistoryRequest = controller;
  historyState = "loading";
  updateConnectionStatus();
  try {
    const resp = await fetch(
      `/api/recent?from=${a}&to=${b}&limit=${MAXRECS}`,
      { signal: controller.signal }
    );
    if (generation !== refetchGeneration) return;
    if (!resp.ok) {
      let message = `history request failed (${resp.status})`;
      try {
        const detail = await resp.json();
        if (detail.error) message = detail.error;
      } catch (e) {}
      throw new Error(message);
    }
    const payload = await resp.json();
    if (generation !== refetchGeneration) return;
    if (!Array.isArray(payload.records)) throw new Error("history response did not contain records");
    const liveDuringFetch = liveBuffer
      .filter(entry => entry.sequence > liveStart)
      .map(entry => entry.record);
    replaceRecords([...payload.records, ...liveDuringFetch]);
    renderAll();
    historyState = "ok";
    updateConnectionStatus();
  } catch (error) {
    if (generation !== refetchGeneration || error.name === "AbortError") return;
    console.warn("Unable to load dashboard history", error);
    renderAll();
    historyState = "stale";
    updateConnectionStatus();
  } finally {
    if (generation === refetchGeneration) activeHistoryRequest = null;
  }
}
$("retryload").addEventListener("click", refetch);

/* ---------- feed sort ---------- */
function compareFeedRecords(a, b) {
  const { key, direction } = feedSort;
  let cmp;
  if (NUMERIC_SORTS.has(key)) {
    cmp = (Number(a[key]) || 0) - (Number(b[key]) || 0);
  } else {
    cmp = String(a[key] || "").localeCompare(String(b[key] || ""));
  }
  if (cmp) return direction === "asc" ? cmp : -cmp;
  if (key !== "ts" && a.ts !== b.ts) return (Number(b.ts) || 0) - (Number(a.ts) || 0);
  return stableRecordKey(a).localeCompare(stableRecordKey(b));
}
function sortedFeedRows(rs) {
  return rs
    .filter(r => !["subagent_stop", "host_stats", "pool_status"].includes(r.kind))
    .slice()
    .sort(compareFeedRecords);
}

/* ---------- filter state ---------- */
function refreshHostOptions() {
  const sel = $("hostsel");
  const hosts = [...new Set(records.map(r => r.host).filter(Boolean))].sort();
  const want = ['<option value="">all hosts</option>', ...hosts.map(h => `<option value="${esc(h)}">${esc(h)}</option>`)].join("");
  if (sel.dataset.built !== want) {
    sel.innerHTML = want;
    sel.dataset.built = want;
  }
  sel.value = hostFilter;
}
let lastFilterStatusKey = null;
function renderFilterChips() {
  const parts = [];
  const summaries = [];
  if (hostFilter) { summaries.push(`host ${hostFilter}`); parts.push(`<button class="chip fchip" type="button" data-clear="host" ${focusKeyAttribute("filter", "host")} title="Clear host filter">host: ${esc(hostFilter)} ✕</button>`); }
  if (textFilter) { summaries.push(`search ${textFilter.slice(0, 32)}`); parts.push(`<button class="chip fchip" type="button" data-clear="text" ${focusKeyAttribute("filter", "text")} title="Clear search filter">search: ${esc(textFilter)} ✕</button>`); }
  if (kindFilter) { summaries.push(`event ${KINDNAME[kindFilter] || kindFilter}`); parts.push(`<button class="chip fchip" type="button" data-clear="kind" ${focusKeyAttribute("filter", "kind")} title="Clear event filter">event: ${esc(KINDNAME[kindFilter] || kindFilter)} ✕</button>`); }
  if (errorsOnly) { summaries.push("errors only"); parts.push(`<button class="chip fchip" type="button" data-clear="errors" ${focusKeyAttribute("filter", "errors")} title="Clear errors-only filter">errors only ✕</button>`); }
  if (convoFilter) { summaries.push(`conversation ${(convoFilter.label || shortSess(convoFilter.root)).slice(0, 32)}`); parts.push(`<button class="chip fchip" type="button" data-clear="convo" ${focusKeyAttribute("filter", "convo")} title="Clear conversation filter">convo: ${esc(convoFilter.label || shortSess(convoFilter.root))} ✕</button>`); }
  if (modelFilter) { summaries.push(`model ${modelFilter.slice(0, 32)}`); parts.push(`<button class="chip fchip" type="button" data-clear="model" ${focusKeyAttribute("filter", "model")} title="Clear model filter">model: ${esc(modelFilter.length > 34 ? modelFilter.slice(0,33) + "…" : modelFilter)} ✕</button>`); }
  const markup = parts.join("");
  if ($("activefilters").innerHTML !== markup) $("activefilters").innerHTML = markup;
  const statusKey = JSON.stringify([hostFilter, textFilter, kindFilter, errorsOnly, convoFilter?.root || "", modelFilter || ""]);
  if (statusKey !== lastFilterStatusKey) {
    lastFilterStatusKey = statusKey;
    $("filterstatus").textContent = summaries.length ? `Filters: ${summaries.join("; ")}.` : "Filters cleared.";
  }
  $("clearfilters").disabled = !parts.length;
}
$("activefilters").addEventListener("click", ev => {
  const c = ev.target.closest("[data-clear]"); if (!c) return;
  clearFilterFromControl(c.dataset.clear);
});
function cancelPendingTextFilter() {
  if (textFilterTimer != null) {
    clearTimeout(textFilterTimer);
    textFilterTimer = null;
  }
}
function clearFilter(filter) {
  if (filter === "host") { hostFilter = ""; $("hostsel").value = ""; }
  else if (filter === "text") {
    cancelPendingTextFilter();
    textFilter = "";
    $("searchfilter").value = "";
  } else if (filter === "kind") { kindFilter = ""; $("kindfilter").value = ""; }
  else if (filter === "errors") { errorsOnly = false; $("errorsonly").checked = false; }
  else if (filter === "convo") convoFilter = null;
  else if (filter === "model") modelFilter = null;
}
function clearFilterFromControl(filter) {
  clearFilter(filter);
  renderAll();
  const targetId = {
    host: "hostsel", text: "searchfilter", kind: "kindfilter", errors: "errorsonly",
    convo: "searchfilter", model: "searchfilter"
  }[filter] || "searchfilter";
  $(targetId).focus({ preventScroll: true });
}
function clearAllFilters() {
  cancelPendingTextFilter();
  hostFilter = "";
  textFilter = "";
  kindFilter = "";
  errorsOnly = false;
  convoFilter = null;
  modelFilter = null;
  $("hostsel").value = "";
  $("searchfilter").value = "";
  $("kindfilter").value = "";
  $("errorsonly").checked = false;
  renderAll();
}
function textMatches(r) {
  if (!textFilter) return true;
  const searchable = [
    r.model, r.session_id, r.parent_session_id, r.session_title, r.error, r.host
  ].filter(value => value != null).join(" ").toLocaleLowerCase();
  return searchable.includes(textFilter.toLocaleLowerCase());
}
function queueTextFilter(value) {
  if (textFilterTimer != null) clearTimeout(textFilterTimer);
  textFilterTimer = setTimeout(() => {
    textFilterTimer = null;
    textFilter = value.trim();
    renderAll();
  }, 250);
}
function filteredRecords() {
  curWin = getWindow();
  return records.filter(r => {
    if (!inRange(r)) return false;
    if (!textMatches(r)) return false;
    if (kindFilter && r.kind !== kindFilter) return false;
    if (errorsOnly && r.kind !== "error") return false;
    // Machine telemetry follows host/time filters but intentionally bypasses
    // conversation/model focus so host and pool diagnostics remain available.
    if (["host_stats","pool_status"].includes(r.kind)) return true;
    if (convoFilter && rootOf(r) !== convoFilter.root) return false;
    if (modelFilter && r.model !== modelFilter) return false;
    return true;
  });
}

/* ---------- control listeners ---------- */
$("hostsel").addEventListener("change", () => { hostFilter = $("hostsel").value; renderAll(); });
$("searchfilter").addEventListener("input", () => queueTextFilter($("searchfilter").value));
$("kindfilter").addEventListener("change", () => { kindFilter = $("kindfilter").value; renderAll(); });
$("errorsonly").addEventListener("change", () => { errorsOnly = $("errorsonly").checked; renderAll(); });
$("clearfilters").addEventListener("click", clearAllFilters);
for (const id of ["legend", "vollegend", "variance", "poolnow"]) {
  $(id).addEventListener("click", ev => {
    const c = ev.target.closest("[data-model]"); if (!c) return;
    modelFilter = modelFilter === c.dataset.model ? null : c.dataset.model;
    renderAll();
  });
}
function toggleConversationFilter(control) {
  if (!control || !control.dataset.root) return;
  convoFilter = convoFilter && convoFilter.root === control.dataset.root ? null
    : { root: control.dataset.root, label: control.dataset.label || null };
  renderAll();
}
$("feed").addEventListener("click", ev => {
  toggleConversationFilter(ev.target.closest(".feed-focus"));
});
$("feedwrap").addEventListener("click", ev => {
  const button = ev.target.closest("[data-sort]");
  if (!button) return;
  const key = button.dataset.sort;
  feedSort = feedSort.key === key
    ? { key, direction: feedSort.direction === "asc" ? "desc" : "asc" }
    : { key, direction: NUMERIC_SORTS.has(key) ? "desc" : "asc" };
  renderFeed(filteredRecords());
});
$("rangesel").addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) return;
  if (b.dataset.h === "custom") {
    // Prefill with the current window, then wait for apply.
    const [a, z] = getWindow();
    const toLocal = ts => { const d = new Date(ts*1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0,16); };
    if (!$("custfrom").value) $("custfrom").value = toLocal(a);
    if (!$("custto").value) $("custto").value = toLocal(z);
    $("custrange").classList.add("show");
    $("custbtn").setAttribute("aria-expanded", "true");
    return;
  }
  syncPressedGroup($("rangesel"), b);
  $("custrange").classList.remove("show");
  $("custbtn").setAttribute("aria-expanded", "false");
  rangeMode = b.dataset.day != null
    ? { type: "day", offset: Number(b.dataset.day) }
    : { type: "preset", hours: Number(b.dataset.h) };
  setCustomRangeFeedback("");
  refetch();
});
function setCustomRangeFeedback(message, invalidFrom = false, invalidTo = false) {
  const fromState = String(invalidFrom);
  const toState = String(invalidTo);
  if ($("custfrom").getAttribute("aria-invalid") !== fromState) {
    $("custfrom").setAttribute("aria-invalid", fromState);
  }
  if ($("custto").getAttribute("aria-invalid") !== toState) {
    $("custto").setAttribute("aria-invalid", toState);
  }
  if ($("custerror").textContent !== message) $("custerror").textContent = message;
}
function parseExactLocalDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [
    match[1], match[2], match[3], match[4], match[5], match[6] || "0"
  ].map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, second, 0);
  if (
    date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
    || date.getHours() !== hour
    || date.getMinutes() !== minute
    || date.getSeconds() !== second
  ) return null;
  return date.getTime() / 1000;
}
function readCustomRange() {
  const fromValue = $("custfrom").value;
  const toValue = $("custto").value;
  if (!fromValue && !toValue) {
    setCustomRangeFeedback("Choose a start and end time.", true, true);
    return null;
  }
  if (!fromValue) {
    setCustomRangeFeedback("Choose a start time.", true, false);
    return null;
  }
  if (!toValue) {
    setCustomRangeFeedback("Choose an end time.", false, true);
    return null;
  }
  const from = parseExactLocalDateTime(fromValue);
  const to = parseExactLocalDateTime(toValue);
  if (from === null && to === null) {
    setCustomRangeFeedback("Enter valid start and end times.", true, true);
    return null;
  }
  if (from === null) {
    setCustomRangeFeedback("Enter a valid start time.", true, false);
    return null;
  }
  if (to === null) {
    setCustomRangeFeedback("Enter a valid end time.", false, true);
    return null;
  }
  if (to <= from) {
    setCustomRangeFeedback("End time must be after start time.", false, true);
    return null;
  }
  setCustomRangeFeedback("");
  return { from, to };
}
for (const id of ["custfrom", "custto"]) {
  $(id).addEventListener("input", readCustomRange);
}
$("custapply").addEventListener("click", () => {
  const range = readCustomRange();
  if (!range) return;
  rangeMode = { type: "custom", from: range.from, to: range.to };
  syncPressedGroup($("rangesel"), $("custbtn"));
  refetch();
});
$("metricsel").addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) return;
  metric = b.dataset.m;
  syncPressedGroup($("metricsel"), b);
  renderAll();
});
$("volmode").addEventListener("click", ev => {
  const b = ev.target.closest("button"); if (!b) return;
  volMode = b.dataset.v;
  syncPressedGroup($("volmode"), b);
  renderAll();
});
function wireThemeToggle() {
  const sel = $("themesel");
  if (!sel) return;
  const current = document.documentElement.dataset.theme || "auto";
  const active = [...sel.children].find(b => b.dataset.theme === current);
  if (active) syncPressedGroup(sel, active);
  sel.addEventListener("click", ev => {
    const b = ev.target.closest("button[data-theme]");
    if (!b) return;
    document.documentElement.dataset.theme = b.dataset.theme;
    try { localStorage.setItem("hermesMetricsTheme", b.dataset.theme); } catch (e) {}
    syncPressedGroup(sel, b);
  });
}
