import { describe, expect, it } from 'vitest';
import { applyEnvironment, buildingPrisms, computeEnvironment, clearEnvironmentCache, envQueryOf, type EnvDeps } from '../src/lib/environment/index.js';
import { floorLevels, sunForFacades } from '../src/lib/environment/sun.js';

// Dresden-Neustadt; Projekt-Koordinaten: Ost +x, Nord +y
const REF: [number, number] = [13.7358, 51.0638];
const M_LAT = 111_320;
const M_LON = 111_320 * Math.cos((REF[1] * Math.PI) / 180);

/** Kontextgebäude (Rechteck in Projekt-Metern) im Speicherformat des Projekts (Länge/Breite) */
const ctxBuilding = (x0: number, y0: number, x1: number, y1: number, height: number) => {
  const ll = (x: number, y: number) => [REF[0] + x / M_LON, REF[1] + y / M_LAT];
  const ring = [ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)];
  return { mapboxBuildingId: Math.round(x0 * 1000 + y0), parts: [{ footprints: [[ring]], height }], heightDelta: 0, elevation: 0 };
};
const project = (...b: ReturnType<typeof ctxBuilding>[]) => ({ context_buildings: JSON.stringify(b) });

/** Riegel Ost–West 30 × 12 m: rechte Seite = Süd, linke Seite = Nord; 5 Geschosse, EG 4 m, Regelgeschoss 3 m */
const riegel = () => ({
  id: 'b1',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 }] },
});
/** L: Schenkel nach Osten, dann nach Norden (rechte Seite außen: Süd, dann Ost) */
const winkel = () => ({
  id: 'b2',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] },
});

const deps: EnvDeps = {
  fetch: async () => {
    throw new Error('keine Netzabfrage in Tests');
  },
  timeoutMs: 10,
};
const far = ctxBuilding(200, 200, 210, 210, 10);

describe('Besonnung je Fassadenseite (UMW-B5, Paket U2)', () => {
  it('Geschosse: Fußbodenhöhen aus EG-Höhe und Regelgeschoss', () => {
    expect(floorLevels({ numberOfFloors: 5, zFirst: 4, zTop: 16, floorHeight: 3 })).toEqual([0, 4, 7, 10, 13]);
    expect(floorLevels({ numberOfFloors: 1, zFirst: 0, zTop: 3, floorHeight: 3 })).toEqual([0]);
  });

  it('eigene Baukörper mit Gehrung und Höhe je Block', () => {
    const [p] = buildingPrisms(winkel());
    expect(p!.height).toBe(12);
    // Außenecke der Gehrung bei (46, −6)
    expect(p!.polygon.some((q) => Math.abs(q.x - 46) < 1e-9 && Math.abs(q.y + 6) < 1e-9)).toBe(true);
  });

  it('plausibel: freistehende Südfassade 21.3. ≈ 11–12 h (Sonne > 0,5°, wie App) bzw. ≈ 10,7 h nach DIN 5034-1 (≥ 6°), Nordfassade 0 h, VSC ≈ 39,6 %', async () => {
    const r = await sunForFacades(envQueryOf(project(far), REF, riegel()), deps);
    const s = r.value![0]!.sideSun!;
    // Wert für den Generator: DIN 5034-1, 3.6 (Sonne ≥ 6°)
    expect(s.right!.hours21Mar).toBeGreaterThan(10.2);
    expect(s.right!.hours21Mar).toBeLessThan(11.2);
    expect(s.right!.hours17Jan).toBeGreaterThan(6.2);
    expect(s.right!.hours17Jan).toBeLessThan(7.2);
    // astronomisch mögliche Stunden (Anzeige der App) in der Herleitung je Geschoss
    const fl = (s.right!.detail!['abschnitte'] as { geschosse: { hours21MarAstro: number; hours17JanAstro: number; hours21Mar: number }[] }[])[0]!.geschosse;
    for (const g of fl) {
      expect(g.hours21MarAstro).toBeGreaterThanOrEqual(11);
      expect(g.hours21MarAstro).toBeLessThanOrEqual(12.3);
      expect(g.hours17JanAstro).toBeGreaterThan(7);
      expect(g.hours21MarAstro - g.hours21Mar).toBeGreaterThan(0.8);
    }
    expect(s.right!.vscPct).toBeGreaterThan(39);
    expect(s.left!.hours21Mar).toBe(0);
    expect(s.end!.hours21Mar).toBeGreaterThan(4.5);
    expect(s.end!.hours21Mar).toBeLessThan(6.5);
    expect(r.sources[0]!.ok).toBe(true);
    expect(r.sources[0]!.attribution).toContain('dl-de/by-2-0');
  });

  it('verschattet: hoher Nachbar 14 m südlich nimmt der Südfassade deutlich Sonne; Wert = ungünstigstes Wohngeschoss, Herleitung je Geschoss', async () => {
    const r = await sunForFacades(envQueryOf(project(far, ctxBuilding(-20, -32, 50, -20, 24)), REF, riegel()), deps);
    const south = r.value![0]!.sideSun!.right!;
    expect(south.hours21Mar).toBeLessThan(6);
    expect(south.vscPct).toBeLessThan(27);
    const fl = (south.detail!['abschnitte'] as { geschosse: { floor: number; hours21Mar: number; residential: boolean }[] }[])[0]!.geschosse;
    expect(fl).toHaveLength(5);
    // EG kein Wohngeschoss (zFirst = EG-Höhe), Wert der Seite = Minimum der Wohngeschosse
    expect(fl[0]!.residential).toBe(false);
    expect(south.hours21Mar).toBeCloseTo(Math.min(...fl.filter((x) => x.residential).map((x) => x.hours21Mar)), 1);
    expect(fl[4]!.hours21Mar).toBeGreaterThan(fl[1]!.hours21Mar);
  });

  it('Knick: Werte je Abschnitt (bySeg) – Süd- und Ostschenkel der Außenseite getrennt', async () => {
    const r = await sunForFacades(envQueryOf(project(far), REF, winkel()), deps);
    const right = r.value![0]!.sideSun!.right!;
    expect(right.bySeg).toHaveLength(2);
    expect(right.bySeg![1]).toMatchObject({ a: { x: 40, y: 0 }, b: { x: 40, y: 40 } });
    expect(right.bySeg![0]!.hours21Mar!).toBeGreaterThan(10.2);
    expect(right.bySeg![1]!.hours21Mar!).toBeGreaterThan(4.5);
    expect(right.bySeg![1]!.hours21Mar!).toBeLessThan(7.5);
    // Innenseite des Ostschenkels (nach Westen) liegt im Hof des L und wird vom Südschenkel nicht verdeckt, die des Südschenkels zeigt nach Norden
    const left = r.value![0]!.sideSun!.left!;
    expect(left.bySeg![0]!.hours21Mar).toBe(0);
  });

  it('übrige Gebäude des Szenarios verschatten wie in der App (EnvQuery.own)', async () => {
    // zweites Gebäude des Szenarios 14 m südlich, 24 m hoch
    const other = { polygon: [{ x: -20, y: -32 }, { x: 50, y: -32 }, { x: 50, y: -20 }, { x: -20, y: -20 }], height: 24 };
    const q = envQueryOf(project(far), REF, riegel(), [other]);
    expect(q.own).toHaveLength(2);
    const alone = (await sunForFacades(envQueryOf(project(far), REF, riegel()), deps)).value![0]!.sideSun!.right!;
    const shaded = (await sunForFacades(q, deps)).value![0]!.sideSun!.right!;
    expect(shaded.hours21Mar!).toBeLessThan(alone.hours21Mar! - 4);
    // ungültige Prismen (zu wenige Punkte, Höhe 0) werden übergangen
    expect(envQueryOf(project(far), REF, riegel(), [{ polygon: other.polygon.slice(0, 2), height: 10 }, { ...other, height: 0 }]).own).toHaveLength(1);
  });

  it('Cache-Schlüssel: andere Geschosszahl bei gleicher Traufhöhe und andere Szenario-Gebäude rechnen neu', async () => {
    clearEnvironmentCache();
    const b5 = riegel();
    // gleiche Traufhöhe 16 m: 5 Geschosse (EG 4 m + 4 × 3 m) bzw. 4 Geschosse (EG 4 m + 3 × 4 m)
    const b4 = riegel();
    b4.detailing.blocks[0] = { ...b4.detailing.blocks[0]!, numberOfFloors: 4, floorHeight: 4 };
    const e5 = await computeEnvironment(envQueryOf(project(far), REF, b5), deps);
    const e4 = await computeEnvironment(envQueryOf(project(far), REF, b4), deps);
    const floorsOf = (e: typeof e5) => ((e.blocks[0]!.sideSun!.right!.detail!['abschnitte'] as { geschosse: unknown[] }[])[0]!.geschosse).length;
    expect(floorsOf(e5)).toBe(5);
    expect(floorsOf(e4)).toBe(4);
    const other = { polygon: [{ x: -20, y: -32 }, { x: 50, y: -32 }, { x: 50, y: -20 }, { x: -20, y: -20 }], height: 24 };
    const eo = await computeEnvironment(envQueryOf(project(far), REF, b5, [other]), deps);
    expect(eo).not.toBe(e5);
    expect(eo.blocks[0]!.sideSun!.right!.hours21Mar!).toBeLessThan(e5.blocks[0]!.sideSun!.right!.hours21Mar!);
  });

  it('ohne Umgebungsgebäude: Rechnung mit den eigenen Baukörpern (Innenseite des L verschattet), Quelle/Hinweis nennen das', async () => {
    const r = await sunForFacades(envQueryOf(project(), REF, winkel()), deps);
    const s = r.value![0]!.sideSun!;
    // Südschenkel außen frei (≈ DIN-Wert freistehend), Ostschenkel außen nach Osten
    expect(s.right!.bySeg![0]!.hours21Mar!).toBeGreaterThan(10.2);
    expect(s.right!.source_de).toContain('nur eigene Baukörper');
    // Hofseite des Südschenkels (nach Norden) 0 h
    expect(s.left!.bySeg![0]!.hours21Mar).toBe(0);
    expect(r.sources[0]!.attribution).toBe('Sonnenstand nach NOAA');
    expect(r.notes_de!.some((x) => x.includes('keine Umgebungsgebäude geladen'))).toBe(true);
    // Riegel ohne Kontext: wie freistehend
    const b = (await sunForFacades(envQueryOf(project(), REF, riegel()), deps)).value![0]!.sideSun!;
    expect(b.right!.hours21Mar).toBeGreaterThan(10.2);
    expect(b.left!.hours21Mar).toBe(0);
    // ein Gebäude des Szenarios 14 m südlich verschattet auch ohne Umgebungsgebäude
    const other = { polygon: [{ x: -20, y: -32 }, { x: 50, y: -32 }, { x: 50, y: -20 }, { x: -20, y: -20 }], height: 24 };
    const sh = (await sunForFacades(envQueryOf(project(), REF, riegel(), [other]), deps)).value![0]!.sideSun!;
    expect(sh.right!.hours21Mar!).toBeLessThan(b.right!.hours21Mar! - 4);
  });

  it('ohne Fassaden keine Werte', async () => {
    const q = { ...envQueryOf(project(), REF, riegel()), facades: [] };
    const r = await sunForFacades(q, deps);
    expect(r.value).toBeUndefined();
  });

  it('applyEnvironment schreibt sideSun mit bySeg ohne Herleitung; Gesamtlauf ohne Netz', async () => {
    clearEnvironmentCache();
    const b = winkel();
    const env = await computeEnvironment(envQueryOf(project(far), REF, b), deps);
    const out = applyEnvironment(b, env) as ReturnType<typeof winkel>;
    const bl = out.detailing.blocks[0] as Record<string, { right?: Record<string, unknown> }>;
    expect(bl['sideSun']!.right!['bySeg']).toHaveLength(2);
    expect(bl['sideSun']!.right!['detail']).toBeUndefined();
    expect(bl['sideSun']!.right!['source_de']).toContain('orientierend');
  });

  it('Laufzeit je Gebäude ≤ 2 s (Blockrand 8 Blöcke, 5 Geschosse, 50 Nachbarn)', async () => {
    const ring = [
      [{ x: 0, y: 0 }, { x: 80, y: 0 }],
      [{ x: 80, y: 0 }, { x: 80, y: 60 }],
      [{ x: 80, y: 60 }, { x: 0, y: 60 }],
      [{ x: 0, y: 60 }, { x: 0, y: 0 }],
    ];
    const blocks = ring.flatMap(([a, b]) => {
      const m = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
      return [[a!, m], [m, b!]].map((centerline) => ({ centerline, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3.2 }));
    });
    const building = { id: 'r', footprint: { type: 'polyline', width: 12 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, detailing: { type: 'detailed', blocks } };
    const ctx = Array.from({ length: 50 }, (_, i) => ctxBuilding(-150 + (i % 10) * 40, -120 + Math.floor(i / 10) * 70 - (i % 10 > 2 && i % 10 < 7 && Math.floor(i / 10) === 2 ? 200 : 0), -130 + (i % 10) * 40, -105 + Math.floor(i / 10) * 70, 12 + (i % 5) * 4));
    const t0 = Date.now();
    const r = await sunForFacades(envQueryOf(project(...ctx), REF, building), deps);
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(r.value!.length).toBe(8);
  });
});
