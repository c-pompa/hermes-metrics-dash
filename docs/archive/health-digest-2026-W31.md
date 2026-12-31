# Health Digest — 2026-W31

Generated: 2026-08-02 18:00 local · window: last 7 days (2026-07-26 → 2026-08-02)

Total findings: 404 across 12 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| OK |  | 145 | 5 | ok |
| R10 | idle residency | 73 | 3 | info |
| R9 | residency churn | 56 | 4 | warn |
| R12 |  | 32 | 2 | warn |
| R4 | token waste / retry loop | 26 | 5 | warn |
| R5 | pool pressure peak | 26 | 4 | crit |
| R2 | session over threshold, no compaction | 18 | 4 | crit |
| R3 | pool overflow forecast | 17 | 5 | warn |
| R13 |  | 5 | 2 | crit |
| R1 | compression summarizer not resident | 4 | 1 | crit |
| R7 | host memory headroom | 1 | 1 | warn |
| R8 | error burst (15 min) | 1 | 1 | warn |

## Act on these

### OK —  (145 fires, 5 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R10 — idle residency (73 fires, 3 days, worst: info)
> q35-genesis-hermes-v5 loaded (18.23 GB) but served no requests in range
→ unload if idle persists

**Recommendation:** Unload the idle model — it is holding RAM while serving no requests.

### R9 — residency churn (56 fires, 4 days, worst: warn)
> q35-claude-4.6-opus-reasoning-distilled flapped in/out of the pool 2× on Christians-MBP
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R12 —  (32 fires, 2 days, worst: warn)
> guardrail halted session 20260801_025055_eb38d2… 1× (last at 20:18; blocked tool(s): read_file)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R4 — token waste / retry loop (26 fires, 5 days, worst: warn)
> session 20260801_025055_eb38d2… burned Σin 4743k for Σout 54k (88:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R5 — pool pressure peak (26 fires, 4 days, worst: crit)
> q35-genesis-hermes-v5 pool peaked at 93% (96k/103k)
→ watch concurrent sessions on this model

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R2 — session over threshold, no compaction (18 fires, 4 days, worst: crit)
> session 20260802_145508_8324f7… at 57k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R3 — pool overflow forecast (17 fires, 5 days, worst: warn)
> session 20260802_103532_a6ae39… growing 1.3k tok/min — reaches 64k pool in ~13 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

### R13 —  (5 fires, 2 days, worst: crit)
> session cron_80355014ef73_202608… returned 2 empty responses (0 chars, finish=stop; burned 2 reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R1 — compression summarizer not resident (4 fires, 1 day, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

## Aware, no action needed

- **R7 — host memory headroom** (1 fire, 1 day, worst: warn): mini memory at 93% (29.6/32 GB)
- **R8 — error burst (15 min)** (1 fire, 1 day, worst: warn): 4 errors in the last 15 min

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session 20260728_181333_4c8d8f — Resuming Session After Loop Guardrail Hit

- **Status:** finished 115.3 h ago (last call 22:43, finish=stop) · 0 errors
- **Shape:** 348 calls over 4.5h (18:14→22:43) · 95% tool_calls · q35-genesis-hermes-v5 · context peak 99k
- **Tokens:** Σin 17.9M · Σout 113k (159:1) · avg 52k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (19…848 tok), ended on stop
- **Pool impact:** peak 99k = 96% of q35-genesis-hermes-v5 ctx single-handedly
- **Concerns:**
  1. single-handedly consumed up to 96% of the q35-genesis-hermes-v5 pool (peak 99k/103k)
  2. Σin:Σout 159:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 52k in/call ≈ its working context)
  3. long autonomous run: 348 calls, 95% tool_calls
  4. session name suggests it was resumed after a guardrail hit, then ran 348 further calls
- **Recommendation:** Resumed-after-guardrail sessions that run 100+ further tool calls are the pattern to cap — consider a HITL checkpoint on resume in the profile config.


### Session 20260728_014430_d932c8 — Verifying System Connectivity And Dashboard Status

- **Status:** finished 120.1 h ago (last call 17:53, finish=tool_calls) · 4 errors
- **Shape:** 246 calls over 16.1h (01:45→17:53) · 95% tool_calls · supergemma4-26b · context peak 103k
- **Tokens:** Σin 14.1M · Σout 162k (87:1) · avg 57k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (46…1.1k tok)
- **Pool impact:** peak 103k = 161% of supergemma4-26b ctx single-handedly
- **Concerns:**
  1. 4 errors recorded (latest: api_request_error)
  2. single-handedly consumed up to 161% of the supergemma4-26b pool (peak 103k/64k)
  3. Σin:Σout 87:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 57k in/call ≈ its working context)
  4. long autonomous run: 246 calls, 95% tool_calls
- **Recommendation:** Capacity risk while it ran — lower `parallel` or raise loaded ctx on supergemma4-26b, or cap sessions of this size.


### Session 20260801_025055_eb38d2 — no name recorded

- **Status:** finished 21.6 h ago (last call 20:22, finish=stop) · 2 errors
- **Shape:** 213 calls over 17.5h (02:51→20:22) · 92% tool_calls · hermes/main · context peak 102k
- **Tokens:** Σin 10.8M · Σout 109k (99:1) · avg 51k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-95…312 tok), ended on stop
- **Concerns:**
  1. 2 errors recorded (latest: api_request_error)
  2. Σin:Σout 99:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 51k in/call ≈ its working context)
  3. long autonomous run: 213 calls, 92% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


