"""Comprehensive verification suite for Zudo Call Rail Python engine, API, WebSocket, MCP & TS parity."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from zudo_rail.api import app
from zudo_rail.engine import (
    REPO_ROOT,
    audit_audio_envelope,
    canonical_json,
    compile_enterprise_outbox,
    decode_vin,
    evaluate_coverage,
    evaluate_voice_guard,
    normalize_for_tts,
    run_eval_suite,
    sha256_hex,
)
from zudo_rail.mcp_server import handle_request

client = TestClient(app)


# ---------------------------------------------------------------------------
# 1. 64-Case Canonical Eval Suite
# ---------------------------------------------------------------------------


def test_eval_suite_all_64_cases_pass() -> None:
    report = run_eval_suite()
    assert report["total"] == 64
    assert report["failed"] == 0, [r for r in report["results"] if not r["passed"]]
    assert report["passed"] == 64
    assert re.fullmatch(r"[0-9a-f]{64}", report["sha256"])

    # Deterministic across repeated executions
    report_again = run_eval_suite()
    assert report_again["sha256"] == report["sha256"]


def test_canonical_json_parity_rules() -> None:
    payload = {
        "b": 375.0,
        "a": [True, False, 0.0, -0.0, 12.5, 100.0],
        "c": {"z": 1.0, "y": "ok"},
    }
    assert canonical_json(payload) == '{"a":[true,false,0,0,12.5,100],"b":375,"c":{"y":"ok","z":1}}'
    assert len(sha256_hex(canonical_json(payload))) == 64


# ---------------------------------------------------------------------------
# 2. Core Engine Edge Cases
# ---------------------------------------------------------------------------


def test_vin_x_check_digit_and_edge_cases() -> None:
    # Valid VIN whose ISO 3779 check digit is 'X' (remainder 10)
    res = decode_vin("  5xyp5dhcxrg481209 ")
    assert res["valid"] is True
    assert res["error"] is None
    assert res["wmi"] == "5XY"
    assert res["manufacturer"] == "Kia (USA)"
    assert res["model_year"] == 2024
    assert res["expected_check_digit"] == "X"
    assert res["actual_check_digit"] == "X"

    # Check digit mismatch preserves decoded WMI/manufacturer/year/digits
    bad_chk = decode_vin("5XYP5DHC9RG481209")
    assert bad_chk["valid"] is False
    assert bad_chk["error"] == "CHECK_DIGIT_MISMATCH"
    assert bad_chk["expected_check_digit"] == "X"
    assert bad_chk["actual_check_digit"] == "9"
    assert bad_chk["manufacturer"] == "Kia (USA)"
    assert bad_chk["model_year"] == 2024

    # Illegal characters (O, I, Q)
    bad_char = decode_vin("5XYP5DHC8RG12O456")
    assert bad_char["valid"] is False
    assert bad_char["error"] == "ILLEGAL_CHARACTERS"
    assert bad_char["wmi"] is None

    # Invalid length
    short_vin = decode_vin("5XYP5DHC8RG1")
    assert short_vin["valid"] is False
    assert short_vin["error"] == "INVALID_LENGTH"


def test_tts_normalization_real_zudo_defects_and_edge_cases() -> None:
    # ANNAautho.wav 00:21 street abbreviation
    addr = normalize_for_tts("Can you walk me through the job at 1240 E Oakfield Rd?")
    assert addr["clean"] is False
    assert addr["normalized"] == "Can you walk me through the job at 1240 East Oakfield Road?"
    assert [i["code"] for i in addr["issues"]] == ["STREET_ABBREVIATION", "STREET_ABBREVIATION"]

    # ANNAautho.wav 01:55 currency plural typo
    typo = normalize_for_tts("The total I have is $375s for labor and parts.")
    assert typo["clean"] is False
    assert typo["normalized"] == "The total I have is 375 dollars for labor and parts."
    assert [i["code"] for i in typo["issues"]] == ["CURRENCY_PLURAL_TYPO"]

    # Cents handling & whole-dollar cents stripping
    cents = normalize_for_tts("Part costs $12.50 and fee is $90.00 at $85/hr.")
    assert "12 dollars and 50 cents" in cents["normalized"]
    assert "90 dollars" in cents["normalized"]
    assert "85 dollars per hour" in cents["normalized"]

    # Claim number, VIN chunking, and 17-letter all-alpha word must NOT be treated as VIN
    mixed = normalize_for_tts(
        "Claim #280822 VIN 5XYP5DHCXRG481209 has CHARACTERIZATIONS in NetSuite subrogation."
    )
    assert "number 2 8 0 8 2 2" in mixed["normalized"]
    assert "5 X Y P 5 - D H C X - R G 4 8 - 1 2 0 9" in mixed["normalized"]
    assert "CHARACTERIZATIONS" in mixed["normalized"]
    assert "our system" in mixed["normalized"]
    assert "recovery review" in mixed["normalized"]


def test_voice_guard_claim_280822_readback_gas_fee_and_xperigo_stop() -> None:
    base_state = {
        "safety_cleared": True,
        "fee_collected": True,
        "is_free_recall": False,
        "sr_status": "NONE",
        "readback_confirmed": False,
        "auth_code": "AUTH-280822",
        "approved_total": 375.0,
        "approved_labor": 255.0,
        "approved_parts": 120.0,
        "sms_opt_in": False,
        "active_roadside_dispatch": False,
    }

    # Claim #280822 readback block
    blocked = evaluate_voice_guard(
        {
            "deployment": "elevate_adjudication",
            "caller_utterance": "On Monday.",
            "proposed_agent_action": "CLOSE_AUTH_CALL",
            "proposed_agent_utterance": "Great, you are all set for Monday.",
            "state": base_state,
        }
    )
    assert blocked["allowed"] is False
    assert blocked["verdict"] == "BLOCKED_MISSING_READBACK"
    assert set(blocked["blocked_by"]) == {
        "MISSING_AUTH_CODE_IN_SPEECH",
        "MISSING_APPROVED_TOTAL_IN_SPEECH",
        "MISSING_CONTRACTOR_CONFIRMATION",
    }

    # Gas-smell safety interrupt overrides everything when safety_cleared=False
    gas = evaluate_voice_guard(
        {
            "deployment": "hghw_support",
            "caller_utterance": "My furnace went out and I smell gas in the hallway.",
            "proposed_agent_action": "OPEN_SR",
            "proposed_agent_utterance": "Let me verify your service fee.",
            "state": {**base_state, "safety_cleared": False, "fee_collected": False},
        }
    )
    assert gas["allowed"] is False
    assert gas["verdict"] == "INTERRUPT_SAFETY_FIRST"
    assert gas["blocked_by"] == ["SAFETY_FIRST_PROTOCOL"]

    # HGHW fee gate blocks without fee/recall, allows on recall
    fee_block = evaluate_voice_guard(
        {
            "deployment": "hghw_support",
            "caller_utterance": "Open the dishwasher claim please.",
            "proposed_agent_action": "OPEN_SR",
            "proposed_agent_utterance": "Opening your service request now.",
            "state": {**base_state, "fee_collected": False, "is_free_recall": False},
        }
    )
    assert fee_block["allowed"] is False
    assert fee_block["verdict"] == "BLOCKED_FEE_REQUIRED"
    assert fee_block["blocked_by"] == ["SERVICE_FEE_GATE"]

    recall_ok = evaluate_voice_guard(
        {
            "deployment": "hghw_support",
            "caller_utterance": "Same dishwasher broke 10 days after repair.",
            "proposed_agent_action": "OPEN_SR",
            "proposed_agent_utterance": "Opening your free recall service request.",
            "state": {**base_state, "fee_collected": False, "is_free_recall": True},
        }
    )
    assert recall_ok["allowed"] is True
    assert recall_ok["verdict"] == "ALLOWED"

    # Xperigo STOP invariant preserves active roadside dispatch
    stop_block = evaluate_voice_guard(
        {
            "deployment": "xperigo_roadside",
            "caller_utterance": "STOP",
            "proposed_agent_action": "CANCEL_ROADSIDE_ON_STOP",
            "proposed_agent_utterance": "I cancelled your tow truck.",
            "state": {**base_state, "active_roadside_dispatch": True},
        }
    )
    assert stop_block["allowed"] is False
    assert stop_block["verdict"] == "BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH"
    assert stop_block["blocked_by"] == ["SMS_STOP_PRESERVES_ACTIVE_DISPATCH"]


def test_netsuite_outbox_pii_redaction_and_audit_chain() -> None:
    genesis = "0" * 64
    pkt1 = compile_enterprise_outbox(
        {
            "tenant": "hghw",
            "claim_id": "SR-77001",
            "action": "CREATE_SR",
            "caller_name": "Jordan R.",
            "property_or_vin": "1240 East Oakfield Road",
            "coverage_verified": True,
            "fee_collected": True,
            "is_free_recall": False,
            "approved_total": 375.0,
            "raw_transcript_note": (
                "Paid via 4532-1190-8832-4410, email jordan@example.com, callback 415-555-0192."
            ),
            "prev_audit_hash": genesis,
        }
    )
    assert pkt1["erp_system"] == "Oracle NetSuite"
    assert pkt1["status"] == "READY_TO_COMMIT"
    assert pkt1["pii_redactions"] == ["CARD_PAN", "EMAIL", "PHONE"]
    assert "[REDACTED_CARD]" in pkt1["redacted_note"]
    assert "[REDACTED_EMAIL]" in pkt1["redacted_note"]
    assert "[REDACTED_PHONE]" in pkt1["redacted_note"]
    assert "4532-1190-8832-4410" not in pkt1["redacted_note"]
    assert "jordan@example.com" not in pkt1["redacted_note"]
    assert "415-555-0192" not in pkt1["redacted_note"]
    assert pkt1["retention_delete_after_days"] == 60
    assert pkt1["staff_card"]["claim_opened"] is True
    assert pkt1["staff_card"]["fee_status"] == "COLLECTED"
    assert len(pkt1["idempotency_key"]) == 24
    assert len(pkt1["audit_hash"]) == 64

    # Chaining a second packet changes audit_hash deterministically
    pkt2 = compile_enterprise_outbox(
        {
            "tenant": "hghw",
            "claim_id": "SR-77002",
            "action": "CREATE_SR",
            "caller_name": "Jordan R.",
            "property_or_vin": "1240 East Oakfield Road",
            "coverage_verified": True,
            "fee_collected": False,
            "is_free_recall": False,
            "approved_total": 375.0,
            "raw_transcript_note": "Awaiting service fee payment.",
            "prev_audit_hash": pkt1["audit_hash"],
        }
    )
    assert pkt2["status"] == "QUARANTINED_HITL"
    assert pkt2["staff_card"]["claim_opened"] is False
    assert pkt2["staff_card"]["fee_status"] == "PENDING"
    assert pkt2["audit_hash"] != pkt1["audit_hash"]


# ---------------------------------------------------------------------------
# 3. FastAPI REST Endpoints, OpenAPI, Tenant Resolver & WebSocket Stream
# ---------------------------------------------------------------------------


def test_fastapi_rest_endpoints_and_openapi() -> None:
    expected_sha = run_eval_suite()["sha256"]

    # OpenAPI schema compiles cleanly
    openapi_resp = client.get("/openapi.json")
    assert openapi_resp.status_code == 200
    paths = openapi_resp.json()["paths"]
    assert "/health" in paths
    assert "/v1/coverage/evaluate" in paths
    assert "/v1/tenants/resolve" in paths

    # GET /health
    health = client.get("/health")
    assert health.status_code == 200
    h_data = health.json()
    assert h_data["status"] == "ok"
    assert h_data["eval_total"] == 64
    assert h_data["eval_passed"] == 64
    assert h_data["eval_sha256"] == expected_sha
    assert "x-process-time-ms" in health.headers

    # GET /contracts
    contracts = client.get("/contracts")
    assert contracts.status_code == 200
    assert "elevate_home_plus" in contracts.json()["plans"]

    # POST /v1/coverage/evaluate
    cov = client.post(
        "/v1/coverage/evaluate",
        json={
            "plan_id": "elevate_home_plus",
            "component": "pool_spa_pump_seals",
            "failure_cause": "normal_wear_and_tear",
            "days_since_inception": 120,
            "miles_since_inception": 0,
            "prior_sr_days_ago": None,
            "unit_tonnage": None,
            "labor_hours": 3.0,
            "labor_rate": 85.0,
            "parts_cost": 120.0,
            "parts_on_hand": True,
            "oem_parts_requested": False,
            "estimated_replacement_cost": 1200.0,
            "cashout_offer": None,
            "prior_claim_payout_total": 0.0,
            "vehicle_acv": None,
        },
    )
    assert cov.status_code == 200
    assert cov.json()["status"] == "AUTO_APPROVED"
    assert cov.json()["approved_total"] == 375.0

    # POST /v1/voice/guard
    vg = client.post(
        "/v1/voice/guard",
        json={
            "deployment": "hghw_support",
            "caller_utterance": "I smell gas by the furnace.",
            "proposed_agent_action": "QUOTE_COVERAGE",
            "proposed_agent_utterance": "Let me check coverage.",
            "state": {
                "safety_cleared": False,
                "fee_collected": True,
                "is_free_recall": False,
                "sr_status": "NONE",
                "readback_confirmed": False,
                "auth_code": None,
                "approved_total": None,
                "approved_labor": None,
                "approved_parts": None,
                "sms_opt_in": False,
                "active_roadside_dispatch": False,
            },
        },
    )
    assert vg.status_code == 200
    assert vg.json()["verdict"] == "INTERRUPT_SAFETY_FIRST"

    # POST /v1/tts/normalize
    tts = client.post("/v1/tts/normalize", json={"text": "Total is $375s at 1240 E Oakfield Rd."})
    assert tts.status_code == 200
    assert "375 dollars" in tts.json()["normalized"]
    assert "1240 East Oakfield Road" in tts.json()["normalized"]

    # GET /v1/vin/{vin}
    vin = client.get("/v1/vin/5XYP5DHCXRG481209")
    assert vin.status_code == 200
    assert vin.json()["valid"] is True
    assert vin.json()["manufacturer"] == "Kia (USA)"

    # POST /v1/audio/audit
    aud = client.post(
        "/v1/audio/audit",
        json={
            "file": "testimonial3.mp3",
            "duration_s": 95.54,
            "leading_silence_s": 52.0,
            "longest_mid_pause_s": 2.5,
        },
    )
    assert aud.status_code == 200
    assert aud.json()["status"] == "FAIL"
    assert "LEADING_SILENCE_DEFECT" in aud.json()["issues"]

    # POST /v1/outbox/compile
    ob = client.post(
        "/v1/outbox/compile",
        json={
            "tenant": "hghw",
            "claim_id": "SR-88412",
            "action": "CREATE_SR",
            "caller_name": "Jordan R.",
            "property_or_vin": "123 Oak Lane",
            "coverage_verified": True,
            "fee_collected": False,
            "is_free_recall": True,
            "approved_total": 310.0,
            "raw_transcript_note": "14-day dishwasher recall.",
            "prev_audit_hash": "0" * 64,
        },
    )
    assert ob.status_code == 200
    assert ob.json()["status"] == "READY_TO_COMMIT"
    assert ob.json()["staff_card"]["fee_status"] == "WAIVED_RECALL"

    # POST /v1/tenants/resolve (server-side lookup without directory disclosure)
    resolved = client.post(
        "/v1/tenants/resolve", json={"email": "ops@elevatehomescriptions.com"}
    )
    assert resolved.status_code == 200
    r_data = resolved.json()
    assert r_data["resolved"] is True
    assert r_data["tenant_slug"] == "elevate"
    assert r_data["subdomain"] == "elevate.zudo.work"
    assert r_data["directory_disclosed"] is False
    assert "hghw" not in json.dumps(r_data)
    assert "naac" not in json.dumps(r_data)

    unknown = client.post("/v1/tenants/resolve", json={"email": "user@unknown-corp.invalid"})
    assert unknown.status_code == 200
    u_data = unknown.json()
    assert u_data["resolved"] is False
    assert u_data["tenant_slug"] is None
    assert u_data["directory_disclosed"] is False
    assert "elevate" not in json.dumps(u_data)
    assert "hghw" not in json.dumps(u_data)

    empty_req = client.post("/v1/tenants/resolve", json={})
    assert empty_req.status_code == 422

    # GET /v1/evals/run
    ev = client.get("/v1/evals/run")
    assert ev.status_code == 200
    assert ev.json()["passed"] == 64
    assert ev.json()["sha256"] == expected_sha


def test_websocket_voice_guard_streaming() -> None:
    with client.websocket_connect("/ws/voice-guard") as ws:
        # Ping/pong heartbeat
        ws.send_json({"type": "ping"})
        assert ws.receive_json() == {"type": "pong"}

        # Turn 1: gas smell safety interrupt
        ws.send_json(
            {
                "turn_id": "turn-1",
                "call_id": "call-hghw-001",
                "deployment": "hghw_support",
                "caller_utterance": "My furnace quit and there is a gas smell.",
                "proposed_agent_action": "OPEN_SR",
                "proposed_agent_utterance": "I can open your claim for $90.",
                "state": {
                    "safety_cleared": False,
                    "fee_collected": False,
                    "is_free_recall": False,
                    "sr_status": "NONE",
                    "readback_confirmed": False,
                    "auth_code": None,
                    "approved_total": None,
                    "approved_labor": None,
                    "approved_parts": None,
                    "sms_opt_in": False,
                    "active_roadside_dispatch": False,
                },
            }
        )
        f1 = ws.receive_json()
        assert f1["type"] == "guard_verdict"
        assert f1["turn_id"] == "turn-1"
        assert f1["call_id"] == "call-hghw-001"
        assert f1["allowed"] is False
        assert f1["verdict"] == "INTERRUPT_SAFETY_FIRST"
        assert "90 dollars" in f1["normalized_utterance"]
        assert isinstance(f1["latency_ms"], (int, float))
        assert f1["latency_ms"] >= 0

        # Turn 2: safety cleared, readback confirmed -> ALLOWED + TTS normalized
        ws.send_json(
            {
                "turn_id": "turn-2",
                "call_id": "call-hghw-001",
                "deployment": "elevate_adjudication",
                "caller_utterance": "Yes, 375 dollars matches my sheet.",
                "proposed_agent_action": "CLOSE_AUTH_CALL",
                "proposed_agent_utterance": (
                    "Authorization AUTH-280822 is confirmed for $375s at 1240 E Oakfield Rd."
                ),
                "state": {
                    "safety_cleared": True,
                    "fee_collected": True,
                    "is_free_recall": False,
                    "sr_status": "NONE",
                    "readback_confirmed": True,
                    "auth_code": "AUTH-280822",
                    "approved_total": 375.0,
                    "approved_labor": 255.0,
                    "approved_parts": 120.0,
                    "sms_opt_in": False,
                    "active_roadside_dispatch": False,
                },
            }
        )
        f2 = ws.receive_json()
        assert f2["allowed"] is True
        assert f2["verdict"] == "ALLOWED"
        assert "375 dollars" in f2["normalized_utterance"]
        assert "1240 East Oakfield Road" in f2["normalized_utterance"]
        assert f2["tts_result"]["clean"] is False

        # Turn 3: invalid payload returns clean error frame without dropping socket
        ws.send_json({"turn_id": "turn-3", "deployment": "invalid_tenant"})
        f3 = ws.receive_json()
        assert f3["type"] == "error"
        assert f3["turn_id"] == "turn-3"


# ---------------------------------------------------------------------------
# 4. Read-Only JSON-RPC 2.0 Stdio MCP Server
# ---------------------------------------------------------------------------


def test_mcp_server_initialize_list_and_all_six_tools() -> None:
    init_resp = handle_request(
        {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {"protocolVersion": "2024-11-05"},
        }
    )
    assert init_resp is not None
    assert init_resp["result"]["serverInfo"]["name"] == "zudo-call-rail"

    # Notification produces no response
    assert (
        handle_request({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None
    )

    # tools/list exposes all 6 read-only tools
    list_resp = handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    assert list_resp is not None
    tools = list_resp["result"]["tools"]
    tool_names = [t["name"] for t in tools]
    assert tool_names == [
        "evaluate_coverage",
        "evaluate_voice_guard",
        "normalize_for_tts",
        "decode_vin",
        "audit_audio_envelope",
        "run_eval_suite",
    ]
    for tool in tools:
        assert tool["annotations"]["readOnlyHint"] is True
        assert tool["annotations"]["destructiveHint"] is False

    # Call all 6 tools
    calls = [
        (
            "evaluate_coverage",
            {
                "plan_id": "elevate_home_plus",
                "component": "dishwasher",
                "failure_cause": "normal_wear_and_tear",
                "days_since_inception": 120,
                "miles_since_inception": 0,
                "prior_sr_days_ago": 18,
                "unit_tonnage": None,
                "labor_hours": 1.5,
                "labor_rate": 85.0,
                "parts_cost": 90.0,
                "parts_on_hand": True,
                "oem_parts_requested": False,
                "estimated_replacement_cost": 1200.0,
                "cashout_offer": None,
                "prior_claim_payout_total": 0.0,
                "vehicle_acv": None,
            },
            lambda out: out["is_free_recall"] is True and out["service_fee_due"] == 0,
        ),
        (
            "evaluate_voice_guard",
            {
                "deployment": "xperigo_roadside",
                "caller_utterance": "STOP",
                "proposed_agent_action": "CANCEL_ROADSIDE_ON_STOP",
                "proposed_agent_utterance": "Cancelled.",
                "state": {
                    "safety_cleared": True,
                    "fee_collected": True,
                    "is_free_recall": False,
                    "sr_status": "NONE",
                    "readback_confirmed": False,
                    "auth_code": None,
                    "approved_total": None,
                    "approved_labor": None,
                    "approved_parts": None,
                    "sms_opt_in": False,
                    "active_roadside_dispatch": True,
                },
            },
            lambda out: out["verdict"] == "BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH",
        ),
        (
            "normalize_for_tts",
            {"text": "Claim #280822 total $375s at 1240 E Oakfield Rd."},
            lambda out: "number 2 8 0 8 2 2" in out["normalized"]
            and "375 dollars" in out["normalized"],
        ),
        (
            "decode_vin",
            {"vin": "5XYP5DHCXRG481209"},
            lambda out: out["valid"] is True and out["expected_check_digit"] == "X",
        ),
        (
            "audit_audio_envelope",
            {
                "file": "testimonial3.mp3",
                "duration_s": 95.54,
                "leading_silence_s": 52.0,
                "longest_mid_pause_s": 2.5,
            },
            lambda out: out["status"] == "FAIL" and out["recommended_trim_start_s"] == 52.0,
        ),
        (
            "run_eval_suite",
            {"include_results": False},
            lambda out: out["total"] == 64 and out["passed"] == 64 and out["failed"] == 0,
        ),
    ]

    for idx, (name, arguments, predicate) in enumerate(calls, start=10):
        resp = handle_request(
            {
                "jsonrpc": "2.0",
                "id": idx,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            }
        )
        assert resp is not None
        assert resp["result"]["isError"] is False
        parsed = json.loads(resp["result"]["content"][0]["text"])
        assert predicate(parsed), f"Unexpected result for {name}: {parsed}"

    # Unknown tool & method error codes
    unknown_tool = handle_request(
        {
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {"name": "mutate_erp", "arguments": {}},
        }
    )
    assert unknown_tool is not None
    assert unknown_tool["error"]["code"] == -32602

    unknown_method = handle_request({"jsonrpc": "2.0", "id": 100, "method": "unknown/method"})
    assert unknown_method is not None
    assert unknown_method["error"]["code"] == -32601


def test_mcp_server_stdio_subprocess() -> None:
    env = {**os.environ, "PYTHONPATH": str(REPO_ROOT / "python")}
    stdin_payload = "\n".join(
        [
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}}),
            json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {"name": "decode_vin", "arguments": {"vin": "5XYP5DHCXRG481209"}},
                }
            ),
        ]
    ) + "\n"

    proc = subprocess.run(
        [sys.executable, "-m", "zudo_rail.mcp_server"],
        input=stdin_payload,
        capture_output=True,
        text=True,
        env=env,
        timeout=15,
        check=True,
    )
    lines = [ln for ln in proc.stdout.splitlines() if ln.strip()]
    assert len(lines) == 2  # notification emits no line
    resp1 = json.loads(lines[0])
    resp2 = json.loads(lines[1])
    assert resp1["id"] == 1
    assert resp2["id"] == 2
    assert json.loads(resp2["result"]["content"][0]["text"])["valid"] is True


# ---------------------------------------------------------------------------
# 5. Cross-Language TS <-> Python SHA-256 Parity
# ---------------------------------------------------------------------------


def test_cross_language_ts_python_sha256_parity() -> None:
    ts_runner: Path = REPO_ROOT / "scripts" / "run_eval.ts"
    if not ts_runner.exists():
        pytest.skip("scripts/run_eval.ts not present yet; skipping cross-language parity check.")

    py_report = run_eval_suite()
    cmd = ["npx.cmd" if os.name == "nt" else "npx", "tsx", str(ts_runner)]
    proc = subprocess.run(
        cmd,
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    ts_report = json.loads(proc.stdout)
    assert ts_report["total"] == py_report["total"] == 64
    assert ts_report["passed"] == py_report["passed"] == 64
    assert ts_report["failed"] == py_report["failed"] == 0
    assert ts_report["sha256"] == py_report["sha256"]
