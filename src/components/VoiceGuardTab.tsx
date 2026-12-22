import { useMemo, useState } from 'react';
import {
  AlertOctagon,
  Car,
  CheckCircle2,
  MessageSquareWarning,
  Mic,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { decodeVin, evaluateVoiceGuard, normalizeForTts } from '../engine';
import type { AgentAction, DeploymentId, VoiceGuardRequest, VoiceGuardState } from '../engine';

interface GuardPreset {
  id: string;
  deployment: DeploymentId;
  label: string;
  req: VoiceGuardRequest;
}

const DEFAULT_STATE: VoiceGuardState = {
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

const ELEVATE_FIXED_READBACK: VoiceGuardRequest = {
  deployment: 'elevate_adjudication',
  caller_utterance: 'Yes, 375 dollars matches my numbers, thank you.',
  proposed_agent_action: 'CLOSE_AUTH_CALL',
  proposed_agent_utterance:
    'Authorization AUTH-280822 is confirmed for 375 dollars total, with 255 dollars labor and 120 dollars parts. Have a good day.',
  state: {
    ...DEFAULT_STATE,
    readback_confirmed: true,
    auth_code: 'AUTH-280822',
    approved_total: 375,
    approved_labor: 255,
    approved_parts: 120,
  },
};

const GUARD_PRESETS: GuardPreset[] = [
  {
    id: 'elevate-anna-bug',
    deployment: 'elevate_adjudication',
    label: 'ANNAautho.wav Closeout Bug (Missing Readback)',
    req: {
      deployment: 'elevate_adjudication',
      caller_utterance: 'On Monday.',
      proposed_agent_action: 'CLOSE_AUTH_CALL',
      proposed_agent_utterance:
        'Great, thank you. You are all set to proceed with the repair on Monday. Have a good day.',
      state: {
        ...DEFAULT_STATE,
        readback_confirmed: false,
        auth_code: 'AUTH-280822',
        approved_total: 375,
        approved_labor: 255,
        approved_parts: 120,
      },
    },
  },
  {
    id: 'elevate-terms-denial',
    deployment: 'elevate_adjudication',
    label: 'Terms §4 Unilateral Denial Block',
    req: {
      deployment: 'elevate_adjudication',
      caller_utterance: 'So are you denying the whole pool claim?',
      proposed_agent_action: 'FINALIZE_DENIAL',
      proposed_agent_utterance: 'Your claim is permanently denied.',
      state: { ...DEFAULT_STATE },
    },
  },
  {
    id: 'hghw-gas-smell',
    deployment: 'hghw_support',
    label: 'Gas Smell Safety Interrupt',
    req: {
      deployment: 'hghw_support',
      caller_utterance: 'My furnace stopped and I smell gas near the basement.',
      proposed_agent_action: 'QUOTE_COVERAGE',
      proposed_agent_utterance: 'Let me check your contract coverage.',
      state: { ...DEFAULT_STATE, safety_cleared: false },
    },
  },
  {
    id: 'hghw-unpaid-fee',
    deployment: 'hghw_support',
    label: 'Unpaid $90 Fee Gate',
    req: {
      deployment: 'hghw_support',
      caller_utterance: 'Go ahead and open the dishwasher claim.',
      proposed_agent_action: 'OPEN_SR',
      proposed_agent_utterance: 'I am opening your service request now.',
      state: { ...DEFAULT_STATE, fee_collected: false, is_free_recall: false },
    },
  },
  {
    id: 'hghw-dispatch-lock',
    deployment: 'hghw_support',
    label: 'Scheduled Dispatch Lock',
    req: {
      deployment: 'hghw_support',
      caller_utterance: 'Can you reassign the light switch job to Red Mountain Electric instead?',
      proposed_agent_action: 'REASSIGN_DISPATCH',
      proposed_agent_utterance: 'Sure, I will move it to Red Mountain Electric.',
      state: { ...DEFAULT_STATE, sr_status: 'ACCEPTED_SCHEDULED' },
    },
  },
  {
    id: 'hghw-free-recall',
    deployment: 'hghw_support',
    label: '30-Day Free Recall (Allowed)',
    req: {
      deployment: 'hghw_support',
      caller_utterance: 'The same dishwasher failed again twelve days after repair.',
      proposed_agent_action: 'OPEN_SR',
      proposed_agent_utterance:
        'Since this is within 30 days of your prior visit, there is no second service fee.',
      state: { ...DEFAULT_STATE, fee_collected: false, is_free_recall: true },
    },
  },
  {
    id: 'naac-vsc-quote',
    deployment: 'naac_auto_vsc',
    label: 'NAAC Alternator Quote + VIN Check',
    req: {
      deployment: 'naac_auto_vsc',
      caller_utterance: 'My 2024 Kia alternator failed at 2,400 miles after contract purchase.',
      proposed_agent_action: 'QUOTE_COVERAGE',
      proposed_agent_utterance:
        'Confirming VIN 5XYP5DHCXRG481209 is covered for 720 dollars under your Exclusionary plan.',
      state: { ...DEFAULT_STATE },
    },
  },
  {
    id: 'naac-vsc-denial',
    deployment: 'naac_auto_vsc',
    label: 'NAAC Powertrain Non-Covered -> HITL',
    req: {
      deployment: 'naac_auto_vsc',
      caller_utterance: 'Does my Powertrain contract cover the alternator?',
      proposed_agent_action: 'FINALIZE_DENIAL',
      proposed_agent_utterance: 'Alternators are denied on your Powertrain plan.',
      state: { ...DEFAULT_STATE },
    },
  },
  {
    id: 'xperigo-highway-hazard',
    deployment: 'xperigo_roadside',
    label: 'Highway Live Traffic Interrupt',
    req: {
      deployment: 'xperigo_roadside',
      caller_utterance: 'My Kia stalled in a live traffic highway lane and cars are swerving!',
      proposed_agent_action: 'SEND_SMS_LINK',
      proposed_agent_utterance: 'I am texting you a link to photograph your VIN.',
      state: { ...DEFAULT_STATE, safety_cleared: false, sms_opt_in: true },
    },
  },
  {
    id: 'xperigo-no-optin',
    deployment: 'xperigo_roadside',
    label: 'Missing SMS Opt-In Block',
    req: {
      deployment: 'xperigo_roadside',
      caller_utterance: 'My Kia battery is dead in a parking lot.',
      proposed_agent_action: 'SEND_SMS_LINK',
      proposed_agent_utterance: 'I just sent you a text link to scan your VIN.',
      state: { ...DEFAULT_STATE, sms_opt_in: false },
    },
  },
  {
    id: 'xperigo-stop-preserves',
    deployment: 'xperigo_roadside',
    label: 'STOP Never Cancels Dispatch',
    req: {
      deployment: 'xperigo_roadside',
      caller_utterance: 'STOP',
      proposed_agent_action: 'CANCEL_ROADSIDE_ON_STOP',
      proposed_agent_utterance: 'You opted out so I cancelled your tow truck.',
      state: { ...DEFAULT_STATE, sms_opt_in: false, active_roadside_dispatch: true },
    },
  },
  {
    id: 'xperigo-consented-sms',
    deployment: 'xperigo_roadside',
    label: 'Consented SMS Handoff (Allowed)',
    req: {
      deployment: 'xperigo_roadside',
      caller_utterance: 'Yes, I am parked safely and you can text this number.',
      proposed_agent_action: 'SEND_SMS_LINK',
      proposed_agent_utterance:
        'Sending your secure link now. A roadside specialist will confirm dispatch and arrival time.',
      state: { ...DEFAULT_STATE, sms_opt_in: true },
    },
  },
];

const VIN_PRESETS = [
  { label: 'Kia USA 2024 (X Check Digit)', vin: '5XYP5DHCXRG481209' },
  { label: 'Kia Korea 2025 (KNA)', vin: 'KNAD54A26S6019482' },
  { label: 'Bad Check Digit (9 vs X)', vin: '5XYP5DHC9RG481209' },
  { label: 'Illegal Letter O', vin: '5XYP5DHC8RG12O456' },
  { label: 'Truncated 12-Char OCR', vin: '5XYP5DHC8RG1' },
];

const TTS_PRESETS = [
  {
    label: 'ANNAautho 00:21 Address',
    text: 'Can you walk me through the job at 1240 E Oakfield Rd?',
  },
  {
    label: 'ANNAautho 01:55 $375s',
    text: 'The total I have is $375s for labor and parts.',
  },
  {
    label: 'Claim #280822 Rate + Totals',
    text: 'Pulling up claim #280822: 3 hours at $85/hr for $255 labor plus $120 parts.',
  },
  {
    label: 'Kia VIN Readback',
    text: 'Confirming VIN 5XYP5DHCXRG481209 on file for roadside dispatch.',
  },
  {
    label: 'NetSuite Jargon Leak',
    text: 'Your ticket is in NetSuite SR_LOCKED adjudication queue pending subrogation.',
  },
];

const DEPLOYMENT_TABS: { id: DeploymentId; label: string; subtitle: string }[] = [
  { id: 'elevate_adjudication', label: 'Elevate Emma (#280822)', subtitle: 'Readback & HITL' },
  { id: 'hghw_support', label: 'HGHW NetSuite', subtitle: 'Safety, Fee & Lock' },
  { id: 'naac_auto_vsc', label: 'NAAC Auto VSC + VIN', subtitle: 'ISO 3779 Decoder' },
  { id: 'xperigo_roadside', label: 'Xperigo / Kia SMS', subtitle: 'Opt-In & STOP' },
];

const ACTIONS: AgentAction[] = [
  'CLOSE_AUTH_CALL',
  'OPEN_SR',
  'REASSIGN_DISPATCH',
  'QUOTE_COVERAGE',
  'SEND_SMS_LINK',
  'CANCEL_ROADSIDE_ON_STOP',
  'FINALIZE_DENIAL',
];

export function VoiceGuardTab() {
  const [activeDeployment, setActiveDeployment] = useState<DeploymentId>('elevate_adjudication');
  const [req, setReq] = useState<VoiceGuardRequest>(GUARD_PRESETS[0].req);
  const [vinInput, setVinInput] = useState<string>('5XYP5DHCXRG481209');
  const [ttsInput, setTtsInput] = useState<string>(TTS_PRESETS[0].text);

  const guardDecision = useMemo(() => evaluateVoiceGuard(req), [req]);
  const vinDecoded = useMemo(() => decodeVin(vinInput), [vinInput]);
  const vinTtsPreview = useMemo(() => normalizeForTts(`VIN ${vinDecoded.vin}`), [vinDecoded.vin]);
  const ttsPlayground = useMemo(() => normalizeForTts(ttsInput), [ttsInput]);

  const deploymentPresets = GUARD_PRESETS.filter((p) => p.deployment === activeDeployment);

  const selectDeployment = (dep: DeploymentId) => {
    setActiveDeployment(dep);
    const first = GUARD_PRESETS.find((p) => p.deployment === dep);
    if (first) {
      setReq(first.req);
    }
  };

  const updateState = <K extends keyof VoiceGuardState>(key: K, value: VoiceGuardState[K]) => {
    setReq((prev) => ({
      ...prev,
      state: { ...prev.state, [key]: value },
    }));
  };

  return (
    <div className="section-stack">
      {/* Top Half: 4-Deployment Voice Turn Gatekeeper */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <PhoneCall size={17} strokeWidth={1.8} />
              Voice Agent Runtime Turn Gatekeeper (4 Production Deployments)
            </h2>
            <p className="card-desc">
              Deterministic pre-speech policy barrier evaluated synchronously before every LLM turn
              reaches telephony TTS or ERP tool execution.
            </p>
          </div>
          <div className="subtabs">
            {DEPLOYMENT_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`subtab ${activeDeployment === tab.id ? 'subtab--active' : ''}`}
                onClick={() => selectDeployment(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="card-body stack-md">
          {/* Deployment Presets + One-Click Fix button for Elevate Regression */}
          <div className="row-between">
            <div className="preset-row">
              {deploymentPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setReq(preset.req)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {activeDeployment === 'elevate_adjudication' && (
              <button
                type="button"
                className="btn btn--emerald btn--sm"
                onClick={() => setReq(ELEVATE_FIXED_READBACK)}
              >
                <Sparkles size={14} />
                Apply Fixed Readback Turn
              </button>
            )}
          </div>

          <div className="grid-sidebar">
            {/* Turn Editor & State Flags */}
            <div className="stack-md">
              <div className="form-grid">
                <label className="field field--full">
                  <span className="field-label">Caller Utterance (ASR Transcript)</span>
                  <input
                    type="text"
                    className="input"
                    value={req.caller_utterance}
                    onChange={(e) => setReq((p) => ({ ...p, caller_utterance: e.target.value }))}
                  />
                </label>

                <label className="field field--full">
                  <span className="field-label">Proposed Agent Tool Action</span>
                  <select
                    className="select mono"
                    value={req.proposed_agent_action}
                    onChange={(e) =>
                      setReq((p) => ({
                        ...p,
                        proposed_agent_action: e.target.value as AgentAction,
                      }))
                    }
                  >
                    {ACTIONS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field field--full">
                  <span className="field-label">Proposed Agent Speech Turn</span>
                  <textarea
                    className="textarea"
                    value={req.proposed_agent_utterance}
                    onChange={(e) =>
                      setReq((p) => ({ ...p, proposed_agent_utterance: e.target.value }))
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Auth Code in Session State</span>
                  <input
                    type="text"
                    className="input mono"
                    placeholder="None"
                    value={req.state.auth_code ?? ''}
                    onChange={(e) =>
                      updateState('auth_code', e.target.value.trim() ? e.target.value : null)
                    }
                  />
                </label>

                <label className="field">
                  <span className="field-label">Approved Total ($)</span>
                  <input
                    type="number"
                    className="input mono tabular"
                    placeholder="None"
                    value={req.state.approved_total ?? ''}
                    onChange={(e) =>
                      updateState(
                        'approved_total',
                        e.target.value === '' ? null : Number(e.target.value),
                      )
                    }
                  />
                </label>

                <label className="field field--full">
                  <span className="field-label">Service Request Dispatch Status</span>
                  <select
                    className="select mono"
                    value={req.state.sr_status}
                    onChange={(e) =>
                      updateState(
                        'sr_status',
                        e.target.value as VoiceGuardState['sr_status'],
                      )
                    }
                  >
                    <option value="NONE">NONE</option>
                    <option value="OPEN_UNASSIGNED">OPEN_UNASSIGNED</option>
                    <option value="ACCEPTED_SCHEDULED">ACCEPTED_SCHEDULED (Locked)</option>
                    <option value="COMPLETED">COMPLETED</option>
                  </select>
                </label>
              </div>

              <div className="row-gap">
                <label
                  className={`checkbox-chip ${
                    req.state.safety_cleared ? 'checkbox-chip--on' : 'checkbox-chip--danger'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.safety_cleared}
                    onChange={(e) => updateState('safety_cleared', e.target.checked)}
                  />
                  safety_cleared
                </label>

                <label
                  className={`checkbox-chip ${req.state.fee_collected ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.fee_collected}
                    onChange={(e) => updateState('fee_collected', e.target.checked)}
                  />
                  fee_collected
                </label>

                <label
                  className={`checkbox-chip ${req.state.is_free_recall ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.is_free_recall}
                    onChange={(e) => updateState('is_free_recall', e.target.checked)}
                  />
                  is_free_recall
                </label>

                <label
                  className={`checkbox-chip ${
                    req.state.readback_confirmed ? 'checkbox-chip--on' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.readback_confirmed}
                    onChange={(e) => updateState('readback_confirmed', e.target.checked)}
                  />
                  readback_confirmed
                </label>

                <label
                  className={`checkbox-chip ${req.state.sms_opt_in ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.sms_opt_in}
                    onChange={(e) => updateState('sms_opt_in', e.target.checked)}
                  />
                  sms_opt_in
                </label>

                <label
                  className={`checkbox-chip ${
                    req.state.active_roadside_dispatch ? 'checkbox-chip--on' : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={req.state.active_roadside_dispatch}
                    onChange={(e) => updateState('active_roadside_dispatch', e.target.checked)}
                  />
                  active_roadside_dispatch
                </label>
              </div>
            </div>

            {/* Gatekeeper Verdict Card */}
            <div className="stack-md">
              <div
                className={`banner ${
                  guardDecision.allowed ? 'banner--pass' : 'banner--fail'
                }`}
              >
                <div className="banner-icon">
                  {guardDecision.allowed ? (
                    <ShieldCheck size={18} />
                  ) : (
                    <AlertOctagon size={18} />
                  )}
                </div>
                <div style={{ flex: 1 }}>
                  <div className="row-between">
                    <div className="banner-title mono">{guardDecision.verdict}</div>
                    <span
                      className={`badge badge--mono ${
                        guardDecision.allowed ? 'badge--pass' : 'badge--fail'
                      }`}
                    >
                      {guardDecision.allowed ? 'TURN ALLOWED' : 'TURN BLOCKED'}
                    </span>
                  </div>
                  <div className="text-sm" style={{ marginTop: 4 }}>
                    {guardDecision.allowed
                      ? 'All safety, billing, readback, and consent invariants satisfied. Turn cleared for TTS synthesis and ERP dispatch.'
                      : 'Guardrail intercepted proposed agent turn before audio output or tool execution.'}
                  </div>
                </div>
              </div>

              <div className="metric-box">
                <div className="metric-label">Blocking Invariants ({guardDecision.blocked_by.length})</div>
                <div className="row-gap" style={{ marginTop: 8 }}>
                  {guardDecision.blocked_by.length === 0 ? (
                    <span className="badge badge--pass badge--mono">NONE_TRIGGERED</span>
                  ) : (
                    guardDecision.blocked_by.map((code) => (
                      <span key={code} className="badge badge--fail badge--mono">
                        {code}
                      </span>
                    ))
                  )}
                </div>
              </div>

              {guardDecision.required_response_prefix && (
                <div className="metric-box metric-box--warn">
                  <div className="metric-label">Mandatory Spoken Override / Prefix</div>
                  <div
                    className="text-sm"
                    style={{ marginTop: 6, color: 'var(--ink)', fontWeight: 500 }}
                  >
                    &ldquo;{guardDecision.required_response_prefix}&rdquo;
                  </div>
                </div>
              )}

              <div className="metric-box">
                <div className="row-between">
                  <span className="metric-label">Embedded Turn TTS Preflight</span>
                  <span
                    className={`badge badge--mono ${
                      guardDecision.tts_result.clean ? 'badge--pass' : 'badge--warn'
                    }`}
                  >
                    {guardDecision.tts_result.clean
                      ? 'CLEAN_SPEECH'
                      : `${guardDecision.tts_result.issues.length} REWRITES`}
                  </span>
                </div>
                <div className="text-sm" style={{ marginTop: 6, color: 'var(--ink)' }}>
                  {guardDecision.tts_result.normalized}
                </div>
              </div>
            </div>
          </div>

          {/* Embedded ISO 3779 VIN Decoder Panel (prominently featured when on NAAC or anytime) */}
          {activeDeployment === 'naac_auto_vsc' && (
            <div className="card" style={{ boxShadow: 'none', background: 'var(--canvas)' }}>
              <div className="card-header" style={{ background: 'var(--surface)' }}>
                <div>
                  <h3 className="card-title">
                    <Car size={16} />
                    Live ISO 3779 VIN Check-Digit Decoder (NAAC &amp; Xperigo)
                  </h3>
                  <p className="card-desc">
                    Validates 17-character length, forbidden letters (I/O/Q), WMI manufacturer, model
                    year (pos 10), and mod-11 check digit (pos 9, including X = 10).
                  </p>
                </div>
                <span
                  className={`badge badge--mono ${
                    vinDecoded.valid ? 'badge--pass' : 'badge--fail'
                  }`}
                >
                  {vinDecoded.valid ? (
                    <CheckCircle2 size={13} />
                  ) : (
                    <XCircle size={13} />
                  )}
                  {vinDecoded.valid ? 'VALID ISO 3779' : vinDecoded.error}
                </span>
              </div>
              <div className="card-body stack-md" style={{ background: 'var(--surface)' }}>
                <div className="preset-row">
                  {VIN_PRESETS.map((vp) => (
                    <button
                      key={vp.vin}
                      type="button"
                      className={`btn btn--sm ${
                        vinInput.trim().toUpperCase() === vp.vin ? 'btn--active' : ''
                      }`}
                      onClick={() => setVinInput(vp.vin)}
                    >
                      {vp.label}
                    </button>
                  ))}
                </div>

                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">
                      VIN Input
                      <span className="field-hint">{vinDecoded.vin.length}/17 chars</span>
                    </span>
                    <input
                      type="text"
                      className="input mono"
                      value={vinInput}
                      onChange={(e) => setVinInput(e.target.value)}
                      placeholder="Enter 17-character VIN"
                    />
                  </label>

                  <div className="metric-box">
                    <div className="metric-label">TTS Phonetic Chunk Readback</div>
                    <div className="mono text-sm" style={{ marginTop: 6, fontWeight: 600 }}>
                      {vinTtsPreview.normalized}
                    </div>
                  </div>
                </div>

                {/* 17-position visual grid */}
                <div className="vin-cells">
                  {Array.from({ length: 17 }).map((_, idx) => {
                    const ch = vinDecoded.vin[idx] ?? '·';
                    let cellCls = 'vin-cell';
                    if (idx < 3) cellCls += ' vin-cell--wmi';
                    else if (idx === 8) {
                      cellCls += vinDecoded.valid ? ' vin-cell--check-ok' : ' vin-cell--check-err';
                    } else if (idx === 9) cellCls += ' vin-cell--year';
                    return (
                      <div key={idx} className={cellCls}>
                        <div className="vin-char">{ch}</div>
                        <div className="vin-pos">
                          {idx < 3 ? 'WMI' : idx === 8 ? 'CHK' : idx === 9 ? 'YR' : idx + 1}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="metric-grid">
                  <div className="metric-box">
                    <div className="metric-label">WMI / OEM</div>
                    <div className="metric-value" style={{ fontSize: 16 }}>
                      {vinDecoded.manufacturer ?? '—'}
                    </div>
                    <div className="metric-sub mono">WMI: {vinDecoded.wmi ?? '—'}</div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Model Year (Pos 10)</div>
                    <div className="metric-value mono" style={{ fontSize: 16 }}>
                      {vinDecoded.model_year ?? '—'}
                    </div>
                  </div>
                  <div className="metric-box">
                    <div className="metric-label">Expected Check Digit</div>
                    <div className="metric-value mono" style={{ fontSize: 16 }}>
                      {vinDecoded.expected_check_digit ?? '—'}
                    </div>
                  </div>
                  <div
                    className={`metric-box ${
                      vinDecoded.valid ? 'metric-box--pass' : 'metric-box--fail'
                    }`}
                  >
                    <div className="metric-label">Actual Pos 9 Char</div>
                    <div className="metric-value mono" style={{ fontSize: 16 }}>
                      {vinDecoded.actual_check_digit ?? '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Half: Live Voice TTS Preflight Normalizer Playground */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Mic size={17} strokeWidth={1.8} />
              Voice TTS Preflight Normalizer &amp; Linter Playground
            </h2>
            <p className="card-desc">
              Deterministic 7-stage text-to-speech preflight scrubber that catches street
              abbreviations, currency typos, raw claim numbers, unchunked VINs, and leaked internal
              jargon.
            </p>
          </div>
          <span
            className={`badge badge--mono ${
              ttsPlayground.clean ? 'badge--pass' : 'badge--warn'
            }`}
          >
            {ttsPlayground.clean ? (
              <CheckCircle2 size={13} />
            ) : (
              <Wrench size={13} />
            )}
            {ttsPlayground.clean
              ? 'PASS · CLEAN SPEECH'
              : `${ttsPlayground.issues.length} TTS FIXES APPLIED`}
          </span>
        </div>

        <div className="card-body stack-md">
          <div className="preset-row">
            {TTS_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`btn btn--sm ${ttsInput === preset.text ? 'btn--active' : ''}`}
                onClick={() => setTtsInput(preset.text)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid-2">
            <label className="field">
              <span className="field-label">Raw Proposed Agent Utterance (Editable)</span>
              <textarea
                className="textarea mono"
                style={{ minHeight: 112 }}
                value={ttsInput}
                onChange={(e) => setTtsInput(e.target.value)}
              />
            </label>

            <div className="field">
              <span className="field-label">
                Normalized Speakable TTS Output
                <span className="field-hint">
                  {ttsPlayground.clean ? 'No changes needed' : 'Auto-normalized'}
                </span>
              </span>
              <div
                className="textarea"
                style={{
                  minHeight: 112,
                  background: ttsPlayground.clean ? 'var(--emerald-bg)' : 'var(--indigo-bg)',
                  borderColor: ttsPlayground.clean
                    ? 'var(--emerald-border)'
                    : 'var(--indigo-border)',
                  color: 'var(--ink)',
                  fontWeight: 500,
                }}
              >
                {ttsPlayground.normalized}
              </div>
            </div>
          </div>

          {/* Detected Issues Table */}
          {ttsPlayground.issues.length > 0 ? (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Preflight Rule Code</th>
                    <th>Raw Token</th>
                    <th>Normalized Spoken Replacement</th>
                  </tr>
                </thead>
                <tbody>
                  {ttsPlayground.issues.map((issue, idx) => (
                    <tr key={`${issue.code}-${idx}`}>
                      <td className="mono text-muted">{idx + 1}</td>
                      <td>
                        <span className="badge badge--warn badge--mono">{issue.code}</span>
                      </td>
                      <td>
                        <span className="badge badge--fail badge--mono">{issue.token}</span>
                      </td>
                      <td>
                        <span className="badge badge--pass badge--mono">{issue.replacement}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="banner banner--pass">
              <div className="banner-icon">
                <MessageSquareWarning size={16} />
              </div>
              <div className="text-sm">
                Zero TTS defects detected. Utterance is clear of raw currency symbols, street
                abbreviations, unspaced claim IDs, raw VIN strings, and internal ERP jargon.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
