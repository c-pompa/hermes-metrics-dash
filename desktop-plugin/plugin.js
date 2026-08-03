/**
 * metrics-dashboard — Hermes desktop plugin (v0.3.0).
 * Live LLM metrics: a statusbar chip with rolling tokens/sec + ONE merged
 * pane ("Option G1" single-column layout, see hermes-dashboard-mockups.html):
 * last-hour metrics, then the sibling model-router's Roles table and parsed
 * Notes as collapsible sections in the same column. When both plugins are
 * enabled the model-router desktop half suppresses its own pane (it probes
 * GET /api/plugins/model-router/interop/siblings), so this column is the
 * shared one.
 *
 * Data now comes from this plugin's own backend namespace
 * (/api/plugins/metrics-dashboard/) via ctx.rest — no more raw fetch() to a
 * CORS-open LAN endpoint and no install-time DEFAULT_API sed-patch. The
 * dashboard server URL is configured server-side (METRICS_DASH_URL env on
 * the Hermes backend; see plugin/metrics_core.py). Router data rides the
 * backend's /router-view interop route (status + usage + notes + the
 * write_enabled gate flag, each section degrading independently); the
 * footer's "reload config" action POSTs the gated /router-reload proxy.
 *
 * INSTALL: run ./install-plugin.sh at the repo root (copies both halves),
 * then add metrics-dashboard to plugins.enabled in ~/.hermes/config.yaml and
 * restart the desktop app.
 *
 * ctx.storage keys this plugin reads:
 *   dashboardUrl       — where "open full dashboard" points
 *                        (default http://10.88.1.208:8899)
 *   g1MetricsCollapsed — '1' collapses the "Metrics · last hour" section
 *   g1RolesCollapsed   — '1' collapses the Roles section (migrates the old
 *                        routingCollapsed key: '1' there defaults Roles to
 *                        collapsed)
 *   g1NotesCollapsed   — '0' expands the Notes section (default collapsed)
 *   g1MoaCollapsed     — tri-state: unset = auto (expanded while MoA is
 *                        active, collapsed when idle); once toggled, '1'/'0'
 *                        pin the MoA section collapsed/expanded
 *
 * Live updates: a WebSocket to the backend's /events stream (ctx.socket)
 * pushes new records as they land; the 10s poll stays as the fallback for
 * OAuth remotes where ctx.socket is a no-op, and backs off to 60s once a
 * frame confirms the socket is live. Socket frames and poll responses merge
 * through ONE path (mergePayload), so the two sources never double-append.
 * Plain ESM, loaded uncompiled — jsx() calls only, no JSX syntax.
 */

import { atom, cn, host, queryClient, Tip, useQuery, useValue } from '@hermes/plugin-sdk'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'metrics-dashboard'
const POLL_MS = 10_000 // poll cadence until a socket frame confirms live push
const LIVE_POLL_MS = 60_000 // backed-off fallback cadence once the socket is live
const WINDOW_S = 3600 // matches the /recent ?hours=1 window
const MAX_RECORDS = 500 // matches the /recent ?limit=500 cap
const RECENT_KEY = [ID, 'recent']
const ROUTER_VIEW_KEY = [ID, 'router-view']
const MOA_KEY = [ID, 'moa-summary']
const DEFAULT_DASHBOARD_URL = 'http://10.88.1.208:8899'

// Semantic colors: the desktop theme is not guaranteed to define success/
// error vars, so each var() carries a hex fallback (green/red/grey dots,
// "no live model" text). Everything else uses the theme's --ui-* classes.
const DOT_LIVE = 'var(--ui-success, #30a46c)'
const DOT_DOWN = 'var(--ui-error, #e5484d)'
const TEXT_ERROR = 'var(--ui-error, #e5484d)'

// Tolerate both `{ records: [...] }` and bare `[...]` shapes.
function recordsOf(data) {
  if (Array.isArray(data)) {
    return data
  }

  return data?.records ?? data?.items ?? []
}

// Records carry no row id, so identity is a content fingerprint: the same
// record arriving from the poll window and a pushed frame collapses into one.
// Both are serialized by the same backend from the same dicts, so key order
// is stable across the two paths.
function recordKey(r) {
  return JSON.stringify(r)
}

// The ONE record merge/dedupe path — poll responses and socket frames both
// funnel through mergePayload, so the two sources can never double-append.
// Dedupe, sort oldest->newest, then trim to the ?hours=1 window (anchored at
// the newest record's own ts, not the client clock) and the ?limit=500 cap.
function mergeRecords(existing, incoming) {
  const byKey = new Map()
  for (const r of existing) byKey.set(recordKey(r), r)
  for (const r of incoming) byKey.set(recordKey(r), r) // incoming wins ties
  const merged = [...byKey.values()].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
  const newest = merged.length ? merged[merged.length - 1].ts ?? 0 : 0
  return merged.filter(r => (r.ts ?? 0) >= newest - WINDOW_S).slice(-MAX_RECORDS)
}

// Normalize + merge any /recent-shaped payload (poll response or socket
// frame). prev == null means a full-window replace (the poll is authoritative
// for what aged out); otherwise delta-merge the frame over the cached list.
function mergePayload(prev, payload) {
  if (!payload || payload.available === false) {
    return payload
  }
  const incoming = recordsOf(payload)
  if (prev && incoming.length === 0) {
    return prev
  }
  return { ...payload, records: mergeRecords(recordsOf(prev), incoming) }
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

  const models = [...byModel.values()].sort((a, b) => b.tokens - a.tokens)
  return {
    requests: records.length,
    tokens,
    avgTps: tpsN ? tpsSum / tpsN : null,
    // KPI strip's "best t/s": the fastest per-model average in the window.
    bestTps: models.reduce(
      (best, m) => (m.tpsN ? Math.max(best, m.tpsSum / m.tpsN) : best), 0) || null,
    models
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

// --- Router interop helpers -------------------------------------------------
// /router-view payload (backend plugin/dashboard/plugin_api.py):
//   { available, source, status: {available, data}, usage: {...}, notes: {...} }
// status.data  = router daemon snapshot: { roles: { "hermes/main":
//   { candidates, strict, min_context, requires_vision, resolved: <model id
//   or null>, candidates_detail } }, loaded, last_poll_age_s, ... }
// usage.data   = router_core.usage(): { since: "24h", roles: { "<role>":
//   { requests, errors, fallthroughs, retries, tokens_in, tokens_out,
//     p50_s, p95_s, models } }, source }
// notes.data   = { notes: [...] } — entries are usually objects
//   { id, ts, kind, title, summary, details: [..], tags } but may be plain
//   or JSON-encoded strings; parseNote normalizes and NEVER emits raw JSON.

function routerSections(rv) {
  const up = !!(rv && rv.available === true)
  return {
    up,
    status: up && rv.status?.available ? rv.status.data : null,
    usage: up && rv.usage?.available ? rv.usage.data : null,
    notes: up && rv.notes?.available ? rv.notes.data : null
  }
}

function notesOf(data) {
  if (Array.isArray(data)) return data
  return Array.isArray(data?.notes) ? data.notes : []
}

function shortRole(name) {
  return String(name).replace(/^hermes\//, '')
}

// Normalize one note entry to { kind, date, title, summary, details }.
// details is a string or an array of strings (or null). Raw JSON strings
// that fail to parse degrade to a placeholder instead of rendering the blob.
function parseNote(n) {
  let obj = n
  if (typeof n === 'string') {
    const text = n.trim()
    try {
      obj = JSON.parse(text)
    } catch {
      if (text.startsWith('{') || text.startsWith('[')) {
        return { kind: 'note', date: '', title: '', summary: 'note payload unreadable', details: null }
      }
      return { kind: 'note', date: '', title: '', summary: text, details: null }
    }
  }
  if (!obj || typeof obj !== 'object') {
    return { kind: 'note', date: '', title: '', summary: String(n), details: null }
  }
  let details = obj.details ?? null
  if (details != null && !Array.isArray(details)) {
    details = String(details)
  }
  return {
    kind: obj.kind ?? 'note',
    date: obj.ts ?? obj.date ?? '',
    title: obj.title ?? '',
    summary: obj.summary ?? obj.text ?? obj.note ?? obj.message ?? '',
    details
  }
}

// ---------------------------------------------------------------------------

export default {
  id: ID, // must match the folder name
  name: 'Metrics Dashboard',
  register(ctx) {
    const storage = ctx.storage
    // G1 section collapse state, persisted per section. The retired
    // routingCollapsed key is read ONCE here to migrate: if it was '1',
    // Roles starts collapsed (unless g1RolesCollapsed was already set).
    const legacyRoutingCollapsed = storage.get('routingCollapsed', '0') === '1'
    const g1MetricsCollapsed = atom(storage.get('g1MetricsCollapsed', '0') === '1')
    const g1RolesCollapsed = atom(
      storage.get('g1RolesCollapsed', legacyRoutingCollapsed ? '1' : '0') === '1')
    const g1NotesCollapsed = atom(storage.get('g1NotesCollapsed', '1') === '1')
    // Tri-state: null = auto (expanded while MoA is active, collapsed when
    // idle). Once the user toggles, '1'/'0' persist and pin the state.
    const storedMoaCollapsed = storage.get('g1MoaCollapsed', '')
    const g1MoaCollapsed = atom(storedMoaCollapsed === '' ? null : storedMoaCollapsed === '1')

    function dashboardUrl() {
      return storage.get('dashboardUrl', DEFAULT_DASHBOARD_URL)
    }

    function fetchRecent() {
      // Full-window replace — the poll is authoritative for what aged out.
      return ctx.rest('/recent?hours=1&limit=500').then(data => mergePayload(null, data))
    }

    function fetchRouterView() {
      return ctx.rest('/router-view')
    }

    // G1 footer "reload config": POSTs the backend's /router-reload proxy
    // (daemon POST /router/reload). The write gate lives server-side; a 403
    // means MODEL_ROUTER_ALLOW_WRITE is off on the backend.
    function reloadRouterConfig() {
      return ctx.rest('/router-reload', { method: 'POST' })
        .then(out => {
          host.notify({
            kind: 'success',
            message: `router config reloaded — ${(out?.roles ?? []).length} roles live`
          })
          queryClient.invalidateQueries({ queryKey: ROUTER_VIEW_KEY })
        })
        .catch(err => {
          const msg = String(err?.message ?? err ?? '')
          if (/403|ALLOW_WRITE|writes are disabled/i.test(msg)) {
            host.notify({
              kind: 'warning',
              message: 'router writes are gated off',
              detail: 'set MODEL_ROUTER_ALLOW_WRITE=1 on the backend to enable'
            })
          } else {
            host.notifyError(err, 'router reload failed')
          }
        })
    }

    function fetchMoaSummary() {
      return ctx.rest('/moa/summary?hours=1')
    }

    // Instant-updates channel: the backend's /events stream pushes only
    // records the client has not seen (server-side watermark tail over the
    // same metrics source /recent reads). Frames merge into the shared
    // RECENT_KEY cache through the same mergePayload path the poll uses, so
    // the UI re-renders immediately and nothing double-appends. ctx.socket is
    // a no-op on OAuth remotes — the poll above stays the fallback there.
    // Once any frame arrives the socket is confirmed live and the poll backs
    // off to LIVE_POLL_MS; an unavailable frame (metrics source down) drops
    // back to the fast cadence so recovery shows promptly.
    const socketLive = atom(false)

    function onEventsFrame(data) {
      if (!data || typeof data !== 'object') {
        return
      }
      socketLive.set(data.available !== false)
      queryClient.setQueryData(RECENT_KEY, prev => mergePayload(prev, data))
    }

    const closeSocket = ctx.socket('/events', onEventsFrame)
    ctx.onDispose(() => {
      closeSocket()
      socketLive.set(false)
    })

    function MetricsChip() {
      const live = useValue(socketLive)
      const { data, isError } = useQuery({
        queryKey: RECENT_KEY,
        queryFn: fetchRecent,
        refetchInterval: live ? LIVE_POLL_MS : POLL_MS,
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

    // --- G1 pane building blocks ---------------------------------------------

    // Collapsible section shell: ▸/▾ header + body, same toggle idiom the
    // retired RouterSection used. Collapse state persists via ctx.storage.
    function Section({ title, collapsed, onToggle, first, children }) {
      return jsxs('div', {
        className: cn(!first && 'border-t border-(--ui-stroke-secondary) pt-2'),
        children: [
          jsxs('button', {
            className: 'flex w-full items-center gap-1 text-left font-medium hover:text-foreground',
            type: 'button',
            onClick: onToggle,
            children: [
              jsx('span', {
                className: 'text-(--ui-text-quaternary)',
                children: collapsed ? '▸' : '▾'
              }),
              jsx('span', { children: title })
            ]
          }),
          !collapsed && jsx('div', { className: 'mt-1 flex flex-col gap-1', children })
        ]
      })
    }

    function Kpi({ value, label }) {
      return jsxs('div', {
        className: 'flex-1 rounded border border-(--ui-stroke-secondary) px-2 py-1',
        children: [
          jsx('div', { className: 'text-sm font-medium', children: value }),
          jsx('div', {
            className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
            children: label
          })
        ]
      })
    }

    function ModelRow({ m, totalTokens }) {
      const share = totalTokens > 0
        ? Math.min(100, Math.max(2, Math.round((100 * m.tokens) / totalTokens)))
        : 0
      return jsxs('div', {
        className: 'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        children: [
          jsxs('div', {
            className: 'flex items-baseline justify-between gap-2',
            children: [
              jsx('span', { className: 'truncate font-mono text-xs', children: m.model }),
              jsx('span', {
                className: 'shrink-0 text-xs text-(--ui-text-tertiary)',
                children: [
                  `${m.requests} req · ${fmt(m.tokens)} tok`,
                  m.tpsN ? ` · ${(m.tpsSum / m.tpsN).toFixed(1)} t/s` : ''
                ].join('')
              })
            ]
          }),
          // Token-share bar under the model name (G1 mockup).
          jsx('div', {
            className: 'mt-0.5 h-1 overflow-hidden rounded bg-(--ui-stroke-secondary)',
            children: jsx('div', {
              className: 'h-full rounded bg-(--ui-accent)',
              style: { width: `${share}%` }
            })
          })
        ]
      })
    }

    // One role row: status dot + short name (+ strict badge) on the left,
    // resolved model (truncated, full id in the Tip) or a red "no live
    // model" on the right, 24h usage stats on a second line.
    function RoleRow({ name, spec, stats }) {
      const resolved = spec?.resolved ?? null
      const busy = !!(stats && stats.requests > 0)
      const dotColor = !resolved ? DOT_DOWN : busy ? DOT_LIVE : 'var(--ui-text-quaternary)'
      return jsxs('div', {
        className: 'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        children: [
          jsxs('div', {
            className: 'flex items-baseline justify-between gap-2',
            children: [
              jsxs('span', {
                className: 'flex min-w-0 items-center gap-1.5',
                children: [
                  jsx('span', {
                    className: 'h-1.5 w-1.5 shrink-0 rounded-full',
                    style: { background: dotColor }
                  }),
                  jsx('span', { className: 'truncate text-xs', children: shortRole(name) }),
                  spec?.strict
                    ? jsx('span', {
                        className: 'shrink-0 rounded border border-(--ui-stroke-secondary) px-0.5 text-[0.625rem] text-(--ui-text-quaternary)',
                        children: 'strict'
                      })
                    : null
                ]
              }),
              resolved
                ? jsx(Tip, {
                    label: resolved,
                    children: jsx('span', {
                      className: 'max-w-[55%] shrink-0 truncate font-mono text-xs text-(--ui-text-secondary)',
                      children: resolved
                    })
                  })
                : jsx('span', {
                    className: 'shrink-0 text-xs',
                    style: { color: TEXT_ERROR },
                    children: 'no live model'
                  })
            ]
          }),
          stats
            ? jsx('div', {
                className: 'text-[0.6875rem] text-(--ui-text-tertiary)',
                children: `${fmt(stats.requests ?? 0)} req · ${stats.errors ?? 0} err · ` +
                  `${fmt((stats.tokens_in ?? 0) + (stats.tokens_out ?? 0))} tok · ` +
                  `p95 ${stats.p95_s != null ? `${stats.p95_s.toFixed(1)}s` : '—'}`
              })
            : null
        ]
      })
    }

    function NoteCard({ note }) {
      const n = parseNote(note)
      return jsxs('div', {
        className: 'rounded border border-(--ui-stroke-secondary) p-2',
        children: [
          jsx('div', {
            className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
            children: [n.kind, n.date].filter(Boolean).join(' · ')
          }),
          n.title
            ? jsx('div', { className: 'mt-0.5 text-xs font-medium', children: n.title })
            : null,
          n.summary
            ? jsx('div', {
                className: 'mt-0.5 text-xs text-(--ui-text-secondary)',
                children: n.summary
              })
            : null,
          Array.isArray(n.details) && n.details.length > 0
            ? jsx('ul', {
                className: 'mt-0.5 list-disc pl-4 text-xs text-(--ui-text-tertiary)',
                children: n.details.map((d, i) => jsx('li', { children: String(d) }, i))
              })
            : n.details
              ? jsx('div', {
                  className: 'mt-0.5 text-xs text-(--ui-text-tertiary)',
                  children: n.details
                })
              : null
        ]
      })
    }

    // --- MoA section ---------------------------------------------------------
    // /moa/summary payload (backend plugin_api.py -> app.py):
    //   { available, runs, voices_live, voices_total,
    //     voices: [{ role, label, model, provider, calls, avg_s }],
    //     aggregator: { label, model, provider, calls, avg_s } | null,
    //     p95_fanout_s, preset, last_run_ts }
    // available:false = no runs in the window; voices/aggregator/preset then
    // describe the most recent run on record so the idle state can show the
    // dimmed lineup. An `error` key means the metrics source is down.

    // One voice (or aggregator) card: live/idle dot + role, model · provider,
    // call count + avg latency when not dimmed.
    function MoaVoiceCard({ voice, unit = 'calls', dimmed }) {
      return jsxs('div', {
        className: cn(
          'min-w-0 flex-1 rounded border border-(--ui-stroke-secondary) px-1.5 py-1',
          dimmed && 'opacity-50'
        ),
        children: [
          jsxs('div', {
            className: 'flex items-center gap-1 text-xs',
            children: [
              jsx('span', {
                className: 'h-1.5 w-1.5 shrink-0 rounded-full',
                style: { background: dimmed ? 'var(--ui-text-quaternary)' : DOT_LIVE }
              }),
              jsx('span', { className: 'truncate', children: voice.role })
            ]
          }),
          jsxs('div', {
            className: 'truncate font-mono text-[0.6875rem] text-(--ui-text-secondary)',
            children: [
              voice.model ?? '—',
              voice.provider
                ? jsx('span', {
                    className: 'text-(--ui-accent)',
                    children: ` · ${voice.provider}`
                  })
                : null
            ]
          }),
          !dimmed && voice.calls != null
            ? jsx('div', {
                className: 'text-[0.6875rem] text-(--ui-text-tertiary)',
                children: `${voice.calls} ${unit}` +
                  (voice.avg_s != null ? ` · avg ${voice.avg_s.toFixed(1)}s` : '')
              })
            : null
        ]
      })
    }

    // Fan-in row: one card per voice, ⟶ arrow, then the aggregator card.
    function MoaFanIn({ voices, aggregator, dimmed }) {
      return jsxs('div', {
        className: 'flex flex-wrap items-stretch gap-1',
        children: [
          ...voices.map(v => jsx(MoaVoiceCard, { voice: v, dimmed, key: v.role })),
          jsx('span', {
            className: 'self-center text-(--ui-text-quaternary)',
            children: '⟶'
          }),
          aggregator
            ? jsx(MoaVoiceCard, {
                voice: { role: 'agg', ...aggregator },
                unit: 'merges',
                dimmed
              })
            : null
        ]
      })
    }

    function MetricsPane() {
      const gateway = useValue(host.state.gateway)
      const model = useValue(host.state.model)
      const live = useValue(socketLive)
      const metricsCollapsed = useValue(g1MetricsCollapsed)
      const rolesCollapsed = useValue(g1RolesCollapsed)
      const notesCollapsed = useValue(g1NotesCollapsed)
      const moaStoredCollapsed = useValue(g1MoaCollapsed)
      const { data, isError, error } = useQuery({
        queryKey: RECENT_KEY,
        queryFn: fetchRecent,
        refetchInterval: live ? LIVE_POLL_MS : POLL_MS,
        retry: false
      })
      const routerView = useQuery({
        queryKey: ROUTER_VIEW_KEY,
        queryFn: fetchRouterView,
        refetchInterval: POLL_MS,
        retry: false
      })
      const moaQuery = useQuery({
        queryKey: MOA_KEY,
        queryFn: fetchMoaSummary,
        refetchInterval: POLL_MS,
        retry: false
      })

      const down = isDown(data, isError)
      const s = !down && data ? summarize(data) : null
      const rv = routerSections(routerView.data)
      const usageRoles = rv.usage?.roles ?? {}
      const noteList = notesOf(rv.notes)

      const moa = moaQuery.data ?? null
      const moaDown = moaQuery.isError || (moa != null && moa.error != null)
      const moaActive = !moaDown && moa?.available === true
      // Auto default: expanded while MoA is active, collapsed when idle.
      const moaCollapsed = moaStoredCollapsed == null ? !moaActive : moaStoredCollapsed

      const toggle = (a, key, current) => () => {
        const next = !current
        a.set(next)
        storage.set(key, next ? '1' : '0')
      }

      return jsxs('div', {
        className: 'flex h-full flex-col gap-2 p-3 text-sm',
        children: [
          jsx('div', {
            className: 'font-medium',
            children: rv.up ? 'metrics · model router' : 'metrics'
          }),
          jsxs('div', {
            className: 'min-h-0 flex-1 overflow-y-auto',
            children: [
              jsx(Section, {
                title: 'Metrics · last hour',
                collapsed: metricsCollapsed,
                onToggle: toggle(g1MetricsCollapsed, 'g1MetricsCollapsed', metricsCollapsed),
                first: true,
                children: [
                  down
                    ? jsx('div', {
                        className: 'text-xs text-(--ui-text-tertiary)',
                        children: `dashboard unreachable: ${error?.message ?? data?.error ?? 'unknown error'}`
                      })
                    : jsxs('div', {
                        className: 'flex gap-1.5',
                        children: [
                          jsx(Kpi, { value: s ? String(s.requests) : '…', label: 'requests' }),
                          jsx(Kpi, { value: s ? fmt(s.tokens) : '…', label: 'output tok' }),
                          jsx(Kpi, {
                            value: s?.bestTps ? s.bestTps.toFixed(1) : '—',
                            label: 'best t/s'
                          })
                        ]
                      }),
                  !down && (s && s.models.length > 0
                    ? jsx('div', {
                        children: s.models.map(m =>
                          jsx(ModelRow, { m, totalTokens: s.tokens, key: m.model }))
                      })
                    : jsx('div', {
                        className: 'text-xs text-(--ui-text-quaternary)',
                        children: 'no api records in the last hour'
                      })),
                  jsx('div', {
                    className: 'text-xs text-(--ui-text-quaternary)',
                    children: `gateway: ${gateway} · model: ${model || '—'}`
                  })
                ]
              }),
              rv.up
                ? jsx(Section, {
                    title: 'Roles',
                    collapsed: rolesCollapsed,
                    onToggle: toggle(g1RolesCollapsed, 'g1RolesCollapsed', rolesCollapsed),
                    children: [
                      rv.status && Object.keys(rv.status.roles ?? {}).length > 0
                        ? jsx('div', {
                            children: Object.entries(rv.status.roles).map(([name, spec]) =>
                              jsx(RoleRow, { name, spec, stats: usageRoles[name], key: name }))
                          })
                        : jsx('div', {
                            className: 'text-xs text-(--ui-text-quaternary)',
                            children: rv.status
                              ? 'no role resolutions reported'
                              : 'router status unavailable'
                          })
                    ]
                  })
                : null,
              jsx(Section, {
                title: jsxs('span', {
                  className: 'flex items-center gap-1',
                  children: [
                    jsx('span', { children: 'MoA' }),
                    jsx('span', {
                      className: cn('font-normal', !moaActive && 'text-(--ui-text-quaternary)'),
                      style: moaActive ? { color: DOT_LIVE } : undefined,
                      children: `· ${moaDown ? 'unavailable' : moaActive ? 'active' : 'idle'}`
                    }),
                    moa?.preset
                      ? jsx('span', {
                          className: 'font-normal text-(--ui-text-quaternary)',
                          children: `· preset: ${moa.preset}`
                        })
                      : null
                  ]
                }),
                collapsed: moaCollapsed,
                onToggle: toggle(g1MoaCollapsed, 'g1MoaCollapsed', moaCollapsed),
                children: [
                  moaDown
                    ? jsx('div', {
                        className: 'text-xs text-(--ui-text-tertiary)',
                        children: `MoA summary unavailable: ${moaQuery.error?.message ?? moa?.error ?? 'unknown error'}`
                      })
                    : moaActive
                      ? jsxs('div', {
                          className: 'flex flex-col gap-1.5',
                          children: [
                            jsxs('div', {
                              className: 'flex gap-1.5',
                              children: [
                                jsx(Kpi, { value: String(moa.runs ?? 0), label: 'MoA runs' }),
                                jsx(Kpi, {
                                  value: `${moa.voices_live ?? 0}/${moa.voices_total ?? (moa.voices ?? []).length}`,
                                  label: 'voices live'
                                }),
                                jsx(Kpi, {
                                  value: moa.p95_fanout_s != null ? `${moa.p95_fanout_s.toFixed(0)}s` : '—',
                                  label: 'p95 fan-out'
                                })
                              ]
                            }),
                            jsx(MoaFanIn, {
                              voices: moa.voices ?? [],
                              aggregator: moa.aggregator ?? null
                            }),
                            jsx('div', {
                              className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                              children: 'Voices fan out in parallel; a failed voice degrades the run to fewer voices instead of failing it.'
                            })
                          ]
                        })
                      : jsxs('div', {
                          className: 'flex flex-col gap-1.5',
                          children: [
                            jsxs('div', {
                              className: 'rounded border border-dashed border-(--ui-stroke-secondary) px-3 py-2.5 text-center text-xs text-(--ui-text-quaternary)',
                              children: [
                                jsx('div', { children: 'No MoA runs in the last hour.' }),
                                jsx('div', {
                                  className: 'mt-0.5 text-[0.6875rem]',
                                  children: `Opt in per request with /moa — ${(moa?.voices ?? []).length || '…'} voices + aggregator.`
                                })
                              ]
                            }),
                            moa && ((moa.voices ?? []).length > 0 || moa.aggregator)
                              ? jsx(MoaFanIn, {
                                  voices: moa.voices ?? [],
                                  aggregator: moa.aggregator ?? null,
                                  dimmed: true
                                })
                              : null
                          ]
                        })
                ]
              }),
              rv.up
                ? jsx(Section, {
                    title: `Notes (${noteList.length})`,
                    collapsed: notesCollapsed,
                    onToggle: toggle(g1NotesCollapsed, 'g1NotesCollapsed', notesCollapsed),
                    children: [
                      noteList.length > 0
                        ? jsx('div', {
                            className: 'flex flex-col gap-1.5',
                            // notes.json is newest-first; show the newest few.
                            children: noteList.slice(0, 5).map((n, i) =>
                              jsx(NoteCard, { note: n, key: i }))
                          })
                        : jsx('div', {
                            className: 'text-xs text-(--ui-text-quaternary)',
                            children: rv.notes ? 'no notes' : 'router notes unavailable'
                          })
                    ]
                  })
                : null
            ]
          }),
          jsxs('div', {
            className: 'mt-auto flex items-center gap-3',
            children: [
              // "reload config" only when router interop is up; disabled with
              // the gate hint when the backend reports writes gated off.
              rv.up
                ? routerView.data?.write_enabled === true
                  ? jsx('button', {
                      className: 'text-xs text-(--ui-accent) hover:underline',
                      type: 'button',
                      onClick: () => void reloadRouterConfig(),
                      children: 'reload config'
                    })
                  : jsx(Tip, {
                      label: 'set MODEL_ROUTER_ALLOW_WRITE=1 on the backend to enable',
                      children: jsx('button', {
                        className: 'cursor-default text-xs text-(--ui-text-quaternary)',
                        type: 'button',
                        disabled: true,
                        children: 'reload config'
                      })
                    })
                : null,
              jsx('button', {
                className: 'text-xs text-(--ui-accent) hover:underline',
                type: 'button',
                onClick: () => window.open(dashboardUrl(), '_blank'),
                children: `open full dashboard (${gateway})`
              })
            ]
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
