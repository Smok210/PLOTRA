// GFA ⇄ FAR-Kopplung und Validierung der Generierungsziele .
import { t } from './i18n/index.svelte';
import type { GenerateOnParcelInputs, UnitDistributionEntry } from './types';

export const GENERATION_LIMITS = { minFloorCount: 3, maxFloorCount: 15, minScr: 0.1, maxScr: 1 } as const;

/** Ziel-GFA = FAR × Zonenfläche. */
export function gfaFromFar(far: number, zoneArea: number): number {
  return far * zoneArea;
}

/** FAR = GFA / Zonenfläche (0 bei leerer Zone). */
export function farFromGfa(gfa: number, zoneArea: number): number {
  return zoneArea > 0 ? gfa / zoneArea : 0;
}

export interface TargetRange {
  scrBot: number;
  scrTop: number;
  gfa: number;
  footprintAreaBot: number;
  footprintAreaTop: number;
  avgFloorHeightBot: number;
  avgFloorHeightTop: number;
  maxNumberOfStories: number;
}

type RangeInputs = Pick<
  GenerateOnParcelInputs,
  'targetFloorAreaRatio' | 'averageNumberOfFloorsMin' | 'averageNumberOfFloorsMax' | 'firstFloorHeight' | 'floorHeight' | 'maxHeight'
>;

export function targetRange(i: RangeInputs, zoneArea: number): TargetRange {
  const scrBot = i.targetFloorAreaRatio / i.averageNumberOfFloorsMax;
  const scrTop = i.targetFloorAreaRatio / i.averageNumberOfFloorsMin;
  return {
    scrBot,
    scrTop,
    gfa: i.targetFloorAreaRatio * zoneArea,
    footprintAreaBot: scrBot * zoneArea,
    footprintAreaTop: scrTop * zoneArea,
    // Bezeichnung „Avg. height“ – Höhe bei min. bzw. max. Geschosszahl
    avgFloorHeightBot: i.firstFloorHeight + i.floorHeight * (i.averageNumberOfFloorsMin - 1),
    avgFloorHeightTop: i.firstFloorHeight + i.floorHeight * (i.averageNumberOfFloorsMax - 1),
    maxNumberOfStories: Math.floor((i.maxHeight - i.firstFloorHeight) / i.floorHeight) + 1
  };
}

/** SCR-Modus: aus SCR-Spanne die Geschoss-Spanne berechnen (Umkehrung). */
export function floorsFromScr(far: number, scrMin: number, scrMax: number): { min: number; max: number } {
  return { min: scrMax > 0 ? far / scrMax : 0, max: scrMin > 0 ? far / scrMin : 0 };
}

export interface ValidationMessage { level: 'error' | 'warning'; text: string }

export function validateTargets(i: RangeInputs, zoneArea: number): ValidationMessage[] {
  const r = targetRange(i, zoneArea);
  const out: ValidationMessage[] = [];
  if (r.maxNumberOfStories < i.averageNumberOfFloorsMax)
    out.push({ level: 'error', text: t('The max. building height is currently being exceeded.') });
  if (i.averageNumberOfFloorsMin < GENERATION_LIMITS.minFloorCount)
    out.push({ level: 'error', text: t('Avg. floors must be at least {n}.', { n: GENERATION_LIMITS.minFloorCount }) });
  if (i.averageNumberOfFloorsMax > GENERATION_LIMITS.maxFloorCount)
    out.push({ level: 'error', text: t('Avg. floors can not exceed {n}.', { n: GENERATION_LIMITS.maxFloorCount }) });
  if (r.scrTop > GENERATION_LIMITS.maxScr) out.push({ level: 'error', text: t('SCR cannot exceed 1.0.') });
  if (r.scrBot > 0.7 && zoneArea > 5000)
    out.push({ level: 'warning', text: t('SCR is very high. Consider increasing the number of floors.') });
  if (r.scrTop < GENERATION_LIMITS.minScr)
    out.push({ level: 'warning', text: t('SCR is very low. Consider decreasing the number of floors.') });
  if (zoneArea > 20000) out.push({ level: 'warning', text: t('Large generative zone. Consider subdividing.') });
  return out;
}

/** Unit-Distribution-Regel (`$oe`). Gibt Fehlertext oder null zurück. */
export function validateUnitDistribution(list: UnitDistributionEntry[]): string | null {
  const names = new Set<string>();
  if (!list.length) return t('Unit types need unique names and percentages between 0 and 100');
  for (const e of list) {
    if (!e.name || !/^\S(?:.*\S)?$/.test(e.name) || !Number.isFinite(e.percentage) || e.percentage < 0 || e.percentage > 100 || names.has(e.name))
      return t('Unit types need unique names and percentages between 0 and 100');
    names.add(e.name);
  }
  const sum = list.reduce((s, e) => s + e.percentage, 0);
  if (Math.abs(sum - 100) > 0.1) return t('Total must be 100%');
  return null;
}

export const DEFAULT_UNIT_DISTRIBUTION: UnitDistributionEntry[] = [
  { name: 'Studio', percentage: 0 },
  { name: '1-bed', percentage: 40 },
  { name: '2-bed', percentage: 40 },
  { name: '3-bed', percentage: 20 },
  { name: '4-bed', percentage: 0 }
];

export const DEFAULT_GENERATION_INPUTS: GenerateOnParcelInputs = {
  volumePriority: 'targets',
  targetFloorAreaRatio: 3,
  averageNumberOfFloorsMin: 5,
  averageNumberOfFloorsMax: 12,
  maxHeight: 100,
  siteDivisionActive: false,
  streetWidth: 15,
  typicalBlockSideLengthTop: 120,
  typicalBlockSideLengthBot: 60,
  targetParkingRatio: 0.3,
  // Nutzer 21.11.2026: Tiefgarage als Standard (vorher Hofgarage mit Tiefgarage)
  parkingSolution: ['undergroundParking'],
  firstFloorHeight: 4,
  floorHeight: 3,
  pointHouseBuildings: false,
  slabBuildings: false,
  lShapedBuildings: false,
  uShapedBuildings: false,
  oShapedBuildings: false,
  slabDepth: 13,
  lDepth: 13,
  uDepth: 13,
  oDepth: 13,
  pointHouseVariant: 'pointHouse18m',
  targetUnitDistribution: { targetDistribution: DEFAULT_UNIT_DISTRIBUTION.map((e) => ({ ...e })) },
  setbackRules: { enabled: true, factor: 0.4, minDepth: 3 },
  coverage: 0.5,
  heightAccent: 0.3,
  stayBelowHighRise: false,
  // parking planned from the demand (units × ratio), layout like the ground parking, max. basement levels
  plannedParking: true,
  maxUndergroundLevels: 2,
  parkingLayout: { spotAngle: 90, spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 }
};
