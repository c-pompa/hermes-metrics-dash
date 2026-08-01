"""metrics-dashboard plugin — backend API routes.

Mounted at /api/plugins/metrics-dashboard/ by the Hermes backend (the
desktop app's ``hermes serve`` process). Thin adapter over ``metrics_core``;
plugin HTTP routes sit behind the dashboard's session-token auth middleware,
same as core routes — no auth is hand-rolled here.

Every route degrades instead of hanging: when the metrics server (the mini,
over LAN) or the model-router daemon is unreachable, routes return a JSON
payload with ``available: false`` (503 for ``/health``, 200 for the data
routes) after at most ~3s. ``metrics_core`` carries the timeouts.

Interop: ``/router-view`` prefers importing ``router_core`` from the sibling
``model-router`` plugin in-process (``$HERMES_HOME/plugins/model-router``,
resolved at call time) and falls back to the router daemon's loopback HTTP
(``$MODEL_ROUTER_URL``). Each section is wrapped independently so one failing
piece degrades only itself. Both plugins work standalone.
"""

import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

router = APIRouter()

# metrics_core lives in the plugin root (one level up) so it installs with
# the plugin and stays importable for both this module and tests.
_PLUGIN_DIR = str(Path(__file__).resolve().parents[1])
if _PLUGIN_DIR not in sys.path:
    sys.path.insert(0, _PLUGIN_DIR)

_ROUTER_TIMEOUT_S = 3.0
_ROUTER_DEFAULT_URL = "http://127.0.0.1:8867"


def _core():
    # Lazy import so this module loads in test contexts where the plugin dir
    # is only added to sys.path above, and so a broken metrics_core surfaces
    # per-request instead of killing plugin load.
    import metrics_core

    return metrics_core


# ---------------------------------------------------------------------------
# Metrics routes — thin wrappers over metrics_core
# ---------------------------------------------------------------------------

@router.get("/health")
def health():
    """Metrics-source reachability plus which backend/base URL is in use.

    ``source`` is ``"http"`` (with ``base_url``) or ``"local-file"`` (with
    ``path``) so the UI can label where the data actually comes from.
    """
    core = _core()
    try:
        backend = core.get_backend()
    except core.MetricsUnavailable as exc:
        return JSONResponse(
            status_code=503,
            content={"available": False, "backend": None, "source": None,
                     "base_url": None, "path": None, "error": str(exc)},
        )
    desc = _describe_backend(backend)
    try:
        server = backend.health()
    except Exception as exc:
        return JSONResponse(
            status_code=503,
            content=dict(desc, available=False, error=str(exc)),
        )
    return dict(desc, available=True, server=server)


def _describe_backend(backend):
    """Health-payload identity block: {"backend", "source", "base_url", "path"}."""
    try:
        desc = backend.describe()
    except Exception:
        desc = {"source": backend.name}
    return {
        "backend": backend.name,
        "source": desc.get("source", backend.name),
        "base_url": desc.get("base_url"),
        "path": desc.get("path"),
    }


@router.get("/recent")
def recent(
    hours: float = Query(1.0, ge=0.1, le=720.0),
    limit: int = Query(500, ge=1, le=5000),
):
    core = _core()
    try:
        return core.recent(hours=hours, limit=limit)
    except Exception as exc:
        return {"available": False, "records": [], "error": str(exc)}


@router.get("/findings")
def findings():
    core = _core()
    try:
        return core.findings()
    except Exception as exc:
        return {"available": False, "error": str(exc)}


@router.get("/usage-map")
def usage_map():
    core = _core()
    try:
        return core.usage_map()
    except Exception as exc:
        return {"available": False, "error": str(exc)}


@router.get("/summary")
def summary():
    """Health + the last hour of request records in one payload, for the web
    dashboard tab's stat header (one poll instead of two).

    ``available`` is true when at least one section resolved; each section is
    ``{"available": true, "data": ...}`` or ``{"available": false, "error":
    ...}`` so a partial outage degrades only that section. The route always
    answers 200.
    """
    core = _core()
    payload = {"available": False}

    try:
        backend = core.get_backend()
        payload["health"] = {
            "available": True,
            "data": dict(_describe_backend(backend), server=backend.health()),
        }
        payload["available"] = True
    except Exception as exc:
        payload["health"] = {"available": False, "error": str(exc)}

    try:
        payload["recent_1h"] = {
            "available": True,
            "data": core.recent(hours=1, limit=500),
        }
        payload["available"] = True
    except Exception as exc:
        payload["recent_1h"] = {
            "available": False, "records": [], "error": str(exc),
        }

    return payload


# ---------------------------------------------------------------------------
# GET /router-view — interop with the sibling model-router plugin
# ---------------------------------------------------------------------------

def _router_core_getters():
    """Import the sibling plugin's core adapter. Raises ImportError when the
    model-router plugin is not installed on this HERMES_HOME."""
    hermes_home = os.environ.get("HERMES_HOME") or str(Path.home() / ".hermes")
    router_dir = os.path.join(hermes_home, "plugins", "model-router")
    if router_dir not in sys.path:
        sys.path.insert(0, router_dir)
    import router_core

    return "router_core", {
        "status": router_core.status,
        "notes": router_core.notes,
        "usage": router_core.usage,
    }


def _router_http_getters():
    """Fallback: the router daemon's loopback HTTP. The daemon exposes no
    usage endpoint, so that section reports itself unavailable."""
    base = os.environ.get("MODEL_ROUTER_URL", _ROUTER_DEFAULT_URL).rstrip("/")

    def _get(path):
        with urllib.request.urlopen(base + path, timeout=_ROUTER_TIMEOUT_S) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _usage_unavailable():
        raise RuntimeError("usage is only available via the router_core import")

    return "http", {
        "status": lambda: _get("/router/status"),
        "notes": lambda: _get("/router/notes"),
        "usage": _usage_unavailable,
    }


@router.get("/router-view")
def router_view():
    """Router status + notes + usage in one payload for the desktop pane.

    ``available`` is true when at least one section resolved; each section is
    ``{"available": bool, "data": ...}`` or ``{"available": false, "error":
    ...}`` so a partial outage degrades only that section.
    """
    try:
        source, getters = _router_core_getters()
    except ImportError:
        source, getters = _router_http_getters()

    payload = {"available": False, "source": source}
    for key, getter in getters.items():
        try:
            payload[key] = {"available": True, "data": getter()}
            payload["available"] = True
        except Exception as exc:
            payload[key] = {"available": False, "error": str(exc)}
    return payload
