import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { daylightLawOf, roomDaylightRows } from './daylightLaw';
import { fixture } from './__fixtures__/fixture';
import { HABITABLE, roomDaylight } from './planOpening';
import { parseFpModel, type FpVariant } from './floorPlanDto';

describe('Belichtung je Bundesland (Dok. 76 §12)', () => {
  it('BW und RP ein Zehntel, die übrigen Länder ein Achtel', () => {
    expect(daylightLawOf('BW')).toMatchObject({ ratio: 0.1, law: 'LBO BW § 34 Abs. 2', exact: true });
    expect(daylightLawOf('RP')).toMatchObject({ ratio: 0.1, exact: true });
    for (const l of ['BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'SL', 'SN', 'ST', 'SH', 'TH']) expect(daylightLawOf(l)).toMatchObject({ ratio: 0.125, exact: true });
  });
  it('ohne Land: MBO', () => {
    expect(daylightLawOf(null)).toMatchObject({ ratio: 0.125, exact: true });
    expect(daylightLawOf('XX')).toMatchObject({ law: 'MBO § 47 Abs. 2', exact: false });
  });
  it('gleicher Wert wie das Landesprofil des Generators (state-profiles.json, windowAreaRatio)', () => {
    const sp = JSON.parse(readFileSync(new URL('../../../../../packages/floorplan/src/data/state-profiles.json', import.meta.url), 'utf8')) as Record<string, Record<string, { value?: { ratio?: number } } | undefined>>;
    const ratio = (p: string) => sp[p]?.['windowAreaRatio']?.value?.ratio ?? sp['common']?.['windowAreaRatio']?.value?.ratio;
    for (const l of ['BW', 'BY', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'SN', 'ST', 'SH', 'TH']) expect(daylightLawOf(l).ratio, l).toBe(ratio(l));
    expect(daylightLawOf(null).ratio).toBe(ratio('MBO'));
  });
});

describe('Belichtung je Raum', () => {
  const v: FpVariant = fixture('planModel-gerade');
  const part = parseFpModel(v)![0]!;

  it('jeder Aufenthaltsraum einmal, Werte wie die Prüfung im Grundriss-Editor', () => {
    const law = daylightLawOf('SN');
    const rows = roomDaylightRows(2, v, law);
    const habitable = part.rooms.filter((r) => HABITABLE.has(r.type));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(habitable.length);
    for (const r of rows) {
      expect(r.blockIndex).toBe(2);
      expect(r.ok).toBe(r.window >= law.ratio * r.area - 0.01);
      expect(r.area).toBeGreaterThan(5);
    }
    // ein Raum: Fensterfläche = Summe Breite × Höhe der Fenster des Raums
    const first = habitable[0]!;
    const dl = roomDaylight(part, first.id);
    expect(rows.some((r) => Math.abs(r.area - dl.areaM2) < 0.01 && Math.abs(r.window - dl.windowM2) < 0.01)).toBe(true);
  });

  it('strengere Regel → mehr Räume darunter; BW (1/10) nie mehr als SN (1/8)', () => {
    const sn = roomDaylightRows(0, v, daylightLawOf('SN')).filter((r) => !r.ok).length;
    const bw = roomDaylightRows(0, v, daylightLawOf('BW')).filter((r) => !r.ok).length;
    const strict = roomDaylightRows(0, v, { ratio: 0.3, law: 'Test', exact: true }).filter((r) => !r.ok).length;
    expect(bw).toBeLessThanOrEqual(sn);
    expect(strict).toBeGreaterThan(sn);
  });

  it('ohne Bauteilmodell: Fenster am Raumumriss', () => {
    const plain: FpVariant = {
      ...v,
      model: undefined,
      units: [{ index: 0, unitType: '2-Zi' as never, woflvM2: 50, persons: 2, freisitze: [], polygon: [], rooms: [
        { type: 'WOHNEN', label: 'Wohnen', areaM2: 20, polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 0, y: 4 }] },
        { type: 'BAD', label: 'Bad', areaM2: 5, polygon: [{ x: 5, y: 0 }, { x: 7, y: 0 }, { x: 7, y: 2.5 }, { x: 5, y: 2.5 }] },
      ] }],
      windows: [{ a: { x: 1, y: -0.2 }, b: { x: 2.26, y: -0.2 }, sillM: 0.9, heightM: 1.38, frenchDoor: false }],
    };
    const rows = roomDaylightRows(0, plain, daylightLawOf('SN'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ unit: 1, type: 'WOHNEN', area: 20, ok: false });
    expect(rows[0]!.window).toBeCloseTo(1.74, 2);
  });
});
