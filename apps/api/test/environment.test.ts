import { describe, expect, it } from 'vitest';
import { applyEnvironment, buildingFacades, computeEnvironment, contextPrisms, envQueryOf, type SiteEnvironment } from '../src/lib/environment/index.js';
import { loadConfig } from '../src/config.js';

const building = (rotation = 0) => ({
  id: 'b1',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 100, y: 50 }, rotation },
  detailing: {
    type: 'detailed',
    blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 }],
  },
});

describe('Umweltdaten (Dok. 49): Vertrag Phase 0', () => {
  it('Fassadenabschnitte in Projekt-Koordinaten: Längsseiten mit Außennormalen, Stirnseiten, Höhen', () => {
    const f = buildingFacades(building());
    expect(f.map((s) => s.side).sort()).toEqual(['end', 'left', 'right', 'start']);
    const left = f.find((s) => s.side === 'left')!;
    expect(left.a).toEqual({ x: 100, y: 56 });
    expect(left.outward).toEqual({ x: -0, y: 1 });
    expect(left.zTop).toBe(16);
    // gedreht um 90° gegen den Uhrzeigersinn: die linke Seite zeigt nach Westen
    const l90 = buildingFacades(building(90)).find((s) => s.side === 'left')!;
    expect(l90.outward.x).toBeCloseTo(-1, 9);
    expect(l90.outward.y).toBeCloseTo(0, 9);
  });

  it('Kontextgebäude: ausgeblendete entfallen, Höhe mit heightDelta', () => {
    const ref: [number, number] = [12.37, 51.34];
    const ring = [[12.37, 51.34], [12.3701, 51.34], [12.3701, 51.3401], [12.37, 51.34]];
    const ctx = contextPrisms({ context_buildings: JSON.stringify([{ mapboxBuildingId: 1, parts: [{ footprints: [[ring]], height: 12 }], heightDelta: 3, elevation: 0 }, { mapboxBuildingId: 2, parts: [{ footprints: [[ring]], height: 9 }], heightDelta: 0, elevation: 0, hidden: true }]) }, ref);
    expect(ctx).toHaveLength(1);
    expect(ctx[0]!.height).toBe(15);
    expect(ctx[0]!.polygon[0]).toEqual({ x: 0, y: 0 });
  });

  it('alle Dienste ausgefallen: Lärm und Gefahren leer mit Gründen, nur die Besonnung rechnet lokal mit den eigenen Baukörpern', async () => {
    let calls = 0;
    const env = await computeEnvironment(envQueryOf({ context_buildings: '[]' }, [12.37, 51.34], building()), { fetch: async () => { calls++; return { ok: false, status: 500, text: async () => '' }; }, timeoutMs: 10 });
    // Lärm (U1) und Gefahren (U3) fragen die Dienste; ohne Antwort bleibt es bei leeren Ergebnissen (Rückfall).
    // Die Besonnung (U2) braucht keinen Dienst und liefert sideSun auch ohne Umgebungsgebäude.
    expect(calls).toBeGreaterThan(0);
    for (const b of env.blocks) expect(Object.keys(b).sort()).toEqual(['blockIndex', 'sideSun']);
    expect(env.hazards).toBeUndefined();
    expect(env.sources.filter((s) => s.id !== 'sun').every((s) => !s.ok)).toBe(true);
    // ohne Ergebnis lässt applyEnvironment das Gebäude unverändert
    expect(applyEnvironment(building(), { ...env, blocks: [] })).toEqual(building());
  });

  it('applyEnvironment: Werte je Seite und Gefahren, eigene Angabe am Block hat Vorrang, Herleitung (detail) entfällt', () => {
    const b = building();
    (b.detailing.blocks[0] as Record<string, unknown>)['sideNoise'] = { right: { class: 'quiet', source_de: 'manuell' } };
    const env: SiteEnvironment = {
      revision: 1,
      blocks: [{ blockIndex: 0, sideNoise: { right: { class: 'loud' }, left: { levelDbA: 68, detail: { road: 67 } } }, sideSun: { left: { hours21Mar: 7 } } }],
      hazards: { floodHQ100: true },
      sources: [],
      notes_de: [],
    };
    const out = applyEnvironment(b, env) as typeof b & { environment: unknown };
    const bl = out.detailing.blocks[0] as Record<string, unknown>;
    expect(bl['sideNoise']).toEqual({ right: { class: 'quiet', source_de: 'manuell' }, left: { levelDbA: 68 } });
    expect(bl['sideSun']).toEqual({ left: { hours21Mar: 7 } });
    expect(out.environment).toEqual({ hazards: { floodHQ100: true } });
    // Original unverändert
    expect((b.detailing.blocks[0] as Record<string, unknown>)['sideSun']).toBeUndefined();
  });

  it('in Tests standardmäßig aus (keine Live-Dienste)', () => {
    expect(loadConfig().environmentData).toBe(false);
  });
});
