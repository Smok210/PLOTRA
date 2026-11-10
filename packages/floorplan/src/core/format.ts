import type { M2, Mm } from '@/model';

const cache = new Map<number, Intl.NumberFormat>();

function nf(digits: number): Intl.NumberFormat {
  let f = cache.get(digits);
  if (!f) {
    f = new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: true });
    cache.set(digits, f);
  }
  return f;
}

/** de-DE number with fixed decimals, decimal comma, no "-0". */
export function fmtNum(x: number, digits = 2): string {
  const s = nf(digits).format(x);
  return /^-0(,0*)?$/.test(s) ? s.slice(1) : s;
}

/** 12300 → "12,30 m" */
export function fmtM(x: Mm, digits = 2): string {
  return `${fmtNum(x / 1000, digits)} m`;
}

/** 14.25 → "14,25 m²" */
export function fmtM2(a: M2, digits = 2): string {
  return `${fmtNum(a, digits)} m²`;
}

/** 0.125 → "12,5 %" */
export function fmtPct(r: number, digits = 1): string {
  return `${fmtNum(r * 100, digits)} %`;
}
