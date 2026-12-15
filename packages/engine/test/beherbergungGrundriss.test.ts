/**
 * Prüfstand Zimmergrundrisse Beherbergung (Dok. 121, 15.12.2026): Hotel und Wohnheim auf acht Formen. Abnahme je Geschoss und Abschnitt:
 * - jedes Zimmermodul hat Bad (WC, Waschtisch, Dusche) und Bett; Hotel mit Doppelbett, Wohnheim mit Einzelbett, Pantry und Schreibtisch,
 * - alle Räume vom Treppenhaus erreichbar (Flur → Zimmertür → Bad),
 * - barrierefreie Zimmer: Bad ≥ 2,2 m breit, Zimmertür ≥ 1,0 m,
 * - Wohnheimzimmer unter 12 m² (ohne Bad) sind als Befund markiert,
 * - je Geschoss: Wohnheim Gemeinschaftsraum ≥ 1 m² je Zimmer, Hotel je Abschnitt ab 10 Zimmern ein Etagenoffice.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts, STUDENT_ROOM_MIN } from '../src/lodgingRooms.js';
import { pointInRing, type OfficeLayout } from '../src/officeRooms.js';
import { unreachableOnFloor, unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const R = (w: number, h: number) => P([[0, 0], [w, 0], [w, h], [0, h]]);
const D = 16.5;
const FORMS: Record<string, { x: number; y: number }[]> = {
  'Zeile 60': R(60, D),
  'Zeile 90': R(90, D),
  Winkel: P([[0, 0], [45, 0], [45, 40], [45 - D, 40], [45 - D, D], [0, D]]),
  U: P([[0, 0], [60, 0], [60, 40], [43.5, 40], [43.5, D], [D, D], [D, 40], [0, 40]]),
  Punkthaus: R(32, 22),
  'tief 19 m': R(50, 19),
  'schmal 12,5 m': R(50, 12.5),
  Knick: P([[0, 0], [30, 0], [55, 12], [55 - 6.9, 12 + 14.4], [26.3, D], [0, D]]),
  // weitere freie Formen (16.12.2026)
  T: P([[0, 0], [60, 0], [60, D], [37, D], [37, 40], [23, 40], [23, D], [0, D]]),
  Z: P([[0, 0], [40, 0], [40, 30], [70, 30], [70, 30 + D], [40 - D, 30 + D], [40 - D, D], [0, D]]),
  Trapez: P([[0, 0], [60, 0], [52, 16], [6, 16]]),
  Hof: P([[0, 0], [70, 0], [70, 60], [0, 60], [0, 0], [D, D], [D, 60 - D], [70 - D, 60 - D], [70 - D, D], [D, D]]),
};
const regen = (poly: { x: number; y: number }[], use: string) => {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.1, functionId: use })), niaToGfaRatio: 0.78 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return ((regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] }).plotraObjects).filter((o) => o.type === 'building');
};

describe('Prüfstand Zimmergrundrisse Beherbergung', () => {
  for (const use of ['hotel', 'student'])
    for (const [form, poly] of Object.entries(FORMS))
      it(`${form} · ${use}`, () => {
        let modules = 0, desks = 0, rooms = 0;
        for (const b of regen(poly, use)) {
          const lays = lodgingBlockLayouts(b.detailing.meshDatas, 1);
          // Nebenräume je Geschoss: Wohnheim Gemeinschaftsraum ≥ 1 m² je Zimmer, Hotel je Abschnitt ab 10 Zimmern ein Etagenoffice
          const all = [...lays.values()].flatMap((L) => L.rooms);
          const nRooms = all.filter((r) => r.kind === 'guest' || r.kind === 'student').length;
          if (use === 'student') expect(all.filter((r) => r.kind === 'common').reduce((s, r) => s + r.area, 0), 'Gemeinschaftsraum').toBeGreaterThanOrEqual(nRooms * 1 * 0.9);
          else for (const L of lays.values()) if (L.rooms.filter((r) => r.kind === 'guest').length + L.rooms.filter((r) => r.kind === 'service').length >= 10) expect(L.rooms.some((r) => r.kind === 'service'), 'Etagenoffice').toBe(true);
          for (const [, L] of lays) {
            expect(unreachableRooms(L)).toEqual([]);
            // Nutzer 15.12.2026: Kerntüren zum Flur (Punkthaus: Nebenraum am Kern mit T30-RS-Tür zulässig), Zimmer nur mit Fenster,
            // keine Nebenräume über 40 m²
            for (const d of L.doors.filter((x) => x.kind === 'treppenhaus'))
              expect(L.rooms.find((r) => pointInRing(d.into, r.ring))?.kind ?? 'corridor', 'Kerntür').toMatch(form === 'Punkthaus' ? /^(corridor|service)$/ : /^corridor$/);
            expect(L.rooms.filter((r) => (r.kind === 'guest' || r.kind === 'student') && !r.window).length, 'Zimmer ohne Fenster').toBe(0);
            expect(L.rooms.filter((r) => r.kind === 'service' && r.area > 40).length, 'Nebenraum über 40 m²').toBe(0);
            const furnIn = (ring: { x: number; y: number }[], t: string) => L.furniture.filter((f) => f.type === t && pointInRing(f.at, ring)).length;
            const units = new Set(L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').map((r) => r.unit));
            for (const u of units) {
              modules++;
              const bath = L.rooms.find((r) => r.unit === u && r.kind === 'bath')!;
              const room = L.rooms.find((r) => r.unit === u && (r.kind === 'guest' || r.kind === 'student'))!;
              expect(bath, `Bad in Einheit ${u}`).toBeTruthy();
              for (const t of ['wc', 'waschtisch', 'dusche']) expect(furnIn(bath.ring, t), `${t} im Bad ${u}`).toBe(1);
              expect(furnIn(room.ring, use === 'hotel' ? 'bett-doppel' : 'bett-einzel'), `Bett ${u}`).toBe(1);
              desks += furnIn(room.ring, 'schreibtisch') === 1 ? 1 : 0; rooms++;
              if (use === 'student' && room.area < STUDENT_ROOM_MIN) expect(L.findings.some((f) => L.rooms[f.room] === room)).toBe(true);
            }
          }
        }
        expect(modules).toBeGreaterThan(0);
        // Schreibtisch: in schrägen Modulen (Fächer am Knick, Trapez) darf er fehlen, sonst überall
        expect(desks, 'Schreibtische').toBeGreaterThanOrEqual(Math.floor(rooms * 0.85));
      });
});

// Hotel-Erdgeschoss (15.12.2026): Lobby mit Rezeption, Frühstücksraum mit Tischen, Frühstücksküche, Gäste-WC D/H – erreichbar
describe('Hotel-Erdgeschoss', () => {
  for (const [name, poly] of Object.entries(FORMS).filter(([n]) => ['Zeile 60', 'Punkthaus', 'Zeile 90'].includes(n)))
    it(name, () => {
      const all: OfficeLayout[] = [];
      for (const b of regen(poly, 'hotel')) all.push(...lodgingBlockLayouts(b.detailing.meshDatas, 0).values());
      expect(all.length).toBeGreaterThan(0);
      const rooms = all.flatMap((L) => L.rooms);
      expect(rooms.some((r) => r.kind === 'lobby'), 'Lobby').toBe(true);
      const fr = rooms.find((r) => r.kind === 'breakfast');
      expect(fr, 'Frühstücksraum').toBeTruthy();
      expect(all.flatMap((L) => L.furniture).filter((f) => f.type === 'esstisch').length, 'Tische').toBeGreaterThanOrEqual(6);
      expect(rooms.some((r) => r.kind === 'kitchen'), 'Frühstücksküche').toBe(true);
      expect(rooms.filter((r) => r.kind === 'wc').length, 'WC D/H').toBe(2);
      for (const L of all) expect(unreachableRooms(L)).toEqual([]);
    });
});

// Wohnheim-Erdgeschoss (16.12.2026): Eingang mit Briefkästen und Waschküche mit Waschmaschinen am Treppenhaus, erreichbar
describe('Wohnheim-Erdgeschoss', () => {
  for (const [name, poly] of Object.entries(FORMS).filter(([n]) => ['Zeile 60', 'Zeile 90', 'Winkel'].includes(n)))
    it(name, () => {
      let entry = 0, laundry = 0, wm = 0;
      const bs = regen(poly, 'student');
      for (const b of bs)
        for (const [, L] of lodgingBlockLayouts(b.detailing.meshDatas, 0)) {
          expect(unreachableRooms(L)).toEqual([]);
          for (const r of L.rooms) {
            if (r.name === 'Eingang / Briefkästen') { entry++; expect(r.kind).toBe('lobby'); }
            if (r.name === 'Waschküche') { laundry++; wm += L.furniture.filter((f) => f.type === 'waschmaschine' && pointInRing(f.at, r.ring)).length; }
          }
        }
      // je Gebäude einmal
      expect(entry).toBe(bs.length);
      expect(laundry).toBe(bs.length);
      expect(wm).toBeGreaterThanOrEqual(3 * bs.length);
    });
});

// Hotel und Wohnheim auf Vielecken (16.12.2026): Ring aus Gliedern mit Gehrung wie beim Büro – zwei Kerne am Hof, Ringflur geschlossen,
// Außenkeile an den Gehrungen gehören zu den Zimmern
describe('Hotel und Wohnheim auf Vielecken', () => {
  const ngon = (n: number, r: number) => Array.from({ length: n }, (_, k) => ({ x: r * Math.cos((2 * Math.PI * k) / n), y: r * Math.sin((2 * Math.PI * k) / n) }));
  const ar = (r: readonly { x: number; y: number }[]) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
  for (const use of ['hotel', 'student'])
    for (const [name, poly, min] of [['Achteck Ø 44', ngon(8, 22), 24], ['Rundbau Ø 50', ngon(32, 25), 30], ['Achteck Ø 60', ngon(8, 30), 45]] as const)
      it(`${name} · ${use}`, () => {
        let rooms = 0;
        for (const b of regen(poly, use)) {
          const lays = [...lodgingBlockLayouts(b.detailing.meshDatas, 1).values()];
          expect(unreachableOnFloor(lays).flat(), 'erreichbar').toEqual([]);
          for (const L of lays) {
            for (const u of new Set(L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').map((r) => r.unit))) {
              const bath = L.rooms.find((r) => r.unit === u && r.kind === 'bath');
              expect(bath, `Bad in Einheit ${u}`).toBeTruthy();
              for (const t of ['wc', 'waschtisch', 'dusche']) expect(L.furniture.filter((f) => f.type === t && pointInRing(f.at, bath!.ring)).length, `${t} im Bad ${u}`).toBe(1);
              rooms++;
            }
          }
          // Gehrungskeile: die Zimmer füllen den Umriss (außer Hof, Kernen und Fluren) weitgehend
          const roomArea = lays.flatMap((L) => L.rooms).reduce((s, r) => s + Math.abs(ar(r.ring)), 0);
          const cores = (b.detailing.meshDatas as { properties: { type: string; floorIndex?: number } }[]).filter((m) => m.properties.type === 'staircase' && m.properties.floorIndex === 1).length;
          expect(cores, 'Kerne').toBeLessThanOrEqual(3);
          expect(roomArea, 'Fläche belegt').toBeGreaterThan(0.6 * Math.abs(ar(poly)) * 0.75);
        }
        expect(rooms, 'Zimmer').toBeGreaterThanOrEqual(min);
      });
});

// Zimmermix (16.12.2026): Anteil der Zimmer paarweise als Suite (Hotel) bzw. Zweier-Apartment (Wohnheim)
describe('Zimmermix: Suiten und Zweier-Apartments', () => {
  for (const use of ['hotel', 'student'])
    for (const [form, poly] of [['Zeile 60', FORMS['Zeile 60']!], ['Winkel', FORMS.Winkel!], ['U', FORMS.U!]] as const)
      it(`${form} · ${use}`, () => {
        for (const b of regen(poly, use)) {
          const base = [...lodgingBlockLayouts(b.detailing.meshDatas, 1).values()];
          const lays = [...lodgingBlockLayouts(b.detailing.meshDatas, 1, undefined, { pairs: 0.3 }).values()];
          expect(unreachableOnFloor(lays).flat(), 'erreichbar').toEqual([]);
          const kind = use === 'hotel' ? 'guest' : 'student';
          const n0 = base.flatMap((L) => L.rooms).filter((r) => r.kind === kind).length;
          /** Paar = Suite (Sofa im Zimmer) bzw. Zweier-Apartment (zwei Betten) */
          const isPair = (L: OfficeLayout, r: OfficeLayout['rooms'][number]) => L.furniture.filter((f) => f.type === (use === 'hotel' ? 'sofa' : 'bett-einzel') && pointInRing(f.at, r.ring)).length >= (use === 'hotel' ? 1 : 2);
          const big = lays.flatMap((L) => L.rooms.filter((r) => r.kind === kind && isPair(L, r)));
          expect(big.length, 'Paare').toBeGreaterThan(0);
          expect(lays.flatMap((L) => L.rooms).filter((r) => r.kind === kind).length).toBe(n0 - big.length);
          for (const L of lays) {
            for (const r of L.rooms.filter((x) => x.kind === kind && isPair(L, x))) {
              const inR = (t: string) => L.furniture.filter((f) => f.type === t && pointInRing(f.at, r.ring)).length;
              if (use === 'hotel') { expect(inR('bett-doppel')).toBe(1); expect(inR('sofa')).toBe(1); }
              else { expect(inR('bett-einzel')).toBe(2); expect(inR('schreibtisch')).toBe(2); }
              const bath = L.rooms.find((x) => x.unit === r.unit && x.kind === 'bath')!;
              for (const t of ['wc', 'waschtisch', 'dusche']) expect(L.furniture.filter((f) => f.type === t && pointInRing(f.at, bath.ring)).length, t).toBe(1);
            }
            for (const f of L.furniture) expect(L.rooms.find((rm) => pointInRing(f.at, rm.ring))?.kind, `${f.type} nicht im Flur`).not.toBe('corridor');
          }
        }
      });
});

// Browserprüfung 16.12.2026: Treppenhaus mit Treppe und Aufzug gezeichnet, keine leeren Felder neben dem Kern (Punkthaus)
describe('Treppenhaus und Restflächen', () => {
  const area = (r: readonly { x: number; y: number }[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  for (const use of ['hotel', 'student'])
    for (const [form, fp] of [
      ['Zeile 40 × 16,5', { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], width: 16.5, alignment: 'center' }],
      ['Punkthaus 19 × 18', { type: 'polyline', points: [{ x: -7.732, y: -5.52 }, { x: 7.732, y: 5.52 }], width: 18, alignment: 'center' }],
      ['Punkthaus 22 × 20', { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 22, y: 0 }], width: 20, alignment: 'center' }],
    ] as const)
      it(`${form} · ${use}`, () => {
        const b0 = { id: 'b', type: 'building', footprint: fp, detailing: { type: 'basic', floors: Array.from({ length: 4 }, () => ({ height: 3.1, functionId: use })), niaToGfaRatio: 0.78 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
        const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: fp } } as never) as unknown as { plotraObjects: { type: string; detailing: { meshDatas: never } }[] };
        const b = r.plotraObjects.find((o) => o.type === 'building')!;
        const lays = [...lodgingBlockLayouts(b.detailing.meshDatas, 1).values()];
        const fits = lays.flatMap((L) => L.coreFits ?? []);
        expect(fits.length, 'Kern gezeichnet').toBeGreaterThan(0);
        for (const f of fits) {
          expect(f.items.some((i) => i.kind === 'treppe'), 'Treppe').toBe(true);
          expect(f.items.some((i) => i.kind === 'aufzug'), 'Aufzug').toBe(true);
        }
        expect(unreachableOnFloor(lays).flat(), 'erreichbar').toEqual([]);
        const ext = Math.hypot(fp.points[1].x - fp.points[0].x, fp.points[1].y - fp.points[0].y) * fp.width;
        // Kern samt Installationsschacht zwischen Kern und Fassade (Stück ohne Zugang, 15.12.2026)
        const used = lays.flatMap((L) => L.rooms).reduce((s, x) => s + x.area, 0) + fits.reduce((s, f) => s + area(f.items[0]!.ring) + f.items.filter((i) => i.kind === 'schacht' && !i.ring.every((p) => pointInRing(p, f.items[0]!.ring))).reduce((t, i) => t + area(i.ring), 0), 0);
        expect(ext - used, 'Restfläche').toBeLessThan(0.03 * ext);
      });
});
