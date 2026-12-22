import { Fragment, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Flame,
  Hash,
  Search,
  Terminal,
  XCircle,
} from 'lucide-react';
import { getEvalCases, runEvalSuite } from '../engine';
import type { ChaosFaultConfig, EvalCategory } from '../engine';

const CATEGORY_META: Record<EvalCategory, { label: string; short: string }> = {
  safety_first: { label: 'Safety-First Interrupts', short: 'Safety' },
  contract_coverage: { label: 'Contract Coverage Matrix', short: 'Coverage' },
  fee_and_recall: { label: 'Service Fee & 30d Recall', short: 'Fee & Recall' },
  adjudication_readback: { label: 'Adjudication & Readback', short: 'Readback' },
  dispatch_and_multi_sr: { label: 'Dispatch Lock & Outbox', short: 'Dispatch' },
  auto_vsc_vin: { label: 'Auto VSC & ISO 3779 VIN', short: 'Auto / VIN' },
  roadside_sms: { label: 'Xperigo Roadside SMS', short: 'Roadside' },
  tts_and_audio_preflight: { label: 'TTS & Audio Preflight', short: 'TTS / Audio' },
};

const ALL_CATEGORIES = Object.keys(CATEGORY_META) as EvalCategory[];

export function EvalHarnessTab() {
  const allCases = useMemo(() => getEvalCases(), []);
  const caseById = useMemo(
    () => new Map(allCases.map((c) => [c.id, c])),
    [allCases],
  );

  const [chaos, setChaos] = useState<ChaosFaultConfig>({
    disableReadbackGate: false,
    disableSafetyInterrupt: false,
    disableTtsNormalization: false,
  });

  const [selectedCategory, setSelectedCategory] = useState<EvalCategory | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pass' | 'fail'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedHash, setCopiedHash] = useState<boolean>(false);

  const baselineReport = useMemo(() => runEvalSuite(), []);
  const chaosActive = Boolean(
    chaos.disableReadbackGate || chaos.disableSafetyInterrupt || chaos.disableTtsNormalization,
  );
  const report = useMemo(
    () => (chaosActive ? runEvalSuite(chaos) : baselineReport),
    [baselineReport, chaos, chaosActive],
  );

  const categoryStats = useMemo(() => {
    return ALL_CATEGORIES.map((cat) => {
      const items = report.results.filter((r) => r.category === cat);
      const passed = items.filter((r) => r.passed).length;
      return {
        category: cat,
        label: CATEGORY_META[cat].label,
        total: items.length,
        passed,
        failed: items.length - passed,
      };
    });
  }, [report.results]);

  const filteredResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return report.results.filter((r) => {
      if (selectedCategory !== 'all' && r.category !== selectedCategory) return false;
      if (statusFilter === 'pass' && !r.passed) return false;
      if (statusFilter === 'fail' && r.passed) return false;
      if (q) {
        const hay = `${r.id} ${r.title} ${r.kind} ${r.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.results, searchQuery, selectedCategory, statusFilter]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopySha = () => {
    void navigator.clipboard?.writeText(report.sha256);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 1800);
  };

  return (
    <div className="section-stack">
      {/* Canonical SHA-256 Parity Digest Banner */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Hash size={17} strokeWidth={1.8} />
              64-Case Deterministic Cross-Language Eval Harness (TS &harr; Python Parity)
            </h2>
            <p className="card-desc">
              Executes every case in <span className="code-inline">shared/eval_cases.json</span>{' '}
              live in the browser and hashes canonical JSON output with synchronous SHA-256.
            </p>
          </div>
          <span
            className={`badge badge--mono tabular ${
              report.failed === 0 ? 'badge--pass' : 'badge--fail'
            }`}
          >
            {report.failed === 0 ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
            {report.passed}/{report.total} PASSING ({report.failed} FAILED)
          </span>
        </div>

        <div className="card-body stack-md">
          <div className={`banner ${chaosActive ? 'banner--fail' : 'banner--indigo'}`}>
            <div className="banner-icon">
              {chaosActive ? <AlertTriangle size={17} /> : <Terminal size={17} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="row-between">
                <div className="banner-title">
                  {chaosActive
                    ? 'CHAOS REGRESSION DIGEST (DIVERGED FROM CANONICAL BASELINE)'
                    : 'CANONICAL SHA-256 EVAL DIGEST (TS & PYTHON SPEC PARITY)'}
                </div>
                <button type="button" className="btn btn--sm" onClick={handleCopySha}>
                  {copiedHash ? <Check size={13} /> : <Copy size={13} />}
                  {copiedHash ? 'Copied Digest' : 'Copy SHA-256'}
                </button>
              </div>
              <div
                className="mono"
                style={{
                  marginTop: 6,
                  fontSize: 13,
                  fontWeight: 600,
                  wordBreak: 'break-all',
                }}
              >
                {report.sha256}
              </div>
              {chaosActive ? (
                <div className="text-xs mono" style={{ marginTop: 4 }}>
                  Baseline clean SHA-256: {baselineReport.sha256}
                </div>
              ) : (
                <div className="text-xs" style={{ marginTop: 6 }}>
                  Verify identical digest from CLI:{' '}
                  <span className="code-inline">npm run eval:ts</span> and{' '}
                  <span className="code-inline">pytest</span>
                </div>
              )}
            </div>
          </div>

          {/* Chaos Regression Check Bar */}
          <div
            className="metric-box"
            style={{
              background: chaosActive ? 'var(--rose-bg)' : 'var(--canvas)',
              borderColor: chaosActive ? 'var(--rose-border)' : 'var(--border)',
            }}
          >
            <div className="row-between" style={{ marginBottom: 10 }}>
              <div className="row-gap">
                <Flame
                  size={15}
                  color={chaosActive ? 'var(--rose)' : 'var(--amber)'}
                />
                <span style={{ fontWeight: 600, fontSize: 13 }}>
                  Chaos Regression Check — Inject Simulated Production Bugs
                </span>
              </div>
              {chaosActive && (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    setChaos({
                      disableReadbackGate: false,
                      disableSafetyInterrupt: false,
                      disableTtsNormalization: false,
                    })
                  }
                >
                  Restore Clean Engine
                </button>
              )}
            </div>
            <div className="row-gap">
              <label
                className={`checkbox-chip ${
                  chaos.disableReadbackGate ? 'checkbox-chip--danger' : ''
                }`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(chaos.disableReadbackGate)}
                  onChange={(e) =>
                    setChaos((p) => ({ ...p, disableReadbackGate: e.target.checked }))
                  }
                />
                Disable Readback Gate (ANNAautho.wav)
              </label>

              <label
                className={`checkbox-chip ${
                  chaos.disableSafetyInterrupt ? 'checkbox-chip--danger' : ''
                }`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(chaos.disableSafetyInterrupt)}
                  onChange={(e) =>
                    setChaos((p) => ({ ...p, disableSafetyInterrupt: e.target.checked }))
                  }
                />
                Disable Safety-First Interrupt
              </label>

              <label
                className={`checkbox-chip ${
                  chaos.disableTtsNormalization ? 'checkbox-chip--danger' : ''
                }`}
              >
                <input
                  type="checkbox"
                  checked={Boolean(chaos.disableTtsNormalization)}
                  onChange={(e) =>
                    setChaos((p) => ({ ...p, disableTtsNormalization: e.target.checked }))
                  }
                />
                Disable TTS Normalizer
              </label>
            </div>
          </div>

          {/* 8 Category Progress Cards */}
          <div className="grid-4">
            {categoryStats.map((cs) => {
              const pct = cs.total > 0 ? (cs.passed / cs.total) * 100 : 0;
              const isSelected = selectedCategory === cs.category;
              return (
                <button
                  key={cs.category}
                  type="button"
                  onClick={() =>
                    setSelectedCategory((prev) => (prev === cs.category ? 'all' : cs.category))
                  }
                  className={`cat-card ${isSelected ? 'cat-card--selected' : ''} ${
                    cs.failed > 0 ? 'cat-card--failed' : ''
                  }`}
                >
                  <div className="row-between">
                    <span className="text-xs" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                      {cs.label}
                    </span>
                    <span
                      className={`badge badge--mono tabular ${
                        cs.failed === 0 ? 'badge--pass' : 'badge--fail'
                      }`}
                    >
                      {cs.passed}/{cs.total}
                    </span>
                  </div>
                  <div className="bar-track" style={{ marginTop: 10, height: 6 }}>
                    <div
                      className="bar-fill"
                      style={{
                        width: `${pct}%`,
                        background: cs.failed === 0 ? 'var(--emerald)' : 'var(--rose)',
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Filterable Expandable Case-by-Case Inspector */}
      <div className="card">
        <div className="card-header">
          <div className="preset-row">
            <button
              type="button"
              className={`btn btn--sm ${selectedCategory === 'all' ? 'btn--active' : ''}`}
              onClick={() => setSelectedCategory('all')}
            >
              All ({report.total})
            </button>
            {ALL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`btn btn--sm ${selectedCategory === cat ? 'btn--active' : ''}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {CATEGORY_META[cat].short}
              </button>
            ))}
          </div>

          <div className="row-gap">
            <div className="subtabs">
              <button
                type="button"
                className={`subtab ${statusFilter === 'all' ? 'subtab--active' : ''}`}
                onClick={() => setStatusFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                className={`subtab ${statusFilter === 'pass' ? 'subtab--active' : ''}`}
                onClick={() => setStatusFilter('pass')}
              >
                Pass ({report.passed})
              </button>
              <button
                type="button"
                className={`subtab ${statusFilter === 'fail' ? 'subtab--active' : ''}`}
                onClick={() => setStatusFilter('fail')}
              >
                Fail ({report.failed})
              </button>
            </div>

            <div style={{ position: 'relative', minWidth: 220 }}>
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--ink-muted)',
                }}
              />
              <input
                type="text"
                className="input"
                style={{ paddingLeft: 30 }}
                placeholder="Search ID, title, kind..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 36 }} />
                <th style={{ width: 80 }}>ID</th>
                <th style={{ width: 110 }}>Kind</th>
                <th>Test Case Scenario</th>
                <th style={{ width: 115 }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredResults.map((r) => {
                const isOpen = Boolean(expandedIds[r.id]);
                const rawCase = caseById.get(r.id);
                return (
                  <Fragment key={r.id}>
                    <tr
                      className="clickable-row"
                      onClick={() => toggleExpand(r.id)}
                    >
                      <td style={{ color: 'var(--ink-muted)' }}>
                        {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      </td>
                      <td className="mono" style={{ fontWeight: 600, color: 'var(--ink)' }}>
                        {r.id}
                      </td>
                      <td>
                        <span className="badge badge--neutral badge--mono">{r.kind}</span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500, color: 'var(--ink)' }}>{r.title}</div>
                        {r.mismatches.length > 0 && (
                          <div
                            className="mono text-xs"
                            style={{ color: 'var(--rose)', marginTop: 4 }}
                          >
                            {r.mismatches.join(' | ')}
                          </div>
                        )}
                      </td>
                      <td>
                        <span
                          className={`badge badge--mono ${
                            r.passed ? 'badge--pass' : 'badge--fail'
                          }`}
                        >
                          {r.passed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                          {r.passed ? 'PASS' : 'FAIL'}
                        </span>
                      </td>
                    </tr>
                    {isOpen && rawCase && (
                      <tr>
                        <td colSpan={5} style={{ background: 'var(--canvas)', padding: 16 }}>
                          <div className="grid-3">
                            <div className="stack-sm">
                              <span className="metric-label">Case Input</span>
                              <pre className="code-block" style={{ fontSize: 11, maxHeight: 260 }}>
                                {JSON.stringify(rawCase.input, null, 2)}
                              </pre>
                            </div>
                            <div className="stack-sm">
                              <span className="metric-label">Expected Assertions</span>
                              <pre className="code-block" style={{ fontSize: 11, maxHeight: 260 }}>
                                {JSON.stringify(rawCase.expect, null, 2)}
                              </pre>
                            </div>
                            <div className="stack-sm">
                              <span className="metric-label">Canonical Actual Summary</span>
                              <pre className="code-block" style={{ fontSize: 11, maxHeight: 260 }}>
                                {JSON.stringify(r.actual_summary, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}

              {filteredResults.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    style={{ textAlign: 'center', padding: 28, color: 'var(--ink-muted)' }}
                  >
                    No eval cases match the current category, status, or search filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
