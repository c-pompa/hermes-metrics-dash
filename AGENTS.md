# Agent notes — hermes-metrics-dash

Live per-request LLM metrics dashboard, served on the **mini at :8899** —
bound to loopback + Tailscale only (`METRICS_BIND=127.0.0.1,100.73.11.35`),
reached at http://100.73.11.35:8899; the LAN address refuses. Reads are open
to those binds; writes need the admin token and go through the
metrics-dashboard plugin (`/api/plugins/metrics-dashboard/write/<name>`,
Hermes session auth); `/ingest` takes per-host tokens (`METRICS_INGEST_AUTH`,
warn by default). Stdlib-only Python (`app.py`) + vanilla JS in `static/`.

## Deploy

- Remote `mini` = `ssh://christianpompa@100.73.11.35/Users/christianpompa/hermes-metrics-dash`
  (SSH works BatchMode as `christianpompa@100.73.11.35` — Tailscale IP, stable across VLAN moves; mini's wired IP is now 10.88.15.208 on AI-Internal VLAN 40).
- The mini checks out `main` and usually has **uncommitted WIP** — always
  `git stash push` before merge/pull and `git stash pop` after; never force-reset there.
- `origin/main` moves without this local clone — fetch first; don't assume local `main` is current.
- Restart the service after code changes:
  `launchctl kickstart -k gui/$(id -u)/ai.hermes.metricsdash`
- Mini's system python is 3.9 (`/usr/bin/python3`) — **no PEP 604 unions** (`X | None`),
  no 3.10+ syntax in anything launchd runs (e.g. `hitl_forwarder.py`).

## Tests

`python3 -m unittest discover -s tests -p "test_*.py"` (unittest, not pytest).
JS syntax check: `node --check static/<file>.js`.
Demo/lab pages (`static/demo-*.html`, `demo-*.js`) are **gitignored and
untracked** — local-only, so the lab URLs below 404 on a fresh clone. Ship
one deliberately with `git add -f static/demo-x.html`.
Widget Lab carry-over helpers: `node --test tests/widget-lab-hermes.test.js`
(usable set at `/static/demo-usable.html`, original mocks at `/static/demo-widget-lab.html`, mapping in `docs/WIDGET-LAB-CARRY.md`).
Hover tips (`{title, meta}`) cover every carry-over chart; live `/api` wiring is still one-by-one.
runs-v1 lab (Overview candidate, not patched yet): `/static/demo-runs.html#/range=6h`,
helpers `static/runs-lab.js`, `node --test tests/runs-lab.test.js`. Process: `docs/LAB-THEN-PATCH.md`.
context-v1 lab (Memory & KV candidate): `/static/demo-context.html#/range=6h`,
helpers `static/context-lab.js`, `node --test tests/context-lab.test.js`.
memory-v1 lab (KV pool + efficiency, not patched yet): `/static/demo-memory.html#/range=6h`,
helpers `static/memory-lab.js`, `node --test tests/memory-lab.test.js`.
speed-v1 lab (Overview tok/s isolation, not patched yet): `/static/demo-speed.html#/range=6h`,
helpers `static/speed-lab.js`, `node --test tests/speed-lab.test.js`
(shared-y IQR bands + `#lanes` small multiples + `#heat` median heatmap).
fan-v1 lab (Live ops MoA radial, not patched yet): `/static/demo-fan.html#/range=6h`,
helpers `static/fan-lab.js`, `node --test tests/fan-lab.test.js`.
router-v1 lab (Routing & roles candidate, not patched yet): `/static/demo-router.html#/range=6h`,
helpers `static/router-lab.js`, `node --test tests/router-lab.test.js`
(family sankey from `/api/recent` + role bars from `/api/router-usage`).

## Hermes outbound-webhook ingest (push-based records)

`POST /ingest/hermes-webhook?host=<label>` receives Hermes' outbound-webhook
deliveries (`hooks.outbound` in `~/.hermes/config.yaml`, see
`agent/outbound_webhooks.py` in the fork): one POST per hook firing, HMAC
`X-Hermes-Signature-256: sha256=<hex>` over the raw body. `app.py` verifies
the signature (shared secret from env `HERMES_OUTBOUND_WEBHOOK_SECRET`, else
`~/.hermes/.env`; no secret ⇒ unsigned mode + startup warning), dedupes on
`delivery_id` (bounded in-memory cache + deterministic translation so the
sqlite `dedup_key` is the cross-restart backstop), translates the delivery
into the exact raw-record shape `hooks/metrics-emit.py` writes
(`translate_webhook`), and stores via the same `normalize()`/`Store` path as
`/ingest`. The `?host=` query param carries the machine label (mbp/mini).
Tests: `tests/test_hermes_webhook.py`.

When the webhook covers `post_api_request` / `api_request_error` /
`subagent_stop` for a machine, that machine's `hooks:` shell-hook wiring for
`metrics-emit.py` must come OUT of config.yaml or every request double-counts
(webhook + forwarder-tail records differ in ts/enrichment, so dedup_key does
not collapse them). The forwarder still runs for what the webhook can't see:
guardrail_halt/guardrail_block (agent.log tail), router/clientgate JSONL,
moa-refs.jsonl, and the periodic host_stats/benchmark samples.

## Hermes plugin (`plugin/`)

The repo also ships a Hermes plugin (id `metrics-dashboard`), installed by
`install-plugin.sh` into `${HERMES_HOME:-~/.hermes}/plugins/metrics-dashboard/`
(Python half) and `.../desktop-plugins/metrics-dashboard/plugin.js` (desktop
half). `app.py` stays a standalone launchd service — the plugin is a thin
adapter over it.

- `plugin/metrics_core.py` is the data layer (stdlib-only, **py3.9-compatible**
  — it may run on the mini). Backend seam: `HttpBackend` → app.py HTTP;
  `LocalFileBackend` → `$HERMES_HOME/metrics/requests.jsonl` direct (the
  single-instance mode); `SqliteBackend` is a documented stub for the future
  fold-in. Selection: `METRICS_BACKEND` env → `METRICS_DASH_URL` env (the
  pin for Tailscale/custom topologies) → loopback :8899 probe →
  `REMOTE_BASE_URLS` (Tailscale only; override the list via
  `METRICS_DASH_REMOTES`, comma-separated) → local file (when it
  exists) → failing HTTP (useful error). Probes are cached ~60s, so
  topology changes (mini appears/disappears) flip sources within a minute.
  `findings()`/`usage_map()` are server-only — they raise in local-file mode.
- `plugin/dashboard/plugin_api.py` mounts at `/api/plugins/metrics-dashboard/`
  (`/recent` `/findings` `/usage-map` `/health` `/summary` `/moa/summary` +
  `/router-view` interop with the sibling `model-router` plugin — the payload
  also carries the router's `write_enabled` gate flag — and
  `POST /router-reload`, a `MODEL_ROUTER_ALLOW_WRITE`-gated proxy for the
  daemon's `/router/reload` used by the G1 pane footer). Everything
  degrades to `{"available": false}` instead of hanging. It also serves
  `WS /events`:
  a 2s server-side tail of the active `metrics_core` backend with a
  timestamp watermark (`diff_records`), pushing only unseen records; auth
  delegates to `hermes_cli.web_server._ws_auth_ok` (kanban pattern).
- `plugin/dashboard/dist/index.js` is the web dashboard tab bundle (plain
 IIFE classic script, no build step; `window.__HERMES_PLUGIN_SDK__` only).
 Pure helpers are exported as `window.__METRICS_PAGE_HELPERS__` /
 `module.exports` and tested by `tests/page-helpers.test.js` (`node --test`).
 Findings tab is the live Eval carry-over: Summary (clean-share spark +
 pass bars), Firing (crit/warn), Compare (`summary.recent_1h` pair picker:
 Qwen3.8 router vs main, GLM 5.3 vs lite, or custom models).
 Overview tab is the live Traces empty/active carry-over: Empty / Live
 toggle over `/summary.recent_1h` (KPIs, 5-min spark, recent feed).
- `desktop-plugin/plugin.js` uses the desktop SDK (`ctx.rest`, `ctx.socket`,
  `ctx.storage`, `host.state` atoms) — no `DEFAULT_API`/localStorage URL
  config anymore. Socket frames and poll responses share ONE merge/dedupe
  path (`mergePayload`); the 10s poll stays as fallback (OAuth remotes where
  `ctx.socket` is a no-op) and backs off to 60s once the socket is live.
  Pulse helpers (`sparkBuckets`, `relAge`, `newestApiTs`, `hourBusy`,
  `freshWithin`, `parseLastSeenTs`) live in a marked block in that file and are tested by
  `tests/pulse-helpers.test.js` (extract + eval; Hermes blob-loads plugin.js
  so a sibling module cannot be imported). Validate plugin.js as ESM
  (`node --input-type=module -e "import('file:///abs/plugin.js')"`) — not
  `node --check` — then re-run `./install-plugin.sh` so the desktop app
  loads the installed copy.
- The Python half only loads when `metrics-dashboard` is in `plugins.enabled`
  in `config.yaml`; restart the desktop backend after changing that.

## Overview workspace layout (#/)

The overview is a sidebar-workspace layout (`static/workspace.css` +
`static/workspace.js`, loaded before `main.js`):

- Category switching (rail ⇄ `.workspace[data-ws]` — the `#wscats` tabs are
  gone) persists in `localStorage["hermesMetricsWorkspace"]` — never the URL hash.
- **Charts measure their containers at render time** — after any workspace
  switch or `<details>` toggle, `workspace.js` calls `renderAll()`. Hidden
  workspaces render zero-size until then.
- Role usage (`#routerusage`/`#routerdegrade`) and analysis notes
  (`#routernotes`) live in the right slide-out panel (`#wspanel`), moved out
  of the router `<details>`. All other ids stayed put when the markup moved.
- The "Guardrails & empty responses" diagnostic (Live ops workspace) renders
  `guardrail_halt` / `guardrail_block` records (tailed from
  `~/.hermes/logs/agent.log` by `forwarder.py`) plus client-side R13
  empty-response stats from `assistant_content_chars` — mirrors of
  `health_rules.py` R12/R13 (beta widgets `guardrail-halt-detector` /
  `empty-response-detector`). Live ops panel order is severity-first:
  guardrails, per-model variance, then MoA execution.
- Every diagnostic `<details>` gets a `.diagsum` chip injected at boot
  (`refreshDiagnosticSummaries` in `main.js`): `diagnosticSummary` returns
  `[text, hasData, warn]` — the chip summarizes the panel while collapsed
  (e.g. MoA median turn time, worst-host RAM ≥85% as `warn`/`--critical`,
  guardrail event counts), and panels with data auto-open until the user
  toggles one manually (`diagnosticUserToggled`, session-only).
- The Model pool panel also lists recent load/evict transitions
  (`poolChanges` in `fleet.js`, contiguous ≤10 min snapshot diffs) under the
  "pool now" chips.
- The Fleet workspace leads with a "Hosts" panel (`#fleetpage`) rendered by
  the same `renderFleetInto` as the overview fleet card (cloud pseudo-host
  included) — the Fleet page is the superset of the overview strip. Variance
  rows flag `drift ▲/▼` when the latest call lands outside its own p25–p75
  box (n≥4). Fleet/Live-ops summaries carry a `.diagwhy` one-liner stating
  what the panel is worth monitoring for.
- Themes: `html[data-theme]` = light / dark / hermes / auto. `hermes`
  redefines the same CSS vars (index.html inline style) + loads
  `hermes-*.woff2`; canvas colors resolve via `cssColorTriplet()`, SVG uses
  `var()` directly — no JS changes per theme.
- Routing hides the overview via `body[data-page]` CSS (`workspace.css`),
  driven by `syncRoute` — not the `hidden` attribute. The
  `#page-overview[hidden]` `display:none` rule stays as a safety net because
  the workspace CSS sets `display:flex` on the section.

## #/events page (hitl-v1 event feed)

Data path: hitl-v1 (:8010) SSE → `hitl_forwarder.py` (launchd `ai.hermes.hitlfwd` on mini)
→ `POST /ingest` (`event: "hitl_event"`) → `hitl_events` table → rebroadcast on dashboard
SSE `/events` → `static/events.js` (backfill: `GET /api/hitl-events`).

- `hitl_events.py` owns severity/lane classification — extend `classify_sev` /
  `classify_lane` there when hitl-v1 adds event types.
- hitl-v1's SSE payload is `str(dict)` (Python repr), not JSON — the forwarder
  falls back to `ast.literal_eval`. If hitl-v1 ever emits strict JSON, both paths work.
- The page is a hash route; `static/filters.js` must keep exempting `/events`
  from overview hash-state (or the hash gets rewritten to `#/range=…`).
- Canvas 2D cannot parse `var()`/`color-mix()` — use the `paints()`/`hexA()`
  helpers in `events.js` for any canvas paint.

### Widget registry (industry view)

The "Industry view" section on `#/events` is driven by `WIDGETS` in
`static/events.js`. Each widget has a **unique `id`** (e.g. `sev-per-hour`,
`pipeline-latency`, `trace-waterfall`). Users hide/re-add widgets via the
**edit widgets** button; hidden ids persist in `localStorage["hev.hiddenWidgets"]`.
To add a widget: append `{id, title, note, h|html, draw(panel, pal, W)}` to
`WIDGETS` — keep ids unique and stable (they are stored in user browsers).
