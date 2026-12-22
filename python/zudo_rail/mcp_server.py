"""Zero-external-dependency JSON-RPC 2.0 stdio MCP server for Zudo Call Rail.

Exposes 6 strictly read-only deterministic tools over newline-delimited JSON-RPC
stdin/stdout:
  - evaluate_coverage
  - evaluate_voice_guard
  - normalize_for_tts
  - decode_vin
  - audit_audio_envelope
  - run_eval_suite
"""

from __future__ import annotations

import json
import sys
from typing import Any, Callable

from .engine import (
    audit_audio_envelope,
    decode_vin,
    evaluate_coverage,
    evaluate_voice_guard,
    normalize_for_tts,
    run_eval_suite,
)

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {
    "name": "zudo-call-rail",
    "version": "0.1.0",
}

_READ_ONLY_ANNOTATIONS = {
    "readOnlyHint": True,
    "destructiveHint": False,
    "idempotentHint": True,
    "openWorldHint": False,
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "evaluate_coverage",
        "description": (
            "Deterministically adjudicate a home warranty or auto VSC claim against "
            "compiled contract rules in shared/contracts.json."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "required": [
                "plan_id",
                "component",
                "failure_cause",
                "days_since_inception",
                "miles_since_inception",
                "labor_hours",
                "labor_rate",
                "parts_cost",
                "parts_on_hand",
                "oem_parts_requested",
                "estimated_replacement_cost",
                "prior_claim_payout_total",
            ],
            "properties": {
                "plan_id": {
                    "type": "string",
                    "enum": [
                        "elevate_home_plus",
                        "hghw_home_premier",
                        "naac_auto_exclusionary",
                        "naac_auto_powertrain",
                    ],
                },
                "component": {"type": "string"},
                "failure_cause": {"type": "string"},
                "days_since_inception": {"type": "integer"},
                "miles_since_inception": {"type": "integer"},
                "prior_sr_days_ago": {"type": ["integer", "null"]},
                "unit_tonnage": {"type": ["number", "null"]},
                "labor_hours": {"type": "number"},
                "labor_rate": {"type": "number"},
                "parts_cost": {"type": "number"},
                "parts_on_hand": {"type": "boolean"},
                "oem_parts_requested": {"type": "boolean"},
                "estimated_replacement_cost": {"type": "number"},
                "cashout_offer": {"type": ["number", "null"]},
                "prior_claim_payout_total": {"type": "number"},
                "vehicle_acv": {"type": ["number", "null"]},
            },
        },
    },
    {
        "name": "evaluate_voice_guard",
        "description": (
            "Evaluate real-time voice agent safety, HITL, service fee, dispatch lock, "
            "readback, SMS consent, and STOP invariants plus TTS preflight."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "required": [
                "deployment",
                "caller_utterance",
                "proposed_agent_action",
                "proposed_agent_utterance",
                "state",
            ],
            "properties": {
                "deployment": {"type": "string"},
                "caller_utterance": {"type": "string"},
                "proposed_agent_action": {"type": "string"},
                "proposed_agent_utterance": {"type": "string"},
                "state": {"type": "object"},
            },
        },
    },
    {
        "name": "normalize_for_tts",
        "description": (
            "Normalize spoken agent text for TTS (currencies, rates, claim numbers, "
            "VIN chunking, street abbreviations, internal jargon scrubbing)."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "required": ["text"],
            "properties": {
                "text": {"type": "string"},
            },
        },
    },
    {
        "name": "decode_vin",
        "description": (
            "Validate and decode a 17-character ISO 3779 Vehicle Identification Number "
            "(check digit, WMI manufacturer, model year)."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "required": ["vin"],
            "properties": {
                "vin": {"type": "string"},
            },
        },
    },
    {
        "name": "audit_audio_envelope",
        "description": (
            "Audit call recording silence and dead-air metrics against production "
            "leading-silence (>1.5s) and mid-call pause (>4.0s) thresholds."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "required": ["file", "duration_s", "leading_silence_s", "longest_mid_pause_s"],
            "properties": {
                "file": {"type": "string"},
                "duration_s": {"type": "number"},
                "leading_silence_s": {"type": "number"},
                "longest_mid_pause_s": {"type": "number"},
            },
        },
    },
    {
        "name": "run_eval_suite",
        "description": (
            "Execute all 64 canonical deterministic eval cases from shared/eval_cases.json "
            "and return pass/fail counts and the cross-language SHA-256 digest."
        ),
        "annotations": _READ_ONLY_ANNOTATIONS,
        "inputSchema": {
            "type": "object",
            "properties": {
                "include_results": {
                    "type": "boolean",
                    "description": "Include per-case details (defaults to true).",
                }
            },
        },
    },
]


def _tool_run_eval_suite(args: dict[str, Any]) -> dict[str, Any]:
    report = run_eval_suite()
    if args.get("include_results", True):
        return report
    return {
        "total": report["total"],
        "passed": report["passed"],
        "failed": report["failed"],
        "sha256": report["sha256"],
    }


_TOOL_DISPATCH: dict[str, Callable[[dict[str, Any]], dict[str, Any]]] = {
    "evaluate_coverage": lambda args: evaluate_coverage(args),
    "evaluate_voice_guard": lambda args: evaluate_voice_guard(args),
    "normalize_for_tts": lambda args: normalize_for_tts(args["text"]),
    "decode_vin": lambda args: decode_vin(args["vin"]),
    "audit_audio_envelope": lambda args: audit_audio_envelope(args),
    "run_eval_suite": _tool_run_eval_suite,
}


def _jsonrpc_result(req_id: Any, result: dict[str, Any]) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _jsonrpc_error(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": code, "message": message},
    }


def handle_request(msg: dict[str, Any]) -> dict[str, Any] | None:
    """Handle a single JSON-RPC 2.0 MCP message; returns None for notifications."""
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
        return _jsonrpc_error(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid Request")

    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    # Notifications carry no id and must not receive a response
    if method == "notifications/initialized" or ("id" not in msg and str(method).startswith("notifications/")):
        return None

    if method == "initialize":
        client_version = params.get("protocolVersion") if isinstance(params, dict) else None
        return _jsonrpc_result(
            req_id,
            {
                "protocolVersion": client_version or PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": SERVER_INFO,
            },
        )

    if method == "ping":
        return _jsonrpc_result(req_id, {})

    if method == "tools/list":
        return _jsonrpc_result(req_id, {"tools": TOOLS})

    if method == "tools/call":
        if not isinstance(params, dict):
            return _jsonrpc_error(req_id, -32602, "Invalid params")
        tool_name = params.get("name")
        arguments = params.get("arguments") or {}
        if tool_name not in _TOOL_DISPATCH:
            return _jsonrpc_error(req_id, -32602, f"Unknown tool: {tool_name}")
        if not isinstance(arguments, dict):
            return _jsonrpc_error(req_id, -32602, "Tool arguments must be an object")

        try:
            output = _TOOL_DISPATCH[tool_name](arguments)
        except Exception as exc:
            return _jsonrpc_result(
                req_id,
                {
                    "content": [{"type": "text", "text": json.dumps({"error": str(exc)})}],
                    "isError": True,
                },
            )

        return _jsonrpc_result(
            req_id,
            {
                "content": [{"type": "text", "text": json.dumps(output, sort_keys=True)}],
                "structuredContent": output,
                "isError": False,
            },
        )

    return _jsonrpc_error(req_id, -32601, f"Method not found: {method}")


def serve_stdio() -> None:
    """Run newline-delimited JSON-RPC 2.0 MCP loop on stdin/stdout."""
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            err = _jsonrpc_error(None, -32700, f"Parse error: {exc}")
            sys.stdout.write(json.dumps(err) + "\n")
            sys.stdout.flush()
            continue

        response = handle_request(msg)
        if response is not None:
            sys.stdout.write(json.dumps(response) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    serve_stdio()
