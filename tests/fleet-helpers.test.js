"use strict";

// node --test coverage for the fleet helpers in plugin/desktop/plugin.js.
// Same extract+eval pattern as pulse-helpers.test.js: Hermes blob-loads
// plugin.js, so these functions cannot be imported as a sibling module.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PLUGIN_JS = path.resolve(__dirname, "..", "plugin", "desktop", "plugin.js");
const START = "/* fleet-helpers-start */";
const END = "/* fleet-helpers-end */";

function loadHelpers() {
  const src = fs.readFileSync(PLUGIN_JS, "utf8");
  const i = src.indexOf(START);
  const j = src.indexOf(END);
  assert.ok(i >= 0 && j > i, "plugin.js is missing fleet-helpers-start/end markers");
  const block = src.slice(i + START.length, j);
  const factory = new Function(
    `"use strict";\n${block}\n` +
      "return { fleetKpis, fleetTokenTotal, roleSharePct, fleetActiveRoles, fleetGroupByModel };"
  );
  return factory();
}

const { fleetKpis, fleetTokenTotal, roleSharePct, fleetActiveRoles, fleetGroupByModel } = loadHelpers();

test("fleetTokenTotal sums tokens_in and ignores junk", () => {
  assert.equal(fleetTokenTotal(null), 0);
  assert.equal(fleetTokenTotal({}), 0);
  assert.equal(
    fleetTokenTotal({
      a: { tokens_in: 80 },
      b: { tokens_in: 20 },
      c: { tokens_in: "nope" },
      d: { tokens_in: -5 }
    }),
    100
  );
});

test("roleSharePct is relative to the fleet total, not the row itself", () => {
  assert.equal(roleSharePct(80, 100), 80);
  assert.equal(roleSharePct(20, 100), 20);
  assert.equal(roleSharePct(50, 50), 100);
  // Floor of 2% so a tiny share is still visible; 0 traffic stays 0.
  assert.equal(roleSharePct(1, 1000), 2);
  assert.equal(roleSharePct(0, 100), 0);
  assert.equal(roleSharePct(10, 0), 0);
  assert.equal(roleSharePct(10, NaN), 0);
});

test("fleetKpis counts resolved roles with requests as active", () => {
  const roles = {
    "hermes/main": { resolved: "qwen/foo" },
    "hermes/subagent": { resolved: "qwen/foo" },
    "hermes/idle": { resolved: null }
  };
  const usage = {
    "hermes/main": { requests: 3, tokens_in: 80 },
    "hermes/subagent": { requests: 0, tokens_in: 0 }
  };
  const k = fleetKpis(roles, usage);
  assert.equal(k.total, 3);
  assert.equal(k.active, 1);
  assert.equal(k.modelCount, 1);
});

test("fleetActiveRoles returns only roles with requests in the passed window", () => {
  const roles = {
    a: { resolved: "m/x" },
    b: { resolved: "m/y" },
    c: { resolved: "m/z" }
  };
  const usage = {
    a: { requests: 5 },
    b: { requests: 0 },
    c: { requests: 1 }
  };
  assert.deepEqual(fleetActiveRoles(roles, usage).sort(), ["a", "c"]);
  // Missing usage or an empty roster yields no active roles.
  assert.deepEqual(fleetActiveRoles(roles, null), []);
  assert.deepEqual(fleetActiveRoles(null, {}), []);
});

test("fleetGroupByModel groups roles per distinct resolved model", () => {
  const roles = {
    main: { resolved: "qwen/foo" },
    subagent: { resolved: "qwen/foo" },
    watcher: { resolved: "qwen/bar" },
    broken: { resolved: null }
  };
  const usage = {
    main: { requests: 10 },
    subagent: { requests: 0 },
    watcher: { requests: 4 },
    broken: { requests: 2 }
  };
  const groups = fleetGroupByModel(roles, usage);
  // Busiest model bucket first — qwen/foo (10) beats qwen/bar (4).
  assert.equal(groups.length, 3);
  assert.equal(groups[0].model, "qwen/foo");
  assert.deepEqual(groups[0].roles.map(r => r.name), ["main", "subagent"]);
  assert.equal(groups[1].model, "qwen/bar");
  // Unresolved roles land in the null bucket, still included.
  assert.equal(groups[2].model, null);
  assert.equal(groups[2].roles.length, 1);
  assert.equal(groups[2].roles[0].name, "broken");
});

test("fleetGroupByModel carries the 1h stats alongside 24h stats", () => {
  const roles = {
    main: { resolved: "qwen/foo" },
    subagent: { resolved: "qwen/foo" }
  };
  const usage24h = { main: { requests: 10 }, subagent: { requests: 0 } };
  const usage1h = { main: { requests: 2 } }; // subagent idle this hour
  const groups = fleetGroupByModel(roles, usage24h, usage1h);
  assert.equal(groups[0].roles[0].stats.requests, 10);
  assert.equal(groups[0].roles[0].stats1h.requests, 2);
  // subagent is in the 24h map but has no 1h entry → stats1h null.
  assert.equal(groups[0].roles[1].stats1h, null);
});
