# Health Digest — 2026-W34

Generated: 2026-08-23 18:00 local · window: last 7 days (2026-08-16 → 2026-08-23)

Total findings: 1072 across 14 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| OK |  | 348 | 6 | ok |
| R9 | residency churn | 191 | 6 | warn |
| R10 | idle residency | 156 | 7 | info |
| R2 | session over threshold, no compaction | 97 | 7 | crit |
| R7 | host memory headroom | 70 | 7 | warn |
| R4 | token waste / retry loop | 62 | 6 | warn |
| R5 | pool pressure peak | 45 | 3 | crit |
| R12 |  | 36 | 2 | warn |
| R6 | parallel x p95 exceeds pool | 19 | 1 | warn |
| R1 | compression summarizer not resident | 17 | 3 | crit |
| R3 | pool overflow forecast | 14 | 4 | warn |
| R8 | error burst (15 min) | 11 | 5 | warn |
| R13 |  | 4 | 3 | crit |
| R11 | agent loop (beta) | 2 | 2 | warn |

## Act on these

### OK —  (348 fires, 6 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R9 — residency churn (191 fires, 6 days, worst: warn)
> text-embedding-nomic-embed-text-v1.5 flapped in/out of the pool 2× on Christians-Mini
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R10 — idle residency (156 fires, 7 days, worst: info)
> q35-genesis-hermes-v5 loaded (18.23 GB) but served no requests in range
→ unload if idle persists

**Recommendation:** Unload the idle model — it is holding RAM while serving no requests.

### R2 — session over threshold, no compaction (97 fires, 7 days, worst: crit)
> session 20260822_210722_325e1b… at 46k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R7 — host memory headroom (70 fires, 7 days, worst: warn)
> Pomps memory at 97% (15.3/16 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

### R4 — token waste / retry loop (62 fires, 6 days, worst: warn)
> session 20260822_205451_14e4a9… burned Σin 241k for Σout 2.6k (92:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R5 — pool pressure peak (45 fires, 3 days, worst: crit)
> q35-genesis-hermes-v5 pool overflowed: 143k/103k at 01:53
→ lower parallel, shrink sessions, or raise ctx

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R12 —  (36 fires, 2 days, worst: warn)
> guardrail halted session 20260818_231301_36b2b4… 1× (last at 23:35; blocked tool(s): setup_mcp)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R6 — parallel x p95 exceeds pool (19 fires, 1 day, worst: warn)
> q35-genesis-hermes-v5: parallel 2 × p95 session 93k = 187k > pool 103k
→ lower parallel or raise loaded ctx

**Recommendation:** Fix the capacity math: parallel x p95 session exceeds the pool — lower parallel or raise the loaded ctx for that model.

### R1 — compression summarizer not resident (17 fires, 3 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R3 — pool overflow forecast (14 fires, 4 days, worst: warn)
> session 20260820_011314_bfb9ea… growing 1.7k tok/min — reaches 103k pool in ~11 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

### R8 — error burst (15 min) (11 fires, 5 days, worst: warn)
> 3 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

### R13 —  (4 fires, 3 days, worst: crit)
> session cron_80355014ef73_202608… returned 3 empty responses (0 chars, finish=stop; burned 2 reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

## Aware, no action needed

- **R11 — agent loop (beta)** (2 fires, 2 days, worst: warn): possible agent loop: 20260819_005417_8b0c86… — 8 consecutive tool_calls, uniform +315/step

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session  — no name recorded

- **Status:** finished 19.6 h ago (last call 22:25, finish=stop) · 148 errors
- **Shape:** 3230 calls over 148.3h (18:07→22:25) · 48% tool_calls · dsv4/auto · context peak 161k
- **Tokens:** Σin 61.3M · Σout 1.9M (32:1) · avg 19k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-11907…12k tok), ended on stop
- **Concerns:**
  1. 148 errors recorded (latest: BadRequestError: Error code: 400 - {'error': {'message': 'Invalid model identifier "supergemma4-26b-uncensored-mlx-v2". )
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session cron_8402d2d6ed66_20260817_090008 — no name recorded

- **Status:** finished 152.1 h ago (last call 09:55, finish=stop) · 1 error
- **Shape:** 66 calls over 0.9h (09:00→09:55) · 97% tool_calls · q35-genesis-hermes-v5 · context peak 102k
- **Tokens:** Σin 3.4M · Σout 31k (109:1) · avg 52k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (0…0 tok), ended on stop
- **Pool impact:** peak 102k = 99% of q35-genesis-hermes-v5 ctx single-handedly
- **Concerns:**
  1. 1 error recorded (latest: api_request_error)
  2. single-handedly consumed up to 99% of the q35-genesis-hermes-v5 pool (peak 102k/103k)
  3. Σin:Σout 109:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 52k in/call ≈ its working context)
- **Recommendation:** Capacity risk while it ran — lower `parallel` or raise loaded ctx on q35-genesis-hermes-v5, or cap sessions of this size.


### Session 20260821_141754_25586f — no name recorded

- **Status:** finished 48.8 h ago (last call 17:09, finish=stop) · 4 errors
- **Shape:** 71 calls over 2.9h (14:18→17:09) · 93% tool_calls · dsv4/auto · context peak 151k
- **Tokens:** Σin 3.2M · Σout 35k (92:1) · avg 45k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-136489…140k tok), ended on stop
- **Concerns:**
  1. 4 errors recorded (latest: APIError: An error occurred during streaming)
  2. Σin:Σout 92:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 45k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


