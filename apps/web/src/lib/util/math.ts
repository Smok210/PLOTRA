import { decimalSeparator, groupSeparator, intlLocale, locale } from '../i18n/index.svelte';
/** Wert auf [min, max] begrenzen; NaN → min. */
export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Auf Schrittweite runden (Fließkomma-sicher). */
export function roundToStep(value: number, step: number, origin = 0): number {
  if (!step) return value;
  const n = Math.round((value - origin) / step);
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Number((origin + n * step).toFixed(decimals));
}

/** clamp + step in einem (NumberStepper/Slider). */
export function clampStep(value: number, min: number, max: number, step = 1): number {
  return clamp(roundToStep(value, step, min), min, max);
}

/**
 * Rundung `(value, decimalPlaces)`: decimalPlaces >= 0 → toFixed,
 * negativ → auf 10^-n runden (−1 ⇒ auf 10er).
 */
export function roundDisplay(value: number, decimalPlaces: number): string {
  if (!Number.isFinite(value)) return '0';
  if (decimalPlaces >= 0) return value.toFixed(decimalPlaces);
  const t = Math.pow(10, decimalPlaces);
  return (Math.round(value * t) / t).toFixed(0);
}

/**
 * Länge in m für Maße im Grundriss-Editor: auf den Zentimeter (2 Stellen), mit Millimetern (3 Stellen), sobald das Maß nicht auf volle
 * Zentimeter aufgeht – CAD-Genauigkeit ohne überall eine dritte Stelle (Nutzer 14.12.2026)
 */
export function formatLength(m: number): string {
  const mm = Math.round(m * 1000);
  return formatNumber(m, mm % 10 === 0 ? 2 : 3);
}

/** Tausendertrenner nach Sprache (de „10.965“, en „10,965“). */
export function formatNumber(value: number, decimalPlaces = 0): string {
  const s = roundDisplay(value, decimalPlaces);
  const [int, frac] = s.split('.');
  const neg = int.startsWith('-');
  const digits = neg ? int.slice(1) : int;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator());
  return (neg ? '-' : '') + grouped + (frac ? decimalSeparator() + frac : '');
}

/**
 * Eingabe in Zahl-Schreibweise der Sprache zurückführen („10.965“ → „10965“,
 * „3,5“ → „3.5“). Leerzeichen fallen weg; Tausenderpunkte nur, wenn sie wie
 * Gruppen stehen (sonst ist ein Punkt in de das Komma der Eingabe: „3.5“).
 */
export function normalizeNumberInput(v: string): string {
  let s = v.replace(/[\s\u00A0\u202F]/g, '');
  const g = groupSeparator();
  const d = decimalSeparator();
  if (g === '.' || g === ',') {
    const esc = (c: string) => '\\' + c;
    const grouped = new RegExp(`^-?\\d{1,3}(${esc(g)}\\d{3})+(${esc(d)}\\d*)?$`);
    if (grouped.test(s)) s = s.split(g).join('');
  }
  return s.replace(',', '.');
}

export function formatDate(iso?: string | number): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale.current === 'en' ? 'en-US' : intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Datum mit Uhrzeit, kurz (28. Nov. 2026, 14:32) */
export function formatDateTime(iso?: string | number): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale.current === 'en' ? 'en-US' : intlLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function deepClone<T>(v: T): T {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: ReturnType<typeof setTimeout> | undefined;
  const d = (...a: A) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
  d.cancel = () => t && clearTimeout(t);
  return d;
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s.trim());

/** Namens-Validator: 1..100 Zeichen, keine `://`, `<`, `>`, `{`, `}`. */
export function isSanitizedName(s: string): boolean {
  const t = s.trim();
  return t.length >= 1 && t.length <= 100 && !/:\/\/|[<>{}]/.test(t);
}
