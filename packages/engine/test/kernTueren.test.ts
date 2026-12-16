import polygonClipping from 'polygon-clipping';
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
const ringArea = (r: V[]) => Math.abs(r.reduce((s, a, k) => { const b = r[(k + 1) % r.length]!; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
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
  // Hochhaus (Nutzer 15.12.2026: „Für Häuser oberhalb der Hochhausgrenze sollten ebenfalls Kerne entwickelt werden“; MHHR):
  // 9 Geschosse (oberster Fußboden 26,2 m) – jeder Kern ist ein Hochhauskern mit Sicherheitstreppenraum, Vorraum ≥ 6 m², Feuerwehraufzug
  for (const use of ['hotel', 'student'])
    for (const form of ['Zeile 60', 'Winkel', 'Punkthaus', 'U', 'T'])
      it(`Hochhaus ${form} · ${use}`, () => {
        const bs = regen(FORMS[form]!, use, 9);
        let n = 0;
        for (const b of bs)
          for (const [bi, L] of lodgingBlockLayouts(b.detailing.meshDatas, 2)) {
            const tag = `HH ${form} ${use} ${b.id}:${bi}`;
            checkLayout(L, tag);
            for (const f of (L as OfficeLayout & { coreFits?: OfficeCoreFit[] }).coreFits ?? []) {
              n++;
              expect(f.pattern, `${tag}: Hochhauskern`).toBe('hochhaus');
              const vor = f.items.find((x) => x.kind === 'vorraum')!;
              expect(ringArea(vor.ring), `${tag}: Vorraum ≥ 6 m²`).toBeGreaterThanOrEqual(6);
              expect(f.items.filter((x) => x.kind === 'aufzug').map((x) => x.label), `${tag}: Feuerwehraufzug + Aufzug`).toEqual(['FA', 'A']);
              // Flurtür führt in den Vorraum, nicht in den Treppenraum (Sicherheitstreppenraum nur über den Vorraum)
              const basis = f.items.find((x) => x.kind === 'basis')!.ring;
              const cd = L.doors.filter((d) => d.kind === 'treppenhaus' && near(d.at, basis, 0.4));
              expect(cd.length, `${tag}: Flurtür`).toBeGreaterThan(0);
              for (const d of cd) {
                const inward = add(d.at, mul(sub(d.at, d.into), 0.4 / (len(sub(d.at, d.into)) || 1)));
                expect(pointInRing(inward, vor.ring), `${tag}: Flurtür in den Vorraum`).toBe(true);
              }
            }
          }
        expect(n, `${form}: Kerne gezeichnet`).toBeGreaterThan(0);
      });
  for (const [form, poly] of Object.entries({ Zeile: R(60, 13.5), Winkel: P([[0, 0], [45, 0], [45, 40], [31.5, 40], [31.5, 13.5], [0, 13.5]]), Punkt: R(30, 24) }))
    it(`Hochhaus ${form} · Büro`, () => {
      let n = 0;
      for (const b of regen(poly, 'office', 9))
        for (const [bi, L] of officeBlockLayouts(b.detailing.meshDatas, 2)) {
          const tag = `HH ${form} Büro ${b.id}:${bi}`;
          checkLayout(L, tag);
          for (const f of (L as OfficeLayout & { coreFits?: OfficeCoreFit[] }).coreFits ?? []) {
            if (f.items.some((x) => x.kind === 'wc') && !f.items.some((x) => x.kind === 'treppe')) continue; // Sanitärkern
            // Eckkern im Knoten: zusätzlicher notwendiger Treppenraum (MHHR 4.2.1 – ein Sicherheitstreppenraum genügt)
            if (f.pattern !== 'hochhaus') continue;
            n++;
            const vors = f.items.filter((x) => x.kind === 'vorraum');
            expect(ringArea(vors.find((x) => x.label === 'Vorraum FA/STR')!.ring), `${tag}: Vorraum ≥ 6 m²`).toBeGreaterThanOrEqual(6);
            // jeder Vorraum hat eine Flurtür
            for (const v of vors) expect(L.doors.some((d) => d.kind === 'treppenhaus' && pointInRing(add(d.at, mul(sub(d.at, d.into), 0.4 / (len(sub(d.at, d.into)) || 1))), v.ring)), `${tag}: Flurtür ${v.label}`).toBe(true);
          }
        }
      expect(n).toBeGreaterThan(0);
    });
  for (const [form, poly] of Object.entries({ Zeile: R(60, 13.5), Winkel: P([[0, 0], [45, 0], [45, 40], [31.5, 40], [31.5, 13.5], [0, 13.5]]), Punkt: R(30, 24), U: P([[0, 0], [60, 0], [60, 40], [46.5, 40], [46.5, 13.5], [13.5, 13.5], [13.5, 40], [0, 40]]) }))
    it(`${form} · Büro`, () => {
      for (const b of regen(poly, 'office', 4)) for (const [bi, L] of officeBlockLayouts(b.detailing.meshDatas, 1)) checkLayout(L, `${form} Büro ${b.id}:${bi}`);
    });
});

// über 60 m (MHHR 4.2.1): Punkthaus mit zwei Hochhauskernen je Geschoss, beide mit Vorraum und Flurtür
describe('Hochhaus über 60 m: zwei Kerne', () => {
  for (const use of ['hotel', 'student'])
    it(`Punkthaus 22 Geschosse · ${use}`, () => {
      const bs = regen(FORMS.Punkthaus!, use, 22);
      for (const b of bs)
        for (const [bi, L] of lodgingBlockLayouts(b.detailing.meshDatas, 5)) {
          const tag = `HH60 ${use} ${b.id}:${bi}`;
          checkLayout(L, tag);
          const fits = (L as OfficeLayout & { coreFits?: OfficeCoreFit[] }).coreFits ?? [];
          expect(fits.length, `${tag}: zwei Kerne`).toBe(2);
          for (const f of fits) expect(f.pattern, tag).toBe('hochhaus');
          expect(L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').length, `${tag}: Zimmer`).toBeGreaterThan(8);
        }
    });
});

// Hochhaus-Zentralkern K8 (Dok. 121): massives Büro-Hochhaus 40 × 40 m → Ring in Bürotiefe um zwei Hochhauskern-Hälften, Ringflur am
// Kern, Büros zur Fassade; jede Kerntür im Vorraum
/** Flurstücke: ein zusammenhängender Flur (Vereinigung ein Polygon ohne Loch), Summe der Flächen = Fläche der Vereinigung, reicht bis zur Fassade */
function corridorsClean(corr: { ring: { x: number; y: number }[]; area: number }[]): { w: number; h: number } {
  const P = (r: { x: number; y: number }[]): [number, number][][] => [r.map((p) => [Math.round(p.x * 1e3) / 1e3, Math.round(p.y * 1e3) / 1e3] as [number, number])];
  const u = polygonClipping.union(P(corr[0]!.ring), ...corr.slice(1).map((r) => P(r.ring)));
  const ar = (ring: [number, number][]) => { let a = 0; for (let i = 0; i < ring.length - 1; i++) a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1]; return Math.abs(a) / 2; };
  const uArea = u.reduce((t, poly) => t + poly.reduce((v, ring, k) => v + (k ? -1 : 1) * ar(ring), 0), 0);
  expect(u.length, 'Flur zusammenhängend').toBe(1);
  expect(Math.abs(corr.reduce((t, r) => t + r.area, 0) - uArea), 'keine Überlappung').toBeLessThan(0.3);
  // an den Ecken offen (Nutzer 15.12.2026): der Flur reicht über den Kernumriss hinaus bis nahe an die Fassade – Eckeinheiten liegen am Flur
  const xs = corr.flatMap((r) => r.ring.map((p) => p.x)), ys = corr.flatMap((r) => r.ring.map((p) => p.y));
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } as never;
}

describe('Büro-Hochhaus mit Zentralkern K8', () => {
  for (const [w, h] of [[40, 40], [40, 48], [36, 36]] as const)
    it(`${w} × ${h} m, 12 Geschosse`, () => {
      const bs = regen(R(w, h), 'office', 12);
      expect(bs.length).toBe(1);
      const b = bs[0];
      expect(b.properties.centralCore).toBe(true);
      const lays = officeBlockLayouts(b.detailing.meshDatas, 3);
      const fits = [...lays.values()].flatMap((L) => (L as OfficeLayout & { coreFits?: OfficeCoreFit[] }).coreFits ?? []);
      expect(fits.length).toBe(2);
      for (const f of fits) expect(f.pattern).toBe('hochhaus');
      for (const [bi, L] of lays) checkLayout(L, `K8 ${w}x${h}:${bi}`);
      for (const L of lays.values()) expect(L.findings.filter((f) => f.kind !== 'asrMove')).toEqual([]);
      // Büro: Flure zusammenhängend, ohne Kerben, an den Ecken offen bis zur Fassade (Eckeinheiten erreichbar)
      const ext = corridorsClean([...lays.values()].flatMap((L) => L.rooms).filter((r) => r.kind === 'corridor'));
      expect(Math.min(ext.w, ext.h)).toBeGreaterThan(Math.min(w, h) - 2);
      // Abschnittsfuge (Nutzer 15.12.2026: „wie in der Hälfte zerschnitten“): keine Wand durch die Büroflächen, im Flur Rauchschutztüren
      const smoke = [...lays.values()].flatMap((L) => L.doors).filter((d) => d.smoke);
      expect(smoke.length).toBeGreaterThanOrEqual(2);
      const drawn = [...lays.values()].flatMap((L) => L.walls).filter((x: any) => x.kind === 'innen');
      // Diensträume (Teeküche, Kopie, Lager je Geschoss, ASR A4.1) haben eigene Wände – gezählt werden nur Arbeitsflächen
      const workQ = [...lays.values()].flatMap((L) => L.rooms).filter((r) => !['corridor', 'wc', 'kitchen', 'copy', 'storage'].includes(r.kind));
      const mid = (x: any) => ({ x: (x.a.x + x.b.x) / 2, y: (x.a.y + x.b.y) / 2 });
      const inside = (p: { x: number; y: number }, ring: { x: number; y: number }[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b2 = ring[j]!; if ((a.y > p.y) !== (b2.y > p.y) && p.x < ((b2.x - a.x) * (p.y - a.y)) / (b2.y - a.y) + a.x) c = !c; } return c; };
      // eine gezeichnete Innenwand, deren beide Seiten Büroflächen verschiedener Abschnitte sind, gibt es nicht (Fuge virtuell)
      const across = drawn.filter((x: any) => { const m = mid(x); const d = { x: x.b.x - x.a.x, y: x.b.y - x.a.y }; const L = Math.hypot(d.x, d.y) || 1; const n = { x: -d.y / L * 0.3, y: d.x / L * 0.3 }; const A = workQ.filter((r) => inside({ x: m.x + n.x, y: m.y + n.y }, r.ring)), B = workQ.filter((r) => inside({ x: m.x - n.x, y: m.y - n.y }, r.ring)); return A.length && B.length && Math.floor(A[0]!.unit / 1000) !== Math.floor(B[0]!.unit / 1000); });
      expect(across).toEqual([]);
      // Bruttofläche je Geschoss = ganze Platte (Kern eingeschlossen)
      const gfa = b.detailing.meshDatas.filter((m: any) => m.properties.type === 'GFA' && m.properties.floorIndex === 3).reduce((t: number, m: any) => t + m.properties.grossFloorArea, 0);
      expect(Math.abs(gfa - w * h) / (w * h)).toBeLessThan(0.03);
    });
  // Hotel-/Wohnheimturm: Zimmer einbündig zur Fassade, Flur am Kern, Etagenoffice im Kern
  for (const use of ['hotel', 'student'] as const)
    it(`${use} 34 × 34 m, 16 Geschosse`, () => {
      const b = regen(R(34, 34), use, 16)[0];
      expect(b.properties.centralCore).toBe(true);
      const lays = lodgingBlockLayouts(b.detailing.meshDatas, 3);
      const fits = [...lays.values()].flatMap((L) => (L as { coreFits?: OfficeCoreFit[] }).coreFits ?? []);
      expect(fits.length).toBe(2);
      for (const f of fits) expect(f.pattern).toBe('hochhaus');
      for (const L of lays.values()) expect(L.findings).toEqual([]);
      const rooms = [...lays.values()].flatMap((L) => L.rooms).filter((r) => r.kind === 'guest' || r.kind === 'student');
      expect(rooms.length).toBeGreaterThanOrEqual(20);
      // Flure am Zentralkern (Nutzer 15.12.2026): zusammenhängend, ohne Lücken oder Überlappung, an den Ecken offen bis zur Fassade
      const ext = corridorsClean([...lays.values()].flatMap((L) => L.rooms).filter((r) => r.kind === 'corridor'));
      expect(Math.min(ext.w, ext.h)).toBeGreaterThan(32);
    });
  // Treppenräume diagonal (weit auseinander), Aufzugsgruppe mit der Höhe
  for (const use of ['office', 'hotel'] as const)
    it(`${use}: Treppenräume diagonal, 30 Geschosse ≥ 6 Aufzüge`, () => {
      const lay = (n: number) => {
        const b = regen(use === 'office' ? R(40, 40) : R(34, 34), use, n)[0];
        const lays = use === 'office' ? officeBlockLayouts(b.detailing.meshDatas, 3) : lodgingBlockLayouts(b.detailing.meshDatas, 3);
        return [...lays.values()].flatMap((L) => (L as { coreFits?: OfficeCoreFit[] }).coreFits ?? []);
      };
      const cen = (r: { x: number; y: number }[]) => ({ x: r.reduce((t, p) => t + p.x, 0) / r.length, y: r.reduce((t, p) => t + p.y, 0) / r.length });
      const f16 = lay(16);
      const st = f16.map((f) => cen(f.items.find((it) => it.kind === 'treppe')!.ring));
      expect(Math.hypot(st[0]!.x - st[1]!.x, st[0]!.y - st[1]!.y)).toBeGreaterThan(10);
      const lifts = (fs: OfficeCoreFit[]) => fs.flatMap((f) => f.items.filter((it) => it.kind === 'aufzug')).length;
      expect(lifts(lay(30))).toBeGreaterThanOrEqual(6);
      expect(lifts(lay(30))).toBeLessThanOrEqual(8);
    });
  it('unter der Hochhausgrenze: kein Zentralkern', () => {
    expect(regen(R(40, 40), 'office', 5)[0].properties.centralCore).toBeUndefined();
    expect(regen(R(40, 40), 'hotel', 5)[0].properties.centralCore).toBeUndefined();
  });
});
