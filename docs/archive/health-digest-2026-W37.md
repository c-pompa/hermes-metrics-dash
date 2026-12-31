# Health Digest — 2026-W37

Generated: 2026-09-13 18:00 local · window: last 7 days (2026-09-06 → 2026-09-13)

Total findings: 517 across 7 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R1 | compression summarizer not resident | 337 | 8 | crit |
| R9 | residency churn | 110 | 6 | warn |
| R8 | error burst (15 min) | 21 | 7 | warn |
| R2 | session over threshold, no compaction | 17 | 6 | warn |
| R4 | token waste / retry loop | 14 | 5 | warn |
| R12 |  | 12 | 1 | warn |
| R7 | host memory headroom | 6 | 3 | warn |

## Act on these

### R1 — compression summarizer not resident (337 fires, 8 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R9 — residency churn (110 fires, 6 days, worst: warn)
> qwen3.8-27b-hermes flapped in/out of the pool 2× on Christians-MBP
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R8 — error burst (15 min) (21 fires, 7 days, worst: warn)
> 3 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

### R2 — session over threshold, no compaction (17 fires, 6 days, worst: warn)
> session 20260913_092450_e026bf… at 46k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R4 — token waste / retry loop (14 fires, 5 days, worst: warn)
> session 20260912_170402_94c7b0… burned Σin 3144k for Σout 38k (82:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R12 —  (12 fires, 1 day, worst: warn)
> guardrail halted session 20260908_021555_e985b6… 1× (last at 03:24)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R7 — host memory headroom (6 fires, 3 days, worst: warn)
> mbp memory at 91% (58.5/64 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

## Aware, no action needed

None.

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session  — no name recorded

- **Status:** ACTIVE (last call 11 min ago) · 196 errors
- **Shape:** 15511 calls over 162.9h (22:53→17:48) · 76% tool_calls · deepseek/deepseek-v4.1-flash · context peak 888k
- **Tokens:** Σin 261.5M · Σout 15.2M (17:1) · avg 17k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-392185…396k tok), ended on stop
- **Concerns:**
  1. 196 errors recorded (latest: api_request_error)
- **Recommendation:** Still running — watch pool pressure and verify compression keeps up.


### Session 20260911_235533_8e0dee — Review hermes session results and update plan #5

- **Status:** finished 17.8 h ago (last call 00:15, finish=stop) · 1 error
- **Shape:** 962 calls over 24.3h (23:56→00:15) · 93% tool_calls · deepseek/deepseek-v4.1-flash · context peak 888k
- **Tokens:** Σin 28.2M · Σout 1.0M (27:1) · avg 29k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-884386…885k tok), ended on stop
- **Concerns:**
  1. 1 error recorded (latest: api_request_error)
  2. long autonomous run: 962 calls, 93% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260912_170402_94c7b0 — Add users and admin modes in 20260911_235533_8e0dee

- **Status:** ACTIVE (last call 11 min ago) · 13 errors
- **Shape:** 1246 calls over 24.7h (17:06→17:48) · 96% tool_calls · deepseek/deepseek-v4.1-flash · context peak 397k
- **Tokens:** Σin 17.1M · Σout 1.3M (13:1) · avg 14k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-392185…396k tok), ended on stop
- **Concerns:**
  1. 13 errors recorded (latest: api_request_error)
  2. long autonomous run: 1246 calls, 96% tool_calls
- **Recommendation:** Still running — watch pool pressure and verify compression keeps up.


