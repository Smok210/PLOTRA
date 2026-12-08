import { describe, expect, it } from 'vitest';
import { fails, makeRuleInput, profileFor, run } from '../ruleInput.testkit';
import { umwL1 } from './environment';
import { SLEEPING } from './util';

/**
 * G1-Fixture (Nordfassade 'noisy'); `quietSouth` markiert die Südfassade ruhig, `db` setzt Pegel je Sektor,
 * `moderateNorth` ersetzt das Tag der Nordfassade durch die Lärmstufe „mäßig“ (Lärmangabe).
 */
function ri(opts: { quietSouth?: boolean; moderateNorth?: boolean; db?: Partial<Record<'N' | 'S', number>> } = {}) {
  const r = makeRuleInput('SN');
  r.plate.facades = r.plate.facades.map((f) => {
    const s = f.sector;
    let tags = opts.quietSouth && s === 'S' ? [...new Set([...f.tags, 'quiet' as const])] : f.tags;
    if (opts.moderateNorth && s === 'N') tags = tags.filter((t) => t !== 'noisy');
    const db = s === 'N' || s === 'S' ? opts.db?.[s] : undefined;
    return { ...f, tags, ...(db !== undefined ? { noiseDbA: db } : {}), ...(opts.moderateNorth && s === 'N' ? { noise: 'moderate' as const } : {}) };
  });
  return r;
}

/** Schlafräume der ersten Wohnung an die Nordfassade, alle übrigen Räume mit Fassade an die Südfassade. */
function sleepNorth(r: ReturnType<typeof ri>) {
  const southId = r.plate.facades.find((f) => f.sector === 'S')!.id;
  const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
  const u0 = r.floor.units[0]!;
  r.floor = {
    ...r.floor,
    units: r.floor.units.map((u) => u !== u0 ? u : {
      ...u,
      rooms: u.rooms.map((x) => (x.facadeIds.length ? { ...x, facadeIds: SLEEPING.has(x.type) ? [north] : [southId] } : x)),
    }),
  };
  return u0;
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

describe('UMW-L1/UMW-L3 mit Lärmstufe „mäßig“ (gleiche Schwelle wie die Tagseite nach UMW-L2)', () => {
  it('mäßige Nordfassade gegenüber ruhiger Südfassade: Lärmregeln werten', () => {
    expect(run('UMW-L1', ri({ quietSouth: true, moderateNorth: true })).length).toBeGreaterThan(0);
    expect(run('UMW-L3', ri({ quietSouth: true, moderateNorth: true })).length).toBeGreaterThan(0);
  });

  it('mäßige Nordfassade ohne ruhige Fassade: kein Lärmunterschied, keine Bewertung', () => {
    expect(run('UMW-L1', ri({ moderateNorth: true }))).toEqual([]);
    expect(run('UMW-L3', ri({ moderateNorth: true }))).toEqual([]);
  });

  it('Schlafraum nur an der mäßigen Fassade, Wohnraum an der ruhigen: Verstoß mit Stufe „mäßig laut“', () => {
    const r = ri({ quietSouth: true, moderateNorth: true });
    const u0 = sleepNorth(r);
    const fs = fails(run('UMW-L1', r)).filter((f) => u0.rooms.some((x) => x.id === f.elementIds[0]));
    expect(fs.length).toBe(u0.rooms.filter((x) => SLEEPING.has(x.type) && x.facadeIds.length).length);
    expect(fs[0]!.severity).toBe('warning');
    expect(fs[0]!.message_de).toMatch(/mäßig lauten Fassade/);
    expect(fs[0]!.measured).toBe('mäßig laut');
  });

  it('Balkon an der mäßigen Nordfassade, Wohnraum mit ruhiger Südfassade: Verstoß', () => {
    const r = ri({ quietSouth: true, moderateNorth: true });
    const ny = r.plate.facades.find((f) => f.sector === 'N')!.seg.a.y;
    const u0 = r.floor.units[0]!;
    r.floor = {
      ...r.floor,
      units: r.floor.units.map((u) => u !== u0 ? u : {
        ...u,
        freisitz: u.freisitz.map((fs) => ({ ...fs, rect: { x0: fs.rect.x0, y0: ny, x1: fs.rect.x1, y1: ny + 1600 }, axisRect: undefined, openSides: ['N'] })),
      }),
    };
    const bad = fails(run('UMW-L3', r));
    expect(bad.length).toBe(1);
    expect(bad[0]!.message_de).toMatch(/Balkon an der mäßig lauten Fassade/);
  });
});

describe('UMW-L1 Neben- und Nassräume an der ruhigen Fassade', () => {
  it('nur Bad/Abstell an der ruhigen Seite: Hinweis (info) statt Warnung, ohne Tausch-Aufforderung', () => {
    const r = ri({ quietSouth: true });
    const southId = r.plate.facades.find((f) => f.sector === 'S')!.id;
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    const u0 = r.floor.units[0]!;
    // Schlaf-, Wohn- und Kochräume an die laute Nordfassade, Bad und Abstell an die ruhige Südfassade
    const nebenraum = new Set(['BAD', 'ABSTELL']);
    r.floor = {
      ...r.floor,
      units: r.floor.units.map((u) => u !== u0 ? u : {
        ...u,
        rooms: u.rooms.map((x) => (nebenraum.has(x.type) ? { ...x, facadeIds: [southId] } : x.facadeIds.length ? { ...x, facadeIds: [north] } : x)),
      }),
    };
    const own = run('UMW-L1', r).filter((f) => u0.rooms.some((x) => x.id === f.elementIds[0]));
    const sleeping = u0.rooms.filter((x) => SLEEPING.has(x.type) && x.facadeIds.length);
    expect(own.length).toBe(sleeping.length);
    for (const f of own) {
      expect(f.status).toBe('fail');
      expect(f.severity).toBe('info');
      expect(f.message_de).toMatch(/nur Neben- oder Nassräume/);
      expect(f.message_de).not.toMatch(/tauschen/);
    }
  });

  it('Pass-Befunde tragen keine Schweregrad-Kappung', () => {
    const outcomes = umwL1(ri({ quietSouth: true }), profileFor(ri({ quietSouth: true })));
    expect(outcomes.filter((o) => o.status === 'pass').every((o) => o.severityCap === undefined)).toBe(true);
  });
});

describe('UMW-L3 Freisitz nicht an der lauten Fassade', () => {
  it('ohne Lärmunterschied keine Bewertung', () => {
    expect(run('UMW-L3', ri())).toEqual([]);
  });

  it('Balkon an der ruhigen Südfassade: kein Verstoß', () => {
    const fs = run('UMW-L3', ri({ quietSouth: true }));
    expect(fs.length).toBe(2);
    expect(fs.every((f) => f.status === 'pass' && /ruhigen Fassade/.test(f.message_de))).toBe(true);
  });

  it('Balkon an der lauten Nordfassade, Wohnraum mit ruhiger Südfassade: Verstoß (Warnung)', () => {
    const r = ri({ quietSouth: true });
    const ny = r.plate.facades.find((f) => f.sector === 'N')!.seg.a.y;
    const u0 = r.floor.units[0]!;
    // Balkon des Wohnraums an die Nordfassade verlegen (Wohnraum behält seine Südfassade)
    r.floor = {
      ...r.floor,
      units: r.floor.units.map((u) => u !== u0 ? u : {
        ...u,
        freisitz: u.freisitz.map((fs) => ({ ...fs, rect: { x0: fs.rect.x0, y0: ny, x1: fs.rect.x1, y1: ny + 1600 }, axisRect: undefined, openSides: ['N'] })),
      }),
    };
    const fs = run('UMW-L3', r);
    const bad = fails(fs);
    expect(bad.length).toBe(1);
    expect(bad[0]!.elementIds[0]).toBe(u0.freisitz[0]!.id);
    expect(bad[0]!.severity).toBe('warning');
    expect(bad[0]!.message_de).toMatch(/Balkon an der lauten Fassade/);
    // die zweite Wohnung behält ihren Balkon an der ruhigen Seite
    expect(fs.filter((f) => f.status === 'pass').length).toBe(1);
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
