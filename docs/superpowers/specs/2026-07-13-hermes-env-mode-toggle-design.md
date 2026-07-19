# Hermes Environment Mode Toggle — Design Spec

**Date:** 2026-07-13  
**Status:** Approved for implementation planning  
**Repo:** `hermes-metrics-dash`

## Problem

Long MoA automation sessions bloat context and hit compression failures. Operators need a one-click way to switch the live Hermes environment between:

1. Optimized MoA (long-run MoA with tighter compression knobs)
2. Single-model (MBP 35B acting agent)
3. Restore current (today’s baseline MoA setup)

Today the metrics dashboard is read-only observability. Hermes config changes are manual SSH edits.

## Goals

- Three buttons in the metrics dashboard UI apply named environment modes.
- Modes sync Mini + MBP `~/.hermes/config.yaml` patches.
- Restart Mini gateway only; MBP TUI picks up on next launch.
- Confirm → show diff → require typing the mode id before apply.
- LAN open (no auth), matching current dashboard exposure.

## Non-goals

- Honcho / LM Studio model reload automation
- Killing or migrating active TUI sessions
- Per-session MoA toggles inside Hermes itself
- Auth / SSO for the dashboard

## Modes

| Mode id | Label | Effect |
|---------|-------|--------|
| `optimized-moa` | Optimized MoA | Keep MoA preset `test`; set `compression.threshold=0.4`, `compression.protect_last_n=10`, `moa.max_tokens=1024` (and preset `test.max_tokens=1024` if present). Set `agent.max_turns=30`. Preserve `model.context_length` (currently 64000). |
| `single-model` | Single-model | Switch acting agent to `provider: lmstudio`, `default: qwen3.6-35b-a3b-claude-4.6-opus-reasoning-distilled`, `base_url: http://127.0.0.1:1234/v1` (host-local LM Studio on the agent machine — Mini primary). Raise `agent.max_turns=90` for long tool runs. Keep MoA preset definitions intact for restore. Keep `model.context_length >= 64000`. |
| `restore-current` | Restore current | Restore the frozen baseline snapshot captured on first use (or seeded at install): MoA `test`, `compression.threshold=0.5`, `protect_last_n=20`, `moa.max_tokens=2048`, `agent.max_turns=30`, `model.provider=moa`, `model.default=test`, `model.base_url=moa://local`, `model.context_length=64000`. |

Baseline snapshot path (Mini): `~/.hermes/metrics/env-modes/baseline-config.snippet.json`  
Active mode marker: `~/.hermes/metrics/env-modes/active-mode.json`

## Architecture

```text
Browser (Mini dash :8899)
  → GET  /api/env-mode
  → POST /api/env-mode { mode, confirm }
       → env_mode.py (profiles + YAML patch + diff)
       → write Mini ~/.hermes/config.yaml
       → SSH sync same patch to MBP ~/.hermes/config.yaml
       → launchctl kickstart Mini ai.hermes.gateway
       → return { ok, mode, diff, hosts }
```

Approach: **Dash API + mode profiles on Mini** (chosen over external script or Hermes-presets-only).

## UI

- Place three buttons in sticky `#operations-controls` in `static/index.html`.
- Show active mode badge (from `GET /api/env-mode`).
- Apply flow:
  1. Click mode button
  2. Modal shows human-readable diff (before → after)
  3. User types exact mode id
  4. Apply enabled only when typed text matches
  5. On success, refresh badge; on failure, show error string

## API

### `GET /api/env-mode`

Returns:

```json
{
  "active_mode": "restore-current",
  "modes": [
    {"id": "optimized-moa", "label": "Optimized MoA"},
    {"id": "single-model", "label": "Single-model"},
    {"id": "restore-current", "label": "Restore current"}
  ],
  "baseline_present": true
}
```

### `POST /api/env-mode`

Body:

```json
{ "mode": "optimized-moa", "confirm": "optimized-moa" }
```

Rules:

- `confirm` must equal `mode` or return 400.
- Unknown mode → 400.
- On first successful apply path that needs baseline, capture baseline from current Mini config if missing.
- Apply Mini first; if Mini write fails, abort (no MBP sync, no restart).
- If MBP sync fails after Mini write, return 500 with partial status and do **not** claim full success; still attempt Mini gateway restart so Mini matches written config.
- Restart command: `launchctl kickstart -k gui/$(id -u)/ai.hermes.gateway` on Mini.

Optional query for dry-run preview used by the modal:

### `GET /api/env-mode/preview?mode=optimized-moa`

Returns proposed diff without writing.

## Config mutation details

- Parse/write YAML with a safe subset patcher (prefer round-trip library if available in env; otherwise targeted key updates with backup file).
- Before every apply: copy Mini config to `~/.hermes/backups/<stamp>-env-mode-<mode>/config.yaml`.
- Never delete unrelated keys.
- `single-model` must not delete `moa:` block.
- Hermes requires `model.context_length >= 64000`; never set below 64000.

## Host sync

- Mini is the dashboard host (`10.88.1.208`).
- MBP target: `cpompa-mac@10.88.5.87` (or configured `ENV_MODE_MBP_SSH`), path `~/.hermes/config.yaml`.
- Sync method: SSH BatchMode + remote Python/YAML patch mirroring Mini changes, or SCP of a generated patched file.
- If SSH is unavailable, return explicit error.

## Security

- No auth (operator choice). Document LAN exposure risk in README.
- Confirm-type gate is UX safety only, not security.

## Testing

- Unit tests for mode profile diffs and confirm gate.
- HTTP smoke: GET env-mode; POST without confirm → 400; POST with confirm against temp config fixtures → expected keys.
- Do not require live Mini gateway restart in unit tests (mock subprocess).
- Optional manual checklist: apply optimized → verify Mini keys → restore → verify baseline.

## Rollout

1. Ship code to Mini metrics dash.
2. Restart `ai.hermes.metricsdash` on Mini.
3. Open dashboard, verify three buttons.
4. Dry-run/preview, then apply `optimized-moa` once in a maintenance window.

## Open constraints (accepted)

- Pomps worker may still be loaded near ~43.8k; Optimized MoA / large prompts can still stress that worker even when Hermes agent context is pinned at 64k.
- Concurrent long MoA sessions remain an operator concern; buttons do not auto-close sessions.
