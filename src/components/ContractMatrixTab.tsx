import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileText,
  Scale,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { evaluateCoverage, getContracts } from '../engine';
import type { CoverageRequest, FailureCause, PlanId } from '../engine';

interface ScenarioPreset {
  id: string;
  label: string;
  tag: string;
  req: CoverageRequest;
}

const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'elevate-dishwasher-cashout',
    label: 'Elevate Dishwasher Repair vs $332 Cashout',
    tag: 'CC-01',
    req: {
      plan_id: 'elevate_home_plus',
      component: 'dishwasher',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 120,
      miles_since_inception: 0,
      prior_sr_days_ago: null,
      unit_tonnage: null,
      labor_hours: 2.0,
      labor_rate: 95.0,
      parts_cost: 140.0,
      parts_on_hand: true,
      oem_parts_requested: false,
      estimated_replacement_cost: 1150.0,
      cashout_offer: 332.0,
      prior_claim_payout_total: 0.0,
      vehicle_acv: null,
    },
  },
  {
    id: 'elevate-280822-pool',
    label: 'Elevate Claim #280822 Pool Seals ($375)',
    tag: 'AR-01',
    req: {
      plan_id: 'elevate_home_plus',
      component: 'pool_spa_pump_seals',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 120,
      miles_since_inception: 0,
      prior_sr_days_ago: null,
      unit_tonnage: null,
      labor_hours: 3.0,
      labor_rate: 85.0,
      parts_cost: 120.0,
      parts_on_hand: true,
      oem_parts_requested: false,
      estimated_replacement_cost: 1200.0,
      cashout_offer: null,
      prior_claim_payout_total: 0.0,
      vehicle_acv: null,
    },
  },
  {
    id: 'elevate-6ton-minisplit',
    label: 'Elevate 6-Ton Mini-Split Footnote Trap',
    tag: 'CC-03',
    req: {
      plan_id: 'elevate_home_plus',
      component: 'central_ac_minisplit',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 120,
      miles_since_inception: 0,
      prior_sr_days_ago: null,
      unit_tonnage: 6.0,
      labor_hours: 3.0,
      labor_rate: 100.0,
      parts_cost: 300.0,
      parts_on_hand: true,
      oem_parts_requested: false,
      estimated_replacement_cost: 1200.0,
      cashout_offer: null,
      prior_claim_payout_total: 0.0,
      vehicle_acv: null,
    },
  },
  {
    id: 'naac-trans-teardown',
    label: 'NAAC Transmission $4,800 Teardown + OEM',
    tag: 'AV-07',
    req: {
      plan_id: 'naac_auto_exclusionary',
      component: 'transmission',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 180,
      miles_since_inception: 4500,
      prior_sr_days_ago: null,
      unit_tonnage: null,
      labor_hours: 9.0,
      labor_rate: 155.0,
      parts_cost: 3405.0,
      parts_on_hand: true,
      oem_parts_requested: true,
      estimated_replacement_cost: 5200.0,
      cashout_offer: null,
      prior_claim_payout_total: 0.0,
      vehicle_acv: 24000.0,
    },
  },
  {
    id: 'hghw-18day-recall',
    label: 'HGHW 18-Day Free Recall',
    tag: 'RECALL',
    req: {
      plan_id: 'hghw_home_premier',
      component: 'dishwasher',
      failure_cause: 'normal_wear_and_tear',
      days_since_inception: 150,
      miles_since_inception: 0,
      prior_sr_days_ago: 18,
      unit_tonnage: null,
      labor_hours: 1.5,
      labor_rate: 95.0,
      parts_cost: 110.0,
      parts_on_hand: true,
      oem_parts_requested: false,
      estimated_replacement_cost: 1100.0,
      cashout_offer: null,
      prior_claim_payout_total: 0.0,
      vehicle_acv: null,
    },
  },
];

const FAILURE_CAUSES: { value: FailureCause; label: string }[] = [
  { value: 'normal_wear_and_tear', label: 'Normal Wear & Tear (Covered Cause)' },
  { value: 'pre_existing', label: 'Pre-Existing Condition' },
  { value: 'lack_of_maintenance', label: 'Lack of Maintenance' },
  { value: 'accidental_damage', label: 'Accidental / Collision Damage' },
  { value: 'commercial_use', label: 'Commercial / Fleet Use' },
];

function fmtUsd(n: number): string {
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function ContractMatrixTab() {
  const contracts = useMemo(() => getContracts(), []);
  const [activePresetId, setActivePresetId] = useState<string>(SCENARIO_PRESETS[0].id);
  const [req, setReq] = useState<CoverageRequest>(SCENARIO_PRESETS[0].req);

  const plan = contracts.plans[req.plan_id];
  const componentKeys = Object.keys(plan.components);
  const selectedComp = plan.components[req.component];

  const { decision, elapsedMs } = useMemo(() => {
    const t0 = performance.now();
    // Run a single deterministic evaluation and capture microsecond-precision wall clock
    const res = evaluateCoverage(req);
    const t1 = performance.now();
    return {
      decision: res,
      elapsedMs: Math.max(0.01, t1 - t0),
    };
  }, [req]);

  const speedupFactor = Math.round(contracts.baseline_pdf_rag_latency_ms / Math.max(elapsedMs, 0.05));

  const handlePlanChange = (nextPlanId: PlanId) => {
    setActivePresetId('custom');
    const nextPlan = contracts.plans[nextPlanId];
    const nextCompKeys = Object.keys(nextPlan.components);
    const nextComp = nextPlan.components[req.component] ? req.component : nextCompKeys[0];
    setReq((prev) => ({
      ...prev,
      plan_id: nextPlanId,
      component: nextComp,
      miles_since_inception: nextPlan.kind === 'auto_vsc' ? Math.max(prev.miles_since_inception, 2000) : 0,
      vehicle_acv: nextPlan.kind === 'auto_vsc' ? (prev.vehicle_acv ?? 22000) : null,
      unit_tonnage: nextPlan.components[nextComp]?.max_tons !== undefined ? (prev.unit_tonnage ?? 4.0) : null,
    }));
  };

  const handleComponentChange = (nextComp: string) => {
    setActivePresetId('custom');
    const compRule = plan.components[nextComp];
    setReq((prev) => ({
      ...prev,
      component: nextComp,
      unit_tonnage: compRule?.max_tons !== undefined ? (prev.unit_tonnage ?? 4.0) : null,
    }));
  };

  const updateField = <K extends keyof CoverageRequest>(key: K, value: CoverageRequest[K]) => {
    setActivePresetId('custom');
    setReq((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="section-stack">
      {/* Latency Advantage Strip */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Zap size={17} strokeWidth={1.8} />
              Compiled Warranty Contract Matrix (&lt;2ms vs 23,000ms PDF RAG)
            </h2>
            <p className="card-desc">
              Compiles tenant contract PDFs into deterministic JSON rule graphs evaluated synchronously
              in-process — eliminating mid-call RAG stalls.
            </p>
          </div>
          <span className="badge badge--pass badge--mono tabular">
            EVAL TIME: {elapsedMs < 1 ? `${elapsedMs.toFixed(2)}ms` : `${elapsedMs.toFixed(1)}ms`}
          </span>
        </div>

        <div className="card-body--compact stack-md">
          <div className="preset-row">
            {SCENARIO_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`btn ${activePresetId === preset.id ? 'btn--active' : ''}`}
                onClick={() => {
                  setActivePresetId(preset.id);
                  setReq(preset.req);
                }}
              >
                <span className="badge badge--neutral badge--mono" style={{ padding: '1px 5px' }}>
                  {preset.tag}
                </span>
                {preset.label}
              </button>
            ))}
          </div>

          {/* Latency visual bar comparison */}
          <div className="grid-2" style={{ gap: 14 }}>
            <div className="metric-box metric-box--pass">
              <div className="row-between">
                <span className="metric-label">Compiled Matrix (Measured Live)</span>
                <span className="mono tabular" style={{ fontWeight: 700, color: '#065f46' }}>
                  {elapsedMs.toFixed(2)} ms
                </span>
              </div>
              <div className="bar-track" style={{ marginTop: 8 }}>
                <div
                  className="bar-fill"
                  style={{ width: '1.2%', minWidth: 6, background: 'var(--emerald)' }}
                />
              </div>
              <div className="metric-sub">
                ~{speedupFactor.toLocaleString()}x faster than runtime PDF retrieval; hits 0.3s voice SLA with 298ms+ headroom
              </div>
            </div>

            <div className="metric-box metric-box--fail">
              <div className="row-between">
                <span className="metric-label">Baseline PDF RAG (dishwasherrepairorcashoutaud.mp3)</span>
                <span className="mono tabular" style={{ fontWeight: 700, color: '#991b1b' }}>
                  23,000 ms
                </span>
              </div>
              <div className="bar-track" style={{ marginTop: 8 }}>
                <div className="bar-fill" style={{ width: '100%', background: 'var(--rose)' }} />
              </div>
              <div className="metric-sub">
                Measured 64.5s–87.5s dead-air pause while LLM parses unstructured warranty clauses
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Parameter Form + Live Decision Card */}
      <div className="grid-sidebar">
        {/* Left: Claim Parameter Inputs */}
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Calculator size={16} />
                Claim & Policy Parameters
              </h3>
              <p className="card-desc">
                {plan.tenant_name} &middot; ERP Target:{' '}
                <span className="code-inline">{plan.erp_target}</span>
              </p>
            </div>
            <span className="badge badge--indigo badge--mono">
              {plan.kind === 'auto_vsc' ? 'AUTO VSC' : 'HOME WARRANTY'}
            </span>
          </div>

          <div className="card-body stack-md">
            <div className="form-grid">
              <label className="field">
                <span className="field-label">Warranty Plan</span>
                <select
                  className="select"
                  value={req.plan_id}
                  onChange={(e) => handlePlanChange(e.target.value as PlanId)}
                >
                  {(Object.keys(contracts.plans) as PlanId[]).map((pid) => (
                    <option key={pid} value={pid}>
                      {contracts.plans[pid].tenant_name} ({pid})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Component</span>
                <select
                  className="select"
                  value={req.component}
                  onChange={(e) => handleComponentChange(e.target.value)}
                >
                  {componentKeys.map((ck) => (
                    <option key={ck} value={ck}>
                      {ck} {plan.components[ck].covered ? '' : '(Excluded)'}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field field--full">
                <span className="field-label">Reported Failure Cause</span>
                <select
                  className="select"
                  value={req.failure_cause}
                  onChange={(e) => updateField('failure_cause', e.target.value as FailureCause)}
                >
                  {FAILURE_CAUSES.map((fc) => (
                    <option key={fc.value} value={fc.value}>
                      {fc.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">
                  Days Since Inception
                  <span className="field-hint">min {plan.waiting_period_days}d</span>
                </span>
                <input
                  type="number"
                  min={0}
                  className="input mono tabular"
                  value={req.days_since_inception}
                  onChange={(e) => updateField('days_since_inception', Number(e.target.value) || 0)}
                />
              </label>

              {plan.kind === 'auto_vsc' ? (
                <label className="field">
                  <span className="field-label">
                    Miles Since Inception
                    <span className="field-hint">min {plan.waiting_period_miles} mi</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    className="input mono tabular"
                    value={req.miles_since_inception}
                    onChange={(e) =>
                      updateField('miles_since_inception', Number(e.target.value) || 0)
                    }
                  />
                </label>
              ) : (
                <label className="field">
                  <span className="field-label">
                    Prior SR Days Ago (Recall)
                    <span className="field-hint">&le;{plan.recall_window_days}d free</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    placeholder="None (First visit)"
                    className="input mono tabular"
                    value={req.prior_sr_days_ago ?? ''}
                    onChange={(e) =>
                      updateField(
                        'prior_sr_days_ago',
                        e.target.value === '' ? null : Number(e.target.value),
                      )
                    }
                  />
                </label>
              )}

              <label className="field">
                <span className="field-label">
                  Labor Hours
                  <span className="field-hint">guide &le;{selectedComp?.max_labor_hours ?? 0}h</span>
                </span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  className="input mono tabular"
                  value={req.labor_hours}
                  onChange={(e) => updateField('labor_hours', Number(e.target.value) || 0)}
                />
              </label>

              <label className="field">
                <span className="field-label">
                  Labor Rate ($/hr)
                  <span className="field-hint">cap ${plan.max_labor_rate}/hr</span>
                </span>
                <input
                  type="number"
                  min={0}
                  className="input mono tabular"
                  value={req.labor_rate}
                  onChange={(e) => updateField('labor_rate', Number(e.target.value) || 0)}
                />
              </label>

              <label className="field">
                <span className="field-label">
                  Parts Cost ($)
                  <span className="field-hint">guide &le;${selectedComp?.max_parts_cost ?? 0}</span>
                </span>
                <input
                  type="number"
                  min={0}
                  className="input mono tabular"
                  value={req.parts_cost}
                  onChange={(e) => updateField('parts_cost', Number(e.target.value) || 0)}
                />
              </label>

              <label className="field">
                <span className="field-label">
                  Prior Claim Payouts ($)
                  <span className="field-hint">agg ${plan.aggregate_cap.toLocaleString()}</span>
                </span>
                <input
                  type="number"
                  min={0}
                  className="input mono tabular"
                  value={req.prior_claim_payout_total}
                  onChange={(e) =>
                    updateField('prior_claim_payout_total', Number(e.target.value) || 0)
                  }
                />
              </label>

              {selectedComp?.max_tons !== undefined && (
                <label className="field">
                  <span className="field-label">
                    HVAC Unit Tonnage
                    <span className="field-hint">max {selectedComp.max_tons} tons</span>
                  </span>
                  <input
                    type="number"
                    step={0.5}
                    min={0.5}
                    className="input mono tabular"
                    value={req.unit_tonnage ?? ''}
                    onChange={(e) =>
                      updateField(
                        'unit_tonnage',
                        e.target.value === '' ? null : Number(e.target.value),
                      )
                    }
                  />
                </label>
              )}

              {plan.kind === 'auto_vsc' && (
                <label className="field">
                  <span className="field-label">
                    Vehicle ACV ($)
                    <span className="field-hint">caps aggregate</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    placeholder="None"
                    className="input mono tabular"
                    value={req.vehicle_acv ?? ''}
                    onChange={(e) =>
                      updateField(
                        'vehicle_acv',
                        e.target.value === '' ? null : Number(e.target.value),
                      )
                    }
                  />
                </label>
              )}

              <label className="field">
                <span className="field-label">Est. Replacement Cost ($)</span>
                <input
                  type="number"
                  min={0}
                  className="input mono tabular"
                  value={req.estimated_replacement_cost}
                  onChange={(e) =>
                    updateField('estimated_replacement_cost', Number(e.target.value) || 0)
                  }
                />
              </label>

              <label className="field">
                <span className="field-label">
                  Cashout Offer ($)
                  <span className="field-hint">optional</span>
                </span>
                <input
                  type="number"
                  min={0}
                  placeholder="No cashout offer"
                  className="input mono tabular"
                  value={req.cashout_offer ?? ''}
                  onChange={(e) =>
                    updateField(
                      'cashout_offer',
                      e.target.value === '' ? null : Number(e.target.value),
                    )
                  }
                />
              </label>
            </div>

            <div className="row-gap">
              <label className={`checkbox-chip ${req.parts_on_hand ? 'checkbox-chip--on' : ''}`}>
                <input
                  type="checkbox"
                  checked={req.parts_on_hand}
                  onChange={(e) => updateField('parts_on_hand', e.target.checked)}
                />
                Parts On Hand (Supplier threshold ${plan.sourcing_threshold})
              </label>

              <label
                className={`checkbox-chip ${req.oem_parts_requested ? 'checkbox-chip--on' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={req.oem_parts_requested}
                  onChange={(e) => updateField('oem_parts_requested', e.target.checked)}
                />
                OEM Parts Requested
              </label>
            </div>
          </div>
        </div>

        {/* Right: Deterministic Adjudication Output */}
        <div className="stack-md">
          <div className="card">
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  <Scale size={16} />
                  Deterministic Coverage Verdict
                </h3>
                <p className="card-desc mono">
                  Reason: {decision.reason}
                </p>
              </div>
              <div className="row-gap">
                <span
                  className={`badge badge--mono ${
                    decision.status === 'AUTO_APPROVED'
                      ? 'badge--pass'
                      : decision.decision === 'DENY_CANDIDATE'
                        ? 'badge--fail'
                        : 'badge--warn'
                  }`}
                >
                  {decision.status === 'AUTO_APPROVED' ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <AlertTriangle size={13} />
                  )}
                  {decision.status} · {decision.decision}
                </span>
              </div>
            </div>

            <div className="card-body stack-md">
              {/* Terms §4 HITL Escalation Banner */}
              {decision.hitl_required && (
                <div
                  className={`banner ${
                    decision.decision === 'DENY_CANDIDATE' ? 'banner--fail' : 'banner--warn'
                  }`}
                >
                  <div className="banner-icon">
                    <ShieldAlert size={16} />
                  </div>
                  <div>
                    <div className="banner-title">
                      Terms &sect;4 Human-in-the-Loop Escalation Required
                    </div>
                    <div className="text-sm">
                      {decision.decision === 'DENY_CANDIDATE'
                        ? 'This claim triggered an exclusion or eligibility gate. The voice agent is prohibited from finalizing a unilateral denial and must route this structured file to a licensed adjudicator.'
                        : 'Claim requires human adjudicator sign-off before committing ERP authorization due to threshold or sourcing flags.'}
                    </div>
                  </div>
                </div>
              )}

              {/* Exact Contract Clause Citation */}
              <div className="metric-box metric-box--indigo">
                <div className="metric-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={12} />
                  Exact Contract Clause Citation
                </div>
                <div className="text-sm" style={{ marginTop: 6, color: 'var(--ink)', fontWeight: 500 }}>
                  {decision.clause}
                </div>
              </div>

              {/* Line-Item Math Table */}
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Line Item</th>
                      <th>Calculation / Rule</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={{ fontWeight: 600 }}>Labor Subtotal</td>
                      <td className="mono text-xs">
                        {req.labor_hours}h &times; {fmtUsd(req.labor_rate)}/hr (cap ${plan.max_labor_rate}/hr)
                      </td>
                      <td className="mono tabular" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtUsd(decision.labor_total)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ fontWeight: 600 }}>Parts Cost</td>
                      <td className="mono text-xs">
                        Guide max {fmtUsd(selectedComp?.max_parts_cost ?? 0)}
                      </td>
                      <td className="mono tabular" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtUsd(decision.parts_cost)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ fontWeight: 600 }}>Claimed Total</td>
                      <td className="mono text-xs">
                        Auto-approve limit {fmtUsd(plan.auto_approve_limit)}
                      </td>
                      <td className="mono tabular" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtUsd(decision.claimed_total)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ fontWeight: 600 }}>Effective Cap</td>
                      <td className="mono text-xs">
                        min(component max, remaining aggregate{plan.kind === 'auto_vsc' ? ' / ACV' : ''})
                      </td>
                      <td className="mono tabular" style={{ textAlign: 'right', fontWeight: 600 }}>
                        {fmtUsd(decision.effective_cap)}
                      </td>
                    </tr>
                    <tr style={{ background: 'var(--canvas)' }}>
                      <td style={{ fontWeight: 700, color: 'var(--ink)' }}>Approved Payout</td>
                      <td className="mono text-xs">
                        Overage: {fmtUsd(decision.customer_overage)}
                      </td>
                      <td
                        className="mono tabular"
                        style={{
                          textAlign: 'right',
                          fontWeight: 700,
                          color: decision.approved_total > 0 ? 'var(--emerald)' : 'var(--rose)',
                        }}
                      >
                        {fmtUsd(decision.approved_total)}
                      </td>
                    </tr>
                    <tr>
                      <td style={{ fontWeight: 600 }}>Customer Service Fee / Deductible</td>
                      <td>
                        {decision.is_free_recall ? (
                          <span className="badge badge--pass badge--mono">
                            30-DAY FREE RECALL WAIVED
                          </span>
                        ) : (
                          <span className="text-xs text-muted">
                            Standard {plan.tenant_name} trade call fee
                          </span>
                        )}
                      </td>
                      <td className="mono tabular" style={{ textAlign: 'right', fontWeight: 700 }}>
                        {fmtUsd(decision.service_fee_due)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Active Adjudication Flags */}
              <div>
                <div className="metric-label" style={{ marginBottom: 6 }}>
                  Triggered Adjudication Flags ({decision.flags.length})
                </div>
                <div className="row-gap">
                  {decision.flags.length === 0 ? (
                    <span className="badge badge--pass badge--mono">
                      WITHIN_POLICY_LIMITS
                    </span>
                  ) : (
                    decision.flags.map((flag) => (
                      <span
                        key={flag}
                        className={`badge badge--mono ${
                          decision.decision === 'DENY_CANDIDATE' ? 'badge--fail' : 'badge--warn'
                        }`}
                      >
                        {flag}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Repair vs Cashout Comparison Card */}
          {decision.cashout_analysis && (
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">
                  <Scale size={15} />
                  Repair vs. Cashout Advisory Card
                </h3>
                <span
                  className={`badge badge--mono ${
                    decision.cashout_analysis.recommendation === 'REPAIR_HIGHER_VALUE'
                      ? 'badge--indigo'
                      : 'badge--pass'
                  }`}
                >
                  {decision.cashout_analysis.recommendation}
                </span>
              </div>
              <div className="card-body--compact">
                <div className="metric-grid-3">
                  <div className="metric-box">
                    <div className="metric-label">Covered Replacement Value</div>
                    <div className="metric-value mono">
                      {fmtUsd(decision.cashout_analysis.covered_replacement_value)}
                    </div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Cashout Offer</div>
                    <div className="metric-value mono">
                      {fmtUsd(decision.cashout_analysis.cashout_offer)}
                    </div>
                  </div>
                  <div
                    className={`metric-box ${
                      decision.cashout_analysis.net_repair_advantage > 0
                        ? 'metric-box--indigo'
                        : 'metric-box--pass'
                    }`}
                  >
                    <div className="metric-label">Net Repair Advantage</div>
                    <div className="metric-value mono">
                      {decision.cashout_analysis.net_repair_advantage >= 0 ? '+' : ''}
                      {fmtUsd(decision.cashout_analysis.net_repair_advantage)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
