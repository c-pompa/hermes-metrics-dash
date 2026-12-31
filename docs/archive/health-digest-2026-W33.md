# Health Digest — 2026-W33

Generated: 2026-08-16 18:00 local · window: last 7 days (2026-08-09 → 2026-08-16)

Total findings: 1107 across 13 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R9 | residency churn | 697 | 6 | warn |
| OK |  | 89 | 7 | ok |
| R12 |  | 74 | 5 | warn |
| R7 | host memory headroom | 71 | 5 | warn |
| R4 | token waste / retry loop | 67 | 7 | warn |
| R2 | session over threshold, no compaction | 37 | 6 | crit |
| R5 | pool pressure peak | 24 | 2 | crit |
| R13 |  | 14 | 6 | crit |
| R8 | error burst (15 min) | 10 | 4 | warn |
| R3 | pool overflow forecast | 8 | 5 | warn |
| R1 | compression summarizer not resident | 6 | 3 | crit |
| R10 | idle residency | 5 | 3 | info |
| R11 | agent loop (beta) | 5 | 4 | warn |

## Act on these

### R9 — residency churn (697 fires, 6 days, worst: warn)
> qwen3.8-27b-hermes flapped in/out of the pool 3× on c04a7d1f50e7503fc9b7e0363daa0780
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### OK —  (89 fires, 7 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R12 —  (74 fires, 5 days, worst: warn)
> guardrail halted session cron_80355014ef73_202608… 1× (last at 16:28)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R7 — host memory headroom (71 fires, 5 days, worst: warn)
> Pomps memory at 91% (14.3/16 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

### R4 — token waste / retry loop (67 fires, 7 days, worst: warn)
> session cron_80355014ef73_202608… burned Σin 363k for Σout 907 (400:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R2 — session over threshold, no compaction (37 fires, 6 days, worst: crit)
> session cron_29f436c88068_202608… at 45k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R5 — pool pressure peak (24 fires, 2 days, worst: crit)
> q35-genesis-hermes-v5 pool peaked at 98% (101k/103k)
→ watch concurrent sessions on this model

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R13 —  (14 fires, 6 days, worst: crit)
> session cron_80355014ef73_202608… returned 3 empty responses (0 chars, finish=stop; burned 1.4k reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R8 — error burst (15 min) (10 fires, 4 days, worst: warn)
> 6 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

### R3 — pool overflow forecast (8 fires, 5 days, worst: warn)
> session cron_8402d2d6ed66_202608… growing 3.1k tok/min — reaches 103k pool in ~21 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

### R1 — compression summarizer not resident (6 fires, 3 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R10 — idle residency (5 fires, 3 days, worst: info)
> q35-genesis-hermes-v5 loaded (18.23 GB) but served no requests in range
→ unload if idle persists

**Recommendation:** Unload the idle model — it is holding RAM while serving no requests.

### R11 — agent loop (beta) (5 fires, 4 days, worst: warn)
> possible agent loop: cron_29f436c88068_202608… — 8 consecutive tool_calls, uniform +282/step
→ inspect the session — it is likely repeating the same probe

**Recommendation:** Inspect the flagged session — it is likely an agent loop repeating the same probe; kill it and fix the prompt/tool wiring.

## Aware, no action needed

None.

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session 20260811_011200_f5e206 — Learning the Model Context Protocol

- **Status:** finished 102.0 h ago (last call 12:03, finish=stop) · 17 errors
- **Shape:** 192 calls over 34.8h (01:14→12:03) · 90% tool_calls · hermes/main · context peak 78k
- **Tokens:** Σin 9.7M · Σout 129k (75:1) · avg 50k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-20093…1.1k tok), ended on stop
- **Concerns:**
  1. 17 errors recorded (latest: api_request_error)
  2. Σin:Σout 75:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 50k in/call ≈ its working context)
  3. long autonomous run: 192 calls, 90% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260813_012432_53ed7b — no name recorded

- **Status:** finished 78.5 h ago (last call 11:27, finish=stop) · 1 error
- **Shape:** 81 calls over 10.0h (01:26→11:27) · 86% tool_calls · hermes/main · context peak 157k
- **Tokens:** Σin 7.5M · Σout 44k (170:1) · avg 92k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-1140…885 tok), ended on stop
- **Concerns:**
  1. 1 error recorded (latest: InternalServerError: <!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Error</title>
</head>
<body>
)
  2. Σin:Σout 170:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 92k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260813_120701_1e8f69 — no name recorded

- **Status:** finished 48.5 h ago (last call 17:28, finish=stop) · 16 errors
- **Shape:** 99 calls over 29.3h (12:11→17:28) · 83% tool_calls · hermes/main · context peak 175k
- **Tokens:** Σin 5.9M · Σout 60k (98:1) · avg 60k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-1659…3.6k tok), ended on stop
- **Concerns:**
  1. 16 errors recorded (latest: APIConnectionError: Connection error.)
  2. Σin:Σout 98:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 60k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


