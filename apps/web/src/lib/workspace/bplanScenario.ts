// Vorgaben des Generators aus den Festsetzungen (Dok. 75 §4.2/§4.3, Stufe 3): „Plan einhalten“ und „ein Geschoss mehr“.
// Reine Funktionen (ohne Svelte, testbar). Harte Regeln (Abstandsflächen, Stellplätze) bleiben unberührt; hier geht es nur um
// das Maß der baulichen Nutzung: Ziel-GFZ, Geschosse, Höhe.
import type { BplanZone } from './bplanTypes';

/** conform = Festsetzungen einhalten · plus = ein Vollgeschoss über dem Höchstmaß (Befreiung) · free = eigene Ziele (Bauturbo) */
export type PlanStance = 'conform' | 'plus' | 'free';

/** die Eingaben des Generators, die die Festsetzungen bestimmen */
export interface PlanTargets {
  targetFloorAreaRatio: number;
  averageNumberOfFloorsMin: number;
  averageNumberOfFloorsMax: number;
  maxHeight: number;
}

export interface PlanTargetContext {
  /** Fläche der Zone (m²) – für absolute Grund- und Geschossflächen */
  area?: number;
  /** Geschosshöhe des Entwurfs (m), für das zusätzliche Geschoss */
  floorHeight: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Hat das Baugebiet Festsetzungen, aus denen sich Vorgaben ableiten lassen? */
export const hasPlanTargets = (z: BplanZone | null | undefined): boolean => !!z && [z.grz, z.gr, z.gfz, z.gf, z.storeys, z.eavesM, z.ridgeM, z.heightM].some((v) => v !== undefined);

/**
 * Vorgaben für „Plan einhalten“ bzw. „ein Geschoss mehr“. Nicht festgesetzte Größen bleiben, wie sie sind (`base`).
 * - Geschosse: Höchstmaß (zwingend: genau diese Zahl; Spanne: Mindest- bis Höchstmaß).
 * - GFZ: das Kleinere aus GFZ und GRZ × Geschosse (die GRZ begrenzt die Grundfläche; mehr Geschossfläche passt nicht darauf).
 * - Höhe: das kleinste festgesetzte Höchstmaß. Absolute Höhen (über NHN) lassen sich ohne Geländehöhe nicht übernehmen.
 * „Ein Geschoss mehr“: ein Vollgeschoss und eine Geschosshöhe darüber; die GRZ bleibt, die GFZ wächst im Verhältnis.
 */
export function planTargets(zone: BplanZone, base: PlanTargets, stance: Exclude<PlanStance, 'free'>, ctx: PlanTargetContext): PlanTargets {
  const extra = stance === 'plus' ? 1 : 0;
  const out: PlanTargets = { ...base };
  const storeys = zone.storeys;
  if (storeys !== undefined) {
    const max = storeys + extra;
    const kind = zone.storeysKind ?? 'max';
    const min = kind === 'mandatory' ? max : kind === 'range' && zone.storeysMin !== undefined ? zone.storeysMin : Math.min(base.averageNumberOfFloorsMin, max);
    out.averageNumberOfFloorsMax = max;
    out.averageNumberOfFloorsMin = Math.max(1, Math.min(min, max));
  }
  const floors = out.averageNumberOfFloorsMax;
  const grz = zone.grz ?? (zone.gr !== undefined && ctx.area ? zone.gr / ctx.area : undefined);
  const gfzSet = zone.gfz ?? (zone.gf !== undefined && ctx.area ? zone.gf / ctx.area : undefined);
  // „ein Geschoss mehr“: festgesetzte GFZ im Verhältnis der Geschosse anheben
  const gfz = gfzSet !== undefined && extra && storeys ? (gfzSet * (storeys + extra)) / storeys : gfzSet;
  const caps = [gfz, grz !== undefined ? grz * floors : undefined].filter((v): v is number => v !== undefined && v > 0);
  if (caps.length) out.targetFloorAreaRatio = Math.max(0.1, round2(Math.min(...caps)));
  if (zone.heightRef !== 'nhn') {
    const heights = [zone.eavesM, zone.ridgeM, zone.heightM].filter((v): v is number => v !== undefined && v > 0);
    if (heights.length) out.maxHeight = round2(Math.min(...heights) + extra * ctx.floorHeight);
  }
  return out;
}

const same = (a: PlanTargets, b: PlanTargets): boolean =>
  Math.abs(a.targetFloorAreaRatio - b.targetFloorAreaRatio) < 0.005 &&
  a.averageNumberOfFloorsMin === b.averageNumberOfFloorsMin &&
  a.averageNumberOfFloorsMax === b.averageNumberOfFloorsMax &&
  Math.abs(a.maxHeight - b.maxHeight) < 0.05;

/** Welche Stellung entspricht den aktuellen Eingaben? */
export function stanceOf(zone: BplanZone, inputs: PlanTargets, ctx: PlanTargetContext): PlanStance {
  if (same(inputs, planTargets(zone, inputs, 'conform', ctx))) return 'conform';
  if (same(inputs, planTargets(zone, inputs, 'plus', ctx))) return 'plus';
  return 'free';
}

/* ------------------------------------------------------------------ */
/* Frist für die Zustimmung der Gemeinde (§ 36a Abs. 1 Satz 4 BauGB)   */
/* ------------------------------------------------------------------ */

export interface ConsentDeadline {
  /** letzter Tag der Frist (JJJJ-MM-TT) */
  end: string;
  /** verschoben, weil das rechnerische Ende auf Samstag oder Sonntag fiel */
  shifted: boolean;
  /** Tage bis zum Fristende ab `today` (negativ = abgelaufen) */
  daysLeft: number;
}

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const parse = (s: string): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
};

/**
 * Fristende: drei Monate nach Eingang des Ersuchens (§§ 187 Abs. 1, 188 Abs. 2 BGB: der Tag mit derselben Zahl im dritten
 * Monat, sonst der Monatsletzte), verlängert um die Dauer einer Öffentlichkeitsbeteiligung (§ 36a Abs. 2, höchstens ein Monat).
 * Fällt das Ende auf Samstag oder Sonntag, gilt der nächste Werktag (§ 193 BGB). Gesetzliche Feiertage sind nicht berücksichtigt.
 */
export function consentDeadline(requestedAt: string, participationDays = 0, today = iso(new Date())): ConsentDeadline | null {
  const start = parse(requestedAt);
  const now = parse(today);
  if (!start || !now) return null;
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth() + 3;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m, Math.min(start.getUTCDate(), lastDay)));
  end.setUTCDate(end.getUTCDate() + Math.max(0, Math.min(31, Math.round(participationDays))));
  let shifted = false;
  while (end.getUTCDay() === 0 || end.getUTCDay() === 6) {
    end.setUTCDate(end.getUTCDate() + 1);
    shifted = true;
  }
  return { end: iso(end), shifted, daysLeft: Math.round((end.getTime() - now.getTime()) / 86_400_000) };
}
