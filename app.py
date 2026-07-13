#!/usr/bin/env python3
"""Hermes metrics dashboard — stdlib-only live LLM request metrics server.

Receives per-request metric records from `forwarder.py` instances (one per
machine running Hermes), stores them in sqlite, and serves a single-page
live dashboard over HTTP + Server-Sent Events.

Endpoints:
  GET  /                     dashboard page (static/index.html)
  GET  /health               liveness probe
  POST /ingest               {"host": "...", "records": [...]}  (from forwarder)
  GET  /api/recent?hours=24&limit=3000   recent records, newest last
  GET  /events               SSE stream of records as they arrive

No third-party dependencies — runs on any python3 via launchd.
"""
import argparse
import json
import math
import os
import queue
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DB = os.path.expanduser("~/.hermes/metrics/metrics.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  host TEXT,
  event TEXT,
  kind TEXT,
  session_id TEXT,
  parent_session_id TEXT,
  session_title TEXT,
  turn_id TEXT,
  api_request_id TEXT,
  platform TEXT,
  model TEXT,
  provider TEXT,
  duration_s REAL,
  tps REAL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  reasoning_tokens INTEGER,
  finish_reason TEXT,
  error TEXT,
  preset TEXT,
  label TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_ts ON records(ts);
CREATE INDEX IF NOT EXISTS idx_records_session ON records(session_id);
"""

# Added after the initial schema shipped; applied idempotently at startup.
MIGRATION_COLUMNS = {
    "ttft_s": "REAL",
    "tps_native": "REAL",
    "spec_accept_rate": "REAL",
    "device": "TEXT",
    "cost_usd": "REAL",
    "cpu_load": "REAL",
    "mem_used_gb": "REAL",
    "mem_total_gb": "REAL",
}

COLUMNS = [
    "ts", "host", "event", "kind", "session_id", "parent_session_id",
    "session_title", "turn_id", "api_request_id", "platform", "model",
    "provider", "duration_s", "tps", "input_tokens", "output_tokens",
    "cache_read_tokens", "cache_write_tokens", "reasoning_tokens",
    "finish_reason", "error", "preset", "label",
] + list(MIGRATION_COLUMNS)

MAX_RECENT_LIMIT = 20000
DEFAULT_RECENT_LIMIT = 3000
DEFAULT_RECENT_HOURS = 24.0


def parse_recent_query(query: str, now: float = None) -> tuple:
    """Return validated (since, until, limit) values for /api/recent."""
    qs = parse_qs(query, keep_blank_values=True)
    current_time = time.time() if now is None else now

    raw_limit = qs.get("limit", [str(DEFAULT_RECENT_LIMIT)])[0]
    try:
        limit = int(raw_limit)
    except (TypeError, ValueError):
        raise ValueError("limit must be a positive integer") from None
    if limit <= 0:
        raise ValueError("limit must be a positive integer")
    limit = min(limit, MAX_RECENT_LIMIT)

    def finite_float(name: str, value: str) -> float:
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            raise ValueError(f"{name} must be a finite number") from None
        if not math.isfinite(parsed):
            raise ValueError(f"{name} must be a finite number")
        return parsed

    if "to" in qs and "from" not in qs:
        raise ValueError("to requires from")

    if "from" in qs:
        since = finite_float("from", qs["from"][0])
        until = finite_float("to", qs.get("to", [str(current_time)])[0])
        if until <= since:
            raise ValueError("to must be greater than from")
    else:
        hours = finite_float(
            "hours", qs.get("hours", [str(DEFAULT_RECENT_HOURS)])[0]
        )
        if hours <= 0:
            raise ValueError("hours must be greater than zero")
        until = current_time
        since = until - hours * 3600
        if not math.isfinite(since):
            raise ValueError("hours is too large")

    return since, until, limit


def normalize(rec: dict, host: str) -> dict:
    """Flatten a raw forwarder record into the records-table row shape."""
    event = rec.get("event") or ""
    usage = rec.get("usage") or {}
    if not isinstance(usage, dict):
        usage = {}
    provider = rec.get("provider")

    if event == "post_api_request":
        kind = "moa_turn" if provider == "moa" else "api"
    elif event == "api_request_error":
        kind = "error"
    elif event == "moa_reference":
        kind = "moa_ref"
    elif event == "moa_aggregator":
        kind = "moa_agg"
    elif event == "subagent_stop":
        kind = "subagent_stop"
    elif event == "host_stats":
        kind = "host_stats"
    elif event == "pool_status":
        kind = "pool_status"
    else:
        kind = event or "unknown"

    duration = rec.get("api_duration")
    if duration is None:
        duration = rec.get("duration_s")
    if duration is None and rec.get("duration_ms") is not None:
        try:
            duration = float(rec["duration_ms"]) / 1000.0
        except (TypeError, ValueError):
            duration = None

    tps = rec.get("tps")
    out_tok = usage.get("output_tokens")
    if tps is None and duration and out_tok:
        try:
            tps = round(float(out_tok) / float(duration), 2)
        except (TypeError, ValueError, ZeroDivisionError):
            tps = None

    error = None
    if rec.get("error_type") or rec.get("error_message"):
        error = f"{rec.get('error_type') or ''}: {rec.get('error_message') or ''}".strip(": ")

    # Provider-side generation stats, when the provider populates them
    # (LM Studio: tokens/sec, TTFT, speculative-draft counts).
    stats = rec.get("stats") or usage.get("stats")
    ttft_s = tps_native = spec_rate = None
    if isinstance(stats, dict) and stats:
        ttft_s = stats.get("time_to_first_token")
        tps_native = stats.get("tokens_per_second")
        spec_total = stats.get("total_draft_tokens_count")
        spec_ok = stats.get("accepted_draft_tokens_count")
        if spec_total and spec_ok is not None:
            try:
                spec_rate = round(float(spec_ok) / float(spec_total), 4)
            except (TypeError, ValueError, ZeroDivisionError):
                pass

    session_id = rec.get("session_id") or ""
    if event == "subagent_stop" and rec.get("child_session_id"):
        # Attribute the stop record to the child; parent linkage stays.
        session_id = rec["child_session_id"]

    return {
        "ts": rec.get("ts") or time.time(),
        "host": rec.get("host") or host,
        "event": event,
        "kind": kind,
        "session_id": session_id,
        "parent_session_id": rec.get("parent_session_id"),
        "session_title": rec.get("session_title"),
        "turn_id": rec.get("turn_id"),
        "api_request_id": rec.get("api_request_id"),
        "platform": rec.get("platform"),
        "model": rec.get("model"),
        "provider": provider,
        "duration_s": duration,
        "tps": tps,
        "input_tokens": usage.get("input_tokens"),
        "output_tokens": usage.get("output_tokens"),
        "cache_read_tokens": usage.get("cache_read_tokens"),
        "cache_write_tokens": usage.get("cache_write_tokens"),
        "reasoning_tokens": usage.get("reasoning_tokens"),
        "finish_reason": rec.get("finish_reason"),
        "error": error,
        "preset": rec.get("preset"),
        "label": rec.get("label") or rec.get("child_role"),
        "ttft_s": ttft_s,
        "tps_native": tps_native,
        "spec_accept_rate": spec_rate,
        "device": rec.get("device"),
        "cost_usd": rec.get("session_cost_usd"),
        "cpu_load": rec.get("cpu_load"),
        "mem_used_gb": rec.get("mem_used_gb"),
        "mem_total_gb": rec.get("mem_total_gb"),
    }


class Store:
    def __init__(self, db_path: str):
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.executescript(SCHEMA)
        for col, typ in MIGRATION_COLUMNS.items():
            try:
                self._conn.execute(f"ALTER TABLE records ADD COLUMN {col} {typ}")
            except sqlite3.OperationalError:
                pass  # column already exists
        self._conn.commit()
        self._lock = threading.Lock()

    def insert(self, rows: list) -> list:
        placeholders = ",".join("?" for _ in COLUMNS)
        sql = f"INSERT INTO records ({','.join(COLUMNS)}) VALUES ({placeholders})"
        out = []
        with self._lock:
            cur = self._conn.cursor()
            for row in rows:
                cur.execute(sql, [row.get(c) for c in COLUMNS])
                row["id"] = cur.lastrowid
                out.append(row)
            self._conn.commit()
        return out

    def recent(self, since: float, until: float, limit: int) -> list:
        with self._lock:
            cur = self._conn.execute(
                f"SELECT id, {','.join(COLUMNS)} FROM records WHERE ts >= ? AND ts <= ? "
                "ORDER BY ts DESC LIMIT ?", (since, until, limit))
            rows = cur.fetchall()
        keys = ["id"] + COLUMNS
        return [dict(zip(keys, r)) for r in reversed(rows)]


class Broadcaster:
    def __init__(self):
        self._subs = set()
        self._lock = threading.Lock()

    def subscribe(self) -> "queue.Queue":
        q = queue.Queue(maxsize=1000)
        with self._lock:
            self._subs.add(q)
        return q

    def unsubscribe(self, q) -> None:
        with self._lock:
            self._subs.discard(q)

    def publish(self, item) -> None:
        with self._lock:
            subs = list(self._subs)
        for q in subs:
            try:
                q.put_nowait(item)
            except queue.Full:
                pass


class Handler(BaseHTTPRequestHandler):
    store: Store = None
    bus: Broadcaster = None
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet access log
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path in ("/", "/index.html"):
            page = (BASE_DIR / "static" / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)
        elif parsed.path == "/health":
            self._json({"status": "ok"})
        elif parsed.path == "/api/recent":
            try:
                since, until, limit = parse_recent_query(parsed.query)
            except ValueError as exc:
                self._json({"error": str(exc)}, 400)
                return
            self._json({"records": self.store.recent(since, until, limit)})
        elif parsed.path == "/events":
            self._sse()
        else:
            self._json({"error": "not found"}, 404)

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path != "/ingest":
            self._json({"error": "not found"}, 404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length) or b"{}")
            host = payload.get("host") or "unknown"
            raw = payload.get("records") or []
            rows = [normalize(r, host) for r in raw if isinstance(r, dict)]
            rows = self.store.insert(rows)
            for row in rows:
                self.bus.publish(row)
            self._json({"ok": True, "ingested": len(rows)})
        except Exception as exc:
            self._json({"ok": False, "error": str(exc)}, 400)

    def _sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = self.bus.subscribe()
        try:
            self.wfile.write(b"retry: 3000\nevent: hello\ndata: {}\n\n")
            self.wfile.flush()
            while True:
                try:
                    item = q.get(timeout=25)
                    data = json.dumps(item, default=str)
                    self.wfile.write(f"event: rec\ndata: {data}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            self.bus.unsubscribe(q)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=int(os.environ.get("METRICS_PORT", "8899")))
    ap.add_argument("--bind", default=os.environ.get("METRICS_BIND", "0.0.0.0"))
    ap.add_argument("--db", default=os.environ.get("METRICS_DB", DEFAULT_DB))
    args = ap.parse_args()

    Handler.store = Store(args.db)
    Handler.bus = Broadcaster()
    server = ThreadingHTTPServer((args.bind, args.port), Handler)
    server.daemon_threads = True
    print(f"hermes-metrics-dash listening on {args.bind}:{args.port} db={args.db}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
