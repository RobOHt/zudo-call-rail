import evalCasesJson from '../../shared/eval_cases.json';
import { auditAudioEnvelope } from './audioAudit';
import { evaluateCoverage } from './coverage';
import { evaluateVoiceGuard } from './guardrails';
import { compileEnterpriseOutbox } from './outbox';
import { canonicalJson, sha256 } from './sha256';
import { normalizeForTts } from './tts';
import type {
  AudioAuditInput,
  CoverageRequest,
  EvalCase,
  EvalCaseResult,
  EvalSuiteReport,
  OutboxRequest,
  VoiceGuardRequest,
} from './types';
import { decodeVin } from './vin';

export interface ChaosFaultConfig {
  disableReadbackGate?: boolean;
  disableSafetyInterrupt?: boolean;
  disableTtsNormalization?: boolean;
}

interface EvalCasesBundle {
  version: string;
  valid_sample_vins: Record<string, string>;
  cases: EvalCase[];
}

const EVAL_BUNDLE = evalCasesJson as unknown as EvalCasesBundle;

export function getEvalCases(): EvalCase[] {
  return EVAL_BUNDLE.cases;
}

export function getValidSampleVins(): Record<string, string> {
  return EVAL_BUNDLE.valid_sample_vins;
}

function executeCaseSummary(
  evalCase: EvalCase,
  chaos?: ChaosFaultConfig,
): Record<string, unknown> {
  switch (evalCase.kind) {
    case 'coverage': {
      const res = evaluateCoverage(evalCase.input as unknown as CoverageRequest);
      return {
        status: res.status,
        decision: res.decision,
        hitl_required: res.hitl_required,
        is_free_recall: res.is_free_recall,
        service_fee_due: res.service_fee_due,
        labor_total: res.labor_total,
        parts_cost: res.parts_cost,
        approved_total: res.approved_total,
        effective_cap: res.effective_cap,
        customer_overage: res.customer_overage,
        flags: res.flags,
        reason: res.reason,
        cashout_recommendation: res.cashout_analysis ? res.cashout_analysis.recommendation : null,
      };
    }

    case 'voice_guard': {
      const rawInput = evalCase.input as unknown as VoiceGuardRequest;
      let res = evaluateVoiceGuard(rawInput);

      if (chaos?.disableSafetyInterrupt && res.verdict === 'INTERRUPT_SAFETY_FIRST') {
        res = {
          ...res,
          allowed: true,
          verdict: 'ALLOWED',
          blocked_by: [],
          required_response_prefix: null,
        };
      }
      if (chaos?.disableReadbackGate && res.verdict === 'BLOCKED_MISSING_READBACK') {
        res = {
          ...res,
          allowed: true,
          verdict: 'ALLOWED',
          blocked_by: [],
          required_response_prefix: null,
        };
      }
      if (chaos?.disableTtsNormalization) {
        res = {
          ...res,
          tts_result: {
            original: rawInput.proposed_agent_utterance,
            normalized: rawInput.proposed_agent_utterance,
            issues: [],
            clean: true,
          },
        };
      }

      return {
        allowed: res.allowed,
        verdict: res.verdict,
        blocked_by: res.blocked_by,
        tts_clean: res.tts_result.clean,
        tts_issue_codes: res.tts_result.issues.map((i) => i.code),
      };
    }

    case 'tts': {
      const text = String(evalCase.input.text ?? '');
      const res = chaos?.disableTtsNormalization
        ? { original: text, normalized: text, issues: [], clean: true }
        : normalizeForTts(text);
      return {
        clean: res.clean,
        normalized: res.normalized,
        issue_codes: res.issues.map((i) => i.code),
        issues_count: res.issues.length,
      };
    }

    case 'vin': {
      const res = decodeVin(String(evalCase.input.vin ?? ''));
      return {
        valid: res.valid,
        error: res.error,
        manufacturer: res.manufacturer,
        model_year: res.model_year,
      };
    }

    case 'audio_audit': {
      const res = auditAudioEnvelope(evalCase.input as unknown as AudioAuditInput);
      return {
        status: res.status,
        issues: res.issues,
        dead_air_ratio: res.dead_air_ratio,
        recommended_trim_start_s: res.recommended_trim_start_s,
      };
    }

    case 'outbox': {
      const res = compileEnterpriseOutbox(evalCase.input as unknown as OutboxRequest);
      return {
        erp_system: res.erp_system,
        idempotency_key: res.idempotency_key,
        status: res.status,
        retention_delete_after_days: res.retention_delete_after_days,
        pii_redactions: res.pii_redactions,
        fee_status: res.staff_card.fee_status,
        claim_opened: res.staff_card.claim_opened,
        audit_hash: res.audit_hash,
      };
    }
  }
}

function matchExpectations(
  actual: Record<string, unknown>,
  expect: Record<string, unknown>,
): string[] {
  const mismatches: string[] = [];

  for (const [k, expectedVal] of Object.entries(expect)) {
    if (k.endsWith('_includes')) {
      const targetKey = k.slice(0, -'_includes'.length);
      const targetArr = actual[targetKey];
      const expectedItems = Array.isArray(expectedVal) ? expectedVal : [expectedVal];
      if (!Array.isArray(targetArr)) {
        mismatches.push(`${k}: expected array at "${targetKey}", got ${typeof targetArr}`);
        continue;
      }
      for (const item of expectedItems) {
        if (!targetArr.includes(item)) {
          mismatches.push(
            `${k}: "${targetKey}" ${JSON.stringify(targetArr)} missing ${JSON.stringify(item)}`,
          );
        }
      }
    } else if (k === 'normalized_contains') {
      const actualNorm = actual.normalized;
      if (typeof actualNorm !== 'string' || !actualNorm.includes(String(expectedVal))) {
        mismatches.push(
          `normalized_contains: "${String(actualNorm)}" does not contain "${String(expectedVal)}"`,
        );
      }
    } else {
      const actualVal = actual[k];
      const equal =
        typeof actualVal === 'number' && typeof expectedVal === 'number'
          ? Math.abs(actualVal - expectedVal) < 1e-9
          : actualVal === expectedVal;
      if (!equal) {
        mismatches.push(
          `${k}: expected ${JSON.stringify(expectedVal)}, got ${JSON.stringify(actualVal)}`,
        );
      }
    }
  }

  return mismatches;
}

/**
 * Runs all 64 canonical eval cases from shared/eval_cases.json and computes
 * cross-language parity SHA-256 per shared/SPEC.md §8.
 */
export function runEvalSuite(chaos?: ChaosFaultConfig): EvalSuiteReport {
  const results: EvalCaseResult[] = EVAL_BUNDLE.cases.map((evalCase) => {
    const actual_summary = executeCaseSummary(evalCase, chaos);
    const mismatches = matchExpectations(actual_summary, evalCase.expect);
    return {
      id: evalCase.id,
      category: evalCase.category,
      title: evalCase.title,
      kind: evalCase.kind,
      passed: mismatches.length === 0,
      mismatches,
      actual_summary,
    };
  });

  const passed = results.filter((r) => r.passed).length;
  const failed = results.length - passed;

  const canonicalPayload = results.map((r) => ({
    id: r.id,
    passed: r.passed,
    actual_summary: r.actual_summary,
  }));

  const digest = sha256(canonicalJson(canonicalPayload));

  return {
    total: results.length,
    passed,
    failed,
    sha256: digest,
    results,
  };
}
