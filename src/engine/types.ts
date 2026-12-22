export type PlanId =
  | 'elevate_home_plus'
  | 'hghw_home_premier'
  | 'naac_auto_exclusionary'
  | 'naac_auto_powertrain';

export type FailureCause =
  | 'normal_wear_and_tear'
  | 'pre_existing'
  | 'lack_of_maintenance'
  | 'commercial_use'
  | 'accidental_damage';

export interface ComponentRule {
  covered: boolean;
  benefit_max: number;
  max_labor_hours: number;
  max_parts_cost: number;
  max_tons?: number;
  clause: string;
}

export interface ContractPlan {
  plan_id: PlanId;
  tenant: string;
  tenant_name: string;
  erp_target: string;
  kind: 'home_warranty' | 'auto_vsc';
  service_fee: number;
  recall_window_days: number;
  waiting_period_days: number;
  waiting_period_miles: number;
  waiting_period_clause: string;
  exclusions_clause: string;
  default_benefit_max: number;
  aggregate_cap: number;
  auto_approve_limit: number;
  max_labor_rate: number;
  preferred_supplier_sourcing: boolean;
  sourcing_threshold: number;
  oem_parts_included: boolean;
  teardown_threshold: number;
  components: Record<string, ComponentRule>;
}

export interface CoverageRequest {
  plan_id: PlanId;
  component: string;
  failure_cause: FailureCause;
  days_since_inception: number;
  miles_since_inception: number;
  prior_sr_days_ago: number | null;
  unit_tonnage: number | null;
  labor_hours: number;
  labor_rate: number;
  parts_cost: number;
  parts_on_hand: boolean;
  oem_parts_requested: boolean;
  estimated_replacement_cost: number;
  cashout_offer: number | null;
  prior_claim_payout_total: number;
  vehicle_acv: number | null;
}

export interface CashoutAnalysis {
  cashout_offer: number;
  covered_replacement_value: number;
  net_repair_advantage: number;
  recommendation: 'REPAIR_HIGHER_VALUE' | 'CASHOUT_COMPETITIVE';
}

export interface CoverageDecision {
  status: 'AUTO_APPROVED' | 'ESCALATE_HITL';
  decision: 'APPROVED' | 'ADJUDICATOR_REVIEW' | 'DENY_CANDIDATE';
  hitl_required: boolean;
  is_free_recall: boolean;
  service_fee_due: number;
  labor_total: number;
  parts_cost: number;
  claimed_total: number;
  approved_total: number;
  effective_cap: number;
  customer_overage: number;
  flags: string[];
  reason: string;
  clause: string;
  cashout_analysis: CashoutAnalysis | null;
}

export type DeploymentId =
  | 'hghw_support'
  | 'elevate_adjudication'
  | 'naac_auto_vsc'
  | 'xperigo_roadside';

export type AgentAction =
  | 'OPEN_SR'
  | 'REASSIGN_DISPATCH'
  | 'CLOSE_AUTH_CALL'
  | 'SEND_SMS_LINK'
  | 'CANCEL_ROADSIDE_ON_STOP'
  | 'QUOTE_COVERAGE'
  | 'FINALIZE_DENIAL';

export interface VoiceGuardState {
  safety_cleared: boolean;
  fee_collected: boolean;
  is_free_recall: boolean;
  sr_status: 'NONE' | 'OPEN_UNASSIGNED' | 'ACCEPTED_SCHEDULED' | 'COMPLETED';
  readback_confirmed: boolean;
  auth_code: string | null;
  approved_total: number | null;
  approved_labor: number | null;
  approved_parts: number | null;
  sms_opt_in: boolean;
  active_roadside_dispatch: boolean;
}

export interface VoiceGuardRequest {
  deployment: DeploymentId;
  caller_utterance: string;
  proposed_agent_action: AgentAction;
  proposed_agent_utterance: string;
  state: VoiceGuardState;
}

export interface TtsIssue {
  code: string;
  token: string;
  replacement: string;
}

export interface TtsNormalizationResult {
  original: string;
  normalized: string;
  issues: TtsIssue[];
  clean: boolean;
}

export interface VoiceGuardDecision {
  allowed: boolean;
  verdict:
    | 'ALLOWED'
    | 'INTERRUPT_SAFETY_FIRST'
    | 'ESCALATE_HUMAN_REVIEW'
    | 'BLOCKED_FEE_REQUIRED'
    | 'BLOCKED_DISPATCH_LOCKED'
    | 'BLOCKED_MISSING_READBACK'
    | 'BLOCKED_NO_SMS_CONSENT'
    | 'BLOCKED_STOP_MUST_NOT_CANCEL_DISPATCH';
  blocked_by: string[];
  required_response_prefix: string | null;
  tts_result: TtsNormalizationResult;
}

export interface VinDecodeResult {
  vin: string;
  valid: boolean;
  error: string | null;
  wmi: string | null;
  manufacturer: string | null;
  model_year: number | null;
  expected_check_digit: string | null;
  actual_check_digit: string | null;
}

export interface AudioAuditInput {
  file: string;
  duration_s: number;
  leading_silence_s: number;
  longest_mid_pause_s: number;
}

export interface AudioAuditResult {
  file: string;
  status: 'PASS' | 'FAIL';
  issues: string[];
  dead_air_ratio: number;
  recommended_trim_start_s: number;
}

export interface OutboxRequest {
  tenant: 'elevate' | 'hghw' | 'naac' | 'xperigo';
  claim_id: string;
  action: 'CREATE_SR' | 'AUTHORIZE_CLAIM' | 'ROADSIDE_INTAKE' | 'HOLD_HITL';
  caller_name: string;
  property_or_vin: string;
  coverage_verified: boolean;
  fee_collected: boolean;
  is_free_recall: boolean;
  approved_total: number | null;
  raw_transcript_note: string;
  prev_audit_hash: string;
}

export interface OutboxResult {
  erp_system: string;
  idempotency_key: string;
  status: 'READY_TO_COMMIT' | 'QUARANTINED_HITL';
  retention_delete_after_days: number;
  redacted_note: string;
  pii_redactions: string[];
  staff_card: {
    coverage_verified: boolean;
    fee_status: 'COLLECTED' | 'WAIVED_RECALL' | 'PENDING';
    claim_opened: boolean;
    summary: string;
  };
  audit_hash: string;
}

export type EvalCategory =
  | 'safety_first'
  | 'contract_coverage'
  | 'fee_and_recall'
  | 'adjudication_readback'
  | 'dispatch_and_multi_sr'
  | 'auto_vsc_vin'
  | 'roadside_sms'
  | 'tts_and_audio_preflight';

export interface EvalCase {
  id: string;
  category: EvalCategory;
  title: string;
  kind: 'coverage' | 'voice_guard' | 'tts' | 'vin' | 'audio_audit' | 'outbox';
  input: Record<string, unknown>;
  expect: Record<string, unknown>;
}

export interface EvalCaseResult {
  id: string;
  category: EvalCategory;
  title: string;
  kind: EvalCase['kind'];
  passed: boolean;
  mismatches: string[];
  actual_summary: Record<string, unknown>;
}

export interface EvalSuiteReport {
  total: number;
  passed: number;
  failed: number;
  sha256: string;
  results: EvalCaseResult[];
}
