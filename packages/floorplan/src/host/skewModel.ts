/**
 * Dok. 53, Etappe E3: Rückdrehen an einer schiefen Ecke auf dem Bauteilmodell (`skewModel`) statt auf Zeichnungspunkten.
 *
 * Eingabe ist eine platzierte, rechtwinklig geplante Variante (gebäudelokale Meter) mit ihrem Bauteilmodell (`model`, E2) und den
 * Knickdaten. Ablauf:
 *
 *  1. Wandlinien: kollineare, zusammenhängende Wände des Modells bilden eine durchlaufende Linie (eine Lage, eine Lage der Achse).
 *     Raumkanten ohne Wand (Podest am Treppenlauf, Kanten der Freisitze) werden Hilfslinien. Jede Raumkante liegt auf einer Linie
 *     (Achse ± Versatz, i. d. R. die halbe Wandstärke).
 *  2. Lage A/B je Linie (A = erster Schenkel unverändert, B = um die Innenecke P gedreht): Fassaden und Linien, die aus dem Gelenk
 *     in einen Schenkel reichen, sind festgelegt. Bad, WC, Abstell, HWR, Schacht, Treppenlauf, Aufzug und Freisitze sind starr: alle
 *     ihre Linien haben dieselbe Lage. Räume, deren Linien beide Lagen haben, werden zum Ausgleichsraum (Viereck mit Δ-Winkel):
 *     bevorzugt Podest/Treppenhaus, dann Aufenthaltsräume an der Fassade, Diele und Flur zuletzt. Gesucht ist der billigste Schnitt
 *     (Hypergraph-Schnitt über den größten Fluss); Ketten starrer Räume zwischen beiden Schenkeln sind unlösbar.
 *  3. Lage der Linien: jede Linie und jeder starre Raum ist ein starrer Körper (Drehung seiner Lage + Verschiebung). Die
 *     Verschiebung kommt aus einem Verschiebungsfeld: im Gelenk bilinear (Viereck rechtwinklig → echt, wie skewDTO), dazu ein
 *     Gleiten der Gelenkgruppe längs beider Außenfassaden um sA bzw. sB, das in den Schenkeln über eine Rampe ausläuft – der
 *     Versatz der Außenecke (≈ Tiefe · tan Δ) verteilt sich so auf mehrere Räume längs der Fassade (Innenwände senkrecht zur
 *     Fassade verschieben sich parallel), statt allein im Eckraum zu liegen. Gemeinsame Linien zwingen die Körper auf dieselbe
 *     Achse (Gauss-Seidel-Projektion); Fassaden und Linien tief im Schenkel liegen fest. Wandrichtungen ändern sich nie.
 *  4. Neu abgeleitet: Raumpolygone als Schnitt ihrer verschobenen Kantenlinien (Flächen exakt), starre Räume als Ganzes; Wände mit
 *     Knoten als Schnitt der Achsen (Vorrang außen > Trennwand > Kern > innen); Türen und Fenster auf ihrer Achse (Laibung geprüft,
 *     sonst längs der Achse geglitten); Türblatt, Aufschlag, Fenster, Möbel und Balkone starr mit Wand, Raum bzw. Fassade; Möbel,
 *     die nicht mehr in den Raum passen, gleiten längs ihrer Wand oder entfallen (Befund). Die Zeichnung (Wandflächen und
 *     -konturen, Kern, Öffnungen, Möbel) wird aus dem gedrehten Modell erzeugt, nicht verzerrt.
 *  5. Das Modell im DTO liegt danach im Gebäuderahmen (frame = Einheitsrahmen, `skew.rectified: false`, Stufe 4 = „model“).
 *
 * Die Wahl (Schnitt × Gleiten sA/sB) erfolgt über eine schnelle Bewertung (Flächenverlust, Mindestflächen/-breiten, gültige
 * Polygone, Laibungen); die Regelprüfung (checkSkewVariant, checkPlanDTO) macht der Aufrufer (index.ts, skewTryModel).
 * Unterstützt: genau ein Knick je Teilstück und ein Modell je Variante (sonst `unsafe`, die Variante geht an Stufe 3).
 */
import type { Polygon } from '@/model';
import { clipUnion } from '@/geom';
import type { PtM } from './adapter';
import type { SkewBend, SkewRules } from './skew';
import { modelToBuilding, type FloorPlanModelDTO, type ModelWallKind } from './model';
import type { FloorPlanDrawDTO, FloorPlanVariantDTO } from './dto';

type Lage = 'A' | 'B';
/** Kern in allen Geschossen starr (nur Drehung seiner Lage): Probe, abschaltbar mit SKEW_CORE_FREE=1 */
const CORE_RIGID_ALL = typeof process === 'undefined' || process.env?.['SKEW_CORE_FREE'] !== '1';
const DEBUG = typeof process !== 'undefined' && process.env?.['SKEW_MODEL_DEBUG'] === '1';
type V2 = PtM;

const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V2, k: number): V2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: V2, b: V2): number => a.x * b.x + a.y * b.y;
const cross = (a: V2, b: V2): number => a.x * b.y - a.y * b.x;
const len = (a: V2): number => Math.hypot(a.x, a.y);
const unit = (a: V2): V2 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
const rotV = (a: V2, th: number): V2 => ({
  x: a.x * Math.cos(th) - a.y * Math.sin(th),
  y: a.x * Math.sin(th) + a.y * Math.cos(th),
});
const rotAbout = (p: V2, c: V2, th: number): V2 => add(c, rotV(sub(p, c), th));
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const rp = (p: V2): V2 => ({ x: r3(p.x), y: r3(p.y) });
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const centroidOf = (pts: readonly V2[]): V2 =>
  pts.reduce((s, q) => ({ x: s.x + q.x / pts.length, y: s.y + q.y / pts.length }), { x: 0, y: 0 });
function signedArea(r: readonly V2[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}
/** Schnitt zweier Geraden (Punkt + Richtung); null bei (nahezu) parallelen */
function lineX(p: V2, d: V2, q: V2, e: V2): V2 | null {
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(q, p), e) / den;
  return add(p, mul(d, t));
}
function pip(p: V2, poly: readonly V2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if (b.y > p.y !== a.y > p.y && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y || 1e-12) + b.x) inside = !inside;
  }
  return inside;
}
function distToSeg(p: V2, a: V2, b: V2): number {
  const d = sub(b, a);
  const l2 = dot(d, d) || 1;
  const t = clamp(dot(sub(p, a), d) / l2, 0, 1);
  return len(sub(p, add(a, mul(d, t))));
}
function distToPoly(p: V2, poly: readonly V2[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distToSeg(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return d;
}
/** kleinste Breite (Feret) eines Polygons */
/** engste Stelle eines Polygons: kleinster Abstand einer Ecke zu einer Kante, an der sie nicht liegt */
function throat(poly: readonly V2[]): number {
  const n = poly.length;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const p = poly[i]!;
    for (let j = 0; j < n; j++) {
      if (j === i || (j + 1) % n === i) continue;
      const a = poly[j]!,
        b = poly[(j + 1) % n]!;
      const ab = sub(b, a);
      const l2 = dot(ab, ab);
      if (l2 < 0.0025) continue;
      const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
      best = Math.min(best, len(sub(p, add(a, mul(ab, t)))));
    }
  }
  return best;
}
function feret(poly: readonly V2[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const l = len(sub(b, a));
    if (l < 0.05) continue;
    const n = { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of poly) {
      const d = dot(p, n);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    best = Math.min(best, hi - lo);
  }
  return Number.isFinite(best) ? best : 0;
}
/** einfaches Polygon (keine sich schneidenden nicht benachbarten Kanten) */
function isSimple(r: readonly V2[]): boolean {
  const n = r.length;
  if (n < 3) return false;
  const segX = (a: V2, b: V2, c: V2, d: V2): boolean => {
    const o = (p: V2, q: V2, s: V2) => cross(sub(q, p), sub(s, p));
    const d1 = o(a, b, c);
    const d2 = o(a, b, d);
    const d3 = o(c, d, a);
    const d4 = o(c, d, b);
    return (
      ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) &&
      ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))
    );
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segX(r[i]!, r[(i + 1) % n]!, r[j]!, r[(j + 1) % n]!)) return false;
    }
  }
  return true;
}
/** kollineare und doppelte Punkte entfernen */
function cleanRing(r: readonly V2[]): V2[] {
  let out = r.filter((p, i) => len(sub(p, r[(i + 1) % r.length]!)) > 1e-4);
  for (let changed = true; changed && out.length > 3;) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]!;
      const p = out[i]!;
      const b = out[(i + 1) % out.length]!;
      const l = len(sub(b, a));
      if (l > 1e-6 && Math.abs(cross(sub(p, a), sub(b, a))) / l < 5e-4 && dot(sub(p, a), sub(b, p)) > 0) {
        out = out.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return out;
}

// ── Knick ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface BendFrame {
  P: V2;
  delta: number;
  aDir: V2;
  dBr: V2;
  dBt: V2;
  H2: number;
  H2v: number;
  u: (p: V2) => number;
  v: (p: V2) => number;
  legB: (p: V2) => boolean;
  inJoint: (p: V2, m: number) => boolean;
  /** Drehung der Lage (B: um P) */
  T: (L: Lage, p: V2) => V2;
  th: (L: Lage) => number;
  /** Verschiebungsfeld (rechtwinklig → echt) mit Gleiten sA/sB längs der Außenfassaden des Gelenks */
  disp: (p: V2, sA: number, sB: number) => V2;
  DA: number;
  DB: number;
  /** Versatz der Außenecke längs der Fassade (≈ Tiefe · tan Δ) */
  versatz: number;
  /** echtes Gelenk kleiner als das rechtwinklige */
  deficit: boolean;
  /** Staffelgeschoss: Kern exakt wie im Geschoss darunter (SkewBend.coreExact) */
  coreExact: boolean;
}

function bendFrame(b: SkewBend, outline: readonly V2[]): BendFrame {
  const P = b.P;
  const aDir = { x: -b.dA.x, y: -b.dA.y };
  const dBr = b.dBrect;
  const delta = b.delta;
  const H2 = 2 * b.h;
  const H2v = 2 * (b.hB ?? b.h);
  const u = (p: V2) => dot(sub(p, P), dBr);
  const v = (p: V2) => dot(sub(p, P), aDir);
  const cl = b.cl;
  const segOf = (p: V2): number => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const l2 = dot(d, d) || 1;
      const t = clamp(dot(sub(p, a), d) / l2, 0, 1);
      const dd = len(sub(p, add(a, mul(d, t))));
      if (dd < bd - 1e-9) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  const legB = (p: V2) => u(p) > 1e-6 && segOf(p) >= b.index;
  const inJoint = (p: V2, m: number) => u(p) <= m && u(p) >= -H2 - m && v(p) <= m && v(p) >= -H2v - m;
  const at = (uu: number, vv: number): V2 => add(P, add(mul(dBr, uu), mul(aDir, vv)));
  const C1 = at(-H2, -H2v);
  const C2 = at(-H2, 0);
  const C4 = at(0, -H2v);
  const C4t = rotAbout(C4, P, delta);
  const dBt = rotV(dBr, delta);
  const Po = lineX(C2, aDir, C4t, dBt) ?? C1;
  const d1 = sub(Po, C1);
  const d4 = sub(C4t, C4);
  // Rampenlänge in den Schenkeln: bis 8 m, nicht bis an das Ende des Schenkels (Stirnseite, Teilungsgrenze)
  const vmax = Math.max(0, ...outline.filter((p) => !legB(p)).map(v));
  const umax = Math.max(0, ...outline.filter((p) => legB(p)).map(u));
  const DA = vmax - 1.5 >= 2 ? Math.min(8, vmax - 1.5) : 0;
  const DB = umax - 1.5 >= 2 ? Math.min(8, umax - 1.5) : 0;
  const disp = (p: V2, sA: number, sB: number): V2 => {
    const uu = u(p);
    const vv = v(p);
    if (legB(p)) {
      const base = sub(rotAbout(p, P, delta), p);
      if (!DB || !sB) return base;
      const A = clamp(-vv / H2v, 0, 1);
      const ramp = clamp(1 - uu / DB, 0, 1);
      return add(base, mul(dBt, sB * A * ramp));
    }
    if (vv > 0) {
      if (!DA || !sA) return { x: 0, y: 0 };
      const w = clamp(-uu / H2, 0, 1);
      const ramp = clamp(1 - vv / DA, 0, 1);
      return mul(aDir, sA * w * ramp);
    }
    const A = clamp(-vv / H2v, 0, 1.2);
    const B = clamp((uu + H2) / H2, -0.2, 1);
    let d = add(mul(d1, A * (1 - B)), mul(d4, A * B));
    if (DA && sA) d = add(d, mul(aDir, sA * clamp(1 - A, 0, 1) * clamp(1 - B, 0, 1)));
    if (DB && sB) d = add(d, mul(dBt, sB * clamp(A, 0, 1) * clamp(B, 0, 1)));
    return d;
  };
  const quad = Math.abs(signedArea([P, C2, Po, C4t]));
  return {
    P,
    delta,
    aDir,
    dBr,
    dBt,
    H2,
    H2v,
    u,
    v,
    legB,
    inJoint,
    T: (L, p) => (L === 'B' ? rotAbout(p, P, delta) : p),
    th: (L) => (L === 'B' ? delta : 0),
    disp,
    DA,
    DB,
    versatz: Math.max(H2, H2v) * Math.tan(Math.abs(delta)),
    deficit: quad < H2 * H2v - 0.5,
    coreExact: !!b.coreExact,
  };
}

// ── Linien ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const KIND_RANK: Record<ModelWallKind, number> = {
  aussen: 0,
  trenn: 1,
  kern: 2,
  innen: 3,
  schacht: 4,
  bruestung: 5,
  virtuell: 6,
};
/**
 * Wandart für die Linien: die Wand zwischen Wohnung und Galerie (ab DTO 35 Außenwand mit facade 'galerie') rangiert wie bisher als
 * Brüstung – Achse statt Fassadenfläche, nachrangig gegenüber Außen-, Trenn- und Kernwänden (Rückdrehen unverändert).
 */
const lineKind = (w: { kind: ModelWallKind; facade?: string }): ModelWallKind =>
  w.kind === 'aussen' && w.facade === 'galerie' ? 'bruestung' : w.kind;
interface Line {
  id: number;
  p0: V2;
  dir: V2;
  n: V2;
  lo: number;
  hi: number;
  thick: number;
  rank: number;
  facade: boolean;
  /** Hilfslinie (Raumkante ohne Wand) */
  pseudo: boolean;
  walls: string[];
  /** festgelegte Lage (Fassade, reicht in einen Schenkel) */
  fixed: Lage | null;
  /** liegt fest (Fassade oder tief im Schenkel): keine Verschiebung gegenüber dem Feld */
  pinned: boolean;
}
const sOf = (l: Line, p: V2): number => dot(sub(p, l.p0), l.dir);
const oOf = (l: Line, p: V2): number => dot(sub(p, l.p0), l.n);

function makeLine(
  id: number,
  a: V2,
  b: V2,
  thick: number,
  rank: number,
  facade: boolean,
  pseudo: boolean,
  wall: string | null,
): Line | null {
  const d = sub(b, a);
  const L = len(d);
  if (L < 0.02) return null;
  let dir = unit(d);
  // Richtung normieren (für die Gruppierung kollinearer Linien)
  if (dir.x < -1e-9 || (Math.abs(dir.x) <= 1e-9 && dir.y < 0)) dir = mul(dir, -1);
  const n = { x: -dir.y, y: dir.x };
  const p0 = a;
  const sa = 0;
  const sb = dot(sub(b, a), dir);
  return {
    id,
    p0,
    dir,
    n,
    lo: Math.min(sa, sb),
    hi: Math.max(sa, sb),
    thick,
    rank,
    facade,
    pseudo,
    walls: wall ? [wall] : [],
    fixed: null,
    pinned: false,
  };
}
/** kollinear (gleiche Achse) und zusammenhängend */
function sameAxis(x: Line, y: Line, gap: number): boolean {
  if (Math.abs(cross(x.dir, y.dir)) > 1e-3) return false;
  if (Math.abs(oOf(x, y.p0)) > 0.01) return false;
  const a = sOf(x, add(y.p0, mul(y.dir, y.lo * Math.sign(dot(x.dir, y.dir) || 1))));
  const b = sOf(x, add(y.p0, mul(y.dir, y.hi * Math.sign(dot(x.dir, y.dir) || 1))));
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return lo <= x.hi + gap && hi >= x.lo - gap;
}
function mergeInto(x: Line, y: Line): void {
  for (const s of [y.lo, y.hi]) {
    const q = add(y.p0, mul(y.dir, s));
    const t = sOf(x, q);
    x.lo = Math.min(x.lo, t);
    x.hi = Math.max(x.hi, t);
  }
  x.thick = Math.max(x.thick, y.thick);
  x.rank = Math.min(x.rank, y.rank);
  x.facade ||= y.facade;
  x.pseudo &&= y.pseudo;
  x.walls.push(...y.walls);
}

// ── Polygone (Räume, Wohnungen, Kern …) ─────────────────────────────────────────────────────────────────────────────────
type PolyKind = 'room' | 'unit' | 'outline' | 'landing' | 'stair' | 'lift' | 'circ' | 'shaft' | 'freisitz';
interface PolyRef {
  kind: PolyKind;
  pts: V2[];
  rigid: boolean;
  /** Raumtyp (Räume, Erschließung) */
  type: string;
  /** Kanten → Linie + Versatz von der Achse (null: keine Linie) */
  edges: ({ line: number; off: number } | null)[];
  /** Index im DTO (Wohnung, Raum) */
  ui?: number;
  ri?: number;
  ci?: number;
  fi?: number;
  si?: number;
}
const RIGID_TYPES: ReadonlySet<string> = new Set(['BAD', 'WC', 'ABSTELL', 'HWR', 'SCHACHT']);
const HABIT: ReadonlySet<string> = new Set([
  'WOHNEN',
  'WOHNKUECHE',
  'ESSEN',
  'SCHLAFEN',
  'ZIMMER',
  'SCHALTZIMMER',
  'KUECHE',
]);
const DIELE_FLUR: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);

/** Kante (p → q) einer Linie zuordnen: parallel, Abstand höchstens halbe Wandstärke (+3 cm), Überdeckung */
function matchEdge(
  lines: readonly Line[],
  p: V2,
  q: V2,
  pseudoOnly = false,
  minOv = 0.05,
): { line: number; off: number } | null {
  const d = sub(q, p);
  const L = len(d);
  if (L < 0.01) return null;
  const e = mul(d, 1 / L);
  const mid = mul(add(p, q), 0.5);
  let best: { line: number; off: number; score: number } | null = null;
  for (const l of lines) {
    if (pseudoOnly && !l.pseudo) continue;
    if (Math.abs(cross(e, l.dir)) > 2e-3) continue;
    const off = oOf(l, mid);
    if (Math.abs(off) > l.thick / 2 + 0.03) continue;
    const a = sOf(l, p);
    const b = sOf(l, q);
    const ext = l.thick / 2 + 0.06;
    const ov = Math.min(Math.max(a, b), l.hi + ext) - Math.max(Math.min(a, b), l.lo - ext);
    if (ov < Math.min(minOv, 0.5 * L)) continue;
    const faceErr = Math.min(Math.abs(Math.abs(off) - l.thick / 2), Math.abs(off));
    const score = ov - faceErr * 20 - (l.pseudo ? 0.01 : 0);
    if (!best || score > best.score) best = { line: l.id, off, score };
  }
  return best ? { line: best.line, off: best.off } : null;
}

// ── Schnitt (Lagenwahl) ──────────────────────────────────────────────────────────────────────────────────────────────────
class UF {
  p: number[];
  constructor(n: number) {
    this.p = Array.from({ length: n }, (_, i) => i);
  }
  find(x: number): number {
    while (this.p[x] !== x) {
      this.p[x] = this.p[this.p[x]!]!;
      x = this.p[x]!;
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[rb] = ra;
  }
}

/** Hypergraph-Schnitt: Knoten (Komponenten) A (Quelle) oder B (Senke); Hyperkanten (Ausgleichsräume) mit Kosten */
function hyperCut(n: number, fixed: (Lage | null)[], hyper: { nodes: number[]; cost: number }[]): Lage[] {
  const INF = 1e12;
  const N = n + 2 + 2 * hyper.length;
  const S = n;
  const T = n + 1;
  const cap = new Map<number, number>();
  const nb: number[][] = Array.from({ length: N }, () => []);
  const addE = (a: number, b: number, c: number) => {
    const k = a * N + b;
    if (!cap.has(k)) {
      nb[a]!.push(b);
      nb[b]!.push(a);
      if (!cap.has(b * N + a)) cap.set(b * N + a, 0);
    }
    cap.set(k, (cap.get(k) ?? 0) + c);
  };
  fixed.forEach((f, i) => {
    if (f === 'A') addE(S, i, INF);
    else if (f === 'B') addE(i, T, INF);
  });
  hyper.forEach((h, k) => {
    const ein = n + 2 + 2 * k;
    const eout = ein + 1;
    addE(ein, eout, h.cost);
    for (const v of h.nodes) {
      addE(v, ein, INF);
      addE(eout, v, INF);
    }
  });
  for (;;) {
    const prev = new Int32Array(N).fill(-1);
    prev[S] = S;
    const q = [S];
    for (let h = 0; h < q.length && prev[T]! < 0; h++) {
      const a = q[h]!;
      for (const b of nb[a]!)
        if (prev[b]! < 0 && (cap.get(a * N + b) ?? 0) > 1e-9) {
          prev[b] = a;
          q.push(b);
        }
    }
    if (prev[T]! < 0) break;
    let f = Infinity;
    for (let b = T; b !== S; b = prev[b]!) f = Math.min(f, cap.get(prev[b]! * N + b)!);
    if (f >= INF / 2) break;
    for (let b = T; b !== S; b = prev[b]!) {
      const a = prev[b]!;
      cap.set(a * N + b, cap.get(a * N + b)! - f);
      cap.set(b * N + a, (cap.get(b * N + a) ?? 0) + f);
    }
  }
  const reach = new Uint8Array(N);
  reach[S] = 1;
  const q = [S];
  for (let h = 0; h < q.length; h++) {
    const a = q[h]!;
    for (const b of nb[a]!)
      if (!reach[b] && (cap.get(a * N + b) ?? 0) > 1e-9) {
        reach[b] = 1;
        q.push(b);
      }
  }
  return Array.from({ length: n }, (_, i) => fixed[i] ?? (reach[i] ? 'A' : 'B'));
}

// ── Körper ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Body {
  lage: Lage;
  anchor: V2;
  tau: V2;
  w: number;
}
const applyBody = (F: BendFrame, b: Body, p: V2): V2 => add(add(rotV(sub(p, b.anchor), F.th(b.lage)), b.anchor), b.tau);

export interface SkewModelOptions {
  rules?: SkewRules;
  /** Schranke des Flächenverlusts je Aufenthaltsraum (Anteil) */
  maxRoomLoss?: number;
  /** Regelprüfung einer gebauten Lösung (Verstöße; leer = angenommen); ohne: die beste Lösung */
  accept?: (after: FloorPlanVariantDTO) => string[];
  /**
   * intern: Teilungspunkte durchlaufender Innenwände (gebäudelokal). Kollineare Wandstücke einer Wohnung beiderseits eines solchen Punkts
   * bilden zwei Linien, die verschiedene Lagen haben dürfen – so reißt eine Kette starrer Räume über eine gemeinsame Wandlinie auf.
   */
  cuts?: readonly V2[];
  /**
   * intern: Abstellräume (Schlüssel `Wohnung:Raum`), die den Keil aufnehmen dürfen statt starr zu gehen – nur, wenn eine Kette starrer Räume
   * über einen Eckkern beide Schenkel bindet und keine Wandlinie zum Teilen bleibt (Leipziger Straße, 96°-Ecke, Nutzer 17.12.2026:
   * sonst Stufe 3 mit schiefen Wänden in Zimmern und Möbeln in Wänden). Der Abstellraum wird leicht trapezförmig (Befund).
   */
  soft?: readonly string[];
}
/** höchstens so viele Teilungspunkte je Variante (jede Stufe probiert alle T-Stöße der Kette) */
const MAX_CUTS = 2;
/** Kern starr in einer Lage (kein Trapezkern), Nutzer 11.12.2026 */
const RECT_CORE = true;
/** Kernwände durch die Innenecke liegen fest (Innenecke Kern = Innenecke Fassade) */
const PIN_CORE_CORNER = true;

export type SkewModelResult = { after: FloorPlanVariantDTO; info: string[]; trapez: string[] } | { unsafe: string[] };

interface Geo {
  lines: Line[];
  polys: PolyRef[];
  lageOfLine: Lage[];
  lineBody: Body[];
  polyBody: (Body | null)[];
  residual: number;
  sA: number;
  sB: number;
  cons: Eq[];
  ineqs: readonly Ineq[];
}

/**
 * Rückdrehen einer platzierten Variante auf dem Bauteilmodell (Dok. 53 E3). Ergebnis: zurückgedrehte Variante (Regelprüfung beim
 * Aufrufer) oder Gründe, warum das Modell-Rückdrehen nicht anwendbar ist.
 */
export function skewModelVariant(
  vIn: FloorPlanVariantDTO,
  bends: readonly SkewBend[],
  opts: SkewModelOptions = {},
): SkewModelResult {
  if (bends.length !== 1) return { unsafe: ['Bauteilmodell: nur ein Knick je Teilstück'] };
  const md = vIn.model;
  if (!md || md.length !== 1) return { unsafe: ['Bauteilmodell fehlt'] };
  const model = md[0]!;
  const F = bendFrame(bends[0]!, vIn.outline);
  const maxLoss = opts.maxRoomLoss ?? 0.15;
  const rules = opts.rules;
  const toB = (p: [number, number]): V2 => modelToBuilding(model.frame, p);

  // 1. Linien aus den Wänden des Modells
  let lines: Line[] = [];
  const wallLine = new Map<string, number>();
  {
    const raw: Line[] = [];
    for (const w of model.walls) {
      const k = lineKind(w);
      const l = makeLine(raw.length, toB(w.a), toB(w.b), w.thickness, KIND_RANK[k], k === 'aussen', false, w.id);
      if (l) raw.push(l);
    }
    // kollinear und zusammenhängend, gleiche Wandart → eine Linie (durchlaufende Wand); virtuelle Grenzen setzen jede Wand fort.
    // Verschiedene Wände auf einer Achse (Kernwand → Wohnungstrennwand) dürfen verschiedene Lagen haben (Trapezkern).
    const uf = new UF(raw.length);
    const wOf = raw.map((l) => model.walls.find((w) => w.id === l.walls[0]));
    const kindOf = wOf.map((w) => (w ? lineKind(w) : 'innen'));
    const unitOf = wOf.map((w) => w?.unitId ?? '');
    const inner = (k: string) => k === 'innen' || k === 'virtuell';
    // gleiche Art; Innenwände und virtuelle Grenzen nur innerhalb derselben Wohnung
    const compatible = (i: number, j: number) =>
      inner(kindOf[i]!) || inner(kindOf[j]!)
        ? inner(kindOf[i]!) && inner(kindOf[j]!) && unitOf[i] === unitOf[j]
        : kindOf[i] === kindOf[j];
    // Teilungspunkt auf der gemeinsamen Achse, die beiden Stücke auf verschiedenen Seiten: nicht zusammenfassen (Innenwände)
    const cutBetween = (i: number, j: number): boolean =>
      inner(kindOf[i]!) &&
      (opts.cuts ?? []).some((c) => {
        const x = raw[i]!;
        const y = raw[j]!;
        if (Math.abs(oOf(x, c)) > 0.06) return false;
        const t = sOf(x, c);
        const ys = [y.lo, y.hi].map((q) => sOf(x, add(y.p0, mul(y.dir, q))));
        const [ylo, yhi] = [Math.min(...ys), Math.max(...ys)];
        return (x.hi <= t + 0.03 && ylo >= t - 0.03) || (yhi <= t + 0.03 && x.lo >= t - 0.03);
      });
    for (let i = 0; i < raw.length; i++)
      for (let j = i + 1; j < raw.length; j++)
        if (
          compatible(i, j) &&
          !cutBetween(i, j) &&
          (sameAxis(raw[i]!, raw[j]!, 0.05) || sameAxis(raw[j]!, raw[i]!, 0.05))
        )
          uf.union(i, j);
    const groups = new Map<number, Line[]>();
    raw.forEach((l, i) => {
      const r = uf.find(i);
      groups.set(r, [...(groups.get(r) ?? []), l]);
    });
    for (const g of groups.values()) {
      const base: Line = { ...g[0]!, id: lines.length, walls: [...g[0]!.walls] };
      for (const x of g.slice(1)) mergeInto(base, x);
      lines.push(base);
      for (const w of base.walls) wallLine.set(w, base.id);
    }
  }

  // 2. Polygone und Kantenzuordnung
  const polys: PolyRef[] = [];
  const pushPoly = (kind: PolyKind, pts: V2[], rigid: boolean, type: string, ix: Partial<PolyRef>) => {
    if (pts.length >= 3) polys.push({ kind, pts, rigid, type, edges: [], ...ix });
  };
  vIn.units.forEach((u, ui) => {
    pushPoly('unit', u.polygon, false, 'UNIT', { ui });
    u.rooms.forEach((r, ri) =>
      pushPoly('room', r.polygon, RIGID_TYPES.has(r.type) && !opts.soft?.includes(`${ui}:${ri}`), r.type, { ui, ri }),
    );
    u.freisitze.forEach((f, fi) => pushPoly('freisitz', f.polygon, true, 'FREISITZ', { ui, fi }));
  });
  vIn.cores.forEach((c, ci) => {
    pushPoly('stair', c.stair, true, 'STAIR', { ci });
    pushPoly('landing', c.landing, false, 'LANDING', { ci });
    if (c.lift) pushPoly('lift', c.lift, true, 'LIFT', { ci });
  });
  vIn.circulation.forEach((c, ci) => pushPoly('circ', c.polygon, false, c.kind, { ci }));
  vIn.shafts.forEach((s, si) => pushPoly('shaft', s, true, 'SCHACHT', { si }));
  pushPoly('outline', vIn.outline, false, 'OUTLINE', {});
  // Kanten zuordnen; starre Polygone zuerst (ihre freien Kanten werden Hilfslinien, an die z. B. das Podest stößt)
  const order = [...polys.keys()].sort((a, b) => Number(polys[b]!.rigid) - Number(polys[a]!.rigid));
  /** Kontakte des Kerninneren (Lauf, Aufzug) mit Kernwänden: Abstand ≥ 0 statt fester Bindung (Trapezkern) */
  const contacts: { poly: number; edge: number; wall: { line: number; off: number } }[] = [];
  const pseudoOf = new Map<number, PolyKind>();
  const newPseudo = (
    p: V2,
    q: V2,
    kind: PolyKind,
    mergeWith: (l: Line) => boolean,
  ): { line: number; off: number } | null => {
    const nl = makeLine(lines.length, p, q, 0, 7, false, true, null);
    if (!nl) return null;
    const hit = lines.find((l) => l.pseudo && mergeWith(l) && (sameAxis(l, nl, 0.02) || sameAxis(nl, l, 0.02)));
    if (hit) {
      mergeInto(hit, nl);
      return { line: hit.id, off: oOf(hit, p) };
    }
    lines.push(nl);
    pseudoOf.set(nl.id, kind);
    return { line: nl.id, off: 0 };
  };
  // Kanten, die über mehrere kollineare Wände verschiedener Art laufen (Kernwand → Trennwand), an der Grenze teilen: jede Teilkante
  // folgt ihrer Wand (bei verschiedener Lage knickt die Raumkante dort)
  for (const pr of polys) {
    if (pr.kind === 'stair' || pr.kind === 'lift' || pr.kind === 'freisitz') continue;
    const out: V2[] = [];
    pr.pts.forEach((p, i) => {
      out.push(p);
      const q = pr.pts[(i + 1) % pr.pts.length]!;
      const L = len(sub(q, p));
      if (L < 0.2) return;
      const e = mul(sub(q, p), 1 / L);
      const mid = mul(add(p, q), 0.5);
      const ivs: [number, number][] = [];
      for (const l of lines) {
        if (l.pseudo || Math.abs(cross(e, l.dir)) > 2e-3 || Math.abs(oOf(l, mid)) > l.thick / 2 + 0.03) continue;
        const a = dot(sub(add(l.p0, mul(l.dir, l.lo)), p), e);
        const b = dot(sub(add(l.p0, mul(l.dir, l.hi)), p), e);
        const lo = Math.max(0, Math.min(a, b));
        const hi = Math.min(L, Math.max(a, b));
        if (hi - lo > 0.05) ivs.push([lo, hi]);
      }
      if (ivs.length < 2) return;
      ivs.sort((x, y) => x[0] - y[0]);
      for (let k = 0; k + 1 < ivs.length; k++) {
        const cut = (ivs[k]![1] + ivs[k + 1]![0]) / 2;
        if (cut > 0.05 && cut < L - 0.05) out.push(add(p, mul(e, cut)));
      }
    });
    pr.pts = out;
  }
  for (const k of order) {
    const pr = polys[k]!;
    const core = pr.kind === 'stair' || pr.kind === 'lift';
    pr.edges = pr.pts.map((p, i) => {
      const q = pr.pts[(i + 1) % pr.pts.length]!;
      if (len(sub(q, p)) < 0.02) return null;
      if (core) {
        // Lauf und Aufzug eines Kerns bilden einen starren Block; an Kernwänden nur Kontakt (Keil im Kern möglich)
        const wall = matchEdge(
          lines.filter((l) => !l.pseudo),
          p,
          q,
        );
        const own = newPseudo(p, q, pr.kind, (l) => pseudoOf.get(l.id) === 'stair' || pseudoOf.get(l.id) === 'lift');
        if (wall && own) contacts.push({ poly: k, edge: i, wall });
        return own;
      }
      if (pr.kind === 'freisitz') {
        // Freisitz: nur an der Fassade gebunden, übrige Kanten frei
        const m = matchEdge(
          lines.filter((l) => l.facade),
          p,
          q,
          false,
          len(sub(q, p)),
        );
        return m ?? newPseudo(p, q, pr.kind, () => false);
      }
      const m = matchEdge(lines, p, q, false, pr.rigid ? 0.2 : 0.05);
      if (m) return m;
      return newPseudo(p, q, pr.kind, (l) => !pseudoOf.has(l.id) || pseudoOf.get(l.id) !== 'freisitz');
    });
  }
  lines = lines.map((l, i) => ({ ...l, id: i }));

  // festgelegte Lagen, festliegende Linien
  const rampA = (p: V2) =>
    F.DA > 0 && !F.legB(p) && F.v(p) > 0 && F.v(p) <= F.DA + 0.3 && F.u(p) >= -F.H2 - 0.5 && F.u(p) <= 0.5;
  const rampB = (p: V2) => F.DB > 0 && F.legB(p) && F.u(p) <= F.DB + 0.3 && F.v(p) >= -F.H2v - 0.5 && F.v(p) <= 0.5;
  for (const l of lines) {
    const samples: V2[] = [];
    const steps = Math.max(2, Math.ceil((l.hi - l.lo) / 0.5));
    for (let i = 0; i <= steps; i++) samples.push(add(l.p0, mul(l.dir, l.lo + ((l.hi - l.lo) * i) / steps)));
    // Kanten der Freisitze und des Kerninneren liegen nicht fest (sie gehen mit ihrem starren Teil)
    const free = l.pseudo && ['freisitz', 'stair', 'lift'].includes(pseudoOf.get(l.id) ?? '');
    const outs = free ? [] : samples.filter((p) => !F.inJoint(p, 0.3));
    const legs = new Set(outs.map((p) => (F.legB(p) ? 'B' : 'A') as Lage));
    if (legs.size === 1) l.fixed = [...legs][0]!;
    else if (legs.size === 2) l.fixed = F.legB(add(l.p0, mul(l.dir, (l.lo + l.hi) / 2))) ? 'B' : 'A';
    if (l.facade && !l.fixed) l.fixed = Math.abs(cross(l.dir, F.aDir)) < 0.1 ? 'A' : 'B';
    // fest: Fassade oder ganz außerhalb von Gelenk und Rampen
    l.pinned = !free && (l.facade || samples.every((p) => !F.inJoint(p, 0.3) && !rampA(p) && !rampB(p)));
  }

  // 3. Lagenwahl: Komponenten starrer Polygone, Schnitt über Ausgleichsräume
  const uf = new UF(lines.length);
  for (const pr of polys) {
    // Ecktreppenhäuser rechtwinklig (Nutzer 11.12.2026: „Alle Ecktreppenhäuser komplett rechtwinklig und einwandig zeichnen“): das
    // Podest geht starr mit Lauf und Aufzug – alle Kernwände an ihm in derselben Lage, kein Trapezkern
    if (!pr.rigid && !(RECT_CORE && pr.kind === 'landing')) continue;
    const ls = [...new Set(pr.edges.filter((e): e is { line: number; off: number } => !!e).map((e) => e.line))];
    for (let i = 1; i < ls.length; i++) uf.union(ls[0]!, ls[i]!);
  }
  // Kernwände, an denen Lauf oder Aufzug anliegen, gehen mit ihnen (Nutzer 13.12.2026: „Ecktreppenhaus rechtwinklig und die Winkel in
  // den Wohnungen ausgleichen“): an spitzen Ecken lag sonst die Kernwand zur Wohnung des zweiten Schenkels in dessen Lage und der Kern
  // wurde zum Trapez; so bleibt der Kern ein Rechteck, den Keil nimmt die Wohnung auf
  if (RECT_CORE) {
    for (const c of contacts) {
      const own = polys[c.poly]!.edges[c.edge];
      if (own && lines[c.wall.line]?.rank === KIND_RANK.kern) uf.union(own.line, c.wall.line);
    }
  }
  const compIx = new Map<number, number>();
  const compOf = (lineId: number): number => {
    const r = uf.find(lineId);
    if (!compIx.has(r)) compIx.set(r, compIx.size);
    return compIx.get(r)!;
  };
  lines.forEach((l) => compOf(l.id));
  const nc = compIx.size;
  const cfix: (Lage | null)[] = Array.from({ length: nc }, () => null);
  for (const l of lines) {
    if (!l.fixed) continue;
    const c = compOf(l.id);
    if (cfix[c] && cfix[c] !== l.fixed) {
      // Pfad (Breitensuche über starre Polygone und ihre Linien) von einer in A festgelegten zu einer in B festgelegten Linie
      const rig = polys.filter((pr) => pr.rigid || (RECT_CORE && pr.kind === 'landing'));
      const lineName = (id: number) => {
        const q = lines[id]!;
        const m = add(q.p0, mul(q.dir, (q.lo + q.hi) / 2));
        return `${q.pseudo ? 'H' : q.facade ? 'F' : 'W'}${q.fixed ?? ''}@${r3(m.x)},${r3(m.y)}`;
      };
      const start = lines.filter((q) => compOf(q.id) === c && q.fixed === 'A').map((q) => q.id);
      const prev = new Map<number, [number, string, number?]>();
      const seen = new Set(start);
      const qu = [...start];
      let goal = -1;
      for (let h = 0; h < qu.length && goal < 0; h++) {
        const x = qu[h]!;
        for (const pr of rig) {
          const ls = pr.edges.filter((e) => e).map((e) => e!.line);
          if (!ls.includes(x)) continue;
          for (const y of ls)
            if (!seen.has(y)) {
              seen.add(y);
              prev.set(y, [x, pr.type, polys.indexOf(pr)]);
              qu.push(y);
              if (lines[y]!.fixed === 'B') goal = y;
            }
        }
        // Kernwände gehen mit Lauf und Aufzug (RECT_CORE, Vereinigung oben über `contacts`): auch diese Kanten gehören zur Kette – sonst
        // blieb die Kette über einen Eckkern leer und keine Wandlinie wurde geteilt (Leipziger Straße, 96°-Ecke, Nutzer 17.12.2026)
        if (RECT_CORE) {
          for (const ct of contacts) {
            const own = polys[ct.poly]!.edges[ct.edge];
            if (!own || lines[ct.wall.line]?.rank !== KIND_RANK.kern) continue;
            const pair = own.line === x ? ct.wall.line : ct.wall.line === x ? own.line : -1;
            if (pair < 0 || seen.has(pair)) continue;
            seen.add(pair);
            prev.set(pair, [x, 'Kernwand']);
            qu.push(pair);
            if (lines[pair]!.fixed === 'B') goal = pair;
          }
        }
      }
      const chain: string[] = [];
      let y0 = goal;
      for (let y = goal; y >= 0 && prev.has(y); y = prev.get(y)![0]) {
        chain.unshift(`${lineName(y)} via ${prev.get(y)![1]}`);
        y0 = prev.get(y)![0];
      }
      if (y0 >= 0) chain.unshift(lineName(y0));
      if (goal >= 0) chain.push(lineName(goal));
      const why = `Bauteilmodell: Kette starrer Räume zwischen beiden Schenkeln (${chain.join(' – ')})`;
      // Kette über eine durchlaufende Innenwand (Abstellraum und Bad an derselben Wandlinie, 96°-Ecke bei 11,5 m Tiefe): die Linie an
      // einem T-Stoß ihrer Wandstücke teilen und neu rechnen – der Raum über dem Stoß nimmt den Knick als Ausgleichsraum auf
      if ((opts.cuts?.length ?? 0) < MAX_CUTS && goal >= 0) {
        const onChain = new Set<number>([y0]);
        for (let y = goal; prev.has(y); y = prev.get(y)![0]) onChain.add(y);
        const cands: V2[] = [];
        for (const id of onChain) {
          const ln = lines[id]!;
          if (ln.facade || ln.pseudo || ln.walls.length < 2) continue;
          for (const wid of ln.walls) {
            const w = model.walls.find((x) => x.id === wid);
            if (!w || (lineKind(w) !== 'innen' && lineKind(w) !== 'virtuell')) continue;
            for (const q of [toB(w.a), toB(w.b)]) {
              const t = sOf(ln, q);
              if (t > ln.lo + 0.3 && t < ln.hi - 0.3 && !cands.some((c) => len(sub(c, q)) < 0.05)) cands.push(q);
            }
          }
        }
        const fails: string[] = [];
        for (const c of cands) {
          const r = skewModelVariant(vIn, bends, { ...opts, cuts: [...(opts.cuts ?? []), c] });
          if ('after' in r) return { ...r, info: [...r.info, `Wandlinie geteilt bei ${r3(c.x)}, ${r3(c.y)}`] };
          fails.push(...r.unsafe);
        }
        if (cands.length && !fails.length) return { unsafe: [why] };
        if (cands.length) {
          const softR = softenChain();
          if (softR) return softR;
          return { unsafe: [why, ...[...new Set(fails)].slice(0, 3)] };
        }
      }
      return softenChain() ?? { unsafe: [why] };
      function softenChain(): SkewModelResult | null {
        if (goal < 0 || opts.soft?.length) return null;
        const keys: string[] = [];
        for (let y = goal; prev.has(y); y = prev.get(y)![0]) {
          const pi = prev.get(y)![2];
          const pr = pi !== undefined ? polys[pi] : undefined;
          if (pr && pr.kind === 'room' && pr.type === 'ABSTELL' && pr.ui !== undefined && pr.ri !== undefined)
            keys.push(`${pr.ui}:${pr.ri}`);
        }
        if (!keys.length) return null;
        const r = skewModelVariant(vIn, bends, { ...opts, soft: [...new Set(keys)] });
        return 'after' in r ? { ...r, info: [...r.info, `Abstellraum nimmt den Keil auf (${keys.length})`] } : null;
      }
    }
    cfix[c] = l.fixed;
  }
  // Kerne fest wie im Geschoss darunter (Staffelgeschoss, Nutzer 17.12.2026): Lauf und Aufzug in der Lage, mit der rectifyStaffel sie
  // geradegestellt hat (SkewBend.turnedCores) – nicht frei in beiden Lagen probieren, sonst liegt die Treppe um Δ verdreht
  const b0 = bends[0]!;
  if (b0.coreExact) {
    const turned = b0.turnedCores ?? [];
    for (const pr of polys) {
      if (pr.kind !== 'stair' && pr.kind !== 'lift') continue;
      const m = centroidOf(pr.pts);
      const lage: Lage = turned.some((t) => Math.hypot(t.x - m.x, t.y - m.y) < 2.5) ? 'B' : 'A';
      for (const e of pr.edges) if (e) cfix[compOf(e.line)] = lage;
    }
    // Wohnungstrennwände am Kern folgen dessen Ausrichtung (Nutzer 17.12.2026: „Wohnungstrennlinie folgen ebenfalls der
    // Orientierung des Kerns“): eine Trennwand, die an einer Kernwand ansetzt, liegt in der Lage des Kerns – auch wenn sie im
    // anderen Schenkel zur Fassade läuft; den Winkel nimmt der Raum an der Fassade auf
    const coreEdge = polys
      .filter((pr) => pr.kind === 'stair' || pr.kind === 'lift')
      .map((pr) => pr.edges.find((e) => e))
      .find((e) => e);
    const coreLage = coreEdge ? cfix[compOf(coreEdge.line)] : null;
    if (coreLage) {
      const segOf = (l: Line): [V2, V2] => [add(l.p0, mul(l.dir, l.lo)), add(l.p0, mul(l.dir, l.hi))];
      const distSeg = (p: V2, [a, b]: [V2, V2]): number => {
        const d = sub(b, a);
        const L2 = d.x * d.x + d.y * d.y;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / L2)) : 0;
        return len(sub(p, add(a, mul(d, t))));
      };
      const coreWalls = lines.filter((l) => !l.pseudo && l.rank === KIND_RANK.kern).map(segOf);
      // … außer sie läuft bis an eine Fassade des anderen Schenkels und steht quer zu ihr (Staffel Neustadt Abschnitt 1, 19.12.2026: die
      // Trennwand vom Kern zur Fassade lag in der Lage des Kerns, traf die Fassade um den Knickwinkel schief und band zwei Bäder über die
      // Gehrung – das Bauteilmodell scheiterte, Stufe 3 knickte die Wand). Dann gilt „Innenwände rechtwinklig an die Außenwand“ wie im
      // Regelgeschoss: die Wand liegt in der Lage der Fassade, den Keil nimmt der Raum am Kern auf.
      const otherFacades = lines.filter((f) => f.facade && !f.pseudo && f.fixed && f.fixed !== coreLage);
      const endsQuerOn = (l: Line, p: V2): boolean =>
        otherFacades.some((f) => Math.abs(f.dir.x * l.dir.x + f.dir.y * l.dir.y) < 0.3 && distSeg(p, segOf(f)) < 0.3);
      for (const l of lines) {
        if (l.pseudo || l.facade || l.rank !== KIND_RANK.trenn) continue;
        const [a, b] = segOf(l);
        if (endsQuerOn(l, a) || endsQuerOn(l, b)) continue;
        if (coreWalls.some((s) => distSeg(a, s) < 0.3 || distSeg(b, s) < 0.3)) cfix[compOf(l.id)] = coreLage;
      }
    }
  }
  // Innenwände schließen rechtwinklig an die Außenwand an (PLOTRA/CLAUDE.md, Nutzer 17.12.2026 „die schiefen Wände begradigen“):
  // eine freie Wand, deren Ende auf einer Fassade quer zu ihr steht, liegt in der Lage dieser Fassade – nicht in der des anderen
  // Schenkels (sonst trifft sie die Fassade um den Knickwinkel schief). Kernwände und am Kern gebundene Trennwände bleiben, wie sie sind.
  if (b0.coreExact) {
    const segOfF = (l: Line): [V2, V2] => [add(l.p0, mul(l.dir, l.lo)), add(l.p0, mul(l.dir, l.hi))];
    const onSeg = (p: V2, l: Line): boolean => {
      const t = (p.x - l.p0.x) * l.dir.x + (p.y - l.p0.y) * l.dir.y;
      if (t < l.lo - 0.3 || t > l.hi + 0.3) return false;
      return len(sub(p, add(l.p0, mul(l.dir, t)))) < 0.3;
    };
    const facades = lines.filter((l) => l.facade && !l.pseudo && l.fixed);
    const want = new Map<number, Set<Lage>>();
    for (const l of lines) {
      // nur echte Wandstücke: Stummel der Länge null an der Innenecke der Fassade gehören zur Außenwand (sonst knickt sie)
      if (l.pseudo || l.facade || l.rank === KIND_RANK.kern || l.hi - l.lo < 0.5) continue;
      const c = compOf(l.id);
      if (cfix[c]) continue;
      for (const p of segOfF(l)) {
        for (const fl of facades) {
          if (Math.abs(fl.dir.x * l.dir.x + fl.dir.y * l.dir.y) > 0.3 || !onSeg(p, fl)) continue;
          want.set(c, (want.get(c) ?? new Set<Lage>()).add(fl.fixed as Lage));
        }
      }
    }
    for (const [c, ls] of want) if (ls.size === 1) cfix[c] = [...ls][0]!;
    // … und ein freies Wandstück zwischen zwei Wänden derselben Lage folgt ihnen (kein Keil im Raum dazwischen: Schlafen an der
    // begradigten Wand, Staffel A0 Neustadt – sonst bleibt ein 0,3-m²-Streifen und das Bauteilmodell scheitert)
    for (let round = 0; round < 2; round++) {
      for (const l of lines) {
        if (l.pseudo || l.facade || l.rank === KIND_RANK.kern || l.hi - l.lo < 0.5) continue;
        const c = compOf(l.id);
        if (cfix[c]) continue;
        const ends = segOfF(l).map((p) => {
          const hit = lines.filter((m) => m !== l && !m.pseudo && Math.abs(m.dir.x * l.dir.x + m.dir.y * l.dir.y) < 0.3 && onSeg(p, m));
          if (hit.some((m) => m.facade)) return null;
          const ls = new Set(hit.map((m) => cfix[compOf(m.id)]).filter((x): x is Lage => !!x));
          return ls.size === 1 ? [...ls][0]! : null;
        });
        if (ends[0] && ends[0] === ends[1]) cfix[c] = ends[0];
      }
    }
  }
  const facadeLines = new Set(lines.filter((l) => l.facade).map((l) => l.id));
  const hyper: { nodes: number[]; cost: number; poly: number }[] = [];
  polys.forEach((pr, k) => {
    if (pr.rigid || pr.kind === 'unit' || pr.kind === 'outline') return;
    const nodes = [
      ...new Set(pr.edges.filter((e): e is { line: number; off: number } => !!e).map((e) => compOf(e.line))),
    ];
    if (nodes.length < 2) return;
    const area = Math.abs(signedArea(pr.pts));
    const atFacade = pr.edges.some((e) => e && facadeLines.has(e.line));
    const base =
      pr.kind === 'landing' || pr.kind === 'circ'
        ? 0.2
        : DIELE_FLUR.has(pr.type)
          ? 30
          : HABIT.has(pr.type)
            ? atFacade
              ? 1
              : 2
            : 5;
    hyper.push({ nodes, cost: base * (1 + area / 20), poly: k });
  });
  const colorings: Lage[][] = [];
  colorings.push(hyperCut(nc, cfix, hyper));
  // Alternativen: freie Komponenten nach der Lage ihres Schwerpunkts bzw. alle A / alle B
  {
    const pos: Lage[] = Array.from({ length: nc }, (_, c) => cfix[c] ?? 'A');
    const acc = new Map<number, V2[]>();
    for (const l of lines)
      acc.set(compOf(l.id), [...(acc.get(compOf(l.id)) ?? []), add(l.p0, mul(l.dir, (l.lo + l.hi) / 2))]);
    for (let c = 0; c < nc; c++) {
      if (cfix[c]) continue;
      const m = centroidOf(acc.get(c) ?? [F.P]);
      pos[c] = -F.v(m) <= -F.u(m) ? 'A' : 'B';
    }
    colorings.push(pos);
    colorings.push(Array.from({ length: nc }, (_, c) => cfix[c] ?? 'A'));
    colorings.push(Array.from({ length: nc }, (_, c) => cfix[c] ?? 'B'));
  }
  // Kerninneres (Lauf + Aufzug) in beiden Lagen probieren
  const coreComps = [
    ...new Set(
      polys
        .filter((pr) => pr.kind === 'stair' || pr.kind === 'lift')
        .flatMap((pr) => pr.edges.filter((e) => e).map((e) => compOf(e!.line))),
    ),
  ].filter((c) => !cfix[c]);
  const uniq = new Map<string, Lage[]>();
  for (const c of colorings) {
    uniq.set(c.join(''), c);
    for (const cc of coreComps) {
      const f = [...c];
      f[cc] = c[cc] === 'A' ? 'B' : 'A';
      uniq.set(f.join(''), f);
    }
  }
  const ineqs: Ineq[] = buildIneqs(lines, polys, contacts, rules);
  // Öffnungen: das Wandstück zwischen den anstoßenden Wänden bleibt so lang, dass Tür bzw. Fenster hineinpasst
  {
    const real = lines.filter((l) => !l.pseudo && l.thick > 0);
    const wallById = new Map(model.walls.map((w) => [w.id, w]));
    for (const o of [
      ...model.doors.map((d) => ({ wallId: d.wallId, t: d.t, w: d.width })),
      ...model.windows.map((f) => ({ wallId: f.wallId, t: f.t, w: f.width })),
    ]) {
      const lid = wallLine.get(o.wallId);
      const w = wallById.get(o.wallId);
      if (lid === undefined || !w) continue;
      const l = lines[lid]!;
      const a = toB(w.a);
      const c = add(a, mul(unit(sub(toB(w.b), a)), o.t));
      const sc = sOf(l, c);
      let left: { l: Line; s: number; x: V2 } | null = null;
      let right: { l: Line; s: number; x: V2 } | null = null;
      for (const ob of real) {
        if (ob.id === lid || Math.abs(cross(ob.dir, l.dir)) < 0.5) continue;
        const x = lineX(l.p0, l.dir, ob.p0, ob.dir);
        if (!x) continue;
        const so = sOf(ob, x);
        if (so < ob.lo - l.thick / 2 - 0.03 || so > ob.hi + l.thick / 2 + 0.03) continue;
        const sl = sOf(l, x);
        if (sl < l.lo - 0.05 || sl > l.hi + 0.05) continue;
        if (sl <= sc && (!left || sl > left.s)) left = { l: ob, s: sl, x };
        if (sl > sc && (!right || sl < right.s)) right = { l: ob, s: sl, x };
      }
      if (!left || !right) continue;
      // Flächen zur Öffnung hin; Richtung längs der Wand von links nach rechts
      const sgL = Math.sign(dot(l.dir, left.l.n)) || 1;
      const sgR = Math.sign(dot(l.dir, right.l.n)) || 1;
      const fL = { line: left.l.id, off: (sgL * left.l.thick) / 2 };
      const fR = { line: right.l.id, off: (-sgR * right.l.thick) / 2 };
      const gap = right.s - right.l.thick / 2 - (left.s + left.l.thick / 2);
      if (gap <= 0) continue;
      const q = add(left.x, mul(l.dir, left.l.thick / 2));
      ineqs.push({ i: fL, j: fR, qs: [q], m0: l.dir, dmin: Math.min(gap, o.w + 0.04), tag: `Öffnung ${o.wallId}` });
    }
  }

  // 4. Varianten (Schnitt × Gleiten) schnell bewerten
  const V = F.versatz;
  // grob (0, ½, 1 Versatz je Fassade), danach fein um die beste Lösung je Schnitt (± ¼)
  const fr = F.deficit ? [0, 0.5, 1] : [0, -0.5];
  const slides: [number, number][] = [];
  for (const a of F.DA ? fr : [0]) for (const b of F.DB ? fr : [0]) slides.push([a * V, b * V]);
  type Cand = { geo: Geo; score: number; notes: string[]; col: Lage[] };
  let cands: Cand[] = [];
  const tried = new Set<string>();
  const run = (col: Lage[], sA: number, sB: number): void => {
    const key = `${col.join('')}|${r3(sA)}|${r3(sB)}`;
    if (tried.has(key)) return;
    tried.add(key);
    const lageOfLine = lines.map((l) => col[compOf(l.id)]!);
    const geo = solve(F, lines, polys, lageOfLine, sA, sB, ineqs);
    const ev = evaluate(F, vIn, geo, rules, maxLoss);
    cands.push({ geo, score: ev.score, notes: ev.notes, col });
  };
  for (const col of uniq.values()) for (const [sA, sB] of slides) run(col, sA, sB);
  cands.sort((a, b) => a.score - b.score);
  for (const c of cands.slice(0, 2)) {
    if (c.score >= 1000) continue;
    for (const da of F.DA ? [-0.25, 0, 0.25] : [0])
      for (const db of F.DB ? [-0.25, 0, 0.25] : [0]) run(c.col, c.geo.sA + da * V, c.geo.sB + db * V);
  }
  cands.sort((a, b) => a.score - b.score);
  // die besten Lösungen: Verlust längs der Fassade ausgleichen, neu bewerten
  cands = cands.slice(0, 6).map((c) => {
    if (c.score >= 1000) return c;
    const snap = [...c.geo.lineBody, ...c.geo.polyBody.filter((b): b is Body => !!b)].map((b) => [b, b.tau] as const);
    const res0 = c.geo.residual;
    balance(F, c.geo);
    const ev = evaluate(F, vIn, c.geo, rules, maxLoss);
    if (ev.score <= c.score) return { ...c, score: ev.score, notes: ev.notes };
    for (const [b, t] of snap) b.tau = t;
    c.geo.residual = res0;
    return c;
  });
  cands.sort((a, b) => a.score - b.score);
  const out: string[] = [];
  let fallback: { after: FloorPlanVariantDTO; info: string[]; trapez: string[] } | null = null;
  for (const c of cands.slice(0, 6)) {
    if (c.score >= 100) break;
    const built = build(F, vIn, model, c.geo, wallLine);
    if ('unsafe' in built) {
      out.push(...built.unsafe);
      continue;
    }
    // Regelprüfung des Aufrufers (Regelwerk, Prüfregeln auf dem DTO): sonst die nächstbeste Lösung
    const viol = opts.accept ? opts.accept(built.after) : [];
    if (viol.length) {
      out.push(...viol);
      continue;
    }
    if (DEBUG)
      console.log(
        `[skewModel] gewählt score ${r3(c.score)} ${c.notes.join('; ')}; Kandidaten ${cands
          .slice(0, 6)
          .map((x) => r3(x.score))
          .join(' ')}`,
      );
    const res = {
      after: built.after,
      info: [...built.info, `Gleiten sA ${r3(c.geo.sA)} m, sB ${r3(c.geo.sB)} m`],
      trapez: built.trapez,
    };
    // eine Lösung, bei der Möbel entfallen, nur, wenn keine ohne gelingt
    if (built.dropped) {
      fallback ??= res;
      continue;
    }
    return res;
  }
  if (fallback) return fallback;
  const best = cands[0];
  return {
    unsafe: out.length
      ? [...new Set(out)]
      : [`Bauteilmodell: keine gültige Lage (${best ? best.notes.slice(0, 3).join('; ') : 'keine Variante'})`],
  };
}

/** Mindestabstand zweier Kantenlinien (gegenüberliegende Kanten eines Raums, Kontakt Lauf ↔ Kernwand) */
interface Ineq {
  i: { line: number; off: number };
  j: { line: number; off: number };
  /** Messpunkte auf Kante i (alt) */
  qs: V2[];
  /** Richtung von i nach j (alt) */
  m0: V2;
  dmin: number;
  tag: string;
}

function buildIneqs(
  lines: readonly Line[],
  polys: readonly PolyRef[],
  contacts: { poly: number; edge: number; wall: { line: number; off: number } }[],
  rules: SkewRules | undefined,
): Ineq[] {
  const out: Ineq[] = [];
  const seen = new Set<string>();
  polys.forEach((pr) => {
    // Treppenhausflur (circ, Stichflur des Eckkerns) wie das Podest: seine Breite ist eine Bedingung des Lösers (Nutzer 17.11.2026)
    if (pr.rigid || pr.kind === 'unit' || pr.kind === 'outline') return;
    const n = pr.pts.length;
    const sg = Math.sign(signedArea(pr.pts)) || 1;
    for (let k = 0; k < n; k++) {
      const ek = pr.edges[k];
      if (!ek) continue;
      const p = pr.pts[k]!;
      const q = pr.pts[(k + 1) % n]!;
      const L = len(sub(q, p));
      if (L < 0.3) continue;
      const d = mul(sub(q, p), 1 / L);
      const inw = mul({ x: -d.y, y: d.x }, sg);
      let best: { j: number; t: number; lo: number; hi: number } | null = null;
      for (let j = 0; j < n; j++) {
        const ej = pr.edges[j];
        if (j === k || !ej) continue;
        const a = pr.pts[j]!;
        const b = pr.pts[(j + 1) % n]!;
        const Lj = len(sub(b, a));
        if (Lj < 0.3) continue;
        const dj = mul(sub(b, a), 1 / Lj);
        if (Math.abs(cross(d, dj)) > 1e-3 || dot(d, dj) > -0.99) continue;
        const t = dot(sub(a, p), inw);
        if (t < 0.05) continue;
        const sa = dot(sub(a, p), d);
        const sb = dot(sub(b, p), d);
        const lo = Math.max(0, Math.min(sa, sb));
        const hi = Math.min(L, Math.max(sa, sb));
        if (hi - lo < 0.3) continue;
        const mid = add(add(p, mul(d, (lo + hi) / 2)), mul(inw, t / 2));
        if (!pip(mid, pr.pts)) continue;
        if (!best || t < best.t) best = { j, t, lo, hi };
      }
      if (!best) continue;
      const ej = pr.edges[best.j]!;
      const key = [`${ek.line}:${r3(ek.off)}`, `${ej.line}:${r3(ej.off)}`].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const orig = best.t;
      let dmin: number;
      // Podest/Treppenhausflur: bleibt mindestens 1,20 m und verliert höchstens 0,35 m (Lauf und Podest frei)
      // (Nutzer 17.11.2026: auch der Stichflur – er verjüngte sich an der Wohnungstür auf unter 1 m)
      if (pr.kind === 'landing' || pr.kind === 'circ') dmin = Math.min(orig - 0.01, Math.max(1.2, orig - 0.35));
      else if (DIELE_FLUR.has(pr.type)) dmin = Math.min(orig, 1.25);
      else {
        const mw = rules?.roomMinWidth(pr.type) ?? 0;
        dmin = Math.min(orig, Math.max(mw, 0.75 * orig));
      }
      const qs = [add(p, mul(d, best.lo + 0.05)), add(p, mul(d, best.hi - 0.05))];
      out.push({ i: ek, j: ej, qs, m0: inw, dmin, tag: pr.type });
    }
  });
  for (const c of contacts) {
    const pr = polys[c.poly]!;
    const e = pr.edges[c.edge];
    if (!e) continue;
    const n = pr.pts.length;
    const p = pr.pts[c.edge]!;
    const q = pr.pts[(c.edge + 1) % n]!;
    const L = len(sub(q, p));
    const d = mul(sub(q, p), 1 / L);
    const sg = Math.sign(signedArea(pr.pts)) || 1;
    const outw = mul({ x: d.y, y: -d.x }, sg);
    const wl = lines[c.wall.line]!;
    const gap = dot(sub(add(wl.p0, mul(wl.n, c.wall.off)), p), outw);
    out.push({
      i: e,
      j: c.wall,
      qs: [add(p, mul(d, Math.min(0.05, L / 2))), add(p, mul(d, Math.max(L - 0.05, L / 2)))],
      m0: outw,
      dmin: Math.min(0, gap) - 0.005,
      tag: `${pr.type}↔Kernwand`,
    });
  }
  return out;
}

/** Körper je Linie und starrem Polygon, Verschiebungen aus dem Feld, gemeinsame Linien über Projektion abgeglichen */
function solve(
  F: BendFrame,
  lines: readonly Line[],
  polys: readonly PolyRef[],
  lageOfLine: Lage[],
  sA: number,
  sB: number,
  ineqs: readonly Ineq[] = [],
): Geo {
  const lineBody: Body[] = lines.map((l) => {
    const anchor = add(l.p0, mul(l.dir, (l.lo + l.hi) / 2));
    return {
      lage: lageOfLine[l.id]!,
      anchor,
      tau: F.disp(anchor, l.pinned ? 0 : sA, l.pinned ? 0 : sB),
      w: l.pinned ? 0 : 1,
    };
  });
  // Innenecke des Kerns = Innenecke der Fassade (Nutzer 13.12.2026, wie Leipziger 1): Kernwände, deren Achse durch die Innenecke P
  // läuft (Verlängerung der Innenfassaden), liegen fest – nur die Drehung ihrer Lage um P, kein Gleiten mit dem Verschiebungsfeld
  if (PIN_CORE_CORNER) {
    for (const l of lines) {
      if (l.pseudo || l.rank !== KIND_RANK.kern) continue;
      const s = dot(sub(F.P, l.p0), l.dir);
      const foot = add(l.p0, mul(l.dir, s));
      if (len(sub(F.P, foot)) > l.thick / 2 + 0.25 || s < l.lo - 0.6 || s > l.hi + 0.6) continue;
      const b = lineBody[l.id]!;
      b.anchor = foot;
      b.tau = sub(F.T(b.lage, foot), foot);
      b.w = 0;
    }
  }
  // Staffelgeschoss (Nutzer 17.12./19.12.2026: Treppen und Aufzüge in allen Geschossen exakt gleich; „die Wände sind immer noch schief
  // und verzerrt“): Kernwände, Lauf, Aufzug und Podest gehen nur mit der Drehung ihrer Lage, ohne Verschiebungsfeld und Gleiten. Sonst
  // lag der Kern nach dem Rückdrehen bis 15 cm neben dem Kern darunter, und das Nachführen auf den Kern darunter (pinCoresToBelow im
  // Dienst) verzog die Wände um ihn um bis zu 2,4°
  const coreRigid = new Set<number>();
  if (F.coreExact || CORE_RIGID_ALL) {
    for (const l of lines) if (!l.facade && !l.pseudo && l.rank === KIND_RANK.kern) coreRigid.add(l.id);
    for (const pr of polys)
      if (pr.kind === 'stair' || pr.kind === 'lift' || pr.kind === 'landing') for (const e of pr.edges) if (e) coreRigid.add(e.line);
    for (const id of coreRigid) {
      const b = lineBody[id]!;
      b.tau = sub(F.T(b.lage, b.anchor), b.anchor);
      b.w = 0;
    }
  }
  // Fassaden exakt: Verschiebung der Lage quer, längs der Fassade mit dem Feld (Öffnungen, Balkone)
  for (const l of lines) {
    if (!l.facade) continue;
    const b = lineBody[l.id]!;
    b.tau = sub(F.T(b.lage, b.anchor), b.anchor);
    const fd = F.disp(b.anchor, sA, sB);
    const along = rotV(l.dir, F.th(b.lage));
    b.tau = add(b.tau, mul(along, dot(sub(fd, b.tau), along)));
  }
  const polyBody: (Body | null)[] = polys.map((pr) => {
    if (!pr.rigid) return null;
    const anchor = centroidOf(pr.pts);
    const ls = pr.edges.filter((e): e is { line: number; off: number } => !!e);
    const lage = ls.length ? lageOfLine[ls[0]!.line]! : F.legB(anchor) ? 'B' : 'A';
    if ((F.coreExact || CORE_RIGID_ALL) && (pr.kind === 'stair' || pr.kind === 'lift')) return { lage, anchor, tau: sub(F.T(lage, anchor), anchor), w: 0 };
    return { lage, anchor, tau: F.disp(anchor, sA, sB), w: 1 };
  });
  // Bedingungen: starres Polygon ↔ seine Linien (gleiche Achse); kollineare Linien gleicher Lage bleiben auf einer Achse
  const cons: Eq[] = [];
  polys.forEach((pr, k) => {
    const pb = polyBody[k];
    if (!pb) return;
    for (const lid of new Set(pr.edges.filter((e): e is { line: number; off: number } => !!e).map((e) => e.line)))
      cons.push({ pb, lb: lineBody[lid]!, l: lines[lid]! });
  });
  for (const [i, j] of collinearPairs(lines))
    if (lageOfLine[i] === lageOfLine[j]) cons.push({ pb: lineBody[i]!, lb: lineBody[j]!, l: lines[i]! });
  const g: Geo = {
    lines: lines as Line[],
    polys: polys as PolyRef[],
    lageOfLine,
    lineBody,
    polyBody,
    residual: 0,
    sA,
    sB,
    cons,
    ineqs,
  };
  relax(F, g);
  return g;
}

interface Eq {
  pb: Body;
  lb: Body;
  l: Line;
}

/** kollineare, aneinanderstoßende Wandlinien (verschiedener Art), je Linienliste einmal berechnet */
const collinearMemo = new WeakMap<readonly Line[], [number, number][]>();
function collinearPairs(lines: readonly Line[]): [number, number][] {
  const hit = collinearMemo.get(lines);
  if (hit) return hit;
  const out: [number, number][] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i]!;
      const b = lines[j]!;
      if (a.pseudo || b.pseudo) continue;
      if (sameAxis(a, b, 0.05) || sameAxis(b, a, 0.05)) out.push([i, j]);
    }
  }
  collinearMemo.set(lines, out);
  return out;
}

const offOfBody = (F: BendFrame, b: Body, l: Line): number => dot(applyBody(F, b, l.p0), rotV(l.n, F.th(b.lage)));
function faceOf(F: BendFrame, g: Geo, e: { line: number; off: number }) {
  const l = g.lines[e.line]!;
  const b = g.lineBody[e.line]!;
  const th = F.th(b.lage);
  const n2 = rotV(l.n, th);
  return { p: add(applyBody(F, b, l.p0), mul(n2, e.off)), d: rotV(l.dir, th), n: n2, b, th };
}
/** fehlender Abstand einer Mindestabstand-Bedingung (≤ 0: erfüllt) */
function gapNeed(
  F: BendFrame,
  g: Geo,
  c: Ineq,
): { need: number; m: V2; fi: ReturnType<typeof faceOf>; fj: ReturnType<typeof faceOf> } | null {
  const fi = faceOf(F, g, c.i);
  const fj = faceOf(F, g, c.j);
  const m = rotV(c.m0, fi.th);
  const den = dot(m, fj.n);
  if (Math.abs(den) < 0.5) return null;
  let need = -Infinity;
  for (const q of c.qs) {
    const q1 = applyBody(F, fi.b, q);
    const qf = add(fi.p, mul(fi.d, dot(sub(q1, fi.p), fi.d)));
    const t = dot(sub(fj.p, qf), fj.n) / den;
    need = Math.max(need, c.dmin - t);
  }
  return { need, m, fi, fj };
}

/** Gauss-Seidel: Gleichheit (gemeinsame Achsen) und Mindestabstände abwechselnd projizieren */
function relax(F: BendFrame, g: Geo, iters = 300): void {
  let residual = 0;
  let ineqRes = 0;
  let last = Infinity;
  for (let it = 0; it < iters; it++) {
    residual = 0;
    for (const c of g.cons) {
      const r = offOfBody(F, c.pb, c.l) - offOfBody(F, c.lb, c.l);
      residual = Math.max(residual, Math.abs(r));
      const W = c.pb.w + c.lb.w;
      if (!W || Math.abs(r) < 1e-7) continue;
      const n2 = rotV(c.l.n, F.th(c.pb.lage));
      c.pb.tau = sub(c.pb.tau, mul(n2, (r * c.pb.w) / W));
      c.lb.tau = add(c.lb.tau, mul(n2, (r * c.lb.w) / W));
    }
    ineqRes = 0;
    for (const c of g.ineqs) {
      const q = gapNeed(F, g, c);
      if (!q || q.need <= 1e-6) continue;
      ineqRes = Math.max(ineqRes, q.need);
      const W = q.fi.b.w + q.fj.b.w;
      if (!W) continue;
      // i weicht gegen m zurück, j in Richtung m (jeweils längs der eigenen Normalen)
      const si = Math.sign(dot(q.m, q.fi.n)) || 1;
      const sj = Math.sign(dot(q.m, q.fj.n)) || 1;
      q.fi.b.tau = sub(q.fi.b.tau, mul(q.fi.n, (si * q.need * q.fi.b.w) / W));
      q.fj.b.tau = add(q.fj.b.tau, mul(q.fj.n, (sj * q.need * q.fj.b.w) / W));
    }
    if (residual < 1e-5 && ineqRes < 1e-4) break;
    // Stillstand (unerfüllbare Mindestabstände): abbrechen
    const now = residual + ineqRes;
    if (it > 40 && it % 20 === 0) {
      if (now > last * 0.98) break;
      last = now;
    }
  }
  g.residual = Math.max(residual, ineqRes);
  if (DEBUG && g.residual > 0.01) {
    const bad: string[] = [];
    for (const c of g.cons) {
      const r = offOfBody(F, c.pb, c.l) - offOfBody(F, c.lb, c.l);
      if (Math.abs(r) > 0.01)
        bad.push(
          `eq ${g.polys[g.polyBody.indexOf(c.pb)]?.type ?? 'Linie'}@${r3(c.pb.anchor.x)},${r3(c.pb.anchor.y)} ↔ ${c.l.pseudo ? 'H' : c.l.facade ? 'F' : 'W'}${c.l.pinned ? '!' : ''}${c.l.id}: ${r3(r)}`,
        );
    }
    for (const c of g.ineqs) {
      const q = gapNeed(F, g, c);
      if (q && q.need > 0.01)
        bad.push(
          `ineq ${c.tag} ${c.i.line}→${c.j.line} (${g.lines[c.i.line]!.pinned ? '!' : ''}${g.lines[c.j.line]!.pinned ? '!' : ''}) fehlt ${r3(q.need)}`,
        );
    }
    console.log(`[skewModel] sA ${r3(g.sA)} sB ${r3(g.sB)}\n  ${bad.slice(0, 12).join('\n  ')}`);
  }
}

/**
 * Ausgleich längs der Fassade (Dok. 53 E3, Nutzer: „Versatz auf mehrere Räume verteilen“): eine freie Linie zwischen zwei
 * Aufenthaltsräumen (bzw. Aufenthaltsraum und Diele/Flur) gleitet quer zu sich, bis beide Räume denselben Anteil ihrer Fläche
 * verlieren; danach erneut abgeglichen. Mehrere Runden.
 */
function balance(F: BendFrame, g: Geo, rounds = 4): void {
  const flex = g.polys
    .map((pr, k) => (pr.kind === 'room' && !pr.rigid && (HABIT.has(pr.type) || DIELE_FLUR.has(pr.type)) ? k : -1))
    .filter((k) => k >= 0);
  const byLine = new Map<number, number[]>();
  for (const k of flex)
    for (const e of g.polys[k]!.edges) if (e) byLine.set(e.line, [...new Set([...(byLine.get(e.line) ?? []), k])]);
  for (let r = 0; r < rounds; r++) {
    const now = new Map<number, V2[]>();
    for (const k of flex) now.set(k, regenPoly(F, g, k));
    const loss = (k: number): number => {
      const a0 = Math.abs(signedArea(g.polys[k]!.pts));
      const a1 = Math.abs(signedArea(now.get(k)!));
      // Diele/Flur geben zuerst ab (letzte Ausgleichsräume): ihr Verlust zählt halb
      return ((a0 - a1) / (a0 || 1)) * (DIELE_FLUR.has(g.polys[k]!.type) ? 0.5 : 1);
    };
    let moved = false;
    for (const [lid, ks] of byLine) {
      const lb = g.lineBody[lid]!;
      if (!lb.w || g.lines[lid]!.facade || ks.length < 2) continue;
      if (!ks.some((k) => HABIT.has(g.polys[k]!.type))) continue;
      const nl = newLine(F, g, lid);
      // Kantenlänge und Seite je Raum
      const side = (k: number): { k: number; L: number; s: number } | null => {
        const poly = now.get(k)!;
        let L = 0;
        let sgn = 0;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i]!;
          const b = poly[(i + 1) % poly.length]!;
          const d = sub(b, a);
          const l = len(d);
          if (l < 0.05 || Math.abs(cross(mul(d, 1 / l), nl.d)) > 0.02) continue;
          if (Math.abs(dot(sub(a, nl.p), nl.n)) > 0.3) continue;
          L += l;
          const c = add(mul(add(a, b), 0.5), mul(nl.n, 0.05));
          sgn = pip(c, poly) ? 1 : -1;
        }
        return L > 0.2 ? { k, L, s: sgn } : null;
      };
      const sides = ks.map(side).filter((x): x is { k: number; L: number; s: number } => !!x);
      const worst = (sg: number) => sides.filter((x) => x.s === sg).sort((a, b) => loss(b.k) - loss(a.k))[0];
      const P_ = worst(1);
      const M_ = worst(-1);
      if (!P_ || !M_) continue;
      const a0P = Math.abs(signedArea(g.polys[P_.k]!.pts));
      const a0M = Math.abs(signedArea(g.polys[M_.k]!.pts));
      const wP = DIELE_FLUR.has(g.polys[P_.k]!.type) ? 0.5 : 1;
      const wM = DIELE_FLUR.has(g.polys[M_.k]!.type) ? 0.5 : 1;
      const dl = loss(M_.k) - loss(P_.k);
      if (Math.abs(dl) < 0.01) continue;
      const delta = clamp((0.8 * dl) / ((P_.L / a0P) * wP + (M_.L / a0M) * wM), -1, 1);
      lb.tau = add(lb.tau, mul(nl.n, delta));
      moved = true;
    }
    if (!moved) break;
    relax(F, g, 150);
  }
}

/** neue Achse einer Linie */
function newLine(F: BendFrame, g: Geo, id: number): { p: V2; d: V2; n: V2 } {
  const l = g.lines[id]!;
  const b = g.lineBody[id]!;
  const th = F.th(b.lage);
  return { p: applyBody(F, b, l.p0), d: rotV(l.dir, th), n: rotV(l.n, th) };
}

/** Polygon neu: starr mit seinem Körper, sonst Schnitt der verschobenen Kantenlinien */
function regenPoly(F: BendFrame, g: Geo, k: number): V2[] {
  return regenPolyX(F, g, k).ring;
}

/** größte Breite einer Vorsatzschale (Keil zwischen Raumkante und Wand, als Wandfläche gefüllt; Dok. 53 E1) */
const VORSATZ_MAX_M = 0.25;
/** Pfeiler zwischen zwei Öffnungen einer Wand nach dem Rückdrehen (design.windowPier 0,36 m; kleinere Pfeiler des Plans bleiben) */
const OPENING_PIER_M = 0.36;
/** Richtung der längsten Kante der gezeichneten Möbelflächen (Polygone wie in der Prüfregel RECHTWINKLIG; Kreise ausgenommen) */
function longestEdgeDir(prims: readonly FloorPlanDrawDTO[]): V2 | null {
  let best: V2 | null = null;
  let bl = 0.05;
  for (const d of prims) {
    if (d.k !== 'poly' || d.p.length < 3 || d.p.length >= 12) continue;
    for (let i = 0; i < d.p.length; i++) {
      const v = sub(d.p[(i + 1) % d.p.length]!, d.p[i]!);
      if (len(v) > bl) {
        bl = len(v);
        best = unit(v);
      }
    }
  }
  return best;
}

/** Richtung parallel oder senkrecht zu einer Kante des Raums (≥ 0,5 m, wie die Prüfregel), Toleranz 1° */
function alignsWithRoom(dir: V2, room: readonly V2[]): boolean {
  const tol = Math.sin((1 * Math.PI) / 180);
  for (let i = 0; i < room.length; i++) {
    const e = sub(room[(i + 1) % room.length]!, room[i]!);
    if (len(e) < 0.5) continue;
    const u = unit(e);
    if (Math.abs(cross(u, dir)) < tol || Math.abs(dot(u, dir)) < tol) return true;
  }
  return false;
}

/** Überlappung zweier Möbel, ab der sie als Kollision zählt (m²; Stühle stehen am Tisch auf Stoß) */
const FURN_OVERLAP_M2 = 0.02;
/** Abstand der Rückseite von der Wandfläche, bis zu dem ein Möbel an seiner Bezugswand steht (m) */
const FURN_AT_WALL_M = 0.6;
const STYLE_OF_RANK = ['wallOuter', 'wallParty', 'wallCore', 'wallInner', 'wallInner', 'wallInner'] as const;

/**
 * Polygon neu, für Diele/Flur mit Kanten beider Lagen zusätzlich mit Vorsatzschale: Kanten der Minderheitslage werden in der
 * Mehrheitslage an die Wand gelegt (am tiefsten Punkt), der Keil bis 0,25 m wird Wandfläche – die Diele bleibt rechtwinklig.
 */
function regenPolyX(
  F: BendFrame,
  g: Geo,
  k: number,
): { ring: V2[]; wedges: { pts: V2[]; style: FloorPlanDrawDTO['s'] }[]; mixed: boolean } {
  const pr = g.polys[k]!;
  const pb = g.polyBody[k];
  if (pb) return { ring: pr.pts.map((p) => applyBody(F, pb, p)), wedges: [], mixed: false };
  const n = pr.pts.length;
  const guessOf = (p: V2) => add(p, F.disp(p, g.sA, g.sB));
  const el = pr.edges.map((e, i) => {
    const p = pr.pts[i]!;
    const q = pr.pts[(i + 1) % n]!;
    if (!e) {
      // Kante ohne Linie: mit dem Feld (Lage des Schenkels)
      const L: Lage = F.legB(p) ? 'B' : 'A';
      const th = F.th(L);
      return { p: guessOf(p), d: rotV(unit(sub(q, p)), th), key: `x${i}` };
    }
    const nl = newLine(F, g, e.line);
    return { p: add(nl.p, mul(nl.n, e.off)), d: nl.d, key: `${e.line}:${r3(e.off)}` };
  });
  const ringOf = (els: typeof el): V2[] => {
    const out: V2[] = [];
    for (let i = 0; i < n; i++) {
      const a = els[(i - 1 + n) % n]!;
      const b = els[i]!;
      if (a.key === b.key) continue;
      const orig = pr.pts[i]!;
      // im rechtwinkligen Plan kollinear (Raumkante wechselt die Wand): Versatz an der Teilungsstelle statt Schnitt der Geraden
      const o0 = unit(sub(orig, pr.pts[(i - 1 + n) % n]!));
      const o1 = unit(sub(pr.pts[(i + 1) % n]!, orig));
      const straight = Math.abs(cross(o0, o1)) < 1e-3 && dot(o0, o1) > 0;
      const x =
        !straight && Math.abs(cross(a.d, b.d)) > Math.sin((0.3 * Math.PI) / 180) ? lineX(a.p, a.d, b.p, b.d) : null;
      const guess = guessOf(orig);
      if (x && len(sub(x, guess)) < 3) {
        out.push(x);
        continue;
      }
      // (nahezu) parallel: Versatz zwischen zwei Linien – Fußpunkte der Schätzung auf beiden
      const fa = add(a.p, mul(a.d, dot(sub(guess, a.p), a.d)));
      const fb = add(b.p, mul(b.d, dot(sub(guess, b.p), b.d)));
      if (len(sub(fa, fb)) < 1e-3) out.push(fa);
      else out.push(fa, fb);
    }
    return cleanRing(out);
  };
  const lages = pr.edges.map((e) => (e ? g.lageOfLine[e.line]! : null));
  const mixed = new Set(lages.filter((x) => x)).size > 1;
  // keine Vorsatzschale mehr: liegt eine Diele/ein Flur an Wänden beider Schenkel, bleiben alle Wände gerade und gleich stark, die Diele
  // nimmt den Keil auf und wird leicht schief (Nutzer 17.12.2026: Kernwand „versetzte Linien“, Trennwand unter der Diele „Wand fehlerhaft“ –
  // ein Keil aus Wandfläche 4…24 cm; Nutzerregel 12.12.: gerade Innenwände, Keil in der Diele)
  return { ring: ringOf(el), wedges: [], mixed };
}

/** schnelle Bewertung einer Lösung: Gültigkeit, Flächenverlust, Mindestmaße */
function evaluate(
  F: BendFrame,
  v: FloorPlanVariantDTO,
  g: Geo,
  rules: SkewRules | undefined,
  maxLoss: number,
): { score: number; notes: string[] } {
  let score = 0;
  const notes: string[] = [];
  if (g.residual > 0.01) {
    score += 1000;
    notes.push(`Linien uneinig (${r3(g.residual)} m)`);
  }
  g.polys.forEach((pr, k) => {
    if (pr.kind === 'unit' || pr.rigid) return;
    const now = regenPoly(F, g, k);
    const a0 = signedArea(pr.pts);
    const a1 = signedArea(now);
    if (now.length < 3 || Math.sign(a0) !== Math.sign(a1) || !isSimple(now)) {
      score += 1000;
      notes.push(`${pr.type}: ungültig`);
      return;
    }
    if (pr.kind === 'outline') return;
    const A0 = Math.abs(a0);
    const A1 = Math.abs(a1);
    const loss = (A0 - A1) / (A0 || 1);
    score += Math.abs(loss) * 0.5;
    if (pr.kind === 'landing' || pr.kind === 'circ') {
      const f0 = feret(pr.pts);
      if (feret(now) < Math.min(f0, Math.max(1.2, f0 - 0.35)) - 0.01) {
        score += 100;
        notes.push(`${pr.type}: schmaler`);
      }
      // engste Stelle (Nutzer 17.11.2026): ein Stichflur, der sich zur Wohnungstür verjüngt, behält dort seine Breite – sonst
      // dreht das Kerninnere (Lauf, Aufzug) mit der anderen Lage, bis der Flur wieder parallel ist. Gleichwertige Lösungen:
      // die mit der breiteren engsten Stelle
      const t0 = throat(pr.pts);
      const t1 = throat(now);
      if (t1 < Math.min(t0, Math.max(1.2, t0 - 0.35)) - 0.01) {
        score += 100;
        notes.push(`${pr.type}: engste Stelle ${r3(t1)} m`);
      } else score += Math.max(0, t0 - t1) * 3;
      return;
    }
    if (HABIT.has(pr.type)) {
      if (loss > maxLoss) {
        score += 100 + 100 * (loss - maxLoss);
        notes.push(`${pr.type}: −${Math.round(loss * 100)} %`);
      }
      const min = rules?.roomMinArea(pr.type) ?? 0;
      if (min > 0 && A1 < min && A0 >= min) {
        score += 100 + 10 * (min - A1);
        notes.push(`${pr.type}: ${r3(A1)} < ${min} m²`);
      }
    }
    if (DIELE_FLUR.has(pr.type)) {
      if (regenPolyX(F, g, k).mixed) score += 8;
      if (loss > 0.25) score += 5;
    }
    const mw = rules?.roomMinWidth(pr.type) ?? 0;
    const w0 = feret(pr.pts);
    const w1 = feret(now);
    if (DIELE_FLUR.has(pr.type) && w1 < 1.25 && w0 >= 1.25) {
      score += 100;
      notes.push(`${pr.type}: Breite ${r3(w1)}`);
    } else if (mw > 0 && w1 + 0.025 < mw && w0 >= mw) {
      score += 100;
      notes.push(`${pr.type}: Breite ${r3(w1)} < ${mw}`);
    }
  });
  // starre Teile des Kerns überlappen sich nicht (Lauf, Aufzug)
  const rig = g.polys
    .map((pr, k) => (pr.kind === 'stair' || pr.kind === 'lift' ? regenPoly(F, g, k) : null))
    .filter((x): x is V2[] => !!x);
  for (let i = 0; i < rig.length; i++)
    for (let j = i + 1; j < rig.length; j++)
      if (overlapM2(rig[i]!, rig[j]!) > 0.01) {
        score += 1000;
        notes.push('Kern überlappt');
      }
  void v;
  return { score, notes };
}

/** Überlappung zweier Polygone (m²) über Clipper (mm) */
function overlapM2(p: readonly V2[], q: readonly V2[]): number {
  const toP = (r: readonly V2[]): Polygon => ({
    outer: r.map((a) => ({ x: Math.round(a.x * 1000), y: Math.round(a.y * 1000) })),
  });
  const a = Math.abs(signedArea(p));
  const b = Math.abs(signedArea(q));
  const u = clipUnion([toP(p), toP(q)]).reduce(
    (s, x) =>
      s +
      Math.abs(signedArea(x.outer.map((c) => ({ x: c.x / 1000, y: c.y / 1000 })))) -
      (x.holes ?? []).reduce((t, h) => t + Math.abs(signedArea(h.map((c) => ({ x: c.x / 1000, y: c.y / 1000 })))), 0),
    0,
  );
  return Math.max(0, a + b - u);
}

// ── Aufbau der Variante ───────────────────────────────────────────────────────────────────────────────────────────────
function build(
  F: BendFrame,
  vIn: FloorPlanVariantDTO,
  model: FloorPlanModelDTO,
  g: Geo,
  wallLine: Map<string, number>,
): { after: FloorPlanVariantDTO; info: string[]; trapez: string[]; dropped: number } | { unsafe: string[] } {
  const info: string[] = [];
  const unsafe: string[] = [];
  const toB = (p: [number, number]): V2 => modelToBuilding(model.frame, p);
  const NL = g.lines.map((_, i) => newLine(F, g, i));
  const lineOfWall = (id: string): number | undefined => wallLine.get(id);
  const regen = new Map<number, V2[]>();
  const R = (k: number): V2[] => {
    let r = regen.get(k);
    if (!r) {
      r = regenPoly(F, g, k).map(rp);
      regen.set(k, r);
    }
    return r;
  };

  // Umriss: muss der echte Umriss sein (Feld ohne Gleiten)
  const outK = g.polys.findIndex((p) => p.kind === 'outline');
  const outline = R(outK);
  const trueOutline = vIn.outline.map((p) => add(p, F.disp(p, 0, 0)));
  for (const p of trueOutline)
    if (distToPoly(p, outline) > 0.03) return { unsafe: ['Bauteilmodell: Umriss weicht von der Fassade ab'] };

  // ── Wände: Achse auf der neuen Linie, Knoten als Schnitt mit der vorrangigen Linie ─────────────────────────────────────
  const realLines = g.lines.filter((l) => !l.pseudo);
  const nodeAt = (lid: number, e: V2): { p: V2; partner: number | null } => {
    const own = NL[lid]!;
    let best: { l: Line; d: number; key: number } | null = null;
    for (const l of realLines) {
      if (l.id === lid) continue;
      if (Math.abs(cross(l.dir, g.lines[lid]!.dir)) < 0.5) continue;
      const d = oOf(l, e);
      if (Math.abs(d) > l.thick / 2 + 0.03) continue;
      const s = sOf(l, e);
      if (s < l.lo - l.thick / 2 - 0.06 || s > l.hi + l.thick / 2 + 0.06) continue;
      const key = l.rank * 10 + Math.abs(d);
      if (!best || key < best.key) best = { l, d, key };
    }
    if (best) {
      const o = NL[best.l.id]!;
      const x = lineX(own.p, own.d, add(o.p, mul(o.n, best.d)), o.d);
      if (x) return { p: x, partner: best.l.id };
    }
    const b = g.lineBody[lid]!;
    const m = applyBody(F, b, e);
    return { p: add(own.p, mul(own.d, dot(sub(m, own.p), own.d))), partner: null };
  };
  type WallNew = {
    a: V2;
    b: V2;
    oldA: V2;
    oldB: V2;
    line: number;
    dirOld: V2;
    dirNew: V2;
    nNew: V2;
    nOld: V2;
    th: number;
  };
  const wallNew = new Map<string, WallNew>();
  for (const w of model.walls) {
    const lid = lineOfWall(w.id);
    if (lid === undefined) continue;
    const oa = toB(w.a);
    const ob = toB(w.b);
    const na = nodeAt(lid, oa).p;
    const nb = nodeAt(lid, ob).p;
    const dOld = unit(sub(ob, oa));
    const th = F.th(g.lineBody[lid]!.lage);
    wallNew.set(w.id, {
      a: na,
      b: nb,
      oldA: oa,
      oldB: ob,
      line: lid,
      dirOld: dOld,
      dirNew: rotV(dOld, th),
      nOld: { x: -dOld.y, y: dOld.x },
      nNew: rotV({ x: -dOld.y, y: dOld.x }, th),
      th,
    });
    if ((len(sub(nb, na)) < 0.05 || dot(sub(nb, na), rotV(dOld, th)) <= 0) && w.kind !== 'virtuell')
      unsafe.push(`Wand ${w.id} verschwindet`);
  }
  if (unsafe.length) return { unsafe: unsafe.map((x) => `Bauteilmodell: ${x}`) };

  // Körper einer Wand (starres Polygon an ihrer Linie, sonst die Linie mit dem Feld)
  const rigidOfLine = new Map<number, Body>();
  g.polys.forEach((pr, k) => {
    const b = g.polyBody[k];
    if (!b || pr.kind === 'freisitz') return;
    for (const e of pr.edges) if (e && !rigidOfLine.has(e.line)) rigidOfLine.set(e.line, b);
  });
  /** Punkt auf einer Wandachse neu (Öffnungen, Möbel): mit dem starren Raum der Wand, sonst Feld, auf die neue Achse projiziert */
  const onWall = (wn: WallNew, c: V2): V2 => {
    const rb = rigidOfLine.get(wn.line);
    const lb = g.lineBody[wn.line]!;
    const m = rb
      ? applyBody(F, rb, c)
      : g.lines[wn.line]!.pinned && lb.w === 0 && !g.lines[wn.line]!.facade
        ? applyBody(F, lb, c)
        : add(c, F.disp(c, g.sA, g.sB));
    return add(wn.a, mul(wn.dirNew, dot(sub(m, wn.a), wn.dirNew)));
  };

  // ── Öffnungen: Mitte auf der neuen Achse, Laibung zu Knoten und anstoßenden Wänden geprüft ─────────────────────────────
  type Op = { id: string; wall: string; cOld: V2; cNew: V2; w: number; th: number };
  const ops: Op[] = [];
  const wallById = new Map(model.walls.map((w) => [w.id, w]));
  for (const o of [
    ...model.doors.map((d) => ({ id: d.id, wallId: d.wallId, t: d.t, w: d.width })),
    ...model.windows.map((f) => ({ id: f.id, wallId: f.wallId, t: f.t, w: f.width })),
  ]) {
    const w = wallById.get(o.wallId);
    const wn = wallNew.get(o.wallId);
    if (!w || !wn) continue;
    const cOld = add(wn.oldA, mul(wn.dirOld, o.t));
    ops.push({ id: o.id, wall: o.wallId, cOld, cNew: onWall(wn, cOld), w: o.w, th: wn.th });
  }
  // Hindernisse längs einer Linie: anstoßende Linien (Fläche), Enden der Wände
  const obstacles = (lid: number): { sOld: number; sNew: number; half: number }[] => {
    const l = g.lines[lid]!;
    const nl = NL[lid]!;
    const out: { sOld: number; sNew: number; half: number }[] = [];
    for (const o of realLines) {
      if (o.id === lid || Math.abs(cross(o.dir, l.dir)) < 0.5) continue;
      if (o.thick <= 0) continue;
      // Schnitt der Achsen (alt), innerhalb beider Ausdehnungen (Stoß oder Kreuzung)
      const x = lineX(l.p0, l.dir, o.p0, o.dir);
      if (!x) continue;
      const so = sOf(o, x);
      const sl = sOf(l, x);
      if (so < o.lo - l.thick / 2 - 0.03 || so > o.hi + l.thick / 2 + 0.03) continue;
      if (sl < l.lo - 0.05 || sl > l.hi + 0.05) continue;
      const nn = NL[o.id]!;
      const xn = lineX(nl.p, nl.d, nn.p, nn.d);
      if (!xn) continue;
      out.push({ sOld: sl, sNew: dot(sub(xn, nl.p), nl.d), half: o.thick / 2 });
    }
    return out;
  };
  const obsCache = new Map<number, { sOld: number; sNew: number; half: number }[]>();
  type Placed = { op: Op; lid: number; sOld: number; s0: number; s: number; lo: number; hi: number };
  const placed: Placed[] = [];
  for (const op of ops) {
    const wn = wallNew.get(op.wall)!;
    const lid = wn.line;
    const l = g.lines[lid]!;
    const nl = NL[lid]!;
    if (!obsCache.has(lid)) obsCache.set(lid, obstacles(lid));
    const obs = obsCache.get(lid)!;
    const sOldC = sOf(l, op.cOld);
    const sNewC = dot(sub(op.cNew, nl.p), nl.d);
    const h = op.w / 2;
    // Abstand (alt) jeder Laibung zur nächsten anstoßenden Wandfläche auf ihrer Seite
    let lo = -Infinity;
    let hi = Infinity;
    for (const ob of obs) {
      if (ob.sOld <= sOldC) {
        const c0 = sOldC - h - (ob.sOld + ob.half);
        const need = Math.max(0, Math.min(c0, 0.02));
        if (c0 > -0.01) lo = Math.max(lo, ob.sNew + ob.half + need + h);
      } else {
        const c0 = ob.sOld - ob.half - (sOldC + h);
        const need = Math.max(0, Math.min(c0, 0.02));
        if (c0 > -0.01) hi = Math.min(hi, ob.sNew - ob.half - need - h);
      }
    }
    // Enden der eigenen Wand
    const sa = dot(sub(wn.a, nl.p), nl.d);
    const sb = dot(sub(wn.b, nl.p), nl.d);
    lo = Math.max(lo, Math.min(sa, sb) + h - 0.001);
    hi = Math.min(hi, Math.max(sa, sb) - h + 0.001);
    if (lo > hi + 1e-3) {
      if (DEBUG)
        console.log(
          `[skewModel] Öffnung ${op.id} auf ${op.wall} (Linie ${lid}, ${g.lines[lid]!.walls.join('+')}): s ${r3(sOldC)}→${r3(sNewC)} b ${r3(op.w)} lo ${r3(lo)} hi ${r3(hi)} Wand ${r3(sa)}..${r3(sb)} Hindernisse ${obs.map((o) => `${r3(o.sOld)}→${r3(o.sNew)}±${o.half}`).join(' ')}`,
        );
      unsafe.push(`Öffnung ${op.id} passt nicht mehr in die Wand`);
      continue;
    }
    placed.push({ op, lid, sOld: sOldC, s0: sNewC, s: clamp(sNewC, lo, hi), lo, hi });
  }
  // Pfeiler zwischen benachbarten Öffnungen einer Linie: jede Öffnung gleitet mit ihrem Raum, an der Außenecke laufen sie
  // aufeinander zu (17.11.2026: Fenster und Fenstertür überlappten um bis zu 10 cm). Der Pfeiler bleibt wie im rechtwinkligen
  // Plan, höchstens OPENING_PIER_M wird verlangt; die Öffnungen rücken dafür innerhalb ihrer Laibungsgrenzen auseinander.
  const byLine = new Map<number, Placed[]>();
  for (const pl of placed) byLine.set(pl.lid, [...(byLine.get(pl.lid) ?? []), pl]);
  for (const [lid, list] of byLine) {
    list.sort((x, y) => x.sOld - y.sOld || y.op.w - x.op.w);
    // deckungsgleiche Öffnungen (Freisitztür = Fenstertür) bleiben zusammen
    const groups: Placed[][] = [];
    for (const pl of list) {
      const last = groups[groups.length - 1];
      if (last && Math.abs(last[0]!.sOld - pl.sOld) < 0.002 && Math.abs(last[0]!.op.w - pl.op.w) < 0.002) last.push(pl);
      else groups.push([pl]);
    }
    const lo = groups.map((gr) => Math.max(...gr.map((x) => x.lo)));
    const hi = groups.map((gr) => Math.min(...gr.map((x) => x.hi)));
    const xs = groups.map((gr, i) => clamp(gr[0]!.s, lo[i]!, hi[i]!));
    // Richtung der Linie neu gegenüber alt (gleich oder gespiegelt)
    const flip = groups.length > 1 && groups[groups.length - 1]![0]!.s0 < groups[0]![0]!.s0 ? -1 : 1;
    const dist = groups.map((gr, i) => {
      const nx = groups[i + 1];
      if (!nx) return 0;
      const hA = gr[0]!.op.w / 2,
        hB = nx[0]!.op.w / 2;
      const pierOld = nx[0]!.sOld - gr[0]!.sOld - hA - hB;
      return hA + hB + Math.max(0, Math.min(pierOld, OPENING_PIER_M));
    });
    let ok = lo.every((v, i) => v <= hi[i]! + 1e-3);
    // in Laufrichtung der neuen Linie ordnen: u = flip · s
    const u = xs.map((x) => flip * x);
    const uLo = groups.map((_, i) => (flip > 0 ? lo[i]! : -hi[i]!));
    const uHi = groups.map((_, i) => (flip > 0 ? hi[i]! : -lo[i]!));
    for (let i = 1; i < u.length && ok; i++) {
      u[i] = Math.max(u[i]!, u[i - 1]! + dist[i - 1]!);
      if (u[i]! > uHi[i]! + 1e-3) {
        // kein Platz nach vorn: die Vorgänger rücken zurück
        u[i] = uHi[i]!;
        for (let j = i - 1; j >= 0; j--) {
          u[j] = Math.min(u[j]!, u[j + 1]! - dist[j]!);
          if (u[j]! < uLo[j]! - 1e-3) {
            ok = false;
            break;
          }
        }
      }
    }
    if (!ok) {
      if (DEBUG)
        console.log(
          `[skewModel] Öffnungen auf Linie ${lid} (${g.lines[lid]!.walls.join('+')}): kein Platz für die Pfeiler ${groups.map((gr, i) => `${gr[0]!.op.id} ${r3(lo[i]!)}..${r3(hi[i]!)}`).join(' ')}`,
        );
      unsafe.push(`Öffnungen ${groups.map((gr) => gr[0]!.op.id).join(', ')} behalten ihre Pfeiler nicht`);
      continue;
    }
    const nl = NL[lid]!;
    groups.forEach((gr, i) => {
      const sNew = flip * u[i]!;
      for (const pl of gr) {
        if (Math.abs(sNew - pl.s0) > 1e-4)
          info.push(`Öffnung ${pl.op.id} längs der Wand um ${r3(Math.abs(sNew - pl.s0))} m verschoben`);
        pl.op.cNew = add(nl.p, mul(nl.d, sNew));
      }
    });
  }
  if (unsafe.length) return { unsafe: unsafe.map((x) => `Bauteilmodell: ${x}`) };
  const opById = new Map(ops.map((o) => [o.id, o]));
  const rigidOp = (op: Op, p: V2): V2 => rp(add(rotV(sub(p, op.cOld), op.th), op.cNew));

  // ── DTO-Polygone ────────────────────────────────────────────────────────────────────────────────────────────────────
  const polyIx = (kind: PolyKind, f: (p: PolyRef) => boolean): number =>
    g.polys.findIndex((p) => p.kind === kind && f(p));
  const trapez: string[] = [];
  const vorsatz: FloorPlanDrawDTO[] = [];
  let dWoh = 0;
  const units = vIn.units.map((u, ui) => {
    let dU = 0;
    const rooms = u.rooms.map((r, ri) => {
      const k = polyIx('room', (p) => p.ui === ui && p.ri === ri);
      if (k < 0) return r;
      const poly = R(k);
      const dA = Math.abs(signedArea(poly)) - Math.abs(signedArea(r.polygon));
      dU += dA;
      const rx = regenPolyX(F, g, k);
      for (const w of rx.wedges) vorsatz.push({ s: w.style, k: 'poly', p: w.pts.map(rp), art: 'vorsatz' });
      if (DIELE_FLUR.has(r.type) && rx.mixed) {
        trapez.push(`${r.label} Wohnung ${u.index}`);
        if (DEBUG)
          console.log(
            `[skewModel] Trapez ${r.label} W${u.index}: ${g.polys[k]!.edges.map((e, i) => {
              if (!e) return `${i}:-`;
              const l = g.lines[e.line]!;
              const m = add(l.p0, mul(l.dir, (l.lo + l.hi) / 2));
              return `${i}:${l.pseudo ? 'H' + (l.walls.join('') || '') : l.walls.join('+')}${g.lageOfLine[e.line]}${l.fixed ? '!' : ''}@${r3(m.x)},${r3(m.y)}`;
            }).join(' ')}`,
          );
      }
      return { ...r, polygon: poly, areaM2: Math.round((r.areaM2 + dA) * 100) / 100 };
    });
    dWoh += dU;
    const ku = polyIx('unit', (p) => p.ui === ui);
    return {
      ...u,
      polygon: ku >= 0 ? R(ku) : u.polygon,
      woflvM2: Math.round((u.woflvM2 + dU) * 100) / 100,
      rooms,
      freisitze: u.freisitze.map((f, fi) => {
        const k = polyIx('freisitz', (p) => p.ui === ui && p.fi === fi);
        return k >= 0 ? { ...f, polygon: R(k) } : f;
      }),
    };
  });
  const cores = vIn.cores.map((c, ci) => {
    const ks = polyIx('stair', (p) => p.ci === ci);
    const kl = polyIx('landing', (p) => p.ci === ci);
    const kf = polyIx('lift', (p) => p.ci === ci);
    return {
      stair: ks >= 0 ? R(ks) : c.stair,
      landing: kl >= 0 ? R(kl) : c.landing,
      ...(c.lift ? { lift: kf >= 0 ? R(kf) : c.lift } : {}),
    };
  });
  const circulation = vIn.circulation.map((c, ci) => {
    const k = polyIx('circ', (p) => p.ci === ci);
    return k >= 0 ? { ...c, polygon: R(k) } : c;
  });
  const shafts = vIn.shafts.map((s, si) => {
    const k = polyIx('shaft', (p) => p.si === si);
    return k >= 0 ? R(k) : s;
  });

  // DTO-Wände (Geschoss + Wohnungen, ohne virtuelle) ↔ Modellwände über die Endpunkte
  const modelReal = model.walls.filter((w) => w.kind !== 'virtuell');
  const walls = vIn.walls.map((w) => {
    const m = modelReal.find((x) => {
      const wn = wallNew.get(x.id);
      return (
        wn &&
        ((len(sub(wn.oldA, w.a)) < 0.01 && len(sub(wn.oldB, w.b)) < 0.01) ||
          (len(sub(wn.oldA, w.b)) < 0.01 && len(sub(wn.oldB, w.a)) < 0.01))
      );
    });
    const wn = m ? wallNew.get(m.id) : undefined;
    if (!wn) return w;
    const fw = len(sub(wn.oldA, w.a)) < 0.01;
    return { ...w, a: rp(fw ? wn.a : wn.b), b: rp(fw ? wn.b : wn.a) };
  });
  // Öffnungen im DTO (Laibungsstrecken) ↔ Modell über die Mitte
  const mapOpening = <T extends { a: V2; b: V2 }>(o: T): T => {
    const c = mul(add(o.a, o.b), 0.5);
    let best: Op | null = null;
    let bd = 0.03;
    for (const op of ops) {
      const d = len(sub(op.cOld, c));
      if (d < bd) {
        bd = d;
        best = op;
      }
    }
    return best ? { ...o, a: rigidOp(best, o.a), b: rigidOp(best, o.b) } : o;
  };
  const doors = vIn.doors.map(mapOpening);
  const windows = vIn.windows.map(mapOpening);

  // ── Zeichnung ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const drawing: FloorPlanDrawDTO[] = [];
  // Wandflächen: Stücke je Wand, längs der Achse über Ereignisse (Enden, Öffnungskanten) abgebildet
  const wallPieces: { s: FloorPlanDrawDTO['s']; p: V2[] }[] = [];
  const opsOfWall = new Map<string, Op[]>();
  for (const op of ops) opsOfWall.set(op.wall, [...(opsOfWall.get(op.wall) ?? []), op]);
  const mapWallPt = (wn: WallNew, wallId: string, p: V2): V2 => {
    const s = dot(sub(p, wn.oldA), wn.dirOld);
    const o = dot(sub(p, wn.oldA), wn.nOld);
    const L = len(sub(wn.oldB, wn.oldA));
    const Ln = dot(sub(wn.b, wn.a), wn.dirNew);
    const ev: [number, number][] = [
      [0, 0],
      [L, Ln],
    ];
    for (const op of opsOfWall.get(wallId) ?? []) {
      const so = dot(sub(op.cOld, wn.oldA), wn.dirOld);
      const sn = dot(sub(op.cNew, wn.a), wn.dirNew);
      ev.push([so - op.w / 2, sn - op.w / 2], [so + op.w / 2, sn + op.w / 2]);
    }
    ev.sort((x, y) => x[0] - y[0]);
    let sn: number;
    if (s <= ev[0]![0]) sn = ev[0]![1] + (s - ev[0]![0]);
    else if (s >= ev[ev.length - 1]![0]) sn = ev[ev.length - 1]![1] + (s - ev[ev.length - 1]![0]);
    else {
      let i = 0;
      while (i + 1 < ev.length && ev[i + 1]![0] < s) i++;
      const [s0, n0] = ev[i]!;
      const [s1, n1] = ev[i + 1]!;
      sn = s1 - s0 > 1e-6 ? n0 + ((s - s0) / (s1 - s0)) * (n1 - n0) : n0;
    }
    return rp(add(add(wn.a, mul(wn.dirNew, sn)), mul(wn.nNew, o)));
  };
  // starre Körper für Zeichenelemente ohne Bauteilverweis (Treppe, Aufzugswände, Kernsymbole)
  const rigidDraw: { poly: V2[]; body: Body; core?: true }[] = [];
  g.polys.forEach((pr, k) => {
    const b = g.polyBody[k];
    if (b && (pr.kind === 'stair' || pr.kind === 'lift' || pr.kind === 'shaft'))
      rigidDraw.push({ poly: pr.pts, body: b, ...(pr.kind === 'shaft' ? {} : { core: true as const }) });
  });
  const flexByPts = new Map<string, number>();
  const keyOf = (pts: readonly V2[]) => pts.map((p) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`).join(';');
  g.polys.forEach((pr, k) => {
    if (!pr.rigid) flexByPts.set(keyOf(pr.pts), k);
  });
  // Möbel: Gruppen über den Verweis e (Hauptobjekt)
  const furnById = new Map(model.furniture.map((f) => [f.id, f]));
  const furnGroups = new Map<string, FloorPlanDrawDTO[]>();
  const roomPolyOld = (pt: V2): number => g.polys.findIndex((pr) => pr.kind === 'room' && pip(pt, pr.pts));
  const dropped: string[] = [];
  for (const d of vIn.drawing) {
    if (d.s === 'furniture' && d.e) {
      furnGroups.set(d.e, [...(furnGroups.get(d.e) ?? []), d]);
      continue;
    }
    if (d.s.startsWith('wall')) {
      if (d.k === 'line' && !d.e) continue; // Konturen: neu aus den Flächen
      const wn = d.e ? wallNew.get(d.e) : undefined;
      if (wn && d.e) {
        const p = d.p.map((q) => mapWallPt(wn, d.e!, q));
        drawing.push({ ...d, p });
        wallPieces.push({ s: d.s, p });
        continue;
      }
      // Aufzugswände u. a.: starr mit dem umgebenden Kernteil
      // Kernwandstücke ohne eigene Wand (z. B. zwischen Aufzug und Kernwand) gehen mit dem starren Kern, nicht mit dem Feld (sonst um
      // bis zu 2,3° schief, Staffel Neustadt Abschnitt 1, 19.12.2026)
      const host =
        rigidDraw.find((r) => d.p.every((q) => pip(q, r.poly) || distToPoly(q, r.poly) < 0.05)) ??
        (d.s === 'wallCore' && (F.coreExact || CORE_RIGID_ALL) ? rigidDraw.find((r) => r.core && d.p.some((q) => distToPoly(q, r.poly) < 0.05) && d.p.every((q) => pip(q, r.poly) || distToPoly(q, r.poly) < 1.2)) : undefined);
      const p = host
        ? d.p.map((q) => rp(applyBody(F, host.body, q)))
        : d.p.map((q) => rp(add(q, F.disp(q, g.sA, g.sB))));
      drawing.push({ ...d, p });
      if (d.k === 'poly') wallPieces.push({ s: d.s, p });
      continue;
    }
    if ((d.s === 'door' || d.s === 'doorSwing' || d.s === 'window') && d.e && opById.has(d.e)) {
      const op = opById.get(d.e)!;
      drawing.push({ ...d, p: d.p.map((q) => rigidOp(op, q)) });
      continue;
    }
    if (d.s === 'core') {
      const fk = d.k === 'poly' ? flexByPts.get(keyOf(d.p)) : undefined;
      if (fk !== undefined) {
        drawing.push({ ...d, p: R(fk) });
        continue;
      }
      const host = rigidDraw.find((r) => d.p.every((q) => pip(q, r.poly) || distToPoly(q, r.poly) < 0.05));
      if (host) {
        drawing.push({ ...d, p: d.p.map((q) => rp(applyBody(F, host.body, q))) });
        continue;
      }
    }
    // übrige Zeichenelemente: mit dem Feld (Lage des Schenkels, starr um ihre Mitte)
    const c = centroidOf(d.p);
    const L: Lage = F.legB(c) ? 'B' : 'A';
    const cN = add(c, F.disp(c, g.sA, g.sB));
    drawing.push({ ...d, p: d.p.map((q) => rp(add(rotV(sub(q, c), F.th(L)), cN))) });
  }
  // Möbel starr mit Bezugswand bzw. starrem Raum; passt es nicht in den Raum oder trifft es ein anderes Möbel: längs der Wand
  // gleiten, sonst entfällt es. Zwei Durchgänge: erst alles, was an seinem Platz bleibt, dann das Gleitende um die Platzierten
  // herum (Nutzer-Bild 17.11.2026: die Essgruppe war auf das Sofa geschoben – geprüft wurde nur der Raum).
  type FurnJob = {
    e: string;
    prims: FloorPlanDrawDTO[];
    fm: (typeof model.furniture)[number] | undefined;
    pts: V2[];
    c: V2;
    k: number;
    room: V2[] | null;
    tf: (p: V2) => V2;
    th: number;
    slideDir: V2 | null;
  };
  const jobs: FurnJob[] = [];
  const furnOut: FloorPlanModelDTO['furniture'] = [];
  for (const [e, prims] of furnGroups) {
    const fm = furnById.get(e);
    const pts = prims.flatMap((d) => d.p);
    const c = centroidOf(pts);
    const k = roomPolyOld(c);
    const room = k >= 0 ? R(k) : null;
    const rb = k >= 0 ? g.polyBody[k] : null;
    let tf: ((p: V2) => V2) | null = null;
    let th = 0;
    let slideDir: V2 | null = null;
    if (rb) {
      tf = (p) => applyBody(F, rb, p);
      th = F.th(rb.lage);
    } else if (
      fm?.refWallId &&
      wallNew.has(fm.refWallId) &&
      Math.abs(fm.offset) <= (model.walls.find((w) => w.id === fm.refWallId)?.thickness ?? 0) / 2 + FURN_AT_WALL_M
    ) {
      const wn = wallNew.get(fm.refWallId)!;
      const back = add(add(wn.oldA, mul(wn.dirOld, fm.t)), mul(wn.nOld, fm.offset));
      const onOld = add(wn.oldA, mul(wn.dirOld, fm.t));
      const onNew = onWall(wn, onOld);
      const backNew = add(onNew, mul(wn.nNew, fm.offset));
      th = wn.th;
      tf = (p) => add(rotV(sub(p, back), th), backNew);
      slideDir = wn.dirNew;
    } else {
      // frei im Raum (auch: Bezugswand weiter als FURN_AT_WALL_M entfernt – die Essgruppe hing an der schrägen Trennwand am
      // anderen Ende der Wohnküche und drehte mit ihr aus dem Raum): mit der Lage seines Standorts, Gleiten längs seiner Rückseite
      const L: Lage = F.legB(c) ? 'B' : 'A';
      th = F.th(L);
      const cN = add(c, F.disp(c, g.sA, g.sB));
      tf = (p) => add(rotV(sub(p, c), th), cN);
      const wn = fm?.refWallId ? wallNew.get(fm.refWallId) : undefined;
      if (wn) slideDir = rotV(wn.dirOld, th);
    }
    // Ausgleichsraum (Kanten beider Lagen, z. B. die Diele an der spitzen 84°-Ecke): Bezugswand bzw. Standort können zur anderen Lage
    // gehören als die Wände, an denen das Möbel steht – es stand dann um Δ gegen jede Wand des Raums gedreht (Prüfregel RECHTWINKLIG,
    // Stufe 4 verworfen, Rückfall auf den Übergang mit verzogenen Räumen). Dann die Lage, deren Drehung eine Raumkante trifft.
    // (Gruppen aus zwei Teilen, z. B. m33 an der 84°-Ecke: die Mitte der Gruppe liegt in keinem Raum – dann der Raum eines Teils)
    const kAt = k >= 0 ? k : (prims.map((d) => roomPolyOld(centroidOf(d.p))).find((x) => x >= 0) ?? -1);
    const roomAt = kAt >= 0 ? R(kAt) : null;
    if (!rb && roomAt) {
      const e0 = longestEdgeDir(prims);
      const fits = (t: number): boolean => !!e0 && alignsWithRoom(rotV(e0, t), roomAt);
      if (e0 && !fits(th)) {
        const alt = (['A', 'B'] as const).map((L) => F.th(L)).find((t) => Math.abs(t - th) > 1e-9 && fits(t));
        if (alt !== undefined) {
          const t0 = th;
          const tf0 = tf!;
          const cN = tf0(c);
          th = alt;
          tf = (p) => add(rotV(sub(p, c), th), cN);
          if (slideDir) slideDir = rotV(slideDir, th - t0);
        }
      }
    }
    jobs.push({ e, prims, fm, pts, c, k, room, tf: tf!, th, slideDir });
  }
  /** entschiedene Möbel mit ihrer Verschiebung; verglichen wird je Raum (im rechtwinkligen Plan schon überlappende Paare – Stuhl unter dem Tisch – zählen nicht) */
  const decided = new Map<FurnJob, V2>();
  const footprintOld = (job: FurnJob): V2[][] => {
    const polys = job.prims.filter((d) => d.k === 'poly' && d.p.length >= 3).map((d) => d.p);
    if (polys.length) return polys;
    const xs = job.pts.map((q) => q.x),
      ys = job.pts.map((q) => q.y);
    return [
      [
        { x: Math.min(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.max(...ys) },
        { x: Math.min(...xs), y: Math.max(...ys) },
      ],
    ];
  };
  /** Umrisse eines Möbels (gezeichnete Flächen, sonst die Hülle seiner Punkte) nach der Abbildung */
  const footprint = (job: FurnJob, shift: V2): V2[][] => {
    const polys = job.prims
      .filter((d) => d.k === 'poly' && d.p.length >= 3)
      .map((d) => d.p.map((q) => add(job.tf(q), shift)));
    if (polys.length) return polys;
    const q = job.pts.map((p) => add(job.tf(p), shift));
    const xs = q.map((p) => p.x),
      ys = q.map((p) => p.y);
    return [
      [
        { x: Math.min(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.min(...ys) },
        { x: Math.max(...xs), y: Math.max(...ys) },
        { x: Math.min(...xs), y: Math.max(...ys) },
      ],
    ];
  };
  const roomFits = (job: FurnJob, shift: V2): boolean =>
    !job.room ||
    job.pts.every((p) => {
      const q = add(job.tf(p), shift);
      return pip(q, job.room!) || distToPoly(q, job.room!) < 0.02;
    });
  /** entschiedene Möbel desselben Raums, auf denen das Möbel bei dieser Verschiebung stünde */
  const hits = (job: FurnJob, shift: V2): FurnJob[] => {
    const now = footprint(job, shift);
    const old = footprintOld(job);
    const out: FurnJob[] = [];
    for (const [o, sh] of decided) {
      if (o === job || o.k !== job.k) continue;
      const oNow = footprint(o, sh);
      const oOld = footprintOld(o);
      if (
        now.some((a, x) =>
          oNow.some((b, y) => overlapM2(a, b) > overlapM2(old[x] ?? a, oOld[y] ?? b) + FURN_OVERLAP_M2),
        )
      )
        out.push(o);
    }
    return out;
  };
  /** Verschiebungen längs der Bezugswand, ggf. etwas von ihr abgerückt (bis 0,2 m), kleinste zuerst */
  const triesOf = (job: FurnJob): V2[] => {
    if (!job.slideDir) return [];
    const slideDir = job.slideDir;
    const inw = { x: -slideDir.y, y: slideDir.x };
    const cRoom = job.room ? centroidOf(job.room) : job.c;
    const sIn = Math.sign(dot(sub(cRoom, job.tf(job.c)), inw)) || 1;
    const tries: V2[] = [];
    for (const o of [0, 0.05, 0.1, 0.2])
      for (let sl = 0; sl <= 1.5 + 1e-9; sl += 0.05)
        for (const sg of sl ? [1, -1] : [1]) tries.push(add(mul(slideDir, sl * sg), mul(inw, o * sIn)));
    return tries.sort((a, b) => len(a) - len(b));
  };
  // Türaufschläge sind frei zu halten: ein Möbel, das erst durch die Abbildung in den Aufschlag einer Tür rückt, gleitet weg
  // (Nutzer 19.12.2026, Staffel Neustadt: Garderobe in der Wohnungstür)
  const sectorOf = (ds: FloorPlanDrawDTO[]): V2[] | null => {
    const leaf = ds.find((x) => x.s === 'door' && x.k === 'line' && x.p.length === 2);
    const arc = ds.find((x) => x.s === 'doorSwing' && x.p.length >= 2);
    if (!leaf || !arc) return null;
    const a0 = arc.p[0]!;
    const hinge = len(sub(leaf.p[0]!, a0)) < len(sub(leaf.p[1]!, a0)) ? leaf.p[1]! : leaf.p[0]!;
    return [hinge, ...arc.p];
  };
  const groupDoors = (ds: readonly FloorPlanDrawDTO[]): Map<string, FloorPlanDrawDTO[]> => {
    const m = new Map<string, FloorPlanDrawDTO[]>();
    for (const x of ds) if ((x.s === 'door' || x.s === 'doorSwing') && x.e) m.set(x.e, [...(m.get(x.e) ?? []), x]);
    return m;
  };
  const swOld = groupDoors(vIn.drawing);
  const swNew = groupDoors(drawing);
  const swings: { now: V2[]; old: V2[] | null }[] = [];
  for (const [e, ds] of swNew) {
    const now = sectorOf(ds);
    if (now) swings.push({ now, old: sectorOf(swOld.get(e) ?? []) });
  }
  const inSwing = (job: FurnJob, shift: V2): boolean => {
    const now = footprint(job, shift);
    const old = footprintOld(job);
    return swings.some((sw) =>
      now.some((a, x) => overlapM2(a, sw.now) > (sw.old ? overlapM2(old[x] ?? a, sw.old) : 0) + FURN_OVERLAP_M2),
    );
  };
  const freeShift = (job: FurnJob): V2 | null =>
    triesOf(job).find((t) => roomFits(job, t) && !hits(job, t).length && !inSwing(job, t)) ?? null;
  const ZERO: V2 = { x: 0, y: 0 };
  const sliding: FurnJob[] = [];
  for (const job of jobs) {
    if (roomFits(job, ZERO) && !hits(job, ZERO).length && !inSwing(job, ZERO)) decided.set(job, ZERO);
    else sliding.push(job);
  }
  for (const job of sliding) {
    const free = freeShift(job);
    if (free) {
      decided.set(job, free);
      continue;
    }
    // kein freier Platz: Nachbarn an derselben Wand rücken mit (eine Stufe) – das Möbel nimmt den nächsten Platz im Raum,
    // die getroffenen Möbel gleiten ihrerseits zur Seite; gelingt das nicht, bleibt alles wie zuvor
    let done = false;
    for (const t of triesOf(job)) {
      if (len(t) > 1.0 || !roomFits(job, t) || inSwing(job, t)) continue;
      const blockers = hits(job, t);
      if (!blockers.length || blockers.some((b) => !b.slideDir)) continue;
      const before = blockers.map((b) => [b, decided.get(b)!] as const);
      decided.set(job, t);
      for (const b of blockers) decided.delete(b);
      let ok = true;
      for (const b of blockers) {
        const sh = freeShift(b);
        if (!sh) {
          ok = false;
          break;
        }
        decided.set(b, sh);
      }
      if (ok) {
        done = true;
        break;
      }
      decided.delete(job);
      for (const [b, sh] of before) decided.set(b, sh);
    }
    if (done) continue;
    if (DEBUG) {
      const worst = job.room
        ? Math.max(
            ...job.pts.map((q) => {
              const x = job.tf(q);
              return pip(x, job.room!) ? 0 : distToPoly(x, job.room!);
            }),
          )
        : 0;
      console.log(
        `[skewModel] Möbel ${job.e} ${job.fm?.type} entfällt: an seinem Platz ${roomFits(job, ZERO) ? 'im Raum, aber auf einem anderen Möbel' : `ragt ${r3(worst)} m aus dem Raum`}; Bezugswand ${job.fm?.refWallId} gleiten ${job.slideDir ? 'ja' : 'nein (starr mit Raum)'}`,
      );
    }
    if (DEBUG) {
      const rf = triesOf(job).filter((t) => roomFits(job, t));
      console.log(
        `[skewModel]   Richtung ${job.slideDir ? `${r3(job.slideDir.x)}/${r3(job.slideDir.y)}` : '-'}; Verschiebungen im Raum ${rf.length}${
          rf[0]
            ? `, kleinste ${r3(len(rf[0]))} m trifft ${
                hits(job, rf[0])
                  .map((h) => `${h.fm?.type}${h.slideDir ? '' : ' (starr)'}`)
                  .join(', ') || 'nichts'
              }`
            : ''
        }; Mitte alt ${r3(job.c.x)}/${r3(job.c.y)} neu ${r3(job.tf(job.c).x)}/${r3(job.tf(job.c).y)}`,
      );
    }
    dropped.push(job.fm ? job.fm.type : job.e);
  }
  // Zeichnung und Modell in der Reihenfolge des Plans
  for (const job of jobs) {
    const sh = decided.get(job);
    if (!sh) continue;
    const { e, prims, th } = job;
    const tfin = (p: V2): V2 => add(job.tf(p), sh);
    for (const d of prims) drawing.push({ ...d, p: d.p.map((q) => rp(tfin(q))) });
    // Drehung im Gebäuderahmen: Richtung der Länge aus dem lokalen Rahmen des Plans abgebildet, dann mit der Lage gedreht
    // (17.11.2026: bisher fehlte die Drehung des Rahmens, das Modell der Stufe 4 trug die Drehung des rechtwinkligen Plans)
    const rotNew = (deg: number): number => {
      const rad = (deg * Math.PI) / 180;
      const o = toB([0, 0]),
        x = toB([Math.cos(rad), Math.sin(rad)]);
      const v = rotV(sub(x, o), th);
      const out = (Math.atan2(v.y, v.x) * 180) / Math.PI;
      return r3(((out % 360) + 360) % 360);
    };
    // Modell: Hauptobjekt und Gruppenmitglieder (Stühle, Couchtisch) mit derselben Abbildung, Lage je eigener Bezugswand
    for (const f of model.furniture) {
      if (f.id !== e && f.group !== e) continue;
      const wn = f.refWallId ? wallNew.get(f.refWallId) : undefined;
      if (!wn) {
        furnOut.push({ ...f, rotation: rotNew(f.rotation) });
        continue;
      }
      const back = add(add(wn.oldA, mul(wn.dirOld, f.t)), mul(wn.nOld, f.offset));
      const bn = tfin(back);
      furnOut.push({
        ...f,
        t: r3(dot(sub(bn, wn.a), wn.dirNew)),
        offset: r3(dot(sub(bn, wn.a), wn.nNew)),
        rotation: rotNew(f.rotation),
      });
    }
  }
  if (dropped.length) info.push(`Möbel entfallen (passen nicht mehr): ${[...new Set(dropped)].join(', ')}`);

  // Vorsatzschalen (Keil an Diele/Flur) als Wandfläche
  for (const d of vorsatz) {
    drawing.push(d);
    wallPieces.push({ s: d.s, p: d.p });
  }
  if (vorsatz.length)
    info.push(
      `Vorsatzschale an ${vorsatz.length} Wand${vorsatz.length > 1 ? 'flächen' : 'fläche'} (Keil bis ${VORSATZ_MAX_M} m)`,
    );
  // Wandkonturen neu: Vereinigung der Wandflächen je Art, Kanten als Linien
  const byStyle = new Map<string, Polygon[]>();
  for (const w of wallPieces) {
    if (w.p.length < 3) continue;
    byStyle.set(w.s, [
      ...(byStyle.get(w.s) ?? []),
      { outer: w.p.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) },
    ]);
  }
  for (const [s, ps] of byStyle) {
    for (const u of clipUnion(ps)) {
      for (const ring of [u.outer, ...(u.holes ?? [])]) {
        const r = cleanRing(ring.map((q) => ({ x: q.x / 1000, y: q.y / 1000 })));
        for (let i = 0; i < r.length; i++)
          drawing.push({ s: s as FloorPlanDrawDTO['s'], k: 'line', p: [rp(r[i]!), rp(r[(i + 1) % r.length]!)] });
      }
    }
  }

  // ── Modell im Gebäuderahmen ────────────────────────────────────────────────────────────────────────────────────────
  const mWalls = model.walls.map((w) => {
    const wn = wallNew.get(w.id);
    return wn
      ? { ...w, a: [r3(wn.a.x), r3(wn.a.y)] as [number, number], b: [r3(wn.b.x), r3(wn.b.y)] as [number, number] }
      : {
          ...w,
          a: [r3(toB(w.a).x), r3(toB(w.a).y)] as [number, number],
          b: [r3(toB(w.b).x), r3(toB(w.b).y)] as [number, number],
        };
  });
  const tNew = (wallId: string, c: V2): number => {
    const wn = wallNew.get(wallId);
    return wn ? r3(dot(sub(c, wn.a), wn.dirNew)) : 0;
  };
  const mDoors = model.doors.map((d) => {
    const op = opById.get(d.id);
    return op ? { ...d, t: tNew(d.wallId, op.cNew) } : d;
  });
  const mWindows = model.windows.map((f) => {
    const op = opById.get(f.id);
    return op ? { ...f, t: tNew(f.wallId, op.cNew) } : f;
  });
  // Wandöffnungen ohne Tür: beide Kanten mit der Wand abgebildet (wie die gezeichneten Wandstücke)
  const mOpenings = (model.openings ?? []).map((o) => {
    const wn = wallNew.get(o.wallId);
    if (!wn) return o;
    const edge = (t: number): number => dot(sub(onWall(wn, add(wn.oldA, mul(wn.dirOld, t))), wn.a), wn.dirNew);
    const lo = edge(o.t - o.width / 2),
      hi = edge(o.t + o.width / 2);
    return { ...o, t: r3((lo + hi) / 2), width: r3(Math.abs(hi - lo)) };
  });
  const mBalconies = model.balconies.map((b) => {
    const wn = b.facadeWallId ? wallNew.get(b.facadeWallId) : undefined;
    if (!wn) return b;
    const back = add(add(wn.oldA, mul(wn.dirOld, b.t)), mul(wn.nOld, b.offset));
    const k = g.polys.findIndex((pr) => pr.kind === 'freisitz' && distToPoly(back, pr.pts) < 0.05);
    const pb = k >= 0 ? g.polyBody[k] : null;
    const bn = pb ? applyBody(F, pb, back) : add(onWall(wn, add(wn.oldA, mul(wn.dirOld, b.t))), mul(wn.nNew, b.offset));
    return { ...b, t: r3(dot(sub(bn, wn.a), wn.dirNew)), offset: r3(dot(sub(bn, wn.a), wn.nNew)) };
  });
  const mRooms = model.rooms.map((r) => {
    const at = toB(r.at);
    const k = g.polys.findIndex((pr) => (pr.kind === 'room' || pr.kind === 'circ') && pip(at, pr.pts));
    if (k < 0)
      return {
        ...r,
        at: [r3(at.x + F.disp(at, g.sA, g.sB).x), r3(at.y + F.disp(at, g.sA, g.sB).y)] as [number, number],
      };
    const pr = g.polys[k]!;
    const now = R(k);
    const pb = g.polyBody[k];
    const na = pb
      ? applyBody(F, pb, at)
      : pip(add(at, F.disp(at, g.sA, g.sB)), now)
        ? add(at, F.disp(at, g.sA, g.sB))
        : centroidOf(now);
    const dA = Math.abs(signedArea(now)) - Math.abs(signedArea(pr.pts));
    return { ...r, at: [r3(na.x), r3(na.y)] as [number, number], areaM2: r3(r.areaM2 + (pr.kind === 'room' ? dA : 0)) };
  });
  const newModel: FloorPlanModelDTO = {
    frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } },
    walls: mWalls,
    doors: mDoors,
    windows: mWindows,
    ...(model.openings ? { openings: mOpenings } : {}),
    furniture: furnOut,
    balconies: mBalconies,
    rooms: mRooms,
  };

  const after: FloorPlanVariantDTO = {
    ...vIn,
    outline,
    units,
    walls,
    doors,
    windows,
    cores,
    shafts,
    circulation,
    drawing,
    metrics: { ...vIn.metrics, wohnflaecheM2: Math.round((vIn.metrics.wohnflaecheM2 + dWoh) * 100) / 100 },
    model: [newModel],
  };
  return { after, info, trapez, dropped: dropped.length };
}
