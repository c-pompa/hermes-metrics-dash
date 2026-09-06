"use strict";

// node --test coverage for the fleet live/standby/unassigned helpers in
// desktop-plugin/plugin.js. Same extract+eval pattern as
// fleet-helpers.test.js: Hermes blob-loads plugin.js, so these functions
// cannot be imported as a sibling module.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PLUGIN_JS = path.resolve(__dirname, "..", "desktop-plugin", "plugin.js");
const START = "/* fleet-live-helpers-start */";
const END = "/* fleet-live-helpers-end */";

function loadHelpers() {
  const src = fs.readFileSync(PLUGIN_JS, "utf8");
  const i = src.indexOf(START);
  const j = src.indexOf(END);
  assert.ok(i >= 0 && j > i, "plugin.js is missing fleet-live-helpers-start/end markers");
  const block = src.slice(i + START.length, j);
  const factory = new Function(
    `"use strict";\n${block}\n` +
      "return { fleetRoleLive, fleetSplitLive, fleetUnassignedModels };"
  );
  return factory();
}

const { fleetRoleLive, fleetSplitLive, fleetUnassignedModels } = loadHelpers();

test("fleetRoleLive keys off the resolved candidate's live flag", () => {
  assert.equal(
    fleetRoleLive({
      resolved: "a",
      candidates_detail: [
        { id: "a", live: true },
        { id: "b", live: false }
      ]
    }),
    true
  );
  // Fallthrough standby: resolved, but the resolved candidate is not live.
  assert.equal(
    fleetRoleLive({ resolved: "b", candidates_detail: [{ id: "b", live: false }] }),
    false
  );
  assert.equal(fleetRoleLive({ resolved: null }), false);
  assert.equal(fleetRoleLive(null), false);
  assert.equal(fleetRoleLive({ resolved: "a" }), false); // no detail = not confirmed
});

test("fleetSplitLive partitions the roster preserving order", () => {
  const roles = {
    main: { resolved: "a", candidates_detail: [{ id: "a", live: true }] },
    vision: { resolved: "c", candidates_detail: [{ id: "c", live: false }] },
    coder: { resolved: "d", candidates_detail: [{ id: "d", live: true }] }
  };
  const [live, standby] = fleetSplitLive(roles);
  assert.deepEqual(live, ["main", "coder"]);
  assert.deepEqual(standby, ["vision"]);
  assert.deepEqual(fleetSplitLive(null), [[], []]);
});

test("fleetUnassignedModels lists loaded models no role claims", () => {
  const status = {
    loaded: { "m-a": 1024, "m-b": 1024, "m-c": 1024 },
    roles: {
      "hermes/main": { candidates: ["m-a", "m-x"] },
      "hermes/vision": { candidates: ["m-b"] }
    }
  };
  assert.deepEqual(fleetUnassignedModels(status), ["m-c"]);
  assert.deepEqual(fleetUnassignedModels({ loaded: {}, roles: {} }), []);
  assert.deepEqual(fleetUnassignedModels(null), []);
  // Candidates may be {model} objects (router-config shape) or bare ids
  // (daemon status shape) — guard both.
  const mixed = {
    loaded: { "m-a": 1, "m-b": 1 },
    roles: { r: { candidates: [{ model: "m-a" }] } }
  };
  assert.deepEqual(fleetUnassignedModels(mixed), ["m-b"]);
});
