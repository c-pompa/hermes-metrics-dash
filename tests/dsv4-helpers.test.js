"use strict";

// node --test coverage for the DSv4 routing helpers in
// desktop-plugin/plugin.js. Same extract+eval pattern as
// fleet-helpers.test.js: Hermes blob-loads plugin.js, so these functions
// cannot be imported as a sibling module.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const PLUGIN_JS = path.resolve(__dirname, "..", "desktop-plugin", "plugin.js");
const START = "/* dsv4-helpers-start */";
const END = "/* dsv4-helpers-end */";

function loadHelpers() {
  const src = fs.readFileSync(PLUGIN_JS, "utf8");
  const i = src.indexOf(START);
  const j = src.indexOf(END);
  assert.ok(i >= 0 && j > i, "plugin.js is missing dsv4-helpers-start/end markers");
  const block = src.slice(i + START.length, j);
  const factory = new Function(
    `"use strict";\n${block}\n` +
      "return { dsv4Class, dsv4Tokens, dsv4Tps, dsv4Summary, dsv4ProShare, routingLane, routingSummary };"
  );
  return factory();
}

const { dsv4Class, dsv4Tokens, dsv4Summary, dsv4ProShare, routingLane, routingSummary } =
  loadHelpers();

test("dsv4Class matches flash/pro ids across providers", () => {
  assert.equal(dsv4Class("deepseek-ai/deepseek-v4-flash"), "flash");
  assert.equal(dsv4Class("deepseek-v4-flash"), "flash");
  assert.equal(dsv4Class("deepseek-ai/deepseek-v4-pro"), "pro");
  assert.equal(dsv4Class("deepseek-v4-pro"), "pro"); // direct deepseek provider
  assert.equal(dsv4Class("DeepSeek-V4-Pro"), "pro"); // case-insensitive
  assert.equal(dsv4Class("z-ai/glm-5.2"), null);
  assert.equal(dsv4Class("qwen/qwen3.8-27b"), null);
  assert.equal(dsv4Class(null), null);
  assert.equal(dsv4Class(undefined), null);
});

test("dsv4Tokens uses output_tokens then legacy fallbacks", () => {
  assert.equal(dsv4Tokens({ output_tokens: 12 }), 12);
  assert.equal(dsv4Tokens({ completion_tokens: 7 }), 7);
  assert.equal(dsv4Tokens({ tokens_out: 3 }), 3);
  assert.equal(dsv4Tokens({ output_tokens: 0 }), 0);
  assert.equal(dsv4Tokens({}), 0);
  assert.equal(dsv4Tokens({ output_tokens: "nope" }), 0);
  assert.equal(dsv4Tokens(null), 0);
});

test("dsv4Summary splits flash/pro and ignores non-api kinds", () => {
  const records = [
    { kind: "api", model: "deepseek-ai/deepseek-v4-flash", output_tokens: 100, tps: 40 },
    { kind: "api", model: "deepseek-ai/deepseek-v4-flash", output_tokens: 60, tps: 20 },
    { kind: "api", model: "deepseek-v4-pro", output_tokens: 30 },
    { kind: "moa_ref", model: "deepseek-ai/deepseek-v4-flash", output_tokens: 999 },
    { kind: "api", model: "z-ai/glm-5.2", output_tokens: 50 },
    { kind: "error", model: "deepseek-ai/deepseek-v4-pro" }
  ];
  const sum = dsv4Summary(records);
  assert.equal(sum.flash.requests, 2);
  assert.equal(sum.flash.tokens, 160);
  assert.equal(sum.flash.tpsN, 2);
  assert.equal(sum.flash.tpsSum, 60);
  assert.equal(sum.pro.requests, 1);
  assert.equal(sum.pro.tokens, 30);
  assert.equal(sum.pro.tpsN, 0);
});

test("dsv4Summary tolerates junk", () => {
  const sum = dsv4Summary(null);
  assert.equal(sum.flash.requests, 0);
  assert.equal(sum.pro.requests, 0);
  assert.deepEqual(dsv4Summary([null, {}, { kind: "api" }]).flash.requests, 0);
});

test("dsv4ProShare is the escalation rate over DSv4 traffic only", () => {
  assert.equal(
    dsv4ProShare({ flash: { requests: 8 }, pro: { requests: 2 } }),
    20
  );
  assert.equal(dsv4ProShare({ flash: { requests: 0 }, pro: { requests: 0 } }), 0);
  assert.equal(dsv4ProShare(null), 0);
  assert.equal(dsv4ProShare({ flash: { requests: 0 }, pro: { requests: 3 } }), 100);
});

test("routingLane classifies the smart-routing lanes", () => {
  assert.equal(routingLane({ provider: "nvidia", model: "deepseek-ai/deepseek-v4-flash" }), "flash");
  assert.equal(routingLane({ provider: "deepseek", model: "deepseek-v4-pro" }), "pro");
  assert.equal(routingLane({ provider: "lmstudio", model: "qwen/qwen3.8-27b" }), "local");
  assert.equal(routingLane({ provider: "model-router", model: "hermes/main" }), "local");
  assert.equal(routingLane({ provider: "ollama", model: "x" }), "local");
  assert.equal(routingLane({ provider: "nvidia", model: "z-ai/glm-5.2" }), "nvidia");
  assert.equal(routingLane({ provider: "anthropic", model: "claude" }), "cloud");
  assert.equal(routingLane({ provider: "", model: "x" }), "other");
  assert.equal(routingLane({}), "other");
});

test("routingSummary orders lanes along the routing path and skips non-api", () => {
  const records = [
    { kind: "api", provider: "deepseek", model: "deepseek-v4-pro", output_tokens: 10 },
    { kind: "api", provider: "lmstudio", model: "qwen/qwen3.8-27b", output_tokens: 500 },
    { kind: "api", provider: "nvidia", model: "deepseek-ai/deepseek-v4-flash", output_tokens: 200 },
    { kind: "api", provider: "nvidia", model: "minimaxai/minimax-m3", output_tokens: 50 },
    { kind: "subagent_stop", provider: "lmstudio", model: "qwen/qwen3.8-27b" }
  ];
  const lanes = routingSummary(records);
  assert.deepEqual(lanes.map(l => l.lane), ["local", "flash", "nvidia", "pro"]);
  assert.equal(lanes[0].requests, 1);
  assert.equal(lanes[0].tokens, 500);
  assert.equal(lanes[3].tokens, 10);
  assert.equal(routingSummary(null).length, 0);
});
