/**
 * metrics-dashboard — Hermes desktop plugin (v0.2.0).
 * Live LLM metrics: a statusbar chip with rolling tokens/sec + a pane with
 * per-model stats and a "Routing & roles" section fed by the sibling
 * model-router plugin.
 *
 * Data now comes from this plugin's own backend namespace
 * (/api/plugins/metrics-dashboard/) via ctx.rest — no more raw fetch() to a
 * CORS-open LAN endpoint and no install-time DEFAULT_API sed-patch. The
 * dashboard server URL is configured server-side (METRICS_DASH_URL env on
 * the Hermes backend; see plugin/metrics_core.py).
 *
 * INSTALL: run ./install-plugin.sh at the repo root (copies both halves),
 * then add metrics-dashboard to plugins.enabled in ~/.hermes/config.yaml and
 * restart the desktop app.
 *
 * ctx.storage keys this plugin reads:
 *   dashboardUrl      — where "open full dashboard" points
 *                       (default http://10.88.1.208:8899)
 *   routingCollapsed  — '1' collapses the Routing & roles section
 *
 * Polling only (10s) — works on OAuth remotes where ctx.socket is a no-op.
 * Plain ESM, loaded uncompiled — jsx() calls only, no JSX syntax.
 */

import { atom, cn, host, Tip, useQuery, useValue } from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'metrics-dashboard'
const POLL_MS = 10_000
const DEFAULT_DASHBOARD_URL = 'http://10.88.1.208:8899'

// Tolerate both `{ records: [...] }` and bare `[...]` shapes.
function recordsOf(data) {
  if (Array.isArray(data)) {
    return data
  }

  return data?.records ?? data?.items ?? []
}

function summarize(data) {
  const records = recordsOf(data).filter(r => r.kind === 'api')
  let tokens = 0
  let tpsSum = 0
  let tpsN = 0
  const byModel = new Map()

  for (const r of records) {
    const out = r.output_tokens ?? r.completion_tokens ?? r.tokens_out ?? 0
    tokens += out

    // tps can be null on LM Studio 0.4.x builds — fall back to out/duration.
    const tps = (typeof r.tps === 'number' && r.tps > 0)
      ? r.tps
      : (typeof r.tokens_per_sec === 'number' && r.tokens_per_sec > 0)
        ? r.tokens_per_sec
        : (r.duration_s > 0 && out > 0 ? out / r.duration_s : null)
    if (tps) {
      tpsSum += tps
      tpsN += 1
    }

    const model = r.model ?? 'unknown'
    const m = byModel.get(model) ?? { model, requests: 0, tokens: 0, tpsSum: 0, tpsN: 0 }
    m.requests += 1
    m.tokens += out

    if (typeof tps === 'number' && tps > 0) {
      m.tpsSum += tps
      m.tpsN += 1
    }

    byModel.set(model, m)
  }

  return {
    requests: records.length,
    tokens,
    avgTps: tpsN ? tpsSum / tpsN : null,
    models: [...byModel.values()].sort((a, b) => b.tokens - a.tokens)
  }
}

function fmt(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

// A /recent response can be a 200 with available:false (mini unreachable) —
// treat that the same as a transport error.
function isDown(data, isError) {
  return isError || (data != null && data.available === false)
}

// --- Routing & roles helpers (router-view payload is defensive-parsed; the
// sibling plugin's exact shapes are its own contract) -----------------------

function roleEntries(status) {
  if (!status || typeof status !== 'object') return []
  const src = status.roles ?? status.resolutions ?? status.role_map ?? null
  if (!src || typeof src !== 'object' || Array.isArray(src)) return []
  return Object.entries(src).map(([role, val]) => [role, describeResolution(val)])
}

function describeResolution(val) {
  if (val == null) return '—'
  if (typeof val === 'string') return val
  if (typeof val === 'object') {
    return val.model ?? val.live_model ?? val.resolved ?? val.current ?? JSON.stringify(val)
  }
  return String(val)
}

function noteText(n) {
  if (typeof n === 'string') return n
  if (n && typeof n === 'object') return n.text ?? n.note ?? n.message ?? JSON.stringify(n)
  return String(n)
}

// ---------------------------------------------------------------------------

export default {
  id: ID, // must match the folder name
  name: 'Metrics Dashboard',
  register(ctx) {
    const storage = ctx.storage
    const routingCollapsed = atom(storage.get('routingCollapsed', '0') === '1')

    function dashboardUrl() {
      return storage.get('dashboardUrl', DEFAULT_DASHBOARD_URL)
    }

    function fetchRecent() {
      return ctx.rest('/recent?hours=1&limit=500')
    }

    function fetchRouterView() {
      return ctx.rest('/router-view')
    }

    function MetricsChip() {
      const { data, isError } = useQuery({
        queryKey: [ID, 'recent'],
        queryFn: fetchRecent,
        refetchInterval: POLL_MS,
        retry: false
      })

      const down = isDown(data, isError)
      const s = !down && data ? summarize(data) : null

      return jsx(Tip, {
        label: down
          ? 'metrics dashboard unreachable'
          : s
            ? `${s.requests} requests · ${fmt(s.tokens)} tokens (1h) — click to open dashboard`
            : 'metrics — loading…',
        children: jsxs('button', {
          className: cn(
            'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] transition-colors',
            down
              ? 'text-(--ui-text-quaternary)'
              : 'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
          ),
          type: 'button',
          onClick: () => window.open(dashboardUrl(), '_blank'),
          children: [
            jsx('span', { children: '⚡' }),
            jsx('span', {
              children: down ? 'metrics down' : s?.avgTps ? `${s.avgTps.toFixed(1)} t/s` : '…'
            })
          ]
        })
      })
    }

    function ModelRow({ m }) {
      return jsxs('div', {
        className: 'flex items-baseline justify-between gap-2 border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        children: [
          jsx('span', { className: 'truncate font-mono text-xs', children: m.model }),
          jsxs('span', {
            className: 'shrink-0 text-xs text-(--ui-text-tertiary)',
            children: [
              `${m.requests} req · ${fmt(m.tokens)} tok`,
              m.tpsN ? ` · ${(m.tpsSum / m.tpsN).toFixed(1)} t/s` : ''
            ].join('')
          })
        ]
      })
    }

    function RouterSection() {
      const collapsed = useValue(routingCollapsed)
      const { data } = useQuery({
        queryKey: [ID, 'router-view'],
        queryFn: fetchRouterView,
        refetchInterval: POLL_MS,
        retry: false
      })

      // Hidden entirely unless the interop payload says something resolved.
      if (!data || data.available !== true) {
        return null
      }

      const status = data.status?.available ? data.status.data : null
      const notes = data.notes?.available ? data.notes.data : null
      const roles = roleEntries(status)
      const noteList = (Array.isArray(notes?.notes) ? notes.notes : []).slice(-3)

      const toggle = () => {
        const next = !collapsed
        routingCollapsed.set(next)
        storage.set('routingCollapsed', next ? '1' : '0')
      }

      return jsxs('div', {
        className: 'border-t border-(--ui-stroke-secondary) pt-2',
        children: [
          jsxs('button', {
            className: 'flex w-full items-center gap-1 text-left font-medium hover:text-foreground',
            type: 'button',
            onClick: toggle,
            children: [
              jsx('span', {
                className: 'text-(--ui-text-quaternary)',
                children: collapsed ? '▸' : '▾'
              }),
              jsx('span', { children: 'Routing & roles' })
            ]
          }),
          !collapsed && jsxs('div', {
            className: 'mt-1 flex flex-col gap-1',
            children: [
              roles.length > 0
                ? roles.map(([role, model]) => jsxs('div', {
                    className: 'flex items-baseline justify-between gap-2',
                    children: [
                      jsx('span', { className: 'truncate text-xs', children: role }),
                      jsx('span', {
                        className: 'shrink-0 truncate font-mono text-xs text-(--ui-text-tertiary)',
                        children: model
                      })
                    ]
                  }, role))
                : jsx('div', {
                    className: 'text-xs text-(--ui-text-quaternary)',
                    children: status ? 'no role resolutions reported' : 'router status unavailable'
                  }),
              noteList.length > 0 && jsxs('div', {
                className: 'mt-1 flex flex-col gap-0.5',
                children: noteList.map((n, i) => jsx('div', {
                  className: 'truncate text-xs text-(--ui-text-quaternary)',
                  children: `· ${noteText(n)}`
                }, i))
              })
            ]
          })
        ]
      })
    }

    function MetricsPane() {
      const gateway = useValue(host.state.gateway)
      const model = useValue(host.state.model)
      const { data, isError, error } = useQuery({
        queryKey: [ID, 'recent'],
        queryFn: fetchRecent,
        refetchInterval: POLL_MS,
        retry: false
      })

      const down = isDown(data, isError)
      const s = !down && data ? summarize(data) : null

      return jsxs('div', {
        className: 'flex h-full flex-col gap-2 p-3 text-sm',
        children: [
          jsx('div', { className: 'font-medium', children: 'metrics (last hour)' }),
          jsx('div', {
            className: 'text-xs text-(--ui-text-quaternary)',
            children: `gateway: ${gateway} · model: ${model || '—'}`
          }),
          down
            ? jsx('div', {
                className: 'text-(--ui-text-tertiary)',
                children: `dashboard unreachable: ${error?.message ?? data?.error ?? 'unknown error'}`
              })
            : jsxs('div', {
                className: 'text-(--ui-text-tertiary)',
                children: [s ? `${s.requests} requests · ${fmt(s.tokens)} output tokens` : 'loading…']
              }),
          jsx('div', {
            className: 'min-h-0 flex-1 overflow-y-auto',
            children: !down && s && s.models.length > 0
              ? s.models.map(m => jsx(ModelRow, { m, key: m.model }))
              : jsx('div', {
                  className: 'text-(--ui-text-quaternary)',
                  children: down ? '' : 'no api records in the last hour'
                })
          }),
          jsx(RouterSection, {}),
          jsx('button', {
            className: 'mt-auto self-start text-xs text-(--ui-accent) hover:underline',
            type: 'button',
            onClick: () => window.open(dashboardUrl(), '_blank'),
            children: `open full dashboard (${gateway})`
          })
        ]
      })
    }

    ctx.register({
      id: 'pane',
      area: 'panes',
      title: 'metrics',
      data: { placement: 'right', width: '260px' },
      render: () => jsx(MetricsPane, {})
    })

    ctx.register({
      id: 'chip',
      area: 'statusBar.right',
      order: 131,
      render: () => jsx(MetricsChip, {})
    })
  }
}
