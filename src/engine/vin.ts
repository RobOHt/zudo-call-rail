import type { VinDecodeResult } from './types';

const VIN_TRANSLITERATION: Record<string, number> = {
  '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};

const VIN_WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2] as const;

const WMI_MAP: Record<string, string> = {
  '5XY': 'Kia (USA)',
  KNA: 'Kia (Korea)',
  KND: 'Kia (Korea)',
  '1HG': 'Honda (USA)',
  '2HG': 'Honda (USA)',
  '4T1': 'Toyota (USA)',
  '2T1': 'Toyota (USA)',
  '1FA': 'Ford (USA)',
  '1G1': 'Chevrolet (USA)',
  '5YJ': 'Tesla (USA)',
};

const MODEL_YEAR_MAP: Record<string, number> = {
  L: 2020,
  M: 2021,
  N: 2022,
  P: 2023,
  R: 2024,
  S: 2025,
  T: 2026,
  V: 2027,
};

const ALLOWED_VIN_RE = /^[0-9A-HJ-NPR-Z]{17}$/;

/**
 * Exact ISO 3779 VIN decoder & check-digit validator per shared/SPEC.md §2.
 */
export function decodeVin(vin: string): VinDecodeResult {
  const v = vin.trim().toUpperCase();

  if (v.length !== 17) {
    return {
      vin: v,
      valid: false,
      error: 'INVALID_LENGTH',
      wmi: null,
      manufacturer: null,
      model_year: null,
      expected_check_digit: null,
      actual_check_digit: null,
    };
  }

  if (!ALLOWED_VIN_RE.test(v)) {
    return {
      vin: v,
      valid: false,
      error: 'ILLEGAL_CHARACTERS',
      wmi: null,
      manufacturer: null,
      model_year: null,
      expected_check_digit: null,
      actual_check_digit: null,
    };
  }

  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += VIN_TRANSLITERATION[v[i]] * VIN_WEIGHTS[i];
  }

  const rem = sum % 11;
  const expected = rem === 10 ? 'X' : String(rem);
  const actual = v[8];

  const wmi = v.slice(0, 3);
  const manufacturer = WMI_MAP[wmi] ?? `Other OEM (${wmi})`;
  const model_year = MODEL_YEAR_MAP[v[9]] ?? null;

  if (expected !== actual) {
    return {
      vin: v,
      valid: false,
      error: 'CHECK_DIGIT_MISMATCH',
      wmi,
      manufacturer,
      model_year,
      expected_check_digit: expected,
      actual_check_digit: actual,
    };
  }

  return {
    vin: v,
    valid: true,
    error: null,
    wmi,
    manufacturer,
    model_year,
    expected_check_digit: expected,
    actual_check_digit: actual,
  };
}
