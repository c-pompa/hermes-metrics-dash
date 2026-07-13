import json
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
FIXTURE_PATH = ROOT / "tests" / "fixtures" / "ingest.json"


def allocate_local_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def get_json(url):
    with urllib.request.urlopen(url, timeout=2) as response:
        return response.status, json.load(response)


class HttpSmokeTest(unittest.TestCase):
    def test_app_ingests_fixture_and_returns_recent_records(self):
        port = allocate_local_port()
        base_url = f"http://127.0.0.1:{port}"
        with tempfile.TemporaryDirectory() as temp_dir:
            db_path = Path(temp_dir) / "smoke.db"
            process = subprocess.Popen(
                [
                    sys.executable,
                    str(ROOT / "app.py"),
                    "--bind",
                    "127.0.0.1",
                    "--port",
                    str(port),
                    "--db",
                    str(db_path),
                ],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
            )
            try:
                deadline = time.monotonic() + 10
                while True:
                    if process.poll() is not None:
                        output = process.stdout.read()
                        self.fail(f"app.py exited before becoming healthy:\n{output}")
                    try:
                        health_status, health = get_json(base_url + "/health")
                        break
                    except (OSError, urllib.error.URLError):
                        if time.monotonic() >= deadline:
                            self.fail("app.py did not become healthy within 10 seconds")
                        time.sleep(0.05)

                self.assertEqual(health_status, 200)
                self.assertEqual(health, {"status": "ok"})

                fixture = FIXTURE_PATH.read_bytes()
                request = urllib.request.Request(
                    base_url + "/ingest",
                    data=fixture,
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(request, timeout=2) as response:
                    ingest_status = response.status
                    ingest = json.load(response)

                self.assertEqual(ingest_status, 200)
                self.assertTrue(ingest.get("ok"))
                self.assertEqual(ingest.get("ingested"), 2)

                recent_status, recent = get_json(
                    base_url + "/api/recent?from=0&to=9999999999&limit=10"
                )
                self.assertEqual(recent_status, 200)
                self.assertEqual(len(recent["records"]), 2)
                self.assertEqual(
                    [record["kind"] for record in recent["records"]],
                    ["api", "error"],
                )
                self.assertEqual(
                    {record["host"] for record in recent["records"]},
                    {"smoke-host"},
                )
                self.assertEqual(recent["records"][0]["tps"], 10.0)
                self.assertEqual(
                    recent["records"][1]["error"],
                    "FixtureError: expected smoke-test record",
                )
                self.assertTrue(db_path.exists())
            finally:
                if process.poll() is None:
                    process.terminate()
                try:
                    process.communicate(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.communicate(timeout=5)
                self.assertIsNotNone(
                    process.returncode,
                    "app.py subprocess did not terminate cleanly",
                )


if __name__ == "__main__":
    unittest.main()
