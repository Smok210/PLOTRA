// Typologie nach Dichte (Vorbild Planimetric „Auto typology FAR“): Im Automatikmodus der generativen Zone wählt PLOTRA die
// Bauformen aus der Ziel-GFZ. Eine eigene Auswahl der Bauformen schaltet die Automatik ab (manuell hat Vorrang).
import type { GenerateOnParcelInputs } from '../types';
import { formatNumber } from '../util/math';

/** Bauform-Schalter des Generators (wie TYPES in GenerativeZonePanel) */
export const SHAPE_KEYS = ['pointHouseBuildings', 'slabBuildings', 'lShapedBuildings', 'uShapedBuildings', 'oShapedBuildings', 'solitaireBuildings'] as const;
export type ShapeKey = (typeof SHAPE_KEYS)[number];

export type DensityTypology = 'villa' | 'row' | 'perimeter' | 'tower';

/**
 * Obergrenzen der GFZ je Typologie (Grenze gehört zur nächsten Stufe). Begründung:
 * - bis 0,8: Stadtvillen, Punkthäuser und Solitäre – GFZ eines locker bebauten Wohngebiets mit 2–4 Geschossen und viel Freifläche;
 * - bis 1,6: Zeilen und L-Formen – üblicher Geschosswohnungsbau, der Orientierungswert der BauNVO § 17 für WA (1,2) liegt mittendrin;
 * - bis 2,8: Blockrand (U/O, dazu L-Ecken) – Gründerzeit- und Mischgebietsdichte; urbanes Gebiet (MU) bis 3,0 nach § 17 BauNVO;
 * - ab 2,8: Blockrand mit Hochpunkten (Punkthaus als Hochpunkt) – darüber reicht die Traufhöhe des Blocks nicht mehr aus.
 */
export const TYPOLOGY_FAR_LIMITS: Record<Exclude<DensityTypology, 'tower'>, number> = { villa: 0.8, row: 1.6, perimeter: 2.8 };

/** Bauformen je Typologie */
export const TYPOLOGY_SHAPES: Record<DensityTypology, ShapeKey[]> = {
  villa: ['pointHouseBuildings', 'solitaireBuildings'],
  row: ['slabBuildings', 'lShapedBuildings'],
  perimeter: ['lShapedBuildings', 'uShapedBuildings', 'oShapedBuildings'],
  tower: ['pointHouseBuildings', 'uShapedBuildings', 'oShapedBuildings']
};

/** Kurzname für die Anzeige (englischer Quelltext, übersetzt über t) */
export const TYPOLOGY_LABEL: Record<DensityTypology, string> = {
  villa: 'Point houses / villas',
  row: 'Rows and L-shapes',
  perimeter: 'Perimeter block',
  tower: 'Perimeter block with high points'
};

/** Typologie aus der Ziel-GFZ */
export function typologyForFar(far: number): DensityTypology {
  if (!(far >= 0)) return 'row';
  if (far < TYPOLOGY_FAR_LIMITS.villa) return 'villa';
  if (far < TYPOLOGY_FAR_LIMITS.row) return 'row';
  if (far < TYPOLOGY_FAR_LIMITS.perimeter) return 'perimeter';
  return 'tower';
}

/** Bauform-Schalter der Typologie (alle sechs gesetzt, damit eine frühere Auswahl nicht nachwirkt) */
export function shapeFlags(typ: DensityTypology): Record<ShapeKey, boolean> {
  const on = new Set(TYPOLOGY_SHAPES[typ]);
  return Object.fromEntries(SHAPE_KEYS.map((k) => [k, on.has(k)])) as Record<ShapeKey, boolean>;
}

/**
 * Eingaben, mit denen generiert wird: im Automatikmodus die Bauformen aus der GFZ; bei Hochpunkten zusätzlich der Hochpunkt als
 * Punkthaus mit deutlichem Höhenakzent (sofern kein Akzent gewählt ist, der stärker ist). Ohne Automatik unverändert.
 */
export function resolveTypology<T extends Partial<GenerateOnParcelInputs>>(inputs: T): T {
  if (!inputs.autoTypology) return inputs;
  const typ = typologyForFar(Number(inputs.targetFloorAreaRatio));
  const out = { ...inputs, ...shapeFlags(typ) };
  if (typ === 'tower') Object.assign(out, { accentShape: 'point', heightAccent: Math.max(0.7, Number(inputs.heightAccent ?? 0)) });
  return out;
}

/** Begründung für die Anzeige, z. B. „GFZ 2,4 → Blockrand“; `tr` übersetzt („FAR“ und den Typnamen) */
export function typologyReason(far: number, tr: (key: string) => string): string {
  return `${tr('FAR')} ${formatNumber(far, 1)} → ${tr(TYPOLOGY_LABEL[typologyForFar(far)])}`;
}
