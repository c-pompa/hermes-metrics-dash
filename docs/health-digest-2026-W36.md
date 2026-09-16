# Health Digest — 2026-W36

Generated: 2026-09-06 18:00 local · window: last 7 days (2026-08-30 → 2026-09-06)

Total findings: 1188 across 13 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R9 | residency churn | 640 | 8 | warn |
| R10 | idle residency | 244 | 7 | info |
| R1 | compression summarizer not resident | 90 | 4 | crit |
| OK |  | 66 | 6 | ok |
| R4 | token waste / retry loop | 41 | 7 | warn |
| R5 | pool pressure peak | 24 | 2 | warn |
| R2 | session over threshold, no compaction | 23 | 7 | crit |
| R8 | error burst (15 min) | 23 | 7 | warn |
| R7 | host memory headroom | 14 | 4 | warn |
| R12 |  | 12 | 1 | warn |
| R3 | pool overflow forecast | 7 | 4 | warn |
| R11 | agent loop (beta) | 2 | 2 | warn |
| R13 |  | 2 | 1 | warn |

## Act on these

### R9 — residency churn (640 fires, 8 days, worst: warn)
> qwen3-4b-instruct-2507 flapped in/out of the pool 2× on Christians-MBP
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R10 — idle residency (244 fires, 7 days, worst: info)
> supergemma4-26b loaded (14.23 GB) but served no requests in range
→ unload if idle persists

**Recommendation:** Unload the idle model — it is holding RAM while serving no requests.

### R1 — compression summarizer not resident (90 fires, 4 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### OK —  (66 fires, 6 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R4 — token waste / retry loop (41 fires, 7 days, worst: warn)
> session 20260906_161006_2126e2… burned Σin 381k for Σout 3.3k (117:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R5 — pool pressure peak (24 fires, 2 days, worst: warn)
> supergemma4-26b pool peaked at 100% (64k/64k)
→ watch concurrent sessions on this model

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R2 — session over threshold, no compaction (23 fires, 7 days, worst: crit)
> session 20260905_222219_43cb64… at 53k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R8 — error burst (15 min) (23 fires, 7 days, worst: warn)
> 3 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

### R7 — host memory headroom (14 fires, 4 days, worst: warn)
> mini memory at 92% (29.4/32 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

### R12 —  (12 fires, 1 day, worst: warn)
> guardrail halted session cron_29f436c88068_202609… 1× (last at 04:18; blocked tool(s): write_file)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R3 — pool overflow forecast (7 fires, 4 days, worst: warn)
> session 20260903_235015_005398… growing 3.7k tok/min — reaches 64k pool in ~4 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

## Aware, no action needed

- **R11 — agent loop (beta)** (2 fires, 2 days, worst: warn): possible agent loop: 20260904_182336_1ba34a… — 8 consecutive tool_calls, uniform +43/step
- **R13 — ** (2 fires, 1 day, worst: warn): session 20260903_002946_7146b6… returned 2 empty responses (0 chars, finish=stop; burned 0 reasoning tokens)

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session  — no name recorded

- **Status:** finished 44 min ago (last call 17:16, finish=stop) · 290 errors
- **Shape:** 6698 calls over 167.2h (18:02→17:16) · 76% tool_calls · z-ai/glm-5.3 · context peak 87k
- **Tokens:** Σin 54.7M · Σout 3.4M (16:1) · avg 8.2k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-39398…45k tok), ended on stop
- **Concerns:**
  1. 290 errors recorded (latest: APIError: An error occurred during streaming)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260826_210227_5f8276 — Review and learn archify repo

- **Status:** finished 95.7 h ago (last call 18:20, finish=stop) · 26 errors
- **Shape:** 205 calls over 49.1h (17:14→18:20) · 92% tool_calls · dsv4/auto · context peak 69k
- **Tokens:** Σin 7.3M · Σout 115k (63:1) · avg 35k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-65233…66k tok), ended on stop
- **Concerns:**
  1. 26 errors recorded (latest: APIError: An error occurred during streaming)
  2. Σin:Σout 63:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 35k in/call ≈ its working context)
  3. long autonomous run: 205 calls, 92% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260904_185637_40cdd0 — Locate invoice scanner app repo

- **Status:** finished 15.4 h ago (last call 02:33, finish=tool_calls) · 26 errors
- **Shape:** 959 calls over 31.6h (18:57→02:33) · 95% tool_calls · z-ai/glm-5.3 · context peak 58k
- **Tokens:** Σin 2.3M · Σout 466k (5:1) · avg 2.3k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-26566…26k tok)
- **Concerns:**
  1. 26 errors recorded (latest: api_request_error)
  2. long autonomous run: 959 calls, 95% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


