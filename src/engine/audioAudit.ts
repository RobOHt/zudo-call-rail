import { round2, round4 } from './sha256';
import type { AudioAuditInput, AudioAuditResult } from './types';

export interface AudioAuditThresholds {
  max_leading_silence_s: number;
  max_mid_pause_s: number;
}

export const DEFAULT_AUDIO_THRESHOLDS: AudioAuditThresholds = {
  max_leading_silence_s: 1.5,
  max_mid_pause_s: 4.0,
};

/**
 * Call-audio preflight silence & dead-air gate per shared/SPEC.md §6.
 */
export function auditAudioEnvelope(
  input: AudioAuditInput,
  thresholds: AudioAuditThresholds = DEFAULT_AUDIO_THRESHOLDS,
): AudioAuditResult {
  const issues: string[] = [];

  if (input.leading_silence_s > thresholds.max_leading_silence_s) {
    issues.push('LEADING_SILENCE_DEFECT');
  }
  if (input.longest_mid_pause_s > thresholds.max_mid_pause_s) {
    issues.push('EXCESSIVE_DEAD_AIR_PAUSE');
  }

  const dead_air_ratio =
    input.duration_s > 0
      ? round4((input.leading_silence_s + input.longest_mid_pause_s) / input.duration_s)
      : 0;

  const recommended_trim_start_s =
    input.leading_silence_s > thresholds.max_leading_silence_s
      ? round2(input.leading_silence_s)
      : 0;

  return {
    file: input.file,
    status: issues.length > 0 ? 'FAIL' : 'PASS',
    issues,
    dead_air_ratio,
    recommended_trim_start_s,
  };
}
