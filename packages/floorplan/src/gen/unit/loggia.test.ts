import { describe, expect, it } from 'vitest';
import { BUDGETS, resolveProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { deriveUnit, LIBRARY } from './index';
import { zoneDerive } from './zones';
import { ctxZ2, derivationProblems, referenceContexts } from './__tests__/helpers';

/**
 * RFC 017 § 11 – Auslöser der Loggia in der Musterwahl: Option „Freisitz“, Flächenzuteilung über dem Zielwert des
 * Büros, tiefe Einheit. Geprüft auf dem Referenzkontext, in dem das Raumtrenner-Muster Z3-2Zi-MITTE-a-LO ableitbar ist
 * (2 Zi einseitig, 11,0 × 8,0 m).
 */
const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
const LO = 'Z3-2Zi-MITTE-a-LO';

function mitteCtx() {
  const ctx = referenceContexts().find((c) => c.unitType === '2Zi' && c.kind === 'single' && c.box.x1 === 11000 && c.box.y1 === 8000);
  expect(ctx, 'Referenzkontext 2 Zi einseitig 11 × 8 m').toBeDefined();
  return ctx!;
}

describe('RFC 017 § 11 – Loggia-Auslöser', () => {
  it('ohne Auslöser: das Loggia-Muster konkurriert nur über die Kosten (kein LOGGIA_TRIGGER)', () => {
    const ctx = mitteCtx();
    expect(ctx.targetArea).toBeLessThanOrEqual(65);
    const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal);
    expect(r.derivations.length).toBeGreaterThan(0);
    for (const d of r.derivations) expect(d.trace.some((t) => t.code === 'LOGGIA_TRIGGER')).toBe(false);
  });

  it('Flächenzuteilung über dem Zielwert (2 Zi > 65 m²): Loggia-Muster bevorzugt, Auslöser im Trace', () => {
    const base = mitteCtx();
    const ctx = { ...base, targetArea: 80, areaBand: [70, 90] as [number, number], cacheKey: `${base.cacheKey}:over` };
    const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal);
    expect(r.derivations.length).toBeGreaterThan(0);
    expect(r.derivations[0]!.patternId).toBe(LO);
    const t = r.derivations[0]!.trace.find((x) => x.code === 'LOGGIA_TRIGGER');
    expect(t?.message_de).toContain('Flächenzuteilung');
    const d = r.derivations[0]!;
    const fs = d.rooms.find((x) => x.type === 'FREISITZ');
    expect(fs, 'Loggia-Blatt').toBeDefined();
  });

  it('Option „Freisitz: Balkon“: kein Loggia-Muster, auch nicht über dem Zielwert', () => {
    const base = mitteCtx();
    const ctx = { ...base, targetArea: 80, areaBand: [70, 90] as [number, number], cacheKey: `${base.cacheKey}:over` };
    const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal, resolveProjectOptions({ freisitz: 'balkon' }));
    for (const d of r.derivations) {
      expect(d.patternId.endsWith('-LO')).toBe(false);
      expect(d.rooms.some((x) => x.type === 'FREISITZ')).toBe(false);
    }
  });

  it('Option „Freisitz: Loggia“: Loggia-Muster zuerst, Auslöser nennt die Option', () => {
    const ctx = mitteCtx();
    const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal, resolveProjectOptions({ freisitz: 'loggia' }));
    expect(r.derivations[0]!.patternId).toBe(LO);
    expect(r.derivations[0]!.trace.find((x) => x.code === 'LOGGIA_TRIGGER')?.message_de).toContain('Option');
  });
});

/**
 * RFC 017 § 11 Loggiaband (ES-TD07) in der Zonen-Suche: auf einer tiefen, durchgesteckten Einheit (9 × 14 m) liefert der Loggia-Durchlauf eine Ableitung mit FREISITZ-Blatt an der Tagfassade (Tiefe 2,25 m wie die Muster),
 * die Ableitungen ohne Band tragen `loggiaWanted`; in deriveUnit steht das Band neben den Mustern ohne Loggia.
 */
describe('RFC 017 § 11 – Loggiaband in der Zonen-Suche', () => {
  // 9 × 14 m (126 m² gross): deep enough for the trigger; 10,15 × 15,3 m is no longer derivable for 3 Zi since the
  // hard room areas (NUTZER 05.11.2026: Spanne + 15 %) – the surplus of such a slot belongs to another mix
  const deep = () => ctxZ2('3Zi', 9000, 14000);

  it('Zonen-Suche: Band vor dem Wohnraum an der Tagfassade, 2,25 m tief, 5–12 m², Auslöser und LOGGIA_BAND im Trace', () => {
    const ctx = deep();
    const z = zoneDerive(ctx, CERT, P, BUDGETS.normal, undefined, resolveProjectOptions({}));
    expect(z.derivations.length).toBeGreaterThan(0);
    const band = z.derivations.find((d) => d.rooms.some((r) => r.type === 'FREISITZ'));
    expect(band, 'Ableitung mit Loggiaband').toBeDefined();
    const fs = band!.rooms.find((r) => r.type === 'FREISITZ')!;
    expect(fs.rects.length).toBe(1);
    const r = fs.rects[0]!;
    expect(r.y0, 'Band an der Tagfassade (S)').toBe(0);
    expect(r.y1 - r.y0).toBe(2250);
    expect(r.x1 - r.x0).toBeGreaterThanOrEqual(3000);
    const area = ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
    expect(area).toBeGreaterThanOrEqual(5);
    expect(area).toBeLessThanOrEqual(12);
    expect(band!.costTerms['freisitz']).toBeDefined();
    expect(band!.costTerms['loggiaWanted']).toBeUndefined();
    expect(band!.trace.some((t) => t.code === 'LOGGIA_TRIGGER')).toBe(true);
    expect(band!.trace.some((t) => t.code === 'LOGGIA_BAND')).toBe(true);
    // the living room keeps the column behind the band (door intent w–f realisable: shared wall ≥ door width)
    const living = band!.rooms.find((x) => x.type === 'WOHNEN' || x.type === 'WOHNKUECHE')!;
    expect(living.rects.some((q) => q.y0 === r.y1 && q.x0 <= r.x0 && q.x1 >= r.x1)).toBe(true);
    for (const d of z.derivations.filter((x) => !x.rooms.some((q) => q.type === 'FREISITZ'))) expect(d.costTerms['loggiaWanted']).toBe(0.25);
  });

  it('deriveUnit: Muster ohne Loggia + bestes Band aus der Zonen-Suche (LOGGIA_BAND_BESIDE), Muster tragen loggiaWanted', () => {
    const r = deriveUnit(deep(), LIBRARY, CERT, P, BUDGETS.normal);
    const band = r.derivations.find((d) => d.rooms.some((x) => x.type === 'FREISITZ') && d.trace[0]?.code === 'LOGGIA_BAND_BESIDE');
    expect(band, 'Band neben den Mustern').toBeDefined();
    // Nutzer 13.12.2026: tiefe Wohnungen bekommen zu jedem Grundriss ohne Loggia eine Fassung mit eingeschnittener Loggia (loggiaCut.ts)
    const cut = r.derivations.filter((d) => d.trace.some((t) => t.code === 'LOGGIA_CUT'));
    expect(cut.length, 'Loggia-Einschnitt').toBeGreaterThan(0);
    for (const d of cut) {
      expect(d.rooms.filter((x) => x.type === 'FREISITZ')).toHaveLength(1);
      expect(d.costTerms['loggiaWanted']).toBeUndefined();
    }
    const plain = r.derivations.filter((d) => !d.rooms.some((x) => x.type === 'FREISITZ'));
    expect(plain.length).toBeGreaterThan(0);
    for (const d of plain) {
      expect(d.costTerms['loggiaWanted']).toBe(0.25);
      expect(d.trace.some((t) => t.code === 'LOGGIA_TRIGGER')).toBe(true);
    }
  });

  it('Option „Freisitz: Balkon“: kein Band in der Zonen-Suche; Option „Loggia“: nur Ableitungen mit Band', () => {
    const ctx = deep();
    const zb = zoneDerive(ctx, CERT, P, BUDGETS.normal, undefined, resolveProjectOptions({ freisitz: 'balkon' }));
    for (const d of zb.derivations) expect(d.rooms.some((x) => x.type === 'FREISITZ')).toBe(false);
    const rl = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal, resolveProjectOptions({ freisitz: 'loggia' }));
    expect(rl.derivations.length).toBeGreaterThan(0);
    for (const d of rl.derivations) expect(d.rooms.some((x) => x.type === 'FREISITZ'), d.patternId).toBe(true);
  });
});

describe('Loggia-Einschnitt auf dem 125-mm-Raster (13.12.2026)', () => {
  it.each([14050, 14300])('Platz 9,05 × %i mm (Kanten neben dem Raster): jede eingeschnittene Loggia ohne Befund (Schnitte auf dem Raster)', (D) => {
    const ctx = ctxZ2('3Zi', 9050, D);
    const r = deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal);
    const cut = r.derivations.filter((d) => d.trace.some((t) => t.code === 'LOGGIA_CUT'));
    expect(cut.length, 'Loggia-Einschnitt').toBeGreaterThan(0);
    for (const d of cut) expect(derivationProblems(d, ctx)).toEqual([]);
  });
});
