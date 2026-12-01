import { describe, expect, it } from 'vitest';
import {
  carryOverrides,
  noiseEnvironmentOf,
  clearOverrides,
  compassesOf,
  compassOf,
  environmentReportRows,
  facadeOutline,
  facadeStrips,
  hazardCoverage,
  hazardStatusLines,
  hazardTopicOfSource,
  legCount,
  RADON_POTENTIAL_HINT,
  sideLabel,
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

/** Eckblock: ein Block mit Knick, Mittellinie (0,0) → (30,0) → (30,25), Tiefe 12 m */
const eckblock = () =>
  ({
    ...zeile(),
    detailing: {
      type: 'detailed',
      facadeAlignment: 'center',
      blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }]
    }
  }) as unknown as BuildingObject;

const blocksOf = (b: BuildingObject) => (b.detailing as unknown as { blocks: Record<string, unknown>[] }).blocks;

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

  it('Eckblock: Längsseite mit zwei Schenkeln nennt beide Richtungen, die Korrektur gilt für beide', () => {
    const b = eckblock();
    const e = facadeEdges(b);
    // rechte Seite: Schenkel 1 nach Süd, Schenkel 2 nach Ost; links innen: Nord, dann West
    expect(compassesOf(b, e, 0, 'right')).toEqual(['S', 'E']);
    expect(compassesOf(b, e, 0, 'left')).toEqual(['N', 'W']);
    expect(legCount(e, 0, 'right')).toBe(2);
    expect(legCount(e, 0, 'start')).toBe(1);
    expect(sideLabel(b, e, 0, 'right')).toBe('S / E · long side, 2 legs – the correction applies to all');
    expect(sideLabel(b, e, 0, 'right', true)).toBe('S / E · long side, 2 legs');
    expect(sideLabel(b, e, 0, 'start')).toBe('W · gable end');
    // Mittel der Normalen bleibt als grobe Angabe
    expect(compassOf(b, e, 0, 'right')).toBe('SE');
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
    const sig = planSignature(b, 'SN', 'auto', 'auto');
    const withSun = withOverride(b, 0, 'sideSun', 'right', 4);
    const withNoise = withOverride(b, 0, 'sideNoise', 'right', 'loud');
    expect(planSignature(withSun, 'SN', 'auto', 'auto')).not.toBe(sig);
    expect(planSignature(withNoise, 'SN', 'auto', 'auto')).not.toBe(sig);
    expect(buildingSignature(withSun)).not.toBe(buildingSignature(withNoise));
    expect(geometrySignature(withSun)).toBe(geometrySignature(b));
    expect(geometrySignature(zeile(10))).not.toBe(geometrySignature(b));
  });

  it('Neuberechnung des Baukörpers: Korrekturen folgen der Lage des Blocks, nicht seinem Index', () => {
    const prev = withOverride(zeile(), 0, 'sideNoise', 'right', 'quiet');
    const regenerated = zeile(0, { numberOfFloors: 6 });
    const kept = carryOverrides(prev, regenerated);
    expect(blocksOf(kept)[0]!['sideNoise']).toEqual({ right: { class: 'quiet', source_de: OVERRIDE_SOURCE } });
    expect(carryOverrides(zeile(), regenerated)).toBe(regenerated);
    // mehr Blöcke: der Block an gleicher Lage übernimmt, der neue Schenkel nicht
    const grown = carryOverrides(prev, winkel());
    expect(blocksOf(grown)[0]!['sideNoise']).toEqual({ right: { class: 'quiet', source_de: OVERRIDE_SOURCE } });
    expect(blocksOf(grown)[1]!['sideNoise']).toBeUndefined();
  });

  it('Neuberechnung: andere Reihenfolge und umgekehrter Lauf der Blöcke, entfernter Block', () => {
    // Winkel mit Korrektur am zweiten Block (rechts = Außenseite Ost)
    const prev = withOverride(withOverride(winkel(), 1, 'sideNoise', 'right', 'very_loud'), 1, 'sideSun', 'end', 2);
    const w = winkel();
    const [b0, b1] = blocksOf(w) as unknown as { centerline: { x: number; y: number }[] }[];
    // Engine liefert die Blöcke vertauscht und den Schenkel in Gegenrichtung
    const swapped = { ...w, detailing: { ...w.detailing, blocks: [{ ...b1, centerline: [...b1!.centerline].reverse() }, b0] } } as unknown as BuildingObject;
    const out = carryOverrides(prev, swapped);
    expect(blocksOf(out)[0]!['sideNoise']).toEqual({ left: { class: 'very_loud', source_de: OVERRIDE_SOURCE } });
    expect(blocksOf(out)[0]!['sideSun']).toEqual({ start: { hours21Mar: 2, source_de: OVERRIDE_SOURCE } });
    expect(blocksOf(out)[1]!['sideNoise']).toBeUndefined();
    // Schenkel 20 m verschoben: keine passende Lage, Korrektur entfällt statt am falschen Abschnitt zu landen
    const moved = { ...w, detailing: { ...w.detailing, blocks: [b0, { ...b1, centerline: b1!.centerline.map((p) => ({ x: p.x + 20, y: p.y })) }] } } as unknown as BuildingObject;
    expect(carryOverrides(prev, moved)).toBe(moved);
  });

  it('Zurücksetzen entfernt alle Korrekturen, auch an Stirnseiten, die keine Fassade mehr sind', () => {
    // Korrektur an der Stirnseite „end“ von Block 0, die im Winkel an Block 1 stößt (Brandwand, nicht angezeigt)
    const b = withOverride(withOverride(winkel(), 0, 'sideNoise', 'end', 'loud'), 1, 'sideSun', 'left', 3);
    expect(facadeSidesOf(facadeEdges(b), 0)).not.toContain('end');
    expect(overrideCount(b)).toBe(2);
    const c = clearOverrides(b);
    expect(overrideCount(c)).toBe(0);
    expect(blocksOf(c).every((x) => !('sideNoise' in x) && !('sideSun' in x))).toBe(true);
    expect(clearOverrides(winkel()).detailing).toEqual(winkel().detailing);
  });
});

describe('Farbsaum mit Gehrung', () => {
  const at = (edges: { side: string; seg: number; blockIndex: number; a: unknown; b: unknown }[], bi: number, side: string, seg: number) => edges.find((x) => x.blockIndex === bi && x.side === side && x.seg === seg)!;

  it('Knick im Block: Außenecke geschlossen, Innenecke ohne Kreuzung', () => {
    const o = facadeOutline(eckblock());
    // außen (rechts): beide Schenkel enden in der Ecke (36, −6); ohne Gehrung endeten sie bei (30, −6) bzw. (36, 0)
    expect(at(o, 0, 'right', 0).b).toEqual({ x: 36, y: -6 });
    expect(at(o, 0, 'right', 1).a).toEqual({ x: 36, y: -6 });
    // innen (links): beide enden in (24, 6); ohne Gehrung liefen sie bis (30, 6) bzw. begannen bei (24, 0)
    expect(at(o, 0, 'left', 0).b).toEqual({ x: 24, y: 6 });
    expect(at(o, 0, 'left', 1).a).toEqual({ x: 24, y: 6 });
    // freie Enden unverändert, Stirnseiten bleiben
    expect(at(o, 0, 'right', 0).a).toEqual({ x: 0, y: -6 });
    expect(o.filter((x) => x.side === 'start' || x.side === 'end')).toHaveLength(2);
  });

  it('Winkel aus zwei Blöcken: Gehrung über die Brandwand hinweg, mit Abstand vor der Fassade', () => {
    const o = facadeOutline(winkel(), 1);
    expect(o.some((x) => x.party)).toBe(false);
    expect(at(o, 0, 'right', 0).b).toEqual({ x: 37, y: -7 });
    expect(at(o, 1, 'right', 0).a).toEqual({ x: 37, y: -7 });
    expect(at(o, 0, 'left', 0).b).toEqual({ x: 23, y: 7 });
    expect(at(o, 1, 'left', 0).a).toEqual({ x: 23, y: 7 });
  });

  it('gerade Fortsetzung und spitzer Winkel bleiben ohne Gehrung', () => {
    const gerade = { ...zeile(), detailing: { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 30, y: 0 }] }] } } as unknown as BuildingObject;
    expect(at(facadeOutline(gerade), 0, 'right', 0).b).toEqual({ x: 15, y: -6 });
    const spitz = { ...zeile(), detailing: { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 3 }] }] } } as unknown as BuildingObject;
    const e = facadeEdges(spitz);
    expect(at(facadeOutline(spitz), 0, 'left', 0).b).toEqual(at(e, 0, 'left', 0).b);
  });

  it('3D-Streifen: nah und fern mit Gehrung, Sockel an der Fassade', () => {
    const b = withOverride(withOverride(eckblock(), 0, 'sideNoise', 'right', 'loud'), 0, 'sideNoise', 'left', 'quiet');
    const s = facadeStrips(b, null, 'noise');
    expect(s.map((x) => x.color)).toEqual([NOISE_COLORS.quiet, NOISE_COLORS.loud, NOISE_COLORS.quiet, NOISE_COLORS.loud]);
    // rechter Schenkel 1 (Index 1): nah endet in (36,3; −6,3), fern in (38,3; −8,3)
    const r0 = s[1]!;
    expect(r0.ground[1].x).toBeCloseTo(36.3);
    expect(r0.ground[1].y).toBeCloseTo(-6.3);
    expect(r0.ground[2].x).toBeCloseTo(38.3);
    expect(r0.ground[2].y).toBeCloseTo(-8.3);
    expect(r0.plinth[1].x).toBeCloseTo(36.06);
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

  it('Radon: Vorsorgegebiet vor Potenzial; Schwelle wie der Generator (BfS-Klassen ab 40)', () => {
    expect(RADON_POTENTIAL_HINT).toBe(40);
    expect(hazardHints({ radon: { potential: 39 } })).toEqual([]);
    const elevated = hazardHints({ radon: { potential: 40, precautionArea: false } });
    expect(elevated.map((x) => x.id)).toEqual(['radon']);
    expect(elevated[0]!.text).toMatch(/^Elevated radon potential \(40\), not a radon precaution area/);
    expect(hazardHints({ radon: { potential: 12, precautionArea: true } })[0]!.text).toMatch(/^Radon precaution area: radon-tight base slab/);
    expect(hazardHints({ floodHQ100: true })[0]!.text).toContain('§ 78 (5) WHG');
    expect(hazardHints({ seveso: { distanceM: 300, guidanceDistanceM: 500 } })[0]!.text).toContain('KAS-18 separation distance');
    expect(hazardHints({ heavyRainDepthM: 0.4 })[0]!.text).not.toContain('that side');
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

describe('Prüfstand der Gefahren: keine Entwarnung ohne Daten', () => {
  const src = (id: string, ok = true) => ({ id, name_de: id, attribution: 'dl-de/by-2-0', ok, ...(ok ? {} : { reason_de: 'Zeitüberschreitung' }) });
  const env = (sources: SiteEnvironment['sources'], hazards?: SiteEnvironment['hazards']): SiteEnvironment => ({ revision: 1, blocks: [], sources, notes_de: [], ...(hazards ? { hazards } : {}) });

  it('Quellen-Kennungen des Gefahrendienstes (Paket U3) → Thema; Lärm- und Sonnenquellen → keines', () => {
    expect(['hazards-bfg', 'hazards-sn-ueg', 'hazards-by-ueg', 'hazards-starkregen', 'hazards-radon', 'hazards-sn-stoerfall'].map(hazardTopicOfSource)).toEqual([
      'flood', 'flood', 'flood', 'heavyRain', 'radon', 'seveso'
    ]);
    expect(hazardTopicOfSource('noise-train')).toBeNull();
    expect(hazardTopicOfSource('uba')).toBeNull();
  });

  it('Phase 0 (keine Quellen, keine Werte): alles „nicht geprüft“, keine Entwarnung', () => {
    const e = env([]);
    expect(hazardCoverage(e)).toEqual({ checked: [], failed: [], unchecked: ['flood', 'heavyRain', 'radon', 'seveso'] });
    const lines = hazardStatusLines(e, []);
    expect(lines.map((l) => l.kind)).toEqual(['unchecked']);
    expect(lines[0]!.text).toBe('Not checked: flood, heavy rain, radon, major-accident establishments.');
    expect(hazardStatusLines(null, [])).toEqual(hazardStatusLines(e, []));
  });

  it('Dienst ausgefallen: „nicht erreichbar“ statt Entwarnung; geprüfte Themen ohne Befund werden entwarnt', () => {
    const e = env([src('hazards-bfg', false), src('hazards-starkregen'), src('hazards-radon'), src('uba')]);
    expect(hazardCoverage(e)).toEqual({ checked: ['heavyRain', 'radon'], failed: ['flood'], unchecked: ['seveso'] });
    expect(hazardStatusLines(e, []).map((l) => [l.kind, l.text])).toEqual([
      ['clear', 'No hazards known for this site: heavy rain, radon.'],
      ['failed', 'Service not reachable, not checked: flood (see sources).'],
      ['unchecked', 'Not checked: major-accident establishments.']
    ]);
  });

  it('Thema mit Hinweis wird nicht entwarnt; ein gelieferter Wert gilt als geprüft', () => {
    const e = env([src('hazards-bfg'), src('hazards-radon')], { radon: { potential: 55 } });
    const hints = hazardHints(e.hazards);
    expect(hazardStatusLines(e, hints).find((l) => l.kind === 'clear')!.text).toBe('No hazards known for this site: flood.');
    expect(hazardCoverage(env([], { seveso: { distanceM: 3000 } })).checked).toEqual(['seveso']);
  });
});

describe('Bericht-Abschnitt Umwelt', () => {
  it('Zeilen je Abschnitt und Fassadenseite mit wirksamem Wert und Herkunft', () => {
    const b = withOverride(zeile(), 0, 'sideSun', 'start', 4);
    const rows = environmentReportRows(b, ENV);
    expect(rows.map((r) => [r.side, r.label, r.noiseOrigin, r.sunOrigin])).toEqual([
      ['left', 'N · long side', 'computed', 'computed'],
      ['right', 'S · long side', 'computed', 'computed'],
      ['start', 'W · gable end', 'none', 'override'],
      ['end', 'E · gable end', 'none', 'none']
    ]);
    expect(rows[1]!.noise).toBe('72 dB(A) · NLR V');
    expect(rows[1]!.noiseColor).toBe(NOISE_COLORS.very_loud);
    expect(rows[2]!.sunColor).toBe(SUN_COLORS.high);
    expect(rows[3]!.noise).toBe('–');
    // Winkel: Stirnseiten an der Brandwand fehlen
    expect(environmentReportRows(winkel(), null).map((r) => `${r.blockIndex}${r.side}`)).toEqual(['0left', '0right', '0start', '1left', '1right', '1end']);
  });
});

describe('Lärmwerte für die Teilung (noiseEnvironmentOf, Regel UMW-L12)', () => {
  it('ohne Herleitung je Block, leere Blöcke entfallen, ohne Werte undefined', () => {
    const env = {
      revision: 1,
      sources: [],
      notes_de: [],
      blocks: [
        { blockIndex: 0, sideNoise: { left: { levelDbA: 77, levelNightDbA: 69, detail: { x: 1 } }, right: { levelNightDbA: 49 } } },
        { blockIndex: 1, sideSun: { left: { hours21Mar: 2 } } }
      ]
    };
    expect(noiseEnvironmentOf(env)).toEqual({ blocks: [{ blockIndex: 0, sideNoise: { left: { levelDbA: 77, levelNightDbA: 69 }, right: { levelNightDbA: 49 } } }] });
    expect(noiseEnvironmentOf({ ...env, blocks: [env.blocks[1]!] })).toBeUndefined();
    expect(noiseEnvironmentOf(null)).toBeUndefined();
  });
});
