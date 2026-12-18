/**
 * Zimmergrundrisse der Beherbergung (Dok. 121 N1 → Ausbau wie Büro N3, 15.12.2026): aus den Zimmermodulen des Generators (Raum-Meshes
 * 'Room' | 'Room-BF' | 'Service' mit `corridorDir`, Flur 'Corridor' bzw. Laubengang 'gallery', Kerne) je Abschnitt ein Grundriss im
 * Format des Büros (OfficeLayout) – derselbe Editor, dieselbe DXF/IFC-Ausgabe (officeVariant in der Web-App).
 *
 * Zimmertypen (Dok. 121 §2.1/§2.2, Dok. 123 §5):
 * - Hotel-Regelzimmer (Achse 3,60 m): Bad 1,90 × 2,40 m am Flur (Schacht der Nachbarzimmer Rücken an Rücken, Module gespiegelt), daneben
 *   Vorraum mit Garderobenschrank; Zimmer mit Doppelbett 1,60 × 2,00 (Kopf an der Trennwand), Schreibtisch und Sessel am Fenster.
 * - Hotel barrierefrei (Achse 4,40 m, ≥ 10 % je Geschoss, MBeVO § 12 / DIN 18040-2): Bad 2,40 × 2,65 m (Bewegungsfläche 1,50 × 1,50,
 *   bodengleiche Dusche), Vorraum ohne Einbauten ≥ 1,50 m breit, Bett mit 1,50 m an einer Längsseite, Tür 1,01 m (lichte 0,90 m).
 * - Wohnheim-Apartment (Achse 3,45 m, ≥ 12 m², BW VwV StuWo / Bayern JWR 2027): Sanitärzelle 1,65 × 2,20 m, Pantryküche im Vorraum,
 *   Einzelbett längs der Badwand, Schreibtisch am Fenster, Kleiderschrank.
 * - Reststücke: Hotel → Etagenoffice (Regal), Wohnheim → Gemeinschaftsraum mit Küche und Esstisch (≈ 1 m² je Bewohner).
 */
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { clipPolygon } from './geometry.js';
import { convexHull } from './adoptFloorplan.js';
import { compactCoreFit, hochhausCoreFit, pairedStairEnd, officeCoreFit, podestFitToward, stairOnAnnex, type OfficeCoreFit } from './officeCore.js';
import { boxQuads, clipToOutline, isHochhausMeshes, fitFurniture, placeAlongWalls, planarWalls, openAnnexEdges, smokeSections, pointInRing, type MeshLike, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeRoomFinding, type OfficeWindow, type V } from './officeRooms.js';
import { CORE_LOBBY_UNIT } from './office.js';
import { ringPlanLayout, simplify } from './ringPlan.js';

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const areaOf = (r: readonly V[]) => Math.abs(r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]!), 0)) / 2;
const centroid = (r: readonly V[]): V => mul(r.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / r.length);
const mpArea = (mp: MultiPolygon) => mp.reduce((t, poly) => t + poly.reduce((u, ring, k) => { let a = 0; for (let i = 0; i < ring.length - 1; i++) a += ring[i]![0] * ring[i + 1]![1] - ring[i + 1]![0] * ring[i]![1]; return u + (k ? -1 : 1) * Math.abs(a) / 2; }, 0), 0);
const ccw = (r: V[]): V[] => (r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]!), 0) < 0 ? [...r].reverse() : r);

/** halbe Wanddicken: Trennwand/Flurwand, Fassade */
const T2 = 0.1;
const TF = 0.175;
const DOOR = 0.885;
const DOOR_BF = 1.01;
const CORE_DOOR = 1.01;

export type LodgingRoomType = 'hotel' | 'hotel-bf' | 'student' | 'student-bf' | 'service' | 'hotel-suite' | 'student-double';
/** Bad am Flur: Achsbreite × Tiefe (m) je Zimmertyp */
export const LODGING_BATH: Record<Exclude<LodgingRoomType, 'service'>, { w: number; d: number }> = {
  hotel: { w: 1.9, d: 2.4 },
  'hotel-bf': { w: 2.4, d: 2.65 },
  student: { w: 1.65, d: 2.2 },
  'student-bf': { w: 2.3, d: 2.5 },
  // Zimmermix (16.12.2026): Suite bzw. Zweier-Apartment aus zwei Regelachsen, Bad wie das Regelzimmer, etwas breiter
  'hotel-suite': { w: 2.2, d: 2.4 },
  'student-double': { w: 1.9, d: 2.2 },
};
/** Mindestfläche Wohnheimzimmer (BW VwV StuWo Nr. 6.3; Dok. 123) */
export const STUDENT_ROOM_MIN = 12;
/** Mindestfläche Hotelzimmer ohne Bad (Richtwert Deutsche Hotelklassifizierung, Doppelzimmer ab 3 Sterne ≈ 14 m² mit Bad; Dok. 123) */
export const HOTEL_ROOM_MIN = 12;

interface Frame { o: V; ex: V; n: V; W: number; D: number }
const at = (f: Frame, u: number, v: number): V => add(f.o, add(mul(f.ex, u), mul(f.n, v)));

/** Rahmen eines Moduls: Flurkante (Normale nach außen am nächsten zu `toward`) als u-Achse, v ins Zimmer */
function frameOf(quad: readonly V[], toward: V): Frame | null {
  const q = ccw([...quad]);
  let best = -1, bk = -1;
  for (let k = 0; k < q.length; k++) {
    const a = q[k]!, b = q[(k + 1) % q.length]!;
    const d = sub(b, a), L = len(d);
    if (L < 1e-6) continue;
    const out = { x: d.y / L, y: -d.x / L };
    const s = dot(out, toward);
    if (s > best) { best = s; bk = k; }
  }
  if (bk < 0) return null;
  const a = q[bk]!, b = q[(bk + 1) % q.length]!;
  const L = len(sub(b, a));
  const ex = mul(sub(b, a), 1 / L);
  const n = { x: -ex.y, y: ex.x };
  const D = Math.max(...q.map((p) => dot(sub(p, a), n)));
  return { o: a, ex, n, W: L, D };
}

/** Ring ohne doppelte und kollineare Punkte (Vereinigungen aus polygon-clipping) */
function dropCollinear(r: readonly V[]): V[] {
  let out = r.filter((p, i) => len(sub(p, r[(i + 1) % r.length]!)) > 1e-4);
  for (let changed = true; changed && out.length > 3; ) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]!, b = out[i]!, c = out[(i + 1) % out.length]!;
      if (Math.abs(cross(sub(b, a), sub(c, b))) < 2e-3 * len(sub(b, a)) * len(sub(c, b))) { out = out.filter((_, j) => j !== i); changed = true; break; }
    }
  }
  return out;
}

/** Viereck rechtwinklig (alle Ecken 90° ± 1°) */
const isRect = (q: readonly V[]) => q.length === 4 && q.every((p, k) => {
  const a = sub(q[(k + 1) % 4]!, p), b = sub(q[(k + 3) % 4]!, p);
  return Math.abs(dot(a, b)) < 0.02 * len(a) * len(b);
});

/**
 * Zimmerreihe an einer Gehrung neu legen (Nutzer 16.12.2026, Hotel-Winkel): Der Abschnitt wird rechteckig geplant und auf den
 * letzten Metern geschert (mitre.ts) – die Zimmerwände fächern auf, es entstehen spitze Keile. Hier laufen die Module im Raster der
 * geraden Zimmer der Reihe weiter, rechtwinklig, und enden an der Gehrungslinie; ein Reststück unter halber Zimmerfläche geht im
 * Nachbarmodul auf (Eckzimmer bzw. Nebenraum), Flure bleiben.
 */
function regridMitre(mods: Module[], gfa: ReadonlyMap<number, V[][]>, blockers: ReadonlyMap<number, V[][]>, halls: ReadonlyMap<number, V[][]>): void {
  const byRow = new Map<string, Module[]>();
  for (const m of mods) {
    // dunkle Eckfelder und Zimmer aus der Struktur (restructureLodging, Enden an Fassaden schräg) teilt die Gehrung nicht neu
    if (m.dark || m.fixed) continue;
    const key = `${m.block}:${Math.round(Math.atan2(m.toward.y, m.toward.x) * 20)}`;
    byRow.set(key, [...(byRow.get(key) ?? []), m]);
  }
  for (const row of byRow.values()) {
    const env0 = gfa.get(row[0]!.block);
    if (!env0?.length) continue;
    const env = convexHull(env0.flat());
    if (env.length < 3) continue;
    const rects = row.filter((m) => isRect(m.quad));
    const skew = row.filter((m) => !isRect(m.quad) && !m.frame);
    if (!rects.length || !skew.length) continue;
    const f = frameOf(rects[0]!.quad, rects[0]!.toward);
    if (!f) continue;
    const uOf = (q: readonly V[]) => q.map((p) => dot(sub(p, f.o), f.ex));
    const vOf = (q: readonly V[]) => q.map((p) => dot(sub(p, f.o), f.n));
    // nur Reihen derselben Flucht (gleiche Tiefe, gleiche Flurkante)
    if (rects.some((m) => Math.abs(Math.min(...vOf(m.quad))) > 0.05 || Math.abs(Math.max(...vOf(m.quad)) - f.D) > 0.05)) continue;
    const P = (u: number, v: number) => add(f.o, add(mul(f.ex, u), mul(f.n, v)));
    const cu = (m: Module) => { const us = uOf(m.quad); return (Math.min(...us) + Math.max(...us)) / 2; };
    for (const dir of [1, -1] as const) {
      // geschertes Ende: die schrägen Module am Reihenende (ab dem letzten rechtwinkligen), der Rest der Reihe bleibt
      const sorted = [...row].sort((a, b) => dir * (cu(b) - cu(a)));
      const end: Module[] = [];
      for (const m of sorted) { if (isRect(m.quad) || m.frame) break; end.push(m); }
      end.reverse();
      const rest = row.filter((m) => !end.includes(m));
      if (!end.length || !rest.length) continue;
      // Beginn: hinter dem letzten übrigen Modul, Kern bzw. Flurstück im Zimmerband (ein Kern zwischen Reihe und Gehrung bleibt frei)
      const c0 = (dir > 0 ? Math.min : Math.max)(...end.flatMap((m) => m.quad.filter((p) => dot(sub(p, f.o), f.n) < 0.3).map((p) => dot(sub(p, f.o), f.ex))));
      const inBand = (blockers.get(row[0]!.block) ?? []).flatMap((q) => q.filter((p) => { const v = dot(sub(p, f.o), f.n); return v > 0.05 && v < f.D - 0.05; }).map((p) => dot(sub(p, f.o), f.ex)))
        .filter((x) => dir * (x - c0) < 0.3);
      // nie vor dem Anfang der gescherten Module (dort liegen Kern, Umgehungsflur oder ein anderes Modul)
      const rU = (dir > 0 ? Math.max : Math.min)(...rest.flatMap((m) => uOf(m.quad)), ...inBand, c0 - dir * 0.3);
      // Achsmaß der Regelzimmer der Reihe (Median), barrierefreie Module behalten ihre Breite
      const ws = rects.filter((m) => m.kind === 'Room').map((m) => frameOf(m.quad, m.toward)?.W ?? f.W).sort((a, b) => a - b);
      const wRoom = ws.length ? ws[Math.floor(ws.length / 2)]! : f.W;
      const widths = end.map((m) => (m.kind === 'Room-BF' ? Math.max(wRoom, frameOf(m.quad, m.toward)?.W ?? wRoom) : wRoom));
      const pieces: { m: Module; u0: number; u1: number; q: V[] }[] = [];
      let u = rU;
      const clipAt = (a: number, b: number) => {
        const lo = Math.min(a, b), hi = Math.max(a, b);
        return clipPolygon(ccw([P(lo, 0), P(hi, 0), P(hi, f.D), P(lo, f.D)]), ccw([...env]));
      };
      const ring = (q: readonly V[]) => [[...q.map((p) => [p.x, p.y] as [number, number]), [q[0]!.x, q[0]!.y] as [number, number]]];
      const ov = (a: readonly V[], b: readonly V[]) => polygonClipping.intersection(ring(a) as never, ring(b) as never).reduce((t, poly) => t + poly.reduce((u, r, k) => u + (k ? -1 : 1) * areaOf(r.map(([x, y]) => ({ x, y }))), 0), 0);
      const bandBlockers = (blockers.get(row[0]!.block) ?? []).filter((q) => q.some((p) => { const v = dot(sub(p, f.o), f.n); return v > 0.05 && v < f.D - 0.05; }));
      /** Stück ohne die Kerne im Band (Kern im Scherbereich: schräge Kernwand, das Zimmer folgt ihr) */
      const cut = (q: V[]): V[] => {
        if (q.length < 3) return q;
        const hit = bandBlockers.filter((b) => ov(q, b) > 0.05);
        if (!hit.length) return q;
        const d = polygonClipping.difference(ring(q) as never, ...hit.map((b) => ring(b) as never));
        const best = d.map((poly) => poly[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).sort((a, b) => areaOf(b) - areaOf(a))[0];
        return best && best.length >= 3 ? best : [];
      };
      for (let k = 0; k < end.length + 3; k++) {
        const w = widths[Math.min(k, widths.length - 1)]!;
        const q = cut(clipAt(u, u + dir * w));
        if (q.length < 3 || areaOf(q) < 0.3) break;
        pieces.push({ m: end[Math.min(k, end.length - 1)]!, u0: u, u1: u + dir * w, q });
        u += dir * w;
      }
      if (!pieces.length) continue;
      // Reststück im Nachbarmodul aufgehen lassen: unter halber Zimmerfläche, an der Außenseite der Ecke (Fassade länger als die
      // Flurkante) unter 80 % – dort wird das Nachbarmodul ein Eckzimmer; innen bleibt der Keil Nebenraum (Etagenoffice, Lager)
      const edgeLen = (q: V[], v: number) => { const us = q.filter((p) => Math.abs(dot(sub(p, f.o), f.n) - v) < 0.05).map((p) => dot(sub(p, f.o), f.ex)); return us.length >= 2 ? Math.max(...us) - Math.min(...us) : 0; };
      // … ebenso ein Stück ohne Flurkante für die Tür (Spitze am Flur)
      const small = (q: V[]) => edgeLen(q, 0) < 1.5 || areaOf(q) < (edgeLen(q, f.D) > edgeLen(q, 0) + 0.3 ? 0.8 : 0.5) * wRoom * f.D;
      while (pieces.length >= 2 && small(pieces[pieces.length - 1]!.q)) {
        const last = pieces.pop()!, prev = pieces[pieces.length - 1]!;
        prev.u1 = last.u1;
        prev.q = cut(clipAt(prev.u0, prev.u1));
      }
      const used = new Set<Module>();
      const next: Module[] = pieces.map((p) => {
        const kind = used.has(p.m) ? 'Room' : p.m.kind;
        used.add(p.m);
        const corner = kind === 'Room' && areaOf(p.q) >= 1.4 * wRoom * f.D;
        return { ...p.m, kind, quad: p.q.map(rp), ...(corner ? { corner: true } : {}) };
      });
      // Sicherung: kein neues Modul darf ein übriges Modul, einen Kern oder ein Flurstück im Zimmerband überdecken (sonst bleibt das Ende)
      const others = [...rest.map((m) => m.quad), ...bandBlockers];
      if (next.some((m) => others.some((o) => ov(m.quad, o) > 0.2))) continue;
      // … und jedes neue Modul muss am Flur liegen (mindestens eine Türbreite), sonst bleibt das Ende
      const hq = halls.get(row[0]!.block) ?? [];
      const atHall = (m: Module) => {
        let n = 0;
        const us = uOf(m.quad);
        for (let x = Math.min(...us) + 0.1; x <= Math.max(...us) - 0.1; x += 0.1) if (hq.some((h) => pointInRing(P(x, -0.3), h)) && pointInRing(P(x, 0.3), m.quad)) n++;
        return n >= 9;
      };
      if (!next.every(atHall)) continue;
      for (const m of end) mods.splice(mods.indexOf(m), 1);
      mods.push(...next);
    }
  }
}

interface Module { quad: V[]; kind: 'Room' | 'Room-BF' | 'Service'; use: string; toward: V; unit: number; block: number; /** Eckzimmer an der Gehrung (regridMitre): Suite bzw. Zweier-Apartment */ corner?: boolean; /** ohne Fenster (verdeckte Strecke am Querflur) */ dark?: boolean; /** Rahmen (Flurkante, Tiefe) aus diesem Viereck statt aus dem Modul – Eckzimmer am Knick: das Eckfeld hängt als Überstand an */ frame?: V[]; /** aus der Struktur geteilt (restructureLodging): keine Gehrungs-Neuteilung */ fixed?: boolean; /** an der gekappten Spitze beschnitten (cornerCut.ts): ein Raum genau im Modul */ cut?: boolean; /** Staffelgeschoss: zwei zu flache Zimmer zu einer Suite (Bad am Flur, Bett quer daneben) */ flat?: boolean; /** zu flaches Zimmer vor der Zusammenlegung */ wasRoom?: boolean }

/**
 * Grundriss eines Zimmermoduls: Räume (Ringe), Türen, Fenster, Möbel. `mirror` legt das Bad an das Ende u = W (Nachbarmodule gespiegelt,
 * Bäder Rücken an Rücken). `facade`: die Kante v = D ist Fassade (Fenster).
 */
export function lodgingModule(f: Frame, type: LodgingRoomType, mirror: boolean, unit: number, facade: boolean, noPantry = false): { rooms: OfficeRoom[]; doors: OfficeDoor[]; windows: OfficeWindow[]; furniture: OfficeFurniture[]; findings: OfficeRoomFinding[] } {
  const { W, D } = f;
  const U = (u: number) => (mirror ? W - u : u);
  const P = (u: number, v: number) => rp(at(f, U(u), v));
  const ring = (pts: [number, number][]) => { const r = pts.map(([u, v]) => P(u, v)); return mirror ? r.reverse() : r; };
  const exM = mirror ? mul(f.ex, -1) : f.ex;
  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const findings: OfficeRoomFinding[] = [];
  /** Möbel: Mitte der Rückseite (u, v), Tiefe in Richtung dep (Rahmenvektor), Breite w längs, Tiefe d */
  const put = (type: string, u: number, v: number, dep: V, w: number, d: number) => {
    const back = P(u, v);
    const dir = { x: dep.y, y: -dep.x };
    furniture.push({ type, back, rotation: r4((Math.atan2(dir.y, dir.x) * 180) / Math.PI), w, d, at: rp(add(back, mul(dep, d / 2))) });
  };
  const inU = exM, outU = mul(exM, -1), inV = f.n, outV = mul(f.n, -1);
  const vf = D - TF; // Innenkante Fassade
  if (facade) windows.push({ at: P(W / 2, D), dir: f.ex, width: r4(Math.max(0.9, W - 0.9)) });

  if (type === 'service') {
    // Etagenoffice; der Aufrufer macht im Wohnheim daraus den Gemeinschaftsraum
    rooms.push({ ring: ring([[0, 0], [W, 0], [W, D], [0, D]]), kind: 'service', unit, workplaces: 0, area: r4(W * D), window: facade });
    doors.push({ at: P(W / 2, 0), dir: f.ex, width: DOOR, into: P(W / 2, 1), kind: 'innen' });
    if (W >= 1.6) put('regal', T2, D / 2, inU, Math.min(2.0, D - 1.5), 0.4);
    return { rooms, doors, windows, furniture, findings };
  }
  const bf = type === 'hotel-bf' || type === 'student-bf';
  const student = type === 'student' || type === 'student-bf' || type === 'student-double';
  const pair = type === 'hotel-suite' || type === 'student-double';
  const bath = LODGING_BATH[type];
  // flache Suite (Staffelgeschoss, zwei Achsen, 3,7–4,8 m tief): Bad voll tief am Flur, Wohn-/Schlafraum quer daneben
  const flat = pair && W >= 5.2 && D < bath.d + 2.4 && D >= bath.d + 1.5;
  const bw = Math.min(bath.w, W - (bf ? 1.6 : 1.1));
  const bd = flat ? bath.d : Math.min(bath.d, D - 2.8);
  rooms.push({ ring: ring([[0, 0], [bw, 0], [bw, bd], [0, bd]]), kind: 'bath', unit, workplaces: 0, area: r4(bw * bd), window: false });
  const main = ring([[bw, 0], [W, 0], [W, D], [0, D], [0, bd], [bw, bd]]);
  // Name je Zimmerart (Plan-Beschriftung, Soll-Ist des Raumprogramms): Standardzimmer ohne Namen (Beschriftung aus der Art)
  const roomName = type === 'hotel-suite' ? 'Suite' : type === 'student-double' ? 'Zweier-Apartment' : type === 'hotel-bf' ? 'Hotelzimmer barrierefrei' : type === 'student-bf' ? 'Apartment barrierefrei' : undefined;
  rooms.push({ ring: main, kind: student ? 'student' : 'guest', unit, workplaces: 0, area: r4(areaOf(main)), window: facade, ...(roomName ? { name: roomName } : {}) });
  // Zimmertür in der Mitte des Vorraums, Badtür in der Badwand zum Vorraum
  // Wohnheim mit Pantry (Nutzer 18.12.2026: „Küche kollidiert mit Tür. Tür verschieben und Küche bis an die Wand“): Tür an die
  // Badwand, die Küchenzeile gegenüber läuft von der Flurwand bis zum Zimmer
  const pantryHere = student && !noPantry && !flat && W - T2 - bw - 0.05 - 0.6 >= (bf ? 1.5 : 0.9);
  const dw = bf ? DOOR_BF : DOOR;
  // Platz für die Küchenzeile neben der Tür (Tiefe 0,55–0,60 m; schmale Achse 3,23 m: 0,545 m)
  const pantryD = pantryHere ? Math.min(0.6, W - T2 - (bw + 0.05 + dw)) : 0;
  const pantryAtWall = pantryHere && pantryD >= 0.5;
  const ue = flat ? bw + 0.75 : pantryAtWall ? bw + 0.05 + dw / 2 : (bw + W) / 2;
  doors.push({ at: P(ue, 0), dir: f.ex, width: bf ? DOOR_BF : DOOR, into: P(ue, 1), kind: 'innen' });
  const vdb = Math.min(bd - 0.55, Math.max(0.65, bd - 1.1));
  doors.push({ at: P(bw, vdb), dir: f.n, width: bf ? DOOR_BF : 0.76, into: P(bw / 2, bd / 2), kind: 'innen' });
  // Bad: Dusche in der hinteren Ecke an der Trennwand, WC und Waschtisch an der Trennwand zur Tür hin
  const bi = bd - 0.05; // Innenkante Badwand zum Zimmer
  const sh = bf ? Math.min(1.5, bw - 0.25) : student ? 0.8 : 0.9;
  put('dusche', T2 + sh / 2, bi, outV, sh, sh);
  put('wc', T2, bi - sh - 0.45, inU, 0.4, 0.6);
  if (bi - sh - 0.9 - 0.6 >= T2 - 0.05) put('waschtisch', T2, Math.max(T2 + 0.3, bi - sh - 0.9 - 0.3), inU, 0.6, 0.45);
  else put('waschtisch', bw - 0.05, bi - 0.35, outU, 0.6, 0.45);
  // Vorraum: Garderobe (Hotel) bzw. Pantryküche (Wohnheim) an der Trennwand gegenüber dem Bad – nicht im barrierefreien Vorraum
  const entryW = W - T2 - bw - 0.05;
  if (flat) {
    // Vorraum gibt es nicht: Garderobe bzw. Pantry kommen unten zum Zimmer
  } else if (student && noPantry && !bf && entryW - 0.6 >= 0.9) {
    // Flurgemeinschaft: Garderobe statt Pantry (gekocht wird in der Gruppenküche)
    const sw = Math.min(1.2, bd - 0.6);
    put('kleiderschrank', W - T2, bd - 0.05 - sw / 2, outU, sw, 0.6);
  } else if (student && !noPantry && entryW - 0.6 >= (bf ? 1.5 : 0.9)) {
    if (pantryAtWall) {
      const kw = Math.min(2.1, bd - T2 - 0.05);
      put('kuechenzeile', W - T2, T2 + kw / 2, outU, kw, pantryD);
    } else {
      // zu schmal für Tür und Küche nebeneinander: Küche hinter dem Türschlag
      const kw = Math.min(1.5, bd - 0.3);
      put('kuechenzeile', W - T2, bd - 0.05 - kw / 2, outU, kw, 0.6);
    }
  } else if (!student && !bf && entryW - 0.6 >= 0.9) {
    const sw = Math.min(1.2, bd - 0.6);
    put('kleiderschrank', W - T2, bd - 0.05 - sw / 2, outU, sw, 0.6);
  }
  // Zimmer (v ∈ [bd, vf])
  const Dr = vf - bd;
  if (flat) {
    // Bett quer an der Stirnwand gegenüber dem Bad, Schrank in der Ecke am Flur, Schreibtisch am Fenster, vor dem Bad Sofa bzw. Pantry
    const vc = Math.min(vf - 1.1, Math.max(D / 2, 0.15 + 1.2 + 0.05 + 0.8));
    if (!student) {
      put('bett-doppel', W - T2, vc, outU, 1.6, 2.0);
      if (vc + 1.05 + 0.225 <= vf) put('nachttisch', W - T2, vc + 1.05, outU, 0.45, 0.4);
      put('kleiderschrank', W - T2, 0.15 + 0.6, outU, 1.2, 0.6);
      put('sofa', T2 + 1.0, vf, outV, 2.0, 0.85);
      put('schreibtisch', (bw + W - 2.1) / 2 + 0.3, vf, outV, 1.2, 0.6);
      put('stuhl', (bw + W - 2.1) / 2 + 0.3, vf - 0.95, inV, 0.45, 0.45);
    } else {
      // zwei Einzelbetten an der Stirnwand, eines am Flur, eines am Fenster; Pantry vor dem Bad, zwei Schreibtische am Fenster
      put('bett-einzel', W - T2, 0.15 + 0.45, outU, 0.9, 2.0);
      put('bett-einzel', W - T2, vf - 0.05 - 0.45, outU, 0.9, 2.0);
      put('kuechenzeile', T2 + Math.min(1.8, bw - 0.1) / 2, bd + 0.05, inV, Math.min(1.8, bw - 0.1), 0.6);
      for (const du of [bw + 0.9, bw + 2.3]) if (du + 0.6 <= W - 2.1 - 0.3) { put('schreibtisch', du, vf, outV, 1.2, 0.6); put('stuhl', du, vf - 0.95, inV, 0.45, 0.45); }
    }
  } else if (pair && W >= 5.2) {
    // Zimmermix (16.12.2026): zwei Achsen. Suite: Schlafbereich (Doppelbett 1,80, Schrank) auf der Badseite, Wohnbereich mit Sofa,
    // Couchtisch und Sessel am Fenster der anderen Hälfte, Schreibtisch. Zweier-Apartment (Wohnheim): zwei Einzelbetten und zwei
    // Schreibtische, gemeinsame Pantry – Bewegungsflächen wie im Regelzimmer
    const h = W / 2;
    if (!student) {
      const vc = bd + Math.max(1.0, Dr * 0.45);
      put('bett-doppel', T2, vc, inU, 1.8, 2.0);
      put('nachttisch', T2, vc - 1.2, inU, 0.45, 0.4);
      put('nachttisch', T2, vc + 1.2, inU, 0.45, 0.4);
      put('schreibtisch', h - 0.7, vf, outV, 1.2, 0.6);
      put('stuhl', h - 0.7, vf - 0.95, inV, 0.45, 0.45);
      put('sofa', W - T2, bd + Math.max(1.4, Dr * 0.55), outU, 2.0, 0.9);
      put('couchtisch', W - T2 - 1.5, bd + Math.max(1.4, Dr * 0.55), outU, 0.6, 0.6);
      put('sessel', W - T2 - 0.9, vf, outV, 0.8, 0.8);
    } else {
      put('bett-einzel', T2 + 0.45, bd + 0.05, inV, 0.9, 2.0);
      put('bett-einzel', W - T2 - 0.45, bd + 0.05, inV, 0.9, 2.0);
      put('schreibtisch', h - 0.7, vf, outV, 1.2, 0.6);
      put('stuhl', h - 0.7, vf - 0.95, inV, 0.45, 0.45);
      put('schreibtisch', h + 0.7, vf, outV, 1.2, 0.6);
      put('stuhl', h + 0.7, vf - 0.95, inV, 0.45, 0.45);
      if (areaOf(main) < 2 * STUDENT_ROOM_MIN * 0.75 - 1e-6) findings.push({ kind: 'roomArea', at: P(W / 2, bd + Dr / 2), room: 1 });
    }
  } else if (student) {
    // Einzelbett längs der Trennwand, Kopf an der Badwand; Schreibtisch am Fenster; Schrank gegenüber
    put('bett-einzel', T2 + 0.45, bd + 0.05, inV, 0.9, 2.0);
    put('schreibtisch', W - T2 - 0.7, vf, outV, 1.2, 0.6);
    put('stuhl', W - T2 - 0.7, vf - 0.95, inV, 0.45, 0.45);
    const kw = Math.min(1.0, Dr - 2.2);
    if (kw >= 0.8) put('kleiderschrank', W - T2, bd + 0.15 + kw / 2, outU, kw, 0.6);
    // Mindestfläche des Zimmers (ohne Bad)
    if (areaOf(main) < STUDENT_ROOM_MIN - 1e-6) findings.push({ kind: 'roomArea', at: P(W / 2, bd + Dr / 2), room: 1 });
  } else {
    // Doppelbett, Kopf an der Trennwand auf der Badseite; barrierefrei 1,50 m Bewegungsfläche zwischen Vorraum und Bett
    const vc = bf ? Math.min(bd + 1.5 + 0.8, vf - 1.0 - 0.8) : bd + Math.max(0.95, Dr * 0.45);
    put('bett-doppel', T2, vc, inU, 1.6, 2.0);
    put('schreibtisch', W - T2 - 0.65, vf, outV, 1.2, 0.6);
    put('stuhl', W - T2 - 0.65, vf - 0.95, inV, 0.45, 0.45);
    const armchair = W - 0.2 - 2.0 >= 0.9 + 0.8 || vf - (vc + 0.8) >= 0.95;
    if (armchair) put('sessel', T2 + 0.45, vf, outV, 0.8, 0.8);
    // Nachttische zu beiden Seiten des Betts, wo sie Platz haben (Möbelvergleich 15.12.2026: Regelzimmer ohne, Suite mit)
    if (!bf) {
      if (vc - 1.05 - 0.225 >= bd + 0.05) put('nachttisch', T2, vc - 1.05, inU, 0.45, 0.4);
     
      if (vc + 1.05 + 0.225 <= vf - (armchair ? 0.85 : 0.05)) put('nachttisch', T2, vc + 1.05, inU, 0.45, 0.4);
    }
    if (bf) put('kleiderschrank', W - T2, bd + 0.75, outU, 1.2, 0.6);
    // Vorraum zu schmal für den Schrank (Zimmer 3,1–3,5 m breit, Möbelvergleich 15.12.2026): flache Garderobe 0,4 m, Durchgang ≥ 0,65 m
    else if (!(entryW - 0.6 >= 0.9) && entryW - 0.4 >= 0.65) {
      const sw = Math.min(1.2, bd - 0.6);
      put('kleiderschrank', W - T2, bd - 0.05 - sw / 2, outU, sw, 0.4);
    }
    // Mindestfläche des Hotelzimmers (ohne Bad)
    if (areaOf(main) < HOTEL_ROOM_MIN - 1e-6) findings.push({ kind: 'roomArea', at: P(W / 2, bd + Dr / 2), room: 1 });
  }
  return { rooms, doors, windows, furniture, findings };
}

/** Zimmertyp eines Moduls */
export function lodgingRoomType(kind: Module['kind'], use: string): LodgingRoomType {
  if (kind === 'Service') return 'service';
  const student = use === 'student';
  return kind === 'Room-BF' ? (student ? 'student-bf' : 'hotel-bf') : student ? 'student' : 'hotel';
}

type LodgingMeshLike = MeshLike & { properties: MeshLike['properties'] & { corridorDir?: number } };

/**
 * Grundrisse eines Beherbergungsgeschosses je Abschnitt (Editor: je Abschnitt eine Variante). Leer, wenn das Geschoss keine Zimmermodule
 * hat (Lobby, andere Nutzung).
 */
/** Zimmermix eines Hauses (Gebäudeeigenschaft lodgingMix): Anteil der Zimmer, die paarweise zu Suiten bzw. Zweier-Apartments werden */
export interface LodgingMix {
  pairs?: number;
  /**
   * Wohnheim als Flurgemeinschaft (Gebäudeeigenschaft lodgingGroup, 15.12.2026): je `group` Zimmer (3–12) eine Gruppenküche mit Essplatz
   * in der Mitte der Gruppe; die Zimmer der Reihe haben dafür keine eigene Pantry (Garderobe im Vorraum)
   */
  group?: number;
}

/**
 * Flure eines angrenzenden Gebäudes desselben Verbunds (Winkel aus zwei Häusern, Nutzer 15.12.2026): dort endet der Flur nicht an
 * einer Außenwand, sondern läuft durch – `draw`: die Fugenwand mit Rauchschutztür gehört diesem Haus (sonst offene Kante)
 */
export interface LodgingAdjacent { quad: V[]; draw: boolean }
/** Flurflächen eines Hauses auf einem Geschoss (für `LodgingAdjacent` des Nachbarhauses) */
export function lodgingCorridorQuads(meshDatas: readonly LodgingMeshLike[], floor: number): V[][] {
  const lobby = meshDatas.some((m) => m.properties.type === 'room' && m.properties.floorIndex === floor && m.properties.unitTypeName === 'Lobby');
  const tpl = lobby ? Math.min(...meshDatas.filter((m) => m.properties.type === 'room' && m.properties.corridorDir !== undefined).map((m) => m.properties.floorIndex)) : floor;
  const f = Number.isFinite(tpl) ? tpl : floor;
  return meshDatas.filter((m) => m.properties.type === 'room' && m.properties.unitTypeName === 'Corridor' && !m.properties.officeForm && m.properties.floorIndex === f).flatMap((m) => boxQuads(m.mesh.positions));
}
/** Konvexes Viereck um d nach außen versetzen (Fuge zwischen zwei Häusern überbrücken) */
function growConvex(q: readonly V[], d: number): V[] {
  const c = ccw([...q]);
  const n = c.length;
  const lines = c.map((a, i) => { const b = c[(i + 1) % n]!; const e = mul(sub(b, a), 1 / Math.max(len(sub(b, a)), 1e-9)); const o = { x: e.y * d, y: -e.x * d }; return { p: add(a, o), e }; });
  return lines.map((l, i) => {
    const m = lines[(i + n - 1) % n]!;
    const den = cross(m.e, l.e);
    if (Math.abs(den) < 1e-9) return l.p;
    const t = cross(sub(l.p, m.p), l.e) / den;
    return add(m.p, mul(m.e, t));
  });
}
export function lodgingBlockLayouts(meshDatas: readonly LodgingMeshLike[], floor0: number, outline?: ReadonlyMap<number, readonly V[]>, mix?: LodgingMix, adjacent?: readonly LodgingAdjacent[]): Map<number, OfficeLayout> {
  const old = lodgingBlockLayoutsRiegel(meshDatas, floor0, outline, mix, adjacent);
  // Ringteilung (Dok. 124) für Vielecke mit Zentralkern; Staffelumriss, Zimmermix und anstoßende Häuser bleiben beim Riegelring
  if (outline?.size || mix?.group || (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PLOTRA_NO_RINGPLAN) return old;
  const ring = ringPlanOf(meshDatas, floor0, old, adjacent ?? [], mix?.pairs ?? 0);
  return ring ?? old;
}

/**
 * Mittelflur im Staffelgeschoss mittig (Nutzer 18.12.2026: „Flur muss mittiger liegen, damit die unteren Zimmer mehr Platz haben“ –
 * 2,50 m Rücksprung an einer Seite ließ dort 4,1 m tiefe Zimmer mit Küchenzeile vor dem Bad, gegenüber 7,3 m): springt eine Zimmerreihe
 * zurück und die gegenüberliegende nicht, rückt der Flur um den halben Verlust von der zurückgesetzten Seite weg – die flache Reihe
 * wächst, die tiefe gibt ab, beide behalten Bad und Zimmer. Kerne, Treppen und Aufzüge bleiben, wo sie in allen Geschossen sind.
 */
function centreStaffelCorridor(mods: Module[], corr: Map<number, V[][]>, outline: ReadonlyMap<number, readonly V[]>): void {
  for (const [bi, c] of outline) {
    const ms = mods.filter((m) => m.block === bi);
    if (!ms.length) continue;
    // gerade Zimmer der Reihen (Eck-, Dunkel- und Spitzenfelder wandern nur an ihren Flurpunkten mit)
    const info = ms.filter((m) => !m.dark && !m.corner && !m.cut && !m.frame).map((m) => {
      const f = frameOf(m.quad, m.toward);
      const q = clipToOutline(m.quad, c);
      const fc = q ? frameOf(q, m.toward) : null;
      return { m, f: f!, lost: f ? (fc ? f.D - fc.D : f.D) : 0, rect: !!f && m.quad.length === 4 && Math.abs(areaOf(m.quad) - f.W * f.D) < 0.1 };
    }).filter((x) => x.rect);
    // Reihen nach Richtung; je Gegenpaar (Flur dazwischen) eine Verschiebung
    const lines: { o: V; n: V; shift: V }[] = [];
    const done = new Set<number>();
    for (let i = 0; i < info.length; i++) {
      if (done.has(i)) continue;
      const n0 = info[i]!.f.n;
      const A = info.filter((x) => dot(x.f.n, n0) > 0.99), B = info.filter((x) => dot(x.f.n, n0) < -0.99);
      info.forEach((x, k) => { if (dot(x.f.n, n0) > 0.99 || dot(x.f.n, n0) < -0.99) done.add(k); });
      if (!A.length || !B.length) continue;
      // beide Reihen an derselben Flurachse (Abstand der Flurkanten = Flurbreite, höchstens 3 m)
      const gapAB = dot(sub(B[0]!.f.o, A[0]!.f.o), A[0]!.f.n);
      if (gapAB > 0.05 || gapAB < -3.2) continue;
      const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      const la = med(A.map((x) => x.lost)), lb = med(B.map((x) => x.lost));
      const [S, O, loss] = la > 0.5 && lb < 0.1 ? [A, B, la] : lb > 0.5 && la < 0.1 ? [B, A, lb] : [null, null, 0];
      if (!S || !O) continue;
      const use = S[0]!.m.use === 'student' ? 'student' : 'hotel';
      const need = LODGING_BATH[use].d + 2.4;
      const delta = Math.min(loss / 2, Math.min(...O.map((x) => x.f.D)) - need - 0.3);
      if (delta < 0.3) continue;
      const shift = mul(S[0]!.f.n, -delta);
      lines.push({ o: S[0]!.f.o, n: S[0]!.f.n, shift }, { o: O[0]!.f.o, n: O[0]!.f.n, shift });
    }
    if (!lines.length) continue;
    // jeder Punkt auf einer verschobenen Flurkante wandert mit ihr (am Knick auf zwei Kanten: mit beiden)
    const move = (p: V): V => lines.reduce((q, l) => (Math.abs(dot(sub(p, l.o), l.n)) < 0.02 ? add(q, l.shift) : q), p);
    for (const m of ms) m.quad = m.quad.map(move);
    const qs = corr.get(bi);
    if (qs) corr.set(bi, qs.map((q) => q.map(move)));
  }
}

function lodgingBlockLayoutsRiegel(meshDatas: readonly LodgingMeshLike[], floor0: number, outline?: ReadonlyMap<number, readonly V[]>, mix?: LodgingMix, adjacent?: readonly LodgingAdjacent[]): Map<number, OfficeLayout> {
  // Hotel-Erdgeschoss (Lobby-Fläche ohne Module): Raster des ersten Zimmergeschosses als Vorlage (Lobby, Frühstück, WC, Küche, Gepäck)
  const lobby = meshDatas.some((m) => m.properties.type === 'room' && m.properties.floorIndex === floor0 && m.properties.unitTypeName === 'Lobby');
  const tpl = lobby ? Math.min(...meshDatas.filter((m) => m.properties.type === 'room' && m.properties.corridorDir !== undefined).map((m) => m.properties.floorIndex)) : floor0;
  const floor = Number.isFinite(tpl) ? tpl : floor0;
  const hh = isHochhausMeshes(meshDatas);
  const mods: Module[] = [];
  const corr = new Map<number, V[][]>();
  const lobbyQuads: V[][] = [];
  const inLobby = (q: readonly V[]) => { const c = q.reduce((t, p) => ({ x: t.x + p.x / q.length, y: t.y + p.y / q.length }), { x: 0, y: 0 }); return lobbyQuads.some((l) => pointInRing(c, l)); };
  const cores = new Map<number, V[][]>();
  const annexQ: V[][] = [];
  const annexCores = new Set<V[]>();
  const coreLiftsBy = new Map<number, number[]>();
  const gfa = new Map<number, V[][]>();
  for (const m of meshDatas) {
    const p = m.properties;
    if (p.type === 'room' && p.floorIndex === floor && (p.unitTypeName === 'Room' || p.unitTypeName === 'Room-BF' || p.unitTypeName === 'Service') && p.corridorDir !== undefined) {
      const a = (p.corridorDir * Math.PI) / 180;
      const qs = boxQuads(m.mesh.positions);
      let frame0: V[] | null = null;
      // Eckzimmer am Knick (Zimmermodul + äußeres Eckfeld, floorplan.ts restructureLodging): ein Modul aus beiden Stücken
      // dunkles Eckfeld mit Keilen der rechtwinklig abgeschnittenen Nachbarzimmer: ebenfalls ein Raum
      const darkM = !!(p as { dark?: boolean }).dark;
      // an der gekappten Spitze beschnittenes Modul (cornerCut.ts): die Viereck-Stücke sind ein Raum
      const cutM = !!(p as { cutTip?: boolean }).cutTip;
      if (((p as { lodgingCorner?: boolean }).lodgingCorner && qs.length === 2) || ((darkM || cutM) && qs.length >= 2)) {
        const ring = (q: readonly V[]) => { const c = ccw(dropCollinear(q)); return [[...c.map((v) => [+v.x.toFixed(4), +v.y.toFixed(4)] as [number, number]), [+c[0]!.x.toFixed(4), +c[0]!.y.toFixed(4)] as [number, number]]]; };
        let u: ReturnType<typeof polygonClipping.union> = [];
        try { u = polygonClipping.union(ring(qs[0]!) as never, ...(qs.slice(1).map(ring) as never[])); } catch { u = []; }
        if (u.length === 1) {
          const pts = dropCollinear(u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
          if (!darkM && !cutM) frame0 = qs[0]!;
          qs.splice(0, qs.length, pts);
        }
      }
      for (const quad of qs) mods.push({ quad, kind: p.unitTypeName, use: p.useId ?? 'hotel', toward: { x: Math.cos(a), y: Math.sin(a) }, unit: p.blockIndex * 1000 + (p.unitIndex ?? 0) + 1, block: p.blockIndex, ...((p as { dark?: boolean }).dark ? { dark: true } : {}), ...(frame0 ? { corner: true, frame: frame0 } : {}), ...((p as { lodgingStruct?: boolean }).lodgingStruct ? { fixed: true } : {}), ...(cutM ? { cut: true } : {}) });
    } else if ((p.type === 'room' && p.unitTypeName === 'Corridor' && !p.officeForm && p.floorIndex === floor) || (p.type === 'gallery' && p.floorIndex === floor)) {
      const qs0 = boxQuads(m.mesh.positions);
      // Vorraum am Vieleck-Zentralkern (building.ts): Stücke merken, sie werden zu einem Flur zusammengefasst (officeRooms.mergeLobby)
      if (p.unitIndex === CORE_LOBBY_UNIT) lobbyQuads.push(...qs0);
      corr.set(p.blockIndex, [...(corr.get(p.blockIndex) ?? []), ...qs0]);
    } else if (p.type === 'staircase') {
      const qs0 = boxQuads(m.mesh.positions);
      // Eckkern (Nutzer 17.12.2026): zweiter Quader ist der Aufsatz bis an die einspringende Ecke – kein eigener Kern
      const qs = (p as { coreAnnex?: boolean }).coreAnnex ? qs0.slice(0, 1) : qs0;
      if ((p as { coreAnnex?: boolean }).coreAnnex) { annexQ.push(...qs0.slice(1)); annexCores.add(qs[0]!); }
      // Restflächen im Vieleck-Zentralkern (neben Treppe und Aufzug) gehören zum Vorraum
      if ((p as { centralCore?: boolean }).centralCore && meshDatas.some((x) => x.properties.unitIndex === CORE_LOBBY_UNIT)) lobbyQuads.push(...qs);
      cores.set(p.blockIndex, [...(cores.get(p.blockIndex) ?? []), ...qs]);
      coreLiftsBy.set(p.blockIndex, [...(coreLiftsBy.get(p.blockIndex) ?? []), ...qs.map(() => (p as { lifts?: number }).lifts ?? 0)]);
    }
    if (p.type === 'GFA' && p.floorIndex === floor) gfa.set(p.blockIndex, [...(gfa.get(p.blockIndex) ?? []), ...boxQuads(m.mesh.positions)]);
  }
  const out = new Map<number, OfficeLayout>();
  if (!mods.length) return out;
  // Staffelgeschoss (Geschossstapel): Zimmer und Flure auf den Umriss beschneiden; ein Zimmer, das danach zu flach für Bad und
  // Bett ist, entfällt (dort liegt die Dachterrasse)
  if (outline?.size) {
    centreStaffelCorridor(mods, corr, outline);
    const shallow: Module[] = [], merged = new Set<Module>();
    for (let i = mods.length - 1; i >= 0; i--) {
      const m = mods[i]!, c = outline.get(m.block);
      if (!c) continue;
      const q = clipToOutline(m.quad, c);
      const f = q ? frameOf(q, m.toward) : null;
      // Bad (Tiefe) + 2,4 m Zimmer davor; Nebenraum ab 2,4 m
      const need = m.kind === 'Service' ? 2.4 : LODGING_BATH[m.use === 'student' ? 'student' : 'hotel'].d + 2.4;
      if (!q || !f || f.D < 2.0 || f.W < 1.2) mods.splice(i, 1);
      else if (f.D < need) { mods.splice(i, 1); shallow.push({ ...m, quad: q, kind: 'Service', wasRoom: m.kind !== 'Service' }); }
      else m.quad = q;
    }
    // zu flache Zimmer einer Reihe: zusammenhängend zu Nebenräumen (Lager, Wäsche) bis 8 m Breite – der Umriss bleibt gefüllt
    shallow.sort((a, b) => a.block - b.block || a.toward.x - b.toward.x || a.toward.y - b.toward.y || centroid(a.quad).x - centroid(b.quad).x || centroid(a.quad).y - centroid(b.quad).y);
    // Suiten im Staffelgeschoss (Dok. 132 §8.2; Prüfblatt 17.12.2026: 15 m tiefes Hotel, 2,50 m zurück → 4,10 m tiefe Zimmer, 21 von 32
    // wurden Etagenoffices): zwei benachbarte flache Zimmer einer Reihe (≥ Bad + 1,5 m tief, zusammen 5,2–8,0 m breit) werden eine Suite
    const flatOK = (m: Module, f: Frame | null): f is Frame => !!f && !!m.wasRoom && !m.dark && f.D >= LODGING_BATH[m.use === 'student' ? 'student' : 'hotel'].d + 1.5 && Math.abs(areaOf(m.quad) - f.W * f.D) < 0.1;
    const rest: Module[] = [];
    for (let k = 0; k < shallow.length; k++) {
      const a = shallow[k]!, b = shallow[k + 1];
      const fa = frameOf(a.quad, a.toward), fb = b ? frameOf(b.quad, b.toward) : null;
      if (b && flatOK(a, fa) && flatOK(b, fb) && a.block === b.block && dot(fa.n, fb.n) > 0.99 && Math.abs(fa.D - fb.D) < 0.05 && Math.abs(dot(sub(fb.o, fa.o), fa.n)) < 0.05) {
        const pts = [...a.quad, ...b.quad];
        const us = pts.map((p) => dot(sub(p, fa.o), fa.ex));
        const u0 = Math.min(...us), u1 = Math.max(...us);
        if (Math.abs(u1 - u0 - fa.W - fb.W) < 0.05 && u1 - u0 >= 5.2 && u1 - u0 <= 8.0) {
          const P = (u: number, v: number) => add(fa.o, add(mul(fa.ex, u), mul(fa.n, v)));
          mods.push({ ...a, kind: 'Room', quad: [P(u0, 0), P(u1, 0), P(u1, fa.D), P(u0, fa.D)], flat: true, fixed: true });
          k++;
          continue;
        }
      }
      rest.push(a);
    }
    for (const m of rest) {
      const last = mods[mods.length - 1];
      const f = frameOf(m.quad, m.toward);
      const lf = last && last.kind === 'Service' && last.block === m.block && merged.has(last) ? frameOf(last.quad, last.toward) : null;
      if (last && lf && f && dot(lf.n, f.n) > 0.99 && lf.W + f.W <= 8.0 && last.quad.some((p) => m.quad.some((q) => len(sub(p, q)) < 0.05))) {
        const pts = [...last.quad, ...m.quad];
        const us = pts.map((p) => dot(sub(p, lf.o), lf.ex)), vs = pts.map((p) => dot(sub(p, lf.o), lf.n));
        const P = (u: number, v: number) => add(lf.o, add(mul(lf.ex, u), mul(lf.n, v)));
        const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
        last.quad = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
      } else { mods.push(m); merged.add(m); }
    }
    for (const [bi, qs] of corr) {
      const c = outline.get(bi);
      if (c) corr.set(bi, qs.flatMap((q) => { const r = clipToOutline(q, c); return r ? [r] : []; }));
    }
    if (!mods.length) return out;
  }
  {
    const blockers = new Map<number, V[][]>();
    for (const [bi, qs] of [...cores, ...corr]) blockers.set(bi, [...(blockers.get(bi) ?? []), ...qs]);
    // dunkle Eckfelder sind Hindernisse: Zimmer wachsen nicht hinein
    for (const m of mods) if (m.dark) blockers.set(m.block, [...(blockers.get(m.block) ?? []), m.quad]);
    {
    // Rechenfehler der Polygonbibliothek (Rundbau: fast gleiche Punkte) – dann bleibt die gescherte Reihe
    const keep = [...mods];
    try { regridMitre(mods, gfa, blockers, corr); } catch { mods.length = 0; mods.push(...keep); }
  }
  }
  linkCorridors(mods, corr);
  jointCorridors(corr);
  clearUnderCorridors(mods, corr);
  /** Gäste-WC Damen/Herren über alle Abschnitte des Erdgeschosses (reicht der erste nicht, folgt das zweite im nächsten) */
  // EG-Programm geschossweit (vierte Paritätsprüfung 16.12.2026: im Ring wiederholte jedes Glied Gepäck/Büro, sieben Tagungsräume,
  // kein Frühstück, wenn das erste Glied keine lange Fassadenreihe hat)
  const wcLeft: EgState = { n: 2, breakfast: false, meetings: 0, k: 0, lounges: 0, kitchen: false };
  const blocks = [...new Set(mods.map((m) => m.block))].sort((a, b) => a - b);
  // Etagenoffice im Hotel je Geschoss (nicht je Abschnitt: Ringe und lange Zeilen haben Abschnitte mit 3–9 Zimmern): ab 10 Zimmern eines,
  // ab 30 zwei – in den Abschnitten mit den meisten Zimmern, das zweite in einem anderen Abschnitt
  // Wohnheim ebenso der Gemeinschaftsraum (≈ 1 m² je Bewohner, ein Raum je angefangene 24 Zimmer), wenn die Abschnitte zu klein für einen
  // eigenen sind (assignService)
  const officeBlocks = new Set<number>();
  for (const use of ['hotel', 'student']) {
    const ms = mods.filter((m) => m.use === use);
    const n = ms.filter((m) => m.kind !== 'Service').length;
    const have = ms.filter((m) => m.kind === 'Service' && !m.dark && areaOf(m.quad) >= 8).length;
    const want = (use === 'hotel' ? (n >= 30 ? 2 : n >= 10 ? 1 : 0) : n >= 6 ? Math.ceil(n / 24) : 0) - have;
    const byBlock = blocks.filter((b) => !officeBlocks.has(b)).map((b) => ({ b, n: ms.filter((m) => m.block === b && m.kind !== 'Service').length })).filter((x) => x.n >= 2).sort((x, y) => y.n - x.n);
    for (const x of byBlock.slice(0, Math.max(0, want))) officeBlocks.add(x.b);
  }
  // Vorraumstücke am Vieleck-Zentralkern (building.coreGapQuads) beschneiden den Kern nicht: sie überdecken seine Ecken, wo das
  // Innenvieleck sie kappt (sechste Prüfung 16.12.2026: 7-m-Kern auf 2,6 m gekürzt, kein Aufzug)
  // Kern, den ein vorbeiführender Flur unter 5 m kappen würde (schräge Wohnheimzeile 12 × 60: 6,1 → 4,75 m, kein Aufzug): nur die
  // Zimmer kürzen ihn, der Flur wird am Kern beschnitten (Rest mindestens 1,2 m breit)
  const minSide = (x: readonly V[]) => (x.length === 4 ? Math.min(len(sub(x[1]!, x[0]!)), len(sub(x[3]!, x[0]!))) : 0);
  const keptCores: V[][] = [];
  const trimFor = (c: readonly V[]): V[] => {
    // Eckkern: die schräg anschließenden Zimmer des zweiten Schenkels berühren ihn nur – nur um echte Überdeckung kürzen
    if (annexCores.has(c as V[])) return trimCore(c, [...mods.map((m) => m.quad), ...[...corr.values()].flat().filter((q) => !inLobby(q))], true);
    const t = trimCore(c, [...mods.map((m) => m.quad), ...[...corr.values()].flat().filter((q) => !inLobby(q))], lobbyQuads.length > 0);
    if (minSide(t) >= 5 || minSide(ccw([...c])) < 5) return t;
    const a = trimCore(c, mods.map((m) => m.quad), lobbyQuads.length > 0);
    if (minSide(a) < 5) return t;
    // der Flur muss neben dem Kern 1,2 m breit bleiben
    const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [v.x, v.y] as [number, number])];
    for (const h of [...corr.values()].flat()) {
      let rest: MultiPolygon;
      try { if (!polygonClipping.intersection(PQ(h), PQ(a)).length) continue; rest = polygonClipping.difference(PQ(h), PQ(a)); } catch { return t; }
      if (!rest.length) continue;
      const bb = rest.map((pl) => { const r = pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y })); return Math.abs(areaOf(r)) / Math.max(1e-6, perimeterOf(r) / 2); });
      if (Math.max(...bb) < 1.05) return t;
    }
    if (!keptCores.some((k) => k.every((p, i) => len(sub(p, a[i]!)) < 1e-6))) keptCores.push(a);
    return a;
  };
  const allQuads = [...mods.map((m) => m.quad), ...[...corr.values()].flat(), ...[...cores.values()].flat().map((c) => trimFor(c))];
  const inAny = (p: V, skip?: readonly V[]) => allQuads.some((q) => q !== skip && pointInRing(p, q));
  /** Flure des Nachbarhauses, um die Fuge (bis 25 cm) vergrößert */
  const adj = (adjacent ?? []).filter((x) => x.quad.length >= 3).map((x) => ({ quad: growConvex(x.quad, 0.25), draw: x.draw }));
  const drawnCores = new Set<number>();
  const drawnAnnex = new Set<V[]>();
  // Zimmermix: Soll über alle Reihen und Abschnitte des Geschosses verteilt (Rest wandert weiter) – kurze Reihen runden sonst auf 0
  let pairAcc = 0, pairDone = 0;
  /** Nebenräume ohne Fenster (Lager, Wäsche, Technik im Wechsel) */
  let darkN = 0;
  /** Wohnheim-Erdgeschoss: Eingang und Waschküche schon gesetzt */
  let entryPlaced = false;
  for (const bi of blocks) {
    const own = mods.filter((m) => m.block === bi);
    const halls = corr.get(bi) ?? [];
    // Kerne auf die Lücke zwischen Zimmern und Flur kürzen (Darstellungskern des Punkthauses ist breiter als der Schnitt der Module)
    // alle Kerne des Geschosses: ein Kern zwischen zwei Abschnitten (Punkthaus) erschließt beide Flure
    const coreQ = [...cores.values()].flat().map((c) => trimFor(c));
    const coreLiftQ = [...cores.keys()].flatMap((k) => coreLiftsBy.get(k) ?? []);
    const rooms: OfficeRoom[] = [];
    const doors: OfficeDoor[] = [];
    const windows: OfficeWindow[] = [];
    const furniture: OfficeFurniture[] = [];
    const findings: OfficeRoomFinding[] = [];
    const zones: { quad: V[]; facade: number[] }[] = [];
    /** Fassadenkanten eines Vierecks: Punkt knapp außerhalb liegt in keiner Fläche des Geschosses */
    const facadeOf = (q: V[]) => q.flatMap((a, k) => {
      const b = q[(k + 1) % q.length]!;
      const d = sub(b, a), L = len(d);
      if (L < 1e-6) return [];
      const o = add(mul(add(a, b), 0.5), { x: (d.y / L) * 0.6, y: (-d.x / L) * 0.6 });
      return inAny(o, q) || adj.some((x) => pointInRing(o, x.quad)) ? [] : [k];
    });
    for (const h of halls) {
      let q = ccw([...h]);
      // Vorraum am Vieleck-Zentralkern: ohne die Kernecken, die über das Innenvieleck ragen (sechste Prüfung 16.12.2026)
      const hitKept = keptCores.some((k) => { try { return polygonClipping.intersection([h.map((v) => [v.x, v.y] as [number, number])], [k.map((v) => [v.x, v.y] as [number, number])]).length > 0; } catch { return false; } });
      if ((inLobby(h) || hitKept) && coreQ.length) {
        const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4] as [number, number])];
        try {
          const d = polygonClipping.difference(PQ(q), ...coreQ.map((c) => PQ(c)));
          const best = d.map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).sort((x, y) => areaOf(y) - areaOf(x))[0];
          if (!best || areaOf(best) < 0.3) continue;
          if (areaOf(best) < areaOf(q) - 0.05) q = ccw(best);
        } catch { /* Ring bleibt */ }
      }
      rooms.push({ ring: q.map(rp), kind: 'corridor', unit: bi * 1000 + (inLobby(h) ? CORE_LOBBY_UNIT : 0), workplaces: 0, area: r4(areaOf(q)), window: false });
      zones.push({ quad: q, facade: facadeOf(q) });
    }
    // Spiegeln: Nachbarmodule entlang derselben Flurseite abwechselnd (Bäder Rücken an Rücken)
    const sorted = own.map((m) => ({ m, f: frameOf(m.frame ?? m.quad, m.toward) })).filter((x): x is { m: Module; f: Frame } => !!x.f);
    const sideKey = (x: { f: Frame }) => `${Math.round(Math.atan2(x.f.n.y, x.f.n.x) * 10)}:${Math.round(cross(x.f.ex, x.f.o) * 2)}`;
    const groups = new Map<string, typeof sorted>();
    for (const x of sorted) groups.set(sideKey(x), [...(groups.get(sideKey(x)) ?? []), x]);
    // Zimmermix (16.12.2026): je Zimmerreihe benachbarte Regelzimmer gleicher Tiefe zu Suiten (Hotel) bzw. Zweier-Apartments (Wohnheim)
    // zusammenlegen – vom Reihenende her, nie barrierefreie, schräge oder Nebenraum-Module. Anteil = Zimmer in Paaren / alle Zimmer
    const paired = new Set<Module>();
    const share = Math.max(0, Math.min(0.6, mix?.pairs ?? 0));
    if (share > 0 && !lobby && floor0 !== 0) {
      const rect = (x: { m: Module; f: Frame }) => Math.abs(areaOf(x.m.quad) - x.f.W * x.f.D) < 0.1;
      // Soll je Geschoss (Rest wandert weiter); lange Reihen zuerst, im ersten Durchgang höchstens ein Paar je Reihe (verteilt)
      const roomsOf = (g: typeof sorted) => g.filter((x) => x.m.kind === 'Room').length;
      pairAcc += (share * [...groups.values()].reduce((t, g) => t + roomsOf(g), 0)) / 2;
      let want = Math.max(0, Math.round(pairAcc) - pairDone);
      const keys = [...groups.keys()].sort((a, b) => roomsOf(groups.get(b)!) - roomsOf(groups.get(a)!));
      for (const g of groups.values()) g.sort((a, b) => dot(a.f.o, a.f.ex) - dot(b.f.o, b.f.ex));
      for (const limit of [1, Infinity])
        for (const key of keys) {
          if (want <= 0) break;
          const g = groups.get(key)!;
          const out: typeof g = [];
          let got = 0;
          for (let i = g.length - 1; i >= 0; i--) {
            const b = g[i]!, a = g[i - 1];
            if (want > 0 && got < limit && a && a.m.kind === 'Room' && b.m.kind === 'Room' && !a.m.flat && !b.m.flat && !paired.has(a.m) && !paired.has(b.m) && rect(a) && rect(b) &&
              Math.abs(a.f.D - b.f.D) < 0.05 && dot(sub(b.f.o, a.f.o), a.f.ex) > 0 && Math.abs(dot(sub(b.f.o, a.f.o), a.f.ex) - a.f.W) < 0.05 &&
              Math.abs(dot(sub(b.f.o, a.f.o), a.f.n)) < 0.05 && a.f.W + b.f.W >= 5.2) {
              const W = a.f.W + b.f.W;
              const q = [a.f.o, add(a.f.o, mul(a.f.ex, W)), add(add(a.f.o, mul(a.f.ex, W)), mul(a.f.n, a.f.D)), add(a.f.o, mul(a.f.n, a.f.D))];
              const m: Module = { ...a.m, quad: q };
              paired.add(m);
              out.unshift({ m, f: { ...a.f, W } });
              want--;
              got++;
              pairDone++;
              i--;
            } else out.unshift(b);
          }
          groups.set(key, out);
        }
    }
    // Flurgemeinschaft (Wohnheim): je Reihe in jeder Gruppe aus `group` Regelzimmern das mittlere Modul als Gruppenküche
    const groupKitchen = new Set<Module>();
    const noPantry = new Set<Module>();
    const gsize = Math.round(mix?.group ?? 0);
    if (gsize >= 3 && !lobby && floor0 !== 0) {
      const rect = (x: { m: Module; f: Frame }) => Math.abs(areaOf(x.m.quad) - x.f.W * x.f.D) < 0.1;
      // Bedarf je Abschnitt: ⌈Zimmer / group⌉ Küchen, vorhandene Gemeinschaftsräume (Nebenraum-Module ab 2,4 m an der Fassade)
      // angerechnet; die Küchen gehen an die längsten Reihen (je Reihe gleichmäßig verteilt), kurze Reihen nutzen die Küche nebenan
      const rows = [...groups.values()].map((g) => ({
        regs: [...g].sort((a, b) => dot(a.f.o, a.f.ex) - dot(b.f.o, b.f.ex)).filter((x) => x.m.use === 'student' && x.m.kind === 'Room' && !paired.has(x.m) && rect(x) && x.f.W >= 2.8),
        have: g.filter((x) => x.m.use === 'student' && x.m.kind === 'Service' && !x.m.dark && x.f.W >= 2.4).length,
        n: 0,
      }));
      const total = rows.reduce((t, r) => t + r.regs.length, 0);
      let need = Math.ceil(total / gsize) - rows.reduce((t, r) => t + r.have, 0);
      while (need > 0) {
        // Reihe mit den meisten Zimmern je (vorhandener + neuer) Küche, mindestens 3 Zimmer
        const best = rows.filter((r) => r.regs.length - r.n >= 3).sort((a, b) => b.regs.length / (a.have + a.n + 1) - a.regs.length / (b.have + b.n + 1) || b.regs.length - a.regs.length)[0];
        if (!best) break;
        best.n++;
        need--;
      }
      for (const r of rows) {
        const per = r.regs.length / Math.max(1, r.n);
        for (let k = 0; k < r.n; k++) groupKitchen.add(r.regs[Math.min(r.regs.length - 1, Math.floor(per * k + per / 2))]!.m);
        for (const x of r.regs) if (!groupKitchen.has(x.m)) noPantry.add(x.m);
      }
    }
    // Hotel-Regelgeschoss (unabhängige Prüfung 16.12.2026: Zeile 14 × 120, Rund Ø 40, Achteck Ø 36 … mit 20–54 Zimmern ohne
    // Etagenoffice): im gewählten Abschnitt (officeBlocks) wird das Regelzimmer nächst dem Kern Etagenoffice (Wäsche, Reinigung)
    const floorOffice = new Set<Module>();
    if (!lobby && floor0 !== 0) {
      const all = [...groups.values()].flat().filter((x) => x.m.use === 'hotel' || x.m.use === 'student');
      const rect = (x: { m: Module; f: Frame }) => Math.abs(areaOf(x.m.quad) - x.f.W * x.f.D) < 0.1;
      // Regelzimmer zuerst; nur barrierefreie im Abschnitt (Rundbau Ø 28: je Abschnitt ein Regel- und ein BF-Zimmer, die Hälfte BF): eines davon
      const free0 = all.filter((x) => x.m.kind !== 'Service' && !paired.has(x.m) && !x.m.corner && x.f.W >= 1.8 && areaOf(x.m.quad) >= 8);
      const free = free0.some((x) => x.m.kind === 'Room') ? free0.filter((x) => x.m.kind === 'Room') : free0;
      // Vieleck: Module sind Trapeze (Flurkante ab 1,8 m) – dann auch ein schräges Modul
      const regs = free.some(rect) ? free.filter(rect) : free;
      const cc = coreQ.length ? coreQ.map(centroid) : [...(cores.get(bi) ?? [])].map(centroid);
      if (officeBlocks.has(bi) && regs.length >= 1 && cc.length) {
        const byCore = regs.map((x) => ({ x, d: Math.min(...cc.map((c) => len(sub(centroid(x.m.quad), c)))) })).sort((a, b) => a.d - b.d);
        floorOffice.add(byCore[0]!.x.m);
      }
    }
    const asLobby = lobby && !egFull(wcLeft);
    let rest: Set<Module> | null = null;
    if (asLobby) {
      const r = lobbyFloor([...groups.values()], coreQ, bi === blocks[0], inAny, facadeOf, wcLeft);
      rest = r.rest;
      for (const x of r.zones) zones.push(x);
      rooms.push(...r.rooms);
      doors.push(...r.doors);
      windows.push(...r.windows);
      furniture.push(...r.furniture);
    }
    let clipped = false;
    // Wohnheim-Erdgeschoss (16.12.2026): Eingang mit Briefkästen und Waschküche in den Fassadenmodulen nächst dem Treppenhaus des
    // ersten Abschnitts, die übrigen Module bleiben Zimmer
    const special = new Map<Module, 'entry' | 'laundry'>();
    if (!lobby && floor0 === 0 && !entryPlaced && own.some((m) => m.use === 'student')) {
      const cc = coreQ.map(centroid);
      const cand = sorted.filter((x) => x.m.kind === 'Room' && x.f.W >= 2.4 && !inAny(add(at(x.f, x.f.W / 2, x.f.D), mul(x.f.n, 0.3)), x.m.quad))
        .map((x) => ({ x, d: Math.min(...cc.map((c) => len(sub(centroid(x.m.quad), c)))) })).sort((a, b) => a.d - b.d);
      // im ersten Abschnitt mit genug Zimmern (der erste kann am Querflur eines anstoßenden Flügels nur Nebenräume haben)
      if (cc.length && cand.length >= 6) { special.set(cand[0]!.x.m, 'entry'); special.set(cand[1]!.x.m, 'laundry'); entryPlaced = true; }
    }
    for (const g of asLobby ? [...groups.values()].map((g) => g.filter((x) => rest!.has(x.m))).filter((g) => g.length) : groups.values()) {
      g.sort((a, b) => dot(a.f.o, a.f.ex) - dot(b.f.o, b.f.ex));
      g.forEach(({ m, f }, i) => {
        const q = ccw([...m.quad]);
        const fac = facadeOf(q);
        zones.push({ quad: q, facade: fac });
        const facade = !m.dark && !inAny(add(at(f, f.W / 2, f.D), mul(f.n, 0.3)), m.quad);
        let t = lodgingRoomType(m.kind, m.use);
        if (paired.has(m) || m.corner || m.flat) t = m.use === 'student' ? 'student-double' : 'hotel-suite';
        // Tür muss am Flur liegen (vor einem Kern endet der Flur): sonst gespiegelt, damit der Vorraum am Flur liegt
        const hallAt = (x: ReturnType<typeof lodgingModule>) => { const d = x.doors[0]; return !d || halls.some((h) => pointInRing(add(d.at, mul(f.n, -0.3)), h)); };
        // schräges Modul (Fächer am Knick, Trapez): Rechteck über dem Flurrand, danach auf das Modul beschnitten; das Bad muss ganz
        // im Modul liegen (sonst gespiegelt an die gerade Seite)
        const sh = ccw([...m.quad]);
        const skew = Math.abs(areaOf(sh)) < f.W * f.D - 0.1;
        const bathIn = (x: ReturnType<typeof lodgingModule>) => !skew || x.rooms.filter((rm) => rm.kind === 'bath').every((rm) => rm.ring.every((p) => pointInRing(p, sh) || nearRing(p, sh)));
        const sp = special.get(m);
        if (sp || groupKitchen.has(m) || floorOffice.has(m)) t = 'service';
        const np = noPantry.has(m);
        let r = lodgingModule(f, t, i % 2 === 1, m.unit, facade, np);
        if (!hallAt(r) || !bathIn(r)) { const r2 = lodgingModule(f, t, i % 2 === 0, m.unit, facade, np); if (hallAt(r2) && (bathIn(r2) || !bathIn(r))) r = r2; }
        // Eckzimmer (Eckfeld als Überstand, Nutzer 17.12.2026: keine spitzen Winkel): Bad an die Seite fern vom Eckfeld – sonst bliebe
        // zwischen Bad und schräger Wand des Eckfelds ein spitzer Zwickel
        if (m.frame) {
          const us = sh.map((p) => dot(sub(p, f.o), f.ex));
          const over = Math.min(...us) < -0.1 ? 0 : Math.max(...us) > f.W + 0.1 ? f.W : null;
          const bathU = (x: ReturnType<typeof lodgingModule>) => { const b = x.rooms.find((rm) => rm.kind === 'bath'); return b ? dot(sub(centroid(b.ring), f.o), f.ex) : null; };
          if (over !== null) {
            const r2 = lodgingModule(f, t, !(r.doors.length && dot(sub(r.doors[0]!.at, f.o), f.ex) > f.W / 2) , m.unit, facade, np);
            const r3 = lodgingModule(f, t, dot(sub(r2.doors[0]?.at ?? f.o, f.o), f.ex) > f.W / 2, m.unit, facade, np);
            const far = [r, r2, r3].filter((x) => hallAt(x) && bathU(x) !== null).sort((x, y) => Math.abs(bathU(y)! - over) - Math.abs(bathU(x)! - over))[0];
            if (far) r = far;
          }
        }
        /** Modul auf sein schräges Viereck beschneiden (Räume, Fenster; fehlt das Fenster, eines mittig auf der Fassadenkante) */
        const clipMod = (r: ReturnType<typeof lodgingModule>) => {
          const gone = new Set<number>();
          r.rooms.forEach((rm, i) => {
            if (rm.ring.every((p) => pointInRing(p, sh) || nearRing(p, sh))) return;
            const c = clipPolygon([...rm.ring], sh);
            if (c.length < 3 || Math.abs(areaOf(c)) < 0.3) { gone.add(i); return; }
            rm.ring = c.map(rp);
            rm.area = r4(Math.abs(areaOf(c)));
          });
          // Räume ganz außerhalb des Moduls (Gehrung) entfallen samt ihren Befunden
          if (gone.size) {
            const map = r.rooms.map((_, i) => i - [...gone].filter((g) => g < i).length);
            r.rooms = r.rooms.filter((_, i) => !gone.has(i));
            r.findings = r.findings.filter((x) => !gone.has(x.room)).map((x) => ({ ...x, room: map[x.room]! }));
          }
          r.windows = r.windows.filter((w) => nearRing(w.at, sh, 0.3));
          const room = r.rooms.find((rm) => rm.window && rm.kind !== 'bath');
          if (room && facade && !r.windows.length) {
            const k = sh.reduce((best, _, j) => { const a = sh[j]!, b = sh[(j + 1) % sh.length]!, d = sub(b, a), L = len(d); const s = L < 0.5 ? -9 : dot({ x: d.y / L, y: -d.x / L }, f.n); return s > best.s ? { j, s } : best; }, { j: -1, s: -9 }).j;
            if (k >= 0) { const a = sh[k]!, b = sh[(k + 1) % sh.length]!, L = len(sub(b, a)); r.windows.push({ at: rp(mul(add(a, b), 0.5)), dir: mul(sub(b, a), 1 / L), width: Math.round(Math.min(1.5, L - 0.6) * 100) / 100 }); }
          }
        };
        if (skew) {
          clipMod(r);
          // passt das Bett nach dem Beschnitt nicht mehr, wird das Modul ein Nebenraum (Wohnheim: Gemeinschaftsraum)
          if (t !== 'service') {
            const test = r.furniture.map((x) => ({ ...x }));
            fitFurniture(r.rooms.map((x) => ({ ...x })), test);
            // ebenso, wenn vom Bad nur ein Splitter bleibt (Keil an der Gehrung, Wohnheim-Ring 16.12.2026)
            const bath = r.rooms.find((x) => x.kind === 'bath');
            // … oder der Wohnraum unter 9 m² fällt (Keil an einer einseitigen Gehrung: 0,9 m an der Fassade, Winkel 120°, 16.12.2026);
            // Wohnheimzimmer unter 12 m² sind unzulässig (BW VwV StuWo) – dann Gemeinschaftsraum statt Befund (Formvergleich 15.12.2026)
            const main = r.rooms.find((x) => x.kind === 'student' || x.kind === 'guest');
            if (!bath || bath.area < 1.8 || !test.some((x) => x.type.startsWith('bett')) || !test.some((x) => x.type === 'wc') || !test.some((x) => x.type === 'dusche') || !main || main.area < (main.kind === 'student' ? STUDENT_ROOM_MIN : HOTEL_ROOM_MIN) - 1e-6) { t = 'service'; r = lodgingModule(f, t, false, m.unit, facade); clipMod(r); }
          }
          // Fläche nach dem Beschnitt zählt (Dok. 121 §17, Achteck-Ring): der Befund aus dem Rechteck vor dem Beschnitt entfällt, wenn der
          // beschnittene Raum die Mindestfläche hält (Keilzimmer an der Fassade: Rechteck 11,3 m², beschnitten 15,6 m²)
          r.findings = r.findings.filter((x) => { if (x.kind !== 'roomArea') return true; const rm = r.rooms[x.room]; return !rm || rm.area < (rm.kind === 'student' ? STUDENT_ROOM_MIN : HOTEL_ROOM_MIN) - 1e-6; });
          // Wohnheimzimmer nach dem Beschnitt unter der Mindestfläche: Befund (BW VwV StuWo)
          r.rooms.forEach((rm, k) => { if (rm.kind === 'student' && rm.area < STUDENT_ROOM_MIN - 1e-6 && !r.findings.some((x) => x.room === k)) r.findings.push({ kind: 'roomArea', at: rp(centroid(rm.ring)), room: k }); });
          clipped = true;
        }
        // Modul, das über den Rahmen hinausragt (Außenseite einer Gehrung am Vieleck-Ring, 16.12.2026): im geraden Rahmen geplant,
        // die Räume am überstehenden Ende reichen bis an die Gehrungslinie (je Raum sein Tiefenband, keine Lücke)
        {
          const us = sh.map((p) => dot(sub(p, f.o), f.ex));
          const e0 = Math.min(...us), e1 = Math.max(...us);
          if (e0 < -0.1 || e1 > f.W + 0.1) {
            /** Strahl von p längs ±ex bis zur Modulkante (weiteste Kreuzung) */
            const reach = (p: V, dir: number): V => {
              let best = 0;
              const d = mul(f.ex, dir);
              for (let j = 0; j < sh.length; j++) {
                const a = sh[j]!, b = sh[(j + 1) % sh.length]!, e = sub(b, a);
                const den = d.x * e.y - d.y * e.x;
                if (Math.abs(den) < 1e-9) continue;
                const w = sub(a, p);
                const t = (w.x * e.y - w.y * e.x) / den, s2 = (w.x * d.y - w.y * d.x) / den;
                if (s2 >= -0.02 && s2 <= 1.02 && t > best) best = t; // Fassadenecke: Rundung zulassen
              }
              return add(p, mul(d, best));
            };
            // Eckzimmer am Knick (Rahmen = Zimmermodul, Eckfeld als Überstand): nur der Wohnraum nimmt das Eckfeld auf – samt dem Streifen
            // neben Bad bzw. Vorraum (L-förmig); Bad und Vorraum behalten ihr Maß (sonst ein 4 m langes Bad)
            const mainRm = m.frame ? r.rooms.find((rm) => rm.window && rm.kind !== 'bath') : undefined;
            for (const rm of r.rooms) {
              if (mainRm && rm !== mainRm) continue;
              let moved = false;
              const ring = rm.ring.map((p) => {
                const u = dot(sub(p, f.o), f.ex);
                // Raumecken sitzen um die halbe Wand eingerückt: der Einzug bleibt an der Gehrungslinie erhalten
                if (u <= 0.3 && e0 < -0.1) { moved = true; return add(reach(p, -1), mul(f.ex, Math.max(0, u))); }
                if (u >= f.W - 0.3 && e1 > f.W + 0.1) { moved = true; return sub(reach(p, 1), mul(f.ex, Math.max(0, f.W - u))); }
                return p;
              });
              if (!moved) continue;
              rm.ring = ring.map(rp);
              rm.area = r4(Math.abs(areaOf(ring)));
            }
            if (mainRm) {
              const vs = mainRm.ring.map((p) => dot(sub(p, f.o), f.n));
              const vTop = Math.max(...vs);
              const inner = ccw([...sh]);
              const P2 = (u: number, v: number) => at(f, u, v);
              const strips: V[][] = [];
              if (e1 > f.W + 0.1) strips.push(clipPolygon(ccw([P2(f.W, -1), P2(e1 + 1, -1), P2(e1 + 1, vTop), P2(f.W, vTop)]), inner));
              if (e0 < -0.1) strips.push(clipPolygon(ccw([P2(e0 - 1, -1), P2(0, -1), P2(0, vTop), P2(e0 - 1, vTop)]), inner));
              const ringOf = (q: readonly V[]) => [[...q.map((p) => [p.x, p.y] as [number, number]), [q[0]!.x, q[0]!.y] as [number, number]]];
              for (const st of strips) {
                if (st.length < 3 || Math.abs(areaOf(st)) < 0.3) continue;
                let u: ReturnType<typeof polygonClipping.union> = [];
                try { u = polygonClipping.union(ringOf(mainRm.ring) as never, ringOf(st.map(rp)) as never); } catch { u = []; }
                if (u.length !== 1) continue;
                const ring = dropCollinear(u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
                mainRm.ring = ring.map(rp);
                mainRm.area = r4(Math.abs(areaOf(ring)));
              }
            }
            const room = r.rooms.find((rm) => rm.window && rm.kind !== 'bath');
            if (room && facade) clipped = true;
          }
        }
        // Zimmer nach Beschnitt bzw. Gehrung unter 9 m² (spitze Ecken ≤ 66°, 16.12.2026): Nebenraum statt Kleinstzimmer
        if (t !== 'service') {
          const main = r.rooms.find((x) => x.kind === 'student' || x.kind === 'guest');
          // Hotel/Wohnheim (Prüfung 6: 10-m²-Hotelzimmer in Freiformen): unter dem Mindestmaß 12 m² ebenfalls Nebenraum
          if (main && main.area < (main.kind === 'guest' ? HOTEL_ROOM_MIN : 9) - 1e-6) { t = 'service'; r = lodgingModule(f, t, false, m.unit, facade); if (skew) clipMod(r); }
        }
        // Nebenraum ohne Fenster (verdeckte Strecke am Querflur): Lager, Wäsche, Technik im Wechsel – kein Aufenthaltsraum
        if (floorOffice.has(m) && r.rooms[0] && m.use === 'hotel') r.rooms[0].name = 'Etagenoffice';
        else if (t === 'service' && !facade && r.rooms[0] && !sp) {
          r.rooms[0].name = ['Lager', 'Wäsche', 'Technik'][darkN++ % 3]!;
          // inneres Eckfeld am Knick (Vieleck aus Feld und Keilen): der Raum ist genau das Feld, nicht sein Rahmenrechteck
          if (m.dark && r.rooms.length === 1 && !isRect(m.quad)) {
            r.rooms[0].ring = ccw([...m.quad]);
            r.rooms[0].area = r4(Math.abs(areaOf(m.quad)));
            r.furniture = r.furniture.filter((fu) => pointInRing(fu.at, m.quad));
            // Tür an der längsten Kante zum Flur, rechtwinklig zur Kante
            const q = ccw([...m.quad]);
            let best: { at: V; n: V; e: V; L: number } | null = null;
            for (let k = 0; k < q.length; k++) {
              const a = q[k]!, b = q[(k + 1) % q.length]!, d = sub(b, a), L = len(d);
              if (L < 1.2) continue;
              const n = { x: d.y / L, y: -d.x / L }, mid = mul(add(a, b), 0.5);
              if ((corr.get(m.block) ?? []).some((cq) => pointInRing(add(mid, mul(n, 0.3)), cq)) && (!best || L > best.L)) best = { at: mid, n, e: mul(d, 1 / L), L };
            }
            if (best) r.doors = [{ at: best.at, dir: best.e, width: 1.0, into: add(best.at, mul(best.n, -1)), kind: 'innen' }];
          }
        }
        // Wohnheim: Reststücke ab 2,4 m Breite als Gemeinschaftsraum mit Küche und Esstisch
        else if (t === 'service' && m.use === 'student' && r.rooms[0] && (f.W >= 2.4 || (floorOffice.has(m) && f.W >= 1.8))) {
          r.rooms[0]!.kind = 'common';
          r.furniture.length = 0;
          const kw = Math.min(f.D - 1.8, 3.0);
          // Gruppenküche: Esstisch für die ganze Gruppe (1,8 m, 6 Plätze), sonst 1,2 m
          const big = groupKitchen.has(m) && f.W >= 3.2 && f.D >= 5.5;
          r.furniture.push(...lodgingFurn(f, [['kuechenzeile', T2, 1.2 + kw / 2, 'u', kw, 0.6], ['esstisch', f.W / 2 + 0.3, f.D - TF - 0.9 - (big ? 0.9 : 0.6), 'v-', big ? 1.8 : 1.2, big ? 0.9 : 0.8]]));
          if (groupKitchen.has(m)) r.rooms[0]!.name = 'Gruppenküche';
        }
        if (sp && r.rooms[0]) {
          const rm = r.rooms[0];
          r.furniture.length = 0;
          if (sp === 'entry') {
            rm.kind = 'lobby';
            rm.name = 'Eingang / Briefkästen';
            if (r.doors[0]) r.doors[0].width = Math.max(r.doors[0].width, 1.26);
            r.furniture.push(...lodgingFurn(f, [['regal', T2, Math.min(f.D / 2, 2.0), 'u', Math.min(2.0, f.D - 1.5), 0.4], ['sitzgruppe', f.W / 2, f.D - TF - 0.9, 'v-', 1.6, 0.8]]));
          } else {
            rm.kind = 'service';
            rm.name = 'Waschküche';
            const n = Math.max(1, Math.min(6, Math.floor((f.D - 1.6) / 0.65)));
            r.furniture.push(...lodgingFurn(f, Array.from({ length: n }, (_, k) => ['waschmaschine', T2, 1.2 + 0.3 + k * 0.65, 'u', 0.6, 0.6] as [string, number, number, 'u', number, number])));
            if (f.W >= 2.8) r.furniture.push(...lodgingFurn(f, [['esstisch', f.W - T2, f.D / 2, 'u-', 1.2, 0.8]]));
          }
        }
        // gekappte Spitze (cornerCut.ts): das beschnittene Modul ist ein Raum genau in seinem Umriss, Fenster an der Schnittkante
        if (m.cut && r.rooms[0]) {
          const q = ccw([...m.quad]);
          const keep = r.rooms.find((x) => x.kind !== 'bath' && x.kind !== 'vorraum') ?? r.rooms[0]!;
          keep.ring = q.map(rp);
          keep.area = r4(Math.abs(areaOf(q)));
          r.rooms = [keep];
          r.findings = [];
          r.furniture = r.furniture.filter((fu) => pointInRing(fu.at, q));
          r.doors = r.doors.filter((d) => nearRing(d.at, q, 0.3)).slice(0, 1);
          const others = [...mods.filter((x) => x !== m && x.block === m.block).map((x) => x.quad), ...(corr.get(m.block) ?? [])];
          r.windows = [];
          for (let k = 0; k < q.length; k++) {
            const a = q[k]!, b2 = q[(k + 1) % q.length]!, d = sub(b2, a), L = len(d);
            if (L < 1.2) continue;
            const mid = mul(add(a, b2), 0.5), out = add(mid, mul({ x: d.y / L, y: -d.x / L }, 0.3));
            if (pointInRing(out, q) || others.some((o) => pointInRing(out, o))) continue;
            r.windows.push({ at: rp(mid), dir: mul(d, 1 / L), width: Math.round(Math.min(1.5, L - 0.6) * 100) / 100 });
          }
          keep.window = r.windows.length > 0;
        }
        // Zimmer ohne Fenster an der Stirn, aber mit Außenwand an der Seite (Hofecke: Stirn stößt an den anderen Flügel):
        // Fenster in der Seitenwand nahe der Stirn
        if (!facade && !m.dark) {
          const main = r.rooms.find((x) => x.kind === 'guest' || x.kind === 'student' || x.kind === 'common');
          if (main && !main.window) {
            const outside = (p: V) => !inAny(p, m.quad) && !adj.some((x) => pointInRing(p, x.quad));
            for (const [u, s] of [[0, -1], [f.W, 1]] as const) {
              const v = [f.D - 1.4, f.D - 2.2, f.D / 2].find((vv) => outside(add(at(f, u, vv), mul(f.ex, 0.3 * s))) && pointInRing(add(at(f, u, vv), mul(f.ex, -0.3 * s)), main.ring));
              if (v === undefined) continue;
              r.windows.push({ at: rp(at(f, u, v)), dir: f.n, width: 1.2 });
              main.window = true;
              break;
            }
            // ganz innen (zwischen Zimmern, Flur und Nachbarflügel): kein Aufenthaltsraum ohne Fenster – Nebenraum
            if (!main.window && main.kind !== 'common') {
              t = 'service';
              r = lodgingModule(f, t, false, m.unit, false);
              if (skew) clipMod(r);
              if (r.rooms[0]) r.rooms[0].name = ['Lager', 'Wäsche', 'Technik'][darkN++ % 3]!;
            }
          }
        }
        const off = rooms.length;
        rooms.push(...r.rooms);
        doors.push(...r.doors);
        windows.push(...r.windows);
        furniture.push(...r.furniture);
        findings.push(...r.findings.map((x) => ({ ...x, room: off + x.room })));
      });
    }
    // Treppenhaustüren: Kernkante gegenüber einer Flurkante (parallel, Abstand ≤ 2,6 m, Überdeckung ≥ 1,2 m); der Streifen dazwischen
    // (Podestzone vor dem Kern) wird Flur
    const coreDoorAt = new Map<number, V[]>();
    for (const [ci, c] of coreQ.entries()) {
      const cq = ccw([...c]);
      // je Flurstück die nächste Kernkante (ein Kern zwischen zwei Fluren bekommt zwei Türen)
      for (const h of halls) {
        let best: { gap: number; a: V; e: V; t0: number; t1: number; out: V } | null = null;
        for (let k = 0; k < cq.length; k++) {
          const a = cq[k]!, b = cq[(k + 1) % cq.length]!;
          const d = sub(b, a), L = len(d);
          if (L < 1.2) continue;
          const e = mul(d, 1 / L);
          const out = { x: e.y, y: -e.x };
          for (let j = 0; j < h.length; j++) {
            const p0 = h[j]!, p1 = h[(j + 1) % h.length]!;
            if (Math.abs(cross(e, sub(p1, p0))) > 0.05 * len(sub(p1, p0))) continue;
            const g0 = dot(sub(p0, a), out), g1 = dot(sub(p1, a), out);
            if (Math.abs(g0 - g1) > 0.05 || g0 < -0.05 || g0 > 2.6) continue;
            const t0 = Math.max(0, Math.min(dot(sub(p0, a), e), dot(sub(p1, a), e))), t1 = Math.min(L, Math.max(dot(sub(p0, a), e), dot(sub(p1, a), e)));
            // Flurende am Kern (der Kern unterbricht den Flur, Zeile 12 m: Überdeckung nur 1,0 m): Türbreite genügt
            if (t1 - t0 < (Math.abs(g0) < 0.05 ? 0.95 : 1.2)) continue;
            if (!best || g0 < best.gap) best = { gap: Math.max(0, g0), a, e, t0, t1, out };
          }
        }
        if (!best) continue;
        const { gap, a, e, t0, t1, out } = best;
        if (gap > 0.05) {
          const q = ccw([add(a, mul(e, t0)), add(a, mul(e, t1)), add(add(a, mul(e, t1)), mul(out, gap)), add(add(a, mul(e, t0)), mul(out, gap))]);
          // Nebenraum, der unter dem neuen Stichflur läge (Hof-Ecke 16.12.2026): entfällt samt Tür und Möbeln
          const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4] as [number, number])];
          for (let ri = rooms.length - 1; ri >= 0; ri--) {
            const rm = rooms[ri]!;
            if (rm.kind !== 'service' && rm.kind !== 'common') continue;
            let ov = 0;
            try { ov = mpArea(polygonClipping.intersection(PQ(rm.ring), PQ(q))); } catch { ov = 0; }
            if (ov < 0.5 * rm.area) continue;
            rooms.splice(ri, 1);
            // Befunde mit Raumverweis nachziehen (Dok. 121 §17, Wohnheim-Fünfeck: Flächenbefund zeigte danach auf ein Flurstück)
            for (let k = findings.length - 1; k >= 0; k--) {
              if (findings[k]!.room === ri) findings.splice(k, 1);
              else if (findings[k]!.room > ri) findings[k]!.room--;
            }
            for (let k = doors.length - 1; k >= 0; k--) if (pointInRing(doors[k]!.into, rm.ring) && doors[k]!.kind === 'innen') doors.splice(k, 1);
            for (let k = furniture.length - 1; k >= 0; k--) if (pointInRing(furniture[k]!.at, rm.ring)) furniture.splice(k, 1);
            for (let k = windows.length - 1; k >= 0; k--) if (pointInRing(windows[k]!.at, rm.ring)) windows.splice(k, 1);
          }
          // schmaler Spalt (unter 1,5 m²): dem angrenzenden Flur zuschlagen statt eines eigenen „Flur 0,4 m²“ (Browserprüfung 16.12.2026)
          const host = areaOf(q) < 1.5 ? rooms.find((rm) => rm.kind === 'corridor' && (() => { try { return polygonClipping.union(PQ(rm.ring), PQ(q)).length === 1; } catch { return false; } })()) : undefined;
          const merged = host ? polygonClipping.union(PQ(host.ring), PQ(q)) : null;
          if (host && merged && merged[0]!.length === 1) {
            host.ring = merged[0]![0]!.slice(0, -1).map(([x, y]) => rp({ x, y }));
            host.area = r4(areaOf(host.ring));
          } else rooms.push({ ring: q.map(rp), kind: 'corridor', unit: bi * 1000 + (inLobby(q) ? CORE_LOBBY_UNIT : 0), workplaces: 0, area: r4(areaOf(q)), window: false });
          zones.push({ quad: q, facade: [] });
          allQuads.push(q);
        }
        const mid = add(a, mul(e, (t0 + t1) / 2));
        doors.push({ at: rp(mid), dir: e, width: CORE_DOOR, into: rp(add(mid, mul(out, Math.max(0.6, gap / 2)))), kind: 'treppenhaus' });
        coreDoorAt.set(ci, [...(coreDoorAt.get(ci) ?? []), mid]);
      }
    }
    // Kernzeichnung (16.12.2026, Browserprüfung: Treppenhaus war leer): Kern je Geschoss einmal, im ersten Abschnitt mit Tür dorthin –
    // Bürokernmuster, wenn es passt und seine Türkanten die Flurtüren tragen, sonst kompakter Kern (Treppe längs, Aufzug wenn Platz)
    const coreFits: OfficeCoreFit[] = [];
    for (const [ci, pts] of coreDoorAt) {
      if (drawnCores.has(ci)) continue;
      drawnCores.add(ci);
      const c = ccw([...coreQ[ci]!]);
      if (c.length !== 4) continue;
      const onSpan = (p: V, [a, b]: [V, V]) => { const d = sub(b, a), L = len(d) || 1; const t = dot(sub(p, a), d) / (L * L); return t >= -0.02 && t <= 1.02 && Math.abs(cross(d, sub(p, a))) / L < 0.3; };
      // Hochhaus: Sicherheitstreppenraum + Vorraum + Feuerwehraufzug (Nutzer 15.12.2026)
      // Tür an einer Langseite (Zentralkern-Hälfte 7,9 × 15,7 m: an der Stirn läge der Treppenlauf über die ganze Länge)
      const hhDoor = ((): V => {
        const edges = [0, 1, 2, 3].map((k) => [c[k]!, c[(k + 1) % 4]!] as [V, V]);
        const longL = Math.max(...edges.map(([p, q]) => len(sub(q, p))));
        const longs = edges.filter(([p, q]) => len(sub(q, p)) > longL - 0.3);
        // Zentralkern K8: Treppenräume diagonal – Tür an das Gegenende der Langseite (der Treppenraum liegt fern der Tür)
        const se = pairedStairEnd(c, coreQ.filter((q) => q.length === 4).map((q) => ccw([...q])));
        if (se) {
          const e = longs.find((ed) => pts.some((p) => onSpan(p, ed))) ?? longs[0]!;
          const d = sub(e[1], e[0]);
          const t = dot(sub(se, e[0]), d) / dot(d, d) > 0.5 ? 0.15 : 0.85;
          return add(e[0], mul(d, t));
        }
        return pts.find((p) => longs.some((e) => onSpan(p, e))) ?? pts[0]!;
      })();
      let fit: OfficeCoreFit | null = hh ? hochhausCoreFit(c, hhDoor, { service: true, lifts: coreLiftQ[ci] || undefined }) : null;
      for (const turn of [false, true])
        for (const front of [0, 1] as const) {
          if (fit) break;
          const f = officeCoreFit(turn ? [c[1]!, c[2]!, c[3]!, c[0]!] : c, front, turn);
          if (f && pts.every((p) => f.doorSpans.some((sp) => onSpan(p, sp)))) fit = f;
        }
      // Eckkern mit Anbau: Zwischenpodest zum Anbau (Variante B)
      if (!hh) {
        const ann = annexQ.find((a) => a.some((p) => c.some((q) => len(sub(p, q)) < 0.05)));
        const fb = ann ? podestFitToward(c, ann, (f) => pts.every((p) => f.doorSpans.some((sp) => onSpan(p, sp)))) : null;
        if (fb) fit = fb;
      }
      fit ??= compactCoreFit(c, pts[0]!);
      if (!fit) continue;
      coreFits.push(fit);
      // Türen des Kernmusters an der Kernaußenkante (Treppenraumtür zum Flur, Nutzer 15.12.2026: „Türen kollidieren mit einer Wand“):
      // liegt dahinter ein Flur, bekommt die Kernwand dort die Öffnung (T30-RS); sonst verschiebt sich die Tür in die Wand zum Vorraum
      for (const it of fit.items) {
        if (it.kind !== 'tuer' || !it.lines?.[0] || !it.lines[1]?.length) continue;
        const hinge = it.lines[0][0]!, shut = it.lines[1][0]!;
        const m = mul(add(hinge, shut), 0.5);
        const ed = sub(shut, hinge), el = len(ed) || 1;
        const nrm = { x: -ed.y / el, y: ed.x / el };
        const outP = [add(m, mul(nrm, 0.45)), add(m, mul(nrm, -0.45))].find((p) => !pointInRing(p, c));
        if (!outP) continue; // Tür im Kerninneren (Vorraum → Treppe)
        if (doors.some((x) => x.kind === 'treppenhaus' && len(sub(x.at, m)) < 0.9)) continue;
        if (!rooms.some((r) => r.kind === 'corridor' && pointInRing(outP, r.ring))) continue;
        doors.push({ at: rp(m), dir: mul(ed, 1 / el), width: r4(el), into: rp(outP), kind: 'treppenhaus' });
      }
      // Flurtür auf eine Türkante des Kerns (Vorraum) schieben, wenn sie daneben liegt (Stirnseite: sonst auf der Treppenraumwand)
      for (const p of pts) {
        if (fit.doorSpans.some((sp) => onSpan(p, sp))) continue;
        let best: { q: V; d: number } | null = null;
        for (const [a, b] of fit.doorSpans) {
          const d = sub(b, a), L = len(d);
          if (L < CORE_DOOR + 0.3) continue;
          const tt = Math.min(Math.max(dot(sub(p, a), d) / L, CORE_DOOR / 2 + 0.15), L - CORE_DOOR / 2 - 0.15);
          const q = add(a, mul(d, tt / L));
          if (!best || len(sub(q, p)) < best.d) best = { q, d: len(sub(q, p)) };
        }
        if (!best || best.d > 3) continue;
        const k = doors.findIndex((x) => x.kind === 'treppenhaus' && len(sub(x.at, p)) < 0.01);
        if (k >= 0) { const x = doors[k]!; const sh = sub(best.q, p); doors[k] = { ...x, at: rp(best.q), into: rp(add(x.into, sh)) }; }
      }
      // Eckkern an zwei Fluren (Nutzer 17.12.2026, Kern in der Innenecke): eine Flurtür, hinter der Schacht oder Aufzug des Musters liegt,
      // entfällt, solange der Kern eine andere Flurtür behält
      const solid = fit.items.filter((x) => x.ring.length && (x.kind === 'wand' || x.kind === 'aufzug' || x.kind === 'schacht'));
      const mine = doors.filter((x) => x.kind === 'treppenhaus' && c.some((q, k) => { const r = c[(k + 1) % 4]!, d = sub(r, q), L = len(d) || 1; const t = dot(sub(x.at, q), d) / (L * L); return t > -0.02 && t < 1.02 && Math.abs(cross(d, sub(x.at, q))) / L < 0.3; }));
      const blocked = mine.filter((x) => { const v = sub(x.at, x.into), L = len(v) || 1; const inP = add(x.at, mul(v, 0.3 / L)); return solid.some((sx) => pointInRing(inP, sx.ring)); });
      if (blocked.length && blocked.length < mine.length) for (const x of blocked) doors.splice(doors.indexOf(x), 1);
    }
    const nb = [...blocks.filter((bj) => bj !== bi).flatMap((bj) => [...mods.filter((m) => m.block === bj).map((m) => ({ quad: m.quad, draw: bi < bj })), ...(corr.get(bj) ?? []).map((q) => ({ quad: q, draw: bi < bj })), ]), ...adj];
    // Fuge zum Flur des nächsten Abschnitts: dort steht die Wand dieses Abschnitts (draw) – sie bekommt eine Rauchschutztür über die Flurbreite
    // (sonst endete der Flur an einer Wand; Abschnitte sind zugleich Rauchabschnitte, MBO §36 Abs. 4)
    for (const r of rooms.filter((x) => x.kind === 'corridor'))
      for (let k = 0; k < r.ring.length; k++) {
        const p0 = r.ring[k]!, p1 = r.ring[(k + 1) % r.ring.length]!;
        const L = len(sub(p1, p0));
        if (L < 1.2) continue;
        const e = mul(sub(p1, p0), 1 / L);
        const mid = mul(add(p0, p1), 0.5);
        const outN = { x: e.y, y: -e.x };
        const o = [add(mid, mul(outN, 0.2)), add(mid, mul(outN, -0.2))].find((p) => !pointInRing(p, r.ring));
        if (!o) continue;
        const other = blocks.filter((bj) => bj > bi).flatMap((bj) => corr.get(bj) ?? []).find((q) => pointInRing(o, q)) ?? adj.find((x) => x.draw && pointInRing(o, x.quad));
        if (!other) continue;
        doors.push({ at: rp(mid), dir: e, width: Math.round(Math.min(2.0, L - 0.4) * 100) / 100, into: rp(o), kind: 'innen', smoke: true });
      }
    // Möbel ganz im eigenen Raum – auch ohne Beschnitt (vierte Paritätsprüfung 16.12.2026: am Vieleck-EG lagen WC-Reihe und Küchenzeile
    // des schräg beschnittenen Moduls außerhalb jedes Raums); WC-Raum und Küche, die dabei leer werden, an einer freien Wand neu ausstatten
    fitFurniture(rooms, furniture);
    for (const r of rooms) {
      const has = (t: string) => furniture.some((m) => m.type === t && pointInRing(m.at, r.ring));
      if (r.kind === 'wc' && !has('wc')) { placeAlongWalls(r.ring, furniture, doors, windows, 'wc', 0.4, 0.7, 0.6); placeAlongWalls(r.ring, furniture, doors, windows, 'waschtisch', 0.6, 0.45, 0.6); }
      if (r.kind === 'kitchen' && !has('kuechenzeile')) placeAlongWalls(r.ring, furniture, doors, windows, 'kuechenzeile', 2.4, 0.6, 1.2) || placeAlongWalls(r.ring, furniture, doors, windows, 'kuechenzeile', 1.8, 0.6, 1.0);
    }
    smokeSections(rooms, doors, findings);
    // Restflächen (16.12.2026, Browserprüfung Punkthaus: neben dem Kern blieben zwei Felder leer): Geschossfläche des Abschnitts minus
    // Zimmer, Flure und Kerne; Stücke ab 4 m² und 1,8 m Breite werden Nebenräume (Etagenoffice, Lager bzw. Gemeinschaftsraum) mit Tür
    // zum Flur, sonst zum Kern
    const env = gfa.get(bi);
    if (env?.length && !lobby) {
      const P = (r: readonly V[]): [number, number][][] => [r.map((q) => [Math.round(q.x * 1e4) / 1e4, Math.round(q.y * 1e4) / 1e4] as [number, number])];
      const grow = (r: readonly V[]) => { const c = centroid([...r]); return r.map((q) => add(q, mul(sub(q, c), 0.004 / Math.max(len(sub(q, c)), 1e-6)))); };
      let rest: MultiPolygon = [];
      try {
        let e: MultiPolygon = polygonClipping.union(P(env[0]!), ...env.slice(1).map((q) => P(q)));
        const ol = outline?.get(bi);
        if (ol) e = polygonClipping.intersection(e, P(ol));
        const taken = [...allQuads, ...rooms.map((r) => r.ring), ...coreQ, ...annexQ];
        rest = polygonClipping.difference(e, ...taken.map((q) => P(grow(q))));
      } catch { rest = []; }
      for (const poly of rest) {
        const ring = poly[0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
        if (ring.length < 3) continue;
        const q = ccw(ring), A = areaOf(q);
        if (A < 4) continue;
        const perim = q.reduce((t, a, k) => t + len(sub(q[(k + 1) % q.length]!, a)), 0);
        if ((2 * A) / perim < 0.9) continue; // schmaler Streifen (Breite < 1,8 m): bleibt Wandzone
        // Tür: längste gemeinsame Kante mit einem Flur, sonst mit einem Kern
        let best: { at: V; dir: V; into: V; L: number; core: boolean; score: number } | null = null;
        for (let k = 0; k < q.length; k++) {
          const a = q[k]!, b = q[(k + 1) % q.length]!;
          const d = sub(b, a), L = len(d);
          if (L < CORE_DOOR + 0.3) continue;
          const e = mul(d, 1 / L), out = { x: e.y, y: -e.x };
          const m = add(mul(add(a, b), 0.5), mul(out, 0.35));
          const hall = rooms.find((r) => r.kind === 'corridor' && pointInRing(m, r.ring));
          // Kern nur über seinen Vorraum (Nutzer 15.12.2026: keine Tür in Treppenraum oder Schacht); sonst Nebenraum daneben (Lager hinter Lager)
          const core = !hall && coreQ.some((c) => pointInRing(m, c)) && coreFits.some((f) => f.items.some((it) => it.kind === 'vorraum' && pointInRing(m, it.ring)));
          const side = !hall && !core && rooms.some((r) => r.kind === 'service' && pointInRing(m, r.ring));
          if (!hall && !core && !side) continue;
          const score = (hall ? 100 : side ? 50 : 0) + L;
          if (!best || score > best.score) best = { at: mul(add(a, b), 0.5), dir: e, into: add(mul(add(a, b), 0.5), mul(out, -0.6)), L, core, score };
        }
        // ohne Tür zu Flur, Nebenraum oder Kernvorraum: grenzt das Stück an einen Kern (Streifen zwischen Kern und Fassade, Punkthaus
        // 15.12.2026), wird es Installationsschacht des Kerns (geschlossen, keine Tür in Treppenraum oder Aufzug); sonst bleibt es
        // Wand-/Schachtzone wie bisher
        if (!best) {
          // Kontakt: eine Kante des Stücks liegt höchstens 0,4 m (Kernwand) vor dem Kern, auf mindestens 1,5 m Länge
          const touchCore = (bas: readonly V[]) => q.some((a0, k) => {
            const b0 = q[(k + 1) % q.length]!;
            const L0 = len(sub(b0, a0));
            if (L0 < 1.5) return false;
            const n0 = { x: (b0.y - a0.y) / L0, y: -(b0.x - a0.x) / L0 };
            return [0.25, 0.5, 0.75].every((tt) => { const m0 = add(a0, mul(sub(b0, a0), tt)); return pointInRing(add(m0, mul(n0, 0.4)), bas) || pointInRing(add(m0, mul(n0, -0.4)), bas); });
          });
          for (const f of coreFits) {
            const bas = f.items.find((it) => it.kind === 'basis');
            if (!bas || !touchCore(bas.ring)) continue;
            f.items.push({ kind: 'schacht', ring: q.map(rp), label: 'S' });
            zones.push({ quad: q, facade: facadeOf(q) });
            allQuads.push(q);
            break;
          }
          continue;
        }
        const fac = facadeOf(q);
        const unit = bi * 1000 + 900 + rooms.filter((r) => r.unit >= bi * 1000 + 900).length;
        rooms.push({ ring: q.map(rp), kind: 'service', unit, workplaces: 0, area: r4(A), window: fac.length > 0 });
        zones.push({ quad: q, facade: fac });
        allQuads.push(q);
        doors.push({ at: rp(best.at), dir: best.dir, width: best.core ? CORE_DOOR : DOOR, into: rp(best.into), kind: best.core ? 'treppenhaus' : 'innen' });
        for (const k of fac) { const a = q[k]!, b = q[(k + 1) % q.length]!; const L = len(sub(b, a)); if (L >= 1.5) windows.push({ at: rp(mul(add(a, b), 0.5)), dir: mul(sub(b, a), 1 / L), width: r4(Math.min(2.4, L - 0.9)) }); }
      }
    }
    const walls = planarWalls(rooms, zones, [...coreQ, ...annexQ], nb, doors);
    // Variante B (Nutzer 17.12.2026 „Podest im Winkel“): stößt der Treppenraum an den Anbau, setzt der Anbau das Podest fort (offen)
    const realFits = coreFits.filter((f) => f.items.length > 2); // ohne bereits gezeichnete Anbauten
    const annexOnStair = annexQ.filter((a) => realFits.some((f) => stairOnAnnex(f, a) > 1.2));
    openAnnexEdges(walls, annexOnStair, realFits);
    for (const a of annexQ) if (!drawnAnnex.has(a) && drawnAnnex.add(a) && coreQ.some((c) => c.some((p) => a.some((q) => len(sub(p, q)) < 0.05)))) coreFits.push({ pattern: 'rand', items: [{ kind: 'basis', ring: a.map(rp) }, { kind: annexOnStair.includes(a) ? 'treppe' : 'schacht', ring: a.map(rp) }], doorSpans: [] });
    // Zimmer ohne Schrank (schiefe Module am Vieleck: Garderobe beim Einpassen entfallen, Formvergleich 15.12.2026): Schrank 1,0 × 0,6 m
    // bzw. Garderobe 0,4 m an einer freien Wand des Zimmers
    for (const g of rooms) {
      if (g.kind !== 'guest' && g.kind !== 'student') continue;
      const unitRooms = rooms.filter((x) => x.unit === g.unit && x.kind !== 'bath');
      if (furniture.some((x) => x.type === 'kleiderschrank' && unitRooms.some((u) => pointInRing(x.at, u.ring)))) continue;
      const put = () => placeAlongWalls(g.ring, furniture, doors, windows, 'kleiderschrank', 1.0, 0.6) || placeAlongWalls(g.ring, furniture, doors, windows, 'kleiderschrank', 0.8, 0.4, 0.5);
      if (put()) continue;
      // Keilzimmer an der Gehrung (Dok. 121 §17, Achteck-Ring): zweiter Schreibtisch mit Stuhl bzw. Sessel weichen dem Schrank
      const inG = (t: string) => furniture.filter((x) => x.type === t && pointInRing(x.at, g.ring));
      const drop = (m: OfficeFurniture | undefined) => { if (!m) return false; furniture.splice(furniture.indexOf(m), 1); return true; };
      const desks = inG('schreibtisch');
      if (desks.length > 1) {
        const d2 = desks[desks.length - 1]!;
        const chair = inG('stuhl').sort((x, y) => Math.hypot(x.at.x - d2.at.x, x.at.y - d2.at.y) - Math.hypot(y.at.x - d2.at.x, y.at.y - d2.at.y))[0];
        drop(d2); drop(chair);
        if (put()) continue;
      }
      if (drop(inG('sessel')[0]) && put()) continue;
      // zuletzt der zweite Nachttisch, dann ein schmaler Schrank (0,6 m)
      const nts = inG('nachttisch');
      if (nts.length > 1 && drop(nts[1]) && put()) continue;
      placeAlongWalls(g.ring, furniture, doors, windows, 'kleiderschrank', 0.6, 0.4, 0.5);
    }
    // Gemeinschaftsraum, in dem nach dem Beschnitt keine Küche und kein Tisch Platz fand (Keil am Vieleck, 6,4 m², Formvergleich
    // 15.12.2026): Lager statt eines leeren Aufenthaltsraums
    for (const rm of rooms) if (rm.kind === 'common' && !furniture.some((x) => pointInRing(x.at, rm.ring))) { rm.kind = 'service'; rm.name = 'Lager'; }
    // Mindestfläche am fertigen Raum (Dok. 121 §17, Achteck-/Rundbau-Ring): Keilzimmer werden nach dem Modul bis zur Gehrung verlängert
    // (Rechteck 11,3 m², fertig 14,8–15,6 m²) – der Befund aus dem Modulrechteck entfällt, wenn der fertige Raum die Fläche hält
    for (let k = findings.length - 1; k >= 0; k--) {
      const x = findings[k]!;
      const rm = x.kind === 'roomArea' ? rooms[x.room] : undefined;
      // Zweier-Apartment an einer Gehrungsecke unter 18 m² (Zufallsprüfung 16.12.2026: Sechseck-Ring): Einzelzimmer mit einem Bett
      if (rm && rm.name === 'Zweier-Apartment' && Math.abs(areaOf(rm.ring)) >= STUDENT_ROOM_MIN - 1e-6 && Math.abs(areaOf(rm.ring)) < 2 * STUDENT_ROOM_MIN * 0.75 - 1e-6) {
        for (const ty of ['bett-einzel', 'schreibtisch', 'stuhl']) {
          const inside = furniture.filter((m) => m.type === ty && pointInRing(m.at, rm.ring));
          if (inside.length > 1) furniture.splice(furniture.indexOf(inside[inside.length - 1]!), 1);
        }
        delete rm.name;
        findings.splice(k, 1);
        continue;
      }
      // Wohnheimzimmer, das auch fertig unter 12 m² bleibt (Gehrungsecke, Zweier-Apartment 11,3 m²): Gemeinschaftsraum mit Küchenzeile
      if (rm && rm.kind === 'student' && Math.abs(areaOf(rm.ring)) < STUDENT_ROOM_MIN - 1e-6 && Math.abs(areaOf(rm.ring)) >= 8) {
        for (let i = furniture.length - 1; i >= 0; i--) if (pointInRing(furniture[i]!.at, rm.ring)) furniture.splice(i, 1);
        rm.kind = 'common';
        delete rm.name;
        placeAlongWalls(rm.ring, furniture, doors, windows, 'kuechenzeile', 2.4, 0.6, 1.2) || placeAlongWalls(rm.ring, furniture, doors, windows, 'kuechenzeile', 1.8, 0.6, 1.0);
        placeAlongWalls(rm.ring, furniture, doors, windows, 'esstisch', 1.2, 0.8, 1.0);
        findings.splice(k, 1);
        continue;
      }
      if (rm && (rm.kind === 'guest' || rm.kind === 'student') && Math.abs(areaOf(rm.ring)) >= (rm.kind === 'student' ? STUDENT_ROOM_MIN : HOTEL_ROOM_MIN) - 1e-6) findings.splice(k, 1);
    }
    out.set(bi, { rooms, walls, doors, windows, furniture, findings, workplaces: 0, ...(coreFits.length ? { coreFits } : {}) });
  }
  resolveOverlaps(out);
  addMissingWindows(out);
  furnishEmptyBaths(out);
  ensureOwnBath(out);
  // Wohnheim: Reststücke werden Gemeinschaftsräume – am Hofring mit acht Gliedern waren es 9 auf 31 Zimmer (Zufallsprüfung 16.12.2026).
  // Je Geschoss genügen ein Gemeinschaftsraum je 8 Zimmer, mindestens 1,2 m² je Zimmer; die größten bleiben, Gruppenküchen
  // (Flurgemeinschaft) immer, die übrigen werden Abstellräume
  {
    const all = [...out.values()].flatMap((L) => L.rooms.map((r) => ({ L, r })));
    const nStud = all.filter((x) => x.r.kind === 'student').length;
    const commons = all.filter((x) => x.r.kind === 'common').sort((a, b) => Number(b.r.name === 'Gruppenküche') - Number(a.r.name === 'Gruppenküche') || b.r.area - a.r.area);
    // Flurgemeinschaft: Küchen nach Gruppen, keine Begrenzung
    const maxN = commons.some((x) => x.r.name === 'Gruppenküche') ? Infinity : Math.max(1, Math.ceil(nStud / 8));
    let kept = 0, keptA = 0;
    for (const x of commons) {
      if (x.r.name === 'Gruppenküche' || kept < maxN || keptA < 1.2 * nStud) { kept++; keptA += x.r.area; continue; }
      for (let i = x.L.furniture.length - 1; i >= 0; i--) if (pointInRing(x.L.furniture[i]!.at, x.r.ring)) x.L.furniture.splice(i, 1);
      x.r.kind = 'service';
      x.r.name = 'Abstellraum';
      placeAlongWalls(x.r.ring, x.L.furniture, x.L.doors, x.L.windows, 'regal', 1.2, 0.4, 0.8);
    }
  }
  // Möbel außerhalb jedes Raums (Zufallsprüfung 16.12.2026: Küchenzeile eines beschnittenen Gemeinschaftsraums am vereinfachten Hofring):
  // entfernen; dem Gemeinschaftsraum ohne Küchenzeile eine an einer freien Wand
  // spitze Außenecke am Knick: Gemeinschaftsraum (Nutzer 17.12.2026), Tür am Flur wie jeder Nebenraum
  const commonQ = meshDatas.filter((m) => m.properties.type === 'room' && m.properties.floorIndex === floor0 && (m.properties as { cornerCommon?: boolean }).cornerCommon).flatMap((m) => boxQuads(m.mesh.positions));
  for (const L of out.values()) {
    for (const r of L.rooms) {
      if (r.kind === 'corridor' || !commonQ.some((q) => pointInRing(centroidOf(r.ring), q))) continue;
      for (let i = L.furniture.length - 1; i >= 0; i--) if (pointInRing(L.furniture[i]!.at, r.ring)) L.furniture.splice(i, 1);
      r.kind = 'common';
      r.name = 'Gemeinschaftsraum';
    }
    for (let i = L.furniture.length - 1; i >= 0; i--) if (!L.rooms.some((r) => pointInRing(L.furniture[i]!.at, r.ring))) L.furniture.splice(i, 1);
    for (const r of L.rooms)
      if (r.kind === 'common' && !L.furniture.some((m) => m.type === 'kuechenzeile' && pointInRing(m.at, r.ring)))
        placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'kuechenzeile', 2.4, 0.6, 1.2) || placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'kuechenzeile', 1.8, 0.6, 1.0);
  }
  return out;
}

/** Möbel im Rahmen eines Moduls (ohne Spiegeln): [Art, u, v, Tiefenrichtung 'u' | 'u-' | 'v' | 'v-', Breite, Tiefe] */
function lodgingFurn(f: Frame, items: [string, number, number, 'u' | 'u-' | 'v' | 'v-', number, number][]): OfficeFurniture[] {
  return items.map(([type, u, v, dd, w, d]) => {
    const dep = dd === 'u' ? f.ex : dd === 'u-' ? mul(f.ex, -1) : dd === 'v' ? f.n : mul(f.n, -1);
    const back = rp(at(f, u, v));
    const dir = { x: dep.y, y: -dep.x };
    return { type, back, rotation: r4((Math.atan2(dir.y, dir.x) * 180) / Math.PI), w, d, at: rp(add(back, mul(dep, d / 2))) };
  });
}

/** Rechteck-Kern ohne Überdeckung mit anderen Flächen: je überdeckender Fläche die Kernkante mit der kleineren Überdeckung zurücknehmen */
export function trimCore(core: readonly V[], others: readonly (readonly V[])[], exact = false): V[] {
  const r = trimCoreOnce(core, others, exact);
  if (exact || r.length !== 4) return r;
  // Kern auf unter 5 m gekappt (schräge Zeile: der vorbeiführende Flur kappte den 30-m²-Kern über sein Rechteck auf 4,8 × 4,5 m, kein
  // Aufzug): nur um die echte Schnittfläche zurücknehmen, wenn das mehr Kern lässt
  const sides = (x: readonly V[]) => [len(sub(x[1]!, x[0]!)), len(sub(x[3]!, x[0]!))];
  const s0 = sides(ccw([...core])), s1 = sides(r);
  if (Math.min(...s1) >= 5 || Math.min(...s0) < 5) return r;
  const e = trimCoreOnce(core, others, true);
  return e.length === 4 && Math.abs(areaOf(e)) > Math.abs(areaOf(r)) + 1 && Math.min(...sides(e)) > Math.min(...s1) ? e : r;
}

function trimCoreOnce(core: readonly V[], others: readonly (readonly V[])[], exact: boolean): V[] {
  const q = ccw([...core]);
  if (q.length !== 4) return q;
  const o = q[0]!, ex0 = sub(q[1]!, o), L = len(ex0);
  if (L < 1e-6) return q;
  const ex = mul(ex0, 1 / L), ny = { x: -ex.y, y: ex.x };
  // geschert (Gelenk mit Gehrung, Vieleck-Ring 16.12.2026): kein Rechteck – unverändert lassen, sonst entstünde ein falscher Rahmen
  const side = (a: V, b: V) => { const d = sub(b, a); return Math.abs(dot(d, ex)) / Math.max(len(d), 1e-9); };
  if (side(o, q[3]!) > 0.02 || side(q[1]!, q[2]!) > 0.02) return q;
  let u0 = 0, u1 = L, v0 = 0, v1 = dot(sub(q[2]!, o), ny);
  // exact (Vieleck-Zentralkern, sechste Prüfung 16.12.2026): nur um die echte Schnittfläche zurücknehmen – schräge Ringglieder kappten
  // den 7-m-Kern sonst über ihr umschließendes Rechteck auf 2,6 m (kein Aufzug)
  const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [v.x, v.y] as [number, number])];
  for (const r0 of others) {
    let parts: V[][] = [r0 as V[]];
    if (exact) {
      try {
        parts = polygonClipping.intersection(PQ(q), PQ(r0)).map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((r) => areaOf(r) >= 0.05);
      } catch { /* ganzes Stück */ }
    }
    for (const r of parts) {
      const us = r.map((p) => dot(sub(p, o), ex)), vs = r.map((p) => dot(sub(p, o), ny));
      const a0 = Math.min(...us), a1 = Math.max(...us), b0 = Math.min(...vs), b1 = Math.max(...vs);
      const ou = Math.min(u1, a1) - Math.max(u0, a0), ov = Math.min(v1, b1) - Math.max(v0, b0);
      if (ou <= 0.05 || ov <= 0.05) continue;
      // in der Richtung mit der kleineren Überdeckung zurücknehmen
      if (ou <= ov) { if (a0 <= u0 + 1e-3) u0 = a1; else u1 = a0; }
      else { if (b0 <= v0 + 1e-3) v0 = b1; else v1 = b0; }
      if (u1 - u0 < 1 || v1 - v0 < 1) return q;
    }
  }
  const P = (u: number, v: number) => add(o, add(mul(ex, u), mul(ny, v)));
  return [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
}

/**
 * Flure über Abschnittsgrenzen verbinden (Winkel aus zwei Abschnitten, Prüfbild Hotel-Winkel 15.12.2026): endet ein Flurstück an einem
 * Zimmermodul und liegt dahinter (≤ 12 m) ein anderer Flur, läuft der Flur durch die Module weiter. Die Reststücke bleiben Zimmer, wenn
 * sie breit genug sind (≥ 2,9 m; ab 4,2 m barrierefrei möglich), sonst Etagenoffice.
 */
/**
 * Module unter Flurflächen (Flurverbindungen an Ecken und Gelenken, Hof 16.12.2026: Nebenraum lag unter dem Stichflur zum Kern):
 * Überlappung über 0,3 m² wird abgeschnitten; bleibt weniger als 40 % bzw. unter 4 m², entfällt das Modul
 */
function clearUnderCorridors(mods: Module[], corr: Map<number, V[][]>): void {
  const P = (r: readonly V[]): [number, number][][] => [r.map((q) => [Math.round(q.x * 1e4) / 1e4, Math.round(q.y * 1e4) / 1e4] as [number, number])];
  const halls = [...corr.values()].flat();
  for (const m of [...mods]) {
    const A = areaOf(m.quad);
    const hit = halls.filter((h) => { try { return mpArea(polygonClipping.intersection(P(m.quad), P(h))) > 0.3; } catch { return false; } });
    if (!hit.length) continue;
    let rest: MultiPolygon;
    try { rest = polygonClipping.difference(P(m.quad), ...hit.map(P)); } catch { continue; }
    const rings = rest.map((poly) => poly[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).sort((a, b) => areaOf(b) - areaOf(a));
    const best = rings[0];
    if (!best || areaOf(best) < Math.max(4, 0.4 * A) || best.length > 6) { mods.splice(mods.indexOf(m), 1); continue; }
    m.quad = ccw(best);
  }
}
function linkCorridors(mods: Module[], corr: Map<number, V[][]>): void {
  const halls = [...corr.entries()].flatMap(([b, qs]) => qs.map((q) => ({ b, q: ccw([...q]) })));
  const inHall = (p: V, skip: V[]) => halls.find((h) => h.q !== skip && pointInRing(p, h.q));
  for (const h of [...halls]) {
    for (let k = 0; k < h.q.length; k++) {
      const a = h.q[k]!, b = h.q[(k + 1) % h.q.length]!;
      const d0 = sub(b, a), L = len(d0);
      if (L < 1.2 || L > 3.5) continue; // nur Flurenden (Stirnkanten)
      const out = { x: d0.y / L, y: -d0.x / L };
      const mid = mul(add(a, b), 0.5);
      if (!mods.some((m) => pointInRing(add(mid, mul(out, 0.4)), m.quad))) continue;
      // Weg bis zum nächsten Flur: nur durch Module
      let reach = -1;
      for (let t = 0.5; t <= 12; t += 0.25) {
        const p = add(mid, mul(out, t));
        if (inHall(p, h.q)) { reach = t; break; }
        if (!mods.some((m) => pointInRing(p, m.quad))) break;
      }
      if (reach < 0) continue;
      const tgt = inHall(add(mid, mul(out, reach)), h.q)!;
      const t1 = Math.min(...tgt.q.map((p) => dot(sub(p, mid), out)).filter((x) => x > -0.01), reach);
      const link = [a, b, add(b, mul(out, t1)), add(a, mul(out, t1))];
      halls.push({ b: h.b, q: ccw(link) });
      corr.set(h.b, [...(corr.get(h.b) ?? []), link]);
      // Module im Weg teilen
      const ex = mul(d0, 1 / L);
      for (const m of [...mods]) {
        const c = centroid(m.quad);
        const lu = (p: V) => dot(sub(p, a), ex), lv = (p: V) => dot(sub(p, mid), out);
        const mu = m.quad.map(lu), mv = m.quad.map(lv);
        if (Math.max(...mv) < 0.05 || Math.min(...mv) > t1 - 0.05 || Math.max(...mu) < 0.05 || Math.min(...mu) > L - 0.05) continue;
        if (!pointInRing(c, m.quad)) continue;
        const f = frameOf(m.quad, m.toward);
        if (!f) continue;
        // Weg quer zum Modul (u-Richtung des Moduls ∥ Flurkante)
        const us = link.map((p) => dot(sub(p, f.o), f.ex));
        const k0 = Math.max(0, Math.min(...us)), k1 = Math.min(f.W, Math.max(...us));
        if (k1 - k0 < 0.5) continue;
        mods.splice(mods.indexOf(m), 1);
        for (const [u0, u1] of [[0, k0], [k1, f.W]] as const) {
          const w = u1 - u0;
          if (w < 1.2) continue;
          const q = [at(f, u0, 0), at(f, u1, 0), at(f, u1, f.D), at(f, u0, f.D)];
          const kind: Module['kind'] = w >= 4.2 && m.kind === 'Room-BF' ? 'Room-BF' : w >= 2.9 ? 'Room' : 'Service';
          mods.push({ ...m, quad: q, kind });
        }
      }
    }
  }
}

/**
 * Flurstücke an einem Knick (Strips im Winkel ≠ 90°, Prüfstand „Knick“): die Stirnkanten beider Stücke liegen schräg zueinander und haben
 * keine gemeinsame Kante – ein Zwickel aus beiden Stirnkanten verbindet sie.
 */
function jointCorridors(corr: Map<number, V[][]>): void {
  const halls = [...corr.entries()].flatMap(([b, qs]) => qs.map((q) => ({ b, q: ccw([...q]) })));
  const ends = halls.flatMap((h) => h.q.map((a, k) => ({ h, a, b: h.q[(k + 1) % h.q.length]! })).filter((e) => { const L = len(sub(e.b, e.a)); return L >= 1.2 && L <= 3.5; }));
  const done = new Set<string>();
  for (const e1 of ends)
    for (const e2 of ends) {
      if (e1.h === e2.h) continue;
      const key = [halls.indexOf(e1.h), halls.indexOf(e2.h)].sort().join(':');
      if (done.has(key)) continue;
      const m1 = mul(add(e1.a, e1.b), 0.5), m2 = mul(add(e2.a, e2.b), 0.5);
      if (len(sub(m1, m2)) > 2.5) continue;
      const d1 = sub(e1.b, e1.a), d2 = sub(e2.b, e2.a);
      // schon kollinear (gerader Stoß): verbunden
      if (Math.abs(cross(d1, d2)) / (len(d1) * len(d2)) < 0.05 && Math.abs(cross(d1, sub(e2.a, e1.a))) / len(d1) < 0.15) continue;
      // Zwickel: e1.a → e1.b → (Ecken von e2, so dass kein Kreuz entsteht)
      const q1 = [e1.b, e1.a, e2.b, e2.a], q2 = [e1.b, e1.a, e2.a, e2.b];
      const simple = (q: V[]) => { const c = (i: number) => cross(sub(q[(i + 1) % 4]!, q[i]!), sub(q[(i + 2) % 4]!, q[(i + 1) % 4]!)); const s0 = Math.sign(c(0)); return [1, 2, 3].every((i) => Math.sign(c(i)) === s0 || Math.abs(c(i)) < 1e-6); };
      const q = simple(q1) ? q1 : simple(q2) ? q2 : null;
      if (!q || areaOf(q) < 0.05 || areaOf(q) > 10) continue;
      // Zwickel schon Flur (rechtwinkliger Stoß, Ringflur am Zentralkern): die Stücke berühren sich, kein Dreieck darüber
      // (Nutzer 15.12.2026: „Versätze oder Löcher in den Fluren“)
      const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4] as [number, number])];
      let open = 1;
      try { open = mpArea(polygonClipping.difference(PQ(ccw(q)), ...halls.map((h) => PQ(h.q)) as [[number, number][][], ...[number, number][][][]])); } catch { open = 1; }
      if (open < 0.05) continue;
      done.add(key);
      corr.set(e1.h.b, [...(corr.get(e1.h.b) ?? []), ccw(q)]);
    }
}

/**
 * Hotel-Erdgeschoss (Dok. 121 §2.1, 15.12.2026) auf dem Raster der Zimmergeschosse: zusammenhängende Modulreihen an einer Flurseite werden
 * Räume. Im ersten Abschnitt: längste Fassadenreihe → Frühstücksraum (Tische zu viert, Buffet), Reihe am Kern → Lobby mit Rezeption und
 * Sitzgruppe; Einzelmodule am Kern → WC Damen/Herren, neben dem Frühstück → Frühstücksküche, übrige → Gepäck/Büro/Lager. Weitere Abschnitte:
 * längste Reihe → Tagungsraum.
 */
type EgState = { n: number; breakfast: boolean; meetings: number; k: number; lounges: number; kitchen: boolean };
/** EG-Programm vollständig: weitere Abschnitte im Erdgeschoss bleiben Gästezimmer */
const egFull = (s: EgState) => s.breakfast && s.n === 0 && s.k >= 4 && s.meetings + s.lounges >= 1;
function lobbyFloor(groups: { m: Module; f: Frame }[][], coreQ: readonly V[][], first: boolean, inAny: (p: V, skip?: readonly V[]) => boolean, facadeOf: (q: V[]) => number[], wcLeft: EgState): { rooms: OfficeRoom[]; doors: OfficeDoor[]; windows: OfficeWindow[]; furniture: OfficeFurniture[]; zones: { quad: V[]; facade: number[] }[]; rest: Set<Module> } {
  // Module über das Programm hinaus bleiben Gästezimmer (unabhängige Prüfung 16.12.2026: Häuser mit einem Abschnitt füllten das EG mit Lounges)
  const rest = new Set<Module>();
  const rooms: OfficeRoom[] = [], doors: OfficeDoor[] = [], windows: OfficeWindow[] = [], furniture: OfficeFurniture[] = [];
  const zones: { quad: V[]; facade: number[] }[] = [];
  // zusammenhängende Läufe je Flurseite
  type Run = { f: Frame; u0: number; u1: number; mods: { m: Module; f: Frame }[]; facade: boolean; core: number };
  const runs: Run[] = [];
  const coreC = coreQ.map(centroid);
  for (const g0 of groups) {
    const g = [...g0].sort((a, b) => dot(a.f.o, a.f.ex) - dot(b.f.o, b.f.ex));
    let cur: Run | null = null;
    for (const x of g) {
      const f0 = g[0]!.f;
      const u = dot(sub(x.f.o, f0.o), f0.ex);
      if (cur && u - cur.u1 < 0.5 && Math.abs(x.f.D - cur.f.D) < 0.3) { cur.u1 = u + x.f.W; cur.mods.push(x); continue; }
      cur = { f: f0, u0: u, u1: u + x.f.W, mods: [x], facade: false, core: Infinity };
      runs.push(cur);
    }
  }
  for (const r of runs) {
    const D = r.mods[0]!.f.D;
    r.facade = !r.mods.some((x) => x.m.dark) && !inAny(add(at(r.f, (r.u0 + r.u1) / 2, D), mul(r.f.n, 0.3)), r.mods[0]!.m.quad);
    r.core = Math.min(...coreC.map((c) => Math.min(len(sub(at(r.f, r.u0, 0), c)), len(sub(at(r.f, r.u1, 0), c)))));
  }
  const used = new Set<Run>();
  const room = (r: Run, u0: number, u1: number, kind: OfficeRoom['kind'], name: string, unit: number) => {
    const D = r.mods[0]!.f.D;
    const q = ccw([at(r.f, u0, 0), at(r.f, u1, 0), at(r.f, u1, D), at(r.f, u0, D)].map(rp));
    rooms.push({ ring: q, kind, unit, workplaces: 0, area: r4(areaOf(q)), window: r.facade, name });
    zones.push({ quad: q, facade: facadeOf(q) });
    if (r.facade) for (let u = u0 + 1.8; u < u1 - 0.9; u += 3.6) windows.push({ at: rp(at(r.f, Math.min(u, u1 - 1.0), D)), dir: r.f.ex, width: Math.min(2.4, u1 - u0 - 0.6) });
    return { D, q };
  };
  const put = (f: Frame, type: string, u: number, v: number, dep: V, w: number, d: number) => {
    const back = rp(at(f, u, v));
    const dir = { x: dep.y, y: -dep.x };
    furniture.push({ type, back, rotation: r4((Math.atan2(dir.y, dir.x) * 180) / Math.PI), w, d, at: rp(add(back, mul(dep, d / 2))) });
  };
  const door = (f: Frame, u: number, width: number) => doors.push({ at: rp(at(f, u, 0)), dir: f.ex, width, into: rp(at(f, u, 1)), kind: 'innen' });
  let unit = 1;
  // 1. Frühstücksraum bzw. Tagungsraum: längste Fassadenreihe
  // kleiner Ring (Achteck Ø 24): Frühstück auch in einer kürzeren Reihe, wenn noch keins liegt
  let big: Run | undefined = runs.filter((r) => r.facade && r.u1 - r.u0 >= (wcLeft.breakfast ? 7 : 5.5)).sort((a, b) => b.u1 - b.u0 - (a.u1 - a.u0))[0];
  // die Lobby geht vor: hat der erste Abschnitt nur eine Reihe, kommt das Frühstück in einen späteren
  if (first && big && runs.length < 2) big = undefined;
  // Frühstücksraum/Tagungsraum höchstens ≈ 14 m an der Fassade (≈ 100 m²); der Rest der Reihe wird eine eigene Reihe (Tagungsraum, Lager …)
  if (big && big.u1 - big.u0 > 16) {
    let u = big.u0, cut = -1;
    for (let i = 0; i < big.mods.length - 1; i++) {
      u += big.mods[i]!.f.W;
      if (u - big.u0 >= 10 && u - big.u0 <= 15) cut = i + 1;
    }
    if (cut > 0) {
      const w = big.mods.slice(0, cut).reduce((t, x) => t + x.f.W, 0);
      runs.push({ ...big, u0: big.u0 + w, mods: big.mods.slice(cut) });
      big.u1 = big.u0 + w;
      big.mods = big.mods.slice(0, cut);
    }
  }
  // Frühstück einmal je Geschoss (im ersten Abschnitt mit langer Fassadenreihe), dann höchstens zwei Tagungsräume, sonst Lounge
  const bigKind: 'breakfast' | 'meeting' | 'common' = !wcLeft.breakfast ? 'breakfast' : wcLeft.meetings < 2 ? 'meeting' : 'common';
  // fehlen noch WC/Nebenräume, wird die Reihe in Einzelmodule geteilt statt Lounge
  if (big && bigKind === 'common' && (wcLeft.n > 0 || wcLeft.k < 4)) big = undefined;
  // eine Lounge je Geschoss reicht: weitere lange Reihen bleiben Gästezimmer
  if (big && bigKind === 'common' && wcLeft.lounges >= 1) { for (const x of big.mods) rest.add(x.m); used.add(big); big = undefined; }
  const breakfastHere = !!big && bigKind === 'breakfast';
  if (big) {
    used.add(big);
    if (bigKind === 'breakfast') wcLeft.breakfast = true;
    else if (bigKind === 'meeting') wcLeft.meetings++;
    else wcLeft.lounges++;
    const { D } = room(big, big.u0, big.u1, bigKind, bigKind === 'breakfast' ? 'Frühstück' : bigKind === 'meeting' ? 'Tagungsraum' : 'Lounge', unit++);
    const f = big.f, L = big.u1 - big.u0;
    door(f, big.u0 + Math.min(1.5, L / 4), DOOR_BF);
    if (L > 12) door(f, big.u1 - 1.5, DOOR_BF);
    if (bigKind === 'common') {
      for (let u = big.u0 + 2.2; u + 1.6 <= big.u1 - 0.6; u += 4.2) put(f, 'sitzgruppe', u, D - TF - 0.1, mul(f.n, -1), 3.2, 2.2);
    } else if (bigKind === 'breakfast') {
      // Buffet an der Flurwand in der Mitte, Tische zu viert in Reihen parallel zur Fassade
      put(f, 'bartresen', big.u0 + L / 2, T2, f.n, Math.min(4.2, L - 4), 0.9);
      const rows = D >= 6.2 ? [D - TF - 0.25 - 0.95, D - TF - 0.25 - 0.95 - 2.3] : [D - TF - 0.25 - 0.95];
      for (const vc of rows) {
        if (vc - 0.95 < 1.9) continue;
        for (let u = big.u0 + 1.0 + 0.6; u + 0.6 <= big.u1 - 0.9; u += 2.1) put(f, 'esstisch', u, vc - 0.95, f.n, 1.2, 1.9);
      }
    } else {
      const tw = Math.min(L - 2.4, 8);
      put(f, 'konferenztisch', big.u0 + L / 2, D / 2 - 1.15, f.n, tw, 2.3);
    }
  }
  // 2. Lobby mit Rezeption: Reihe nächst einem Kern (im ersten Abschnitt)
  const near = runs.filter((r) => !used.has(r)).sort((a, b) => a.core - b.core);
  if (first && near.length) {
    const r = near.find((x) => x.u1 - x.u0 >= 5) ?? near[0]!;
    used.add(r);
    const { D } = room(r, r.u0, r.u1, 'lobby', 'Lobby / Rezeption', unit++);
    const f = r.f, L = r.u1 - r.u0;
    // offen zum Flur: breite Öffnung (zweiflüglig)
    door(f, r.u0 + L / 2, Math.min(2.0, L - 1));
    // Rezeptionstresen an der Stirnwand zum Kern, Sitzgruppe am Fenster
    const coreEnd = coreC.length && len(sub(at(f, r.u0, 0), coreC[0]!)) < len(sub(at(f, r.u1, 0), coreC[0]!)) ? 0 : 1;
    const ue = coreEnd === 0 ? r.u0 + T2 : r.u1 - T2;
    put(f, 'bartresen', ue, D / 2, coreEnd === 0 ? f.ex : mul(f.ex, -1), Math.min(3.0, D - 2), 1.1);
    if (L >= 4) put(f, 'sitzgruppe', r.u0 + L / 2 + (coreEnd === 0 ? 0.8 : -0.8), D - TF - 0.1, mul(f.n, -1), Math.min(3.2, L - 2.5), 2.2);
  }
  // 3. Einzelmodule: WC D/H am Kern, Küche neben dem Frühstück, sonst Gepäck/Büro/Lager
  const singles = runs.filter((r) => !used.has(r)).flatMap((r) => r.mods.map((x) => ({ x, core: Math.min(...coreC.map((c) => len(sub(centroid(x.m.quad), c)))), r })));
  singles.sort((a, b) => a.core - b.core);
  const names = ['Gepäck', 'Büro', 'Lager', 'Personal'];
  const kitchen = breakfastHere;
  const bigC = big ? centroid(big.mods.map((x) => centroid(x.m.quad))) : null;
  const byBig = bigC ? [...singles].sort((a, b) => len(sub(centroid(a.x.m.quad), bigC)) - len(sub(centroid(b.x.m.quad), bigC))) : [];
  // Frühstücksküche neben dem Frühstück, sonst (Frühstück in einem früheren Abschnitt) das erste breite Einzelmodul
  const kitchenMod = kitchen ? byBig.find((s) => s.x.f.W >= 2.4) : wcLeft.breakfast && !wcLeft.kitchen ? singles.find((s) => s.x.f.W >= 2.4) : undefined;
  if (kitchenMod) wcLeft.kitchen = true;
  for (const s of singles) {
    const f = s.x.f, W = f.W, D = f.D;
    if (s !== kitchenMod && wcLeft.n === 0 && wcLeft.k >= names.length && wcLeft.lounges >= 1 && W >= 2.4) { rest.add(s.x.m); continue; }
    const q = ccw(s.x.m.quad.map(rp));
    const facade = !inAny(add(at(f, W / 2, D), mul(f.n, 0.3)), s.x.m.quad);
    let kind: OfficeRoom['kind'], name: string;
    if (s === kitchenMod) { kind = 'kitchen'; name = 'Frühstücksküche'; }
    else if (wcLeft.n > 0 && W >= 1.8) { kind = 'wc'; name = wcLeft.n === 2 ? 'WC D' : 'WC H'; wcLeft.n--; }
    else if (wcLeft.k < names.length || W < 2.4) { kind = 'service'; name = names[Math.min(wcLeft.k++, names.length - 1)]!; }
    else { kind = 'common'; name = 'Lounge'; wcLeft.lounges++; }
    rooms.push({ ring: q, kind, unit: unit++, workplaces: 0, area: r4(areaOf(q)), window: facade, name });
    zones.push({ quad: q, facade: facadeOf(q) });
    if (facade) windows.push({ at: rp(at(f, W / 2, D)), dir: f.ex, width: r4(Math.max(0.9, W - 0.9)) });
    door(f, W / 2, DOOR);
    if (kind === 'kitchen') { const kw = Math.min(D - 1.6, 3.6); put(f, 'kuechenzeile', T2, 1.4 + kw / 2, f.ex, kw, 0.6); put(f, 'regal', W - T2, D / 2 + 0.5, mul(f.ex, -1), Math.min(2, D - 2.5), 0.4); }
    else if (kind === 'wc') {
      const n = Math.max(1, Math.min(3, Math.floor((D - 2.2) / 1.0)));
      for (let j = 0; j < n; j++) put(f, 'wc', T2, D - TF - 0.5 - j * 1.0, f.ex, 0.4, 0.6);
      put(f, 'waschtisch', W - T2, 1.2, mul(f.ex, -1), 0.6, 0.45);
    } else if (kind === 'common') put(f, 'sitzgruppe', W / 2, D - TF - 0.1, mul(f.n, -1), Math.min(3.2, W - 0.6), 2.0);
    else if (W >= 1.6) put(f, 'regal', T2, D / 2, f.ex, Math.min(2.0, D - 1.5), 0.4);
  }
  return { rooms, doors, windows, furniture, zones, rest };
}

/** Punkt auf dem Rand eines Rings (Abstand ≤ tol) */
function nearRing(p: V, r: readonly V[], tol = 0.03): boolean {
  for (let k = 0; k < r.length; k++) {
    const a = r[k]!, b = r[(k + 1) % r.length]!, d = sub(b, a), L2 = dot(d, d);
    if (L2 < 1e-12) continue;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / L2));
    if (len(sub(p, add(a, mul(d, t)))) <= tol) return true;
  }
  return false;
}

/**
 * Überlappungen zwischen Räumen verschiedener Einheiten (unabhängige Prüfung 16.12.2026: Keilzimmer im Vieleck werden bis zur Gehrung
 * verlängert und decken den Nachbarn um ≈ 1 m² ab; Freiformen mit schrägen Modulen): der Raum mit dem geringeren Vorrang gibt die
 * Schnittfläche ab – Flur vor Bad vor Zimmer vor Nebenraum, bei gleicher Art der größere. Möbel, die danach über den Raum ragen, rücken
 * ein oder entfallen.
 */
/**
 * Zimmer ohne Fenster an der Fassade (Zufallsprüfung 16.12.2026: Suite an der Gehrungsecke eines Rings, Keilzimmer nach dem Abgleich
 * der Abschnitte – das Fenster ging beim Beschnitt verloren): ein Fenster mittig auf der längsten Kante des fertigen Raums, vor der
 * bis 1,5 m kein Raum des Geschosses liegt
 */
function addMissingWindows(out: Map<number, OfficeLayout>): void {
  const all = [...out.values()];
  const segD = (p: V, a: V, b: V) => { const e = sub(b, a), L2 = dot(e, e); const t = L2 < 1e-9 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)); return len(sub(p, add(a, mul(e, t)))); };
  const occupied = (p: V) => all.some((L) => L.rooms.some((x) => x.ring.length >= 3 && pointInRing(p, x.ring)));
  for (const L of all) {
    for (const rm of L.rooms) {
      if (rm.kind !== 'guest' && rm.kind !== 'student' && rm.kind !== 'common') continue;
      const R = rm.ring;
      if (R.length < 3 || L.windows.some((w) => R.some((q, k) => segD(w.at, q, R[(k + 1) % R.length]!) < 0.3))) continue;
      let best: { a: V; b: V; L: number } | null = null;
      R.forEach((a, k) => {
        const b = R[(k + 1) % R.length]!, d = sub(b, a), l = len(d);
        if (l < 1.2 || (best && l <= best.L)) return;
        const m = mul(add(a, b), 0.5);
        for (const sg of [1, -1]) {
          const n = { x: (sg * d.y) / l, y: (-sg * d.x) / l };
          if (pointInRing(add(m, mul(n, -0.3)), R) && !occupied(add(m, mul(n, 0.3))) && !occupied(add(m, mul(n, 1.5)))) { best = { a, b, L: l }; break; }
        }
      });
      if (best) { const { a, b, L: l } = best as { a: V; b: V; L: number }; L.windows.push({ at: rp(mul(add(a, b), 0.5)), dir: mul(sub(b, a), 1 / l), width: Math.round(Math.min(1.5, l - 0.6) * 100) / 100 }); }
    }
  }
}

function resolveOverlaps(out: Map<number, OfficeLayout>): void {
  const rank: Record<string, number> = { corridor: 5, lobby: 4, bath: 3, wc: 3, guest: 2, student: 2 };
  const all = [...out.values()].flatMap((L) => L.rooms.map((r) => ({ r, L })));
  const pc = (r: readonly V[]): [number, number][][] => [[...r, r[0]!].map((p) => [p.x, p.y] as [number, number])];
  const touched = new Set<OfficeLayout>();
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!, b = all[j]!;
      if (a.r.ring.length < 3 || b.r.ring.length < 3) continue;
      if (a.r.kind === 'corridor' && b.r.kind === 'corridor') continue;
      let inter: MultiPolygon;
      try { inter = polygonClipping.intersection(pc(a.r.ring), pc(b.r.ring)); } catch { continue; }
      const A = inter.reduce((t, pl) => t + Math.abs(areaOf(pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))), 0);
      if (A < 0.05) continue;
      const ra = rank[a.r.kind] ?? 1, rb = rank[b.r.kind] ?? 1;
      const v = ra !== rb ? (ra < rb ? a : b) : a.r.area >= b.r.area ? a : b;
      const keep = v === a ? b : a;
      let diff: MultiPolygon;
      try { diff = polygonClipping.difference(pc(v.r.ring), pc(keep.r.ring)); } catch { continue; }
      const best = diff.map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => rp({ x, y }))).sort((x, y) => Math.abs(areaOf(y)) - Math.abs(areaOf(x)))[0];
      if (!best || Math.abs(areaOf(best)) < 0.5) {
        // ganz verdeckt (Erdgeschoss: WC aus dem Raumprogramm in einem Raum, der als Flur bzw. Zimmer stehen blieb)
        const big = keep.r.area > v.r.area + 0.5 ? keep : null;
        if (big) {
          // kleiner Raum ganz im großen (WC in der Lobby): der große gibt die Fläche ab
          let d2: MultiPolygon;
          try { d2 = polygonClipping.difference(pc(big.r.ring), pc(v.r.ring)); } catch { continue; }
          const b2 = d2.map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => rp({ x, y }))).sort((x, y) => Math.abs(areaOf(y)) - Math.abs(areaOf(x)))[0];
          if (!b2 || Math.abs(areaOf(b2)) < 0.5) continue;
          big.r.ring = ccw(b2);
          big.r.area = r4(Math.abs(areaOf(b2)));
          touched.add(big.L);
        } else {
          // Doppel: der Raum mit dem geringeren Vorrang entfällt – außer ein Flurstück, das ein Programmraum (WC, Lager) belegt hat:
          // dann entfällt das Flurstück; Möbel eines entfallenden Gemeinschaftsraums gehen mit
          const drop = v.r.kind !== 'corridor' && keep.r.kind === 'corridor' ? keep : keep.r.kind !== 'corridor' && v.r.kind === 'corridor' ? v : v.r.kind === 'wc' || v.r.kind === 'service' ? keep : v;
          const k = drop.L.rooms.indexOf(drop.r);
          if (k < 0) continue;
          const own = ['kuechenzeile', 'esstisch', 'sofa', 'sitzgruppe'];
          if (drop.r.kind === 'common') for (let f = drop.L.furniture.length - 1; f >= 0; f--) if (own.includes(drop.L.furniture[f]!.type) && pointInRing(drop.L.furniture[f]!.at, drop.r.ring)) drop.L.furniture.splice(f, 1);
          const v2 = drop;
          v2.L.findings = v2.L.findings.filter((x) => x.room !== k).map((x) => (x.room !== undefined && x.room > k ? { ...x, room: x.room - 1 } : x));
          v2.L.rooms.splice(k, 1);
          v2.r.ring = [];
        }
        continue;
      }
      v.r.ring = ccw(best);
      v.r.area = r4(Math.abs(areaOf(best)));
      touched.add(v.L);
    }
  for (const L of touched) {
    // Betten, Schränke und Tische vor dem Einrücken merken: fiel eines weg, neu an einer Wand des beschnittenen Zimmers (Bett zuerst;
    // Doppelbett notfalls 1,40 m, sonst einzeln; Schrank notfalls 0,6 m)
    const KEEP = ['bett-doppel', 'bett-einzel', 'kleiderschrank', 'schreibtisch'];
    // je Einheit (Schrank auch im Vorraum bzw. über der Grenze Zimmer/Vorraum)
    const unitOf = (r: OfficeRoom) => L.rooms.filter((x) => x.unit === r.unit && x.kind !== 'corridor');
    const own = (m: OfficeFurniture, r: OfficeRoom) => unitOf(r).some((x) => pointInRing(m.at, x.ring) || pointInRing(m.back, x.ring));
    const kept = new Map(L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').map((r) => [r, L.furniture.filter((m) => KEEP.includes(m.type) && own(m, r)).map((m) => ({ type: m.type, w: m.w, d: m.d }))]));
    fitFurniture(L.rooms, L.furniture);
    for (const [r, was] of kept) {
      const lost = KEEP.flatMap((t) => { const n = L.furniture.filter((m) => m.type === t && unitOf(r).some((x) => pointInRing(m.at, x.ring))).length; return was.filter((x) => x.type === t).slice(n); });
      if (!lost.length) continue;
      // Nachttische des alten Betts stehen im Weg: weg, das Bett zuerst
      if (lost.some((x) => x.type.startsWith('bett')))
        for (let k = L.furniture.length - 1; k >= 0; k--) if (L.furniture[k]!.type === 'nachttisch' && pointInRing(L.furniture[k]!.at, r.ring)) L.furniture.splice(k, 1);
      for (const x of lost) {
        const P = (t: string, w: number, d: number, c: number) => placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, t, w, d, c);
        if (P(x.type, x.w, x.d, 0.6) || P(x.type, x.w, x.d, 0.4)) continue;
        if (x.type === 'bett-doppel') { if (!P('bett-doppel', 1.4, 2.0, 0.5)) P('bett-einzel', 0.9, 2.0, 0.5); }
        else if (x.type === 'kleiderschrank') P('kleiderschrank', 0.6, 0.6, 0.4) || P('kleiderschrank', 0.6, 0.4, 0.3);
        else if (x.type === 'schreibtisch') P('schreibtisch', 1.0, 0.6, 0.5);
      }
    }
  }
  for (const L of out.values()) {
    // Bad ohne WC (schräges Modul, Bad beschnitten): WC an einer freien Wand
    for (const r of L.rooms)
      if (r.kind === 'bath' && !L.furniture.some((m) => m.type === 'wc' && pointInRing(m.at, r.ring))) {
        const pw = (clear: number) => placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'wc', 0.4, 0.7, clear) || placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'wc', 0.4, 0.6, clear);
        if (pw(0.6) || pw(0.3)) continue;
        // Waschtisch im Weg: zuerst das WC, dann der Waschtisch an die nächste freie Wand
        // Bad zu klein für die bodengleiche 1,50-m-Dusche und ein WC (barrierefreies Modul zu schmal geschnitten): Regeldusche 0,90 m,
        // das Zimmer gilt dann nicht mehr als barrierefrei
        const du = L.furniture.findIndex((m) => m.type === 'dusche' && m.w >= 1.4 && pointInRing(m.at, r.ring));
        if (du >= 0) {
          const m = L.furniture[du]!, k = 0.9 / m.d;
          L.furniture[du] = { ...m, w: 0.9, d: 0.9, at: rp(add(m.back, mul(sub(m.at, m.back), k))) };
          if (pw(0.3)) {
            for (const g of L.rooms) if (g.unit === r.unit && g.name && /barrierefrei/.test(g.name)) delete g.name;
            continue;
          }
        }
        const wt = L.furniture.findIndex((m) => m.type === 'waschtisch' && pointInRing(m.at, r.ring));
        if (wt < 0) continue;
        const old = L.furniture.splice(wt, 1)[0]!;
        if (pw(0.3)) { if (!placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'waschtisch', 0.6, 0.45, 0.3)) placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'waschtisch', 0.45, 0.35, 0.2); }
        else L.furniture.push(old);
      }
    // Zimmer ohne Schrank in seiner Einheit (Keilzimmer im Rundbau: der Schrank stand im überlappenden Nachbarzimmer): Kleiderschrank
    // an einer freien Wand, notfalls schmal
    for (const r of L.rooms) {
      if (r.kind !== 'guest' && r.kind !== 'student') continue;
      const unitRings = L.rooms.filter((x) => x.unit === r.unit && x.kind !== 'corridor').map((x) => x.ring);
      if (L.furniture.some((m) => m.type === 'kleiderschrank' && unitRings.some((rg) => pointInRing(m.at, rg)))) continue;
      const P = (w: number, d: number, c: number) => placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'kleiderschrank', w, d, c);
      if (!(P(1.0, 0.6, 0.6) || P(0.6, 0.6, 0.5) || P(0.6, 0.6, 0.3))) {
        // kein Platz: der zweite Nachttisch bzw. der Sessel weicht
        const k = L.furniture.findIndex((m) => (m.type === 'sessel' || m.type === 'nachttisch') && pointInRing(m.at, r.ring));
        if (k >= 0) { const old = L.furniture.splice(k, 1)[0]!; if (!P(0.6, 0.6, 0.3)) L.furniture.push(old); }
      }
    }
    // Zimmer, das kein Bett trägt oder unter dem Mindestmaß bleibt (Freiformen: Restkeil 6–10 m²): Lager samt seinem Bad – kein
    // Gästezimmer, das keines ist
    for (const r of L.rooms) {
      if (r.kind !== 'guest' && r.kind !== 'student') continue;
      let bed = L.furniture.some((m) => m.type.startsWith('bett') && pointInRing(m.at, r.ring));
      // Eckzimmer am kleinen Ring (Fünfeck 454 m², Zufallsprüfung 16.12.2026: drei Zimmer mit 16–18 m² wurden Lager): Bett neu an einer
      // freien Wand, notfalls nach Räumen des Zimmers; Schrank und Tisch danach
      if (!bed && r.area >= (r.kind === 'guest' ? HOTEL_ROOM_MIN : STUDENT_ROOM_MIN) - 1e-6) {
        const P = (t: string, w: number, d: number, c: number) => placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, t, w, d, c);
        const tryBed = () => (r.kind === 'guest' && (P('bett-doppel', 1.6, 2.0, 0.6) || P('bett-doppel', 1.4, 2.0, 0.5))) || P('bett-einzel', 0.9, 2.0, 0.5);
        bed = tryBed();
        if (!bed) {
          const loose = L.furniture.filter((m) => pointInRing(m.at, r.ring));
          L.furniture.splice(0, L.furniture.length, ...L.furniture.filter((m) => !loose.includes(m)));
          bed = tryBed();
          if (bed) {
            if (r.kind === 'guest') P('nachttisch', 0.5, 0.4, 0.3);
            P('kleiderschrank', 1.0, 0.6, 0.6) || P('kleiderschrank', 0.6, 0.6, 0.4);
            P('schreibtisch', 1.0, 0.6, 0.6) || P('schreibtisch', 0.8, 0.5, 0.5);
          } else L.furniture.push(...loose);
        }
      }
      if (bed && r.area >= (r.kind === 'guest' ? HOTEL_ROOM_MIN : STUDENT_ROOM_MIN) - 1e-6) continue;
      if (r.kind === 'student' && bed && r.name === 'Zweier-Apartment') continue;
      for (const x of L.rooms.filter((y) => y.unit === r.unit && (y === r || y.kind === 'bath'))) {
        for (let k = L.furniture.length - 1; k >= 0; k--) if (pointInRing(L.furniture[k]!.at, x.ring)) L.furniture.splice(k, 1);
        x.kind = 'service';
        x.name = x === r ? 'Lager' : 'Abstellraum';
        delete (x as { roomType?: unknown }).roomType;
        placeAlongWalls(x.ring, L.furniture, L.doors, L.windows, 'regal', 1.2, 0.4, 0.8);
      }
      for (let k = L.findings.length - 1; k >= 0; k--) if (L.findings[k]!.room !== undefined && L.rooms[L.findings[k]!.room!]?.unit === r.unit) L.findings.splice(k, 1);
    }
  }
}

function perimeterOf(r: readonly V[]): number {
  return r.reduce((t, p, i) => t + len(sub(r[(i + 1) % r.length]!, p)), 0);
}

/** Bad ohne Einrichtung nach dem Beschnitt (Zufallsprüfung 16.12.2026: 1,5 × 1,9 m am kleinen Ring; 0,7-m²-Keil am Vieleck): Keil unter
 * 1,5 m² wird Schacht, sonst WC und Waschtisch an die Wand */
/**
 * Zimmer ohne eigenes Bad (Zufallsprüfung 16.12.2026: 19 Zimmer in 16 von 140 Fällen, fast alle am kleinen Ring – das Bad wurde beim
 * Beschnitt zum Abstellraum oder, zu klein für ein WC, zum Schacht): ein Abstellraum der Einheit ab 2,4 m² wird das Bad (WC, Waschtisch,
 * Dusche, wenn sie passt); sonst ist es kein Hotel- bzw. Wohnheimzimmer, sondern ein Lager
 */
function ensureOwnBath(out: Map<number, OfficeLayout>): void {
  for (const L of out.values())
    for (const r of L.rooms) {
      if (r.kind !== 'guest' && r.kind !== 'student') continue;
      if (L.rooms.some((y) => y.unit === r.unit && y.kind === 'bath')) continue;
      const P = (ring: readonly V[], t: string, w: number, d: number, c: number) => placeAlongWalls(ring, L.furniture, L.doors, L.windows, t, w, d, c);
      const cands = L.rooms.filter((y) => y.unit === r.unit && y.kind === 'service' && y.name === 'Abstellraum' && y.area >= 2.4 - 1e-6).sort((a, b) => b.area - a.area);
      let ok = false;
      for (const s of cands) {
        const was = L.furniture.filter((m) => pointInRing(m.at, s.ring));
        L.furniture.splice(0, L.furniture.length, ...L.furniture.filter((m) => !was.includes(m)));
        if (P(s.ring, 'wc', 0.4, 0.6, 0.5)) {
          P(s.ring, 'waschtisch', 0.5, 0.4, 0.45) || P(s.ring, 'waschtisch', 0.45, 0.35, 0.3);
          P(s.ring, 'dusche', 0.9, 0.9, 0.3) || P(s.ring, 'dusche', 0.8, 0.8, 0.2);
          s.kind = 'bath';
          delete s.name;
          ok = true;
          break;
        }
        L.furniture.push(...was);
      }
      if (ok) continue;
      for (const x of L.rooms.filter((y) => y.unit === r.unit && (y === r || y.kind === 'service'))) {
        if (x.name === 'Schacht') continue;
        for (let k = L.furniture.length - 1; k >= 0; k--) if (pointInRing(L.furniture[k]!.at, x.ring)) L.furniture.splice(k, 1);
        x.kind = 'service';
        x.name = x === r ? 'Lager' : 'Abstellraum';
        delete (x as { roomType?: unknown }).roomType;
        placeAlongWalls(x.ring, L.furniture, L.doors, L.windows, 'regal', 1.2, 0.4, 0.8);
      }
    }
}

function furnishEmptyBaths(out: Map<number, OfficeLayout>): void {
  for (const L of out.values())
    for (const rm of L.rooms) {
      if (rm.kind !== 'bath' || L.furniture.some((x) => pointInRing(x.at, rm.ring))) continue;
      if (rm.area < 1.5) { rm.kind = 'service'; rm.name = 'Schacht'; continue; }
      if (placeAlongWalls(rm.ring, L.furniture, L.doors, L.windows, 'wc', 0.4, 0.6, 0.5)) placeAlongWalls(rm.ring, L.furniture, L.doors, L.windows, 'waschtisch', 0.5, 0.4, 0.45);
      else { rm.kind = 'service'; rm.name = 'Schacht'; }
    }
}

/**
 * Ringteilung (Dok. 124) für ein Vieleck mit Zentralkern: Umriss, Kern, Zimmertiefe und Flurbreite aus den Meshes; ersetzt die aus
 * Riegeln zusammengesetzten Abschnitte, wenn sie mindestens so viele Zimmer (−1) trägt. Ein Abschnitt (0) je Geschoss.
 */
function ringPlanOf(meshDatas: readonly LodgingMeshLike[], floor0: number, old: Map<number, OfficeLayout>, adjacent: readonly LodgingAdjacent[], pairs: number): Map<number, OfficeLayout> | null {
  if (!old.size) return null;
  const P = (m: LodgingMeshLike) => m.properties as LodgingMeshLike['properties'] & { centralCore?: boolean };
  const coreQ = meshDatas.filter((m) => m.properties.type === 'staircase' && P(m).centralCore).flatMap((m) => boxQuads(m.mesh.positions));
  if (!coreQ.length) return null;
  // Erdgeschoss mit Lobby: bleibt beim Riegel (Stufe 2)
  if (meshDatas.some((m) => m.properties.type === 'room' && m.properties.floorIndex === floor0 && m.properties.unitTypeName === 'Lobby')) return null;
  const roomsM = meshDatas.filter((m) => m.properties.type === 'room' && m.properties.floorIndex === floor0 && m.properties.corridorDir !== undefined && (m.properties.unitTypeName === 'Room' || m.properties.unitTypeName === 'Room-BF' || m.properties.unitTypeName === 'Service'));
  if (!roomsM.length) return null;
  const use = roomsM.some((m) => m.properties.useId === 'student') ? 'student' : 'hotel';
  const gfaQ = meshDatas.filter((m) => m.properties.type === 'GFA' && m.properties.floorIndex === floor0).flatMap((m) => boxQuads(m.mesh.positions));
  if (!gfaQ.length) return null;
  // Fassade = konvexe Hülle der Bruttoflächen (die Riegelstücke schließen nicht dicht: ihre Vereinigung zerfällt); Kern ebenso
  const F: V[] = restoreCorners(simplify(convexHull(gfaQ.flat())), gfaQ);
  // Rechtecke bleiben beim Riegelring (rechtwinklige Ecken passen ohne Flicken; Türme mit offenen Flurecken, Nutzer 15.12.2026)
  const rightAngles = F.length === 4 && F.every((a, i) => { const p = F[(i + 3) % 4]!, b = F[(i + 1) % 4]!, u = sub(a, p), w = sub(b, a); return Math.abs(dot(u, w)) / (len(u) * len(w)) < 0.02; });
  if (rightAngles) return null;
  // ein Nachbarhaus mit Flur bis an die Fassade (Flurverbindung): Riegelring
  const sgF = Math.sign(F.reduce((t, a, i) => { const b = F[(i + 1) % F.length]!; return t + a.x * b.y - b.x * a.y; }, 0));
  const near = (p: V) => F.every((a, i) => { const b = F[(i + 1) % F.length]!; return sgF * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) > -0.6 * Math.hypot(b.x - a.x, b.y - a.y); });
  if (adjacent.some((a) => a.quad.some(near))) return null;
  const core: V[] = simplify(convexHull(coreQ.flat()));
  if (core.length !== 4) return null;
  // Zimmertiefe: Tiefe der Module quer zum Flur (Median); Flurbreite: Ringbreite − Zimmertiefe
  const depths = roomsM.flatMap((m) => {
    const a = ((m.properties.corridorDir ?? 0) * Math.PI) / 180, t = { x: Math.cos(a), y: Math.sin(a) };
    return boxQuads(m.mesh.positions).map((q) => { const v = q.map((p) => dot(p, t)); return Math.max(...v) - Math.min(...v); });
  }).sort((a, b) => a - b);
  const d = depths[Math.floor(depths.length / 2)]!;
  // Achsbreite: Breite der Regelzimmer längs des Flurs (Median; trägt die Vorgabe `lodgingAxis`)
  const widths = roomsM.filter((m) => m.properties.unitTypeName === 'Room').flatMap((m) => {
    const a = ((m.properties.corridorDir ?? 0) * Math.PI) / 180, t = { x: -Math.sin(a), y: Math.cos(a) };
    return boxQuads(m.mesh.positions).map((q) => { const v = q.map((p) => dot(p, t)); return Math.max(...v) - Math.min(...v); });
  }).sort((a, b) => a - b);
  const axis = widths.length ? widths[Math.floor(widths.length / 2)]! : undefined;
  // Ringbreite: Tiefe der Bruttoflächen, die an der Fassade liegen (Median), Flur = Ringbreite − Zimmertiefe
  const onF = (a: V, b: V) => F.some((p, i) => { const q = F[(i + 1) % F.length]!, e = sub(q, p), L = len(e); return Math.abs(cross(e, sub(a, p))) / L < 0.05 && Math.abs(cross(e, sub(b, p))) / L < 0.05; });
  const ws = gfaQ.flatMap((q) => q.flatMap((a, i) => { const b = q[(i + 1) % q.length]!; if (len(sub(b, a)) < 2 || !onF(a, b)) return []; const e = sub(b, a), L = len(e); return [Math.max(...q.map((p) => Math.abs(cross(e, sub(p, a))) / L))]; })).sort((a, b) => a - b);
  if (!ws.length) return null;
  const c = ws[Math.floor(ws.length / 2)]! - d;
  if (c < 1.2) return null;
  const all = [...old.values()];
  const plan = ringPlanLayout({
    F, core, d, c, use, pairs,
    ...(axis && axis >= 2.6 && axis <= 5 ? { axis } : {}),
    coreDoors: all.flatMap((L) => L.doors.filter((x) => x.kind === 'treppenhaus')),
    coreFits: all.flatMap((L) => L.coreFits ?? []),
  });
  if (!plan) return null;
  const count = (Ls: Iterable<OfficeLayout>) => [...Ls].reduce((t, L) => t + L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').length, 0);
  // Der Ring ersetzt den Riegelring, wenn er höchstens ein Zimmer verliert – oder bis 20 %, wenn sich im Riegelring Räume überdecken
  // (Eckflicken, Dok. 124 §1)
  const nOld = count(old.values()), nNew = count([plan]);
  if (nNew < nOld - 1 && (nNew < Math.ceil(nOld * 0.8) || roomOverlap(old) < 1)) return null;
  return new Map([[0, plan]]);
}

/** Umriss aus der Hülle der Riegelstücke: abgeschnittene Ecken (kurze Kanten < 3 m zwischen zwei langen) auf den Schnitt der Nachbarkanten */
function restoreCorners(H: V[], quads: readonly V[][]): V[] {
  // echte Fassadenkante: eine Kante eines Riegelstücks liegt auf ihr und deckt mindestens die Hälfte
  const real = (p: V, q: V) => {
    const e = sub(q, p), L = len(e);
    return quads.some((Q) => Q.some((a, i) => {
      const b = Q[(i + 1) % Q.length]!;
      if (Math.abs(cross(e, sub(a, p))) / L > 0.03 || Math.abs(cross(e, sub(b, p))) / L > 0.03) return false;
      const t0 = dot(sub(a, p), e) / L, t1 = dot(sub(b, p), e) / L;
      return Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) >= 0.5 * L;
    }));
  };
  let P = [...H];
  for (let pass = 0; pass < 8; pass++) {
    const n = P.length;
    if (n <= 3) break;
    const k = P.findIndex((p, i) => !real(p, P[(i + 1) % n]!));
    if (k < 0) break;
    const a0 = P[(k + n - 1) % n]!, a1 = P[k]!, b0 = P[(k + 1) % n]!, b1 = P[(k + 2) % n]!;
    const da = sub(a1, a0), db = sub(b1, b0), den = cross(da, db);
    if (Math.abs(den) < 1e-9) break;
    const x = add(a0, mul(da, cross(sub(b0, a0), db) / den));
    // der Schnitt liegt außen, nicht weiter als 6 m von der Kante
    if (len(sub(x, a1)) > 6 || len(sub(x, b0)) > 6) break;
    P = [...P.slice(0, k), x, ...P.slice(k + 2)];
    if (k + 1 >= n) P = P.slice(1);
  }
  return P;
}

/** Fläche, in der sich Räume eines Geschosses überdecken (m²) */
function roomOverlap(Ls: Map<number, OfficeLayout>): number {
  const rs = [...Ls.values()].flatMap((L) => L.rooms.map((r) => r.ring));
  let t = 0;
  for (let a = 0; a < rs.length; a++)
    for (let b = a + 1; b < rs.length; b++) {
      try {
        for (const p of polygonClipping.intersection([rs[a]!.map((v) => [v.x, v.y] as [number, number])], [rs[b]!.map((v) => [v.x, v.y] as [number, number])])) { const q = p[0]!; let a2 = 0; for (let k = 0; k + 1 < q.length; k++) a2 += q[k]![0] * q[k + 1]![1] - q[k + 1]![0] * q[k]![1]; t += Math.abs(a2) / 2; }
      } catch { /* entartete Ringe übergehen */ }
    }
  return t;
}

function centroidOf(r: readonly V[]): V {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!, c = p.x * q.y - q.x * p.y; a += c; cx += (p.x + q.x) * c; cy += (p.y + q.y) * c; }
  return Math.abs(a) < 1e-9 ? r[0]! : { x: cx / (3 * a), y: cy / (3 * a) };
}
