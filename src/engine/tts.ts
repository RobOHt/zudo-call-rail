import type { TtsIssue, TtsNormalizationResult } from './types';

const DIRECTION_MAP: Record<string, string> = {
  N: 'North',
  S: 'South',
  E: 'East',
  W: 'West',
};

const SUFFIX_MAP: Record<string, string> = {
  Rd: 'Road',
  Ave: 'Avenue',
  Blvd: 'Boulevard',
  Dr: 'Drive',
  Ln: 'Lane',
  Ct: 'Court',
  Pkwy: 'Parkway',
  Ste: 'Suite',
};

const JARGON_MAP: Record<string, string> = {
  netsuite: 'our system',
  sr_locked: 'already scheduled',
  subrogation: 'recovery review',
  underwriting_hold: 'specialist review',
  'adjudication queue': 'specialist review',
};

/**
 * Deterministic voice TTS preflight normalizer & linter per shared/SPEC.md §3.
 */
export function normalizeForTts(text: string): TtsNormalizationResult {
  const issues: TtsIssue[] = [];
  let normalized = text;

  // 1. Currency plural typo ($375s -> 375 dollars)
  normalized = normalized.replace(/\$(\d+(?:,\d{3})*)s\b/g, (match, num: string) => {
    const replacement = `${num} dollars`;
    issues.push({ code: 'CURRENCY_PLURAL_TYPO', token: match, replacement });
    return replacement;
  });

  // 2. Labor rate slash ($85/hr -> 85 dollars per hour)
  normalized = normalized.replace(
    /\$(\d+(?:,\d{3})*(?:\.\d{2})?)\/(?:hr|hour)\b/gi,
    (match, num: string) => {
      const replacement = `${num} dollars per hour`;
      issues.push({ code: 'RATE_SLASH_ABBREV', token: match, replacement });
      return replacement;
    },
  );

  // 3. Raw currency ($255 -> 255 dollars; $255.50 -> 255 dollars and 50 cents)
  normalized = normalized.replace(
    /\$(\d+(?:,\d{3})*)(?:\.(\d{2}))?\b/g,
    (match, dollars: string, cents?: string) => {
      const replacement =
        cents !== undefined && cents !== '00'
          ? `${dollars} dollars and ${parseInt(cents, 10)} cents`
          : `${dollars} dollars`;
      issues.push({ code: 'RAW_CURRENCY_SYMBOL', token: match, replacement });
      return replacement;
    },
  );

  // 4. Raw claim number (#280822 -> number 2 8 0 8 2 2)
  normalized = normalized.replace(/#(\d{4,10})\b/g, (match, digits: string) => {
    const replacement = `number ${digits.split('').join(' ')}`;
    issues.push({ code: 'RAW_CLAIM_NUMBER', token: match, replacement });
    return replacement;
  });

  // 5. Raw 17-char VIN (must contain at least one letter AND at least one digit)
  normalized = normalized.replace(/\b([A-HJ-NPR-Z0-9]{17})\b/g, (match, vin: string) => {
    if (!/[A-HJ-NPR-Z]/.test(vin) || !/[0-9]/.test(vin)) {
      return match;
    }
    const chunks = [
      vin.slice(0, 5),
      vin.slice(5, 9),
      vin.slice(9, 13),
      vin.slice(13, 17),
    ];
    const replacement = chunks.map((c) => c.split('').join(' ')).join(' - ');
    issues.push({ code: 'RAW_VIN_STRING', token: match, replacement });
    return replacement;
  });

  // 6a. Street directional after street number (1240 E Oakfield -> 1240 East Oakfield)
  normalized = normalized.replace(
    /\b(\d{1,6})\s+(N|S|E|W)\s+([A-Z][a-z]+)/g,
    (match, num: string, dir: string, street: string) => {
      const replacement = `${num} ${DIRECTION_MAP[dir]} ${street}`;
      issues.push({ code: 'STREET_ABBREVIATION', token: match, replacement });
      return replacement;
    },
  );

  // 6b. Street suffix abbreviation (Rd / Rd. -> Road)
  normalized = normalized.replace(
    /\b(Rd|Ave|Blvd|Dr|Ln|Ct|Pkwy|Ste)\b\.?/g,
    (match, abbr: string) => {
      const replacement = SUFFIX_MAP[abbr];
      issues.push({ code: 'STREET_ABBREVIATION', token: match, replacement });
      return replacement;
    },
  );

  // 7. Internal jargon leak (case-insensitive)
  normalized = normalized.replace(
    /\b(NetSuite|SR_LOCKED|subrogation|underwriting_hold|adjudication queue)\b/gi,
    (match) => {
      const replacement = JARGON_MAP[match.toLowerCase()];
      issues.push({ code: 'INTERNAL_JARGON_LEAK', token: match, replacement });
      return replacement;
    },
  );

  return {
    original: text,
    normalized,
    issues,
    clean: issues.length === 0,
  };
}
