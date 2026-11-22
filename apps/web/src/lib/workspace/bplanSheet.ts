// Berichtsblatt „Vorhaben und Abweichungen“ (Dok. 75 §4.4, Stufe 3): Aussage als Überschrift und einschlägige Vorschrift.
// Reine Funktionen (ohne Svelte, testbar). Das Blatt nennt Abweichungen; es wertet nicht, ob sie zulässig sind.
import { t } from '../i18n/index.svelte';
import { deviations, type CompareRow } from './bplanCompare';

export type SheetBasis = 'plan' | 'surroundings';

/** Überschrift des Blatts: eine Aussage */
export function bplanHeadline(basis: SheetBasis, rows: CompareRow[], zoneName?: string): string {
  const n = deviations(rows);
  const compared = rows.filter((r) => r.state !== 'open').length;
  if (!compared) return basis === 'plan' ? t('Provisions recorded – no design to compare yet') : t('Surroundings recorded – no design to compare yet');
  if (basis === 'plan') {
    if (!n) return t('The design keeps to the provisions of {zone}', { zone: zoneName ?? t('the zoning plan') });
    return n === 1 ? t('The design deviates from the zoning plan in one point') : t('The design deviates from the zoning plan in {n} points', { n });
  }
  if (!n) return t('The design stays within the range of the surroundings');
  return n === 1 ? t('The design exceeds the range of the surroundings in one point') : t('The design exceeds the range of the surroundings in {n} points', { n });
}

/** einschlägige Vorschrift für die Abweichung (nur Verweis, keine Wertung); null ohne Abweichung */
export function bplanBasisText(basis: SheetBasis, rows: CompareRow[]): string | null {
  if (!deviations(rows)) return null;
  return basis === 'plan'
    ? t('Deviations from the provisions require an exemption under § 31 (3) BauGB or a deviation under § 246e BauGB (until 31 December 2030), each with the consent of the municipality (§ 36a BauGB).')
    : t('Deviating from the surroundings requires a deviation under § 34 (3b) BauGB with the consent of the municipality (§ 36a BauGB); it applies to residential buildings.');
}

/* ------------------------------------------------------------------ */
/* Blatt „Nachbarschaft“                                               */
/* ------------------------------------------------------------------ */

/** Verteilung der Geschosszahlen in der Umgebung: je Geschosszahl die Zahl der Gebäude, lückenlos von min bis max */
export function storeyBars(levels: number[], design?: number): { storeys: number; count: number; design: boolean }[] {
  if (!levels.length && design === undefined) return [];
  const all = design === undefined ? levels : [...levels, design];
  const lo = Math.max(1, Math.min(...all));
  const hi = Math.min(40, Math.max(...all));
  const out: { storeys: number; count: number; design: boolean }[] = [];
  for (let n = lo; n <= hi; n++) out.push({ storeys: n, count: levels.filter((l) => l === n).length, design: n === design });
  return out;
}

export function neighbourHeadline(levels: number[], design: number | undefined, roman: (n: number) => string): string {
  if (!levels.length) return t('No storey counts known for the surroundings');
  const min = Math.min(...levels);
  const max = Math.max(...levels);
  const range = min === max ? roman(max) : `${roman(min)}–${roman(max)}`;
  if (design === undefined) return t('The surroundings have {range} storeys', { range });
  if (design > max) return design - max === 1 ? t('With {d} storeys the design is one storey above the surroundings ({range})', { d: roman(design), range }) : t('With {d} storeys the design is {n} storeys above the surroundings ({range})', { d: roman(design), n: design - max, range });
  return t('With {d} storeys the design stays within the surroundings ({range})', { d: roman(design), range });
}

/* ------------------------------------------------------------------ */
/* Blatt „Belange“                                                     */
/* ------------------------------------------------------------------ */

/** Orientierungswerte der App für den Hinweis „ansehen“ – keine Grenzwerte */
export const CONCERN_LIMITS = { noiseLden: 65, transitPerHour: 4, schoolMin: 15, kitaMin: 15, supplyMin: 10, stopMin: 10 } as const;
/** Gehgeschwindigkeit wie im Standort-Plan (4,8 km/h) */
const M_PER_MIN = 80;
export const walkMinutes = (metres: number | undefined): number | undefined => (metres === undefined ? undefined : Math.max(1, Math.round(metres / M_PER_MIN)));

export interface ConcernInput {
  noiseLden?: number | null;
  noiseBelow?: boolean;
  transitPerHour?: number | null;
  /** Fußweg in Metern zum nächsten Ziel */
  school?: number;
  kita?: number;
  supermarket?: number;
  stop?: number;
  units: number;
  /** Anteil der Wohnungen mit drei und mehr Zimmern (0..1) */
  familyShare?: number;
  parking: { spots: number; required?: number };
}
export type ConcernKey = 'noise' | 'transit' | 'school' | 'kita' | 'supply' | 'stop' | 'mix' | 'parking';
export interface Concern {
  key: ConcernKey;
  /** Wert als Zahl; null = nicht ermittelt */
  value: number | null;
  /** Zusatz zum Wert (z. B. Bedarf bei Stellplätzen, „unter“ beim Lärm) */
  extra?: number;
  below?: boolean;
  /** über dem Orientierungswert der App: ansehen */
  flag: boolean;
}

export function concerns(i: ConcernInput): Concern[] {
  const L = CONCERN_LIMITS;
  const min = (m: number | undefined) => walkMinutes(m) ?? null;
  const school = min(i.school);
  const kita = min(i.kita);
  const supply = min(i.supermarket);
  const stop = min(i.stop);
  return [
    { key: 'noise', value: i.noiseLden ?? null, below: i.noiseBelow, flag: i.noiseLden != null && !i.noiseBelow && i.noiseLden >= L.noiseLden },
    { key: 'transit', value: i.transitPerHour ?? null, flag: i.transitPerHour != null && i.transitPerHour < L.transitPerHour },
    { key: 'stop', value: stop, flag: stop !== null && stop > L.stopMin },
    { key: 'school', value: school, flag: school !== null && school > L.schoolMin },
    { key: 'kita', value: kita, flag: kita !== null && kita > L.kitaMin },
    { key: 'supply', value: supply, flag: supply !== null && supply > L.supplyMin },
    { key: 'mix', value: i.units ? (i.familyShare ?? null) : null, flag: false },
    { key: 'parking', value: i.units ? i.parking.spots : null, extra: i.parking.required, flag: i.parking.required !== undefined && i.parking.spots < i.parking.required },
  ];
}

export function concernHeadline(list: Concern[]): string {
  const known = list.filter((c) => c.value !== null).length;
  const n = list.filter((c) => c.flag).length;
  if (!known) return t('No data on the public concerns yet');
  if (!n) return t('Nothing stands out among the concerns checked');
  return n === 1 ? t('One concern needs a closer look') : t('{n} concerns need a closer look', { n });
}
