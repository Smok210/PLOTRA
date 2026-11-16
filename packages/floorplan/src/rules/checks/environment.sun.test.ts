import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { analysePlate } from '../../gen/floor/plate';
import { blockToGenInput, blockToGenInputs, sideSunOfEdge, type BlockGeometry } from '../../host/adapter';
import { ENVIRONMENT_RULES } from '../environment';
import { SUN_MIN_H, measuredSunHours } from '../environment.sun';
import { fails, makeRuleInput, run } from '../ruleInput.testkit';
import { isHabitable } from './util';

/** G1-Fixture mit Werten der Sonnenrechnung je Sektor (sunMeasured) */
function ri(h: Partial<Record<'N' | 'S' | 'E' | 'W', { h: number; vsc?: number; jan?: number }>>) {
  const r = makeRuleInput('SN');
  r.plate.facades = r.plate.facades.map((f) => {
    const v = h[f.sector as 'N' | 'S' | 'E' | 'W'];
    return v ? { ...f, sunHours: v.h, sunMeasured: true as const, ...(v.vsc !== undefined ? { vscPct: v.vsc } : {}), ...(v.jan !== undefined ? { sunHours17Jan: v.jan } : {}) } : f;
  });
  return r;
}

describe('Besonnung aus der Sonnenrechnung (UMW-B5–B8, Dok. 49 Paket U2)', () => {
  it('Regeln B5–B8 im Regelwerk, Katalog und mit Prüfung', () => {
    const ids = ENVIRONMENT_RULES.map((r) => r.id);
    for (const id of ['UMW-B5', 'UMW-B6', 'UMW-B7', 'UMW-B8']) expect(ids).toContain(id);
    expect(measuredSunHours({ hours21Mar: 3.04 })).toBe(3);
    expect(measuredSunHours({ vscPct: 20 })).toBeNull();
  });

  it('Platte: Sonnenstunden der Kante ersetzen EV-13, mit 17.1. und VSC; Kanten ohne Angabe behalten EV-13', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const plate = analysePlate({ ...base, environment: { facadeSun: [{ edgeIndex: 0, hours21Mar: 2.34, hours17Jan: 0.5, vscPct: 18.04 }] } }, makeProfileView());
    const south = plate.facades.filter((f) => f.sourceEdgeIndex === 0);
    expect(south.length).toBeGreaterThan(0);
    for (const f of south) expect([f.sunHours, f.sunMeasured, f.sunHours17Jan, f.vscPct]).toEqual([2.3, true, 0.5, 18]);
    for (const f of plate.facades.filter((x) => x.sourceEdgeIndex !== 0)) expect(f.sunMeasured).toBeUndefined();
    expect(plate.facades.find((f) => f.sourceEdgeIndex === 2)!.sunHours).toBe(0);
  });

  it('ohne Werte der Sonnenrechnung keine Befunde B5–B8 (Rückfall UMW-B3)', () => {
    const r = makeRuleInput('SN');
    for (const id of ['UMW-B5', 'UMW-B6', 'UMW-B7', 'UMW-B8']) expect(run(id, r)).toEqual([]);
  });

  it('UMW-B5/B7: Werte je Fassade; VSC unter 15 % Warnung, unter 27 % Hinweis', () => {
    const r = ri({ S: { h: 4, vsc: 12, jan: 1 }, N: { h: 0, vsc: 22 } });
    const b5 = run('UMW-B5', r);
    expect(b5.length).toBe(2);
    expect(b5.every((f) => f.message_de.includes('orientierend'))).toBe(true);
    const b7 = fails(run('UMW-B7', r));
    expect(b7.map((f) => f.severity).sort()).toEqual(['info', 'warning']);
  });

  it('UMW-B6: Wohnung mit besonntem Aufenthaltsraum besteht; ohne Fassade ≥ 1,5 h Befund der Lage (Hinweis)', () => {
    const ok = run('UMW-B6', ri({ S: { h: 4 }, N: { h: 0 } }));
    expect(ok.length).toBeGreaterThan(0);
    expect(fails(ok)).toEqual([]);
    const dark = fails(run('UMW-B6', ri({ S: { h: 1 }, N: { h: 0 }, E: { h: 1 }, W: { h: 1 } })));
    expect(dark.length).toBeGreaterThan(0);
    for (const f of dark) expect(f.severity).toBe('info');
  });

  it('UMW-B6: besonnte Fassade nur an Nebenräumen → Abweichung (Warnung)', () => {
    const r = ri({ S: { h: 4 }, N: { h: 0 }, E: { h: 0 }, W: { h: 0 } });
    const south = new Set(r.plate.facades.filter((f) => f.sector === 'S').map((f) => f.id));
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    const u0 = r.floor.units[0]!;
    // alle Aufenthaltsräume der ersten Wohnung nach Norden, ein Nebenraum behält die Südfassade
    r.floor = {
      ...r.floor,
      units: r.floor.units.map((u) => (u !== u0 ? u : { ...u, rooms: u.rooms.map((x) => (isHabitable(u, x) ? { ...x, facadeIds: x.facadeIds.length ? [north] : [] } : x)) })),
    };
    const u = r.floor.units[0]!;
    if (!u.rooms.some((x) => !isHabitable(u, x) && x.facadeIds.some((id) => south.has(id)))) {
      const i = u.rooms.findIndex((x) => !isHabitable(u, x));
      u.rooms[i] = { ...u.rooms[i]!, facadeIds: [...south] };
    }
    const f = fails(run('UMW-B6', r)).find((x) => x.elementIds.includes(u0.id));
    expect(f?.severity).toBe('warning');
    expect(f?.measured).toBeLessThan(SUN_MIN_H);
    expect(fails(run('UMW-B3', r))).toEqual([]);
  });
});

describe('Host: Besonnung je Abschnitt (bySeg) an die Umrisskanten', () => {
  const block = (centerline: { x: number; y: number }[], extra: Partial<BlockGeometry> = {}): BlockGeometry => ({ centerline, width: 12, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, ...extra });
  const bySeg = [
    { a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, hours21Mar: 11 },
    { a: { x: 30, y: 0 }, b: { x: 30, y: 30 }, hours21Mar: 6 },
  ];

  it('Zuordnung über die Lage: gleiche Richtung, nächstes Segment; sonst Wert der Seite', () => {
    const v = { hours21Mar: 8, source_de: 'x', bySeg };
    expect(sideSunOfEdge(v, { x: 0, y: 0 }, { x: 30, y: 0 })).toEqual({ hours21Mar: 11, source_de: 'x' });
    expect(sideSunOfEdge(v, { x: 30, y: 6 }, { x: 30, y: 30 })).toEqual({ hours21Mar: 6, source_de: 'x' });
    // Gegenrichtung oder weit weg: Wert der Seite
    expect(sideSunOfEdge(v, { x: 30, y: 0 }, { x: 0, y: 0 })).toEqual({ hours21Mar: 8, source_de: 'x' });
    expect(sideSunOfEdge(v, { x: 0, y: 20 }, { x: 30, y: 20 })).toEqual({ hours21Mar: 8, source_de: 'x' });
  });

  it('Winkel: rechte Kanten je Schenkel, linke Kanten rückwärts (Kante m+1+k = Segment m−1−k)', () => {
    const b = block([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }], {
      sideSun: {
        right: { hours21Mar: 8, bySeg },
        left: { hours21Mar: 1, bySeg: [{ ...bySeg[0]!, hours21Mar: 0.5 }, { ...bySeg[1]!, hours21Mar: 2.5 }] },
      },
    });
    const r = blockToGenInput(b, { state: 'SN' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const h = new Map(r.input.environment!.facadeSun!.map((s) => [s.edgeIndex, s.hours21Mar]));
    // m = 2: rechte Kanten 0, 1; Endkappe 2; linke Kanten 3 (Segment 1), 4 (Segment 0); Anfangskappe 5
    expect([h.get(0), h.get(1), h.get(3), h.get(4)]).toEqual([11, 6, 2.5, 0.5]);
  });

  it('schiefe Ecke geteilt: jedes Teilstück bekommt den Wert seines Schenkels', () => {
    const b = block([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 45, y: 26 }], {
      sideSun: { right: { hours21Mar: 8, bySeg: [{ a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, hours21Mar: 11 }, { a: { x: 30, y: 0 }, b: { x: 45, y: 26 }, hours21Mar: 3 }] } },
    });
    const g = blockToGenInputs(b, { state: 'SN', splitCorners: 'all' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const vals = g.parts.map((p) => p.input.environment!.facadeSun!.filter((s) => s.edgeIndex === 0).map((s) => s.hours21Mar)[0]);
    expect(vals).toEqual([11, 3]);
  });
});
