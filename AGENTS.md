# Agent notes — hermes-metrics-dash

Live per-request LLM metrics dashboard, served on the **mini at :8899**
(http://10.88.1.208:8899). Stdlib-only Python (`app.py`) + vanilla JS in `static/`.

## Deploy

- Remote `mini` = `ssh://christianpompa@10.88.1.208/Users/christianpompa/hermes-metrics-dash`
  (SSH works BatchMode as `christianpompa@10.88.1.208`).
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
  fold-in. Selection: `METRICS_BACKEND` env → `METRICS_DASH_URL` env →
  loopback :8899 probe → LAN `http://10.88.1.208:8899` probe → local file
  (when it exists) → failing HTTP (useful error). Probes are cached ~60s, so
  topology changes (mini appears/disappears) flip sources within a minute.
  `findings()`/`usage_map()` are server-only — they raise in local-file mode.
- `plugin/dashboard/plugin_api.py` mounts at `/api/plugins/metrics-dashboard/`
  (`/recent` `/findings` `/usage-map` `/health` `/summary` + `/router-view`
  interop with the sibling `model-router` plugin). Everything degrades to
  `{"available": false}` instead of hanging.
- `plugin/dashboard/dist/index.js` is the web dashboard tab bundle (plain
  IIFE classic script, no build step; `window.__HERMES_PLUGIN_SDK__` only).
  Pure helpers are exported as `window.__METRICS_PAGE_HELPERS__` /
  `module.exports` and tested by `tests/page-helpers.test.js` (`node --test`).
- `desktop-plugin/plugin.js` uses the desktop SDK (`ctx.rest`, `ctx.storage`,
  `host.state` atoms) — no `DEFAULT_API`/localStorage URL config anymore.
- The Python half only loads when `metrics-dashboard` is in `plugins.enabled`
  in `config.yaml`; restart the desktop backend after changing that.
- `desktop-plugin/install.sh` (sed-patch flow) is deprecated; use
  `install-plugin.sh`.

## Overview workspace layout (#/)

The overview is a sidebar-workspace layout (`static/workspace.css` +
`static/workspace.js`, loaded before `main.js`):

- Category switching (rail ⇄ tabs ⇄ `.workspace[data-ws]`) persists in
  `localStorage["hermesMetricsWorkspace"]` — never the URL hash.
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
  `empty-response-detector`).
- Themes: `html[data-theme]` = light / dark / hermes / auto. `hermes`
  redefines the same CSS vars (index.html inline style) + loads
  `hermes-*.woff2`; canvas colors resolve via `cssColorTriplet()`, SVG uses
  `var()` directly — no JS changes per theme.
- `/static/classic.html` is the frozen pre-workspace layout (escape hatch,
  linked in the rail footer). Delete it once the new layout is proven.
- `#page-overview[hidden]` must keep `display:none` — the workspace CSS sets
  `display:flex` on the section, which would otherwise beat the `hidden`
  attribute used by the benchmark/events routers.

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
**✎ edit widgets** button; hidden ids persist in `localStorage["hev.hiddenWidgets"]`.
To add a widget: append `{id, title, note, h|html, draw(panel, pal, W)}` to
`WIDGETS` — keep ids unique and stable (they are stored in user browsers).
