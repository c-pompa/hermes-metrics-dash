"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const html = fs.readFileSync(
  path.resolve(__dirname, "..", "static", "index.html"),
  "utf8"
);

test("controls expose labels, grouped state, focus, and live feedback", () => {
  assert.match(html, /<label[^>]*for="custfrom"[^>]*>/);
  assert.match(html, /<label[^>]*for="custto"[^>]*>/);
  for (const group of ["rangesel", "metricsel", "volmode"]) {
    assert.match(
      html,
      new RegExp(`id="${group}"[^>]+role="group"[^>]+aria-label=`)
    );
  }
  assert.match(html, /:focus-visible/);
  assert.match(html, /id="conn"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.doesNotMatch(html, /id="activefilters"[^>]+aria-live=/);
  assert.match(html, /id="filterstatus"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(html, /aria-pressed=/);
});

test("dynamic clickable content uses controls or complete keyboard behavior", () => {
  assert.match(html, /function activateOnKeyboard\(/);
  assert.match(html, /function captureFocusKey\(/);
  assert.match(html, /function restoreFocusKey\(/);
  assert.match(html, /function renderAll\(\)\s*\{[^}]*captureFocusKey\(\)/s);
  assert.match(html, /function renderAll\(\)[\s\S]*restoreFocusKey\(focusKey\)/);
  assert.match(html, /class="[^"]*mchip[^"]*"[^>]*type="button"/);
  assert.match(html, /class="[^"]*fchip[^"]*"[^>]*type="button"/);
  assert.match(html, /class="[^"]*vname[^"]*"[^>]*type="button"/);
  assert.match(html, /class="[^"]*focusbtn[^"]*"[^>]*type="button"/);
  assert.match(html, /<tr data-root=/);
  assert.doesNotMatch(html, /<tr[^>]+role="button"/);
  assert.match(html, /class="[^"]*feed-focus[^"]*"[^>]*type="button"/);
  assert.match(html, /<button[^>]+class="head"[^>]+aria-expanded=/);
  assert.match(html, /data-focus-key=/);
});

test("every SVG chart has a meaningful title and description contract", () => {
  for (const id of ["chart", "volchart", "cpuchart", "memchart", "ctxchart", "effchart"]) {
    assert.match(
      html,
      new RegExp(`<svg[^>]+id="${id}"[^>]+role="(?:img|group)"[^>]+aria-labelledby="${id}-title ${id}-desc"`)
    );
    assert.match(html, new RegExp(`<title id="${id}-title">[^<]+</title>`));
    assert.match(html, new RegExp(`<desc id="${id}-desc">[^<]+</desc>`));
  }
});

test("interactive chart marks support keyboard, pointer, touch, and screen readers", () => {
  for (const id of ["chart", "volchart", "ctxchart", "effchart"]) {
    assert.match(html, new RegExp(`<svg[^>]+id="${id}"[^>]+role="group"`));
  }
  assert.match(html, /function attachChartInspector\(/);
  assert.match(html, /addEventListener\("focusin"/);
  assert.match(html, /addEventListener\("pointermove"/);
  assert.match(html, /addEventListener\("pointerdown"/);
  assert.match(html, /addEventListener\("keydown"/);
  assert.match(html, /ArrowRight/);
  assert.match(html, /tabindex="\$\{index === activeIndex \? "0" : "-1"\}"/);
  assert.match(html, /data-point-index=[^>]+aria-label=/);
});

test("tablet and mobile contracts preserve sticky controls, tables, and touch targets", () => {
  assert.match(html, /@media\s*\(max-width:\s*900px\)/);
  assert.match(html, /@media\s*\(max-width:\s*640px\)/);
  assert.match(html, /\.controls\s*\{[^}]*position:\s*sticky/s);
  assert.match(html, /\.scroll-x\s*\{[^}]*overflow-x:\s*auto/s);
  assert.match(html, /\.scroll-x\s+table\s*\{[^}]*min-width:/s);
  assert.match(html, /thead th\s*\{[^}]*position:\s*sticky/s);
  for (const selector of ["#hostsel", "#kindfilter", "#searchfilter", ".toggle", "button.vname"]) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(
      html,
      new RegExp(`${escaped}\\s*\\{[^}]*min-height:\\s*44px`, "s"),
      `${selector} has an explicit 44px mobile target`
    );
  }
  assert.match(
    html,
    /<label class="control toggle">[^<]*<input id="errorsonly" type="checkbox">[^<]*errors only<\/label>/,
    "the 44px errors-only label wraps its checkbox"
  );
  assert.match(html, /prefers-reduced-motion:\s*reduce/);
  assert.match(html, /\.wrow\s*\{[^}]*grid-template-columns:\s*1fr/s);
  assert.match(html, /\.vrow\s*\{[^}]*grid-template-columns:\s*1fr/s);
});

test("wide tables stay contained by responsive grid cards", () => {
  assert.match(
    html,
    /@media\s*\(max-width:\s*1050px\)\s*\{\s*\.cols\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s
  );
  assert.match(html, /\.cols\s*>\s*\*\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%/s);
  assert.match(html, /\.card\s*\{[^}]*min-width:\s*0[^}]*max-width:\s*100%/s);
  assert.match(
    html,
    /\.scroll-x\s*\{[^}]*width:\s*100%[^}]*min-width:\s*0[^}]*max-width:\s*100%/s
  );
  assert.match(html, /\.scroll-x\s+table\s*\{[^}]*min-width:\s*720px/s);
});
