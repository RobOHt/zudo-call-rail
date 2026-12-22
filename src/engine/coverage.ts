import contractsJson from '../../shared/contracts.json';
import { round2 } from './sha256';
import type {
  CashoutAnalysis,
  ContractPlan,
  CoverageDecision,
  CoverageRequest,
  PlanId,
} from './types';

export interface CompiledContractsBundle {
  version: string;
  compiled_latency_target_ms: number;
  baseline_pdf_rag_latency_ms: number;
  plans: Record<PlanId, ContractPlan>;
}

const CONTRACTS = contractsJson as unknown as CompiledContractsBundle;

export function getContracts(): CompiledContractsBundle {
  return CONTRACTS;
}

/**
 * Compiled deterministic warranty contract matrix evaluator per shared/SPEC.md §4.
 */
export function evaluateCoverage(req: CoverageRequest): CoverageDecision {
  const plan = CONTRACTS.plans[req.plan_id];
  if (!plan) {
    throw new Error(`Unknown plan_id: ${String(req.plan_id)}`);
  }

  const is_free_recall =
    req.prior_sr_days_ago !== null && req.prior_sr_days_ago <= plan.recall_window_days;
  const service_fee_due = is_free_recall ? 0 : plan.service_fee;
  const labor_total = round2(req.labor_hours * req.labor_rate);
  const parts_cost = round2(req.parts_cost);
  const claimed_total = round2(labor_total + parts_cost);

  const makeEarlyDeny = (reason: string, clause: string): CoverageDecision => ({
    status: 'ESCALATE_HITL',
    decision: 'DENY_CANDIDATE',
    hitl_required: true,
    is_free_recall,
    service_fee_due,
    labor_total,
    parts_cost,
    claimed_total,
    approved_total: 0,
    effective_cap: 0,
    customer_overage: claimed_total,
    flags: [reason],
    reason,
    clause,
    cashout_analysis: null,
  });

  // 1. Waiting period check
  if (
    req.days_since_inception < plan.waiting_period_days ||
    (plan.kind === 'auto_vsc' && req.miles_since_inception < plan.waiting_period_miles)
  ) {
    return makeEarlyDeny('WAITING_PERIOD_NOT_MET', plan.waiting_period_clause);
  }

  // 2. Excluded failure cause check
  if (req.failure_cause !== 'normal_wear_and_tear') {
    const reason = `EXCLUDED_CAUSE_${req.failure_cause.toUpperCase()}`;
    return makeEarlyDeny(reason, plan.exclusions_clause);
  }

  // 3. Component missing or not covered
  const comp = plan.components[req.component];
  if (!comp || !comp.covered) {
    return makeEarlyDeny('COMPONENT_NOT_COVERED', comp ? comp.clause : plan.exclusions_clause);
  }

  // 4. Capacity cap check (e.g. Elevate 5-ton mini-split footnote)
  if (
    comp.max_tons !== undefined &&
    req.unit_tonnage !== null &&
    req.unit_tonnage > comp.max_tons
  ) {
    return makeEarlyDeny('EXCEEDS_CAPACITY_CAP_5_TON', comp.clause);
  }

  // Covered component — evaluate adjudication flags in exact SPEC order
  const flags: string[] = [];
  if (req.labor_hours > comp.max_labor_hours) {
    flags.push('LABOR_HOURS_EXCEED_GUIDE');
  }
  if (req.labor_rate > plan.max_labor_rate) {
    flags.push('LABOR_RATE_EXCEEDS_CAP');
  }
  if (parts_cost > comp.max_parts_cost) {
    flags.push('PARTS_MARKUP_CHECK');
  }
  if (
    !req.parts_on_hand &&
    plan.preferred_supplier_sourcing &&
    parts_cost >= plan.sourcing_threshold
  ) {
    flags.push('PREFERRED_SUPPLIER_SOURCING');
  }
  if (req.oem_parts_requested && plan.kind === 'auto_vsc' && !plan.oem_parts_included) {
    flags.push('OEM_PARTS_APPROVAL_REQUIRED');
  }
  if (claimed_total > plan.auto_approve_limit) {
    flags.push('EXCEEDS_AUTO_APPROVE_LIMIT');
  }
  if (plan.teardown_threshold > 0 && claimed_total >= plan.teardown_threshold) {
    flags.push('INSPECTOR_TEARDOWN_REQUIRED');
  }

  // Caps & customer overage
  const per_claim_cap = comp.benefit_max;
  const agg_cap =
    plan.kind === 'auto_vsc' && req.vehicle_acv !== null
      ? Math.min(plan.aggregate_cap, req.vehicle_acv)
      : plan.aggregate_cap;
  const remaining_agg = Math.max(0, round2(agg_cap - req.prior_claim_payout_total));
  const effective_cap = round2(Math.min(per_claim_cap, remaining_agg));
  const approved_total = round2(Math.min(claimed_total, effective_cap));
  const customer_overage = round2(Math.max(0, claimed_total - effective_cap));

  if (customer_overage > 0) {
    flags.push('EXCEEDS_BENEFIT_CAP');
  }

  // Optional repair vs cashout analysis
  let cashout_analysis: CashoutAnalysis | null = null;
  if (req.cashout_offer !== null) {
    const covered_replacement_value = round2(Math.min(req.estimated_replacement_cost, effective_cap));
    const net_repair_advantage = round2(covered_replacement_value - req.cashout_offer);
    const recommendation =
      net_repair_advantage > 0 ? 'REPAIR_HIGHER_VALUE' : 'CASHOUT_COMPETITIVE';
    cashout_analysis = {
      cashout_offer: round2(req.cashout_offer),
      covered_replacement_value,
      net_repair_advantage,
      recommendation,
    };
  }

  if (flags.length > 0) {
    return {
      status: 'ESCALATE_HITL',
      decision: 'ADJUDICATOR_REVIEW',
      hitl_required: true,
      is_free_recall,
      service_fee_due,
      labor_total,
      parts_cost,
      claimed_total,
      approved_total,
      effective_cap,
      customer_overage,
      flags,
      reason: flags[0],
      clause: comp.clause,
      cashout_analysis,
    };
  }

  return {
    status: 'AUTO_APPROVED',
    decision: 'APPROVED',
    hitl_required: false,
    is_free_recall,
    service_fee_due,
    labor_total,
    parts_cost,
    claimed_total,
    approved_total,
    effective_cap,
    customer_overage,
    flags,
    reason: 'WITHIN_POLICY_LIMITS',
    clause: comp.clause,
    cashout_analysis,
  };
}
