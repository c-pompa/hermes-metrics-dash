#!/usr/bin/env python3
"""Hermes metrics forwarder — tails local metric sources and ships them to the
metrics dashboard.

Sources (all best-effort; a missing file is simply skipped):
  ~/.hermes/metrics/requests.jsonl   written by the metrics-emit.py shell hook
                                     (post_api_request / api_request_error /
                                     subagent_stop events)
  ~/.hermes/metrics/moa-refs.jsonl   compact proposer/aggregator metrics
                                     written every MoA turn by the Hermes fork,
                                     independent of moa.save_traces

Full ~/.hermes/moa-traces/*.jsonl files are audit-only and not tailed, avoiding
double-counting and keeping message content out of the metrics pipeline.

Each record is enriched with this machine's host label and, when available,
the session's title + parent_session_id from ~/.hermes/state.db (read-only).
Byte offsets are persisted so restarts neither drop nor duplicate records.

Stdlib only. Run via launchd; see launchd/ plists.
"""
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERMES_HOME = Path(os.environ.get("HERMES_HOME", "~/.hermes")).expanduser()
REQUESTS_FILE = HERMES_HOME / "metrics" / "requests.jsonl"
MOA_REFS_FILE = HERMES_HOME / "metrics" / "moa-refs.jsonl"
STATE_FILE = HERMES_HOME / "metrics" / ".forwarder-state.json"
STATE_DB = HERMES_HOME / "state.db"

DASH_URL = os.environ.get("METRICS_DASH_URL", "http://10.88.1.208:8899").rstrip("/")
HOST_LABEL = os.environ.get("METRICS_HOST_LABEL", socket.gethostname().split(".")[0])
POLL_SECONDS = float(os.environ.get("METRICS_POLL_SECONDS", "2"))
BATCH_MAX = 500
HOST_STATS_SECONDS = float(os.environ.get("METRICS_HOST_STATS_SECONDS", "30"))
LMS_BIN = os.path.expanduser(os.environ.get("LMS_BIN", "~/.lmstudio/bin/lms"))


def sample_host_stats() -> dict:
    """CPU load + memory usage for this machine (macOS, stdlib only)."""
    rec = {"event": "host_stats", "ts": time.time()}
    try:
        rec["cpu_load"] = round(os.getloadavg()[0], 2)
    except OSError:
        pass
    try:
        total = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], timeout=5))
        vm = subprocess.check_output(["vm_stat"], timeout=5).decode()
        m = re.search(r"page size of (\d+)", vm)
        page = int(m.group(1)) if m else 16384
        pages = {}
        for line in vm.splitlines():
            mm = re.match(r"(Pages [a-z ]+?|Anonymous pages|File-backed pages):\s+(\d+)\.", line.strip())
            if mm:
                pages[mm.group(1)] = int(mm.group(2))
        used = (pages.get("Pages active", 0) + pages.get("Pages wired down", 0)
                + pages.get("Pages occupied by compressor", 0)) * page
        rec["mem_used_gb"] = round(used / 2**30, 2)
        rec["mem_total_gb"] = round(total / 2**30, 2)
    except Exception:
        pass
    return rec


class DeviceMap:
    """model id -> serving device, polled from `lms ps --json`.

    LM Link routes a model id to whichever peer hosts it, so the machine that
    *made* the request (our host label) is not the machine that *served* it.
    A null deviceIdentifier means the model runs on this machine's LM Studio.
    """

    def __init__(self):
        self._map = {}
        self._polled = 0.0

    def snapshot(self) -> dict:
        """Refresh (if stale) and return the model -> device map."""
        self.get("")
        return dict(self._map)

    def get(self, model: str):
        now = time.time()
        if now - self._polled > HOST_STATS_SECONDS:
            self._polled = now
            try:
                # id -> friendly name (`lms link status` knows every peer)
                names, local_name = {}, HOST_LABEL
                try:
                    link = json.loads(subprocess.check_output(
                        [LMS_BIN, "link", "status", "--json"], timeout=10))
                    for p in link.get("peers") or []:
                        if p.get("deviceIdentifier"):
                            names[p["deviceIdentifier"]] = p.get("deviceName") or p["deviceIdentifier"]
                    local_name = link.get("deviceName") or HOST_LABEL
                except Exception:
                    pass
                out = subprocess.check_output([LMS_BIN, "ps", "--json"], timeout=10)
                self._map = {}
                for e in json.loads(out):
                    if not e.get("identifier"):
                        continue
                    dev = e.get("deviceIdentifier")
                    self._map[e["identifier"]] = names.get(dev, dev) if dev else local_name
            except Exception:
                pass  # keep last good map
        return self._map.get(model)


def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except Exception:
        return {}


def save_state(state: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state))
    tmp.replace(STATE_FILE)


class SessionInfo:
    """Best-effort session title / parent / cost lookup from state.db (read-only)."""

    def __init__(self):
        self._cache = {}

    def lookup(self, session_id: str) -> dict:
        if not session_id:
            return {}
        cached = self._cache.get(session_id)
        info = dict(cached) if cached else {}
        try:
            uri = f"file:{STATE_DB}?mode=ro"
            with sqlite3.connect(uri, uri=True, timeout=1.5) as conn:
                if not cached:
                    row = conn.execute(
                        "SELECT title, parent_session_id FROM sessions WHERE id = ?",
                        (session_id,),
                    ).fetchone()
                    if row:
                        info = {"session_title": row[0], "parent_session_id": row[1]}
                        self._cache[session_id] = dict(info)
                # Cost is cumulative and changes every turn — always fresh.
                crow = conn.execute(
                    "SELECT estimated_cost_usd FROM sessions WHERE id = ?",
                    (session_id,),
                ).fetchone()
                if crow and crow[0] is not None:
                    info["session_cost_usd"] = crow[0]
        except Exception:
            pass
        return info


def read_new_lines(path: Path, state: dict) -> list:
    """Return new complete lines from *path* since the stored offset."""
    key = str(path)
    try:
        size = path.stat().st_size
    except OSError:
        return []
    offset = state.get(key, 0)
    if size < offset:  # rotated/truncated
        offset = 0
    if size == offset:
        return []
    with path.open("rb") as f:
        f.seek(offset)
        chunk = f.read(size - offset)
    # Only consume up to (and including) the last complete line; a trailing
    # partial line stays unconsumed for the next poll.
    nl = chunk.rfind(b"\n")
    if nl == -1:
        return []
    lines = []
    for rawline in chunk[:nl].split(b"\n"):
        if not rawline.strip():
            continue
        try:
            lines.append(json.loads(rawline.decode("utf-8")))
        except Exception:
            continue  # corrupt line; skip (offset still advances past it)
    state[key] = offset + nl + 1
    return lines


def flatten_moa_turn(rec: dict) -> list:
    """One moa-trace turn record -> per-reference + aggregator metric records.

    Deliberately drops input_messages / output text — metrics only.
    """
    out = []
    base = {"ts": rec.get("ts"), "session_id": rec.get("session_id"),
            "preset": rec.get("preset")}
    for ref in rec.get("references") or []:
        out.append({
            **base,
            "event": "moa_reference",
            "label": ref.get("label"),
            "model": ref.get("model"),
            "provider": ref.get("provider"),
            "duration_s": ref.get("duration_s"),
            "usage": ref.get("usage") or {},
            "stats": ref.get("stats"),
        })
    agg = rec.get("aggregator") or {}
    if agg.get("model"):
        out.append({
            **base,
            "event": "moa_aggregator",
            "label": agg.get("label"),
            "model": agg.get("model"),
            "provider": agg.get("provider"),
        })
    return out


def collect(state: dict, sessions: SessionInfo, devices: DeviceMap) -> list:
    records = []
    for rec in read_new_lines(REQUESTS_FILE, state):
        rec.update(sessions.lookup(rec.get("session_id") or ""))
        records.append(rec)
    # Metrics-lite MoA records: written by the fork on EVERY MoA turn,
    # independent of moa.save_traces (preset editors kept rewriting the moa:
    # config block and dropping that flag, which silently killed the old
    # trace-dir source). Full traces in moa-traces/ are audit-only now — the
    # forwarder no longer tails them, to avoid double-counting turns that
    # land in both files.
    for turn in read_new_lines(MOA_REFS_FILE, state):
        for rec in flatten_moa_turn(turn):
            rec.update(sessions.lookup(rec.get("session_id") or ""))
            records.append(rec)
    for rec in records:
        model = rec.get("model")
        if model and "device" not in rec:
            dev = devices.get(model)
            if dev:
                rec["device"] = dev
    return records


def ship(records: list) -> bool:
    payload = json.dumps({"host": HOST_LABEL, "records": records}).encode("utf-8")
    req = urllib.request.Request(
        DASH_URL + "/ingest", data=payload,
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return 200 <= resp.status < 300
    except Exception as exc:
        print(f"ship failed ({len(records)} records): {exc}", file=sys.stderr, flush=True)
        return False


def main() -> None:
    sessions = SessionInfo()
    devices = DeviceMap()
    pending: list = []
    pending_state: dict = None
    committed = load_state()
    last_host_stats = 0.0
    print(f"forwarder up host={HOST_LABEL} -> {DASH_URL}", flush=True)
    while True:
        if not pending:
            trial_state = dict(committed)
            pending = collect(trial_state, sessions, devices)
            pending_state = trial_state
        if time.time() - last_host_stats >= HOST_STATS_SECONDS:
            last_host_stats = time.time()
            pending.append(sample_host_stats())
            # Live pool snapshot: which models are loaded, and where. Lets the
            # dashboard distinguish "loaded right now" from historical records.
            for model, dev in devices.snapshot().items():
                pending.append({"event": "pool_status", "ts": time.time(),
                                "model": model, "device": dev})
        if pending:
            batch = pending[:BATCH_MAX]
            if ship(batch):
                pending = pending[BATCH_MAX:]
                if not pending:
                    committed = pending_state
                    save_state(committed)
            # on failure: retry same batch next tick, offsets uncommitted
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
