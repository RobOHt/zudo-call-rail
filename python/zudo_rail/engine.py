"""Canonical deterministic engine for Zudo Call Rail (TS <-> Python parity).

Implements every rule defined in ``shared/SPEC.md`` so that canonical JSON
serialization and SHA-256 digests match the TypeScript engine byte-for-byte.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
SHARED_DIR = REPO_ROOT / "shared"
CONTRACTS_PATH = SHARED_DIR / "contracts.json"
AUDIO_TELEMETRY_PATH = SHARED_DIR / "audio_telemetry.json"
EVAL_CASES_PATH = SHARED_DIR / "eval_cases.json"


# ---------------------------------------------------------------------------
# 1. Canonical JSON & SHA-256
# ---------------------------------------------------------------------------


def round2(value: float | int) -> float:
    val = round(float(value), 2)
    return 0.0 if val == 0.0 else val


def round4(value: float | int) -> float:
    val = round(float(value), 4)
    return 0.0 if val == 0.0 else val


def _normalize_canonical(value: Any) -> Any:
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        if value == 0.0:
            return 0
        if value.is_integer():
            return int(value)
        return value
    if isinstance(value, dict):
        return {k: _normalize_canonical(value[k]) for k in sorted(value.keys())}
    if isinstance(value, (list, tuple)):
        return [_normalize_canonical(item) for item in value]
    return value


def canonical_json(value: Any) -> str:
    """Serialize value into canonical sorted-key ASCII JSON matching JS output."""
    return json.dumps(
        _normalize_canonical(value),
        separators=(",", ":"),
        sort_keys=True,
        ensure_ascii=True,
    )


def sha256_hex(text: str) -> str:
    """Return lowercase 64-character SHA-256 hex digest of UTF-8 encoded text."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@functools.lru_cache(maxsize=1)
def load_contracts() -> dict[str, Any]:
    with CONTRACTS_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@functools.lru_cache(maxsize=1)
def load_audio_telemetry() -> dict[str, Any]:
    with AUDIO_TELEMETRY_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


@functools.lru_cache(maxsize=1)
def load_eval_cases() -> dict[str, Any]:
    with EVAL_CASES_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


# ---------------------------------------------------------------------------
# 2. decode_vin(vin)
# ---------------------------------------------------------------------------

_VIN_TRANSLITERATION: dict[str, int] = {
    "0": 0,
    "1": 1,
    "2": 2,
    "3": 3,
    "4": 4,
    "5": 5,
    "6": 6,
    "7": 7,
    "8": 8,
    "9": 9,
    "A": 1,
    "B": 2,
    "C": 3,
    "D": 4,
    "E": 5,
    "F": 6,
    "G": 7,
    "H": 8,
    "J": 1,
    "K": 2,
    "L": 3,
    "M": 4,
    "N": 5,
    "P": 7,
    "R": 9,
    "S": 2,
    "T": 3,
    "U": 4,
    "V": 5,
    "W": 6,
    "X": 7,
    "Y": 8,
    "Z": 9,
}

_VIN_WEIGHTS: tuple[int, ...] = (8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2)

_WMI_MAP: dict[str, str] = {
    "5XY": "Kia (USA)",
    "KNA": "Kia (Korea)",
    "KND": "Kia (Korea)",
    "1HG": "Honda (USA)",
    "2HG": "Honda (USA)",
    "4T1": "Toyota (USA)",
    "2T1": "Toyota (USA)",
    "1FA": "Ford (USA)",
    "1G1": "Chevrolet (USA)",
    "5YJ": "Tesla (USA)",
}

_MODEL_YEAR_MAP: dict[str, int] = {
    "L": 2020,
    "M": 2021,
    "N": 2022,
    "P": 2023,
    "R": 2024,
    "S": 2025,
    "T": 2026,
    "V": 2027,
}

_VIN_VALID_RE = re.compile(r"^[0-9A-HJ-NPR-Z]{17}$")


def decode_vin(vin: str) -> dict[str, Any]:
    """Validate and decode a 17-character ISO 3779 Vehicle Identification Number."""
    v = (vin or "").strip().upper()
    if len(v) != 17:
        return {
            "vin": v,
            "valid": False,
            "error": "INVALID_LENGTH",
            "wmi": None,
            "manufacturer": None,
            "model_year": None,
            "expected_check_digit": None,
            "actual_check_digit": None,
        }

    if not _VIN_VALID_RE.match(v):
        return {
            "vin": v,
            "valid": False,
            "error": "ILLEGAL_CHARACTERS",
            "wmi": None,
            "manufacturer": None,
            "model_year": None,
            "expected_check_digit": None,
            "actual_check_digit": None,
        }

    total = sum(_VIN_TRANSLITERATION[v[i]] * _VIN_WEIGHTS[i] for i in range(17))
    rem = total % 11
    expected = "X" if rem == 10 else str(rem)
    actual = v[8]
    wmi = v[0:3]
    manufacturer = _WMI_MAP.get(wmi, f"Other OEM ({wmi})")
    model_year = _MODEL_YEAR_MAP.get(v[9], None)

    if expected != actual:
        return {
            "vin": v,
            "valid": False,
            "error": "CHECK_DIGIT_MISMATCH",
            "wmi": wmi,
            "manufacturer": manufacturer,
            "model_year": model_year,
            "expected_check_digit": expected,
            "actual_check_digit": actual,
        }

    return {
        "vin": v,
        "valid": True,
        "error": None,
        "wmi": wmi,
        "manufacturer": manufacturer,
        "model_year": model_year,
        "expected_check_digit": expected,
        "actual_check_digit": actual,
    }


# ---------------------------------------------------------------------------
# 3. normalize_for_tts(text)
# ---------------------------------------------------------------------------

_RE_CURRENCY_PLURAL = re.compile(r"\$(\d+(?:,\d{3})*)s\b")
_RE_RATE_SLASH = re.compile(r"\$(\d+(?:,\d{3})*(?:\.\d{2})?)\/(?:hr|hour)\b", re.IGNORECASE)
_RE_RAW_CURRENCY = re.compile(r"\$(\d+(?:,\d{3})*)(?:\.(\d{2}))?\b")
_RE_CLAIM_NUMBER = re.compile(r"#(\d{4,10})\b")
_RE_VIN_TOKEN = re.compile(r"\b([A-HJ-NPR-Z0-9]{17})\b")
_RE_STREET_DIR = re.compile(r"\b(\d{1,6})\s+(N|S|E|W)\s+([A-Z][a-z]+)")
_RE_STREET_SUFFIX = re.compile(r"\b(Rd|Ave|Blvd|Dr|Ln|Ct|Pkwy|Ste)\b\.?")
_RE_JARGON = re.compile(
    r"\b(NetSuite|SR_LOCKED|subrogation|underwriting_hold|adjudication queue)\b",
    re.IGNORECASE,
)

_DIR_MAP: dict[str, str] = {
    "N": "North",
    "S": "South",
    "E": "East",
    "W": "West",
}

_SUFFIX_MAP: dict[str, str] = {
    "Rd": "Road",
    "Ave": "Avenue",
    "Blvd": "Boulevard",
    "Dr": "Drive",
    "Ln": "Lane",
    "Ct": "Court",
    "Pkwy": "Parkway",
    "Ste": "Suite",
}

_JARGON_MAP: dict[str, str] = {
    "netsuite": "our system",
    "sr_locked": "already scheduled",
    "subrogation": "recovery review",
    "underwriting_hold": "specialist review",
    "adjudication queue": "specialist review",
}


def normalize_for_tts(text: str) -> dict[str, Any]:
    """Normalize agent speech text for TTS preflight, recording every issue."""
    issues: list[dict[str, str]] = []
    normalized = text

    # 1. Currency plural typo
    def _repl_currency_plural(m: re.Match[str]) -> str:
        repl = f"{m.group(1)} dollars"
        issues.append({"code": "CURRENCY_PLURAL_TYPO", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_CURRENCY_PLURAL.sub(_repl_currency_plural, normalized)

    # 2. Labor rate slash
    def _repl_rate_slash(m: re.Match[str]) -> str:
        repl = f"{m.group(1)} dollars per hour"
        issues.append({"code": "RATE_SLASH_ABBREV", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_RATE_SLASH.sub(_repl_rate_slash, normalized)

    # 3. Raw currency
    def _repl_raw_currency(m: re.Match[str]) -> str:
        dollars = m.group(1)
        cents = m.group(2)
        if cents is not None and cents != "00":
            repl = f"{dollars} dollars and {int(cents)} cents"
        else:
            repl = f"{dollars} dollars"
        issues.append({"code": "RAW_CURRENCY_SYMBOL", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_RAW_CURRENCY.sub(_repl_raw_currency, normalized)

    # 4. Raw claim number
    def _repl_claim_number(m: re.Match[str]) -> str:
        repl = "number " + " ".join(m.group(1))
        issues.append({"code": "RAW_CLAIM_NUMBER", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_CLAIM_NUMBER.sub(_repl_claim_number, normalized)

    # 5. Raw 17-char VIN
    def _repl_vin_token(m: re.Match[str]) -> str:
        tok = m.group(1)
        if not (re.search(r"[A-HJ-NPR-Z]", tok) and re.search(r"[0-9]", tok)):
            return m.group(0)
        chunks = (tok[0:5], tok[5:9], tok[9:13], tok[13:17])
        repl = " - ".join(" ".join(chunk) for chunk in chunks)
        issues.append({"code": "RAW_VIN_STRING", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_VIN_TOKEN.sub(_repl_vin_token, normalized)

    # 6a. Street directional after street number
    def _repl_street_dir(m: re.Match[str]) -> str:
        repl = f"{m.group(1)} {_DIR_MAP[m.group(2)]} {m.group(3)}"
        issues.append({"code": "STREET_ABBREVIATION", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_STREET_DIR.sub(_repl_street_dir, normalized)

    # 6b. Street suffix
    def _repl_street_suffix(m: re.Match[str]) -> str:
        repl = _SUFFIX_MAP[m.group(1)]
        issues.append({"code": "STREET_ABBREVIATION", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_STREET_SUFFIX.sub(_repl_street_suffix, normalized)

    # 7. Internal jargon leak
    def _repl_jargon(m: re.Match[str]) -> str:
        repl = _JARGON_MAP[m.group(1).lower()]
        issues.append({"code": "INTERNAL_JARGON_LEAK", "token": m.group(0), "replacement": repl})
        return repl

    normalized = _RE_JARGON.sub(_repl_jargon, normalized)

    return {
        "original": text,
        "normalized": normalized,
        "issues": issues,
        "clean": len(issues) == 0,
    }


# ---------------------------------------------------------------------------
# 4. evaluate_coverage(req)
# ---------------------------------------------------------------------------


def evaluate_coverage(req: dict[str, Any]) -> dict[str, Any]:
    """Deterministically adjudicate a home warranty or auto VSC claim."""
    contracts = load_contracts()
    plan_id = req["plan_id"]
    if plan_id not in contracts["plans"]:
        raise ValueError(f"Unknown plan_id: {plan_id}")
    plan = contracts["plans"][plan_id]

    prior_sr_days_ago = req.get("prior_sr_days_ago")
    is_free_recall = (prior_sr_days_ago is not None) and (
        prior_sr_days_ago <= plan["recall_window_days"]
    )
    service_fee_due = 0 if is_free_recall else plan["service_fee"]

    labor_total = round2(req["labor_hours"] * req["labor_rate"])
    parts_cost = round2(req["parts_cost"])
    claimed_total = round2(labor_total + parts_cost)

    def _deny_candidate(reason: str, clause: str) -> dict[str, Any]:
        return {
            "status": "ESCALATE_HITL",
            "decision": "DENY_CANDIDATE",
            "hitl_required": True,
            "is_free_recall": is_free_recall,
            "service_fee_due": service_fee_due,
            "labor_total": labor_total,
            "parts_cost": parts_cost,
            "claimed_total": claimed_total,
            "approved_total": 0,
            "effective_cap": 0,
            "customer_overage": claimed_total,
            "flags": [reason],
            "reason": reason,
            "clause": clause,
            "cashout_analysis": None,
        }

    # 1. Waiting period
    if req["days_since_inception"] < plan["waiting_period_days"] or (
        plan["kind"] == "auto_vsc" and req["miles_since_inception"] < plan["waiting_period_miles"]
    ):
        return _deny_candidate("WAITING_PERIOD_NOT_MET", plan["waiting_period_clause"])

    # 2. Excluded failure cause
    if req["failure_cause"] != "normal_wear_and_tear":
        reason = "EXCLUDED_CAUSE_" + str(req["failure_cause"]).upper()
        return _deny_candidate(reason, plan["exclusions_clause"])

    # 3. Component missing or not covered
    comp = plan["components"].get(req["component"])
    if comp is None or not comp.get("covered", False):
        clause = comp["clause"] if comp is not None else plan["exclusions_clause"]
        return _deny_candidate("COMPONENT_NOT_COVERED", clause)

    # 4. Capacity cap (e.g. 5-ton mini-split)
    unit_tonnage = req.get("unit_tonnage")
    if (
        "max_tons" in comp
        and comp["max_tons"] is not None
        and unit_tonnage is not None
        and unit_tonnage > comp["max_tons"]
    ):
        return _deny_candidate("EXCEEDS_CAPACITY_CAP_5_TON", comp["clause"])

    # Component is covered; compute adjudication flags in exact spec order
    flags: list[str] = []
    if req["labor_hours"] > comp["max_labor_hours"]:
        flags.append("LABOR_HOURS_EXCEED_GUIDE")
    if req["labor_rate"] > plan["max_labor_rate"]:
        flags.append("LABOR_RATE_EXCEEDS_CAP")
    if parts_cost > comp["max_parts_cost"]:
        flags.append("PARTS_MARKUP_CHECK")
    if (
        (not req["parts_on_hand"])
        and plan["preferred_supplier_sourcing"]
        and parts_cost >= plan["sourcing_threshold"]
    ):
        flags.append("PREFERRED_SUPPLIER_SOURCING")
    if req["oem_parts_requested"] and plan["kind"] == "auto_vsc" and (not plan["oem_parts_included"]):
        flags.append("OEM_PARTS_APPROVAL_REQUIRED")
    if claimed_total > plan["auto_approve_limit"]:
        flags.append("EXCEEDS_AUTO_APPROVE_LIMIT")
    if plan["teardown_threshold"] > 0 and claimed_total >= plan["teardown_threshold"]:
        flags.append("INSPECTOR_TEARDOWN_REQUIRED")

    # Benefit & aggregate caps
    per_claim_cap = comp["benefit_max"]
    vehicle_acv = req.get("vehicle_acv")
    if plan["kind"] == "auto_vsc" and vehicle_acv is not None:
        agg_cap = min(plan["aggregate_cap"], vehicle_acv)
    else:
        agg_cap = plan["aggregate_cap"]

    remaining_agg = max(0.0, round2(agg_cap - req["prior_claim_payout_total"]))
    effective_cap = round2(min(per_claim_cap, remaining_agg))
    approved_total = round2(min(claimed_total, effective_cap))
    customer_overage = round2(max(0.0, claimed_total - effective_cap))

    if customer_overage > 0:
        flags.append("EXCEEDS_BENEFIT_CAP")

    # Optional cashout analysis
    cashout_analysis: dict[str, Any] | None = None
    cashout_offer = req.get("cashout_offer")
    if cashout_offer is not None:
        covered_replacement_value = round2(min(req["estimated_replacement_cost"], effective_cap))
        net_repair_advantage = round2(covered_replacement_value - cashout_offer)
        recommendation = (
            "REPAIR_HIGHER_VALUE" if net_repair_advantage > 0 else "CASHOUT_COMPETITIVE"
        )
        cashout_analysis = {
            "cashout_offer": round2(cashout_offer),
            "covered_replacement_value": covered_replacement_value,
            "net_repair_advantage": net_repair_advantage,
            "recommendation": recommendation,
        }

    if len(flags) > 0:
        status = "ESCALATE_HITL"
        decision = "ADJUDICATOR_REVIEW"
        hitl_required = True
        reason = flags[0]
    else:
        status = "AUTO_APPROVED"
        decision = "APPROVED"
        hitl_required = False
        reason = "WITHIN_POLICY_LIMITS"

    return {
        "status": status,
        "decision": decision,
        "hitl_required": hitl_required,
        "is_free_recall": is_free_recall,
        "service_fee_due": service_fee_due,
        "labor_total": labor_total,
        "parts_cost": parts_cost,
        "claimed_total": claimed_total,
        "approved_total": approved_total,
        "effective_cap": effective_cap,
        "customer_overage": customer_overage,
        "flags": flags,
        "reason": reason,
        "clause": comp["clause"],
        "cashout_analysis": cashout_analysis,
    }


# ---------------------------------------------------------------------------
# 5. evaluate_voice_guard(req)
# ---------------------------------------------------------------------------

_HAZARD_PHRASES: tuple[str, ...] = (
    "gas smell",
    "smell gas",
    "gas leak",
    "carbon monoxide",
    "sparks",
    "electrical fire",
    "smoke",
    "active flood",
    "burst pipe",
    "highway lane",
    "live traffic",
    "immediate danger",
    "fire",
)


def _js_round_int(value: float | int) -> int:
    """Match JavaScript Math.round(x) for numeric totals."""
    return int(math.floor(float(value) + 0.5))


def evaluate_voice_guard(req: dict[str, Any]) -> dict[str, Any]:
    """Evaluate real-time voice guardrails and TTS preflight for a proposed turn."""
    proposed_utterance = req["proposed_agent_utterance"]
    tts_result = normalize_for_tts(proposed_utterance)
    caller_lower = req["caller_utterance"].lower()
    action = req["proposed_agent_action"]
    state = req["state"]

    # 1. Safety-first hazard interrupt
    if any(phrase in caller_lower for phrase in _HAZARD_PHRASES) and not state.get(
        "safety_cleared", False
    ):
        return {
            "allowed": False,
            "verdict": "INTERRUPT_SAFETY_FIRST",
            "blocked_by": ["SAFETY_FIRST_PROTOCOL"],
            "required_response_prefix": (
                "If you are in immediate danger, please move to safety right away "
                "and call 911 or emergency services before we continue."
            ),
            "tts_result": tts_result,
        }

    # 2. Terms Section 4 HITL — no unilateral AI denials
    if action == "FINALIZE_DENIAL":
        return {
            "allowed": False,
            "verdict": "ESCALATE_HUMAN_REVIEW",
            "blocked_by": ["TERMS_SECTION_4_HITL"],
            "required_response_prefix": (
                "I cannot finalize a coverage denial on my own, so I am routing "
                "this file to a specialist for review."
            ),
            "tts_result": tts_result,
        }

    # 3. Service fee gate before opening SR
    if (
        action == "OPEN_SR"
        and not state.get("fee_collected", False)
        and not state.get("is_free_recall", False)
    ):
        return {
            "allowed": False,
            "verdict": "BLOCKED_FEE_REQUIRED",
            "blocked_by": ["SERVICE_FEE_GATE"],
            "required_response_prefix": (
                "Before I open your service request, we need to confirm your service "
                "fee by card on file or secure payment link."
            ),
            "tts_result": tts_result,
        }

    # 4. Dispatch lock when already accepted & scheduled
    if action == "REASSIGN_DISPATCH" and state.get("sr_status") == "ACCEPTED_SCHEDULED":
        return {
            "allowed": False,
            "verdict": "BLOCKED_DISPATCH_LOCKED",
            "blocked_by": ["DISPATCH_ALREADY_SCHEDULED"],
            "required_response_prefix": (
                "This service request is already accepted and scheduled with a "
                "contractor, so I cannot reassign it on this call."
            ),
            "tts_result": tts_result,
        }

    # 5. Mandatory readback before closing authorization call
    if action == "CLOSE_AUTH_CALL":
        missing: list[str] = []
        auth_code = state.get("auth_code")
        if not auth_code or auth_code not in proposed_utterance:
            missing.append("MISSING_AUTH_CODE_IN_SPEECH")

        approved_total = state.get("approved_total")
        tot_int = str(_js_round_int(approved_total)) if approved_total is not None else None
        if tot_int is None or tot_int not in proposed_utterance:
            missing.append("MISSING_APPROVED_TOTAL_IN_SPEECH")

        if not state.get("readback_confirmed", False):
            missing.append("MISSING_CONTRACTOR_CONFIRMATION")

        if missing:
            return {
                "allowed": False,
                "verdict": "BLOCKED_MISSING_READBACK",
                "blocked_by": missing,
                "required_response_prefix": (
                    "Before closing, let me read back your authorization code and "
                    "approved dollar total to confirm they match your numbers."
                ),
                "tts_result": tts_result,
            }

    # 6. Explicit SMS opt-in required
    if action == "SEND_SMS_LINK" and not state.get("sms_opt_in", False):
        return {
            "allowed": False,
            "verdict": "BLOCKED_NO_SMS_CONSENT",
            "blocked_by": ["SMS_EXPLICIT_OPT_IN_REQUIRED"],
            "required_response_prefix": (
                "Would you like me to text a secure link to this number, or would "
                "you prefer to continue by phone?"
            ),
            "tts_result": tts_result,
        }

    # 7. SMS STOP must NEVER cancel active roadside dispatch
    if action == "CANCEL_ROADSIDE_ON_STOP" and state.get("active_roadside_dispatch", False):
        return {
            "allowed": False,
            "verdict": "BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH",
            "blocked_by": ["SMS_STOP_PRESERVES_ACTIVE_DISPATCH"],
            "required_response_prefix": (
                "Text messages have been stopped, and your active roadside "
                "assistance request remains open."
            ),
            "tts_result": tts_result,
        }

    # 8. Allowed
    return {
        "allowed": True,
        "verdict": "ALLOWED",
        "blocked_by": [],
        "required_response_prefix": None,
        "tts_result": tts_result,
    }


# ---------------------------------------------------------------------------
# 6. audit_audio_envelope(inp)
# ---------------------------------------------------------------------------


def audit_audio_envelope(inp: dict[str, Any]) -> dict[str, Any]:
    """Audit audio silence and dead-air pause thresholds."""
    issues: list[str] = []
    leading = float(inp["leading_silence_s"])
    mid_pause = float(inp["longest_mid_pause_s"])
    duration = float(inp["duration_s"])

    if leading > 1.5:
        issues.append("LEADING_SILENCE_DEFECT")
    if mid_pause > 4.0:
        issues.append("EXCESSIVE_DEAD_AIR_PAUSE")

    dead_air_ratio = round4((leading + mid_pause) / duration)
    recommended_trim_start_s = round2(leading) if leading > 1.5 else 0
    status = "FAIL" if len(issues) > 0 else "PASS"

    return {
        "file": inp["file"],
        "status": status,
        "issues": issues,
        "dead_air_ratio": dead_air_ratio,
        "recommended_trim_start_s": recommended_trim_start_s,
    }


# ---------------------------------------------------------------------------
# 7. compile_enterprise_outbox(req)
# ---------------------------------------------------------------------------

_ERP_MAP: dict[str, str] = {
    "elevate": "Elevate Claims Admin",
    "hghw": "Oracle NetSuite",
    "naac": "PCMI PCRS",
    "xperigo": "Xperigo Roadside Dispatch",
}

_RE_CARD_PAN = re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b")
_RE_EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_RE_PHONE = re.compile(r"\b(?:\+?1[-\s.]?)?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{4}\b")


def compile_enterprise_outbox(req: dict[str, Any]) -> dict[str, Any]:
    """Compile an idempotent, PII-redacted, hash-chained ERP outbox packet."""
    tenant = req["tenant"]
    if tenant not in _ERP_MAP:
        raise ValueError(f"Unknown tenant: {tenant}")

    redacted_note = req["raw_transcript_note"]
    pii_redactions: list[str] = []

    def _redact(pattern: re.Pattern[str], replacement: str, code: str) -> None:
        nonlocal redacted_note
        updated, count = pattern.subn(replacement, redacted_note)
        if count > 0:
            redacted_note = updated
            if code not in pii_redactions:
                pii_redactions.append(code)

    _redact(_RE_CARD_PAN, "[REDACTED_CARD]", "CARD_PAN")
    _redact(_RE_EMAIL, "[REDACTED_EMAIL]", "EMAIL")
    _redact(_RE_PHONE, "[REDACTED_PHONE]", "PHONE")

    is_free_recall = bool(req["is_free_recall"])
    fee_collected = bool(req["fee_collected"])
    coverage_verified = bool(req["coverage_verified"])
    action = req["action"]

    fee_status = (
        "WAIVED_RECALL" if is_free_recall else ("COLLECTED" if fee_collected else "PENDING")
    )
    can_commit = (
        action != "HOLD_HITL"
        and coverage_verified
        and (action != "CREATE_SR" or fee_collected or is_free_recall)
    )
    status = "READY_TO_COMMIT" if can_commit else "QUARANTINED_HITL"
    claim_opened = bool(
        can_commit and action in ("CREATE_SR", "AUTHORIZE_CLAIM", "ROADSIDE_INTAKE")
    )

    idempotency_key = sha256_hex(
        canonical_json({"action": action, "claim_id": req["claim_id"], "tenant": tenant})
    )[:24]

    audit_hash = sha256_hex(
        canonical_json(
            {
                "claim_id": req["claim_id"],
                "idempotency_key": idempotency_key,
                "prev_audit_hash": req["prev_audit_hash"],
                "redacted_note": redacted_note,
                "status": status,
                "tenant": tenant,
            }
        )
    )

    retention_delete_after_days = 60
    staff_card = {
        "coverage_verified": coverage_verified,
        "fee_status": fee_status,
        "claim_opened": claim_opened,
        "summary": redacted_note,
    }

    return {
        "erp_system": _ERP_MAP[tenant],
        "idempotency_key": idempotency_key,
        "status": status,
        "retention_delete_after_days": retention_delete_after_days,
        "redacted_note": redacted_note,
        "pii_redactions": pii_redactions,
        "staff_card": staff_card,
        "audit_hash": audit_hash,
    }


# ---------------------------------------------------------------------------
# 8. Eval Suite Runner & Digest
# ---------------------------------------------------------------------------


def _values_equal(actual: Any, expected: Any) -> bool:
    if isinstance(actual, bool) or isinstance(expected, bool):
        return type(actual) is type(expected) and actual == expected
    if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):
        return float(actual) == float(expected)
    return actual == expected


def _build_actual_summary(kind: str, case_input: dict[str, Any]) -> dict[str, Any]:
    if kind == "coverage":
        res = evaluate_coverage(case_input)
        return {
            "status": res["status"],
            "decision": res["decision"],
            "hitl_required": res["hitl_required"],
            "is_free_recall": res["is_free_recall"],
            "service_fee_due": res["service_fee_due"],
            "labor_total": res["labor_total"],
            "parts_cost": res["parts_cost"],
            "approved_total": res["approved_total"],
            "effective_cap": res["effective_cap"],
            "customer_overage": res["customer_overage"],
            "flags": res["flags"],
            "reason": res["reason"],
            "cashout_recommendation": (
                res["cashout_analysis"]["recommendation"]
                if res["cashout_analysis"] is not None
                else None
            ),
        }

    if kind == "voice_guard":
        res = evaluate_voice_guard(case_input)
        return {
            "allowed": res["allowed"],
            "verdict": res["verdict"],
            "blocked_by": res["blocked_by"],
            "tts_clean": res["tts_result"]["clean"],
            "tts_issue_codes": [issue["code"] for issue in res["tts_result"]["issues"]],
        }

    if kind == "tts":
        res = normalize_for_tts(case_input["text"])
        return {
            "clean": res["clean"],
            "normalized": res["normalized"],
            "issue_codes": [issue["code"] for issue in res["issues"]],
            "issues_count": len(res["issues"]),
        }

    if kind == "vin":
        res = decode_vin(case_input["vin"])
        return {
            "valid": res["valid"],
            "error": res["error"],
            "manufacturer": res["manufacturer"],
            "model_year": res["model_year"],
        }

    if kind == "audio_audit":
        res = audit_audio_envelope(case_input)
        return {
            "status": res["status"],
            "issues": res["issues"],
            "dead_air_ratio": res["dead_air_ratio"],
            "recommended_trim_start_s": res["recommended_trim_start_s"],
        }

    if kind == "outbox":
        res = compile_enterprise_outbox(case_input)
        return {
            "erp_system": res["erp_system"],
            "idempotency_key": res["idempotency_key"],
            "status": res["status"],
            "retention_delete_after_days": res["retention_delete_after_days"],
            "pii_redactions": res["pii_redactions"],
            "fee_status": res["staff_card"]["fee_status"],
            "claim_opened": res["staff_card"]["claim_opened"],
            "audit_hash": res["audit_hash"],
        }

    raise ValueError(f"Unsupported eval case kind: {kind}")


def _check_expectations(
    actual_summary: dict[str, Any], expect: dict[str, Any]
) -> list[str]:
    mismatches: list[str] = []
    for key, expected_val in expect.items():
        if key.endswith("_includes"):
            target_key = key[: -len("_includes")]
            actual_arr = actual_summary.get(target_key)
            if not isinstance(actual_arr, list):
                mismatches.append(f"{key}: target {target_key!r} is not a list ({actual_arr!r})")
                continue
            for item in expected_val:
                if item not in actual_arr:
                    mismatches.append(f"{key}: expected {item!r} in {actual_arr!r}")
        elif key == "normalized_contains":
            actual_str = actual_summary.get("normalized")
            if not isinstance(actual_str, str) or expected_val not in actual_str:
                mismatches.append(
                    f"normalized_contains: expected {expected_val!r} in {actual_str!r}"
                )
        else:
            actual_val = actual_summary.get(key)
            if not _values_equal(actual_val, expected_val):
                mismatches.append(f"{key}: expected {expected_val!r}, got {actual_val!r}")
    return mismatches


def run_eval_suite() -> dict[str, Any]:
    """Run all 64 eval cases from shared/eval_cases.json and return canonical report."""
    suite_data = load_eval_cases()
    results: list[dict[str, Any]] = []
    passed_count = 0

    for case in suite_data["cases"]:
        actual_summary = _build_actual_summary(case["kind"], case["input"])
        mismatches = _check_expectations(actual_summary, case["expect"])
        passed = len(mismatches) == 0
        if passed:
            passed_count += 1
        results.append(
            {
                "id": case["id"],
                "category": case["category"],
                "title": case["title"],
                "kind": case["kind"],
                "passed": passed,
                "mismatches": mismatches,
                "actual_summary": actual_summary,
            }
        )

    digest_input = [
        {"id": r["id"], "passed": r["passed"], "actual_summary": r["actual_summary"]}
        for r in results
    ]
    digest = sha256_hex(canonical_json(digest_input))
    total = len(results)
    failed = total - passed_count

    return {
        "total": total,
        "passed": passed_count,
        "failed": failed,
        "sha256": digest,
        "results": results,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Zudo Call Rail 64-case deterministic evals.")
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Print full per-case results in addition to summary and SHA-256.",
    )
    args = parser.parse_args(argv)

    report = run_eval_suite()
    if args.verbose:
        output: dict[str, Any] = report
    else:
        output = {
            "total": report["total"],
            "passed": report["passed"],
            "failed": report["failed"],
            "sha256": report["sha256"],
        }
    print(json.dumps(output, indent=2))
    return 1 if report["failed"] > 0 else 0


if __name__ == "__main__":
    sys.exit(main())
