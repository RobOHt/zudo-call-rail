import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { canonicalJson, compileEnterpriseOutbox, sha256 } from '../engine';
import type { OutboxRequest, OutboxResult } from '../engine';

const GENESIS_HASH = '0'.repeat(64);

interface OutboxPreset {
  id: string;
  label: string;
  req: Omit<OutboxRequest, 'prev_audit_hash'>;
}

const OUTBOX_PRESETS: OutboxPreset[] = [
  {
    id: 'hghw-paid-pii',
    label: 'HGHW NetSuite Paid SR + PII Scrub',
    req: {
      tenant: 'hghw',
      claim_id: 'SR-90122',
      action: 'CREATE_SR',
      caller_name: 'Jordan R.',
      property_or_vin: '123 Maple Lane',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 420.0,
      raw_transcript_note:
        'Caller paid $90 fee with card 4532-1190-8832-4410, callback 415-555-0192, email jordan@example.com. Built-in dishwasher drain assembly verified.',
    },
  },
  {
    id: 'hghw-recall',
    label: 'HGHW 14-Day Free Recall',
    req: {
      tenant: 'hghw',
      claim_id: 'SR-88412',
      action: 'CREATE_SR',
      caller_name: 'Jordan R.',
      property_or_vin: '123 Oak Lane',
      coverage_verified: true,
      fee_collected: false,
      is_free_recall: true,
      approved_total: 310.0,
      raw_transcript_note:
        'Homeowner reported same dishwasher drain issue 14 days post repair. Service fee waived under 30-day recall.',
    },
  },
  {
    id: 'elevate-280822',
    label: 'Elevate #280822 Pool Seals Auth',
    req: {
      tenant: 'elevate',
      claim_id: 'CLM-280822',
      action: 'AUTHORIZE_CLAIM',
      caller_name: 'Pool Tech #14',
      property_or_vin: '1240 East Oakfield Road',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 375.0,
      raw_transcript_note:
        'Authorization AUTH-280822 confirmed for 375 dollars total (255 labor, 120 parts). Contractor confirmed numbers.',
    },
  },
  {
    id: 'naac-hitl-hold',
    label: 'NAAC PCMI Teardown Hold (HITL)',
    req: {
      tenant: 'naac',
      claim_id: 'VSC-77410',
      action: 'HOLD_HITL',
      caller_name: 'Service Advisor M.',
      property_or_vin: '5XYP5DHCXRG481209',
      coverage_verified: false,
      fee_collected: false,
      is_free_recall: false,
      approved_total: null,
      raw_transcript_note:
        'Transmission claim $4,800 with OEM parts request routed for inspector teardown. Direct desk 312-555-0148.',
    },
  },
  {
    id: 'xperigo-roadside',
    label: 'Xperigo / Kia Roadside Dispatch',
    req: {
      tenant: 'xperigo',
      claim_id: 'KIA-RS-4012',
      action: 'ROADSIDE_INTAKE',
      caller_name: 'Priya S.',
      property_or_vin: '5XYP5DHCXRG481209',
      coverage_verified: true,
      fee_collected: true,
      is_free_recall: false,
      approved_total: 0.0,
      raw_transcript_note:
        'Safe parking lot, flat tire, GPS shared via opted-in SMS link. Callback priya.s@example.com.',
    },
  },
];

interface ChainBlock {
  seq: number;
  tenant: OutboxRequest['tenant'];
  claim_id: string;
  action: OutboxRequest['action'];
  prev_audit_hash: string;
  stored_audit_hash: string;
  idempotency_key: string;
  status: OutboxResult['status'];
  redacted_note: string;
  erp_system: string;
  tampered: boolean;
}

function buildInitialChain(): ChainBlock[] {
  const r1 = compileEnterpriseOutbox({
    ...OUTBOX_PRESETS[0].req,
    prev_audit_hash: GENESIS_HASH,
  });
  const b1: ChainBlock = {
    seq: 1,
    tenant: OUTBOX_PRESETS[0].req.tenant,
    claim_id: OUTBOX_PRESETS[0].req.claim_id,
    action: OUTBOX_PRESETS[0].req.action,
    prev_audit_hash: GENESIS_HASH,
    stored_audit_hash: r1.audit_hash,
    idempotency_key: r1.idempotency_key,
    status: r1.status,
    redacted_note: r1.redacted_note,
    erp_system: r1.erp_system,
    tampered: false,
  };

  const r2 = compileEnterpriseOutbox({
    ...OUTBOX_PRESETS[2].req,
    prev_audit_hash: b1.stored_audit_hash,
  });
  const b2: ChainBlock = {
    seq: 2,
    tenant: OUTBOX_PRESETS[2].req.tenant,
    claim_id: OUTBOX_PRESETS[2].req.claim_id,
    action: OUTBOX_PRESETS[2].req.action,
    prev_audit_hash: b1.stored_audit_hash,
    stored_audit_hash: r2.audit_hash,
    idempotency_key: r2.idempotency_key,
    status: r2.status,
    redacted_note: r2.redacted_note,
    erp_system: r2.erp_system,
    tampered: false,
  };

  return [b1, b2];
}

function recomputeBlockHash(block: ChainBlock, expectedPrevHash: string): string {
  return sha256(
    canonicalJson({
      claim_id: block.claim_id,
      idempotency_key: block.idempotency_key,
      prev_audit_hash: expectedPrevHash,
      redacted_note: block.redacted_note,
      status: block.status,
      tenant: block.tenant,
    }),
  );
}

export function EnterpriseOutboxTab() {
  const [chain, setChain] = useState<ChainBlock[]>(() => buildInitialChain());
  const [activePreset, setActivePreset] = useState<string>(OUTBOX_PRESETS[0].id);
  const [draft, setDraft] = useState<Omit<OutboxRequest, 'prev_audit_hash'>>(OUTBOX_PRESETS[0].req);

  const headHash = chain.length > 0 ? chain[chain.length - 1].stored_audit_hash : GENESIS_HASH;

  const compiled = useMemo(
    () =>
      compileEnterpriseOutbox({
        ...draft,
        prev_audit_hash: headHash,
      }),
    [draft, headHash],
  );

  // Verify every block's hash and link integrity
  const chainVerification = useMemo(() => {
    let runningPrev = GENESIS_HASH;
    return chain.map((block) => {
      const linkValid = block.prev_audit_hash === runningPrev;
      const expectedHash = recomputeBlockHash(block, runningPrev);
      const hashValid = expectedHash === block.stored_audit_hash;
      const valid = linkValid && hashValid;
      runningPrev = expectedHash;
      return {
        block,
        valid,
        linkValid,
        hashValid,
        recomputedHash: expectedHash,
      };
    });
  }, [chain]);

  const chainIntact = chainVerification.every((v) => v.valid);

  const appendToChain = () => {
    const newBlock: ChainBlock = {
      seq: chain.length + 1,
      tenant: draft.tenant,
      claim_id: draft.claim_id,
      action: draft.action,
      prev_audit_hash: headHash,
      stored_audit_hash: compiled.audit_hash,
      idempotency_key: compiled.idempotency_key,
      status: compiled.status,
      redacted_note: compiled.redacted_note,
      erp_system: compiled.erp_system,
      tampered: false,
    };
    setChain((prev) => [...prev, newBlock]);
  };

  const simulateTamper = (seq: number) => {
    setChain((prev) =>
      prev.map((b) =>
        b.seq === seq
          ? {
              ...b,
              redacted_note: `${b.redacted_note} [UNAUTHORIZED MANUAL OVERRIDE: $9,999]`,
              tampered: true,
            }
          : b,
      ),
    );
  };

  const resetChain = () => {
    setChain(buildInitialChain());
  };

  const updateDraft = <K extends keyof Omit<OutboxRequest, 'prev_audit_hash'>>(
    key: K,
    val: Omit<OutboxRequest, 'prev_audit_hash'>[K],
  ) => {
    setActivePreset('custom');
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <div className="section-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Database size={17} strokeWidth={1.8} />
              Idempotent Enterprise ERP Outbox &amp; SOC 2 Redaction Compiler
            </h2>
            <p className="card-desc">
              Compiles voice call outcomes into idempotent ERP write-back packets for Oracle
              NetSuite, Elevate Claims Admin, PCMI PCRS, and Xperigo with PII scrubbing and 60-day
              retention metadata.
            </p>
          </div>
          <div className="row-gap">
            <span className="badge badge--indigo badge--mono">
              <Lock size={12} />
              RETENTION TTL: {compiled.retention_delete_after_days} DAYS
            </span>
            <span
              className={`badge badge--mono ${
                compiled.status === 'READY_TO_COMMIT' ? 'badge--pass' : 'badge--warn'
              }`}
            >
              {compiled.status}
            </span>
          </div>
        </div>

        <div className="card-body stack-md">
          <div className="preset-row">
            {OUTBOX_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`btn btn--sm ${activePreset === preset.id ? 'btn--active' : ''}`}
                onClick={() => {
                  setActivePreset(preset.id);
                  setDraft(preset.req);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid-sidebar">
            {/* Left: Outbox Composer Form */}
            <div className="stack-md">
              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Tenant / Target ERP</span>
                  <select
                    className="select"
                    value={draft.tenant}
                    onChange={(e) =>
                      updateDraft('tenant', e.target.value as OutboxRequest['tenant'])
                    }
                  >
                    <option value="hghw">HGHW &rarr; Oracle NetSuite</option>
                    <option value="elevate">Elevate &rarr; Elevate Claims Admin</option>
                    <option value="naac">NAAC &rarr; PCMI PCRS</option>
                    <option value="xperigo">Xperigo &rarr; Xperigo Roadside Dispatch</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Outbox Write Action</span>
                  <select
                    className="select mono"
                    value={draft.action}
                    onChange={(e) =>
                      updateDraft('action', e.target.value as OutboxRequest['action'])
                    }
                  >
                    <option value="CREATE_SR">CREATE_SR</option>
                    <option value="AUTHORIZE_CLAIM">AUTHORIZE_CLAIM</option>
                    <option value="ROADSIDE_INTAKE">ROADSIDE_INTAKE</option>
                    <option value="HOLD_HITL">HOLD_HITL (Quarantine)</option>
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">Claim / SR Identifier</span>
                  <input
                    type="text"
                    className="input mono"
                    value={draft.claim_id}
                    onChange={(e) => updateDraft('claim_id', e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Caller / Contractor Name</span>
                  <input
                    type="text"
                    className="input"
                    value={draft.caller_name}
                    onChange={(e) => updateDraft('caller_name', e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Property Address or VIN</span>
                  <input
                    type="text"
                    className="input mono"
                    value={draft.property_or_vin}
                    onChange={(e) => updateDraft('property_or_vin', e.target.value)}
                  />
                </label>

                <label className="field">
                  <span className="field-label">Approved Total ($)</span>
                  <input
                    type="number"
                    className="input mono tabular"
                    placeholder="None"
                    value={draft.approved_total ?? ''}
                    onChange={(e) =>
                      updateDraft(
                        'approved_total',
                        e.target.value === '' ? null : Number(e.target.value),
                      )
                    }
                  />
                </label>

                <label className="field field--full">
                  <span className="field-label">
                    Raw Transcript Staff Note (Test Card PAN, Email, Phone PII)
                  </span>
                  <textarea
                    className="textarea mono"
                    style={{ minHeight: 96 }}
                    value={draft.raw_transcript_note}
                    onChange={(e) => updateDraft('raw_transcript_note', e.target.value)}
                  />
                </label>
              </div>

              <div className="row-gap">
                <label
                  className={`checkbox-chip ${draft.coverage_verified ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={draft.coverage_verified}
                    onChange={(e) => updateDraft('coverage_verified', e.target.checked)}
                  />
                  coverage_verified
                </label>
                <label
                  className={`checkbox-chip ${draft.fee_collected ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={draft.fee_collected}
                    onChange={(e) => updateDraft('fee_collected', e.target.checked)}
                  />
                  fee_collected
                </label>
                <label
                  className={`checkbox-chip ${draft.is_free_recall ? 'checkbox-chip--on' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={draft.is_free_recall}
                    onChange={(e) => updateDraft('is_free_recall', e.target.checked)}
                  />
                  is_free_recall
                </label>
              </div>

              <div>
                <button type="button" className="btn btn--primary" onClick={appendToChain}>
                  <Plus size={14} />
                  Append Compiled Packet to Tamper-Evident Audit Chain
                </button>
              </div>
            </div>

            {/* Right: Morning Staff Handoff Card & Redaction Diff */}
            <div className="stack-md">
              {/* Morning Staff Handoff Card (HGHW Case Study Pattern) */}
              <div className="card" style={{ boxShadow: 'none' }}>
                <div className="card-header" style={{ padding: '12px 16px' }}>
                  <h3 className="card-title" style={{ fontSize: 13.5 }}>
                    <ClipboardCheck size={15} />
                    Morning Staff Handoff Card
                  </h3>
                  <span className="badge badge--indigo badge--mono">{compiled.erp_system}</span>
                </div>
                <div className="card-body--compact stack-md">
                  <div className="metric-grid-3">
                    <div
                      className={`metric-box ${
                        compiled.staff_card.coverage_verified
                          ? 'metric-box--pass'
                          : 'metric-box--warn'
                      }`}
                    >
                      <div className="metric-label">Coverage Verified</div>
                      <div className="metric-value mono" style={{ fontSize: 15 }}>
                        {compiled.staff_card.coverage_verified ? 'YES' : 'NO'}
                      </div>
                    </div>

                    <div
                      className={`metric-box ${
                        compiled.staff_card.fee_status === 'PENDING'
                          ? 'metric-box--warn'
                          : 'metric-box--pass'
                      }`}
                    >
                      <div className="metric-label">Fee Status</div>
                      <div className="metric-value mono" style={{ fontSize: 14 }}>
                        {compiled.staff_card.fee_status}
                      </div>
                    </div>

                    <div
                      className={`metric-box ${
                        compiled.staff_card.claim_opened
                          ? 'metric-box--pass'
                          : 'metric-box--warn'
                      }`}
                    >
                      <div className="metric-label">Claim Opened</div>
                      <div className="metric-value mono" style={{ fontSize: 15 }}>
                        {compiled.staff_card.claim_opened ? 'YES' : 'QUARANTINED'}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="row-between" style={{ marginBottom: 6 }}>
                      <span className="metric-label">Clean Redacted Staff Note (Safe to Persist)</span>
                      <div className="row-gap">
                        {compiled.pii_redactions.length === 0 ? (
                          <span className="badge badge--pass badge--mono">ZERO_PII_DETECTED</span>
                        ) : (
                          compiled.pii_redactions.map((code) => (
                            <span key={code} className="badge badge--fail badge--mono">
                              REDACTED: {code}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    <div
                      className="metric-box"
                      style={{
                        background: 'var(--emerald-bg)',
                        borderColor: 'var(--emerald-border)',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 12,
                        color: 'var(--ink)',
                      }}
                    >
                      {compiled.redacted_note}
                    </div>
                  </div>

                  {/* Deterministic Idempotency Key & Audit Hash Preview */}
                  <div className="form-grid">
                    <div className="metric-box">
                      <div className="metric-label">Idempotency Key (24-Hex)</div>
                      <div className="mono text-sm" style={{ marginTop: 4, fontWeight: 600 }}>
                        {compiled.idempotency_key}
                      </div>
                      <div className="metric-sub">
                        SHA-256(action, claim_id, tenant)[:24]
                      </div>
                    </div>
                    <div className="metric-box">
                      <div className="metric-label">Retention Policy (zudo.work/security)</div>
                      <div className="mono text-sm" style={{ marginTop: 4, fontWeight: 600 }}>
                        AUTO-DELETE @ {compiled.retention_delete_after_days} DAYS
                      </div>
                      <div className="metric-sub">SOC 2 data minimization TTL</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tamper-Evident SHA-256 Audit Hash Chain */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Link2 size={17} strokeWidth={1.8} />
              Tamper-Evident SHA-256 ERP Audit Hash Chain
            </h2>
            <p className="card-desc">
              Every outbox write links cryptographically to <span className="code-inline">prev_audit_hash</span>.
              Mutating any historical redacted note invalidates all downstream hashes immediately.
            </p>
          </div>
          <div className="row-gap">
            <span
              className={`badge badge--mono ${chainIntact ? 'badge--pass' : 'badge--fail'}`}
            >
              {chainIntact ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
              {chainIntact
                ? `CHAIN VERIFIED (${chain.length} BLOCKS)`
                : 'CHAIN INTEGRITY VIOLATED'}
            </span>
            <button type="button" className="btn btn--sm" onClick={resetChain}>
              <RotateCcw size={13} />
              Reset Valid Chain
            </button>
          </div>
        </div>

        <div className="card-body stack-md">
          {!chainIntact && (
            <div className="banner banner--fail">
              <div className="banner-icon">
                <AlertTriangle size={16} />
              </div>
              <div>
                <div className="banner-title">
                  Cryptographic Tampering Detected in Outbox Audit Ledger
                </div>
                <div className="text-sm">
                  Stored SHA-256 digest no longer matches recomputed canonical JSON hash, cascading
                  failure to subsequent blocks. Click &ldquo;Reset Valid Chain&rdquo; to restore clean
                  state.
                </div>
              </div>
            </div>
          )}

          <div className="chain-list">
            {chainVerification.map(({ block, valid, recomputedHash }, idx) => (
              <div key={`${block.seq}-${block.stored_audit_hash}`}>
                {idx > 0 && (
                  <div className="chain-connector">
                    <span>&darr; prev_audit_hash = {block.prev_audit_hash.slice(0, 16)}...</span>
                  </div>
                )}
                <div
                  className={`chain-block ${valid ? 'chain-block--valid' : 'chain-block--broken'}`}
                >
                  <div className="row-between">
                    <div className="row-gap">
                      <span className="badge badge--neutral badge--mono">BLOCK #{block.seq}</span>
                      <span className="badge badge--indigo badge--mono">{block.erp_system}</span>
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {block.claim_id}
                      </span>
                      <span
                        className={`badge badge--mono ${
                          block.status === 'READY_TO_COMMIT' ? 'badge--pass' : 'badge--warn'
                        }`}
                      >
                        {block.status}
                      </span>
                    </div>
                    <div className="row-gap">
                      <span
                        className={`badge badge--mono ${valid ? 'badge--pass' : 'badge--fail'}`}
                      >
                        {valid ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                        {valid ? 'HASH VALID' : 'HASH MISMATCH'}
                      </span>
                      {!block.tampered && (
                        <button
                          type="button"
                          className="btn btn--danger btn--sm"
                          onClick={() => simulateTamper(block.seq)}
                        >
                          Simulate Tampering
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="text-sm" style={{ marginTop: 8, color: 'var(--ink)' }}>
                    {block.redacted_note}
                  </div>

                  <div
                    className="grid-2 text-xs mono text-muted"
                    style={{ marginTop: 8, gap: 8 }}
                  >
                    <div>
                      <strong>Stored SHA-256:</strong> {block.stored_audit_hash}
                    </div>
                    <div>
                      <strong>Recomputed:</strong>{' '}
                      <span style={{ color: valid ? 'var(--emerald)' : 'var(--rose)' }}>
                        {recomputedHash}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
