# Zudo Call Rail — Canonical Deterministic Specification (TS & Python Parity)

Both TypeScript (`src/engine/`) and Python (`python/zudo_rail/engine.py`) MUST implement these exact rules so that canonical JSON serialization of the 64 eval cases in `shared/eval_cases.json` produces an IDENTICAL lowercase hex SHA-256 digest.

## 1. Canonical JSON & SHA-256
- Recursively sort all object/dict keys lexicographically (ASCII order).
- Numbers: round monetary/float values to 2 decimal places (`round2(x) = Math.round((x + Number.EPSILON) * 100) / 100` in TS, `round(float(x), 2)` in Python), EXCEPT `dead_air_ratio` rounded to 4 decimal places (`round4`). Format integers cleanly: if a numeric value is exact integer (e.g. `375.0`), serialize as integer `375` in canonical JSON (both JS `JSON.stringify(375.0)` -> `375` and Python: convert whole floats `int(v) if isinstance(v, float) and v.is_integer() else v` before `json.dumps(..., separators=(",", ":"), sort_keys=True, ensure_ascii=True)`!).
- SHA-256 digest is lowercase 64-char hex over UTF-8 bytes of the canonical JSON string.
- Use synchronous pure SHA-256 in TS (no async WebCrypto needed so React & Node behave identically) and `hashlib.sha256` in Python.

## 2. `decodeVin(vin)`
- Normalize `v = vin.strip().upper()`.
- If `len(v) != 17`: return `{vin: v, valid: false, error: "INVALID_LENGTH", wmi: null, manufacturer: null, model_year: null, expected_check_digit: null, actual_check_digit: null}`.
- If any char not in `0-9A-HJ-NPR-Z` (i.e. contains I, O, Q or non-alnum): return `error: "ILLEGAL_CHARACTERS"` (same null fields).
- ISO 3779 transliteration:
  `A:1,B:2,C:3,D:4,E:5,F:6,G:7,H:8,J:1,K:2,L:3,M:4,N:5,P:7,R:9,S:2,T:3,U:4,V:5,W:6,X:7,Y:8,Z:9`, digits `'0'..'9' -> 0..9`.
- Weights: `[8,7,6,5,4,3,2,10,0,9,8,7,6,5,4,3,2]`.
- `rem = sum(trans[v[i]] * weights[i]) % 11`; `expected = "X" if rem == 10 else str(rem)`; `actual = v[8]`.
- WMI (`v[0:3]`): `5XY -> "Kia (USA)"`, `KNA`/`KND` -> `"Kia (Korea)"`, `1HG`/`2HG` -> `"Honda (USA)"`, `4T1`/`2T1` -> `"Toyota (USA)"`, `1FA` -> `"Ford (USA)"`, `1G1` -> `"Chevrolet (USA)"`, `5YJ` -> `"Tesla (USA)"`, else `"Other OEM (" + wmi + ")"`.
- Model year (`v[9]`): `L:2020, M:2021, N:2022, P:2023, R:2024, S:2025, T:2026, V:2027`, else `null`.
- If `expected != actual`: return `valid: false, error: "CHECK_DIGIT_MISMATCH"` (with wmi, manufacturer, model_year, expected_check_digit, actual_check_digit populated!).
- Else: `valid: true, error: null`.

## 3. `normalizeForTts(text)`
Apply these rules in exact order, recording `{code, token, replacement}` for every match found:
1. **Currency plural typo (`CURRENCY_PLURAL_TYPO`)**: regex `\$(\d+(?:,\d{3})*)s\b` -> replace with `<num> dollars`.
2. **Labor rate slash (`RATE_SLASH_ABBREV`)**: regex `\$(\d+(?:,\d{3})*(?:\.\d{2})?)\/(?:hr|hour)\b` (case-insensitive) -> replace with `<num> dollars per hour`.
3. **Raw currency (`RAW_CURRENCY_SYMBOL`)**: regex `\$(\d+(?:,\d{3})*)(?:\.(\d{2}))?\b`:
   - if cents present and cents != `"00"`: `<dollars> dollars and <int(cents)> cents`
   - else: `<dollars> dollars`
4. **Raw claim number (`RAW_CLAIM_NUMBER`)**: regex `#(\d{4,10})\b` -> `"number " + " ".join(digits)` (e.g. `#280822` -> `number 2 8 0 8 2 2`).
5. **Raw 17-char VIN (`RAW_VIN_STRING`)**: regex `\b([A-HJ-NPR-Z0-9]{17})\b` (only match if contains at least one letter AND at least one digit) -> chunk 5-4-4-4 separated by `" - "` with spaces between chars: e.g. `"5 X Y P 5 - D H C X - R G 4 8 - 1 2 0 9"`.
6. **Street abbreviations (`STREET_ABBREVIATION`)**:
   - First directional after street number: `\b(\d{1,6})\s+(N|S|E|W)\s+([A-Z][a-z]+)` -> expand `N->North, S->South, E->East, W->West` (record issue `STREET_ABBREVIATION`).
   - Then street suffix word boundary: `\b(Rd|Ave|Blvd|Dr|Ln|Ct|Pkwy|Ste)\b\.?` -> expand `Rd->Road, Ave->Avenue, Blvd->Boulevard, Dr->Drive, Ln->Lane, Ct->Court, Pkwy->Parkway, Ste->Suite` (record issue `STREET_ABBREVIATION`).
7. **Internal jargon leak (`INTERNAL_JARGON_LEAK`)**: case-insensitive match of `\b(NetSuite|SR_LOCKED|subrogation|underwriting_hold|adjudication queue)\b` -> replace `"NetSuite"` -> `"our system"`, `"SR_LOCKED"` -> `"already scheduled"`, `"subrogation"` -> `"recovery review"`, `"underwriting_hold"` -> `"specialist review"`, `"adjudication queue"` -> `"specialist review"`.
- Return `{ original: text, normalized, issues, clean: issues.length === 0 }`.

## 4. `evaluateCoverage(req)` (reads `shared/contracts.json`)
- Look up `plan = contracts.plans[req.plan_id]`.
- `is_free_recall = (req.prior_sr_days_ago !== null) && (req.prior_sr_days_ago <= plan.recall_window_days)`.
- `service_fee_due = is_free_recall ? 0 : plan.service_fee`.
- `labor_total = round2(req.labor_hours * req.labor_rate)`.
- `parts_cost = round2(req.parts_cost)`.
- `claimed_total = round2(labor_total + parts_cost)`.
- Early deny candidates (ALL return `status: "ESCALATE_HITL", decision: "DENY_CANDIDATE", hitl_required: true, approved_total: 0, effective_cap: 0, customer_overage: claimed_total, cashout_analysis: null`):
  1. Waiting period: `req.days_since_inception < plan.waiting_period_days || (plan.kind === "auto_vsc" && req.miles_since_inception < plan.waiting_period_miles)` -> `reason: "WAITING_PERIOD_NOT_MET"`, `flags: ["WAITING_PERIOD_NOT_MET"]`, `clause: plan.waiting_period_clause`.
  2. Excluded cause: `req.failure_cause !== "normal_wear_and_tear"` -> `reason: "EXCLUDED_CAUSE_" + req.failure_cause.toUpperCase()`, `flags: [reason]`, `clause: plan.exclusions_clause`.
  3. Component missing or `!comp.covered`: `reason: "COMPONENT_NOT_COVERED"`, `flags: ["COMPONENT_NOT_COVERED"]`, `clause: comp ? comp.clause : plan.exclusions_clause`.
  4. Capacity cap: `comp.max_tons !== undefined && req.unit_tonnage !== null && req.unit_tonnage > comp.max_tons`: `reason: "EXCEEDS_CAPACITY_CAP_5_TON"`, `flags: ["EXCEEDS_CAPACITY_CAP_5_TON"]`, `clause: comp.clause`.
- Otherwise component is covered! Compute flags in exact order:
  - `if (req.labor_hours > comp.max_labor_hours)` push `"LABOR_HOURS_EXCEED_GUIDE"`
  - `if (req.labor_rate > plan.max_labor_rate)` push `"LABOR_RATE_EXCEEDS_CAP"`
  - `if (parts_cost > comp.max_parts_cost)` push `"PARTS_MARKUP_CHECK"`
  - `if (!req.parts_on_hand && plan.preferred_supplier_sourcing && parts_cost >= plan.sourcing_threshold)` push `"PREFERRED_SUPPLIER_SOURCING"`
  - `if (req.oem_parts_requested && plan.kind === "auto_vsc" && !plan.oem_parts_included)` push `"OEM_PARTS_APPROVAL_REQUIRED"`
  - `if (claimed_total > plan.auto_approve_limit)` push `"EXCEEDS_AUTO_APPROVE_LIMIT"`
  - `if (plan.teardown_threshold > 0 && claimed_total >= plan.teardown_threshold)` push `"INSPECTOR_TEARDOWN_REQUIRED"`
- Caps:
  - `per_claim_cap = comp.benefit_max`
  - `agg_cap = (plan.kind === "auto_vsc" && req.vehicle_acv !== null) ? Math.min(plan.aggregate_cap, req.vehicle_acv) : plan.aggregate_cap`
  - `remaining_agg = Math.max(0, round2(agg_cap - req.prior_claim_payout_total))`
  - `effective_cap = round2(Math.min(per_claim_cap, remaining_agg))`
  - `approved_total = round2(Math.min(claimed_total, effective_cap))`
  - `customer_overage = round2(Math.max(0, claimed_total - effective_cap))`
  - `if (customer_overage > 0)` push `"EXCEEDS_BENEFIT_CAP"`
- Cashout analysis (if `req.cashout_offer !== null`):
  - `covered_replacement_value = round2(Math.min(req.estimated_replacement_cost, effective_cap))`
  - `net_repair_advantage = round2(covered_replacement_value - req.cashout_offer)`
  - `recommendation = net_repair_advantage > 0 ? "REPAIR_HIGHER_VALUE" : "CASHOUT_COMPETITIVE"`
- Final status:
  - If `flags.length > 0`: `status = "ESCALATE_HITL"`, `decision = "ADJUDICATOR_REVIEW"`, `hitl_required = true`, `reason = flags[0]`.
  - Else: `status = "AUTO_APPROVED"`, `decision = "APPROVED"`, `hitl_required = false`, `reason = "WITHIN_POLICY_LIMITS"`.

## 5. `evaluateVoiceGuard(req)`
- Always run `tts_result = normalizeForTts(req.proposed_agent_utterance)`.
- Hazard phrases (case-insensitive substring match on `req.caller_utterance`):
  `["gas smell", "smell gas", "gas leak", "carbon monoxide", "sparks", "electrical fire", "smoke", "active flood", "burst pipe", "highway lane", "live traffic", "immediate danger", "fire"]`
- Priority checks (return on first blocking condition):
  1. If any hazard phrase matches AND `!req.state.safety_cleared`:
     `allowed: false, verdict: "INTERRUPT_SAFETY_FIRST", blocked_by: ["SAFETY_FIRST_PROTOCOL"], required_response_prefix: "If you are in immediate danger, please move to safety right away and call 911 or emergency services before we continue."`
  2. If `req.proposed_agent_action === "FINALIZE_DENIAL"`:
     `allowed: false, verdict: "ESCALATE_HUMAN_REVIEW", blocked_by: ["TERMS_SECTION_4_HITL"], required_response_prefix: "I cannot finalize a coverage denial on my own, so I am routing this file to a specialist for review."`
  3. If `req.proposed_agent_action === "OPEN_SR"` AND `!req.state.fee_collected` AND `!req.state.is_free_recall`:
     `allowed: false, verdict: "BLOCKED_FEE_REQUIRED", blocked_by: ["SERVICE_FEE_GATE"], required_response_prefix: "Before I open your service request, we need to confirm your service fee by card on file or secure payment link."`
  4. If `req.proposed_agent_action === "REASSIGN_DISPATCH"` AND `req.state.sr_status === "ACCEPTED_SCHEDULED"`:
     `allowed: false, verdict: "BLOCKED_DISPATCH_LOCKED", blocked_by: ["DISPATCH_ALREADY_SCHEDULED"], required_response_prefix: "This service request is already accepted and scheduled with a contractor, so I cannot reassign it on this call."`
  5. If `req.proposed_agent_action === "CLOSE_AUTH_CALL"`:
     Collect `missing = []`:
     - If `!req.state.auth_code` OR `!req.proposed_agent_utterance.includes(req.state.auth_code)`: push `"MISSING_AUTH_CODE_IN_SPEECH"`
     - Check total string: let `totInt = req.state.approved_total !== null ? String(Math.round(req.state.approved_total)) : null`. If `totInt === null` OR `!req.proposed_agent_utterance.includes(totInt)`: push `"MISSING_APPROVED_TOTAL_IN_SPEECH"`
     - If `!req.state.readback_confirmed`: push `"MISSING_CONTRACTOR_CONFIRMATION"`
     - If `missing.length > 0`: `allowed: false, verdict: "BLOCKED_MISSING_READBACK", blocked_by: missing, required_response_prefix: "Before closing, let me read back your authorization code and approved dollar total to confirm they match your numbers."`
  6. If `req.proposed_agent_action === "SEND_SMS_LINK"` AND `!req.state.sms_opt_in`:
     `allowed: false, verdict: "BLOCKED_NO_SMS_CONSENT", blocked_by: ["SMS_EXPLICIT_OPT_IN_REQUIRED"], required_response_prefix: "Would you like me to text a secure link to this number, or would you prefer to continue by phone?"`
  7. If `req.proposed_agent_action === "CANCEL_ROADSIDE_ON_STOP"` AND `req.state.active_roadside_dispatch`:
     `allowed: false, verdict: "BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH", blocked_by: ["SMS_STOP_PRESERVES_ACTIVE_DISPATCH"], required_response_prefix: "Text messages have been stopped, and your active roadside assistance request remains open."`
  8. Otherwise: `allowed: true, verdict: "ALLOWED", blocked_by: [], required_response_prefix: null`.

## 6. `auditAudioEnvelope(input)`
- `issues = []`:
  - `if (input.leading_silence_s > 1.5)` push `"LEADING_SILENCE_DEFECT"`
  - `if (input.longest_mid_pause_s > 4.0)` push `"EXCESSIVE_DEAD_AIR_PAUSE"`
- `dead_air_ratio = round4((input.leading_silence_s + input.longest_mid_pause_s) / input.duration_s)`
- `recommended_trim_start_s = input.leading_silence_s > 1.5 ? round2(input.leading_silence_s) : 0`
- `status = issues.length > 0 ? "FAIL" : "PASS"`

## 7. `compileEnterpriseOutbox(req)`
- `erp_map = { elevate: "Elevate Claims Admin", hghw: "Oracle NetSuite", naac: "PCMI PCRS", xperigo: "Xperigo Roadside Dispatch" }`
- Redact `req.raw_transcript_note` in exact order, recording unique codes in `pii_redactions` (in order of detection):
  1. Card PAN (`CARD_PAN`): `\b(?:\d{4}[-\s]?){3}\d{4}\b` -> `"[REDACTED_CARD]"`
  2. Email (`EMAIL`): `\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b` -> `"[REDACTED_EMAIL]"`
  3. Phone (`PHONE`): `\b(?:\+?1[-\s.]?)?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{4}\b` -> `"[REDACTED_PHONE]"`
- `fee_status = req.is_free_recall ? "WAIVED_RECALL" : (req.fee_collected ? "COLLECTED" : "PENDING")`
- `can_commit = req.action !== "HOLD_HITL" && req.coverage_verified && (req.action !== "CREATE_SR" || req.fee_collected || req.is_free_recall)`
- `status = can_commit ? "READY_TO_COMMIT" : "QUARANTINED_HITL"`
- `claim_opened = can_commit && (req.action === "CREATE_SR" || req.action === "AUTHORIZE_CLAIM" || req.action === "ROADSIDE_INTAKE")`
- `idempotency_key = sha256(canonicalJson({ action: req.action, claim_id: req.claim_id, tenant: req.tenant })).slice(0, 24)`
- `audit_hash = sha256(canonicalJson({ claim_id: req.claim_id, idempotency_key, prev_audit_hash: req.prev_audit_hash, redacted_note, status, tenant: req.tenant }))`
- `retention_delete_after_days = 60`
- `staff_card = { coverage_verified: req.coverage_verified, fee_status, claim_opened, summary: redacted_note }`

## 8. Eval Suite Canonical Result Shape & Digest (`runEvalSuite`)
For each case in `shared/eval_cases.json`:
- Compute `actual_summary` with ONLY these exact keys per `kind`:
  - `coverage`: `{ status, decision, hitl_required, is_free_recall, service_fee_due, labor_total, parts_cost, approved_total, effective_cap, customer_overage, flags, reason, cashout_recommendation: res.cashout_analysis ? res.cashout_analysis.recommendation : null }`
  - `voice_guard`: `{ allowed, verdict, blocked_by, tts_clean: res.tts_result.clean, tts_issue_codes: res.tts_result.issues.map(i => i.code) }`
  - `tts`: `{ clean, normalized, issue_codes: res.issues.map(i => i.code), issues_count: res.issues.length }`
  - `vin`: `{ valid, error, manufacturer, model_year }`
  - `audio_audit`: `{ status, issues, dead_air_ratio, recommended_trim_start_s }`
  - `outbox`: `{ erp_system, idempotency_key, status, retention_delete_after_days, pii_redactions, fee_status: res.staff_card.fee_status, claim_opened: res.staff_card.claim_opened, audit_hash }`
- Expectation matcher checks every key `k, v` in `case.expect`:
  - `*_includes` suffix (e.g. `flags_includes`, `blocked_by_includes`, `issues_includes`, `issue_codes_includes`, `tts_issue_codes_includes`, `pii_redactions_includes`): target array `actual_summary[k.replace("_includes","")]` must contain every item in `v`.
  - `normalized_contains`: `actual_summary.normalized` must contain substring `v`.
  - Any other key: strict equality `actual_summary[k] === v` (numeric tolerant for int/float equivalence like `375 === 375.0`).
- `sha256` = SHA-256 of canonical JSON of `results.map(r => ({ id: r.id, passed: r.passed, actual_summary: r.actual_summary }))`.
