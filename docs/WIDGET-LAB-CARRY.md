# Widget Lab → Hermes metrics carry-over

Mock-data demos of the Widget Lab frames that fit this plugin. Not wired to live `/api` yet.

**Open:** `/static/demo-widget-lab.html` (also linked from the overview rail).

## Carry

| Widget Lab | Hermes mapping | Surface today | Data already in pipeline |
|---|---|---|---|
| Eval nightly-regression | Health-rule findings as pass bars + firing cases + selectable model compare (Qwen3.8 router vs main, GLM 5.3 vs lite, or custom). **Live on the plugin Findings tab** (`plugin/dashboard/dist/index.js`): Summary / Firing / Compare over `/findings` + `summary.recent_1h`. | Plugin **Findings** tab | `/findings`, R1–R13 |
| Traces empty | Empty ingest vs live 1h feed (Empty / Live toggle) | Plugin empty card ↔ Overview; desktop idle ↔ busy | no `api` records, or `/recent` + `WS /events` |
| Fan Out | MoA proposers + stuck `delegate_task`; hover/click rays for host, duration, status. All / Proposers / Stuck + Replay | Desktop **MoA**, Live ops waterfall | `/moa/summary`, `subagent_stop` |
| Model Router sankey | DSv4 lanes: flash / local / nvidia / pro | Plugin **Routing**, desktop Roles + DSv4 | `/router-view`, `/recent` |
| Runs stacked bars | Request volume vs errors, 24h / 7d / 30d | Plugin sparkline, Overview tiles | `/recent` `kind=api\|error` |
| Alert rules + heatmap | Findings mute list + duration heatmap | Plugin Findings; heatmap is new on Overview | findings + `duration_s` |
| Timeout Ceiling | `duration_s` histogram; ceiling is a what-if | Full dashboard only | `duration_s` (no config write) |
| Context gauge + H2H | Input tokens vs loaded ctx; flash vs pro | Memory & KV; DSv4 pane | `input_tokens`, pool caps |
| Tool call graph | Hermes tools + subagents | **Candidate** — not on plugin yet | guardrail tool names; no full tool spans |
| LLM cost + errors | Session `cost_usd` + error-rate step | Overview (plugin tab has no cost chart) | `cost_usd`, `api_request_error` |

Hover/click on every carry-over chart uses the same tip shape as MoA (`{title, meta}`): findings spark, ingest buckets, router lanes, request bars, rule sparks, duration heatmap, ceiling bins, context parts, flash/pro dots, tool nodes, cost stacks, error steps. Helpers live in `static/widget-lab-hermes.js`.

**Live so far:** Eval → plugin Findings tab. Remaining widgets are still mock-only.

## Skip

Deployments (prompt/eval versions), media control pills, views-by-language, playback + speaker. This plugin is LLM-ops telemetry, not a dubbing or prompt-eval product.

## Tests

```bash
node --test tests/widget-lab-hermes.test.js
node --check static/widget-lab-hermes.js static/demo-widget-lab.js
```
