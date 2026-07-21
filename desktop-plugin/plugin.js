/**
 * metrics-dashboard — Hermes desktop plugin.
 * Live LLM metrics from a hermes-metrics-dash server: a statusbar chip with
 * rolling tokens/sec + a pane with per-model stats.
 *
 * INSTALL
 *   1. Copy this file to ~/.hermes/desktop-plugins/metrics-dashboard/plugin.js
 *   2. Restart the Hermes desktop app (or wait ~5s for the plugin scanner)
 *
 * CONFIGURE
 *   Edit DEFAULT_API below to point at your dashboard, OR set an override
 *   without editing the file — in the app's devtools console:
 *     localStorage.setItem('hermes.metricsDashboard.api', 'http://HOST:8899')
 *
 * Data: GET /api/recent?hours=1&limit=500 (the dashboard is CORS-open —
 * intended for trusted LAN use).
 * Plain ESM, loaded uncompiled — jsx() calls only, no JSX syntax.
 */

import { cn, host, Tip, useQuery, useValue } from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'metrics-dashboard'

// --- Configuration ---------------------------------------------------------
// Point this at YOUR hermes-metrics-dash server.
const DEFAULT_API = 'http://127.0.0.1:8899'
const LS_KEY = 'hermes.metricsDashboard.api'

function apiBase() {
  try {
    return window.localStorage.getItem(LS_KEY) || DEFAULT_API
  } catch {
    return DEFAULT_API
  }
}
// ----------------------------------------------------------------------------

async function fetchRecent() {
  const res = await fetch(`${apiBase()}/api/recent?hours=1&limit=500`)

  if (!res.ok) {
    throw new Error(`metrics API ${res.status}`)
  }

  return res.json()
}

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

function MetricsChip() {
  const { data, isError } = useQuery({
    queryKey: [ID, 'recent'],
    queryFn: fetchRecent,
    refetchInterval: 10_000,
    retry: false
  })

  const s = data ? summarize(data) : null

  return jsx(Tip, {
    label: isError
      ? 'metrics dashboard unreachable'
      : s
        ? `${s.requests} requests · ${fmt(s.tokens)} tokens (1h) — click to open dashboard`
        : 'metrics — loading…',
    children: jsxs('button', {
      className: cn(
        'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] transition-colors',
        isError
          ? 'text-(--ui-text-quaternary)'
          : 'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
      ),
      type: 'button',
      onClick: () => window.open(apiBase(), '_blank'),
      children: [
        jsx('span', { children: '⚡' }),
        jsx('span', {
          children: isError ? 'metrics down' : s?.avgTps ? `${s.avgTps.toFixed(1)} t/s` : '…'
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

function MetricsPane() {
  const gateway = useValue(host.state.gateway)
  const { data, isError, error } = useQuery({
    queryKey: [ID, 'recent'],
    queryFn: fetchRecent,
    refetchInterval: 10_000,
    retry: false
  })

  if (isError) {
    return jsxs('div', {
      className: 'flex h-full flex-col gap-2 p-3 text-sm',
      children: [
        jsx('div', { className: 'font-medium', children: 'metrics (last hour)' }),
        jsx('div', {
          className: 'text-(--ui-text-tertiary)',
          children: `dashboard unreachable: ${error?.message ?? 'unknown error'}`
        })
      ]
    })
  }

  const s = data ? summarize(data) : null

  return jsxs('div', {
    className: 'flex h-full flex-col gap-2 p-3 text-sm',
    children: [
      jsx('div', { className: 'font-medium', children: 'metrics (last hour)' }),
      jsxs('div', {
        className: 'text-(--ui-text-tertiary)',
        children: [s ? `${s.requests} requests · ${fmt(s.tokens)} output tokens` : 'loading…']
      }),
      jsx('div', {
        className: 'min-h-0 flex-1 overflow-y-auto',
        children: s && s.models.length > 0
          ? s.models.map(m => jsx(ModelRow, { m, key: m.model }))
          : jsx('div', { className: 'text-(--ui-text-quaternary)', children: 'no api records in the last hour' })
      }),
      jsx('button', {
        className: 'mt-auto self-start text-xs text-(--ui-accent) hover:underline',
        type: 'button',
        onClick: () => window.open(apiBase(), '_blank'),
        children: `open full dashboard (${gateway})`
      })
    ]
  })
}

export default {
  id: ID, // must match the folder name
  name: 'Metrics Dashboard',
  register(ctx) {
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
