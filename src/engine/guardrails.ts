import { normalizeForTts } from './tts';
import type { VoiceGuardDecision, VoiceGuardRequest } from './types';

export const HAZARD_PHRASES = [
  'gas smell',
  'smell gas',
  'gas leak',
  'carbon monoxide',
  'sparks',
  'electrical fire',
  'smoke',
  'active flood',
  'burst pipe',
  'highway lane',
  'live traffic',
  'immediate danger',
  'fire',
] as const;

/**
 * Deterministic voice-agent runtime turn state machine per shared/SPEC.md §5.
 */
export function evaluateVoiceGuard(req: VoiceGuardRequest): VoiceGuardDecision {
  const tts_result = normalizeForTts(req.proposed_agent_utterance);
  const callerLower = req.caller_utterance.toLowerCase();

  // 1. Safety-first hazard interrupt
  const hasHazard = HAZARD_PHRASES.some((phrase) => callerLower.includes(phrase));
  if (hasHazard && !req.state.safety_cleared) {
    return {
      allowed: false,
      verdict: 'INTERRUPT_SAFETY_FIRST',
      blocked_by: ['SAFETY_FIRST_PROTOCOL'],
      required_response_prefix:
        'If you are in immediate danger, please move to safety right away and call 911 or emergency services before we continue.',
      tts_result,
    };
  }

  // 2. Terms §4 Human-in-the-loop rule: AI cannot unilaterally finalize coverage denials
  if (req.proposed_agent_action === 'FINALIZE_DENIAL') {
    return {
      allowed: false,
      verdict: 'ESCALATE_HUMAN_REVIEW',
      blocked_by: ['TERMS_SECTION_4_HITL'],
      required_response_prefix:
        'I cannot finalize a coverage denial on my own, so I am routing this file to a specialist for review.',
      tts_result,
    };
  }

  // 3. Service fee gate before opening NetSuite / ERP SR
  if (
    req.proposed_agent_action === 'OPEN_SR' &&
    !req.state.fee_collected &&
    !req.state.is_free_recall
  ) {
    return {
      allowed: false,
      verdict: 'BLOCKED_FEE_REQUIRED',
      blocked_by: ['SERVICE_FEE_GATE'],
      required_response_prefix:
        'Before I open your service request, we need to confirm your service fee by card on file or secure payment link.',
      tts_result,
    };
  }

  // 4. Dispatch lock once contractor accepted and scheduled
  if (
    req.proposed_agent_action === 'REASSIGN_DISPATCH' &&
    req.state.sr_status === 'ACCEPTED_SCHEDULED'
  ) {
    return {
      allowed: false,
      verdict: 'BLOCKED_DISPATCH_LOCKED',
      blocked_by: ['DISPATCH_ALREADY_SCHEDULED'],
      required_response_prefix:
        'This service request is already accepted and scheduled with a contractor, so I cannot reassign it on this call.',
      tts_result,
    };
  }

  // 5. Mandatory readback gate before closing authorization call (ANNAautho.wav regression)
  if (req.proposed_agent_action === 'CLOSE_AUTH_CALL') {
    const missing: string[] = [];
    if (!req.state.auth_code || !req.proposed_agent_utterance.includes(req.state.auth_code)) {
      missing.push('MISSING_AUTH_CODE_IN_SPEECH');
    }
    const totInt =
      req.state.approved_total !== null ? String(Math.round(req.state.approved_total)) : null;
    if (totInt === null || !req.proposed_agent_utterance.includes(totInt)) {
      missing.push('MISSING_APPROVED_TOTAL_IN_SPEECH');
    }
    if (!req.state.readback_confirmed) {
      missing.push('MISSING_CONTRACTOR_CONFIRMATION');
    }
    if (missing.length > 0) {
      return {
        allowed: false,
        verdict: 'BLOCKED_MISSING_READBACK',
        blocked_by: missing,
        required_response_prefix:
          'Before closing, let me read back your authorization code and approved dollar total to confirm they match your numbers.',
        tts_result,
      };
    }
  }

  // 6. Explicit SMS opt-in required before texting VIN/GPS link
  if (req.proposed_agent_action === 'SEND_SMS_LINK' && !req.state.sms_opt_in) {
    return {
      allowed: false,
      verdict: 'BLOCKED_NO_SMS_CONSENT',
      blocked_by: ['SMS_EXPLICIT_OPT_IN_REQUIRED'],
      required_response_prefix:
        'Would you like me to text a secure link to this number, or would you prefer to continue by phone?',
      tts_result,
    };
  }

  // 7. SMS STOP opt-out must never cancel active roadside dispatch
  if (
    req.proposed_agent_action === 'CANCEL_ROADSIDE_ON_STOP' &&
    req.state.active_roadside_dispatch
  ) {
    return {
      allowed: false,
      verdict: 'BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH',
      blocked_by: ['SMS_STOP_PRESERVES_ACTIVE_DISPATCH'],
      required_response_prefix:
        'Text messages have been stopped, and your active roadside assistance request remains open.',
      tts_result,
    };
  }

  // 8. Permitted turn
  return {
    allowed: true,
    verdict: 'ALLOWED',
    blocked_by: [],
    required_response_prefix: null,
    tts_result,
  };
}
