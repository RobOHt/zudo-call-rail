import { canonicalJson, sha256 } from './sha256';
import type { OutboxRequest, OutboxResult } from './types';

const ERP_MAP: Record<OutboxRequest['tenant'], string> = {
  elevate: 'Elevate Claims Admin',
  hghw: 'Oracle NetSuite',
  naac: 'PCMI PCRS',
  xperigo: 'Xperigo Roadside Dispatch',
};

const CARD_PAN_RE = /\b(?:\d{4}[-\s]?){3}\d{4}\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /\b(?:\+?1[-\s.]?)?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{4}\b/g;

/**
 * Idempotent enterprise ERP write-back compiler with PII redaction,
 * 60-day retention policy, and tamper-evident SHA-256 audit hash chaining per shared/SPEC.md §7.
 */
export function compileEnterpriseOutbox(req: OutboxRequest): OutboxResult {
  const erp_system = ERP_MAP[req.tenant];
  const pii_redactions: string[] = [];

  let redacted_note = req.raw_transcript_note;

  // 1. Card PAN
  let cardMatched = false;
  redacted_note = redacted_note.replace(CARD_PAN_RE, () => {
    cardMatched = true;
    return '[REDACTED_CARD]';
  });
  if (cardMatched) {
    pii_redactions.push('CARD_PAN');
  }

  // 2. Email
  let emailMatched = false;
  redacted_note = redacted_note.replace(EMAIL_RE, () => {
    emailMatched = true;
    return '[REDACTED_EMAIL]';
  });
  if (emailMatched) {
    pii_redactions.push('EMAIL');
  }

  // 3. Phone
  let phoneMatched = false;
  redacted_note = redacted_note.replace(PHONE_RE, () => {
    phoneMatched = true;
    return '[REDACTED_PHONE]';
  });
  if (phoneMatched) {
    pii_redactions.push('PHONE');
  }

  const fee_status: OutboxResult['staff_card']['fee_status'] = req.is_free_recall
    ? 'WAIVED_RECALL'
    : req.fee_collected
      ? 'COLLECTED'
      : 'PENDING';

  const can_commit =
    req.action !== 'HOLD_HITL' &&
    req.coverage_verified &&
    (req.action !== 'CREATE_SR' || req.fee_collected || req.is_free_recall);

  const status: OutboxResult['status'] = can_commit ? 'READY_TO_COMMIT' : 'QUARANTINED_HITL';

  const claim_opened =
    can_commit &&
    (req.action === 'CREATE_SR' ||
      req.action === 'AUTHORIZE_CLAIM' ||
      req.action === 'ROADSIDE_INTAKE');

  const idempotency_key = sha256(
    canonicalJson({
      action: req.action,
      claim_id: req.claim_id,
      tenant: req.tenant,
    }),
  ).slice(0, 24);

  const audit_hash = sha256(
    canonicalJson({
      claim_id: req.claim_id,
      idempotency_key,
      prev_audit_hash: req.prev_audit_hash,
      redacted_note,
      status,
      tenant: req.tenant,
    }),
  );

  return {
    erp_system,
    idempotency_key,
    status,
    retention_delete_after_days: 60,
    redacted_note,
    pii_redactions,
    staff_card: {
      coverage_verified: req.coverage_verified,
      fee_status,
      claim_opened,
      summary: redacted_note,
    },
    audit_hash,
  };
}
