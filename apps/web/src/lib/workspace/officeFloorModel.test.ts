// Bürogeschoss als Grundriss (Dok. 121 N3): Varianten je Abschnitt aus dem Zonenplan – Modell lesbar, Zeichnung mit Möbeln, Editor
// verschiebt Innenwände wie bei Wohnungen
import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { officePlansOf, officeWorkplaces, planCheckSummary, planVariantRanking } from "./officeFloorModel";
import { parseFpModel } from './floorPlanDto';
import { drawFromModel } from './planModelDraw';
import { applyPlanOps } from './planEdit';
import { OFFICE_BLOCK, isOfficeBlock, officeSourceBlock } from './groundBlock';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const regen = (poly: { x: number; y: number }[], use = 'office') => {
  const b = {
    id: 'o', type: 'building', footprint: { type: 'polygon', polygon: poly },
    detailing: { type: 'basic', floors: Array.from({ length: 3 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: use })), niaToGfaRatio: 0.75 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true }
  };
  const r = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: { type: string }[] };
  return r.plotraObjects.find((o) => o.type === 'building') as never;
};

describe('Bürogeschoss als Grundriss (N3)', () => {
  for (const [name, poly] of [['Zeile 13 m', P([[0, 0], [60, 0], [60, 13], [0, 13]])], ['Winkel 16 m', P([[0, 0], [50, 0], [50, 45], [34, 45], [34, 16], [0, 16]])], ['Open Space 20 m', P([[0, 0], [60, 0], [60, 20], [0, 20]])]] as const)
    it(name, () => {
      const b = regen(poly as never);
      const vs = officePlansOf(b, 1);
      expect(vs?.length).toBeGreaterThan(0);
      let wp = 0;
      for (const { blockIndex, variant } of vs!) {
        expect(blockIndex).toBeGreaterThanOrEqual(OFFICE_BLOCK);
        const m = parseFpModel(variant);
        expect(m, 'Modell lesbar').not.toBeNull();
        const md = m![0]!;
        expect(md.rooms.length).toBeGreaterThan(2);
        expect(md.windows.length).toBeGreaterThan(0);
        expect(md.doors.length).toBeGreaterThan(0);
        for (const f of md.furniture) expect(md.walls.some((w) => w.id === f.refWallId)).toBe(true);
        // jede Tür verbindet zwei Räume; jedes Büro mit Arbeitsplätzen hat eine Tür
        for (const d of md.doors) expect(d.rooms.every((r) => !!r), `Tür ${d.id}`).toBe(true);
        for (const r of md.rooms.filter((x) => x.type === 'BUERO' && md.furniture.some((f) => f.roomId === x.id && f.type === 'schreibtisch'))) expect(md.doors.some((d) => d.rooms.includes(r.id)), `Raum ${r.id}`).toBe(true);
        const dr = drawFromModel(variant);
        expect(dr, 'Zeichnung').not.toBeNull();
        expect(dr!.symbols.filter((s) => s.type === 'schreibtisch').length, 'Tische als Symbole').toBe(md.furniture.filter((f) => f.type === 'schreibtisch').length);
        wp += variant.units.reduce((s, u) => s + u.persons, 0);
        // Editor: eine Innenwand (Zellwand) verschieben
        const inner = md.walls.find((w) => w.kind === 'innen' && md.rooms.filter((r) => r.wallIds.includes(w.id)).every((r) => r.type === 'BUERO'));
        if (inner) {
          const res = applyPlanOps(variant, [{ op: 'wall.move', id: inner.id, delta: 0.2 }]);
          expect(res.skipped, 'Wand verschiebbar').toBe(0);
        }
      }
      expect(wp).toBeGreaterThan(10);
    });
});

describe('Raumprogramm im Bürogeschoss (N6)', () => {
  it('Programmräume tragen Name und Raumart, Türen verbinden zwei Räume, Modell lesbar', async () => {
    const { planProgram } = await import('@plotra/engine/programPlan');
    const b = regen(P([[0, 0], [60, 0], [60, 13], [0, 13]])) as { id: string; detailing: { meshDatas: never } };
    const rooms = [
      { id: 'b1', bereich: 'Team', name: 'Teambüro', anzahl: 2, flaecheM2: 40, raumart: 'BUERO', tageslicht: true },
      { id: 'b2', bereich: 'Team', name: 'Besprechung', anzahl: 1, flaecheM2: 25, raumart: 'BESPRECHUNG', tageslicht: true },
      { id: 'b3', bereich: 'Team', name: 'Archiv', anzahl: 1, flaecheM2: 12, raumart: 'LAGER', tageslicht: false }
    ];
    const p = { nutzung: 'office', quelle: 't', rooms, edges: [] } as never;
    const res = planProgram(p, [{ id: b.id, meshDatas: b.detailing.meshDatas }], { b1: 1, b2: 1, b3: 1 });
    expect(res.unplaced).toEqual([]);
    const vs = officePlansOf(b as never, 1, res);
    expect(vs?.length).toBeGreaterThan(0);
    const labels = vs!.flatMap(({ variant }) => variant.units.flatMap((u) => u.rooms.map((r) => r.label)));
    expect(labels.filter((l) => l === 'Teambüro').length).toBeGreaterThanOrEqual(2);
    expect(labels).toContain('Besprechung');
    expect(labels).toContain('Archiv');
    for (const { variant } of vs!) {
      const md = parseFpModel(variant)![0]!;
      for (const d of md.doors) expect(d.rooms.every((r) => !!r)).toBe(true);
    }
    // ohne Programm bleibt der Zonenplan-Grundriss
    expect(officePlansOf(b as never, 1)?.[0]?.variant.units.flatMap((u) => u.rooms.map((r) => r.label))).not.toContain('Teambüro');
  });
});

// Standardeinrichtung im Bürogeschoss (Nutzer 15.12.2026: Möbel je Zonenart): Besprechung, Teeküche, Kopie, Büro werden geräumt und
// neu eingerichtet – Pflichtmöbel vorhanden, keine Überdeckung
import { furnishRoom } from './planFurnish';
import { dtoRoomOf, furnitureRect, rectsOverlap, type PlanOp } from './planEdit';
import { catalogFor } from './planFurniture';
describe('Büromöbel im Editor', () => {
  it('Katalog im Bürogeschoss ohne Betten, mit Bürotischen; Wohngeschoss ohne Büromöbel', () => {
    const office = catalogFor(false, true).map((x) => x.key), home = catalogFor(false).map((x) => x.key);
    expect(office).toContain('konferenz-8');
    expect(office).toContain('kopierer');
    expect(office.some((k) => k.startsWith('bett'))).toBe(false);
    expect(home.some((k) => k.startsWith('konferenz') || k === 'kopierer')).toBe(false);
  });
  it('Standardeinrichtung Besprechung, Teeküche, Kopie, Büro', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 16.2], [0, 16.2]]) as never);
    const vs = officePlansOf(b, 1)!;
    const types = new Set<string>();
    for (const { variant } of vs) {
      const r0 = applyPlanOps(variant, []);
      const part0 = r0.parts![0]!;
      for (const room of part0.rooms.filter((r) => ['BESPRECHUNG', 'TEEKUECHE', 'COPY', 'BUERO'].includes(r.type)).slice(0, 6)) {
        const clear: PlanOp[] = part0.furniture.filter((f) => f.roomId === room.id && (f.group === undefined || f.group === f.id)).map((f) => ({ op: 'furniture.remove', id: f.id }));
        const r1 = applyPlanOps(variant, clear);
        const part = r1.parts![0]!;
        const poly = dtoRoomOf(r1.variant, part, room.id)!.room.polygon;
        const res = furnishRoom(part, poly, room.type, (k) => `neu${k}`);
        expect(res, `${room.type}`).not.toBeNull();
        expect(res!.missing, `${room.type} ${room.areaM2} m²`).toBe(0);
        const p2 = applyPlanOps(variant, [...clear, ...res!.ops]).parts![0]!;
        const rects = p2.furniture.filter((f) => f.id.startsWith('neu')).map((f) => furnitureRect(p2, f)!);
        for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(rectsOverlap(rects[i]!, rects[j]!, 0.01)).toBe(false);
        types.add(room.type);
      }
    }
    expect([...types].sort()).toEqual(['BESPRECHUNG', 'BUERO', 'COPY', 'TEEKUECHE']);
  }, 30_000);
});

// Hotel und Wohnheim (Dok. 121, 15.12.2026): Zimmergrundrisse im selben Editor-Format
describe('Beherbergungsgeschoss als Grundriss', () => {
  for (const [use, roomType, bed] of [['hotel', 'GASTZIMMER', 'bett-doppel'], ['student', 'ZIMMER', 'bett-einzel']] as const)
    it(use, () => {
      const b = regen(P([[0, 0], [60, 0], [60, 16.5], [0, 16.5]]), use);
      const vs = officePlansOf(b, 1);
      expect(vs?.length).toBeGreaterThan(0);
      for (const { variant } of vs!) {
        const md = parseFpModel(variant)![0]!;
        const rooms = md.rooms.filter((r) => r.type === roomType);
        expect(rooms.length).toBeGreaterThan(4);
        // jedes Zimmer: eigene Einheit, Bad derselben Einheit, Bett im Zimmer
        for (const r of rooms) {
          expect(md.rooms.some((x) => x.type === 'BAD' && x.unitId === r.unitId)).toBe(true);
          expect(md.furniture.some((f) => f.roomId === r.id && f.type === bed)).toBe(true);
        }
        // Rauchschutztür an der Abschnittsfuge: die Gegenseite ist der Flur des Nachbarabschnitts (eigenes Modell) – höchstens zwei je Abschnitt
        for (const d of md.doors) expect(d.rooms.some((r) => !!r), `Tür ${d.id}`).toBe(true);
        expect(md.doors.filter((d) => !d.rooms.every((r) => !!r)).length).toBeLessThanOrEqual(2);
        expect(md.walls.some((w) => w.kind === 'trenn')).toBe(true);
      }
    });
});

describe('Hotel-Erdgeschoss als Grundriss', () => {
  it('Lobby, Frühstück, WC im Editor-Format', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 16.5], [0, 16.5]]), 'hotel');
    const vs = officePlansOf(b, 0);
    expect(vs?.length).toBeGreaterThan(0);
    const all = JSON.stringify(vs);
    for (const l of ['Lobby / Rezeption', 'Frühstück', 'Frühstücksküche', 'WC D', 'WC H']) expect(all, l).toContain(`"label":"${l}"`);
    for (const { variant } of vs!) expect(parseFpModel(variant), 'Modell lesbar').not.toBeNull();
  });
});

// Staffelgeschoss (15.12.2026): der Grundriss folgt dem zurückgesetzten Umriss, nicht dem Regelgeschoss
describe('Büro-Staffelgeschoss als Grundriss', () => {
  it('oberstes Geschoss 2,5 m zurückgesetzt', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]])) as { properties: Record<string, unknown> };
    const area = (vs: ReturnType<typeof officePlansOf>) => vs!.reduce((s, { variant }) => s + parseFpModel(variant)![0]!.rooms.reduce((a, r) => a + r.areaM2, 0), 0);
    const reg = area(officePlansOf(b as never, 2));
    b.properties.stack = [{ type: 'staffel', floors: 1, depth: 2.5 }];
    const top = area(officePlansOf(b as never, 2));
    expect(top).toBeLessThan(reg - 60);
    expect(top).toBeGreaterThan(reg * 0.5);
  });
});

// Prüfung über alle Geschosse (16.12.2026): Arbeitsplätze und Befunde je Haus, wie die Befunde der Wohngrundrisse
describe('Prüfung der Bürogrundrisse je Haus', () => {
  it('Arbeitsplätze über alle Geschosse, Befunde gezählt', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]));
    const c = planCheckSummary(b as never)!;
    expect(c).toBeTruthy();
    expect(c.floors).toBeGreaterThanOrEqual(3);
    const one = officeWorkplaces(officePlansOf(b as never, 2)!);
    expect(c.workplaces).toBeGreaterThanOrEqual(one * 2);
    expect(Object.values(c.findings).every((n) => (n ?? 0) >= 1)).toBe(true);
  });
});

// Bearbeitung je Geschoss (16.12.2026): gleiche Obergeschosse teilen eine Abschnittsnummer, das Erdgeschoss (Foyer) hat eine eigene –
// sonst landeten Änderungen am Regelgeschoss auf einem anderen Grundriss
describe('Abschnittsnummern der Büro-Bearbeitung', () => {
  it('OG gleich, EG eigen, Abschnitt rückrechenbar', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]) as never);
    const og1 = officePlansOf(b, 1)!.map((x) => x.blockIndex);
    const og2 = officePlansOf(b, 2)!.map((x) => x.blockIndex);
    const eg = officePlansOf(b, 0)!.map((x) => x.blockIndex);
    expect(og2).toEqual(og1);
    for (const x of eg) expect(og1).not.toContain(x);
    for (const x of [...eg, ...og1]) expect(isOfficeBlock(x)).toBe(true);
    expect(eg.map(officeSourceBlock)).toEqual(og1.map(officeSourceBlock));
  });
});

// Barrierefreiheit nach der Bearbeitung (16.12.2026, planAccess.ts): berechneter Plan ohne Befund, nach Umwidmen der BF-Bäder Befund
describe('Barrierefreiheit nach der Bearbeitung', () => {
  it('Hotel: BF-Zimmer entfernt → Befund BF-ZIMMER', async () => {
    const { checkPlanEdit, applyPlanOps: apply } = await import('./planEdit');
    const { minWidth } = await import('@plotra/planedit/planAccess');
    const b = regen(P([[0, 0], [90, 0], [90, 16.5], [0, 16.5]]), 'hotel');
    let tested = 0;
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      const guests = md.rooms.filter((r) => r.type === 'GASTZIMMER');
      const polys = variant.units.flatMap((u) => u.rooms).filter((r) => r.type === 'BAD');
      const bfBaths = md.rooms.filter((r) => r.type === 'BAD' && polys.some((p) => p.areaM2 > 0 && Math.abs(p.areaM2 - r.areaM2) < 0.05 && minWidth(p.polygon) >= 2.18));
      if (guests.length - bfBaths.length < 8 || !bfBaths.length) continue;
      tested++;
      // nur umbenennen (Raumänderung, Quote bleibt): kein Befund
      const keep = apply(variant, [{ op: 'room.set', id: guests[0]!.id, label: 'Zimmer 1' }]);
      expect(checkPlanEdit(keep, [{ op: 'room.set', id: guests[0]!.id, label: 'Zimmer 1' }]).filter((i) => i.code === 'BF-ZIMMER')).toEqual([]);
      // die barrierefreien Bäder werden Nebenräume: kein BF-Zimmer mehr im Abschnitt
      const ops = bfBaths.map((r) => ({ op: 'room.set' as const, id: r.id, type: 'NEBENRAUM' }));
      const res = apply(variant, ops);
      const iss = checkPlanEdit(res, ops).filter((i) => i.code === 'BF-ZIMMER');
      expect(iss.length).toBe(1);
      expect(iss[0]!.severity).toBeUndefined();
    }
    expect(tested).toBeGreaterThan(0);
  });
  it('Büro: barrierefreies WC umgewidmet → Befund BF-WC', async () => {
    const { checkPlanEdit, applyPlanOps: apply } = await import('./planEdit');
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]));
    let tested = 0;
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      const wcs = md.rooms.filter((r) => r.type === 'WC');
      if (!wcs.length) continue;
      tested++;
      const ren = [{ op: 'room.set' as const, id: wcs[0]!.id, label: 'WC' }];
      expect(checkPlanEdit(apply(variant, ren), ren).filter((i) => i.code === 'BF-WC'), 'berechneter Kern hat ein BF-WC').toEqual([]);
      const big = wcs.filter((r) => r.areaM2 >= 4.4);
      const ops = big.map((r) => ({ op: 'room.set' as const, id: r.id, type: 'NEBENRAUM' }));
      if (ops.length === wcs.length) continue;
      expect(checkPlanEdit(apply(variant, ops), ops).filter((i) => i.code === 'BF-WC').length).toBe(1);
    }
    expect(tested).toBeGreaterThan(0);
  });
});

describe('Editor-Automatik im Bürogeschoss (Parität Wohnen)', () => {
  it('Automatik lässt Schreibtische, Sitzgruppen, Empfang und Pantry stehen', async () => {
    const { autoFinish } = await import('@plotra/planedit/planComplete');
    const b = regen(P([[0, 0], [60, 0], [60, 20], [0, 20]]));
    const kept = new Map<string, number>();
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      for (const r of md.rooms) {
        const furn = md.furniture.filter((f) => f.roomId === r.id && ['schreibtisch', 'sitzgruppe', 'bartresen', 'kuechenzeile', 'esstisch'].includes(f.type));
        if (!furn.length || furn.every((f) => kept.has(`${f.type}@${r.type}`))) continue;
        // Raum zählt als bearbeitet: vorher Nebenraum, jetzt wieder seine Art
        const prev = [{ op: 'room.set' as const, id: r.id, type: 'NEBENRAUM' }];
        const next = [{ op: 'room.set' as const, id: r.id, type: r.type }];
        let n = 0;
        const ops = autoFinish(variant, prev, next, { newId: (q) => `${q}-t${n++}`, labelOf: (t) => t });
        const removed = new Set(ops.filter((o) => o.op === 'furniture.remove').map((o) => (o as { id: string }).id));
        for (const f of furn) {
          expect(removed.has(f.id), `${f.type} in ${r.type}`).toBe(false);
          kept.set(`${f.type}@${r.type}`, (kept.get(`${f.type}@${r.type}`) ?? 0) + 1);
        }
      }
    }
    console.log([...kept.keys()].join(', '));
    expect([...kept.keys()].some((k) => k.startsWith('schreibtisch@BUERO'))).toBe(true);
  }, 120_000);
});

describe('Belichtung im Bürogeschoss (ASR A3.4)', () => {
  it('berechnete Büroräume sind belichtet; Fenster entfernt → Befund dunkel', async () => {
    const { roomDaylight } = await import('@plotra/planedit/planOpening');
    const { checkPlanEdit } = await import('./planEdit');
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]));
    let tested = 0;
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      const offices = md.rooms.filter((r) => r.type === 'BUERO');
      for (const r of offices) expect(roomDaylight(md as never, r.id).ratio, `Büro ${r.id}`).toBeGreaterThanOrEqual(0.125 - 1e-6);
      const r = offices[0];
      if (!r) continue;
      const wins = md.windows.filter((w) => w.roomId === r.id);
      if (!wins.length) continue;
      tested++;
      const ops = wins.map((w) => ({ op: 'window.remove' as const, id: w.id }));
      const codes = checkPlanEdit(applyPlanOps(variant, ops), ops).map((i) => i.code);
      expect(codes.some((c) => c === 'RAUM-FENSTER' || c === 'RAUM-BELICHTUNG'), codes.join(',')).toBe(true);
    }
    expect(tested).toBeGreaterThan(0);
  }, 120_000);
});

describe('ASR A1.2 im Editor', () => {
  it('Generator-Büros ohne Flächenbefund; zusätzlicher Schreibtisch in kleinem Büro → ASR-FLAECHE', async () => {
    const { checkPlanEdit } = await import('./planEdit');
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]));
    let tested = 0;
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      const desk = md.furniture.find((f) => f.type === 'schreibtisch');
      const room = desk ? md.rooms.find((r) => r.id === desk.roomId && r.type === 'BUERO') : null;
      if (!desk || !room) continue;
      const touch = [{ op: 'room.set' as const, id: room.id, label: 'Büro' }];
      expect(checkPlanEdit(applyPlanOps(variant, touch), touch).filter((i) => i.code === 'ASR-FLAECHE'), 'Generator-Büro').toEqual([]);
      const n = md.furniture.filter((f) => f.roomId === room.id && f.type === 'schreibtisch').length;
      const more = Math.ceil((room.areaM2 - 8) / 6) + 2 - n;
      const ops = Array.from({ length: Math.max(1, more) }, (_, k) => ({ op: 'furniture.add' as const, id: `asr${k}`, type: 'schreibtisch', w: desk.w, d: desk.d, t: desk.t, offset: desk.offset, rotation: desk.rotation, refWallId: desk.refWallId }));
      const iss = checkPlanEdit(applyPlanOps(variant, ops as never), ops as never).filter((i) => i.code === 'ASR-FLAECHE');
      expect(iss.length, `Büro ${room.areaM2} m² mit ${n + ops.length} Plätzen`).toBe(1);
      tested++;
      break;
    }
    expect(tested).toBe(1);
  }, 120_000);
});


describe('Varianten gerankt wie Wohnen (16.12.2026)', () => {
  it('Büro: Ausbau nach Tiefe / Zellen / Open Space mit Rang, Rang 1 ohne harte Befunde', () => {
    const b = regen(P([[0, 0], [50, 0], [50, 45], [34, 45], [34, 16], [0, 16]]));
    const r = planVariantRanking(b)!;
    expect(r.map((x) => x.value).sort()).toEqual(['auto', 'cells', 'open']);
    expect(new Set(r.map((x) => x.rank))).toEqual(new Set([1, 2, 3]));
    const best = r.find((x) => x.rank === 1)!;
    expect(best.hard).toBe(0);
    expect(r.every((x) => x.workplaces > 20)).toBe(true);
    // Open Space hat mehr Plätze als Zellenbüros
    expect(r.find((x) => x.value === 'open')!.workplaces).toBeGreaterThan(r.find((x) => x.value === 'cells')!.workplaces);
  }, 120_000);
  it('Hotel: Zimmermix 0 / 20 / 40 % – mehr Suiten, weniger Zimmer', () => {
    const b = regen(P([[0, 0], [60, 0], [60, 15.5], [0, 15.5]]), 'hotel');
    const r = planVariantRanking(b)!;
    expect(r.map((x) => x.value)).toEqual([0, 0.2, 0.4]);
    expect(r[0]!.rooms).toBeGreaterThan(r[2]!.rooms);
    expect(r.every((x) => x.hard === 0)).toBe(true);
  }, 120_000);
});

describe('Bewegungsflächen nach ASR im Editor (16.12.2026)', () => {
  it('Schreibtisch im Büro: 1,0 m davor (ASR A1.2), Generator-Plätze frei; Büromöbel haben eigene Regeln', async () => {
    const { checkClearances, clearanceDefIn } = await import('@plotra/engine/clearances');
    expect(clearanceDefIn('schreibtisch', 'BUERO')!.zones[0]!.rule.standard.min).toBe(1.0);
    expect(clearanceDefIn('schreibtisch', 'ZIMMER')!.zones[0]!.rule.standard.min).toBe(0.7);
    for (const t of ['konferenztisch', 'urinal', 'stehtisch']) expect(clearanceDefIn(t, 'BESPRECHUNG'), t).not.toBeNull();
    const b = regen(P([[0, 0], [60, 0], [60, 13.5], [0, 13.5]]));
    let desks = 0, bad = 0, src = '';
    for (const { variant } of officePlansOf(b, 1)!) {
      const md = parseFpModel(variant)![0]!;
      const ids = new Set(md.furniture.filter((f) => f.type === 'schreibtisch' && md.rooms.find((r) => r.id === f.roomId)?.type === 'BUERO').map((f) => f.id));
      desks += ids.size;
      const fs = checkClearances(md as never, { subjects: ids }).filter((f) => f.severity === 'error' && f.code !== 'MOEBEL-STELLFLAECHE');
      bad += new Set(fs.map((f) => f.id)).size;
      for (const f of fs) src ||= f.src;
    }
    expect(desks).toBeGreaterThan(10);
    // höchstens jeder zehnte Generator-Platz mit Befund (Ecken/Stützen)
    expect(bad, `ASR-Befunde an ${bad} von ${desks} Plätzen (${src})`).toBeLessThanOrEqual(Math.ceil(desks / 10));
  }, 120_000);
});

describe('3D-Fassade aus dem Büro-/Hotelgrundriss (16.12.2026)', () => {
  it('Fenster des Grundrisses werden Öffnungen der Fassade; ein entferntes Fenster fehlt', async () => {
    const { facadeLayout } = await import('../scene/facade3d');
    for (const use of ['office', 'hotel']) {
      const b = regen(P([[0, 0], [60, 0], [60, use === 'hotel' ? 15.5 : 13.5], [0, use === 'hotel' ? 15.5 : 13.5]]), use);
      const { variant } = officePlansOf(b, 1)![0]!;
      const md = parseFpModel(variant)![0]!;
      const l = facadeLayout(variant);
      expect(l.openings.length, use).toBeGreaterThan(5);
      expect(l.openings.length, use).toBeLessThanOrEqual(md.windows.length + md.doors.length);
      const w = md.windows[0]!;
      const ops = [{ op: 'window.remove' as const, id: w.id }];
      const res = applyPlanOps(variant, ops as never);
      expect(facadeLayout(res.variant).openings.length, use).toBe(l.openings.length - 1);
    }
  }, 120_000);
});

describe('Varianten je Abschnitt (Flügel) beim Büro', () => {
  it('Winkel: je Flügel eigene Rangfolge, die Variante eines Flügels ändert nur dessen Plätze', async () => {
    const { officeWings } = await import('@plotra/engine/officeRooms');
    const b = regen(P([[0, 0], [50, 0], [50, 45], [34, 45], [34, 16], [0, 16]])) as never as { detailing: { meshDatas: never } };
    const ws = officeWings(b.detailing.meshDatas);
    expect(ws.length).toBeGreaterThan(1);
    const all = planVariantRanking(b as never)!;
    for (const w of ws) {
      const r = planVariantRanking(b as never, w.wing)!;
      expect(new Set(r.map((x) => x.rank))).toEqual(new Set([1, 2, 3]));
      expect(r.find((x) => x.rank === 1)!.hard).toBe(0);
      // Flügelvariante liegt zwischen den Hausvarianten (nur ein Teil des Hauses wechselt)
      const open = r.find((x) => x.value === 'open')!.workplaces, cells = r.find((x) => x.value === 'cells')!.workplaces;
      expect(open).toBeLessThanOrEqual(all.find((x) => x.value === 'open')!.workplaces);
      expect(cells).toBeGreaterThanOrEqual(all.find((x) => x.value === 'cells')!.workplaces);
    }
  }, 300_000);
});

describe('Rettungsweg und Stichflur auf dem Planblatt (Büro/Hotel)', () => {
  it('Generator: ohne Befund; zu langer Rettungsweg bzw. Stichflur im Abschnitt → Befund am Plan', () => {
    for (const use of ['office', 'hotel']) {
      const b = regen(P([[0, 0], [60, 0], [60, 15.5], [0, 15.5]]), use) as never as BuildingLike;
      const base = officePlansOf(b as never, 1)!;
      expect(base.flatMap((x) => x.variant.findings).filter((f) => /Rettungsweg|Stichflur/.test(f.title)), use).toEqual([]);
      // Abschnitt 0 mit 40 m Rettungsweg und 18 m Stichflur (z. B. nach Entfernen eines Kerns)
      const md = b.detailing.meshDatas.map((m) => (m.properties?.type === 'room' && (m.properties.blockIndex ?? 0) === 0 ? { ...m, properties: { ...m.properties, escapeRoute: 40, deadEnd: 18 } } : m));
      const b2 = { ...b, detailing: { ...b.detailing, meshDatas: md } };
      const fs = officePlansOf(b2 as never, 1)!.flatMap((x) => x.variant.findings);
      expect(fs.find((f) => f.title === 'Rettungsweg zu lang')?.severity, use).toBe('hard');
      expect(fs.some((f) => f.title === 'Stichflur zu lang'), use).toBe(true);
    }
  }, 120_000);
});
type BuildingLike = { detailing: { meshDatas: { properties?: { type?: string; blockIndex?: number } }[] } };

describe('Mindestfläche Hotel- und Wohnheimzimmer (eigener Befund statt ASR)', () => {
  it('Generator-Zimmer ohne Befund „Zimmer zu klein“; Befundtext benannt', async () => {
    for (const use of ['hotel', 'student']) {
      const s = planCheckSummary(regen(P([[0, 0], [60, 0], [60, 15.5], [0, 15.5]]), use))!;
      expect(s.rooms, use).toBeGreaterThan(10);
      expect(s.findings.roomArea ?? 0, use).toBe(0);
      expect(s.findings.asrArea ?? 0, use).toBe(0);
    }
    const { HOTEL_ROOM_MIN, STUDENT_ROOM_MIN } = await import('@plotra/engine/lodgingRooms');
    expect([HOTEL_ROOM_MIN, STUDENT_ROOM_MIN]).toEqual([12, 12]);
  }, 120_000);
});
