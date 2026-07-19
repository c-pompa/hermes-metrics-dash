# Hermes Env-Mode Toggle Implementation Plan

> **For agentic workers:** Execute task-by-task. Steps use checkbox syntax.

**Goal:** Add three dashboard buttons that apply Optimized MoA, Single-model, or Restore-current Hermes config modes across Mini + MBP. (Revised 2026-07-13: single-model targets host-local LM Studio `127.0.0.1:1234`, Mini primary — see the spec in `docs/superpowers/specs/`.)

**Architecture:** New `env_mode.py` owns profiles/diffs/YAML patch/SSH sync/gateway restart. `app.py` exposes GET/POST `/api/env-mode` (+ preview). `static/index.html` adds buttons + confirm modal.

**Tech Stack:** stdlib HTTP server, PyYAML (already on Mini/MBP), launchctl, SSH BatchMode.

---

### Task 1: Core env_mode module + unit tests
- [x] `env_mode.py` profiles, diff, apply, backup, SSH sync, gateway restart
- [x] `scripts/env_mode_remote_apply.py` for MBP patch
- [x] `tests/test_env_mode.py`

### Task 2: Wire HTTP routes in app.py + smoke tests
- [x] GET `/api/env-mode`, GET `/api/env-mode/preview`, POST `/api/env-mode`
- [x] `tests/test_env_mode_http.py` (confirm gate + preview)

### Task 3: UI buttons + confirm/diff modal
- [x] `#operations-controls` env mode row + active badge
- [x] `<dialog>` with diff + type-to-confirm

### Task 4: README note + deploy checklist verify
- [x] README env-mode section + LAN risk + rsync includes
- [x] Deploy to Mini + `launchctl kickstart` metricsdash
- [x] Seed restore baseline on Mini (`baseline_present=true`)
- [x] Mini→MBP SSH for env-mode sync (homelab key + known_hosts)
- [ ] Manual: apply `single-model` once after current MoA run finishes
