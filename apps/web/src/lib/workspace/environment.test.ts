import { describe, expect, it } from 'vitest';
import {
  carryOverrides,
  compassOf,
  effective,
  facadeBands,
  facadeEdges,
  facadeSidesOf,
  hazardHints,
  lpbOfDbA,
  noiseClassOf,
  noiseText,
  NOISE_COLORS,
  OVERRIDE_SOURCE,
  overrideCount,
  sunBandOf,
  SUN_COLORS,
  withOverride,
  type SiteEnvironment
} from './environment';
import { geometrySignature } from './environmentData.svelte';
import { buildingSignature, planSignature } from './detailedPlans.svelte';
import type { BuildingObject } from '../types';

/** Zeile 30 m × 12 m entlang x, Drehung in Grad gegen den Uhrzeigersinn */
const zeile = (rotation = 0, extra: Record<string, unknown> = {}) =>
  ({
    id: 'b1',
    type: 'building',
    footprint: { type: 'polyline', width: 12 },
    transformation: { position: { x: 100, y: 50 }, rotation },
    detailing: { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, ...extra }] },
    targets: undefined,
    properties: {}
  }) as unknown as BuildingObject;

/** Winkel aus zwei Blöcken, die sich im Punkt (30, 0) treffen */
const winkel = () =>
  ({
    ...zeile(),
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [
        { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 },
        { centerline: [{ x: 30, y: 0 }, { x: 30, y: 25 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }
      ]
    }
  }) as unknown as BuildingObject;

/** eingespielte Antwort des Umweltdienstes (Vertrag apps/api/src/lib/environment/types.ts) */
const ENV: SiteEnvironment = {
  revision: 1,
  blocks: [{ blockIndex: 0, sideNoise: { right: { levelDbA: 72, source_de: 'Lärmkarte' }, left: { class: 'quiet' } }, sideSun: { left: { hours21Mar: 7 }, right: { hours21Mar: 1 } } }],
  hazards: { floodHQ100: true, heavyRainDepthM: 0.6, radon: { precautionArea: true }, seveso: { distanceM: 400, guidanceDistanceM: 1000 } },
  sources: [{ id: 'uba', name_de: 'UBA', attribution: 'dl-de/by-2-0', ok: true }],
  notes_de: []
};

describe('Lärm und Besonnung: Stufen wie der Generator', () => {
  it('dB(A) vor Lärmpegelbereich vor Klasse; Grenzen nach DIN 4109-1 Tab. 7', () => {
    expect(lpbOfDbA(55)).toBe('I');
    expect(lpbOfDbA(65.1)).toBe('IV');
    expect(lpbOfDbA(81)).toBe('VII');
    expect(noiseClassOf({ levelDbA: 72, class: 'quiet' })).toBe('very_loud');
    expect(noiseClassOf({ lpb: 'III', class: 'quiet' })).toBe('moderate');
    expect(noiseClassOf({ class: 'loud' })).toBe('loud');
    expect(noiseClassOf({})).toBeNull();
    expect(noiseText({ levelDbA: 68 })).toBe('68 dB(A) · NLR IV');
  });

  it('Besonnung nach DIN EN 17037 (1,5 / 3 / 4 h am 21.3.)', () => {
    expect([0, 1.4, 1.5, 2.9, 3, 4, 9].map(sunBandOf)).toEqual(['none', 'none', 'low', 'low', 'medium', 'high', 'high']);
  });
});

describe('Fassadenseiten (gebäude-lokal wie der Server)', () => {
  it('Zeile: Längsseiten mit Außennormale, Stirnseiten; Himmelsrichtung mit Drehung', () => {
    const b = zeile();
    const e = facadeEdges(b);
    const left = e.find((x) => x.side === 'left')!;
    expect(left.a).toEqual({ x: 0, y: 6 });
    expect(left.outward).toEqual({ x: -0, y: 1 });
    expect(facadeSidesOf(e, 0)).toEqual(['left', 'right', 'start', 'end']);
    expect(compassOf(b, e, 0, 'left')).toBe('N');
    expect(compassOf(b, e, 0, 'right')).toBe('S');
    expect(compassOf(b, e, 0, 'end')).toBe('E');
    // 90° gegen den Uhrzeigersinn: die linke Seite zeigt nach Westen
    const b90 = zeile(90);
    expect(compassOf(b90, facadeEdges(b90), 0, 'left')).toBe('W');
  });

  it('Winkel: die Stirnseiten am Nachbarblock sind keine Fassaden', () => {
    const e = facadeEdges(winkel());
    expect(facadeSidesOf(e, 0)).toEqual(['left', 'right', 'start']);
    expect(facadeSidesOf(e, 1)).toEqual(['left', 'right', 'end']);
  });
});

describe('Korrektur je Fassadenseite (detailing.blocks[i].sideNoise / sideSun)', () => {
  it('eigene Angabe hat Vorrang vor dem Dienst, ohne Werte „none“', () => {
    const b = withOverride(zeile(), 0, 'sideNoise', 'right', 'quiet');
    expect(effective(b, ENV, 0, 'sideNoise', 'right')).toEqual({ value: { class: 'quiet', source_de: OVERRIDE_SOURCE }, origin: 'override' });
    expect(effective(b, ENV, 0, 'sideNoise', 'left').origin).toBe('computed');
    expect(effective(b, ENV, 0, 'sideNoise', 'start')).toEqual({ value: null, origin: 'none' });
    expect(effective(b, null, 0, 'sideSun', 'left')).toEqual({ value: null, origin: 'none' });
  });

  it('setzen und zurücknehmen, Original unverändert, leere Felder entfallen', () => {
    const b0 = zeile();
    const b1 = withOverride(withOverride(b0, 0, 'sideSun', 'left', 1.5), 0, 'sideNoise', 'end', 'very_loud');
    const bl = (b: BuildingObject) => (b.detailing as unknown as { blocks: Record<string, unknown>[] }).blocks[0];
    expect(bl(b1)['sideSun']).toEqual({ left: { hours21Mar: 1.5, source_de: OVERRIDE_SOURCE } });
    expect(bl(b1)['sideNoise']).toEqual({ end: { class: 'very_loud', source_de: OVERRIDE_SOURCE } });
    expect(overrideCount(b1)).toBe(2);
    expect(bl(b0)['sideSun']).toBeUndefined();
    const b2 = withOverride(withOverride(b1, 0, 'sideSun', 'left', null), 0, 'sideNoise', 'end', null);
    expect('sideSun' in bl(b2)).toBe(false);
    expect('sideNoise' in bl(b2)).toBe(false);
    expect(overrideCount(b2)).toBe(0);
    // ungültiger Block: unverändert
    expect(withOverride(b0, 5, 'sideSun', 'left', 3)).toBe(b0);
  });

  it('Korrektur macht das Grundriss-Ergebnis veraltet (Signatur), Lärm wie Besonnung; Geometrie-Signatur bleibt', () => {
    const b = zeile();
    const sig = planSignature(b, 'SN', 'auto', null);
    const withSun = withOverride(b, 0, 'sideSun', 'right', 4);
    const withNoise = withOverride(b, 0, 'sideNoise', 'right', 'loud');
    expect(planSignature(withSun, 'SN', 'auto', null)).not.toBe(sig);
    expect(planSignature(withNoise, 'SN', 'auto', null)).not.toBe(sig);
    expect(buildingSignature(withSun)).not.toBe(buildingSignature(withNoise));
    expect(geometrySignature(withSun)).toBe(geometrySignature(b));
    expect(geometrySignature(zeile(10))).not.toBe(geometrySignature(b));
  });

  it('Neuberechnung des Baukörpers: Korrekturen bleiben bei gleicher Blockzahl, sonst nicht', () => {
    const prev = withOverride(zeile(), 0, 'sideNoise', 'right', 'quiet');
    const regenerated = zeile(0, { numberOfFloors: 6 });
    const kept = carryOverrides(prev, regenerated);
    expect((kept.detailing as unknown as { blocks: Record<string, unknown>[] }).blocks[0]['sideNoise']).toEqual({ right: { class: 'quiet', source_de: OVERRIDE_SOURCE } });
    expect(carryOverrides(prev, winkel())).toEqual(winkel());
    expect(carryOverrides(zeile(), regenerated)).toBe(regenerated);
  });
});

describe('Farbsaum und Gefahren', () => {
  it('Farbsaum je Seite mit Wert; Korrektur geht vor, Modus aus → nichts', () => {
    const b = withOverride(zeile(), 0, 'sideNoise', 'start', 'moderate');
    expect(facadeBands(b, ENV, 'off')).toEqual([]);
    const noise = facadeBands(b, ENV, 'noise');
    expect(noise.map((x) => [x.side, x.color, x.origin])).toEqual([
      ['left', NOISE_COLORS.quiet, 'computed'],
      ['right', NOISE_COLORS.very_loud, 'computed'],
      ['start', NOISE_COLORS.moderate, 'override']
    ]);
    const sun = facadeBands(b, ENV, 'sun');
    expect(sun.map((x) => [x.side, x.color])).toEqual([
      ['left', SUN_COLORS.high],
      ['right', SUN_COLORS.none]
    ]);
  });

  it('Gefahren als Hinweise (UMW-H1, H4, R1, S1); ohne Angaben leer', () => {
    const h = hazardHints(ENV.hazards);
    expect(h.map((x) => [x.id, x.severity])).toEqual([
      ['flood-hq100', 'high'],
      ['heavy-rain', 'medium'],
      ['radon', 'info'],
      ['seveso', 'high']
    ]);
    expect(hazardHints({ floodHQextrem: true, heavyRainDepthM: 0.1, seveso: { distanceM: 2500 } }).map((x) => [x.id, x.severity])).toEqual([
      ['flood-hqextrem', 'medium'],
      ['seveso', 'info']
    ]);
    expect(hazardHints(undefined)).toEqual([]);
    expect(hazardHints({})).toEqual([]);
  });
});
