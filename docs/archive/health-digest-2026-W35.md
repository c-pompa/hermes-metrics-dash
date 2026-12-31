# Health Digest — 2026-W35

Generated: 2026-08-30 18:00 local · window: last 7 days (2026-08-23 → 2026-08-30)

Total findings: 931 across 14 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R10 | idle residency | 285 | 7 | info |
| R9 | residency churn | 248 | 5 | warn |
| OK |  | 182 | 7 | ok |
| R7 | host memory headroom | 50 | 4 | warn |
| R4 | token waste / retry loop | 39 | 7 | warn |
| R1 | compression summarizer not resident | 35 | 3 | crit |
| R2 | session over threshold, no compaction | 31 | 4 | crit |
| R12 |  | 24 | 2 | warn |
| R5 | pool pressure peak | 13 | 1 | warn |
| R6 | parallel x p95 exceeds pool | 10 | 1 | warn |
| R3 | pool overflow forecast | 5 | 4 | warn |
| R8 | error burst (15 min) | 5 | 3 | warn |
| R11 | agent loop (beta) | 2 | 2 | warn |
| R13 |  | 2 | 1 | warn |

## Act on these

### R10 — idle residency (285 fires, 7 days, worst: info)
> supergemma4-26b loaded (14.23 GB) but served no requests in range
→ unload if idle persists

**Recommendation:** Unload the idle model — it is holding RAM while serving no requests.

### R9 — residency churn (248 fires, 5 days, worst: warn)
> q35-genesis-hermes-v5 flapped in/out of the pool 2× on Christians-MBP
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### OK —  (182 fires, 7 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R7 — host memory headroom (50 fires, 4 days, worst: warn)
> mbp memory at 94% (60.2/64 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

### R4 — token waste / retry loop (39 fires, 7 days, worst: warn)
> session 20260829_202659_91ae94… burned Σin 399k for Σout 2.2k (181:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R1 — compression summarizer not resident (35 fires, 3 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R2 — session over threshold, no compaction (31 fires, 4 days, worst: crit)
> session 20260830_175528_7ad75e… at 46k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R12 —  (24 fires, 2 days, worst: warn)
> guardrail halted session 20260830_032232_8e285a… 1× (last at 03:27)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R5 — pool pressure peak (13 fires, 1 day, worst: warn)
> q35-genesis-hermes-v5 pool peaked at 97% (100k/103k)
→ watch concurrent sessions on this model

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R6 — parallel x p95 exceeds pool (10 fires, 1 day, worst: warn)
> q35-genesis-hermes-v5: parallel 2 × p95 session 53k = 107k > pool 103k
→ lower parallel or raise loaded ctx

**Recommendation:** Fix the capacity math: parallel x p95 session exceeds the pool — lower parallel or raise the loaded ctx for that model.

### R3 — pool overflow forecast (5 fires, 4 days, worst: warn)
> session 20260830_031851_a0472f… growing 5.8k tok/min — reaches 103k pool in ~9 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

### R8 — error burst (15 min) (5 fires, 3 days, worst: warn)
> 6 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

## Aware, no action needed

- **R11 — agent loop (beta)** (2 fires, 2 days, worst: warn): possible agent loop: 20260830_032232_8e285a… — 8 consecutive tool_calls, uniform +242/step
- **R13 — ** (2 fires, 1 day, worst: warn): session 20260825_023832_ff6eae… returned 2 empty responses (0 chars, finish=stop; burned 2 reasoning tokens)

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session  — no name recorded

- **Status:** ACTIVE (last call 0 min ago) · 106 errors
- **Shape:** 4306 calls over 160.8h (01:11→17:59) · 48% tool_calls · z-ai/glm-5.3-flash · context peak 154k
- **Tokens:** Σin 78.0M · Σout 1.9M (41:1) · avg 18k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-13951…57k tok)
- **Concerns:**
  1. 106 errors recorded (latest: AuthenticationError: Error code: 401 - {'status': 401, 'message': 'Your API key is invalid, blocked or out of funds. Ple)
- **Recommendation:** Still running — watch pool pressure and verify compression keeps up.


### Session 20260826_215405_7b12d2 — Analyze and replicate Inspora design page

- **Status:** finished 15.1 h ago (last call 02:53, finish=tool_calls) · 14 errors
- **Shape:** 176 calls over 74.6h (00:19→02:53) · 93% tool_calls · dsv4/auto · context peak 154k
- **Tokens:** Σin 7.2M · Σout 120k (60:1) · avg 41k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (334…121k tok)
- **Concerns:**
  1. 14 errors recorded (latest: APIError: An error occurred during streaming)
  2. Σin:Σout 60:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 41k in/call ≈ its working context)
  3. long autonomous run: 176 calls, 93% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260826_210227_5f8276 — Review and learn archify repo

- **Status:** finished 63.0 h ago (last call 02:57, finish=tool_calls) · 12 errors
- **Shape:** 171 calls over 26.5h (00:25→02:57) · 97% tool_calls · dsv4/auto · context peak 100k
- **Tokens:** Σin 6.5M · Σout 94k (69:1) · avg 38k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (529…1.8k tok)
- **Concerns:**
  1. 12 errors recorded (latest: APIError: An error occurred during streaming)
  2. Σin:Σout 69:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 38k in/call ≈ its working context)
  3. long autonomous run: 171 calls, 97% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


