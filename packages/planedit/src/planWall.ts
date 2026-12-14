// Grundriss-Editor E2a (Dok. 52 §2.2): Innenwand senkrecht zu ihrer Achse verschieben. Reine Funktionen auf einem Teilstück des
// Bauteilmodells (im Modellrahmen) und den Raumpolygonen der Variante (gebäudelokal); die Aufrufer arbeiten auf Kopien.
//
// Verfahren:
// - Kette: die gewählte Wand, verlängert über Knoten, an denen nur eine gleichgerichtete Wand anschließt (reine Teilungsknoten) –
//   sonst entstünde dort eine offene Lücke.
// - Angeschlossene Wände (ein Ende liegt auf der Kettenachse) folgen: ihr Ende wandert auf die neue Achse (Schnitt der Geraden,
//   gilt auch für schräge Anschlüsse). Hält am selben Knoten eine stehen bleibende gleichgerichtete Wand fest, wird das Ende nur
//   verlängert, nie gekürzt – sonst verlöre die stehen bleibende Wand ihren Anschluss.
// - Lage auf angeschlossenen Wänden (Türen, Fenster, Öffnungen, Möbel) bleibt im Raum stehen: wandert das Ende a, wird t nachgeführt.
// - Räume links und rechts der Kette: Ecken auf der jeweiligen Wandfläche wandern mit; läuft eine Raumkante über das Kettenende
//   hinaus, entsteht dort ein Versatz (zwei Ecken). Flächen werden aus den Polygonen neu berechnet.
// Gesperrt sind Außen- und Schachtwände, Brüstungen und Ketten, die eine gesperrte Wand mitziehen müssten.
//
// E2c: Wohnungstrennwände (`trenn`) lassen sich ebenso verschieben. Sie tragen keine Raumverweise; die Räume beider Wohnungen
// an ihren Flächen und die Wohnungsumrisse (an der Achse) werden geometrisch gefunden und nachgeführt. Gesperrte Wände, an denen
// die Kette endet (Außenwand), folgen nicht – die Kette darf nur so weit wandern, wie ihr Ende auf ihnen bleibt.
//
// Kernwände (`kern`, Treppenhaus; Nutzerwunsch 22.11.) lassen sich ebenso verschieben: die angrenzenden Kernwände an den Ecken und
// seitlich anstoßende Trenn- und Innenwände folgen, die Wohnungsumrisse (an der Achse) wie bei Trennwänden. Nach innen begrenzen
// Treppenlauf, Podest, Aufzug und Schächte (FpModel.keepOut): die Wand rutscht nie hinein.

import polygonClipping, { type MultiPolygon, type Polygon, type Ring } from 'polygon-clipping';
import { fpModelToBuilding, type FpModel, type FpModelDoor, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto.js';

/** Ausbauraster (Dok. 52 §2.2) */
export const WALL_GRID_M = 0.0625;
/** Fangweite für Fluchten anderer Wände */
export const WALL_FLUCHT_M = 0.08;
/** kleinste lichte Weite, die zwischen der verschobenen Wand und der nächsten gleichgerichteten Wand bleibt */
export const MIN_CLEAR_M = 0.6;

const NODE_M = 0.005;
/** Möbel, deren Rückseite höchstens so weit von der Wandfläche entfernt ist, stehen an der Wand */
const FACE_M = 0.02;
const LINE_M = 0.012;
/** Abstand von den Kettenenden, ab dem Ecken im überstrichenen Streifen als Reste gelten */
const END_M = 0.15;
const PAR = 0.02;

interface Ax { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Ax => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};
const near = (p: FpModelPt, q: FpModelPt, tol = NODE_M): boolean => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
const parallel = (a: Ax, b: Ax): boolean => Math.abs(a.ex * b.ey - a.ey * b.ex) < PAR;
/** Lage längs (ab a) und quer (links positiv) zur Achse */
const local = (ax: Ax, p: FpModelPt): { t: number; o: number } => {
  const dx = p[0] - ax.w.a[0], dy = p[1] - ax.w.a[1];
  return { t: dx * ax.ex + dy * ax.ey, o: -dx * ax.ey + dy * ax.ex };
};
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export const isMovableWall = (w: FpModelWall): boolean => w.kind === 'innen' && w.thickness > 0;
/** im Editor verschiebbar: Innenwände, (E2c) Wohnungstrennwände und (22.11.) Kernwände des Treppenhauses */
// Nutzer 11.12.2026: offene Grenzen zwischen zwei Räumen (virtuell, „halboffene Wände“) werden wie Innenwände behandelt – verschiebbar,
// in Wandlinien; offene Kanten mit nur einem Raum (zum Schacht, zur Loggia) bleiben fest
export const isEditableWall = (w: FpModelWall): boolean => ((w.kind === 'innen' || w.kind === 'trenn' || w.kind === 'kern') && w.thickness > 0 || (w.kind === 'virtuell' && !!w.roomLeft && !!w.roomRight && w.roomLeft !== w.roomRight)) && !w.fixed;
/**
 * Wände dieser Arten folgen einer verschobenen Kette (ihr Ende wandert mit); andere halten fest. An einer Kernwand folgen auch die
 * Wohnungstrennwände, die von der Wohnungsseite an sie stoßen (sie strecken bzw. kürzen sich)
 */
const follows = (chainKind: string, w: FpModelWall): boolean => w.kind === 'innen' || w.kind === 'virtuell' || w.kind === chainKind || (chainKind === 'kern' && w.kind === 'trenn');
/** Wandarten, die an der Seite einer Wandlinie (wallChain `line`) anstoßen dürfen */
const sideOk = (chainKind: string, w: FpModelWall): boolean => w.kind === 'innen' || w.kind === 'virtuell' || (chainKind === 'kern' && w.kind === 'trenn');

/** Wand und Kette, wie sie verschoben würden; null, wenn die Wand nicht verschiebbar ist */
export interface WallChain {
  /** Bezugswand (gewählt) und ihre Achse; Normale n = links */
  ax: Ax;
  n: FpModelPt;
  /** Wände der Kette (alle gleichgerichtet, auf einer Geraden) */
  ids: string[];
  /** Ausdehnung der Kette längs der Bezugsachse (m ab a der Bezugswand) */
  t0: number;
  t1: number;
  /** angeschlossene Wände: welches Ende, ob es nur verlängert werden darf */
  attached: { id: string; end: 'a' | 'b'; extendOnly: boolean }[];
  /** angeschlossene gesperrte Wände (Kern-, Außenwände): folgen nicht, begrenzen den Versatz */
  locked: { id: string; end: 'a' | 'b' }[];
  /** ganze Wandlinie: die Kette reicht über Knoten mit seitlich anstoßenden Wänden hinaus (wallChain mit `line`) */
  line?: boolean;
}

/** Wohnung einer Innenwand (über die Raumverweise); null ohne Raum in einer Wohnung */
const unitOfWall = (part: FpModel, w: FpModelWall): string | null => {
  for (const id of [w.roomLeft, w.roomRight]) { const u = id ? part.rooms.find((r) => r.id === id)?.unitId : null; if (u) return u; }
  return null;
};

/**
 * Kette der Wand `wallId`. `line`: ganze Wandlinie – zusätzlich über Knoten, an denen von der Seite Innenwände anstoßen (die gerade
 * Trennlinie aus mehreren Stücken: Diele/Wohnküche, Abstell/Wohnküche …); weiter nur mit genau einer gleichgerichteten Fortsetzung
 * gleicher Art und Stärke, in derselben Wohnung, nicht über eine durchlaufende Wand hinweg und nie über Trenn-, Kern- oder Außenwände
 * an der Seite (Kernwandlinie: auch über seitlich anstoßende Trennwände). Die seitlichen Wände folgen dann als Anschlüsse (gestreckt
 * bzw. gekürzt).
 */
export function wallChain(part: FpModel, wallId: string, opts: { line?: boolean } = {}): WallChain | null {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w || !isEditableWall(w)) return null;
  // eingefroren: moveWall verändert die Wände, die Bezugsachse muss die alte Lage behalten
  const ax = axisOf({ ...w, a: [...w.a] as FpModelPt, b: [...w.b] as FpModelPt });
  if (!(ax.len > 0)) return null;
  const axes = new Map(part.walls.map((x) => [x.id, axisOf(x)]));
  const onLine = (p: FpModelPt): boolean => Math.abs(local(ax, p).o) <= LINE_M;
  const colinear = (o: Ax): boolean => parallel(ax, o) && onLine(o.w.a) && onLine(o.w.b);
  const endsAt = (p: FpModelPt): FpModelWall[] => part.walls.filter((x) => near(x.a, p) || near(x.b, p));

  // Kette über reine Teilungsknoten verlängern
  const ids = new Set([w.id]);
  const queue: FpModelPt[] = [w.a, w.b];
  // Wand, deren Körper den Knoten enthält (läuft durch ihn hindurch bzw. endet an ihm), außer den ausgenommenen
  const through = (p: FpModelPt, except: (id: string) => boolean): boolean => part.walls.some((x) => !except(x.id) && Math.abs(local(axes.get(x.id)!, p).o) <= axes.get(x.id)!.w.thickness / 2 + LINE_M && (() => { const l = local(axes.get(x.id)!, p); return l.t > -LINE_M && l.t < axes.get(x.id)!.len + LINE_M; })());
  const unit = opts.line && w.kind === 'innen' ? unitOfWall(part, w) : null;
  let line = false;
  while (queue.length) {
    const p = queue.pop()!;
    const others = endsAt(p).filter((x) => !ids.has(x.id));
    let next: FpModelWall | null = null;
    if (others.length === 1 && colinear(axes.get(others[0]!.id)!) && !through(p, (id) => ids.has(id) || id === others[0]!.id)) {
      const o = axes.get(others[0]!.id)!;
      // Wandlinie: Innenwand und offene Raumgrenze (virtuell) auf einer Geraden wandern zusammen (Küche/Wohnen halb offen)
      const soft = (k: string): boolean => k === 'innen' || k === 'virtuell';
      if (opts.line && o.w.kind !== w.kind && soft(o.w.kind) && soft(w.kind) && unitOfWall(part, o.w) === (unit ?? unitOfWall(part, w))) line = true;
      else if (o.w.kind !== w.kind || !(o.w.thickness > 0 || o.w.kind === 'virtuell')) return null;
      next = o.w;
    } else if (opts.line && others.length >= 2) {
      // Wandlinie: genau eine gleichgerichtete Fortsetzung, die übrigen Wände am Knoten stoßen von der Seite an (Innenwände bzw.
      // offene Raumgrenzen); keine Wand läuft durch den Knoten
      const col = others.filter((x) => colinear(axes.get(x.id)!));
      const side = others.filter((x) => !col.includes(x));
      const o = col[0];
      if (col.length === 1 && o && o.kind === w.kind && Math.abs(o.thickness - w.thickness) < 1e-3 && side.every((x) => sideOk(w.kind, x))
        && !through(p, (id) => ids.has(id) || others.some((x) => x.id === id))
        && (w.kind !== 'innen' || unitOfWall(part, o) === unit)) {
        next = o;
        line = true;
      }
    }
    if (!next) continue;
    ids.add(next.id);
    queue.push(near(next.a, p) ? next.b : next.a);
  }
  let t0 = Infinity, t1 = -Infinity;
  for (const id of ids) for (const p of [axes.get(id)!.w.a, axes.get(id)!.w.b]) { const t = local(ax, p).t; t0 = Math.min(t0, t); t1 = Math.max(t1, t); }

  // angeschlossene Wände: ein Ende auf der Kettenachse, innerhalb der Kette
  const attached: WallChain['attached'] = [];
  const locked: WallChain['locked'] = [];
  for (const o of axes.values()) {
    if (ids.has(o.w.id) || parallel(ax, o) || !(o.len > 0)) continue;
    for (const end of ['a', 'b'] as const) {
      const p = o.w[end];
      const l = local(ax, p);
      if (Math.abs(l.o) > LINE_M || l.t < t0 - LINE_M || l.t > t1 + LINE_M) continue;
      // stehen bleibende gleichgerichtete Wand am selben Knoten hält das Ende fest
      const held = part.walls.some((x) => !ids.has(x.id) && x.id !== o.w.id && (near(x.a, p) || near(x.b, p)) && colinear(axes.get(x.id)!));
      if (follows(w.kind, o.w)) attached.push({ id: o.w.id, end, extendOnly: held });
      else locked.push({ id: o.w.id, end });
    }
  }
  // Wände, die die Kette kreuzen (ein gehaltener Anschluss, über den die Kette schon gewandert ist): ihr kurzes Ende darf nur
  // wachsen – wandert die Kette darüber hinaus, folgt es, sonst entstünde eine Lücke zwischen den Räumen (Fuzz 18.11.)
  for (const o of axes.values()) {
    if (ids.has(o.w.id) || parallel(ax, o) || !(o.len > 0) || attached.some((a) => a.id === o.w.id) || locked.some((l) => l.id === o.w.id) || !follows(w.kind, o.w)) continue;
    const la = local(ax, o.w.a), lb = local(ax, o.w.b);
    if (!(la.o > LINE_M && lb.o < -LINE_M) && !(la.o < -LINE_M && lb.o > LINE_M)) continue;
    const tc = la.t + ((lb.t - la.t) * la.o) / (la.o - lb.o);
    if (tc < t0 - LINE_M || tc > t1 + LINE_M) continue;
    attached.push({ id: o.w.id, end: Math.abs(la.o) <= Math.abs(lb.o) ? 'a' : 'b', extendOnly: true });
  }
  return { ax, n: [-ax.ey, ax.ex], ids: [...ids], t0, t1, attached, locked, ...(line ? { line } : {}) };
}

/** zulässiger Versatz [min, max] längs n: lichte Weite zur nächsten gleichgerichteten Wand je Seite bleibt ≥ MIN_CLEAR_M */
/** Innenwand-Kette zwischen zwei Räumen derselben Wohnung, gesperrte Wand eine Wohnungstrennwand: das Kettenende darf deren Ecke
 * verlassen (neues Innenwandstück, planGraph/ops.ts) */
export function cornerExtends(part: FpModel, chain: WallChain, locked: FpModelWall): boolean {
  const w = chain.ax.w;
  if ((w.kind !== 'innen' && w.kind !== 'trenn') || !w.roomLeft || !w.roomRight) return false;
  const rl = part.rooms.find((r) => r.id === w.roomLeft), rr = part.rooms.find((r) => r.id === w.roomRight);
  // Ecke des Kerns (Nutzer 13.12.2026: „Nicht alle Wände im EG lassen sich verschieben“): eine Innen- bzw. Trennwand zwischen zwei
  // Räumen darf über die Kernecke hinaus wandern – ein neues Stück ihrer Art führt von der Ecke bis zum neuen Ende (planGraph/ops.ts);
  // nur in Plänen aus dem Modell (EG/UG), im Regelgeschoss bleibt die Kette an der Kernecke stehen
  if (locked.kind === 'kern') return !!part.wallsFromModel && !!rl?.unitId && !!rr?.unitId;
  if (w.kind !== 'innen' || locked.kind !== 'trenn') return false;
  return !!rl?.unitId && rl.unitId === rr?.unitId;
}

export function wallMoveRange(part: FpModel, chain: WallChain, opts: { ignore?: ReadonlySet<string> } = {}): [number, number] {
  const th = part.walls.find((x) => x.id === chain.ax.w.id)!.thickness;
  let lo = -Infinity, hi = Infinity;
  for (const x of part.walls) {
    if (chain.ids.includes(x.id) || !(x.thickness > 0) || x.kind === 'virtuell') continue;
    const o = axisOf(x);
    if (!parallel(chain.ax, o)) continue;
    const la = local(chain.ax, x.a), lb = local(chain.ax, x.b);
    const ov = Math.min(chain.t1, Math.max(la.t, lb.t)) - Math.max(chain.t0, Math.min(la.t, lb.t));
    if (ov <= 0.05) continue;
    const off = (la.o + lb.o) / 2;
    const gap = Math.abs(off) - x.thickness / 2 - th / 2 - MIN_CLEAR_M;
    if (off > 0) hi = Math.min(hi, gap);
    else lo = Math.max(lo, -gap);
  }
  // nicht gleichgerichtete Wände (schiefe Ecken, Trapezräume) und Wandenden im Raum vor der Kette: ihr nächster Punkt innerhalb der
  // Kettenausdehnung begrenzt ebenso (Fuzz 18.11.: an schiefen Ecken fand sich keine parallele Wand, der Bereich war unbegrenzt
  // und die Wand ließ sich durch den Raum hindurch verschieben)
  const joined = new Set([...chain.attached.map((a) => a.id), ...chain.locked.map((l) => l.id)]);
  for (const x of part.walls) {
    if (chain.ids.includes(x.id) || joined.has(x.id)) continue;
    const o = axisOf(x);
    if (!(o.len > 0) || parallel(chain.ax, o)) continue;
    const la = local(chain.ax, x.a), lb = local(chain.ax, x.b);
    const s0 = chain.t0 + LINE_M, s1 = chain.t1 - LINE_M;
    if (Math.max(la.t, lb.t) < s0 || Math.min(la.t, lb.t) > s1 || Math.abs(lb.t - la.t) < 1e-9 && (la.t < s0 || la.t > s1)) continue;
    // Strecke auf die Kettenausdehnung beschneiden
    const at = (t: number): number => la.o + ((lb.o - la.o) * (t - la.t)) / (lb.t - la.t || 1);
    const os = [la, lb].filter((l) => l.t >= s0 && l.t <= s1).map((l) => l.o);
    for (const t of [s0, s1]) if ((la.t - t) * (lb.t - t) < 0) os.push(at(t));
    if (!os.length) continue;
    // kreuzt sie die Achse innerhalb der Kette, ist es ein Anschluss (oder ein ungültiges Modell): nicht begrenzen
    if (Math.min(...os) < 0 && Math.max(...os) > 0) continue;
    const near0 = Math.min(...os.map(Math.abs));
    if (near0 <= th / 2 + LINE_M) continue;
    const gap = near0 - x.thickness / 2 - th / 2 - MIN_CLEAR_M;
    if (os[0]! > 0) hi = Math.min(hi, gap);
    else lo = Math.max(lo, -gap);
  }
  // angeschlossene Wände, die gekürzt würden, dürfen nicht unter die Mindestlänge fallen (sonst überspränge die Wand ihr Ende)
  for (const a of chain.attached) {
    if (a.extendOnly || opts.ignore?.has(a.id)) continue;
    const x = part.walls.find((y) => y.id === a.id)!;
    const other = local(chain.ax, x[a.end === 'a' ? 'b' : 'a']).o;
    if (other > 0) hi = Math.min(hi, other - MIN_CLEAR_M);
    else lo = Math.max(lo, other + MIN_CLEAR_M);
  }
  // ganze Wandlinie: schräge Anschlüsse im Inneren der Linie gleiten beim Verschieben längs der Linie (ihr Ende wandert auf die neue
  // Achse); sie dürfen dabei nicht über ein Ende der Linie hinaus (sonst stünde der T-Stoß neben der Wand – Fuzz 19.11.). Nur für
  // Wandlinien: der Bereich gespeicherter Ketten bleibt unverändert (Server-Nachrechnung alter Bearbeitungen)
  if (chain.line) {
    for (const a of chain.attached) {
      const x = part.walls.find((y) => y.id === a.id)!;
      const p = x[a.end], far = x[a.end === 'a' ? 'b' : 'a'];
      const tp = local(chain.ax, p).t;
      if (tp <= chain.t0 + LINE_M || tp >= chain.t1 - LINE_M) continue;
      const len = Math.hypot(p[0] - far[0], p[1] - far[1]);
      if (!(len > 0)) continue;
      const d: FpModelPt = [(p[0] - far[0]) / len, (p[1] - far[1]) / len];
      const k = d[0] * chain.n[0] + d[1] * chain.n[1], g = d[0] * chain.ax.ex + d[1] * chain.ax.ey;
      if (Math.abs(k) < 1e-6 || Math.abs(g) < 1e-3) continue;
      // Δt = δ · g / k muss in [t0 − tp + m, t1 − tp − m] bleiben
      const m = x.thickness / 2 + th / 2;
      const r = g / k;
      const e0 = (chain.t0 - tp + m) / r, e1 = (chain.t1 - tp - m) / r;
      lo = Math.max(lo, Math.min(e0, e1));
      hi = Math.min(hi, Math.max(e0, e1));
    }
  }
  // gesperrte Wand am Kettenende: das Ende muss auf ihr (bzw. ihrer gleichgerichteten Fortsetzung am Knoten) bleiben
  for (const lk of chain.locked) {
    const x = part.walls.find((y) => y.id === lk.id)!;
    const lax = axisOf(x);
    const node = x[lk.end];
    const tn = local(lax, node).t;
    let s0 = Infinity, s1 = -Infinity;
    for (const y of part.walls) {
      const yax = axisOf(y);
      if (!(yax.len > 0) || !parallel(lax, yax)) continue;
      const la = local(lax, y.a), lb = local(lax, y.b);
      if (Math.abs(la.o) > LINE_M || Math.abs(lb.o) > LINE_M) continue;
      const y0 = Math.min(la.t, lb.t), y1 = Math.max(la.t, lb.t);
      if (tn < y0 - LINE_M || tn > y1 + LINE_M) continue;
      s0 = Math.min(s0, y0); s1 = Math.max(s1, y1);
    }
    const k = chain.n[0] * lax.ex + chain.n[1] * lax.ey;
    if (!Number.isFinite(s0) || Math.abs(k) < 0.5) { lo = Math.max(lo, 0); hi = Math.min(hi, 0); continue; }
    // Ecke einer Wohnungstrennwand (die Trennwandlinie endet am Knoten): eine Innenwand zwischen zwei Räumen derselben Wohnung darf
    // über das Ende hinaus in ihren Raum wandern – der Wandgraph legt dann ein neues Stück Innenwand von der Ecke bis zum neuen Ende an
    // (planGraph/ops.ts moveChain), statt die Trennwand in die Wohnung zu verlängern (Nutzermeldung 22.11.)
    const open = cornerExtends(part, chain, x);
    const a = open && Math.abs(tn - s0) <= LINE_M ? (k > 0 ? -Infinity : Infinity) : (s0 + th / 2 - tn) / k;
    const b = open && Math.abs(tn - s1) <= LINE_M ? (k > 0 ? Infinity : -Infinity) : (s1 - th / 2 - tn) / k;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  }
  // Kernwand: nie in Treppenlauf, Podest, Aufzug oder Schacht (Sperrflächen aus der Variante, parseFpModel). Die Fläche begrenzt auf
  // ihrer Seite wie eine Wand, nur ohne Mindestlichte: die Wandfläche darf bis an sie heran. Flächen, die schon in der Wand liegen
  // (Podest bis zur Achse gezeichnet), sperren die Seite ganz.
  if (chain.ax.w.kind === 'kern') {
    const s0 = chain.t0 + LINE_M, s1 = chain.t1 - LINE_M;
    for (const poly of part.keepOut ?? []) {
      const os: number[] = [];
      for (let i = 0; i < poly.length; i++) {
        const la = local(chain.ax, poly[i]!), lb = local(chain.ax, poly[(i + 1) % poly.length]!);
        if (la.t >= s0 && la.t <= s1) os.push(la.o);
        for (const t of [s0, s1]) if ((la.t - t) * (lb.t - t) < 0) os.push(la.o + ((lb.o - la.o) * (t - la.t)) / (lb.t - la.t));
      }
      if (!os.length) continue;
      const mn = Math.min(...os), mx = Math.max(...os);
      // die Fläche liegt auf beiden Seiten der Wand (ungültig bzw. über die Wand hinweg gezeichnet): nicht begrenzen
      if (mn < -th / 2 - LINE_M && mx > th / 2 + LINE_M) continue;
      if (mn + mx > 0) hi = Math.min(hi, mn - th / 2);
      else lo = Math.max(lo, mx + th / 2);
    }
  }
  // Wohnungs- und Treppenhaustüren auf Wänden am Kettenende: wandert die Kette auf die Tür zu, rückt sie auf ihrer Wand weiter
  // (planAdjust.ts), aber nur bis zur nächsten anstoßenden Wand bzw. Öffnung dahinter. Weiter darf die Kette nicht (sonst führte der
  // Zugang in einen anderen Raum; planAdjust lehnt das ab). Innentüren dürfen ausweichen bzw. den Raum wechseln und begrenzen nicht.
  for (const d of part.doors) {
    if (d.kind !== 'wohnungseingang' && d.kind !== 'treppenhaus') continue;
    const host = part.walls.find((y) => y.id === d.wallId);
    if (!host || chain.ids.includes(host.id)) continue;
    const hax = axisOf(host);
    if (!(hax.len > 0)) continue;
    // Versatz der Kette je Meter längs der Türwand: Δs = δ / g
    const g = chain.n[0] * hax.ex + chain.n[1] * hax.ey;
    if (Math.abs(g) < 0.2) continue;
    // ein Kettenende auf der Türwand (T-Stoß)
    let sc: number | null = null;
    for (const t of [chain.t0, chain.t1]) {
      const l = local(hax, [chain.ax.w.a[0] + chain.ax.ex * t, chain.ax.w.a[1] + chain.ax.ey * t]);
      if (Math.abs(l.o) <= host.thickness / 2 + 0.03 && l.t >= -0.05 && l.t <= hax.len + 0.05) sc = l.t;
    }
    if (sc === null) continue;
    const face = th / 2 / Math.abs(g);
    // Seite der Tür: die ihres Raums (die Tür kann über dem Kettenende stehen – auf die anstoßende Wand geschoben, clampDoorT kennt
    // keine anstoßenden Wände; dann läge ihre Mitte schon jenseits der Kette, Fuzz 20.11.), sonst die ihrer Mitte
    const side = doorSide(part, chain, d);
    // Kernkette: die Türwand ist eine angrenzende Wand, die sich mitstreckt (Podest zur Wohnung an der Ecke des Treppenhauses) – die
    // Kette nähert sich der Tür nur, wenn sie auf sie zuwandert; die Seite des Raums sagt dort nichts (er liegt jenseits des Kettenendes)
    const stretched = chain.ax.w.kind === 'kern' && chain.attached.some((a) => a.id === host.id);
    const dir = side !== 0 && !stretched ? side * Math.sign(g) : d.t > sc ? 1 : -1;
    // Hindernisse hinter der Tür (von der Kette aus): anstoßende Wände (außer der Kette), andere Öffnungen, Wandende mit Pfeiler
    let stop = dir > 0 ? hax.len - ACCESS_PIER_M : ACCESS_PIER_M;
    for (const o of part.walls) {
      if (o.id === host.id || chain.ids.includes(o.id) || !(o.thickness > 0) || o.kind === 'virtuell' || o.kind === 'schacht') continue;
      const oa = axisOf(o);
      const sin = Math.abs(hax.ex * oa.ey - hax.ey * oa.ex);
      if (!(oa.len > 0) || sin < 0.2) continue;
      for (const p of [o.a, o.b]) {
        const l = local(hax, p);
        if (Math.abs(l.o) > host.thickness / 2 + 0.03 || l.t < -0.05 || l.t > hax.len + 0.05) continue;
        const h = o.thickness / 2 / sin;
        if (dir > 0 && l.t > d.t) stop = Math.min(stop, l.t - h);
        if (dir < 0 && l.t < d.t) stop = Math.max(stop, l.t + h);
      }
    }
    for (const o of [...part.doors, ...part.windows, ...(part.openings ?? [])]) {
      if (o.wallId !== host.id || o.id === d.id) continue;
      if (dir > 0 && o.t > d.t) stop = Math.min(stop, o.t - o.width / 2 - ACCESS_PIER_M);
      if (dir < 0 && o.t < d.t) stop = Math.max(stop, o.t + o.width / 2 + ACCESS_PIER_M);
    }
    // weitester Stand des Kettenendes: Fläche + Pfeiler + Türbreite vor dem Hindernis (1 mm Spiel für das Millimeterraster der Tür)
    // (mindestens bis vor die Tür, falls die Ausgangslage schon zu eng ist: dann bleibt die Tür, wo sie ist)
    const slide = dir > 0 ? stop - d.width - ACCESS_PIER_M - face - 0.002 - sc : sc - (stop + d.width + ACCESS_PIER_M + face + 0.002);
    const before = dir > 0 ? d.t - d.width / 2 - ACCESS_PIER_M - face - sc : sc - (d.t + d.width / 2 + ACCESS_PIER_M + face);
    const lim = Math.max(0, slide, before) * Math.abs(g);
    if (dir * g > 0) hi = Math.min(hi, lim);
    else lo = Math.max(lo, -lim);
  }
  return [Math.min(0, lo), Math.max(0, hi)];
}

/**
 * Auf welcher Seite der Kette liegt der Raum, in den die Zugangstür führt (+1: Seite der Normalen n, −1: Gegenseite, 0: unbekannt)?
 * Erst über die Räume an den Wänden der Kette, sonst über den Schildpunkt des Raums.
 */
function doorSide(part: FpModel, chain: WallChain, d: FpModelDoor): number {
  const rooms = new Set(d.rooms.filter((r): r is string => !!r && part.rooms.some((x) => x.id === r && x.unitId)));
  if (!rooms.size) return 0;
  for (const id of chain.ids) {
    const w = part.walls.find((x) => x.id === id);
    if (!w) continue;
    const ax = axisOf(w);
    const same = ax.ex * chain.ax.ex + ax.ey * chain.ax.ey > 0 ? 1 : -1;
    const l = w.roomLeft && rooms.has(w.roomLeft), r = w.roomRight && rooms.has(w.roomRight);
    if (l && !r) return same;
    if (r && !l) return -same;
  }
  for (const r of part.rooms) {
    if (!rooms.has(r.id)) continue;
    const o = local(chain.ax, r.at).o;
    if (Math.abs(o) > 1e-6) return Math.sign(o);
  }
  return 0;
}

/** Pfeiler neben Zugangstüren, den eine verschobene Wand freilässt (wie MIN_PIER_M in planEdit.ts) */
const ACCESS_PIER_M = 0.115;

/** Versatz fangen: Flucht mit einer Fläche oder Achse einer anderen gleichgerichteten Wand, sonst Ausbauraster; dann begrenzen */
export function snapWallDelta(part: FpModel, chain: WallChain, raw: number): number {
  const [lo, hi] = wallMoveRange(part, chain);
  const th = part.walls.find((x) => x.id === chain.ax.w.id)!.thickness;
  let best: number | null = null;
  for (const x of part.walls) {
    if (chain.ids.includes(x.id) || x.kind === 'virtuell') continue;
    const o = axisOf(x);
    if (!parallel(chain.ax, o)) continue;
    const off = (local(chain.ax, x.a).o + local(chain.ax, x.b).o) / 2;
    for (const line of [off, off - x.thickness / 2, off + x.thickness / 2]) {
      for (const d of [line, line - th / 2, line + th / 2]) {
        if (Math.abs(d - raw) <= WALL_FLUCHT_M && (best === null || Math.abs(d - raw) < Math.abs(best - raw))) best = d;
      }
    }
  }
  const d = best ?? Math.round(raw / WALL_GRID_M) * WALL_GRID_M;
  return r4(Math.max(lo, Math.min(hi, d)));
}

/** Schnitt der Geraden p + s·u mit q + r·v */
function intersect(p: FpModelPt, u: FpModelPt, q: FpModelPt, v: FpModelPt): FpModelPt | null {
  const det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-9) return null;
  const s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / det;
  return [p[0] + u[0] * s, p[1] + u[1] * s];
}

export const toRing = (poly: readonly PtM[]): Ring => poly.map((p) => [p.x, p.y] as [number, number]);
/** Vereinigung paarweise nacheinander (wie differenceAll: mehrere Geometrien auf einmal gehen in polygon-clipping 0.15 mitunter verloren) */
export function unionAll(geoms: readonly (Polygon | MultiPolygon)[]): MultiPolygon {
  let cur: MultiPolygon = [];
  for (const g of geoms) cur = cur.length ? polygonClipping.union(cur, g) : polygonClipping.union(g);
  return cur;
}
/**
 * Differenz mit mehreren Abzügen nacheinander: polygon-clipping 0.15 liefert mit mehreren Abzügen auf einmal mitunter ein leeres
 * Ergebnis, obwohl jeder einzelne Abzug etwas übrig lässt (Fuzz 18.11.: der überstrichene Streifen verschwand ganz)
 */
export function differenceAll(subject: MultiPolygon, clips: readonly Polygon[]): MultiPolygon {
  let cur = subject;
  for (const c of clips) {
    if (!cur.length) break;
    cur = polygonClipping.difference(cur, c);
  }
  return cur;
}
/**
 * Polygonverknüpfung mit Rückfall: polygon-clipping scheitert gelegentlich an fast gleichen Punkten („Unable to complete output
 * ring“, Fuzz 18.11.: Löschen einer Wand nach dem Verschieben der Nachbarwand) – dann noch einmal auf dem Millimeterraster.
 */
export function robustClip<T>(run: (ring: (poly: readonly PtM[]) => Ring) => T): T {
  try {
    return run(toRing);
  } catch {
    return run((poly) => poly.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000] as [number, number]));
  }
}
/** Ring aus polygon-clipping → Polygon ohne Schlusspunkt, ohne doppelte und gerade durchlaufende Ecken */
export function fromRing(ring: Ring): PtM[] {
  // erst auf Millimeter runden, dann bereinigen – sonst entstehen beim Runden Spitzen (hin und zurück um 1 mm, Fuzz 18.11.)
  const rounded = cleanRing(ring, 1000, 0.0015, 0.005);
  if (!selfCrossing(rounded)) return rounded;
  // das Zusammenfassen ließ Kanten sich kreuzen (enge Kerben): nur doppelte und exakt gerade Ecken entfernen
  const gentle = cleanRing(ring, 1000, 1e-9, 0);
  return selfCrossing(gentle) ? cleanRing(ring, 1e9, 1e-9, 0) : gentle;
}
function cleanRing(ring: Ring, grid: number, merge: number, rel: number): PtM[] {
  const pts = ring.map(([x, y]) => ({ x: Math.round(x * grid) / grid, y: Math.round(y * grid) / grid }));
  if (pts.length > 1 && Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) < 1e-9) pts.pop();
  const out: PtM[] = [];
  // Ecken näher als `merge` zusammenfassen (nach dem Runden liegen Rechenreste der Vereinigung oft genau 1 mm daneben)
  for (const p of pts) if (!out.length || Math.hypot(out[out.length - 1]!.x - p.x, out[out.length - 1]!.y - p.y) > merge) out.push(p);
  while (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.y - out[out.length - 1]!.y) <= merge) out.pop();
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]!, p = out[i]!, b = out[(i + 1) % out.length]!;
      const cross = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x);
      // gerade durchlaufend oder Spitze (hin und zurück auf einer Linie)
      if (Math.abs(cross) < (rel ? 2e-6 : 1e-12) || Math.abs(cross) <= rel * Math.hypot(p.x - a.x, p.y - a.y) * Math.hypot(b.x - p.x, b.y - p.y)) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out;
}

export function polyArea(p: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i]!, r = p[(i + 1) % p.length]!; a += q.x * r.y - r.x * q.y; }
  return Math.abs(a) / 2;
}
export function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Punkt im Inneren eines Polygons (Schwerpunkt, sonst Mitte der breitesten waagrechten Sehne durch den Schwerpunkt) */
export function innerPoint(ring: readonly PtM[]): PtM {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; const f = p.x * q.y - q.x * p.y; a += f; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f; }
  const c = a ? { x: cx / (3 * a), y: cy / (3 * a) } : ring[0]!;
  if (inRing(c, ring)) return c;
  const xs: number[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    if ((p.y > c.y) !== (q.y > c.y)) xs.push(p.x + ((c.y - p.y) * (q.x - p.x)) / (q.y - p.y));
  }
  xs.sort((x, y) => x - y);
  let bx = c.x, bw = -1;
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1]! - xs[i]! > bw) { bw = xs[i + 1]! - xs[i]!; bx = (xs[i]! + xs[i + 1]!) / 2; }
  return { x: bx, y: c.y };
}
/** gebäudelokal → Modellrahmen */
export function toLocal(frame: FpModel['frame'], p: PtM): FpModelPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}

/**
 * Ecken eines Raumpolygons auf der Wandfläche (Abstand `face` von der Kettenachse) innerhalb [t0, t1] um `delta` längs n
 * verschieben; an Kanten, die über das Kettenende hinauslaufen, einen Versatz einfügen. Polygon und Ergebnis gebäudelokal.
 */
export function shiftFace(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number, delta: number): PtM[] {
  const L = poly.map((p) => toLocal(frame, p));
  const on = L.map((p) => Math.abs(local(chain.ax, p).o - face) <= LINE_M);
  const tt = L.map((p) => local(chain.ax, p).t);
  const inside = (t: number): boolean => t >= chain.t0 - LINE_M && t <= chain.t1 + LINE_M;
  const mv = L.map((_, i) => on[i]! && inside(tt[i]!));
  const out: { p: FpModelPt; m: boolean; i?: number }[] = [];
  const at = (t: number): FpModelPt => {
    const o = fpLine(chain, t, face);
    return o;
  };
  for (let i = 0; i < L.length; i++) {
    const j = (i + 1) % L.length;
    out.push({ p: L[i]!, m: mv[i]!, i });
    // Kante auf der Fläche, die die Grenze der Kette kreuzt bzw. an ihr beginnt: Versatz einfügen
    // Kante auf der Fläche, die über beide Enden der Kette hinausläuft (Raum auf der anderen Seite länger als die Kette): zwei Versätze
    if (on[i] && on[j] && !mv[i] && !mv[j] && Math.min(tt[i]!, tt[j]!) < chain.t0 - LINE_M && Math.max(tt[i]!, tt[j]!) > chain.t1 + LINE_M) {
      const [t1st, t2nd] = tt[i]! < tt[j]! ? [chain.t0, chain.t1] : [chain.t1, chain.t0];
      out.push({ p: at(t1st), m: false }, { p: at(t1st), m: true }, { p: at(t2nd), m: true }, { p: at(t2nd), m: false });
    }
    if (on[i] && on[j] && mv[i] !== mv[j]) {
      const tin = mv[i] ? tt[i]! : tt[j]!, tout = mv[i] ? tt[j]! : tt[i]!;
      const tb = tout < tin ? chain.t0 : chain.t1;
      const pb = at(tb);
      if (mv[i]) out.push({ p: pb, m: true }, { p: pb, m: false });
      else out.push({ p: pb, m: false }, { p: pb, m: true });
    }
  }
  // Ecken gleiten auf ihrer anderen Kante (dem Anschluss) bis zur neuen Fläche – senkrecht zur Kette nur, wenn diese Kante senkrecht
  // steht; an schiefen Anschlüssen verließe die Ecke sonst die Wandfläche des Anschlusses (Fuzz 18.11., Stufe 2/4)
  const slide = (i: number): FpModelPt => {
    const p = L[i]!;
    const nb = [L[(i - 1 + L.length) % L.length]!, L[(i + 1) % L.length]!].filter((q) => Math.abs(local(chain.ax, q).o - face) > LINE_M);
    if (nb.length === 1) {
      const dx = nb[0]![0] - p[0], dy = nb[0]![1] - p[1], l = Math.hypot(dx, dy);
      const k = l > 0 ? (dx * chain.n[0] + dy * chain.n[1]) / l : 0;
      if (Math.abs(k) >= 0.3) return [p[0] + (dx / l) * (delta / k), p[1] + (dy / l) * (delta / k)];
    }
    return [p[0] + chain.n[0] * delta, p[1] + chain.n[1] * delta];
  };
  // Ecken, die im überstrichenen Streifen liegen (Reste alter Anschlussknoten knapp neben der Fläche), landen auf der neuen Fläche –
  // sonst bleibt eine Falte zwischen alter und neuer Lage (Fuzz 18.11., Stufe 2)
  const lo = Math.min(face, face + delta), hi = Math.max(face, face + delta);
  const swept = (q: FpModelPt): FpModelPt | null => {
    const l = local(chain.ax, q);
    // nicht an den Kettenenden: dort liegen Ecken anderer, stehen bleibender Wände (Endkappen, versetzte Fortsetzungen)
    if (l.t <= chain.t0 + END_M || l.t >= chain.t1 - END_M || l.o <= lo + LINE_M || l.o >= hi - LINE_M) return null;
    const k = face + delta - l.o;
    return [q[0] + chain.n[0] * k, q[1] + chain.n[1] * k];
  };
  const moved = out.map(({ p, m, i }) => (!m ? swept(p) ?? p : i !== undefined ? slide(i) : [p[0] + chain.n[0] * delta, p[1] + chain.n[1] * delta] as FpModelPt));
  // doppelte und gerade durchlaufende Ecken entfernen
  const clean: FpModelPt[] = [];
  for (const p of moved) if (!clean.length || !near(clean[clean.length - 1]!, p, 0.0005)) clean.push(p);
  while (clean.length > 1 && near(clean[0]!, clean[clean.length - 1]!, 0.0005)) clean.pop();
  // gerade durchlaufende Ecken und Spitzen (die Ecke glitt über ihre Nachbarecke hinaus: hin und zurück auf einer Linie) entfernen
  const simple = [...clean];
  for (let changed = true; changed && simple.length > 3;) {
    changed = false;
    for (let i = 0; i < simple.length && simple.length > 3; i++) {
      const p = simple[i]!, a = simple[(i - 1 + simple.length) % simple.length]!, b = simple[(i + 1) % simple.length]!;
      const la = Math.hypot(p[0] - a[0], p[1] - a[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
      if (Math.abs(cross) <= 1e-7 || Math.abs(cross) <= 0.005 * la * lb) { simple.splice(i, 1); changed = true; }
    }
  }
  // auf Millimeter wie die Polygone des Generators (Gleitkommareste lassen spätere Polygonverknüpfungen scheitern)
  return simple.map((p) => { const q = fpModelToBuilding(frame, p); return { x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }; });
}
const fpLine = (chain: WallChain, t: number, off: number): FpModelPt => [
  chain.ax.w.a[0] + chain.ax.ex * t + chain.n[0] * off,
  chain.ax.w.a[1] + chain.ax.ey * t + chain.n[1] * off
];

/** Raum der Variante, in dem der Modellpunkt liegt */
export function dtoRoomAt(units: readonly FpUnit[], frame: FpModel['frame'], at: FpModelPt): { ui: number; ri: number } | null {
  const p = fpModelToBuilding(frame, at);
  for (let ui = 0; ui < units.length; ui++) {
    const rooms = units[ui]!.rooms;
    for (let ri = 0; ri < rooms.length; ri++) if (rooms[ri]!.polygon.length >= 3 && inRing(p, rooms[ri]!.polygon)) return { ui, ri };
  }
  return null;
}

/**
 * Kette um `delta` (m, längs der linken Normalen der Bezugswand) verschieben. `part` wird verändert (Kopie übergeben!);
 * zurück kommen die neuen Wohnungen (Raumpolygone, Flächen) und die geänderten Wände – oder null, wenn nicht verschiebbar.
 */
export function moveWall(part: FpModel, units: FpUnit[], wallId: string, delta: number, line = false): { units: FpUnit[]; touched: string[] } | null {
  const chain = wallChain(part, wallId, { line });
  if (!chain || !Number.isFinite(delta)) return null;
  if (Math.abs(delta) < 1e-6) return { units, touched: [] };
  // außerhalb des zulässigen Bereichs (Mindestlichte) nicht anwenden – gilt auch für fremde bzw. übertragene Operationen
  // (Review 17.11.: die Grenze galt nur beim Ziehen, eine Operation mit großem Versatz verschob Wände durch Räume)
  const [lo, hi] = wallMoveRange(part, chain);
  if (delta < lo - 1e-3 || delta > hi + 1e-3) return null;
  const dx = chain.n[0] * delta, dy = chain.n[1] * delta;
  const touched = new Set<string>(chain.ids);
  const byId = new Map(part.walls.map((w) => [w.id, w]));

  // Lage der angeschlossenen Wände vorher (ein Raum um ein frei stehendes Wandstück bekommt ihre alten Bänder zurück)
  const before: OldWall[] = chain.attached.map((a) => byId.get(a.id)!).map((w) => ({ a: [...w.a] as FpModelPt, b: [...w.b] as FpModelPt, thickness: w.thickness }));
  // angeschlossene Wände: Ende auf die neue Achse; Lagen auf der Wand nachführen, wenn sich a bewegt
  const shiftT = new Map<string, number>();
  for (const a of chain.attached) {
    const w = byId.get(a.id)!;
    const o = axisOf(w);
    const p = intersect(w.a, [o.ex, o.ey], [chain.ax.w.a[0] + dx, chain.ax.w.a[1] + dy], [chain.ax.ex, chain.ax.ey]);
    if (!p) continue;
    const old = w[a.end];
    const far = w[a.end === 'a' ? 'b' : 'a'];
    if (a.extendOnly && Math.hypot(p[0] - far[0], p[1] - far[1]) < Math.hypot(old[0] - far[0], old[1] - far[1])) continue;
    if (a.end === 'a') shiftT.set(w.id, (p[0] - old[0]) * o.ex + (p[1] - old[1]) * o.ey);
    w[a.end] = [r4(p[0]), r4(p[1])];
    touched.add(w.id);
  }
  for (const id of chain.ids) {
    const w = byId.get(id)!;
    // Möbel an der Wandfläche wandern mit der Wand; frei im Raum stehende (nur auf die Wand bezogene) bleiben stehen
    const sameDir = Math.sign(chain.n[0] * -axisOf(w).ey + chain.n[1] * axisOf(w).ex) || 1;
    for (const f of part.furniture) {
      if (f.refWallId === id && Math.abs(f.offset) - w.thickness / 2 > FACE_M) f.offset = r4(f.offset - sameDir * delta);
    }
    w.a = [r4(w.a[0] + dx), r4(w.a[1] + dy)];
    w.b = [r4(w.b[0] + dx), r4(w.b[1] + dy)];
  }
  for (const [id, k] of shiftT) {
    for (const d of part.doors) if (d.wallId === id) d.t = r4(d.t - k);
    for (const f of part.windows) if (f.wallId === id) f.t = r4(f.t - k);
    for (const o of part.openings ?? []) if (o.wallId === id) o.t = r4(o.t - k);
    for (const f of part.furniture) if (f.refWallId === id) f.t = r4(f.t - k);
  }

  // Raumpolygone und Flächen: die Räume an den Wandflächen geometrisch (nicht über roomLeft/roomRight: eine eingefügte Wand teilt
  // die Seite einer bestehenden Wand, deren Raumverweis nur einen der beiden Räume nennt – Fuzz 18.11.: der neue Raum blieb stehen)
  return { units: shiftUnits(part, units, chain, delta, chain.ax.w.kind === 'trenn' || chain.ax.w.kind === 'kern', before), touched: [...touched] };
}

/** Prüfer: reicht ein Polygon (Begrenzungsrechteck) in den überstrichenen Streifen samt Anschlusswänden? */
function stripTouches(part: FpModel, chain: WallChain, delta: number): (poly: readonly PtM[]) => boolean {
  const th = chain.ax.w.thickness;
  const o0 = Math.min(0, delta) - th / 2 - 0.05, o1 = Math.max(0, delta) + th / 2 + 0.05;
  return (poly) => {
    let lo = Infinity, hi = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const q of poly) { const l = local(chain.ax, toLocal(part.frame, q)); lo = Math.min(lo, l.o); hi = Math.max(hi, l.o); t0 = Math.min(t0, l.t); t1 = Math.max(t1, l.t); }
    return hi > o0 && lo < o1 && t1 > chain.t0 - 1 && t0 < chain.t1 + 1;
  };
}
/** Raum an einer Fläche: überstrichenen Streifen dazunehmen (Kette wandert weg) bzw. abschneiden (Kette wandert hinein); null, wenn das kein einfaches Polygon ergibt */
function clipFace(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number, delta: number, others: readonly (readonly PtM[])[]): PtM[] | null {
  const rect = [fpLine(chain, chain.t0, face), fpLine(chain, chain.t1, face), fpLine(chain, chain.t1, face + delta), fpLine(chain, chain.t0, face + delta)].map((q) => fpModelToBuilding(frame, q));
  try {
    const grow = delta * Math.sign(face) < 0;
    // wachsend: nur, was keinem anderen (schon verschobenen) Raum gehört – am freien Kettenende reicht der Streifen sonst in den Nachbarraum
    const rest = others.filter((o) => o.length >= 3).map((o) => [toRing(o)]);
    const r = grow ? differenceAll(polygonClipping.union([toRing(poly)], [toRing(rect)]), rest) : polygonClipping.difference([toRing(poly)], [toRing(rect)]);
    const d = r.filter((pg) => ringArea(pg[0]!) >= SLIVER_M2).map((pg) => [pg[0]!, ...pg.slice(1).filter((hole) => ringArea(hole) >= SLIVER_M2)]);
    if (d.length !== 1 || d[0]!.length !== 1) return null;
    const out = fromRing(d[0]![0]!);
    return out.length >= 3 ? out : null;
  } catch {
    return null;
  }
}
/** zwei Kanten des Polygons schneiden sich echt */
export function selfCrossing(poly: readonly PtM[]): boolean {
  const n = poly.length;
  const o = (p: PtM, q: PtM, r: PtM) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const e = 1e-9;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = poly[i]!, b = poly[(i + 1) % n]!, c = poly[j]!, d = poly[(j + 1) % n]!;
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    if (((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e))) return true;
  }
  return false;
}
interface OldWall { a: FpModelPt; b: FpModelPt; thickness: number }
/** Band einer Wand (gebäudelokal), an den Enden um `ext` verlängert und quer um `e` verbreitert */
function wallBand(frame: FpModel['frame'], w: OldWall, ext: number, e: number): PtM[] {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy) || 1, ex = dx / l, ey = dy / l, h = w.thickness / 2 + e;
  return ([[-ext, -h], [l + ext, -h], [l + ext, h], [-ext, h]] as const).map(([t, o]) => fpModelToBuilding(frame, [w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o]));
}
/**
 * Raum auf beiden Seiten der Kette (Wandstück frei im Raum): Polygon ∪ alte Bänder (Kette und Anschlusswände) − neue Bänder; null,
 * wenn das kein einfaches Polygon ergibt
 */
function swapBand(part: FpModel, poly: readonly PtM[], chain: WallChain, delta: number, before: readonly OldWall[]): PtM[] | null {
  const h = chain.ax.w.thickness / 2;
  // 2 mm über die Enden hinaus: endet die Wand an einer Raumkante, bliebe sonst eine Haarfuge (bzw. ein Loch statt einer Kerbe)
  const band = (o: number, e: number): PtM[] => [fpLine(chain, chain.t0 - 0.002, o - h - e), fpLine(chain, chain.t1 + 0.002, o - h - e), fpLine(chain, chain.t1 + 0.002, o + h + e), fpLine(chain, chain.t0 - 0.002, o + h + e)].map((q) => fpModelToBuilding(part.frame, q));
  const now = chain.attached.map((a) => part.walls.find((w) => w.id === a.id)).filter((w): w is FpModelWall => !!w && w.thickness > 0);
  try {
    const u = unionAll([[toRing(poly)], [toRing(band(0, 0.002))], ...before.filter((w) => w.thickness > 0).map((w) => [toRing(wallBand(part.frame, w, 0.002, 0.002))])]);
    // Splitter und kleine Löcher (Reste alter Wandanschlüsse am freien Ende, die jetzt Raum sind) verwerfen
    const d = differenceAll(u, [[toRing(band(delta, 0))], ...now.map((w) => [toRing(wallBand(part.frame, w, 0.002, 0))])]).filter((pg) => ringArea(pg[0]!) >= SLIVER_M2).map((pg) => [pg[0]!, ...pg.slice(1).filter((hole) => ringArea(hole) >= SLIVER_M2)]);
    if (d.length !== 1 || d[0]!.length !== 1) return null;
    const out = fromRing(d[0]![0]!);
    return out.length >= 3 ? out : null;
  } catch {
    return null;
  }
}
/** Flächen darunter gelten bei Polygon-Operationen als Rechenartefakt (wie in planRoomEdit.ts) */
const SLIVER_M2 = 0.05;
const ringArea = (r: readonly (readonly number[])[]): number => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0]! * q[1]! - q[0]! * p[1]!; }, 0)) / 2;

/**
 * Wandbänder aus einem verschobenen Raumpolygon schneiden, soweit sie im überstrichenen Streifen liegen. Die Versätze an den
 * Kettenenden liegen auf der Kettenachse; die Wand am Kettenende (angeschlossen, gehalten oder durchlaufend) beginnt aber an
 * ihrer Fläche – ohne Schnitt reichte der Raum um die halbe Wandstärke in sie hinein (Fuzz 18.11.: Wohnen um die Diele herum,
 * Fläche um das Wandband zu groß; an schiefen Ecken lief der Versatz sogar über die Raumgrenze).
 */
function cutAttached(part: FpModel, chain: WallChain, delta: number, poly: PtM[]): PtM[] {
  if (poly.length < 3) return poly;
  const th = part.walls.find((x) => x.id === chain.ax.w.id)?.thickness ?? 0;
  const P = (t: number, o: number): FpModelPt => fpLine(chain, t, o);
  const o0 = Math.min(0, delta) - th / 2 - LINE_M, o1 = Math.max(0, delta) + th / 2 + LINE_M;
  const B = (q: FpModelPt): PtM => fpModelToBuilding(part.frame, q);
  const stripL = [P(chain.t0 - 1, o0), P(chain.t1 + 1, o0), P(chain.t1 + 1, o1), P(chain.t0 - 1, o1)];
  const strip = stripL.map(B);
  // die Kette selbst an der neuen Lage: Reste alter Ecken (Kerben an Anschlüssen) liegen sonst im Wandband (Hin- und Zurückschieben)
  const bands: PtM[][] = th > 0 ? [[P(chain.t0, delta - th / 2), P(chain.t1, delta - th / 2), P(chain.t1, delta + th / 2), P(chain.t0, delta + th / 2)].map(B)] : [];
  const sx = stripL.map((q) => q[0]), sy = stripL.map((q) => q[1]);
  for (const w of part.walls) {
    if (chain.ids.includes(w.id) || !(w.thickness > 0)) continue;
    const ax = axisOf(w);
    if (!(ax.len > 0)) continue;
    const h = w.thickness / 2;
    const L = ([[0, -h], [ax.len, -h], [ax.len, h], [0, h]] as const).map(([t, o]) => [w.a[0] + ax.ex * t - ax.ey * o, w.a[1] + ax.ey * t + ax.ex * o] as FpModelPt);
    if (Math.max(...L.map((q) => q[0])) < Math.min(...sx) || Math.min(...L.map((q) => q[0])) > Math.max(...sx) || Math.max(...L.map((q) => q[1])) < Math.min(...sy) || Math.min(...L.map((q) => q[1])) > Math.max(...sy)) continue;
    bands.push(L.map(B));
  }
  let cur = poly;
  for (const band of bands) {
    try {
      const piece = polygonClipping.intersection([toRing(band)], [toRing(strip)]);
      if (!piece.length) continue;
      const hit = polygonClipping.intersection([toRing(cur)], piece);
      // Berührung bzw. Rundungsrauschen (Polygone auf mm): Überlappung schmaler als 3 mm zählt nicht
      if (!hit.some((pg) => { const a = ringArea(pg[0]!); return a >= 1e-4 && (2 * a) / ringLength(pg[0]!) >= 0.003; })) continue;
      const diff = polygonClipping.difference([toRing(cur)], piece).filter((pg) => ringArea(pg[0]!) >= 1e-3).map((pg) => [pg[0]!, ...pg.slice(1).filter((hole) => ringArea(hole) >= 1e-3)]);
      if (diff.length !== 1 || diff[0]!.length !== 1) continue;
      const next = fromRing(diff[0]![0]!);
      if (next.length >= 3) cur = next;
    } catch { /* Polygon bleibt, wie es ist */ }
  }
  return cur;
}
const ringLength = (r: readonly (readonly number[])[]): number => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!); }, 0) || 1;

/** liegt eine Ecke des Polygons auf der Fläche (Abstand `face` von der Kettenachse) innerhalb der Kette? */
export function faceMoves(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number): boolean {
  // eine Kante liegt auf der Fläche und überdeckt die Kette ein Stück (eine bloße Ecke am Kettenende zählt nicht: der Raum jenseits
  // eines Anschlussknotens berührt die verlängerte Fläche nur dort)
  return faceContact(poly, frame, chain, face) >= 0.05;
}
/** Länge, auf der Kanten des Polygons auf der Fläche innerhalb der Kette liegen */
function faceContact(poly: readonly PtM[], frame: FpModel['frame'], chain: WallChain, face: number): number {
  const L = poly.map((q) => local(chain.ax, toLocal(frame, q)));
  const on = (l: { o: number }) => Math.abs(l.o - face) <= LINE_M;
  let sum = 0;
  L.forEach((l, i) => {
    const m = L[(i + 1) % L.length]!;
    if (on(l) && on(m)) sum += Math.max(0, Math.min(chain.t1, Math.max(l.t, m.t)) - Math.max(chain.t0, Math.min(l.t, m.t)));
  });
  return sum;
}

/**
 * Wohnungstrennwand (E2c): Räume beider Wohnungen an den Wandflächen und Wohnungsumrisse an der Achse nachführen. Die Räume
 * werden geometrisch gefunden (Trennwände tragen keine Raumverweise); Schildpunkt und Fläche der Modellräume folgen.
 */
function shiftUnits(part: FpModel, units: FpUnit[], chain: WallChain, delta: number, outline: boolean, before: readonly OldWall[] = []): FpUnit[] {
  const th = chain.ax.w.thickness;
  // Modellräume zu den Ausgangspolygonen, bevor sich Schildpunkte bewegen
  const rooms0 = part.rooms.slice();
  const strip = reassignStrip(part, units, chain, delta);
 
  return units.map((u, ui) => {
    if (strip) {
      let changed = false;
      const rooms = u.rooms.map((r, ri) => {
        const poly = strip.get(`${ui}:${ri}`);
        if (!poly) return r;
        changed = true;
        return withPolygon(part, rooms0, r, poly);
      });
      const polygon = outline && u.polygon.length >= 3 && faceMoves(u.polygon, part.frame, chain, 0) ? shiftFace(u.polygon, part.frame, chain, 0, delta) : u.polygon;
      if (!changed && polygon === u.polygon) return u;
      return { ...u, rooms, polygon };
    }
    // Rückfall (Streifen nicht eindeutig verteilbar): Ecken verschieben
    // 1. Ecken verschieben: beide Flächen am Ausgangspolygon prüfen (nach dem Verschieben läge der Raum auf der anderen); liegt er
    //    an beiden, steht das Wandstück frei in ihm
    // an beiden Flächen nur, wenn er beide auf mindestens der halben Kettenlänge berührt (sonst greift er nur am Kettenende um die
    // Wand herum und liegt an der längeren Fläche – Fuzz 18.11.)
    const span = chain.t1 - chain.t0;
    const faces = u.rooms.map((r) => {
      if (r.polygon.length < 3) return [];
      const c = [th / 2, -th / 2].map((x) => ({ x, c: faceContact(r.polygon, part.frame, chain, x) })).filter((f) => f.c >= 0.05);
      if (c.length === 2 && Math.min(c[0]!.c, c[1]!.c) < span / 2) return [c[0]!.c >= c[1]!.c ? c[0]!.x : c[1]!.x];
      return c.map((f) => f.x);
    });
    const near = stripTouches(part, chain, delta);
    const polys = u.rooms.map((r, i) => {
      const f = faces[i]!;
      // Räume, die nicht an der Kette liegen, aber in den Streifen reichen: verlängerte Anschlusswände schneiden auch sie
      // (Fuzz 18.11.: die verlängerte Wand lief durch die Kerbe des Wohnraums unter der offenen Diele)
      if (!f.length) return r.polygon.length >= 3 && near(r.polygon) ? cutAttached(part, chain, delta, r.polygon) : r.polygon;
      return cutAttached(part, chain, delta, (f.length > 1 ? swapBand(part, r.polygon, chain, delta, before) : null) ?? shiftFace(r.polygon, part.frame, chain, f[0]!, delta));
    });
    // 2. überschlägt sich ein Polygon (Versatz am Kettenende läuft über eine andere Raumkante, z. B. ein freies Kettenende nach dem
    //    Löschen der Nachbarwand): Streifen mit Polygonverknüpfung an- bzw. abschneiden, ohne in die (neuen) Nachbarräume zu reichen
    u.rooms.forEach((r, i) => {
      if (faces[i]!.length !== 1 || !selfCrossing(polys[i]!)) return;
      const alt = clipFace(r.polygon, part.frame, chain, faces[i]![0]!, delta, polys.filter((_, k) => k !== i));
      if (!alt) return;
      const c = cutAttached(part, chain, delta, alt);
      if (!selfCrossing(c)) polys[i] = c;
    });
    let changed = false;
    const rooms = u.rooms.map((r, i) => {
      if (polys[i] === r.polygon) return r;
      changed = true;
      return withPolygon(part, rooms0, r, polys[i]!);
    });
    const polygon = outline && u.polygon.length >= 3 && faceMoves(u.polygon, part.frame, chain, 0) ? shiftFace(u.polygon, part.frame, chain, 0, delta) : u.polygon;
    if (!changed && polygon === u.polygon) return u;
    return { ...u, rooms, polygon };
  });
}

/** neues Raumpolygon samt Fläche; der Modellraum (über seinen alten Schildpunkt gefunden) bekommt Schildpunkt und Fläche */
function withPolygon(part: FpModel, rooms0: readonly FpModel['rooms'][number][], r: FpUnit['rooms'][number], poly: PtM[]): FpUnit['rooms'][number] {
  const mr = rooms0.find((m) => inRing(fpModelToBuilding(part.frame, m.at), r.polygon));
  if (mr) {
    const at = toLocal(part.frame, innerPoint(poly));
    part.rooms = part.rooms.map((x) => (x.id === mr.id ? { ...x, at: [r4(at[0]), r4(at[1])], areaM2: r3(polyArea(poly)) } : x));
    // weitere Modellräume im selben Polygon (Gebäudefuge: Diele und Flur in einem Polygon der Variante): ihr Schildpunkt bleibt im
    // Polygon – sonst läge er nach dem Verschieben im Nachbarraum und fände dessen Polygon (Fuzz 19.11.)
    for (const o of rooms0) {
      if (o.id === mr.id || !inRing(fpModelToBuilding(part.frame, o.at), r.polygon) || inRing(fpModelToBuilding(part.frame, o.at), poly)) continue;
      const q = toLocal(part.frame, pullInside(fpModelToBuilding(part.frame, o.at), poly));
      part.rooms = part.rooms.map((x) => (x.id === o.id ? { ...x, at: [r4(q[0]), r4(q[1])] } : x));
    }
  }
  return { ...r, polygon: poly, areaM2: Math.round(polyArea(poly) * 100) / 100 };
}

/** Punkt im Polygon nahe p: Lot auf die nächste Kante, 5 cm nach innen (bei zu schmalem Polygon dessen innerer Punkt) */
function pullInside(p: PtM, poly: readonly PtM[]): PtM {
  let best: { q: PtM; n: PtM } | null = null, bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    if (!(l2 > 0)) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
    const q = { x: a.x + ex * t, y: a.y + ey * t };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    const l = Math.sqrt(l2);
    if (d < bd) { bd = d; best = { q, n: { x: -ey / l, y: ex / l } }; }
  }
  if (best) for (const s of [1, -1]) { const c = { x: best.q.x + best.n.x * 0.05 * s, y: best.q.y + best.n.y * 0.05 * s }; if (inRing(c, poly)) return c; }
  return innerPoint(poly);
}

/**
 * Räume im überstrichenen Streifen neu verteilen (Fuzz 18.11.): Der Streifen S zwischen alter und neuer Lage der Kette (samt
 * beider Bänder) ist alles, was sich ändert. Jeder Raum verliert seinen Teil in S; S ohne die Wandbänder danach (Kette, Anschluss-
 * und alle anderen Wände; offene Wände als Linie – eine breitere Linie hinterließe Schlitze, wenn beide Seiten an denselben Raum gehen) zerfällt in Stücke, und jedes Stück geht an den Raum, an dessen Rest es auf
 * der längsten Strecke grenzt. Das gilt gleich für Räume, die um ein Kettenende herumgreifen, frei stehende Wandstücke, schiefe
 * Anschlüsse und Trennwände zwischen Wohnungen. Ergebnis: neue Polygone je `ui:ri` – oder null, wenn ein Raum dabei nicht ein
 * einfaches Polygon bleibt (dann verschiebt der Aufrufer Ecken).
 */
function reassignStrip(part: FpModel, units: readonly FpUnit[], chain: WallChain, delta: number): Map<string, PtM[]> | null {
  const th = chain.ax.w.thickness;
  const B = (q: FpModelPt): PtM => fpModelToBuilding(part.frame, q);
  const o0 = Math.min(0, delta) - th / 2, o1 = Math.max(0, delta) + th / 2;
  // über die Kettenenden hinaus um die halbe Stärke der Anschlusswände: deren Band reicht bis dahin (sonst bliebe ein Raum unter der
  // verlängerten Anschlusswand liegen – Fuzz 18.11.: Wohnraum unter der Dielenkante)
  const ext = Math.max(th, ...chain.attached.map((a) => part.walls.find((w) => w.id === a.id)?.thickness ?? 0)) / 2;
  const S = [fpLine(chain, chain.t0 - ext, o0), fpLine(chain, chain.t1 + ext, o0), fpLine(chain, chain.t1 + ext, o1), fpLine(chain, chain.t0 - ext, o1)].map(B);
  const Sx = S.map((p) => p.x), Sy = S.map((p) => p.y);
  const hits = (poly: readonly PtM[], m = 0.01) => poly.some((p) => p.x > Math.min(...Sx) - m) && poly.some((p) => p.x < Math.max(...Sx) + m) && poly.some((p) => p.y > Math.min(...Sy) - m) && poly.some((p) => p.y < Math.max(...Sy) + m);
  try {
    // Wandbänder nach dem Verschieben (offene Wände als Haarlinie: sie trennen Räume ohne Band)
    const walls: Ring[][] = [[toRing([fpLine(chain, chain.t0, delta - th / 2), fpLine(chain, chain.t1, delta - th / 2), fpLine(chain, chain.t1, delta + th / 2), fpLine(chain, chain.t0, delta + th / 2)].map(B))]];
    for (const w of part.walls) {
      if (chain.ids.includes(w.id)) continue;
      const band = w.thickness > 0 ? wallBand(part.frame, w, 0, 0) : wallBand(part.frame, { ...w, thickness: 1e-5 }, 0.002, 0);
      if (hits(band)) walls.push([toRing(band)]);
    }
    const free = differenceAll([[toRing(S)]], walls).filter((pg) => ringArea(pg[0]!) >= 1e-3);
   
    // Räume, die den Streifen berühren: ihr Rest außerhalb
    const cand: { key: string; rest: ReturnType<typeof polygonClipping.difference>; poly: readonly PtM[] }[] = [];
    units.forEach((u, ui) => u.rooms.forEach((r, ri) => {
      if (r.polygon.length < 3 || !hits(r.polygon)) return;
      cand.push({ key: `${ui}:${ri}`, rest: polygonClipping.difference([toRing(r.polygon)], [toRing(S)]), poly: r.polygon });
    }));
    if (!cand.length) return new Map();
    const gets = new Map<string, Ring[][]>();
    for (const pg of free) {
      // Randpunkte alle 2 cm; gezählt, wie viele auf dem Rand eines Raumrests liegen
      const ring = pg[0]!;
      const pts: [number, number][] = [];
      for (let i = 0; i + 1 < ring.length; i++) {
        const p = ring[i]!, q = ring[i + 1]!, n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.02));
        for (let j = 0; j < n; j++) pts.push([p[0] + ((q[0] - p[0]) * (j + 0.5)) / n, p[1] + ((q[1] - p[1]) * (j + 0.5)) / n]);
      }
      let best: string | null = null, bestN = 0;
      for (const c of cand) {
        const k = pts.filter((q) => c.rest.some((rp) => rp.some((rr) => ringDistArr(q, rr) <= 0.0015))).length;
        if (k > bestN) { bestN = k; best = c.key; }
      }
      if (best && bestN >= 3) gets.set(best, [...(gets.get(best) ?? []), pg]);
    }
    const out = new Map<string, PtM[]>();
    for (const c of cand) {
      const add = gets.get(c.key) ?? [];
      const inS = polygonClipping.intersection([toRing(c.poly)], [toRing(S)]).reduce((a, pg) => a + ringArea(pg[0]!), 0);
      if (!add.length && inS < 1e-4) continue; // unberührt
      const merged = unionAll([c.rest, ...add]).filter((pg) => ringArea(pg[0]!) >= SLIVER_M2).map((pg) => [pg[0]!, ...pg.slice(1).filter((h) => ringArea(h) >= SLIVER_M2)]);
      if (merged.length !== 1 || merged[0]!.length !== 1) return null;
      const poly = fromRing(merged[0]![0]!);
      if (poly.length < 3 || selfCrossing(poly)) return null;
      out.set(c.key, poly);
    }
    return out;
  } catch (e) {
   
    return null;
  }
}
function ringDistArr(p: readonly [number, number], ring: Ring): number {
  let best = Infinity;
  for (let i = 0; i + 1 < ring.length; i++) {
    const a = ring[i]!, b = ring[i + 1]!;
    const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t));
  }
  return best;
}

/**
 * Lichte Tiefe der Räume links (+1) und rechts (−1) der Wand, gemessen in der Mitte der Wand senkrecht zu ihr bis zur nächsten
 * Kante des Raumpolygons (für die Maßeingabe). null, wenn kein Raum anliegt.
 */
export function roomDepths(part: FpModel, units: readonly FpUnit[], wallId: string): { left: { roomId: string; depth: number } | null; right: { roomId: string; depth: number } | null } {
  const w = part.walls.find((x) => x.id === wallId);
  if (!w) return { left: null, right: null };
  const ax = axisOf(w);
  const n: FpModelPt = [-ax.ey, ax.ex];
  const mid = fpLineOf(ax, ax.len / 2, 0);
  const depth = (roomId0: string | undefined, sign: 1 | -1): { roomId: string; depth: number } | null => {
    let roomId = roomId0;
    let hit: { ui: number; ri: number } | null = null;
    if (roomId) {
      const mr = part.rooms.find((r) => r.id === roomId);
      hit = mr ? dtoRoomAt(units, part.frame, mr.at) : null;
    } else {
      // ohne Raumverweis (Trennwand): Raum neben der Wandmitte, Modellraum über seinen Schildpunkt
      hit = dtoRoomAt(units, part.frame, [mid[0] + n[0] * sign * (w.thickness / 2 + 0.05), mid[1] + n[1] * sign * (w.thickness / 2 + 0.05)]);
      const poly = hit ? units[hit.ui]!.rooms[hit.ri]!.polygon : null;
      roomId = poly ? part.rooms.find((r) => inRing(fpModelToBuilding(part.frame, r.at), poly))?.id : undefined;
    }
    if (!hit || !roomId) return null;
    const poly = units[hit.ui]!.rooms[hit.ri]!.polygon.map((p) => toLocal(part.frame, p));
    const start: FpModelPt = [mid[0] + n[0] * sign * (w.thickness / 2 + 0.01), mid[1] + n[1] * sign * (w.thickness / 2 + 0.01)];
    const dir: FpModelPt = [n[0] * sign, n[1] * sign];
    let best = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const e: FpModelPt = [q[0] - p[0], q[1] - p[1]];
      const det = dir[0] * -e[1] - dir[1] * -e[0];
      if (Math.abs(det) < 1e-9) continue;
      const rx = p[0] - start[0], ry = p[1] - start[1];
      const s = (rx * -e[1] - ry * -e[0]) / det;
      const u = (dir[0] * ry - dir[1] * rx) / det;
      if (s > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, s);
    }
    return Number.isFinite(best) ? { roomId, depth: Math.round((best + 0.01) * 1000) / 1000 } : null;
  };
  return { left: depth(w.roomLeft, 1), right: depth(w.roomRight, -1) };
}
const fpLineOf = (ax: Ax, t: number, off: number): FpModelPt => [ax.w.a[0] + ax.ex * t - ax.ey * off, ax.w.a[1] + ax.ey * t + ax.ex * off];

/** Versatz, bei dem eine angeschlossene Wand ganz entfällt (wallCollapses) */
export interface WallCollapse {
  /** Versatz der Kette (m längs n) */
  delta: number;
  /** angeschlossene Wand, die dabei auf null schrumpft und entfällt */
  wallId: string;
  /** Türen auf ihr (werden gedreht in die Kette gesetzt bzw. entfallen) */
  doors: string[];
}

/**
 * Nutzer 9.12.2026 (Wand von Küche und Zimmer in die Achse der Badwand schieben; die kurze Wand mit der zweiten Tür dazwischen
 * verhinderte das): Lagen über den Spielraum hinaus, an denen eine angeschlossene Innenwand ganz auf null schrumpft – die Kette steht
 * dann in der Flucht des fernen Endes dieser Wand, die Wand entfällt (der Wandgraph verschweißt die Knoten). Nur, wenn bis dorthin
 * sonst nichts begrenzt (Spielraum ohne diese Wand) und sie kein Fenster trägt.
 */
export function wallCollapses(part: FpModel, chain: WallChain): WallCollapse[] {
  const [lo, hi] = wallMoveRange(part, chain);
  const out: WallCollapse[] = [];
  for (const a of chain.attached) {
    if (a.extendOnly) continue;
    const x = part.walls.find((y) => y.id === a.id);
    if (!x || x.kind !== 'innen' || !(x.thickness > 0)) continue;
    if (part.windows.some((f) => f.wallId === x.id) || (part.openings ?? []).some((o) => o.wallId === x.id)) continue;
    const delta = r4(local(chain.ax, x[a.end === 'a' ? 'b' : 'a']).o);
    if (delta >= lo - 1e-3 && delta <= hi + 1e-3) continue;
    const [lo2, hi2] = wallMoveRange(part, chain, { ignore: new Set([x.id]) });
    if (delta < lo2 - 1e-3 || delta > hi2 + 1e-3) continue;
    out.push({ delta, wallId: x.id, doors: part.doors.filter((d) => d.wallId === x.id).map((d) => d.id) });
  }
  return out;
}
