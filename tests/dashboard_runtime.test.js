"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const htmlPath = path.resolve(__dirname, "..", "static", "index.html");
const html = fs.readFileSync(htmlPath, "utf8");
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) throw new Error("dashboard inline script not found");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function response(records) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ records }),
  };
}

function element(overrides = {}) {
  const listeners = new Map();
  const attributes = new Map();
  let textContent = "";
  let textWrites = 0;
  return {
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
    },
    classList: { add() {}, remove() {}, toggle() {} },
    children: [],
    clientWidth: 900,
    dataset: {},
    emit(name, event = {}) {
      for (const listener of listeners.get(name) || []) listener({ target: this, ...event });
    },
    focus() {
      this.focused = true;
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 300 }),
    hidden: false,
    innerHTML: "",
    listenerCount(name) {
      return (listeners.get(name) || []).length;
    },
    get textContent() {
      return textContent;
    },
    set textContent(value) {
      textWrites++;
      textContent = String(value);
    },
    get textWrites() {
      return textWrites;
    },
    open: false,
    querySelector: () => element(),
    querySelectorAll: () => [],
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    style: {},
    value: "",
    viewBox: { baseVal: { width: 900, height: 300 } },
    ...overrides,
  };
}

function createHarness({ bootstrap = false, diagnosticState = {} } = {}) {
  const elements = new Map();
  const focusTargets = [];
  const diagnostics = new Map(
    ["pool", "moa", "host", "context", "efficiency", "variance", "conversations"].map(name => [
      name,
      element({ dataset: { diagnostic: name }, open: Boolean(diagnosticState[name]) }),
    ])
  );
  const fetches = [];
  const eventSources = [];
  const operations = [];
  const timers = new Map();
  let nextTimer = 1;

  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      eventSources.push(this);
      operations.push("sse");
    }

    addEventListener(name, listener) {
      this.listeners.set(name, listener);
    }

    emit(name, data = "") {
      const listener = this.listeners.get(name);
      if (listener) listener({ data });
    }
  }

  const body = element({ dataset: {} });
  const documentListeners = new Map();
  const document = {
    activeElement: null,
    body,
    addEventListener(name, listener) {
      if (!documentListeners.has(name)) documentListeners.set(name, []);
      documentListeners.get(name).push(listener);
    },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    querySelectorAll(selector) {
      if (selector === ".diagnostic") return [...diagnostics.values()];
      if (selector === "[data-focus-key]") return focusTargets;
      if (selector === ".help-btn") return [];
      return [];
    },
  };
  const context = vm.createContext({
    AbortController,
    Date,
    EventSource: FakeEventSource,
    Map,
    Set,
    URL,
    console: { warn() {} },
    document,
    fetch(url, options = {}) {
      const href = String(url);
      // Env-mode status/preview/apply are orthogonal to history/SSE ordering tests.
      if (href.includes("api/env-mode")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            active_mode: "restore-current",
            modes: [
              { id: "optimized-moa", label: "Optimized MoA" },
              { id: "single-model", label: "Single-model" },
              { id: "restore-current", label: "Restore current" },
            ],
            baseline_present: false,
            diff: [],
          }),
        });
      }
      operations.push("fetch");
      const pending = deferred();
      fetches.push({ options, pending, url });
      return pending.promise;
    },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout(callback) {
      const id = nextTimer++;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    window: { addEventListener() {}, innerWidth: 1200, innerHeight: 800 },
  });

  let source = scriptMatch[1];
  if (!bootstrap) {
    source = source.replace(
      /\n(?:refetch\(\)\.then\(connectSSE\)|startDashboard\(\));\s*$/,
      "\n"
    );
  }
  vm.runInContext(source, context, { filename: "dashboard-inline.js" });
  if (!bootstrap) {
    vm.runInContext("renderAll = () => {}; scheduleRender = () => {};", context);
  }

  return {
    context,
    diagnostics,
    document,
    elements,
    eventSources,
    fetches,
    focusTargets,
    operations,
    runTimers() {
      const pending = [...timers.values()];
      timers.clear();
      pending.forEach(callback => callback());
    },
    run(expression) {
      return vm.runInContext(expression, context);
    },
  };
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
}

function installRangeButtons(harness) {
  const group = harness.elements.get("rangesel");
  const preset = element({ dataset: { h: "6" } });
  const custom = element({ dataset: { h: "custom" } });
  preset.closest = () => preset;
  custom.closest = () => custom;
  preset.setAttribute("aria-pressed", "true");
  custom.setAttribute("aria-pressed", "false");
  custom.setAttribute("aria-expanded", "false");
  group.children = [preset, custom];
  harness.elements.set("custbtn", custom);
  return { custom, group, preset };
}

test("newer refetch wins when an older response resolves last", async () => {
  const harness = createHarness();

  const first = harness.run("refetch()");
  const second = harness.run("refetch()");
  assert.equal(harness.fetches.length, 2);

  harness.fetches[1].pending.resolve(response([{ id: 2, ts: 20, kind: "api" }]));
  await second;
  harness.fetches[0].pending.resolve(response([{ id: 1, ts: 10, kind: "api" }]));
  await first;

  assert.deepEqual(Array.from(harness.run("records.map(r => r.id)")), [2]);
});

test("SSE received during refetch survives history replacement and deduplicates", async () => {
  const harness = createHarness();
  harness.run("connectSSE()");
  const stream = harness.eventSources[0];
  stream.emit("hello");

  const loading = harness.run("refetch()");
  stream.emit("rec", JSON.stringify({ id: 2, ts: 20, kind: "api" }));
  harness.fetches[0].pending.resolve(
    response([
      { id: 1, ts: 10, kind: "api" },
      { id: 2, ts: 20, kind: "api" },
      null,
      "invalid",
    ])
  );
  await loading;

  assert.deepEqual(Array.from(harness.run("records.map(r => r.id)")), [1, 2]);
});

test("history and SSE reject null and non-object records", async () => {
  const harness = createHarness();
  harness.run("connectSSE()");
  const stream = harness.eventSources[0];

  const loading = harness.run("refetch()");
  harness.fetches[0].pending.resolve(
    response([null, 7, "bad", [], { id: 1, ts: 10, kind: "api" }])
  );
  await loading;
  stream.emit("rec", "null");
  stream.emit("rec", JSON.stringify("bad"));
  stream.emit("rec", JSON.stringify({ id: 2, ts: 20, kind: "api" }));

  assert.deepEqual(Array.from(harness.run("records.map(r => r.id)")), [1, 2]);
});

test("host/time filters apply while telemetry bypasses model and conversation focus", () => {
  const harness = createHarness();
  harness.run(`
    curWin = [Date.now()/1000 - 100, Date.now()/1000 + 100];
    getWindow = () => curWin;
    hostFilter = "host-a";
    modelFilter = "chosen";
    convoFilter = { root: "root-a", label: "A" };
    records = [
      { id: 1, ts: Date.now()/1000, host: "host-a", kind: "api", model: "chosen", session_id: "root-a" },
      { id: 2, ts: Date.now()/1000, host: "host-a", kind: "api", model: "other", session_id: "root-a" },
      { id: 3, ts: Date.now()/1000, host: "host-a", kind: "api", model: "chosen", session_id: "root-b" },
      { id: 4, ts: Date.now()/1000, host: "host-b", kind: "api", model: "chosen", session_id: "root-a" },
      { id: 5, ts: Date.now()/1000, host: "host-a", kind: "host_stats" },
      { id: 6, ts: Date.now()/1000, host: "host-a", kind: "pool_status", model: "other", device: "gpu-a" },
      { id: 7, ts: Date.now()/1000, host: "host-b", kind: "pool_status", model: "remote", device: "gpu-b" },
      { id: 8, ts: Date.now()/1000 - 200, host: "host-a", kind: "pool_status", model: "old", device: "gpu-a" }
    ];
  `);

  assert.deepEqual(
    Array.from(harness.run("filteredRecords().map(r => r.id)")),
    [1, 5, 6]
  );
  assert.deepEqual(
    Array.from(harness.run("[...loadedNow(filteredRecords()).keys()]")),
    ["other"]
  );
});

test("dashboard opens SSE before starting initial history fetch", async () => {
  const harness = createHarness({ bootstrap: true });

  assert.equal(harness.operations[0], "sse");
  assert.deepEqual(harness.operations, ["sse"]);
  harness.eventSources[0].emit("hello");
  await settle();
  assert.equal(harness.operations[1], "fetch");
});

test("late SSE handshake refreshes fallback history to close the gap", () => {
  const harness = createHarness({ bootstrap: true });

  harness.runTimers();
  assert.deepEqual(harness.operations, ["sse", "fetch"]);
  harness.eventSources[0].emit("hello");

  assert.deepEqual(harness.operations, ["sse", "fetch", "fetch"]);
  assert.equal(harness.fetches[0].options.signal.aborted, true);
});

test("operations controls precede summary, primary activity, and diagnostics", () => {
  const controls = html.indexOf('id="operations-controls"');
  const summary = html.indexOf('id="operations-summary"');
  const activity = html.indexOf('id="primary-activity"');
  const diagnostics = html.indexOf('id="diagnostics"');

  assert.ok(controls > 0, "unified operations controls are present");
  assert.ok(controls < summary, "controls precede the operations summary");
  assert.ok(summary < activity, "summary precedes speed and live activity");
  assert.ok(activity < diagnostics, "primary activity precedes diagnostics");
  for (const id of ["searchfilter", "kindfilter", "errorsonly", "clearfilters"]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  for (const section of ["pool", "moa", "host", "context", "efficiency", "variance", "conversations"]) {
    assert.match(html, new RegExp(`<details[^>]+data-diagnostic="${section}"`));
  }
});

test("text, event kind, and errors-only filters compose and clear together", () => {
  const harness = createHarness();
  harness.run(`
    const now = Date.now()/1000;
    getWindow = () => [now - 10, now + 10];
    records = [
      { id: 1, ts: now, host: "mini", kind: "api", model: "gemma", session_id: "alpha", session_title: "Deploy" },
      { id: 2, ts: now, host: "pomps", kind: "error", model: "qwen", session_id: "beta", error: "CUDA exhausted" },
      { id: 3, ts: now, host: "mini", kind: "error", model: "gemma", session_id: "gamma", error: "timeout" }
    ];
    textFilter = "mini";
    kindFilter = "error";
    errorsOnly = true;
  `);

  assert.deepEqual(Array.from(harness.run("filteredRecords().map(r => r.id)")), [3]);
  harness.run("clearAllFilters()");
  assert.deepEqual(Array.from(harness.run("filteredRecords().map(r => r.id)")), [1, 2, 3]);
});

test("debounced search applies only the latest entered value", () => {
  const harness = createHarness();

  harness.run('queueTextFilter("gem"); queueTextFilter("gemma");');
  assert.equal(harness.run("textFilter"), "");
  harness.runTimers();
  assert.equal(harness.run("textFilter"), "gemma");
});

test("clear all cancels a pending debounced search", () => {
  const harness = createHarness();

  harness.run('queueTextFilter("stale query"); clearAllFilters();');
  harness.runTimers();

  assert.equal(harness.run("textFilter"), "");
});

test("opening Custom preserves the applied range until valid apply", () => {
  const harness = createHarness();
  const { custom, group, preset } = installRangeButtons(harness);
  const before = harness.run("JSON.stringify(rangeMode)");

  group.emit("click", { target: custom });
  assert.equal(harness.run("JSON.stringify(rangeMode)"), before);
  assert.equal(preset.getAttribute("aria-pressed"), "true");
  assert.equal(custom.getAttribute("aria-pressed"), "false");
  assert.equal(custom.getAttribute("aria-expanded"), "true");

  harness.run('$("custfrom").value = ""; $("custto").value = "";');
  harness.elements.get("custapply").emit("click");
  assert.equal(preset.getAttribute("aria-pressed"), "true");
  assert.equal(custom.getAttribute("aria-pressed"), "false");

  harness.run('$("custfrom").value = "2026-07-13T12:00"; $("custto").value = "2026-07-13T13:00";');
  harness.elements.get("custapply").emit("click");
  assert.equal(harness.run("rangeMode.type"), "custom");
  assert.equal(preset.getAttribute("aria-pressed"), "false");
  assert.equal(custom.getAttribute("aria-pressed"), "true");
  assert.equal(custom.getAttribute("aria-expanded"), "true");
});

test("missing custom range reports both fields without changing range or fetching", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');
  const apply = harness.elements.get("custapply");
  const before = harness.run("JSON.stringify(rangeMode)");

  from.value = "";
  to.value = "";
  apply.emit("click");

  assert.equal(harness.run("JSON.stringify(rangeMode)"), before);
  assert.equal(harness.fetches.length, 0);
  assert.equal(from.getAttribute("aria-invalid"), "true");
  assert.equal(to.getAttribute("aria-invalid"), "true");
  assert.match(harness.elements.get("custerror").textContent, /start and end/i);
});

test("partial correction revalidates both custom range fields immediately", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');

  from.value = "";
  to.value = "";
  harness.elements.get("custapply").emit("click");
  from.value = "2026-07-13T12:00";
  from.emit("input");

  assert.equal(from.getAttribute("aria-invalid"), "false");
  assert.equal(to.getAttribute("aria-invalid"), "true");
  assert.match(harness.elements.get("custerror").textContent, /end time/i);
});

test("identical custom range feedback is announced only once", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');
  const apply = harness.elements.get("custapply");

  from.value = "";
  to.value = "";
  apply.emit("click");
  const writes = harness.elements.get("custerror").textWrites;
  apply.emit("click");

  assert.equal(harness.elements.get("custerror").textWrites, writes);
});

test("invalid custom datetime marks only the offending field", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');

  from.value = "not-a-date";
  to.value = "2026-07-13T13:00";
  harness.elements.get("custapply").emit("click");

  assert.equal(harness.fetches.length, 0);
  assert.equal(from.getAttribute("aria-invalid"), "true");
  assert.equal(to.getAttribute("aria-invalid"), "false");
  assert.match(harness.elements.get("custerror").textContent, /valid start/i);
});

test("reversed custom range marks the end without changing range or fetching", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');
  const before = harness.run("JSON.stringify(rangeMode)");

  from.value = "2026-07-13T12:00";
  to.value = "2026-07-13T11:00";
  harness.elements.get("custapply").emit("click");

  assert.equal(harness.run("JSON.stringify(rangeMode)"), before);
  assert.equal(harness.fetches.length, 0);
  assert.equal(from.getAttribute("aria-invalid"), "false");
  assert.equal(to.getAttribute("aria-invalid"), "true");
  assert.match(harness.elements.get("custerror").textContent, /after start/i);
});

test("corrected custom range clears feedback, updates range, and fetches once", () => {
  const harness = createHarness();
  const from = harness.run('$("custfrom")');
  const to = harness.run('$("custto")');
  const apply = harness.elements.get("custapply");

  from.value = "2026-07-13T12:00";
  to.value = "2026-07-13T11:00";
  apply.emit("click");
  to.value = "2026-07-13T13:00";
  to.emit("input");

  assert.equal(harness.elements.get("custerror").textContent, "");
  assert.equal(from.getAttribute("aria-invalid"), "false");
  assert.equal(to.getAttribute("aria-invalid"), "false");

  apply.emit("click");
  assert.equal(harness.run("rangeMode.type"), "custom");
  assert.ok(harness.run("rangeMode.to > rangeMode.from"));
  assert.equal(harness.fetches.length, 1);
});

test("exact local parser rejects a DST-gap-normalized datetime", { concurrency: false }, () => {
  const previousTimezone = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const harness = createHarness();
    assert.equal(harness.run('parseExactLocalDateTime("2026-03-08T02:30")'), null);
    assert.ok(Number.isFinite(harness.run('parseExactLocalDateTime("2026-03-08T03:30")')));
  } finally {
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});

test("clearing the search chip cancels a pending debounced search", () => {
  const harness = createHarness();

  harness.run('textFilter = "active"; queueTextFilter("stale query"); clearFilter("text");');
  harness.runTimers();

  assert.equal(harness.run("textFilter"), "");
});

test("empty pool diagnostic suggests widening relevant filters", () => {
  const harness = createHarness();

  harness.run('hostFilter = ""; renderPool([]);');
  assert.match(harness.run('$("poolnow").innerHTML'), /widen the time range/i);

  harness.run('hostFilter = "mini"; renderPool([]);');
  assert.match(harness.run('$("poolnow").innerHTML'), /all hosts/i);
});

test("feed sorting remains deterministic as SSE records arrive", () => {
  const harness = createHarness();
  harness.run(`
    feedSort = { key: "tps", direction: "desc" };
    records = [
      { id: "b", ts: 20, kind: "api", tps: 30 },
      { id: "a", ts: 20, kind: "api", tps: 30 },
      { id: "c", ts: 10, kind: "api", tps: 10 }
    ];
  `);

  assert.deepEqual(
    Array.from(harness.run("sortedFeedRows(records).map(r => r.id)")),
    ["a", "b", "c"]
  );
  harness.run('appendLiveRecord({ id: "d", ts: 30, kind: "api", tps: 40 })');
  assert.deepEqual(
    Array.from(harness.run("sortedFeedRows(records).map(r => r.id)")),
    ["d", "a", "b", "c"]
  );
});

test("MoA association indexes 20k records by root and nearest time", () => {
  const harness = createHarness();

  const result = harness.run(`
    (() => {
      const turns = Array.from({ length: 10000 }, (_, i) => ({
        id: "t" + i, kind: "moa_turn", session_id: "root-" + i, ts: i * 10, duration_s: 5
      }));
      const refs = Array.from({ length: 10000 }, (_, i) => ({
        id: "r" + i, kind: "moa_ref", parent_session_id: "root-" + i, session_id: "child-" + i, ts: i * 10 + 2
      }));
      const started = Date.now();
      const associations = associateMoARecords(turns, refs);
      return {
        elapsedMs: Date.now() - started,
        matched: [...associations.values()].reduce((total, rows) => total + rows.length, 0),
        first: associations.get(turns[0])[0].id,
        last: associations.get(turns[turns.length - 1])[0].id
      };
    })()
  `);

  assert.equal(result.matched, 10000);
  assert.equal(result.first, "r0");
  assert.equal(result.last, "r9999");
  assert.ok(result.elapsedMs < 1000, `association exceeded budget: ${result.elapsedMs}ms`);
});

test("collapsed diagnostics render lazily with stable toggle listeners and persistent expansion", () => {
  const harness = createHarness({ diagnosticState: { pool: true } });
  const moa = harness.diagnostics.get("moa");
  harness.run('$("waterfall").innerHTML = "collapsed sentinel"; renderOpenDiagnostics([]);');

  assert.equal(harness.run('$("waterfall").innerHTML'), "collapsed sentinel");
  assert.equal(moa.listenerCount("toggle"), 1);

  harness.run("renderOpenDiagnostics([]); renderOpenDiagnostics([]);");
  assert.equal(moa.listenerCount("toggle"), 1);

  moa.open = true;
  moa.emit("toggle");
  assert.match(harness.run('$("waterfall").innerHTML'), /no MoA turns/i);
  harness.run("renderOpenDiagnostics([])");
  assert.equal(moa.open, true);
});

test("20k chart records stay within deterministic SVG budget and preserve critical points", () => {
  const harness = createHarness();

  const result = harness.run(`
    (() => {
      curWin = [0, 20000];
      const rows = Array.from({ length: 20000 }, (_, i) => ({
        id: i, ts: i, kind: "api", model: "model-" + (i % 4), tps: i === 10000 ? 999999 : (i % 100)
      }));
      rows[123].kind = "error";
      rows[123].error = "<img src=x onerror=alert(1)>";
      const sampled = downsampleRecords(rows, SVG_POINT_LIMIT, ["tps"]);
      const started = Date.now();
      renderChart(rows);
      return {
        elapsedMs: Date.now() - started,
        sampledIds: sampled.map(row => row.id),
        renderedPoints: chartPts.length,
        svgLength: $("chart").innerHTML.length
      };
    })()
  `);

  assert.ok(result.renderedPoints <= harness.run("SVG_POINT_LIMIT"));
  assert.ok(result.sampledIds.includes(0));
  assert.ok(result.sampledIds.includes(19999));
  assert.ok(result.sampledIds.includes(123), "errors are preserved");
  assert.ok(result.sampledIds.includes(10000), "relevant extrema are preserved");
  assert.ok(result.svgLength < 500000, `SVG output too large: ${result.svgLength}`);
  assert.ok(result.elapsedMs < 1000, `20k render exceeded budget: ${result.elapsedMs}ms`);
});

test("retained ID set evicts stale IDs and permits safe reuse", () => {
  const harness = createHarness();

  const result = harness.run(`
    (() => {
      for (let id = 0; id <= MAXRECS; id++) appendLiveRecord({ id, ts: id, kind: "api" });
      const beforeReuse = {
        records: records.length,
        seen: seenIds.size,
        evicted: !seenIds.has(0)
      };
      const reused = appendLiveRecord({ id: 0, ts: MAXRECS + 1, kind: "api" });
      return { beforeReuse, reused, newest: records[records.length - 1].id, seen: seenIds.size };
    })()
  `);

  assert.equal(result.beforeReuse.records, 20000);
  assert.equal(result.beforeReuse.seen, 20000);
  assert.equal(result.beforeReuse.evicted, true);
  assert.equal(result.reused, true);
  assert.equal(result.newest, 0);
  assert.equal(result.seen, 20000);
});

test("waterfall rendering escapes hostile session and model values", () => {
  const harness = createHarness();
  harness.run(`
    renderWaterfall([
      { id: 1, kind: "moa_turn", session_id: "root", session_title: "<img src=x onerror=alert(1)>", model: "<script>x</script>", ts: 10, duration_s: 5 },
      { id: 2, kind: "moa_ref", parent_session_id: "root", session_id: "child", model: "<svg onload=alert(1)>", ts: 12, duration_s: 2 }
    ])
  `);
  const output = harness.run('$("waterfall").innerHTML');

  assert.doesNotMatch(output, /<img|<script|<svg/i);
  assert.match(output, /&lt;img|&lt;script|&lt;svg/i);
});

test("aggregate Other volume legend is visually distinct and non-interactive", () => {
  const harness = createHarness();
  harness.run(`
    curWin = [0, 100];
    slotMap = Object.fromEntries(Array.from({ length: 8 }, (_, i) => ["model-" + i, i]));
    renderVolume(Array.from({ length: 9 }, (_, i) => ({
      id: i, ts: i + 1, kind: "api", model: "model-" + i, output_tokens: 10
    })));
  `);
  const legend = harness.run('$("vollegend").innerHTML');

  assert.match(legend, /class="aggregate-chip"/);
  assert.match(legend, /title="Aggregated overflow models"/);
  assert.doesNotMatch(legend, /data-model="Other"/);
  assert.match(legend, />Other</);
});

test("volume chart reclaims idle color slots so active models are not Other", () => {
  const harness = createHarness();
  const legend = harness.run(`
    curWin = [0, 100];
    slotMap = Object.fromEntries(Array.from({ length: 8 }, (_, i) => ["stale-" + i, i]));
    renderVolume([
      { id: 1, ts: 10, kind: "moa_ref", model: "qwen3.6-27b-uncensored-hauhaucs-aggressive", output_tokens: 3000 },
      { id: 2, ts: 20, kind: "moa_ref", model: "supergemma4-26b-uncensored-mlx-v2", output_tokens: 2000 },
      { id: 3, ts: 30, kind: "moa_turn", model: "test", output_tokens: 400 },
      { id: 4, ts: 40, kind: "moa_ref", model: "qwen3.6-35b-a3b-claude-4.6-opus-reasoning-distilled", output_tokens: 1500 }
    ]);
    $("vollegend").innerHTML;
  `);

  assert.doesNotMatch(legend, />Other</);
  assert.match(legend, /qwen3\.6-27b-uncensored-hauhaucs-aggressive/);
  assert.match(legend, /supergemma4-26b-uncensored-mlx-v2/);
  assert.match(legend, /qwen3\.6-35b-a3b-claude-4\.6-opus-reasoning-distilled/);
});

test("keyboard activation handles Enter and Space without double-triggering other keys", () => {
  const harness = createHarness();
  const result = harness.run(`
    (() => {
      let calls = 0;
      let prevented = 0;
      const event = key => ({ key, preventDefault() { prevented++; } });
      activateOnKeyboard(event("Enter"), () => calls++);
      activateOnKeyboard(event(" "), () => calls++);
      activateOnKeyboard(event("Escape"), () => calls++);
      return { calls, prevented };
    })()
  `);

  assert.equal(result.calls, 2);
  assert.equal(result.prevented, 2);
});

test("pressed controls keep visual and accessibility state synchronized", () => {
  const harness = createHarness();
  const button = element();
  harness.context.testButton = button;

  harness.run("setPressedState(testButton, true)");
  assert.equal(button.getAttribute("aria-pressed"), "true");

  harness.run("setPressedState(testButton, false)");
  assert.equal(button.getAttribute("aria-pressed"), "false");
});

test("stable focus keys restore focus after dynamic controls are replaced", () => {
  const harness = createHarness();
  const previous = element({ dataset: { focusKey: "feed:request-7" } });
  const replacement = element({ dataset: { focusKey: "feed:request-7" } });
  harness.document.activeElement = previous;
  harness.focusTargets.push(replacement);

  const key = harness.run("captureFocusKey()");
  harness.run(`restoreFocusKey(${JSON.stringify(key)})`);

  assert.equal(key, "feed:request-7");
  assert.equal(replacement.focused, true);
});

test("connection and filter live regions deduplicate unchanged announcements", () => {
  const harness = createHarness();

  harness.run(`
    historyState = "ok";
    streamState = "live";
    updateConnectionStatus();
    updateConnectionStatus();
    hostFilter = "mini";
    renderFilterChips();
    renderFilterChips();
  `);
  const connectionLabel = harness.elements.get("connlabel");
  const filterStatus = harness.elements.get("filterstatus");

  assert.equal(connectionLabel.textWrites, 1);
  assert.equal(filterStatus.textWrites, 1);
});

test("valid SSE records do not rewrite unchanged connection status", () => {
  const harness = createHarness();
  harness.run('historyState = "ok"; streamState = "live"; updateConnectionStatus(); connectSSE();');
  const before = harness.elements.get("connlabel").textWrites;

  harness.eventSources[0].emit("rec", JSON.stringify({ id: 99, ts: 10, kind: "api" }));

  assert.equal(harness.elements.get("connlabel").textWrites, before);
});

test("feed rows retain table semantics and expose native conversation controls", () => {
  const harness = createHarness();
  harness.run(`
    renderFeed([{
      id: 7, ts: 10, kind: "api", model: "gemma",
      session_id: "root-7", session_title: "Deploy"
    }])
  `);
  const output = harness.run('$("feed").innerHTML');

  assert.doesNotMatch(output, /<tr[^>]+role="button"/);
  assert.match(output, /<button[^>]+class="[^"]*feed-focus[^"]*"[^>]+type="button"/);
  assert.match(output, /data-focus-key="feed:7"/);
  assert.match(output, /aria-label="Focus conversation Deploy"/);
});

test("all interactive charts render focusable, labelled marks without extra data nodes", () => {
  const harness = createHarness();
  const result = harness.run(`
    (() => {
      curWin = [0, 100];
      const row = {
        id: 7, ts: 10, kind: "api", model: "gemma", host: "mini",
        session_id: "root-7", input_tokens: 100, output_tokens: 50,
        duration_s: 5, tps: 10
      };
      renderChart([row]);
      renderVolume([row]);
      renderCtx([row]);
      renderEff([row]);
      return ["chart", "volchart", "ctxchart", "effchart"].map(id => $(id).innerHTML);
    })()
  `);

  for (const output of result) {
    assert.match(output, /tabindex="0"/);
    assert.match(output, /data-point-index="0"/);
    assert.match(output, /aria-label="[^"]+"/);
  }
});

test("chart inspectors expose details on keyboard focus and touch pointer input", () => {
  const harness = createHarness();
  const wrap = harness.elements.get("ctxwrap");
  const tip = harness.elements.get("ctxtip");
  harness.run(`
    ctxPts = [{
      cx: 10, cy: 10,
      r: { id: 7, ts: 10, kind: "api", model: "gemma", session_id: "root", input_tokens: 100, output_tokens: 50 }
    }];
  `);

  wrap.emit("focusin", { target: element({ dataset: { pointIndex: "0" } }) });
  assert.equal(tip.style.display, "block");
  assert.match(tip.innerHTML, /input tokens/i);

  tip.style.display = "none";
  wrap.emit("pointerdown", {
    clientX: 10,
    clientY: 10,
    pointerType: "touch",
    preventDefault() {},
  });
  assert.equal(tip.style.display, "block");

  wrap.emit("pointerleave", { pointerType: "touch" });
  assert.equal(tip.style.display, "block", "touch inspection remains pinned");

  wrap.emit("pointerdown", {
    clientX: 10,
    clientY: 10,
    pointerType: "touch",
  });
  assert.equal(tip.style.display, "none", "tapping the pinned value again dismisses inspection");
});

test("clearing a focused filter moves focus to its source or search fallback", () => {
  const harness = createHarness();
  const expectations = {
    host: "hostsel",
    text: "searchfilter",
    kind: "kindfilter",
    errors: "errorsonly",
    convo: "searchfilter",
    model: "searchfilter",
  };

  for (const [filter, targetId] of Object.entries(expectations)) {
    const target = harness.elements.get(targetId) || element();
    harness.elements.set(targetId, target);
    target.focused = false;
    harness.run(`clearFilterFromControl(${JSON.stringify(filter)})`);
    assert.equal(target.focused, true, `${filter} returns focus to ${targetId}`);
  }
});

test("each chart exposes one roving tab stop and arrow keys move it", () => {
  const harness = createHarness();
  const outputs = harness.run(`
    (() => {
      curWin = [0, 10000];
      const rows = [1000, 5000, 9000].map((ts, index) => ({
        id: index + 1, ts, kind: "api", model: "gemma", host: "mini",
        session_id: "root", input_tokens: 100 + index, output_tokens: 50 + index,
        duration_s: 5 + index, tps: 10 + index
      }));
      renderChart(rows);
      renderVolume(rows);
      renderCtx(rows);
      renderEff(rows);
      return ["chart", "volchart", "ctxchart", "effchart"].map(id => $(id).innerHTML);
    })()
  `);

  for (const output of outputs) {
    assert.equal((output.match(/tabindex="0"/g) || []).length, 1);
    assert.ok((output.match(/tabindex="-1"/g) || []).length >= 1);
  }

  const wrap = harness.elements.get("ctxwrap");
  const first = element({ dataset: { pointIndex: "0" } });
  const second = element({ dataset: { pointIndex: "1" } });
  first.setAttribute("tabindex", "0");
  second.setAttribute("tabindex", "-1");
  wrap.querySelectorAll = selector => selector === ".chart-mark" ? [first, second] : [];
  let prevented = 0;
  wrap.emit("keydown", {
    target: first,
    key: "ArrowRight",
    preventDefault() { prevented++; },
  });

  assert.equal(first.getAttribute("tabindex"), "-1");
  assert.equal(second.getAttribute("tabindex"), "0");
  assert.equal(second.focused, true);
  assert.equal(prevented, 1);
});

test("fmtDuration renders seconds below one minute and minutes above", () => {
  const harness = createHarness();
  const result = harness.run(`
    ({
      short: fmtDuration(12.34),
      minute: fmtDuration(125.67),
      nullish: fmtDuration(null)
    })
  `);
  assert.equal(result.short, "12.3s");
  assert.equal(result.minute, "2m 5.7s");
  assert.equal(result.nullish, "–");
});

test("variance and feed rows expose contextual tooltip metadata", () => {
  const harness = createHarness();
  harness.run(`
    metric = "duration_s";
    renderVariance([
      { id: 1, ts: 10, kind: "api", model: "gemma", duration_s: 44.1, tps: 10 }
    ]);
    renderFeed([{
      id: 2, ts: 12, kind: "api", model: "gemma", host: "mini",
      session_id: "root", duration_s: 90, tps: 8, input_tokens: 10, output_tokens: 5
    }]);
  `);
  const variance = harness.run('$("variance").innerHTML');
  const feed = harness.run('$("feed").innerHTML');

  assert.match(variance, /class="vrow tip-target"/);
  assert.match(variance, /data-tip-scope="variance"/);
  assert.match(feed, /class="tip-target"/);
  assert.match(feed, /data-tip-scope="feed"/);
  assert.match(feed, /1m 30\.0s/);
});

test("waterfall rows expose contextual tooltip metadata and formatted durations", () => {
  const harness = createHarness();
  harness.run(`
    renderWaterfall([
      { id: 1, kind: "moa_turn", session_id: "root", session_title: "Deploy", model: "test", ts: 10, duration_s: 125 },
      { id: 2, kind: "moa_ref", parent_session_id: "root", session_id: "child", model: "gemma", ts: 12, duration_s: 44.1, tps: 10, output_tokens: 20 }
    ])
  `);
  const output = harness.run('$("waterfall").innerHTML');
  assert.match(output, /data-tip-scope="waterfall-row"/);
  assert.match(output, /data-tip-scope="waterfall-turn"/);
  assert.match(output, /2m 5\.0s/);
  assert.match(output, /44\.1s/);
});
