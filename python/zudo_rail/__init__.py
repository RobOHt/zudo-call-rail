"""Zudo Call Rail — Deterministic Reference Engine, FastAPI/WebSocket Service & MCP Server."""

from __future__ import annotations

from importlib import import_module
from typing import Any

__all__ = [
    "audit_audio_envelope",
    "canonical_json",
    "compile_enterprise_outbox",
    "decode_vin",
    "evaluate_coverage",
    "evaluate_voice_guard",
    "load_audio_telemetry",
    "load_contracts",
    "load_eval_cases",
    "normalize_for_tts",
    "run_eval_suite",
    "sha256_hex",
]


def __getattr__(name: str) -> Any:
    if name in __all__:
        engine = import_module(".engine", __name__)
        return getattr(engine, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
