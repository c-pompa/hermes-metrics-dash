"use strict";

// node --test coverage for the pure helpers exported by the web dashboard
// tab bundle (plugin/dashboard/dist/index.js). The bundle is a classic
// script; under node it skips the SDK registration path and exposes the
// helpers via module.exports.

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const helpers = require(path.resolve(
  __dirname, "..", "plugin", "dashboard", "dist", "index.js"
));

const {
  recordsOf, outputTokensOf, tpsOf, summarize, modelAvgTps,
  fmt, fmtTps, findingsRules, usageMapEntries,
  roleEntries, describeResolution, noteText, notesOf, sourceLabel,
} = helpers;

test("recordsOf tolerates bare arrays and wrapped shapes", () => {
  assert.deepEqual(recordsOf([{ a: 1 }]), [{ a: 1 }]);
  assert.deepEqual(recordsOf({ records: [{ a: 1 }] }), [{ a: 1 }]);
  assert.deepEqual(recordsOf({ items: [{ a: 2 }] }), [{ a: 2 }]);
  assert.deepEqual(recordsOf(null), []);
  assert.deepEqual(recordsOf({ available: false }), []);
});

test("outputTokensOf falls back across field spellings", () => {
  assert.equal(outputTokensOf({ output_tokens: 5 }), 5);
  assert.equal(outputTokensOf({ completion_tokens: 6 }), 6);
  assert.equal(outputTokensOf({ tokens_out: 7 }), 7);
  assert.equal(outputTokensOf({}), 0);
});

test("tpsOf prefers tps, then tokens_per_sec, then out/duration", () => {
  assert.equal(tpsOf({ tps: 12.5 }, 100), 12.5);
  assert.equal(tpsOf({ tps: null, tokens_per_sec: 9 }, 100), 9);
  assert.equal(tpsOf({ duration_s: 4 }, 100), 25);
  // tps can be null on LM Studio 0.4.x — missing duration yields null.
  assert.equal(tpsOf({ tps: null }, 100), null);
  assert.equal(tpsOf({ duration_s: 0 }, 100), null);
  assert.equal(tpsOf({ duration_s: 4 }, 0), null);
});

test("summarize aggregates only api records and sorts models by tokens", () => {
  const s = summarize({
    records: [
      { kind: "api", model: "m-a", output_tokens: 100, duration_s: 4 }, // 25 t/s
      { kind: "api", model: "m-a", output_tokens: 60, tps: 10 },
      { kind: "api", model: "m-b", output_tokens: 300, tps: 30 },
      { kind: "heartbeat" },
      { kind: "api", output_tokens: 40, tps: 5 }, // unknown model
    ],
  });
  assert.equal(s.requests, 4);
  assert.equal(s.tokens, 500);
  assert.equal(s.avgTps, (25 + 10 + 30 + 5) / 4);
  assert.deepEqual(s.models.map((m) => m.model), ["m-b", "m-a", "unknown"]);
  const ma = s.models.find((m) => m.model === "m-a");
  assert.equal(ma.requests, 2);
  assert.equal(ma.tokens, 160);
  assert.equal(modelAvgTps(ma), (25 + 10) / 2);
  // No usable tps anywhere => null averages, never NaN.
  const empty = summarize({ records: [{ kind: "api", model: "m-x" }] });
  assert.equal(empty.avgTps, null);
  assert.equal(modelAvgTps(empty.models[0]), null);
});

test("fmt compacts thousands and millions", () => {
  assert.equal(fmt(999), "999");
  assert.equal(fmt(1234), "1.2k");
  assert.equal(fmt(2500000), "2.5M");
});

test("fmtTps formats numbers and dashes the unusable", () => {
  assert.equal(fmtTps(12.34), "12.3");
  assert.equal(fmtTps(null), "—");
  assert.equal(fmtTps(NaN), "—");
});

test("findingsRules pulls the rules array defensively", () => {
  assert.deepEqual(findingsRules({ days: 7, rules: [{ rule: "R12" }] }), [{ rule: "R12" }]);
  assert.deepEqual(findingsRules({ available: false }), []);
  assert.deepEqual(findingsRules(null), []);
});

test("usageMapEntries normalizes the flat dict and drops envelope keys", () => {
  assert.deepEqual(usageMapEntries({ "m-b": "code", "m-a": "chat" }), [
    { model: "m-a", usage: "chat" },
    { model: "m-b", usage: "code" },
  ]);
  assert.deepEqual(usageMapEntries({ available: false, error: "down" }), []);
  assert.deepEqual(usageMapEntries({}), []);
  assert.deepEqual(usageMapEntries(null), []);
});

test("roleEntries resolves role -> live model across shapes", () => {
  assert.deepEqual(roleEntries({ roles: { main: "m-a", fast: { model: "m-b" } } }), [
    { role: "main", model: "m-a" },
    { role: "fast", model: "m-b" },
  ]);
  assert.deepEqual(roleEntries({ resolutions: { main: { live_model: "m-c" } } }), [
    { role: "main", model: "m-c" },
  ]);
  assert.deepEqual(roleEntries({ role_map: {} }), []);
  assert.deepEqual(roleEntries(null), []);
  assert.deepEqual(roleEntries({ roles: ["not", "a", "map"] }), []);
});

test("describeResolution handles strings, objects, and nulls", () => {
  assert.equal(describeResolution("m-a"), "m-a");
  assert.equal(describeResolution({ resolved: "m-b" }), "m-b");
  assert.equal(describeResolution({ current: "m-c" }), "m-c");
  assert.equal(describeResolution(null), "—");
  assert.equal(describeResolution({ candidates: ["m-x"], strict: true, resolved: null }), "—");
  assert.equal(describeResolution({ other: 1 }), '{"other":1}');
});

test("noteText / notesOf normalize string and object notes", () => {
  assert.equal(noteText("rolled main"), "rolled main");
  assert.equal(noteText({ text: "hi" }), "hi");
  assert.equal(noteText({ message: "yo" }), "yo");
  assert.deepEqual(notesOf({ notes: ["a", { note: "b" }] }), ["a", "b"]);
  assert.deepEqual(notesOf(["x"]), ["x"]);
  assert.deepEqual(notesOf(null), []);
});

test("sourceLabel labels http URLs and local-file mode", () => {
  assert.equal(sourceLabel({ source: "http", base_url: "http://100.73.11.35:8899" }),
    "http://100.73.11.35:8899");
  assert.equal(sourceLabel({ source: "local-file", path: "/home/u/.hermes/metrics/requests.jsonl" }),
    "local file /home/u/.hermes/metrics/requests.jsonl");
  // The local-file health() payload carries mode instead of source.
  assert.equal(sourceLabel({ mode: "local-file", path: "/x/requests.jsonl" }),
    "local file /x/requests.jsonl");
  assert.equal(sourceLabel({ source: "http" }), null);
  assert.equal(sourceLabel(null), null);
});
