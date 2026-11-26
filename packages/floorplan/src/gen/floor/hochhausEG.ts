/**
 * Dok. 81 Phase F, Stufe 2: Erdgeschoss des Hochhauses aus dem Regelgeschoss. Der Generator plant ein Regelgeschoss je Abschnitt;
 * im Erdgeschoss weicht je Hochhauskern das Wohnungsfeld am Kern einer Eingangszone:
 *
 * - Foyer mit Feuerwehreingang an der Fassade und Zugang zum Kern (Nr. 2.2: Eingänge, Treppenraum und Feuerwehraufzug für die
 *   Feuerwehr unmittelbar erreichbar),
 * - Raum für die Anzeige- und Bedieneinrichtungen der Feuerwehr (Brandmeldezentrale) neben dem Eingang (Nr. 2.3, 6.4.4),
 * - Müllraum und Fahrradraum mit Tür ins Freie (keine Abfallschächte, Nr. 7.2.4), soweit das Feld reicht; übrige Teile des Feldes
 *   werden Nebenraum.
 *
 * Ausgang des Treppenraums ins Freie (Nr. 4.2.5): unmittelbar, wenn der Treppenraum an der Außenwand liegt (Tür in der Außenwand)
 * oder auf den offenen Gang führt (Weg A: der Gang liegt im Erdgeschoss im Freien). Sonst ein eigener Ausgang: Raum ohne Öffnungen
 * zu anderen Räumen, gerade von der Treppenraumwand durch Flur und ein Wohnungsfeld zur Fassade (Punkthaus); dieses Feld nimmt dann
 * auch die Eingangszone auf. Findet sich kein solcher Weg, bleibt es ein Befund.
 *
 * Alles im LOCAL-Rahmen des Geschosses (mm). Nur rechtwinklige Felder; schiefe Teile bleiben außen vor.
 */
import type { CirculationSpace, CoreLayout, Id, Polygon, Rect, Segment, Vec2 } from '@/model';

export type GroundRoomKind = 'foyer' | 'bmz' | 'muell' | 'fahrrad' | 'neben' | 'ausgang';
export type GroundDoorKind = 'feuerwehr' | 'kern' | 'aussen' | 'innen' | 'treppe';

export interface HochhausGroundCheck {
  id: string;
  title_de: string;
  status: 'pass' | 'fail' | 'notCheckable';
  severity: 'warning' | 'info';
  message_de: string;
  measured?: number;
  unit?: string;
}

/** Außenwand, offener Gang, eigener Ausgang nach Nr. 4.2.5, keiner gefunden */
export type StairExit = 'fassade' | 'gang' | 'ausgang' | 'keiner';

export interface HochhausGroundFloor {
  /** Wohnungen des Regelgeschosses, die im Erdgeschoss der Eingangszone weichen */
  unitIds: Id[];
  rooms: { kind: GroundRoomKind; outline: Vec2[]; area: number }[];
  doors: { kind: GroundDoorKind; seg: Segment }[];
  /** Ausgang des Treppenraums: Außenwand, offener Gang, keiner gefunden – je Hochhauskern */
  stairExits: StairExit[];
  checks: HochhausGroundCheck[];
}

/** Maße der Eingangszone (mm; Annahmen des Büros zu bestätigen) */
export const HH_EG = {
  foyer: 4000,
  bmz: [1800, 2500] as const,
  muell: 2500,
  fahrradMin: 2500,
  entrance: 1500,
  kern: 1250,
  aussen: 1000,
  fahrradDoor: 1250,
  innen: 900,
  stairDoor: 1250,
  /** lichte Breite des eigenen Ausgangs (Nr. 4.1.2: 1,20 m) zuzüglich Wände */
  exit: 1500,
  /** Abstand Feldkante – Raumkante, der noch als Berührung gilt (Wand) */
  tol: 400,
  /** kleinste Länge des Feldes an der Fassade */
  minFacade: 4000,
};

type Side = 'S' | 'N' | 'W' | 'E';
const OPP: Record<Side, Side> = { S: 'N', N: 'S', W: 'E', E: 'W' };

interface FloorLike {
  outline: Polygon;
  cores: readonly CoreLayout[];
  circulation: readonly CirculationSpace[];
  units: readonly { id: Id; polygon: Polygon }[];
}

const area = (r: Rect) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Rechtwinkliges Polygon → Rechtecke (waagrechte Streifen, gleiche x-Spannen senkrecht zusammengelegt); null, wenn schief. */
export function rectsOf(p: Polygon): Rect[] | null {
  const o = p.outer;
  for (let i = 0; i < o.length; i++) {
    const a = o[i]!, b = o[(i + 1) % o.length]!;
    if (a.x !== b.x && a.y !== b.y) return null;
  }
  const ys = [...new Set(o.map((q) => q.y))].sort((a, b) => a - b);
  const out: Rect[] = [];
  for (let k = 0; k + 1 < ys.length; k++) {
    const ym = (ys[k]! + ys[k + 1]!) / 2;
    const xs: number[] = [];
    for (let i = 0; i < o.length; i++) {
      const a = o[i]!, b = o[(i + 1) % o.length]!;
      if (a.x === b.x && Math.min(a.y, b.y) < ym && Math.max(a.y, b.y) > ym) xs.push(a.x);
    }
    xs.sort((a, b) => a - b);
    for (let j = 0; j + 1 < xs.length; j += 2) {
      const r = { x0: xs[j]!, x1: xs[j + 1]!, y0: ys[k]!, y1: ys[k + 1]! };
      const up = out.find((q) => q.y1 === r.y0 && q.x0 === r.x0 && q.x1 === r.x1);
      if (up) up.y1 = r.y1;
      else out.push(r);
    }
  }
  return out;
}

/** Länge, auf der Seite `s` von `p` an Rechteck `q` grenzt (Abstand ≤ tol) */
function contact(p: Rect, s: Side, q: Rect, tol = HH_EG.tol): number {
  switch (s) {
    case 'S': return Math.abs(p.y0 - q.y1) <= tol ? overlap(p.x0, p.x1, q.x0, q.x1) : 0;
    case 'N': return Math.abs(p.y1 - q.y0) <= tol ? overlap(p.x0, p.x1, q.x0, q.x1) : 0;
    case 'W': return Math.abs(p.x0 - q.x1) <= tol ? overlap(p.y0, p.y1, q.y0, q.y1) : 0;
    case 'E': return Math.abs(p.x1 - q.x0) <= tol ? overlap(p.y0, p.y1, q.y0, q.y1) : 0;
  }
}

/** Länge, auf der Seite `s` von `p` an der Außenkante des Umrisses liegt (achsparallele Umrisskanten, Abstand ≤ tol) */
function onOutline(p: Rect, s: Side, outline: Polygon, tol = HH_EG.tol): { len: number; lo: number; hi: number } {
  const o = outline.outer;
  let len = 0, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < o.length; i++) {
    const a = o[i]!, b = o[(i + 1) % o.length]!;
    const horiz = a.y === b.y, vert = a.x === b.x;
    let ov = 0, l0 = 0, l1 = 0;
    if ((s === 'S' || s === 'N') && horiz && Math.abs((s === 'S' ? p.y0 : p.y1) - a.y) <= tol) {
      l0 = Math.max(p.x0, Math.min(a.x, b.x)); l1 = Math.min(p.x1, Math.max(a.x, b.x)); ov = Math.max(0, l1 - l0);
    } else if ((s === 'W' || s === 'E') && vert && Math.abs((s === 'W' ? p.x0 : p.x1) - a.x) <= tol) {
      l0 = Math.max(p.y0, Math.min(a.y, b.y)); l1 = Math.min(p.y1, Math.max(a.y, b.y)); ov = Math.max(0, l1 - l0);
    }
    if (ov > 0) { len += ov; lo = Math.min(lo, l0); hi = Math.max(hi, l1); }
  }
  return { len, lo, hi };
}

const SIDES: Side[] = ['S', 'N', 'W', 'E'];
const circOf = (f: FloorLike, c: CoreLayout): Rect[] => f.circulation.filter((x) => x.coreId === c.placement.id).map((x) => x.rect);
const centre = (r: Rect): Vec2 => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });

/** Ausgang des Treppenraums im Erdgeschoss (Nr. 4.2.5) */
function stairExit(c: CoreLayout, outline: Polygon): { kind: StairExit; seg?: Segment } {
  const parts = c.placement.baustein.hochhaus;
  const tDoor = parts?.doors.find((d) => d.kind === 'treppe');
  if (parts && tDoor && parts.lobbies[tDoor.lobby]?.open) {
    const local = c.hochhaus?.doors.find((d) => d.kind === 'treppe');
    return { kind: 'gang', ...(local ? { seg: local.seg } : {}) };
  }
  const s = c.stairRect;
  // Außenwand: Treppenraum bis auf eine Wanddicke an der Umrisskante
  for (const side of SIDES) {
    const hit = onOutline(s, side, outline, 700);
    if (hit.len < HH_EG.stairDoor + 300) continue;
    const m = (hit.lo + hit.hi) / 2, h = HH_EG.stairDoor / 2;
    const line = side === 'S' ? s.y0 : side === 'N' ? s.y1 : side === 'W' ? s.x0 : s.x1;
    const seg: Segment = side === 'S' || side === 'N' ? { a: { x: m - h, y: line }, b: { x: m + h, y: line } } : { a: { x: line, y: m - h }, b: { x: line, y: m + h } };
    return { kind: 'fassade', seg };
  }
  return { kind: 'keiner' };
}

/** Eigener Ausgang (Nr. 4.2.5): Streifen von einer Treppenraumwand gerade zur Fassade durch Flur und genau ein Wohnungsfeld */
function exitThrough(c: CoreLayout, f: FloorLike, taken: Set<Id>, sides: readonly Side[] = SIDES): { exit: Rect; side: Side; unitId: Id; piece: Rect; parts: Rect[]; corridor: boolean } | null {
  const s = c.stairRect, k = c.placement.rect;
  const xs = f.outline.outer.map((p) => p.x), ys = f.outline.outer.map((p) => p.y);
  const ob = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  const h = HH_EG.exit / 2;
  for (const side of sides) {
    // nur aus der Treppenraumwand, die zugleich Kernaußenwand ist (sonst läge der Weg durch Vorraum oder Schacht)
    const wall = side === 'S' ? s.y0 - k.y0 : side === 'N' ? k.y1 - s.y1 : side === 'W' ? s.x0 - k.x0 : k.x1 - s.x1;
    if (wall > HH_EG.tol) continue;
    const horiz = side === 'S' || side === 'N';
    const m = horiz ? (s.x0 + s.x1) / 2 : (s.y0 + s.y1) / 2;
    const exit: Rect = side === 'N' ? { x0: m - h, x1: m + h, y0: s.y1, y1: ob.y1 } : side === 'S' ? { x0: m - h, x1: m + h, y0: ob.y0, y1: s.y0 }
      : side === 'E' ? { x0: s.x1, x1: ob.x1, y0: m - h, y1: m + h } : { x0: ob.x0, x1: s.x0, y0: m - h, y1: m + h };
    const hits = f.units.filter((u) => {
      const r = rectsOf(u.polygon);
      return r?.some((q) => overlap(q.x0, q.x1, exit.x0, exit.x1) > 0 && overlap(q.y0, q.y1, exit.y0, exit.y1) > 0) ?? true;
    });
    if (hits.length !== 1 || taken.has(hits[0]!.id)) continue;
    const rs = rectsOf(hits[0]!.polygon);
    if (!rs || rs.length !== 1) continue;
    const piece = rs[0]!;
    // Streifen ganz im Feld (quer) und Feld an der Fassade
    if (horiz ? piece.x0 > exit.x0 || piece.x1 < exit.x1 : piece.y0 > exit.y0 || piece.y1 < exit.y1) continue;
    if (onOutline(piece, side, f.outline).len < HH_EG.exit) continue;
    // Ausgang endet an der Fassadenlinie des Feldes
    const end = { ...exit };
    if (side === 'N') end.y1 = piece.y1; else if (side === 'S') end.y0 = piece.y0; else if (side === 'E') end.x1 = piece.x1; else end.x0 = piece.x0;
    const parts = (horiz
      ? [{ ...piece, x1: end.x0 }, { ...piece, x0: end.x1 }]
      : [{ ...piece, y1: end.y0 }, { ...piece, y0: end.y1 }]).filter((q) => q.x1 - q.x0 > 0 && q.y1 - q.y0 > 0);
    const corridor = f.circulation.some((q) => q.kind === 'CORRIDOR' && overlap(q.rect.x0, q.rect.x1, end.x0, end.x1) > 0 && overlap(q.rect.y0, q.rect.y1, end.y0, end.y1) > 0);
    return { exit: end, side, unitId: hits[0]!.id, piece, parts, corridor };
  }
  return null;
}

interface Pick { unitId: Id; piece: Rect; F: Side; foyerLow: boolean; accessOnF: boolean; accessSide: Side; others: Rect[]; score: number }

/** Feld am Kern mit Fassade und Zugang zum Kern bzw. zum Flur/Gang dieses Kerns */
function pickField(f: FloorLike, c: CoreLayout, taken: Set<Id>): Pick | null {
  // Zugang über Podest, Flur oder Gang des Kerns (nicht durch den Kern selbst); der offene Gang liegt im Erdgeschoss im Freien
  const circ = f.circulation.filter((x) => x.coreId === c.placement.id);
  const access = circ.map((x) => x.rect);
  const gallery = circ.filter((x) => x.kind === 'GALLERY').map((x) => x.rect);
  const coreSides = SIDES.filter((s) => onOutline(c.placement.rect, s, f.outline, 700).len > 0);
  const cc = centre(c.placement.rect);
  let best: Pick | null = null;
  for (const u of f.units) {
    if (taken.has(u.id)) continue;
    const rs = rectsOf(u.polygon);
    if (!rs) continue;
    for (const piece of rs) {
      const acc = SIDES.map((s) => ({ s, len: Math.max(0, ...access.map((q) => contact(piece, s, q))) })).filter((x) => x.len >= HH_EG.kern);
      if (!acc.length) continue;
      const nearCore = SIDES.some((s) => contact(piece, s, c.placement.rect) >= HH_EG.kern) ? 2 : 1;
      for (const F of SIDES) {
        const fac = Math.max(onOutline(piece, F, f.outline).len, ...gallery.map((q) => contact(piece, F, q)), 0);
        if (fac < HH_EG.minFacade) continue;
        const along = F === 'S' || F === 'N' ? piece.x1 - piece.x0 : piece.y1 - piece.y0;
        if (along < HH_EG.minFacade) continue;
        // Zugang: über die ganze Tiefe (gegenüber oder an der Fassade selbst) oder an einer Stirnseite
        const through = acc.find((x) => x.s === F || x.s === OPP[F]);
        const ends = acc.filter((x) => x.s !== F && x.s !== OPP[F]);
        let foyerLow: boolean, accessSide: Side;
        const lowSide: Side = F === 'S' || F === 'N' ? 'W' : 'S';
        if (through) {
          accessSide = through.s;
          const pc = centre(piece);
          foyerLow = F === 'S' || F === 'N' ? cc.x < pc.x : cc.y < pc.y;
        } else {
          accessSide = ends[0]!.s;
          foyerLow = accessSide === lowSide;
        }
        const score = nearCore * 10 + (coreSides.includes(F) ? 5 : 0) + (accessSide === F ? 0 : 1) + area(piece) / 100;
        if (!best || score > best.score) best = { unitId: u.id, piece, F, foyerLow, accessOnF: accessSide === F, accessSide, others: rs.filter((r) => r !== piece), score };
      }
    }
  }
  return best;
}

/** Rahmen eines Feldes: t längs der Fassade F (ab dem Ende `low` bzw. dem anderen), n von der Fassade nach innen */
function frameOf(P: Rect, F: Side, low: boolean) {
  const horiz = F === 'S' || F === 'N';
  const L = horiz ? P.x1 - P.x0 : P.y1 - P.y0;
  const D = horiz ? P.y1 - P.y0 : P.x1 - P.x0;
  const pt = (t: number, n: number): Vec2 => {
    const ta = horiz ? (low ? P.x0 + t : P.x1 - t) : (low ? P.y0 + t : P.y1 - t);
    const na = F === 'S' ? P.y0 + n : F === 'N' ? P.y1 - n : F === 'W' ? P.x0 + n : P.x1 - n;
    return horiz ? { x: ta, y: na } : { x: na, y: ta };
  };
  return {
    L, D, pt,
    box: (t0: number, t1: number, n0: number, n1: number): Vec2[] => [pt(t0, n0), pt(t1, n0), pt(t1, n1), pt(t0, n1)],
    segT: (t0: number, t1: number, n: number): Segment => ({ a: pt(t0, n), b: pt(t1, n) }),
    segN: (t: number, n0: number, n1: number): Segment => ({ a: pt(t, n0), b: pt(t, n1) }),
  };
}

type Rooms = HochhausGroundFloor['rooms'];
type Doors = HochhausGroundFloor['doors'];

/** Müll- und Fahrradraum als Streifen über die ganze Tiefe ab t, je mit Tür in der Fassade */
function sideRooms(fr: ReturnType<typeof frameOf>, t: number, len: number, want: { muell: boolean; fahrrad: boolean }, rooms: Rooms, doors: Doors): void {
  let muell = 0, fahrrad = 0;
  if (want.muell && want.fahrrad) {
    if (len >= HH_EG.muell + HH_EG.fahrradMin) { muell = HH_EG.muell; fahrrad = len - muell; }
    else if (len >= HH_EG.fahrradMin) muell = len;
  } else if (want.muell && len >= HH_EG.fahrradMin) muell = len;
  else if (want.fahrrad && len >= HH_EG.fahrradMin) fahrrad = len;
  const put = (kind: 'muell' | 'fahrrad', w: number, door: number) => {
    rooms.push({ kind, outline: fr.box(t, t + w, 0, fr.D), area: (w * fr.D) / 1e6 });
    doors.push({ kind: 'aussen', seg: fr.segT(t + w / 2 - door / 2, t + w / 2 + door / 2, 0) });
    t += w;
  };
  if (muell) put('muell', muell, HH_EG.aussen);
  if (fahrrad) put('fahrrad', fahrrad, HH_EG.fahrradDoor);
}

/** Eingangszone in einem Feld: Foyer am Zugang, Brandmeldezentrale an der Fassade, dann Müll- und Fahrradraum; übrige Teile des Feldes */
function layoutField(p: Pick, outline: Polygon): Pick & { rooms: Rooms; doors: Doors } {
  const fr = frameOf(p.piece, p.F, p.foyerLow);
  const { L, D, pt, box, segT, segN } = fr;
  const rooms: Rooms = [];
  const doors: Doors = [];
  const fy = Math.min(L, HH_EG.foyer);
  const rest = L - fy;
  const foyerEnd = rest >= HH_EG.fahrradMin ? fy : L;
  // BMZ an der Fassade am Ende des Foyers (vom Kern abgewandt), Foyer als L
  const [bw, bd0] = HH_EG.bmz;
  const bd = Math.min(bd0, Math.max(1500, D - 1500));
  const bmzOk = foyerEnd >= bw + HH_EG.entrance + 300 && D >= bd + 1200;
  if (bmzOk) {
    rooms.push({ kind: 'foyer', outline: [pt(0, 0), pt(foyerEnd - bw, 0), pt(foyerEnd - bw, bd), pt(foyerEnd, bd), pt(foyerEnd, D), pt(0, D)], area: (foyerEnd * D - bw * bd) / 1e6 });
    rooms.push({ kind: 'bmz', outline: box(foyerEnd - bw, foyerEnd, 0, bd), area: (bw * bd) / 1e6 });
    doors.push({ kind: 'innen', seg: segN(foyerEnd - bw, bd / 2 - HH_EG.innen / 2, bd / 2 + HH_EG.innen / 2) });
  } else rooms.push({ kind: 'foyer', outline: box(0, foyerEnd, 0, D), area: (foyerEnd * D) / 1e6 });
  // Feuerwehreingang in der Fassade, im freien Teil des Foyers
  const em = (bmzOk ? foyerEnd - bw : foyerEnd) / 2;
  doors.push({ kind: 'feuerwehr', seg: segT(em - HH_EG.entrance / 2, em + HH_EG.entrance / 2, 0) });
  // Zugang zum Kern: gegenüber der Fassade oder an der Stirnseite des Foyers (t = 0); am offenen Gang ist es der Eingang selbst
  if (!p.accessOnF) {
    if (p.accessSide === OPP[p.F]) doors.push({ kind: 'kern', seg: segT(em - HH_EG.kern / 2, em + HH_EG.kern / 2, D) });
    else { const m = Math.max(HH_EG.kern / 2 + 200, D / 2); doors.push({ kind: 'kern', seg: segN(0, m - HH_EG.kern / 2, m + HH_EG.kern / 2) }); }
  }
  if (foyerEnd < L) sideRooms(fr, foyerEnd, L - foyerEnd, { muell: true, fahrrad: true }, rooms, doors);
  // übrige Teile des Feldes (L-Form): an einer Fassade Müll- bzw. Fahrradraum, sonst Nebenraum
  for (const o of p.others) {
    const has = (k: GroundRoomKind) => rooms.some((r) => r.kind === k);
    const F = SIDES.map((s) => ({ s, len: onOutline(o, s, outline).len })).sort((x, y) => y.len - x.len)[0]!;
    const along = F.s === 'S' || F.s === 'N' ? o.x1 - o.x0 : o.y1 - o.y0;
    const want = { muell: !has('muell'), fahrrad: !has('fahrrad') };
    const n0 = rooms.length;
    if (F.len >= along - HH_EG.tol && (want.muell || want.fahrrad)) sideRooms(frameOf(o, F.s, true), 0, along, want, rooms, doors);
    if (rooms.length === n0) rooms.push({ kind: 'neben', outline: [{ x: o.x0, y: o.y0 }, { x: o.x1, y: o.y0 }, { x: o.x1, y: o.y1 }, { x: o.x0, y: o.y1 }], area: area(o) });
  }
  return { ...p, rooms, doors };
}

const fm = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Erdgeschoss eines Hochhaus-Regelgeschosses (nur Kerne mit Hochhausteilen); null ohne Hochhauskern */
export function hochhausGroundFloor(f: FloorLike): HochhausGroundFloor | null {
  const cores = f.cores.filter((c) => !!c.placement.baustein.hochhaus && c.placement.position !== 'external');
  if (!cores.length) return null;
  const taken = new Set<Id>();
  const out: HochhausGroundFloor = { unitIds: [], rooms: [], doors: [], stairExits: [], checks: [] };
  const exits: { kind: StairExit; seg?: Segment }[] = [];
  const fields: ReturnType<typeof layoutField>[] = [];
  let missing = 0, corridorCut = false, exitLen = 0;
  // eigener Ausgang (Nr. 4.2.5): Raum ohne Öffnungen von der Treppenraumwand zur Fassade; das Feld trägt daneben das Foyer (erster
  // Ausgang des Kerns) bzw. Nebenräume (zweiter Ausgang beim Scherentreppenhaus)
  const ownExit = (c: CoreLayout, x: NonNullable<ReturnType<typeof exitThrough>>, foyer: boolean): Pick | null => {
    corridorCut ||= x.corridor;
    exitLen = Math.max(exitLen, (x.side === 'S' || x.side === 'N' ? x.exit.y1 - x.exit.y0 : x.exit.x1 - x.exit.x0) / 1000);
    out.rooms.push({ kind: 'ausgang', outline: [{ x: x.exit.x0, y: x.exit.y0 }, { x: x.exit.x1, y: x.exit.y0 }, { x: x.exit.x1, y: x.exit.y1 }, { x: x.exit.x0, y: x.exit.y1 }], area: area(x.exit) });
    const fr = frameOf(x.exit, OPP[x.side], true);
    const w = HH_EG.stairDoor, mid = fr.L / 2;
    out.doors.push({ kind: 'treppe', seg: fr.segT(mid - w / 2, mid + w / 2, 0) }, { kind: 'treppe', seg: fr.segT(mid - w / 2, mid + w / 2, fr.D) });
    taken.add(x.unitId);
    if (!foyer) {
      for (const o of x.parts) out.rooms.push({ kind: 'neben', outline: [{ x: o.x0, y: o.y0 }, { x: o.x1, y: o.y0 }, { x: o.x1, y: o.y1 }, { x: o.x0, y: o.y1 }], area: area(o) });
      out.unitIds.push(x.unitId);
      return null;
    }
    // Eingangszone im größeren Teil des Feldes neben dem Ausgang, Zugang über den Flur gegenüber der Fassade
    const [a, b] = x.parts.length === 2 ? x.parts : [x.parts[0]!, null];
    const big = !b || area(a!) >= area(b) ? a! : b;
    const small = big === a ? b : a;
    const acc = circOf(f, c).some((q) => contact(big, OPP[x.side], q) >= HH_EG.kern);
    const horiz = x.side === 'S' || x.side === 'N';
    const foyerLow = horiz ? big.x0 >= x.exit.x1 - 1 : big.y0 >= x.exit.y1 - 1;
    return { unitId: x.unitId, piece: big, F: x.side, foyerLow, accessOnF: false, accessSide: acc ? OPP[x.side] : (horiz ? (foyerLow ? 'W' : 'E') : (foyerLow ? 'S' : 'N')), others: small ? [small] : [], score: 0 };
  };
  let stairs = 0;
  for (const c of cores) {
    // Dok. 81 §22: Scherentreppenhaus K3-S – zwei Treppenräume, je ein eigener Ausgang von einer Stirnseite des Schachts zur Fassade
    if (c.placement.baustein.hochhaus?.variant === 'K3-S') {
      const st = c.stairRect;
      const ends: Side[] = st.x1 - st.x0 >= st.y1 - st.y0 ? ['W', 'E'] : ['S', 'N'];
      let p: Pick | null = null;
      for (const sd of ends) {
        stairs++;
        const x = exitThrough(c, f, taken, [sd]);
        exits.push({ kind: x ? 'ausgang' : 'keiner' });
        out.stairExits.push(x ? 'ausgang' : 'keiner');
        if (x) p = ownExit(c, x, !p) ?? p;
      }
      if (!p) { missing++; continue; }
      const l = layoutField(p, f.outline);
      fields.push(l);
      out.unitIds.push(p.unitId);
      out.rooms.push(...l.rooms);
      out.doors.push(...l.doors);
      continue;
    }
    stairs++;
    const ex = stairExit(c, f.outline);
    exits.push(ex);
    out.stairExits.push(ex.kind);
    if (ex.seg && ex.kind === 'fassade') out.doors.push({ kind: 'treppe', seg: ex.seg });
    let p = ex.kind === 'keiner' ? null : pickField(f, c, taken);
    if (ex.kind === 'keiner') {
      const x = exitThrough(c, f, taken);
      if (x) {
        out.stairExits[out.stairExits.length - 1] = 'ausgang';
        exits[exits.length - 1] = { kind: 'ausgang' };
        p = ownExit(c, x, true);
      }
    }
    if (!p) { missing++; continue; }
    taken.add(p.unitId);
    const l = layoutField(p, f.outline);
    fields.push(l);
    out.unitIds.push(p.unitId);
    out.rooms.push(...l.rooms);
    out.doors.push(...l.doors);
  }
  const n = stairs;
  const fass = exits.filter((e) => e.kind === 'fassade').length, gang = exits.filter((e) => e.kind === 'gang').length;
  const own = exits.filter((e) => e.kind === 'ausgang').length;
  const none = n - fass - gang - own;
  out.checks.push({
    id: 'HH-EG-AUSGANG', title_de: 'Ausgang des Treppenraums ins Freie', severity: 'warning',
    status: none ? 'fail' : 'pass',
    message_de: none
      ? `${none} von ${n} Treppenräumen ohne unmittelbaren Ausgang ins Freie: im Erdgeschoss einen Raum ohne Öffnungen zu anderen Räumen bis zum Ausgang vorsehen, Wände wie die des Treppenraums.`
      : own
        ? `${own > 1 ? `${own} Treppenräume liegen innen: im Erdgeschoss je ein` : 'Der Treppenraum liegt innen: im Erdgeschoss'} eigener Ausgang ${fm(exitLen, 2)} m lang und ${fm(HH_EG.exit / 1000 - 0.3, 2)} m breit von der Treppenraumwand zur Fassade, ohne Öffnungen zu anderen Räumen, Wände wie die des Treppenraums${corridorCut ? '; der Flur endet im Erdgeschoss beidseits am Ausgang' : ''}.`
        : gang && !fass
        ? 'Der Treppenraum führt auf den offenen Gang, der im Erdgeschoss im Freien liegt: Ausgang unmittelbar ins Freie.'
        : fass && !gang
          ? 'Der Treppenraum liegt an der Außenwand: im Erdgeschoss Tür unmittelbar ins Freie.'
          : 'Jeder Treppenraum hat im Erdgeschoss einen Ausgang unmittelbar ins Freie (Außenwand oder offener Gang).',
  });
  const fyArea = fields.reduce((a, x) => a + x.rooms.filter((r) => r.kind === 'foyer').reduce((s, r) => s + r.area, 0), 0);
  out.checks.push({
    id: 'HH-EG-FW-EINGANG', title_de: 'Feuerwehreingang mit Foyer am Kern', severity: 'warning',
    status: missing ? 'fail' : 'pass',
    message_de: missing
      ? `Für ${missing} von ${cores.length} Hochhauskernen fand sich im Erdgeschoss kein Wohnungsfeld mit Fassade am Kern: Feuerwehreingang und Foyer von Hand planen.`
      : `Im Erdgeschoss weicht ${fields.length === 1 ? 'eine Wohnung' : `je Kern eine Wohnung (${fields.length})`} am Kern dem Foyer (${fm(fyArea)} m²) mit Feuerwehreingang an der Fassade und Zugang zu Treppenraum und Feuerwehraufzug.`,
    ...(fields.length ? { measured: Math.round(fyArea * 10) / 10, unit: 'm²' } : {}),
  });
  const bmz = fields.filter((x) => x.rooms.some((r) => r.kind === 'bmz')).length;
  out.checks.push({
    id: 'HH-EG-BMZ', title_de: 'Anzeige- und Bedieneinrichtungen der Feuerwehr', severity: 'warning',
    status: !fields.length ? 'notCheckable' : bmz === fields.length ? 'pass' : 'fail',
    message_de: !fields.length
      ? 'Ohne Foyer nicht geplant.'
      : bmz === fields.length
        ? `Raum ${fm(HH_EG.bmz[0] / 1000, 2)} × ${fm(HH_EG.bmz[1] / 1000, 2)} m neben dem Feuerwehreingang für Brandmeldezentrale und Feuerwehr-Anzeige- und Bedienteil (Annahme, mit dem Brandschutzplaner abstimmen).`
        : 'Das Foyer ist zu klein für einen eigenen Raum: Anzeige- und Bedieneinrichtungen als Nische im Foyer neben dem Eingang.',
  });
  const sum = (k: GroundRoomKind) => fields.reduce((a, x) => a + x.rooms.filter((r) => r.kind === k).reduce((q, r) => q + r.area, 0), 0);
  const mu = sum('muell'), fa = sum('fahrrad');
  out.checks.push({
    id: 'HH-EG-NEBEN', title_de: 'Müll- und Fahrradraum im Erdgeschoss', severity: 'info',
    status: !fields.length ? 'notCheckable' : 'pass',
    message_de: !fields.length
      ? 'Ohne Foyer nicht geplant.'
      : `${mu ? `Müllraum ${fm(mu)} m²` : 'kein Müllraum im Feld'}, ${fa ? `Fahrradraum ${fm(fa)} m²` : 'kein Fahrradraum im Feld'}, je mit Tür ins Freie (Abfallschächte sind unzulässig, Nr. 7.2.4)${!mu || !fa ? '; das Übrige im Untergeschoss oder außen' : ''}.`,
  });
  return out;
}
