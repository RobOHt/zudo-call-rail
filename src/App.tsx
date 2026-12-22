import { useMemo, useState } from 'react';
import {
  AudioWaveform,
  CheckCircle2,
  ClipboardCheck,
  Database,
  FileCode2,
  PhoneCall,
  Shield,
  Zap,
} from 'lucide-react';
import { runEvalSuite } from './engine';
import { ContractMatrixTab } from './components/ContractMatrixTab';
import { EnterpriseOutboxTab } from './components/EnterpriseOutboxTab';
import { EvalHarnessTab } from './components/EvalHarnessTab';
import { ForensicsTab } from './components/ForensicsTab';
import { VoiceGuardTab } from './components/VoiceGuardTab';

type TabId = 'forensics' | 'contracts' | 'guardrails' | 'outbox' | 'evals';

interface TabConfig {
  id: TabId;
  label: string;
  badge: string;
  icon: typeof AudioWaveform;
}

const TABS: TabConfig[] = [
  { id: 'forensics', label: 'Live zudo.work Audit', badge: '3 Findings', icon: AudioWaveform },
  { id: 'contracts', label: 'Contract Compiler', badge: '<2ms', icon: Zap },
  { id: 'guardrails', label: 'Voice Guardrails & TTS', badge: '4 Tenants', icon: PhoneCall },
  { id: 'outbox', label: 'ERP Outbox & SOC 2', badge: '60d TTL', icon: Database },
  { id: 'evals', label: '64-Case Eval Suite', badge: '64/64', icon: ClipboardCheck },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>('forensics');
  const evalSummary = useMemo(() => runEvalSuite(), []);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-row">
            <div className="brand-group">
              <div className="brand-mark" aria-hidden="true">
                <Shield size={19} strokeWidth={2.1} />
              </div>
              <div>
                <h1 className="brand-title">Zudo Call Rail</h1>
                <p className="brand-subtitle">
                  Deterministic Warranty Voice Guardrail, Contract Compiler &amp; Cross-Language Eval Workbench
                </p>
              </div>
            </div>

            <div className="kpi-strip">
              <span
                className={`status-chip tabular ${
                  evalSummary.failed === 0 ? 'status-chip--pass' : 'status-chip--rose'
                }`}
              >
                <CheckCircle2 size={13} />
                {evalSummary.passed}/{evalSummary.total} Evals Passing
              </span>
              <span className="status-chip status-chip--indigo">
                <Zap size={13} />
                Compiled Lookup &lt;2ms vs 23s PDF RAG
              </span>
              <span className="status-chip status-chip--amber">
                <AudioWaveform size={13} />
                3 Live Call Findings Verified
              </span>
              <span
                className="status-chip mono"
                title={`Canonical TS/Python Eval SHA-256: ${evalSummary.sha256}`}
              >
                <FileCode2 size={13} />
                TS/Python SHA-256: {evalSummary.sha256.slice(0, 10)}
              </span>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Workbench sections">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`nav-tab ${isActive ? 'nav-tab--active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Icon size={15} strokeWidth={1.85} />
                  <span>{tab.label}</span>
                  <span className="nav-tab-badge">
                    {tab.id === 'evals' ? `${evalSummary.passed}/${evalSummary.total}` : tab.badge}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="main-content">
        {activeTab === 'forensics' && <ForensicsTab />}
        {activeTab === 'contracts' && <ContractMatrixTab />}
        {activeTab === 'guardrails' && <VoiceGuardTab />}
        {activeTab === 'outbox' && <EnterpriseOutboxTab />}
        {activeTab === 'evals' && <EvalHarnessTab />}
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span>
            Zudo Call Rail &middot; Zero-PII Deterministic Engineering Workbench &middot; Shared Spec
            v2026.12.22
          </span>
          <span className="mono">
            SHA-256 {evalSummary.sha256.slice(0, 24)}...
          </span>
        </div>
      </footer>
    </div>
  );
}

export default App;
