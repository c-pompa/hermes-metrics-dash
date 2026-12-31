# Health Digest — 2026-W32

Generated: 2026-08-09 18:00 local · window: last 7 days (2026-08-02 → 2026-08-09)

Total findings: 567 across 12 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R9 | residency churn | 237 | 4 | warn |
| OK |  | 171 | 8 | ok |
| R12 |  | 83 | 5 | warn |
| R4 | token waste / retry loop | 29 | 5 | warn |
| R5 | pool pressure peak | 12 | 1 | warn |
| R13 |  | 10 | 5 | crit |
| R2 | session over threshold, no compaction | 10 | 4 | crit |
| R3 | pool overflow forecast | 8 | 4 | warn |
| R11 | agent loop (beta) | 4 | 3 | warn |
| R1 | compression summarizer not resident | 1 | 1 | crit |
| R10 | idle residency | 1 | 1 | info |
| R7 | host memory headroom | 1 | 1 | warn |

## Act on these

### R9 — residency churn (237 fires, 4 days, worst: warn)
> q35-claude-4.6-opus-reasoning-distilled flapped in/out of the pool 3× on mbp
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### OK —  (171 fires, 8 days, worst: ok)
> all health checks passing — compression, pool pressure, capacity math, memory, errors, residency

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R12 —  (83 fires, 5 days, worst: warn)
> guardrail halted session cron_80355014ef73_202608… 1× (last at 13:07)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R4 — token waste / retry loop (29 fires, 5 days, worst: warn)
> session cron_80355014ef73_202608… burned Σin 288k for Σout 703 (410:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R5 — pool pressure peak (12 fires, 1 day, worst: warn)
> supergemma4-26b pool peaked at 91% (58k/64k)
→ watch concurrent sessions on this model

**Recommendation:** Pool peaked at/over capacity — lower `parallel` for that model or raise its loaded ctx so concurrent sessions stop colliding.

### R13 —  (10 fires, 5 days, worst: crit)
> session cron_80355014ef73_202608… returned 2 empty responses (0 chars, finish=stop; burned 1 reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R2 — session over threshold, no compaction (10 fires, 4 days, worst: crit)
> session cron_338c029f4c48_202608… at 48k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R3 — pool overflow forecast (8 fires, 4 days, worst: warn)
> session 20260807_124552_bfac22… growing 1.4k tok/min — reaches 64k pool in ~22 min
→ expect compression or errors soon

**Recommendation:** A session is on track to overflow its pool — compact it proactively or shed parallel load before requests start failing.

### R11 — agent loop (beta) (4 fires, 3 days, worst: warn)
> possible agent loop: cron_80355014ef73_202608… — 8 consecutive tool_calls, uniform +248/step
→ inspect the session — it is likely repeating the same probe

**Recommendation:** Inspect the flagged session — it is likely an agent loop repeating the same probe; kill it and fix the prompt/tool wiring.

### R1 — compression summarizer not resident (1 fire, 1 day, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

## Aware, no action needed

- **R10 — idle residency** (1 fire, 1 day, worst: info): supergemma4-26b loaded (14.23 GB) but served no requests in range
- **R7 — host memory headroom** (1 fire, 1 day, worst: warn): mini memory at 92% (29.6/32 GB)

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session 20260802_145508_8324f7 — no name recorded

- **Status:** finished 136.3 h ago (last call 01:42, finish=stop) · 0 errors
- **Shape:** 231 calls over 11.1h (14:34→01:42) · 85% tool_calls · hermes/main · context peak 52k
- **Tokens:** Σin 10.7M · Σout 119k (90:1) · avg 46k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-1392…975 tok), ended on stop
- **Concerns:**
  1. Σin:Σout 90:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 46k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260807_125630_bea503 — no name recorded

- **Status:** finished 51.3 h ago (last call 14:39, finish=stop) · 0 errors
- **Shape:** 88 calls over 1.7h (12:58→14:39) · 86% tool_calls · hermes/main · context peak 100k
- **Tokens:** Σin 6.0M · Σout 57k (105:1) · avg 68k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (836…2.7k tok), ended on stop
- **Concerns:**
  1. Σin:Σout 105:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 68k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260804_004238_6ca78262 — no name recorded

- **Status:** finished 70.3 h ago (last call 19:43, finish=stop) · 0 errors
- **Shape:** 36 calls over 67.0h (00:43→19:43) · 67% tool_calls · hermes/main · context peak 83k
- **Tokens:** Σin 1.8M · Σout 13k (138:1) · avg 51k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-1529…23k tok), ended on stop
- **Concerns:**
  1. Σin:Σout 138:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 51k in/call ≈ its working context)
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


