# Infra Benchmark Implementation Plan

> **For agentic workers:** Implement task-by-task. Checkboxes track progress.

> **Status 2026-07-18:** Shipped. Full pytest suite green (38 passed, incl. `test_benchmark.py` / `test_core.py` / `test_http_smoke.py`).

**Goal:** Ship `#/benchmark` with lean `benchmark_samples`, forwarder capture, and best-by-usage UI.

**Architecture:** New `benchmark.py` helpers; `app.Store` gains a second table + APIs; forwarder emits `benchmark_sample`; `static/benchmark.js` + hash nav in `index.html`.

**Tech Stack:** Python 3 stdlib, sqlite, vanilla JS

---

### Task 1: Core yield + normalize helpers

**Files:** Create `benchmark.py`; Test: `tests/test_benchmark.py`

- [x] Failing tests for yield and sample normalize
- [x] Implement helpers
- [x] Pass tests

### Task 2: Store + HTTP API

**Files:** Modify `app.py`

- [x] `benchmark_samples` schema + insert/query/best/mark
- [x] Wire GET/POST routes; split ingest for benchmark events
- [x] HTTP smoke coverage

### Task 3: Forwarder sampling

**Files:** Modify `forwarder.py`

- [x] `sample_benchmark_records()` from `lms ps`, host stats, hermes knobs
- [x] Emit on host-stats interval

### Task 4: UI

**Files:** Create `static/benchmark.js`; Modify `static/index.html`

- [x] Hash nav Overview / Benchmark
- [x] Best-by-usage + filterable/sortable table (v8 + filter toggle)

### Task 5: Verify

- [x] `python3 -m pytest tests/test_benchmark.py tests/test_core.py tests/test_http_smoke.py -q`
- [x] Brief README note
