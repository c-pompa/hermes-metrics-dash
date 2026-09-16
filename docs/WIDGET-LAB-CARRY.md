# Widget Lab → Hermes metrics carry-over

Mock-data demos of the Widget Lab frames that fit this plugin. The usable set is carried over live on the Hermes plugin dashboard; the original mocks stay as-is.

**Open:** `/static/demo-usable.html` (plugin + :8899 usable set) · `/static/demo-widget-lab.html` (original mocks).

## Carry

| Widget Lab | Hermes mapping | Surface today | Data already in pipeline |
|---|---|---|---|
| Eval nightly-regression | Health-rule findings as pass bars + firing cases + selectable model compare (Qwen3.8 router vs main, GLM 5.3 vs lite, or custom). **Live on the plugin Findings tab** (`plugin/dashboard/dist/index.js`): Summary / Firing / Compare over `/findings` + `summary.recent_1h`. | Plugin **Findings** tab | `/findings`, R1–R13 |
| Traces empty | Empty ingest vs live 1h feed (Empty / Live toggle). **Live on the plugin Overview tab**: KPIs + 5-min spark + recent feed when `/recent` has api records; waiting copy + hooks snippet when it doesn't. | Plugin **Overview** | `/summary.recent_1h` |
| Fan Out | MoA proposers + stuck `delegate_task`. Desktop MoA retired — **Later** on :8899 Live ops. | Full dash **Live ops** | `/moa/summary`, `subagent_stop` |
| Model Router sankey | **Live on the plugin Routing tab** (`trafficLanes`/`trafficLaneTip` in `plugin/dashboard/dist/index.js`): lane bar buckets `recent_1h` api records by model family — local / glm / qwen / nvidia — never DSv4 flash/pro. Roles table stays. | Plugin **Routing**, :8899 roles | `/router-view`, `summary.recent_1h` |
| Runs stacked bars | Request volume vs errors. **Lab (live `/api`):** `/static/demo-runs.html#/range=6h` (runs-v1). Overview not patched yet. | Plugin sparkline, Overview tiles | `/recent` `kind=api\|error` |
| Alert rules + heatmap | Findings mute list + duration heatmap | Plugin Findings; heatmap is new on Overview | findings + `duration_s` |
| Timeout Ceiling | `duration_s` histogram; ceiling is a what-if | Full dashboard only | `duration_s` (no config write) |
| Context gauge + H2H | **H2H live in plugin Findings Compare** (`h2hDots`): per-metric dots for the active pair on a shared 0..1 scale. Context gauge stays **skipped** — no pool caps in the pipeline. | Plugin **Findings** (Compare) | `summary.recent_1h` |
| Tool call graph | Hermes tools + subagents | **Candidate** — not on plugin yet | guardrail tool names; no full tool spans |
| LLM cost + errors | Session `cost_usd` + error-rate step | Overview (plugin tab has no cost chart) | `cost_usd`, `api_request_error` |

Hover/click on every carry-over chart uses the same tip shape as MoA (`{title, meta}`): findings spark, ingest buckets, router lanes, request bars, rule sparks, duration heatmap, ceiling bins, h2h dots, tool nodes, cost stacks, error steps. Helpers live in `static/widget-lab-hermes.js` (mock page) and `plugin/dashboard/dist/index.js` (live plugin).

**Live so far:** Eval → plugin Findings. Traces empty/active → plugin Overview. Router lanes → plugin Routing; H2H dots → plugin Compare.
**Ready (not wired):** request volume, rules heatmap, cost + errors on :8899.
**Later:** Fan Out on :8899 Live ops, duration ceiling, tool graph.
Desktop MoA / DSv4 / Roles are retired. Original mocks stay at `/static/demo-widget-lab.html`.

## Skip

Deployments (prompt/eval versions), media control pills, views-by-language, playback + speaker. This plugin is LLM-ops telemetry, not a dubbing or prompt-eval product.

## Tests

```bash
node --test tests/widget-lab-hermes.test.js
node --check static/widget-lab-hermes.js static/demo-widget-lab.js
```
