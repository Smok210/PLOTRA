/**
 * Wirkung eines Musters vor der Freigabe (Dok. 131 §18 Vorschlag 2).
 *
 * Prüfgebäude: drei Baukörper (Riegel, Winkel, langer Riegel) werden mit und ohne das Muster gerechnet; je Gebäude zählt, wie viele
 * Wohnungen des besten Grundrisses aus dem Muster stammen und wie sich dessen Bewertung S ändert. Fällt S um mehr als
 * IMPACT_S_DROP, macht das Muster das Gebäude schlechter. Planmuster gelten nur nahe ihrem eigenen Feld; sie greifen in den
 * Prüfgebäuden, wenn deren Felder passen.
 *
 * Prüffelder: Zusätzlich läuft das Muster über die Prüffelder seines Wohnungstyps
 * (Prüfstand: Feldarten × Breiten × Tiefen × Schachtlagen). Je Feld wird verglichen, was die eingebaute Bibliothek dort ohne das
 * Muster liefert:
 *   - `gap`:    das Muster füllt eine Lücke (eingebaut keine Ableitung)
 *   - `better`: das Muster ist mindestens so gut wie der beste eingebaute Grundriss (Kosten ≤ eingebaut + IMPACT_EVEN)
 *   - `worse`:  das Muster wäre genommen (eigene Muster gehen vor, Dok. 131 §17), der eingebaute Grundriss ist aber deutlich besser
 *     – so viele Felder macht das Muster schlechter
 * Deterministisch; Laufzeit je nach Wohnungstyp einige Sekunden bis eine Minute (API: im Rechenprozess).
 */
import type { UnitPattern, UnitTypeKey } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { BUDGETS, defaultProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary, deriveUnit } from '@/gen/unit';
import {
  benchMatrix,
  benchVariantsOf,
  derivationQuality,
  derivePatternOnly,
  forPattern,
} from '@/gen/unit/library/derivability';
import { blockToGenInput, ZI_TO_ENGINE_UNIT, type BlockGeometry } from './adapter';
import { generate, initData } from './index';

/** Kostenunterschied, bis zu dem ein Muster als gleichwertig zum eingebauten Grundriss gilt */
export const IMPACT_EVEN = 0.25;
/** Abfall der Bewertung S, ab dem ein Prüfgebäude als verschlechtert gilt */
export const IMPACT_S_DROP = 0.005;
/** höchstens so viele Beispiele je Gruppe im Ergebnis */
const EXAMPLES = 4;

export interface PatternImpactCase {
  field_de: string;
  own: number;
  builtin: number | null;
  /** eigene minus eingebaute Kosten (null ohne eingebauten Grundriss) */
  delta: number | null;
}

/** Prüfgebäude (wie test/integration/patternUse.test.ts) */
export const IMPACT_BUILDINGS: readonly { label_de: string; geom: BlockGeometry }[] = [
  {
    label_de: 'Riegel 25 × 13 m',
    geom: {
      centerline: [
        { x: -12.5, y: 0 },
        { x: 12.5, y: 0 },
      ],
      width: 13,
      numberOfFloors: 5,
      firstFloorHeight: 3,
      floorHeight: 3,
    },
  },
  {
    label_de: 'Winkel 24 + 24 m, 12,5 m tief',
    geom: {
      centerline: [
        { x: 0, y: 0 },
        { x: 24, y: 0 },
        { x: 24, y: 24 },
      ],
      width: 12.5,
      numberOfFloors: 5,
      firstFloorHeight: 3,
      floorHeight: 3,
    },
  },
  {
    label_de: 'Langer Riegel 40 × 12 m',
    geom: {
      centerline: [
        { x: -20, y: 0 },
        { x: 20, y: 0 },
      ],
      width: 12,
      numberOfFloors: 4,
      firstFloorHeight: 3,
      floorHeight: 3,
    },
  },
];

export interface PatternImpactBuilding {
  label_de: string;
  /** Wohnungen des besten Grundrisses aus dem Muster */
  units: number;
  /** Bewertung S des besten Grundrisses ohne / mit Muster */
  sBefore: number | null;
  sAfter: number | null;
  worse: boolean;
}

export interface PatternImpact {
  patternId: string;
  buildings: PatternImpactBuilding[];
  /** Prüfgebäude, in denen das Muster im besten Grundriss steht / die es schlechter macht */
  buildingsUsed: number;
  buildingsWorse: number;
  unitType: string;
  /** Prüffelder des Wohnungstyps (Feldarten des Musters) */
  fields: number;
  /** davon lässt das Muster das Feld zu (Typologie, Feldart, Spannen) */
  applicable: number;
  /** davon abgeleitet */
  fits: number;
  gap: number;
  better: number;
  worse: number;
  /** größte Verschlechterung (Kosten) über alle Felder, 0 wenn keine */
  worstDelta: number;
  examplesWorse: PatternImpactCase[];
  examplesBetter: PatternImpactCase[];
  /** kurze Zusammenfassung für die Prüfansicht */
  summary_de: string;
  ms: number;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** beste Bewertungen ohne Muster je Gebäude und Land (der Rechenprozess bleibt bestehen) */
const BASELINE = new Map<string, number | null>();

function mixFor(unitType: string): Record<string, number> {
  const mix: Record<string, number> = { '1-bed': 1, '2-bed': 2, '3-bed': 1 };
  const k = ZI_TO_ENGINE_UNIT[unitType as UnitTypeKey];
  if (k && !(k in mix)) mix[k] = 1;
  return mix;
}

function bestS(
  geom: BlockGeometry,
  state: string,
  mix: Record<string, number>,
  custom: UnitPattern | null,
  patternId: string,
): { s: number | null; units: number } {
  const a = blockToGenInput(geom, {
    state: state as never,
    mix,
    effort: 'fast',
    nVariants: 10,
    ...(custom ? { customPatterns: [custom] } : {}),
  } as never);
  if (!a.ok) return { s: null, units: 0 };
  const best = generate(a.input).variants[0];
  if (!best) return { s: null, units: 0 };
  return { s: r3(best.score.S), units: best.floor.units.filter((u) => u.patternId === patternId).length };
}

export function buildingImpact(
  pattern: UnitPattern,
  state: string = FALLBACK_STATE,
  only?: readonly number[],
): PatternImpactBuilding[] {
  const mix = mixFor(pattern.contract.template);
  return IMPACT_BUILDINGS.filter((_, i) => !only || only.includes(i)).map((b) => {
    const key = `${state}|${JSON.stringify(mix)}|${b.label_de}`;
    if (!BASELINE.has(key)) BASELINE.set(key, bestS(b.geom, state, mix, null, pattern.id).s);
    const before = BASELINE.get(key) ?? null;
    const after = bestS(b.geom, state, mix, pattern, pattern.id);
    return {
      label_de: b.label_de,
      units: after.units,
      sBefore: before,
      sAfter: after.s,
      worse: before !== null && after.s !== null && after.s < before - IMPACT_S_DROP,
    };
  });
}

export function patternImpact(
  pattern: UnitPattern,
  state: string = FALLBACK_STATE,
  o: { buildings?: boolean | readonly number[] } = {},
): PatternImpact {
  const t0 = Date.now();
  const buildings =
    o.buildings === false ? [] : buildingImpact(pattern, state, Array.isArray(o.buildings) ? o.buildings : undefined);
  const buildingsUsed = buildings.filter((b) => b.units > 0).length;
  const buildingsWorse = buildings.filter((b) => b.worse).length;
  const init = initData();
  const profile = resolveProfile(init.rules, init.stateProfiles, {
    state: state as never,
    funding: 'free',
    mode: 'standard',
  });
  const P = profileView(profile);
  const baseOpts = defaultProjectOptions();
  const baseLib = activeLibrary(baseOpts);
  const baseCert = certifyLibrary(baseLib, init.rules, P);
  const ownOpts = { ...baseOpts, customPatterns: [pattern] };
  const ownCert = certifyLibrary(activeLibrary(ownOpts), init.rules, P);
  const unitType = pattern.contract.template as UnitTypeKey;
  let fields = 0;
  let applicable = 0;
  let fits = 0;
  let gap = 0;
  let better = 0;
  let worse = 0;
  let worstDelta = 0;
  const worseCases: PatternImpactCase[] = [];
  const betterCases: PatternImpactCase[] = [];
  for (const v of benchVariantsOf(pattern, true)) {
    for (const bc of benchMatrix(unitType, v)) {
      fields++;
      const ctx = forPattern(bc, pattern);
      const run = derivePatternOnly(ctx, pattern, ownCert, P, BUDGETS.fast, ownOpts);
      if (!run.applicable) continue;
      applicable++;
      const own = run.derivations.find((d) => derivationQuality(d, ctx, P, ownOpts).ok);
      if (!own) continue;
      fits++;
      const base = deriveUnit(ctx, baseLib, baseCert, P, BUDGETS.fast, baseOpts).derivations.find(
        (d) => derivationQuality(d, ctx, P, baseOpts).ok,
      );
      const c: PatternImpactCase = {
        field_de: bc.label_de,
        own: r3(own.cost),
        builtin: base ? r3(base.cost) : null,
        delta: base ? r3(own.cost - base.cost) : null,
      };
      if (!base) {
        gap++;
        betterCases.push(c);
      } else if (own.cost <= base.cost + IMPACT_EVEN) {
        better++;
        betterCases.push(c);
      } else {
        worse++;
        worstDelta = Math.max(worstDelta, own.cost - base.cost);
        worseCases.push(c);
      }
    }
  }
  worseCases.sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0));
  betterCases.sort((a, b) => (a.delta ?? -1e9) - (b.delta ?? -1e9));
  const fmtS = (x: number | null) => (x === null ? '–' : x.toFixed(3).replace('.', ','));
  const parts: string[] = [];
  if (buildings.length) {
    parts.push(
      `steht in ${buildingsUsed} von ${buildings.length} Prüfgebäuden im besten Grundriss (${buildings.reduce((n, b) => n + b.units, 0)} Wohnungen)`,
    );
    for (const b of buildings.filter((x) => x.units > 0 || x.worse))
      parts.push(`${b.label_de}: Bewertung ${fmtS(b.sBefore)} → ${fmtS(b.sAfter)}`);
    parts.push(buildingsWorse ? `${buildingsWorse} Prüfgebäude schlechter` : 'kein Prüfgebäude schlechter');
  }
  if (applicable) parts.push(`passt in ${fits} von ${applicable} zugelassenen Prüffeldern (${fields} Felder des Typs)`);
  if (gap) parts.push(`füllt ${gap} Lücke${gap === 1 ? '' : 'n'} der eingebauten Bibliothek`);
  if (better) parts.push(`${better}-mal mindestens so gut wie das eingebaute Muster`);
  if (applicable)
    parts.push(
      worse
        ? `${worse}-mal schlechter als das eingebaute Muster (bis +${worstDelta.toFixed(2).replace('.', ',')} Kosten)`
        : 'kein Prüffeld schlechter',
    );
  return {
    patternId: pattern.id,
    buildings,
    buildingsUsed,
    buildingsWorse,
    unitType,
    fields,
    applicable,
    fits,
    gap,
    better,
    worse,
    worstDelta: r3(worstDelta),
    examplesWorse: worseCases.slice(0, EXAMPLES),
    examplesBetter: betterCases.slice(0, EXAMPLES),
    summary_de: parts.join('; ') + '.',
    ms: Date.now() - t0,
  };
}
