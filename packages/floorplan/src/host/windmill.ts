/**
 * Windmühle (Dok. 69 §13, Nutzerentscheidung 22.11.2026): Grundrisse für Vieleck-Punkthäuser mit vier Wohnungen um einen Mittelkern.
 *
 * Die Engine (fan.ts, layout 'pinwheel') teilt den Umriss so, dass die Trennwände die Kernseiten verlängern: Jede Wohnung (Arm) liegt
 * an einer ganzen Kernseite und ist innen rechtwinklig, nur die Fassade folgt dem Vieleck. Hier wird jeder Arm als eigene Wohnung
 * geplant – rechteckige Platte im Armrahmen (Kernseite unten, Trennwand links und unten, Fassade oben und rechts), Eingang in der Mitte
 * der Kernseite –, danach werden nur die Fassadenränder der Platte auf das Vieleck gesetzt (Randabbildung wie das Knotenmodul,
 * Dok. 70 §11): Innenwände bleiben gerade, die Räume an der Fassade nehmen die Schräge auf. Jede Variante wird danach geprüft.
 */
import type { FixedCore, GenInput, Polygon } from '@/model';
import { ENGINE_UNIT_TO_ZI, blockToGenInput, type AdapterResult, type BlockFrame, type BlockGeometry, type ProjectSettings, type PtM } from './adapter';
import { adjustAreas, checked, dropOutside, fromFrame, placeWarped, unionClip, planMapOf, planPolygon, planToWorld, polyAreaM, profileOf, toFrame, withVariants, type EdgeWarp, type KnotCheck, type KnotProfile } from './keil';

type P = { x: number; y: number };

/** Arm der Windmühle (Engine FanUnit.arm), gebäudelokal */
export interface FanArmSpec {
  kind: 'fanArm';
  origin: PtM;
  ex: PtM;
  ey: PtM;
  /** Länge der Kernseite längs ex, Kerntiefe senkrecht dazu (m) */
  coreLen: number;
  coreDepth: number;
  /** Umriss der Wohnung (gebäudelokal, gegen den Uhrzeigersinn) */
  polygon: PtM[];
  /** Kern (gebäudelokal); nur am ersten Arm gesetzt – dort wird er gezeichnet */
  core?: PtM[];
  unitType: string;
  /** mit eigenem Abstellraum/HWR planen (nur der letzte Versuch der Kette) */
  storage?: boolean;
  /** Plattenfläche als Anteil der echten Wohnung (Standard PLATE_AREA_F[0]) */
  plateAreaF?: number;
  /**
   * Ersatz, wenn dieser Versuch keinen regelkonformen Grundriss liefert (Rückfallkette des Servers wie Teilung.alt): kleinere Platte,
   * danach ein Wohnungstyp kleiner
   */
  alt?: FanArmSpec;
}

export type FanArmFrame = BlockFrame & { fanArm: FanArmSpec; profile: KnotProfile; plate: { X: number; Y: number } };

const G = 0.125;
const fl = (v: number): number => Math.floor(v / G + 1e-9) * G;
/** Verlängerung an Trennwänden und am Kern (wie keil.ts EXT): Raumkante 0,10 m vor der Linie */
const EXT = 0.25;
/** Außenwand des Generators */
const WALL = 0.35;
/** Plattenflächen (Anteil der echten Wohnung) der Kette: zuerst groß, dann kleiner (weniger Stauchung an der Schräge) */
const PLATE_AREA_F = [0.95, 0.85] as const;
/** Wohnungstypen der Engine von klein nach groß (Kette: ein Typ kleiner, wenn der eigene nicht plant) */
const TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
/** Eingang: Stück in der Mitte der Kernseite (m) */
const ENTRY = 1.8;

/** Armrahmen: Ursprung an der Kernecke, x längs der Kernseite, y vom Kern weg */
function armFrame(a: FanArmSpec): { origin: P; ex: P; ey: P } {
  return { origin: a.origin, ex: a.ex, ey: a.ey };
}

/** Umriss der Wohnung im Armrahmen */
function armLocal(a: FanArmSpec): P[] {
  const f = armFrame(a);
  return a.polygon.map((p) => toFrame(f, p));
}

/** Schnittpunkte eines Rings mit der Waagrechten y (x-Werte) bzw. der Senkrechten x (y-Werte) */
function scan(ring: P[], v: number, horizontal: boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const [ua, ub, wa, wb] = horizontal ? [a.y, b.y, a.x, b.x] : [a.x, b.x, a.y, b.y];
    if ((ua <= v && ub > v) || (ub <= v && ua > v)) out.push(wa + ((v - ua) / (ub - ua)) * (wb - wa));
  }
  return out;
}

/** Normale nach innen der Kante, die den Rand an `base` bildet (Kante mit kleinstem Abstand), geprüft durch einen Punkt innen */
function inwardNormal(ring: P[], base: P): P {
  // auf einer Ecke: Gehrung (Winkelhalbierende, so lang, dass der Versatz auf beiden Kanten gleich ist)
  for (let i = 0; i < ring.length; i++) {
    const v = ring[i]!;
    if (Math.hypot(v.x - base.x, v.y - base.y) > 0.02) continue;
    const a = ring[(i - 1 + ring.length) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    const n1 = inwardNormal(ring, { x: (a.x + v.x) / 2, y: (a.y + v.y) / 2 });
    const n2 = inwardNormal(ring, { x: (v.x + b.x) / 2, y: (v.y + b.y) / 2 });
    const k = 1 + n1.x * n2.x + n1.y * n2.y;
    if (k > 0.2) return { x: (n1.x + n2.x) / k, y: (n1.y + n2.y) / k };
  }
  let best = { d: Infinity, n: { x: 0, y: 0 } };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((base.x - a.x) * dx + (base.y - a.y) * dy) / (l * l)));
    const d = Math.hypot(base.x - a.x - dx * t, base.y - a.y - dy * t);
    if (d < best.d - 1e-9) best = { d, n: { x: -dy / l, y: dx / l } };
  }
  const probe = { x: base.x + best.n.x * 0.05, y: base.y + best.n.y * 0.05 };
  return inside(probe, ring) ? best.n : { x: -best.n.x, y: -best.n.y };
}

function inside(q: P, ring: P[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** rechter Rand R(y) und oberer Rand T(x) der Wohnung im Armrahmen; außerhalb ihres Bereichs der nächste Wert */
function edges(local: P[]): { R: (y: number) => number; T: (x: number) => number; maxX: number; maxY: number } {
  const maxX = Math.max(...local.map((p) => p.x));
  const maxY = Math.max(...local.map((p) => p.y));
  const R = (y: number): number => {
    const yy = Math.max(1e-4, Math.min(maxY - 1e-4, y));
    const xs = scan(local, yy, true);
    return xs.length ? Math.max(...xs) : maxX;
  };
  const T = (x: number): number => {
    const xx = Math.max(1e-4, Math.min(maxX - 1e-4, x));
    const ys = scan(local, xx, false);
    return ys.length ? Math.max(...ys) : maxY;
  };
  return { R, T, maxX, maxY };
}

/**
 * Platte: Seitenverhältnis des umschreibenden Rechtecks im Armrahmen, Fläche `plateAreaF` der echten Wohnung, Raster 0,125 m.
 * Messung 22.11.2026 (Achteck Ø 22/23 m, Zwölfeck Ø 22 m, echter Generator): flache Platten um 12 × 7 m planen; eingeschriebene, fast
 * quadratische (8 × 8 m) fanden für 3 Zi keinen Grundriss. Keine Regel passt allen Wohnungen – deshalb die Kette `alt`.
 */
export function fanArmPlate(a: FanArmSpec): { X: number; Y: number } {
  const local = armLocal(a);
  const { maxX, maxY } = edges(local);
  const s = Math.min(1, Math.sqrt(((a.plateAreaF ?? PLATE_AREA_F[0]) * polyAreaM(local)) / (maxX * maxY)));
  return { X: fl(Math.max(a.coreLen, maxX * s)), Y: fl(maxY * s) };
}

/**
 * Generator-Eingabe eines Arms: Rechteck x ∈ [−EXT, X], y ∈ [−EXT, Y] im Armrahmen; unten (Kernseite und Trennwand zum Nachbararm) und
 * links (Trennwand) ohne Fenster, oben und rechts Fassade. Der Kern liegt als externer Kern unter der Platte, Eingang in der Mitte der
 * Kernseite. Eine Wohnung des Typs aus der Teilung.
 */
export function fanArmGenInput(block: BlockGeometry, a: FanArmSpec, project: ProjectSettings): (Extract<AdapterResult, { ok: true }> & { frame: FanArmFrame }) | { ok: false; reason_de: string } {
  const { X, Y } = fanArmPlate(a);
  if (X < 5 || Y < 5) return { ok: false, reason_de: 'Wohnung der Windmühle zu klein für einen Grundriss' };
  const zi = ENGINE_UNIT_TO_ZI[a.unitType];
  if (!zi) return { ok: false, reason_de: 'Wohnungstyp unbekannt' };
  const end = { x: a.origin.x + a.ex.x * X, y: a.origin.y + a.ex.y * X };
  const base = blockToGenInput({ ...block, centerline: [a.origin, end], width: Y, fanArm: undefined, teilung: undefined, partyEnds: {}, partySpans: undefined, sideTags: undefined, widths: undefined } as BlockGeometry, project);
  if (!base.ok) return base;
  const f = armFrame(a);
  const { toPlan, frame } = planMapOf(f, -EXT, Y + 1);
  const nw = ['noWindows'];
  const { outline, facadeTags } = planPolygon(
    [{ x: -EXT, y: -EXT }, { x: X, y: -EXT }, { x: X, y: Y }, { x: -EXT, y: Y }],
    [nw, null, null, nw],
    toPlan,
  );
  const rect = (p0: PtM, p1: PtM): Polygon => {
    const p = toPlan(p0);
    const q = toPlan(p1);
    return { outer: [{ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, { x: Math.min(p.x, q.x), y: Math.max(p.y, q.y) }] };
  };
  const mid = a.coreLen / 2;
  const fixedCore: FixedCore = {
    id: 'windmuehle',
    polygon: rect({ x: 0, y: -EXT - a.coreDepth }, { x: a.coreLen, y: -EXT }),
    kind: 'stair+lift',
    external: { a: toPlan({ x: mid - ENTRY / 2, y: -EXT }), b: toPlan({ x: mid + ENTRY / 2, y: -EXT }) },
  };
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: frame.ey.x * Math.cos(rot) - frame.ey.y * Math.sin(rot), y: frame.ey.x * Math.sin(rot) + frame.ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;
  const { facadeTags: _ft, partyWallSpans: _pw, environment: _env, fixedCores: _fc, anchoredDivision: _ad, ...rest } = base.input;
  void _ft;
  void _pw;
  void _env;
  void _fc;
  void _ad;
  const input: GenInput = {
    ...rest,
    outline,
    northDeg,
    facadeTags,
    fixedCores: [fixedCore],
    anchoredDivision: { fields: [{ rect: rect({ x: 0, y: 0 }, { x: X, y: Y }), unitType: zi }], tolMm: 625 },
    pipeline: project.pipeline ?? 'v2',
    noFreeFallback: true,
    // D-11 gegen die echte Wohnung (nach dem Setzen), nicht gegen die Platte
    nufHintM2: Math.round(polyAreaM(a.polygon) * 0.8 * 10) / 10,
    // ohne eigenen Abstellraum/HWR (Nutzer 22.11.2026: „im Zweifel HWR löschen“): er nahm die Restfläche der Platte auf (9–11 m²), stand an
    // der Fassade neben der Ecke und ließ der Wohnküche nur den spitzen Rest
    // (letzter Versuch der Kette mit HWR, a.storage)
    ...(a.storage ? {} : { options: { ...(rest.options ?? {}), storage: { ...(rest.options?.storage ?? {}), enabled: false } } }),
  };
  const armF: FanArmFrame = { ...frame, fanArm: a, profile: profileOf(input), plate: { X, Y } };
  return { ok: true, input, frame: armF, outlineM: a.polygon.map((p) => ({ x: p.x, y: p.y })), approximated: false };
}

/** Punkt auf einem Linienzug beim Anteil t (0…1) seiner Länge */
function along(chain: P[], t: number): P {
  const L = chain.reduce((acc, q, i) => (i ? acc + Math.hypot(q.x - chain[i - 1]!.x, q.y - chain[i - 1]!.y) : 0), 0);
  let rest = Math.max(0, Math.min(1, t)) * L;
  for (let i = 1; i < chain.length; i++) {
    const a = chain[i - 1]!;
    const b = chain[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (rest <= l || i === chain.length - 1) {
      const k = l > 1e-9 ? Math.min(1, rest / l) : 0;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
    rest -= l;
  }
  return chain[chain.length - 1]!;
}

/** Anteile (0…1) der inneren Knoten eines Linienzugs an seiner Länge */
function knotsOf(chain: P[]): number[] {
  const seg = chain.slice(1).map((q, i) => Math.hypot(q.x - chain[i]!.x, q.y - chain[i]!.y));
  const L = seg.reduce((acc, x) => acc + x, 0);
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i + 1 < seg.length; i++) {
    acc += seg[i]!;
    if (L > 1e-9) out.push(acc / L);
  }
  return out;
}

/**
 * Randabbildung Platte → Wohnung (Armrahmen): Punkte im Band des rechten Plattenrands gehen auf den rechten Rand der Wohnung in
 * derselben Zeile (R(y)), Punkte im Band des oberen Rands auf den oberen Rand in derselben Spalte (T(x)) – jeweils um ihren Abstand zum
 * Plattenrand senkrecht zur Fassadenkante nach innen versetzt, damit die Außenwand auch an flach liegenden Kanten ihre Dicke behält;
 * alles andere bleibt (Innenwände gerade). Die Plattenecke (beide
 * Bänder) wird als Fläche zwischen den Enden beider Ränder und der Fassadenecke abgebildet (Coons-Fläche): so folgt die Außenwand auch
 * dort dem Vieleck, wo die Fassade um eine Ecke läuft.
 */
export function fanArmWarp(a: FanArmSpec, X: number, Y: number): EdgeWarp {
  const local = armLocal(a);
  const { R, T } = edges(local);
  const band = WALL + 0.1;
  const x0 = X - band;
  const y0 = Y - band;
  // Ecke: Enden der Ränder A (rechts, Zeile y0) und B (oben, Spalte x0); dazwischen die Fassade – ihr äußerster Punkt Q (größtes x + y)
  const A = { x: R(y0), y: y0 };
  const B = { x: x0, y: T(x0) };
  const between = local.filter((q) => q.y > A.y + 1e-6 && q.x > B.x + 1e-6);
  const Q = between.reduce((m, q) => (q.x + q.y > m.x + m.y ? q : m), A.x + A.y >= B.x + B.y ? { ...A } : { ...B });
  const chainAQ = [A, ...between.filter((q) => q !== Q && q.x + q.y < Q.x + Q.y + 1e-9 && (q.y < Q.y || Math.abs(q.y - Q.y) < 1e-9 && q.x > Q.x)).sort((p, q) => p.y - q.y), Q];
  const chainBQ = [B, ...between.filter((q) => q !== Q && !chainAQ.includes(q)).sort((p, q) => p.x - q.x), Q];
  // innere Ecke: Enden der Ränder um die Bandbreite nach innen (Mittel beider Kanten), passend zu den Bändern daneben
  const nA = inwardNormal(local, A);
  const nB = inwardNormal(local, B);
  const I = { x: (A.x + nA.x * band + B.x + nB.x * band) / 2, y: (A.y + nA.y * band + B.y + nB.y * band) / 2 };
  const coons = (u: number, v: number): P => {
    const L1 = along(chainAQ, v);
    const B1 = along(chainBQ, u);
    const L0 = { x: I.x + v * (B.x - I.x), y: I.y + v * (B.y - I.y) };
    const B0 = { x: I.x + u * (A.x - I.x), y: I.y + u * (A.y - I.y) };
    const bil = {
      x: (1 - u) * (1 - v) * I.x + u * (1 - v) * A.x + (1 - u) * v * B.x + u * v * Q.x,
      y: (1 - u) * (1 - v) * I.y + u * (1 - v) * A.y + (1 - u) * v * B.y + u * v * Q.y,
    };
    return { x: (1 - u) * L0.x + u * L1.x + (1 - v) * B0.x + v * B1.x - bil.x, y: (1 - u) * L0.y + u * L1.y + (1 - v) * B0.y + v * B1.y - bil.y };
  };
  const corner = (p: P): P | null => (p.x >= x0 && p.y >= y0 ? coons(Math.min(1, (p.x - x0) / band), Math.min(1, (p.y - y0) / band)) : null);
  // Außenwand und Fenster: senkrecht zur Fassadenkante versetzt (Wanddicke bleibt); Überstand über die Zeile 0 bzw. Spalte 0 bleibt
  const f = ((p: P): P => {
    const c = corner(p);
    if (c) return c;
    if (p.x >= x0) {
      const yc = Math.max(0, Math.min(Y, p.y));
      const base = { x: R(yc), y: yc };
      const n = inwardNormal(local, base);
      const d = X - p.x;
      return { x: base.x + n.x * d, y: base.y + n.y * d + (p.y - yc) };
    }
    if (p.y >= y0) {
      const xc = Math.max(0, Math.min(X, p.x));
      const base = { x: xc, y: T(xc) };
      const n = inwardNormal(local, base);
      const d = Y - p.y;
      return { x: base.x + n.x * d + (p.x - xc), y: base.y + n.y * d };
    }
    return p;
  }) as EdgeWarp;
  // Räume und Innenwände: zeilen- bzw. spaltenweise (Innenwände bleiben gerade bis an die Fassade)
  f.interior = (p: P): P => {
    const c = corner(p);
    if (c) return c;
    let x = p.x;
    let y = p.y;
    if (p.x >= x0) x = p.x + R(Math.max(0, Math.min(Y, p.y))) - X;
    if (p.y >= y0) y = p.y + T(Math.max(0, x)) - Y;
    return { x, y };
  };
  // Wandstück der Fassade: ganz im Band des rechten oder des oberen Rands
  f.isEdge = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => q.x >= X - WALL - 0.01 || q.y >= Y - WALL - 0.01);
  const rows = [...new Set(local.map((p) => Math.round(p.y * 1000) / 1000))].filter((v) => v > 0 && v < y0);
  const cols = [...new Set(local.map((p) => Math.round(p.x * 1000) / 1000))].filter((v) => v > 0 && v < x0);
  // Knoten der Fassade in der Ecke als Teilungen der Plattenränder (Wände knicken dort mit)
  const cornerRows = knotsOf(chainAQ).map((t) => y0 + t * band);
  const cornerCols = knotsOf(chainBQ).map((t) => x0 + t * band);
  f.split = { rows: [...rows, y0, ...cornerRows], cols: [...cols, x0, ...cornerCols] };
  return f;
}

/**
 * Setzt den Grundriss eines Arms (DTO im IDENTITY_FRAME, Plan-m) auf die Wohnung: Randabbildung, Umriss = echte Wohnung, Möbel außerhalb
 * entfallen, Flächen der gewachsenen Räume nachgeführt; am ersten Arm wird der Kern gezeichnet. Varianten, die die Regeln nach dem
 * Setzen nicht halten, entfallen.
 */
export function placeFanArmDTO<T>(dto: T, frame: FanArmFrame, check?: KnotCheck): T {
  const a = frame.fanArm;
  const f = armFrame(a);
  const toA = (q: P): P => toFrame(f, planToWorld(frame, q));
  const fromA = (p: P): P => fromFrame(f, p);
  const warp = fanArmWarp(a, frame.plate.X, frame.plate.Y);
  const d = dto as unknown as { variants?: Record<string, unknown>[] };
  if (!Array.isArray(d.variants)) return dto;
  const pairs = d.variants.map((v0) => {
    const out = placeWarped(v0, toA, fromA, warp, [], false);
    out.outline = a.polygon.map((p) => ({ x: p.x, y: p.y }));
    clipToArm(out, a);
    splitWindows(out, a.polygon);
    underlayFacadeWall(out, a);
    dropOutside(out, out.outline as P[]);
    if (a.core) (out.drawing as unknown[]).push({ s: 'core', k: 'poly', p: a.core.map((p) => ({ x: p.x, y: p.y })) });
    adjustAreas(v0, out);
    return { before: v0, after: out };
  });
  return checked(withVariants(dto, pairs.map((x) => x.after)), pairs, check, 'Wohnung der Windmühle');
}

/**
 * Zeichnung und Wände auf die Wohnung schneiden: an der Fassade genau, an den Trennlinien (x = 0, y = 0 im Armrahmen, auch am Kern)
 * um EXT nach außen – die halbe Trennwand bleibt stehen. Die Wohnung ist konvex (Quadrant ∩ konvexer Umriss).
 */
function clipToArm(out: Record<string, unknown>, a: FanArmSpec): void {
  const f = armFrame(a);
  const local = armLocal(a);
  const ccw = local.reduce((s, q, i) => s + q.x * local[(i + 1) % local.length]!.y - local[(i + 1) % local.length]!.x * q.y, 0) > 0;
  const hs: { p: P; n: P }[] = [];
  for (let i = 0; i < local.length; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % local.length]!;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    // äußere Normale
    const n = ccw ? { x: dy / l, y: -dx / l } : { x: -dy / l, y: dx / l };
    const party = (Math.abs(p.x) < 1e-3 && Math.abs(q.x) < 1e-3) || (Math.abs(p.y) < 1e-3 && Math.abs(q.y) < 1e-3);
    const off = party ? EXT + 0.01 : 0.001;
    const pw = fromFrame(f, { x: p.x + n.x * off, y: p.y + n.y * off });
    const nw = { x: f.ex.x * n.x + f.ey.x * n.y, y: f.ex.y * n.x + f.ey.y * n.y };
    hs.push({ p: pw, n: nw });
  }
  const clipped = unionClip(out, [hs]);
  out.drawing = clipped.drawing;
  out.walls = clipped.walls;
}

/** Fenster, die über eine Ecke des Umrisses reichen, an der Ecke teilen (sonst Sehne quer durch die Ecke) */
function splitWindows(out: Record<string, unknown>, ring: P[]): void {
  type W = { a: P; b: P } & Record<string, unknown>;
  const ws = (out.windows as W[] | undefined) ?? [];
  const at = (q: P): { i: number; t: number } | null => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      if (l2 < 1e-12) continue;
      const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2;
      if (t < -1e-3 || t > 1 + 1e-3) continue;
      if (Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t) < WALL) return { i, t };
    }
    return null;
  };
  const proj = (r: { i: number; t: number }): P => {
    const a = ring[r.i]!;
    const b = ring[(r.i + 1) % ring.length]!;
    const t = Math.max(0, Math.min(1, r.t));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  const res: W[] = [];
  for (const w0 of ws) {
    const pa = at(w0.a);
    const pb = at(w0.b);
    if (!pa || !pb) {
      res.push(w0);
      continue;
    }
    // Enden auf die Fassade (die Fenster liegen in der Wandachse)
    const w = { ...w0, a: proj(pa), b: proj(pb) };
    if (pa.i === pb.i) {
      res.push(w);
      continue;
    }
    // Ecken zwischen a und b auf dem kürzeren Weg um den Ring
    const n = ring.length;
    const fwd = (pb.i - pa.i + n) % n;
    const steps = fwd <= n / 2 ? fwd : -((pa.i - pb.i + n) % n);
    const corners: P[] = [];
    for (let k = 1; k <= Math.abs(steps); k++) corners.push(ring[(pa.i + (steps > 0 ? k : 1 - k) + n) % n]!);
    const pts = [w.a, ...corners, w.b];
    for (let k = 0; k + 1 < pts.length; k++) if (Math.hypot(pts[k + 1]!.x - pts[k]!.x, pts[k + 1]!.y - pts[k]!.y) > 0.3) res.push({ ...w, a: pts[k]!, b: pts[k + 1]! });
  }
  out.windows = res;
}

/**
 * Außenwand aus dem Umriss unter die abgebildete Zeichnung legen: je Fassadenkante ein Wandstreifen der Stärke WALL nach innen, an den
 * Ecken gegehrt, an den Fenstern offen. Er schließt Lücken, wo die abgebildete Plattenwand an langen Schrägen der Ecke nicht ganz an
 * der Fassade liegt; der Generatorplan selbst bleibt unverändert.
 */
function underlayFacadeWall(out: Record<string, unknown>, a: FanArmSpec): void {
  const f = armFrame(a);
  const local = armLocal(a);
  const n = local.length;
  const isFacade = (p: P, q: P) => !((Math.abs(p.x) < 1e-3 && Math.abs(q.x) < 1e-3) || (Math.abs(p.y) < 1e-3 && Math.abs(q.y) < 1e-3));
  // innere Versatzpunkte je Ecke (Gehrung zwischen den angrenzenden Kanten; an Trennlinien senkrecht zur Fassade)
  const nrm = (p: P, q: P): P => {
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return inwardNormal(local, mid);
  };
  const offAt = (i: number): P => {
    const v = local[i]!;
    const prev = local[(i - 1 + n) % n]!;
    const next = local[(i + 1) % n]!;
    const fPrev = isFacade(prev, v);
    const fNext = isFacade(v, next);
    if (fPrev && fNext) {
      const n1 = nrm(prev, v);
      const n2 = nrm(v, next);
      const k = 1 + n1.x * n2.x + n1.y * n2.y;
      return k > 0.2 ? { x: v.x + (WALL * (n1.x + n2.x)) / k, y: v.y + (WALL * (n1.y + n2.y)) / k } : { x: v.x + WALL * n1.x, y: v.y + WALL * n1.y };
    }
    // Ecke an einer Trennlinie: auf der Trennlinie um die Wandstärke senkrecht zur Fassade nach innen
    const fac = fPrev ? [prev, v] : [v, next];
    const party = fPrev ? [v, next] : [prev, v];
    const nf = nrm(fac[0]!, fac[1]!);
    const d = { x: party[1]!.x - party[0]!.x, y: party[1]!.y - party[0]!.y };
    const l = Math.hypot(d.x, d.y) || 1;
    const u = { x: d.x / l, y: d.y / l };
    const dir = fPrev ? u : { x: -u.x, y: -u.y };
    const c = dir.x * nf.x + dir.y * nf.y;
    const t = c > 0.2 ? WALL / c : WALL;
    return { x: v.x + dir.x * t, y: v.y + dir.y * t };
  };
  const wins = ((out.windows as { a: P; b: P }[] | undefined) ?? []).map((w) => ({ a: toFrame(f, w.a), b: toFrame(f, w.b) }));
  const pieces: P[][] = [];
  for (let i = 0; i < n; i++) {
    const p = local[i]!;
    const q = local[(i + 1) % n]!;
    if (!isFacade(p, q)) continue;
    const op = offAt(i);
    const oq = offAt((i + 1) % n);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const L2 = dx * dx + dy * dy;
    if (L2 < 1e-6) continue;
    // Fenster auf dieser Kante als Abschnitte [t0, t1]
    const gaps = wins
      .map((w) => {
        const ta = ((w.a.x - p.x) * dx + (w.a.y - p.y) * dy) / L2;
        const tb = ((w.b.x - p.x) * dx + (w.b.y - p.y) * dy) / L2;
        const da = Math.abs((w.a.x - p.x) * dy - (w.a.y - p.y) * dx) / Math.sqrt(L2);
        const db = Math.abs((w.b.x - p.x) * dy - (w.b.y - p.y) * dx) / Math.sqrt(L2);
        return da < 0.3 && db < 0.3 ? [Math.max(0, Math.min(ta, tb)), Math.min(1, Math.max(ta, tb))] : null;
      })
      .filter((g): g is number[] => !!g && g[1]! - g[0]! > 1e-3)
      .sort((g, h) => g[0]! - h[0]!);
    let t = 0;
    const lerp = (a: P, b: P, k: number): P => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    for (const g of [...gaps, [1, 1]]) {
      if (g[0]! - t > 1e-3) pieces.push([lerp(p, q, t), lerp(p, q, g[0]!), lerp(op, oq, g[0]!), lerp(op, oq, t)]);
      t = Math.max(t, g[1]!);
    }
  }
  // Fenstersymbole neu aus den Fenstern (wie drawModel windowPrims: Brüstungslinien an beiden Wandseiten, Rahmen 80 mm in der Achse mit
  // Glaslinie) – die abgebildeten Symbole knicken an Ecken des Vielecks
  const glyphs: { s: string; k: string; p: P[] }[] = [];
  for (const w of wins) {
    // Normale je Ende: auf der Kante die Kantennormale, auf einer Ecke die Gehrung (Fensterhälften über einer Ecke stoßen sauber)
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const nm = inwardNormal(local, mid);
    const nAt = (q: P): P => (local.some((v) => Math.hypot(v.x - q.x, v.y - q.y) < 0.02) ? inwardNormal(local, q) : nm);
    const off = (q: P, d: number): P => {
      const nn = nAt(q);
      return fromFrame(f, { x: q.x + nn.x * d, y: q.y + nn.y * d });
    };
    const h = WALL / 2;
    glyphs.push({ s: 'window', k: 'poly', p: [off(w.a, h - 0.04), off(w.b, h - 0.04), off(w.b, h + 0.04), off(w.a, h + 0.04)] });
    for (const d of [0, h, WALL]) glyphs.push({ s: 'window', k: 'line', p: [off(w.a, d), off(w.b, d)] });
  }
  // abgebildete Fassadenwände der Platte entfallen (ganz in Wandstärke an der Fassade): die Außenwand kommt allein aus dem Umriss
  const facadeEdges = local.map((p, i) => [p, local[(i + 1) % n]!] as const).filter(([p, q]) => isFacade(p, q));
  const distFacade = (q: P): number =>
    Math.min(
      ...facadeEdges.map(([a, b]) => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(q.x - a.x - dx * t, q.y - a.y - dy * t);
      }),
    );
  const onFacade = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => distFacade(toFrame(f, q)) <= WALL + 0.05);
  const drawing = ((out.drawing as { s: string; p: P[] }[] | undefined) ?? []).filter((it) => it.s !== 'window' && !(it.s === 'wallOuter' && onFacade(it.p)));
  out.drawing = [...pieces.map((pc) => ({ s: 'wallOuter', k: 'poly', p: pc.map((q) => fromFrame(f, q)) })), ...drawing, ...glyphs];
}

/** Arm erkennen */
export function fanArmOf(block: Pick<BlockGeometry, 'fanArm'>): FanArmSpec | null {
  return block.fanArm?.kind === 'fanArm' ? block.fanArm : null;
}

/** Engine-Gebäude mit Windmühlen-Teilung (detailing.fan.layout 'pinwheel') → ein Block je Arm */
export function fanArmBlocks(b: { detailing: { type: string; floors?: { height: number; functionId?: string }[]; fan?: { layout?: string; core: PtM[]; units: { polygon: PtM[]; unitType: string; arm?: { origin: PtM; ex: PtM; ey: PtM; coreLen: number; coreDepth: number } }[] } }; transformation?: { rotation?: number } }): BlockGeometry[] {
  const fan = b.detailing.type === 'basic' ? b.detailing.fan : undefined;
  if (fan?.layout !== 'pinwheel' || !fan.units.every((u) => u.arm)) return [];
  const floors = b.detailing.floors ?? [];
  const n = Math.max(1, floors.length);
  const first = floors[0]?.height ?? 3;
  const typical = floors[1]?.height ?? first;
  return fan.units.map((u, i) => {
    const arm = u.arm!;
    const base: FanArmSpec = { kind: 'fanArm', origin: arm.origin, ex: arm.ex, ey: arm.ey, coreLen: arm.coreLen, coreDepth: arm.coreDepth, polygon: u.polygon, unitType: u.unitType, ...(i === 0 ? { core: fan.core } : {}) };
    // Kette: eigener Typ mit großer, dann kleiner Platte; danach ein Typ kleiner (Messung 22.11.2026)
    const k = TYPES.indexOf(u.unitType as (typeof TYPES)[number]);
    // ohne HWR (Nutzer 22.11.2026); nur wenn nichts plant, zuletzt mit HWR einen Typ kleiner (so plante das Zwölfeck vorher) – fünf Versuche (Server: MAX_ALT 4 Ersatz)
    const tries: Partial<FanArmSpec>[] = [
      ...[u.unitType, ...(k > 0 ? [TYPES[k - 1]!] : [])].flatMap((t) => PLATE_AREA_F.map((f) => ({ unitType: t, plateAreaF: f }))),
      { unitType: k > 0 ? TYPES[k - 1]! : u.unitType, plateAreaF: PLATE_AREA_F[0], storage: true },
    ];
    const spec = tries.reduceRight<FanArmSpec | undefined>((next, t) => ({ ...base, ...t, ...(next ? { alt: next } : {}) }), undefined)!;
    const end = { x: arm.origin.x + arm.ex.x * arm.coreLen, y: arm.origin.y + arm.ex.y * arm.coreLen };
    return {
      centerline: [{ x: arm.origin.x, y: arm.origin.y }, end],
      width: 10,
      numberOfFloors: n,
      firstFloorHeight: first,
      floorHeight: typical,
      partyEnds: {},
      buildingRotationDeg: b.transformation?.rotation ?? 0,
      fanArm: spec,
    } as BlockGeometry;
  });
}
