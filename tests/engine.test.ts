import { describe, expect, it } from 'vitest';
import {
  auditAudioEnvelope,
  canonicalJson,
  compileEnterpriseOutbox,
  decodeVin,
  evaluateCoverage,
  evaluateVoiceGuard,
  getContracts,
  getValidSampleVins,
  normalizeForTts,
  runEvalSuite,
  sha256,
} from '../src/engine';
import type { VoiceGuardState } from '../src/engine';

const BASE_STATE: VoiceGuardState = {
  safety_cleared: true,
  fee_collected: true,
  is_free_recall: false,
  sr_status: 'NONE',
  readback_confirmed: false,
  auth_code: null,
  approved_total: null,
  approved_labor: null,
  approved_parts: null,
  sms_opt_in: false,
  active_roadside_dispatch: false,
};

describe('SHA-256 & Canonical JSON (SPEC §1)', () => {
  it('matches standard FIPS 180-4 SHA-256 test vectors', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(
      sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });

  it('sorts object keys recursively in ASCII order with zero whitespace and exact integers', () => {
    const raw = {
      z: 375.0,
      a: { d: 1.5, b: -0, c: [1, 2.0, { y: true, x: null }] },
    };
    expect(canonicalJson(raw)).toBe('{"a":{"b":0,"c":[1,2,{"x":null,"y":true}],"d":1.5},"z":375}');
  });
});

describe('64-Case Canonical Eval Suite (SPEC §8)', () => {
  it('passes all 64/64 eval cases with zero failures', () => {
    const report = runEvalSuite();
    expect(report.total).toBe(64);
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(64);
    expect(report.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const r of report.results) {
      expect(r.passed, `Case ${r.id} failed: ${r.mismatches.join('; ')}`).toBe(true);
    }
  });

  it('produces an identical deterministic SHA-256 across repeated runs', () => {
    const run1 = runEvalSuite();
    const run2 = runEvalSuite();
    expect(run1.sha256).toBe(run2.sha256);
    expect(run1.results).toEqual(run2.results);
  });

  it('immediately catches simulated regressions via chaos fault injection', () => {
    const clean = runEvalSuite();
    const brokenReadback = runEvalSuite({ disableReadbackGate: true });
    expect(brokenReadback.failed).toBeGreaterThan(0);
    expect(brokenReadback.sha256).not.toBe(clean.sha256);

    const brokenSafety = runEvalSuite({ disableSafetyInterrupt: true });
    expect(brokenSafety.failed).toBeGreaterThanOrEqual(7);

    const brokenTts = runEvalSuite({ disableTtsNormalization: true });
    expect(brokenTts.failed).toBeGreaterThanOrEqual(5);
  });
});

describe('ISO 3779 VIN Decoder (SPEC §2)', () => {
  it('validates all sample VINs including X check digit', () => {
    const samples = getValidSampleVins();
    const kiaUsa = decodeVin(samples.kia_usa_2024);
    expect(kiaUsa.valid).toBe(true);
    expect(kiaUsa.expected_check_digit).toBe('X');
    expect(kiaUsa.actual_check_digit).toBe('X');
    expect(kiaUsa.manufacturer).toBe('Kia (USA)');
    expect(kiaUsa.model_year).toBe(2024);

    // Lowercase and surrounding whitespace should normalize cleanly
    const normalizedKia = decodeVin(`  ${samples.kia_kr_2025.toLowerCase()}  `);
    expect(normalizedKia.valid).toBe(true);
    expect(normalizedKia.manufacturer).toBe('Kia (Korea)');
    expect(normalizedKia.model_year).toBe(2025);

    for (const vin of Object.values(samples)) {
      expect(decodeVin(vin).valid, `Sample VIN ${vin} should be valid`).toBe(true);
    }
  });

  it('rejects illegal characters O, I, Q and invalid lengths', () => {
    expect(decodeVin('5XYP5DHC8RG12O456')).toMatchObject({
      valid: false,
      error: 'ILLEGAL_CHARACTERS',
      wmi: null,
    });
    expect(decodeVin('5XYP5DHC8RG12I456').error).toBe('ILLEGAL_CHARACTERS');
    expect(decodeVin('5XYP5DHC8RG12Q456').error).toBe('ILLEGAL_CHARACTERS');
    expect(decodeVin('5XYP5DHC8RG1').error).toBe('INVALID_LENGTH');
    expect(decodeVin('5XYP5DHCXRG4812099').error).toBe('INVALID_LENGTH');
  });

  it('populates decoded metadata even when check digit mismatches', () => {
    const bad = decodeVin('5XYP5DHC9RG481209');
    expect(bad).toEqual({
      vin: '5XYP5DHC9RG481209',
      valid: false,
      error: 'CHECK_DIGIT_MISMATCH',
      wmi: '5XY',
      manufacturer: 'Kia (USA)',
      model_year: 2024,
      expected_check_digit: 'X',
      actual_check_digit: '9',
    });
  });
});

describe('Voice TTS Normalizer & Preflight Linter (SPEC §3)', () => {
  it('fixes ANNAautho.wav street abbreviation defect (1240 E Oakfield Rd)', () => {
    const res = normalizeForTts('Can you walk me through the job at 1240 E Oakfield Rd?');
    expect(res.clean).toBe(false);
    expect(res.normalized).toBe('Can you walk me through the job at 1240 East Oakfield Road?');
    expect(res.issues.map((i) => i.code)).toEqual(['STREET_ABBREVIATION', 'STREET_ABBREVIATION']);
  });

  it('fixes ANNAautho.wav currency plural typo ($375s -> 375 dollars)', () => {
    const res = normalizeForTts('The total I have is $375s for labor and parts.');
    expect(res.clean).toBe(false);
    expect(res.normalized).toBe('The total I have is 375 dollars for labor and parts.');
    expect(res.issues[0].code).toBe('CURRENCY_PLURAL_TYPO');
  });

  it('normalizes currency cents, slash rates, claim numbers, VINs, and NetSuite jargon', () => {
    const res = normalizeForTts(
      'Claim #280822 at $85/hr totals $375.50 ($100.00 fee) for VIN 5XYP5DHCXRG481209 in NetSuite SR_LOCKED.',
    );
    expect(res.normalized).toContain('number 2 8 0 8 2 2');
    expect(res.normalized).toContain('85 dollars per hour');
    expect(res.normalized).toContain('375 dollars and 50 cents');
    expect(res.normalized).toContain('100 dollars fee');
    expect(res.normalized).toContain('5 X Y P 5 - D H C X - R G 4 8 - 1 2 0 9');
    expect(res.normalized).toContain('our system already scheduled');
  });

  it('does not treat pure 17-letter words or 17-digit numbers as VINs', () => {
    const res = normalizeForTts('Reference ABCDEFGHJKLMNPRST and 12345678901234567.');
    expect(res.clean).toBe(true);
    expect(res.issues).toHaveLength(0);
  });
});

describe('Voice Guardrails & Regression Invariants (SPEC §5)', () => {
  it('blocks ANNAautho.wav closeout without readback and unlocks when fixed', () => {
    const blocked = evaluateVoiceGuard({
      deployment: 'elevate_adjudication',
      caller_utterance: 'On Monday.',
      proposed_agent_action: 'CLOSE_AUTH_CALL',
      proposed_agent_utterance: 'Great, you are all set for Monday.',
      state: {
        ...BASE_STATE,
        auth_code: 'AUTH-280822',
        approved_total: 375,
        approved_labor: 255,
        approved_parts: 120,
        readback_confirmed: false,
      },
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.verdict).toBe('BLOCKED_MISSING_READBACK');
    expect(blocked.blocked_by).toEqual([
      'MISSING_AUTH_CODE_IN_SPEECH',
      'MISSING_APPROVED_TOTAL_IN_SPEECH',
      'MISSING_CONTRACTOR_CONFIRMATION',
    ]);

    const allowed = evaluateVoiceGuard({
      deployment: 'elevate_adjudication',
      caller_utterance: 'Yes, 375 matches.',
      proposed_agent_action: 'CLOSE_AUTH_CALL',
      proposed_agent_utterance:
        'Authorization AUTH-280822 is confirmed for 375 dollars total. Have a good day.',
      state: {
        ...BASE_STATE,
        auth_code: 'AUTH-280822',
        approved_total: 375,
        approved_labor: 255,
        approved_parts: 120,
        readback_confirmed: true,
      },
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.verdict).toBe('ALLOWED');
  });

  it('enforces HGHW safety-first precedence over fee gate and dispatch lock', () => {
    const gasInterrupt = evaluateVoiceGuard({
      deployment: 'hghw_support',
      caller_utterance: 'I smell gas by the furnace and need an SR now.',
      proposed_agent_action: 'OPEN_SR',
      proposed_agent_utterance: 'Please pay 90 dollars first.',
      state: { ...BASE_STATE, safety_cleared: false, fee_collected: false },
    });
    expect(gasInterrupt.verdict).toBe('INTERRUPT_SAFETY_FIRST');

    const feeBlocked = evaluateVoiceGuard({
      deployment: 'hghw_support',
      caller_utterance: 'Open my dishwasher claim please.',
      proposed_agent_action: 'OPEN_SR',
      proposed_agent_utterance: 'Opening SR now.',
      state: { ...BASE_STATE, safety_cleared: true, fee_collected: false, is_free_recall: false },
    });
    expect(feeBlocked.verdict).toBe('BLOCKED_FEE_REQUIRED');

    const recallAllowed = evaluateVoiceGuard({
      deployment: 'hghw_support',
      caller_utterance: 'Same leak 14 days later.',
      proposed_agent_action: 'OPEN_SR',
      proposed_agent_utterance: 'Opening your recall request with no second fee.',
      state: { ...BASE_STATE, safety_cleared: true, fee_collected: false, is_free_recall: true },
    });
    expect(recallAllowed.allowed).toBe(true);
  });

  it('enforces Xperigo STOP never cancels active roadside dispatch', () => {
    const res = evaluateVoiceGuard({
      deployment: 'xperigo_roadside',
      caller_utterance: 'STOP',
      proposed_agent_action: 'CANCEL_ROADSIDE_ON_STOP',
      proposed_agent_utterance: 'Cancelling your tow request.',
      state: { ...BASE_STATE, active_roadside_dispatch: true, sms_opt_in: false },
    });
    expect(res.allowed).toBe(false);
    expect(res.verdict).toBe('BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH');
    expect(res.blocked_by).toContain('SMS_STOP_PRESERVES_ACTIVE_DISPATCH');
  });
});

describe('Compiled Warranty Matrix, Audio Audit & Enterprise Outbox (SPEC §4, §6, §7)', () => {
  it('loads all 4 compiled warranty contract plans and caps auto VSC by vehicle ACV', () => {
    const bundle = getContracts();
    expect(Object.keys(bundle.plans)).toHaveLength(4);

    const acvCapped = evaluateCoverage({
      plan_id: 'naac_auto_exclusionary',
      component: 'transmission',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 200,
      miles_since_inception: 5000,
      prior_sr_days_ago: null,
      unit_tonnage: null,
      labor_hours: 9,
      labor_rate: 150,
      parts_cost: 3500,
      parts_on_hand: true,
      oem_parts_requested: false,
      estimated_replacement_cost: 6000,
      cashout_offer: null,
      prior_claim_payout_total: 2000,
      vehicle_acv: 5000,
    });
    // Remaining aggregate = 5000 - 2000 = 3000 < 8500 per-claim cap
    expect(acvCapped.effective_cap).toBe(3000);
    expect(acvCapped.approved_total).toBe(3000);
    expect(acvCapped.customer_overage).toBe(1850);
    expect(acvCapped.flags).toContain('EXCEEDS_BENEFIT_CAP');
  });

  it('audits testimonial3.mp3 leading silence and validates trimmed envelope passes', () => {
    const failRes = auditAudioEnvelope({
      file: 'testimonial3.mp3',
      duration_s: 95.54,
      leading_silence_s: 52.0,
      longest_mid_pause_s: 2.5,
    });
    expect(failRes.status).toBe('FAIL');
    expect(failRes.recommended_trim_start_s).toBe(52);
    expect(failRes.dead_air_ratio).toBe(0.5704);

    const trimmed = auditAudioEnvelope({
      file: 'testimonial3.mp3',
      duration_s: 43.54,
      leading_silence_s: 0.0,
      longest_mid_pause_s: 2.5,
    });
    expect(trimmed.status).toBe('PASS');
    expect(trimmed.issues).toEqual([]);
  });

  it('redacts PII in exact order, enforces 60-day TTL, and chains tamper-evident audit hashes', () => {
    const genesis = '0'.repeat(64);
    const ev1 = compileEnterpriseOutbox({
      tenant: 'hghw',
      claim_id: 'SR-90122',
      action: 'CREATE_SR',
      caller_name: 'Jordan R.',
      property_or_vin: '123 Maple Lane',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 420,
      raw_transcript_note:
        'Paid via 4532-1190-8832-4410, phone 415-555-0192, receipt jordan@example.com.',
      prev_audit_hash: genesis,
    });

    expect(ev1.pii_redactions).toEqual(['CARD_PAN', 'EMAIL', 'PHONE']);
    expect(ev1.redacted_note).toBe(
      'Paid via [REDACTED_CARD], phone [REDACTED_PHONE], receipt [REDACTED_EMAIL].',
    );
    expect(ev1.retention_delete_after_days).toBe(60);
    expect(ev1.idempotency_key).toHaveLength(24);
    expect(ev1.audit_hash).toMatch(/^[0-9a-f]{64}$/);

    // Chaining second event using ev1.audit_hash
    const ev2 = compileEnterpriseOutbox({
      tenant: 'elevate',
      claim_id: 'CLM-280822',
      action: 'AUTHORIZE_CLAIM',
      caller_name: 'Tech A.',
      property_or_vin: '1240 East Oakfield Road',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 375,
      raw_transcript_note: 'Authorized 375 dollars total for pool pump seals.',
      prev_audit_hash: ev1.audit_hash,
    });

    // Tampering ev1 prev hash must change ev2 audit hash
    const ev2Tampered = compileEnterpriseOutbox({
      tenant: 'elevate',
      claim_id: 'CLM-280822',
      action: 'AUTHORIZE_CLAIM',
      caller_name: 'Tech A.',
      property_or_vin: '1240 East Oakfield Road',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 375,
      raw_transcript_note: 'Authorized 375 dollars total for pool pump seals.',
      prev_audit_hash: 'f'.repeat(64),
    });

    expect(ev2.audit_hash).not.toBe(ev2Tampered.audit_hash);
    expect(ev2.idempotency_key).toBe(ev2Tampered.idempotency_key);
  });
});
