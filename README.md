# hermes-metrics-dash

Live per-request LLM metrics for the Hermes homelab: tokens, duration, and
tokens/sec for every request, grouped per conversation per agent/model —
including subagents (delegate_task) and MoA proposer/aggregator calls.

**Dashboard:** http://10.88.1.208:8899 (mini, LAN)

## How data flows

```
hermes-agent (Mac TUI / mini gateway)
  ├─ post_api_request / api_request_error / subagent_stop shell hooks
  │    → ~/.hermes/hooks/metrics-emit.py → ~/.hermes/metrics/requests.jsonl
  └─ moa.save_traces → ~/.hermes/moa-traces/<session>.jsonl  (per-proposer
       usage + duration_s — duration via small fork patch, see below)
            │
   forwarder.py (launchd, per machine) — tails both sources, strips MoA
   message bodies, enriches with session title/parent from state.db,
   POSTs batches to the dashboard
            │
   app.py on mini :8899 — sqlite (~/.hermes/metrics/metrics.db) + SSE
            │
   static/index.html — live feed, per-conversation per-model grouping,
   tok/s / duration / output-token charts
```

No third-party Python dependencies anywhere — runs on the system python3.

## Hermes-side configuration (both machines)

- `~/.hermes/config.yaml`:
  - `hooks:` → `post_api_request` / `api_request_error` / `subagent_stop`
    all run `~/.hermes/hooks/metrics-emit.py`; `hooks_auto_accept: true`
  - `moa.save_traces: true`
  - `dashboard.show_token_analytics: true` (unlocks Hermes' own token/cost
    analytics pages — separate from this dashboard)
- Fork patch (in FORK_CHANGELOG.md of `cpompa/hermes-agent`): MoA
  per-reference `duration_s` in `agent/moa_loop.py` + `agent/moa_trace.py`.
  Everything else is config-only and survives upstream snapshots untouched.

## Deploy

Mini (dashboard + forwarder):

    rsync -a --delete app.py forwarder.py static/ launchd/ christianpompa@10.88.1.208:hermes-metrics-dash/
    ssh christianpompa@10.88.1.208 '
      cp ~/hermes-metrics-dash/launchd/ai.hermes.metricsdash.mini.plist ~/Library/LaunchAgents/ai.hermes.metricsdash.plist
      cp ~/hermes-metrics-dash/launchd/ai.hermes.metricsfwd.mini.plist ~/Library/LaunchAgents/ai.hermes.metricsfwd.plist
      launchctl bootstrap gui/501 ~/Library/LaunchAgents/ai.hermes.metricsdash.plist
      launchctl bootstrap gui/501 ~/Library/LaunchAgents/ai.hermes.metricsfwd.plist'

Mac (forwarder only):

    cp launchd/ai.hermes.metricsfwd.mac.plist ~/Library/LaunchAgents/ai.hermes.metricsfwd.plist
    launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/ai.hermes.metricsfwd.plist

Restart after code changes: `launchctl kickstart -k gui/501/ai.hermes.metricsdash`
(and `.metricsfwd` respectively).

## Record kinds

| kind | source | meaning |
|---|---|---|
| `api` | post_api_request hook | one LLM request (main agent or subagent session) |
| `moa_turn` | post_api_request hook (provider `moa`) | a full MoA facade turn; usage = aggregator's, duration = fan-out + aggregation |
| `moa_ref` | moa-traces | one MoA proposer call: its own model, tokens, duration_s, tok/s |
| `moa_agg` | moa-traces | which real model acted as aggregator that turn |
| `error` | api_request_error hook | failed request with duration + error text |
| `subagent_stop` | subagent_stop hook | child-session completion, links child → parent |
| `host_stats` | forwarder sampling (~30s) | per-machine CPU load + memory used/total |

Records are also stamped with `device` (which LM Link peer actually served the
model, via `lms ps/link status --json`), `cost_usd` (session's cumulative
estimated cost from state.db), and — when the provider populates them —
`ttft_s` / `tps_native` / `spec_accept_rate` from the response `stats` object
(LM Studio 0.4.x REST currently sends an empty `stats`; the fork passes it
through so these light up automatically on builds that fill it in).

Subagent grouping: records carry `parent_session_id` (enriched from
state.db), and the UI nests those sessions under their root conversation.
