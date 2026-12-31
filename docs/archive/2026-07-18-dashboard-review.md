# Hermes Metrics Dash — Full Review

**Date:** 2026-07-18
**Scope:** entire repo — backend (`app.py`, `forwarder.py`, `env_mode.py`, `benchmark.py`, `metrics-emit.py`, `env_mode_remote_apply.py`, plists), frontend (`static/index.html`, `benchmark.js`, `benchmark.css`), docs (`superpowers/`, `docs/`).

## 1. What this app is

A personal ops console for the federated local-LLM homelab — three jobs in one stdlib-only Python service on the Mac mini (`:8899`):

1. **Live request observability.** Hermes hooks (`metrics-emit.py`) append one JSON line per LLM request/error/subagent-stop → per-machine `forwarder.py` tails `requests.jsonl` + `moa-refs.jsonl`, enriches from `state.db` → POSTs to `app.py` → SQLite (`~/.hermes/metrics/metrics.db`) + SSE fan-out → single-page vanilla-JS dashboard. Per-request tok/s, duration and tokens grouped per conversation per model, with subagent nesting and MoA proposer/aggregator breakout (`moa_ref` / `moa_agg`).
2. **Infra benchmarking.** `#/benchmark` page comparing hosts/models by *resource yield* (`t/s ÷ (resource_GB × parallel)`), with named experiment marks.
3. **Control plane.** Env-mode toggle patches Hermes `config.yaml` on Mini + MBP (`optimized-moa` / `single-model` / `restore-current`) and restarts the Mini gateway, guarded by diff preview + type-to-confirm.

Design intent: deliberate minimalism — stdlib `http.server` (no Flask), hand-rolled SVG charts, no build step, launchd, trusted-LAN no-auth (accepted tradeoff). The data model, SSE architecture, and frontend accessibility (keyboard-navigable charts, focus preservation, `aria-sort`) are above average. Issues below.

## 2. Critical: security hole beyond the accepted LAN risk

- **Drive-by CSRF from any website.** `app.py:449` sends `Access-Control-Allow-Origin: *` on every response and `do_POST` parses bodies as JSON regardless of Content-Type (`app.py:515-516`, `530-531`, `548-549`). Any web page in any browser can send a preflight-free "simple request" to `POST /api/env-mode` with `{"mode":"single-model","confirm":"single-model"}` (the confirm string is public, in the README), rewriting configs on both machines and restarting the gateway — or flood `POST /ingest` / `POST /api/benchmark/mark`. No LAN access needed, just a browser on the LAN.
  **Fix:** require `Content-Type: application/json` on all POSTs (forces a preflight; no auth added).
- Secondary: no `Content-Length` validation — a negative value pins a handler thread (`rfile.read(-1)` blocks), a huge one reads unbounded memory (`app.py:515`, `530`, `548`). SSE has no subscriber cap (one thread per client, `app.py:595-616`) — trivial thread-exhaustion DoS on LAN.
- Clean bill otherwise: SQL all parameterized (f-strings only over hardcoded column whitelists), mode id whitelisted (`env_mode.py:332-333`), SSH payload `shlex.quote`d (`env_mode.py:420`), `/static/` traversal blocked (`app.py:573-582`), YAML `safe_load` everywhere.

## 3. Env-mode write path (newest, riskiest code)

- **No apply lock.** `POST /api/env-mode` → `env_mode.apply_mode` (`env_mode.py:318-383`) does read-modify-write of `config.yaml` + baseline seeding with no lock; `ThreadingHTTPServer` allows concurrent applies (double-click stacks: scp 30s + ssh 60s + launchctl 30s run synchronously in the handler). Interleaving can produce a config matching no mode.
- **Non-atomic config writes** — `write_text` on the live config, local (`env_mode.py:86-90`) and remote (`scripts/env_mode_remote_apply.py:78`). Crash mid-write = truncated `config.yaml`. Use tmp-file + `os.replace`.
- **No MBP backup** — `backup_config` runs only for Mini (`env_mode.py:346`); `scripts/env_mode_remote_apply.py:78` overwrites MBP's config with no backup.
- **Diverged apply logic** — Mini restore has a fallback (`env_mode.py:227-228` sets `test_preset["max_tokens"]` when baseline lacks it) that `scripts/env_mode_remote_apply.py:72-74` lacks, so `restore-current` can produce a different MBP config than the preview showed. The mode-apply logic is maintained in two places.
- Minor: backup dir stamp has 1-second resolution with `exist_ok=True` (`env_mode.py:310-314`) — same-second applies overwrite the first backup; baseline JSON passed on remote command line (visible in MBP process list, `env_mode.py:420-422`); staging script at predictable `/tmp/hermes-env-mode-remote-apply.py` (`env_mode.py:400`).

## 4. Data integrity / operations

- **No ingest dedup.** `records` has no UNIQUE constraint, `Store.insert` is a plain INSERT (`app.py:300-311`); forwarder is at-least-once (offsets committed only after successful ship, `forwarder.py:519-526`). Lost response after successful insert → duplicate rows.
- **Unbounded growth ×3:** (a) SQLite has no retention (README-documented; needs nightly `DELETE FROM records WHERE ts < ?` + same for `benchmark_samples`); (b) `forwarder.py:503-526` `pending` grows forever during a dashboard outage (host_stats/benchmark appended every tick, never trimmed); (c) `/ingest` has no body-size limit.
- `/ingest` maps every exception to HTTP 400 with the raw exception string (`app.py:570-571`) — forwarder can't distinguish bad payload from server disk-full and retries server failures forever.
- Forwarder leaks a `state.db` connection per lookup (`forwarder.py:372` — `with sqlite3.connect(...)` is a transaction context, not a close); `_rolling_model_stats` re-reads/parses up to 2 MB of `requests.jsonl` every 30 s (`forwarder.py:141-144`) despite having byte offsets.
- `app.py:313-320` holds the single DB lock for whole dashboard queries — a 20k-row fetch blocks all `/ingest` writes (scaling ceiling, acceptable for now).
- Access log fully silenced (`app.py:441-442`) — no audit trail for the state-changing endpoints.
- `benchmark.py:45` — `compute_yield` `int(parallel)` unguarded (latent ValueError; in-repo callers sanitize).
- Data gap: `app.py:233-244` handles LM Studio `stats` (ttft/native tps/spec-decode) but `metrics-emit.py:30-39` never copies `stats` from the hook payload — those columns only populate via MoA records.

## 5. Repo hygiene (root cause of several bugs above)

- **Not a git repo.** Drift has already happened: env-mode spec exists in two *divergent* copies (`superpowers/specs/2026-07-13-hermes-env-mode-toggle-design.md:37` says single-model → MBP `10.88.5.87:1234`; the newer root copy, README:126, and `env_mode.py:59/203` say host-local `127.0.0.1:1234`).
- **Dead duplicates at root** (verified byte-identical, unreferenced): `index.html`, `benchmark.css`, `benchmark.js` (real copies in `static/`), `env_mode_remote_apply.py` (real one in `scripts/`, referenced by `env_mode.py:61`), launchd plists (real ones in `launchd/`).
- **Diverged duplicate:** root `pomps-forwarder.ps1` is stale vs `static/pomps-forwarder/pomps-forwarder.ps1` (which ships in the zip); its usage comment points at a nonexistent `scripts\pomps-forwarder.ps1`.
- MBP forwarder plist (`ai.hermes.metricsfwd.mac.plist:8-9`) points at a *different checkout* (`/Users/cpompa-mac/git-repos/internal-repos/hermes-metrics-dash/forwarder.py`) — two live copies of this codebase.
- Plists lack `ThrottleInterval` (crash-loop restarts at full speed); hard-coded user/checkout/interpreter paths (README-documented).
- Docs: infra-benchmark plan checkboxes all unchecked though the feature shipped; env-mode plan's goal line stale ("MBP 35B acting agent"); plan misfiled in `docs/superpowers/specs/`; benchmark "manual purge later" still undesigned.
- `pomps-forwarder.ps1:63-65` `-Stop` kills any `python.exe` with `forwarder.py` in its command line — too broad.

## 6. Frontend — engineering

Architecture: hash-routed SPA (`#/` + `#/benchmark`), 100% hand-rolled SVG charts (5 builders), embedded `<style>` with CSS custom properties + `prefers-color-scheme` dark mode, SSE + `fetch api/recent` with generation guards, records capped at `MAXRECS = 20000`, renders throttled to 400 ms.

- **Full-page re-render every 400 ms under load:** `renderAll()` (`index.html:2110-2121`) rebuilds both charts, 300 feed rows of innerHTML (`1921-1961`), errors, variance, waterfall, pool, 40 conversation cards; `sortedFeedRows` sorts up to 20k records per render (`1909-1914`). Scroll/hover state destroyed each pass (focus is rescued, scroll isn't).
- `window.resize` re-renders all charts with no debounce/rAF (`2255-2259`) — layout thrash; also renders hidden overview SVGs while on the benchmark page.
- `renderHostLine` runs filter/sort/downsample twice per host per chart (`1553-1566`).
- `renderConvos` re-binds per-element listeners after every rebuild (`1872-1886`) instead of delegation (the feed does it right, `2140-2142`).
- Attribute-injection-shaped XSS gaps: numeric fields interpolated unescaped into HTML attributes (`data-tip-*` at `index.html:1496`, `1505`, `1512`, `1792`, `1947`) — safe only while those fields are really numbers; `slotMap` from localStorage trusted without validation (`624`).
- Duplication: 5 chart builders repeat the same scaffold with drifting padding constants (46/48/40px) (`1256-1732`); `esc`/`$` duplicated in `index.html:665,700` and `benchmark.js:17-22`; tooltip pattern repeated 10×.
- Dead code: `activateOnKeyboard` (`index.html:708-713`), unused `cats` (`benchmark.js:78-80`), `$envPairs` (`pomps-forwarder.ps1:45-48`).
- Loose-equality bug: `best.ctx_k != live.ctx_k` (`benchmark.js:145`) string-vs-number → false "Current ≠ best" diffs.
- Inconsistent API paths: relative `api/recent` (`index.html:1034`) vs absolute `/api/benchmark/...` (`benchmark.js:61`) — breaks under a sub-path mount.
- Misleading metric: conversation header shows `Math.max(...cost_usd)` (`index.html:1861`) formatted like a conversation total — it's the single most expensive call.
- Magic model names `"test"`/`"default"` in variance dimming (`index.html:1790`).
- Inline `style="display:none"` on `#custrange` (`306`) fought by `.show { display: inline-flex !important }` (`71-72`) — the `!important` exists only to beat the inline style.
- Benchmark page has no live updates (manual Refresh only) despite SSE existing.
- Ad-hoc z-index (2/5/20/30/40).

## 7. Frontend — visual / UX

Genuine strengths: variable-driven light/dark themes, disciplined dense ops-console layout, `tabular-nums`, sticky blurred control bar, responsive breakpoints (1050/980/900/640px), `prefers-reduced-motion` support, strong keyboard accessibility on the overview page.

- **Contrast fails WCAG AA:** `--ink-3: #898781` ≈ 3.3:1 in both themes, used for all small labels, table headers, axis text. → ~`#6f6d67` (light) / ~`#a3a19a` (dark). Highest-value one-line visual fix.
- `.bm-status.diff` hard-codes light-theme yellow `#9a6b00/#f0d98a/#fff8e6` (`benchmark.css:92`) — glaring bright box in dark mode; should derive from a `--warn` variable like `.match` does.
- Typography sprawl: ~11 distinct sizes (10–24px); `font-weight: 650` rounds inconsistently on non-variable system fonts → consolidate to `--fs-*` scale + weight 600.
- No manual dark/light toggle despite fully variable-driven theming (~20 lines to add).
- `prompt()`/`alert()` for experiment marking (`benchmark.js:288-295`) clashes with the polished env-mode `<dialog>`.
- Benchmark page a11y below the overview's own bar: `role="tablist"` on `#bmCats` (`index.html:504`) without `role="tab"`/`aria-selected` children (`benchmark.js:87-89`); sortable `<th>`s not focusable/keyboard-operable (`benchmark.js:268-279`) — the overview feed correctly uses `<button>` inside `<th>` (`index.html:375`); `.th-tip` tooltips hover-only (`benchmark.css:123`).
- Very dense on small screens (`td` padding 4px 8px, 12.5px table font) — acceptable for ops use.
- ~1,900-line inline script in `index.html` — extractable to plain script files with no build step.

## 8. Prioritized recommendations

### P0 — security / correctness
1. Require `Content-Type: application/json` on all POSTs (kills the internet-reachable CSRF vector; no auth added).
2. Validate `Content-Length` (reject negative / over-limit) on all POSTs.
3. Serialize `apply_mode` with a module-level lock; write `config.yaml` atomically (tmp + `os.replace`) locally and remotely; back up MBP before overwrite; unify the diverged remote/local apply logic.

### P1 — data integrity / ops
4. Ingest dedup: UNIQUE key (`host, api_request_id, event` or forwarder batch UUID) + `INSERT OR IGNORE`.
5. Retention: nightly prune thread for `records` and `benchmark_samples` (configurable days).
6. Bound forwarder `pending` during outages (drop oldest host_stats/benchmark past N); close `state.db` connections properly (`contextlib.closing`); reuse offsets instead of re-reading 2 MB every 30 s in `_rolling_model_stats`.
7. `/ingest`: 400 for client errors, 500 for server errors.
8. Copy LM Studio `stats` in `metrics-emit.py` so ttft/native-tps/spec-decode populate outside MoA.
9. Add `ThrottleInterval` to plists; narrow `pomps-forwarder.ps1 -Stop` matching.

### P2 — repo hygiene
10. `git init` + initial commit; going forward, one canonical copy of each file.
11. Delete root duplicates (`index.html`, `benchmark.css/js`, `env_mode_remote_apply.py`, `pomps-forwarder.ps1`, duplicate plists).
12. Update/remove stale spec copies; check off shipped plan items; move the misfiled plan out of `docs/superpowers/specs/`.

### P3 — frontend visuals
13. Contrast: `--ink-3` → `#6f6d67` (light) / `#a3a19a` (dark).
14. Theme `.bm-status.diff` via a `--warn` variable.
15. Typography scale variables; `font-weight` 650 → 600.
16. Manual dark/light toggle (`data-theme` override + seg button).
17. Replace `prompt()`/`alert()` with a `<dialog>` matching env-mode modal.
18. Fix conversation cost (sum or relabel "peak call cost").
19. Benchmark a11y parity: buttons in sortable `<th>`s, proper tab roles, focusable tooltips.

### P4 — frontend performance
20. Append-only live feed in default sort (prepend + trim; full rebuild only on sort/filter change).
21. Debounce `resize` (rAF); skip overview chart renders while `#page-overview` is hidden.
22. `renderHostLine`: compute downsampled series once per host.

### P5 — frontend maintainability
23. Shared chart scaffold helper (kills ~150 duplicated lines + padding drift).
24. Extract the ~1,900-line inline script into plain modules; share `esc`/`$`/formatters with `benchmark.js`.
25. Escape/coerce `data-tip-*` numeric interpolations; validate `slotMap` from localStorage; unify API base paths; delete dead code; move inline styles to classes; consolidate z-index; delegate `renderConvos` listeners; drop magic `"test"`/`"default"` names; consider SSE-driven updates for the benchmark page.
