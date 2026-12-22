# Zudo Call Rail

Live workbench at [roboht.github.io/zudo-call-rail](https://roboht.github.io/zudo-call-rail/)

A forward-deployed verification workbench, compiled warranty contract matrix, voice-agent guardrail simulator, enterprise outbox compiler, and 64-case TypeScript and Python parity harness built from a live audit of [zudo.work](https://zudo.work/).

![Zudo Call Rail live workbench screenshot](docs/uat/01-forensics-live.png)

## Why I built this

While exploring Zudo's public product surface, case studies, demo reel, and live production call recordings, I measured three concrete runtime failure modes alongside a live website asset bug.

1. On the `zudo.work` homepage, the third Verified Call player (`testimonial3.mp3`, 95.54 seconds total) opens with 52.0 seconds of literal zero-amplitude digital silence before speech cuts in mid-sentence. Clicking Play starts at 0.0 seconds, so a visitor hears dead silence unless they scrub past 0:52. Nearby card copy also contains `"live like"` for `"lifelike"` and an inverted opening quote.
2. In Elevate Homescriptions' real dishwasher call (`dishwasherrepairorcashoutaud.mp3`, 176.26 seconds), asking what happens if repairs fail triggers a 23.0-second dead-air pause (`64.5s` to `87.5s`) while searching the warranty contract PDF, contrasting with the homepage 0.3-second response metric.
3. In Elevate Homescriptions' real contractor authorization call (`ANNAautho.wav`, Claim 280822, 128.06 seconds), Emma pauses 9.0 seconds (`83.5s` to `92.5s`) during coverage determination, mispronounces a street suffix (`Rd` as `ard`) and currency total (`$375` as `375s`), and attempts to end the call without reading back the approved dollar total or authorization code until the contractor interrupts to ask what total is on file.

Beyond those recordings, Zudo's case studies, Terms Section 4, Security page, Sign-in router, Status monitor, and November 26 2026 Xperigo Kia roadside SMS terms point to four core production invariants across home warranty, automotive VSC, and roadside deployments. Those are safety-first interruption before policy checks, service-fee gating with 30-day free recall waivers, mandatory human review before consequential denials or high-dollar claims, and explicit SMS opt-in where replying STOP never cancels an active tow dispatch.

## What is inside

| Module | What it does |
| --- | --- |
| Live `zudo.work` Audit | Renders the measured 96-bin RMS waveforms from Zudo's live call audio (numeric telemetry only, zero customer PII), simulates leading-silence and mid-call pause gates, previews the `95.54s` to `43.54s` trim patch, and includes a drop-in server-side tenant lookup replacing the hardcoded client-side workspace array on `/signin`. |
| Contract Compiler | Evaluates compiled Home Warranty (Elevate Homescriptions, Home Guard Home Warranty) and Automotive VSC (North American Auto Care Exclusionary and Powertrain) rules deterministically in under 2 ms with exact clause citations, 5-ton mini-split caps, 30-day and 1,000-mile waiting periods, 30-day free recall waivers, repair-versus-cashout math, and Terms Section 4 human escalation flags. |
| Voice Guardrails and TTS | Runs an interactive turn gatekeeper across four deployments (Elevate adjudication readback gate, HGHW safety and fee gates plus scheduled dispatch lock, NAAC auto VSC with an ISO 3779 17-character VIN check-digit decoder, and Xperigo roadside SMS consent and STOP guard), paired with a 7-stage TTS preflight normalizer playground. |
| ERP Outbox and SOC 2 | Compiles idempotent write-back records for Oracle NetSuite, Elevate Claims Admin, PCMI PCRS, and Xperigo Roadside Dispatch with a morning staff handoff card, automatic card PAN and contact PII redaction, 60-day retention tags, and a tamper-evident SHA-256 audit chain. |
| 64-Case Eval Suite | Executes 64 adversarial and regression scenarios across 8 categories directly in the browser with chaos fault-injection toggles and verifies byte-for-byte canonical JSON SHA-256 parity between TypeScript and Python. |
| Python FastAPI and MCP Service | Mirrors the entire engine in `python/zudo_rail/` behind a FastAPI and Uvicorn OpenAPI service, a streaming `/ws/voice-guard` WebSocket turn guardrail endpoint, a read-only stdio MCP server exposing 6 preflight tools, and a read-only live auditor script in `scripts/audit_live_zudo.py`. |

## Honest scope

This workbench covers the deterministic policy, contract-compilation, TTS preflight, readback-gating, outbox-redaction, and automated evaluation layers that sit around an LLM and telephony runtime. It does not connect to live SIP trunks, customer NetSuite or PCMI production credentials, or proprietary carrier underwriting tables, which are the harder parts of a live customer deployment.

## Verification and testing

All 64 shared evaluation cases in `shared/eval_cases.json` produce the exact same canonical SHA-256 digest (`293f7cdc103723d7a616646e217cc0a03ffc78128303eba8ad1f7f5801d79de3`) across both TypeScript and Python.

```bash
# TypeScript unit tests (18 tests, including all 64 eval cases and chaos checks)
npm test

# TypeScript canonical 64-case eval digest
npm run eval:ts

# Production frontend build
npm run build

# Python FastAPI REST + WebSocket + MCP + cross-language SHA-256 parity suite (11 tests)
PYTHONPATH=python python -m pytest -v python/tests/test_parity_and_api.py

# Run the FastAPI + WebSocket service locally
PYTHONPATH=python uvicorn zudo_rail.api:app --reload

# Run the read-only live public zudo.work auditor
python scripts/audit_live_zudo.py
```

## UAT screenshots

Captured directly from the live GitHub Pages deployment at [roboht.github.io/zudo-call-rail](https://roboht.github.io/zudo-call-rail/) during end-to-end browser testing.

- [01-forensics-live.png](docs/uat/01-forensics-live.png) — Live `zudo.work` call waveform audit and trim patch
- [02-contract-compiler.png](docs/uat/02-contract-compiler.png) — Sub-2ms compiled warranty matrix and repair-versus-cashout evaluator
- [03-voice-guardrails.png](docs/uat/03-voice-guardrails.png) — Elevate Claim 280822 readback gate, ISO 3779 VIN decoder, and TTS normalizer
- [04-erp-outbox.png](docs/uat/04-erp-outbox.png) — NetSuite morning staff card, PII redaction, and SHA-256 audit hash chain
- [05-eval-suite.png](docs/uat/05-eval-suite.png) — 64-case browser eval runner with canonical TS and Python SHA-256 parity
