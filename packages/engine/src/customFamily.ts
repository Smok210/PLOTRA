/**
 * Prüfstand einer Erschließungsvariante des Büros (Nutzer 29.11.2026, typologies.ts KX-…): Testabschnitte über den Tiefen- und
 * Längenbereich der Variante werden geteilt (planBlock, Giebel an beiden Enden). Je Abschnitt zählt die beste Wohnungsfolge der
 * Variante: wie viele Felder nach der Messung des Grundrissgenerators (Machbarkeitsatlas, TeilungField.fit) einen Grundriss bekommen.
 * Dazu Kerne, Erschließung und eine Skizze des mittleren Abschnitts für die Karte im Chat.
 */
import { DEFAULT_BLOCK_PLAN_CONFIG } from './defaults.js';
import { coreContact, planBlock, type Teilung } from './floorplan.js';
import { customFamilyErrors, customFamilyId, getVariants, parseCustomFamilyId, UNIT_SIZES, type CustomFamilySpec } from './typologies.js';
import type { BlockPlanConfig } from './types.js';

export interface CustomFamilyCase {
  widthM: number;
  lengthM: number;
  /** beste Wohnungsfolge (Engine-Typen) */
  units: string[];
  fields: number;
  /** Felder mit Grundriss nach Messung */
  fieldsOk: number;
  cores: number;
  /**
   * Wohnungen je Kern (Nutzer 29.11.2026: „nicht alle Wohnungen haben einen Anschluss an den Kern“): jede Wohnung zählt beim Kern, an
   * dem sie am längsten anliegt; Spänner mit mehr als vier Wohnungen je Abschnitt bekommen mehrere Kerne (kein echter Fünfspänner)
   */
  unitsPerCore: number[];
  /** Wohnungen ohne Anschluss an einen Kern (Spänner; Laubengang und Mittelgang werden über Galerie bzw. Flur erschlossen) */
  noCore: number;
  /** Felder ohne Grundriss: Typ, Breite × Tiefe (m), planbare Breite */
  failing: string[];
}

export interface CustomFamilyBench {
  id: string;
  ok: boolean;
  errors: string[];
  /** Abschnitte, in denen alle Felder einen Grundriss bekommen */
  casesOk: number;
  cases: CustomFamilyCase[];
  /** Skizze des mittleren Abschnitts (gebäude-lokale Meter): Felder mit Typ und Ampel, Kerne, Galerie bzw. Flur */
  sketch: { lengthM: number; widthM: number; fields: { type: string; ok: boolean; rects: { x: number; y: number }[][] }[]; cores: { x: number; y: number }[][]; access: { x: number; y: number }[][] } | null;
  /** größte Zahl Wohnungen an einem Kern über alle Abschnitte (Spänner: höchstens 4 – Vierspänner) */
  maxUnitsPerCore: number;
  /** gelungene Abschnitte als Blöcke (gebäude-lokal, kürzester und längster) für die Probe mit dem Grundrissgenerator */
  probes: { centerline: { x: number; y: number }[]; width: number; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; teilung: Teilung }[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const between = (a: number, b: number, n: number): number[] => (n <= 1 || Math.abs(b - a) < 0.25 ? [a, b].filter((x, i, xs) => xs.indexOf(x) === i) : Array.from({ length: n }, (_, i) => r2(a + ((b - a) * i) / (n - 1))));

function trial(id: string, units: string[], w: number, L: number, cfg: BlockPlanConfig) {
  return planBlock({
    centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: w, typologyId: id, variantId: '1', units: units as never, numberOfFloors: 5,
    firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments', 'apartments'],
    startGable: true, endGable: true, blockIndex: 0, buildingId: 'bench', cfg,
  });
}

const score = (t?: Teilung) => (t ? t.fields.filter((f) => f.fit?.ok !== false).length - t.fields.length : -99);

/** Prüfstand (rein, deterministisch; wenige hundert Millisekunden) */
export function benchCustomFamily(spec: CustomFamilySpec, cfg: BlockPlanConfig = DEFAULT_BLOCK_PLAN_CONFIG): CustomFamilyBench {
  const errors = customFamilyErrors(spec);
  const id = customFamilyId(spec);
  if (errors.length || !parseCustomFamilyId(id)) return { id, ok: false, errors: errors.length ? errors : ['Kennung ungültig'], casesOk: 0, cases: [], sketch: null, maxUnitsPerCore: 0, probes: [] };
  const variants = [...new Map(getVariants(id).map((v) => [v.units.join(','), v])).values()];
  const cases: CustomFamilyCase[] = [];
  let sketch: CustomFamilyBench['sketch'] = null;
  const okBlocks: CustomFamilyBench['probes'] = [];
  const Ls = between(spec.length[0], spec.length[1], 3);
  const Ws = between(spec.width[0], spec.width[1], 2);
  const midL = Ls[Math.floor(Ls.length / 2)]!;
  for (const w of Ws) {
    for (const L of Ls) {
      let best: { units: string[]; r: ReturnType<typeof trial> } | null = null;
      for (const v of variants) {
        const r = trial(id, v.units, w, L, cfg);
        if (!best || score(r.teilung) > score(best.r.teilung)) best = { units: v.units, r };
        if (best && score(best.r.teilung) === 0) break;
      }
      if (!best) continue;
      const t = best.r.teilung;
      const fields = t?.fields ?? [];
      const okF = fields.filter((f) => f.fit?.ok !== false);
      // Anschluss je Wohnung: Kern mit dem längsten Kantenkontakt (Spänner); Galerie/Flur erschließen Laubengang und Mittelgang
      const cores = best.r.layout.cores;
      const perCore = cores.map(() => 0);
      let noCore = 0;
      if (spec.kind === 'SP') {
        for (const tile of best.r.layout.tiles) {
          if (!tile.length) continue;
          let k = -1;
          let bestC = 0.99;
          cores.forEach((c, j) => {
            const v = coreContact(tile, [c]);
            if (v >= bestC) {
              bestC = v;
              k = j;
            }
          });
          if (k < 0) noCore++;
          else perCore[k]!++;
        }
      }
      cases.push({
        widthM: w,
        lengthM: L,
        units: best.units,
        fields: fields.length,
        fieldsOk: okF.length,
        cores: t?.cores.length ?? 0,
        unitsPerCore: perCore,
        noCore,
        failing: fields
          .filter((f) => f.fit?.ok === false)
          .map((f) => `${f.unitType} ${r2(f.fit!.widthM)} × ${r2(f.fit!.depthM)} m${f.fit!.range ? ` (planbar ${r2(f.fit!.range[0])}–${r2(f.fit!.range[1])} m breit)` : ' (in keiner Breite planbar)'}`),
      });
      if (t && fields.length && okF.length === fields.length && !noCore) okBlocks.push({ centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: w, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, teilung: t });
      if (!sketch && L === midL && t) {
        sketch = {
          lengthM: L,
          widthM: w,
          fields: t.fields.map((f) => ({ type: f.unitType, ok: f.fit?.ok !== false, rects: f.rects })),
          cores: t.cores.map((c) => c.rect),
          access: [...(t.galleries ?? []), ...(t.corridors ?? [])].map((g) => g.rect),
        };
      }
    }
  }
  // gelungen: jedes Feld planbar und (Spänner) jede Wohnung an einem Kern
  const casesOk = cases.filter((c) => c.fields > 0 && c.fieldsOk === c.fields && c.noCore === 0).length;
  const maxUnitsPerCore = Math.max(0, ...cases.flatMap((c) => c.unitsPerCore));
  // Probe: kürzester und längster gelungener Abschnitt (kleinste Tiefe zuerst)
  const byLen = [...okBlocks].sort((a, b) => a.centerline[1]!.x - b.centerline[1]!.x || a.width - b.width);
  const probes = byLen.length > 1 ? [byLen[0]!, byLen[byLen.length - 1]!] : byLen;
  return { id, ok: casesOk > 0, errors: [], casesOk, cases, sketch, maxUnitsPerCore, probes };
}

/** Wohnfläche einer Wohnungsfolge (Nennwerte, m²) – für Berichte */
export const nominalArea = (units: string[]) => units.reduce((s, u) => s + (UNIT_SIZES[u as keyof typeof UNIT_SIZES]?.nominal ?? 0), 0);
