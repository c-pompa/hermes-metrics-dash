# Health Digest — 2026-W39

Generated: 2026-09-27 18:00 local · window: last 7 days (2026-09-20 → 2026-09-27)

Total findings: 1425 across 9 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R9 | residency churn | 823 | 8 | warn |
| R1 | compression summarizer not resident | 336 | 8 | crit |
| R2 | session over threshold, no compaction | 135 | 8 | warn |
| R4 | token waste / retry loop | 89 | 7 | warn |
| R7 | host memory headroom | 14 | 6 | warn |
| R12 |  | 12 | 1 | warn |
| R13 |  | 10 | 2 | crit |
| R8 | error burst (15 min) | 5 | 4 | warn |
| R11 | agent loop (beta) | 1 | 1 | warn |

## Act on these

### R9 — residency churn (823 fires, 8 days, worst: warn)
> text-embedding-nomic-embed-text-v1.5:2 flapped in/out of the pool 2× on mini
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R1 — compression summarizer not resident (336 fires, 8 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R2 — session over threshold, no compaction (135 fires, 8 days, worst: warn)
> session 20260926_230938_9db59f… at 86k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R4 — token waste / retry loop (89 fires, 7 days, worst: warn)
> session cron_8402d2d6ed66_202609… burned Σin 1913k for Σout 32k (59:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R7 — host memory headroom (14 fires, 6 days, worst: warn)
> mini memory at 96% (30.6/32 GB)

**Recommendation:** Host memory is nearly full — unload a model to free RAM before further model loads start failing.

### R12 —  (12 fires, 1 day, worst: warn)
> guardrail halted session 20260921_121024_4460a6… 1× (last at 12:13)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R13 —  (10 fires, 2 days, worst: crit)
> session 20260924_232805_908f11… returned 5 empty responses (0 chars, finish=stop; burned 3.2k reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R8 — error burst (15 min) (5 fires, 4 days, worst: warn)
> 3 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

## Aware, no action needed

- **R11 — agent loop (beta)** (1 fire, 1 day, worst: warn): possible agent loop: cron_8402d2d6ed66_202609… — 8 consecutive tool_calls, uniform +335/step

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session 20260925_201806_ee11ea — Set up duplicate bot for code review

- **Status:** finished 22.8 h ago (last call 19:10, finish=tool_calls) · 15 errors
- **Shape:** 661 calls over 22.8h (20:24→19:10) · 99% tool_calls · qwen3.5-4b-hauhaucs-aggressive · context peak 48k
- **Tokens:** Σin 19.4M · Σout 204k (95:1) · avg 29k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-265…243 tok)
- **Concerns:**
  1. 15 errors recorded (latest: api_request_error)
  2. Σin:Σout 95:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 29k in/call ≈ its working context)
  3. long autonomous run: 661 calls, 99% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260924_212226_7da535 — runtime-page?

- **Status:** finished 39 min ago (last call 17:20, finish=stop) · 0 errors
- **Shape:** 1397 calls over 67.9h (21:23→17:20) · 97% tool_calls · deepseek/deepseek-v4.1-flash · context peak 325k
- **Tokens:** Σin 11.7M · Σout 1.4M (9:1) · avg 8.4k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-240296…242k tok), ended on stop
- **Concerns:**
  1. long autonomous run: 1397 calls, 97% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260923_003433_b5b33a — Fix hermes-coding issue

- **Status:** finished 94.3 h ago (last call 19:38, finish=tool_calls) · 1 error
- **Shape:** 832 calls over 19.1h (00:35→19:38) · 94% tool_calls · deepseek-flash · context peak 294k
- **Tokens:** Σin 7.6M · Σout 921k (8:1) · avg 9.2k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-55914…56k tok)
- **Concerns:**
  1. 1 error recorded (latest: api_request_error)
  2. long autonomous run: 832 calls, 94% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


