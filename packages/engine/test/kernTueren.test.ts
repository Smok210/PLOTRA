/**
 * Prüfstand Kerne Hotel/Wohnheim/Büro (Nutzer 15.12.2026, Hotel-L: „Der Kern erschließt gar nichts. Von der Treppe führt die Tür in den
 * Aufzugsschacht. Die Türen zu den Mittelfluren kollidieren mit einer Wand“):
 * - keine Tür des Kernmusters liegt in einer Wand, einem Aufzugsschacht oder Installationsschacht,
 * - jeder Treppenraum hat eine Tür (zum Vorraum oder Flur),
 * - jede Flurtür des Kerns führt in den Vorraum, den Treppenraum oder auf die Bewegungsfläche – nie in einen Schacht oder eine Wand,
 * - Mittelflur läuft am Kern vorbei: kein Kern liegt quer über dem Flur (Flurstücke beidseits des Kerns auf derselben Achse).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts, lodgingCorridorQuads } from '../src/lodgingRooms.js';
import { officeBlockLayouts, pointInRing, type OfficeLayout } from '../src/officeRooms.js';
import type { OfficeCoreFit } from '../src/officeCore.js';

type V = { x: number; y: number };
const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const R = (w: number, h: number) => P([[0, 0], [w, 0], [w, h], [0, h]]);
const D = 16.5;
const FORMS: Record<string, V[]> = {
  'Zeile 60': R(60, D),
  Winkel: P([[0, 0], [45, 0], [45, 40], [45 - D, 40], [45 - D, D], [0, D]]),
  U: P([[0, 0], [60, 0], [60, 40], [43.5, 40], [43.5, D], [D, D], [D, 40], [0, 40]]),
  Punkthaus: R(32, 22),
  Knick: P([[0, 0], [30, 0], [55, 12], [55 - 6.9, 12 + 14.4], [26.3, D], [0, D]]),
  T: P([[0, 0], [60, 0], [60, D], [37, D], [37, 40], [23, 40], [23, D], [0, D]]),
  Hof: P([[0, 0], [70, 0], [70, 60], [0, 60], [0, 0], [D, D], [D, 60 - D], [70 - D, 60 - D], [70 - D, D], [D, D]]),
};
const regen = (poly: V[], use: string, floors = 5) => {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? 4.5 : 3.1, functionId: use })), niaToGfaRatio: 0.78 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return ((regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] }).plotraObjects).filter((o) => o.type === 'building');
};
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const len = (a: V) => Math.hypot(a.x, a.y);
const near = (p: V, ring: V[], d: number) => ring.some((a, k) => { const b = ring[(k + 1) % ring.length]!; const e = sub(b, a), L = len(e) || 1; const t = Math.max(0, Math.min(1, ((p.x - a.x) * e.x + (p.y - a.y) * e.y) / (L * L))); return len(sub(p, add(a, mul(e, t)))) < d; });

function checkLayout(L: OfficeLayout, tag: string): void {
  const fits = (L as OfficeLayout & { coreFits?: OfficeCoreFit[] }).coreFits ?? [];
  for (const f of fits) {
    const solid = f.items.filter((x) => x.ring.length && (x.kind === 'wand' || x.kind === 'aufzug' || x.kind === 'schacht'));
    const stairs = f.items.filter((x) => x.kind === 'treppe');
    const doorMids = f.items.filter((x) => x.kind === 'tuer' && x.lines?.[0] && x.lines[1]?.length).map((x) => mul(add(x.lines![0]![0]!, x.lines![1]![0]!), 0.5));
    for (const m of doorMids) expect(solid.filter((s) => pointInRing(m, s.ring)).map((s) => s.kind), `${tag}: Kerntür in Wand/Schacht`).toEqual([]);
    // Treppenraumtür: Tür des Musters an der Treppe oder Flurtür des Kerns direkt auf das Podest (kompakter Kern)
    for (const s of stairs) expect(doorMids.some((m) => near(m, s.ring, 0.35)) || L.doors.some((d) => d.kind === 'treppenhaus' && near(d.at, s.ring, 0.45)), `${tag}: Treppenraum ohne Tür`).toBe(true);
    // Aufzug nur durch den Treppenraum erreichbar (Aufzug hinter der Treppe ohne Vorraum): unzulässig
    if (!f.items.some((x) => x.kind === 'vorraum') && f.items.some((x) => x.kind === 'aufzug'))
      expect(L.doors.some((d) => d.kind === 'treppenhaus' && f.items.some((x) => x.kind === 'aufzug' && near(d.at, x.ring, 0.45))), `${tag}: Aufzug nur über den Treppenraum`).toBe(true);
    // Flurtüren des Kerns: 0,3 m in den Kern hinein liegt Vorraum, Treppe oder Bewegungsfläche – kein Schacht, keine Wand
    const basis = f.items.find((x) => x.kind === 'basis')!;
    for (const d of L.doors.filter((x) => x.kind === 'treppenhaus')) {
      const inward = add(d.at, mul(sub(d.at, d.into), 0.3 / (len(sub(d.at, d.into)) || 1)));
      if (!pointInRing(inward, basis.ring) && !near(d.at, basis.ring, 0.3)) continue;
      expect(solid.filter((s) => pointInRing(inward, s.ring)).map((s) => s.kind), `${tag}: Flurtür in Schacht/Wand`).toEqual([]);
    }
  }
  // kein Kern quer über dem Mittelflur: hat ein Kern auf zwei gegenüberliegenden Seiten je eine Flurtür, ist er ein Durchgang – nur zulässig,
  // wenn das Muster ein Durchgangskern ist
  for (const f of fits) {
    if (f.pattern === 'durchgang') continue;
    const basis = f.items.find((x) => x.kind === 'basis')!.ring;
    const cd = L.doors.filter((x) => x.kind === 'treppenhaus' && near(x.at, basis, 0.4) && L.rooms.some((r) => r.kind === 'corridor' && pointInRing(x.into, r.ring)));
    const dirs = cd.map((x) => { const v = sub(x.into, x.at); return mul(v, 1 / (len(v) || 1)); });
    const opposite = dirs.some((a, i) => dirs.some((b, j) => j > i && a.x * b.x + a.y * b.y < -0.9));
    expect(opposite, `${tag}: Kern quer über dem Flur`).toBe(false);
  }
}

describe('Prüfstand Kerntüren (Nutzer 15.12.2026)', () => {
  it('Hotel-L des Nutzers (zwei Häuser, verdeckte Strecke)', () => {
    const raw = JSON.parse(readFileSync(new URL('./fixtures/hotelWinkelNutzer.json', import.meta.url), 'utf8'));
    const bs = raw.map((b: any) => (regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: {} } as never) as any).plotraObjects.find((o: any) => o.id === b.id));
    for (let fl = 1; fl <= 3; fl++)
      for (const b of bs) {
        const adj = bs.filter((o: any) => o !== b).flatMap((o: any) => lodgingCorridorQuads(o.detailing.meshDatas, fl).map((quad) => ({ quad, draw: b.id < o.id })));
        const lays = lodgingBlockLayouts(b.detailing.meshDatas, fl, undefined, undefined, adj);
        expect(lays.size).toBeGreaterThan(0);
        for (const [bi, L] of lays) {
          expect((L as { coreFits?: unknown[] }).coreFits?.length ?? 0, `Kern gezeichnet ${b.id}:${bi}`).toBeGreaterThan(0);
          checkLayout(L, `Nutzer-L ${b.id.slice(-2)}:${bi} G${fl}`);
        }
      }
  });
  for (const use of ['hotel', 'student'])
    for (const [form, poly] of Object.entries(FORMS))
      it(`${form} · ${use}`, () => {
        for (const b of regen(poly, use)) for (const [bi, L] of lodgingBlockLayouts(b.detailing.meshDatas, 1)) checkLayout(L, `${form} ${use} ${b.id}:${bi}`);
      });
  for (const [form, poly] of Object.entries({ Zeile: R(60, 13.5), Winkel: P([[0, 0], [45, 0], [45, 40], [31.5, 40], [31.5, 13.5], [0, 13.5]]), Punkt: R(30, 24), U: P([[0, 0], [60, 0], [60, 40], [46.5, 40], [46.5, 13.5], [13.5, 13.5], [13.5, 40], [0, 40]]) }))
    it(`${form} · Büro`, () => {
      for (const b of regen(poly, 'office', 4)) for (const [bi, L] of officeBlockLayouts(b.detailing.meshDatas, 1)) checkLayout(L, `${form} Büro ${b.id}:${bi}`);
    });
});
