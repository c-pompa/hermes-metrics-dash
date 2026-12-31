/**
 * metrics-dashboard — Hermes desktop plugin (v0.5.0).
 * Live LLM metrics: a statusbar chip with rolling tokens/sec + ONE merged
 * pane ("Option G1" single-column layout, see hermes-dashboard-mockups.html):
 * Pulse header (Tiles+: idle compact; busy shows KPI tiles + sparkline +
 * per-model rows, height animates on quiet↔busy), then the sibling
 * model-router's Roles table and parsed Notes as collapsible sections in
 * the same column. When both plugins are enabled the model-router desktop
 * half suppresses its own pane (it probes GET
 * /api/plugins/model-router/interop/siblings), so this column is the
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
 *   dashboardUrl       — where the footer's "dashboard ↗" action points
 *                        (default http://127.0.0.1:8899)
 *   g1MetricsCollapsed — '1' collapses the "Metrics" section
 *   g1RolesCollapsed   — '1' collapses the Roles section (migrates the old
 *                        routingCollapsed key: '1' there defaults Roles to
 *                        collapsed)
 *   g1NotesCollapsed   — '0' expands the Notes section (default collapsed)
 *   g1MoaCollapsed     — tri-state: unset = auto (expanded while MoA is
 *                        active, collapsed when idle); once toggled, '1'/'0'
 *                        pin the MoA section collapsed/expanded
 *   g1FleetGroup       — 'roles' | 'models': the Roles roster lens
 *                        (default 'roles' = stacked role rows)
 *   g1Dsv4Collapsed    — '0' expands the DSv4 Routing section (default
 *                        collapsed)
 *   g1Dsv4Lens         — 'split' | 'routing': the DSv4 Routing lens
 *                        (default 'split' = flash/pro KPIs; 'routing' = the
 *                        smart-routing lane breakdown)
 *   g1FleetActive      — '1' filters the Roles lens to 1h-active roles only
 *   g1LastSeenTs       — unix seconds of the newest api record this pane has
 *                        seen (survives idle hours so "last request" can
 *                        still render). Untrusted plugin storage: validated
 *                        on read and write by parseLastSeenTs (finite unix
 *                        seconds, not in the far past/future).
 *
 * Live updates: a WebSocket to the backend's /events stream (ctx.socket)
 * pushes new records as they land; the 10s poll stays as the fallback for
 * OAuth remotes where ctx.socket is a no-op, and backs off to 60s once a
 * frame confirms the socket is live. Socket frames and poll responses merge
 * through ONE path (mergePayload), so the two sources never double-append.
 * Plain ESM, loaded uncompiled — jsx() calls only, no JSX syntax.
 */

import { atom, cn, haptic, host, queryClient, Tip, useQuery, useValue } from '@hermes/plugin-sdk'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'metrics-dashboard'
const POLL_MS = 10_000 // poll cadence until a socket frame confirms live push
const LIVE_POLL_MS = 60_000 // backed-off fallback cadence once the socket is live
const WINDOW_S = 3600 // matches the /recent ?hours=1 window
const SPARK_N = 12 // 5-minute buckets across WINDOW_S
const REVEAL_MS = 220 // quiet↔busy + section expand/collapse (enter)
const REVEAL_EXIT_MS = 160 // collapse/exit — faster than enter so swaps clear
const BAR_MS = 400 // token-share bar width settle on poll refresh
const FRESH_S = 10 // pulse window: a status dot pulses only while a request landed <= this many seconds ago
const MAX_RECORDS = 500 // matches the /recent ?limit=500 cap
const RECENT_KEY = [ID, 'recent']
const ROUTER_VIEW_KEY = [ID, 'router-view']
const MOA_KEY = [ID, 'moa-summary']
// Last-resort fallback for the "dashboard ↗" link when neither the
// storage['dashboardUrl'] override nor the backend-resolved /health base_url
// is available. The real source is resolved by metrics_core (env → probe).
const DEFAULT_DASHBOARD_URL = 'http://127.0.0.1:8899'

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
    newestTs: newestApiTs(records),
    models
  }
}

function fmt(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

// The three selectable metrics for the busy-state bar chart. The KPI tiles
// double as the selector; `kpi` is the tile's headline value and `label` is
// both the tile caption and the bar-chart axis label.
const METRICS = {
  requests: { label: 'requests', kpi: (s) => String(s.requests) },
  tokens: { label: 'output tok', kpi: (s) => fmt(s.tokens) },
  tps: { label: 'best t/s', kpi: (s) => (s.bestTps ? s.bestTps.toFixed(1) : '—') }
}
const validMetric = (m) => (m === 'tokens' || m === 'tps' ? m : 'requests')

// Pulse helpers live IN this file (not a sibling module). Hermes disk
// plugins are blob-imported; relative `./pulse-helpers.js` does not resolve.
// tests/pulse-helpers.test.js extracts this marked block and evals it so
// there is one source of truth and no window.* export.
/* pulse-helpers-start */
// metricBuckets buckets api records over the window and aggregates a chosen
// metric per slot: 'requests' counts, 'tokens' sums output tokens, 'tps'
// keeps the best (max) t/s. sparkBuckets is the 'requests' specialization.
function metricBuckets(records, now, metric, opts) {
  const nRaw = opts && opts.n != null ? opts.n : SPARK_N
  const n = Number.isFinite(nRaw) && nRaw >= 1 ? Math.floor(nRaw) : SPARK_N
  const wRaw = opts && opts.windowS != null ? opts.windowS : WINDOW_S
  if (!(wRaw > 0) || !Number.isFinite(wRaw) || !Number.isFinite(now)) {
    return new Array(n).fill(0)
  }
  const width = wRaw / n
  const start = now - wRaw
  const out = new Array(n).fill(0)
  for (const r of records || []) {
    if (r.kind && r.kind !== 'api') continue
    const ts = r.ts
    if (typeof ts !== 'number' || !Number.isFinite(ts)) continue
    if (ts < start) continue
    let i = Math.floor((ts - start) / width)
    if (i < 0) i = 0
    if (i >= n) i = n - 1
    if (metric === 'tokens') {
      out[i] += r.output_tokens ?? r.completion_tokens ?? r.tokens_out ?? 0
    } else if (metric === 'tps') {
      const tok = r.output_tokens ?? r.completion_tokens ?? r.tokens_out ?? 0
      const tps = (typeof r.tps === 'number' && r.tps > 0)
        ? r.tps
        : (typeof r.tokens_per_sec === 'number' && r.tokens_per_sec > 0)
          ? r.tokens_per_sec
          : (r.duration_s > 0 && tok > 0 ? tok / r.duration_s : null)
      if (tps) out[i] = Math.max(out[i], tps)
    } else {
      out[i] += 1
    }
  }
  return out
}

function sparkBuckets(records, now, opts) {
  return metricBuckets(records, now, 'requests', opts)
}

function relAge(ts, now) {
  if (ts == null || ts <= 0) return null
  if (!Number.isFinite(ts) || !Number.isFinite(now)) return null
  const s = Math.max(0, now - ts)
  if (s < 45) return 'just now'
  if (s < 90) return '1m ago'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 5400) return '1h ago'
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  const d = Math.round(s / 86400)
  return d === 1 ? '1d ago' : `${d}d ago`
}

function newestApiTs(records) {
  let newest = 0
  for (const r of records || []) {
    if (r.kind && r.kind !== 'api') continue
    const ts = r.ts
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > newest) newest = ts
  }
  return newest || null
}

function hourBusy(summary) {
  return !!(summary && summary.requests > 0)
}

// Recency gate for the pulse: true only while `ts` is within `windowS`
// seconds of `now` (and not in the future). Decoupled from hourBusy — an
// hour-window "busy" keeps the dot green, but it only PULSES while a request
// is fresh. Future timestamps (clock skew) and non-finite inputs are not
// fresh. windowS defaults to 10.
function freshWithin(ts, now, windowS) {
  if (ts == null || ts <= 0) return false
  if (!Number.isFinite(ts) || !Number.isFinite(now)) return false
  const win = Number.isFinite(windowS) && windowS > 0 ? windowS : 10
  const age = now - ts
  return age >= 0 && age <= win
}

// ctx.storage is renderer-local and attacker-writable via devtools. Accept
// only finite integer unix seconds after ~2001-09-09 (1e9) and not more
// than one hour ahead of `now` (clock skew). Anything else → 0 (idle copy
// falls back to "no requests this hour").
function parseLastSeenTs(raw, now) {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n !== Math.trunc(n)) return 0
  const clock = typeof now === 'number' && Number.isFinite(now) ? now : Date.now() / 1000
  if (n <= 1e9 || n > clock + 3600) return 0
  return n
}
/* pulse-helpers-end */

function reduceMotion() {
  return typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches
}

// web-haptics is absent on some remotes / browser shells; never let a
// missing bridge take down the pane.
function safeHaptic(intent) {
  try {
    haptic(intent)
  } catch {
    /* ignore */
  }
}

// Height + fade for quiet↔busy and section expand/collapse.
//
// Stay mounted while closed: unmounting on hide made the next show a first
// paint, which skipped the enter (idle→busy and section expand never moved).
// First paint still matches `show` so a reload of a busy pane does not replay.
//
// Motion is inline styles only. Disk plugins are blob-loaded (no sidecar CSS).
// Injecting <style> into document.head would leak across plugin unload/reload
// and is the wrong layer when the same values already live on the node.
// Honor prefers-reduced-motion here: Hermes also zeros transition-duration
// globally, but we must not depend on that remaining true.
function Reveal({ show, children }) {
  const skip = useRef(true)
  const [open, setOpen] = useState(!!show)
  const reduce = reduceMotion()
  // Asymmetric timing: enter eases out over REVEAL_MS, exit is shorter with
  // ease-in. Where two Reveals swap (MoA active↔idle), the outgoing block is
  // mostly gone before the incoming one grows, instead of both fighting for
  // height at the same rate.
  const dur = reduce ? '0ms' : `${open ? REVEAL_MS : REVEAL_EXIT_MS}ms`
  const ease = open ? 'ease-out' : 'ease-in'

  useLayoutEffect(() => {
    if (skip.current) {
      skip.current = false
      setOpen(!!show)
      return
    }
    if (!show) {
      setOpen(false)
      return
    }
    let cancelled = false
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!cancelled) setOpen(true)
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(id)
    }
  }, [show])

  return jsx('div', {
    'data-open': open ? '1' : '0',
    'aria-hidden': open ? undefined : true,
    style: {
      display: 'grid',
      gridTemplateRows: open ? '1fr' : '0fr',
      transition: `grid-template-rows ${dur} ${ease}`
    },
    children: jsx('div', {
      style: { overflow: 'hidden', minHeight: 0 },
      children: jsx('div', {
        style: {
          opacity: open ? 1 : 0,
          transform: open ? 'translateY(0)' : 'translateY(8px)',
          transition: `opacity ${reduce ? '0ms' : open ? '180ms' : '120ms'} ${ease}, transform ${dur} ${ease}`
        },
        children
      })
    })
  })
}

// Colored status dot. Background cross-fades instead of snapping when the
// state flips; `pulse` runs a slow opacity loop while live. @keyframes are
// off-limits here (inline styles only — see Reveal), so the pulse rides the
// Web Animations API, guarded: a shell without el.animate or a
// prefers-reduced-motion user just gets a steady dot.
function StatusDot({ color, pulse, className }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!pulse || !el || typeof el.animate !== 'function' || reduceMotion()) return
    const anim = el.animate(
      [{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }],
      { duration: 2000, iterations: Infinity, easing: 'ease-in-out' }
    )
    return () => anim.cancel()
  }, [pulse])
  return jsx('span', {
    ref,
    className,
    style: { background: color, transition: 'background 300ms ease-out' }
  })
}

// Per-row stagger for lists inside a Section's Reveal. Rows stay mounted, so
// on expand each fades/slides in with a small per-index delay (capped so a
// long list does not feel slow). Collapse zeroes the delay — the parent
// Reveal is already clipping; rows just reset for the next enter. First
// paint renders the final styles, so a reload never replays the enter.
function staggerStyle(show, index) {
  if (reduceMotion()) return null
  const delay = show ? Math.min(index, 5) * 25 : 0
  return {
    opacity: show ? 1 : 0,
    transform: show ? 'translateY(0)' : 'translateY(4px)',
    transition: `opacity 180ms ease-out ${delay}ms, transform 180ms ease-out ${delay}ms`
  }
}

function BarChart({ values, now, metric }) {
  const [hover, setHover] = useState(null)
  const w = 228
  const h = 28
  const max = Math.max(1, ...values)
  const n = values.length
  const bw = w / n
  const width = WINDOW_S / n
  const start = now - WINDOW_S
  const clock = (t) =>
    new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const val = (v) =>
    metric === 'tokens' ? fmt(v) : metric === 'tps' ? v.toFixed(1) : String(v)
  const label =
    hover == null
      ? `${METRICS[metric].label} / 5 min · last hour`
      : `${clock(start + hover * width)}–${clock(start + (hover + 1) * width)} · ${val(values[hover])} ${METRICS[metric].label}`
  return jsx(Tip, {
    label,
    children: jsx('svg', {
      className: 'h-7 w-full',
      viewBox: `0 0 ${w} ${h}`,
      preserveAspectRatio: 'none',
      'aria-hidden': true,
      onMouseLeave: () => setHover(null),
      children: values.map((v, i) => {
        const hgt = (v / max) * (h - 6)
        return jsx('rect', {
          key: i,
          x: i * bw + 1,
          y: h - 3 - hgt,
          width: Math.max(1, bw - 2),
          height: hgt,
          rx: 1,
          fill: 'var(--ui-accent, currentColor)',
          onMouseEnter: () => setHover(i)
        })
      })
    })
  })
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
// usage_1h.data = same shape over a 1h window — the pane's "active"/busy
//   signal derives from this fresh map (requests > 0 in the last hour);
//   the 24h `usage` map stays for per-role req/error/p95 + token share.
// notes.data   = { notes: [...] } — entries are usually objects
//   { id, ts, kind, title, summary, details: [..], tags } but may be plain
//   or JSON-encoded strings; parseNote normalizes and NEVER emits raw JSON.

function routerSections(rv) {
  const up = !!(rv && rv.available === true)
  return {
    up,
    status: up && rv.status?.available ? rv.status.data : null,
    usage: up && rv.usage?.available ? rv.usage.data : null,
    usage1h: up && rv.usage_1h?.available ? rv.usage_1h.data : null,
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

// Fleet-level helpers for the Roles section (Variant C).
// These compute aggregate stats from the router status + usage data.
/* fleet-helpers-start */
function fleetKpis(roles, usageRoles) {
  const entries = roles || {}
  const total = Object.keys(entries).length
  let active = 0
  let models = new Set()
  for (const [name, spec] of Object.entries(entries)) {
    const stats = usageRoles?.[name] ?? null
    if (!stats) continue
    const resolved = spec?.resolved ?? null
    if (!resolved) continue
    // A role is "active" when it has requests in the passed usage window.
    // Callers pass the fresh 1h map here so the count tracks live usage
    // (the 24h map is what feeds per-role req/token stats instead).
    if (stats.requests > 0) active++
    if (spec.resolved) models.add(spec.resolved.split('/').pop())
  }
  return { total, active, modelCount: models.size }
}

// Sum of tokens_in across every role in the 24h usage map. RoleRow share
// bars are this role's tokens_in / fleet total (same idea as ModelRow).
function fleetTokenTotal(usageRoles) {
  let n = 0
  for (const stats of Object.values(usageRoles || {})) {
    const t = Number(stats && stats.tokens_in)
    if (Number.isFinite(t) && t > 0) n += t
  }
  return n
}

function roleSharePct(tokensIn, totalTokens) {
  const t = Number(tokensIn) || 0
  const tot = Number(totalTokens) || 0
  if (tot <= 0 || t <= 0) return 0
  return Math.min(100, Math.max(2, Math.round((100 * t) / tot)))
}

// Active (busy) role names — those with requests in the passed usage window.
// The active-only toggle filters the roster to exactly these n roles. Callers
// pass the fresh 1h map so the filter tracks live usage.
function fleetActiveRoles(roles, usageRoles) {
  if (!roles) return []
  return Object.keys(roles).filter(name => {
    const stats = usageRoles?.[name] ?? null
    return !!(stats && stats.requests > 0)
  })
}

// Group the role roster by distinct resolved model id, for the "models"
// group lens. Each bucket: { model, roles: [{ name, spec, stats }] }. Roles
// without a resolved model land in the catch-all slice keyed by null. Buckets
// are ordered by total 24h requests (busiest model first).
function fleetGroupByModel(roles, usageRoles, usageRoles1h) {
  const buckets = new Map()
  for (const [name, spec] of Object.entries(roles || {})) {
    const model = spec?.resolved ?? null
    if (!buckets.has(model)) buckets.set(model, [])
    buckets.get(model).push({
      name,
      spec,
      stats: usageRoles?.[name] ?? null,
      stats1h: usageRoles1h?.[name] ?? null
    })
  }
  const reqs = (arr) => arr.reduce((n, r) => n + (r.stats?.requests ?? 0), 0)
  return Array.from(buckets.entries())
    .map(([model, roles]) => ({ model, roles }))
    .sort((a, b) => reqs(b.roles) - reqs(a.roles))
}
/* fleet-helpers-end */

// Live/standby split + unassigned models for the cleaned-up Roles view.
// The router's presence poll marks each candidate live:true/false; non-strict
// roles RESOLVE to their last candidate even when nothing is live, so a
// resolved role is not necessarily an available one — the pane splits on the
// resolved candidate's live flag, not on resolution alone.
/* fleet-live-helpers-start */
// True when the role's resolved candidate is confirmed loaded by the
// presence poll. Fallback-chain standbys (resolved via fallthrough, nothing
// live) return false.
function fleetRoleLive(spec) {
  if (!spec || !spec.resolved) return false
  const detail = spec.candidates_detail
  if (!Array.isArray(detail)) return false
  const hit = detail.find(c => c && c.id === spec.resolved)
  return !!(hit && hit.live === true)
}

// Split a roster into [liveNames, standbyNames], preserving the input's
// ordering within each half (callers pre-sort for busiest-first).
function fleetSplitLive(roles) {
  const live = []
  const standby = []
  for (const [name, spec] of Object.entries(roles || {})) {
    (fleetRoleLive(spec) ? live : standby).push(name)
  }
  return [live, standby]
}

// Loaded fleet models claimed by no role's candidate list — the "not part of
// a template" group. Only models loaded right now appear (the loaded map is
// the router's live presence signal).
function fleetUnassignedModels(statusData) {
  const loaded = Object.keys(statusData?.loaded ?? {})
  if (!loaded.length) return []
  const claimed = new Set()
  for (const spec of Object.values(statusData?.roles ?? {})) {
    // Daemon status sends bare id strings; the config-file shape is
    // {model, host, note} objects — accept both.
    for (const c of spec?.candidates ?? []) claimed.add(typeof c === 'string' ? c : c?.model)
  }
  return loaded.filter(m => !claimed.has(m)).sort()
}
/* fleet-live-helpers-end */

// DSv4 Flash/Pro routing helpers for the DSv4 Routing section: classify
// /recent api records into the flash/pro lanes of the "flash-first,
// pro-by-exception" architecture (see hermes-dsv4-routing-strategy.md), and
// into the coarser smart-routing lanes (local fleet vs NVIDIA free tier).
/* dsv4-helpers-start */
// Substring match: records carry the full id ('deepseek-ai/deepseek-v4-flash'
// via the nvidia provider, 'deepseek-v4-pro' via the direct deepseek provider).
function dsv4Class(model) {
  const m = String(model ?? '').toLowerCase()
  if (m.includes('deepseek-v4-flash')) return 'flash'
  if (m.includes('deepseek-v4-pro')) return 'pro'
  return null
}

// Same field fallbacks as summarize(): output_tokens, then the legacy names.
function dsv4Tokens(r) {
  const t = Number(r?.output_tokens ?? r?.completion_tokens ?? r?.tokens_out ?? 0)
  return Number.isFinite(t) && t > 0 ? t : 0
}

function dsv4Tps(r) {
  return typeof r?.tps === 'number' && r.tps > 0 ? r.tps : null
}

// Flash/pro split over the window: { flash: {...}, pro: {...} } with
// requests / output tokens / tps accumulators (avg = tpsSum / tpsN).
function dsv4Summary(records) {
  const out = {
    flash: { requests: 0, tokens: 0, tpsSum: 0, tpsN: 0 },
    pro: { requests: 0, tokens: 0, tpsSum: 0, tpsN: 0 }
  }
  for (const r of records || []) {
    if (r?.kind !== 'api') continue
    const cls = dsv4Class(r.model)
    if (!cls) continue
    const b = out[cls]
    b.requests++
    b.tokens += dsv4Tokens(r)
    const tps = dsv4Tps(r)
    if (tps != null) {
      b.tpsSum += tps
      b.tpsN++
    }
  }
  return out
}

// Pro share of DSv4 requests (0-100) — the "escalation rate" KPI. The
// architecture target is pro-by-exception, so a sustained high share means
// the flash-first routing is not holding. 0 when there is no DSv4 traffic.
function dsv4ProShare(sum) {
  const total = (sum?.flash?.requests ?? 0) + (sum?.pro?.requests ?? 0)
  if (total <= 0) return 0
  return Math.round((100 * (sum?.pro?.requests ?? 0)) / total)
}

// Smart-routing lane for one record: the DSv4 classes win first, then the
// local fleet providers, then other NVIDIA free-tier models, then anything
// else. kind must be 'api' for the record to count at all (caller filters).
const ROUTING_LOCAL_PROVIDERS = ['lmstudio', 'model-router', 'ollama']

function routingLane(r) {
  const cls = dsv4Class(r?.model)
  if (cls) return cls
  const p = String(r?.provider ?? '').toLowerCase()
  if (ROUTING_LOCAL_PROVIDERS.includes(p)) return 'local'
  if (p === 'nvidia') return 'nvidia'
  if (!p) return 'other'
  return 'cloud'
}

// Per-lane request/token totals, ordered for display: the routing path
// (local -> flash -> nvidia -> pro) first, then the rest. Only lanes with
// traffic are included.
function routingSummary(records) {
  const lanes = new Map()
  for (const r of records || []) {
    if (r?.kind !== 'api') continue
    const lane = routingLane(r)
    const b = lanes.get(lane) ?? { lane, requests: 0, tokens: 0 }
    b.requests++
    b.tokens += dsv4Tokens(r)
    lanes.set(lane, b)
  }
  const order = ['local', 'flash', 'nvidia', 'pro', 'cloud', 'other']
  return [...lanes.values()].sort(
    (a, b) => order.indexOf(a.lane) - order.indexOf(b.lane)
  )
}
/* dsv4-helpers-end */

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
  version: '0.5.0',
  description: 'Live LLM metrics dashboard — recent requests, health findings, usage map, and a model-router interop view.',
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
    const g1LastSeenTs = atom(parseLastSeenTs(storage.get('g1LastSeenTs', '0')))
    // Roles view state — two orthogonal dimensions. Group-by picks the
    // roster lens ('roles' = stacked RoleRow roster, 'models' = grouped by
    // resolved model); the active toggle filters EITHER lens down to roles
    // with 1h traffic. Persisted so a reload keeps the user's choice. The
    // retired single-mode g1FleetView key (FleetView v1) is cleared on load.
    const g1FleetGroup = atom(storage.get('g1FleetGroup', 'roles') === 'models' ? 'models' : 'roles')
    const g1FleetActive = atom(storage.get('g1FleetActive', '0') === '1')
    const g1Metric = atom(validMetric(storage.get('g1Metric', 'requests')))
    // DSv4 Routing section: collapse state + lens. Lens is 'split' (flash vs
    // pro KPIs) or 'routing' (smart-routing lane breakdown — local fleet vs
    // NVIDIA free tier). Both persist like the other G1 view state.
    const g1Dsv4Collapsed = atom(storage.get('g1Dsv4Collapsed', '1') === '1')
    const g1Dsv4Lens = atom(storage.get('g1Dsv4Lens', 'split') === 'routing' ? 'routing' : 'split')
    storage.remove('g1FleetView')

    // Resolved metrics-source base URL from the backend's /health, so the
    // footer "dashboard ↗" link follows whatever source the backend resolved
    // (env → probe → …) instead of a hardcoded default. An explicit
    // storage['dashboardUrl'] still wins. Refreshed lazily + on a slow timer
    // so a topology change (mini appears/disappears) is reflected within a
    // few minutes.
    const dashboardBaseUrl = atom('')

    function refreshDashboardUrl() {
      ctx.rest('/health')
        .then(h => {
          if (h && h.available && h.base_url) dashboardBaseUrl.set(h.base_url)
        })
        .catch(() => { /* keep the last known value / fall back */ })
    }

    function dashboardUrl() {
      return storage.get('dashboardUrl', '') || dashboardBaseUrl.get() || DEFAULT_DASHBOARD_URL
    }

    refreshDashboardUrl()
    // Reclaim the periodic refresh on plugin disable/reload — otherwise each
    // reload leaks one interval (an extra GET /health per 5 min per reload).
    const urlRefreshTimer = setInterval(refreshDashboardUrl, 5 * 60 * 1000)
    ctx.onDispose(() => clearInterval(urlRefreshTimer))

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

    // ctx.socket is auto-tracked by the context (its disposer runs on
    // plugin disable/hot-reload), so no explicit teardown is needed here.
    ctx.socket('/events', onEventsFrame)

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
            ? `${s.requests} requests · ${fmt(s.tokens)} tokens (1h) — click to show/hide the metrics pane`
            : 'metrics — loading…',
        children: jsxs('button', {
          className: cn(
            'inline-flex h-full items-center gap-1 px-1.5 text-[0.6875rem] transition-colors',
            down
              ? 'text-(--ui-text-quaternary)'
              : 'text-(--ui-text-tertiary) hover:bg-(--chrome-action-hover) hover:text-foreground'
          ),
          type: 'button',
          onClick: () => { safeHaptic('tap'); togglePane() },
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
            'aria-expanded': !collapsed,
            onClick: onToggle,
            children: [
              // One glyph rotating in sync with the Reveal below it, instead
              // of a ▸/▾ character swap — header and body move as one gesture.
              jsx('span', {
                className: 'text-(--ui-text-quaternary)',
                style: {
                  display: 'inline-block',
                  transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)',
                  transition: reduceMotion()
                    ? undefined
                    : `transform ${collapsed ? REVEAL_EXIT_MS : REVEAL_MS}ms ${collapsed ? 'ease-in' : 'ease-out'}`
                },
                children: '▸'
              }),
              jsx('span', { children: title })
            ]
          }),
          jsx(Reveal, {
            show: !collapsed,
            children: jsx('div', { className: 'mt-1 flex flex-col gap-1', children })
          })
        ]
      })
    }

    function Kpi({ value, label, active, onSelect }) {
      return jsxs('button', {
        type: 'button',
        onClick: onSelect,
        'aria-pressed': active,
        className: 'flex-1 rounded border px-2 py-1 text-left',
        style: {
          cursor: 'pointer',
          borderColor: active ? 'var(--ui-success, #30a46c)' : 'var(--ui-stroke-secondary)',
          opacity: active ? 1 : 0.55
        },
        children: [
          // tabular-nums so a 9→10 tick on poll does not shimmer the layout.
          jsx('div', {
            className: 'text-sm font-medium tabular-nums',
            style: active ? { color: 'var(--ui-success, #30a46c)' } : undefined,
            children: value
          }),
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
          // Token-share bar under the model name (G1 mockup). Width settles
          // instead of teleporting when a poll shifts the shares.
          jsx('div', {
            className: 'mt-0.5 h-1 overflow-hidden rounded bg-(--ui-stroke-secondary)',
            children: jsx('div', {
              className: 'h-full rounded bg-(--ui-accent)',
              style: {
                width: `${share}%`,
                transition: reduceMotion() ? undefined : `width ${BAR_MS}ms ease-out`
              }
            })
          })
        ]
      })
    }

    // One role row. Active roles (1h `active` prop) get the stacked layout:
    // dot + short name (+ strict badge), scrollable model id, stats line,
    // fleet token-share bar. Idle roles compress to a single dot + name +
    // model line — there is nothing to report, so three quiet roles should
    // not weigh what `main` at 174 req does. `show`/`index` drive the
    // staggered enter when the Roles section expands.
    function RoleRow({ name, spec, stats, active, totalTokens, show, index, pulse }) {
      const resolved = spec?.resolved ?? null
      const busy = !!active
      const dotColor = !resolved ? DOT_DOWN : busy ? DOT_LIVE : 'var(--ui-text-quaternary)'
      const share = roleSharePct(stats?.tokens_in, totalTokens)
      const strictBadge = spec?.strict
        ? jsx('span', {
            className: 'shrink-0 rounded border border-(--ui-stroke-secondary) px-0.5 text-[0.625rem] text-(--ui-text-quaternary)',
            children: 'strict'
          })
        : null

      if (!busy) {
        return jsxs('div', {
          className: 'flex items-center gap-2 border-b border-(--ui-stroke-secondary) py-1 last:border-0',
          style: staggerStyle(show, index),
          children: [
            jsx(StatusDot, { color: dotColor, className: 'h-1.5 w-1.5 shrink-0 rounded-full' }),
            jsx('span', { className: 'shrink-0 text-xs font-medium', children: shortRole(name) }),
            strictBadge,
            resolved
              ? jsx('span', {
                  className: 'min-w-0 flex-1 overflow-hidden',
                  children: jsx(Tip, {
                    label: resolved,
                    children: jsx('span', {
                      className: 'block truncate font-mono text-[0.6875rem] text-(--ui-text-quaternary)',
                      children: resolved
                    })
                  })
                })
              : jsx('span', {
                  className: 'shrink-0 text-xs',
                  style: { color: TEXT_ERROR },
                  children: 'no live model'
                })
          ]
        })
      }

      return jsxs('div', {
        className: 'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        style: staggerStyle(show, index),
        children: [
          jsxs('div', {
            className: 'flex items-center gap-1.5',
            children: [
              jsx(StatusDot, {
                color: dotColor,
                pulse: pulse,
                className: 'h-1.5 w-1.5 shrink-0 rounded-full'
              }),
              // Role name gets the full line — never fights a model id beside it.
              jsx('span', { className: 'truncate text-xs font-medium', children: shortRole(name) }),
              strictBadge
            ]
          }),
          // Model id on its own scrollable line below the role name: on a 260px
          // pane a long id truncates uselessly inline, so let it scroll to view
          // the full name (hover also shows it in a Tip).
          resolved
            ? jsx(Tip, {
                label: resolved,
                children: jsx('div', {
                  className: 'mt-1 overflow-x-auto whitespace-nowrap font-mono text-[0.6875rem] text-(--ui-text-secondary)',
                  style: { scrollbarWidth: 'none' },
                  children: resolved
                })
              })
            : jsx('div', {
                className: 'mt-0.5 text-xs',
                style: { color: TEXT_ERROR },
                children: 'no live model'
              }),
          stats
            ? jsxs('div', {
                className: 'mt-0.5 flex items-center gap-2 text-[0.6875rem] text-(--ui-text-tertiary)',
                children: [
                  `${stats.requests ?? 0} req · ${stats.errors ?? 0} err`,
                  jsx('span', {
                    className: 'shrink-0 font-mono',
                    children: `p95 ${stats.p95_s != null ? `${stats.p95_s.toFixed(1)}s` : '—'}`
                  })
                ]
              })
            : null,
          // Token-share bar: this role's tokens_in vs the fleet total.
          stats && resolved && share > 0
            ? jsx('div', {
                className: 'mt-0.5 h-1 overflow-hidden rounded bg-(--ui-stroke-secondary)',
                children: jsx('div', {
                  className: 'h-full rounded bg-(--ui-accent)',
                  style: {
                    width: `${share}%`,
                    transition: reduceMotion() ? undefined : `width ${BAR_MS}ms ease-out`
                  }
                })
              })
            : null
        ]
      })
    }

    // Reduce a note's ts/date to a YYYY-MM-DD day key so a day separator
    // fires on a real calendar boundary, not on each per-run timestamp.
    // Handles unix seconds (number or string), ISO strings, and date-only.
    function noteDayKey(d) {
      if (d == null || d === '') return null
      const s = String(d).trim()
      if (!s) return null
      // YYYY-MM-DD already localized to the day.
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
      const t = Number(s)
      // Unix seconds (number form) — UTC day is fine for coarse grouping.
      if (Number.isFinite(t) && t > 1e9 && t < 1e13) {
        return new Date(t * 1000).toISOString().slice(0, 10)
      }
      // Bare numerics / anything JS would misread as a year (e.g. "0" -> 2000)
      // must NOT hit new Date. Require an explicit date-ish structure.
      if (!/[-/:.T ]/.test(s) && !/[a-z]/i.test(s)) return null
      const dt = new Date(s)
      if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10)
      return s // fall back to the raw string; mismatch just trips a separator
    }

    // 2-line clamp for note titles: a bordered pane at 260px truncating to
    // one line ("hauhaucs-aggressive retired from t…") says nothing; two
    // lines usually carry the whole point. Inline style because clamp needs
    // the -webkit-box trio together.
    const NOTE_CLAMP = {
      display: '-webkit-box',
      WebkitLineClamp: 2,
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden'
    }

    function NoteCard({ note, prevDate, show, index }) {
      const n = parseNote(note)
      // Date group header: show a day separator only when this note's day
      // differs from the note above it. Both sides are day-normalized so
      // back-to-back runs on the same day stay in one visual group.
      const day = noteDayKey(n.date)
      const isNewGroup = day && prevDate != null && day !== noteDayKey(prevDate)
      // List row, not a boxed card — same border-bottom idiom as the model
      // and role rows, so the pane keeps one container language for lists
      // and borders stay reserved for KPI tiles.
      return jsxs('div', {
        className: cn(
          'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
          isNewGroup && 'mt-2 first:mt-0'
        ),
        style: staggerStyle(show, index),
        children: [
          jsxs('div', {
            className: 'flex items-baseline gap-1.5',
            children: [
              n.kind
                ? jsx('span', {
                    className: 'shrink-0 rounded bg-(--ui-stroke-secondary/60) px-1 text-[0.625rem] text-(--ui-text-quaternary)',
                    children: n.kind
                  })
                : null,
              n.date
                ? jsx('span', {
                    className: 'shrink-0 text-[0.625rem] tabular-nums text-(--ui-text-quaternary)',
                    children: n.date
                  })
                : null
            ]
          }),
          // The one content field: title when present, else the summary. A
          // note rarely needs both in a 260px pane — one clamped field keeps
          // a 7-note changelog glanceable instead of a wall.
          n.title
            ? jsx('div', { className: 'mt-0.5 text-xs font-medium', style: NOTE_CLAMP, children: n.title })
            : n.summary
              ? jsx('div', { className: 'mt-0.5 text-xs text-(--ui-text-secondary)', style: NOTE_CLAMP, children: n.summary })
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

    // Fleet KPI strip = GROUP-BY selector (roles left / models right on one
    // full-width row) + an independent ACTIVE filter toggle on its own line
    // below. The toggle filters whichever lens is selected down to roles with
    // 1h traffic. Chips still carry the KPI counts; the strip dims while
    // idle with no lens/filter engaged.
    function FleetView({ kpis, group, activeOnly, onGroup, onToggleActive, busy }) {
      if (!kpis || kpis.total === 0) return null
      const groups = [
        { key: 'roles', label: `${kpis.total} roles` },
        { key: 'models', label: `${kpis.modelCount} models` }
      ]
      const groupCls = (g) => cn(
        'rounded border px-1.5 py-0.5 text-[0.6875rem] transition-colors',
        group === g.key
          ? 'border-(--ui-accent) bg-(--ui-accent/10) text-(--ui-accent)'
          : 'border-(--ui-stroke-secondary) hover:text-foreground'
      )
      // The active toggle: engaged is a green-border pill with a 10% tint
      // (matching the roles/models chip, not a solid fill); off is a faint
      // green outline when there is traffic to filter, dim grey when nothing
      // is active. Colors are inline styles with hex fallbacks, NOT Tailwind
      // --ui-success classes — the desktop theme does not guarantee a
      // --ui-success var (same reason DOT_LIVE carries #30a46c).
      const activeCls = 'rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium transition-colors'
      const activeStyle = activeOnly
        ? { color: 'var(--ui-success, #30a46c)', borderColor: 'var(--ui-success, #30a46c)', background: 'rgba(48, 164, 108, 0.1)' }
        : kpis.active > 0
          ? { color: 'var(--ui-success, #30a46c)', borderColor: 'rgba(48, 164, 108, 0.4)' }
          : { color: 'var(--ui-text-quaternary, #8a8f98)' }
      return jsxs('div', {
        className: cn('mb-1 flex flex-col gap-1', !busy && group === 'roles' && !activeOnly && 'opacity-75'),
        children: [
          jsxs('div', {
            className: 'flex items-center justify-between',
            children: groups.map(g =>
              jsx('button', {
                type: 'button',
                key: g.key,
                'aria-pressed': group === g.key,
                className: groupCls(g),
                onClick: () => onGroup(g.key),
                children: g.label
              }))
          }),
          jsx('button', {
            type: 'button',
            'aria-pressed': activeOnly,
            className: activeCls,
            style: activeStyle,
            onClick: onToggleActive,
            children: `${kpis.active} active`
          })
        ]
      })
    }

    // Role line nested under a model group (the "models" lens): a dimmer
    // dot + name row, so the model header carries the weight and the roles
    // read as leaves beneath it.
    function ModelRoleRow({ name, spec, active, show, index }) {
      const resolved = spec?.resolved ?? null
      const busy = !!active
      const dotColor = !resolved ? DOT_DOWN : busy ? DOT_LIVE : 'var(--ui-text-quaternary)'
      return jsxs('div', {
        className: 'flex items-center gap-2 border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        style: staggerStyle(show, index),
        children: [
          jsx(StatusDot, { color: dotColor, className: 'h-1 w-1 shrink-0 rounded-full' }),
          jsx('span', { className: 'truncate text-xs text-(--ui-text-tertiary)', children: shortRole(name) }),
          spec?.strict
            ? jsx('span', {
                className: 'shrink-0 rounded border border-(--ui-stroke-secondary) px-0.5 text-[0.625rem] text-(--ui-text-quaternary)',
                children: 'strict'
              })
            : null
        ]
      })
    }

    // One model group in the "models" lens: header (full scrollable
    // model id + role count + active count) with the resolved roles nested,
    // or a "no live model" header for unresolved roles. Buckets come from
    // fleetGroupByModel, busiest first.
    function ModelGroupRow({ group, show, index }) {
      const { model } = group
      const roles = group.roles
      const activeCount = roles.filter(r => (r.stats1h?.requests ?? 0) > 0).length
      return jsx('div', {
        className: 'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-1',
            children: [
              model
                ? jsx(Tip, {
                    label: model,
                    children: jsx('div', {
                      className: 'min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[0.6875rem] text-(--ui-text-secondary)',
                      style: { scrollbarWidth: 'none' },
                      children: model
                    })
                  })
                : jsx('span', {
                    className: 'text-xs text-(--ui-text-quaternary)',
                    children: 'no live model'
                  }),
              jsx('span', {
                className: 'shrink-0 text-[0.625rem] text-(--ui-text-quaternary)',
                children: `${activeCount}/${roles.length}`
              })
            ]
          }),
          jsx('div', {
            className: 'mt-1',
            children: roles.map((r, i) =>
              jsx(ModelRoleRow, {
                name: r.name,
                spec: r.spec,
                active: (r.stats1h?.requests ?? 0) > 0,
                show,
                index: index * 10 + i,
                key: r.name
              }))
          })
        ]
      })
    }

    // DSv4 Routing section body. Two lenses: 'split' shows flash vs pro KPIs
    // (request split, pro share = escalation rate, avg tps per lane); 'routing'
    // shows the smart-routing lane breakdown (local fleet / flash / other
    // NVIDIA / pro / other cloud) as share-bar rows. Empty DSv4 traffic renders
    // a quiet idle note, matching the MoA idle state.
    const DSV4_LANE_LABELS = {
      local: 'local fleet',
      flash: 'v4-flash',
      nvidia: 'nvidia (other)',
      pro: 'v4-pro',
      cloud: 'other cloud',
      other: 'unknown'
    }

    function Dsv4View({ records, lens, onLens }) {
      const sum = dsv4Summary(records)
      const hasDsv4 = sum.flash.requests + sum.pro.requests > 0
      const proShare = dsv4ProShare(sum)
      const lensCls = (key) => cn(
        'rounded border px-1.5 py-0.5 text-[0.6875rem] transition-colors',
        lens === key
          ? 'border-(--ui-accent) bg-(--ui-accent/10) text-(--ui-accent)'
          : 'border-(--ui-stroke-secondary) hover:text-foreground'
      )
      const laneRow = (label, b, total) => {
        const share = total > 0
          ? Math.min(100, Math.max(2, Math.round((100 * b.tokens) / total)))
          : 0
        return jsxs('div', {
          className: 'border-b border-(--ui-stroke-secondary) py-1 last:border-0',
          children: [
            jsxs('div', {
              className: 'flex items-baseline justify-between gap-2',
              children: [
                jsx('span', { className: 'truncate text-xs', children: label }),
                jsx('span', {
                  className: 'shrink-0 text-xs text-(--ui-text-tertiary)',
                  children: [
                    `${b.requests} req · ${fmt(b.tokens)} tok`,
                    b.tpsN ? ` · ${(b.tpsSum / b.tpsN).toFixed(1)} t/s` : ''
                  ].join('')
                })
              ]
            }),
            jsx('div', {
              className: 'mt-0.5 h-1 overflow-hidden rounded bg-(--ui-stroke-secondary)',
              children: jsx('div', {
                className: 'h-full rounded bg-(--ui-accent)',
                style: {
                  width: `${share}%`,
                  transition: reduceMotion() ? undefined : `width ${BAR_MS}ms ease-out`
                }
              })
            })
          ]
        }, label)
      }

      return jsxs('div', {
        className: 'flex flex-col gap-1.5',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-1.5',
            children: [
              jsx('button', {
                type: 'button',
                'aria-pressed': lens === 'split',
                className: lensCls('split'),
                onClick: () => onLens('split'),
                children: 'flash/pro'
              }),
              jsx('button', {
                type: 'button',
                'aria-pressed': lens === 'routing',
                className: lensCls('routing'),
                onClick: () => onLens('routing'),
                children: 'smart routing'
              })
            ]
          }),
          lens === 'split'
            ? !hasDsv4
              ? jsx('div', {
                  className: 'rounded border border-dashed border-(--ui-stroke-secondary) px-3 py-2.5 text-center text-xs text-(--ui-text-quaternary)',
                  children: 'No DeepSeek V4 traffic in the last hour.'
                })
              : jsxs('div', {
                  className: 'flex flex-col gap-1',
                  children: [
                    jsxs('div', {
                      className: 'flex gap-1.5',
                      children: [
                        jsx(Kpi, { value: String(sum.flash.requests), label: 'flash req' }),
                        jsx(Kpi, { value: String(sum.pro.requests), label: 'pro req' }),
                        jsx(Kpi, { value: `${proShare}%`, label: 'pro share' })
                      ]
                    }),
                    laneRow('deepseek-v4-flash', sum.flash, sum.flash.tokens + sum.pro.tokens),
                    laneRow('deepseek-v4-pro', sum.pro, sum.flash.tokens + sum.pro.tokens),
                    jsx('div', {
                      className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                      children: 'flash-first, pro-by-exception — pro share should stay low'
                    })
                  ]
                })
            : (() => {
                const lanes = routingSummary(records)
                const total = lanes.reduce((n, l) => n + l.tokens, 0)
                return lanes.length === 0
                  ? jsx('div', {
                      className: 'rounded border border-dashed border-(--ui-stroke-secondary) px-3 py-2.5 text-center text-xs text-(--ui-text-quaternary)',
                      children: 'No routed traffic in the last hour.'
                    })
                  : jsxs('div', {
                      className: 'flex flex-col gap-1',
                      children: [
                        jsx('div', {
                          children: lanes.map(l =>
                            laneRow(DSV4_LANE_LABELS[l.lane] ?? l.lane, l, total))
                        }),
                        jsx('div', {
                          className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                          children: 'token share by routing lane · last hour'
                        })
                      ]
                    })
              })()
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
      const lastSeen = useValue(g1LastSeenTs)
      const fleetGroup = useValue(g1FleetGroup)
      const fleetActive = useValue(g1FleetActive)
      const metricSel = useValue(g1Metric)
      const dsv4Collapsed = useValue(g1Dsv4Collapsed)
      const dsv4Lens = useValue(g1Dsv4Lens)
      // Dashboard URL override editing (footer "url" button). The override
      // wins over the backend-resolved base_url and the loopback default;
      // an empty save clears the override (back to auto).
      const [urlEditOpen, setUrlEditOpen] = useState(false)
      const [urlDraft, setUrlDraft] = useState('')
      const openUrlEdit = () => {
        setUrlDraft(storage.get('dashboardUrl', ''))
        setUrlEditOpen(true)
      }
      const saveUrlOverride = () => {
        const v = urlDraft.trim()
        if (v) storage.set('dashboardUrl', v)
        else storage.remove('dashboardUrl')
        host.notify({
          kind: 'success',
          message: v ? `dashboard URL override set — ${v}` : 'dashboard URL override cleared'
        })
        setUrlEditOpen(false)
      }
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
      // summarize() walks up to MAX_RECORDS records and sorts per model — the
      // most expensive derivation in the pane. Memoize it so the ticker (and
      // any unrelated re-render) doesn't re-run it; it only changes when the
      // record set or the down/error state flips.
      const s = useMemo(() => (!down && data ? summarize(data) : null), [down, data])
      const busy = hourBusy(s)
      const nowSec = Date.now() / 1000
      const lastLabel = relAge(s?.newestTs || lastSeen, nowSec)
      // Pulse only while a request is fresh (<= FRESH_S ago), decoupled from
      // the hour-window `busy`: the dot stays green for the whole hour but
      // stops pulsing ~10s after the newest request.
      const activeNow = !down && freshWithin(s?.newestTs, nowSec, FRESH_S)
      // metricBuckets() is the second MAX_RECORDS walk in the render path.
      // Buckets are 5-minute wide, so re-bucketing every 15s is visually
      // identical to doing it every 1s — snap "now" to a 15s grid and memoize
      // so the ticker doesn't recompute it each second.
      const bucketNow = Math.floor(nowSec / 15) * 15
      const barValues = useMemo(
        () => metricBuckets(recordsOf(data), bucketNow, metricSel),
        [data, bucketNow, metricSel]
      )

      // Adaptive ticker: 1s while a request is fresh (the pulse + "just now"
      // label need sub-second freshness), else a lazy 30s — the "last request
      // Xm ago" label only changes per minute, so re-rendering an idle pane
      // 60x/min to advance it was pure waste. Re-keying on activeNow flips the
      // cadence the moment a socket frame lands (activeNow goes true) or the
      // request ages out of the pulse window.
      const [, setTick] = useState(0)
      useEffect(() => {
        const id = setInterval(() => setTick(t => t + 1), activeNow ? 1000 : 30_000)
        return () => clearInterval(id)
      }, [activeNow])
      const rv = routerSections(routerView.data)
      const usageRoles = rv.usage?.roles ?? {}
      // Fresh 1h map drives the "active"/busy signal (dot color, active count,
      // active-only filter); the 24h map stays for req/error/p95 + token share.
      const usageRoles1h = rv.usage1h?.roles ?? {}
      const fleetTokens = fleetTokenTotal(usageRoles)
      const noteList = notesOf(rv.notes)
      const roster = rv.status?.roles ?? {}
      // Active-only filter: reuse fleetActiveRoles, then rebuild the roster
      // object so BOTH the stacked and the grouped lens see the same slice.
      const visibleRoles = fleetActive
        ? Object.fromEntries(fleetActiveRoles(roster, usageRoles1h).map(n => [n, roster[n]]))
        : roster
      // Live/standby split: the roster shows only roles whose resolved model
      // is confirmed loaded by the presence poll ("what we currently have
      // available"); standby roles (resolved via fallthrough, nothing live)
      // and loaded models claimed by no role render in their own groups
      // below the roster.
      const [liveRoleNames, standbyRoleNames] = fleetSplitLive(visibleRoles)
      const liveRoles = Object.fromEntries(liveRoleNames.map(n => [n, visibleRoles[n]]))
      const standbyRoles = Object.fromEntries(standbyRoleNames.map(n => [n, visibleRoles[n]]))
      const unassignedModels = fleetUnassignedModels(rv.status)

      const moa = moaQuery.data ?? null
      const moaDown = moaQuery.isError || (moa != null && moa.error != null)
      const moaActive = !moaDown && moa?.available === true
      // Auto default: expanded while MoA is active, collapsed when idle.
      const moaCollapsed = moaStoredCollapsed == null ? !moaActive : moaStoredCollapsed

      useEffect(() => {
        const ts = parseLastSeenTs(s?.newestTs)
        if (ts && ts > g1LastSeenTs.get()) {
          g1LastSeenTs.set(ts)
          storage.set('g1LastSeenTs', String(ts))
        }
      }, [s?.newestTs])

      const busyHaptic = useRef(null)
      useEffect(() => {
        if (busyHaptic.current == null) {
          busyHaptic.current = busy
          return
        }
        if (busyHaptic.current === busy) return
        busyHaptic.current = busy
        safeHaptic(busy ? 'open' : 'close')
      }, [busy])

      const toggle = (a, key, current) => () => {
        const next = !current
        a.set(next)
        storage.set(key, next ? '1' : '0')
      }

      // FleetView controls: group-by is exclusive (roles|models); the active
      // filter is an independent toggle. Both persist under their own key.
      const selectFleetGroup = (g) => {
        g1FleetGroup.set(g)
        storage.set('g1FleetGroup', g)
      }
      const toggleFleetActive = () => {
        const next = !g1FleetActive.get()
        g1FleetActive.set(next)
        storage.set('g1FleetActive', next ? '1' : '0')
      }

      return jsxs('div', {
        className: 'flex h-full flex-col gap-2 p-3 text-sm',
        children: [
          jsxs('div', {
            className: 'flex items-center justify-between',
            children: [
              jsx('div', {
                className: 'font-medium',
                children: rv.up ? 'metrics · model router' : 'metrics'
              }),
              jsx(Tip, {
                label: 'Hide this pane — reopen via the metrics statusbar chip',
                children: jsx('button', {
                  className: 'px-1 text-(--ui-text-quaternary) transition-colors hover:text-foreground',
                  type: 'button',
                  'aria-label': 'Hide metrics pane',
                  onClick: () => { safeHaptic('tap'); togglePane() },
                  children: '✕'
                })
              })
            ]
          }),
          jsxs('div', {
            className: 'min-h-0 flex-1 overflow-y-auto',
            children: [
              jsx(Section, {
                // Status dot lives in the header itself — "last hour" was
                // repeated three times (title, status line, sparkline
                // caption); the caption keeps the window, the dot carries
                // busy/idle/down, and the old status row's line is freed.
                title: jsxs('span', {
                  className: 'flex items-center gap-1.5',
                  children: [
                    jsx(StatusDot, {
                      color: down ? DOT_DOWN : busy ? DOT_LIVE : 'var(--ui-text-quaternary)',
                      pulse: activeNow,
                      className: 'h-1.5 w-1.5 shrink-0 rounded-full'
                    }),
                    jsx('span', { children: 'Metrics' })
                  ]
                }),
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
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx(Reveal, {
                            show: !busy,
                            children: jsxs('span', {
                              className: 'flex min-w-0 flex-wrap items-baseline gap-x-1.5',
                              children: [
                                jsx('span', {
                                  className: 'font-medium text-(--ui-text-secondary)',
                                  children: 'idle'
                                }),
                                jsx('span', {
                                  className: 'text-xs text-(--ui-text-tertiary)',
                                  children: lastLabel
                                    ? `last request ${lastLabel}`
                                    : 'no requests this hour'
                                })
                              ]
                            })
                          }),
                          jsx(Reveal, {
                            show: busy && !!s,
                            children: s
                              ? jsxs('div', {
                                  className: 'flex flex-col gap-1',
                                  children: [
                                    jsxs('div', {
                                      className: 'flex gap-1.5',
                                      children: Object.keys(METRICS).map(key =>
                                        jsx(Kpi, {
                                          key,
                                          value: METRICS[key].kpi(s),
                                          label: METRICS[key].label,
                                          active: metricSel === key,
                                          onSelect: () => {
                                            g1Metric.set(key)
                                            storage.set('g1Metric', key)
                                          }
                                        }))
                                    }),
                                    jsx(BarChart, {
                                      values: barValues,
                                      now: bucketNow,
                                      metric: metricSel
                                    }),
                                    jsx('div', {
                                      className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                                      children: `${METRICS[metricSel].label} / 5 min · last hour`
                                    }),
                                    s.models.length > 0
                                      ? jsx('div', {
                                          children: s.models.map(m =>
                                            jsx(ModelRow, { m, totalTokens: s.tokens, key: m.model }))
                                        })
                                      : null
                                  ]
                                })
                              : null
                          })
                        ]
                      })
                ]
              }),
              // DSv4 Routing: flash/pro split + smart-routing lane breakdown,
              // computed from the same /recent records as the Metrics section
              // (no extra query). Hidden only when the source is down — the
              // section carries its own idle states.
              !down
                ? jsx(Section, {
                    title: 'DSv4 Routing',
                    collapsed: dsv4Collapsed,
                    onToggle: toggle(g1Dsv4Collapsed, 'g1Dsv4Collapsed', dsv4Collapsed),
                    children: [
                      jsx(Dsv4View, {
                        records: recordsOf(data),
                        lens: dsv4Lens,
                        onLens: (l) => {
                          g1Dsv4Lens.set(l)
                          storage.set('g1Dsv4Lens', l)
                        }
                      })
                    ]
                  })
                : null,
              rv.up && (busy || Object.keys(rv.usage?.roles ?? {}).length > 0)
                ? jsx(Section, {
                    title: 'Roles',
                    collapsed: rolesCollapsed,
                    onToggle: toggle(g1RolesCollapsed, 'g1RolesCollapsed', rolesCollapsed),
                    children: [
                      // Fleet KPI strip = group-by selector + active toggle.
                      jsx(FleetView, {
                        kpis: fleetKpis(rv.status?.roles, usageRoles1h),
                        group: fleetGroup,
                        activeOnly: fleetActive,
                        onGroup: selectFleetGroup,
                        onToggleActive: toggleFleetActive,
                        busy
                      }),
                      rv.status && Object.keys(rv.status.roles ?? {}).length > 0
                        ? jsxs('div', {
                            className: 'flex flex-col',
                            children: [
                              // Live roster — only roles whose resolved model
                              // is confirmed loaded right now.
                              Object.keys(liveRoles).length > 0
                                ? (fleetGroup === 'models'
                                    // Grouped by resolved model (busiest
                                    // first). The active-only and live
                                    // filters are already applied to the
                                    // roster, so each bucket holds only
                                    // matching roles.
                                    ? jsx('div', {
                                        className: 'flex flex-col',
                                        children: fleetGroupByModel(liveRoles, usageRoles, usageRoles1h)
                                          .map((g, i) =>
                                            jsx(ModelGroupRow, {
                                              group: g,
                                              show: !rolesCollapsed,
                                              index: i,
                                              key: g.model ?? '__none__'
                                            }))
                                      })
                                    : jsx('div', {
                                        className: 'flex flex-col',
                                        // Stacked roster: busiest-first (by
                                        // 24h traffic), idle ones
                                        // alphabetical after.
                                        children: Object.entries(liveRoles)
                                          .sort((a, b) =>
                                            ((usageRoles[b[0]]?.requests ?? 0) - (usageRoles[a[0]]?.requests ?? 0)) ||
                                            a[0].localeCompare(b[0]))
                                          .map(([name, spec], i) =>
                                            jsx(RoleRow, {
                                              name,
                                              spec,
                                              stats: usageRoles[name],
                                              active: (usageRoles1h[name]?.requests ?? 0) > 0,
                                              totalTokens: fleetTokens,
                                              show: !rolesCollapsed,
                                              index: i,
                                              key: name,
                                              pulse: activeNow
                                            }))
                                      }))
                                : jsx('div', {
                                    className: 'text-xs text-(--ui-text-quaternary)',
                                    children: 'no roles live right now'
                                  }),
                              // Standby roles — resolved only by fallthrough;
                              // nothing in their chain is loaded right now.
                              standbyRoleNames.length > 0
                                ? jsxs('div', {
                                    className: 'mt-1 flex flex-col',
                                    children: [
                                      jsx('div', {
                                        className: 'text-[0.6875rem] font-medium text-(--ui-text-quaternary)',
                                        children: `standby · ${standbyRoleNames.length}`
                                      }),
                                      jsx('div', {
                                        className: 'flex flex-col opacity-60',
                                        children: standbyRoleNames.map((name, i) =>
                                          jsx(RoleRow, {
                                            name,
                                            spec: standbyRoles[name],
                                            stats: usageRoles[name],
                                            active: false,
                                            totalTokens: fleetTokens,
                                            show: !rolesCollapsed,
                                            index: i,
                                            key: name,
                                            pulse: false
                                          }))
                                      })
                                    ]
                                  })
                                : null,
                              // Loaded models no role claims — on the fleet
                              // but not part of any template.
                              unassignedModels.length > 0
                                ? jsxs('div', {
                                    className: 'mt-1 flex flex-col',
                                    children: [
                                      jsx('div', {
                                        className: 'text-[0.6875rem] font-medium text-(--ui-text-quaternary)',
                                        children: `loaded · no role · ${unassignedModels.length}`
                                      }),
                                      jsx('div', {
                                        className: 'flex flex-col',
                                        children: unassignedModels.map(m =>
                                          jsxs('div', {
                                            className: 'flex items-center gap-2 border-b border-(--ui-stroke-secondary) py-1 last:border-0',
                                            children: [
                                              jsx(StatusDot, {
                                                color: DOT_LIVE,
                                                className: 'h-1.5 w-1.5 shrink-0 rounded-full'
                                              }),
                                              jsx(Tip, {
                                                label: m,
                                                children: jsx('span', {
                                                  className: 'block truncate font-mono text-[0.6875rem] text-(--ui-text-tertiary)',
                                                  children: m
                                                })
                                              })
                                            ]
                                          }, m))
                                      })
                                    ]
                                  })
                                : null
                            ]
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
                    : jsxs('div', {
                        children: [
                          jsx(Reveal, {
                            show: moaActive,
                            children: jsxs('div', {
                              className: 'flex flex-col gap-1.5',
                              children: [
                                jsxs('div', {
                                  className: 'flex gap-1.5',
                                  children: [
                                    jsx(Kpi, { value: String(moa?.runs ?? 0), label: 'MoA runs' }),
                                    jsx(Kpi, {
                                      value: `${moa?.voices_live ?? 0}/${moa?.voices_total ?? (moa?.voices ?? []).length}`,
                                      label: 'voices live'
                                    }),
                                    jsx(Kpi, {
                                      value: moa?.p95_fanout_s != null ? `${moa.p95_fanout_s.toFixed(0)}s` : '—',
                                      label: 'p95 fan-out'
                                    })
                                  ]
                                }),
                                jsx(MoaFanIn, {
                                  voices: moa?.voices ?? [],
                                  aggregator: moa?.aggregator ?? null
                                }),
                                jsx('div', {
                                  className: 'text-[0.6875rem] text-(--ui-text-quaternary)',
                                  children: 'Voices fan out in parallel; a failed voice degrades the run to fewer voices instead of failing it.'
                                })
                              ]
                            })
                          }),
                          jsx(Reveal, {
                            show: !moaActive,
                            children: jsxs('div', {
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
                          })
                        ]
                      })
                ]
              }),
              rv.up
                ? jsx(Section, {
                    title: jsxs('span', {
                      className: 'flex items-center gap-1',
                      children: [
                        jsx('span', { children: 'Notes' }),
                        noteList.length > 0
                          ? jsx('span', {
                              className: 'rounded border border-(--ui-stroke-secondary) px-1 text-[0.6875rem] text-(--ui-text-quaternary)',
                              children: String(noteList.length)
                            })
                          : null
                      ]
                    }),
                    collapsed: notesCollapsed,
                    onToggle: toggle(g1NotesCollapsed, 'g1NotesCollapsed', notesCollapsed),
                    children: [
                      noteList.length > 0
                        ? jsx('div', {
                            className: 'flex flex-col',
                            // notes.json is newest-first; show the newest few.
                            // Track prevDate so NoteCard can float a day-separator
                            // when the run started on a different day than the one
                            // above it (Variant C date grouping).
                            children: noteList.slice(0, 5).map((n, i) =>
                              jsx(NoteCard, {
                                note: n,
                                prevDate: i > 0 ? parseNote(noteList[i - 1]).date : undefined,
                                show: !notesCollapsed,
                                index: i,
                                key: i
                              }))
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
          // Footer: connection meta + actions. The gateway line lived
          // mid-scroll inside the Metrics section, where it read as data —
          // it's status, so it sits with the buttons. Labels are short
          // enough that nothing wraps at 260px (the gateway name here also
          // replaces the old "open full dashboard (name)" parenthetical).
          jsxs('div', {
            className: 'mt-auto flex flex-col gap-1',
            children: [
              urlEditOpen
                ? jsxs('div', {
                    className: 'flex items-center gap-2',
                    children: [
                      jsx('input', {
                        'aria-label': 'dashboard URL override',
                        className: 'min-w-0 flex-1 rounded border border-(--ui-stroke-secondary) bg-transparent px-2 py-1 text-xs text-(--ui-text-secondary) outline-none focus:border-(--ui-accent)',
                        onChange: e => setUrlDraft(e.target.value),
                        onKeyDown: e => { if (e.key === 'Enter') saveUrlOverride() },
                        placeholder: 'empty = auto (backend-resolved)',
                        type: 'text',
                        value: urlDraft
                      }),
                      jsx('button', {
                        className: 'shrink-0 whitespace-nowrap text-xs text-(--ui-accent) hover:underline',
                        onClick: saveUrlOverride,
                        type: 'button',
                        children: 'save'
                      }),
                      jsx('button', {
                        className: 'shrink-0 whitespace-nowrap text-xs text-(--ui-text-quaternary) hover:underline',
                        onClick: () => setUrlEditOpen(false),
                        type: 'button',
                        children: 'cancel'
                      })
                    ]
                  })
                : null,
              jsx('div', {
                className: 'truncate text-[0.6875rem] text-(--ui-text-quaternary)',
                children: `gateway: ${gateway} · model: ${model || '—'} · ${live ? 'live' : 'polling'}`
              }),
              jsxs('div', {
                className: 'flex items-center gap-3',
                children: [
                  // "reload" only when router interop is up; disabled with
                  // the gate hint when the backend reports writes gated off.
                  rv.up
                    ? routerView.data?.write_enabled === true
                      ? jsx('button', {
                          className: 'shrink-0 whitespace-nowrap text-xs text-(--ui-accent) hover:underline',
                          type: 'button',
                          onClick: () => void reloadRouterConfig(),
                          children: 'reload config'
                        })
                      : jsx(Tip, {
                          label: 'set MODEL_ROUTER_ALLOW_WRITE=1 on the backend to enable',
                          children: jsx('button', {
                            className: 'cursor-default whitespace-nowrap text-xs text-(--ui-text-quaternary)',
                            type: 'button',
                            disabled: true,
                            children: 'reload config'
                          })
                        })
                    : null,
                  jsx('button', {
                    className: 'shrink-0 whitespace-nowrap text-xs text-(--ui-accent) hover:underline',
                    onClick: urlEditOpen ? () => setUrlEditOpen(false) : openUrlEdit,
                    title: 'dashboard URL override (e.g. a Tailscale address)',
                    type: 'button',
                    children: 'url'
                  }),
                  jsx('button', {
                    className: 'shrink-0 whitespace-nowrap text-xs text-(--ui-accent) hover:underline',
                    type: 'button',
                    onClick: () => window.open(dashboardUrl(), '_blank'),
                    children: 'dashboard ↗'
                  })
                ]
              })
            ]
          })
        ]
      })
    }

    // Single pane toggle shared by the pane's ✕ close button and the
    // statusbar chip. The registry's `when` gate only re-resolves on registry
    // mutation — re-registering our own pane id after the storage flip (put()
    // replaces by id + notifies the area) is the deterministic poke that
    // makes the shell adopt/drop the pane immediately. Unhiding also leaves
    // Settings — the pane only exists in the main workspace view.
    const togglePane = () => {
      const next = !storage.get('paneHidden', false)
      storage.set('paneHidden', next)
      if (!next) host.navigate('/')
      registerMetricsPane()
    }

    const registerMetricsPane = () => ctx.register({
      id: 'pane',
      area: 'panes',
      title: 'metrics',
      data: { placement: 'right', width: '260px' },
      when: () => !storage.get('paneHidden', false),
      render: () => jsx(MetricsPane, {})
    })
    registerMetricsPane()

    ctx.register({
      id: 'chip',
      area: 'statusBar.right',
      order: 131,
      render: () => jsx(MetricsChip, {})
    })
  }
}
