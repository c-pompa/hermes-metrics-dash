# Infra Benchmark Implementation Plan

> **For agentic workers:** Implement task-by-task. Checkboxes track progress.

**Goal:** Ship `#/benchmark` with lean `benchmark_samples`, forwarder capture, and best-by-usage UI.

**Architecture:** New `benchmark.py` helpers; `app.Store` gains a second table + APIs; forwarder emits `benchmark_sample`; `static/benchmark.js` + hash nav in `index.html`.

**Tech Stack:** Python 3 stdlib, sqlite, vanilla JS

---

### Task 1: Core yield + normalize helpers

**Files:** Create `benchmark.py`; Test: `tests/test_benchmark.py`

- [ ] Failing tests for yield and sample normalize
- [ ] Implement helpers
- [ ] Pass tests

### Task 2: Store + HTTP API

**Files:** Modify `app.py`

- [ ] `benchmark_samples` schema + insert/query/best/mark
- [ ] Wire GET/POST routes; split ingest for benchmark events
- [ ] HTTP smoke coverage

### Task 3: Forwarder sampling

**Files:** Modify `forwarder.py`

- [ ] `sample_benchmark_records()` from `lms ps`, host stats, hermes knobs
- [ ] Emit on host-stats interval

### Task 4: UI

**Files:** Create `static/benchmark.js`; Modify `static/index.html`

- [ ] Hash nav Overview / Benchmark
- [ ] Best-by-usage + filterable/sortable table (v8 + filter toggle)

### Task 5: Verify

- [ ] `python3 -m pytest tests/test_benchmark.py tests/test_core.py tests/test_http_smoke.py -q`
- [ ] Brief README note
