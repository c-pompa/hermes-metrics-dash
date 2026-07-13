# Infra Benchmark page — design

**Status:** approved (mock v8 + filter toggle)  
**Date:** 2026-07-13

## Goal

Compare LMS + Hermes setups over time by **resource yield**, with lean forever-retained table rows so operators (and others) can copy best configs per **usage** category.

## Decisions

| Topic | Choice |
|---|---|
| Architecture | Dedicated `benchmark_samples` table (not `records` kind dump) |
| Capture | Auto snapshots on interval / param change + optional named experiments |
| Score | Resource yield = `tps ÷ (resource_gb × parallel)`; `resource_gb` = VRAM if known else model file GB |
| Retention | Forever (manual purge later) |
| UI | Hash route `#/benchmark` on the existing dash |
| Layout | Best setups grouped by usage (deriver, dialectic, aggregator, MoA ref, embeddings) with best knobs + current live; filterable/sortable sample table |

## Data (lean columns)

`ts, host, usage, model, ctx_k, parallel, ttl, offload, hermes_knobs, tps, p50_s, vram_gb, model_gb, cpu_load, mem_used_gb, mem_total_gb, power_w, yield, experiment, named`

No full LMS/Hermes config blobs.

## Capture

Forwarder (each host) polls `lms ps --json` + host CPU/mem (+ power when available) + lean Hermes knobs from `config.yaml`, attaches rolling tps/p50 from recent local request traffic when available, and POSTs `event=benchmark_sample`.

Usage tagging: `~/.hermes/metrics/usage-map.json` override, else heuristics (embed / config roles / `loaded`).

Named experiments: `POST /api/benchmark/mark` sets active label per host (or all); applied on ingest when sample has no experiment. Local file `~/.hermes/metrics/active-experiment` also supported on the forwarder.

## API

- `GET /api/benchmark/samples?hours=&host=&usage=&limit=`
- `GET /api/benchmark/best?hours=` — best yield per usage × host + current snapshot
- `POST /api/benchmark/mark` — `{ "label": "...", "host": null|"Mini" }`
- Ingest continues via `POST /ingest`

## UI (from mock v8/v9)

- Nav: Overview | Benchmark
- Best setups by usage category chips
- Sample table: search/host/usage/experiment/min-yield filters (show/hide toggle), column sort, header + model + usage tooltips
