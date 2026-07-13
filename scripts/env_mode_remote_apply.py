#!/usr/bin/env python3
"""Apply a Hermes env-mode patch on a remote host.

Usage:
  python3 env_mode_remote_apply.py '{"mode":"optimized-moa","baseline":{...},"config":"~/.hermes/config.yaml"}'
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

MIN_CONTEXT_LENGTH = 64000
SINGLE_MODEL_ID = "qwen3.6-35b-a3b-claude-4.6-opus-reasoning-distilled"
SINGLE_BASE_URL = "http://10.88.5.87:1234/v1"


def ensure_ctx(model: dict) -> None:
    try:
        value = int(model.get("context_length") or MIN_CONTEXT_LENGTH)
    except (TypeError, ValueError):
        value = MIN_CONTEXT_LENGTH
    model["context_length"] = max(value, MIN_CONTEXT_LENGTH)


def apply(mode: str, baseline: dict, config_path: Path) -> None:
    cfg = yaml.safe_load(config_path.read_text()) or {}
    model = cfg.setdefault("model", {})
    compression = cfg.setdefault("compression", {})
    moa = cfg.setdefault("moa", {})
    agent = cfg.setdefault("agent", {})
    presets = moa.setdefault("presets", {})
    test_preset = presets.setdefault("test", {})

    if mode == "optimized-moa":
        model["provider"] = "moa"
        model["default"] = model.get("default") or "test"
        if not model.get("base_url"):
            model["base_url"] = "moa://local"
        compression["threshold"] = 0.4
        compression["protect_last_n"] = 10
        moa["max_tokens"] = 1024
        test_preset["max_tokens"] = 1024
        ensure_ctx(model)
    elif mode == "single-model":
        model["provider"] = "lmstudio"
        model["default"] = SINGLE_MODEL_ID
        model["base_url"] = SINGLE_BASE_URL
        ensure_ctx(model)
    elif mode == "restore-current":
        b_model = baseline.get("model") or {}
        b_comp = baseline.get("compression") or {}
        b_moa = baseline.get("moa") or {}
        b_agent = baseline.get("agent") or {}
        model["provider"] = b_model.get("provider", "moa")
        model["default"] = b_model.get("default", "test")
        model["base_url"] = b_model.get("base_url", "moa://local")
        if "max_tokens" in b_model:
            model["max_tokens"] = b_model["max_tokens"]
        model["context_length"] = max(
            int(b_model.get("context_length") or MIN_CONTEXT_LENGTH),
            MIN_CONTEXT_LENGTH,
        )
        compression["threshold"] = b_comp.get("threshold", 0.5)
        compression["protect_last_n"] = b_comp.get("protect_last_n", 20)
        moa["default_preset"] = b_moa.get("default_preset", "test")
        moa["max_tokens"] = b_moa.get("max_tokens", 2048)
        if baseline.get("moa_preset_test_max_tokens") is not None:
            test_preset["max_tokens"] = baseline["moa_preset_test_max_tokens"]
        agent["max_turns"] = b_agent.get("max_turns", 30)
    else:
        raise SystemExit(f"unknown mode: {mode}")

    config_path.write_text(yaml.safe_dump(cfg, default_flow_style=False, sort_keys=False))


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("expected one JSON payload argument")
    payload = json.loads(sys.argv[1])
    path = Path(payload["config"]).expanduser()
    apply(payload["mode"], payload.get("baseline") or {}, path)
    print("OK")


if __name__ == "__main__":
    main()
