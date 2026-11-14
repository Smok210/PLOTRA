import { describe, expect, it } from 'vitest';
import { fails, makeRuleInput, run } from '../ruleInput.testkit';
import { SLEEPING } from './util';

/** G1-Fixture (Nordfassade 'noisy'); `quietSouth` markiert die Südfassade ruhig, `db` setzt Pegel je Sektor. */
function ri(opts: { quietSouth?: boolean; db?: Partial<Record<'N' | 'S', number>> } = {}) {
  const r = makeRuleInput('SN');
  r.plate.facades = r.plate.facades.map((f) => {
    const s = f.sector;
    const tags = opts.quietSouth && s === 'S' ? [...new Set([...f.tags, 'quiet' as const])] : f.tags;
    const db = s === 'N' || s === 'S' ? opts.db?.[s] : undefined;
    return { ...f, tags, ...(db !== undefined ? { noiseDbA: db } : {}) };
  });
  return r;
}

describe('UMW-L1 Schlafräume zur ruhigen Seite', () => {
  it('ohne ruhige Fassade keine Bewertung (kein Lärmunterschied)', () => {
    expect(run('UMW-L1', ri())).toEqual([]);
  });

  it('mit ruhiger Südfassade: je Schlafraum ein Befund; Verstoß nur, wo an der ruhigen Fassade ein anderer Raum liegt', () => {
    const r = ri({ quietSouth: true });
    const fs = run('UMW-L1', r);
    const usable = new Set(r.plate.facades.filter((f) => !f.tags.includes('noWindows') && !f.tags.includes('gallery')).map((f) => f.id));
    const sleeping = r.floor.units.flatMap((u) => u.rooms.filter((x) => SLEEPING.has(x.type) && x.facadeIds.some((id) => usable.has(id))));
    expect(sleeping.length).toBeGreaterThan(0);
    expect(fs.length).toBe(sleeping.length);
    const quietIds = new Set(r.plate.facades.filter((f) => f.tags.includes('quiet')).map((f) => f.id));
    for (const f of fails(fs)) {
      const room = sleeping.find((x) => x.id === f.elementIds[0])!;
      expect(room.facadeIds.some((id) => quietIds.has(id))).toBe(false);
      expect(f.elementIds.length).toBeGreaterThan(1);
      expect(f.severity).toBe('warning');
    }
  });

  it('Schlafraum nur zur lauten Seite, Wohnraum an der ruhigen: Verstoß', () => {
    const r = ri({ quietSouth: true });
    const south = new Set(r.plate.facades.filter((f) => f.sector === 'S').map((f) => f.id));
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    // erste Wohnung: alle Schlafräume an die Nordfassade, alle übrigen Räume mit Fassade an die Südfassade
    const u0 = r.floor.units[0]!;
    const southId = [...south][0]!;
    r.floor = {
      ...r.floor,
      units: r.floor.units.map((u) => u !== u0 ? u : {
        ...u,
        rooms: u.rooms.map((x) => (x.facadeIds.length ? { ...x, facadeIds: SLEEPING.has(x.type) ? [north] : [southId] } : x)),
      }),
    };
    const fs = fails(run('UMW-L1', r)).filter((f) => u0.rooms.some((x) => x.id === f.elementIds[0]));
    expect(fs.length).toBe(u0.rooms.filter((x) => SLEEPING.has(x.type) && x.facadeIds.length).length);
    expect(fs[0]!.message_de).toMatch(/ruhigen Seite tauschen/);
  });
});

describe('UMW-L5 Schallschutz nach Lärmpegelbereich', () => {
  it('je Fassade mit Pegel: R′w,ges = La − 30 dB (mind. 30), über 80 dB örtlich festzulegen', () => {
    const fs = run('UMW-L5', ri({ db: { N: 73, S: 50 } }));
    expect(fs.map((f) => f.required).sort()).toEqual([30, 43]);
    expect(fs.every((f) => f.severity === 'info' && f.status === 'pass')).toBe(true);
    const loud = run('UMW-L5', ri({ db: { N: 84 } }));
    expect(loud.some((f) => f.status === 'fail' && /örtlichen Gegebenheiten/.test(f.message_de))).toBe(true);
  });

  it('ohne Pegelangabe kein Befund', () => {
    expect(run('UMW-L5', ri())).toEqual([]);
  });
});

describe('UMW-B3 keine reine Nordwohnung ab 3 Zimmern', () => {
  it('G1-Zweispänner: durchgesteckt, kein Verstoß', () => {
    expect(fails(run('UMW-B3', ri()))).toEqual([]);
  });

  it('alle Fenster nach Norden gedreht: Verstoß je Wohnung ab 3 Zi', () => {
    const r = ri();
    r.floor = { ...r.floor, units: r.floor.units.map((u) => ({ ...u, windows: u.windows.map((w) => ({ ...w, azimuth: 0 })) })) };
    const n = r.floor.units.filter((u) => Number.parseInt(u.unitType, 10) >= 3 && u.windows.some((w) => !w.onGallery)).length;
    expect(n).toBeGreaterThan(0);
    expect(fails(run('UMW-B3', r)).length).toBe(n);
  });
});
