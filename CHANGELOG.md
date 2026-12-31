# Changelog

## 2026-10-04 — security: loopback + Tailscale bind, admin token for writes, per-host ingest tokens

The collector answered on every interface (`*:8899`, LAN included) and
`POST /api/env-mode` could rewrite config and restart the gateway with no
auth. Now:
- `METRICS_BIND` takes a comma-separated list; the mini plist binds
  `127.0.0.1,100.73.11.35` (loopback + Tailscale). Later addresses retry until up.
- Dashboard write routes need the admin token (`auth_tokens.py admin-init`).
  The metrics-dashboard plugin relays writes through
  `/api/plugins/metrics-dashboard/write/<name>` behind Hermes session auth; the
  :8899 buttons now say to use Hermes Desktop > Metrics.
- `/ingest` checks a per-sender token bound to host labels
  (`auth_tokens.py ingest-issue`). `METRICS_INGEST_AUTH=warn` by default (log
  hourly per host/problem), `enforce` returns 401. All four senders
  (forwarder, hitl_forwarder, harness collector, Windows forwarder) send
  `METRICS_INGEST_TOKEN` or `~/.hermes/metrics/ingest.token`.
- plugin `metrics_core`: the LAN remote (10.88.15.208) is dropped; Tailscale only.

## 2026-09-27 — fix: router stream stalls logged as errors, not slow 200s

A routed call whose upstream stream died mid-generation (read timeout at the
600s cap, LM Link hop dropping — the cerebras-on-pomps-pc symptom) was logged
by the router as status 200 with no usage, so stalls looked like slow
successes everywhere. The router now detects the mid-stream failure and logs
status 598 (`STREAM_STALL_STATUS`; non-streamed responses get an honest 598
to the client too, since nothing was sent yet). `app.py` `normalize()` and
the plugin's `metrics_core._normalize_local_record` map router/clientgate
records carrying `error_type` to `kind="error"`, so stalls land in the
Errors tile, the recent-errors feed, the speed chart's error markers, and
`/api/router-usage` error counts. Tests: `test_router_error_record_normalizes_to_error_kind`
(test_core.py), `test_local_file_router_error_maps_to_error_kind`
(test_metrics_core.py). Router side: `~/.hermes/model-router/router.py`
(deployed) + `internal-repos/hermes-model-router/router.py`.

## 2026-09-27 — fix: local (router-routed) models missing from widgets

Local-model traffic routed through the model router (:8867) lands in the
store as `router_request` records (the forwarder's exec-log tail — the only
trail for hook-less clients), but every request widget filtered to
`["api","moa_turn","moa_ref"]`, so local models vanished from the tiles,
speed/volume/efficiency charts, per-model variance, model stats, and the
plugin/desktop summaries while paid direct-API models kept showing.

- Widgets now count `router_request` via a shared `REQUEST_KINDS`
  (`static/state.js`, used by `main.js`/`charts.js`); feed chip label
  "router". Plugin tab (`plugin/dashboard/dist/index.js`) and desktop pane
  (`desktop-plugin/plugin.js`) kind filters match.
- Double-count guard: a hook-equipped caller produces both an `api` row
  (model = role alias) and a `router_request` row (model = resolved model)
  for one call. `/api/recent` drops the router twin (`drop_router_twins` —
  label == api model, ts within 3s, output tokens equal when both report);
  `appendLiveRecord` applies the same check for SSE pushes (the forwarder
  POSTs hook rows before router rows in each batch, so the twin is always
  already in the store). Router-only rows always survive.
- Test: `test_recent_drops_router_request_twins` in
  `tests/test_http_smoke.py`.

## 2026-09-16 — router-v1 lab (live role router)

Isolated lab at `/static/demo-router.html#/range=6h` (rail: **router-v1 lab**).
Keeps the Widget Lab Role router sankey, but ribbons are live model-family
lanes (local / glm / qwen / nvidia) from `/api/recent` — never DSv4
flash/pro. Pin a family to isolate hover and filter the role log.
`/api/router-usage` drives per-role bars; `/api/router-status` is the
presence table. Blended cost is per-session max `cost_usd` / requests.
Live on :8899; mock otherwise. Routing & roles workspace is not patched.
Helpers `static/router-lab.js`, tests `tests/router-lab.test.js`.

## 2026-09-16 — speed-v1 lab (tok/s isolation)

Isolated lab at `/static/demo-speed.html#/range=6h` (rail: **speed-v1 lab**).
Keeps Overview's axes and tok/s · duration · output tokens switch, but
drops the polyline of raw requests. Three encodings of the same buckets:
**IQR band + median** on a shared y, **one row per model** (`#lanes`),
and a **median heatmap** (`#heat`) that maps value to color so idle
buckets stay empty. Pin a model to see raw requests as dots on the
shared-axis chart. Isolation hover, `{title, meta}` tips, failed-request cross on
the baseline. Live `/api/recent` on :8899; mock otherwise. Overview is
not patched. Helpers `static/speed-lab.js`, tests `tests/speed-lab.test.js`.

## 2026-09-15 — memory-v1 lab (KV pool + efficiency)

Isolated lab at `/static/demo-memory.html#/range=6h` (rail: **memory-v1 lab**).
Cleans up the two remaining Memory & KV panels: **KV occupancy** is an area
plus dashed cap, model chips, isolation hover, and a fill gauge of peak
in-flight vs `MODEL_POOL_CAPS`; **efficiency** keeps the log-x scatter and
10/30/60 tok/s guides but colors and isolates by model like H2H dots, with
`{title, meta}` tips per request. Live `/api/recent` when served from :8899;
mock sessions otherwise. Overview Memory & KV is not patched yet. Helpers
`static/memory-lab.js`, tests `tests/memory-lab.test.js`.

## 2026-09-15 — context-v1 lab (step-line growth + session gauge)

Isolated lab at `/static/demo-context.html#/range=6h` (rail: **context-v1 lab**).
Shows a cleaner Context growth treatment than Overview's eight same-color
polylines: **step lines** (tokens hold until the next call), color per
conversation, isolation hover with `{title, meta}` tips, compaction ▼ /
error cross, and a Widget Lab fill gauge for the selected session vs that
model's loaded ctx (`MODEL_POOL_CAPS`). Live `/api/recent` when served from
:8899; mock sessions otherwise. Overview Memory & KV is not patched yet.
Helpers `static/context-lab.js`, tests `tests/context-lab.test.js`.

## 2026-09-15 — Mock carry-over hover on every chart

`/static/demo-widget-lab.html` now hovers/clicks the same `{title, meta}`
tooltip on every qualified Widget Lab chart (findings spark, ingest buckets,
MoA rays, router lanes, request bars, rule sparks, duration heatmap, ceiling
bins, context gauge ticks, H2H dots, tool nodes/edges, cost stacks, error
steps). Empty ingest copy and skipped media frames stay non-chart. Helpers in
`static/widget-lab-hermes.js`; tests in `tests/widget-lab-hermes.test.js`.
Live plugin wiring is still one widget at a time.

## 2026-09-15 — Rework carried: router lanes + H2H Compare dots

The two Rework items are live on the plugin. **Routing tab**: a "Traffic
lanes · model family" bar buckets `recent_1h` api records into local / glm /
qwen / nvidia (`trafficLaneOf` / `trafficLanes` / `trafficLaneTip`) — no DSv4
flash/pro anywhere; the roles table stays. **Findings → Compare**: a
head-to-head dot strip per metric (requests, avg tok/s, error rate, cost/1k
out) for the active pair on a shared 0..1 scale (`h2hDots`); the context
gauge stays skipped (no pool caps in the pipeline). Review page
`/static/demo-usable.html` flips both stages to Live and redraws the mock
sankey with the live lane buckets — and is now actually tracked
(`.gitignore` exception; MR !14's copy was silently ignored by `demo-*.html`).
Helpers covered in `tests/page-helpers.test.js`.

## 2026-09-15 — runs-v1 lab (request volume vs errors)

Isolated lab at `/static/demo-runs.html#/range=6h` (rail: **runs-v1 lab**).
Live `/api/recent` stacked ok/error bars using the same hash range/host
tokens as Overview. Does not patch `index.html` or Classic. Helpers in
`static/runs-lab.js`, tests in `tests/runs-lab.test.js`. Lab→patch process:
`docs/LAB-THEN-PATCH.md`.


## 2026-09-15 — Usable-widget gallery (plugin + :8899)

New review page at `/static/demo-usable.html` (rail: **Usable widgets**). Same
Widget Lab frames as the carry mocks, scored Live / Ready / Rework / Later
for the Hermes plugin tab and the full dashboard. Compare copy is Qwen/GLM
pairs; DSv4 flash/pro and desktop MoA are marked rework/later. Original
mocks stay at `/static/demo-widget-lab.html`.

## 2026-09-15 — Plugin Overview: Traces empty/active

Overview is the live Widget Lab ingest card: Empty / Live toggle over
`summary.recent_1h`. Live shows 1h KPIs, a 12-bucket 5-min spark, the newest
api/error/moa rows, and the per-model table. Empty shows the waiting copy plus
the three shell-hook snippet. Defaults to Live when any `kind=api` record is
in the hour. Helpers `ingestHour` / `ingestFeed` / `ingestSparkTip` in
`plugin/dashboard/dist/index.js`, covered by `tests/page-helpers.test.js`.

## 2026-09-15 — Desktop pane: retired Roles / MoA / Notes / DSv4 Routing

The G1 pane keeps only the metrics surface: Pulse header + KPI tiles +
sparkline + per-model rows + ticker + footer (reload config, dashboard ↗).
The four model-router sections are gone from the desktop UI, along with
their helpers (`fleetKpis`…, `dsv4-helpers` block, `parseNote`,
`shortRole`, `staggerStyle`), components (`FleetView`, `RoleRow`,
`ModelGroupRow`, `ModelRoleRow`, `Dsv4View`, `MoaVoiceCard`, `MoaFanIn`,
`NoteCard`), persisted keys (`g1RolesCollapsed`, `g1NotesCollapsed`,
`g1MoaCollapsed`, `g1FleetGroup`, `g1FleetActive`, `g1Dsv4Collapsed`,
`g1Dsv4Lens`), and the MoA summary query. `routerSections()` now returns
only the `up` availability flag (header title + footer "reload config").
Tests `tests/dsv4-helpers.test.js`, `tests/fleet-helpers.test.js`, and
`tests/fleet-live-helpers.test.js` were removed with them; the
model-router desktop plugin remains the surface for roles/notes routing
data. Static-side overviews (MoA waterfall, `/api/router-notes`) are
untouched.

## 2026-09-15 — Findings Compare: selectable model pairs

Findings third pane is **Compare**, not Flash vs pro. DeepSeek is 4.1-only
now, so the pane compares live selections: Qwen3.8 router (`qwen/qwen3.8-27b`)
vs main (`qwen3.8-27b-hermes`), GLM 5.3 vs lite (`z-ai/glm-5.3-flash`), or any
two models from `/recent`. Matching is exact on the trailing id so `glm-5.3`
does not swallow `glm-5.3-flash`. Choice persists in
`localStorage["hermesMetricsComparePair"]`.

## 2026-09-15 — Plugin Findings tab: Eval nightly-regression

The Hermes plugin Findings tab now uses the Widget Lab Eval layout on live
`/findings`: clean-share spark + pass bars (Summary), crit/warn cases
(Firing), and a selectable model Compare pane from `summary.recent_1h`.
Helpers in `plugin/dashboard/dist/index.js`, covered by
`tests/page-helpers.test.js`.

## 2026-09-15 — Widget Lab carry-over demo page

New mock gallery at `/static/demo-widget-lab.html` (rail: **Widget lab**):
ten Widget Lab frames remapped onto Hermes surfaces (findings, empty ingest,
MoA fan-out, DSv4 router sankey, request volume, health-rule heatmap, duration
ceiling, context + flash/pro, tool graph, cost + errors). Media / prompt-eval
frames are skipped. Helpers in `static/widget-lab-hermes.js`, covered by
`tests/widget-lab-hermes.test.js`. Mapping: `docs/WIDGET-LAB-CARRY.md`.
MoA fan-out is a 190-call mock turn: hover or click a ray/point for host,
duration, and status; All / Proposers / Stuck lenses; Replay turn.
The other nine carry-over charts now share the same hover/click tip
(`title` + `meta`) on bars, lanes, cells, dots, and nodes.

## 2026-08-18 — Roles roster: live/standby split + unassigned-models group

The Roles section now shows **only roles whose resolved model is confirmed
loaded by the router's presence poll** — "what we currently have available".
Two new groups sit below the roster:

- **standby · N** — roles that resolve only by fallthrough (nothing in their
  candidate chain is loaded right now), rendered dimmed with their idle
  RoleRow. Previously these sat in the main roster looking indistinguishable
  from live roles (e.g. `hermes/vision` resolving to the OCR fallthrough).
- **loaded · no role · N** — models live on the fleet that no role claims,
  so spare capacity is visible instead of hidden (e.g. a freshly loaded
  model before it's added to a chain).

Liveness keys off the resolved candidate's `live` flag in
`candidates_detail`, not on `resolved` alone — non-strict roles resolve via
fallthrough even when nothing is loaded. Helpers live in a marked
`fleet-live-helpers` block (`fleetRoleLive` / `fleetSplitLive` /
`fleetUnassignedModels`), covered by `tests/fleet-live-helpers.test.js`.
The router config itself needed no prune — every candidate in
`router-config.json` cross-checks as present on the fleet.

## 2026-08-18 — DSv4 Routing section (flash/pro split + smart-routing lens)

New collapsible **DSv4 Routing** section in the G1 pane, tracking the
"flash-first, pro-by-exception" DeepSeek V4 architecture
(`hermes-dsv4-routing-strategy.md`). Computed client-side from the same
`/recent` records the Metrics section already polls — no new backend route.
Two lenses, selected by a chip pair matching the FleetView idiom:

- **flash/pro** (default): `flash req` / `pro req` / `pro share` KPIs plus
  per-model token-share rows. Pro share is the escalation rate; the caption
  notes it should stay low. Idle DSv4 traffic renders a dashed empty state
  (same treatment as the MoA idle box).
- **routing**: the smart-model-routing lane breakdown — `local` (lmstudio /
  model-router / ollama providers), `flash`, `nvidia` (other free-tier
  models), `pro`, `cloud`, `other` — as token-share rows ordered along the
  routing path.

Classification is by substring on the record's model id
(`deepseek-v4-flash` / `deepseek-v4-pro`), so both the NVIDIA-hosted and
direct-deepseek provider ids land in the right lane. Helpers live in a
marked `dsv4-helpers` block in `desktop-plugin/plugin.js` and are covered
by `tests/dsv4-helpers.test.js` (extract+eval, same pattern as the fleet
helpers). View state persists under `g1Dsv4Collapsed` (default collapsed)
and `g1Dsv4Lens`.

## 2026-08-16 — Roles "active" signal now tracks a fresh 1h window

The Roles "active" count, the active-only filter, and the per-role busy dot
previously keyed off the **24h** usage map, so the number effectively froze
(only changing when a role first touched traffic or aged out a full day
later). They now derive from a new `usage_1h` section on `/router-view`
(`router_core.usage(since="1h")`), matching the Metrics section's hour
window and making the pane respond to live usage. The 24h map is retained
for per-role `req`/`err`/`p95` and the token-share bars, which read better
over a longer horizon. `RoleRow` / `ModelRoleRow` take an explicit `active`
prop (fixes `ModelRoleRow`'s dead `spec.requests` busy check); the stacked
roster still sorts busiest-first by 24h traffic. Covered by
`tests/fleet-helpers.test.js` (stats1h) and `tests/test_plugin_api.py`
(`usage_1h` present on router-core, degraded on HTTP fallback).

## 2026-08-16 — Roles view selector (orthogonal) + live pulse

The Roles KPI strip is now a **group-by selector + independent active
toggle** — two orthogonal dimensions instead of three mutually-exclusive
modes. `N roles` / `N models` pick the roster lens (stacked role rows vs.
grouped by resolved model id, busiest model first, with an active/total count
per model); `N active` filters **either** lens down to roles with 24h
traffic. Choice persists under `g1FleetGroup` / `g1FleetActive` (the retired
single-mode `g1FleetView` key is cleared on load). `fleetActiveRoles` /
`fleetGroupByModel` helpers are marked in `plugin.js` and covered by
`tests/fleet-helpers.test.js`.

Live pulse: status dots only **pulse** while a request landed within the last
10s (`freshWithin`, decoupled from the hour-window `busy` that keeps the dot
green). A 1s ticker re-renders the pane so the "last request …" age and the
pulse keep advancing even when the socket is live and no new records push —
an idle pane no longer freezes its age or pulses on stale data. `freshWithin`
lives in the pulse-helpers block and is covered by `tests/pulse-helpers.test.js`.

## 2026-08-13 — G1 pane organization + motion pass

Organization: the Metrics section header carries the status dot (title is
just "Metrics" — "last hour" now appears only in the sparkline caption);
the `gateway · model · live/polling` line moved out of the section body to
the footer, above shortened `reload config` / `dashboard ↗` actions that
no longer wrap at 260px. Roles sort active-first by 24h requests; idle
roles compress to one dot + name + model line. Notes dropped the boxed
cards for the same border-bottom list idiom as model/role rows, with a
2-line title clamp instead of one-line truncation.

Motion: token-share bars ease width changes (400ms) instead of jumping on
poll; status dots cross-fade color and pulse via the Web Animations API
while live (no keyframes — inline-styles-only constraint holds); section
chevrons rotate one ▸ glyph in sync with the Reveal instead of swapping
glyphs; Reveal enter/exit is asymmetric (220ms ease-out in, 160ms ease-in
out) so the MoA active↔idle swap no longer height-wobbles; role/note rows
stagger in (25ms/row, capped) on section expand; KPI values use
tabular-nums. All of it is skipped under `prefers-reduced-motion`.

## 2026-08-13 — G1 Roles/Notes layout + fleet token-share bar

Roles rows stack: role name on its own line, model id scrollable with a
tooltip, 24h stats, then a token-share bar of `tokens_in` vs the fleet
total (same 2–100% clamp as ModelRow). Notes cards are a kind/date meta
row plus one content line. Fleet helpers (`fleetKpis`, `fleetTokenTotal`,
`roleSharePct`) are marked in `plugin.js` and covered by
`tests/fleet-helpers.test.js`.

## 2026-08-12 — Pulse header on the desktop metrics pane

The G1 pane’s “Metrics · last hour” block no longer shows three zero KPI
tiles when the hour is quiet. Idle is a compact status line (dot + last-seen
age). A busy hour fades in the three KPI tiles (requests / output tok /
best t/s), a 1h request sparkline, and per-model share rows (~220ms), then
fades them out when the hour is empty again. Reveal stays mounted while
closed so idle→busy and section expand actually animate. `haptic('open'|
'close')` fires on that edge. Section expand/collapse and the MoA
active/idle swap use the same motion (`prefers-reduced-motion` skips it).
Helpers: `tests/pulse-helpers.test.js` extracts the marked block from
`plugin.js` (single source; no sibling copy, no `document.head` CSS inject).
`g1LastSeenTs` is validated on read/write. Section toggles expose
`aria-expanded`; closed Reveal is `aria-hidden`.

## 2026-08-02 — Push-based event delivery: plugin WS channel + Hermes outbound-webhook ingest

Two halves of one theme — metrics reach the dashboard by push instead of
polling/tailing wherever the transport allows it.

- **Plugin `WS /events` channel** (`plugin/dashboard/plugin_api.py` +
  `desktop-plugin/plugin.js`): the Hermes desktop plugin tails the active
  `metrics_core` backend server-side (~2s, fingerprint watermark) and pushes
  only new records to connected desktop clients; the desktop pane merges
  frames into its React Query cache for instant render and backs the poll
  off 10s → 60s while the socket is live. Poll-only behavior is preserved
  verbatim on OAuth remotes where `ctx.socket` is a no-op. Disconnects are
  reaped via receive-timeout (no per-client task leaks). Dead code removed:
  `desktop-plugin/install.sh` (deprecated DEFAULT_API-era sed patch flow).
- **Hermes outbound-webhook ingest** (`app.py`:
  `POST /ingest/hermes-webhook?host=<label>`): receives signed lifecycle
  events from Hermes' new `hooks.outbound` feature (HMAC-SHA256,
  `X-Hermes-Signature-256`, secret from env or `~/.hermes/.env`), dedupes by
  `delivery_id` (bounded FIFO + sqlite `dedup_key` backstop), and translates
  `post_api_request` / `api_request_error` / `subagent_stop` payloads into
  the existing record schema — storage reuses `normalize()`/`Store.insert`,
  no parallel pipeline. Error records now carry the actual error message
  (the webhook wire delivers `error={type,message}`; the jsonl path never
  had it). Replaces the `metrics-emit.py` shell-hook wiring (removed from
  both gateways' configs to avoid double-counting); `forwarder.py` stays
  for guardrail tailing, router/clientgate logs, `moa-refs.jsonl`, and
  host/pool stats — no hook events cover those yet.
- Tests: `tests/test_plugin_ws.py` (11), `tests/test_hermes_webhook.py`
  (23) — full suite green on system python and the fastapi venv.

## 2026-08-01 — Guardrail-halt + empty-response detection (R12/R13, beta)

Born from session `20260730_231425_926af4` (2026-07-31): a read_file loop
tripped hermes's tool guardrails until the turn ended
(`reason=guardrail_halt`), and the model repeatedly returned 0 visible chars
with finish=stop (reasoning-only replies, "healed empty non-final message"
sanitizer warnings on every later call). Both failure modes were invisible on
the dashboard — guardrail events never reached requests.jsonl.

- **R12 [BETA] guardrail-halt detector** (`guardrail-halt-detector` widget):
  fires when a session's turn ends `reason=guardrail_halt` (warn; crit at
  ≥3 halts), naming the blocked tools. New signal source: `forwarder.py`
  additionally tails `~/.hermes/logs/agent.log` (plain-text tailer, seeds at
  EOF on first sight — no history backfill) and parses only the
  `Turn ended: reason=guardrail_halt` and tool-guardrail block lines into
  `guardrail_halt` / `guardrail_block` records. Parser tolerates hermes's
  truncated log lines (the guardrail JSON tail, incl. the code value, is
  often cut mid-string).
- **R13 [BETA] empty-response / reasoning burn** (`empty-response-detector`
  widget): fires at ≥2 calls in a session with `assistant_content_chars=0`
  on a finished (non-tool_calls) turn, or reasoning tokens ≥90% of the
  completion (warn; crit at ≥5). 0 chars with finish=tool_calls stays
  normal. New `records.assistant_content_chars` column (migration), fed by
  the existing metrics hook payload.
- Both rules live in `health_rules.py` (snapshotted server-side every
  30 min) and mirrored in `static/compression.html` (`RULE_DESCS`,
  `analyse()`, `healthFindings()`), riding the beta-widget lifecycle like
  R11 — delete their widget ids in the beta program to disable.
- New "Guardrails & empty responses" diagnostic on the overview's Live ops
  workspace: guardrail halt/block table (time, session, model/tool, detail)
  plus per-session empty-response stats (empty/total calls, reasoning tokens
  burned), computed client-side from the records already in range.
- Verified against the real incident data (130 api records + 6 guardrail
  events): R12 crit (3 halts; tools patch, read_file) and R13 crit (7 empty
  stop responses, 2.1k reasoning tokens burned) both fire.

## 2026-07-29 — Session deep-dive template in the weekly digest

- New `scripts/session_deepdive.py`: the standardized per-session breakdown
  (status / shape / tokens / loop verdict / pool impact / concerns /
  recommendation) as a deterministic template — same slots every time, so
  week-over-week reports are comparable. Runs on demand
  (`--session <id>`) or for the top N sessions by cumulative input tokens
  (`--top N`, sessions with ≥25 api calls only — the job analyzes once it has
  captured enough runs to judge).
- The loop verdict reuses the R11 uniformity signature but always reports
  trailing step variance, so "not a loop" reads as evidence ("steps varied
  19…848 tok, ended on stop"), not a bare verdict. The Σin:Σout ratio concern
  carries the context-resend caveat by default.
- Recommendation decision tree: loop signature > resumed-after-guardrail
  pattern (HITL checkpoint) > pool capacity > still-running > aware/no-action.
- `health_weekly_digest.py` gained a "Session deep-dives" section (top 3,
  `--deepdives N` to change, 0 disables; degrades to no section if
  session_deepdive.py isn't deployed alongside). Session names come from the
  local dashboard API with a graceful fallback.

## 2026-07-29 — Health findings history + weekly digest

- Health findings are now snapshotted server-side every 30 min
  (`health_rules.py`, a Python port of the client-side R1–R11 checks, plus a
  `health_findings` sqlite table and snapshot thread in `app.py`) and exposed
  as `GET /api/findings?days=7` — per-rule fire counts, days fired, worst
  severity, per-day counts, and the latest example text. Findings finally
  outlive the browser tab.
- New "Health Trends" card on the compression page (directly under Health &
  Recommendations): one row per rule with fire count, days fired, worst-severity
  badge, a 7-day sparkline, and the latest example text. The card hides itself
  entirely while the endpoint is unavailable, so the page degrades cleanly
  against an older backend.
- Weekly digest: `scripts/health_weekly_digest.py` (stdlib-only, standalone —
  copied to the mini on its own) writes `docs/health-digest-YYYY-Www.md` with a
  summary table, an "Act on these" section (rules firing ≥3×/week or any crit,
  with a concrete recommendation per rule), and an "Aware, no action needed"
  bucket for one-off/info findings. Scheduled Sundays 18:00 via
  `launchd/ai.hermes.healthdigest.mini.plist`.
- `LOAD_SETTINGS` and the threshold constants are now mirrored between
  `static/compression.html` and `health_rules.py` (both carry a pointer
  comment) — update both when models are reloaded differently.

## 2026-07-26 — Role usage card (router panel, phase 3)

- New "Role usage" card in the Overview router panel: per-role requests,
  errors, fallthroughs, retries, p50/p95 duration, token totals and resolved
  model counts for the last 24 h, plus a recent-degradations feed
  (503 / fallthrough / retry events).
- Backend: GET /api/router-usage?since_h=N aggregates
  ~/.hermes/logs/model-router-requests.jsonl (same shape as
  `rolectl usage --json`).

## 2026-07-25 — Beta widget program: agent-loop detector + review agent

- **[BETA] Agent-loop detector** on the compression page health card: flags a
  session when >=6 trailing calls all end finish=tool_calls with strictly
  growing, near-uniform context steps (each within 45% of the median step or
  250 tok, none >4k) — the signature of an agent repeating the same probe.
  Born from session 20260725_214717_a544de (45 min of identical curls against
  the wrong port). Findings carry a BETA chip.
- **Beta lifecycle plumbing**: `GET /api/beta-widgets` +
  `POST /api/beta-widgets/decision` over `~/.hermes/metrics/beta-widgets.json`
  (env override `BETA_WIDGETS_PATH`; tests in `tests/test_beta_widgets.py`).
  A hermes cron job (id `338c029f4c48`, every 2 days x7 until 2026-08-08,
  supergemma on the mini) reviews the rule against real metrics data —
  matches, true/false positives, tuning suggestions, and whether dashboard
  changes require rework — appending to the JSON. After its final review the
  page shows a notification dot on the BETA tag; hovering reveals the analysis
  + keep/delete buttons. Keep graduates the rule; delete records the decision
  (noted with timestamp) and disables the rule client-side.
- **Test harness**: vm sandbox now stubs `setInterval`/`clearInterval` and the
  `/api/router-*` fetches (needed by the router card added in `1acd172` from a
  parallel session, which had broken 3 subtests).

## 2026-07-25 — Model router card (overview diagnostics)

- New diagnostics panel "Model router — roles & analysis" on the Overview
  page: live role-alias routing table (presence-aware aliases -> resolved
  models, strict voices shown as "offline — voice skipped") and the router
  service's analysis / recommended-setup notes.
- Backend: GET /api/router-status (loopback proxy to 127.0.0.1:8867
  /router/status — LAN browsers cannot reach the router directly) and
  GET /api/router-notes (reads ~/.hermes/model-router/notes.json from disk so
  notes render even while the router is down).
- Notes source of truth: mini ~/.hermes/model-router/notes.json; canonical
  copies + the long-form analysis live in hermes-desktop-iac
  server/model-router/ (notes.json, analysis/2026-07-25-pomps-5080-loadout.md).
- Refresh: card polls every 30 s.

## 2026-07-25 — Health & Recommendations card (compression page)

Repo commit: see `git log` (follows ce0a9d5)

- New card at the top of `static/compression.html`: a client-side rules
  engine (`healthFindings`) producing evidence-backed findings sorted by
  severity, plus an **error breakdown** bucketing error strings (context
  exceeded / model load failed / timeout / connection / empty response /
  api request error / other).
- Rules: summarizer-not-loaded (the 2026-07-24 outage as a standing check),
  session-over-threshold-without-compaction, pool-overflow forecast from
  growth slope, token-waste ratio (Σin:Σout > 50:1), pool pressure peak,
  `parallel × p95 session > pool` capacity math, host memory headroom,
  15-minute error bursts, residency churn (pool_status gaps), idle residency.
- Constants mirrored from Hermes config for the checks:
  `COMPRESSION_SUMMARIZER`, `COMPRESSION_THRESHOLD_TOKENS` (keep in sync with
  the mini's config.yaml, same rule as LOAD_SETTINGS).
- First run immediately flagged real signal: genesis-hermes-v5 flapping
  in/out of the LM Link pool on the MBP (5× in 6h) — the half-open-link /
  sleep pattern, invisible before.

### Infrastructure change (outside this repo, 2026-07-25)

- Acting on the churn finding: launchd agent `com.cpompa.lmstudio-caffeinate`
  on the MBP (`~/.hermes/bin/lmstudio-caffeinate.sh` +
  `~/Library/LaunchAgents/com.cpompa.lmstudio-caffeinate.plist`) holds
  `caffeinate -s -i -w <LM Studio pid>` — the Mac stays awake exactly while
  LM Studio is serving, releases when it quits. Verified with
  `pmset -g assertions`. Clamshell caveat: a closed lid with no external
  display still sleeps regardless of assertions.

Newest first. Each entry lists the repo commits plus any **infrastructure
changes made outside this repo** in the same work session, so an agent picking
this up sees the whole system state, not just the code. Machine-readable
companion: `AGENT_HANDOFF.json` (same facts, structured).

> Provenance: the 2026-07-24/25 entries were done in Claude Code session
> `7488fb67-9bf1-491f-ac7b-4e3c9afe1980` on Christians-MacBook-Pro
> (resumable there via `claude --resume <id>`; full transcript under
> `~/.claude/projects/-Users-cpompa-mac/`).

## 2026-07-25 — Compression page: Hermes theme, session names, event drill-downs

Repo commits: `3efae43`, `9e137ef`, `d5c2d75`

- **`d5c2d75`** — Session names + event drill-downs on the compression page.
  - New backend endpoint `GET /api/session-names`: `{session_id: title}` read
    **read-only, best-effort** from the Hermes state DBs (`~/.hermes/state.db`
    plus every `~/.hermes/profiles/*/state.db`), sessions from the last 14
    days, 30s in-process cache. Needed because the metrics records'
    `session_title` column is in practice always empty. Cron session titles
    carry the cron job name (e.g. "X Bookmarks Analysis Pipeline · Jul 25").
    Tests: `tests/test_session_names.py`.
  - Clicking a session id in Agent Sessions toggles a line with the session
    name (or "no name recorded") plus the full id.
  - Events-table rows expand on click into the session's **request chain**:
    every api call (`#N time · in tok · out tok · duration · finish_reason`)
    with compaction ▼ and error entries interleaved chronologically, plus
    the full error text and `api_request_id`. Metrics only — prompt/response
    content is NOT captured in this DB (it lives in Hermes transcripts).
- **`9e137ef`** — Re-skinned `static/compression.html` in the **Hermes Agent
  dashboard theme** ("template v4"): tokens lifted from
  `~/.hermes/hermes-agent/hermes_cli/web_dist/assets/index-*.css` — background
  `#041c1c`, midground cream `#ffe6cb`, green `#34d399`, fonts Rules
  Expanded / Collapse / Mondwest copied to `static/hermes-*.woff2`, artwork
  `static/hermes-bg.jpg`. Ledger-style stat rows (value ··· LABEL) replace the
  tile grid. NOTE: the `_static` route serves **flat filenames only** —
  subdirectories under `static/` 404.
- **`3efae43`** — (superseded by 9e137ef the same day) restyle to the metrics
  dashboard's own card theme; kept in history for the shared-theme approach
  (`hermesMetricsTheme` localStorage key).

## 2026-07-24 — Compression & Memory page + Overview widgets

Repo commits: `c0fbc21`, `9c77f6e`

- **`c0fbc21`** — New `static/compression.html` (self-contained page over the
  generic `/api/recent` endpoint — zero backend changes): per-machine RAM vs
  capacity, per-session context growth with compaction/error markers, LM Link
  model residency, events table. Top-nav link added to `index.html`; roadmap
  added to `README.md`.
- **`9c77f6e`** — Integrated the same widgets **into the Overview page**
  (add-on, nothing replaced): "Peak pool pressure" KPI tile + sparkline
  (warn ≥85%, critical ≥100%), new "Compression & KV pool" diagnostic
  (`renderKv` in `charts.js`), compaction ▼ / error-cross markers on the existing
  Context-growth chart, help text in `tips.js`.
- **Key derived metric — KV pool pressure**: sum of `input_tokens` across
  requests whose `[ts - duration_s, ts]` intervals overlap, per model,
  plotted against the model's loaded context. This is the outage metric (see
  below): every parallel slot in LM Studio shares ONE KV pool of the loaded
  context length.

### Infrastructure fixes (outside this repo, 2026-07-24)

Root cause of the day's Hermes-agent deaths ("Context size has been
exceeded", session `20260724_135240_4af7a3` in the hitl-v1 profile):

1. `qwen3.6-35b-a3b-uncensored-genesis-hermes-v5` is served from the MBP over
   LM Link with ctx 103,424 and was loaded `parallel 4`; concurrent sessions
   (80k + 23k tokens) overflowed the **shared** KV pool, failing every
   in-flight request. → Reloaded `--parallel 2` (same ctx) via the mini's
   `lms` (the MBP's own `lms` CLI fails with an "Invalid passkey" version
   skew).
2. Hermes compression could never recover: its summarizer pointed at the 28.5
   GB 35B opus-distill on the MBP, which cannot load beside genesis on 64 GB
   ("insufficient system resources") → every compaction inserted a fallback
   marker and freed zero tokens. → Compression **and** fallback_model
   repointed to `supergemma4-26b-uncensored-mlx-v2 @ http://127.0.0.1:1234/v1`
   in BOTH `~/.hermes/config.yaml` and
   `~/.hermes/profiles/hitl-v1/config.yaml` on the mini (backups
   `*.bak.20260724-compressfix`); main config `protect_last_n` 20 → 8.
3. `10.88.5.214` in any config is the MBP's **stale former IP** (now
   10.88.5.87) — treat remaining references as dead.

## Maintenance invariants

- `MODEL_POOL_CAPS` (`static/charts.js`) and `LOAD_SETTINGS`
  (`static/compression.html`) hard-code each model's loaded ctx / parallel /
  size because LM Studio does not stream load settings. **Update both** after
  reloading a model differently (`lms ps` is the source of truth). Roadmap
  item 2 removes this duplication.
- Keep `parallel × typical-session-tokens ≤ loaded ctx` for any LM Studio
  model used by concurrent Hermes sessions; Hermes compression triggers at
  `threshold_tokens: 40000` (hitl-v1 profile) / 0.5 × ctx (main).
- Tests before pushing: `python3 -m pytest tests/` and
  `node --test tests/*.test.js` (node lives at `~/.hermes/node/bin` on the
  mini). Restart after backend changes:
  `launchctl kickstart -k gui/$(id -u)/ai.hermes.metricsdash`.
