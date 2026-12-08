import { describe, expect, it } from 'vitest';
import { makeRuleInput, run, unit0 } from '../ruleInput.testkit';
import { swingSector } from '@/geom';
import { netStripArea } from '@/core';
import { ABSTELL_USABLE_MIN_M2, BAD_FASSADE_MIN_MM, DIELE_M2_PER_DOOR, DIELE_MAX_M2, STREIFEN_MIN_MM, doorFurnitureClashes, thinPartArea } from './grundriss';

describe('Grundrissfehler aus den Nutzer-Screenshots 16.11.2026 (Bericht, Warnung)', () => {
  it('EV-ABSTELL-NUTZBAR: Abstellraum unter 1,5 m² ist eine Warnung, ab 1,5 m² bestanden', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const ab = u.rooms.find((r) => r.type === 'ABSTELL');
    expect(ab, 'Fixture ohne Abstellraum').toBeDefined();
    ab!.areaNet = 1.2;
    const f = run('EV-ABSTELL-NUTZBAR', ri).find((x) => x.elementIds.includes(ab!.id));
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', category: 'design', measured: 1.2, required: ABSTELL_USABLE_MIN_M2 });
    ab!.areaNet = 1.5;
    expect(run('EV-ABSTELL-NUTZBAR', ri).find((x) => x.elementIds.includes(ab!.id))?.status).toBe('pass');
  });

  it('EV-TUER-MOEBEL: ein Bett im Aufschlag der Schlafzimmertür ist ein Befund; außerhalb nicht', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const walls = new Map([...ri.floor.walls, ...u.walls].map((w) => [w.id, w]));
    // eine Tür mit Flügel und einem Zielraum mit Rechtecken
    const d = u.doors.find((x) => x.swing !== 'sliding' && swingSector(x, walls.get(x.wallId), u.rooms.find((r) => r.id === x.swingInto)?.axisRects));
    expect(d, 'Fixture ohne Drehflügeltür').toBeDefined();
    const s = swingSector(d!, walls.get(d!.wallId), u.rooms.find((r) => r.id === d!.swingInto)!.axisRects)!;
    u.probes = u.probes.filter((p) => p.roomId !== d!.swingInto);
    // Bett mitten im Aufschlag (halber Radius auf der Winkelhalbierenden)
    const c = { x: s.hinge.x + (s.r / 2) * (s.n.x + s.o.x) * Math.SQRT1_2, y: s.hinge.y + (s.r / 2) * (s.n.y + s.o.y) * Math.SQRT1_2 };
    u.probes.push({ roomId: d!.swingInto, kind: 'bed', placements: [{ x0: c.x - 200, y0: c.y - 200, x1: c.x + 200, y1: c.y + 200 }], pass: true, count: 1 });
    expect(doorFurnitureClashes(u, ri.floor.walls).map((x) => x[0])).toContain(d!.id);
    expect(run('EV-TUER-MOEBEL', ri).find((x) => x.elementIds[0] === u.id)).toMatchObject({ status: 'fail', severity: 'warning' });
    // Bett weit hinter dem Aufschlag
    u.probes[u.probes.length - 1]!.placements = [{ x0: c.x + 3 * s.r * (s.n.x + s.o.x), y0: c.y + 3 * s.r * (s.n.y + s.o.y), x1: c.x + 3 * s.r * (s.n.x + s.o.x) + 400, y1: c.y + 3 * s.r * (s.n.y + s.o.y) + 400 }];
    expect(doorFurnitureClashes(u, ri.floor.walls).map((x) => x[0])).not.toContain(d!.id);
  });

  it('EV-DIELE-TUEREN: ab fünf Türen (auch Schiebetür) und unter 1,2 m² je Tür ist die Diele eine Warnung', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const di = u.rooms.find((r) => r.type === 'DIELE')!;
    const own = u.doors.filter((d) => d.between.includes(di.id));
    expect(own.length).toBeGreaterThan(0);
    // auf fünf Türen auffüllen (Kopien der ersten Tür genügen der Zählung), eine davon als Schiebetür – sie zählt mit
    // (Prüfung 16.11.2026: Leipziger 1 B0U3, Diele 4,7 m² mit fünf Türen, davon eine Schiebetür, blieb ohne Befund)
    for (let i = own.length; i < 5; i++) u.doors.push({ ...own[0]!, id: `${own[0]!.id}:x${i}`, ...(i === 4 ? { swing: 'sliding' as const } : {}) });
    const n = u.doors.filter((d) => d.between.includes(di.id)).length;
    di.areaNet = n * DIELE_M2_PER_DOOR - 0.5;
    expect(run('EV-DIELE-TUEREN', ri).find((x) => x.elementIds.includes(di.id))).toMatchObject({ status: 'fail', severity: 'warning' });
    di.areaNet = n * DIELE_M2_PER_DOOR + 0.5;
    expect(run('EV-DIELE-TUEREN', ri).find((x) => x.elementIds.includes(di.id))?.status).toBe('pass');
  });

  it('thinPartArea: ein Schlauch an der Schmalseite zählt ganz, eine Nische an der Langseite nicht', () => {
    // Bild 2: Wohnküche 4,00 × 6,50 m mit einem 0,50 m breiten, 5,50 m langen Streifen, der nur mit 0,50 m am Raum hängt
    const main = { x0: 0, y0: 0, x1: 4000, y1: 6500 };
    expect(thinPartArea([main, { x0: 4000, y0: 6000, x1: 9500, y1: 6500 }]) / 1e6).toBeCloseTo(5.5 * 0.5, 2);
    // dieselbe Fläche anders zerlegt (Streifen über die ganze Breite, Rest darunter) – gleiches Ergebnis
    expect(thinPartArea([{ x0: 0, y0: 6000, x1: 9500, y1: 6500 }, { x0: 0, y0: 0, x1: 4000, y1: 6000 }]) / 1e6).toBeCloseTo(5.5 * 0.5, 2);
    // Nische 3,00 × 1,00 m, die sich mit 3,00 m zum Raum öffnet: kein Schlauch
    expect(thinPartArea([main, { x0: 500, y0: 6500, x1: 3500, y1: 7500 }])).toBe(0);
    // Bein ab der Mindestbreite: kein Schlauch
    expect(thinPartArea([main, { x0: 4000, y0: 5250, x1: 9500, y1: 5250 + STREIFEN_MIN_MM }])).toBe(0);
    // ein einzelnes Rechteck ist nie ein Schlauch (dafür gilt B2-MINWIDTH)
    expect(thinPartArea([{ x0: 0, y0: 0, x1: 900, y1: 5000 }])).toBe(0);
  });

  it('EV-AUFENTHALT-STREIFEN: Wohnküche mit Schlauch ist ein Befund, ohne Schlauch bestanden', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const wk = u.rooms.find((r) => r.type === 'WOHNKUECHE' || r.type === 'WOHNEN');
    expect(wk, 'Fixture ohne Wohnraum').toBeDefined();
    wk!.axisRects = [{ x0: 0, y0: 0, x1: 4000, y1: 6500 }, { x0: 4000, y0: 6000, x1: 9500, y1: 6500 }];
    const f = run('EV-AUFENTHALT-STREIFEN', ri).find((x) => x.elementIds.includes(wk!.id));
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', category: 'design' });
    expect(f!.measured).toBeGreaterThan(2);
    wk!.axisRects = [{ x0: 0, y0: 0, x1: 4000, y1: 6500 }, { x0: 500, y0: 6500, x1: 3500, y1: 7500 }];
    expect(run('EV-AUFENTHALT-STREIFEN', ri).find((x) => x.elementIds.includes(wk!.id))?.status).toBe('pass');
  });

  it('EV-DIELE-MAX: Diele und Flur zusammen über 12 m² ist eine Warnung', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const di = u.rooms.find((r) => r.type === 'DIELE')!;
    const rest = u.rooms.filter((r) => r.type === 'FLUR').reduce((a, r) => a + r.areaNet, 0);
    di.areaNet = DIELE_MAX_M2 + 0.5 - rest;
    expect(run('EV-DIELE-MAX', ri).find((x) => x.elementIds[0] === u.id)).toMatchObject({ status: 'fail', severity: 'warning', required: DIELE_MAX_M2 });
    di.areaNet = DIELE_MAX_M2 - 0.5 - rest;
    expect(run('EV-DIELE-MAX', ri).find((x) => x.elementIds[0] === u.id)?.status).toBe('pass');
  });

  it('EV-BAD-FASSADE: Bad mit Fassade zwischen zwei Aufenthaltsräumen an der Fassade ist ein Hinweis, innen nicht', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const bad = u.rooms.find((r) => r.type === 'BAD')!;
    const hab = u.rooms.filter((r) => /WOHN|SCHLAF|ZIMMER/.test(r.type));
    expect(hab.length, 'Fixture mit zwei Aufenthaltsräumen').toBeGreaterThanOrEqual(2);
    // Bad 2,0 m an der Fassade (y = 0), links und rechts je ein Aufenthaltsraum an derselben Fassade
    bad.axisRects = [{ x0: 4000, y0: 0, x1: 6000, y1: 2500 }];
    bad.facadeLength = 2000;
    hab[0]!.axisRects = [{ x0: 0, y0: 0, x1: 4000, y1: 4500 }];
    hab[0]!.facadeLength = 4000;
    hab[1]!.axisRects = [{ x0: 6000, y0: 0, x1: 10000, y1: 4500 }];
    hab[1]!.facadeLength = 4000;
    for (const r of u.rooms) if (r !== bad && !hab.slice(0, 2).includes(r)) r.axisRects = r.axisRects.map((q) => ({ x0: q.x0 + 50000, y0: q.y0, x1: q.x1 + 50000, y1: q.y1 }));
    expect(run('EV-BAD-FASSADE', ri).find((x) => x.elementIds.includes(bad.id))).toMatchObject({ status: 'fail', severity: 'warning' });
    // innenliegendes Bad (Fassade unter 1,5 m): keine Prüfung
    bad.facadeLength = BAD_FASSADE_MIN_MM - 1;
    expect(run('EV-BAD-FASSADE', ri).find((x) => x.elementIds.includes(bad.id))).toBeUndefined();
    // Bad an der Fassade nur neben einem Aufenthaltsraum (Ende der Fassade): bestanden
    bad.facadeLength = 2000;
    hab[1]!.axisRects = [{ x0: 20000, y0: 0, x1: 24000, y1: 4500 }];
    expect(run('EV-BAD-FASSADE', ri).find((x) => x.elementIds.includes(bad.id))?.status).toBe('pass');
  });
});

describe('netStripArea (Netto-Streifen, Nutzer 17.11.2026)', () => {
  const in50 = () => 50;
  const L = (w: number) => [{ x0: 0, y0: 0, x1: 4000, y1: 2000 }, { x0: 0, y0: 2000, x1: w, y1: 4000 }];
  it('Dielenarm 1,25 m Achsmaß ist zwischen Innenwänden 1,15 m licht – ein Streifen; 1,375 m Achse nicht', () => {
    expect(netStripArea(L(1250), in50).thin / 1e6).toBeCloseTo(1.15 * 2.0, 1);
    expect(netStripArea(L(1375), in50).thin).toBe(0);
  });
  it('misst wie die Prüfregel STREIFEN am Plan (Mickten B1 k3, Bad mit 0,5-m-Fortsatz an der Trennwand: 0,63 m²)', () => {
    const bad = [{ x0: 10500, y0: 6100, x1: 11000, y1: 8100 }, { x0: 9125, y0: 8100, x1: 11000, y1: 10475 }];
    const r = netStripArea(bad, (_s, c) => (c === 11000 || c === 6100 ? 125 : 50));
    expect(r.thin / 1e6).toBeCloseTo(0.63, 2);
    expect(r.core).toBeGreaterThan(0);
  });
  it('ein Rechteck: ganz schmal oder gar nicht; eine Nische an der Langseite zählt nicht', () => {
    expect(netStripArea([{ x0: 0, y0: 0, x1: 1300, y1: 5000 }], in50)).toMatchObject({ core: 0 });
    expect(netStripArea([{ x0: 0, y0: 0, x1: 1400, y1: 5000 }], in50).thin).toBe(0);
    expect(netStripArea([{ x0: 0, y0: 0, x1: 4000, y1: 3000 }, { x0: 500, y0: 3000, x1: 3500, y1: 3500 }], in50).thin).toBe(0);
  });
});
