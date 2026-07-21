# metrics-dashboard — Hermes desktop plugin

A [Hermes desktop app](https://github.com/NousResearch/hermes-agent) disk plugin
that puts live LLM metrics from this repo's dashboard into the desktop UI:

- **Statusbar chip** (bottom-right): rolling tokens/sec, updated every 10s.
  Click to open the full dashboard. Shows `metrics down` when unreachable.
- **`metrics` pane** (right sidebar): request count, output tokens, and
  per-model breakdown (requests / tokens / avg t/s) for the last hour.

## Requirements

1. The Hermes desktop app, built from source with local disk-plugin support
   (`~/.hermes/desktop-plugins/` scanning).
2. A reachable `hermes-metrics-dash` server (this repo's `app.py`). The
   dashboard API is CORS-open and unauthenticated — trusted LAN only.

## Install

```bash
./install.sh http://YOUR_DASHBOARD_HOST:8899
```

or manually:

```bash
mkdir -p ~/.hermes/desktop-plugins/metrics-dashboard
cp plugin.js ~/.hermes/desktop-plugins/metrics-dashboard/plugin.js
```

Restart the desktop app (or wait ~5s for the plugin scanner to pick it up).

## Configure

The dashboard URL is resolved in this order:

1. `localStorage` override (no file edit needed) — in the app's devtools
   console:
   ```js
   localStorage.setItem('hermes.metricsDashboard.api', 'http://HOST:8899')
   ```
2. `DEFAULT_API` constant at the top of `plugin.js` (what `install.sh`
   patches when you pass a URL).

## Verify

- A ⚡ chip appears in the statusbar showing live t/s.
- Settings → Plugins lists **Metrics Dashboard** as a loaded disk plugin.
- The `metrics` pane shows per-model stats for the last hour.

## Uninstall

```bash
rm -rf ~/.hermes/desktop-plugins/metrics-dashboard
```

and restart the app.
