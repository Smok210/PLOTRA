// Büro und Hotel auf jeder gezeichneten Geometrie (Dok. 121 §17, Nutzer 15.12.2026: „perfekte Grundrisse für Büros und Hotels für jede
// Geometrie (auch selbstgezeichnete Baukörper)“; Lichthof entsteht automatisch und wächst beim Verzerren mit): Vollformen von 30 × 30 m bis
// zum dicken T/U, Vielecke und Rundbau – jede Form mit Grundriss, möbliert, ohne Befunde; Verzerrungsreihe am Eckpunkt mit Hof
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts } from '../src/officeRooms.js';
import { officeFanLayouts } from '../src/officeFan.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { insetPolygon } from '../src/geometry.js';

type P = { x: number; y: number };
const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
const D = 14;
const FORMS: Record<string, { poly: P[]; floors: number }> = {
  Zeile: { poly: R([[0, 0], [60, 0], [60, D], [0, D]]), floors: 5 },
  Winkel: { poly: R([[0, 0], [50, 0], [50, D], [D, D], [D, 40], [0, 40]]), floors: 5 },
  U: { poly: R([[0, 0], [60, 0], [60, 40], [60 - D, 40], [60 - D, D], [D, D], [D, 40], [0, 40]]), floors: 5 },
  Achteck: { poly: Array.from({ length: 8 }, (_, i) => ({ x: 16 * Math.cos((i * Math.PI) / 4 + Math.PI / 8), y: 16 * Math.sin((i * Math.PI) / 4 + Math.PI / 8) })), floors: 5 },
  Turm: { poly: R([[-17, -17], [17, -17], [17, 17], [-17, 17]]), floors: 14 },
  // schlanke Türme (unabhängige Prüfung 16.12.): Büro mit Kern 13,8 m, Hotel/Wohnheim mit flacheren Zimmern um den Zentralkern
  Turm30: { poly: R([[-15, -15], [15, -15], [15, 15], [-15, 15]]), floors: 24 },
};
/** Mindest-NUF/BGF je Nutzung (Wohnen 70 %, Büro 65 %, Hotel 54 %, Wohnheim 47 %; Türme mit Zentralkern 4 Punkte darunter) */
const MIN_EFF: Record<string, number> = { apartments: 0.7, office: 0.65, hotel: 0.54, student: 0.47 };
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };

function measure(form: { poly: P[]; floors: number }, use: string) {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: form.poly }, detailing: { type: 'basic', floors: Array.from({ length: form.floors }, (_, i) => ({ height: i === 0 ? 4.5 : use === 'office' ? 3.5 : 3.0, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: form.poly } } } as never) as unknown as { plotraObjects: any[] };
  let gfa = 0, nia = 0, units = 0, unitArea = 0, rooms = 0, furnished = 0, simple = 0, cellDesks = 0, cabinets = 0, beds = 0, wardrobes = 0;
  const findings: string[] = [];
  for (const b of r.plotraObjects.filter((o) => o.type === 'building')) {
    // Knoten der Y-Form/Dreieckspitze (generate.ts, part.kind 'hub'): Eingangshalle ohne Einheiten, wie beim Wohnen gewollt
    // Büro-Punkthaus (officeFan.ts, 16.12.2026): Büroeinheiten in der Fächerteilung um den Mittelkern
    if (b.detailing.type === 'basic' && b.detailing.fan?.layout && use === 'office') {
      gfa += area(b.footprint.polygon);
      for (const [, L] of officeFanLayouts(b.detailing.fan)) {
        const main = L.rooms.filter((x) => !['corridor', 'wc', 'storage', 'reserve', 'copy', 'service'].includes(x.kind) && !(x as { plain?: boolean }).plain);
        rooms += main.length;
        furnished += main.filter((x) => L.furniture.some((m) => inside(m.at, x.ring))).length;
        units += L.workplaces;
        nia += L.rooms.reduce((t, x) => t + x.area, 0);
        for (const x of L.findings) findings.push(x.kind);
      }
      continue;
    }
    if (b.detailing.type !== 'detailed') { if (!b.properties?.hub) simple++; continue; }
    const md = b.detailing.meshDatas, fl = 2;
    for (const m of md) if (m.properties.floorIndex === fl) { if (m.properties.type === 'GFA') gfa += m.properties.grossFloorArea ?? 0; if (m.properties.type === 'NIA') nia += m.properties.netInternalArea ?? 0; }
    if (use === 'apartments') { for (const m of md) if (m.properties.floorIndex === fl && m.properties.type === 'apartment') { units++; unitArea += m.properties.netInternalArea; } continue; }
    for (const [, L] of use === 'office' ? officeBlockLayouts(md, fl) : lodgingBlockLayouts(md, fl)) {
      const main = L.rooms.filter((x) => !['corridor', 'wc', 'storage', 'reserve', 'copy', 'service'].includes(x.kind) && !(x as { plain?: boolean }).plain);
      rooms += main.length;
      furnished += main.filter((x) => L.furniture.some((m) => inside(m.at, x.ring))).length;
      if (use === 'office') units += L.workplaces;
      // Zellenbüros: Aktenschrank je Arbeitsplatz (Dok. 121 §15.Ω, 15.12.2026)
      for (const c of L.rooms.filter((x) => x.kind === 'single' || x.kind === 'double')) {
        cellDesks += L.furniture.filter((m) => m.type === 'schreibtisch' && inside(m.at, c.ring)).length;
        cabinets += L.furniture.filter((m) => m.type === 'sideboard' && inside(m.at, c.ring)).length;
      }
      // Hotel/Wohnheim: Schrank in jedem Zimmer (Kleiderschrank im Zimmer oder Garderobe im Vorraum derselben Einheit)
      if (use !== 'office') for (const g of L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student')) {
        beds++;
        const unitRings = L.rooms.filter((x) => x.unit === g.unit).map((x) => x.ring);
        if (L.furniture.some((m) => m.type === 'kleiderschrank' && unitRings.some((rg) => inside(m.at, rg)))) wardrobes++;
      }
      if (use !== 'office') units += L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student').length;
      // asrMove (Bewegungsfläche) ist ein weicher Hinweis, der beim Wohnen keine Entsprechung im Generator hat
      for (const x of L.findings) if (x.kind !== 'asrMove') findings.push(x.kind);
    }
  }
  const fps = r.plotraObjects.filter((o) => o.type === 'building').map((b) => b.footprint);
  const central = r.plotraObjects.some((o) => o.type === 'building' && o.properties?.centralCore);
  return { central, fps, eff: gfa ? (use === 'apartments' ? unitArea : nia) / gfa : 0, gfa, units, rooms, furnished, simple, findings, cellDesks, cabinets, beds, wardrobes };
}


const area = (p: P[]) => Math.abs(p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]!; return a + q.x * n.y - n.x * q.y; }, 0) / 2);
const sq = (w: number, h: number, skew = 0, taper = 0) => R([[0, 0], [w, 0], [w + skew - taper, h], [skew + taper, h]]);
const SHAPES: Record<string, P[]> = {
  'Q30': sq(30, 30), 'Q36': sq(36, 36), 'Q42': sq(42, 42), 'Q50': sq(50, 50), 'Q60': sq(60, 60),
  'R50x36': sq(50, 36), 'R70x40': sq(70, 40), 'R90x44': sq(90, 44),
  'Parall42': sq(42, 40, 10), 'Trapez': sq(56, 42, 0, 8), 'Viereck': R([[0, 0], [52, 4], [48, 46], [-3, 40]]),
  'Fuenfeck': Array.from({ length: 5 }, (_, i) => ({ x: 26 * Math.cos((i * 2 * Math.PI) / 5), y: 26 * Math.sin((i * 2 * Math.PI) / 5) })),
  'Kreis44': Array.from({ length: 24 }, (_, i) => ({ x: 22 * Math.cos((i * Math.PI) / 12), y: 22 * Math.sin((i * Math.PI) / 12) })),
  'Achteck44': Array.from({ length: 8 }, (_, i) => ({ x: 22 * Math.cos((i * Math.PI) / 4), y: 22 * Math.sin((i * Math.PI) / 4) })),
  'Rund50': Array.from({ length: 32 }, (_, i) => ({ x: 25 * Math.cos((i * Math.PI) / 16), y: 25 * Math.sin((i * Math.PI) / 16) })),
  // kleine Vielecke (unabhängige Prüfung 15.12.: Ø 22–34 bekamen die Wohn-Kreuzteilung bzw. keine Zimmer)
  'Rund22': Array.from({ length: 24 }, (_, i) => ({ x: 11 * Math.cos((i * Math.PI) / 12), y: 11 * Math.sin((i * Math.PI) / 12) })),
  'Achteck24': Array.from({ length: 8 }, (_, i) => ({ x: 12 * Math.cos((i * Math.PI) / 4), y: 12 * Math.sin((i * Math.PI) / 4) })),
  'Rund30': Array.from({ length: 24 }, (_, i) => ({ x: 15 * Math.cos((i * Math.PI) / 12), y: 15 * Math.sin((i * Math.PI) / 12) })),
  'Fuenfeck34': Array.from({ length: 5 }, (_, i) => ({ x: 17 * Math.cos((i * 2 * Math.PI) / 5), y: 17 * Math.sin((i * 2 * Math.PI) / 5) })),
  'Rund36': Array.from({ length: 24 }, (_, i) => ({ x: 18 * Math.cos((i * Math.PI) / 12), y: 18 * Math.sin((i * Math.PI) / 12) })),
  'T-dick': R([[0, 0], [70, 0], [70, 28], [49, 28], [49, 60], [21, 60], [21, 28], [0, 28]]),
  'U-dick': R([[0, 0], [72, 0], [72, 56], [46, 56], [46, 26], [26, 26], [26, 56], [0, 56]]),
  // Y-Form / Dreistern (Prüfauftrag „alle Gebäudeformen“, 16.12.2026): drei Flügel 14 m tief unter 120°
  'Y': (() => { const pts: number[][] = []; for (let k = 0; k < 3; k++) { const a = (k * 2 * Math.PI) / 3, c = Math.cos(a), s = Math.sin(a), w = 7, L = 30, r0 = w / Math.tan(Math.PI / 3); pts.push([c * r0 - s * -w, s * r0 + c * -w], [c * L - s * -w, s * L + c * -w], [c * L - s * w, s * L + c * w]); } return R(pts); })(),
  'L-dick': R([[0, 0], [60, 0], [60, 30], [30, 30], [30, 60], [0, 60]]),
};
/** Hoffläche (m²) der Ringe eines Ergebnisses; 0 ohne Hof */
const courtOf = (fps: any[]) => fps.reduce((s, f) => {
  if (f.type !== 'polyline') return s;
  const pts = f.points;
  if (pts.length < 4 || Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) > 0.01) return s;
  const c = insetPolygon(pts.slice(0, -1), f.width / 2);
  return s + (c ? area(c.polygon) : 0);
}, 0);
const MIN: Record<string, number> = { office: 0.65, hotel: 0.54, student: 0.47 };

describe('Büro, Hotel und Wohnheim auf jeder Geometrie (Dok. 121 §17)', () => {
  for (const [n, poly] of Object.entries(SHAPES))
    it(n, () => {
      for (const u of (process.env.USES ?? 'office,hotel,student').split(',')) {
        const m = measure({ poly, floors: 5 }, u);
        if (process.env.PRINT) console.log('M', n, u, (m.eff*100).toFixed(0), m.units, m.furnished + '/' + m.rooms, m.simple, m.wardrobes + '/' + m.beds, m.findings.join(','));
        if (process.env.PRINT) continue;
        expect(m.simple, `${n} ${u}: alle Teile mit Grundriss`).toBe(0);
        // Ring um den Mittelkern (kleines Hotel/Wohnheim-Punkthaus ab 20 m, 16.12.2026) wie Türme mit Zentralkern 4 Punkte darunter: er
        // füllt das gezeichnete Vieleck, die Zeile davor nur 60 %
        expect(m.eff, `${n} ${u}: NUF/BGF`).toBeGreaterThanOrEqual(MIN[u]! - (m.central && u !== 'office' ? 0.04 : 0));
        expect(m.furnished, `${n} ${u}: jeder Aufenthaltsraum möbliert`).toBe(m.rooms);
        expect(m.findings, `${n} ${u}: keine Befunde`).toEqual([]);
        if (u !== 'office') expect(m.wardrobes, `${n}: Schrank in jedem Zimmer`).toBe(m.beds);
      }
    }, 900_000);
});

describe('Lichthof wächst beim Verzerren mit (Dok. 121 §17)', () => {
  // Quadrat 46 m, ein Eckpunkt wird schrittweise nach außen gezogen (wie Ziehen am Griff im Editor)
  const steps = [0, 4, 8, 12, 16];
  for (const u of ['office', 'hotel'])
    it(u, () => {
      const courts: number[] = [];
      for (const s of steps) {
        const poly = R([[0, 0], [46, 0], [46 + s, 46 + s], [0, 46]]);
        const m = measure({ poly, floors: 5 }, u);
        courts.push(courtOf(m.fps));
        expect(m.simple, `Schritt ${s}: Grundriss`).toBe(0);
        expect(m.findings, `Schritt ${s}: keine Befunde`).toEqual([]);
      }
      console.log(u, 'Hof', courts.map((c) => c.toFixed(0)).join(' → '));
      expect(courts[0]!, 'Hof entsteht automatisch').toBeGreaterThan(144);
      for (let k = 1; k < courts.length; k++) expect(courts[k]!, `Hof wächst (Schritt ${steps[k]})`).toBeGreaterThan(courts[k - 1]!);
    }, 900_000);
});
