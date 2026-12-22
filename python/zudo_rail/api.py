"""FastAPI + OpenAPI + WebSocket reference service for Zudo Call Rail."""

from __future__ import annotations

import time
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .engine import (
    audit_audio_envelope,
    compile_enterprise_outbox,
    decode_vin,
    evaluate_coverage,
    evaluate_voice_guard,
    load_contracts,
    normalize_for_tts,
    run_eval_suite,
)

app = FastAPI(
    title="Zudo Call Rail API",
    version="0.1.0",
    description=(
        "Deterministic warranty adjudication, real-time voice guardrails, TTS preflight, "
        "VIN validation, audio envelope auditing, and hash-chained ERP outbox compilation."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_latency_header(request: Request, call_next: Any) -> Any:
    start = time.perf_counter()
    response = await call_next(request)
    elapsed_ms = round((time.perf_counter() - start) * 1000.0, 3)
    response.headers["X-Process-Time-Ms"] = str(elapsed_ms)
    return response


# ---------------------------------------------------------------------------
# Pydantic Request Schemas
# ---------------------------------------------------------------------------


class CoverageRequestModel(BaseModel):
    plan_id: Literal[
        "elevate_home_plus",
        "hghw_home_premier",
        "naac_auto_exclusionary",
        "naac_auto_powertrain",
    ]
    component: str
    failure_cause: Literal[
        "normal_wear_and_tear",
        "pre_existing",
        "lack_of_maintenance",
        "commercial_use",
        "accidental_damage",
    ]
    days_since_inception: int = Field(ge=0)
    miles_since_inception: int = Field(default=0, ge=0)
    prior_sr_days_ago: int | None = None
    unit_tonnage: float | None = None
    labor_hours: float = Field(ge=0)
    labor_rate: float = Field(ge=0)
    parts_cost: float = Field(ge=0)
    parts_on_hand: bool = True
    oem_parts_requested: bool = False
    estimated_replacement_cost: float = Field(default=0.0, ge=0)
    cashout_offer: float | None = None
    prior_claim_payout_total: float = Field(default=0.0, ge=0)
    vehicle_acv: float | None = None


class VoiceGuardStateModel(BaseModel):
    safety_cleared: bool = False
    fee_collected: bool = False
    is_free_recall: bool = False
    sr_status: Literal["NONE", "OPEN_UNASSIGNED", "ACCEPTED_SCHEDULED", "COMPLETED"] = "NONE"
    readback_confirmed: bool = False
    auth_code: str | None = None
    approved_total: float | None = None
    approved_labor: float | None = None
    approved_parts: float | None = None
    sms_opt_in: bool = False
    active_roadside_dispatch: bool = False


class VoiceGuardRequestModel(BaseModel):
    deployment: Literal[
        "hghw_support",
        "elevate_adjudication",
        "naac_auto_vsc",
        "xperigo_roadside",
    ]
    caller_utterance: str
    proposed_agent_action: Literal[
        "OPEN_SR",
        "REASSIGN_DISPATCH",
        "CLOSE_AUTH_CALL",
        "SEND_SMS_LINK",
        "CANCEL_ROADSIDE_ON_STOP",
        "QUOTE_COVERAGE",
        "FINALIZE_DENIAL",
    ]
    proposed_agent_utterance: str
    state: VoiceGuardStateModel


class TtsNormalizeRequestModel(BaseModel):
    text: str


class AudioAuditRequestModel(BaseModel):
    file: str
    duration_s: float = Field(gt=0)
    leading_silence_s: float = Field(ge=0)
    longest_mid_pause_s: float = Field(ge=0)


class OutboxCompileRequestModel(BaseModel):
    tenant: Literal["elevate", "hghw", "naac", "xperigo"]
    claim_id: str
    action: Literal["CREATE_SR", "AUTHORIZE_CLAIM", "ROADSIDE_INTAKE", "HOLD_HITL"]
    caller_name: str
    property_or_vin: str
    coverage_verified: bool
    fee_collected: bool
    is_free_recall: bool
    approved_total: float | None = None
    raw_transcript_note: str
    prev_audit_hash: str


class TenantResolveRequestModel(BaseModel):
    email: str | None = None
    domain: str | None = None
    workspace: str | None = None


# ---------------------------------------------------------------------------
# Private Server-Side Tenant Resolver (Never exposes directory to clients)
# ---------------------------------------------------------------------------

_PRIVATE_TENANT_DIRECTORY: dict[str, dict[str, str]] = {
    "elevate": {
        "slug": "elevate",
        "subdomain": "elevate.zudo.work",
        "sso_mode": "oidc_pkce",
    },
    "hghw": {
        "slug": "hghw",
        "subdomain": "hghw.zudo.work",
        "sso_mode": "saml_2_0",
    },
    "naac": {
        "slug": "naac",
        "subdomain": "naac.zudo.work",
        "sso_mode": "oidc_pkce",
    },
    "xperigo": {
        "slug": "xperigo",
        "subdomain": "xperigo.zudo.work",
        "sso_mode": "oidc_pkce",
    },
    "demo": {
        "slug": "demo",
        "subdomain": "demo.zudo.work",
        "sso_mode": "magic_link",
    },
}

_PRIVATE_DOMAIN_TO_SLUG: dict[str, str] = {
    "elevatehomescriptions.com": "elevate",
    "elevate.zudo.work": "elevate",
    "homeguardhomewarranty.com": "hghw",
    "hghw.com": "hghw",
    "hghw.zudo.work": "hghw",
    "northamericanautocare.com": "naac",
    "naac.com": "naac",
    "naac.zudo.work": "naac",
    "xperigo.com": "xperigo",
    "xperigo.zudo.work": "xperigo",
    "zudo.work": "demo",
}


def _resolve_tenant_lookup(req: TenantResolveRequestModel) -> dict[str, Any]:
    slug: str | None = None

    if req.workspace:
        candidate = req.workspace.strip().lower()
        if candidate in _PRIVATE_TENANT_DIRECTORY:
            slug = candidate

    if slug is None and req.domain:
        domain = req.domain.strip().lower()
        slug = _PRIVATE_DOMAIN_TO_SLUG.get(domain)

    if slug is None and req.email and "@" in req.email:
        domain = req.email.strip().lower().rsplit("@", 1)[-1]
        slug = _PRIVATE_DOMAIN_TO_SLUG.get(domain)

    if slug is None:
        return {
            "resolved": False,
            "tenant_slug": None,
            "subdomain": None,
            "signin_url": None,
            "sso_mode": None,
            "directory_disclosed": False,
            "message": (
                "If your organization uses Zudo, verify your corporate email domain "
                "or contact your workspace administrator."
            ),
        }

    entry = _PRIVATE_TENANT_DIRECTORY[slug]
    return {
        "resolved": True,
        "tenant_slug": entry["slug"],
        "subdomain": entry["subdomain"],
        "signin_url": f"https://{entry['subdomain']}/signin",
        "sso_mode": entry["sso_mode"],
        "directory_disclosed": False,
        "message": "Workspace resolved via server-side lookup.",
    }


# ---------------------------------------------------------------------------
# REST Endpoints
# ---------------------------------------------------------------------------


@app.get("/health")
def health() -> dict[str, Any]:
    contracts = load_contracts()
    suite = run_eval_suite()
    return {
        "status": "ok" if suite["failed"] == 0 else "degraded",
        "service": "zudo-call-rail",
        "contract_version": contracts["version"],
        "compiled_latency_target_ms": contracts["compiled_latency_target_ms"],
        "eval_total": suite["total"],
        "eval_passed": suite["passed"],
        "eval_failed": suite["failed"],
        "eval_sha256": suite["sha256"],
    }


@app.get("/contracts")
def get_contracts() -> dict[str, Any]:
    return load_contracts()


@app.post("/v1/coverage/evaluate")
def post_coverage_evaluate(body: CoverageRequestModel) -> dict[str, Any]:
    try:
        return evaluate_coverage(body.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/voice/guard")
def post_voice_guard(body: VoiceGuardRequestModel) -> dict[str, Any]:
    return evaluate_voice_guard(body.model_dump())


@app.post("/v1/tts/normalize")
def post_tts_normalize(body: TtsNormalizeRequestModel) -> dict[str, Any]:
    return normalize_for_tts(body.text)


@app.get("/v1/vin/{vin}")
def get_vin_decode(vin: str) -> dict[str, Any]:
    return decode_vin(vin)


@app.post("/v1/audio/audit")
def post_audio_audit(body: AudioAuditRequestModel) -> dict[str, Any]:
    return audit_audio_envelope(body.model_dump())


@app.post("/v1/outbox/compile")
def post_outbox_compile(body: OutboxCompileRequestModel) -> dict[str, Any]:
    try:
        return compile_enterprise_outbox(body.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/v1/tenants/resolve")
def post_tenants_resolve(body: TenantResolveRequestModel) -> dict[str, Any]:
    if not (body.email or body.domain or body.workspace):
        raise HTTPException(
            status_code=422,
            detail="Provide at least one of 'email', 'domain', or 'workspace'.",
        )
    return _resolve_tenant_lookup(body)


@app.get("/v1/evals/run")
def get_evals_run() -> dict[str, Any]:
    return run_eval_suite()


# ---------------------------------------------------------------------------
# WebSocket /ws/voice-guard — Streaming Turn-by-Turn Guardrail Socket
# ---------------------------------------------------------------------------


@app.websocket("/ws/voice-guard")
async def ws_voice_guard(websocket: WebSocket) -> None:
    await websocket.accept()
    turn_seq = 0
    try:
        while True:
            raw = await websocket.receive_json()
            if not isinstance(raw, dict):
                await websocket.send_json(
                    {"type": "error", "error": "Expected JSON object frame."}
                )
                continue

            if raw.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
                continue

            turn_seq += 1
            turn_id = raw.get("turn_id", turn_seq)
            call_id = raw.get("call_id")

            t0 = time.perf_counter()
            try:
                parsed = VoiceGuardRequestModel.model_validate(raw)
                decision = evaluate_voice_guard(parsed.model_dump())
            except Exception as exc:
                await websocket.send_json(
                    {
                        "type": "error",
                        "turn_id": turn_id,
                        "error": str(exc),
                    }
                )
                continue

            latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)
            response_frame: dict[str, Any] = {
                "type": "guard_verdict",
                "turn_id": turn_id,
                "allowed": decision["allowed"],
                "verdict": decision["verdict"],
                "blocked_by": decision["blocked_by"],
                "required_response_prefix": decision["required_response_prefix"],
                "normalized_utterance": decision["tts_result"]["normalized"],
                "tts_result": decision["tts_result"],
                "latency_ms": latency_ms,
            }
            if call_id is not None:
                response_frame["call_id"] = call_id
            await websocket.send_json(response_frame)
    except WebSocketDisconnect:
        return
