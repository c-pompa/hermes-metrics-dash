# metrics-dashboard — Hermes plugin (desktop + backend)

A [Hermes](https://github.com/NousResearch/hermes-agent) plugin with two halves
sharing one id (`metrics-dashboard`):

- **Backend half** (`../plugin/`, installed to `~/.hermes/plugins/metrics-dashboard/`):
  FastAPI routes mounted at `/api/plugins/metrics-dashboard/` —
  `GET /recent`, `/findings`, `/usage-map`, `/health`, `/summary`, and
  `/router-view` (interop with the sibling `model-router` plugin; degrades to
  hidden when the router is absent or down; also carries the router's
  `write_enabled` gate flag), `POST /router-reload` (gated proxy for the
  daemon's `/router/reload`, same `MODEL_ROUTER_ALLOW_WRITE=1` posture as the
  router plugin's own write routes), plus `WS /events` pushing new
  records for instant desktop updates. The data layer (`metrics_core.py`)
  talks to this repo's `app.py` server over HTTP when one is reachable, and
  otherwise falls back to reading the local pipeline file directly — see
  [Topology behavior](#topology-behavior).
- **Desktop half** (`plugin.js`, installed to
  `~/.hermes/desktop-plugins/metrics-dashboard/`):
  - **Statusbar chip** (bottom-right): rolling tokens/sec. Click to open the
    full dashboard. Shows `metrics down` when unreachable.
  - **`metrics` pane** (right sidebar): the merged "G1" single-column
    layout. Collapsible sections, top to bottom: **Metrics · last hour**
    (KPI strip — requests / output tokens / best t/s — plus per-model rows
    with token-share bars and the `gateway · model` line), **Roles** (the
    sibling model-router's role table: status dot, live-model resolution,
    strict badge, 24h usage stats), and **Notes (N)** (parsed router
    analysis notes, collapsed by default). The Roles/Notes sections hide
    themselves when the model-router plugin is unavailable; the header reads
    `metrics · model router` when the interop payload is up. When both
    plugins are enabled this pane is the shared column — the model-router
    desktop half suppresses its own pane. The footer has **reload config**
    (visible when router interop is up; disabled with the
    `MODEL_ROUTER_ALLOW_WRITE=1` hint while the backend gate is off) and
    **open full dashboard**.

The desktop half talks only to the backend namespace via `ctx.rest` — the
CORS-open LAN endpoint is no longer needed by the plugin. Live updates ride
`ctx.socket` to the backend's `WS /events` stream (new records pushed as they
land); the 10s poll stays as the fallback for remotes where `ctx.socket` is a
no-op, and backs off to 60s while the socket is live. Both sources merge
through one dedupe path, so records never double-append.

## Topology behavior

The backend half picks its data source per call, in this order:

1. `METRICS_BACKEND` env (`http` default; `sqlite` is a documented stub).
2. `METRICS_DASH_URL` env — pinned HTTP, never falls back.
3. Loopback `:8899` when it answers (the plugin runs on the mini itself).
4. `http://10.88.1.208:8899` (the mini over the LAN) when it answers.
5. **Local-file mode**: read `~/.hermes/metrics/requests.jsonl` (the file the
   `metrics-emit.py` hook writes) directly — the single-instance mode, no
   server needed. Only used when the file exists; otherwise the backend stays
   HTTP so the error message points at the unreachable server.

- **Single-instance users** get the chip, pane, dashboard tab, `/recent`,
  `/health`, and `/summary` straight from the local file. Records are
  flattened to the same shape the HTTP API returns, so every surface works
  identically.
- **Switching is automatic**: steps 3–5 are probe-cached for ~60s, so when
  the mini/app.py appears or disappears (or the local file appears), the
  plugin flips HTTP ↔ local-file within a minute. No restart needed.
- **What stays unavailable in local-file mode**: `/findings` and
  `/usage-map` are server-side computations — they degrade to
  `{"available": false}` with a clear reason. The Roles/Notes sections are
  unaffected (they come from the sibling model-router plugin).
- `/health` and `/summary` report the active source (`"source": "http"` +
  `base_url`, or `"source": "local-file"` + `path`); the web tab's Server
  card shows it.

## Requirements

1. The Hermes desktop app, built from source with local disk-plugin support
   (`~/.hermes/desktop-plugins/` scanning).
2. A reachable `hermes-metrics-dash` server (this repo's `app.py`) from
   wherever the Hermes *backend* runs.

## Install

From the repo root:

```bash
./install-plugin.sh
```

then the manual steps it prints:

1. Add `metrics-dashboard` to `plugins.enabled` in `~/.hermes/config.yaml`.
2. Restart the Hermes desktop app (the backend mounts plugin routes at
   startup; the desktop half hot-loads on its own).

If the desktop connects to a **remote** Hermes backend (e.g. the mini), run
the installer against that host's `HERMES_HOME` too — `plugin_api.py` must
be importable by the backend the desktop is actually talking to.

## Troubleshooting — don't see the plugin?

Walk this checklist top to bottom; each step is the most common miss:

1. **Python half enabled?** `plugins.enabled` in `~/.hermes/config.yaml`
   must contain `metrics-dashboard`. Hermes refuses to import user plugin
   Python without this (security gate). After editing, restart the desktop
   app — routes mount only at backend startup.
2. **Right process restarted?** The routes live in the desktop app's
   `hermes serve` backend, **not** the launchd platform gateway
   (`ai.hermes.gateway`). Restart the desktop app itself.
3. **Backend route live?** From a shell on the backend host:
   `curl localhost:<serve-port>/api/plugins/metrics-dashboard/health`
   should return JSON (find the port via
   `lsof -iTCP -sTCP:LISTEN -P | grep hermes`). 404 = step 1/2 missed;
   503 or `"available": false` = the plugin is fine but the dashboard
   **server** is unreachable — check the mini (`app.py` on
   `10.88.1.208:8899`) and LAN/VPN.
4. **Desktop half loaded?** ⌘K → **Reload desktop plugins**, then
   **Settings → Plugins** — `Metrics` must be toggled on. The folder name
   `~/.hermes/desktop-plugins/metrics-dashboard/` must match the plugin id
   exactly.
5. **Chip shows `metrics down`?** The desktop half loaded but its backend
   calls fail — that's steps 1–3.
6. **No "Roles"/"Notes" sections?** Expected when the sibling
   `model-router` plugin is absent/disabled or the router daemon is down —
   the sections hide themselves by design. Check
   `/api/plugins/metrics-dashboard/router-view` → `"available"`.
7. **Connected to a remote backend?** The Python half must be installed and
   enabled on *that* machine's `~/.hermes` too — each backend mounts its own
   routes.

## Configure

- Server URL: `METRICS_DASH_URL` env on the Hermes backend (rarely needed —
  the per-host default handles mbp vs mini).
- Backend selection seam: `METRICS_BACKEND=http` (default); `sqlite` is a
  documented stub for the later "fold app.py into the gateway" phase.
- "Open full dashboard" link target: `ctx.storage` key `dashboardUrl`
  (default `http://10.88.1.208:8899`), e.g. in the app's devtools console:
  `hermes.plugin.metrics-dashboard.dashboardUrl` — set via the plugin
  storage API or by editing localStorage directly.
- Pane section collapse states persist in `ctx.storage` keys
  `g1MetricsCollapsed`, `g1RolesCollapsed`, and `g1NotesCollapsed` (Notes
  defaults to collapsed). The retired `routingCollapsed` key is read once
  to seed `g1RolesCollapsed`.

## Uninstall

```bash
./install-plugin.sh --uninstall
```

then remove `metrics-dashboard` from `plugins.enabled` and restart the app.

## Note on the live pipeline

`forwarder.py` (launchd `ai.hermes.metricsfwd`) is executed straight from
this repo checkout — edits to it take effect on the next launchd restart.
The plugin work does not touch `app.py`, `forwarder.py`, or the launchd
plists.
