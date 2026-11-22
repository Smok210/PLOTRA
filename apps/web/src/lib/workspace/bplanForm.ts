// Eingabehilfen des Bebauungsplan-Steckbriefs (ohne Svelte, testbar)

/** Zahl aus einer Eingabe mit Dezimalkomma oder -punkt; null, wenn es keine Zahl ist */
export function parseDecimal(raw: string): number | null {
  const s = raw.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/** römische Geschosszahl wie im Plan (I … XXXIX), darüber arabisch */
export function roman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 39) return String(n);
  const tens = ['', 'X', 'XX', 'XXX'][Math.floor(n / 10)];
  const ones = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][n % 10];
  return tens + ones;
}
