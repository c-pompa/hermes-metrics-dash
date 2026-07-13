import json
import tempfile
import unittest
from pathlib import Path

import app
import forwarder


class NormalizeTests(unittest.TestCase):
    def test_normalizes_api_usage_duration_tps_and_provider_stats(self):
        row = app.normalize(
            {
                "ts": 123.0,
                "event": "post_api_request",
                "session_id": "session-1",
                "provider": "local",
                "api_duration": 2,
                "usage": {
                    "input_tokens": 11,
                    "output_tokens": 10,
                    "cache_read_tokens": 3,
                    "stats": {
                        "time_to_first_token": 0.25,
                        "tokens_per_second": 6.5,
                        "total_draft_tokens_count": 8,
                        "accepted_draft_tokens_count": 6,
                    },
                },
            },
            "fallback-host",
        )

        self.assertEqual(row["kind"], "api")
        self.assertEqual(row["host"], "fallback-host")
        self.assertEqual(row["duration_s"], 2)
        self.assertEqual(row["tps"], 5.0)
        self.assertEqual(row["input_tokens"], 11)
        self.assertEqual(row["cache_read_tokens"], 3)
        self.assertEqual(row["ttft_s"], 0.25)
        self.assertEqual(row["tps_native"], 6.5)
        self.assertEqual(row["spec_accept_rate"], 0.75)

    def test_normalizes_error_and_subagent_records(self):
        error = app.normalize(
            {
                "ts": 124.0,
                "event": "api_request_error",
                "error_type": "TimeoutError",
                "error_message": "provider timed out",
            },
            "host-a",
        )
        stopped = app.normalize(
            {
                "ts": 125.0,
                "event": "subagent_stop",
                "session_id": "parent",
                "child_session_id": "child",
                "child_role": "researcher",
                "duration_ms": "1500",
            },
            "host-a",
        )

        self.assertEqual(error["kind"], "error")
        self.assertEqual(error["error"], "TimeoutError: provider timed out")
        self.assertEqual(stopped["kind"], "subagent_stop")
        self.assertEqual(stopped["session_id"], "child")
        self.assertEqual(stopped["label"], "researcher")
        self.assertEqual(stopped["duration_s"], 1.5)


class StoreTests(unittest.TestCase):
    def test_recent_filters_limits_and_returns_oldest_first(self):
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        store = app.Store(str(Path(temp_dir.name) / "metrics.db"))
        self.addCleanup(store._conn.close)
        store.insert(
            [
                app.normalize(
                    {"ts": ts, "event": "post_api_request", "model": model},
                    "test-host",
                )
                for ts, model in [(10.0, "old"), (20.0, "middle"), (30.0, "new")]
            ]
        )

        rows = store.recent(since=10.0, until=30.0, limit=2)

        self.assertEqual([row["model"] for row in rows], ["middle", "new"])
        self.assertEqual([row["ts"] for row in rows], [20.0, 30.0])
        self.assertTrue(all(isinstance(row["id"], int) for row in rows))


class ForwarderTailingTests(unittest.TestCase):
    def test_partial_line_remains_unconsumed_until_newline_arrives(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "requests.jsonl"
            first = {"event": "post_api_request", "model": "first"}
            second = {"event": "post_api_request", "model": "second"}
            first_line = json.dumps(first).encode("utf-8") + b"\n"
            second_line = json.dumps(second).encode("utf-8")
            path.write_bytes(first_line + second_line[:12])
            state = {}

            self.assertEqual(forwarder.read_new_lines(path, state), [first])
            self.assertEqual(state[str(path)], len(first_line))
            self.assertEqual(forwarder.read_new_lines(path, state), [])
            self.assertEqual(state[str(path)], len(first_line))

            with path.open("ab") as stream:
                stream.write(second_line[12:] + b"\n")

            self.assertEqual(forwarder.read_new_lines(path, state), [second])
            self.assertEqual(state[str(path)], path.stat().st_size)

    def test_truncation_restarts_tailing_from_beginning(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "requests.jsonl"
            path.write_text('{"event":"old"}\n', encoding="utf-8")
            state = {str(path): 10_000}
            replacement = {"event": "replacement"}
            path.write_text(json.dumps(replacement) + "\n", encoding="utf-8")

            self.assertEqual(forwarder.read_new_lines(path, state), [replacement])
            self.assertEqual(state[str(path)], path.stat().st_size)


class MoAFlatteningTests(unittest.TestCase):
    def test_flattens_references_and_aggregator_without_message_content(self):
        records = forwarder.flatten_moa_turn(
            {
                "ts": 456.0,
                "session_id": "session-moa",
                "preset": "balanced",
                "input_messages": [{"content": "secret input"}],
                "references": [
                    {
                        "label": "critic",
                        "model": "ref-model",
                        "provider": "local",
                        "duration_s": 1.25,
                        "usage": {"output_tokens": 7},
                        "stats": {"tokens_per_second": 5.6},
                        "output": "secret reference output",
                    }
                ],
                "aggregator": {
                    "label": "synthesizer",
                    "model": "agg-model",
                    "provider": "local",
                    "output": "secret aggregate output",
                },
            }
        )

        self.assertEqual(len(records), 2)
        reference, aggregator = records
        self.assertEqual(reference["event"], "moa_reference")
        self.assertEqual(reference["usage"], {"output_tokens": 7})
        self.assertEqual(reference["stats"], {"tokens_per_second": 5.6})
        self.assertEqual(aggregator["event"], "moa_aggregator")
        self.assertEqual(aggregator["model"], "agg-model")
        for record in records:
            self.assertNotIn("input_messages", record)
            self.assertNotIn("output", record)

    def test_omits_aggregator_without_model(self):
        records = forwarder.flatten_moa_turn(
            {
                "session_id": "session-moa",
                "references": [],
                "aggregator": {"label": "missing-model"},
            }
        )

        self.assertEqual(records, [])


if __name__ == "__main__":
    unittest.main()
