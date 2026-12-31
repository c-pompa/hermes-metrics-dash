# Health Digest — 2026-W38

Generated: 2026-09-20 18:00 local · window: last 7 days (2026-09-13 → 2026-09-20)

Total findings: 659 across 9 rules.

## Summary

| rule | label | fires | days fired | worst severity |
|------|-------|------:|-----------:|----------------|
| R1 | compression summarizer not resident | 342 | 8 | crit |
| R9 | residency churn | 130 | 5 | warn |
| R2 | session over threshold, no compaction | 64 | 7 | warn |
| R4 | token waste / retry loop | 61 | 7 | warn |
| R12 |  | 24 | 2 | warn |
| R8 | error burst (15 min) | 22 | 7 | warn |
| R13 |  | 8 | 2 | crit |
| R11 | agent loop (beta) | 6 | 2 | warn |
| R7 | host memory headroom | 2 | 2 | warn |

## Act on these

### R1 — compression summarizer not resident (342 fires, 8 days, worst: crit)
> compression summarizer supergemma4-26b is not loaded in the pool
→ load it (or repoint agents.compression) — compactions will fail as silent no-ops

**Recommendation:** Load the summarizer model in LM Studio (or repoint agents.compression) — while it is missing, compactions fail as silent no-ops.

### R9 — residency churn (130 fires, 5 days, worst: warn)
> gemma-4-26b-a4b-it flapped in/out of the pool 2× on Christians-Mini
→ check TTL eviction or LM Link stability

**Recommendation:** Check TTL eviction settings and LM Link stability — the model is flapping in/out of the pool.

### R2 — session over threshold, no compaction (64 fires, 7 days, worst: warn)
> session 20260920_034055_429f5a… at 50k tok (threshold 40k) with 0 compactions
→ verify compression is firing for this profile

**Recommendation:** Verify compression is actually firing for this profile — a session crossed the threshold and never compacted.

### R4 — token waste / retry loop (61 fires, 7 days, worst: warn)
> session 20260920_170827_901011… burned Σin 542k for Σout 2.1k (253:1)
→ check for a retry loop

**Recommendation:** Inspect and kill the looping session — the Sigma-in:Sigma-out ratio shows tokens burned on retries for almost no output.

### R12 —  (24 fires, 2 days, worst: warn)
> guardrail halted session 20260919_180442_2dbb65… 1× (last at 18:05)
→ the agent repeated an identical failing tool call until the guardrail ended the turn — inspect the session

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R8 — error burst (15 min) (22 fires, 7 days, worst: warn)
> 9 errors in the last 15 min
→ see error breakdown / events table

**Recommendation:** Investigate the error burst in the dashboard's error breakdown — repeated errors in 15 min usually means a model or host hiccup.

### R13 —  (8 fires, 2 days, worst: crit)
> session 20260916_131203_200b53… returned 2 empty responses (0 chars, finish=stop; burned 258 reasoning tokens)
→ the model is thinking without answering — check reasoning budget / sanitizer healing loop

**Recommendation:** Recurring finding — investigate the latest occurrence above.

### R11 — agent loop (beta) (6 fires, 2 days, worst: warn)
> possible agent loop: 20260920_170827_901011… — 8 consecutive tool_calls, uniform +110/step
→ inspect the session — it is likely repeating the same probe

**Recommendation:** Inspect the flagged session — it is likely an agent loop repeating the same probe; kill it and fix the prompt/tool wiring.

## Aware, no action needed

- **R7 — host memory headroom** (2 fires, 2 days, worst: warn): mini memory at 93% (29.6/32 GB)

## Session deep-dives

Standardized breakdowns for the week's biggest sessions (status / shape / tokens / loop verdict / concerns / recommendation).

### Session  — no name recorded

- **Status:** ACTIVE (last call 0 min ago) · 268 errors
- **Shape:** 17489 calls over 143.6h (18:25→17:59) · 80% tool_calls · deepseek/deepseek-v4-flash-0731 · context peak 543k
- **Tokens:** Σin 181.1M · Σout 11.0M (16:1) · avg 10k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-1825…2.2k tok)
- **Concerns:**
  1. 268 errors recorded (latest: ReadError: [Errno 54] Connection reset by peer)
- **Recommendation:** Still running — watch pool pressure and verify compression keeps up.


### Session 20260912_170402_94c7b0 — Add users and admin modes in 20260911_235533_8e0dee

- **Status:** finished 141.7 h ago (last call 20:17, finish=stop) · 2 errors
- **Shape:** 156 calls over 1.9h (18:25→20:17) · 94% tool_calls · deepseek/deepseek-v4.1-flash · context peak 543k
- **Tokens:** Σin 15.7M · Σout 125k (125:1) · avg 101k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-64873…77k tok), ended on stop
- **Concerns:**
  1. 2 errors recorded (latest: api_request_error)
  2. Σin:Σout 125:1 — but this inflates naturally on tool-heavy sessions (full context resent per call; avg 101k in/call ≈ its working context)
  3. long autonomous run: 156 calls, 94% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


### Session 20260917_231034_e1bd94 — Verify no project execution on pomps-pc

- **Status:** finished 41.5 h ago (last call 00:26, finish=stop) · 0 errors
- **Shape:** 960 calls over 25.2h (23:11→00:26) · 96% tool_calls · deepseek/deepseek-v4-flash-0731 · context peak 220k
- **Tokens:** Σin 6.1M · Σout 625k (10:1) · avg 6.3k in/call
- **Loop verdict:** no uniform-loop signature — trailing steps varied (-383…457 tok), ended on stop
- **Concerns:**
  1. long autonomous run: 960 calls, 96% tool_calls
- **Recommendation:** No action needed — guardrails behaved; file under 'aware' unless the output wasn't worth the tokens.


