import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileWarning,
  Globe,
  Scissors,
  Server,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import telemetryJson from '../../shared/audio_telemetry.json';
import { auditAudioEnvelope, round2 } from '../engine';

interface TelemetryEntry {
  file: string;
  duration_s: number;
  leading_silence_s: number;
  longest_mid_pause_s: number;
  longest_mid_pause_window: [number, number];
  bins: number;
  envelope: number[];
}

type AudioFileKey =
  | 'testimonial3.mp3'
  | 'dishwasherrepairorcashoutaud.mp3'
  | 'ANNAautho.wav'
  | 'testimonial1.mp3'
  | 'testimonial2.mp3';

interface TimelineMarker {
  time_s: number;
  label: string;
  severity: 'fail' | 'warn';
  detail: string;
}

interface ClipMeta {
  key: AudioFileKey;
  title: string;
  tenantLabel: string;
  headline: string;
  summary: string;
  highlightWindow: [number, number] | null;
  highlightLabel: string;
  markers: TimelineMarker[];
}

const TELEMETRY = telemetryJson as unknown as Record<AudioFileKey, TelemetryEntry>;

const CLIP_METADATA: ClipMeta[] = [
  {
    key: 'testimonial3.mp3',
    title: 'testimonial3.mp3',
    tenantLabel: 'zudo.work Homepage Asset',
    headline: '52.0s leading zero-bit digital silence before abrupt cut-in at "booked."',
    summary:
      'Over half of the public homepage showcase clip (52.0s of 95.54s) is digital zero silence before audio cuts in mid-sentence. A deterministic audio preflight gate blocks deployment and computes the exact -ss trim offset.',
    highlightWindow: [0, 52.0],
    highlightLabel: '52.0s Leading Digital Silence (Zero-Bit)',
    markers: [
      {
        time_s: 52.0,
        label: '00:52 Cut-In ("booked.")',
        severity: 'fail',
        detail: 'Speech starts abruptly mid-sentence after 52.0s of pure silence.',
      },
    ],
  },
  {
    key: 'dishwasherrepairorcashoutaud.mp3',
    title: 'dishwasherrepairorcashoutaud.mp3',
    tenantLabel: 'Elevate Homescriptions',
    headline: '23.0s mid-call contract lookup dead air vs 0.3s homepage latency SLA',
    summary:
      'Caller sits in dead air from 64.5s to 87.5s while runtime RAG searches unstructured warranty PDFs to verify the $4,000 dishwasher cap vs $332 cashout. Replacing PDF RAG with the compiled contract matrix drops lookup from 23,000ms to <2ms.',
    highlightWindow: [64.5, 87.5],
    highlightLabel: '23.0s Contract Lookup Dead Air (76.7x over 0.3s SLA)',
    markers: [
      {
        time_s: 64.5,
        label: '01:04 Lookup Stall Start',
        severity: 'fail',
        detail: 'Agent pauses to inspect dishwasher plan cap and cashout terms.',
      },
      {
        time_s: 87.5,
        label: '01:27 Response Resumes',
        severity: 'warn',
        detail: '23.0 seconds elapsed before returning coverage guidance.',
      },
    ],
  },
  {
    key: 'ANNAautho.wav',
    title: 'ANNAautho.wav',
    tenantLabel: 'Elevate Contractor Auth (#280822)',
    headline: '9.0s adjudication stall + TTS address/currency bugs + missed readback closeout',
    summary:
      'Live contractor authorization call exhibits three preventable rail failures: mispronounced street suffix ("E Oakfield Rd" -> "ard"), closing without reading back AUTH-280822 + $375 total (forcing contractor interruption), and TTS currency glitch ("$375" -> "375s").',
    highlightWindow: [83.5, 92.5],
    highlightLabel: '9.0s Adjudication Calculation Pause',
    markers: [
      {
        time_s: 21.0,
        label: '00:21 Street TTS ("Rd" -> "ard")',
        severity: 'warn',
        detail: 'Redacted pattern "1240 E Oakfield Rd" requires pre-TTS expansion to "1240 East Oakfield Road".',
      },
      {
        time_s: 102.0,
        label: '01:42 Missed Readback',
        severity: 'fail',
        detail: 'Agent attempts call closeout without stating AUTH-280822 or $375 total; contractor interrupts to verify.',
      },
      {
        time_s: 115.0,
        label: '01:55 Currency TTS ("$375s")',
        severity: 'fail',
        detail: 'Raw token "$375s" spoken verbatim instead of normalized "375 dollars".',
      },
    ],
  },
  {
    key: 'testimonial1.mp3',
    title: 'testimonial1.mp3',
    tenantLabel: 'Baseline Comparison (Elevate Diverter)',
    headline: '1.5s leading silence (at threshold) and 4.5s mid-call pause (marginal)',
    summary:
      'Demonstrates the multi-SR diverter valve call. Leading silence sits right on the 1.5s boundary while a 4.5s pause at 45.0s-49.5s just crosses the 4.0s dead-air threshold.',
    highlightWindow: [45.0, 49.5],
    highlightLabel: '4.5s Mid-Call Pause (0.5s over 4.0s limit)',
    markers: [],
  },
  {
    key: 'testimonial2.mp3',
    title: 'testimonial2.mp3',
    tenantLabel: 'Clean Baseline (HGHW Dispatch Lock)',
    headline: '0.0s leading silence and 2.0s max pause — passes preflight cleanly',
    summary:
      'Clean call profile with zero leading dead air and crisp 2.0s turn transitions. Correctly enforces the ACCEPTED_SCHEDULED dispatch lock invariant.',
    highlightWindow: null,
    highlightLabel: '',
    markers: [],
  },
];

const SIGNIN_PATCH_SNIPPET = `// Drop-in server-side tenant resolver replacing hardcoded client list ['elevate', 'hghw']
// POST /api/auth/resolve-tenant (Edge / Node runtime)
export async function POST(req: Request) {
  const { email } = (await req.json()) as { email?: string };
  const domain = email?.trim().toLowerCase().split('@')[1];
  if (!domain) {
    return Response.json({ error: 'INVALID_EMAIL' }, { status: 400 });
  }

  // Query indexed SSO / domain mapping table server-side (never expose tenant catalog in JS bundle)
  const tenant = await db.tenantDomains.findUnique({
    where: { domain, status: 'ACTIVE' },
    select: { slug: true, authProvider: true, ssoRedirectUrl: true },
  });

  // Constant-shape response prevents tenant enumeration while supporting unlimited enterprise orgs
  if (!tenant) {
    return Response.json({ mode: 'MAGIC_LINK', next: '/signin/check-email' });
  }
  return Response.json({
    mode: tenant.authProvider,
    tenantSlug: tenant.slug,
    redirectUrl: tenant.ssoRedirectUrl,
  });
}`;

function formatSeconds(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export function ForensicsTab() {
  const [selectedKey, setSelectedKey] = useState<AudioFileKey>('testimonial3.mp3');
  const [maxLeading, setMaxLeading] = useState<number>(1.5);
  const [maxMidPause, setMaxMidPause] = useState<number>(4.0);
  const [applyTrimPatch, setApplyTrimPatch] = useState<boolean>(false);
  const [hoveredBin, setHoveredBin] = useState<number | null>(null);
  const [auditSubtab, setAuditSubtab] = useState<'signin' | 'status' | 'copy'>('signin');
  const [copiedPatch, setCopiedPatch] = useState<boolean>(false);

  const meta = CLIP_METADATA.find((c) => c.key === selectedKey) ?? CLIP_METADATA[0];
  const rawTelemetry = TELEMETRY[selectedKey];

  const isTrimmable = selectedKey === 'testimonial3.mp3' && applyTrimPatch;

  const activeData = useMemo(() => {
    if (!isTrimmable) {
      return {
        duration_s: rawTelemetry.duration_s,
        leading_silence_s: rawTelemetry.leading_silence_s,
        longest_mid_pause_s: rawTelemetry.longest_mid_pause_s,
        envelope: rawTelemetry.envelope,
        highlightWindow: meta.highlightWindow,
        markers: meta.markers,
      };
    }

    const trimS = rawTelemetry.leading_silence_s; // 52.0s
    const startBin = Math.floor((trimS / rawTelemetry.duration_s) * rawTelemetry.envelope.length);
    const trimmedEnvelope = rawTelemetry.envelope.slice(startBin);
    const newDuration = round2(rawTelemetry.duration_s - trimS); // 43.54s
    return {
      duration_s: newDuration,
      leading_silence_s: 0.0,
      longest_mid_pause_s: rawTelemetry.longest_mid_pause_s,
      envelope: trimmedEnvelope,
      highlightWindow: null as [number, number] | null,
      markers: [
        {
          time_s: 0.0,
          label: '00:00 Trimmed Start (52.0s removed)',
          severity: 'warn' as const,
          detail: 'Preflight FFmpeg trim (-ss 52.0) removes zero-bit dead air cleanly.',
        },
      ],
    };
  }, [isTrimmable, meta.highlightWindow, meta.markers, rawTelemetry]);

  const auditResult = useMemo(
    () =>
      auditAudioEnvelope(
        {
          file: rawTelemetry.file,
          duration_s: activeData.duration_s,
          leading_silence_s: activeData.leading_silence_s,
          longest_mid_pause_s: activeData.longest_mid_pause_s,
        },
        {
          max_leading_silence_s: maxLeading,
          max_mid_pause_s: maxMidPause,
        },
      ),
    [activeData, maxLeading, maxMidPause, rawTelemetry.file],
  );

  const baselineResult = useMemo(
    () =>
      auditAudioEnvelope(
        {
          file: rawTelemetry.file,
          duration_s: rawTelemetry.duration_s,
          leading_silence_s: rawTelemetry.leading_silence_s,
          longest_mid_pause_s: rawTelemetry.longest_mid_pause_s,
        },
        {
          max_leading_silence_s: maxLeading,
          max_mid_pause_s: maxMidPause,
        },
      ),
    [maxLeading, maxMidPause, rawTelemetry],
  );

  // SVG Waveform geometry
  const svgWidth = 860;
  const svgHeight = 190;
  const padLeft = 10;
  const padRight = 10;
  const padTop = 34;
  const padBottom = 28;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = svgHeight - padTop - padBottom;
  const midY = padTop + plotH / 2;

  const binCount = activeData.envelope.length;
  const barStep = plotW / binCount;
  const barWidth = Math.max(3, barStep - 2.2);

  const timeToX = (t: number) =>
    padLeft + Math.min(1, Math.max(0, t / activeData.duration_s)) * plotW;

  const hoveredInfo =
    hoveredBin !== null && hoveredBin < binCount
      ? {
          time: (hoveredBin / binCount) * activeData.duration_s,
          rms: activeData.envelope[hoveredBin],
        }
      : null;

  const handleCopyPatch = () => {
    void navigator.clipboard?.writeText(SIGNIN_PATCH_SNIPPET);
    setCopiedPatch(true);
    setTimeout(() => setCopiedPatch(false), 1800);
  };

  return (
    <div className="section-stack">
      {/* File selector strip */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <AudioWaveform size={17} strokeWidth={1.8} />
              Live zudo.work Call-Audio Telemetry & Preflight Gate
            </h2>
            <p className="card-desc">
              Real measured 96-bin RMS envelopes extracted from published showcase recordings in{' '}
              <span className="code-inline">shared/audio_telemetry.json</span>.
            </p>
          </div>
          <div className="row-gap">
            <span
              className={`badge badge--mono ${
                auditResult.status === 'PASS' ? 'badge--pass' : 'badge--fail'
              }`}
            >
              {auditResult.status === 'PASS' ? (
                <CheckCircle2 size={13} />
              ) : (
                <XCircle size={13} />
              )}
              GATE: {auditResult.status}
            </span>
          </div>
        </div>

        <div className="card-body stack-md">
          <div className="preset-row">
            {CLIP_METADATA.map((clip) => {
              const t = TELEMETRY[clip.key];
              const res = auditAudioEnvelope({
                file: t.file,
                duration_s: t.duration_s,
                leading_silence_s: t.leading_silence_s,
                longest_mid_pause_s: t.longest_mid_pause_s,
              });
              const active = clip.key === selectedKey;
              return (
                <button
                  key={clip.key}
                  type="button"
                  onClick={() => {
                    setSelectedKey(clip.key);
                    setHoveredBin(null);
                  }}
                  className={`btn ${active ? 'btn--active' : ''}`}
                >
                  <span
                    className="status-dot"
                    style={{
                      color: res.status === 'PASS' ? 'var(--emerald)' : 'var(--rose)',
                    }}
                  />
                  <span className="mono">{clip.title}</span>
                </button>
              );
            })}
          </div>

          <div
            className={`banner ${
              auditResult.status === 'PASS' ? 'banner--pass' : 'banner--fail'
            }`}
          >
            <div className="banner-icon">
              {auditResult.status === 'PASS' ? (
                <CheckCircle2 size={16} />
              ) : (
                <FileWarning size={16} />
              )}
            </div>
            <div style={{ flex: 1 }}>
              <div className="banner-title">
                {meta.tenantLabel} — {isTrimmable ? 'Trim Patch Applied (Preflight Passing)' : meta.headline}
              </div>
              <div className="text-sm">{meta.summary}</div>
            </div>
          </div>

          {/* Interactive SVG Waveform */}
          <div className="waveform-frame">
            <div className="row-between" style={{ marginBottom: 8 }}>
              <div className="row-gap">
                <span className="badge badge--indigo badge--mono">{rawTelemetry.file}</span>
                <span className="text-xs text-muted mono tabular">
                  Duration: {activeData.duration_s.toFixed(2)}s ({binCount} measured RMS bins)
                </span>
              </div>
              <div className="text-xs mono tabular text-muted">
                {hoveredInfo
                  ? `Cursor ${formatSeconds(hoveredInfo.time)} · RMS ${hoveredInfo.rms.toFixed(3)}`
                  : 'Hover waveform bars to inspect exact timestamp and RMS amplitude'}
              </div>
            </div>

            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="waveform-svg"
              role="img"
              aria-label={`Measured RMS waveform for ${rawTelemetry.file}`}
              onMouseLeave={() => setHoveredBin(null)}
            >
              {/* Baseline center axis */}
              <line
                x1={padLeft}
                y1={midY}
                x2={svgWidth - padRight}
                y2={midY}
                stroke="#cbd5e1"
                strokeWidth="1"
              />

              {/* Highlighted defect window */}
              {activeData.highlightWindow && (
                <g>
                  <rect
                    x={timeToX(activeData.highlightWindow[0])}
                    y={padTop - 4}
                    width={Math.max(
                      4,
                      timeToX(activeData.highlightWindow[1]) -
                        timeToX(activeData.highlightWindow[0]),
                    )}
                    height={plotH + 8}
                    fill="#dc2626"
                    fillOpacity="0.11"
                    stroke="#dc2626"
                    strokeOpacity="0.45"
                    strokeDasharray="4 3"
                    rx="4"
                  />
                  <text
                    x={
                      timeToX(activeData.highlightWindow[0]) +
                      Math.max(
                        4,
                        timeToX(activeData.highlightWindow[1]) -
                          timeToX(activeData.highlightWindow[0]),
                      ) /
                        2
                    }
                    y={padTop - 12}
                    textAnchor="middle"
                    fill="#991b1b"
                    fontSize="11"
                    fontWeight="600"
                    fontFamily="Inter, sans-serif"
                  >
                    {meta.highlightLabel}
                  </text>
                </g>
              )}

              {/* RMS amplitude bars */}
              {activeData.envelope.map((rms, idx) => {
                const binTime = (idx / binCount) * activeData.duration_s;
                const inDefect =
                  activeData.highlightWindow !== null &&
                  binTime >= activeData.highlightWindow[0] &&
                  binTime <= activeData.highlightWindow[1];
                const barH = Math.max(2, rms * (plotH - 8));
                const x = padLeft + idx * barStep;
                const y = midY - barH / 2;
                const isHovered = hoveredBin === idx;

                let fill = rms <= 0.015 ? '#94a3b8' : '#4338ca';
                if (inDefect) {
                  fill = rms <= 0.015 ? '#dc2626' : '#ef4444';
                }
                if (isHovered) {
                  fill = '#0f172a';
                }

                return (
                  <g key={idx} onMouseEnter={() => setHoveredBin(idx)}>
                    <rect
                      x={x}
                      y={padTop}
                      width={barStep}
                      height={plotH}
                      fill="transparent"
                    />
                    <rect
                      x={x}
                      y={y}
                      width={barWidth}
                      height={barH}
                      rx="1.5"
                      fill={fill}
                      fillOpacity={rms <= 0.015 && !inDefect ? 0.45 : 0.92}
                    />
                  </g>
                );
              })}

              {/* Annotated event markers */}
              {activeData.markers.map((marker, idx) => {
                const mx = timeToX(marker.time_s);
                const color = marker.severity === 'fail' ? '#dc2626' : '#d97706';
                const anchor =
                  mx > svgWidth - 150 ? 'end' : mx < 120 ? 'start' : 'middle';
                const labelY = idx % 2 === 0 ? 15 : svgHeight - 6;
                return (
                  <g key={marker.label}>
                    <line
                      x1={mx}
                      y1={padTop - 2}
                      x2={mx}
                      y2={padTop + plotH + 4}
                      stroke={color}
                      strokeWidth="1.5"
                      strokeDasharray="3 2"
                    />
                    <circle cx={mx} cy={padTop - 2} r="3.5" fill={color} />
                    <text
                      x={mx + (anchor === 'start' ? 5 : anchor === 'end' ? -5 : 0)}
                      y={labelY}
                      textAnchor={anchor}
                      fill={color}
                      fontSize="10.5"
                      fontWeight="600"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {marker.label}
                    </text>
                  </g>
                );
              })}

              {/* Bottom time axis ticks */}
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const t = activeData.duration_s * frac;
                const tx = padLeft + frac * plotW;
                const anchor = frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle';
                return (
                  <text
                    key={frac}
                    x={tx}
                    y={svgHeight - 8}
                    textAnchor={anchor}
                    fill="#64748b"
                    fontSize="10.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {t.toFixed(1)}s
                  </text>
                );
              })}
            </svg>

            <div className="waveform-legend">
              <div className="legend-items">
                <span className="legend-item">
                  <span className="legend-swatch" style={{ background: '#4338ca' }} />
                  Active Speech RMS
                </span>
                <span className="legend-item">
                  <span className="legend-swatch" style={{ background: '#dc2626' }} />
                  Silence / Dead-Air Defect Window
                </span>
                <span className="legend-item">
                  <span className="legend-swatch" style={{ background: '#94a3b8' }} />
                  Low-Noise Floor (&le;0.015)
                </span>
              </div>
              {selectedKey === 'ANNAautho.wav' && (
                <span className="text-xs text-muted">
                  Street pattern redacted to <span className="code-inline">1240 E Oakfield Rd</span> (zero homeowner PII).
                </span>
              )}
            </div>
          </div>

          {/* Annotated Defect Breakdown for ANNAautho or active clip */}
          {activeData.markers.length > 0 && (
            <div className="grid-3">
              {activeData.markers.map((m) => (
                <div
                  key={m.label}
                  className={`metric-box ${
                    m.severity === 'fail' ? 'metric-box--fail' : 'metric-box--warn'
                  }`}
                >
                  <div className="metric-label mono">{m.label}</div>
                  <div className="text-sm" style={{ marginTop: 5, color: 'var(--ink)' }}>
                    {m.detail}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Interactive Preflight Controls & Before/After Metrics */}
          <div className="grid-sidebar">
            <div className="card" style={{ boxShadow: 'none' }}>
              <div className="card-header" style={{ padding: '12px 16px' }}>
                <h3 className="card-title" style={{ fontSize: 13.5 }}>
                  <Scissors size={15} />
                  Audio Preflight Gate Controls
                </h3>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    setMaxLeading(1.5);
                    setMaxMidPause(4.0);
                    setApplyTrimPatch(false);
                  }}
                >
                  Reset Defaults
                </button>
              </div>
              <div className="card-body--compact stack-md">
                <div className="form-grid">
                  <label className="field">
                    <span className="field-label">
                      Max Leading Silence
                      <span className="field-hint">{maxLeading.toFixed(1)}s</span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={6.0}
                      step={0.5}
                      value={maxLeading}
                      onChange={(e) => setMaxLeading(Number(e.target.value))}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      Max Mid-Call Pause
                      <span className="field-hint">{maxMidPause.toFixed(1)}s</span>
                    </span>
                    <input
                      type="range"
                      min={1.0}
                      max={25.0}
                      step={0.5}
                      value={maxMidPause}
                      onChange={(e) => setMaxMidPause(Number(e.target.value))}
                    />
                  </label>
                </div>

                {selectedKey === 'testimonial3.mp3' ? (
                  <div className="row-between" style={{ paddingTop: 4 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        Apply Automated Trim Patch
                      </div>
                      <div className="text-xs text-muted">
                        Slices leading 52.0s zero-bit silence ({rawTelemetry.duration_s}s &rarr; 43.54s)
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`btn ${applyTrimPatch ? 'btn--emerald' : 'btn--primary'}`}
                      onClick={() => setApplyTrimPatch((prev) => !prev)}
                    >
                      <Scissors size={14} />
                      {applyTrimPatch ? 'Trim Patch Active' : 'Apply Trim Patch'}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-muted">
                    Select <span className="code-inline">testimonial3.mp3</span> to toggle the before/after leading-silence trim patch (`95.54s &rarr; 43.54s`).
                  </div>
                )}

                {auditResult.recommended_trim_start_s > 0 && (
                  <pre className="code-block" style={{ fontSize: 11.5 }}>
                    {`ffmpeg -ss ${auditResult.recommended_trim_start_s.toFixed(1)} -i ${rawTelemetry.file} -c copy ${rawTelemetry.file.replace('.', '_trimmed.')}`}
                  </pre>
                )}
              </div>
            </div>

            <div className="card" style={{ boxShadow: 'none' }}>
              <div className="card-header" style={{ padding: '12px 16px' }}>
                <h3 className="card-title" style={{ fontSize: 13.5 }}>
                  <Clock size={15} />
                  {isTrimmable ? 'Before vs After Patch Metrics' : 'Measured Telemetry Verdict'}
                </h3>
                <div className="row-gap">
                  {auditResult.issues.length === 0 ? (
                    <span className="badge badge--pass badge--mono">ZERO_DEFECTS</span>
                  ) : (
                    auditResult.issues.map((code) => (
                      <span key={code} className="badge badge--fail badge--mono">
                        {code}
                      </span>
                    ))
                  )}
                </div>
              </div>
              <div className="card-body--compact">
                <div className="form-grid">
                  <div className="metric-box">
                    <div className="metric-label">Clip Duration</div>
                    <div className="metric-value mono">
                      {isTrimmable ? (
                        <>
                          <span style={{ textDecoration: 'line-through', color: 'var(--ink-subtle)', fontSize: 14, marginRight: 6 }}>
                            95.54s
                          </span>
                          43.54s
                        </>
                      ) : (
                        `${activeData.duration_s.toFixed(2)}s`
                      )}
                    </div>
                  </div>
                  <div
                    className={`metric-box ${
                      activeData.leading_silence_s > maxLeading
                        ? 'metric-box--fail'
                        : 'metric-box--pass'
                    }`}
                  >
                    <div className="metric-label">Leading Silence</div>
                    <div className="metric-value mono">
                      {isTrimmable ? (
                        <>
                          <span style={{ textDecoration: 'line-through', color: 'var(--ink-subtle)', fontSize: 14, marginRight: 6 }}>
                            52.0s
                          </span>
                          0.0s
                        </>
                      ) : (
                        `${activeData.leading_silence_s.toFixed(1)}s`
                      )}
                    </div>
                  </div>
                  <div
                    className={`metric-box ${
                      activeData.longest_mid_pause_s > maxMidPause
                        ? 'metric-box--fail'
                        : 'metric-box--pass'
                    }`}
                  >
                    <div className="metric-label">Longest Mid-Call Pause</div>
                    <div className="metric-value mono">
                      {activeData.longest_mid_pause_s.toFixed(1)}s
                    </div>
                    <div className="metric-sub mono">
                      Window {rawTelemetry.longest_mid_pause_window[0]}s–
                      {rawTelemetry.longest_mid_pause_window[1]}s
                    </div>
                  </div>
                  <div
                    className={`metric-box ${
                      auditResult.status === 'PASS' ? 'metric-box--pass' : 'metric-box--fail'
                    }`}
                  >
                    <div className="metric-label">Dead-Air Ratio</div>
                    <div className="metric-value mono">
                      {(auditResult.dead_air_ratio * 100).toFixed(2)}%
                    </div>
                    <div className="metric-sub mono">
                      {isTrimmable
                        ? `Down from ${(baselineResult.dead_air_ratio * 100).toFixed(2)}%`
                        : `raw=${auditResult.dead_air_ratio}`}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Site & Ops Audit Card */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Globe size={17} strokeWidth={1.8} />
              Site, Auth & Status Ops Audit (zudo.work)
            </h2>
            <p className="card-desc">
              Actionable engineering findings from live site inspection with drop-in remediation patches.
            </p>
          </div>
          <div className="subtabs">
            <button
              type="button"
              className={`subtab ${auditSubtab === 'signin' ? 'subtab--active' : ''}`}
              onClick={() => setAuditSubtab('signin')}
            >
              <ShieldAlert size={14} />
              Sign-In Tenant Resolver
            </button>
            <button
              type="button"
              className={`subtab ${auditSubtab === 'status' ? 'subtab--active' : ''}`}
              onClick={() => setAuditSubtab('status')}
            >
              <Activity size={14} />
              status.zudo.work Probes
            </button>
            <button
              type="button"
              className={`subtab ${auditSubtab === 'copy' ? 'subtab--active' : ''}`}
              onClick={() => setAuditSubtab('copy')}
            >
              <AlertTriangle size={14} />
              Homepage Copy Polish
            </button>
          </div>
        </div>

        <div className="card-body">
          {auditSubtab === 'signin' && (
            <div className="grid-sidebar">
              <div className="stack-md">
                <div className="banner banner--warn">
                  <div className="banner-icon">
                    <ShieldAlert size={16} />
                  </div>
                  <div>
                    <div className="banner-title">
                      Hardcoded 2-Tenant List in Client Bundle (zudo.work/signin)
                    </div>
                    <div className="text-sm">
                      The public sign-in bundle currently hardcodes a two-tenant selector (
                      <span className="code-inline">elevate</span>,{' '}
                      <span className="code-inline">hghw</span>). Every new enterprise onboarding
                      (e.g. NAAC, Xperigo/Kia) requires a frontend redeploy and leaks active customer
                      slugs to unauthenticated visitors.
                    </div>
                  </div>
                </div>

                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Dimension</th>
                        <th>Current Client Enum</th>
                        <th>Server Resolver Patch</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td style={{ fontWeight: 600 }}>Customer Privacy</td>
                        <td>Exposes tenant list in public JS</td>
                        <td>Constant-shape email-domain lookup</td>
                      </tr>
                      <tr>
                        <td style={{ fontWeight: 600 }}>Enterprise Onboarding</td>
                        <td>Frontend PR + redeploy per logo</td>
                        <td>Zero-deploy DB/SSO domain row</td>
                      </tr>
                      <tr>
                        <td style={{ fontWeight: 600 }}>SOC 2 Posture</td>
                        <td>Tenant enumeration surface</td>
                        <td>Aligned with enterprise SSO / SAML</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="stack-sm">
                <div className="row-between">
                  <span className="text-xs mono text-muted">
                    app/api/auth/resolve-tenant/route.ts
                  </span>
                  <button type="button" className="btn btn--sm" onClick={handleCopyPatch}>
                    {copiedPatch ? <Check size={13} /> : <Copy size={13} />}
                    {copiedPatch ? 'Copied Patch' : 'Copy Drop-In Patch'}
                  </button>
                </div>
                <pre className="code-block">{SIGNIN_PATCH_SNIPPET}</pre>
              </div>
            </div>
          )}

          {auditSubtab === 'status' && (
            <div className="stack-md">
              <div className="banner banner--indigo">
                <div className="banner-icon">
                  <Server size={16} />
                </div>
                <div>
                  <div className="banner-title">
                    Synthetic Voice & Dashboard Health Probes for status.zudo.work
                  </div>
                  <div className="text-sm">
                    HTTP 200 checks miss silent voice degradation (23s RAG lookup stalls, TTS voice
                    provider timeouts, or NetSuite outbox backlog). Add three deterministic synthetic
                    probes running every 60s across US-East/US-West.
                  </div>
                </div>
              </div>

              <div className="grid-3">
                <div className="metric-box">
                  <div className="row-between">
                    <span className="metric-label">Probe 1 · Voice Turn Loop</span>
                    <span className="badge badge--pass badge--mono">SLA &lt; 300ms</span>
                  </div>
                  <div className="metric-value" style={{ fontSize: 16, marginTop: 8 }}>
                    SIP / WebRTC + TTS Preflight
                  </div>
                  <div className="text-sm text-muted" style={{ marginTop: 6 }}>
                    Sends synthetic utterance through ASR &rarr; guardrail state machine &rarr; TTS
                    normalizer; alerts if time-to-first-audio exceeds 450ms or dead-air &gt; 4.0s.
                  </div>
                </div>

                <div className="metric-box">
                  <div className="row-between">
                    <span className="metric-label">Probe 2 · Contract Matrix</span>
                    <span className="badge badge--indigo badge--mono">SLA &lt; 2ms</span>
                  </div>
                  <div className="metric-value" style={{ fontSize: 16, marginTop: 8 }}>
                    Compiled Coverage Parity
                  </div>
                  <div className="text-sm text-muted" style={{ marginTop: 6 }}>
                    Evaluates canary claims (Elevate dishwasher, HGHW recall, NAAC VIN) and asserts
                    canonical SHA-256 parity digest matches deployed release artifact.
                  </div>
                </div>

                <div className="metric-box">
                  <div className="row-between">
                    <span className="metric-label">Probe 3 · ERP Outbox</span>
                    <span className="badge badge--warn badge--mono">SLA &lt; 5s Lag</span>
                  </div>
                  <div className="metric-value" style={{ fontSize: 16, marginTop: 8 }}>
                    NetSuite / PCRS Write Queue
                  </div>
                  <div className="text-sm text-muted" style={{ marginTop: 6 }}>
                    Monitors idempotency dead-letter queue depth, verifies zero unredacted PAN/phone
                    tokens in staging handoff cards, and checks 60-day TTL purge job heartbeat.
                  </div>
                </div>
              </div>
            </div>
          )}

          {auditSubtab === 'copy' && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Location</th>
                    <th>Observed Live Copy / Asset</th>
                    <th>Recommended Fix</th>
                    <th>Impact</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">zudo.work hero / subcopy</td>
                    <td>
                      <span className="badge badge--fail badge--mono">"live like"</span>
                    </td>
                    <td>
                      <span className="badge badge--pass badge--mono">"lifelike"</span>
                    </td>
                    <td>Eliminates visible typo in primary enterprise landing narrative.</td>
                  </tr>
                  <tr>
                    <td className="mono">Testimonial quote block</td>
                    <td>Inverted opening/closing quotation glyph orientation</td>
                    <td>Normalize typographic curly quotes (&ldquo; ... &rdquo;) in component</td>
                    <td>Tightens visual craftsmanship for warranty exec buyers.</td>
                  </tr>
                  <tr>
                    <td className="mono">Latency claim ("0.3s")</td>
                    <td>
                      Paired next to <span className="code-inline">dishwasherrepairorcashoutaud.mp3</span>{' '}
                      which stalls 23.0s mid-call
                    </td>
                    <td>Back lookup path with compiled contract matrix (&lt;2ms) + re-record clean clip</td>
                    <td>Aligns measured live audio directly with published 300ms promise.</td>
                  </tr>
                  <tr>
                    <td className="mono">testimonial3.mp3</td>
                    <td>52.0s of leading digital zero silence (54.4% of file)</td>
                    <td>Run audio preflight CI gate + apply <span className="code-inline">-ss 52.0</span> trim</td>
                    <td>Prevents visitors from assuming the embedded player is broken.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
