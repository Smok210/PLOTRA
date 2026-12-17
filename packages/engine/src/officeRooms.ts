/**
 * Büro-Grundriss (Dok. 121 §7.4, Stufe N3): aus dem Zonenplan eines Bürogeschosses (N2, office.ts/floorplan.ts – Arbeitszonen an
 * der Fassade, Mittelzone, Flure, Kerne) Räume, Wände, Türen, Fenster und Arbeitsplätze.
 *
 * - Zellen und Kombi: Innenwände auf den Achsen des Ausbaurasters (1,35 m); Einzelbüro 2 Achsen (1 Arbeitsplatz), Doppelbüro 3 Achsen
 *   (2 Arbeitsplätze, Tische an beiden Seitenwänden mit je 1,0 m Bewegungsfläche, ASR A1.2), Reste ab 4 Achsen ebenfalls Doppelbüro.
 * - Open Space: Vierergruppen (2 × 2 Tische 1,60 × 0,80 m) quer zur Fassade im Achsabstand von 3 Achsen, Gänge dazwischen.
 * - Mittelzone: Besprechung (3 Achsen), Teeküche, Kopie, WC (je 2 Achsen), der Rest offene Kombizone.
 * - Fenster je Achsfeld an der Fassade; Türen der Räume zum Flur (ohne Flur zur Arbeitszone), Treppenraumtür am Kern.
 * - Prüfungen: Sichtverbindung nach außen in jedem Raum mit Arbeitsplätzen (ASR A3.4), Grundfläche 8 m² + 6 m² je weiterem
 *   Arbeitsplatz (ASR A1.2), Bewegungsfläche ≥ 1,5 m² mit ≥ 1,0 m Tiefe.
 *
 * Alles gebäudelokal in Metern; die Zonen kommen als Vierecke (Boden der Raum-Meshes), Kerne als Vierecke der Treppenräume.
 * Außenwände liegen mit der Achse eine halbe Wandstärke hinter der Fassadenkante, Kernwände auf der Kernkante.
 */
import polygonClipping from 'polygon-clipping';
import { CORE_LOBBY_UNIT, type OfficeForm, type OfficeZoneKind } from './office.js';
import { clipPolygon } from './geometry.js';
import { pairedStairEnd, hochhausCoreFit, officeCoreFit, podestFitToward, stairOnAnnex, CORE_THROUGH_MIN, type OfficeCoreFit } from './officeCore.js';

export type V = { x: number; y: number };

export interface OfficeZoneIn {
  quad: V[];
  kind: OfficeZoneKind;
  unit: number;
  form: OfficeForm;
  /** Längsrichtung des Flügels (Grad 0–180), aus den Meshes */
  axis?: number;
  /** Keil über einem schrägen Kern (Trapez-Bürohaus): offene Fläche ohne WC und Diensträume */
  plain?: boolean;
  /** Eckfeld eines geknickten Flügels (officeStructure.ts) */
  corner?: boolean;
  /** Gemeinschaftsraum in der spitzen Außenecke (Nutzer 17.12.2026) */
  common?: boolean;
  /** Stück einer an der gekappten Spitze beschnittenen Zone (cornerCut.ts): Stücke derselben Gruppe werden ein Raum */
  cutGroup?: number;
  /** Nebenraum am Knick, als Fünfeck auf mehrere Zonen verteilt: ein Raum */
  knot?: boolean;
}

export type OfficeRoomKind = 'single' | 'double' | 'open' | 'meeting' | 'kitchen' | 'copy' | 'wc' | 'kombi' | 'corridor' | 'storage' | 'program' | 'reserve'
  // Vorraum einer WC-Anlage mit Handwaschbecken (ASR A4.1, 16.12.2026)
  | 'vorraum'
  // Beherbergung (lodgingRooms.ts): Hotelzimmer, Wohnheimzimmer, Bad/Sanitärzelle, Etagenoffice, Gemeinschaftsraum
  | 'guest' | 'student' | 'bath' | 'service' | 'common' | 'lobby' | 'breakfast';

export interface OfficeRoom {
  ring: V[];
  /** Weg im reinen Open Space: Verkehrsfläche, dargestellt wie die offene Fläche */
  openFlow?: boolean;
  kind: OfficeRoomKind;
  unit: number;
  /** Arbeitsplätze im Raum */
  workplaces: number;
  /** Fläche (Achsring, m²) */
  area: number;
  /** hat Fenster (Sichtverbindung) */
  window: boolean;
  /** Raumprogramm (N6): Schlüssel des Programmraums (Raum-ID#Nr.), Name und Raumart */
  ref?: string;
  name?: string;
  raumart?: string;
  /** Teil des Großraums ohne eigene Einrichtung (Keil über dem Kern im Trapez-Bürohaus) */
  plain?: boolean;
}

/** Vorgegebene Zelle einer Zone (Raumprogramm, N6): u längs der Bezugskante, v von ihr nach innen (Rahmen aus officeZoneFrames) */
export interface PlannedCell {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  kind: OfficeRoomKind;
  ref?: string;
  name?: string;
  raumart?: string;
  /** Möblierung */
  furnish?: 'desks' | 'meeting' | 'kitchen' | 'wc' | 'storage' | 'copy' | 'foyer' | 'dining' | 'none';
  /** Teil eines Raums über mehrere Zonen: keine eigene Tür (Zugang über den Flurrest bzw. die anderen Teile) */
  joined?: boolean;
}

/** Rahmen einer Zone, wie officeFloorLayout sie teilt (Index `src` = Lage in der Eingabe) */
export interface OfficeZoneFrame {
  src: number;
  kind: OfficeZoneIn['kind'];
  unit: number;
  form: OfficeZoneIn['form'];
  /** Länge längs und Tiefe quer (Achsmaße, Fassade auf der Wandachse) */
  L: number;
  D: number;
  /** Bezugskante (v = 0) ist Fassade */
  onFacade: boolean;
  /** hinter der Rückkante (v = D) liegt ein Flur derselben Einheit */
  corridorBack: boolean;
  /** vor der Bezugskante (v = 0) liegt ein Flur (Mittelzone zwischen zwei Fluren) */
  corridorFront: boolean;
  /** Punkt im Gebäude */
  at: (u: number, v: number) => V;
}
export interface OfficeWall { a: V; b: V; t: number; kind: 'aussen' | 'kern' | 'innen' | 'virtuell' }
/** Flächen anderer Abschnitte (Zonen, Kerne): keine Fassade dort; `draw` – die Fugenwand gehört diesem Abschnitt (sonst offene Kante) */
export interface OfficeNeighbour { quad: V[]; draw: boolean; /** Zone des Nachbarabschnitts (Flur: Übergang ohne Tür, Ringglied ohne Kern) */ kind?: OfficeZoneKind }
export interface OfficeDoor { at: V; dir: V; width: number; into: V; kind: 'innen' | 'treppenhaus'; /** Rauchschutztür im Flur (MBO §36 Abs. 4, Rauchabschnitte ≤ 30 m) */ smoke?: boolean }
export interface OfficeWindow { at: V; dir: V; width: number }
/** Möbel: Mitte der Rückseite, Drehung (Grad) der Längsrichtung; die Tiefe zeigt links der Längsrichtung (wie FpModelFurniture) */
export interface OfficeFurniture { type: string; back: V; rotation: number; w: number; d: number; at: V }
export interface OfficeRoomFinding { kind: 'noSight' | 'asrArea' | 'asrMove' | 'noAccess' | 'unitNoCore' | 'roomArea'; at: V; room: number }

export interface OfficeLayout {
  rooms: OfficeRoom[];
  walls: OfficeWall[];
  doors: OfficeDoor[];
  windows: OfficeWindow[];
  furniture: OfficeFurniture[];
  findings: OfficeRoomFinding[];
  workplaces: number;
  /** Stützen des Skelettbaus (Dok. 121), Vierecke im Gebäuderahmen */
  columns?: V[][];
  /** Belegung der Kerne (Kernmuster, officeCore.ts): Treppe, Aufzüge, Vorraum, WC, Schacht */
  coreFits?: OfficeCoreFit[];
}

export const OFFICE_GRID = 1.35;

/**
 * Ausbau je Flügel oder Mieteinheit (Blockrand-Referenz Dok. 121, Nutzer 14./15.12.2026): dieselbe Struktur – Kerne, Flure, Stützen,
 * Fassadenraster – trägt wahlweise Zellenbüros oder Open Space. Schlüssel: Einheit (Abschnitt × 1000 + Einheit) als Text, `w:<Flügel>`
 * (Himmelsrichtung im Objektsystem, `officeWingOf`) oder `*` für alle; ohne Eintrag gilt die Form aus der Gebäudetiefe.
 */
export type OfficeFitOut = Readonly<Record<string, 'cells' | 'open'>>;
const WINGS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'] as const;
/** Richtung (Grad, 0 = +x, gegen den Uhrzeigersinn) vom Gebäudemittelpunkt zum Flügel der Zone: Normale ihrer Längsrichtung, zur Zone hin */
export function officeWingAngle(z: OfficeZoneIn, centre: V): number | null {
  if (z.axis === undefined) return null;
  const a = (z.axis * Math.PI) / 180;
  const n = { x: -Math.sin(a), y: Math.cos(a) };
  const c = centroid(z.quad);
  const s = dot(sub(c, centre), n) >= 0 ? 1 : -1;
  return ((((Math.atan2(n.y * s, n.x * s) * 180) / Math.PI) % 360) + 360) % 360;
}
/** Flügel einer Zone als Himmelsrichtung im Objektsystem (`N`, `NE`, … – x = Osten, y = Norden) */
export function officeWingOf(z: OfficeZoneIn, centre: V): string | null {
  const g = officeWingAngle(z, centre);
  return g === null ? null : WINGS[Math.round(g / 45) % 8]!;
}
/** Mittelpunkt aller Arbeitszonen (flächengewichtet) */
function zonesCentre(zones: readonly OfficeZoneIn[]): V {
  let ax = 0, ay = 0, aa = 0;
  for (const z of zones) {
    const a = Math.abs(area(z.quad)), c = centroid(z.quad);
    ax += c.x * a; ay += c.y * a; aa += a;
  }
  return aa > 0 ? { x: ax / aa, y: ay / aa } : { x: 0, y: 0 };
}
export function applyFitOut(zones: readonly OfficeZoneIn[], fit: OfficeFitOut | undefined, centre?: V, dflt: 'open' | null = 'open'): readonly OfficeZoneIn[] {
  // Vorgabe Open Space für alle Büros (Nutzer 17.12.2026: „Alle Büros“) – Zellen nur, wenn der Ausbau sie verlangt
  const ctr = fit && Object.keys(fit).length ? centre ?? zonesCentre(zones) : null;
  return zones.map((z) => {
    const w = ctr ? officeWingOf(z, ctr) : null;
    const f = (fit && (fit[String(z.unit)] ?? (w ? fit[`w:${w}`] : undefined) ?? fit['*'])) || dflt;
    if (z.kind !== 'Work' || !f) return z;
    if (f === 'open' && z.form !== 'OS') return { ...z, form: 'OS' };
    if (f === 'cells' && z.form === 'OS') return { ...z, form: '3B' };
    return z;
  });
}
export const OUTER_WALL = 0.35;
/** Kernaußenwand 25 cm Stahlbeton, feuerbeständig (notwendiger Treppenraum, Nutzer: Kernwände 25 cm) */
export const CORE_WALL = 0.25;
export const INNER_WALL = 0.1;
/** Tisch nach ASR A1.2 / DIN EN 527 */
export const DESK_W = 1.6;
/** WC-Kabine licht (ASR A4.1: Tür nach außen) und Vorraum der WC-Anlage längs der Zone */
const CABIN_W = 1.0, CABIN_D = 1.5, WC_VOR = 1.8;
/** WC-Zelle an der Fassade (2 Achsen): Kabinentiefe quer zur Zelle und Vorraum an der Flurseite */
const CELL_CAB_D = 1.3, CELL_VOR = 1.5;
/** Installationsvorwand an der Schachtseite der WC-Anlage */
const VORWAND = 0.15;
export const DESK_D = 0.8;
/** Bewegungsfläche vor dem Tisch (Tiefe, m) */
export const MOVE_D = 1.0;
const DOOR_W = 0.885;
/** Glasfeld je Ausbaumodul: 1,35 m abzüglich Pfosten/Wandanschluss (Nutzer 14.12.2026: Fassade durchgehend im Raster und gläsern) */
const WIN_W = OFFICE_GRID - 0.1;

// ── Vektoren ──
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
/** Open Space: Zonenfläche je Arbeitsplatz (Nutzer 16.12.2026: „Ja, dichter“ – 7 statt 8 m²; ASR A1.2 verlangt im Großraum keine feste Zahl, Zellenbüros bleiben bei 8 + 6 m²) */
export const OPEN_M2 = 7;
const unit = (a: V): V => mul(a, 1 / (len(a) || 1));
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const area = (r: readonly V[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += cross(r[i]!, r[(i + 1) % r.length]!);
  return s / 2;
};
/** Möbel frei in der Fläche: Besprechungstische und Sitzgruppen im Raster, ausgerichtet an der längsten Kante, mit freiem Umgang */
/** frei stehende Möbel der offenen Fläche (midFurnish): dürfen über die Grenzen der offenen Räume und den Weg der Fläche reichen */
const FREE_STANDING = new WeakSet<OfficeFurniture>();
/**
 * Breite Flurflächen (an spitzen Ecken bleibt zwischen den Wegen ein Keil übrig) werden Kommunikationszone: der Teil des Flurs,
 * der mehr als 2 × 1,40 m breit ist, wird eigener offener Raum; der Weg (≤ 2,80 m) bleibt Flur. Nur wenn der Rest ohne Loch bleibt.
 */
function carveWideCorridors(rooms: OfficeRoom[], doors: OfficeDoor[]): void {
  const D = 1.4;
  type PC = [number, number][][];
  const ringOf = (r: readonly V[]): [number, number][] => { const q = r.map((p) => [p.x, p.y] as [number, number]); return [...q, q[0]!]; };
  const vOf = (r: [number, number][]): V[] => r.slice(0, -1).map(([x, y]) => ({ x, y }));
  const bands = (r: readonly V[], d: number): PC[] => r.map((a, i) => {
    const b = r[(i + 1) % r.length]!, e = sub(b, a), l = len(e);
    if (l < 1e-6) return null;
    const u = mul(e, 1 / l), w = { x: -u.y * d, y: u.x * d }, a0 = sub(a, mul(u, d)), b0 = add(b, mul(u, d));
    return [ringOf([sub(a0, w), sub(b0, w), add(b0, w), add(a0, w)])];
  }).filter((x): x is PC => !!x);
  const n = rooms.length;
  for (let i = 0; i < n; i++) {
    const c = rooms[i]!;
    if (c.kind !== 'corridor' || c.area < 12) continue;
    try {
      const core = polygonClipping.difference([ringOf(c.ring)], ...bands(c.ring, D)).filter((pg) => Math.abs(area(vOf(pg[0]!))) > 0.05);
      if (!core.length) continue;
      // zurück auf die volle Breite: Kern plus Band um seine Kanten, auf den Flur begrenzt
      const parts: PC[] = [...core.map((pg) => [pg[0]!] as PC), ...core.flatMap((pg) => bands(vOf(pg[0]!), D))];
      const grown = polygonClipping.union(parts[0]!, ...parts.slice(1));
      const wideP = polygonClipping.intersection([ringOf(c.ring)], grown).filter((pg) => pg.length === 1 && Math.abs(area(vOf(pg[0]!))) >= 6);
      if (!wideP.length) continue;
      let rest = polygonClipping.difference([ringOf(c.ring)], ...wideP.map((pg) => [pg[0]!] as PC)).filter((pg) => Math.abs(area(vOf(pg[0]!))) > 0.05);
      // Zwickel unter 3 m² neben dem Keil gehören zur Kommunikationszone
      rest.sort((x, y) => Math.abs(area(vOf(y[0]!))) - Math.abs(area(vOf(x[0]!))));
      if (rest.length > 1 && rest.slice(1).every((pg) => Math.abs(area(vOf(pg[0]!))) < 3)) {
        const merged = polygonClipping.union(...([...wideP, ...rest.slice(1)].map((pg) => [pg[0]!] as PC) as [PC, ...PC[]]));
        if (merged.length !== wideP.length || merged.some((pg) => pg.length > 1)) continue;
        wideP.splice(0, wideP.length, ...merged);
        rest = rest.slice(0, 1);
      }
      // bleibt vom Flur nur ein Zwickel, wird der ganze Keil Kommunikationszone – Zugang über eine offene Tür zum Nachbarflur
      if (rest.reduce((t, pg) => t + Math.abs(area(vOf(pg[0]!))), 0) < 3) {
        let best: OfficeDoor | null = null, bl = 1.0;
        for (const o of rooms) {
          if (o === c || o.kind !== 'corridor') continue;
          for (let k = 0; k < c.ring.length; k++) {
            const a = c.ring[k]!, b = c.ring[(k + 1) % c.ring.length]!, e = sub(b, a), l = len(e);
            if (l <= bl) continue;
            const u = mul(e, 1 / l);
            // gemeinsamer Abschnitt mit dem Nachbarflur: Punkte der Kante, die auf dessen Rand liegen
            const ts = Array.from({ length: 21 }, (_, j) => j / 20).filter((t) => onRing(add(a, mul(e, t)), o.ring));
            if (ts.length < 2) continue;
            const t0 = ts[0]!, t1 = ts[ts.length - 1]!, sl = (t1 - t0) * l;
            if (sl <= bl) continue;
            const m = add(a, mul(e, (t0 + t1) / 2)), nn = { x: -u.y, y: u.x };
            const into = pointInRing(add(m, mul(nn, 0.5)), c.ring) ? add(m, mul(nn, 0.5)) : sub(m, mul(nn, 0.5));
            best = { at: m, dir: u, width: Math.min(sl - 0.2, DOOR_W), into, kind: 'innen' }; bl = sl;
          }
        }
        if (!best) continue;
        c.kind = 'kombi'; c.name = 'Kommunikation'; c.openFlow = true; c.window = true;
        doors.push(best);
        continue;
      }
      // der Flur bleibt ein Raum, und jede seiner Türen bleibt am Flur
      if (rest.length !== 1 || rest[0]!.length > 1) continue;
      const restR = vOf(rest[0]![0]!);
      if (doors.some((d) => onRing(d.at, c.ring) && !onRing(d.at, restR))) continue;
      // Zugang: offene Tür auf der längsten gemeinsamen Kante zwischen Kommunikationszone und Flur
      const add1: { ring: V[]; door: OfficeDoor }[] = [];
      for (const pg of wideP) {
        const ring = vOf(pg[0]!);
        let best: OfficeDoor | null = null, bl = 1.0;
        for (let k = 0; k < ring.length; k++) {
          const a = ring[k]!, b = ring[(k + 1) % ring.length]!, e = sub(b, a), l = len(e), m = mul(add(a, b), 0.5);
          if (l <= bl || !onRing(m, restR)) continue;
          const u = mul(e, 1 / l), nn = { x: -u.y, y: u.x }, into = pointInRing(add(m, mul(nn, 0.5)), ring) ? add(m, mul(nn, 0.5)) : sub(m, mul(nn, 0.5));
          best = { at: m, dir: u, width: Math.min(l - 0.2, DOOR_W), into, kind: 'innen' }; bl = l;
        }
        if (!best) break;
        add1.push({ ring, door: best });
      }
      if (add1.length !== wideP.length) continue;
      c.ring = restR; c.area = Math.abs(area(restR));
      for (const { ring, door } of add1) { rooms.push({ ...c, ring, area: Math.abs(area(ring)), kind: 'kombi', name: 'Kommunikation', openFlow: true, window: true }); doors.push(door); }
    } catch { /* Geometrie unsauber: Flur bleibt, wie er ist */ }
  }
}

const onRing = (p: V, ring: readonly V[]) => ring.some((q0, k) => {
  const q1 = ring[(k + 1) % ring.length]!, e = sub(q1, q0), L = len(e);
  if (L < 1e-6) return false;
  const t = dot(sub(p, q0), e) / (L * L);
  return t > -0.01 && t < 1.01 && Math.abs(e.x * (p.y - q0.y) - e.y * (p.x - q0.x)) / L < 0.2;
});

function midFurnish(ring: readonly V[], furniture: OfficeFurniture[], solids: readonly (readonly V[])[], near?: { at: V; r: number }, rooms: readonly OfficeRoom[] = [], edgeClr = 1.0, doorsIn: readonly OfficeDoor[] = [], passes?: [FurnitureGroupKind, number, number][][], caps: readonly number[] = [], paths: readonly (readonly V[])[] = []): void {
  const n = ring.length;
  let k0 = 0;
  for (let k = 1; k < n; k++) if (len(sub(ring[(k + 1) % n]!, ring[k]!)) > len(sub(ring[(k0 + 1) % n]!, ring[k0]!))) k0 = k;
  const e0 = sub(ring[(k0 + 1) % n]!, ring[k0]!), ex = mul(e0, 1 / len(e0)), ey = { x: -ex.y, y: ex.x };
  const sd = (p: V, a: V, b: V) => { const e = sub(b, a), L2 = dot(e, e); const t = L2 < 1e-9 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)); return len(sub(p, add(a, mul(e, t)))); };
  const corners = (at: V, w: number, d: number) => [-1, 1].flatMap((i) => [-1, 1].map((j) => add(at, add(mul(ex, (i * w) / 2), mul(ey, (j * d) / 2)))));
  const box = (f: { at: V; w: number; d: number; rotation: number }) => { const a = (f.rotation * Math.PI) / 180, u = { x: Math.cos(a), y: Math.sin(a) }, v = { x: -u.y, y: u.x }; return [-1, 1].flatMap((i) => [-1, 1].map((j) => add(f.at, add(mul(u, (i * f.w) / 2), mul(v, (j * f.d) / 2))))); };
  // Weg zu Fassade und Kern 1,0 m; zu anderen Möbeln (Stühle eingeschlossen) 0,8 m – dichter, wie in den Referenzen
  const CLR = 1.0, CLR_F = 0.8;
  // Abstand zur Kante der Fläche: 1,0 m an Fassade und Kern; eigener Raum am Flur (der Flur bleibt ohnehin frei) 0,6 m
  const far = (at: V, w: number, d: number) => {
    if (near && len(sub(at, near.at)) > near.r) return false;
    const cs = corners(at, w, d);
    if (!cs.every((c) => pointInRing(c, ring))) return false;
    const pts = [...cs, at];
    for (let k = 0; k < n; k++) if (pts.some((p) => sd(p, ring[k]!, ring[(k + 1) % n]!) < edgeClr)) return false;
    for (const q of solids) for (let k = 0; k < q.length; k++) if (pts.some((p) => sd(p, q[k]!, q[(k + 1) % q.length]!) < CLR)) return false;
    // Weg durch die Gemeinschaftsfläche: 1,4 m frei (ASR A1.8 Hauptgang ≥ 1,2 m); Mittellinie, Ecken und Mitte des Stücks dürfen nicht nah sein
    for (const q of paths) { const s0 = add(q[0]!, mul(sub(q[3]!, q[0]!), 0.5)), s1 = add(q[1]!, mul(sub(q[2]!, q[1]!), 0.5)); if (pts.some((p) => sd(p, s0, s1) < 0.7) || [0, 0.25, 0.5, 0.75, 1].some((t) => pointInRing(add(s0, mul(sub(s1, s0), t)), cs as V[]))) return false; }
    // vor Türen 1,3 m frei
    for (const dr of doorsIn) if (pointInRing(dr.at, cs as V[]) || cs.some((c, i) => sd(dr.at, c, cs[[1, 3, 0, 2][i]!]!) < 1.3)) return false;
    for (const f of furniture) {
      const fb = box(f);
      const r0 = Math.hypot(w, d) / 2, r1 = Math.hypot(f.w, f.d) / 2;
      if (len(sub(f.at, at)) > r0 + r1 + CLR_F) continue;
      // Abstand über die Ecken beider Rechtecke (grob, Rechtecke achsnah)
      const gap = Math.min(...pts.map((p) => Math.min(...fb.map((q, i) => sd(p, q, fb[(i + 1) % 4]!)))), ...fb.map((p) => Math.min(...cs.map((q, i) => sd(p, q, cs[[1, 3, 0, 2][i]!]!)))));
      if (gap < CLR_F || pointInRing(f.at, cs as V[])) return false;
    }
    return true;
  };
  const c0 = ring[0]!;
  const us = ring.map((p) => dot(sub(p, c0), ex)), vs = ring.map((p) => dot(sub(p, c0), ey));
  // erst die großen Gruppen (Lounge, Besprechung) im Wechsel, dann kleine Tische in die Reste – sonst belegen Stehtische am Rand
  // die Fläche, bevor eine Sitzgruppe passt (Nutzer 17.12.2026: „Ecke in der Mitte nicht möbliert“)
  const ps = passes ?? ([[['lounge', 2.4, 2.4], ['meeting', 2.4, 2.4]], [['treff', 1.9, 1.9]]] as [FurnitureGroupKind, number, number][][]);
  for (let pi = 0; pi < ps.length; pi++) {
  const kinds = ps[pi]!, cap = caps[pi] ?? Infinity;
  let t = 0;
  for (let v = Math.min(...vs); v <= Math.max(...vs); v += 0.3)
    for (let u = Math.min(...us); u <= Math.max(...us) && t < cap; u += 0.3) {
      const at = add(c0, add(mul(ex, u), mul(ey, v)));
      // die nächste Gruppe im Wechsel, sonst die andere, die hier passt (Keile an spitzen Ecken)
      const kk = kinds.map((_, o) => kinds[(t + o) % kinds.length]!).find(([, w0, d0]) => far(at, w0, d0));
      if (!kk) continue;
      const [type, w, d] = kk;
      const n0 = furniture.length;
      if (!pushGroup(furniture, type, add(at, mul(ey, -d / 2)), ey, w, d)) continue;
      // nie in einem Flur (Rettungsweg bleibt frei)
      // jedes Stück ganz in einem Raum, nie im Flur (Rettungsweg bleibt frei)
      const bad = furniture.slice(n0).some((m) => {
        const host = rooms.find((r) => pointInRing(m.at, r.ring));
        if (!host || host.kind === 'corridor') return true;
        return box({ ...m, w: m.w - 0.1, d: m.d - 0.1 }).some((p) => !pointInRing(p, host.ring));
      });
      if (bad) { furniture.length = n0; continue; }
      for (let i = n0; i < furniture.length; i++) FREE_STANDING.add(furniture[i]!);
      t++;
    }
  }
}

export const pointInRing = (p: V, r: readonly V[]): boolean => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};
const ccw = (r: V[]) => (area(r) < 0 ? [...r].reverse() : r);

/** Rahmen einer Zone: u längs der Kante a→b, v nach innen (links bei CCW) */
interface Frame { a: V; ex: V; n: V; L: number; D: number }
const at = (f: Frame, u: number, v: number): V => add(f.a, add(mul(f.ex, u), mul(f.n, v)));
const rect = (f: Frame, u0: number, u1: number, v0: number, v1: number): V[] => [at(f, u0, v0), at(f, u1, v0), at(f, u1, v1), at(f, u0, v1)].map(rp);
const degOf = (d: V) => (Math.atan2(d.y, d.x) * 180) / Math.PI;
const norm1 = (d: V): V => { const l = Math.hypot(d.x, d.y) || 1; return { x: d.x / l, y: d.y / l }; };

/**
 * Möbelgruppen im Wechsel (Nutzer 17.12.2026: „Ersetze die komischen Quadrate … Lounge-Sessel, ovale oder runde Besprechungstische,
 * kleine Tischgruppen, Sofas – Abwechslung, möbliert je nach Nutzung der Zone“; Maße nach Raumpilot Arbeiten/VBG Büroraumplanung).
 * Feld: Breite cw quer, Tiefe cd ab der Rückseite. Stück: Mitte der Rückseite bei (u, v), Tiefe in Feldrichtung (flip: zur Rückseite).
 */
type GroupPiece = { type: string; u: number; v: number; w: number; d: number; flip?: boolean };
export type FurnitureGroupKind = 'meeting' | 'lounge' | 'treff' | 'cafe' | 'salon';
const GROUP_SETS: Record<FurnitureGroupKind, { cw: number; cd: number; pieces: (cw: number, cd: number) => GroupPiece[] }[]> = {
  meeting: [
    { cw: 2.4, cd: 2.3, pieces: (cw) => [{ type: 'ovaltisch', u: 0, v: 0, w: Math.min(cw, 3.4), d: 2.3 }] },
    { cw: 2.2, cd: 2.2, pieces: () => [{ type: 'rundtisch', u: 0, v: 0, w: 2.2, d: 2.2 }] },
    { cw: 1.8, cd: 2.3, pieces: (cw) => [{ type: 'konferenztisch', u: 0, v: 0, w: Math.min(cw, 2.0), d: 2.3 }] }
  ],
  lounge: [
    { cw: 2.2, cd: 2.2, pieces: (_cw, cd) => [{ type: 'sitzgruppe', u: 0, v: 0, w: 2.2, d: Math.min(cd, 2.4) }] },
    { cw: 2.0, cd: 1.8, pieces: () => [{ type: 'sofa', u: 0, v: 0, w: 2.0, d: 0.85 }, { type: 'couchtisch', u: 0, v: 1.2, w: 1.0, d: 0.5 }] },
    { cw: 1.8, cd: 2.2, pieces: (_cw, cd) => [{ type: 'sessel', u: -0.5, v: 0, w: 0.8, d: 0.8 }, { type: 'sessel', u: 0.5, v: 0, w: 0.8, d: 0.8 }, { type: 'couchtisch', u: 0, v: cd / 2 - 0.25, w: 0.7, d: 0.5 }, { type: 'sessel', u: 0, v: cd, w: 0.8, d: 0.8, flip: true }] },
    { cw: 2.4, cd: 1.6, pieces: () => [{ type: 'ecksofa', u: 0, v: 0, w: 2.4, d: 1.6 }, { type: 'couchtisch', u: -0.45, v: 1.0, w: 0.8, d: 0.5 }] }
  ],
  // Gemeinschaftsfläche (Nutzer 17.12.2026: „in den markierten Bereichen ansprechend möblieren“): lange Tafel und Sofas gegenüber
  cafe: [
    { cw: 3.4, cd: 1.9, pieces: () => [{ type: 'esstisch', u: 0, v: 0, w: 3.3, d: 1.8 }] },
    { cw: 2.8, cd: 1.9, pieces: () => [{ type: 'esstisch', u: 0, v: 0, w: 2.7, d: 1.8 }] }
  ],
  salon: [
    { cw: 2.4, cd: 3.2, pieces: (_cw, cd) => [{ type: 'sofa', u: 0, v: 0, w: 2.2, d: 0.85 }, { type: 'couchtisch', u: 0, v: cd / 2 - 0.3, w: 1.2, d: 0.6 }, { type: 'sofa', u: 0, v: cd, w: 2.2, d: 0.85, flip: true }] }
  ],
  treff: [
    { cw: 1.9, cd: 1.9, pieces: () => [{ type: 'rundtisch', u: 0, v: 0, w: 1.9, d: 1.9 }] },
    { cw: 1.4, cd: 1.8, pieces: () => [{ type: 'esstisch', u: 0, v: 0, w: 1.4, d: 1.8 }] }
  ]
};
/** Zähler je Gruppenart, je Geschoss zurückgesetzt (officeFloorLayout) – gleiche Eingabe, gleiche Möbel */
const groupTurn: Record<FurnitureGroupKind, number> = { meeting: 0, lounge: 0, treff: 0, cafe: 0, salon: 0 };
/**
 * Setzt die nächste passende Fassung einer Gruppe in ein Feld cw × cd (Rückseite mittig bei `back`, Tiefe in Richtung `dep`, Einheitsvektor).
 * false, wenn keine Fassung passt.
 */
function pushGroup(furniture: OfficeFurniture[], kind: FurnitureGroupKind, back: V, dep: V, cw: number, cd: number): boolean {
  const sets = GROUP_SETS[kind];
  const across = { x: dep.y, y: -dep.x };
  for (let t = 0; t < sets.length; t++) {
    const k = (groupTurn[kind] + t) % sets.length, set = sets[k]!;
    if (set.cw > cw + 1e-6 || set.cd > cd + 1e-6) continue;
    for (const pc of set.pieces(cw, cd)) {
      const b = add(back, add(mul(across, pc.u), mul(dep, pc.v)));
      const dd = pc.flip ? mul(dep, -1) : dep;
      const dir = { x: dd.y, y: -dd.x };
      furniture.push({ type: pc.type, back: b, rotation: degOf(dir), w: pc.w, d: pc.d, at: add(b, mul(dd, pc.d / 2)) });
    }
    groupTurn[kind] = k + 1;
    return true;
  }
  return false;
}

function frameOf(q: V[], k: number): Frame {
  const a = q[k]!, b = q[(k + 1) % 4]!;
  const ex = unit(sub(b, a));
  const n = { x: -ex.y, y: ex.x };
  const D = Math.max(...q.map((p) => dot(sub(p, a), n)));
  return { a, ex, n, L: len(sub(b, a)), D };
}

/**
 * Raumaufteilung eines Bürogeschosses aus seinen Zonen. `cores`: Umrisse der Treppenräume (Kernaußenkante).
 */
function prepareZones(zonesIn: readonly OfficeZoneIn[], cores: readonly V[][], neighbours: readonly OfficeNeighbour[]) {
  const zones = zonesIn.map((z, src) => ({ ...z, src })).filter((z) => z.quad.length === 4 && Math.abs(area(z.quad)) > 0.5).map((z) => ({ ...z, quad: ccw(z.quad.map(rp)) }));
  const coreQ = cores.filter((c) => c.length >= 3).map((c) => ccw(c.map(rp)));
  // Fassade: Kante, hinter der (0,2 m außen) weder Zone noch Kern liegt
  const nbQ = neighbours.filter((n) => n.quad.length >= 3).map((n) => ({ quad: ccw(n.quad.map(rp)), draw: n.draw }));
  const solids = [...zones.map((z) => z.quad), ...coreQ, ...nbQ.map((n) => n.quad)];
  const outside = (p: V) => !solids.some((r) => pointInRing(p, r));
  const facadeEdges = (q: V[]) =>
    [0, 1, 2, 3].filter((k) => {
      const a = q[k]!, b = q[(k + 1) % 4]!;
      const d = unit(sub(b, a));
      // neun Punkte längs der Kante, 0,8 m davor: Fassade, wenn dort überwiegend nichts liegt (Spalte zwischen Zone und Kern zählen nicht)
      if (len(sub(b, a)) <= 0.3) return false;
      let out = 0, near = 0;
      for (let i = 1; i <= 9; i++) if (outside(add(add(a, mul(sub(b, a), i / 10)), { x: d.y * 0.8, y: -d.x * 0.8 }))) out++;
      // dicht dahinter eine Zone (schmaler Zwickel am Eckfeld, Nutzer 17.12.2026): keine Fassade
      for (let i = 1; i <= 9; i++) if (!outside(add(add(a, mul(sub(b, a), i / 10)), { x: d.y * 0.1, y: -d.x * 0.1 }))) near++;
      return out >= 6 && near < 6;
    });
  // Fassadenkanten um die halbe Außenwand nach innen (Wandachse)
  const inset = zones.map((z) => {
    const fe = facadeEdges(z.quad);
    let q = z.quad.map((p) => ({ ...p }));
    for (const k of fe) {
      const a = z.quad[k]!, b = z.quad[(k + 1) % z.quad.length]!;
      const d = unit(sub(b, a));
      const n = { x: -d.y, y: d.x };
      const sh = mul(n, OUTER_WALL / 2);
      // beide Ecken der Kante verschieben – längs der Nachbarkanten (Ecken bleiben auf ihnen)
      const move = (i: number, other: number) => {
        const p = q[i]!, o = z.quad[other]!;
        const e = unit(sub(o, z.quad[i]!));
        const c = dot(e, n);
        q[i] = Math.abs(c) > 0.2 ? add(p, mul(e, OUTER_WALL / 2 / c)) : add(p, sh);
      };
      move(k, (k + 3) % 4);
      move((k + 1) % 4, (k + 2) % 4);
    }
    q = q.map(rp);
    return { ...z, quad: q, facade: fe };
  });

  return { inset, coreQ, nbQ };
}

type Prepared = ReturnType<typeof prepareZones>;
type PZone = Prepared['inset'][number];

/** Bezugskante einer Zone: Fassade (Arbeitszone), Mittelzone die längste Innenkante, sonst die längste */
function zoneFrame(z: PZone): { f: Frame; fk: number; onFacade: boolean } {
  const q = z.quad;
  const longest = (ks: number[]) => ks.reduce((best, k) => (len(sub(q[(k + 1) % 4]!, q[k]!)) > len(sub(q[(best + 1) % 4]!, q[best]!)) + 1e-6 ? k : best), ks[0]!);
  const inner = [0, 1, 2, 3].filter((k) => !z.facade.includes(k));
  // Flur: längste Kante (sonst gäbe die Fassade am Flurende die Richtung vor)
  // Keil (Trapez-Bürohaus, 16.12.2026): die Kante mit rechten Winkeln an beiden Enden vor einer etwas längeren schrägen – sonst ragen
  // Räume und Möbel über die rechtwinklige Seite hinaus
  const perp = (k: number) => [q[(k + 3) % 4]!, q[(k + 2) % 4]!].every((p, i) => { const a = q[(k + i) % 4]!, e = unit(sub(q[(k + 1) % 4]!, q[k]!)); return Math.abs(dot(unit(sub(p, a)), e)) < 0.03; });
  const midK = (ks: number[]) => { const l = longest(ks); const pk = ks.filter(perp); if (!pk.length || perp(l)) return l; const b = longest(pk); return len(sub(q[(b + 1) % 4]!, q[b]!)) >= 0.85 * len(sub(q[(l + 1) % 4]!, q[l]!)) ? b : l; };
  const fk0 = z.kind === 'Middle' && inner.length ? midK(inner) : z.kind === 'Corridor' ? longest([0, 1, 2, 3]) : null;
  const fk = fk0 ?? (z.facade.length ? z.facade.reduce((best, k) => (len(sub(q[(k + 1) % 4]!, q[k]!)) > len(sub(q[(best + 1) % 4]!, q[best]!)) ? k : best), z.facade[0]!) : [0, 1, 2, 3].reduce((best, k) => (len(sub(q[(k + 1) % 4]!, q[k]!)) > len(sub(q[(best + 1) % 4]!, q[best]!)) ? k : best), 0));
  return { f: frameOf(q, fk), fk, onFacade: z.facade.includes(fk) };
}

/** Rahmen aller Zonen (Flure eingeschlossen) – Grundlage für vorgegebene Zellen (Raumprogramm, N6) */
export function officeZoneFrames(zonesIn: readonly OfficeZoneIn[], cores: readonly V[][], neighbours: readonly OfficeNeighbour[] = []): OfficeZoneFrame[] {
  const { inset } = prepareZones(zonesIn, cores, neighbours);
  const out: OfficeZoneFrame[] = [];
  for (const z of inset) {
    const { f } = zoneFrame(z);
    const corrs = inset.filter((o) => o.kind === 'Corridor' && o.unit === z.unit).map((o) => o.quad);
    const probe = (v: number) => [0.25, 0.5, 0.75].some((k) => corrs.some((r) => pointInRing(at(f, f.L * k, v), r)));
    out.push({ src: z.src, kind: z.kind, unit: z.unit, form: z.form, L: f.L, D: f.D, onFacade: zoneFrame(z).onFacade, corridorBack: probe(f.D + 0.4), corridorFront: probe(-0.4), at: (u, v) => rp(at(f, u, v)) });
  }
  return out;
}

/**
 * `axes`: Stützenmitten – die Ausbaumodule (Zellwände, Glasfelder) laufen dann vom Stützenraster aus statt vom Zonenanfang
 * (Nutzer 14.12.2026: „Innenwände nur an die 1,35-m-Teilung anschließend“). Ohne `axes` (Raumprogramm, eigene Zellen) ab u = 0.
 */
/** ASR A4.1 Tabelle 2, niedrige Gleichzeitigkeit: Toiletten bzw. Urinale je Geschlecht (Dok. 123 §1.1) */
export function asrToilets(perSex: number): number {
  const T: [number, number][] = [[10, 1], [25, 2], [50, 3], [75, 5], [100, 6], [130, 7], [160, 8], [190, 9], [220, 10], [250, 11]];
  for (const [n, c] of T) if (perSex <= n) return c;
  return 11 + Math.ceil((perSex - 250) / 30);
}
/** ASR A4.1 Tabelle 2: Handwaschgelegenheiten je Geschlecht */
export function asrBasins(perSex: number): number {
  const T: [number, number][] = [[50, 1], [100, 2], [190, 3], [250, 4]];
  for (const [n, c] of T) if (perSex <= n) return c;
  return 4 + Math.ceil((perSex - 250) / 90);
}
/** Herren: mindestens ein Drittel der Plätze als Toilette, der Rest Urinale (ASR A4.1 Nr. 5.2) */
export const asrMenWc = (places: number): number => Math.max(1, Math.ceil(places / 3));

export function officeFloorLayout(zonesIn0: readonly OfficeZoneIn[], cores: readonly V[][], grid = OFFICE_GRID, neighbours: readonly OfficeNeighbour[] = [], cells?: ReadonlyMap<number, readonly PlannedCell[]>, axes: readonly V[] = [], sanitary: readonly boolean[] = [], fitOut?: OfficeFitOut, centre?: V, floorSanitary = false, foyer = false, hochhaus = false, lifts: readonly number[] = [], wcPlan?: { persons: number } | null, annexIn: readonly V[][] = []): OfficeLayout {
  // Erdgeschoss mit Foyer: Zonenplan des Generators (Foyer, Empfang) – Vorgabe Open Space nur in den Bürogeschossen
  const zonesIn = applyFitOut(zonesIn0, fitOut, centre, foyer ? null : 'open');
  groupTurn.meeting = 0; groupTurn.lounge = 0; groupTurn.treff = 0;
  const { inset, coreQ, nbQ } = prepareZones(zonesIn, cores, neighbours);
  /** Sanitärkern (Blockrand-Ecke ohne Treppe) je Eintrag von coreQ */
  const coreSan = cores.map((c, i) => [c, !!sanitary[i]] as const).filter(([c]) => c.length >= 3).map(([, x]) => x);
  /** Aufzüge je Kern (Zentralkern K8 mit Aufzugsgruppe), 0 = Vorgabe */
  const coreLifts = cores.map((c, i) => [c, lifts[i] ?? 0] as const).filter(([c]) => c.length >= 3).map(([, x]) => x);
  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const findings: OfficeRoomFinding[] = [];
  const corridorOf = (z: (typeof inset)[number]) => inset.filter((o) => o.kind === 'Corridor' && o.unit === z.unit && o !== z);
  // Kante der Zone, die an einen Flur (gleiche Einheit) grenzt; sonst an eine andere Zone
  const touches = (q: V[], k: number, others: readonly V[][]) => {
    const a = q[k]!, b = q[(k + 1) % 4]!;
    const d = unit(sub(b, a));
    const m = mul(add(a, b), 0.5);
    const p = add(m, { x: d.y * 0.25, y: -d.x * 0.25 });
    return others.some((r) => pointInRing(p, r));
  };

  /** Phase des Ausbaurasters in einem Rahmen: häufigste Lage der Stützen längs u modulo Modul (die ans Plattenende gerückte letzte
   *  Achse fällt so heraus); nur Stützen auf Achsen parallel zum Rahmen zählen */
  const phaseOf = (f: Frame): number => {
    if (!axes.length) return 0;
    const phs = axes.map((c) => { const u = dot(sub(c, f.a), f.ex); return ((u % grid) + grid) % grid; });
    const near = (x: number, y: number) => Math.min(Math.abs(x - y), grid - Math.abs(x - y)) < 0.03;
    let best = phs[0]!, bestN = 0;
    for (const p of phs) {
      const n = phs.filter((q) => near(p, q)).length;
      if (n > bestN) { best = p; bestN = n; }
    }
    return best;
  };
  const addWindows = (f: Frame, u0: number, u1: number) => {
    // je Ausbaumodul ein Glasfeld (Feldmitte), Module ab dem Stützenraster
    const ph = phaseOf(f);
    const k0 = Math.ceil((u0 - ph) / grid - 1e-6), k1 = Math.floor((u1 - ph) / grid + 1e-6);
    let n = 0;
    for (let k = k0; k < k1; k++) {
      const c = ph + (k + 0.5) * grid;
      if (c - WIN_W / 2 < u0 + 0.04 || c + WIN_W / 2 > u1 - 0.04) continue;
      windows.push({ at: rp(at(f, c, 0)), dir: f.ex, width: WIN_W });
      n++;
    }
    // Reststücke außerhalb ganzer Module (Plattenende, letzte Achse) ebenfalls verglast
    for (const [a0, a1] of [[u0, Math.max(u0, ph + k0 * grid)], [Math.min(u1, ph + k1 * grid), u1]] as const)
      if (a1 - a0 >= 0.6) {
        windows.push({ at: rp(at(f, (a0 + a1) / 2, 0)), dir: f.ex, width: r4(a1 - a0 - 0.1) });
        n++;
      }
    return n > 0;
  };
  const desk = (back: V, dirDeg: number, room: number) => {
    // Tisch: Rückseite an `back`, Längsrichtung dirDeg; Stuhl davor (Tiefe des Tischs + 0,1 m), zeigt auf den Tisch
    const rad = (dirDeg * Math.PI) / 180;
    const l = { x: -Math.sin(rad), y: Math.cos(rad) };
    furniture.push({ type: 'schreibtisch', back: rp(back), rotation: r4(dirDeg), w: DESK_W, d: DESK_D, at: rp(add(back, mul(l, DESK_D / 2))) });
    const chairBack = add(back, mul(l, DESK_D + 0.1 + 0.5));
    furniture.push({ type: 'stuhl', back: rp(chairBack), rotation: r4(dirDeg + 180), w: 0.5, d: 0.5, at: rp(add(back, mul(l, DESK_D + 0.35))) });
    void room;
  };

  // Sanitärplan des Geschosses (Nutzer 15.12.2026: „früh nach den Kernen denken“): Belegung aus den Arbeitszonen (12 m² je Platz),
  // je angefangene 60 Personen eine WC-Anlage D/H, in den Mittelzonen am nächsten zum Kern (mind. 4 Achsen lang, ≥ 20 m auseinander)
  const floorPersons = Math.max(1, Math.round(inset.filter((z) => z.kind === 'Work').reduce((a, z) => a + Math.abs(area(z.quad)), 0) / 12));
  // WC-Plan des Geschosses (officeBlockLayouts, Nutzer 16.12.2026: „zusammenfassen“): null = dieser Abschnitt hat keine WC-Anlage, sonst
  // die Belegung, die seine Anlage versorgt (mehrere Abschnitte); ohne Plan die eigene Belegung
  const noWc = wcPlan === null;
  const wcPersons = wcPlan ? Math.max(1, wcPlan.persons) : floorPersons;
  const wcSets = Math.max(1, Math.ceil(wcPersons / 60));
  type ZoneT = (typeof inset)[number];
  /** WC-Anlage je Mittelzone: 'both' = Damen + Herren, 'D'/'H' = eine Hälfte (Anlage über den Kern hinweg geteilt) */
  const wcZones = new Map<ZoneT, 'both' | 'D' | 'H'>();
  /** Toiletten/Urinale je Geschlecht nach ASR A4.1 Tabelle 2, niedrige Gleichzeitigkeit (Büro) – Dok. 123 §1.1 */
  const wcCount = (persons: number) => asrToilets(Math.ceil(persons / 2));
  /** Achsen der WC-Anlage: Damen (Kabinen 1,0 m + Vorraum mit Handwaschbecken) und Herren (≥ 1/3 Toiletten, Rest Urinale 0,7 m) */
  const wcAxes = (persons: number): [number, number] => {
    const n = wcCount(persons), hw = asrBasins(Math.ceil(persons / 2));
    // Vorraum 1,80 m + Trennwand + 0,20 m Spiel – so breit, wie die Anlage ihn mit Vorraum zeichnet (sonst ein Raum ohne Vorraum)
    const vor = Math.max(WC_VOR + INNER_WALL + 0.2, 0.7 * hw + 0.6);
    const m = asrMenWc(n);
    return [Math.max(2, Math.ceil((n * 1.0 + vor) / grid)), Math.max(2, Math.ceil((m * 1.0 + 0.7 * (n - m) + vor) / grid))];
  };
  {
    // Eckfeld eines Knicks: nie WC-Anlagen (Nutzer 17.12.2026: „nicht im Knick anordnen, sondern an einer Stelle, die nicht von der
    // Geometrie abhängig ist“) – sie liegen in den geraden Teilen
    const all = inset.filter((z) => z.kind === 'Middle' && !z.plain && !z.corner && zoneFrame(z).f.L >= 2 * grid - 1e-6);
    const Lz = (z: ZoneT) => zoneFrame(z).f.L;
    const dCore = (z: ZoneT) => (coreQ.length ? Math.min(...coreQ.map((cq) => len(sub(centroid(cq), centroid(z.quad))))) : 0);
    const dist = (a: ZoneT, b: ZoneT) => len(sub(centroid(a.quad), centroid(b.quad)));
    // gerade Stücke vor schiefen (Zone am Knick mit schrägem Anfang/Ende): die Anlage hängt nicht von der Geometrie ab
    const square = (z: ZoneT) => z.quad.length === 4 && z.quad.every((p, i) => {
      const a = sub(z.quad[(i + 3) % 4]!, p), c = sub(z.quad[(i + 1) % 4]!, p);
      return Math.abs(a.x * c.x + a.y * c.y) < 0.03 * len(a) * len(c);
    });
    const cand = [...all].sort((a, b) => Number(square(b)) - Number(square(a)) || dCore(a) - dCore(b));
    // n Anlagen vollständig verteilen: je Anlage ein Stück für Damen + Herren, sonst ein Paar (Damen, Herren) beidseits des Kerns
    // (≤ 25 m auseinander); Anlagen ≥ 20 m auseinander. Gelingt das nicht, weniger, dafür größere Anlagen.
    const allocate = (n: number, partial: boolean): Map<ZoneT, 'both' | 'D' | 'H'> | null => {
      const [wd, wh] = wcAxes(Math.ceil(wcPersons / n));
      const need = (wcPersons <= 10 ? 2 : wd + wh) * grid;
      const m = new Map<ZoneT, 'both' | 'D' | 'H'>();
      const ok = (z: ZoneT) => !m.has(z) && [...m.keys()].every((o) => dist(o, z) >= 20);
      for (let k = 0; k < n; k++) {
        // tiefes Stück (Keil im Trapez-Bürohaus, 16.12.2026): Damen und Herren Rücken an Rücken brauchen weniger Länge
        const comboLen = (() => { const p = Math.ceil(wcPersons / n), wn = wcCount(p), ch = asrMenWc(wn); return Math.ceil((Math.max(wn * CABIN_W, ch * CABIN_W + (wn - ch) * 0.7) + 0.2 + WC_VOR + INNER_WALL) / grid - 1e-6) * grid; })();
        const deep = (z: ZoneT) => wcPersons > 10 && zoneFrame(z).f.D >= 2 * (VORWAND + CELL_CAB_D + 1.1) + INNER_WALL - 1e-6 && Lz(z) >= comboLen - 1e-6;
        const one = cand.find((z) => ok(z) && (Lz(z) >= need - 1e-6 || deep(z)));
        if (one) { m.set(one, 'both'); continue; }
        let pair: [ZoneT, ZoneT] | null = null;
        if (wcPersons > 10)
          for (const d of cand) {
            if (!ok(d) || Lz(d) < wd * grid - 1e-6) continue;
            const h = cand.find((x) => x !== d && ok(x) && Lz(x) >= wh * grid - 1e-6 && dist(x, d) <= 25);
            if (h) { pair = [d, h]; break; }
          }
        if (pair) { m.set(pair[0], 'D'); m.set(pair[1], 'H'); continue; }
        if (!partial) return null;
        const last = cand.find((z) => ok(z) && Lz(z) >= Math.min(wd, wh) * grid - 1e-6);
        if (last) m.set(last, 'both');
      }
      return m;
    };
    let got: Map<ZoneT, 'both' | 'D' | 'H'> | null = null;
    if (noWc) got = new Map();
    for (let n = wcSets; n >= 1 && !got; n--) got = allocate(n, false);
    for (const [z, r] of got ?? allocate(1, true) ?? []) wcZones.set(z, r);
  }
  const roles = [...wcZones.values()];
  const setPersons = Math.ceil(wcPersons / Math.max(1, roles.filter((r) => r === 'both').length + roles.filter((r) => r === 'D').length));
  // Nebenräume des Geschosses: Teeküche je 60, Kopie je 80, Besprechung je 40 Personen – auf die Mittelzonen mit dem meisten freien
  // Platz verteilt (jede Art höchstens einmal je Stück, Nutzer 15.12.2026: keine doppelte Teeküche nebeneinander)
  const svcZones = new Map<ZoneT, OfficeRoomKind[]>();
  {
    const [wd, wh] = wcAxes(setPersons);
    const free = new Map<ZoneT, number>();
    for (const z of inset) {
      if (z.kind !== 'Middle' || z.plain) continue;
      const L = zoneFrame(z).f.L, r = wcZones.get(z);
      const used = !r ? 0 : wcPersons <= 10 ? 2 : r === 'both' ? wd + wh : r === 'D' ? wd : wh;
      free.set(z, L / grid - used);
    }
    const want: [OfficeRoomKind, number, number][] = [
      ['kitchen', Math.ceil(floorPersons / 60), 2],
      ['copy', Math.ceil(floorPersons / 80), 2],
      ['meeting', Math.ceil(floorPersons / 40), 3],
    ];
    for (const [kind, n, ax] of want)
      for (let k = 0; k < n; k++) {
        const z = [...free.entries()].filter(([zz, fr]) => fr - ax >= 2 && !(svcZones.get(zz) ?? []).includes(kind)).sort((a, b) => b[1] - a[1])[0]?.[0];
        if (!z) break;
        svcZones.set(z, [...(svcZones.get(z) ?? []), kind]);
        free.set(z, free.get(z)! - ax);
      }
  }

  // Zweibund ohne Mittelzone (Nutzer 15.12.2026: Sanitär früh nach den Kernen): die Zellen beidseits des Kerns werden WC-Anlage,
  // Teeküche und Kopierraum – Fassadenzellen am Kern (Strang am Kernschacht), vom Kern weg gezählt. Nur ohne Sanitärkern und ohne Programm.
  type CellSvc = { kind: OfficeRoomKind; name?: string; men?: boolean };
  const cellSvc = new Map<ZoneT, { end: 0 | 1; list: CellSvc[] }>();
  // Teeküche und Kopie auch dann, wenn die WCs im Sanitärkern liegen (Blockrand): dann zuerst an den Sanitärkernen (gleicher Schacht)
  const wcInCells = !coreSan.some(Boolean) && !floorSanitary && !noWc;
  if (!wcZones.size && !svcZones.size && !cells?.size) {
    let kitchens = Math.ceil(floorPersons / 60), copies = Math.ceil(floorPersons / 80), sets = 0;
    const touchEnd = (z: ZoneT, cq: readonly V[]): 0 | 1 | null => {
      const { f } = zoneFrame(z);
      const hit = (u: number) => [0.3, 0.5, 0.7].some((k) => pointInRing(at(f, u, f.D * k), cq));
      return hit(-0.4) ? 0 : hit(f.L + 0.4) ? 1 : null;
    };
    const order = coreQ.map((cq, i) => ({ cq, san: !!coreSan[i] })).sort((a, b) => Number(b.san) - Number(a.san));
    for (const { cq } of order) {
      if (!wcInCells && kitchens <= 0 && copies <= 0) break;
      const adj = inset.filter((z) => z.kind === 'Work' && !cellSvc.has(z) && zoneFrame(z).f.L >= 4 * grid).map((z) => ({ z, end: touchEnd(z, cq) })).filter((x) => x.end !== null) as { z: ZoneT; end: 0 | 1 }[];
      if (!adj.length || (wcInCells && sets >= wcSets)) continue;
      sets++;
      const lists: CellSvc[][] = adj.length >= 2 ? [[], []] : [[]];
      if (!wcInCells) {}
      else if (wcPersons <= 10) lists[0]!.push({ kind: 'wc', name: 'WC' });
      // Damen und Herren nebeneinander, Rücken an Rücken an einer gemeinsamen Schachtwand (Nutzer 16.12.2026)
      else lists[0]!.push({ kind: 'wc', name: 'WC D' }, { kind: 'wc', name: 'WC H', men: true });
      if (kitchens-- > 0) lists[0]!.push({ kind: 'kitchen' });
      if (copies-- > 0) lists[lists.length - 1]!.push({ kind: 'copy' });
      lists.forEach((l, i) => cellSvc.set(adj[i]!.z, { end: adj[i]!.end, list: l }));
    }
  }

  // Open Space mit Nebenräumen (Nutzer 16.12.2026: im Open-Space-Modus fehlten WCs und Teeküche): am Kernende ein Streifen aus
  // Zellen (je 2 Achsen), der Rest bleibt offen – nur bei rechteckigen Zonen
  for (const z of [...inset]) {
    const cs = cellSvc.get(z);
    if (z.kind !== 'Work' || z.form !== 'OS' || !cs?.list.length) continue;
    const { f, fk } = zoneFrame(z);
    if (z.quad.length !== 4 || ![0, 1, 2, 3].every((k) => z.quad.some((p) => len(sub(p, at(f, k === 1 || k === 2 ? f.L : 0, k >= 2 ? f.D : 0))) < 0.05))) continue;
    const ph = phaseOf(f);
    const lines: number[] = [];
    for (let x = ph; x < f.L - 0.9 + 1e-6; x += grid) if (x > 0.9 - 1e-6) lines.push(x);
    // alle Nebenräume je 2 Achsen, der Rest offen (≥ 2 Achsen); sonst wird die ganze Zone zu Nebenräumen (Rest höchstens 1 Achse,
    // keine Einzelbüros im Open Space)
    const nAx = lines.length + 1;
    const need = 2 * cs.list.length;
    if (nAx - need < 2) {
      const all = { ...z, form: '3B' as typeof z.form };
      inset.splice(inset.indexOf(z), 1, all);
      cellSvc.delete(z);
      cellSvc.set(all, cs);
      continue;
    }
    const cut = cs.end ? lines[lines.length - need]! : lines[need - 1]!;
    const piece = (u0: number, u1: number) => ({
      quad: [at(f, u0, 0), at(f, u1, 0), at(f, u1, f.D), at(f, u0, f.D)].map(rp),
      facade: [z.facade.includes(fk) ? 0 : -1, u1 >= f.L - 1e-6 && z.facade.includes((fk + 1) % 4) ? 1 : -1, z.facade.includes((fk + 2) % 4) ? 2 : -1, u0 <= 1e-6 && z.facade.includes((fk + 3) % 4) ? 3 : -1].filter((k) => k >= 0),
    });
    const svcZ = { ...z, ...(cs.end ? piece(cut, f.L) : piece(0, cut)), form: '3B' as typeof z.form };
    const osZ = { ...z, ...(cs.end ? piece(0, cut) : piece(cut, f.L)) };
    inset.splice(inset.indexOf(z), 1, ...(cs.end ? [osZ, svcZ] : [svcZ, osZ]));
    cellSvc.delete(z);
    cellSvc.set(svcZ, cs);
  }

  let osSpecial = 0;
  for (const z of inset) {
    const q = z.quad;
    const { f, fk, onFacade } = zoneFrame(z);
    // Raster ab dem Rand, der an einer Einheiten- bzw. Kerngrenze liegt (u = 0)
    const corrs = corridorOf(z).map((c) => c.quad);
    const otherQ = inset.filter((o) => o !== z).map((o) => o.quad);
    // Türen nur innerhalb der Mieteinheit (keine Verbindung zwischen zwei Mietern)
    const sameQ = inset.filter((o) => o !== z && o.unit === z.unit).map((o) => o.quad);
    const backK = (fk + 2) % 4;
    const toCorridor = touches(q, backK, corrs);
    const toOther = touches(q, backK, [...otherQ, ...coreQ]);
    // schräge Stirn (Trapez, Knick): Zone ist kein Rechteck – Räume an den Enden bis zur Stirn verlängern und auf die Zone beschneiden
    const skewZone = (() => { const c = q.map((p) => { const r = sub(p, f.a); return { u: dot(r, f.ex), v: dot(r, f.n) }; }); return c.some((p) => p.u < -0.05 || p.u > f.L + 0.05); })() || Math.abs(len(sub(q[(fk + 2) % 4]!, q[(fk + 3) % 4]!)) - f.L) > 0.1;
    const zq = ccw([...q]);
    const push = (ring0: V[], kind: OfficeRoomKind, wp: number, win: boolean) => {
      let ring = ring0;
      // Flur bleibt, wie er ist (Vorraum-Keil am Eckkern: die Verlängerung an die Stirnen schnitt ihn ab)
      if (skewZone && kind !== 'corridor') {
        const ext = ring0.map((p) => { const r = sub(p, f.a); const u = dot(r, f.ex), v = dot(r, f.n); return u < 0.05 ? at(f, -20, v) : u > f.L - 0.05 ? at(f, f.L + 20, v) : p; });
        const c = clipPolygon(ccw(ext), zq).map(rp);
        if (c.length >= 3 && Math.abs(area(c)) > 0.5) ring = c;
      }
      rooms.push({ ring, kind, unit: z.unit, workplaces: wp, area: Math.abs(area(ring)), window: win });
      return rooms.length - 1;
    };
    const doorAt = (u: number, v: number, into: V) => doors.push({ at: rp(at(f, u, v)), dir: f.ex, width: DOOR_W, into: rp(into), kind: 'innen' });
    /** Was liegt 0,6 m hinter einer Türöffnung (Mitte p, Richtung e der Wand)? Flur 3, andere Zone 2, sonst 0 – über die ganze Breite */
    const behind = (centre: (o: number) => V): number => {
      const pts = [-DOOR_W / 2 - 0.1, 0, DOOR_W / 2 + 0.1].map(centre);
      if (pts.every((p) => corrs.some((r) => pointInRing(p, r)))) return 3;
      if (pts.every((p) => sameQ.some((r) => pointInRing(p, r)))) return 2;
      return 0;
    };
    /** Tür in einer Stirnseite der Zone (u = 0 bzw. L) zu einem Flur oder einer Nachbarzone dahinter; true, wenn gesetzt */
    const sideDoor = (u: number, outward: 1 | -1, into: V): boolean => {
      let pick: number | null = null, sc = 0;
      for (let k = 0; k <= 10; k++) {
        const v = DOOR_W / 2 + 0.3 + ((f.D - DOOR_W - 0.6) * k) / 10;
        if (f.D - DOOR_W - 0.6 < 0) break;
        const s0 = behind((o) => at(f, u + outward * 0.6, v + o));
        const s1 = s0 ? s0 + v * 0.01 : 0;
        if (s1 > sc) { sc = s1; pick = v; }
      }
      if (pick === null) return false;
      doors.push({ at: rp(at(f, u, pick)), dir: f.n, width: DOOR_W, into: rp(into), kind: 'innen' });
      return true;
    };

    // Raumprogramm (N6): vorgegebene Zellen statt der eigenen Teilung
    const planned = cells?.get(z.src);
    if (planned) {
      for (const c of planned) {
        const ring = rect(f, c.u0, c.u1, c.v0, c.v1);
        if (c.kind === 'corridor') {
          push(ring, 'corridor', 0, false);
          continue;
        }
        const ri = push(ring, c.kind, 0, false);
        const r = rooms[ri]!;
        if (c.ref) r.ref = c.ref;
        if (c.name) r.name = c.name;
        if (c.raumart) r.raumart = c.raumart;
        r.window = onFacade && c.v0 < 1e-6 && addWindows(f, c.u0, c.u1);
        const w = c.u1 - c.u0, d = c.v1 - c.v0;
        const clearW = w - INNER_WALL, clearD = d - INNER_WALL;
        const uc = (c.u0 + c.u1) / 2;
        // Möblierung nach Raumart
        if (c.furnish === 'desks') {
          // Arbeitsplätze nach Fläche (ASR A1.2: 8 m² + 6 m² je weiterem) und Platz: Tische an den Seitenwänden, breite Räume in Vierergruppen
          const byArea = clearW * clearD >= 8 ? 1 + Math.floor((clearW * clearD - 8) / 6 + 1e-6) : 0;
          let wp = 0;
          if (clearW < 6 && clearD >= DESK_W + 0.4) {
            const geo = clearW >= 2 * (DESK_D + MOVE_D) ? 2 : clearW >= DESK_D + MOVE_D ? 1 : 0;
            const n = Math.min(geo, byArea);
            const vMid = c.v0 + 0.25 + DESK_W / 2;
            if (n >= 1) { desk(at(f, c.u0 + INNER_WALL / 2, vMid), degOf(mul(f.n, -1)), ri); wp++; }
            if (n === 2) { desk(at(f, c.u1 - INNER_WALL / 2, vMid), degOf(f.n), ri); wp++; }
          } else if (clearD >= DESK_W + 0.4) {
            const rows = Math.max(1, Math.min(2, Math.floor((clearD - 0.6) / (2 * DESK_W + 0.2 + 0.6))));
            for (let uu = c.u0 + grid * 1.5; uu + DESK_D + MOVE_D <= c.u1 - 0.05 && wp + 4 <= byArea; uu += 3 * grid) {
              if (uu - DESK_D - MOVE_D < c.u0 + 0.05) continue;
              for (let rr = 0; rr < rows && wp + 4 <= byArea; rr++) {
                const v0 = c.v0 + 0.6 + rr * (2 * DESK_W + 0.8);
                if (v0 + 2 * DESK_W > c.v1 - 0.3) break;
                for (const sgn of [-1, 1] as const)
                  for (let j = 0; j < 2; j++) {
                    desk(at(f, uu, v0 + DESK_W / 2 + j * DESK_W), degOf(sgn === 1 ? mul(f.n, -1) : f.n), ri);
                    wp++;
                  }
              }
            }
          }
          r.workplaces = wp;
          if (wp) r.kind = wp === 1 ? 'single' : wp === 2 ? 'double' : 'open';
        } else if (c.furnish === 'meeting' || c.furnish === 'storage' || c.furnish === 'copy' || c.furnish === 'foyer' || c.furnish === 'dining') {
          furnishProgramCell(c, clearW, clearD, f, furniture);
        } else if (c.furnish === 'kitchen' && clearW >= 1.2) {
          furniture.push({ type: 'kuechenzeile', back: rp(at(f, uc, c.v1 - INNER_WALL / 2)), rotation: r4(degOf(mul(f.ex, -1))), w: Math.min(2.1, clearW - 0.3), d: 0.6, at: rp(at(f, uc, c.v1 - 0.35)) });
        } else if (c.furnish === 'wc' && clearW >= 0.9 && clearD >= 1.2) {
          furniture.push({ type: 'wc', back: rp(at(f, uc, c.v1 - INNER_WALL / 2)), rotation: r4(degOf(mul(f.ex, -1))), w: 0.4, d: 0.6, at: rp(at(f, uc, c.v1 - 0.35)) });
        }
        if (c.joined) continue;
        // Tür: Rückseite (Flur bevorzugt), Vorderseite ohne Fassade, sonst Stirnseite der Zone; übrige Räume verbindet die Reparatur unten
        const into = at(f, uc, (c.v0 + c.v1) / 2);
        const lo = c.u0 + INNER_WALL / 2 + 0.1 + DOOR_W / 2, hi = c.u1 - INNER_WALL / 2 - 0.1 - DOOR_W / 2;
        let best: { u: number; v: number; score: number } | null = null;
        if (hi >= lo)
          for (const [v, out] of [[c.v1, 0.6], [c.v0, -0.6]] as const) {
            if (Math.abs(v - f.D) > 1e-6 && Math.abs(v) > 1e-6) continue;
            if (Math.abs(v) < 1e-6 && onFacade) continue;
            for (let k = 0; k <= 12; k++) {
              const uu = lo + ((hi - lo) * k) / 12;
              const score = behind((o) => at(f, uu + o, v + out));
              if (!score) continue;
              const sc = score - Math.abs(uu - uc) * 0.01;
              if (!best || sc > best.score) best = { u: uu, v, score: sc };
            }
          }
        if (best) doorAt(best.u, best.v, into);
        else if (c.v0 < 1e-6 && Math.abs(c.v1 - f.D) < 1e-6 && !(c.u0 < 1e-6 && sideDoor(0, -1, into))) {
          if (Math.abs(c.u1 - f.L) < 1e-6) sideDoor(f.L, 1, into);
        }
      }
      continue;
    }

    if (z.kind === 'Corridor') {
      const ring = q.map(rp);
      // Flurende an der Fassade: ein Fenster
      let win = false;
      for (const k of z.facade) {
        const ff = frameOf(q, k);
        win = addWindows(ff, 0, ff.L) || win;
      }
      push(ring, 'corridor', 0, win);
      continue;
    }

    if (z.kind === 'Work' && z.form === 'OS') {
      const ri = push(q.map(rp), 'open', 0, false);
      const win = onFacade && addWindows(f, 0, f.L);
      rooms[ri]!.window = !!win;
      // Bänke quer zur Fassade (Referenzen Nutzer 16.12.2026: Bench-Reihen Rücken an Rücken, halbhohe Regale dazwischen): Tische
      // durchgehend von der Fassade nach innen, so viele je Seite, wie bis 0,9 m vor der Rückwand passen (höchstens 5)
      const perSide = Math.max(0, Math.min(5, Math.floor((f.D - 0.6 - 0.9 + 1e-6) / DESK_W)));
      const pairOnly = perSide === 1;
      const rows = perSide ? 1 : 0;
      // Gruppenabstand: mindestens 3 Achsen und ≥ 8 m² Raumfläche je Arbeitsplatz (ASR A1.2 Untergrenze; 10 m² hätte Open Space unter die Zellenbüros gedrückt; unabhängige Prüfung
      // 16.12.2026: tiefe Ringzonen hatten 5,5–6 m² je Platz)
      const perGroup = 2 * perSide;
      const pitch = Math.max(3, Math.ceil((OPEN_M2 * perGroup) / Math.max(1e-6, grid * f.D) - 1e-9)) * grid;
      const groups: number[] = [];
      for (let u = grid * 1.5; u + 1.6 / 2 + MOVE_D <= f.L - 0.05; u += pitch) groups.push(u);
      let wp = 0;
      // Zonierung im Open Space (Hypar-Muster, Dok. 122; Nutzer 15.12.2026 „Kommunikations- und Ruhezonen“): ab 6 Gruppen ersetzt
      // jede 6. Gruppe ein Sonderfeld im Wechsel – Besprechungsinsel, Lounge, Fokusboxen (Ruhe)
      const inV = sub(at(f, 0, 1), at(f, 0, 0));
      const put = (type: string, uu: number, vv: number, dep: V, ww: number, dd: number) => {
        const back = at(f, uu, vv), dir = { x: dep.y, y: -dep.x };
        furniture.push({ type, back: rp(back), rotation: r4(degOf(dir)), w: ww, d: dd, at: rp(add(back, mul(dep, dd / 2))) });
      };
      const special = ['meeting', 'lounge', 'focus'] as const;
      let si = 0;
      for (const [gi, uc] of groups.entries()) {
        if (uc - DESK_D - MOVE_D < 0.05) continue;
        // mit Mittelzone stehen an der Fassade nur Schreibtische (Nutzer 17.12.2026: „Schreibtische an den Fassaden, der Rest in den Mittelzonen“)
        if (groups.length >= 6 && gi % 6 === 5 && f.D >= 4.2 && !inset.some((zz) => zz.kind === 'Middle')) {
          const kind = special[si++ % special.length]!;
          // Besprechungstisch mit Stühlen ringsum (Nutzer 16.12.2026: „richtige Besprechungstische statt der komischen Rechtecke“):
          // Möbelmaß mit Stuhlzone 2,30 m, sonst zeichnet das Symbol nur die Platte
          if (kind === 'meeting') pushGroup(furniture, 'meeting', at(f, uc, f.D / 2 - 1.15), norm1(inV), 2.4, 2.3);
          else if (kind === 'lounge') pushGroup(furniture, 'lounge', at(f, uc, f.D / 2 - 1.2), norm1(inV), 2.4, 2.4);
          else for (const o of [-0.65, 0.65]) put('fokusbox', uc + o, f.D - 0.05, mul(inV, -1), 1.2, 1.2);
          continue;
        }
        for (let r = 0; r < rows; r++) {
          const v0 = 0.6;
          // Bank: Tische längs v, Rücken an Rücken an der Mittellinie u = uc. Immer paarweise (Nutzer 16.12.2026: „Warum existieren
          // immer 3er statt 4er Tischgruppen?“): passt ein Tisch samt Stuhl und Bewegungsfläche nicht in die Zone (schräge Stirn,
          // Zonenende), rückt die Bank bis 1,35 m; sonst fällt das ganze äußere Paar weg, nie ein einzelner Tisch
          const reach = DESK_D + MOVE_D;
          const okAt = (u: number, j: number) => ([-1, 1] as const).every((s) => [[u + s * reach, v0 + j * DESK_W], [u + s * reach, v0 + (j + 1) * DESK_W], [u, v0 + j * DESK_W], [u, v0 + (j + 1) * DESK_W]].every(([uu, vv]) => pointInRing(at(f, uu!, vv!), q)));
          const fitN = (u: number) => { let k = 0; while (k < perSide && okAt(u, k)) k++; return k; };
          let ub = uc, nb = fitN(uc);
          for (const d of [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.35, -1.35]) {
            if (nb === perSide) break;
            const k = fitN(uc + d);
            if (k > nb && Math.abs(uc + d - (groups[gi - 1] ?? -Infinity)) >= 2 * reach + 0.6 && Math.abs((groups[gi + 1] ?? Infinity) - (uc + d)) >= 2 * reach + 0.6) { ub = uc + d; nb = k; }
          }
          for (const s of [-1, 1] as const)
            for (let j = 0; j < nb; j++) {
              const vMid = v0 + DESK_W / 2 + j * DESK_W;
              const back = at(f, ub, vMid);
              // Tiefe zeigt von der Mittellinie weg: links der Längsrichtung
              const dirV = s === 1 ? mul(f.n, -1) : f.n;
              desk(back, degOf(dirV), ri);
              wp++;
            }
        }
      }
      // flache Zone (Staffelgeschoss 2,50 m zurück: 2,6 m tief, Nutzer 17.12.2026 Open Space für alle Büros): keine Bank quer zur Fassade –
      // eine Tischreihe an der Fassade, Bewegungsfläche 1,0 m dahinter, ≥ 7 m² je Platz
      // Staffel 2,50 m zurück bei 15 m Tiefe (Prüfblatt 17.12.2026: 1,88 m Streifen ohne Tisch, 16 statt ~40 Plätze): grenzt ein Flur
      // an die Innenkante, reicht die Bewegungsfläche (1,0 m) bis an ihn – Tisch 5 cm vor der Fassade, der Flur bleibt frei
      const corrBehind = inset.some((zz) => zz.kind === 'Corridor' && pointInRing(at(f, f.L / 2, f.D + 0.3), zz.quad));
      const backOff = corrBehind && f.D < DESK_D + 0.1 + MOVE_D + 0.6 ? 0.05 : 0.1;
      if (!perSide && onFacade && f.D >= DESK_D + backOff + MOVE_D + (corrBehind ? -1e-6 : 0.6)) {
        const pitch = Math.max(DESK_W + 0.2, OPEN_M2 / Math.max(f.D, 2.6));
        const n = Math.floor((f.L - 0.4 + pitch - DESK_W) / pitch + 1e-6);
        const u0 = (f.L - (n * pitch - (pitch - DESK_W))) / 2 + DESK_W / 2;
        for (let i = 0; i < n; i++) {
          const u = u0 + i * pitch;
          const vb = Math.min(backOff + DESK_D + MOVE_D, f.D - 0.01);
          if (![[u - DESK_W / 2, backOff + 0.05], [u + DESK_W / 2, backOff + 0.05], [u - DESK_W / 2, vb], [u + DESK_W / 2, vb]].every(([uu, vv]) => pointInRing(at(f, uu!, vv!), q))) continue;
          desk(at(f, u, backOff), degOf(f.ex), ri);
          wp++;
        }
      }
      rooms[ri]!.workplaces = wp;
      // Lücken zwischen den Gruppen (Nutzer 16.12.2026: „Möblierung bei Open Space verbessern“): der Abstand für 8 m² je Platz lässt
      // gut 3 m quer über die Zone leer – dort im Wechsel Stauraum (Regale Rücken an Rücken), Besprechungstisch, Sitzgruppe, Fokusboxen
      {
        const occ = DESK_D + MOVE_D;
        const vTop = Math.min(f.D - 0.9, perSide ? 0.6 + perSide * DESK_W : f.D - 1.0);
        const kinds = ['storage', 'meeting', 'lounge', 'focus'] as const;
        let gk = osSpecial;
        // belegt: auch Möbel aus einem Nachbarstück derselben Zone (Prüfung 16.12.2026: Regal und Fokusboxen übereinander in einer Lücke)
        const taken = (u: number) => furniture.some((m) => { if (m.type === 'schreibtisch' || m.type === 'stuhl') return false; const vv = dot(sub(m.at, f.a), f.n); return Math.abs(dot(sub(m.at, f.a), f.ex) - u) < 1.2 && vv > -0.1 && vv < f.D; });
        const fits = (u0: number, u1: number, v0: number, v1: number) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].every(([uu, vv]) => pointInRing(at(f, uu!, vv!), q));
        const centres = groups.filter((uc) => uc - occ >= 0.05);
        const gaps: number[] = [];
        for (let k = 0; k + 1 < centres.length; k++) gaps.push((centres[k]! + centres[k + 1]!) / 2);
        // nach der letzten Gruppe bis zur Stirn
        const last = centres[centres.length - 1];
        if (last !== undefined && f.L - (last + occ) >= 2.6) gaps.push((last + occ + f.L) / 2);
        // flache Zone ohne Bänke: keine Regale quer zwischen den Tischen (Prüfung 17.12.2026: Regale lagen auf den Tischen)
        if (perSide) for (const [gi, um] of gaps.entries()) {
          const free = centres.reduce((m, uc) => Math.min(m, Math.abs(uc - um) - occ), Infinity);
          if (free < 1.1 || taken(um)) continue;
          const span = vTop - 0.6;
          // zwischen den Bänken in der Regel halbhohe Regale; jede dritte Lücke Besprechung, Sitzgruppe oder Fokusboxen im Wechsel
          // mit Mittelzone an der Fassade nur Stauraum zwischen den Bänken – Besprechung und Lounge stehen in der Mittelzone (Nutzer 17.12.2026)
          const order: (typeof kinds)[number][] = inset.some((zz) => zz.kind === 'Middle') ? ['storage'] : gi % 3 === 2 ? [kinds[1 + (gk % 3)]!, 'storage'] : ['storage', kinds[1 + (gk % 3)]!];
          for (let t = 0; t < order.length; t++) {
            const kind = order[t]!;
            const half = kind === 'lounge' ? 1.2 : kind === 'focus' ? 0.6 : kind === 'meeting' ? 1.15 : 0.45;
            // Regale über die ganze Banklänge (Referenz: halbhohe Regalreihe zwischen den Bänken)
            const lenV = kind === 'lounge' ? 2.4 : kind === 'focus' ? 2.5 : kind === 'meeting' ? 1.8 : span;
            // Stauraum und Tisch brauchen 0,75 m Gang je Seite, Sitzgruppe und Boxen stehen frei mit 0,3 m
            if (free < half + (kind === 'storage' ? 0.75 : 0.3) || span < lenV) continue;
            const vc = 0.6 + span / 2;
            if (!fits(um - half, um + half, vc - lenV / 2, vc + lenV / 2)) continue;
            // breite Lücke (Nutzer 16.12.2026: „Mehr Möbel“): Regale an die eine Bank, daneben Stehtisch und Sessel als Treffpunkt
            const wide = kind === 'storage' && free >= 2.1;
            const us = wide ? um - 0.75 : um;
            if (kind === 'storage') for (const sgn of [-1, 1] as const) put('regal', us, vc, mul(f.ex, sgn), lenV, 0.45);
            if (wide) {
              const ut = um + 0.8;
              const v1 = 0.6 + Math.min(1.3, span * 0.3), v2 = 0.6 + span - 1.0;
              if (fits(ut - 0.5, ut + 0.5, v1 - 0.5, v1 + 0.5)) furniture.push({ type: 'stehtisch', back: rp(at(f, ut, v1 - 0.5)), rotation: r4(degOf(f.ex)), w: 1.0, d: 1.0, at: rp(at(f, ut, v1)) });
              if (v2 - v1 >= 1.6) for (const sgn of [-1, 1] as const) if (fits(ut - 0.4, ut + 0.4, v2 - 0.8, v2 + 0.8)) put('sessel', ut, v2 + sgn * 0.75, mul(inV, -sgn), 0.75, 0.75);
            }
            if (kind === 'storage') { /* Regale oben gesetzt */ } else if (kind === 'meeting') pushGroup(furniture, 'meeting', at(f, um - 1.15, vc), f.ex, 1.8, 2.3);
            else if (kind === 'lounge') pushGroup(furniture, 'lounge', at(f, um - 1.2, vc), f.ex, 2.4, 2.4);
            else for (const o of [-0.65, 0.65]) put('fokusbox', um - 0.6, vc + o, f.ex, 1.2, 1.2);
            if (kind !== 'storage') gk++;
            break;
          }
        }
      }
      // Türen zur Mittelzone bzw. zum Flur: je angefangene 12 m Rückwand eine, dort wo dahinter eine Zone liegt (nicht der Kern)
      const nDoors = Math.max(1, Math.ceil(f.L / 12));
      for (let j = 0; j < nDoors; j++) {
        const a0 = (f.L * j) / nDoors + DOOR_W, a1 = (f.L * (j + 1)) / nDoors - DOOR_W;
        let pick: number | null = null, sc = -1;
        for (let k = 0; k <= 10 && a1 > a0; k++) {
          const uu = a0 + ((a1 - a0) * k) / 10;
          const s0 = behind((o) => at(f, uu + o, f.D + 0.6));
          const s1 = s0 ? s0 - Math.abs(uu - (a0 + a1) / 2) * 0.01 : -1;
          if (s1 > sc) { sc = s1; pick = uu; }
        }
        if (pick !== null && sc > 0) doorAt(pick, f.D, at(f, pick, f.D / 2));
      }
      // Stirnseiten: Durchgang zu Zonen derselben Einheit (Open Space über Eck, Mittelzone am Kopf)
      sideDoor(0, -1, at(f, f.L / 2, f.D / 2));
      sideDoor(f.L, 1, at(f, f.L / 2, f.D / 2));
      // Innenband (zwischen Hauptgang vor den Tischgruppen und der Rückwand): Sonderfelder zwischen den Gruppen im Wechsel –
      // Lounge, Besprechungsinsel, Fokusboxen, Stauraum; nie vor einer Tür (1,5 m frei)
      {
        const vDesk = 0.6 + perSide * DESK_W;
        const v0 = vDesk + 1.2, band = f.D - INNER_WALL / 2 - v0;
        const ownDoors = doors.filter((d) => pointInRing(d.at, q) || len(sub(d.at, centroid(q))) < Math.max(f.L, f.D));
        const clear = (p: V) => ownDoors.every((d) => len(sub(d.at, p)) >= 1.5);
        const back = f.D - INNER_WALL / 2;
        const kinds = ['lounge', 'meeting', 'focus', 'storage'] as const;
        let ki = osSpecial;
        if (band >= 1.0)
          for (let k = 0; k + 1 < groups.length; k++) {
            const uc = (groups[k]! + groups[k + 1]!) / 2;
            for (let t = 0; t < kinds.length; t++) {
              const kind = kinds[(ki + t) % kinds.length]!;
              const need = kind === 'storage' ? 0.5 : kind === 'focus' ? 1.3 : 2.5;
              if (band < need) continue;
              const pts = kind === 'focus' ? [uc - 0.65, uc + 0.65] : [uc];
              if (!pts.every((u) => clear(at(f, u, back - need / 2)))) continue;
              // ganz in der Zone und frei vom Kern (Trapez-Bürohaus, 16.12.2026: Regale standen auf der schrägen Kernwand)
              const hw = 1.25, dep = kind === 'storage' ? 0.5 : need;
              const corners = [at(f, uc - hw, back - 0.05), at(f, uc + hw, back - 0.05), at(f, uc + hw, back - dep), at(f, uc - hw, back - dep)];
              if (!corners.every((p) => pointInRing(p, q)) || corners.some((p) => coreQ.some((cq) => pointInRing(p, cq) || cq.some((a, k) => segDistance(p, a, cq[(k + 1) % cq.length]!) < 0.2)))) continue;
              if (kind === 'lounge') pushGroup(furniture, 'lounge', at(f, uc, back - 2.45), norm1(inV), 2.4, 2.4);
              else if (kind === 'meeting') pushGroup(furniture, 'meeting', at(f, uc, back - 2.45), norm1(inV), 2.4, 2.3);
              else if (kind === 'focus') for (const u of pts) put('fokusbox', u, back, mul(inV, -1), 1.2, 1.2);
              else put('regal', uc, back, mul(inV, -1), 2.4, 0.45);
              ki = (ki + t + 1) % kinds.length;
              break;
            }
          }
        osSpecial = ki;
      }
      continue;
    }

    if (z.kind === 'Work') {
      // Zellen auf den Achsen
      // Modullinien ab dem Stützenraster; Reststücke unter 0,9 m an den Enden gehen in die erste bzw. letzte Zelle
      const ph = phaseOf(f);
      const lines: number[] = [];
      for (let x = ph; x < f.L - 0.9 + 1e-6; x += grid) if (x > 0.9 - 1e-6) lines.push(x);
      // Teilstücke an den Enden (kürzer als ein Modul) zählen nicht als eigenes Modul: sie gehen in die Nachbarzelle
      if (lines.length && lines[0]! < grid - 0.05) lines.shift();
      if (lines.length && f.L - lines[lines.length - 1]! < grid - 0.05) lines.pop();
      const seg = [0, ...lines, f.L];
      const n = seg.length - 1;
      const parts: number[] = [];
      const cs = cellSvc.get(z);
      // Nebenräume (WC D/H, Teeküche, Kopie) je 2 Achsen am Kernende (Nutzer 16.12.2026: „Die Toiletten sind viel zu groß angelegt“),
      // der Rest wie bisher in Büros
      const nSvc = cs && n >= 2 ? Math.min(cs.list.length, Math.floor(n / 2)) : 0;
      const svcAx = Array.from({ length: nSvc }, () => 2);
      // eine einzelne Restachse: ein weiterer Nebenraum (Teeküche, Kopie) mit einer Achse, sonst die letzte Nebenraumzelle breiter –
      // die WC-Zellen bleiben bei 2 Achsen
      if (nSvc && n - 2 * nSvc === 1) { if (cs!.list.length > nSvc) svcAx.push(1); else svcAx[nSvc - 1] = 3; }
      if (n < 2) parts.push(f.L);
      else {
        let k = n - svcAx.reduce((a, b) => a + b, 0);
        const out: number[] = [];
        while (k > 0) {
          if (k === 4 || k === 2) { out.push(k); k = 0; }
          else if (k === 5) { out.push(3, 2); k = 0; }
          else if (k === 1) { out[out.length - 1] = (out[out.length - 1] ?? 0) + 1; k = 0; }
          else { out.push(3); k -= 3; }
        }
        if (svcAx.length) out.splice(cs!.end ? out.length : 0, 0, ...(cs!.end ? [...svcAx].reverse() : svcAx));
        let j = 0;
        for (const ax of out) {
          parts.push(seg[j + ax]! - seg[j]!);
          j += ax;
        }
      }
      let u = 0;
      const cellsNoAccess: { u0: number; u1: number }[] = [];
      const cellBounds: { u0: number; u1: number }[] = [];
      { let x = 0; for (const w of parts) { cellBounds.push({ u0: x, u1: x + w }); x += w; } }
      parts.forEach((w, pi) => {
        const u0 = u, u1 = u + w;
        u = u1;
        const ring = rect(f, u0, u1, 0, f.D);
        const clearW = w - INNER_WALL;
        const clearD = f.D - INNER_WALL / 2;
        const svc = cs?.list[cs.end ? parts.length - 1 - pi : pi];
        const wpN = svc ? 0 : clearW >= 2 * (DESK_D + MOVE_D) ? 2 : clearW >= DESK_D + MOVE_D && clearD >= DESK_W + 0.4 ? 1 : 0;
        const kind: OfficeRoomKind = svc ? svc.kind : wpN === 2 ? 'double' : wpN === 1 ? 'single' : 'storage';
        // WC-Zelle nach ASR A4.1 (Nutzer 16.12.2026): Kabinen an der Fassade, Gang, Vorraum mit Handwaschbecken an der Flurseite
        const cellNeed = svc?.kind === 'wc' ? wcCount(wcPersons) : 0;
        // Zahl nach ASR A4.1 Tabelle 2 (Belegung des Geschosses je Geschlecht); die Kabinen reihen sich längs der Schachtwand – die Zellbreite
        // begrenzt sie nicht mehr (Nutzer 16.12.2026: „Warum sind so wenige Toiletten geplant?“)
        const cellCab = svc?.kind === 'wc' ? Math.max(1, svc.men ? asrMenWc(cellNeed) : cellNeed) : 0;
        const cellCabMax = Math.floor((f.D - INNER_WALL - CELL_VOR - 0.05) / CABIN_W);
        const wcSplit = svc?.kind === 'wc' && svc.name !== 'WC' && clearW >= VORWAND + CELL_CAB_D + 1.1 - 1e-6 && cellCabMax >= 1;
        // Seite der gemeinsamen Schachtwand: zur benachbarten WC-Zelle hin (Becken und Waschtische Rücken an Rücken), sonst u0
        const svcAt = (j: number) => (j >= 0 && j < parts.length ? cs?.list[cs.end ? parts.length - 1 - j : j] : undefined);
        const wetHi = svcAt(pi + 1)?.kind === 'wc' && svcAt(pi - 1)?.kind !== 'wc';
        const ri = push(wcSplit ? rect(f, u0, u1, 0, f.D - CELL_VOR) : ring, kind, wpN, false);
        let cellInto: V | null = null;
        if (wcSplit) {
          const vi = push(rect(f, u0, u1, f.D - CELL_VOR, f.D), 'vorraum', 0, false);
          rooms[vi]!.name = `Vorraum ${svc!.name}`;
          cellInto = at(f, (u0 + u1) / 2, f.D - CELL_VOR / 2);
          // Innentür am Ende ohne Waschbecken (gegenüber der Schachtwand)
          const ud = wetHi ? u0 + INNER_WALL / 2 + 0.1 + DOOR_W / 2 : u1 - INNER_WALL / 2 - 0.1 - DOOR_W / 2;
          doors.push({ at: rp(at(f, ud, f.D - CELL_VOR)), dir: f.ex, width: DOOR_W, into: rp(at(f, (u0 + u1) / 2, (f.D - CELL_VOR) / 2)), kind: 'innen' });
        }
        if (svc) {
          if (svc.name) rooms[ri]!.name = svc.name;
          // Möbel: Rückseite an der Wand (u, v), Tiefe in Richtung dep (nach innen)
          const put = (type: string, uu: number, vv: number, dep: V, ww: number, dd: number) => {
            const back = at(f, uu, vv), dir = { x: dep.y, y: -dep.x };
            furniture.push({ type, back: rp(back), rotation: r4(degOf(dir)), w: ww, d: dd, at: rp(add(back, mul(dep, dd / 2))) });
          };
          const inV = sub(at(f, 0, 1), at(f, 0, 0)), inU = sub(at(f, 1, 0), at(f, 0, 0));
          const a0 = u0 + INNER_WALL / 2, a1 = u1 - INNER_WALL / 2, vF = 0.05, vC = f.D - INNER_WALL / 2;
          if (wcSplit) {
            // Kabinen längs der Seitenwand ab der Fassade (1,00 m je Kabine, 1,30 m tief, Tür zum Gang), Urinale dahinter, Gang zur Innentür
            const vEnd = f.D - CELL_VOR - INNER_WALL / 2;
            // ASR A4.1 ist die Untergrenze; der Platz längs der Schachtwand wird gefüllt (Nutzer 16.12.2026: „mit weiteren WCs und Urinalen
            // auffüllen“) – Damen nur Kabinen, Herren Kabinen (≥ ASR, ≥ 1/3 der Plätze) und Urinale
            const [nCab, nUr] = fillWc(vEnd - INNER_WALL / 2, !!svc.men, cellCab, cellNeed);
            // Installationswand (Vorwand 15 cm) an der Schachtseite – mit der Vorwand der Nachbarzelle die doppelte Trennwand als Schacht
            const wall = wetHi ? a1 : a0, inn = wetHi ? mul(inU, -1) : inU, face = wetHi ? a1 - VORWAND : a0 + VORWAND;
            put('vorwand', wall, (INNER_WALL / 2 + vEnd) / 2, inn, vEnd - INNER_WALL / 2, VORWAND);
            put('vorwand', wall, (vEnd + INNER_WALL + f.D - INNER_WALL / 2) / 2, inn, f.D - INNER_WALL / 2 - vEnd - INNER_WALL, VORWAND);
            let v = INNER_WALL / 2;
            for (let k = 0; k < nCab; k++) { put('wc-kabine', face, v + CABIN_W / 2, inn, CABIN_W, CELL_CAB_D); put('wc', face, v + CABIN_W / 2, inn, 0.4, 0.6); v += CABIN_W; }
            for (let k = 0; k < nUr; k++) { put('urinal', face, v + 0.35, inn, 0.4, 0.35); v += 0.7; }
            // Handwaschbecken im Vorraum an derselben Installationswand
            const nHw = Math.max(asrBasins(Math.ceil(wcPersons / 2)), Math.floor((CELL_VOR - INNER_WALL) / 0.7));
            for (let k = 0; k < nHw && 0.35 + k * 0.7 <= CELL_VOR - 0.35; k++) put('waschtisch', face, f.D - CELL_VOR + INNER_WALL / 2 + 0.4 + k * 0.7, inn, 0.6, 0.45);
          } else if (svc.kind === 'wc') {
            // Kabinen 1,0 m an der Fassade (Fenster über der Kabinenreihe), Urinale an der Seitenwand, Waschtische am Vorraum zur Tür
            // Zahl nach ASR A4.1 (Belegung des Geschosses), begrenzt durch die Zellbreite bzw. die Seitenwand
            const need = wcCount(wcPersons);
            const fitC = Math.max(1, Math.floor((a1 - a0 - 0.1) / 1.0));
            const nCab = Math.min(fitC, svc.men ? asrMenWc(need) : need);
            for (let k = 0; k < nCab; k++) put('wc', a0 + 0.5 + k * 1.0, vF, inV, 0.4, 0.7);
            if (svc.men) for (let k = 0; k < Math.min(need - asrMenWc(need), Math.floor((f.D - 2.6) / 0.7)); k++) put('urinal', a1, 1.6 + 0.35 + k * 0.7, mul(inU, -1), 0.4, 0.35);
            put('waschtisch', a0, vC - 1.4, inU, 0.6, 0.45);
          } else if (svc.kind === 'kitchen') {
            put('kuechenzeile', a0, Math.min(f.D - 1.4, 3.6) / 2 + 0.1, inU, Math.min(f.D - 1.4, 3.6), 0.6);
            if (a1 - a0 >= 2.6) put('stehtisch', (a0 + a1) / 2 + 0.3, f.D / 2 - 0.4, inV, 1.2, 0.8);
          } else if (svc.kind === 'copy') {
            put('kopierer', (a0 + a1) / 2, vF + 0.2, inV, 1.2, 0.7);
            put('regal', a1, f.D / 2, mul(inU, -1), Math.min(2.4, f.D - 2), 0.4);
          }
        }
        rooms[ri]!.window = onFacade && addWindows(f, u0, u1);
        // Tische an den Seitenwänden, Rückseite an der Wand, Längsrichtung quer zur Fassade (Blick parallel zum Fenster)
        const vMid = 0.25 + DESK_W / 2;
        // Doppelbüro (Nutzer 16.12.2026: „Im Doppelbüro die Tische Rücken an Rücken stellen“): Tischgruppe in der Raummitte, Stirnseite
        // zum Fenster, beidseits 1,0 m Bewegungsfläche (ASR A1.2); zu schmal dafür: wie bisher an beiden Seitenwänden
        const pair = wpN === 2 && u1 - u0 - INNER_WALL >= 2 * DESK_D + 2 * 1.0 - 1e-6;
        if (pair) {
          const uc = (u0 + u1) / 2;
          desk(at(f, uc, vMid), degOf(f.n), ri);
          desk(at(f, uc, vMid), degOf(mul(f.n, -1)), ri);
        } else {
          if (wpN >= 1) desk(at(f, u0 + INNER_WALL / 2, vMid), degOf(mul(f.n, -1)), ri);
          if (wpN === 2) desk(at(f, u1 - INNER_WALL / 2, vMid), degOf(f.n), ri);
        }
        // Tür zum Flur, sonst zur Mittel- bzw. Nachbarzone: Rückwand der Zelle abtasten (0,6 m dahinter), Flur bevorzugt, nahe der
        // Seitenwand ohne Tisch; ohne Zugang (Zelle vor dem Kern) eine Tür zum Nachbarbüro
        const lo = u0 + INNER_WALL / 2 + 0.1 + DOOR_W / 2, hi = u1 - INNER_WALL / 2 - 0.1 - DOOR_W / 2;
        let best: { u: number; score: number } | null = null;
        if (hi >= lo)
          for (let k = 0; k <= 12; k++) {
            const uu = lo + ((hi - lo) * k) / 12;
            const score = behind((o) => at(f, uu + o, f.D + 0.6));
            if (!score) continue;
            const pref = wpN === 1 ? uu / f.L : 0;
            const sc = score + pref * 0.1 - Math.abs(uu - (u0 + u1) / 2) * 0.01;
            if (!best || sc > best.score) best = { u: uu, score: sc };
          }
        const mid = cellInto ?? at(f, (u0 + u1) / 2, f.D / 2);
        if (best) doorAt(best.u, f.D, mid);
        else if (!((u0 < 1e-6 && sideDoor(0, -1, mid)) || (Math.abs(u1 - f.L) < 1e-6 && sideDoor(f.L, 1, mid)))) cellsNoAccess.push({ u0, u1 });
      });
      // Zellen ohne Zugang: Tür in der Seitenwand zur Nachbarzelle mit Zugang (Kette), Lage nahe der Rückwand
      for (let pass = 0; pass < 6 && cellsNoAccess.length; pass++)
        for (const c of [...cellsNoAccess]) {
          const all = cellBounds;
          const i = all.findIndex((x) => Math.abs(x.u0 - c.u0) < 1e-6);
          const reach = (j: number) => j >= 0 && j < all.length && !cellsNoAccess.some((x) => Math.abs(x.u0 - all[j]!.u0) < 1e-6);
          const side = reach(i - 1) ? c.u0 : reach(i + 1) ? c.u1 : null;
          if (side === null) continue;
          const v = Math.max(DOOR_W / 2 + 0.2, f.D - 0.2 - DOOR_W / 2);
          doors.push({ at: rp(at(f, side, v)), dir: f.n, width: DOOR_W, into: rp(at(f, (c.u0 + c.u1) / 2, f.D / 2)), kind: 'innen' });
          cellsNoAccess.splice(cellsNoAccess.indexOf(c), 1);
        }
      continue;
    }

    // Mittelzone (Nutzer 15.12.2026: „Sanitäranlagen früh nach den Kernen denken und sinnvoll platzieren“): vom Kern aus zuerst die
    // WC-Anlage (Schacht am Kern), daneben die Teeküche (gleicher Strang), dann Kopie und Besprechung; der Rest ist Kommunikationszone
    // mit Ruhebereich (Fokusboxen) am kernfernen Ende. Möblierung je Raumart wie die Layout-Funktionen bei Hypar (Dok. 122).
    // Kernende: das Ende der Zone, das dem nächsten Kern am nächsten liegt (auch über ein kleines Zwischenstück hinweg)
    const coreEnd = ((): 0 | 1 => {
      if (!coreQ.length) return 0;
      const d = (u: number) => Math.min(...coreQ.map((cq) => len(sub(centroid(cq), at(f, u, f.D / 2)))));
      return d(f.L) < d(0) - 0.5 ? 1 : 0;
    })();
    // u vom Kern aus gezählt
    const U = (u: number) => (coreEnd ? f.L - u : u);
    const box = (a: number, b: number) => rect(f, Math.min(U(a), U(b)), Math.max(U(a), U(b)), 0, f.D);
    // Türseite je Raum: die Längsseite, hinter der über die ganze Türbreite ein Flur (bevorzugt) oder eine Zone liegt
    const sideScore = (uu: number, v: number, out: number) => behind((o) => at(f, uu + o, v + out));
    const doorSides = (uu: number): number[] => {
      const s0 = sideScore(uu, 0, -0.6), s1 = sideScore(uu, f.D, 0.6);
      return s0 >= s1 ? (s0 ? [0] : s1 ? [f.D] : [0]) : [f.D];
    };
    /** Möbel an der Wand gegenüber der Tür (Rückseite an der Wand), Mitte uc (Raster-u), Länge w, Tiefe d, Abstand off von der Wand */
    const atWall = (type: string, uc: number, doorV: number, w: number, d: number, off = 0) => {
      const far = doorV < f.D / 2;
      const vb = far ? f.D - INNER_WALL / 2 - off : INNER_WALL / 2 + off;
      const rot = far ? degOf(mul(f.ex, -1)) : degOf(f.ex);
      const vc = far ? vb - d / 2 : vb + d / 2;
      furniture.push({ type, back: rp(at(f, uc, vb)), rotation: r4(rot), w, d, at: rp(at(f, uc, vc)) });
    };
    /** Möbel quer an einer Stirnwand (u-Seite) des Raums: Rückseite an der Wand bei uw, Tiefe zeigt nach innen (sign) */
    const atEnd = (type: string, uw: number, sign: 1 | -1, vc: number, w: number, d: number) => {
      const dir = sign > 0 ? mul(f.n, -1) : f.n;
      furniture.push({ type, back: rp(at(f, uw, vc)), rotation: r4(degOf(dir)), w, d, at: rp(at(f, uw + (sign * d) / 2, vc)) });
    };
    // Belegung, die diese WC-Anlage versorgt (Sanitärplan des Geschosses)
    const persons = setPersons;
    const wcRole = wcZones.get(z);
    // kurze Stücke (unter 4 Achsen) bleiben Kommunikationsfläche; Teeküche, Kopie, Besprechung ab 6 Achsen
    const services = svcZones.get(z) ?? [];
    // ASR A4.1 (Toilettenräume, vereinfachte Tabelle je Geschlecht): ≤ 10 → 1, ≤ 25 → 2, ≤ 50 → 3, ≤ 75 → 4, sonst je 25 eine mehr
    const wcN = wcCount(persons);
    const [axD, axH] = wcAxes(persons);
    type Svc = { kind: OfficeRoomKind; ax: number; name?: string; men?: boolean; combo?: { w: number } };
    // Damen und Herren Rücken an Rücken an einer Schachtwand längs der Zonenmitte (Referenz, Nutzer 16.12.2026: „WCs korrekt zeichnen“):
    // je Seite Vorraum mit Waschtischen am kernfernen Ende, Innentür, Kabinenreihe an der Schachtwand, Gang zur Außenseite
    const comboD = 2 * (VORWAND + CELL_CAB_D + 1.1) + INNER_WALL;
    const combo = wcRole === 'both' && persons > 10 && f.D >= comboD - 1e-6
      ? (() => {
          const cabH = asrMenWc(wcN);
          const row = Math.max(wcN * CABIN_W, cabH * CABIN_W + (wcN - cabH) * 0.7) + 0.2;
          const ax = Math.ceil((row + WC_VOR + INNER_WALL) / grid - 1e-6);
          return { w: ax * grid, ax };
        })()
      : null;
    const seq: Svc[] = !wcRole ? [] : combo ? [{ kind: 'wc', ax: combo.ax, name: 'WC', combo: { w: combo.w } }] : persons <= 10
      ? [{ kind: 'wc', ax: 2, name: 'WC' }]
      : [
          // je Kabine 1,0 m + Vorraum mit Waschtisch 1,35 m; Herren mit Urinalen (gleiche Zahl wie Kabinen, eine Kabine weniger)
          ...(wcRole !== 'H' ? [{ kind: 'wc' as const, ax: axD, name: 'WC D' }] : []),
          ...(wcRole !== 'D' ? [{ kind: 'wc' as const, ax: axH, name: 'WC H', men: true }] : []),
        ];
    // Kopierraum nicht neben der offenen Teeküche (Nutzer 16.12.2026): Besprechung dazwischen, sonst ans Ende der Reihe
    const svcOrder = [...services];
    const ki = svcOrder.indexOf('kitchen'), ci = svcOrder.indexOf('copy');
    if (ki >= 0 && ci >= 0) { svcOrder.splice(ci, 1); svcOrder.push('copy'); }
    for (const k of svcOrder) seq.push(k === 'kitchen' ? { kind: k, ax: f.L >= 30 * grid ? 3 : 2 } : k === 'copy' ? { kind: k, ax: 2 } : { kind: k, ax: f.L >= 24 * grid ? 5 : 3 });
    let u = 0;
    // vor dem Kern keine Nebenräume (Nutzer 17.12.2026: „Keine Mittelzonen vor den Kernen“): liegt ein Kern an einer Längsseite der Zone,
    // bleibt das Stück davor bis zur nächsten Achse offen – Kommunikationszone, die Reihe der Nebenräume beginnt dahinter
    {
      let front = -1;
      for (let x = 0.15; x < f.L; x += 0.3)
        if (coreQ.some((cq) => pointInRing(at(f, U(x), -0.4), cq) || pointInRing(at(f, U(x), f.D + 0.4), cq))) front = x;
      const uf = Math.min(f.L, Math.ceil((front + 0.15) / grid - 1e-6) * grid);
      // liegt die ganze Zone vor dem Kern (Punkthaus: Ring um den Kern), bleiben die Nebenräume dort – sonst fehlten WC und Küche
      if (front > 0 && f.L - uf >= 2 * grid - 1e-6) {
        const fi = push(box(0, uf), 'kombi', 0, false);
        rooms[fi]!.name = 'Kommunikation';
        const nd = doors.length;
        const into = at(f, U(uf / 2), f.D / 2);
        let any = false;
        for (const [v, out] of [[0, -0.6], [f.D, 0.6]] as const) {
          // offen zur Seite ohne Kern: Durchgang in der Mitte des Stücks, sonst neben dem Kern
          for (let k = 1; k <= 9; k++) {
            const uu = U((uf * k) / 10);
            if (sideScore(uu, v, out)) { doorAt(uu, v, into); any = true; break; }
          }
        }
        // sonst über die Stirn der Zone (Punkthaus: Stück zwischen Kern und Nachbarzone)
        // ohne Zugang bleibt die Reihe wie bisher (kein abgeschnittenes Stück)
        // auch über die Stirn, wo dahinter eine Zone liegt (Punkthaus: Eckfeld neben dem Kern wird nur hierüber erreicht)
        const endOk = sideDoor(coreEnd ? f.L : 0, coreEnd ? 1 : -1, into);
        if (any || endOk) u = uf;
        else { rooms.splice(fi, 1); doors.length = nd; }
      }
    }
    // Damen und Herren nebeneinander: Herren gespiegelt, beide Vorräume in der Mitte mit Eingängen auf derselben Seite (Nutzer 17.12.2026:
    // „WC-Position beim 13,5-m-Riegel optimieren“)
    let prevWc: { dv: number } | null = null;
    for (const svc of seq) {
      const w = svc.ax * grid;
      if (svc.combo) {
        if (f.L - u - w < 0) break;
        // Rest der Zone unter zwei Achsen (Eckfeld eines Knicks, Nutzer 17.12.2026: „keine Lücke in Verlängerung von Außenwänden“): die
        // Anlage füllt die Zone, sonst bliebe ein Streifen ohne Raum
        const wF = seq.length === 1 && f.L - u - w < 2 * grid ? f.L - u : w;
        // Vorräume zum Flur (Nutzer 17.12.2026: „Toilettenvorräume nicht zugänglich – Anlage um 180° drehen“): liegt hinter dem kernfernen
        // Ende kein Flur, wohl aber hinter dem Kernende, kommen die Vorräume an das Kernende
        const allCorr = inset.filter((o) => o.kind === 'Corridor').map((o) => o.quad);
        const endCorr = (uu: number, out: number) => [0.25, 0.75].every((q) => allCorr.some((r) => pointInRing(at(f, uu + out, f.D * q), r)));
        const flip = !endCorr(U(u + wF), coreEnd ? -0.6 : 0.6) && endCorr(U(u), coreEnd ? 0.6 : -0.6);
        const W = (a: number) => (flip ? wF - a : a);
        const rectU = (a: number, b: number, v0: number, v1: number) => rect(f, Math.min(U(u + W(a)), U(u + W(b))), Math.max(U(u + W(a)), U(u + W(b))), v0, v1);
        const half = f.D / 2;
        const rowEnd = wF - WC_VOR;
        const fx = (type: string, uu: number, vb: number, sgn: 1 | -1, ww: number, dd: number) =>
          furniture.push({ type, back: rp(at(f, U(u + W(uu)), vb)), rotation: r4(degOf(sgn > 0 ? f.ex : mul(f.ex, -1))), w: ww, d: dd, at: rp(at(f, U(u + W(uu)), vb + (sgn * dd) / 2)) });
        for (const men of [false, true]) {
          const v0 = men ? half : 0, v1 = men ? f.D : half;
          const name = men ? 'WC H' : 'WC D';
          const wi = push(rectU(0, rowEnd, v0, v1), 'wc', 0, false);
          rooms[wi]!.name = name;
          const vi = push(rectU(rowEnd, wF, v0, v1), 'vorraum', 0, false);
          rooms[vi]!.name = `Vorraum ${name}`;
          // Schachtseite: Vorwand an der gemeinsamen Wand, Möbel mit dem Rücken daran, Tiefe zur Außenseite
          const sgn: 1 | -1 = men ? 1 : -1;
          const wallV = half + sgn * (INNER_WALL / 2);
          const face = wallV + sgn * VORWAND;
          fx('vorwand', (INNER_WALL / 2 + rowEnd - INNER_WALL / 2) / 2, wallV, sgn, rowEnd - INNER_WALL, VORWAND);
          fx('vorwand', (rowEnd + wF) / 2, wallV, sgn, WC_VOR - INNER_WALL, VORWAND);
          const [nc, nu] = fillWc(rowEnd - INNER_WALL - 0.1, men, men ? asrMenWc(wcN) : wcN, wcN);
          let x = INNER_WALL / 2;
          for (let k = 0; k < nc; k++) { fx('wc-kabine', x + CABIN_W / 2, face, sgn, CABIN_W, CELL_CAB_D); fx('wc', x + CABIN_W / 2, face, sgn, 0.4, 0.6); x += CABIN_W; }
          for (let k = 0; k < nu; k++) { fx('urinal', x + 0.35, face, sgn, 0.4, 0.35); x += 0.7; }
          // Waschtische im Vorraum an der Vorwand (ASR A4.1 als Untergrenze, aufgefüllt)
          const nHw = Math.max(asrBasins(Math.ceil(persons / 2)), Math.floor((WC_VOR - INNER_WALL - 0.1) / 0.7));
          for (let k = 0; k < nHw && 0.45 + k * 0.7 <= WC_VOR - INNER_WALL / 2 - 0.3; k++) fx('waschtisch', rowEnd + INNER_WALL / 2 + 0.45 + k * 0.7, face, sgn, 0.6, 0.45);
          // Innentür im Gang vor den Kabinen
          const outer = men ? f.D - INNER_WALL / 2 : INNER_WALL / 2;
          const front = face + sgn * CELL_CAB_D;
          const vAisle = (outer + front) / 2;
          doors.push({ at: rp(at(f, U(u + W(rowEnd)), vAisle)), dir: f.n, width: DOOR_W, into: rp(centroid(rooms[wi]!.ring)), kind: 'innen' });
          // Eingang in den Vorraum von der eigenen Längsseite (Open Space bzw. Flur), sonst an der Stirn
          const outV = men ? f.D : 0;
          // Flur hat Vorrang: Längsseite nur zum Flur, sonst Stirn zum Flur, erst dann Längsseite zu einer Zone
          const sideS = sideScore(U(u + W(rowEnd + WC_VOR / 2)), outV, men ? 0.6 : -0.6);
          if (sideS === 3 || (sideS && !endCorr(U(u + W(wF)), U(u + W(wF)) > U(u + W(0)) ? 0.6 : -0.6))) doorAt(U(u + W(rowEnd + WC_VOR / 2)), outV, centroid(rooms[vi]!.ring));
          else doors.push({ at: rp(at(f, U(u + W(wF)), (v0 + v1) / 2)), dir: f.n, width: DOOR_W, into: rp(centroid(rooms[vi]!.ring)), kind: 'innen' });
        }
        u += wF;
        continue;
      }
      if (f.L - u - w < 2 * grid) {
        // zu kurz: WC hat Vorrang, die übrigen Räume entfallen
        if (svc.kind !== 'wc') break;
        if (f.L - u - w < 0) break;
      }
      // WC-Anlage nach ASR A4.1 (Nutzer 16.12.2026: „WC-Anlagen korrekt planen mit Vorraum“): Vorraum mit Handwaschbecken am
      // kernfernen Ende (Flurtür), Innentür, Toilettenraum mit Kabinen 1,00 × 1,50 m (Trennwände, Tür nach außen) an der Wand gegenüber
      // der Tür, davor ≥ 1,30 m Gang; Herren danach Urinale. Zu flach oder zu kurz: ein Raum wie bisher
      const wcCab = svc.kind === 'wc' && svc.name !== 'WC' ? (svc.men ? asrMenWc(wcN) : wcN) : 0;
      const wcUr = svc.kind === 'wc' && svc.men ? wcN - wcCab : 0;
      const split = svc.kind === 'wc' && svc.name !== 'WC' && f.D >= CABIN_D + 1.3 + INNER_WALL - 1e-6 && w - WC_VOR - INNER_WALL >= wcCab * CABIN_W + wcUr * 0.7 + 0.2 - 1e-6;
      const mirror: boolean = split && !!svc.men && !!prevWc;
      const ring = mirror ? box(u + WC_VOR, u + w) : box(u, split ? u + w - WC_VOR : u + w);
      const ri = push(ring, svc.kind, 0, false);
      if (svc.name) rooms[ri]!.name = svc.name;
      const ucm = U(u + w / 2);
      const dv: number = mirror ? prevWc!.dv : doorSides(ucm)[0]!;
      // Tür nahe der kernfernen Seite (WC: Vorraum am Flur), sonst mittig
      const ud = svc.kind === 'wc' ? (mirror ? U(u + 0.25 + DOOR_W / 2) : U(u + w - 0.25 - DOOR_W / 2)) : ucm;
      if (split && svc.kind === 'wc' && !svc.men) prevWc = { dv };
      if (split) {
        const vi = push(mirror ? box(u, u + WC_VOR) : box(u + w - WC_VOR, u + w), 'vorraum', 0, false);
        rooms[vi]!.name = `Vorraum ${svc.name}`;
        doorAt(ud, dv, at(f, U(mirror ? u + WC_VOR / 2 : u + w - WC_VOR / 2), f.D / 2));
        // Innentür im Gang vor den Kabinen
        const aisle0 = dv < f.D / 2 ? INNER_WALL / 2 : CABIN_D + INNER_WALL / 2, aisle1 = dv < f.D / 2 ? f.D - CABIN_D - INNER_WALL / 2 : f.D - INNER_WALL / 2;
        const vd = Math.min(Math.max((aisle0 + aisle1) / 2, aisle0 + 0.1 + DOOR_W / 2), aisle1 - 0.1 - DOOR_W / 2);
        doors.push({ at: rp(at(f, U(mirror ? u + WC_VOR : u + w - WC_VOR), vd)), dir: f.n, width: DOOR_W, into: rp(at(f, U(mirror ? u + WC_VOR + (w - WC_VOR) / 2 : u + (w - WC_VOR) / 2), f.D / 2)), kind: 'innen' });
      } else doorAt(ud, dv, at(f, ucm, f.D / 2));
      const lo = Math.min(U(u), U(u + w)), hi = Math.max(U(u), U(u + w));
      const inner = (a: number, b: number) => [lo + INNER_WALL / 2 + a, hi - INNER_WALL / 2 - b] as const;
      if (split) {
        // Kabinen ab dem Kern, Urinale dahinter (Achsabstand 0,70 m)
        const [i0, i1] = inner(0, 0);
        const dir0 = coreEnd ? -1 : 1;
        // gespiegelt: Kabinen vom kernfernen Ende her, Vorraum am Kernende
        const dir = mirror ? -dir0 : dir0;
        let x = (!!coreEnd !== mirror) ? i1 : i0;
        // ASR als Untergrenze, der Rest des Raums aufgefüllt (Nutzer 16.12.2026)
        const [fc, fu] = fillWc(w - WC_VOR - INNER_WALL - 0.1, !!svc.men, wcCab, wcN);
        for (let k = 0; k < fc; k++) { atWall('wc-kabine', x + dir * CABIN_W / 2, dv, CABIN_W, CABIN_D); atWall('wc', x + dir * CABIN_W / 2, dv, 0.4, 0.6, 0.05); x += dir * CABIN_W; }
        for (let k = 0; k < fu; k++) { atWall('urinal', x + dir * 0.35, dv, 0.4, 0.35, 0.05); x += dir * 0.7; }
        // Handwaschbecken (ASR A4.1 Tabelle 2) im Vorraum an der Wand gegenüber der Flurtür, von der Stirnwand aus gereiht
        const nHw = asrBasins(Math.ceil(persons / 2));
        const ue = (!!coreEnd !== mirror) ? i0 : i1;
        for (let k = 0; k < nHw; k++) {
          const uk = ue - dir * (0.45 + k * 0.7);
          if (Math.abs(uk - ue) > WC_VOR - 0.4) break;
          atWall('waschtisch', uk, dv, 0.6, 0.45);
        }
      } else if (svc.kind === 'wc') {
        // Kabinen an der Wand gegenüber der Tür, ab dem Kern; Urinale dahinter; Waschtische beim Vorraum an der Stirnwand
        const cab = svc.men ? asrMenWc(wcN) : wcN;
        const nUr = svc.men ? wcN - cab : 0;
        const [i0, i1] = inner(0, 0);
        const dir = coreEnd ? -1 : 1;
        let x = coreEnd ? i1 : i0;
        for (let k = 0; k < cab && Math.abs(x - (coreEnd ? i0 : i1)) > 1.0; k++) { atWall('wc', x + (dir * 0.5), dv, 0.4, 0.6, 0.05); x += dir * 1.0; }
        for (let k = 0; k < nUr && Math.abs(x - (coreEnd ? i0 : i1)) > 1.3; k++) { atWall('urinal', x + (dir * 0.35), dv, 0.4, 0.35, 0.05); x += dir * 0.7; }
        // Waschtisch an der kernfernen Stirnwand, nahe der Türseite
        const uw = coreEnd ? i0 : i1;
        const vw = dv < f.D / 2 ? Math.min(f.D - 0.4, 0.3 + DOOR_W + 0.35) : Math.max(0.4, f.D - 0.3 - DOOR_W - 0.35);
        // Handwaschbecken nach ASR A4.1 Tabelle 2 (je Geschlecht), an der Stirnwand von der Türseite weg gereiht
        const nHw = asrBasins(Math.ceil(persons / 2));
        const step = dv < f.D / 2 ? 0.7 : -0.7;
        for (let k = 0; k < nHw && f.D >= 2.4; k++) {
          const vk = vw + k * step;
          if (vk < 0.35 || vk > f.D - 0.35) break;
          atEnd('waschtisch', uw, coreEnd ? 1 : -1, vk, 0.6, 0.45);
        }
      } else if (svc.kind === 'kitchen') {
        // Teeküche: Zeile an der Wand gegenüber der Tür, Stehtisch davor, wenn Platz. Grenzt sie an den Kern (Nutzer 16.12.2026: „Küche
        // an die Wand vom Kern über die gesamte Länge“): Zeile über die ganze Kernwand, davor 1,20 m frei und ein langer Stehtisch
        const [i0, i1] = inner(0.1, 0.1);
        const atCore = u < 0.05 && coreQ.some((cq) => [0.25, 0.5, 0.75].every((k) => pointInRing(at(f, U(-0.4), f.D * k), cq)));
        if (atCore) {
          const [c0, c1] = inner(0, 0);
          const uw = coreEnd ? c1 : c0, sg = (coreEnd ? -1 : 1) as 1 | -1;
          atEnd('kuechenzeile', uw, sg, f.D / 2, f.D - INNER_WALL - 0.1, 0.65);
          const tw = Math.min(2.4, f.D - 2.4), ut = uw + sg * (0.65 + 1.2);
          if (c1 - c0 >= 0.65 + 1.2 + 0.8 + 0.6 && tw >= 1.2) atEnd('stehtisch', ut, sg, f.D / 2, tw, 0.8);
        } else atWall('kuechenzeile', (i0 + i1) / 2, dv, Math.min(2.4, i1 - i0), 0.6);
        if (!atCore && f.D >= 3.6 && i1 - i0 >= 1.6) {
          const vb = dv < f.D / 2 ? f.D / 2 - 0.1 : f.D / 2 + 0.1;
          furniture.push({ type: 'stehtisch', back: rp(at(f, (i0 + i1) / 2, vb - 0.35)), rotation: r4(degOf(f.ex)), w: 0.7, d: 0.7, at: rp(at(f, (i0 + i1) / 2, vb)) });
        }
      } else if (svc.kind === 'copy') {
        // Kopierraum: Gerät an der Wand gegenüber der Tür, Regal für Papier und Ablage an der Stirnwand
        const [i0, i1] = inner(0.1, 0.1);
        atWall('kopierer', (i0 + i1) / 2, dv, Math.min(1.4, i1 - i0), 0.7);
        if (f.D >= 3.2) atEnd('regal', coreEnd ? i0 : i1, coreEnd ? 1 : -1, f.D / 2, Math.min(1.6, f.D - 1.6), 0.4);
      } else if (svc.kind === 'meeting') {
        // Besprechung: Tisch mit Stühlen ringsum, Sideboard an der Stirnwand
        const [i0, i1] = inner(0.15, 0.15);
        const tw = Math.min(i1 - i0 - 1.0, 4.0), td = Math.min(f.D - 0.9, 2.4);
        if (tw >= 1.2 && td >= 2.2) furniture.push({ type: 'konferenztisch', back: rp(at(f, (i0 + i1) / 2, f.D / 2 - td / 2)), rotation: r4(degOf(f.ex)), w: tw, d: td, at: rp(at(f, (i0 + i1) / 2, f.D / 2)) });
        if (i1 - i0 - tw >= 1.0 && f.D >= 3.2) atEnd('sideboard', coreEnd ? i0 : i1, coreEnd ? 1 : -1, f.D / 2, Math.min(1.6, f.D - 1.6), 0.45);
      }
      u += w;
    }
    const ring = box(u, f.L);
    const kri = push(ring, 'kombi', 0, false);
    rooms[kri]!.name = 'Kommunikation';
    // Reststreifen unter 1,8 m Breite (neben dem Kern, 1,3 × 6,2 m, Tiefenvergleich 15.12.2026): Durchgang, keine Aufenthaltsfläche
    // (Prüfung 16.12.2026: als Flur stand er mit einer Wand ohne Tür neben dem Ringflur) – Lager mit eigener Tür
    const narrowRest = f.L - u < 1.8 && f.D >= 1.8 && f.L - u >= DOOR_W + 0.1;
    if (narrowRest) {
      rooms[kri]!.kind = 'storage'; rooms[kri]!.name = 'Lager';
      const uu = U(u + (f.L - u) / 2), into = at(f, uu, f.D / 2);
      doorAt(uu, sideScore(uu, 0, -0.6) >= sideScore(uu, f.D, 0.6) ? 0 : f.D, into);
    }
    // Kombizone: zu beiden Längsseiten offen, wo dahinter etwas liegt (Durchgang zwischen den Arbeitszonen)
    if (f.L - u > DOOR_W + 0.4) {
      const uu = U(u + Math.min(1.0 + DOOR_W / 2, (f.L - u) / 2));
      const into = at(f, U((u + f.L) / 2), f.D / 2);
      let any = false;
      for (const [v, out] of [[0, -0.6], [f.D, 0.6]] as const) if (sideScore(uu, v, out)) { doorAt(uu, v, into); any = true; }
      if (!any) doorAt(uu, 0, into);
      // Kommunikationszone: Sitzgruppe und Tresen nahe den Diensträumen; Ruhezone mit Fokusboxen am kernfernen Ende
      const len = f.L - u;
      const dv = sideScore(uu, 0, -0.6) >= sideScore(uu, f.D, 0.6) ? 0 : f.D;
      if (len >= 4.5 && f.D >= 3.0) {
        // Sitzgruppe mittig in der Tiefe (Rückseite v = D/2 − sd/2, Tiefe zu +v wie der Besprechungstisch)
        const sg = Math.min(2.4, len - 2.2), sd = Math.min(2.6, f.D - 0.6);
        const uc = U(u + 1.4 + sg / 2);
        pushGroup(furniture, 'lounge', at(f, uc, f.D / 2 - sd / 2), { x: -f.ex.y, y: f.ex.x }, sg, sd) || furniture.push({ type: 'sitzgruppe', back: rp(at(f, uc, f.D / 2 - sd / 2)), rotation: r4(degOf(f.ex)), w: sg, d: sd, at: rp(at(f, uc, f.D / 2)) });
        // dahinter bis zur Ruhezone (Nutzer 16.12.2026: „Mehr Möbel“): Stehtische als Treffpunkt und ein Sideboard an der Stirnwand
        const restU0 = u + 1.4 + sg + 0.9, restU1 = f.L - INNER_WALL / 2 - (len >= 9 ? 4.2 : 0.6);
        if (restU1 - restU0 >= 1.0 && f.D >= 4.0)
          for (let x = restU0 + 0.45; x + 0.45 <= restU1 + 1e-6; x += 1.9)
            for (const vv of f.D >= 5 ? [f.D / 2 - 1.1, f.D / 2 + 1.1] : [f.D / 2])
              furniture.push({ type: 'stehtisch', back: rp(at(f, U(x), vv - 0.45)), rotation: r4(degOf(f.ex)), w: 0.9, d: 0.9, at: rp(at(f, U(x), vv)) });
        // Treffpunkte im Wechsel statt lauter gleicher Stehtische: runder Tisch, Stehtisch, kleine Tischgruppe (alle ≤ 1,9 m)
        {
          const ts = furniture.filter((m) => m.type === 'stehtisch' && m.w === 0.9 && pointInRing(m.at, box(u, f.L)));
          for (const [k, m] of ts.entries()) if (k % 2 === 1) { furniture.splice(furniture.indexOf(m), 1); pushGroup(furniture, 'treff', sub(m.at, mul({ x: -f.ex.y, y: f.ex.x }, 0.7)), { x: -f.ex.y, y: f.ex.x }, 1.4, 1.4); }
        }
        if (len < 9 && len >= 6.5 && f.D >= 3.6) atEnd('sideboard', U(f.L - INNER_WALL / 2), (U(f.L) > U(u) ? -1 : 1) as 1 | -1, f.D / 2, Math.min(2.4, f.D - 2.4), 0.45);
      }
      // kurzes Stück (Mittelzone zwischen zwei Kernen, 2,7 × 6,2 m, Formvergleich 15.12.2026: blieb leer): Stehtisch und Sideboard an der
      // kernfernen Stirnwand, der Durchgang quer zur Zone bleibt ≥ 1,2 m frei
      else if (len >= 2.4 && f.D >= 3.6) {
        const uw = U(f.L - INNER_WALL / 2), sg = U(f.L) > U(u) ? -1 : 1;
        atEnd('sideboard', uw, sg as 1 | -1, f.D / 2 - 0.9, Math.min(1.4, f.D / 2 - 0.6), 0.45);
        furniture.push({ type: 'stehtisch', back: rp(at(f, U(f.L - INNER_WALL / 2 - 0.15 - 0.35), f.D / 2 + 0.9 - 0.35)), rotation: r4(degOf(f.ex)), w: 0.7, d: 0.7, at: rp(at(f, U(f.L - INNER_WALL / 2 - 0.15 - 0.35), f.D / 2 + 0.9)) });
      }
      // schmales Stück (Tiefe unter 3 m, quer zwischen Kernen, 6,2 × 2,7 m): Sideboard an der Wand gegenüber dem Durchgang und ein
      // Stehtisch in der Mitte, beide hinter dem Durchgang (≥ 1,0 m seitlich frei)
      else if (f.D >= 2.2 && len >= 4.5) {
        atWall('sideboard', U(f.L - INNER_WALL / 2 - 0.15 - 0.8), dv, 1.6, 0.45);
        const su = U(f.L - INNER_WALL / 2 - 0.15 - 2.4);
        furniture.push({ type: 'stehtisch', back: rp(at(f, su, f.D / 2 - 0.35)), rotation: r4(degOf(f.ex)), w: 0.7, d: 0.7, at: rp(at(f, su, f.D / 2)) });
      }
      // Ruhezone: Fokusboxen am kernfernen Ende, an der Wand gegenüber dem Durchgang
      if (len >= 9 && f.D >= 2.4) {
        const nb = Math.min(3, Math.floor((len - 6) / 1.3));
        for (let k = 0; k < nb; k++) atWall('fokusbox', U(f.L - INNER_WALL / 2 - 0.65 - k * 1.3), dv, 1.2, 1.2);
      }
    }
  }

  // Treppenraumtüren: je Kern eine Tür zu jeder angrenzenden Mieteinheit (Flur vor Open Space / Kombizone vor Büro); die Öffnung muss
  // über ihre ganze Breite an einen Raum stoßen (kein Spalt zwischen Kern und Zone)
  const CORE_DOOR = 1.01;
  // Kernmuster (officeCore.ts): Türen nur am Vorraum (nie in Treppe, Aufzug oder WC). Randkern mit dem Vorraum zur Seite des Flurs
  // bzw. der größten Fläche; ein fast quadratischer Durchgangskern so gedreht, dass sein Vorraum die meisten Mieteinheiten erreicht.
  // Eine Einheit, die nur an Treppe/Aufzug grenzt, bekommt ihre Tür wie bisher irgendwo an der Kernkante (Erreichbarkeit vor Bild).
  type Cand = { at: V; dir: V; into: V; score: number };
  const inSpan = (p: V, spans: readonly [V, V][]) =>
    spans.some(([a, b]) => {
      const d = sub(b, a), L = len(d), t = dot(sub(p, a), d) / (L || 1);
      return Math.abs(cross(unit(d), sub(p, a))) < 0.05 && t >= CORE_DOOR / 2 - 0.05 && t <= L - CORE_DOOR / 2 + 0.05;
    });
  // Splitter (Stirnreste unter 0,7 m Breite bzw. ohne Fläche, Prüfung 16.12.2026): entfallen, sonst doppelte Wandlinien und Leerräume
  for (let i = rooms.length - 1; i >= 0; i--) {
    const r = rooms[i]!;
    const longest = Math.max(...r.ring.map((q, j) => len(sub(r.ring[(j + 1) % r.ring.length]!, q))));
    const narrow = longest > 0 ? r.area / longest : 0;
    if (r.area < 0.3 || (r.kind !== 'corridor' && r.workplaces === 0 && narrow < 0.7 && r.area < 3)) rooms.splice(i, 1);
  }
  const knotQ = zonesIn.filter((z) => (z as { knot?: boolean }).knot).map((z) => z.quad);
  const coreDoors = (c: readonly V[], spans: readonly [V, V][] | null): Map<number, Cand> => {
    const best = new Map<number, Cand>();
    for (let k = 0; k < c.length; k++) {
      const a = c[k]!, b = c[(k + 1) % c.length]!;
      const d = unit(sub(b, a));
      const L = len(sub(b, a));
      if (L < CORE_DOOR + 0.3) continue;
      const nrm = { x: d.y, y: -d.x };
      // Raster längs der Kante, dazu die Mitten der Vorraum-Spannen auf dieser Kante
      const ts = Array.from({ length: 9 }, (_, s2) => CORE_DOOR / 2 + 0.15 + ((L - CORE_DOOR - 0.3) * s2) / 8);
      for (const [p, q] of spans ?? []) {
        const mm = mul(add(p, q), 0.5), tt = dot(sub(mm, a), d);
        if (Math.abs(cross(d, sub(mm, a))) < 0.05 && tt > CORE_DOOR / 2 && tt < L - CORE_DOOR / 2) ts.push(tt);
      }
      for (const t of ts) {
        const m = add(a, mul(d, t));
        if (spans && !inSpan(m, spans)) continue;
        const pts = [-CORE_DOOR / 2 - 0.05, 0, CORE_DOOR / 2 + 0.05].map((o) => add(add(a, mul(d, t + o)), mul(nrm, 0.15)));
        const ri = rooms.findIndex((x) => pts.every((p) => pointInRing(p, x.ring)));
        if (ri < 0) continue;
        const r = rooms[ri]!;
        // nie aus dem Treppenraum in WC, Teeküche, Kopierraum, Lager oder Technik (Nutzer 15.12.2026: Kerntüren nur zu Flur bzw. Arbeitsfläche)
        if (r.kind === 'wc' || r.kind === 'kitchen' || r.kind === 'copy' || r.kind === 'storage' || r.kind === 'bath' || r.kind === 'service') continue;
        // nie in den Knickraum am Eckkern (wird Nebenraum, Dok. 125 §18.9): die Einheit erreicht den Kern über den Flur
        if (knotQ.some((q) => pointInRing(centroid(r.ring), q))) continue;
        // Einzel-/Doppelbüro nur, wenn die Einheit keinen eigenen Flur hat (Kleinsteinheit); sonst erreicht sie den Kern über ihren Flur
        if ((r.kind === 'single' || r.kind === 'double' || r.kind === 'meeting') && rooms.some((x) => x.kind === 'corridor' && x.unit === r.unit)) continue;
        // schmale Reststreifen (Skelettbau: Zone zwischen Kern und Plattenkante unter 2 m) taugen nicht als Vorraum; größere Räume vorziehen
        const longest = Math.max(...r.ring.map((q, j) => len(sub(r.ring[(j + 1) % r.ring.length]!, q))));
        const narrow = longest > 0 && r.area / longest < 2 ? -4 : 0;
        const score = (r.kind === 'corridor' ? 10 : r.kind === 'open' || r.kind === 'kombi' ? 5 : r.workplaces ? 0 : 2) + narrow + Math.min(r.area, 40) * 0.02 - Math.abs(t - L / 2) * 0.01;
        const cur = best.get(r.unit);
        if (!cur || score > cur.score) best.set(r.unit, { at: rp(m), dir: d, into: rp(add(m, mul(nrm, 0.6))), score });
      }
    }
    return best;
  };
  const coreFits: OfficeCoreFit[] = [];
  for (const [ci, cq] of coreQ.entries()) {
    let fit: OfficeCoreFit | null = null;
    let best = new Map<number, Cand>();
    // schräge Oberkante (Trapez-Bürohaus, officeTrapez.ts): Kernräume im größten Rechteck über der rechtwinkligen Seite, der Keil
    // darüber wird Schacht
    const ins = cq.length === 4 ? coreRectIn(cq) : null;
    const c = ins ? ins.rect : cq;
    if (c.length === 4) {
      const ab = len(sub(c[1]!, c[0]!)), bc = len(sub(c[2]!, c[1]!));
      const cands: OfficeCoreFit[] = [];
      const san = !!coreSan[ci];
      if (hochhaus && !san) {
        // Hochhaus (Nutzer 15.12.2026, MHHR): Sicherheitstreppenraum, Vorraum ≥ 6 m² mit Feuerwehraufzug und Aufzug, WC-Anlage mit
        // eigenem Vorraum – Flurseite: beide Langseiten probieren
        const sides = ab >= bc ? [[c[0]!, c[1]!], [c[2]!, c[3]!]] : [[c[1]!, c[2]!], [c[3]!, c[0]!]];
        for (const [p, q] of sides)
          for (const tt of [0.2, 0.8]) {
            const f = hochhausCoreFit(c, add(p!, mul(sub(q!, p!), tt)), { sanitary: true, lifts: coreLifts[ci] || undefined });
            if (f) cands.push(f);
          }
      }
      // Zentralkern K8: Treppenräume diagonal – nur Lagen mit dem Treppenraum am Zielende
      const stairEnd = cands.length ? pairedStairEnd(c, coreQ) : null;
      if (stairEnd) {
        const atEnd = (f: OfficeCoreFit) => { const tr = f.items.find((it) => it.kind === 'treppe'); if (!tr) return false; const m = { x: tr.ring.reduce((t, p) => t + p.x, 0) / tr.ring.length, y: tr.ring.reduce((t, p) => t + p.y, 0) / tr.ring.length }; return len(sub(m, stairEnd)) < len(sub(m, add(mul(centroid(c), 2), mul(stairEnd, -1)))); };
        const keep = cands.filter(atEnd);
        if (keep.length) cands.splice(0, cands.length, ...keep);
      }
      if (cands.length) { /* Hochhauskern */ }
      else if (san || Math.max(ab, bc) < 7) {
        // Blockrand-Ecke (Eck- bzw. Sanitärkern): alle vier Lagen des Vorraums probieren, die mit den meisten erreichten Einheiten gilt
        for (const turn of [false, true])
          for (const front of [0, 1] as const) {
            const f = officeCoreFit(turn ? [c[1]!, c[2]!, c[3]!, c[0]!] : c, front, turn, { sanitary: san });
            if (f) cands.push(f);
          }
      } else if (Math.min(ab, bc) < CORE_THROUGH_MIN) {
        // lange Seiten: (c0,c1)/(c2,c3) wenn ab ≥ bc, sonst (c1,c2)/(c3,c0)
        const sides = ab >= bc ? [[c[0]!, c[1]!], [c[2]!, c[3]!]] : [[c[1]!, c[2]!], [c[3]!, c[0]!]];
        const cen = centroid(c);
        const rate = ([p, q]: V[]) => {
          const m = mul(add(p!, q!), 0.5);
          const out = add(m, mul(unit(sub(m, cen)), 0.4));
          const r = rooms.find((x) => pointInRing(out, x.ring));
          return !r ? -1 : r.kind === 'corridor' ? 1000 : r.area;
        };
        const f = officeCoreFit(c, rate(sides[1]!) > rate(sides[0]!) ? 1 : 0);
        if (f) cands.push(f);
      } else {
        for (const turn of [false, true]) {
          // gedreht nur bei fast quadratischen Kernen (beide Seiten tragen ein Kernfeld)
          if (turn && Math.min(ab, bc) < 7.5) continue;
          const f = officeCoreFit(turn ? [c[1]!, c[2]!, c[3]!, c[0]!] : c, 0, turn);
          if (f) cands.push(f);
        }
      }
      for (const f of cands) {
        const m = coreDoors(c, f.doorSpans);
        if (!fit || m.size > best.size) { fit = f; best = m; }
      }
      // Eckkern mit Anbau: Zwischenpodest zum Anbau (Variante B, Nutzer 17.12.2026), wenn die Türen ebenso viele Einheiten erreichen
      const ann = !cands.some((f) => f.pattern === 'hochhaus') ? annexIn.find((a) => a.some((p) => c.some((q) => len(sub(p, q)) < 0.05))) : undefined;
      if (ann) {
        const fb = podestFitToward(c, ann, (f) => coreDoors(c, f.doorSpans).size >= best.size, { sanitary: san });
        if (fb) { fit = fb; best = coreDoors(c, fb.doorSpans); }
      }
    }
    if (fit && ins) fit = { ...fit, items: [...fit.items, { kind: 'schacht', ring: ins.wedge, label: 'S' }] };
    if (fit) coreFits.push(fit);
    // Hochhauskern: jeder Vorraum (Feuerwehraufzug/Treppenraum, WC) braucht seine Flurtür, auch wenn dieselbe Einheit schon eine hat
    if (fit?.pattern === 'hochhaus')
      for (const [p, q] of fit.doorSpans) {
        const m = mul(add(p, q), 0.5);
        if ([...best.values()].some((x) => len(sub(x.at, m)) < len(sub(q, p)) / 2 + 0.2)) continue;
        const d = unit(sub(q, p));
        const cen = centroid(c);
        let nrm = { x: d.y, y: -d.x };
        if ((m.x - cen.x) * nrm.x + (m.y - cen.y) * nrm.y < 0) nrm = mul(nrm, -1);
        const into = add(m, mul(nrm, 0.6));
        const r = rooms.find((x) => pointInRing(into, x.ring));
        if (!r || r.kind === 'wc' || r.kind === 'bath' || r.kind === 'kitchen' || r.kind === 'storage' || r.kind === 'service') continue;
        best.set(-1000 - fit.doorSpans.indexOf([p, q] as never) - best.size, { at: rp(m), dir: d, into: rp(into), score: 0 });
      }
    // Einheiten ohne Tür am Vorraum: wie bisher an der Kernkante – nicht beim Hochhauskern (Sicherheitstreppenraum nur über den
    // Vorraum; die Kante träfe Schacht oder WC, Zentralkern K8: die Einheiten erreichen ihn über den Ringflur)
    // nie in Schacht, Aufzug oder Wand des Musters (Eckkern neben der Ecke: der Flurplatz am Knick gehört zu einer anderen Einheit und
    // liegt an der Schachtseite – die Einheit erreicht den Kern über den Flur)
    const solidAt = (x: Cand) => { const inw = add(x.at, mul(sub(x.at, x.into), 0.3 / (len(sub(x.at, x.into)) || 1))); return !!fit?.items.some((it) => (it.kind === 'schacht' || it.kind === 'aufzug' || it.kind === 'wand' || it.kind === 'wc') && it.ring.length >= 3 && pointInRing(inw, it.ring)); };
    if (fit?.pattern !== 'hochhaus') { const had = best.size; for (const [u, x] of coreDoors(c, null)) if (!best.has(u) && (had === 0 || !solidAt(x))) best.set(u, x); }
    for (const x of best.values()) doors.push({ at: x.at, dir: x.dir, width: CORE_DOOR, into: x.into, kind: 'treppenhaus' });
  }

  // Zwickel im Eckfeld (Nutzer 17.12.2026: keine dreieckigen Räume, keine spitzen Winkel): ein kleiner Raum im Eckfeld der Außenecke
  // gehört zum Nachbarraum, mit dem er eine Wand teilt (Eckzimmer als Fünfeck)
  // spitze Außenecke: ein Gemeinschaftsraum (Nutzer 17.12.2026) – alle Räume im Eckfeld zu einem, Tür am Flur bleibt
  for (const z of inset) {
    const zs = zonesIn[(z as { src?: number }).src ?? -1] ?? z;
    if (!(zs as { common?: boolean }).common && !(z as { common?: boolean }).common) continue;
    const zq = zs.quad;
    const inZ = rooms.filter((r) => r.kind !== 'corridor' && pointInRing(centroid(r.ring), zq));
    if (!inZ.length) continue;
    // Raumprogramm: der Planer belegt das Eckfeld selbst (Programmraum oder Reserve), kein Gemeinschaftsraum darüber
    if (cells || inZ.some((r) => r.kind === 'program')) continue;
    const PQ = (q: readonly V[]): [number, number][][] => [q.map((p) => [Math.round(p.x * 1e3) / 1e3, Math.round(p.y * 1e3) / 1e3] as [number, number])];
    let ring = inZ[0]!.ring;
    try {
      for (const r of inZ.slice(1)) {
        const u = polygonClipping.union(PQ(ring), PQ(r.ring.map((p) => add(p, mul(sub(p, centroid(r.ring)), 0.02 / Math.max(len(sub(p, centroid(r.ring))), 1e-6))))));
        if (u.length === 1 && u[0]!.length === 1) ring = u[0]![0]!.slice(0, -1).map(([x, y]) => rp({ x, y }));
      }
    } catch { /* einzeln lassen */ }
    const host = inZ.reduce((a, r) => (r.area > a.area ? r : a));
    for (const r of inZ) if (r !== host) rooms.splice(rooms.indexOf(r), 1);
    host.ring = dropCollinearRing(ring);
    host.area = Math.round(inZ.reduce((a, r) => a + r.area, 0) * 1e4) / 1e4;
    host.kind = 'kombi';
    host.name = 'Gemeinschaftsraum';
    host.workplaces = 0;
    for (let k = furniture.length - 1; k >= 0; k--) if (pointInRing(furniture[k]!.at, host.ring)) furniture.splice(k, 1);
    // Türen zwischen den vereinigten Räumen entfallen (beide Seiten im Raum)
    for (let k = doors.length - 1; k >= 0; k--) if (pointInRing(doors[k]!.into, host.ring) && pointInRing(add(doors[k]!.at, sub(doors[k]!.at, doors[k]!.into)), host.ring)) doors.splice(k, 1);
  }
  // Nebenraum am Knick (Kern neben der Ecke, Nutzer 17.12.2026): alle Räume in den Zonen des Fünfecks zu einem Nebenraum (dunkel)
  {
    const knotZ = zonesIn.filter((z) => (z as { knot?: boolean }).knot);
    const groups = new Map<number, V[][]>();
    for (const z of knotZ) groups.set(z.unit, [...(groups.get(z.unit) ?? []), z.quad]);
    for (const qs of groups.values()) {
      const inZ = rooms.filter((r) => r.kind !== 'corridor' && qs.some((q) => pointInRing(centroid(r.ring), q)));
      if (!inZ.length) continue;
      // Raumprogramm: ein dorthin geplanter dunkler Programmraum (Server, Lager) bleibt
      if (inZ.some((r) => r.kind === 'program')) continue;
      // Raum = Vereinigung der Zonen selbst (die Räume der Teilung überlappten sich an der Fächerkante)
      const ring = unionRing(qs);
      if (!ring) continue;
      const host = inZ.reduce((a, r) => (r.area > a.area ? r : a));
      for (const r of inZ) if (r !== host) rooms.splice(rooms.indexOf(r), 1);
      host.ring = dropCollinearRing(ring.map(rp));
      host.area = Math.round(Math.abs(ring.reduce((acc, p, r) => acc + p.x * ring[(r + 1) % ring.length]!.y - ring[(r + 1) % ring.length]!.x * p.y, 0)) / 2 * 1e4) / 1e4;
      host.kind = 'storage';
      host.name = 'Nebenraum';
      host.workplaces = 0;
      for (let k = furniture.length - 1; k >= 0; k--) if (pointInRing(furniture[k]!.at, host.ring)) furniture.splice(k, 1);
      // Türen im Inneren (zwischen den Teilräumen) entfallen; Türen auf dem Rand (zum Flur) bleiben
      const edgeDist = (p: V) => Math.min(...host.ring.map((a, k) => { const b2 = host.ring[(k + 1) % host.ring.length]!, d = sub(b2, a), L2 = dot(d, d) || 1; const u = Math.max(0, Math.min(1, dot(sub(p, a), d) / L2)); return len(sub(add(a, mul(d, u)), p)); }));
      for (let k = doors.length - 1; k >= 0; k--) if (pointInRing(doors[k]!.at, host.ring) && edgeDist(doors[k]!.at) > 0.2) doors.splice(k, 1);
      if (!doors.some((d) => edgeDist(d.at) < 0.2 && rooms.some((r) => r.kind === 'corridor' && (pointInRing(d.into, r.ring) || pointInRing(add(d.at, sub(d.at, d.into)), r.ring))))) {
        // Tür zum Flur: Mitte der längsten Kante, hinter der ein Flur liegt
        let best: { at: V; dir: V; out: V; L: number } | null = null;
        host.ring.forEach((a, k) => {
          const b2 = host.ring[(k + 1) % host.ring.length]!, d = sub(b2, a), L = len(d);
          if (L < 1.2) return;
          const m = mul(add(a, b2), 0.5), nrm = { x: d.y / L, y: -d.x / L }, out = add(m, mul(nrm, 0.4));
          if (!rooms.some((r) => r.kind === 'corridor' && pointInRing(out, r.ring))) return;
          if (!best || L > best.L) best = { at: m, dir: mul(d, 1 / L), out, L };
        });
        const bb = best as { at: V; dir: V; out: V; L: number } | null;
        if (bb) doors.push({ at: rp(bb.at), dir: bb.dir, width: 1.0, into: rp(add(bb.at, mul(sub(bb.at, bb.out), 1))), kind: 'innen' });
      }
    }
  }
  for (const z of inset) {
    if (!z.corner || (z.kind !== 'Work' && z.kind !== 'Middle')) continue;
    if ((z as { knot?: boolean }).knot || (zonesIn[(z as { src?: number }).src ?? -1] as { knot?: boolean } | undefined)?.knot) continue;
    if ((z as { common?: boolean }).common || (zonesIn[(z as { src?: number }).src ?? -1] as { common?: boolean } | undefined)?.common) continue;
    const zq = zonesIn[(z as { src?: number }).src ?? -1]?.quad ?? z.quad;
    for (let pass = 0, again = true; again && pass < 4; pass++) { again = false;
    for (let i = rooms.length - 1; i >= 0; i--) {
      const r = rooms[i]!;
      if (r.kind === 'corridor' || r.area > 25 || !pointInRing(centroid(r.ring), zq)) continue;
      // nur spitzwinklige Räume (Eckfeld mit Spitze am Flurknick, Zwickel an der Außenecke)
      const rr = dropCollinearRing(r.ring);
      const minAng = Math.min(...rr.map((p, k) => { const a0 = rr[(k + rr.length - 1) % rr.length]!, c0 = rr[(k + 1) % rr.length]!; const u = sub(a0, p), v = sub(c0, p); const lu = len(u), lv = len(v); return lu < 0.05 || lv < 0.05 ? 180 : (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)))) * 180) / Math.PI; }));
      if (minAng >= 80) continue;
      const PQ = (q: readonly V[]): [number, number][][] => [q.map((p) => [Math.round(p.x * 1e3) / 1e3, Math.round(p.y * 1e3) / 1e3] as [number, number])];
      // Nachbar mit gemeinsamer Wand; unter mehreren der, dessen Vereinigung den größten kleinsten Winkel hat (zuerst außerhalb des Eckfelds)
      const angMin = (q: readonly V[]) => { const rr = dropCollinearRing([...q]); return Math.min(...rr.map((p, k) => { const a0 = rr[(k + rr.length - 1) % rr.length]!, c0 = rr[(k + 1) % rr.length]!; const u = sub(a0, p), v = sub(c0, p); const lu = len(u), lv = len(v); return lu < 0.05 || lv < 0.05 ? 180 : (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv)))) * 180) / Math.PI; })); };
      const onB = (p: V, ring: readonly V[]) => ring.some((a0, k) => segDistance(p, a0, ring[(k + 1) % ring.length]!) < 0.05);
      let host: OfficeRoom | null = null, merged: V[] | null = null, bestScore = -Infinity;
      for (const h of rooms) {
        if (h === r || h.kind === 'corridor' || h.kind === 'wc' || h.kind === 'vorraum' || h.kind === 'bath') continue;
        if (r.ring.filter((p) => onB(p, h.ring)).length < 2 && h.ring.filter((p) => onB(p, r.ring)).length < 2) continue;
        try {
          const u = polygonClipping.union(PQ(h.ring), PQ(r.ring.map((p) => add(p, mul(sub(p, centroid(r.ring)), 0.02 / Math.max(len(sub(p, centroid(r.ring))), 1e-6))))));
          if (u.length !== 1 || u[0]!.length !== 1) continue;
          const m0 = u[0]![0]!.slice(0, -1).map(([x, y]) => rp({ x, y }));
          const score = angMin(m0) + (pointInRing(centroid(h.ring), zq) ? -100 : 0);
          if (score > bestScore) { bestScore = score; host = h; merged = m0; }
        } catch { /* nächster */ }
      }
      if (!host || !merged) continue;
      host.ring = dropCollinearRing(merged);
      host.area = Math.round((host.area + r.area) * 1e4) / 1e4;
      for (let k = doors.length - 1; k >= 0; k--) if (doors[k]!.kind !== 'treppenhaus' && pointInRing(doors[k]!.into, r.ring) && !pointInRing(doors[k]!.at, host.ring)) doors.splice(k, 1);
      for (let k = furniture.length - 1; k >= 0; k--) if (pointInRing(furniture[k]!.at, r.ring)) furniture.splice(k, 1);
      for (let k = findings.length - 1; k >= 0; k--) { const f = findings[k]! as { room?: number }; if (f.room === i) findings.splice(k, 1); else if (f.room !== undefined && f.room > i) f.room--; }
      rooms.splice(i, 1);
      again = true;
      break;
    }
    }
  }
  // gekappte Spitze (cornerCut.ts): die Stücke einer beschnittenen Zone sind ein Raum
  for (const g of new Set(zonesIn0.flatMap((z) => (z.cutGroup ? [z.cutGroup] : [])))) {
    const pieces = zonesIn0.filter((z) => z.cutGroup === g).map((z) => z.quad);
    const idx = rooms.map((r, i) => ({ r, i })).filter(({ r }) => r.kind !== 'corridor' && pieces.some((q) => pointInRing(mul(r.ring.reduce((s0, p0) => add(s0, p0), { x: 0, y: 0 }), 1 / r.ring.length), q))).map(({ i }) => i);
    if (idx.length < 2) continue;
    const R = (q: readonly V[]) => [[...q.map((v) => [+v.x.toFixed(4), +v.y.toFixed(4)] as [number, number]), [+q[0]!.x.toFixed(4), +q[0]!.y.toFixed(4)] as [number, number]]];
    let u: ReturnType<typeof polygonClipping.union> = [];
    try { u = polygonClipping.union(R(rooms[idx[0]!]!.ring) as never, ...(idx.slice(1).map((i) => R(rooms[i]!.ring)) as never[])); } catch { u = []; }
    if (u.length !== 1) continue;
    // die Zone ist konvex (Viereck an einer Geraden beschnitten): Hülle der Stücke, ohne Kerben aus Türnischen
    const hullPts = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })).sort((p1, p2) => p1.x - p2.x || p1.y - p2.y);
    const crossO = (o: V, a1: V, b1: V) => (a1.x - o.x) * (b1.y - o.y) - (a1.y - o.y) * (b1.x - o.x);
    const lo: V[] = [], hi: V[] = [];
    for (const pt of hullPts) { while (lo.length >= 2 && crossO(lo[lo.length - 2]!, lo[lo.length - 1]!, pt) <= 1e-9) lo.pop(); lo.push(pt); }
    for (const pt of [...hullPts].reverse()) { while (hi.length >= 2 && crossO(hi[hi.length - 2]!, hi[hi.length - 1]!, pt) <= 1e-9) hi.pop(); hi.push(pt); }
    const ring0 = [...lo.slice(0, -1), ...hi.slice(0, -1)];
    const ring = ring0.filter((v, k) => { const a = ring0[(k - 1 + ring0.length) % ring0.length]!, c = ring0[(k + 1) % ring0.length]!; return Math.abs((v.x - a.x) * (c.y - v.y) - (v.y - a.y) * (c.x - v.x)) > 1e-4; });
    const keep = rooms[idx[0]!]!;
    keep.ring = ccw(ring);
    keep.area = Math.round(Math.abs(area(ring)) * 100) / 100;
    keep.workplaces = idx.reduce((t, i) => t + rooms[i]!.workplaces, 0);
    keep.window = idx.some((i) => rooms[i]!.window);
    // Türen zwischen den Stücken (innen im vereinigten Raum) entfallen
    const onB = (pt: V) => ring.some((a, k) => { const b2 = ring[(k + 1) % ring.length]!, d = sub(b2, a), L = len(d); if (L < 1e-6) return false; const t = dot(sub(pt, a), d) / (L * L); if (t < -0.01 || t > 1.01) return false; return Math.abs((pt.x - a.x) * d.y - (pt.y - a.y) * d.x) / L < 0.2; });
    for (let k = doors.length - 1; k >= 0; k--) if (pointInRing(doors[k]!.at, ring) && !onB(doors[k]!.at)) doors.splice(k, 1);
    for (const i of idx.slice(1).sort((a, b) => b - a)) {
      for (let k = findings.length - 1; k >= 0; k--) { const f = findings[k]! as { room?: number }; if (f.room === i) findings.splice(k, 1); else if (f.room !== undefined && f.room > i) f.room--; }
      rooms.splice(i, 1);
    }
  }
  if (foyer) officeFoyer(rooms, doors, furniture, coreQ);
  // reiner Open Space: der Weg ist Teil der offenen Fläche, kein notwendiger Flur – keine Rauchabschnitte im Flur
  const pureOpen = rooms.some((r) => r.kind === 'open') && !rooms.some((r) => r.kind === 'single' || r.kind === 'double');
  if (!pureOpen) smokeSections(rooms, doors);
  // der Weg im reinen Open Space ist Teil der offenen Fläche: gleiche Farbe (Fläche zählt weiter als Verkehrsfläche)
  if (pureOpen) for (const r of rooms) if (r.kind === 'corridor' || r.kind === 'kombi') r.openFlow = true;
  // fensterlose Mitte im Open Space (Innenecke am Knick, 60–90 m²) und breite Flurplätze: keine Arbeitsplätze ohne Tageslicht,
  // dafür Besprechungstisch und Sitzgruppe am Rand als Kommunikationszone; der Weg zwischen den Schenkeln bleibt frei
  if (pureOpen)
    for (const r of rooms) {
      if (r.area < 25 || !(r.kind === 'corridor' || ((r.kind === 'kombi' || r.kind === 'open') && !r.window))) continue;
      const lg = Math.max(...r.ring.map((p, k) => len(sub(r.ring[(k + 1) % r.ring.length]!, p))));
      if (r.area / lg < 3) continue;
      const has = (t: string) => furniture.some((f) => f.type === t && pointInRing(f.at, r.ring));
      if (!has('konferenztisch')) placeAlongWalls(r.ring, furniture, doors, windows, 'konferenztisch', 2.4, 2.3, 1.2) || placeAlongWalls(r.ring, furniture, doors, windows, 'konferenztisch', 1.8, 2.3, 1.2);
      if (r.area >= 40 && !has('sitzgruppe')) placeAlongWalls(r.ring, furniture, doors, windows, 'sitzgruppe', 2.4, 2.4, 1.2);
    }
  // auch die Mitte (Nutzer 17.12.2026 „im spitzen Grundriss die Mitte möblieren“): über die ganze offene Fläche (Vereinigung der offenen
  // Räume, Kerne und Nebenräume als Löcher), nur bei spitzen Umrissen – am geraden Riegel bleiben die Wege der Mittelzone frei
  if (pureOpen) {
    const flowKinds = new Set(['open', 'kombi', 'corridor', 'lobby']);
    const polys = rooms.filter((r) => flowKinds.has(r.kind)).map((r) => [[...r.ring.map((p) => [p.x, p.y] as [number, number]), [r.ring[0]!.x, r.ring[0]!.y] as [number, number]]]);
    let U: [number, number][][][] = [];
    try { U = polys.length ? (polygonClipping.union(polys[0] as never, ...(polys.slice(1) as never[])) as never) : []; } catch { U = []; }
    for (const P of U) {
      const outer = P[0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
      // Löcher ohne Fläche (Fugen zwischen zwei offenen Räumen) sind keine Hindernisse
      const holes = P.slice(1).map((h) => h.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((h) => Math.abs(area(h)) > 0.5);
      const m = outer.length;
      let minA = 180, tip = outer[0]!;
      for (let k = 0; k < m; k++) {
        const a0 = outer[(k + m - 1) % m]!, p0 = outer[k]!, c0 = outer[(k + 1) % m]!;
        const u = sub(a0, p0), v = sub(c0, p0), lu = len(u), lv = len(v);
        if (lu < 0.3 || lv < 0.3) continue;
        const turn = u.x * v.y - u.y * v.x;
        const ang = (Math.acos(Math.max(-1, Math.min(1, dot(u, v) / lu / lv))) * 180) / Math.PI;
        // Umlaufsinn der Vereinigung: außen gegen den Uhrzeigersinn – konvexe Ecken haben turn < 0
        if (turn < 0 && ang < minA) { minA = ang; tip = p0; }
      }
      // ganze offene Mitte; Flure (Wege zwischen den Tischreihen) bleiben frei (carveWideCorridors/corridors)
        if (minA < 75) {
        // schmale Flure bleiben frei; breite Flurflächen (≥ 3 m, offen) werden mit Möbeln zur Kommunikationszone
        carveWideCorridors(rooms, doors);
        midFurnish(outer, furniture, [...coreQ, ...holes], { at: tip, r: 60 }, rooms);
      }
    }
  }
  // fensterlose Mitte der Spitze (Nutzer 17.12.2026: „Mittelzone bei der spitzen Ecke weiter möblieren mit Teeküche,
  // Besprechungsräumen, Lounge“): ein Besprechungsraum am Kern, rechtwinklig auf der Kernwand; der Rest wird Teeküche und Lounge
  if (pureOpen) for (const r of [...rooms]) if (r.kind === 'open' && r.workplaces && !r.window && !r.ref && r.area >= 40) spitzeMeeting(r, rooms, doors, furniture, coreQ);
  const walls = planarWalls(rooms, inset.map((z) => ({ quad: z.quad, facade: z.facade })), coreQ, nbQ, doors);

  // Arbeitsräume ohne Fenster (Innenecken, Zonen zwischen Kern und Nachbarzone) werden Nebenflächen ohne Arbeitsplätze:
  // Besprechung (offen) bzw. Lager (Zelle); ihre Tische entfallen
  // kleine Restflächen des Großraums an der Spitze (≤ 2 Plätze, < 30 m²) werden Teil der Gemeinschaftsfläche (Nutzer 17.12.2026)
  const smallRest = (r: OfficeRoom) => pureOpen && r.kind === 'open' && !r.ref && r.workplaces > 0 && r.workplaces <= 2 && r.area >= 12 && r.area < 30;
  const commons: OfficeRoom[] = [];
  rooms.forEach((r) => {
    if (!r.workplaces || r.ref || (r.window && !smallRest(r))) return;
    for (let i = furniture.length - 1; i >= 0; i--) {
      const x = furniture[i]!;
      if ((x.type === 'schreibtisch' || x.type === 'stuhl') && pointInRing(x.at, r.ring)) furniture.splice(i, 1);
    }
    r.kind = r.kind === 'open' ? 'kombi' : 'storage';
    // reiner Open Space: Innenecke ohne Fenster bleibt Teil der offenen Fläche (Kommunikationszone ohne Tische, gleiche Farbe)
    if (pureOpen && r.kind === 'kombi') r.openFlow = true;
    r.workplaces = 0;
    // die frei gewordene Fläche möblieren (Nutzer 17.12.2026: „Mitte der Spitze möblieren, sie ist nach wie vor leer“) – die Tische
    // standen dort, als die Mitte möbliert wurde, und sperrten sie
    if (r.kind === 'kombi' && r.area >= 20) commons.push(r);
  });
  for (const r of commons) {
    // Flurbänder an der Spitze zusammenlegen (Nutzer 17.12.2026): der Flur, der an der Gemeinschaftsfläche entlangläuft, geht in ihr
    // auf; auf seiner Mittellinie bleibt ein Weg von 2 m frei, offene Türen verbinden die Fläche mit den Fluren daneben
    const paths = pureOpen && !r.window ? mergeBands(r, rooms, doors) : [];
    // Gemeinschaftsfläche neu ordnen: was die frühere Möblierung der fensterlosen Mitte hineingestellt hat, entfällt
    for (let i = furniture.length - 1; i >= 0; i--) if (pointInRing(furniture[i]!.at, r.ring)) furniture.splice(i, 1);
    // Teeküche an der Kernwand (Zeile mit Stehtisch davor)
    if (r.area >= 25 && !furniture.some((m) => m.type === 'kuechenzeile' && pointInRing(m.at, r.ring))) coreKitchen(r, furniture, coreQ, doors, rooms);
    // erst Tafel und Sofas gegenüber, dann Lounge/Besprechung, dann kleine Tische; Pflanzkästen zum Weg
    midFurnish(r.ring, furniture, coreQ, undefined, rooms, 0.3, doors.filter((d) => !OPEN_DOORS.has(d)), [[['cafe', 3.4, 1.9]], [['salon', 2.4, 3.2], ['lounge', 2.4, 2.4]], [['meeting', 2.4, 2.4]], [['lounge', 2.4, 2.4], ['treff', 1.9, 1.9]]], [1, 2, 1], paths);
    edgePlanters(r, rooms, furniture, doors);
  }
  // Prüfungen
  // Erreichbarkeit: Räume über Türen verbunden (Tür auf einer Kante beider Räume); Start = Flure und Räume an der Treppenhaustür
  const onEdge = (p: V, ring: readonly V[]) => ring.some((q0, k) => { const q1 = ring[(k + 1) % ring.length]!; const e = sub(q1, q0), L = len(e); if (L < 1e-6) return false; const t = dot(sub(p, q0), e) / (L * L); return t > -0.01 && t < 1.01 && Math.abs(cross(e, sub(p, q0))) / L < 0.2; });
  // Start nur an Treppenhaustüren (vorher zählte jeder Flur als Start – ein abgeschnittener Flur galt als erreichbar)
  // Ringglied ohne eigenen Kern (floorplan.ts officeSkeletonOf coreless): der Flur geht an der Fuge in den Flur des Nachbarglieds über
  const nbHalls = cores.length ? [] : neighbours.filter((n) => n.kind === 'Corridor' || n.kind === 'Middle').map((n) => n.quad);
  // Hofring mit Gehrungen (Zufallsprüfung 16.12.2026: Siebeneck-Hof, Glied ohne Kern zwischen zwei Gliedern mit Kern): die Flure der
  // Nachbarglieder treffen an der Gehrung versetzt (bis 1 m) – auch das ist ein Übergang
  const segDist = (p: V, a: V, b: V) => { const e = sub(b, a), L2 = dot(e, e); const t = L2 < 1e-9 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)); return len(sub(p, add(a, mul(e, t)))); };
  const ringDist = (A: readonly V[], B: readonly V[]) => Math.min(...A.flatMap((p) => B.map((q, k) => segDist(p, q, B[(k + 1) % B.length]!))), ...B.flatMap((p) => A.map((q, k) => segDist(p, q, A[(k + 1) % A.length]!))));
  const starts = () => rooms.flatMap((r, i) => (doors.some((d) => d.kind === 'treppenhaus' && onEdge(d.at, r.ring)) || (r.kind === 'corridor' && nbHalls.some((q) => sharedLen(r.ring, q) >= 1 || ringDist(r.ring, q) < 1)) ? [i] : []));
  const reach = (): Set<number> => {
    const reached = new Set<number>(starts());
    const queue = [...reached];
    const links = doors.filter((d) => d.kind === 'innen').map((d) => rooms.map((r, i) => (onEdge(d.at, r.ring) ? i : -1)).filter((i) => i >= 0));
    // Flure gehen ohne Tür ineinander über (gemeinsame Kante)
    const halls = rooms.flatMap((r, i) => (r.kind === 'corridor' ? [i] : []));
    for (const a of halls) for (const b of halls) if (a < b && shared(rooms[a]!.ring, rooms[b]!.ring)) links.push([a, b]);
    // Vorraum am Vieleck-Zentralkern: seine Stücke hängen zusammen, an den Ringflur genügt 1 m gemeinsame Kante
    const lobby = halls.filter((i) => rooms[i]!.unit % 1000 === CORE_LOBBY_UNIT);
    if (lobby.length > 1) links.push(lobby);
    for (const a of lobby) for (const b of halls) if (!lobby.includes(b) && sharedLen(rooms[a]!.ring, rooms[b]!.ring) >= 1) links.push([a, b]);
    // Teile eines Raums (gleicher Programmschlüssel) hängen ohne Tür zusammen
    for (const ref of new Set(rooms.map((r) => r.ref).filter((x): x is string => !!x))) {
      const ids = rooms.flatMap((r, i) => (r.ref === ref ? [i] : []));
      if (ids.length > 1) links.push(ids);
    }
    while (queue.length) {
      const i = queue.shift()!;
      for (const l of links) if (l.includes(i)) for (const k of l) if (!reached.has(k)) { reached.add(k); queue.push(k); }
    }
    return reached;
  };
  /** gemeinsame Kante zweier Räume (gleiche Linie, Überdeckung ≥ Türbreite + 0,3 m): Mitte und Richtung */
  const shared = (A: readonly V[], B: readonly V[]): { at: V; dir: V } | null => {
    let best: { at: V; dir: V; ov: number } | null = null;
    for (let i = 0; i < A.length; i++) {
      const a0 = A[i]!, a1 = A[(i + 1) % A.length]!;
      const e = sub(a1, a0), L = len(e);
      if (L < DOOR_W + 0.3) continue;
      const d = mul(e, 1 / L);
      for (let j = 0; j < B.length; j++) {
        const b0 = B[j]!, b1 = B[(j + 1) % B.length]!;
        if (Math.abs(cross(d, sub(b0, a0))) > 0.15 || Math.abs(cross(d, sub(b1, a0))) > 0.15) continue;
        const t0 = Math.max(0, Math.min(dot(sub(b0, a0), d), dot(sub(b1, a0), d))), t1 = Math.min(L, Math.max(dot(sub(b0, a0), d), dot(sub(b1, a0), d)));
        const ov = t1 - t0;
        if (ov >= DOOR_W + 0.3 && (!best || ov > best.ov)) best = { at: add(a0, mul(d, (t0 + t1) / 2)), dir: d, ov };
      }
    }
    return best ? { at: rp(best.at), dir: best.dir } : null;
  };
  // Reparatur: unerreichbare Räume einer Einheit mit Zugang bekommen eine Tür zum angrenzenden erreichbaren Raum derselben Einheit
  // je Durchgang eine Tür; große Skelettplatten (Hof, Open Space) brauchen mehr als ein Dutzend
  // Stufe 2 (Nutzer 15.12.2026, „nicht alle Büros zugänglich“): bleibt ein Raum ohne Weg – auch ganze Einheiten ohne Flur oder Kern,
  // Programmräume wie Kantine, WC, Reserve –, bekommt er eine Tür zum angrenzenden erreichbaren Flur (jeder Einheit), sonst zu einem
  // angrenzenden erreichbaren Raum, der kein WC, Lager oder Kopierraum ist
  const quiet = new Set<OfficeRoomKind>(['wc', 'storage', 'copy']);
  for (let pass = 0; pass < Math.max(12, rooms.length); pass++) {
    const got = reach();
    const unitsIn = new Set([...got].map((i) => rooms[i]!.unit));
    let added = false;
    const tryLink = (i: number, ok: (o: OfficeRoom) => boolean) => {
      const r = rooms[i]!;
      for (const k of got) {
        const o = rooms[k]!;
        if (!ok(o)) continue;
        const sh = shared(r.ring, o.ring);
        if (!sh) continue;
        doors.push({ at: sh.at, dir: sh.dir, width: DOOR_W, into: rp(centroid(r.ring)), kind: 'innen' });
        return true;
      }
      return false;
    };
    for (let i = 0; i < rooms.length && !added; i++) {
      const r = rooms[i]!;
      if (got.has(i) || !unitsIn.has(r.unit)) continue;
      added = tryLink(i, (o) => o.unit === r.unit || o.kind === 'corridor');
    }
    for (let i = 0; i < rooms.length && !added; i++) if (!got.has(i)) added = tryLink(i, (o) => o.kind === 'corridor');
    for (let i = 0; i < rooms.length && !added; i++) if (!got.has(i)) added = tryLink(i, (o) => !quiet.has(o.kind));
    if (!added) break;
  }
  // Raum ohne Weg auf der anderen Seite des Kerns (Zufallsprüfung 16.12.2026: kurze, 24 m tiefe Platte, Großraum beiderseits des Kerns,
  // nur eine Kerntür je Einheit): eigene Tür zum Treppenhaus, wenn er am Kern liegt
  {
    const got = reach();
    rooms.forEach((r, i) => {
      if (got.has(i) || !r.workplaces) return;
      for (const c of cores) {
        const sh = shared(r.ring, c);
        if (!sh) continue;
        doors.push({ at: sh.at, dir: sh.dir, width: CORE_DOOR, into: rp(centroid(r.ring)), kind: 'treppenhaus' });
        break;
      }
    });
  }
  // Raum, der über einen erreichbaren Flur ragt (Lichthof-Verzerrung 17.12.2026: Kopf des schrägen Flügels kreuzt den Flur des anderen
  // an der Gehrung, keine gemeinsame Kante): der Flur wird abgezogen, dann Tür an der neuen gemeinsamen Kante
  {
    const got = reach();
    let clipped = false;
    const PQ = (r: readonly V[]): [number, number][][] => [r.map((p) => [p.x, p.y] as [number, number])];
    rooms.forEach((r, i) => {
      if (got.has(i) || !r.workplaces) return;
      for (const k of got) {
        const o = rooms[k]!;
        if (o.kind !== 'corridor') continue;
        let cut: ReturnType<typeof polygonClipping.difference>;
        try { if (!polygonClipping.intersection(PQ(r.ring), PQ(o.ring)).some((pl) => Math.abs(area(pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))) > 0.05)) continue; cut = polygonClipping.difference(PQ(r.ring), PQ(o.ring)); } catch { continue; }
        const big = cut.map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((pg) => Math.abs(area(pg)) > 0.5);
        if (big.length !== 1 || cut.some((pl) => pl.length > 1)) continue;
        const ring = ccw(big[0]!).map(rp);
        const sh = shared(ring, o.ring);
        if (!sh || Math.abs(area(ring)) + 1e-6 < 8) continue;
        // auch die übrigen Räume, in die er ragt, abziehen (er ist der Eindringling: ohne Weg)
        let rest = ring;
        for (const q of rooms) {
          if (q === r || q === o) continue;
          try {
            if (!polygonClipping.intersection(PQ(rest), PQ(q.ring)).some((pl) => Math.abs(area(pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))) > 0.05)) continue;
            const d2 = polygonClipping.difference(PQ(rest), PQ(q.ring)).map((pl) => pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
            if (d2[0] && Math.abs(area(d2[0])) + 1e-6 >= 8) rest = ccw(d2[0]).map(rp);
          } catch { /* bleibt */ }
        }
        const sh2 = shared(rest, o.ring);
        if (sh2) ring.splice(0, ring.length, ...rest);
        const shF = sh2 ?? sh;
        r.ring = ring; r.area = r4(Math.abs(area(ring)));
        doors.push({ at: shF.at, dir: shF.dir, width: DOOR_W, into: rp(centroid(ring)), kind: 'innen' });
        clipped = true;
        break;
      }
    });
    if (clipped) walls.splice(0, walls.length, ...planarWalls(rooms, inset.map((z) => ({ quad: z.quad, facade: z.facade })), coreQ, nbQ, doors));
  }
  // Splitter am Flurende (Vieleck-Ecken, 16.12.2026: Dreiecke < 2 m² zwischen Flur und Zone ohne Tür) gehören zum Flur
  const got0 = reach();
  rooms.forEach((r, i) => {
    if (r.kind === 'corridor' || r.area >= 2 || got0.has(i)) return;
    if (!rooms.some((o) => o.kind === 'corridor' && sharedLen(r.ring, o.ring) >= 0.3)) return;
    r.kind = 'corridor';
    r.workplaces = 0;
    r.window = false;
  });
  // was danach noch unerreichbar und kleiner als 1 m² oder schmaler als 1,5 m ist (Zwickel an der Fuge zum Nachbarabschnitt, Streifen
  // zwischen Kern und Gehrung): entfällt
  {
    const got1 = reach();
    const thin = (r: OfficeRoom) => { let m = 0; for (let k = 0; k < r.ring.length; k++) m = Math.max(m, len(sub(r.ring[(k + 1) % r.ring.length]!, r.ring[k]!))); return r.area / Math.max(m, 1e-6) < 1.5; };
    for (let i = rooms.length - 1; i >= 0; i--) {
      if (got1.has(i) || rooms[i]!.workplaces || (rooms[i]!.area >= 1 && !thin(rooms[i]!))) continue;
      rooms.splice(i, 1);
      for (let k = findings.length - 1; k >= 0; k--) {
        if (findings[k]!.room === i) findings.splice(k, 1);
        else if (findings[k]!.room > i) findings[k]!.room--;
      }
    }
  }
  const reached = reach();
  // Mieteinheiten ohne Flur und ohne Kern (Zonenplan N2: noCore) – eigener Befund, ihre Räume zählen nicht als unerreichbar
  const coreless = new Set([...new Set(rooms.map((r) => r.unit))].filter((u) => !rooms.some((r, i) => r.unit === u && reached.has(i))));
  for (const u of coreless) { const i = rooms.findIndex((r) => r.unit === u); findings.push({ kind: 'unitNoCore', at: centroid(rooms[i]!.ring), room: i }); }
  fitFurniture(rooms, furniture);
  addCabinets(rooms, furniture, doors);
  // Restflächen ohne Möbel (Dok. 121 §17, tiefe Geschossplatten aus gezeichneten L/T/U): schmaler als 1,80 m → Verkehrsfläche; Besprechung
  // unter 2,40 m → Lager; sonst Kommunikationsfläche mit Stehtisch bzw. Ablage an einer freien Wand
  // Keil über dem Kern (Trapez-Bürohaus, Nutzer 16.12.2026: „Flur wird dem Open Space zugeschlagen“): Großraumfläche, kein Flur
  const plainQ = inset.filter((z) => z.plain).map((z) => z.quad);
  for (const r of rooms) {
    if (!plainQ.some((q) => pointInRing(centroid(r.ring), q))) continue;
    r.kind = 'open'; r.name = 'Open Space'; r.plain = true; r.workplaces = 0;
    for (let i = furniture.length - 1; i >= 0; i--) if (pointInRing(furniture[i]!.at, r.ring)) furniture.splice(i, 1);
  }
  for (const r of rooms) {
    if (r.plain || r.workplaces || furniture.some((m) => pointInRing(m.at, r.ring))) continue;
    // Zellensplitter ohne Arbeitsplatz (kleiner Riegel im Achteck, 2,9 m²): Lager
    if ((r.kind === 'single' || r.kind === 'double') && r.area < 8) { r.kind = 'storage'; r.name = 'Lager'; continue; }
    // fensterlose Zelle (Innenecke am Knick, 17.12.2026: 36 m² leeres Lager): ab 12 m² Besprechung mit Tisch (kein Dauerarbeitsplatz),
    // sonst Lager mit Regal
    if (r.kind === 'storage' && !r.name) {
      const P = (t: string, w: number, d: number, c: number) => placeAlongWalls(r.ring, furniture, doors, windows, t, w, d, c);
      if (r.area >= 12 && (P('konferenztisch', 2.4, 2.3, 0.6) || P('konferenztisch', 1.8, 2.3, 0.6))) { r.kind = 'meeting'; r.name = 'Besprechung'; continue; }
      r.name = 'Lager';
      P('regal', 1.2, 0.4, 0.8);
      continue;
    }
    // Zelle ohne Arbeitsplatz (vierte Paritätsprüfung 16.12.2026: Kreuz-Innenecke 1,6 × 5,4 m, Keil-Spitze 15,6 m²): schmal (unter 2,4 m)
    // oder klein (unter 12 m²) → Lager mit Regal, sonst Besprechung
    if (r.kind === 'single' || r.kind === 'double') {
      // Keil an der Fassade (Gehrung am stumpfen Knick, 17.12.2026: 20 m² mit Fenster wurde Lager): Schreibtisch an einer Wand, Stuhl davor
      if (r.window && r.area >= 10) {
        let n = 0;
        const desk = (): boolean => {
          if (!placeAlongWalls(r.ring, furniture, doors, windows, 'schreibtisch', 1.6, 0.8, 1.0) && !placeAlongWalls(r.ring, furniture, doors, windows, 'schreibtisch', 1.4, 0.7, 1.0)) return false;
          const d = furniture[furniture.length - 1]!, nn = unit(sub(d.at, d.back));
          furniture.push({ type: 'stuhl', back: rp(add(d.back, mul(nn, d.d + 0.15))), rotation: d.rotation, w: 0.45, d: 0.45, at: rp(add(d.back, mul(nn, d.d + 0.375))) });
          return true;
        };
        while (n < Math.max(1, 1 + Math.floor((r.area - 8) / 6)) && n < 2 && desk()) n++;
        if (n) { r.workplaces = n; r.kind = n > 1 ? 'double' : 'single'; continue; }
      }
      const lg = Math.max(...r.ring.map((p, k) => Math.hypot(r.ring[(k + 1) % r.ring.length]!.x - p.x, r.ring[(k + 1) % r.ring.length]!.y - p.y)));
      if (r.area < 12 || r.area / Math.max(1e-6, lg) < 2.4) { r.kind = 'storage'; r.name = 'Lager'; placeAlongWalls(r.ring, furniture, doors, windows, 'regal', 1.2, 0.4, 0.8); continue; }
      r.kind = 'meeting'; r.name = 'Besprechung';
    }
    if (!['open', 'kombi', 'meeting'].includes(r.kind)) continue;
    const longest = Math.max(...r.ring.map((p, k) => Math.hypot(r.ring[(k + 1) % r.ring.length]!.x - p.x, r.ring[(k + 1) % r.ring.length]!.y - p.y)));
    const narrow = r.area / Math.max(1e-6, longest);
    // schmaler Rest der offenen Mittelzone am Großraum (Nutzer 16.12.2026: „Flur wird dem Open Space zugeschlagen“): Großraumfläche
    // kleiner Rest der offenen Fläche neben dem Kern (Open Space, 1,8 × 3 m): Weg der offenen Fläche, keine eigene Möblierung
    if (r.kind === 'open' && r.area < 8 && rooms.some((o) => o !== r && (o.kind === 'open' || o.kind === 'kombi' || o.kind === 'corridor') && sharedLen(r.ring, o.ring) >= 1.0)) { r.plain = true; continue; }
    if (narrow < 1.8 && r.kind === 'kombi' && rooms.some((o) => o !== r && o.kind === 'open' && sharedLen(r.ring, o.ring) >= 1.0)) { r.kind = 'open'; r.name = 'Open Space'; r.plain = true; continue; }
    if (narrow < 1.8) { r.kind = 'corridor'; delete r.name; continue; }
    if (r.kind === 'meeting' && narrow < 2.4) { r.kind = 'storage'; r.name = 'Lager'; continue; }
    // leere Besprechung (Open-Space-Mittelzone, 3 m tief): erst ein Besprechungstisch, dann Stehtisch
    if (r.kind === 'meeting' && (placeAlongWalls(r.ring, furniture, doors, windows, 'konferenztisch', 2.4, 2.3, 0.6) || placeAlongWalls(r.ring, furniture, doors, windows, 'konferenztisch', 1.8, 2.3, 0.6) || placeAlongWalls(r.ring, furniture, doors, windows, 'konferenztisch', 1.6, 1.8, 0.5))) continue;
    if (!placeAlongWalls(r.ring, furniture, doors, windows, 'stehtisch', 0.8, 0.8, 0.8)) placeAlongWalls(r.ring, furniture, doors, windows, 'sideboard', 1.2, 0.45, 0.6);
  }
  // ASR A1.2 vor dem Befund (unabhängige Prüfung 16.12.: beschnittene Zellen an Dreieck/Keil mit zwei Plätzen auf 11 m²): so viele
  // Arbeitsplätze, wie die Fläche trägt (8 m² + 6 m² je weiterem); überzählige Schreibtische samt Stuhl entfallen
  for (const r of rooms) {
    if (!r.workplaces) continue;
    // Großraum (Ring um einen Zentralkern, Zufallsprüfung 16.12.2026: Trapez-Glieder mit dichter Tischreihe): höchstens ein Platz je
    // 8 m²; überzählige Tische fallen zuerst fern vom Fenster weg
    if (r.kind === 'open') {
      // nur ganze Paare Rücken an Rücken (gleiche Rückkante) entfallen – keine 3er-Gruppen (Nutzer 16.12.2026)
      let allowed = Math.floor((r.area + 1e-6) / OPEN_M2);
      if (r.workplaces <= allowed) continue;
      const desks = furniture.filter((m) => m.type === 'schreibtisch' && pointInRing(m.at, r.ring));
      const winD = (p: V) => Math.min(...windows.map((w) => Math.hypot(w.at.x - p.x, w.at.y - p.y)), 99);
      const pairs: (typeof desks)[] = [];
      for (const d of desks) {
        const pr = pairs.find((g) => g.length === 1 && Math.hypot(g[0]!.back.x - d.back.x, g[0]!.back.y - d.back.y) < 0.05);
        if (pr) pr.push(d); else pairs.push([d]);
      }
      pairs.sort((a, b) => Math.min(...a.map((d) => winD(d.at))) - Math.min(...b.map((d) => winD(d.at))));
      const keep: typeof desks = [];
      for (const g of pairs) if (keep.length + g.length <= allowed) keep.push(...g);
      allowed = keep.length;
      for (const d of desks.filter((x) => !keep.includes(x))) {
        const chair = furniture.findIndex((m) => m.type === 'stuhl' && Math.hypot(m.at.x - d.at.x, m.at.y - d.at.y) < 1.3);
        if (chair >= 0) furniture.splice(chair, 1);
        const k = furniture.indexOf(d);
        if (k >= 0) furniture.splice(k, 1);
      }
      r.workplaces = Math.min(r.workplaces, allowed);
      continue;
    }
    // Zelle unter 8 m² (Spitze am Dreieck: 6,5 m²): kein Arbeitsplatz, Lager
    if (r.area + 1e-6 < 8) {
      for (const d of furniture.filter((m) => (m.type === 'schreibtisch' || m.type === 'stuhl' || m.type === 'sideboard') && pointInRing(m.at, r.ring))) furniture.splice(furniture.indexOf(d), 1);
      r.workplaces = 0; r.kind = 'storage'; r.name = 'Lager';
      placeAlongWalls(r.ring, furniture, doors, windows, 'regal', 1.2, 0.4, 0.8);
      continue;
    }
    if (r.workplaces < 2) continue;
    const allowed = Math.max(1, 1 + Math.floor((r.area + 1e-6 - 8) / 6));
    if (r.workplaces <= allowed) continue;
    const desks = furniture.filter((m) => m.type === 'schreibtisch' && pointInRing(m.at, r.ring));
    for (const d of desks.slice(allowed)) {
      const chair = furniture.findIndex((m) => m.type === 'stuhl' && Math.hypot(m.at.x - d.at.x, m.at.y - d.at.y) < 1.3);
      if (chair >= 0) furniture.splice(chair, 1);
      const k = furniture.indexOf(d);
      if (k >= 0) furniture.splice(k, 1);
    }
    r.workplaces = allowed;
    if (r.kind === 'double' && allowed === 1) r.kind = 'single';
  }
  rooms.forEach((r, i) => {
    if (!r.workplaces) return;
    const c = centroid(r.ring);
    if (!r.window) findings.push({ kind: 'noSight', at: c, room: i });
    if (r.kind !== 'open' ? r.area + 1e-6 < 8 + 6 * (r.workplaces - 1) : r.area + 1e-6 < OPEN_M2 * r.workplaces) findings.push({ kind: 'asrArea', at: c, room: i });
    if (!reached.has(i) && !coreless.has(r.unit)) findings.push({ kind: 'noAccess', at: c, room: i });
  });
  // Bewegungsfläche: vor jedem Tisch 1,0 m frei (keine Wand, kein anderer Tisch)
  const deskRects = furniture.filter((x) => x.type === 'schreibtisch').map((x) => ({ x, r: furnRect(x) }));
  for (const { x } of deskRects) {
    const rad = (x.rotation * Math.PI) / 180;
    const l = { x: -Math.sin(rad), y: Math.cos(rad) };
    const e = { x: Math.cos(rad), y: Math.sin(rad) };
    const front = add(x.back, mul(l, x.d));
    const move = [add(front, mul(e, -0.6)), add(front, mul(e, 0.6)), add(add(front, mul(e, 0.6)), mul(l, MOVE_D - 0.05)), add(add(front, mul(e, -0.6)), mul(l, MOVE_D - 0.05))];
    const room = rooms.findIndex((r) => pointInRing(x.at, r.ring));
    const host = rooms[room];
    const blocked = !host || move.some((p) => !pointInRing(p, host.ring)) || deskRects.some((o) => o.x !== x && move.some((p) => pointInRing(p, o.r)));
    if (blocked) findings.push({ kind: 'asrMove', at: x.at, room });
  }
  const workplaces = rooms.reduce((s, r) => s + r.workplaces, 0);
  // Fassade durchgehend verglast: Modulfelder an Flurenden, Giebeln und Nebenräumen, die noch kein Glas tragen; geschlossen nur am Kern
  for (const z of inset)
    for (const k of z.facade) {
      const a = z.quad[k]!, b = z.quad[(k + 1) % z.quad.length]!;
      const L = len(sub(b, a));
      if (L < 0.6) continue;
      const d = unit(sub(b, a));
      const inward = { x: -d.y, y: d.x };
      const n = Math.max(1, Math.round(L / grid));
      const m = L / n;
      for (let i = 0; i < n; i++) {
        const c = add(a, mul(d, (i + 0.5) * m));
        const probe = add(c, mul(inward, 0.4)), probe2 = add(c, mul(inward, -0.4));
        if (coreQ.some((q) => pointInRing(probe, q) || pointInRing(probe2, q))) continue;
        if (windows.some((x) => len(sub(x.at, c)) < m / 2)) continue;
        windows.push({ at: rp(c), dir: d, width: r4(m - 0.1) });
      }
    }
  return { rooms, walls, doors, windows, furniture, findings, workplaces, ...(coreFits.length ? { coreFits } : {}) };
}

const centroid = (r: readonly V[]): V => mul(r.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / r.length);
/** Konvexe Vielecke überlappen (Trennachsensatz, 2 cm Spiel) */
export function convexOverlap(a: readonly V[], b: readonly V[]): boolean {
  for (const P of [a, b])
    for (let i = 0; i < P.length; i++) {
      const p = P[i]!, q = P[(i + 1) % P.length]!;
      const n = { x: q.y - p.y, y: p.x - q.x }, L = len(n);
      if (L < 1e-9) continue;
      const proj = (R: readonly V[]) => R.map((v) => dot(v, n) / L);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) <= Math.min(...pb) + 0.02 || Math.max(...pb) <= Math.min(...pa) + 0.02) return false;
    }
  return true;
}
/**
 * Aktenschrank je Arbeitsplatz in Einzel- und Doppelbüros (Formvergleich 15.12.2026: Büros trugen nur Tisch und Stuhl, Wohnungen sind
 * vollständig eingerichtet): Sideboard 1,2 (sonst 0,8) × 0,45 m an derselben Wand neben dem Tisch, zur Raummitte hin; nur wenn es ganz im Raum liegt,
 * nichts überdeckt und nicht im Aufschlag einer Tür steht
 */
function addCabinets(rooms: readonly OfficeRoom[], furniture: OfficeFurniture[], doors: readonly OfficeDoor[]): void {
  const CW0 = 1.2, CD = 0.45;
  const rects = furniture.map((x) => furnRect(x));
  // Aufschlag jeder Tür: Quadrat Türbreite × (Türbreite + 0,3 m) zu beiden Seiten der Wand (Drehrichtung unbekannt)
  const swings = doors.flatMap((d) => {
    const e = unit(d.dir), n = { x: -e.y, y: e.x }, h = d.width / 2 + 0.05, dp = d.width + 0.3;
    return [1, -1].map((sg) => [add(d.at, mul(e, -h)), add(d.at, mul(e, h)), add(add(d.at, mul(e, h)), mul(n, sg * dp)), add(add(d.at, mul(e, -h)), mul(n, sg * dp))]);
  });
  for (const r of rooms) {
    if (r.kind !== 'single' && r.kind !== 'double') continue;
    const desks = furniture.filter((x) => x.type === 'schreibtisch' && pointInRing(x.at, r.ring));
    for (const x of desks) {
      const rad = (x.rotation * Math.PI) / 180;
      const e = { x: Math.cos(rad), y: Math.sin(rad) };
      const l = { x: -e.y, y: e.x };
      // schiefe bzw. enge Zellen (Vieleck): ersatzweise ein schmaler Schrank 0,8 m
      for (const [sg, CW] of [[1, CW0], [-1, CW0], [1, 0.8], [-1, 0.8]] as const) {
        const back = add(x.back, mul(e, sg * (x.w / 2 + 0.1 + CW / 2)));
        const c: OfficeFurniture = { type: 'sideboard', back: rp(back), rotation: x.rotation, w: CW, d: CD, at: rp(add(back, mul(l, CD / 2))) };
        const q = furnRect(c);
        const shrink = q.map((p) => add(p, mul(sub(c.at, p), 0.04)));
        if (!shrink.every((p) => pointInRing(p, r.ring))) continue;
        if (rects.some((o) => convexOverlap(q, o))) continue;
        if (swings.some((w) => convexOverlap(q, w))) continue;
        furniture.push(c);
        rects.push(q);
        break;
      }
    }
  }
}
/**
 * Möbel nachrüsten (Möbelvergleich 15.12.2026): an einer Wand des Raums `ring` eine freie Stelle für `type` (w × d) suchen – ganz im
 * Raum, ohne Überdeckung, nicht im Aufschlag einer Tür, nicht vor einem Fenster, davor `clear` m frei. Kanten in der gegebenen
 * Reihenfolge, je Kante von der Mitte nach außen. Gibt zurück, ob das Möbel gesetzt wurde.
 */
export function placeAlongWalls(ring: readonly V[], furniture: OfficeFurniture[], doors: readonly OfficeDoor[], windows: readonly OfficeWindow[], type: string, w: number, d: number, clear = 0.6): boolean {
  const ccwRing = (() => { let a2 = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; a2 += p.x * q.y - q.x * p.y; } return a2 >= 0 ? [...ring] : [...ring].reverse(); })();
  const rects = furniture.map((x) => furnRect(x));
  const swings = doors.flatMap((dd) => {
    const e = unit(dd.dir), n = { x: -e.y, y: e.x }, h = dd.width / 2 + 0.05, dp = dd.width + 0.3;
    return [1, -1].map((sg) => [add(dd.at, mul(e, -h)), add(dd.at, mul(e, h)), add(add(dd.at, mul(e, h)), mul(n, sg * dp)), add(add(dd.at, mul(e, -h)), mul(n, sg * dp))]);
  });
  for (let k = 0; k < ccwRing.length; k++) {
    const a = ccwRing[k]!, b = ccwRing[(k + 1) % ccwRing.length]!;
    const L = len(sub(b, a));
    if (L < w + 0.1) continue;
    const e = unit(sub(b, a));
    // Fenster auf dieser Kante: keine Möbel davor
    if (windows.some((x) => Math.abs(cross(e, sub(x.at, a))) < 0.4 && dot(sub(x.at, a), e) > -0.1 && dot(sub(x.at, a), e) < L + 0.1)) continue;
    const rot = r4((Math.atan2(e.y, e.x) * 180) / Math.PI);
    const l = { x: -e.y, y: e.x };
    const steps = Math.floor((L - w - 0.1) / 0.1);
    const order = Array.from({ length: steps + 1 }, (_, i) => i).sort((i, j) => Math.abs(i - steps / 2) - Math.abs(j - steps / 2));
    for (const i of order) {
      const t = 0.05 + w / 2 + i * 0.1;
      const back = add(add(a, mul(e, t)), mul(l, 0.01));
      const c: OfficeFurniture = { type, back: rp(back), rotation: rot, w, d, at: rp(add(back, mul(l, d / 2))) };
      const q = furnRect(c);
      const front = [q[3]!, q[2]!, add(q[2]!, mul(l, clear)), add(q[3]!, mul(l, clear))];
      const shrink = [...q, ...front].map((p) => add(p, mul(sub(c.at, p), 0.03)));
      if (!shrink.every((p) => pointInRing(p, ccwRing))) continue;
      if (rects.some((o) => convexOverlap(q, o) || convexOverlap(front, o))) continue;
      if (swings.some((sw) => convexOverlap(q, sw))) continue;
      furniture.push(c);
      return true;
    }
  }
  return false;
}
export function furnRect(x: OfficeFurniture): V[] {
  const rad = (x.rotation * Math.PI) / 180;
  const e = { x: Math.cos(rad), y: Math.sin(rad) };
  const l = { x: -e.y, y: e.x };
  const h = x.w / 2;
  return [add(x.back, mul(e, -h)), add(x.back, mul(e, h)), add(add(x.back, mul(e, h)), mul(l, x.d)), add(add(x.back, mul(e, -h)), mul(l, x.d))];
}

/**
 * Wände aus den Raumkanten: Fassadenkanten → Außenwand, Kernkanten → Kernwand, übrige → Innenwand. Gleiche Linien werden zu einer
 * Wand je Intervall vereinigt (teilweise überdeckende Stücke wären im Wandgraph doppelt).
 */
/**
 * Variante B (Nutzer 17.12.2026, „Podest im Winkel“): der Anbau des Eckkerns ist das Podest der Treppe – auf der gemeinsamen Kante von
 * Kernrechteck und Anbau keine Wand; Wände dort werden um die gemeinsame Strecke gekürzt.
 */
export function openAnnexEdges(walls: OfficeWall[], annex: readonly V[][], fits: readonly OfficeCoreFit[]): void {
  // nur wo die Treppenraumfläche des Kernmusters an den Anbau stößt; neben Aufzug, Vorraum und Schacht bleibt die Kernwand
  const stairs = fits.flatMap((f) => f.items.filter((it) => it.kind === 'treppe' && it.ring.length >= 3).map((it) => it.ring));
  const shared: [V, V][] = [];
  for (const a of annex)
    for (let i = 0; i < a.length; i++) {
      const p = a[i]!, q = a[(i + 1) % a.length]!, d = sub(q, p), L = len(d);
      if (L < 0.3) continue;
      const u = mul(d, 1 / L);
      for (const r of stairs)
        for (let k = 0; k < r.length; k++) {
          const x = r[k]!, y = r[(k + 1) % r.length]!;
          // Treppenkante liegt im lichten Maß (12,5 cm hinter der Kernachse)
          if (Math.abs(cross(u, sub(x, p))) > 0.3 || Math.abs(cross(u, sub(y, p))) > 0.3) continue;
          if (Math.abs(dot(unit(sub(y, x)), u)) < 0.99) continue;
          const t0 = Math.max(0, Math.min(dot(sub(x, p), u), dot(sub(y, p), u))), t1 = Math.min(L, Math.max(dot(sub(x, p), u), dot(sub(y, p), u)));
          // Treppe im lichten Maß: Reststücke bis 30 cm an den Enden der Anbaukante mit öffnen (sonst Wandstummel)
          if (t1 - t0 > 0.3) shared.push([add(p, mul(u, t0 < 0.3 ? 0 : t0)), add(p, mul(u, t1 > L - 0.3 ? L : t1))]);
        }
    }
  for (const [p, q] of shared) {
    const d = sub(q, p), L = len(d), u = mul(d, 1 / L);
    for (let k = walls.length - 1; k >= 0; k--) {
      const w = walls[k]!;
      if (Math.abs(cross(u, sub(w.a, p))) > 0.15 || Math.abs(cross(u, sub(w.b, p))) > 0.15) continue;
      const ta = dot(sub(w.a, p), u), tb = dot(sub(w.b, p), u), lo = Math.min(ta, tb), hi = Math.max(ta, tb);
      if (hi <= 0.01 || lo >= L - 0.01) continue;
      walls.splice(k, 1);
      const at = (t: number) => add(p, mul(u, t));
      if (lo < -0.05) walls.push({ ...w, a: at(lo), b: at(0) });
      if (hi > L + 0.05) walls.push({ ...w, a: at(L), b: at(hi) });
    }
  }
}

export function planarWalls(rooms: readonly OfficeRoom[], zones: readonly { quad: V[]; facade: number[] }[], cores: readonly V[][], nb: readonly { quad: V[]; draw: boolean }[], doors: readonly OfficeDoor[] = []): OfficeWall[] {
  type S = { a: V; b: V; kind: OfficeWall['kind'] };
  const segs: S[] = [];
  const facadeSegs: [V, V][] = zones.flatMap((z) => z.facade.map((k) => [z.quad[k]!, z.quad[(k + 1) % z.quad.length]!] as [V, V]));
  const onSeg = (p: V, a: V, b: V, tol = 0.03) => {
    const d = sub(b, a), L = len(d);
    const s = dot(sub(p, a), d) / L;
    // längs in Metern (Raumecke 1 cm vor dem Ende der Fassadenkante am stumpfen Knick: sonst keine Außenwand)
    return s > -Math.max(0.002 * L, tol) && s < L + Math.max(0.002 * L, tol) && Math.abs(cross(d, sub(p, a))) / L < tol;
  };
  const coreEdges: [V, V][] = cores.flatMap((c) => c.map((p, i) => [p, c[(i + 1) % c.length]!] as [V, V]));
  for (const r of rooms)
    for (let i = 0; i < r.ring.length; i++) {
      const a = r.ring[i]!, b = r.ring[(i + 1) % r.ring.length]!;
      if (len(sub(b, a)) < 0.05) continue;
      // Fuge zu einem anderen Abschnitt: Punkt knapp außerhalb liegt in dessen Fläche
      const d = unit(sub(b, a));
      const out = add(mul(add(a, b), 0.5), { x: d.y * 0.15, y: -d.x * 0.15 });
      // Teile eines Programmraums über mehrere Zonen (Saal über die Gebäudetiefe): keine Wand dazwischen
      if (r.ref && rooms.some((o) => o !== r && o.ref === r.ref && pointInRing(out, o.ring))) continue;
      const joint = nb.find((n) => pointInRing(out, n.quad));
      // Open Space (Nutzer 17.12.2026: „als eine Fläche darstellen, sonst sieht es aus wie Zellenbüros“): zwischen offenen Flächen und den
      // Wegen darin keine Wände – auch nicht an den Grenzen der Mieteinheiten; Wände nur um Kerne, Teeküchen, Nebenräume und WC
      const flow = (k: OfficeRoom['kind']) => k === 'open' || k === 'corridor' || k === 'kombi' || k === 'lobby';
      if (flow(r.kind) && !joint) {
        const o = rooms.find((x) => x !== r && pointInRing(out, x.ring));
        if (o && flow(o.kind) && (r.kind !== 'corridor' || o.kind !== 'corridor') && !doors.some((x) => x.smoke && onSeg(x.at, a, b, 0.1))) { segs.push({ a, b, kind: 'virtuell' }); continue; }
      }
      // Flur an Flur (Filler, Zwickel, Abschnitte): keine Wand – außer dort sitzt eine Rauchschutztür
      if (r.kind === 'corridor' && rooms.some((o) => o !== r && o.kind === 'corridor' && pointInRing(out, o.ring)) && !doors.some((x) => x.smoke && onSeg(x.at, a, b, 0.1))) {
        segs.push({ a, b, kind: 'virtuell' });
        continue;
      }
      const kind: S['kind'] = facadeSegs.some(([p, q]) => onSeg(a, p, q) && onSeg(b, p, q)) ? 'aussen' : coreEdges.some(([p, q]) => onSeg(a, p, q, 0.06) && onSeg(b, p, q, 0.06)) ? 'kern' : joint && !joint.draw ? 'virtuell' : 'innen';
      segs.push({ a, b, kind });
    }
  // Kernkanten zuerst: sie geben die Lage der Linie vor (Zonenkanten bis 15 cm daneben rücken auf die Kernachse)
  // Kernkante auf der Fassade bleibt Außenwand (sonst eine dünnere Kernwand auf der Fassadenlinie neben der Außenwand – Doppellinie)
  segs.unshift(...coreEdges.map(([a, b]): S => ({ a, b, kind: facadeSegs.some(([p, q]) => onSeg(a, p, q) && onSeg(b, p, q)) ? 'aussen' : 'kern' })));
  // Linien gruppieren (Richtung + Abstand), Intervalle vereinigen
  const lines: { o: V; d: V; kind: S['kind']; iv: [number, number][] }[] = [];
  const rank = { aussen: 4, kern: 3, innen: 2, virtuell: 1 } as const;
  for (const s of segs) {
    const d0 = unit(sub(s.b, s.a));
    const d = d0.x < -1e-9 || (Math.abs(d0.x) < 1e-9 && d0.y < 0) ? mul(d0, -1) : d0;
    let line = lines.find((l) => Math.abs(cross(l.d, d)) < 2e-3 && Math.abs(cross(l.d, sub(s.a, l.o))) < 0.15);
    if (!line) {
      line = { o: s.a, d, kind: s.kind, iv: [] };
      lines.push(line);
    }
    const t0 = dot(sub(s.a, line.o), line.d), t1 = dot(sub(s.b, line.o), line.d);
    line.iv.push([Math.min(t0, t1), Math.max(t0, t1), ] as [number, number]);
    (line as { ivKind?: S['kind'][] }).ivKind = [...((line as { ivKind?: S['kind'][] }).ivKind ?? []), s.kind];
  }
  const out: OfficeWall[] = [];
  for (const l of lines) {
    const kinds = (l as { ivKind?: S['kind'][] }).ivKind ?? [];
    // je Art eigene Vereinigung; höhere Art verdrängt niedrigere auf derselben Strecke
    const byKind = new Map<S['kind'], [number, number][]>();
    l.iv.forEach((iv, i) => {
      const k = kinds[i]!;
      byKind.set(k, [...(byKind.get(k) ?? []), iv]);
    });
    const merged = (ivs: [number, number][]) => {
      const s = [...ivs].sort((a, b) => a[0] - b[0]);
      const m: [number, number][] = [];
      for (const iv of s) {
        const last = m[m.length - 1];
        if (last && iv[0] <= last[1] + 0.02) last[1] = Math.max(last[1], iv[1]);
        else m.push([iv[0], iv[1]]);
      }
      return m;
    };
    const taken: [number, number][] = [];
    for (const k of (['aussen', 'kern', 'innen', 'virtuell'] as const).filter((k) => byKind.has(k)).sort((a, b) => rank[b] - rank[a])) {
      for (const [t0, t1] of merged(byKind.get(k)!)) {
        // Stücke, die eine höhere Art schon belegt, entfallen
        let pieces: [number, number][] = [[t0, t1]];
        for (const [a0, a1] of taken) pieces = pieces.flatMap(([p0, p1]) => (a1 <= p0 + 0.02 || a0 >= p1 - 0.02 ? [[p0, p1]] : ([[p0, Math.max(p0, a0)], [Math.min(p1, a1), p1]] as [number, number][]).filter(([x0, x1]) => x1 - x0 > 0.05)));
        for (const [p0, p1] of pieces) out.push({ a: rp(add(l.o, mul(l.d, p0))), b: rp(add(l.o, mul(l.d, p1))), t: k === 'aussen' ? OUTER_WALL : k === 'kern' ? CORE_WALL : k === 'virtuell' ? 0 : INNER_WALL, kind: k });
        taken.push([t0, t1]);
      }
    }
  }
  // je Raumgrenze eine Wand (wie im Wohnungsgrundriss): an Enden anderer Wände und Raumecken auf der Achse teilen
  const knots = [...out.flatMap((w) => [w.a, w.b]), ...rooms.flatMap((r) => r.ring)];
  // Innenwände enden am Kern (Staffel: schmalere Mittelzone, deren Wände sonst quer durch den Kern liefen)
  const clipCore = (w: OfficeWall): OfficeWall[] => {
    if (w.kind === 'kern' || w.kind === 'aussen' || !cores.length) return [w];
    const d = sub(w.b, w.a), L = len(d);
    if (L < 0.1) return [w];
    // echt im Kern: nicht auf seinem Rand (Wand an der Kernkante bleibt)
    const deep = (m: V) => cores.some((c) => pointInRing(m, c) && c.every((p, i) => { const q = c[(i + 1) % c.length]!, g = sub(q, p), gl = len(g); const t = Math.max(0, Math.min(1, dot(sub(m, p), g) / (gl * gl))); return len(sub(m, add(p, mul(g, t)))) > 0.05; }));
    const ts = [0, L];
    for (const c of cores) c.forEach((p, i) => {
      const q = c[(i + 1) % c.length]!, e = sub(q, p), den = cross(d, e);
      if (Math.abs(den) < 1e-9) return;
      const t = cross(sub(p, w.a), e) / den, u = cross(sub(p, w.a), d) / den;
      if (t > 0 && t < 1 && u >= -1e-6 && u <= 1 + 1e-6) ts.push(t * L);
    });
    if (ts.length === 2 && !deep(add(w.a, mul(d, 0.5)))) return [w];
    ts.sort((x, y) => x - y);
    const e = mul(d, 1 / L), pcs: OfficeWall[] = [];
    for (let i = 1; i < ts.length; i++) {
      if (ts[i]! - ts[i - 1]! < 0.05) continue;
      if (deep(add(w.a, mul(e, (ts[i]! + ts[i - 1]!) / 2)))) continue;
      pcs.push({ ...w, a: ts[i - 1]! < 1e-6 ? w.a : rp(add(w.a, mul(e, ts[i - 1]!))), b: ts[i]! > L - 1e-6 ? w.b : rp(add(w.a, mul(e, ts[i]!))) });
    }
    return pcs;
  };
  return out.flatMap(clipCore).flatMap((w) => {
    const d = sub(w.b, w.a), L = len(d);
    if (L < 0.1) return [w];
    const ts = [...new Set(knots.map((p) => { const t = dot(sub(p, w.a), d) / L; return Math.abs(cross(d, sub(p, w.a))) / L < 0.02 && t > 0.05 && t < L - 0.05 ? Math.round(t * 1000) / 1000 : null; }).filter((t): t is number => t !== null))].sort((x, y) => x - y);
    if (!ts.length) return [w];
    const cuts = [0, ...ts.filter((t, i, a) => i === 0 || t - a[i - 1]! > 0.05), L];
    const e = mul(d, 1 / L);
    return cuts.slice(1).map((t, i) => ({ ...w, a: i === 0 ? w.a : rp(add(w.a, mul(e, cuts[i]!))), b: i === cuts.length - 2 ? w.b : rp(add(w.a, mul(e, t))) }));
  });
}

/** Boden eines Quader-Meshes (8 Ecken) als Viereck */
export function boxQuads(positions: readonly number[]): V[][] {
  const out: V[][] = [];
  for (let i = 0; i + 24 <= positions.length; i += 24) {
    const pts = Array.from({ length: 8 }, (_, k) => ({ x: positions[i + 3 * k]!, y: positions[i + 3 * k + 1]!, z: positions[i + 3 * k + 2]! }));
    const z0 = Math.min(...pts.map((p) => p.z));
    const bot = pts.filter((p) => p.z < z0 + 1e-3).map((p) => ({ x: p.x, y: p.y }));
    if (bot.length !== 4) continue;
    const c = centroid(bot);
    bot.sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
    out.push(bot);
  }
  return out;
}

/**
 * Hochhaus (MBO § 2 Abs. 4 Nr. 1): Fußboden eines Geschosses mit Aufenthaltsräumen mehr als 22 m über Gelände – aus den Geschossflächen
 * der Meshes (tiefster Punkt der GFA-Fläche je Geschoss über dem Erdgeschoss)
 */
export function isHochhausMeshes(meshDatas: readonly MeshLike[]): boolean {
  const lvl = new Map<number, number>();
  for (const m of meshDatas) {
    if (m.properties.type !== 'GFA' || m.properties.floorIndex < 0) continue;
    const p = m.mesh.positions;
    let z = Infinity;
    for (let i = 2; i < p.length; i += 3) z = Math.min(z, p[i]!);
    if (Number.isFinite(z)) lvl.set(m.properties.floorIndex, Math.min(lvl.get(m.properties.floorIndex) ?? Infinity, z));
  }
  if (lvl.size < 2) return false;
  const base = lvl.get(0) ?? Math.min(...lvl.values());
  return Math.max(...lvl.values()) - base > 22 + 1e-6;
}
export interface MeshLike { properties: { type: string; unitTypeName?: string; floorIndex: number; unitIndex?: number; blockIndex: number; officeForm?: string; officeAxis?: number; officeCorner?: boolean; cornerCommon?: boolean; cornerKnot?: boolean; useId?: string }; mesh: { positions: number[] } }

/** Zonen und Kerne eines Bürogeschosses aus den Meshes des Gebäudes (Abschnitte `blocks`, sonst alle) */
export function officeZonesOf(meshDatas: readonly MeshLike[], floor: number, blocks?: readonly number[]): { zones: OfficeZoneIn[]; cores: V[][]; columns: V[][]; sanitary: boolean[]; lifts: number[]; annex: V[][] } {
  const zones: OfficeZoneIn[] = [];
  const cores: V[][] = [];
  const annex: V[][] = [];
  const sanitary: boolean[] = [];
  const lifts: number[] = [];
  const columns: V[][] = [];
  let cutGroupN = 0;
  for (const m of meshDatas) {
    const p = m.properties;
    if (blocks && !blocks.includes(p.blockIndex)) continue;
    if (p.type === 'room' && p.floorIndex === floor && (p.unitTypeName === 'Work' || p.unitTypeName === 'Middle' || p.unitTypeName === 'Corridor') && p.officeForm) {
      // an der gekappten Spitze beschnitten (cornerCut.ts): die Viereck-Stücke sind eine Zone
      let qsZ = boxQuads(m.mesh.positions);
      if ((p as { cutTip?: boolean }).cutTip && qsZ.length >= 2) {
        const R = (q: readonly V[]) => [[...q.map((v) => [+v.x.toFixed(4), +v.y.toFixed(4)] as [number, number]), [+q[0]!.x.toFixed(4), +q[0]!.y.toFixed(4)] as [number, number]]];
        try {
          const u = polygonClipping.union(R(qsZ[0]!) as never, ...(qsZ.slice(1).map(R) as never[]));
          if (u.length === 1) {
            const ring = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
            const cl = ring.filter((v, k) => { const a = ring[(k - 1 + ring.length) % ring.length]!, c = ring[(k + 1) % ring.length]!; return Math.abs((v.x - a.x) * (c.y - v.y) - (v.y - a.y) * (c.x - v.x)) > 1e-6; });
            // der Zonenplan rechnet mit Vierecken: nur wenn die Vereinigung eines ist
            if (cl.length === 4) qsZ = [ring.filter((v, k) => { const a = ring[(k - 1 + ring.length) % ring.length]!, c = ring[(k + 1) % ring.length]!; return Math.abs((v.x - a.x) * (c.y - v.y) - (v.y - a.y) * (c.x - v.x)) > 1e-6; })];
          }
        } catch { /* Stücke einzeln */ }
      }
      const cg = (p as { cutTip?: boolean }).cutTip && qsZ.length >= 2 ? ++cutGroupN : undefined;
      for (const quad of qsZ) zones.push({ quad, ...(cg ? { cutGroup: cg } : {}), kind: p.unitTypeName, unit: p.blockIndex * 1000 + (p.unitIndex ?? 0), form: p.officeForm as OfficeForm, ...(p.officeAxis !== undefined ? { axis: p.officeAxis } : {}), ...(p.officeCorner ? { corner: true } : {}), ...(p.cornerCommon ? { common: true } : {}), ...(p.cornerKnot ? { knot: true } : {}) });
    } else if (p.type === 'staircase') {
      const qs0 = boxQuads(m.mesh.positions);
      // Eckkern (Nutzer 17.12.2026): zweiter Quader ist der Aufsatz bis an die einspringende Ecke – kein eigener Kern
      const qs = (p as { coreAnnex?: boolean }).coreAnnex ? qs0.slice(0, 1) : qs0;
      if ((p as { coreAnnex?: boolean }).coreAnnex) annex.push(...qs0.slice(1));
      cores.push(...qs);
      sanitary.push(...qs.map(() => p.unitTypeName === 'Sanitär'));
      lifts.push(...qs.map(() => (p as { lifts?: number }).lifts ?? 0));
    }
    else if (p.type === 'column') columns.push(...boxQuads(m.mesh.positions));
  }
  // Kern mit schräger Oberkante (Trapez-Bürohaus, Nutzer 16.12.2026: „Kern anders legen, damit die unnötig großen Dreiecks-Schächte nicht
  // entstehen“): Kern bleibt das Rechteck über der rechtwinkligen Seite, der Keil darüber wird offene Mittelzone (Teil des Großraums)
  for (let i = 0; i < cores.length; i++) {
    const ins = cores[i]!.length === 4 ? coreRectIn(cores[i]!, 0.05) : null;
    if (!ins) continue;
    const top = mul(add(ins.wedge[2]!, ins.wedge[3]!), 0.5), bot = mul(add(ins.wedge[0]!, ins.wedge[1]!), 0.5);
    const probe = add(top, mul(unit(sub(top, bot)), 0.3));
    const host = zones.find((z) => pointInRing(probe, z.quad)) ?? zones.find((z) => z.kind === 'Middle');
    if (!host) continue;
    cores[i] = ins.rect;
    zones.push({ quad: ins.wedge, kind: 'Middle', unit: host.unit, form: host.form, plain: true, ...(host.axis !== undefined ? { axis: host.axis } : {}) });
  }
  return { zones, cores, columns, sanitary, lifts, annex };
}

/**
 * Raumaufteilung je Abschnitt eines Bürogeschosses (Editor: je Abschnitt eine Variante). Zonen und Kerne der übrigen Abschnitte sind
 * Nachbarn; die Fugenwand zeichnet der Abschnitt mit der kleineren Nummer. Leer, wenn das Geschoss keinen Zonenplan hat.
 */
export function officeBlockLayouts(meshDatas: readonly MeshLike[], floor: number, fitOut?: OfficeFitOut, outline?: ReadonlyMap<number, readonly V[]>): Map<number, OfficeLayout> {
  const blocks = [...new Set(meshDatas.filter((m) => m.properties.type === 'room' && m.properties.floorIndex === floor && m.properties.officeForm).map((m) => m.properties.blockIndex))].sort((a, b) => a - b);
  const out = new Map<number, OfficeLayout>();
  if (!blocks.length) return out;
  const per = new Map(blocks.map((bi) => [bi, officeZonesOf(meshDatas, floor, [bi])]));
  const otherRooms: V[][] = meshDatas.filter((m) => (m.properties.type === 'GIA' || m.properties.type === 'apartment') && m.properties.floorIndex === floor && !blocks.includes(m.properties.blockIndex)).flatMap((m) => boxQuads(m.mesh.positions));
  // Staffelgeschoss bzw. Rücksprung (Geschossstapel, Dok. 68): Zonen auf den Umriss dieses Geschosses beschneiden – die Meshes tragen
  // den Regelgrundriss; Kerne gehen durch
  if (outline?.size)
    for (const [bi, o] of per) {
      const c = outline.get(bi);
      if (!c || c.length < 3) continue;
      o.zones = o.zones.flatMap((z) => { const q = clipToOutline(z.quad, c); return q ? [{ ...z, quad: q }] : []; });
      o.zones = widenShallowWork(o.zones);
    }
  // Flügel nach Himmelsrichtung vom Mittelpunkt des ganzen Geschosses (nicht des Abschnitts – ein Ring besteht aus zwei Hälften)
  const centre = zonesCentre([...per.values()].flatMap((o) => o.zones.filter((z) => z.kind === 'Work')));
  // Sanitärkerne irgendwo im Geschoss (Blockrand: Sanitärecken in der anderen Ringhälfte) – dann keine WC-Zellen zusätzlich
  const floorSanitary = [...per.values()].some((o) => o.sanitary.some(Boolean));
  const hh = isHochhausMeshes(meshDatas);
  // Zentralkern K8 (Nutzer 15.12.2026: „Warum ist das Gebäude wie in der Hälfte zerschnitten?“): die Abschnittsfuge des Rings ist keine
  // Wand durch die Büroflächen – nur der Flur bekommt dort Wand und Rauchschutztür (Rauchabschnitt)
  const central = meshDatas.some((m) => m.properties.type === 'staircase' && (m.properties as { centralCore?: boolean }).centralCore);
  const wcPlans = floorWcPlan(per, floorSanitary);
  for (const bi of blocks) {
    const own = per.get(bi)!;
    const neighbours: OfficeNeighbour[] = [];
    for (const [bj, o] of per) {
      if (bj === bi) continue;
      for (const z of o.zones) neighbours.push({ quad: z.quad, draw: bi < bj && !(central && z.kind !== 'Corridor'), kind: z.kind });
      for (const c of o.cores) neighbours.push({ quad: c, draw: false });
    }
    // Nutzungsmix (Nutzer 16.12.2026: „Zwischen Wohnen und Büro werden Fassaden statt Innenwände gezeichnet“): Räume der übrigen
    // Abschnitte dieses Geschosses (Wohnen, Hotel …) sind Nachbarn – an der Fuge Innenwand, keine Fenster
    for (const q of otherRooms) neighbours.push({ quad: q, draw: true });
    // Aufsatz des Eckkerns (Schacht im Kern): Nachbar mit Wand, keine Raumfläche
    for (const [bj, o] of per) for (const a of o.annex) neighbours.push({ quad: a, draw: bj === bi });
    const axes = own.columns.map((c) => mul(c.reduce((q, p) => add(q, p), { x: 0, y: 0 }), 1 / c.length));
    // Handel/Gastronomie (unabhängige Prüfung 15.12.2026): ein offener Raum je Zone, danach Verkaufs- bzw. Gastraum (tradeFitOut)
    const trade = tradeUseOf(meshDatas, floor, bi);
    const lay = officeFloorLayout(own.zones, own.cores, OFFICE_GRID, neighbours, undefined, axes, own.sanitary, trade ? { '*': 'open' } : fitOut, centre, floorSanitary, floor === 0 && bi === blocks[0], hh, own.lifts, wcPlans?.get(bi), own.annex);
    if (trade) tradeFitOut(lay, trade);
    // Anbau des Eckkerns: stößt der Treppenraum daran, setzt er das Zwischenpodest fort (Variante B, Nutzer 17.12.2026 „Podest im
    // Winkel“) – offen, ohne Kernwand dazwischen; sonst Installationsschacht wie bisher
    if (own.annex.length) {
      const fits = lay.coreFits ?? [];
      const onStair = own.annex.filter((a) => fits.some((f) => stairOnAnnex(f, a) > 1.2));
      openAnnexEdges(lay.walls, onStair, fits);
      for (const a of own.annex) (lay.coreFits ??= []).push({ pattern: 'rand', items: [{ kind: 'basis', ring: a.map(rp) }, { kind: onStair.includes(a) ? 'treppe' : 'schacht', ring: a.map(rp) }], doorSpans: [] });
    }
    if (own.columns.length) lay.columns = columnsOutOfCorridors(own.columns, lay.rooms);
    if (lay.columns?.length) doorsOffColumns(lay);
    openPlanWalls(lay);
    // Fuge zum Flur eines Abschnitts mit höherer Nummer (dieser Abschnitt zeichnet die Wand): Rauchschutztür über die Flurbreite,
    // sonst endete der Flur an einer Wand (Zentralkern K8: Ringflur über die Abschnittsfuge)
    if (central)
      for (const r of lay.rooms.filter((x) => x.kind === 'corridor'))
        for (let k = 0; k < r.ring.length; k++) {
          const p0 = r.ring[k]!, p1 = r.ring[(k + 1) % r.ring.length]!;
          const L = len(sub(p1, p0));
          if (L < 1.2 || L > 3.5) continue;
          const e = mul(sub(p1, p0), 1 / L), mid = mul(add(p0, p1), 0.5);
          const o = [add(mid, { x: e.y * 0.2, y: -e.x * 0.2 }), add(mid, { x: -e.y * 0.2, y: e.x * 0.2 })].find((q) => !pointInRing(q, r.ring));
          if (!o) continue;
          const other = [...per.entries()].some(([bj, ob]) => bj > bi && ob.zones.some((z) => z.kind === 'Corridor' && pointInRing(o, z.quad)));
          if (!other || lay.doors.some((d) => d.smoke && len(sub(d.at, mid)) < 0.3)) continue;
          lay.doors.push({ at: mid, dir: e, width: Math.round(Math.min(2.0, L - 0.4) * 100) / 100, into: o, kind: 'innen', smoke: true });
        }
    if (lay.rooms.length) out.set(bi, lay);
  }
  if (!blocks.some((bi) => tradeUseOf(meshDatas, floor, bi))) { fillCells(out); floorAmenities(out, meshDatas, floor); for (const L of out.values()) { corridorScreens(L); sanitaryDoors(L); furnishKombi(L); } }
  // Teeküche ohne Küchenzeile (Zufallsprüfung 16.12.2026: schiefe Keilräume 2,3–2,7 m breit, 7–8 m²): Küchenzeile an eine freie Wand,
  // notfalls kürzer
  for (const L of out.values())
    for (const r of L.rooms)
      if (r.kind === 'kitchen' && !L.furniture.some((m) => m.type === 'kuechenzeile' && pointInRing(m.at, r.ring)))
        [2.4, 1.8, 1.2].some((w) => placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'kuechenzeile', w, 0.6, 0.9));
  return out;
}

/** Besprechungsraum (≈ 5 × 3,3 m) an einer Kernwand des Raums, ohne Türen davor; der Raum behält den Rest. */
function spitzeMeeting(r: OfficeRoom, rooms: OfficeRoom[], doors: OfficeDoor[], furniture: OfficeFurniture[], coreQ: readonly V[][]): void {
  const ring = r.ring, n = ring.length, sg = area(ring) > 0 ? 1 : -1;
  const inR = (p: V) => pointInRing(p, ring);
  type C = { q: V[]; door: OfficeDoor; score: number };
  let best: C | null = null;
  for (let k = 0; k < n; k++) {
    const p = ring[k]!, q = ring[(k + 1) % n]!, el = len(sub(q, p));
    if (el < 3.4) continue;
    const e = mul(sub(q, p), 1 / el), nv = mul({ x: -e.y, y: e.x }, sg);
    const mid = add(p, mul(e, el / 2));
    if (!coreQ.some((c) => pointInRing(sub(mid, mul(nv, 0.4)), c))) continue;
    const W = Math.min(el - 0.2, 5.0), D = 3.3;
    for (let s0 = 0.1; s0 + W <= el - 0.1 + 1e-6; s0 += 0.4) {
      const a = add(p, mul(e, s0)), b = add(p, mul(e, s0 + W));
      const q4 = [a, b, add(b, mul(nv, D)), add(a, mul(nv, D))];
      const tst = [0.05, 0.5, 0.95].flatMap((t) => [0.05, 0.5, 0.95].map((v) => add(add(a, mul(e, W * t)), mul(nv, D * v))));
      if (!tst.every(inR)) continue;
      if (doors.some((d) => { const rel = sub(d.at, a), u = dot(rel, e), v = dot(rel, nv); return u > -1.5 && u < W + 1.5 && v > -0.5 && v < D + 1.5; })) continue;
      const dAt = add(add(a, mul(e, W / 2)), mul(nv, D));
      const score = W - Math.abs(s0 + W / 2 - el / 2) * 0.1;
      if (!best || score > best.score) best = { q: q4.map(rp), door: { at: rp(dAt), dir: e, width: DOOR_W, into: rp(add(add(a, mul(e, W / 2)), mul(nv, D / 2))), kind: 'innen' }, score };
    }
  }
  if (!best) return;
  let rest: [number, number][][][] = [];
  try { rest = polygonClipping.difference([[...ring.map((p) => [p.x, p.y] as [number, number])]] as never, [[...best.q.map((p) => [p.x, p.y] as [number, number])]] as never) as never; } catch { return; }
  const outs = rest.map((P) => P[0]!.slice(0, -1).map(([x, y]) => rp({ x, y }))).sort((A, B) => Math.abs(area(B)) - Math.abs(area(A)));
  const R = outs[0];
  // der Rest bleibt Gemeinschaftsfläche mit Tafel und Sofas (≥ 40 m²), sonst kein Besprechungsraum
  if (!R || Math.abs(area(R)) < 40 || outs.slice(1).some((o) => Math.abs(area(o)) > 0.5)) return;
  r.ring = R; r.area = Math.abs(area(R));
  for (let i = furniture.length - 1; i >= 0; i--) if (pointInRing(furniture[i]!.at, best.q)) furniture.splice(i, 1);
  rooms.push({ ring: best.q, kind: 'meeting', name: 'Besprechung', unit: r.unit, workplaces: 0, area: Math.abs(area(best.q)), window: false });
  doors.push(best.door);
}

/** Länge der Kanten von A, die auf dem Rand von B liegen (abgetastet, Toleranz wie onRing). */
const touchLen = (A: readonly V[], B: readonly V[]): number => A.reduce((t, a, k) => {
  const b = A[(k + 1) % A.length]!, e = sub(b, a), l = len(e);
  return t + (l * [0.1, 0.3, 0.5, 0.7, 0.9].filter((x) => onRing(add(a, mul(e, x)), B)).length) / 5;
}, 0);

/** Ring ohne doppelte Punkte, Stacheln und Punkte auf einer Geraden. */
function cleanRing(R: V[]): V[] {
  let q = R.slice();
  for (let changed = true; changed && q.length > 3; ) {
    changed = false;
    for (let i = 0; i < q.length && q.length > 3; i++) {
      const p = q[(i + q.length - 1) % q.length]!, c = q[i]!, n = q[(i + 1) % q.length]!;
      const u = sub(c, p), v = sub(n, c);
      if (len(u) < 0.03 || Math.abs(cross(u, v)) / Math.max(1e-9, len(u) * len(v)) < 0.01) { q.splice(i, 1); changed = true; i--; }
    }
  }
  return q;
}

/** Längster gemeinsamer Abschnitt zweier Ringe als offene Tür (wie carveWideCorridors). */
function openDoorBetween(A: readonly V[], B: readonly V[]): OfficeDoor | null {
  let best: OfficeDoor | null = null, bl = 1.0;
  for (let k = 0; k < A.length; k++) {
    const a = A[k]!, b = A[(k + 1) % A.length]!, e = sub(b, a), l = len(e);
    if (l <= bl) continue;
    const ts = Array.from({ length: 41 }, (_, j) => j / 40).filter((t) => onRing(add(a, mul(e, t)), B));
    if (ts.length < 2) continue;
    const t0 = ts[0]!, t1 = ts[ts.length - 1]!, sl = (t1 - t0) * l;
    if (sl <= bl) continue;
    const u = mul(e, 1 / l), m = add(a, mul(e, (t0 + t1) / 2)), nn = { x: -u.y, y: u.x };
    const into = pointInRing(add(m, mul(nn, 0.5)), A) ? add(m, mul(nn, 0.5)) : sub(m, mul(nn, 0.5));
    best = { at: rp(m), dir: u, width: Math.min(sl - 0.2, DOOR_W), into: rp(into), kind: 'innen' }; bl = sl;
  }
  return best;
}

/**
 * Flur an der Gemeinschaftsfläche in sie aufnehmen: der Abschnitt des Flurs, an dem die Fläche anliegt (und Zwickel unter 4 m²), wird Teil
 * der Fläche. Gibt die Mittellinien der aufgenommenen Abschnitte als schmale Hindernisse zurück (Weg bleibt frei).
 */
/** offene Durchgänge zwischen Gemeinschaftsfläche und Flur (ohne Wand, kein Freiraum vor der Tür nötig) */
const OPEN_DOORS = new WeakSet<OfficeDoor>();
function mergeBands(r: OfficeRoom, rooms: OfficeRoom[], doors: OfficeDoor[]): V[][] {
  const paths: V[][] = [];
  const toPoly = (q: readonly V[]) => [[...q.map((p) => [p.x, p.y] as [number, number])]];
  const fromP = (P: [number, number][][]) => P[0]!.slice(0, -1).map(([x, y]) => rp({ x, y }));
  const neighboursBefore = new Set<OfficeRoom>();
  for (const c of [...rooms]) {
    if (c === r || c.kind !== 'corridor' || touchLen(r.ring, c.ring) < 1.0) continue;
    let piece: V[] | null = null, rest: V[] | null = null;
    try {
      if (c.area < 4) piece = c.ring;
      else {
        // Achse des Flurs: längste Kante
        let k0 = 0;
        for (let k = 1; k < c.ring.length; k++) if (len(sub(c.ring[(k + 1) % c.ring.length]!, c.ring[k]!)) > len(sub(c.ring[(k0 + 1) % c.ring.length]!, c.ring[k0]!))) k0 = k;
        const ex = unit(sub(c.ring[(k0 + 1) % c.ring.length]!, c.ring[k0]!)), ey = { x: -ex.y, y: ex.x }, o = c.ring[k0]!;
        const us = c.ring.map((p) => dot(sub(p, o), ex));
        const cu0 = Math.min(...us), cu1 = Math.max(...us);
        const on = r.ring.filter((p) => onRing(p, c.ring)).map((p) => dot(sub(p, o), ex));
        if (on.length < 2) continue;
        const a = Math.min(...on), b = Math.max(...on);
        // nur ein Endabschnitt des Flurs (sonst zerfiele er in zwei Teile)
        let lo: number, hi: number;
        if (a - cu0 < 3.5) { lo = cu0 - 1; hi = b; } else if (cu1 - b < 3.5) { lo = a; hi = cu1 + 1; } else continue;
        const slab = [add(o, add(mul(ex, lo), mul(ey, -50))), add(o, add(mul(ex, hi), mul(ey, -50))), add(o, add(mul(ex, hi), mul(ey, 50))), add(o, add(mul(ex, lo), mul(ey, 50)))];
        const I = polygonClipping.intersection(toPoly(c.ring) as never, toPoly(slab) as never) as unknown as [number, number][][][];
        const D = polygonClipping.difference(toPoly(c.ring) as never, toPoly(slab) as never) as unknown as [number, number][][][];
        if (I.length !== 1 || D.length > 1) continue;
        piece = fromP(I[0]!);
        rest = D.length ? fromP(D[0]!) : null;
        // zu kleiner Rest: der ganze Flur geht in der Fläche auf
        if (rest && (Math.abs(area(rest)) < 2 || Math.abs(area(rest)) / Math.max(0.5, cu1 - cu0 - (Math.min(hi, cu1) - Math.max(lo, cu0))) < 1.2)) { rest = null; piece = c.ring; lo = cu0; hi = cu1; }
        // Mittellinie des aufgenommenen Abschnitts
        const vs = c.ring.map((p) => dot(sub(p, o), ey)), vm = (Math.min(...vs) + Math.max(...vs)) / 2;
        const p0 = add(o, add(mul(ex, Math.max(lo, cu0)), mul(ey, vm))), p1 = add(o, add(mul(ex, Math.min(hi, cu1)), mul(ey, vm)));
        paths.push([add(p0, mul(ey, -0.05)), add(p1, mul(ey, -0.05)), add(p1, mul(ey, 0.05)), add(p0, mul(ey, 0.05))]);
      }
      const U = polygonClipping.union(toPoly(r.ring) as never, toPoly(piece) as never) as unknown as [number, number][][][];
      if (U.length !== 1 || U[0]!.length !== 1) { paths.length = Math.max(0, paths.length - (c.area < 4 ? 0 : 1)); continue; }
      // Nachbarflure des aufgenommenen Stücks merken (bekommen eine offene Tür zur Fläche)
      for (const o of rooms) if (o !== c && o !== r && o.kind === 'corridor' && touchLen(piece, o.ring) >= 1.0) neighboursBefore.add(o);
      r.ring = cleanRing(fromP(U[0]!)); r.area = Math.abs(area(r.ring));
      if (rest) { c.ring = rest; c.area = Math.abs(area(rest)); neighboursBefore.add(c); }
      else { rooms.splice(rooms.indexOf(c), 1); neighboursBefore.delete(c); }
      // Türen, die auf dem aufgenommenen Stück lagen und nun ins Leere führen, entfallen
      for (let i = doors.length - 1; i >= 0; i--) { const d = doors[i]!; if (d.kind === 'innen' && pointInRing(d.into, r.ring) && pointInRing(sub(mul(d.at, 2), d.into), r.ring)) doors.splice(i, 1); }
    } catch { continue; }
  }
  if (!paths.length && !neighboursBefore.size) return paths;
  for (const o of rooms) {
    if (o === r || o.kind !== 'corridor' || !(neighboursBefore.has(o) || touchLen(r.ring, o.ring) >= 1.0)) continue;
    if (doors.some((d) => onRing(d.at, r.ring) && onRing(d.at, o.ring))) continue;
    const d = openDoorBetween(r.ring, o.ring);
    if (d) { doors.push(d); OPEN_DOORS.add(d); }
  }
  return paths;
}

/** Pflanzkästen an den Kanten zum Weg (Flur der offenen Fläche): 1,6 m lang, je Kante verteilt, nicht vor Türen und Möbeln. */
function edgePlanters(r: OfficeRoom, rooms: readonly OfficeRoom[], furniture: OfficeFurniture[], doors: readonly OfficeDoor[]): void {
  const ring = r.ring, n = ring.length, sg = area(ring) > 0 ? 1 : -1;
  for (let k = 0; k < n; k++) {
    const p = ring[k]!, q = ring[(k + 1) % n]!, el = len(sub(q, p));
    if (el < 2.6) continue;
    const e = mul(sub(q, p), 1 / el), nv = mul({ x: -e.y, y: e.x }, sg);
    const outCorr = [0.25, 0.5, 0.75].filter((t) => rooms.some((o) => o.kind === 'corridor' && pointInRing(sub(add(p, mul(e, el * t)), mul(nv, 0.3)), o.ring))).length >= 2;
    if (!outCorr) continue;
    const W = 1.6, cnt = Math.max(1, Math.floor((el - 0.6) / 3.2));
    for (let i = 0; i < cnt; i++) {
      const c = (el * (i + 0.5)) / cnt, back = add(p, mul(e, c)), atP = add(back, mul(nv, 0.25));
      const ends = [add(atP, mul(e, -W / 2)), add(atP, mul(e, W / 2)), add(back, mul(nv, 0.45))];
      if (!ends.every((x) => pointInRing(x, ring))) continue;
      if (doors.some((d) => len(sub(d.at, back)) < W / 2 + 1.2)) continue;
      if (furniture.some((m) => ends.concat(atP).some((x) => len(sub(m.at, x)) < Math.max(m.w, m.d) / 2 + 0.3))) continue;
      furniture.push({ type: 'pflanzkasten', back: rp(add(back, mul(nv, 0.05))), at: rp(atP), rotation: r4(degOf({ x: nv.y, y: -nv.x })), w: W, d: 0.4 });
    }
  }
}

/** Teeküche an der längsten Kernwand des Raums: Zeile 2,4 m, davor 1,2 m frei, dahinter ein Stehtisch. */
function coreKitchen(r: OfficeRoom, furniture: OfficeFurniture[], coreQ: readonly V[][], doors: readonly OfficeDoor[], rooms: readonly OfficeRoom[] = []): void {
  const ring = r.ring, n = ring.length, sg = area(ring) > 0 ? 1 : -1;
  const cand: { p: V; e: V; nv: V; el: number }[] = [];
  for (let k = 0; k < n; k++) {
    const p = ring[k]!, q = ring[(k + 1) % n]!, el = len(sub(q, p));
    if (el < 2.8) continue;
    const e = mul(sub(q, p), 1 / el), nv = mul({ x: -e.y, y: e.x }, sg);
    const o = sub(add(p, mul(e, el / 2)), mul(nv, 0.4));
    if (coreQ.some((c) => pointInRing(o, c)) || rooms.some((x) => x.kind === 'meeting' && pointInRing(o, x.ring))) cand.push({ p, e, nv, el });
  }
  cand.sort((A, B) => B.el - A.el);
  const free = (pts: V[]) => pts.every((x) => pointInRing(x, ring)) && !furniture.some((m) => pts.some((x) => len(sub(m.at, x)) < Math.max(m.w, m.d) / 2 + 0.6));
  for (const c of cand) {
    const W = Math.min(2.4, c.el - 1.2);
    for (let s0 = 0.4; s0 + W <= c.el - 0.4 + 1e-6; s0 += 0.3) {
      const back = add(c.p, mul(c.e, s0 + W / 2)), atK = add(back, mul(c.nv, 0.3));
      if (doors.some((d) => len(sub(d.at, back)) < W / 2 + 1.3)) continue;
      if (!free([add(atK, mul(c.e, -W / 2)), add(atK, mul(c.e, W / 2)), add(back, mul(c.nv, 1.5))])) continue;
      const rot = r4(degOf({ x: c.nv.y, y: -c.nv.x }));
      furniture.push({ type: 'kuechenzeile', back: rp(back), at: rp(atK), rotation: rot, w: r4(W), d: 0.6 });
      const st = add(back, mul(c.nv, 0.6 + 1.2 + 0.4));
      if (free([st, add(st, mul(c.e, 0.6)), add(st, mul(c.e, -0.6))])) furniture.push({ type: 'stehtisch', back: rp(add(st, mul(c.nv, -0.4))), at: rp(st), rotation: rot, w: 1.2, d: 0.8 });
      return;
    }
  }
}

/**
 * Offene Kommunikationsflächen der Mittelzone möblieren (Nutzer 17.12.2026: „Mittelzone links möblieren bei 13,5 m“): wenig möblierte
 * Flächen bekommen Gruppen im Wechsel (Lounge, Besprechung, Treff), 0,3 m zur Raumkante, 1,3 m vor Türen frei.
 */
function furnishKombi(L: OfficeLayout): void {
  for (const r of L.rooms) {
    if (r.kind !== 'kombi' || !r.openFlow || r.area < 12) continue;
    const n = L.furniture.filter((m) => pointInRing(m.at, r.ring)).length;
    if (n >= r.area / 15) continue;
    midFurnish(r.ring, L.furniture, [], undefined, L.rooms, 0.3, L.doors);
  }
}

/**
 * Türen der WC-Anlage (Nutzer 17.12.2026: „Keine Türen auf der Rückseite der WC-Anlage“): ein Toilettenraum öffnet sich nur zu seinem
 * Vorraum, ein Vorraum hat genau einen Eingang – Türen anderer Räume, die auf der Wand der Anlage liegen, entfallen.
 */
function sanitaryDoors(L: OfficeLayout): void {
  const roomAt = (p: V) => L.rooms.find((r) => pointInRing(p, r.ring));
  const sides = (d: OfficeDoor) => { const n = sub(d.into, d.at), l = len(n) || 1; return [roomAt(add(d.at, mul(n, 0.3 / l))), roomAt(sub(d.at, mul(n, 0.3 / l)))] as const; };
  const isWc = (r?: OfficeRoom) => r?.kind === 'wc', isVor = (r?: OfficeRoom) => r?.kind === 'vorraum';
  const drop = new Set<OfficeDoor>();
  for (const d of L.doors) {
    if (d.kind !== 'innen') continue;
    const [a, b] = sides(d);
    for (const [w, o] of [[a, b], [b, a]] as const) {
      if (!isWc(w) || isVor(o) || isWc(o)) continue;
      // nur, wenn der Toilettenraum seine Tür zum Vorraum hat
      if (L.doors.some((x) => x !== d && x.kind === 'innen' && (() => { const [p, q] = sides(x); return (p === w && isVor(q)) || (q === w && isVor(p)); })())) drop.add(d);
    }
  }
  // Vorraum: ein Eingang – die Tür, die in den Vorraum führt; andere Türen nach außen entfallen
  for (const v of L.rooms.filter((r) => r.kind === 'vorraum')) {
    const outs = L.doors.filter((d) => d.kind === 'innen' && !drop.has(d) && (() => { const [p, q] = sides(d); return (p === v && !isWc(q) && !isVor(q)) || (q === v && !isWc(p) && !isVor(p)); })());
    if (outs.length < 2) continue;
    const keep = outs.find((d) => pointInRing(d.into, v.ring)) ?? outs[0]!;
    for (const d of outs) if (d !== keep) drop.add(d);
  }
  if (!drop.size) return;
  // nur Türen weglassen, ohne die kein Raum unerreichbar wird
  const sd = L.doors.map((d) => sides(d));
  const reach = (off: Set<OfficeDoor>) => {
    const seen = new Set<OfficeRoom>(L.rooms.filter((r) => r.kind === 'lobby'));
    L.doors.forEach((d, i) => { if (d.kind === 'treppenhaus') for (const x of sd[i]!) if (x) seen.add(x); });
    for (let grow = true; grow; ) {
      grow = false;
      L.doors.forEach((d, i) => {
        if (off.has(d)) return;
        const [a, b] = sd[i]!;
        if (a && b && seen.has(a) !== seen.has(b)) { seen.add(a); seen.add(b); grow = true; }
      });
    }
    return seen.size;
  };
  const base = reach(new Set()), off = new Set<OfficeDoor>();
  for (const d of drop) { off.add(d); if (reach(off) < base) off.delete(d); }
  if (off.size) L.doors.splice(0, L.doors.length, ...L.doors.filter((d) => !off.has(d)));
}

/**
 * Zwischen Flur und Schreibtischen (Nutzer 17.12.2026: „Die komischen Kreise löschen und Pflanzkästen / Regale zwischen Verkehrsfläche
 * und Schreibtische stellen“): kleine Stehtische (als bloße Scheibe gezeichnet) entfallen; vor jeder Tischreihe, deren Kopf zum Flur
 * zeigt, steht an der Flurkante ein Pflanzkasten oder Regal (0,40 m tief, im Wechsel) – die Gänge zwischen den Reihen bleiben frei.
 */
function corridorScreens(L: OfficeLayout): void {
  const discs = L.furniture.filter((m) => m.type === 'stehtisch' && Math.min(m.w, m.d) < 1.65);
  L.furniture.splice(0, L.furniture.length, ...L.furniture.filter((m) => !discs.includes(m)));
  // Raum ohne andere Möbel: Sofa oder Sideboard an die Wand, sonst bleibt der Stehtisch
  for (const r of L.rooms) {
    const had = discs.filter((m) => pointInRing(m.at, r.ring));
    if (!had.length || L.furniture.some((m) => pointInRing(m.at, r.ring))) continue;
    if (!placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'sofa', 2.0, 0.85, 0.8) && !placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'sideboard', 1.2, 0.45, 0.6)) L.furniture.push(had[0]!);
  }
  const halls = L.rooms.filter((r) => r.kind === 'corridor');
  if (!halls.length) return;
  const boxOf = (m: OfficeFurniture) => { const a = (m.rotation * Math.PI) / 180, u = { x: Math.cos(a), y: Math.sin(a) }, v = { x: -u.y, y: u.x }; return [-1, 1].flatMap((i) => [-1, 1].map((j) => add(m.at, add(mul(u, (i * m.w) / 2), mul(v, (j * m.d) / 2))))); };
  let turn = 0;
  for (const r of L.rooms) {
    if (r.kind !== 'open' || !r.workplaces) continue;
    const inR = L.furniture.filter((m) => pointInRing(m.at, r.ring));
    const n = r.ring.length;
    for (let k = 0; k < n; k++) {
      const a = r.ring[k]!, b = r.ring[(k + 1) % n]!, El = len(sub(b, a));
      if (El < 1.5) continue;
      const e = mul(sub(b, a), 1 / El);
      const mid = mul(add(a, b), 0.5);
      const nn = pointInRing(add(mid, { x: -e.y * 0.3, y: e.x * 0.3 }), r.ring) ? { x: -e.y, y: e.x } : { x: e.y, y: -e.x };
      // Flurkante: dahinter liegt über die Länge ein Flur
      const hits = [0.2, 0.5, 0.8].filter((t) => { const p = sub(add(a, mul(e, t * El)), mul(nn, 0.3)); return halls.some((h) => pointInRing(p, h.ring)); }).length;
      if (hits < 2) continue;
      const span = (m: OfficeFurniture) => { const cs = boxOf(m); const ts = cs.map((p) => dot(sub(p, a), e)), ss = cs.map((p) => dot(sub(p, a), nn)); return { t0: Math.min(...ts), t1: Math.max(...ts), s: Math.min(...ss) }; };
      // Köpfe der Tischreihen nahe der Kante
      const iv: [number, number][] = [];
      for (const m of inR) {
        if (m.type !== 'schreibtisch') continue;
        const q = span(m);
        if (q.s < 0.5 || q.s > 2.4 || q.t1 < 0.3 || q.t0 > El - 0.3) continue;
        const o = iv.find(([x0, x1]) => q.t0 < x1 + 0.2 && q.t1 > x0 - 0.2);
        if (o) { o[0] = Math.min(o[0], q.t0); o[1] = Math.max(o[1], q.t1); } else iv.push([q.t0, q.t1]);
      }
      for (const [x0, x1] of iv) {
        // über die Reihe samt Stühlen (je 0,45 m), mindestens 0,9 m Gang zur nächsten Reihe
        const t0 = Math.max(0.3, x0 - 0.45), t1 = Math.min(El - 0.3, x1 + 0.45), w = t1 - t0;
        if (w < 0.8) continue;
        // nichts anderes (Stühle, Regale) in diesem Streifen, keine Tür davor
        if (inR.some((m) => m.type !== 'schreibtisch' && (() => { const q = span(m); return q.t1 > t0 && q.t0 < t1 && q.s < 0.9; })())) continue;
        if (L.doors.some((d) => { const t = dot(sub(d.at, a), e), sv = dot(sub(d.at, a), nn); return t > t0 - 1 && t < t1 + 1 && Math.abs(sv) < 1.2; })) continue;
        const tm = (t0 + t1) / 2, back = add(add(a, mul(e, tm)), mul(nn, 0.05));
        const dirX = { x: nn.y, y: -nn.x }; // dep = links von dir = nn
        const piece: OfficeFurniture = { type: turn % 2 === 0 ? 'pflanzkasten' : 'regal', back: rp(back), rotation: r4(degOf(dirX)), w: r4(w), d: 0.4, at: rp(add(back, mul(nn, 0.2))) };
        if (!boxOf({ ...piece, w: w - 0.1, d: 0.3 }).every((p) => pointInRing(p, r.ring))) continue;
        L.furniture.push(piece);
        turn++;
      }
    }
  }
}

/**
 * WC-Anlage und Teeküche je Bürogeschoss (ASR A4.1; unabhängige Prüfungen 16.12.2026: Vieleck-Zentralkern mit einem WC für 56 Plätze,
 * Rund Ø 40 ohne WC, neun Formen ohne Teeküche, Hochhausgeschosse nur Kern und Büros): fehlt etwas, wird es aus dem Arbeitsraum am Flur
 * abgeteilt, der einem Kern (Schacht) am nächsten liegt – über die Raumtiefe bis 5,5 m, Türen zum Flur. WCs im Kern zählen mit.
 */
function floorAmenities(out: Map<number, OfficeLayout>, meshDatas: readonly MeshLike[], floor: number): void {
  const all = [...out.values()];
  const persons = all.reduce((t, L) => t + L.workplaces, 0);
  if (persons < 1) return;
  const wcHave = all.reduce((t, L) => t + L.rooms.filter((r) => r.kind === 'wc').length + (L.coreFits ?? []).reduce((u, f) => u + f.items.filter((i) => i.kind === 'wc').length, 0), 0);
  const kitchenHave = all.some((L) => L.rooms.some((r) => r.kind === 'kitchen'));
  // ASR A4.1: bis 9 Beschäftigte ein gemeinsamer Toilettenraum, darüber getrennt (Damen/Herren); Teeküche ab 10 Personen
  const wcNeed = persons > 9 ? 2 : 1;
  const queue: [OfficeRoomKind, string, number][] = [];
  if (wcHave < wcNeed) {
    if (wcNeed === 1) queue.push(['wc', 'WC', 2.4]);
    else if (wcHave === 0) queue.push(['wc', 'WC D', 2.4], ['wc', 'WC H', 2.4]);
    else queue.push(['wc', 'WC H', 2.4]);
  }
  if (!kitchenHave && persons >= 10) {
    // Kombizone (gemeinsame Fläche ohne Arbeitsplatz) trägt die Teeküche: Küchenzeile an ihrer Wand statt eines abgeteilten Raums
    // nicht die Fläche vor einem Kern, in die eine Treppenhaustür führt (Kerntür nie in die Teeküche)
    const kz = all.flatMap((L) => L.rooms.filter((r) => r.kind === 'kombi' && r.area >= 8 && !r.workplaces && !L.doors.some((d) => d.kind === 'treppenhaus' && pointInRing(d.into, r.ring))).map((r) => ({ L, r }))).sort((a, b) => b.r.area - a.r.area)[0];
    if (kz && (placeAlongWalls(kz.r.ring, kz.L.furniture, kz.L.doors, kz.L.windows, 'kuechenzeile', 2.4, 0.6, 1.2) || placeAlongWalls(kz.r.ring, kz.L.furniture, kz.L.doors, kz.L.windows, 'kuechenzeile', 1.8, 0.6, 1.0))) {
      kz.r.kind = 'kitchen'; kz.r.name = 'Teeküche';
    } else queue.push(['kitchen', 'Teeküche', 2.6]);
  }
  if (!queue.length) return;
  const coreCs = officeZonesOf(meshDatas, floor).cores.map((c) => centroid(c));
  if (!coreCs.length) return;
  const dedupe = (r: readonly V[]) => r.filter((p, j) => len(sub(p, r[(j + 1) % r.length]!)) > 0.05);
  type Cand = { L: OfficeLayout; r: OfficeRoom; ring: V[]; A: V; e: V; nrm: V; Lin: number; depth: number; d: number; inner?: boolean };
  const cands: Cand[] = [];
  const halls = all.flatMap((L) => L.rooms.filter((x) => x.kind === 'corridor'));
  const coreRings = officeZonesOf(meshDatas, floor).cores;
  // Eckfelder geknickter Flügel tragen keine WC-Anlage und keine Teeküche (Nutzer 17.12.2026)
  const cornerQ = officeZonesOf(meshDatas, floor).zones.filter((z) => z.corner).map((z) => z.quad);
  // Open Space ohne Flur (Punkthaus, Vieleck): die Kante am Kern – die neuen Räume öffnen sich dann in den Restraum
  for (const inner of [false, true]) {
  if (cands.length) break;
  for (const L of all) {
    for (const r of L.rooms) {
      if (!['open', 'double', 'single', 'kombi', 'meeting'].includes(r.kind)) continue;
      const ring = dedupe(r.ring);
      if (ring.length < 3) continue;
      const c = centroid(ring);
      if (cornerQ.some((q) => pointInRing(c, q))) continue;
      // Flurkante: dahinter (0,3 m) liegt ein Flur dieses Abschnitts; die dem nächsten Kern nächste
      let bestK = -1, bd = Infinity;
      ring.forEach((p, k) => {
        const q = ring[(k + 1) % ring.length]!;
        // Zelle ganz umwidmen genügt eine Türbreite an der Flurkante (Vieleck: Trapezzellen mit 1,9-m-Flurkante)
        if (len(sub(q, p)) < (r.area <= 30 ? 1.1 : 2.3)) return;
        const e0 = unit(sub(q, p)), m = mul(add(p, q), 0.5);
        const o = [add(m, { x: e0.y * 0.3, y: -e0.x * 0.3 }), add(m, { x: -e0.y * 0.3, y: e0.x * 0.3 })].find((x) => !pointInRing(x, ring));
        if (!o || !(inner ? coreRings.some((h) => pointInRing(o, h)) : halls.some((h) => pointInRing(o, h.ring)))) return;
        const d = Math.min(...coreCs.map((cc) => Math.max(len(sub(p, cc)), len(sub(q, cc)))));
        if (d < bd) { bd = d; bestK = k; }
      });
      if (bestK < 0) continue;
      const A = ring[bestK]!, B = ring[(bestK + 1) % ring.length]!;
      const e = unit(sub(B, A));
      let nrm = { x: -e.y, y: e.x };
      if (dot(sub(c, A), nrm) < 0) nrm = mul(nrm, -1);
      const depth = Math.max(...ring.map((p) => dot(sub(p, A), nrm)));
      if (depth < (inner ? 5.0 : 2.0)) continue;
      cands.push({ L, r, ring, A, e, nrm, Lin: len(sub(B, A)), depth, d: bd, ...(inner ? { inner } : {}) });
    }
  }
  }
  cands.sort((a, b) => a.d - b.d);
  let unitNo = Math.max(...all.flatMap((x) => x.rooms.map((y) => y.unit))) + 1;
  const furnish = (L: OfficeLayout, ring: V[], kind: OfficeRoomKind) => {
    if (kind === 'wc') {
      placeAlongWalls(ring, L.furniture, L.doors, L.windows, 'wc', 0.4, 0.7, 0.6);
      placeAlongWalls(ring, L.furniture, L.doors, L.windows, 'wc', 0.4, 0.7, 0.6);
      placeAlongWalls(ring, L.furniture, L.doors, L.windows, 'waschtisch', 0.6, 0.45, 0.6);
    } else placeAlongWalls(ring, L.furniture, L.doors, L.windows, 'kuechenzeile', 2.4, 0.6, 1.2) || placeAlongWalls(ring, L.furniture, L.doors, L.windows, 'kuechenzeile', 1.8, 0.6, 1.0);
  };
  const clear = (L: OfficeLayout, r: OfficeRoom, region: readonly V[]) => {
    for (let i = L.furniture.length - 1; i >= 0; i--) {
      const m = L.furniture[i]!;
      if (!pointInRing(m.at, region)) continue;
      if (m.type === 'schreibtisch' && r.workplaces > 0) { r.workplaces--; L.workplaces--; }
      L.furniture.splice(i, 1);
    }
  };
  const biggest = (mp: ReturnType<typeof polygonClipping.intersection>): V[] | null => {
    let best: V[] | null = null, ba = 0;
    for (const poly of mp) { const ring = poly[0]!.slice(0, -1).map(([x, y]) => ({ x, y })); const a = area(ring); if (a > ba) { ba = a; best = ring; } }
    return best && ba > 1 ? best.map(rp) : null;
  };
  const toPc = (r: readonly V[]): [number, number][][] => [[...r, r[0]!].map((p) => [p.x, p.y] as [number, number])];
  for (const c of cands) {
    if (!queue.length) break;
    const { L, r } = c;
    // kleine Zelle (≤ 30 m²) bzw. Flurkante zu kurz für einen Streifen (Siebeneck Ø 30: 30,1 m² bei 2,3–4,1 m Kante): ganz umwidmen
    if (r.area <= 30 || (r.area <= 40 && c.Lin < queue[0]![2] + 1.8)) {
      const [kind, name] = queue.shift()!;
      clear(L, r, r.ring);
      L.workplaces -= r.workplaces;
      r.workplaces = 0; r.kind = kind; r.name = name;
      furnish(L, r.ring, kind);
      continue;
    }
    // großer Raum: Streifen an der Kernseite abteilen (Tiefe ≤ 5,5 m), mindestens 1,8 m Kante bleibt dem Raum für die Tür
    const D = c.inner ? Math.min(3.0, c.depth - 2.0) : Math.min(c.depth, 5.5);
    const strip = (t0: number, t1: number): V[] => [add(c.A, mul(c.e, t0)), add(c.A, mul(c.e, t1)), add(add(c.A, mul(c.e, t1)), mul(c.nrm, D)), add(add(c.A, mul(c.e, t0)), mul(c.nrm, D))].map((p, j) => (j < 2 ? add(p, mul(c.nrm, -0.5)) : p));
    let t = 0;
    const made: [OfficeRoomKind, string, V[]][] = [];
    while (queue.length && t + queue[0]![2] <= c.Lin - 1.8) {
      const [kind, name, w] = queue.shift()!;
      // polygon-clipping scheitert selten an fast entarteten Ringen (Rundbau Ø 30): dann keine Abteilung, kein Abbruch des Grundrisses
      let piece: V[] | null = null;
      try { piece = biggest(polygonClipping.intersection(toPc(c.ring), toPc(strip(t, t + w)))); } catch { piece = null; }
      if (!piece) break;
      made.push([kind, name, piece]);
      t += w;
    }
    if (!made.length) continue;
    const cut = strip(0, t);
    let rest: V[] | null = null;
    try { rest = biggest(polygonClipping.difference(toPc(c.ring), toPc(cut))); } catch { rest = null; }
    if (!rest) continue;
    clear(L, r, cut);
    for (let i = L.doors.length - 1; i >= 0; i--) if (pointInRing(L.doors[i]!.at, cut.map((p, j) => (j < 2 ? add(p, mul(c.nrm, -0.3)) : p))) && !pointInRing(L.doors[i]!.at, rest)) L.doors.splice(i, 1);
    r.ring = rest; r.area = r4(area(rest));
    // Tür des verbleibenden Raums auf der Kernkante hinter den neuen Räumen
    const dAt = add(c.A, mul(c.e, t + 0.9));
    if (!c.inner && !L.doors.some((d) => len(sub(d.at, dAt)) < 1.2)) L.doors.push({ at: rp(dAt), dir: c.e, width: DOOR_W, into: rp(add(dAt, mul(c.nrm, 0.6))), kind: 'innen' });
    let t0 = 0;
    for (const [kind, name, piece] of made) {
      const w = kind === 'kitchen' ? 2.6 : 2.4;
      L.rooms.push({ ring: piece, kind, unit: unitNo++, workplaces: 0, area: r4(area(piece)), window: D >= c.depth - 0.2 && r.window, name });
      // Tür zum Flur an der Kernkante bzw. (ohne Flur) in den Restraum an der Innenkante
      const dm = add(add(c.A, mul(c.e, t0 + w / 2)), mul(c.nrm, c.inner ? D : 0));
      L.doors.push({ at: rp(dm), dir: c.e, width: DOOR_W, into: rp(add(dm, mul(c.nrm, c.inner ? 0.6 : 0.6))), kind: 'innen' });
      const s0 = add(c.A, mul(c.e, t0 + w));
      L.walls.push({ a: rp(s0), b: rp(add(s0, mul(c.nrm, D))), t: INNER_WALL, kind: 'innen' });
      furnish(L, piece, kind);
      t0 += w;
    }
    if (D < c.depth - 0.2) L.walls.push({ a: rp(add(c.A, mul(c.nrm, D))), b: rp(add(add(c.A, mul(c.e, t)), mul(c.nrm, D))), t: INNER_WALL, kind: 'innen' });
  }
  // Möbel, die über die neuen Wände ragen (Tisch halb im Streifen): einrücken oder entfallen – Arbeitsplätze neu zählen
  for (const L of all) {
    fitFurniture(L.rooms, L.furniture);
    L.workplaces = L.rooms.reduce((t, r) => t + r.workplaces, 0);
  }
  // Rest ohne Arbeitsplatz (Tische lagen im abgeteilten Streifen): Lager bzw. Besprechung
  for (const L of all)
    for (const r of L.rooms) {
      if (r.plain || r.workplaces || !['single', 'double', 'open', 'kombi'].includes(r.kind) || L.furniture.some((m) => pointInRing(m.at, r.ring))) continue;
      if (r.area < 12) { r.kind = 'storage'; r.name = 'Lager'; placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'regal', 1.2, 0.4, 0.8); }
      else { r.kind = 'meeting'; r.name = 'Besprechung'; placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'konferenztisch', 2.4, 2.3, 1.0) || placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'regal', 1.2, 0.4, 0.8); }
    }
}

/**
 * Flügel eines Bürogebäudes für den Ausbau je Flügel (Dok. 121 Blockrand): Himmelsrichtung im Objektsystem, Richtung in Grad und
 * Nutzfläche der Arbeitszonen im ersten Bürogeschoss, im Uhrzeigersinn ab Norden.
 */
export function officeWings(meshDatas: readonly MeshLike[]): { wing: string; angle: number; area: number }[] {
  const floors = [...new Set(meshDatas.filter((m) => m.properties.type === 'room' && m.properties.officeForm).map((m) => m.properties.floorIndex))].sort((a, b) => a - b);
  const floor = floors.find((f) => f > 0) ?? floors[0];
  if (floor === undefined) return [];
  const zones = officeZonesOf(meshDatas, floor).zones.filter((z) => z.kind === 'Work');
  const centre = zonesCentre(zones);
  const out = new Map<string, { wing: string; angle: number; area: number }>();
  for (const z of zones) {
    const w = officeWingOf(z, centre);
    if (!w) continue;
    const r = out.get(w) ?? { wing: w, angle: WINGS.indexOf(w as (typeof WINGS)[number]) * 45, area: 0 };
    r.area += Math.abs(area(z.quad));
    out.set(w, r);
  }
  return [...out.values()].sort((a, b) => ((90 - a.angle + 360) % 360) - ((90 - b.angle + 360) % 360));
}

/** längste zulässige Länge eines Rauchabschnitts im notwendigen Flur (MBO §36 Abs. 4 Satz 2: „sollen nicht länger als 30 m sein“) */
export const SMOKE_SECTION_MAX = 30;

/**
 * Rauchabschnitte (Dok. 123 §2, 15.12.2026): rechteckige Flurflächen über 30 m werden in gleich lange Abschnitte geteilt; an jeder
 * Teilung sitzt eine zweiflügelige Rauchschutztür über die Flurbreite (abzüglich 20 cm Zarge je Seite). Die Teilung weicht Zimmertüren
 * an den Flurwänden aus. Vorher werden Flurstücke in einer Flucht (gleiche Breite, gemeinsame Stirnkante) zu einer Fläche vereinigt – sonst
 * stünden an den Zonengrenzen Wände ohne Tür quer im Flur. Indizes in `findings` werden nachgeführt.
 */
export function smokeSections(rooms: OfficeRoom[], doors: OfficeDoor[], findings?: OfficeRoomFinding[]): void {
  mergeLobby(rooms, findings);
  mergeCorridors(rooms, findings);
  // Flurstücke verschiedener Nutzungseinheiten in einer Flucht: die Wand an der Stirnkante bekommt eine Rauchschutztür (Abschnittsgrenze)
  joinCorridors(rooms, doors);
  const n0 = rooms.length;
  for (let i = 0; i < n0; i++) {
    const r = rooms[i]!;
    if (r.kind !== 'corridor' || r.ring.length !== 4) continue;
    const q = r.ring;
    const e0 = sub(q[1]!, q[0]!), e1 = sub(q[2]!, q[1]!);
    // Rechteck?
    if (Math.abs(dot(e0, e1)) > 0.05 * len(e0) * len(e1)) continue;
    const [a, ex, L, ey, W] = len(e0) >= len(e1) ? [q[0]!, unit(e0), len(e0), e1, len(e1)] as const : [q[1]!, unit(e1), len(e1), mul(e0, -1), len(e0)] as const;
    const eyU = unit(ey);
    if (L <= SMOKE_SECTION_MAX + 1e-6 || W < 1.2) continue;
    const n = Math.ceil(L / SMOKE_SECTION_MAX);
    // Türen an den Längswänden (Lage längs des Flurs)
    const busy = doors.flatMap((d) => {
      const rel = sub(d.at, a);
      const u = dot(rel, ex), v = dot(rel, eyU);
      return u > -0.5 && u < L + 0.5 && v > -0.3 && v < W + 0.3 ? [[u - d.width / 2 - 0.3, u + d.width / 2 + 0.3] as const] : [];
    });
    const cuts: number[] = [];
    for (let k = 1; k < n; k++) {
      const ideal = (L * k) / n;
      let best = ideal;
      for (let s = 0; s <= 4; s += 0.1) {
        const c = [ideal - s, ideal + s].find((u) => !busy.some(([x0, x1]) => u > x0 && u < x1));
        if (c !== undefined) { best = c; break; }
      }
      cuts.push(best);
    }
    // Abschnitt darf durch das Ausweichen höchstens 2 m über 30 m kommen
    const parts = [0, ...cuts, L];
    if (parts.some((u, k) => k > 0 && u - parts[k - 1]! > SMOKE_SECTION_MAX + 2)) continue;
    const ring = (u0: number, u1: number) => [add(a, mul(ex, u0)), add(a, mul(ex, u1)), add(add(a, mul(ex, u1)), ey), add(add(a, mul(ex, u0)), ey)];
    const pieces = parts.slice(1).map((u1, k) => ring(parts[k]!, u1));
    const area = (pq: V[]) => Math.round(Math.abs(pq.reduce((s2, p, j) => s2 + cross(p, pq[(j + 1) % 4]!), 0) / 2) * 1e4) / 1e4;
    rooms[i] = { ...r, ring: pieces[0]!, area: area(pieces[0]!) };
    for (const pq of pieces.slice(1)) rooms.push({ ...r, ring: pq, area: area(pq) });
    for (const u of cuts) {
      const at = add(add(a, mul(ex, u)), mul(eyU, W / 2));
      doors.push({ at, dir: eyU, width: Math.round(Math.min(2.0, W - 0.4) * 100) / 100, into: add(at, mul(ex, 0.6)), kind: 'innen', smoke: true });
    }
  }
}

/**
 * Vorraum am Vieleck-Zentralkern (Stücke je Kante, building.ts coreGapQuads): anstoßende Stücke zu einer Fläche vereinigen – ein Raum
 * „Flur“ statt zwölf; ein Stück, das den Ring um den Kern schlösse (Vereinigung mit Loch), bleibt eigen
 */
function mergeLobby(rooms: OfficeRoom[], findings?: OfficeRoomFinding[]): void {
  let map = rooms.map((_, i) => i);
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < rooms.length; i++) {
      const A = rooms[i]!;
      if (A.kind !== 'corridor' || A.unit % 1000 !== CORE_LOBBY_UNIT) continue;
      for (let j = 0; j < rooms.length; j++) {
        const B = rooms[j]!;
        if (j === i || B.kind !== 'corridor' || B.unit !== A.unit) continue;
        // Vereinigung als ein Vieleck ohne Loch (T-Stöße und Teilkanten eingeschlossen); Berührung nur im Punkt → zwei Teile, bleibt
        const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4] as [number, number])];
        let u: [number, number][][][];
        try { u = polygonClipping.union(PQ(A.ring), PQ(B.ring)); } catch { continue; }
        if (u.length !== 1 || u[0]!.length !== 1) continue;
        // kollineare Zwischenpunkte entfernen
        const raw = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
        const ring = raw.filter((p, t) => { const a0 = raw[(t + raw.length - 1) % raw.length]!, a1 = raw[(t + 1) % raw.length]!; return Math.abs((p.x - a0.x) * (a1.y - p.y) - (p.y - a0.y) * (a1.x - p.x)) > 1e-4; });
        rooms[i] = { ...A, ring, area: Math.round((A.area + B.area) * 1e4) / 1e4 };
        rooms.splice(j, 1);
        map = map.map((x) => (x === j ? (j < i ? i - 1 : i) : x > j ? x - 1 : x));
        changed = true;
        break outer;
      }
    }
  }
  if (findings) for (const f of findings) f.room = map[f.room] ?? f.room;
}

/** Flurrechtecke in einer Flucht vereinigen (Zonengrenzen quer zum Flur); `findings[].room` wird auf die neuen Indizes umgeschrieben */
function mergeCorridors(rooms: OfficeRoom[], findings?: OfficeRoomFinding[]): void {
  const rect = (r: OfficeRoom) => {
    if (r.kind !== 'corridor' || r.ring.length !== 4) return null;
    const q = r.ring, e0 = sub(q[1]!, q[0]!), e1 = sub(q[2]!, q[1]!);
    if (Math.abs(dot(e0, e1)) > 0.02 * len(e0) * len(e1)) return null;
    const ex = len(e0) >= len(e1) ? unit(e0) : unit(e1);
    const ey = { x: -ex.y, y: ex.x };
    const us = q.map((p) => dot(p, ex)), vs = q.map((p) => dot(p, ey));
    return { ex, ey, u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
  };
  let map = rooms.map((_, i) => i);
  for (let changed = true; changed; ) {
    changed = false;
    outer: for (let i = 0; i < rooms.length; i++) {
      const a = rect(rooms[i]!);
      if (!a) continue;
      for (let j = i + 1; j < rooms.length; j++) {
        if (rooms[j]!.unit !== rooms[i]!.unit) continue;
        const b0 = rect(rooms[j]!);
        if (!b0) continue;
        // in a's Rahmen ausdrücken
        const us = rooms[j]!.ring.map((p) => dot(p, a.ex)), vs = rooms[j]!.ring.map((p) => dot(p, a.ey));
        const b = { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
        if (Math.abs(b.v0 - a.v0) > 0.05 || Math.abs(b.v1 - a.v1) > 0.05) continue;
        if (Math.abs(b.u0 - a.u1) > 0.05 && Math.abs(a.u0 - b.u1) > 0.05) continue;
        // nur gleich gerichtete Flure (b längs in a's Richtung)
        if (Math.abs(dot(b0.ex, a.ex)) < 0.99) continue;
        const u0 = Math.min(a.u0, b.u0), u1 = Math.max(a.u1, b.u1), v0 = Math.min(a.v0, b.v0), v1 = Math.max(a.v1, b.v1);
        const P2 = (u: number, v: number) => add(mul(a.ex, u), mul(a.ey, v));
        const ring = [P2(u0, v0), P2(u1, v0), P2(u1, v1), P2(u0, v1)];
        const area = Math.round((u1 - u0) * (v1 - v0) * 1e4) / 1e4;
        rooms[i] = { ...rooms[i]!, ring, area };
        rooms.splice(j, 1);
        map = map.map((k) => (k === j ? i : k > j ? k - 1 : k));
        changed = true;
        break outer;
      }
    }
  }
  if (findings) for (const f of findings) f.room = map[f.room] ?? f.room;
}

/** Stirnkanten zwischen zwei Flurrechtecken in einer Flucht: Tür über die Flurbreite, falls dort noch keine sitzt */
function joinCorridors(rooms: readonly OfficeRoom[], doors: OfficeDoor[]): void {
  const cs = rooms.filter((r) => r.kind === 'corridor' && r.ring.length === 4);
  const done = new Set<OfficeRoom>();
  for (let i = 0; i < cs.length; i++)
    for (let j = i + 1; j < cs.length; j++) {
      // Vorraum am Vieleck-Zentralkern: offen zu sich selbst und zum Ringflur
      if (cs[i]!.unit % 1000 === CORE_LOBBY_UNIT || cs[j]!.unit % 1000 === CORE_LOBBY_UNIT) continue;
      if (done.has(cs[i]!) || done.has(cs[j]!)) continue;
      const A = cs[i]!.ring, B = cs[j]!.ring;
      for (let k = 0; k < 4; k++) {
        const p0 = A[k]!, p1 = A[(k + 1) % 4]!;
        const L = len(sub(p1, p0));
        if (L < 1.2) continue;
        // kurze Kante von A (Stirn): die Nachbarkanten sind länger
        const side = len(sub(A[(k + 2) % 4]!, p1));
        if (side < L) continue;
        const hit = B.some((q0, m) => {
          const q1 = B[(m + 1) % 4]!;
          return (len(sub(q0, p0)) < 0.05 && len(sub(q1, p1)) < 0.05) || (len(sub(q0, p1)) < 0.05 && len(sub(q1, p0)) < 0.05);
        });
        if (!hit) continue;
        const e = mul(sub(p1, p0), 1 / L);
        const inA = mul(add(add(A[0]!, A[1]!), add(A[2]!, A[3]!)), 0.25);
        // schräge Fuge (Gehrung am Knick, Nutzer 17.12.2026: „Flurtüren immer rechtwinklig zu Fluränden, nicht 45° in der Ecke“): die
        // Fuge rückt in den geraden Teil von A, rechtwinklig zum Flur; der Zwickel bis zur Gehrung geht an B
        const ax = unit(sub(A[(k + 2) % 4]!, p1));
        if (Math.abs(dot(ax, e)) > 0.05) {
          const fx = mul(ax, -1);
          const u0 = dot(sub(p0, p1), ax), u1 = 0;
          const uc = Math.max(u0, u1) + 0.05;
          const lineP = add(p1, mul(ax, uc));
          const nrm = { x: -ax.y, y: ax.x };
          // A rechts der Schnittlinie (in Richtung ax) behalten, Zwickel links davon
          const big = 1e3;
          const keep = [add(lineP, mul(nrm, -big)), add(add(lineP, mul(nrm, -big)), mul(ax, big)), add(add(lineP, mul(nrm, big)), mul(ax, big)), add(lineP, mul(nrm, big))];
          const r4p = (q: V): V => ({ x: Math.round(q.x * 1e4) / 1e4, y: Math.round(q.y * 1e4) / 1e4 });
          const ccwR = (r: V[]) => (r.reduce((t, q, m2) => t + cross(q, r[(m2 + 1) % r.length]!), 0) < 0 ? [...r].reverse() : r);
          const A2 = clipPolygon(ccwR([...A]), ccwR(keep));
          if (A2.length < 3) continue;
          const ring = (r: readonly V[]) => [[...r.map((q) => [q.x, q.y] as [number, number]), [r[0]!.x, r[0]!.y] as [number, number]]];
          // Zwickel = A ohne A2 (konvex: A beschnitten auf die Gegenseite der Linie)
          const away = [add(lineP, mul(nrm, big)), add(add(lineP, mul(nrm, big)), mul(ax, -big)), add(add(lineP, mul(nrm, -big)), mul(ax, -big)), add(lineP, mul(nrm, -big))];
          const wedgeR = clipPolygon(ccwR([...A]), ccwR(away));
          let B2: ReturnType<typeof polygonClipping.union> = [];
          try { B2 = wedgeR.length >= 3 ? polygonClipping.union(ring(B.map(r4p)) as never, ring(wedgeR.map(r4p)) as never) : []; } catch { B2 = []; }
          if (B2.length !== 1 || B2[0]!.length !== 1) continue;
          const A2r = A2.map((q) => ({ x: Math.round(q.x * 1e4) / 1e4, y: Math.round(q.y * 1e4) / 1e4 }));
          const B2r = B2[0]![0]!.slice(0, -1).map(([x, y]) => ({ x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 }));
          const areaR = (r: readonly V[]) => Math.round(Math.abs(r.reduce((t, q, m2) => t + cross(q, r[(m2 + 1) % r.length]!), 0) / 2) * 1e4) / 1e4;
          cs[i]!.ring = A2r; cs[i]!.area = areaR(A2r);
          cs[j]!.ring = B2r; cs[j]!.area = areaR(B2r);
          done.add(cs[i]!); done.add(cs[j]!);
          // Tür auf der neuen Fuge (Schnitt der Linie mit A), rechtwinklig zum Flur
          const ws = A2r.filter((q) => Math.abs(dot(sub(q, lineP), ax)) < 0.02);
          if (ws.length < 2) break;
          const vs = ws.map((q) => dot(sub(q, lineP), nrm));
          const W = Math.max(...vs) - Math.min(...vs);
          const mid2 = add(lineP, mul(nrm, (Math.max(...vs) + Math.min(...vs)) / 2));
          if (!doors.some((d) => len(sub(d.at, mid2)) < 0.5) && W >= 1.2)
            doors.push({ at: mid2, dir: nrm, width: Math.round(Math.min(2.0, W - 0.4) * 100) / 100, into: add(mid2, mul(fx, -0.6)), kind: 'innen', smoke: true });
          break;
        }
        const mid = mul(add(p0, p1), 0.5);
        if (doors.some((d) => len(sub(d.at, mid)) < 0.5)) continue;
        doors.push({ at: mid, dir: e, width: Math.round(Math.min(2.0, L - 0.4) * 100) / 100, into: add(mid, mul(unit(sub(inA, mid)), 0.6)), kind: 'innen', smoke: true });
      }
    }
}

/**
 * Möbel ganz im eigenen Raum (schräge Stirn, beschnittene Räume, 15.12.2026): ragt ein Möbel über den Raum hinaus, rückt es längs seiner
 * Wand nach innen (bis 3 m, ohne ein anderes Möbel zu treffen); passt es nirgends, entfällt es – ein Schreibtisch nimmt seinen Arbeitsplatz mit.
 */
export function fitFurniture(rooms: OfficeRoom[], furniture: OfficeFurniture[]): void {
  const corners = (x: OfficeFurniture, du = 0) => {
    const rad = (x.rotation * Math.PI) / 180, e = { x: Math.cos(rad), y: Math.sin(rad) }, l = { x: -Math.sin(rad), y: Math.cos(rad) };
    const b = add(x.back, mul(e, du));
    const h = x.w / 2 - 0.02, d = Math.max(0.02, x.d - 0.02);
    return [add(b, mul(e, -h)), add(b, mul(e, h)), add(add(b, mul(e, h)), mul(l, d)), add(add(b, mul(e, -h)), mul(l, d))].map((p) => add(p, mul(l, 0.01)));
  };
  const inside = (ring: readonly V[], ps: V[]) => ps.every((p) => pointInRing(p, ring));
  /** Stuhl eines entfallenen Tischs (vor der Tischkante, ≤ 1,2 m) */
  const chairs = new Set<OfficeFurniture>();
  for (let i = furniture.length - 1; i >= 0; i--) {
    const x = furniture[i]!;
    const cs0 = corners(x);
    if (FREE_STANDING.has(x)) continue;
    const host = rooms.find((r) => pointInRing(x.at, r.ring)) ?? rooms.find((r) => pointInRing(x.back, r.ring)) ?? rooms.reduce<OfficeRoom | null>((best, r) => (cs0.filter((p) => pointInRing(p, r.ring)).length > (best ? cs0.filter((p) => pointInRing(p, best.ring)).length : 0) ? r : best), null);
    if (!host) { furniture.splice(i, 1); continue; }
    // Möbel im Flur (Rettungsweg frei, MBO §36): entfällt; ein Schreibtisch nimmt den Platz des Raums mit, aus dem er stammt
    if (host.kind === 'corridor') {
      furniture.splice(i, 1);
      if (x.type === 'schreibtisch') chairOf(x);
      if (x.type === 'schreibtisch') { const src = rooms.filter((r) => r.workplaces > 0 && r.kind !== 'open').sort((a, b) => len(sub(centroid(a.ring), x.at)) - len(sub(centroid(b.ring), x.at)))[0]; if (src) src.workplaces--; }
      continue;
    }
    if (inside(host.ring, corners(x))) continue;
    const rad = (x.rotation * Math.PI) / 180, e = { x: Math.cos(rad), y: Math.sin(rad) };
    let moved = false;
    for (let s2 = 0.1; s2 <= 3 && !moved; s2 += 0.1)
      for (const du of [s2, -s2]) {
        const cs = corners(x, du);
        if (!inside(host.ring, cs)) continue;
        const mid = mul(add(cs[0]!, cs[2]!), 0.5);
        if (furniture.some((o, j) => j !== i && pointInRing(mid, corners(o)))) continue;
        furniture[i] = { ...x, back: rp(add(x.back, mul(e, du))), at: rp(add(x.at, mul(e, du))) };
        moved = true;
        break;
      }
    if (moved) continue;
    furniture.splice(i, 1);
    if (x.type === 'schreibtisch') chairOf(x);
    if (x.type === 'schreibtisch' && host.workplaces > 0) host.workplaces--;
  }
  for (let i = furniture.length - 1; i >= 0; i--) if (chairs.has(furniture[i]!)) furniture.splice(i, 1);
  function chairOf(x: OfficeFurniture): void {
    const c = furniture.filter((o) => o.type === 'stuhl' && !chairs.has(o)).sort((a, b) => len(sub(a.at, x.at)) - len(sub(b.at, x.at)))[0];
    if (c && len(sub(c.at, x.at)) <= 1.2) chairs.add(c);
  }
}

/** konvexe Hülle (gegen den Uhrzeigersinn) */
function hull(ps: V[]): V[] {
  const p = [...ps].sort((a, b) => a.x - b.x || a.y - b.y);
  const h: V[] = [];
  for (const pass of [0, 1]) {
    const start = h.length;
    for (const q of pass ? [...p].reverse() : p) {
      while (h.length >= start + 2 && cross(sub(h[h.length - 1]!, h[h.length - 2]!), sub(q, h[h.length - 2]!)) <= 1e-9) h.pop();
      h.push(q);
    }
    h.pop();
  }
  return h;
}

/**
 * Foyer mit Empfang im Erdgeschoss eines Bürohauses (Dok. 121, 15.12.2026; Wohnen hat Hauseingang, Hotel Lobby): die Arbeitsräume mit
 * Fenster, die dem Haupttreppenhaus am nächsten liegen, werden zu einem Raum von 25–60 m² zusammengelegt (nebeneinander, gemeinsame
 * Wand) – Empfangstresen an der Stirn, Wartebereich am Fenster, Garderobe; eine Tür zum Flur.
 */
function officeFoyer(rooms: OfficeRoom[], doors: OfficeDoor[], furniture: OfficeFurniture[], coreQ: readonly V[][]): void {
  if (!coreQ.length) return;
  const coreC = coreQ.map(centroid);
  const dist = (r: OfficeRoom) => Math.min(...coreC.map((c) => len(sub(centroid(r.ring), c))));
  const work = (r: OfficeRoom) => r.window && (r.kind === 'single' || r.kind === 'double' || r.kind === 'kombi' || r.kind === 'open');
  const cands = rooms.filter(work).sort((a, b) => dist(a) - dist(b));
  const r0 = cands[0];
  if (!r0) return;
  // gemeinsame Kante (kollinear, ≥ 2 m)
  const share = (a: OfficeRoom, b: OfficeRoom) => a.ring.some((p, i) => {
    const q = a.ring[(i + 1) % a.ring.length]!;
    return b.ring.some((u, j) => { const w = b.ring[(j + 1) % b.ring.length]!; return ((len(sub(u, q)) < 0.05 && len(sub(w, p)) < 0.05) || (len(sub(u, p)) < 0.05 && len(sub(w, q)) < 0.05)) && len(sub(q, p)) >= 2; });
  });
  const set = [r0];
  let areaSum = r0.area;
  // Großraum: ein Raum genügt, das Foyer wird ein Teil davon? – nur Zellen werden zusammengelegt; ein Open Space bleibt, Empfang davor
  if (r0.kind !== 'open')
    while (areaSum < 25) {
      const next = cands.filter((r) => !set.includes(r) && r.kind !== 'open' && set.some((x) => share(x, r))).sort((a, b) => dist(a) - dist(b))[0];
      if (!next || areaSum + next.area > 60) break;
      set.push(next);
      areaSum += next.area;
    }
  // Open Space: die nächste große offene Fläche (≥ 30 m²) – kleine Reststücke neben dem Kern tragen kein Foyer
  if (r0.kind === 'open') { openFoyer(rooms, furniture, cands.find((r) => r.kind === 'open' && r.area >= 30) ?? r0, coreC); return; }
  if (areaSum < 18) return;
  const ring = hull(set.flatMap((r) => r.ring)).map(rp);
  if (Math.abs(Math.abs(area(ring)) - areaSum) > 1.0) return; // nicht zusammenhängend
  const inFoyer = (p: V) => pointInRing(p, ring);
  // Möbel und innere Türen der zusammengelegten Räume weg
  for (let i = furniture.length - 1; i >= 0; i--) if (inFoyer(furniture[i]!.at)) furniture.splice(i, 1);
  const onEdge = (p: V) => ring.some((a, i) => { const b = ring[(i + 1) % ring.length]!; const d = sub(b, a), L = len(d); const t = dot(sub(p, a), d) / (L * L); return t > -0.01 && t < 1.01 && Math.abs(cross(d, sub(p, a))) / L < 0.1; });
  const own = doors.map((d, i) => ({ d, i })).filter(({ d }) => inFoyer(d.at) || onEdge(d.at));
  // Tür zum Flur: die dem Kern nächste auf dem Rand; übrige Türen der Zellen entfallen
  const edgeDoors = own.filter(({ d }) => onEdge(d.at) && d.kind === 'innen').sort((a, b) => Math.min(...coreC.map((c) => len(sub(a.d.at, c)))) - Math.min(...coreC.map((c) => len(sub(b.d.at, c)))));
  const keep = new Set(edgeDoors.slice(0, 1).map((x) => x.i));
  for (const { i } of [...own].sort((a, b) => b.i - a.i)) if (!keep.has(i) && doors[i]!.kind === 'innen') doors.splice(i, 1);
  const kept = edgeDoors[0]?.d;
  if (kept) kept.width = Math.max(kept.width, 1.26);
  const foyer: OfficeRoom = { ring, kind: 'lobby', unit: r0.unit, workplaces: 0, area: r4(Math.abs(area(ring))), window: true, name: 'Foyer / Empfang' };
  const idx = rooms.indexOf(r0);
  rooms[idx] = foyer;
  for (const r of set.slice(1)) rooms.splice(rooms.indexOf(r), 1);
  // Einrichtung im Rahmen der längsten Kante (Fassade oder Flur): Tresen an der Stirn gegenüber der Tür, Sitzgruppe am Fenster, Garderobe
  const k = ring.reduce((best, _, i) => (len(sub(ring[(i + 1) % ring.length]!, ring[i]!)) > len(sub(ring[(best + 1) % ring.length]!, ring[best]!)) ? i : best), 0);
  const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
  const ex = unit(sub(b, a)), inN = { x: -ex.y, y: ex.x };
  const L = len(sub(b, a));
  const D = Math.max(...ring.map((p) => dot(sub(p, a), inN)));
  const P2 = (u: number, v: number) => add(a, add(mul(ex, u), mul(inN, v)));
  const put = (type: string, u: number, v: number, dep: V, w: number, d: number) => {
    const back = P2(u, v), dir = { x: dep.y, y: -dep.x };
    furniture.push({ type, back: rp(back), rotation: r4(degOf(dir)), w, d, at: rp(add(back, mul(dep, d / 2))) });
  };
  const doorU = kept ? dot(sub(kept.at, a), ex) : L / 2;
  const far = doorU < L / 2 ? L - 0.15 : 0.15;
  const toIn = doorU < L / 2 ? mul(ex, -1) : ex;
  if (D >= 3.5) put('bartresen', far, D / 2, toIn, Math.min(3.0, D - 1.5), 1.1);
  if (L >= 6) put('sitzgruppe', doorU < L / 2 ? L / 2 - 0.5 : L / 2 + 0.5, 0.15, inN, 2.2, 2.2);
  put('kleiderschrank', doorU < L / 2 ? 1.0 : L - 1.0, D - 0.15, mul(inN, -1), 1.2, 0.4);
}

/**
 * Foyer im Open Space (Vorgabe Open Space für alle Büros, Nutzer 17.12.2026): ein Feld von vier Achsen (5,40 m) quer durch die offene
 * Fläche vor dem nächsten Treppenhaus wird Foyer mit Empfang; die Reste links und rechts bleiben Open Space. Offen zur Fläche, ohne Wand.
 */
function openFoyer(rooms: OfficeRoom[], furniture: OfficeFurniture[], r0: OfficeRoom, coreC: readonly V[]): void {
  const ring0 = r0.ring;
  const k = ring0.reduce((best, _, i) => (len(sub(ring0[(i + 1) % ring0.length]!, ring0[i]!)) > len(sub(ring0[(best + 1) % ring0.length]!, ring0[best]!)) ? i : best), 0);
  const o = ring0[k]!, ex = unit(sub(ring0[(k + 1) % ring0.length]!, o)), ey = { x: -ex.y, y: ex.x };
  const us = ring0.map((p) => dot(sub(p, o), ex)), vs = ring0.map((p) => dot(sub(p, o), ey));
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs) - 1, v1 = Math.max(...vs) + 1;
  const c = coreC.reduce((b, x) => (len(sub(x, centroid(ring0))) < len(sub(b, centroid(ring0))) ? x : b), coreC[0]!);
  const W = Math.min(4 * OFFICE_GRID, u1 - u0);
  const uc = Math.max(u0 + W / 2, Math.min(u1 - W / 2, dot(sub(c, o), ex)));
  const box = (a: number, b: number): V[] => [[a, v0], [b, v0], [b, v1], [a, v1]].map(([u, v]) => add(o, add(mul(ex, u!), mul(ey, v!))));
  const cut = (a: number, b: number) => { if (b - a < 0.5) return null; const q = clipPolygon(ccw([...ring0]), ccw(box(a, b))).filter((p, i, arr) => len(sub(p, arr[(i + 1) % arr.length]!)) > 0.02).map(rp); return q.length >= 3 && Math.abs(area(q)) >= 4 ? q : null; };
  // Reste unter drei Achsen (4,05 m) neben dem Foyer gehören zum Foyer – kein schmaler Streifen mit einem einzelnen Tischpaar
  let fa = uc - W / 2, fb = uc + W / 2;
  if (fa - u0 < 3 * OFFICE_GRID - 1e-6) fa = u0 - 1;
  if (u1 - fb < 3 * OFFICE_GRID - 1e-6) fb = u1 + 1;
  const lobby = cut(fa, fb);
  if (!lobby || Math.abs(area(lobby)) < 18) return;
  const rest = [fa > u0 ? cut(u0 - 1, fa) : null, fb < u1 ? cut(fb, u1 + 1) : null].filter((q): q is V[] => !!q);
  for (let i = furniture.length - 1; i >= 0; i--) if (pointInRing(furniture[i]!.at, lobby)) furniture.splice(i, 1);
  const desks = (q: V[]) => furniture.filter((m) => m.type === 'schreibtisch' && pointInRing(m.at, q)).length;
  const idx = rooms.indexOf(r0);
  const foyer: OfficeRoom = { ring: lobby, kind: 'lobby', unit: r0.unit, workplaces: 0, area: r4(Math.abs(area(lobby))), window: r0.window, name: 'Foyer / Empfang' };
  rooms.splice(idx, 1, foyer, ...rest.map((q) => ({ ...r0, ring: q, area: r4(Math.abs(area(q))), workplaces: desks(q) })));
  // Empfangstresen mittig im Feld, Sitzgruppe daneben
  const lc = centroid(lobby);
  const put = (type: string, at: V, dep: V, w: number, d: number) => furniture.push({ type, back: rp(sub(at, mul(dep, d / 2))), rotation: r4(degOf({ x: dep.y, y: -dep.x })), w, d, at: rp(at) });
  put('bartresen', add(lc, mul(ex, -1.2)), ex, Math.min(3.0, Math.min(fb, u1) - Math.max(fa, u0) - 2.4), 1.1);
  put('sitzgruppe', add(lc, mul(ex, 1.3)), mul(ex, -1), 2.2, 2.2);
}

/**
 * Zone (konvexes Viereck) auf einen Geschossumriss beschneiden: Schnitt des Umrisses mit der Zone. Ergebnis wieder ein Viereck (Rechteck-
 * zone im Rechteckumriss) – sonst das kleinste Viereck aus den Ecken des Schnitts längs der Zonenrichtung; null, wenn kaum etwas bleibt.
 */
/**
 * Staffelgeschoss (Nutzer 17.12.2026: „Mittelzone versperrt den Weg zu den Randzonen“): rückt die Fassade zurück, bleibt die
 * Fassadenzone unter 3,20 m – Tisch, Bewegungsfläche und Weg passen nicht hinein. Die Mittelzone gibt dann je Seite eine halbe Achse ab;
 * der Kern bleibt, wie er ist (alle Geschosse gleich), nur die Nebenräume der Mittelzone werden flacher.
 */
function widenShallowWork<Z extends { quad: V[]; kind: string }>(zones: Z[]): Z[] {
  const M = 0.675, out = zones.map((z) => ({ ...z, quad: z.quad.map((p) => ({ ...p })) }));
  for (const mz of out) {
    if (mz.kind !== 'Middle' || mz.quad.length !== 4) continue;
    const q0 = mz.quad.map((p) => ({ ...p }));
    for (let k = 0; k < 4; k++) {
      const a = q0[k]!, b = q0[(k + 1) % 4]!, e = sub(b, a), L = len(e);
      if (L < 3) continue;
      const u = mul(e, 1 / L), inn = { x: -u.y, y: u.x };
      const c = q0.reduce((s0, p) => add(s0, mul(p, 0.25)), { x: 0, y: 0 });
      const n = dot(sub(c, a), inn) > 0 ? inn : mul(inn, -1);
      const depthM = Math.max(...q0.map((p) => dot(sub(p, a), n)));
      if (depthM - 2 * M < 3.5) continue;
      const onLine = (p: V) => Math.abs(dot(sub(p, a), n)) < 0.05;
      for (const wz of out) {
        if (wz === mz || wz.kind !== 'Work' || wz.quad.length !== 4 || wz.quad.filter(onLine).length !== 2) continue;
        const ov = Math.min(L, Math.max(...wz.quad.filter(onLine).map((p) => dot(sub(p, a), u)))) - Math.max(0, Math.min(...wz.quad.filter(onLine).map((p) => dot(sub(p, a), u))));
        const depthW = Math.max(...wz.quad.map((p) => -dot(sub(p, a), n)));
        if (ov < 2 || depthW >= 3.2) continue;
        for (const q of [wz.quad, mz.quad]) for (let i = 0; i < 4; i++) if (onLine(q[i]!)) q[i] = add(q[i]!, mul(n, M));
        break;
      }
    }
  }
  return out;
}

export function clipToOutline(quad: readonly V[], outline: readonly V[]): V[] | null {
  const zq = ccw([...quad]);
  const c = clipPolygon(ccw([...outline]), zq);
  const a = Math.abs(area(c));
  if (c.length < 3 || a < 2) return null;
  if (a > Math.abs(area(zq)) - 0.05) return [...quad];
  // gleiche Ecken entfernen
  const pts = c.filter((p, i) => len(sub(p, c[(i + 1) % c.length]!)) > 0.02);
  // Eckenfolge wie die Zone (Umlaufsinn und erste Ecke): der Rahmen der Zone (Fassade an der ersten Kante) hängt daran – vorher kam
  // der Schnitt in beliebiger Folge zurück, im Staffelgeschoss lag die Fassade dann quer und kein Open-Space-Tisch passte (17.12.2026)
  const align = (r: V[]): V[] => {
    const q = area(r) * area([...quad]) < 0 ? [...r].reverse() : r;
    const cq = centroid([...quad]), cr = centroid(q), d0 = unit(sub(quad[0]!, cq));
    const s0 = q.reduce((b, p, i) => (dot(unit(sub(p, cr)), d0) > dot(unit(sub(q[b]!, cr)), d0) ? i : b), 0);
    return [...q.slice(s0), ...q.slice(0, s0)];
  };
  if (pts.length === 4) return align(pts.map(rp));
  // Rahmen der Zone: längste Kante als u, Ausdehnung des Schnitts als Rechteck
  const k = zq.reduce((best, _, i) => (len(sub(zq[(i + 1) % 4]!, zq[i]!)) > len(sub(zq[(best + 1) % 4]!, zq[best]!)) ? i : best), 0);
  const o = zq[k]!, ex = unit(sub(zq[(k + 1) % 4]!, o)), ey = { x: -ex.y, y: ex.x };
  const us = pts.map((p) => dot(sub(p, o), ex)), vs = pts.map((p) => dot(sub(p, o), ey));
  const P = (u: number, v: number) => rp(add(o, add(mul(ex, u), mul(ey, v))));
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  return (u1 - u0) * (v1 - v0) < 2 ? null : align([P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]);
}

/** Länge der gemeinsamen (kollinearen) Kantenstücke zweier Ringe */
function sharedLen(A: readonly V[], B: readonly V[]): number {
  let tot = 0;
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i]!, a1 = A[(i + 1) % A.length]!;
    const e = sub(a1, a0), L = len(e);
    if (L < 1e-6) continue;
    const d = mul(e, 1 / L);
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j]!, b1 = B[(j + 1) % B.length]!;
      const c0 = d.x * (b0.y - a0.y) - d.y * (b0.x - a0.x), c1 = d.x * (b1.y - a0.y) - d.y * (b1.x - a0.x);
      if (Math.abs(c0) > 0.05 || Math.abs(c1) > 0.05) continue;
      const s0 = dot(sub(b0, a0), d), s1 = dot(sub(b1, a0), d);
      tot += Math.max(0, Math.min(L, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1)));
    }
  }
  return tot;
}


/**
 * Möblierung eines Programmraums (N6, Browserprüfung 16.12.2026: Besprechungsräume waren leer) nach Raumart, im lichten Maß der Zelle:
 * - Besprechung: Konferenztisch mit Stühlen ringsum nach Personenzahl (Name „… 8 P.“, sonst 2,5 m² je Person), Bewegungsfläche ≥ 0,60 m
 *   um die Stühle; große Räume in mehreren Tischreihen; schmale Räume (< 2,90 m) Stehtisch
 * - Lager, Archiv, Registratur, Garderobe: Regale an den Längswänden mit Gang ≥ 1,00 m
 * - Kopierraum: Kopierer an der Rückwand, Regal daneben
 * - Foyer: Empfangstresen an der Stirn, Sitzgruppe als Wartebereich
 * - Kantine/Speiseraum: Tischgruppen (Tisch mit Stühlen) im Raster 2,4 × 2,6 m
 */
function furnishProgramCell(c: PlannedCell, clearW: number, clearD: number, f: { a: V; ex: V; n: V; L: number; D: number }, furniture: OfficeFurniture[]): void {
  const deg = (v: V) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
  const pt = (u: number, v: number): V => add(add(f.a, mul(f.ex, u)), mul(f.n, v));
  const IW = (c.u1 - c.u0 - clearW) / 2;
  const u0 = c.u0 + IW, u1 = c.u1 - IW, v0 = c.v0 + IW, v1 = c.v1 - IW;
  /** Möbel mit Mitte (u, v); Breite längs u (alongU) bzw. längs v */
  const place = (type: string, u: number, v: number, alongU: boolean, w: number, d: number) => {
    const dir = alongU ? f.ex : f.n;
    const dep = alongU ? f.n : mul(f.ex, -1);
    const mid = pt(u, v);
    furniture.push({ type, back: rp(add(mid, mul(dep, -d / 2))), rotation: r4(deg(dir)), w: r4(w), d: r4(d), at: rp(mid) });
  };
  /** an einer Wand: Rückseite an der Wand, Tiefe in den Raum */
  const atWallU = (type: string, u: number, side: 0 | 1, w: number, d: number) => place(type, u, side === 0 ? v0 + d / 2 : v1 - d / 2, true, w, d);
  const atWallV = (type: string, v: number, side: 0 | 1, w: number, d: number) => place(type, side === 0 ? u0 + d / 2 : u1 - d / 2, v, false, w, d);
  const alongU = clearW >= clearD;
  const L = alongU ? clearW : clearD, S = alongU ? clearD : clearW;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const name = (c.name ?? '').toLowerCase();
  const kind = /lager|archiv|registratur|garderobe/.test(name) ? 'storage' : c.furnish;
  if (kind === 'meeting') {
    const m = /(\d+)\s*(p\b|p\.|pers)/.exec(name);
    const persons = Math.max(2, m ? Number(m[1]) : Math.round((clearW * clearD) / 2.5));
    const TD = 2.3; // Tisch 0,90 m + Stühle beidseits
    if (S < 2.9 || L < 2.6) {
      if (S >= 1.8 && L >= 1.8) place('stehtisch', cu, cv, alongU, Math.min(1.2, L - 1.2), 0.8);
      return;
    }
    const rows = Math.max(1, Math.min(Math.floor((S - 0.6) / (TD + 0.9)), Math.ceil(persons / 12)));
    const perRow = Math.ceil(persons / rows);
    const head = perRow > 6 ? 2 : 0;
    const len = Math.max(1.4, Math.min(L - 1.6, Math.ceil((perRow - head) / 2) * 0.65 + (head ? 1.0 : 0)));
    const pitch = (S - 0.6) / rows;
    for (let r = 0; r < rows; r++) {
      const off = -S / 2 + 0.3 + pitch * (r + 0.5);
      if (alongU) place('konferenztisch', cu, cv + off, true, len, TD);
      else place('konferenztisch', cu + off, cv, false, len, TD);
    }
    return;
  }
  if (kind === 'storage') {
    if (S < 1.4) return;
    const w = Math.min(L - 0.3, 6);
    const two = S >= 2 * 0.45 + 1.0;
    if (alongU) { atWallU('regal', cu, 1, w, 0.45); if (two) atWallU('regal', cu, 0, w, 0.45); }
    else { atWallV('regal', cv, 1, w, 0.45); if (two) atWallV('regal', cv, 0, w, 0.45); }
    return;
  }
  if (kind === 'copy') {
    if (S < 1.8) return;
    if (alongU) { atWallU('kopierer', u0 + 0.75, 1, 1.2, 0.7); if (L >= 3.2) atWallU('regal', u1 - Math.min(1.6, L - 1.8) / 2 - 0.05, 1, Math.min(1.6, L - 1.8), 0.4); }
    else { atWallV('kopierer', v0 + 0.75, 1, 1.2, 0.7); if (L >= 3.2) atWallV('regal', v1 - Math.min(1.6, L - 1.8) / 2 - 0.05, 1, Math.min(1.6, L - 1.8), 0.4); }
    return;
  }
  if (kind === 'foyer') {
    if (S < 2.6) return;
    const tl = Math.min(3.0, S - 1.5);
    // Tresen an der Stirn (u1 bzw. v1), Sitzgruppe in der anderen Hälfte
    if (alongU) place('bartresen', u1 - 0.55 - 0.6, cv, false, tl, 1.1);
    else place('bartresen', cu, v1 - 0.55 - 0.6, true, tl, 1.1);
    if (L >= 6 && S >= 3) {
      if (alongU) place('sitzgruppe', u0 + 1.4, cv, true, 2.4, 2.4);
      else place('sitzgruppe', cu, v0 + 1.4, false, 2.4, 2.4);
    }
    return;
  }
  if (kind === 'dining') {
    const PU = 2.4, PV = 2.6;
    const nu = Math.floor((clearW - 0.6) / PU), nv = Math.floor((clearD - 0.6) / PV);
    if (nu < 1 || nv < 1) { if (S >= 2.9) place('esstisch', cu, cv, alongU, Math.min(1.6, L - 1.4), 1.8); return; }
    const su = (clearW - nu * PU) / 2, sv = (clearD - nv * PV) / 2;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) place('esstisch', u0 + su + PU * (i + 0.5), v0 + sv + PV * (j + 0.5), true, 1.4, 1.8);
  }
}

/** Handel bzw. Gastronomie dieses Abschnittsgeschosses (useId der Zonen) */
function tradeUseOf(meshDatas: readonly MeshLike[], floor: number, bi: number): 'retail' | 'gastro' | null {
  const m = meshDatas.find((x) => x.properties.type === 'room' && x.properties.floorIndex === floor && x.properties.blockIndex === bi && x.properties.useId);
  const u = m?.properties.useId;
  return u === 'retail' || u === 'gastro' ? u : null;
}

/** Möbel auf einem Raster im Raum: Längsrichtung der längsten Kante, Abstand zu den Wänden `clear`, Teilung `pitch` × `row` */
function gridFurnish(ring: readonly V[], furniture: OfficeFurniture[], doors: readonly OfficeDoor[], items: (at: V, e: V, l: V) => OfficeFurniture[], pitch: number, row: number, clear: number): number {
  let k0 = 0, best = 0;
  for (let k = 0; k < ring.length; k++) { const L = len(sub(ring[(k + 1) % ring.length]!, ring[k]!)); if (L > best) { best = L; k0 = k; } }
  const e = unit(sub(ring[(k0 + 1) % ring.length]!, ring[k0]!));
  const l = { x: -e.y, y: e.x };
  const us = ring.map((p) => dot(p, e)), vs = ring.map((p) => dot(p, l));
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const nu = Math.floor((u1 - u0 - 2 * clear) / pitch), nv = Math.floor((v1 - v0 - 2 * clear) / row);
  if (nu < 1 || nv < 1) return 0;
  const su = u0 + (u1 - u0 - nu * pitch) / 2 + pitch / 2, sv = v0 + (v1 - v0 - nv * row) / 2 + row / 2;
  // Abstand zur Wand und zu Türen (Gang 1,20 m vor jeder Tür)
  const edgeDist = (q: V) => Math.min(...ring.map((p, k) => { const b = ring[(k + 1) % ring.length]!, d = sub(b, p), L2 = dot(d, d) || 1, t = Math.max(0, Math.min(1, dot(sub(q, p), d) / L2)); return len(sub(q, add(p, mul(d, t)))); }));
  let n = 0;
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const c = add(mul(e, su + i * pitch), mul(l, sv + j * row));
      const set = items(c, e, l);
      const rects = set.map((x) => furnRect(x));
      const pts = rects.flat();
      if (!pts.every((q) => pointInRing(q, ring) && edgeDist(q) >= clear - 0.05)) continue;
      if (doors.some((d) => pts.some((q) => len(sub(q, d.at)) < 1.2 + d.width / 2))) continue;
      if (furniture.some((f) => pts.some((q) => pointInRing(q, furnRect(f))))) continue;
      furniture.push(...set);
      n++;
    }
  return n;
}

const furn = (type: string, at: V, e: V, l: V, w: number, d: number, flip = false): OfficeFurniture => {
  const ee = flip ? mul(e, -1) : e, ll = flip ? mul(l, -1) : l;
  return { type, back: sub(at, mul(ll, d / 2)), rotation: Math.round((Math.atan2(ee.y, ee.x) * 180) / Math.PI), w, d, at };
};

/**
 * Handel und Gastronomie (unabhängige Prüfung 15.12.2026) auf dem Büro-Zonenschema: Arbeitsräume → Verkaufsraum mit Regalreihen bzw.
 * Gastraum mit Vierertischen; Besprechung → Lager bzw. Küche (größter Raum), Teeküche → Personalraum bzw. Küche, Kopierraum → Lager.
 * Keine Arbeitsplätze, Schreibtische entfallen.
 */
export function tradeFitOut(lay: OfficeLayout, use: 'retail' | 'gastro'): void {
  const work = new Set<OfficeRoomKind>(['open', 'kombi', 'single', 'double']);
  const drop = new Set(['schreibtisch', 'stuhl', 'sideboard', 'stehtisch', 'besprechungstisch', 'aktenschrank']);
  const inRoom = (r: OfficeRoom) => (f: OfficeFurniture) => pointInRing(f.at, r.ring);
  const meetings = lay.rooms.filter((r) => r.kind === 'meeting').sort((a, b) => b.area - a.area);
  let kitchen = false;
  for (const r of lay.rooms) {
    if (!work.has(r.kind) && !['meeting', 'kitchen', 'copy'].includes(r.kind)) continue;
    for (let k = lay.furniture.length - 1; k >= 0; k--) if (inRoom(r)(lay.furniture[k]!) && (work.has(r.kind) || r.kind === 'meeting' ? true : drop.has(lay.furniture[k]!.type))) lay.furniture.splice(k, 1);
    r.workplaces = 0;
    if (work.has(r.kind)) {
      if (r.area < 12) { r.kind = 'storage'; r.name = use === 'retail' ? 'Lager' : 'Vorrat'; continue; }
      r.kind = 'open';
      if (use === 'retail') {
        r.name = 'Verkauf';
        // Regalreihen: 1,80 × 0,60 m Rücken an Rücken (Gondel 1,20 m), Gang 1,80 m
        // schmale Fläche (Mittelzone, 3 m): Wandregale
        if (!gridFurnish(r.ring, lay.furniture, lay.doors, (c, e, l) => [furn('regal', add(c, mul(l, -0.3)), e, l, 1.8, 0.6, true), furn('regal', add(c, mul(l, 0.3)), e, l, 1.8, 0.6)], 2.0, 3.0, 1.2))
          for (let n = 0; n < Math.max(1, Math.floor(r.area / 8)); n++) if (!placeAlongWalls(r.ring, lay.furniture, lay.doors, lay.windows, 'regal', 1.8, 0.5, 1.2)) break;
        if (!lay.furniture.some((f) => pointInRing(f.at, r.ring))) placeAlongWalls(r.ring, lay.furniture, lay.doors, lay.windows, 'regal', 1.2, 0.4, 0.9);
      } else {
        r.name = 'Gastraum';
        // Vierertisch 1,20 × 0,80 m mit vier Stühlen, Raster 2,40 × 2,60 m
        if (gridFurnish(r.ring, lay.furniture, lay.doors, (c, e, l) => [
          furn('esstisch', c, e, l, 1.2, 0.8),
          ...[-0.3, 0.3].flatMap((t) => [furn('stuhl', add(add(c, mul(e, t)), mul(l, -0.65)), e, l, 0.45, 0.45), furn('stuhl', add(add(c, mul(e, t)), mul(l, 0.65)), e, l, 0.45, 0.45, true)]),
        ], 2.4, 2.6, 0.9) === 0 &&
          // schmaler Raum: Zweiertische 0,70 × 0,80 m, Stühle an den Stirnseiten, Raster 2,00 × 1,60 m
          gridFurnish(r.ring, lay.furniture, lay.doors, (c, e, l) => [
            furn('esstisch', c, e, l, 0.7, 0.8),
            furn('stuhl', add(c, mul(e, -0.6)), l, mul(e, -1), 0.45, 0.45),
            furn('stuhl', add(c, mul(e, 0.6)), l, mul(e, -1), 0.45, 0.45, true),
          ], 2.0, 1.6, 0.5) === 0)
          // sehr schmale Fläche: Stehtische an der Wand
          for (let n = 0; n < Math.max(1, Math.floor(r.area / 6)); n++) if (!placeAlongWalls(r.ring, lay.furniture, lay.doors, lay.windows, 'stehtisch', 0.8, 0.8, 0.9)) break;
        if (!lay.furniture.some((f) => pointInRing(f.at, r.ring))) placeAlongWalls(r.ring, lay.furniture, lay.doors, lay.windows, 'stehtisch', 0.6, 0.6, 0.8);
      }
      continue;
    }
    if (r.kind === 'meeting') {
      r.kind = 'storage';
      r.name = 'Lager';
      placeAlongWalls(r.ring, lay.furniture, lay.doors, lay.windows, 'regal', 1.8, 0.5, 1.0);
      continue;
    }
    if (r.kind === 'kitchen') r.name = 'Personal';
    if (r.kind === 'copy') { r.kind = 'storage'; r.name = 'Lager'; }
  }
  // Gastronomie: Küche etwa ein Viertel des Gastraums – der offene Raum (nicht der größte), dessen Fläche dem am nächsten kommt
  if (use === 'gastro') {
    const open = lay.rooms.filter((r) => r.kind === 'open').sort((a, b) => b.area - a.area);
    const total = open.reduce((t, r) => t + r.area, 0);
    const k = open.slice(1).filter((r) => r.area >= 20).sort((a, b) => Math.abs(a.area - total / 4) - Math.abs(b.area - total / 4))[0];
    if (k) {
      for (let i = lay.furniture.length - 1; i >= 0; i--) if (pointInRing(lay.furniture[i]!.at, k.ring)) lay.furniture.splice(i, 1);
      k.kind = 'kitchen';
      k.name = 'Küche';
      let placed = 0;
      for (const w of [3.6, 3.6, 3.6, 2.4, 1.8]) if (placed < 3 && placeAlongWalls(k.ring, lay.furniture, lay.doors, lay.windows, 'kuechenzeile', w, 0.65, 1.2)) placed++;
      if (!placed) placeAlongWalls(k.ring, lay.furniture, lay.doors, lay.windows, 'kuechenzeile', 1.2, 0.6, 0.9);
      kitchen = true;
    }
  }
  void meetings;
  // Kopierer entfallen (Kopierraum ist Lager)
  for (let i = lay.furniture.length - 1; i >= 0; i--) if (lay.furniture[i]!.type === 'kopierer') lay.furniture.splice(i, 1);
  // Kasse bzw. Theke am Eingang zum Kern (Tür aus dem Flur/Kern in den größten Raum)
  const main = lay.rooms.filter((r) => r.kind === 'open').sort((a, b) => b.area - a.area)[0];
  if (main) placeAlongWalls(main.ring, lay.furniture, lay.doors, lay.windows, use === 'retail' ? 'kasse' : 'bar', use === 'retail' ? 1.6 : 2.4, 0.7, 1.2);
  lay.workplaces = 0;
  lay.findings = lay.findings.filter((f) => f.kind !== 'asrArea' && f.kind !== 'asrMove' && f.kind !== 'noSight');
}

/**
 * Zellen nachbelegen (Hochhaus-Vieleck Ø 28–30, 16.12.2026: Doppelbüros als Trapez im Ring mit 17–29 m² trugen einen Schreibtisch, 13
 * Plätze auf 650 m²): Doppelbüro ab 14 m² mit zwei Plätzen (ASR A1.2: 8 m² für den ersten, 6 m² je weiteren) – der zweite Tisch an einer
 * freien Wand, Stuhl davor. Arbeitsplätze von Raum und Geschoss zählen mit.
 */
function fillCells(out: Map<number, OfficeLayout>): void {
  for (const L of out.values())
    for (const r of L.rooms) {
      if (r.kind !== 'double') continue;
      const have = L.furniture.filter((m) => m.type === 'schreibtisch' && pointInRing(m.at, r.ring)).length;
      if (have >= 2) continue;
      // zu klein für zwei Plätze (schlanker Ring Ø 24: 13 m²): als Einzelbüro führen
      if (r.area < 14) { if (have === 1) r.kind = 'single'; continue; }
      for (let k = have; k < 2; k++) {
        const n0 = L.furniture.length;
        if (!(placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'schreibtisch', DESK_W, DESK_D, 1.1) || placeAlongWalls(r.ring, L.furniture, L.doors, L.windows, 'schreibtisch', 1.4, 0.7, 1.0))) break;
        const d = L.furniture[n0]!;
        const rad = (d.rotation * Math.PI) / 180, l = { x: -Math.sin(rad), y: Math.cos(rad) };
        L.furniture.push({ type: 'stuhl', back: rp(add(d.back, mul(l, d.d + 0.6))), rotation: r4(d.rotation + 180), w: 0.5, d: 0.5, at: rp(add(d.back, mul(l, d.d + 0.35))) });
        r.workplaces++;
        L.workplaces++;
      }
      if (L.furniture.filter((m) => m.type === 'schreibtisch' && pointInRing(m.at, r.ring)).length === 1) r.kind = 'single';
    }
}

const segDistance = (p: V, a: V, b: V): number => {
  const d = sub(b, a), L2 = dot(d, d) || 1;
  const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / L2));
  return len(sub(p, add(a, mul(d, t))));
};

/**
 * Stützen nicht mitten im Flur (Nutzer 16.12.2026: „Hier stehen Stützen in den Fluren“): liegt die Mitte einer Stütze mehr als 0,3 m
 * innerhalb eines Flurs, rückt sie senkrecht auf die nächste Flurkante – sie steht dann in der Flurwand. Weiter als 1,0 m wird nicht
 * verschoben (dann bleibt sie, wo das Raster sie hat).
 */
export function columnsOutOfCorridors(columns: readonly V[][], rooms: readonly OfficeRoom[]): V[][] {
  const halls = rooms.filter((r) => r.kind === 'corridor');
  return columns.map((c) => {
    const m = mul(c.reduce((q, p) => add(q, p), { x: 0, y: 0 }), 1 / c.length);
    const hall = halls.find((r) => pointInRing(m, r.ring) && Math.min(...r.ring.map((a, i) => segDistance(m, a, r.ring[(i + 1) % r.ring.length]!))) > 0.3);
    if (!hall) return c;
    let best: V | null = null, bd = Infinity;
    for (let i = 0; i < hall.ring.length; i++) {
      const a = hall.ring[i]!, b = hall.ring[(i + 1) % hall.ring.length]!;
      const d = sub(b, a), L = len(d);
      if (L < 0.5) continue;
      const e = mul(d, 1 / L);
      const t = dot(sub(m, a), e);
      if (t < 0.15 || t > L - 0.15) continue;
      const foot = add(a, mul(e, t));
      const dist = len(sub(m, foot));
      if (dist < bd) { bd = dist; best = foot; }
    }
    if (!best || bd > 1.0) return c;
    const shift = sub(best, m);
    return c.map((p) => rp(add(p, shift)));
  });
}

/**
 * Open Space ohne Zwischenwände (Nutzer 16.12.2026): zwischen Open Space und Flur bzw. Open Space derselben Mieteinheit keine Wand
 * (die Tür dort wird nicht gezeichnet) – der Flur ist dort Verkehrsfläche im offenen Raum. Wände zu Kernen, WC, Teeküche, Besprechung und anderen Einheiten
 * bleiben, ebenso Rauchschutztüren.
 */
export function openPlanWalls(lay: OfficeLayout): void {
  // durchlässige Mittelzone (Nutzer 16.12.2026): Teeküche, Kopie und Kombizone ohne Wand zum Open Space – geschlossen bleiben Kern,
  // WC-Anlage, Besprechung, Lager
  // Kopierraum bleibt geschlossen (Geräusch, Toner)
  const open = (r: OfficeRoom | undefined) => !!r && (r.kind === 'open' || r.kind === 'corridor' || r.kind === 'kitchen' || r.kind === 'kombi');
  const roomAt = (p: V) => lay.rooms.find((r) => pointInRing(p, r.ring));
  for (const w of lay.walls) {
    if (w.kind !== 'innen') continue;
    const d = sub(w.b, w.a), L = len(d);
    if (L < 0.05) continue;
    const n = { x: (-d.y / L) * (w.t / 2 + 0.2), y: (d.x / L) * (w.t / 2 + 0.2) };
    // an mehreren Stellen prüfen: die Wand kann an zwei Räume je Seite grenzen
    const sides = [0.2, 0.5, 0.8].map((t) => { const p = add(w.a, mul(d, t)); return [roomAt(add(p, n)), roomAt(sub(p, n))] as const; });
    const perm = (r: OfficeRoom) => r.kind === 'kitchen' || r.kind === 'kombi';
    // Grenze zweier Mieteinheiten zwischen zwei Open-Space-Flächen (Nutzer 16.12.2026: keine Trennwände im Open Space): nur markiert –
    // bei Teilvermietung kommt dort eine Trennwand hin
    const ok = sides.every(([A, B]) => open(A) && open(B) && (A!.unit === B!.unit || (A!.kind === 'open' && B!.kind === 'open')) && (A!.kind === 'open' || B!.kind === 'open' || (perm(A!) && perm(B!))));
    if (!ok || lay.doors.some((x) => x.smoke && segDistance(x.at, w.a, w.b) < 0.15)) continue;
    // die Türen bleiben als Durchgänge in den Daten (Erreichbarkeit); gezeichnet wird eine Tür nur in einer festen Wand
    w.kind = 'virtuell';
  }
}

/**
 * WC-Anlagen je Geschoss (Nutzer 16.12.2026: „Warum sind so wenige Toiletten geplant?“ – „Ja, zusammenfassen“): statt einer kleinen
 * Anlage je Abschnitt eine je angefangene 60 Personen des Geschosses (12 m² Arbeitszone je Person), in Abschnitten mit Kern, möglichst
 * weit auseinander; jeder Abschnitt gehört zur nächsten Anlage, die nach der Summe ihrer Personen bemessen wird (ASR A4.1 Tabelle 2).
 * Liegt ein Abschnitt weiter als 50 m von seiner Anlage (ASR A4.1: Weg zur Toilette ≤ 50 m), kommt eine weitere Anlage hinzu.
 * Ohne Kern im Geschoss oder mit Sanitärkernen: kein Plan (bisheriges Verhalten).
 */
export function floorWcPlan(per: ReadonlyMap<number, { zones: readonly OfficeZoneIn[]; cores: readonly V[][] }>, floorSanitary: boolean): Map<number, { persons: number } | null> | null {
  if (floorSanitary || per.size < 2) return null;
  const info = [...per].map(([bi, o]) => {
    const work = o.zones.filter((z) => z.kind === 'Work');
    const persons = Math.max(0, Math.round(work.reduce((a, z) => a + Math.abs(area(z.quad)), 0) / 12));
    const pts = o.zones.map((z) => centroid(z.quad));
    const c = pts.length ? mul(pts.reduce((q, p) => add(q, p), { x: 0, y: 0 }), 1 / pts.length) : { x: 0, y: 0 };
    return { bi, persons, c, core: o.cores.length > 0 && work.length > 0 };
  });
  const cand = info.filter((x) => x.core);
  if (!cand.length) return null;
  const total = info.reduce((a, x) => a + x.persons, 0);
  const sets = Math.max(1, Math.ceil(total / 60));
  // erste Anlage: der Abschnitt mit Kern nahe der Mitte des Geschosses (kurze Wege), dann jeweils der fernste zu den gewählten
  const mid = mul(info.reduce((q, x) => add(q, x.c), { x: 0, y: 0 }), 1 / info.length);
  const hosts = [cand.reduce((a, b) => (len(sub(b.c, mid)) < len(sub(a.c, mid)) ? b : a))];
  const far = (x: (typeof info)[number]) => Math.min(...hosts.map((h) => len(sub(h.c, x.c))));
  while (hosts.length < Math.min(sets, cand.length)) hosts.push(cand.filter((x) => !hosts.includes(x)).reduce((a, b) => (far(b) > far(a) ? b : a)));
  // Wegelänge: Abschnitte über 50 m von der nächsten Anlage (Luftlinie der Mitten, mit Umweg 1,3) bekommen eine weitere
  for (let guard = 0; guard < cand.length; guard++) {
    const out = info.filter((x) => far(x) * 1.3 > 50);
    if (!out.length) break;
    const next = cand.filter((x) => !hosts.includes(x)).sort((a, b) => far(b) - far(a))[0];
    if (!next) break;
    hosts.push(next);
  }
  const served = new Map(hosts.map((h) => [h.bi, 0]));
  for (const x of info) {
    const h = hosts.reduce((a, b) => (len(sub(b.c, x.c)) < len(sub(a.c, x.c)) ? b : a));
    served.set(h.bi, served.get(h.bi)! + x.persons);
  }
  return new Map(info.map((x) => [x.bi, served.has(x.bi) ? { persons: Math.max(1, served.get(x.bi)!) } : null]));
}

/**
 * Belegung einer WC-Reihe der Länge `len` (Kabine 1,00 m, Urinal 0,70 m): mindestens `cabMin` Kabinen bzw. `need` Plätze nach ASR A4.1,
 * dann aufgefüllt, solange Platz ist. Damen nur Kabinen; Herren Urinale, bis eine weitere Kabine nötig ist, damit ≥ 1/3 der Plätze
 * Kabinen bleiben (ASR A4.1 Nr. 5.2). Gibt [Kabinen, Urinale] zurück; passt nicht einmal die Mindestzahl, so viel wie passt.
 */
export function fillWc(len: number, men: boolean, cabMin: number, need: number): [number, number] {
  const room = len + 1e-6;
  if (!men) return [Math.max(1, Math.floor(room / 1.0)), 0];
  let c = Math.max(1, cabMin), u = Math.max(0, need - c);
  while (c * 1.0 + u * 0.7 > room && u > 0) u--;
  while (c * 1.0 + u * 0.7 > room && c > 1) c--;
  for (;;) {
    if (c < Math.ceil((c + u + 1) / 3) && c * 1.0 + 1.0 + u * 0.7 <= room) c++;
    else if (c * 1.0 + (u + 1) * 0.7 <= room) u++;
    else break;
  }
  return [c, u];
}

/**
 * Türen neben Stützen (Prüfung 16.12.2026: Tür des Kopierraums 0,15 m neben einer Stützenmitte): eine Öffnung, die eine Stütze (30 cm)
 * trifft, rückt längs ihrer Wand so weit, dass 10 cm frei bleiben – nur, wenn sie danach dieselben beiden Räume verbindet.
 */
export function doorsOffColumns(lay: OfficeLayout): void {
  const cols = (lay.columns ?? []).map((c) => mul(c.reduce((a, p) => add(a, p), { x: 0, y: 0 }), 1 / c.length));
  const roomAt = (p: V) => lay.rooms.findIndex((r) => pointInRing(p, r.ring));
  for (const d of lay.doors) {
    const e = unit(d.dir), n = { x: -e.y, y: e.x };
    const sides = (c: V) => [roomAt(add(c, mul(n, 0.3))), roomAt(sub(c, mul(n, 0.3)))].join('|');
    const hit = (c: V) => cols.some((m) => Math.abs(dot(sub(m, c), n)) < 0.3 && Math.abs(dot(sub(m, c), e)) < d.width / 2 + 0.15 + 0.1);
    if (!hit(d.at)) continue;
    const key = sides(d.at);
    const ends = (c: V) => [add(c, mul(e, d.width / 2)), sub(c, mul(e, d.width / 2))].every((p) => sides(p) === key);
    for (const s of [0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2]) {
      const c = add(d.at, mul(e, s));
      if (!hit(c) && ends(c)) { d.at = rp(c); break; }
    }
  }
}

/**
 * Viereck mit zwei rechten Winkeln an einer Seite und schräger Gegenseite (Kern im Trapez-Bürohaus): größtes Rechteck über dieser Seite
 * und der Keil darüber (Schacht). null bei Rechtecken und anderen Formen.
 */
export function coreRectIn(q: readonly V[], gap = 0): { rect: V[]; wedge: V[] } | null {
  for (let i = 0; i < 4; i++) {
    const a = q[i]!, b = q[(i + 1) % 4]!, c = q[(i + 2) % 4]!, d = q[(i + 3) % 4]!;
    const e = unit(sub(b, a)), n = { x: -e.y, y: e.x };
    const sb = sub(c, b), sd = sub(d, a);
    if (Math.abs(dot(unit(sb), e)) > 0.02 || Math.abs(dot(unit(sd), e)) > 0.02) continue;
    const hb = dot(sb, n), hd = dot(sd, n);
    if (Math.abs(hb - hd) < 0.05 || Math.min(hb, hd) < 3) return null;
    const h = Math.min(hb, hd) - gap;
    const rect = [a, b, add(b, mul(n, h)), add(a, mul(n, h))].map(rp);
    return { rect, wedge: [rect[3]!, rect[2]!, c, d].map(rp) };
  }
  return null;
}

/** Ring ohne doppelte und kollineare Punkte (Vereinigung zweier Räume) */
function dropCollinearRing(r: V[]): V[] {
  // Punkte mit sehr kurzer Kante (Spitzen aus der Vereinigung mit aufgeweitetem Ring) entfallen
  let q = r.filter((p, k) => len(sub(p, r[(k + 1) % r.length]!)) > 0.06);
  q = q.filter((p, k) => { const a = q[(k + q.length - 1) % q.length]!, c = q[(k + 1) % q.length]!; const u = sub(p, a), v = sub(c, p); return Math.abs(u.x * v.y - u.y * v.x) > 1e-4 * Math.max(len(u) * len(v), 1e-9); });
  // Spitzen (Winkel unter 60°, eine Kante unter 0,35 m): Ecke der Außenwandachse ragt über die eingerückte Fassade
  for (let guard = 0; guard < 4 && q.length > 3; guard++) {
    const k = q.findIndex((p, j) => { const a = q[(j + q.length - 1) % q.length]!, c = q[(j + 1) % q.length]!; const u = sub(a, p), v = sub(c, p); const lu = len(u), lv = len(v); return Math.min(lu, lv) < 0.35 && Math.acos(Math.max(-1, Math.min(1, dot(u, v) / Math.max(lu * lv, 1e-9)))) < (60 * Math.PI) / 180; });
    if (k < 0) break;
    q.splice(k, 1);
  }
  return q.length >= 3 ? q : r;
}


/** Vereinigung angrenzender Vierecke zu einem Ring (gegen den Uhrzeigersinn, ohne kollineare Punkte); null, wenn es nicht genau einer wird */
function unionRing(qs: readonly V[][]): V[] | null {
  try {
    const PQ = (r: readonly V[]): [number, number][][] => [r.map((v) => [Math.round(v.x * 1e4) / 1e4, Math.round(v.y * 1e4) / 1e4] as [number, number])];
    const u = polygonClipping.union(PQ(qs[0]!), ...qs.slice(1).map(PQ));
    if (u.length !== 1 || u[0]!.length !== 1) return null;
    const ring = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
    const clean = ring.filter((p, r) => { const a = ring[(r + ring.length - 1) % ring.length]!, c = ring[(r + 1) % ring.length]!; return Math.abs((p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x)) > 1e-4; });
    const area = clean.reduce((acc, p, r) => acc + p.x * clean[(r + 1) % clean.length]!.y - clean[(r + 1) % clean.length]!.x * p.y, 0);
    return area < 0 ? clean.reverse() : clean;
  } catch { return null; }
}
