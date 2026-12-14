// Untergeschoss als bearbeitbarer Grundriss (Nutzer 10.12.2026: „Im Untergeschoss lässt sich gar nichts bearbeiten“) – Grundgerüst
// wie das EG (groundFloorModel.ts): aus dem 1. UG des UG-Plans (basementPlan.ts, Generator in packages/engine/basement.ts) entsteht
// eine Variante mit Bauteilmodell, auf der derselbe Editor (planEdit/planGraph) arbeitet. Gelesen wird nur das Ergebnis des
// Generators (Umriss, Kerne, Räume mit Türen, Kernzeichnung), nicht seine Bauweise – ein neuer Generator ändert hier nichts.
//   – Außenwände: Umriss des Geschosses (Außenkante → Wandachse um die halbe Stärke nach innen),
//   – feste Wände: Treppenkerne dieses Hauses und Räume der Nachbarhäuser in derselben Tiefgarage (Art „aussen“: nicht verschiebbar;
//     ein Kern im UG muss unter dem Kern darüber bleiben, fremde Räume gehören zur Bearbeitung des Nachbarhauses),
//   – bewegliche Wände: um die eigenen Nebenräume und Schleusen (20 cm, auf der Raumkante),
//   – Räume aus den Flächen zwischen den Wänden (planGraph): Art aus dem UG-Raum an derselben Stelle, Rest = Tiefgarage,
//   – Türen aus den Türen der UG-Räume; Treppe und Aufzug als Zeichnung.
// Einheiten (Auswahl im Plan): Tiefgarage, Nebenräume, Schleusen. Modellrahmen = gebäudelokaler Rahmen. Bearbeitung unter UG_BLOCK.
// Kellerabteile sind einzelne Räume (leichte Trennwände), Stellplätze Bauteile (Möbelart STELLPLATZ). „Alle Häuser“ zeigt das UG-Blatt.
import { derivedKey } from './derivedKey';
import type { FpDraw, FpDrawStyle, FpModel, FpModelDoor, FpModelFurniture, FpModelRoom, FpModelWall, FpUnit, FpVariant, PtM } from './floorPlanDto';
import { faceSeed, graphAndFaces, type Face } from '../planGraph/faces';
import { basementPlan, type BasementLevel } from './basementPlan';
import { outerWallThickness } from './outerWall';
import type { BuildingObject, PlotraObject } from '../types';
import { pointInRing, type P, type Ring } from './floorPlan';
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { UG_BLOCK } from './groundBlock';
import { plansWithCoreMoves } from './coreMoves';

export { UG_BLOCK, isBasementBlock } from './groundBlock';

type Pt = [number, number];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: Pt): Pt => [r4(p[0]), r4(p[1])];
const area2 = (r: readonly (readonly number[])[]): number => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]![0]! * r[i]![1]! - r[i]![0]! * r[j]![1]!; return a / 2; };
function lineDist(p: Pt, a: Pt, b: Pt): { d: number; s: number; L: number } {
  const ab = sub(b, a), L = len(ab) || 1;
  return { d: Math.abs(cross(ab, sub(p, a))) / L, s: dot(sub(p, a), ab) / (L * L), L };
}
function hit(p: Pt, u: Pt, a: Pt, b: Pt): Pt | null {
  const v = sub(b, a), den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(a, p), v) / den;
  return [p[0] + u[0] * t, p[1] + u[1] * t];
}

/** Wandstärke der Kellerinnenwände (m, wie BasementSheet) */
// 25 cm wie die Kernwände (Nutzer 11.12.2026: „Versprünge“ – 20-cm-Wände auf der Achse einer 25-cm-Kernwand ergaben Stufen in
// den Wandflächen); UG-Wände sind ohnehin Beton
const WALL = 0.25;
/** Kernwand (m) */
const CORE_WALL = 0.25;
/** Trennwand der Kellerabteile (m) */
const CELLAR_WALL = 0.05;

const TYPE: Record<string, { type: string; label: string; unit: 'rooms' | 'airlock' }> = {
  airlock: { type: 'SCHLEUSE', label: 'Schleuse', unit: 'airlock' },
  cellar: { type: 'KELLERABTEIL', label: 'Kellerabteil', unit: 'rooms' },
  ancillary: { type: 'NEBENRAUM', label: 'Nebenraum', unit: 'rooms' },
  cellarRoom: { type: 'KELLER', label: 'Kellerabteile', unit: 'rooms' },
  corridor: { type: 'FLUR', label: 'Gang', unit: 'rooms' },
  utility: { type: 'HAUSANSCHLUSS', label: 'Hausanschluss', unit: 'rooms' },
  technical: { type: 'TECHNIK', label: 'Technik', unit: 'rooms' },
  bike: { type: 'FAHRRAD', label: 'Fahrradraum', unit: 'rooms' },
  waste: { type: 'MUELL', label: 'Müllraum', unit: 'rooms' }
};
const UNIT_NAME = { garage: 'Tiefgarage', rooms: 'Nebenräume', airlock: 'Schleusen' } as const;

/** Ring um d nach innen versetzt (Gehrung; Ring gegen den Uhrzeigersinn = innen links); `de[k]` = eigener Versatz der Kante k→k+1 */
function inset(r: Ring, d: number, de?: readonly number[]): Pt[] {
  const ring = area2(r) < 0 ? [...r].reverse() : r;
  const n = ring.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring[(i - 1 + n) % n]!, b = ring[i]!, c = ring[(i + 1) % n]!;
    const u = sub(b as Pt, a as Pt), v = sub(c as Pt, b as Pt);
    const lu = len(u) || 1, lv = len(v) || 1;
    const nu: Pt = [-u[1] / lu, u[0] / lu], nv: Pt = [-v[1] / lv, v[0] / lv];
    const du = de?.[(i - 1 + n) % n] ?? d, dv = de?.[i] ?? d;
    const p1: Pt = [a[0] + nu[0] * du, a[1] + nu[1] * du], p2: Pt = [c[0] + nv[0] * dv, c[1] + nv[1] * dv];
    out.push(hit(p1, u, p2, [p2[0] - v[0], p2[1] - v[1]]) ?? [b[0] + nu[0] * du, b[1] + nu[1] * du]);
  }
  return out;
}

type Seg = { a: Pt; b: Pt; t: number; kind: 'aussen' | 'innen' };

/**
 * UG-Variante einer Ebene; null, wenn das Geschoss keine eigenen Räume hat oder die Wände keinen Raumgraphen ergeben (dann bleibt das UG
 * ein reines Anzeigeblatt). `wallT` = Stärke der Außenwand.
 */
/** zuletzt gebaute Varianten nach Inhalt der Ebene (das Abrücken der Stellplätze kostet ~0,1 s; die Ebene wird bei jeder Änderung neu geplant) */
const variantMemo = new Map<string, FpVariant | null>();
/**
 * `fixedSpots`: Stellplätze einer gemeinsamen Tiefgarage, die ein anderes Haus führt (planSpots.svelte.ts) – gezeichnet, nicht als
 * Bauteile (hier nicht bearbeitbar), gebäudelokal
 */
/** Bogen (rampBent-Ring) als Vierecke je Schritt */
const bendQuads = (b: readonly (readonly [number, number])[]): [number, number][][] => { const n = b.length / 2; const out: [number, number][][] = []; for (let k = 0; k + 1 < n; k++) out.push([b[k], b[k + 1], b[b.length - 2 - k], b[b.length - 1 - k]].map((q) => [q![0], q![1]] as [number, number])); return out; };

export function basementVariant(lv: BasementLevel, wallT: number, fixedSpots?: readonly Ring[] | null): FpVariant | null {
  const sig = `${wallT}|${JSON.stringify(lv)}|${fixedSpots ? JSON.stringify(fixedSpots) : ''}`;
  if (variantMemo.has(sig)) return variantMemo.get(sig)!;
  const v = buildVariant(lv, wallT, fixedSpots ?? null);
  variantMemo.set(sig, v);
  if (variantMemo.size > 12) variantMemo.delete(variantMemo.keys().next().value!);
  return v;
}
/**
 * Kernwände auf ihre Achse (Nutzer 10.12.2026: „UG-Treppenhäuser wirken dicker“): der Kernumriss der Engine liegt 12,5 cm vor der
 * Außenfläche der Kernwand (Zeichnung `wallCore`: Wand 0,125…0,375 m innerhalb des Umrisses), die Nebenräume reichen bis an den Umriss.
 * Eine Kernwand mittig auf dem Umriss lag deshalb neben der gezeichneten – zusammen ~50 cm. Hier rückt der Kern um CORE_WALL nach
 * innen (Achse wie in den Obergeschossen), und jeder Raum am Kern bekommt den Streifen davor; eine Kernecke gehört dem ersten Raum,
 * der an sie reicht, der nächste endet 25 cm davor (gemeinsame Kante). Ohne Kernzeichnung (Kern schraffiert) bleibt alles wie es war.
 */
function coresOnAxis(lv: BasementLevel, wallT: number): BasementLevel {
  if (!lv.coreDraw.some((c) => c.style === 'wallCore') || !lv.cores.length) return lv;
  const d = CORE_WALL;
  const cores = lv.cores.map((c) => (area2(c) < 0 ? [...c].reverse() : [...c]) as Pt[]);
  const claimed = new Set<string>();
  const grow = (ring: Ring): Ring => {
    const pieces: Pt[][] = [];
    const R = ring as Pt[];
    cores.forEach((c, ci) => {
      for (let i = 0; i < c.length; i++) {
        const a = c[i]!, b = c[(i + 1) % c.length]!;
        const e0 = sub(b, a), L = len(e0);
        if (L < 0.3) continue;
        const e: Pt = [e0[0] / L, e0[1] / L], n: Pt = [-e[1], e[0]];
        let s0 = Infinity, s1 = -Infinity;
        for (let j = 0; j < R.length; j++) {
          const p = R[j]!, q = R[(j + 1) % R.length]!;
          const off = (x: Pt) => cross(e, sub(x, a));
          if (Math.abs(off(p)) > 0.01 || Math.abs(off(q)) > 0.01) continue;
          const sp = Math.max(0, Math.min(L, (p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]));
          const sq = Math.max(0, Math.min(L, (q[0] - a[0]) * e[0] + (q[1] - a[1]) * e[1]));
          if (Math.abs(sq - sp) < 0.05) continue;
          s0 = Math.min(s0, sp, sq);
          s1 = Math.max(s1, sp, sq);
        }
        if (!(s1 - s0 >= 0.05)) continue;
        // Ecken: erster Raum bekommt das Eckquadrat, sonst 25 cm davor enden
        const k0 = `${ci}:${i}`, k1 = `${ci}:${(i + 1) % c.length}`;
        if (s0 < 0.01) { if (claimed.has(k0)) s0 = d; else claimed.add(k0); } else s0 = Math.max(s0, d);
        if (s1 > L - 0.01) { if (claimed.has(k1)) s1 = L - d; else claimed.add(k1); } else s1 = Math.min(s1, L - d);
        if (s1 - s0 < 0.02) continue;
        const P = (s: number, t: number): Pt => [a[0] + e[0] * s + n[0] * t, a[1] + e[1] * s + n[1] * t];
        // 1 cm in den Raum hinein: Raum und Streifen berühren sich sonst nur auf der Kante, die Vereinigung bliebe wegen Rundung oft
        // zweiteilig und der Streifen entfiel (doppelte Wand vor dem Kern, Nutzer 11.12.2026)
        pieces.push([P(s0, -0.01), P(s1, -0.01), P(s1, d), P(s0, d)]);
      }
    });
    if (!pieces.length) return ring;
    try {
      const u = polygonClipping.union(...([R, ...pieces].map((q) => [[...q.map((x) => [x[0], x[1]] as [number, number]), [q[0]![0], q[0]![1]] as [number, number]]]) as [Polygon, ...Polygon[]]));
      const best = u.map((pg) => pg[0]!).sort((x, y) => Math.abs(area2(y as never)) - Math.abs(area2(x as never)))[0];
      return best && best.length >= 4 ? (best.slice(0, -1).map((x) => rp([x[0], x[1]])) as Ring) : ring;
    } catch {
      return ring;
    }
  };
  // eigene Räume zuerst (kleinste vorn wie unten), dann die der Nachbarhäuser
  const rooms = [...lv.rooms].sort((x, y) => x.area - y.area).map((r) => (r.kind in TYPE ? { ...r, ring: grow(r.ring) } : r));
  const otherRooms = lv.otherRooms.map((r) => (r.kind in TYPE ? { ...r, ring: grow(r.ring) } : r));
  // Kernwände auf dem Umriss zeichnet das Modell; innere (Treppe/Aufzug) bleiben in der Zeichnung. Eine Kernkante auf dem
  // Gebäudeumriss rückt nur bis auf die Achse der Außenwand (Nutzer 11.12.2026: „Warum sind die Treppenhäuser eine Wandstärke
  // eingerückt?“ – sonst blieb zwischen Außenwand und Kern ein Streifen); die Außenwand ist dort die Kernwand
  const outl = (lv.outline[0] ?? []) as Pt[];
  const onOutline = (p: Pt) => outl.some((a, i) => { const q = lineDist(p, a, outl[(i + 1) % outl.length]!); return q.d < 0.05 && q.s > -0.01 && q.s < 1.01; });
  const axes = cores.map((c) => inset(c, d, c.map((a, i) => (onOutline(a) && onOutline(c[(i + 1) % c.length]!) ? wallT / 2 : d))));
  const onAxis = (p: Pt) => axes.some((c) => c.some((a, i) => { const q = lineDist(p, a, c[(i + 1) % c.length]!); return q.d < d / 2 + 0.01 && q.s > -0.05 && q.s < 1.05; }));
  const centre = (pts: readonly (readonly number[])[]): Pt => [pts.reduce((t, q) => t + q[0]!, 0) / pts.length, pts.reduce((t, q) => t + q[1]!, 0) / pts.length];
  // schräge Kernwand des Regelgeschosses (Rückwand am Podest bzw. Schacht einer schiefen Ecke, Nutzer 12.12.2026): sie liegt bis 45 cm
  // neben der Achse des Kernrechtecks – dort zeichnet das Modell die Wand schon; sonst stünden zwei Wände nebeneinander. Ebenso kleine
  // Eckstücke dieser Wand
  const beside = (pts: readonly (readonly number[])[]): boolean => {
    const P = pts.map((q) => [q[0]!, q[1]!] as Pt);
    let far = 0, dir: Pt = [1, 0];
    for (let i = 0; i < P.length; i++) { const v = sub(P[(i + 1) % P.length]!, P[i]!); if (len(v) > far) { far = len(v); dir = [v[0] / len(v), v[1] / len(v)]; } }
    return axes.some((c) => c.some((a, i) => {
      const b = c[(i + 1) % c.length]!, e = sub(b, a), L = len(e);
      if (L < 0.3) return false;
      if (far >= 0.5 && Math.abs(cross(dir, [e[0] / L, e[1] / L])) > 0.14) return false;
      return P.every((q) => { const x = lineDist(q, a, b); return x.d < 0.45 && x.s > -0.05 && x.s < 1.05; });
    }));
  };
  return { ...lv, cores: axes as Ring[], rooms, otherRooms, coreDraw: lv.coreDraw.filter((c) => c.style !== 'wallCore' || !(onAxis(centre(c.pts)) || beside(c.pts))) };
}

/** Ring als Folge von Linien (Punkt + Einheitsrichtung) und zurück (Ecken = Schnitt aufeinanderfolgender Linien) */
type Ln = { p: Pt; u: Pt; L: number };
const linesOf = (r: readonly (readonly number[])[]): Ln[] => {
  const ring = (area2(r) < 0 ? [...r].reverse() : [...r]) as Pt[];
  const out: Ln[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, d = sub(b, a), L = len(d);
    if (L < 1e-3) continue;
    out.push({ p: a, u: [d[0] / L, d[1] / L], L });
  }
  return out;
};
const ringOf = (ls: Ln[]): Pt[] | null => {
  // gleichgerichtete Nachbarn (nach dem Verschieben deckungsgleich) zu einer Linie
  const m: Ln[] = [];
  for (const l of ls) {
    const q = m[m.length - 1];
    if (q && Math.abs(cross(q.u, l.u)) < 0.01 && dot(q.u, l.u) > 0 && Math.abs(cross(q.u, sub(l.p, q.p))) < 0.005) { q.L += l.L; continue; }
    m.push(l);
  }
  if (m.length > 2) { const a = m[0]!, z = m[m.length - 1]!; if (Math.abs(cross(a.u, z.u)) < 0.01 && dot(a.u, z.u) > 0 && Math.abs(cross(a.u, sub(z.p, a.p))) < 0.005) m.pop(); }
  if (m.length < 3) return null;
  const pts: Pt[] = [];
  for (let i = 0; i < m.length; i++) {
    const a = m[(i - 1 + m.length) % m.length]!, b = m[i]!;
    const x = hit(a.p, a.u, b.p, [b.p[0] + b.u[0], b.p[1] + b.u[1]]);
    if (!x || Math.hypot(x[0] - b.p[0], x[1] - b.p[1]) > b.L + 5) return null;
    pts.push(rp(x));
  }
  return Math.abs(area2(pts)) > 0.05 ? pts : null;
};
/**
 * Stufen unter `tol` aus einem Ring (Nutzer 11.12.2026: „Wände haben viele Versprünge, auch die Außenwände“): eine kurze Kante zwischen
 * zwei gleichgerichteten Kanten mit weniger als `tol` Versatz entfällt, die kürzere Nachbarkante rückt auf die Linie der längeren
 */
export function straighten(r: readonly (readonly number[])[], tol: number, ang = 0.03): Ring {
  // Splitterkanten der Flächenvereinigung (Millimeter bis wenige Zentimeter, z. B. an der Ecke von Haus und Tiefgarage) zuerst: an
  // ihnen scheiterte ringOf (gleichgerichtete Nachbarn mit 1 cm Versatz haben keinen Schnittpunkt), und der Umriss blieb unbegradigt
  const clean: Pt[] = [];
  for (const q of r as readonly Pt[]) if (!clean.length || Math.hypot(q[0] - clean[clean.length - 1]![0], q[1] - clean[clean.length - 1]![1]) >= 0.05) clean.push(q);
  while (clean.length > 3 && Math.hypot(clean[0]![0] - clean[clean.length - 1]![0], clean[0]![1] - clean[clean.length - 1]![1]) < 0.05) clean.pop();
  if (clean.length >= 3 && clean.length < r.length && ringOf(linesOf(clean))) r = clean;
  let ls = linesOf(r);
  for (let it = 0; it < 40 && ls.length > 4; it++) {
    let done = true;
    for (let j = 0; j < ls.length; j++) {
      const a = ls[(j - 1 + ls.length) % ls.length]!, e = ls[j]!, b = ls[(j + 1) % ls.length]!;
      // Knick: Kante fast in der Flucht eines Nachbarn (Hausachse und Garagenachse wenige Grad verdreht – der Generator schließt
      // Raumkanten mit einem Stück in der anderen Richtung an), höchstens 20 cm aus dessen Linie: sie entfällt, die Nachbarn treffen
      // sich direkt
      if (ang > 0.03 && e.L < 3 && [a, b].some((n) => Math.abs(cross(e.u, n.u)) < ang && dot(e.u, n.u) > 0 && n.L > e.L && e.L * Math.abs(cross(e.u, n.u)) < 0.2) && Math.abs(cross(a.u, b.u)) > 0.3) {
        const before = ringOf(ls);
        const pts = ringOf(ls.filter((l) => l !== e));
        if (pts && before && Math.abs(Math.abs(area2(pts)) - Math.abs(area2(before))) < 1) { ls = linesOf(pts); done = false; break; }
      }
      // Zipfel: zwei fast gegenläufige Kanten mit kurzer Kappe (halber Meter Streifen längs einer Wand) – Kappe und kürzere Kante
      // entfallen, die Kante davor läuft bis zur längeren durch
      if (ang > 0.03 && e.L < tol && dot(a.u, b.u) < 0 && Math.abs(cross(a.u, b.u)) < ang) {
        const short = a.L < b.L ? a : b;
        const before = ringOf(ls);
        const pts = short.L < 3 && ls.length > 5 ? ringOf(ls.filter((l) => l !== e && l !== short)) : null;
        if (pts && before && Math.abs(Math.abs(area2(pts)) - Math.abs(area2(before))) < 1.5) { ls = linesOf(pts); done = false; break; }
      }
      if (e.L >= tol || Math.abs(cross(a.u, b.u)) > ang || dot(a.u, b.u) < 0) continue;
      const off = Math.abs(cross(a.u, sub(b.p, a.p)));
      if (off >= tol || off < 1e-3) continue;
      const keep = a.L >= b.L ? a : b;
      const next = ls.map((l) => (l === a || l === b ? { p: keep.p, u: keep.u, L: l.L } : l)).filter((l) => l !== e);
      const pts = ringOf(next);
      if (!pts) continue;
      ls = linesOf(pts);
      done = false;
      break;
    }
    if (done) break;
  }
  return (ringOf(ls) ?? (r as Pt[])) as Ring;
}
/**
 * Knicke in langen Außenwänden (Nutzer 12.12.2026: „keine abgeknickten Wände“): ein Eckpunkt, an dem zwei lange Kanten nur wenige
 * Grad gegeneinander drehen (gezeichneter Garagenumriss neben der Hausflucht), entfällt, wenn er höchstens 1 m neben der Geraden
 * seiner Nachbarn liegt und Häuser und Kerne innerhalb bleiben
 */
/** halbe Mindestbreite eines Raumteils: schmalere Streifen entfallen */
const THIN_HALF = 0.3;
const mm3 = (x: number): number => Math.round(x * 1000) / 1000;
/** geschlossen, auf mm gerundet, ohne doppelte Nachbarpunkte (polygon-clipping scheitert sonst an Kanten der Länge 0) */
function closedMM(r: readonly (readonly number[])[]): Polygon {
  const q = r.map((p) => [mm3(p[0]!), mm3(p[1]!)] as [number, number]).filter((p, i, a) => { const o = a[(i + a.length - 1) % a.length]!; return p[0] !== o[0] || p[1] !== o[1]; });
  return q.length ? [[...q, [q[0]![0], q[0]![1]]]] : [[]];
}
/** Band der Breite 2d um jede Kante samt Ecken (Achteck) */
function edgeBand(r: readonly (readonly number[])[], d: number): Polygon[] {
  const out: Polygon[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    const L = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (L > 1e-6) {
      const nx = (-(b[1]! - a[1]!) / L) * d, ny = ((b[0]! - a[0]!) / L) * d;
      out.push(closedMM([[a[0]! + nx, a[1]! + ny], [b[0]! + nx, b[1]! + ny], [b[0]! - nx, b[1]! - ny], [a[0]! - nx, a[1]! - ny]]));
    }
    out.push(closedMM(Array.from({ length: 8 }, (_, k) => [a[0]! + d * Math.cos((k * Math.PI) / 4), a[1]! + d * Math.sin((k * Math.PI) / 4)])));
  }
  return out;
}
/**
 * Raum ohne Teile schmaler als 2d (Öffnung: um d schrumpfen, um d wachsen, auf den Raum begrenzt; der größte Teil bleibt). Unverändert,
 * wenn nichts Nennenswertes entfällt, mehr als ein Drittel entfiele oder das Verschneiden scheitert.
 */
export function dropThin(r: Ring, d: number): Ring {
  try {
    const R = closedMM(r);
    const pc = polygonClipping;
    // schrittweise vereinigt und nach jedem Schritt auf mm gerundet: in einem Zug scheitert polygon-clipping an fast gleichen Punkten
    const rnd = (mp: Polygon[]): Polygon[] => mp.map((pg) => pg.map((ring) => closedMM(ring.slice(0, -1))[0]!).filter((x) => x.length >= 4)).filter((pg) => pg.length);
    const unite = (ps: Polygon[]): Polygon[] => ps.reduce<Polygon[]>((acc, p) => rnd(acc.length ? pc.union(acc as never, p) : [p]), []);
    const eroded = rnd(pc.difference(R, unite(edgeBand(r, d)) as never));
    if (!eroded.length) return r;
    const grown = unite([...eroded, ...eroded.flatMap((pg) => pg.flatMap((ring) => edgeBand(ring.slice(0, -1), d)))]);
    const best = pc.intersection(R, grown as never).map((pg) => pg[0]!).sort((x, y) => Math.abs(area2(y)) - Math.abs(area2(x)))[0];
    if (!best || best.length < 4) return r;
    const a0 = Math.abs(area2(r)), a1 = Math.abs(area2(best));
    if (a1 < (2 / 3) * a0 || a0 - a1 < 0.3) return r;
    const pts = best.slice(0, -1).map((x) => rp([x[0], x[1]]));
    return (area2(pts) < 0 ? pts.reverse() : pts) as Ring;
  } catch {
    return r;
  }
}

/** längste Kante einer Zickzack-Kette an einer Ecke (m) und größte Länge der ganzen Kette */
const ZIG_EDGE = 0.45, ZIG_CHAIN = 0.9;
/**
 * Zickzack aus kurzen Kanten zwischen zwei langen Kanten (Nutzer 12.12.2026: „Solche unsauberen Anschlüsse müssen vermieden werden“ –
 * an der Innenecke einer schiefen Ecke trat der Kern um eine Wandstärke vor den begradigten Umriss, das Vereinen ließ drei schräge
 * Stummel stehen). Laufen beide langen Kanten parallel, wird die Kette ein rechtwinkliger Absatz (erste Kante bis zum Lot vom Anfang
 * der zweiten), sonst der Schnittpunkt beider Kanten. Nur wenn sich die Fläche dabei um höchstens 0,3 m² ändert.
 */
export function squareZigzags(r: Ring): Ring {
  let pts = [...r] as Pt[];
  for (let it = 0; it < 8; it++) {
    const n = pts.length;
    if (n < 5) break;
    const L = (i: number) => len(sub(pts[(i + 1) % n]!, pts[i % n]!));
    let done = false;
    for (let i = 0; i < n && !done; i++) {
      // Kante i lang, dann k ≥ 2 kurze Kanten, dann Kante i+k+1 lang
      if (L(i) < 1) continue;
      let k = 0, sum = 0;
      while (k < n - 3 && L(i + 1 + k) < ZIG_EDGE) { sum += L(i + 1 + k); k++; }
      if (k < 2 || sum > ZIG_CHAIN || L(i + 1 + k) < 1) continue;
      const a0 = pts[i % n]!, a1 = pts[(i + 1) % n]!, b0 = pts[(i + 1 + k) % n]!, b1 = pts[(i + 2 + k) % n]!;
      const u = sub(a1, a0), v = sub(b1, b0);
      const lu = len(u), lv = len(v);
      const du: Pt = [u[0] / lu, u[1] / lu], dv: Pt = [v[0] / lv, v[1] / lv];
      const cr = cross(du, dv);
      let repl: Pt[];
      if (Math.abs(cr) < 0.035) {
        // parallel: Lot von b0 auf die Linie a0–a1
        const t = dot(sub(b0, a0), du);
        const X: Pt = [a0[0] + du[0] * t, a0[1] + du[1] * t];
        if (t < lu - 0.05 || len(sub(X, b0)) < 0.02) continue;
        repl = [X, b0];
      } else {
        const t = cross(sub(b0, a0), dv) / cross(du, dv);
        const X: Pt = [a0[0] + du[0] * t, a0[1] + du[1] * t];
        if (len(sub(X, a1)) > ZIG_CHAIN || len(sub(X, b0)) > ZIG_CHAIN) continue;
        repl = [X];
      }
      const idx = new Set(Array.from({ length: k + 1 }, (_, j) => (i + 1 + j) % n));
      const next: Pt[] = [];
      for (let j = 0; j < n; j++) {
        if (j === (i + 1) % n) next.push(...repl);
        if (!idx.has(j)) next.push(pts[j]!);
      }
      if (Math.abs(Math.abs(area2(next)) - Math.abs(area2(pts))) > 0.3) continue;
      pts = next;
      done = true;
    }
    if (!done) break;
  }
  return pts.length === r.length && pts.every((p, i) => p === r[i]) ? r : (pts as Ring);
}

export function flattenKnicks(r: Ring, keep: readonly Ring[]): Ring {
  let pts = [...r] as Pt[];
  const inside = keep.flatMap((k) => (k as Pt[]).filter((p) => pointInRing(p as P, r)));
  for (let it = 0; it < 20 && pts.length > 3; it++) {
    let hit = -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length]!, p = pts[i]!, b = pts[(i + 1) % pts.length]!;
      const u = sub(p, a), v = sub(b, p);
      if (len(u) < 0.05 || len(v) < 0.05) continue;
      const t = Math.abs(Math.atan2(cross(u, v), dot(u, v)));
      // kurze Kanten nur, wenn sie fast in der Flucht liegen (unter 1°)
      if (t < 0.002 || t > 0.105 || ((len(u) < 2 || len(v) < 2) && t > 0.0175)) continue;
      if (lineDist(p, a, b).d > 1) continue;
      const next = pts.filter((_, j) => j !== i);
      if (!inside.every((q) => pointInRing(q as P, next as Ring) || next.some((c, j) => lineDist(q, c, next[(j + 1) % next.length]!).d < 0.02))) continue;
      hit = i;
      break;
    }
    if (hit < 0) break;
    pts = pts.filter((_, j) => j !== hit);
  }
  return pts.length === r.length ? r : (pts as Ring);
}
/** größte Lücke (m) zwischen Raumkante und Nachbarwand, die zu einer Wand zusammenfällt */
const GAP_MAX = 0.6;
/** größte Überlappung (m), um die eine Raumkante auf die Nachbarkante zurückweicht */
const OVERLAP_MAX = 0.25;
/**
 * Raumkanten auf Nachbarkanten (Nutzer 11.12.2026: „doppelte Wände, eigentlich alle Räume, die ans Treppenhaus anschließen“): die
 * Engine legt Räume mit Abstand neben Kerne, Außenwand und Nachbarräume – jede Kante bekam ihre eigene Wand, dazwischen ein weißer
 * Streifen. Eine Kante, die gleichgerichtet höchstens GAP_MAX vor einer Kante des Umrisses, eines Kerns oder eines schon geprüften
 * Raums liegt (größere Räume zuerst), rückt auf deren Linie; die Wandbildung legt deckungsgleiche Linien zu einer Wand zusammen.
 */
function snapRooms(lv: BasementLevel): BasementLevel {
  const closed = (q: readonly (readonly number[])[]): Polygon => [[...q.map((x) => [x[0]!, x[1]!] as [number, number]), [q[0]![0]!, q[0]![1]!]]];
  const biggest = (mp: Polygon[]): Ring | null => {
    const best = mp.map((pg) => pg[0]!).sort((x, y) => Math.abs(area2(y)) - Math.abs(area2(x)))[0];
    if (!best || best.length < 4) return null;
    const pts = best.slice(0, -1).map((x) => rp([x[0], x[1]]));
    return (area2(pts) < 0 ? pts.reverse() : pts) as Ring;
  };
  // Umriss ohne Fassadenvorsprünge des Hauses darüber (Nutzer 11.12.2026: „Vor- und Rücksprünge“ – ein halber Meter Risalit ist im UG
  // nur Stufe in der Außenwand). Wo ein Treppenkern über die begradigte Linie ragt, bleibt genau sein Rechteck stehen: die Treppe
  // braucht den Platz, und die Außenwand ist dort die Kernwand (vorher lagen Kern- und Außenwand nebeneinander)
  const outline = lv.outline.map((r0) => {
    const r = flattenKnicks(straighten(r0, GAP_MAX), [...lv.above, ...lv.cores]);
    if (r === r0) return r0;
    const out = lv.cores.filter((c) => c.some((p) => !pointInRing(p as P, r) && !r.some((a, i) => lineDist(p as Pt, a as Pt, r[(i + 1) % r.length] as Pt).d < 0.05)) && c.some((p) => pointInRing(p as P, r)));
    if (!out.length) return r;
    try { return biggest(polygonClipping.union(closed(r), ...out.map(closed))) ?? r; } catch { return r; }
  });
  // Räume enden am begradigten Umriss (ihre Kante lag sonst auf dem entfallenen Vorsprung, außerhalb der Außenwand)
  const changed = outline.some((r, i) => r !== lv.outline[i]);
  const clip = <T extends { ring: Ring }>(room: T): T => {
    if (!changed || outline.length !== 1 || room.ring.every((p) => pointInRing(p, outline[0]!))) return room;
    try { const c = biggest(polygonClipping.intersection(closed(room.ring), closed(outline[0]!))); return c ? { ...room, ring: c } : room; } catch { return room; }
  };
  lv = { ...lv, rooms: lv.rooms.map(clip), otherRooms: lv.otherRooms.map(clip) };
  // schmale Arme der Nebenräume (Nutzer 12.12.2026: „Im UG den dünnen Raumstreifen neben dem Kern löschen“): Teile unter 0,6 m Breite
  // entfallen, z. B. ein 20 cm breiter Streifen zwischen gedrehtem Kern und Fassadenflucht
  lv = { ...lv, rooms: lv.rooms.map((r) => { const t = dropThin(r.ring, THIN_HALF); return t === r.ring ? r : { ...r, ring: t, area: Math.abs(area2(t as never)) }; }) };
  // Zickzack an Ecken (Kern vor der Außenwand) rechtwinklig
  const sq = <T extends { ring: Ring }>(x: T): T => { const t = squareZigzags(x.ring); return t === x.ring ? x : { ...x, ring: t, ...('area' in x ? { area: Math.abs(area2(t as never)) } : {}) }; };
  // Punkte in der Flucht (Rest eines versetzten Kerns, wenige Zentimeter) entfallen – sonst eine Spitze an der Gehrung der kurzen Wand
  const inLine = (r: Ring): Ring => {
    const pts = (r as Pt[]).filter((p, i, a) => {
      const q = a[(i - 1 + a.length) % a.length]!, n = a[(i + 1) % a.length]!;
      const u = sub(p, q), v = sub(n, p);
      return !(len(u) > 1e-9 && len(v) > 1e-9 && Math.abs(cross(u, v)) / (len(u) * len(v)) < 0.02 && dot(u, v) > 0);
    });
    return pts.length === r.length || pts.length < 3 ? r : (pts as Ring);
  };
  lv = { ...lv, outline: lv.outline.map((r) => inLine(squareZigzags(r))), cores: lv.cores.map(inLine), rooms: lv.rooms.map(sq), otherRooms: lv.otherRooms.map(sq) };
  const targets: Ln[] = [...outline.flatMap((r) => linesOf(r)), ...lv.cores.flatMap((r) => linesOf(r))];
  const flush: Ln[] = lv.coreDraw.some((c) => c.style === 'wallCore') ? lv.cores.flatMap((r) => linesOf(inset(r, CORE_WALL))) : [];
  const snapRing = (r: Ring, withFlush = true): Ring => {
    const base = straighten(r, GAP_MAX, 0.13) as Pt[];
    const ls = linesOf(base).map((l) => ({ ...l }));
    for (const l of ls) {
      if (l.L < 0.3) continue;
      const nOut: Pt = [l.u[1], -l.u[0]];
      let best: number | null = null;
      for (const t of targets) {
        if (Math.abs(cross(l.u, t.u)) > 0.035) continue;
        const d = dot(nOut, sub(t.p, l.p));
        if (!(d > 0.005 ? d <= GAP_MAX : d < -0.005 && d >= -OVERLAP_MAX)) continue;
        // Überdeckung längs der Kante
        const s0 = dot(l.u, sub(t.p, l.p)), s1 = s0 + dot(l.u, t.u) * t.L;
        const ov = Math.min(l.L, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1));
        if (ov < Math.min(0.5, l.L * 0.5)) continue;
        if (best === null || Math.abs(d) < Math.abs(best)) best = d;
      }
      // keine Kante daneben: bündig in die Flucht einer Kernwand, die an die Kante anschließt (die Bandkante lief sonst einen halben
      // Meter versetzt auf die Kernecke zu und sprang kurz davor zurück)
      if (best === null && l.L >= 0.8 && withFlush)
        for (const t of flush) {
          if (Math.abs(cross(l.u, t.u)) > 0.035) continue;
          const d = dot(nOut, sub(t.p, l.p));
          // der Raum wird höchstens 30 cm größer (sonst in die Fahrgasse), bis 1 m kleiner
          if (Math.abs(d) < 0.005 || d > 0.3 || d < -1) continue;
          const s0 = dot(l.u, sub(t.p, l.p)), s1 = s0 + dot(l.u, t.u) * t.L;
          const gap = Math.max(Math.min(s0, s1) - l.L, -Math.max(s0, s1));
          if (gap > 1.2) continue;
          if (best === null || Math.abs(d) < Math.abs(best)) best = d;
        }
      if (best !== null) l.p = [l.p[0] + nOut[0] * best, l.p[1] + nOut[1] * best];
    }
    const pts = ringOf(ls);
    // nahezu gleichgerichtete Nachbarkanten schneiden sich nach dem Verschieben weit weg (Zipfel): jede Ecke bleibt höchstens 1,2 m
    // neben dem bisherigen Rand, sonst ohne die Flucht bzw. unverändert
    const near = (q: Pt) => base.some((a, i) => { const b = base[(i + 1) % base.length]!; const k = lineDist(q, a, b); const t = Math.max(0, Math.min(1, k.s)); return Math.hypot(q[0] - (a[0] + (b[0] - a[0]) * t), q[1] - (a[1] + (b[1] - a[1]) * t)) < 1.2; });
    if (!pts || !pts.every(near)) return withFlush ? snapRing(r, false) : (base as Ring);
    targets.push(...linesOf(pts));
    return pts as Ring;
  };
  const byArea = (rs: readonly BasementLevel['rooms'][number][]) => [...rs.keys()].sort((a, b) => rs[b]!.area - rs[a]!.area);
  const rooms = [...lv.rooms], others = [...lv.otherRooms];
  // Kellerabteile liegen im Kellerraum: sie folgen ihm nicht (sonst rückten sie an fremde Kanten)
  for (const i of byArea(others)) if (others[i]!.kind in TYPE && others[i]!.kind !== 'cellar') others[i] = { ...others[i]!, ring: snapRing(others[i]!.ring) };
  for (const i of byArea(rooms)) if (rooms[i]!.kind in TYPE && rooms[i]!.kind !== 'cellar') rooms[i] = { ...rooms[i]!, ring: snapRing(rooms[i]!.ring) };
  return { ...lv, outline, rooms, otherRooms: others };
}

function buildVariant(lv0: BasementLevel, wallT: number, fixedSpots: readonly Ring[] | null): FpVariant | null {
  // Kerne der Nachbarhäuser in derselben Tiefgarage wie die eigenen: feste Kernwände mit Treppe (Nutzer 10.12.2026: „die Treppenhäuser
  // der anderen Häuser sieht man nicht“)
  const lvS = snapRooms(lv0.otherCores.length ? { ...lv0, cores: [...lv0.cores, ...lv0.otherCores], coreDraw: [...lv0.coreDraw, ...lv0.otherCoreDraw], otherCores: [], otherCoreDraw: [] } : lv0);
  const lv = coresOnAxis(lvS, wallT);
  if (lv.outline.length !== 1) return null;
  const outlineRing = lv.outline[0]!;
  const axis = inset(outlineRing, wallT / 2);
  const outer: FpModelWall[] = axis.map((p, i) => ({ id: `w${i + 1}`, a: rp(p), b: rp(axis[(i + 1) % axis.length]!), thickness: wallT, kind: 'aussen' as const, tragend: true })).filter((w) => len(sub(w.b, w.a)) > 0.05);

  // Kanten der Kerne und Räume (eigene beweglich, Kerne und fremde Räume fest)
  // kleinste zuerst: ein Kellerabteil liegt im Kellerraum, der Punkt einer Fläche gehört dem Abteil
  const own = lv.rooms.filter((r) => r.kind in TYPE).sort((a, b) => a.area - b.area);
  const segs: Seg[] = [];
  const addRing = (r: Ring, t: number, kind: Seg['kind']) => { for (let i = 0; i < r.length; i++) segs.push({ a: r[i] as Pt, b: r[(i + 1) % r.length] as Pt, t, kind }); };
  for (const c of lv.cores) addRing(c, CORE_WALL, 'aussen');
  for (const r of lv.otherRooms.filter((x) => x.kind in TYPE)) addRing(r.ring, WALL, 'aussen');
  // Abteile trennen leichte Wände (Lattenverschlag, 5 cm), Räume 20 cm
  for (const r of own) addRing(r.ring, r.kind === 'cellar' ? CELLAR_WALL : WALL, 'innen');
  // Raumkanten auf dem Kernumriss der Engine (eine Wandstärke vor der Kernwand): coresOnAxis gibt jedem Raum am Kern den Streifen bis
  // zur Achse, ein Raum mit verwinkeltem Umriss behielt aber manche Kante – eine zweite Wand vor dem Kern (Nutzer 11.12.2026: „die
  // Nebenraumwände in der gleichen Flucht“). Sie rückt auf die Kernachse, die Enden schließen kurze Stücke quer über den Streifen
  const ring0 = lv.cores === lvS.cores ? [] : lvS.cores;
  const ringHit = (s: Seg): Pt | null => {
    if (s.kind !== 'innen') return null;
    for (const c of ring0)
      for (let i = 0; i < c.length; i++) {
        const p = c[i] as Pt, q = c[(i + 1) % c.length] as Pt;
        const da = lineDist(s.a, p, q), db = lineDist(s.b, p, q);
        if (!(da.d < 0.03 && db.d < 0.03 && da.s > -0.01 && da.s < 1.01 && db.s > -0.01 && db.s < 1.01)) continue;
        const L = len(sub(q, p));
        const n: Pt = [-(q[1] - p[1]) / L, (q[0] - p[0]) / L];
        const m: Pt = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
        const inn = pointInRing([m[0] + n[0] * 0.05, m[1] + n[1] * 0.05] as P, c) ? 1 : -1;
        return [n[0] * inn * CORE_WALL, n[1] * inn * CORE_WALL];
      }
    return null;
  };
  if (ring0.length)
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i]!, v = ringHit(s);
      if (!v) continue;
      const a2 = rp([s.a[0] + v[0], s.a[1] + v[1]]), b2 = rp([s.b[0] + v[0], s.b[1] + v[1]]);
      segs.splice(i, 1, { ...s, a: a2, b: b2 }, { ...s, a: s.a, b: a2 }, { ...s, a: s.b, b: b2 });
    }

  // Stücke auf der Außenwand entfallen; Enden an der Außenwand bis zu deren Achse
  // Spiel 30 cm: Hauskanten stehen oft leicht schräg zum Umriss (0,5°), die Raumkante lief dann 19…27 cm vor der Außenwand als eigene
  // Wand mit Schlitz (Nutzer 11.12.2026: „Versprünge, auch die Außenwände“)
  // nur Stücke längs der Außenwand: ein kurzes Querstück (Raumende 50 cm vor der Fassade) liegt auch ganz im Spiel, schließt aber den
  // Raum – ohne es blieb der Raum offen und fiel der Garage zu
  const along = (s: Seg, o: FpModelWall) => { const L = len(sub(s.b, s.a)); return L < 0.3 || Math.abs(cross(sub(s.b, s.a), sub(o.b, o.a))) / (L * len(sub(o.b, o.a))) < 0.5; };
  const onOuter = (s: Seg) => outer.some((o) => { const da = lineDist(s.a, o.a, o.b), db = lineDist(s.b, o.a, o.b); const pad = 0.3 / da.L; return along(s, o) && da.d < o.thickness / 2 + 0.3 && db.d < o.thickness / 2 + 0.3 && da.s > -pad && da.s < 1 + pad && db.s > -pad && db.s < 1 + pad; });
  const snap = (p: Pt, dir: Pt): Pt => {
    for (const o of outer) {
      const q = lineDist(p, o.a, o.b);
      const pad = (o.thickness + 0.1) / q.L;
      if (q.d < o.thickness / 2 + 0.32 && q.d > 1e-4 && q.s > -pad && q.s < 1 + pad && Math.abs(cross(dir, sub(o.b, o.a))) / q.L > 0.3) { const x = hit(p, dir, o.a, o.b); if (x) return x; }
    }
    return p;
  };
  const kept: Seg[] = [];
  for (const s of segs) {
    const u0 = sub(s.b, s.a), L0 = len(u0);
    if (L0 < 0.05 || onOuter(s)) continue;
    const u: Pt = [u0[0] / L0, u0[1] / L0];
    let a = snap(s.a, u), b = snap(s.b, u);
    // kurzes Querstück vor der Außenwand: beide Enden lägen auf demselben Punkt der Achse – nur das wandnahe Ende rückt
    if (len(sub(b, a)) < 0.05) {
      const da = len(sub(a, s.a)), db = len(sub(b, s.b));
      if (da > db) a = s.a; else b = s.b;
    }
    kept.push({ ...s, a, b });
  }
  // Bandwand dicht neben einer Kernwand (Raumkante in Garagenrichtung, Kern in Hausrichtung, unter 1° verdreht: die Kante lief
  // 25…35 cm vor der Kernwand her – doppelte Wand, Nutzer 11.12.2026): über die Länge des Kerns ist die Kernwand die Raumwand, die
  // Stücke davor und dahinter enden an den Kernecken
  {
    const coreEdges = lv.cores.flatMap((c) => c.map((p, i) => [p as Pt, c[(i + 1) % c.length] as Pt] as [Pt, Pt]));
    for (let i = kept.length - 1; i >= 0; i--) {
      const s = kept[i]!;
      if (s.kind !== 'innen' || s.t < WALL) continue;
      const Ls = len(sub(s.b, s.a));
      if (Ls < 1) continue;
      const us: Pt = [(s.b[0] - s.a[0]) / Ls, (s.b[1] - s.a[1]) / Ls];
      for (const [p, q] of coreEdges) {
        const Lc = len(sub(q, p));
        if (Lc < 1 || Math.abs(cross(us, sub(q, p))) / Lc > 0.035) continue;
        // Kernecken längs der Wand
        const tp = dot(us, sub(p, s.a)), tq = dot(us, sub(q, s.a));
        const t0 = Math.min(tp, tq), t1 = Math.max(tp, tq);
        if (t0 < -0.3 || t1 > Ls + 0.3) continue;
        const dp = Math.abs(cross(us, sub(p, s.a))), dq = Math.abs(cross(us, sub(q, s.a)));
        if (Math.max(dp, dq) > 0.45 || Math.max(dp, dq) < 0.03) continue;
        const c0 = tp < tq ? p : q, c1 = tp < tq ? q : p;
        const parts: Seg[] = [];
        if (t0 > 0.3) parts.push({ ...s, a: s.a, b: rp(c0) });
        if (Ls - t1 > 0.3) parts.push({ ...s, a: rp(c1), b: s.b });
        kept.splice(i, 1, ...parts);
        break;
      }
    }
  }
  // Wände fast in einer Flucht (Raumkanten zweier Räume wenige Zentimeter nebeneinander, z. B. Schleuse und Band): die bewegliche
  // rückt auf die Linie der festen bzw. der längeren – sonst zwei Wände mit Schlitz statt einer
  for (const s of kept) {
    if (s.kind !== 'innen') continue;
    const Ls = len(sub(s.b, s.a));
    if (Ls < 0.3) continue;
    for (const o of kept) {
      if (o === s) continue;
      const Lo = len(sub(o.b, o.a));
      if (!(o.kind === 'aussen' || Lo > Ls) || Lo < 0.5) continue;
      if (Math.abs(cross(sub(s.b, s.a), sub(o.b, o.a))) / (Ls * Lo) > 0.03) continue;
      const qa = lineDist(s.a, o.a, o.b), qb = lineDist(s.b, o.a, o.b);
      if (Math.max(qa.d, qb.d) > 0.2 || Math.max(qa.d, qb.d) < 1e-4) continue;
      // überlappend – oder in Verlängerung bis 1,5 m Abstand (Schleuse unter dem Kern: ihre Seitenwand setzt die Kernwand fort, mit der Tür
      // dazwischen; um Zentimeter versetzt gab das links und rechts einen Sprung, Nutzer 12.12.2026)
      const t0 = Math.min(qa.s, qb.s), t1 = Math.max(qa.s, qb.s);
      const gap = t0 > 1 ? (t0 - 1) * Lo : t1 < 0 ? -t1 * Lo : 0;
      if (Math.min(1, t1) - Math.max(0, t0) < 0.1 / Lo && !(gap <= 1.5 && o.kind === 'aussen')) continue;
      const on = (t: number): Pt => rp([o.a[0] + (o.b[0] - o.a[0]) * t, o.a[1] + (o.b[1] - o.a[1]) * t]);
      const a0 = s.a, b0 = s.b;
      s.a = on(qa.s); s.b = on(qb.s);
      // anschließende Wände enden auf der neuen Linie (längs ihrer eigenen Richtung verlängert bzw. gekürzt) – sonst bliebe an der Ecke
      // ein Absatz in der Versatzbreite
      // nur an einer echten Ecke: genau eine weitere Wand endet dort (an Knoten mit mehreren Wänden bliebe sonst eine abgetrennt)
      const at = (q: Pt) => kept.filter((r) => r !== s && (Math.hypot(r.a[0] - q[0], r.a[1] - q[1]) < 1e-3 || Math.hypot(r.b[0] - q[0], r.b[1] - q[1]) < 1e-3)).length;
      const single = new Set([a0, b0].filter((q) => at(q) === 1));
      for (const r of kept) {
        if (r === s) continue;
        for (const [k, far] of [['a', 'b'], ['b', 'a']] as const) {
          const old = Math.hypot(r[k][0] - a0[0], r[k][1] - a0[1]) < 1e-3 ? a0 : Math.hypot(r[k][0] - b0[0], r[k][1] - b0[1]) < 1e-3 ? b0 : null;
          if (!old || !single.has(old)) continue;
          const dir = sub(r[k], r[far]), sd = sub(s.b, s.a);
          // nur querende Wände von Länge (kurze Stummel und Schrägen blieben sonst als neue Kleinfläche stehen)
          if (len(dir) < 0.5 || Math.abs(cross(dir, sd)) / (len(dir) * len(sd)) < 0.85) continue;
          const x = hit(r[far], dir, s.a, s.b);
          if (x && Math.hypot(x[0] - old[0], x[1] - old[1]) < 0.2) r[k] = rp(x);
        }
      }
      break;
    }
  }
  // Endpunkte bis 2 cm zusammenlegen (der Generator liefert Raumkanten, die um Millimeter versetzt aufeinanderliegen – sonst zwei
  // Wände übereinander, die sich gegenseitig blockieren)
  const pool: Pt[] = [];
  const snapPt = (p: Pt): Pt => { const q = pool.find((x) => Math.hypot(x[0] - p[0], x[1] - p[1]) < 0.02); if (q) return q; pool.push(p); return p; };
  for (const s of kept) { s.a = snapPt(s.a); s.b = snapPt(s.b); }
  // … und Enden, die bis 2 cm neben einer anderen Wand liegen, auf deren Linie (sonst Splitterflächen von Millimetern)
  for (const s of kept) for (const k of ['a', 'b'] as const) {
    for (const o of kept) {
      if (o === s) continue;
      const q = lineDist(s[k], o.a, o.b);
      if (q.d > 1e-4 && q.d < 0.02 && q.s > 0.02 / q.L && q.s < 1 - 0.02 / q.L) { s[k] = rp([o.a[0] + (o.b[0] - o.a[0]) * q.s, o.a[1] + (o.b[1] - o.a[1]) * q.s]); break; }
    }
  }
  // gleiche Linien: an den Enden der anderen teilen, doppelte Stücke einmal (feste vor beweglichen, die stärkere)
  const pieces = new Map<string, Seg>();
  for (const s of kept) {
    const L = len(sub(s.b, s.a));
    const cuts = new Set<number>([0, 1]);
    for (const o of kept) {
      if (o === s) continue;
      for (const p of [o.a, o.b]) { const q = lineDist(p, s.a, s.b); if (q.d < 0.02 && q.s > 0.02 / L && q.s < 1 - 0.02 / L) cuts.add(q.s); }
    }
    const ts = [...cuts].sort((x, y) => x - y);
    for (let i = 0; i + 1 < ts.length; i++) {
      const a = rp([s.a[0] + (s.b[0] - s.a[0]) * ts[i]!, s.a[1] + (s.b[1] - s.a[1]) * ts[i]!]);
      const b = rp([s.a[0] + (s.b[0] - s.a[0]) * ts[i + 1]!, s.a[1] + (s.b[1] - s.a[1]) * ts[i + 1]!]);
      if (len(sub(b, a)) < 0.03) continue;
      const k = (p: Pt) => `${Math.round(p[0] * 50)},${Math.round(p[1] * 50)}`;
      const key = [k(a), k(b)].sort().join('|');
      const prev = pieces.get(key);
      if (!prev || (prev.kind === 'innen' && s.kind === 'aussen') || (prev.kind === s.kind && s.t > prev.t)) pieces.set(key, { a, b, t: s.t, kind: s.kind });
    }
  }
  let walls0: FpModelWall[] = [...outer, ...[...pieces.values()].map((s, i): FpModelWall => ({ id: `u${i + 1}`, a: s.a, b: s.b, thickness: s.t, kind: s.kind, tragend: s.kind === 'aussen' }))];
  // frei endende kurze Stücke (Stummel an Kernecken, Nutzer 11.12.2026: „Wände haben viele Versprünge“): ein Ende trifft weder ein
  // anderes Wandende noch eine andere Wand – im UG schließen alle Wände Räume, ein solches Stück ist Rest der Kantenzerlegung
  const pruneStubs = (): boolean => {
   let any = false;
   for (let it = 0; it < 4; it++) {
    const joined = (p: Pt, self: FpModelWall) => walls0.some((o) => o !== self && (Math.hypot(o.a[0] - p[0], o.a[1] - p[1]) < 0.03 || Math.hypot(o.b[0] - p[0], o.b[1] - p[1]) < 0.03 || (() => { const q = lineDist(p, o.a, o.b); return q.d < 0.03 && q.s > -0.01 && q.s < 1.01; })()));
    const stubs = new Set(walls0.filter((w) => !w.id.startsWith('w') && len(sub(w.b, w.a)) < 0.6 && (!joined(w.a, w) || !joined(w.b, w))).map((w) => w.id));
    if (!stubs.size) break;
    walls0 = walls0.filter((w) => !stubs.has(w.id));
    any = true;
   }
   return any;
  };
  pruneStubs();
  // zwei Stücke derselben Art in einer Flucht, deren gemeinsames Ende keine weitere Wand trifft, werden eins (Nutzer 12.12.2026: „Auf
  // den Bildern sieht es immer noch nicht richtig aus“ – ein 4 cm langes Stück an der Kernecke stand mit seiner Gehrung als Spitze vor)
  for (let it = 0; it < 50; it++) {
    const near = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.005;
    let found: [FpModelWall, FpModelWall, Pt] | null = null;
    for (const x of walls0) {
      if (x.id.startsWith('w')) continue;
      for (const y of walls0) {
        if (y === x || y.id.startsWith('w') || y.kind !== x.kind || Math.abs(y.thickness - x.thickness) > 1e-6) continue;
        const p = near(x.b, y.a) || near(x.b, y.b) ? x.b : near(x.a, y.a) || near(x.a, y.b) ? x.a : null;
        if (!p) continue;
        const u = sub(x.b, x.a), v = sub(y.b, y.a);
        if (Math.abs(cross(u, v)) / (len(u) * len(v) || 1) > 0.005) continue;
        const touches = walls0.some((o) => o !== x && o !== y && (near(o.a, p) || near(o.b, p) || (() => { const l = lineDist(p, o.a, o.b); return l.d < 0.01 && l.s > 0 && l.s < 1; })()));
        if (touches) continue;
        found = [x, y, p];
        break;
      }
      if (found) break;
    }
    if (!found) break;
    const [x, y, p] = found;
    const a = near(x.a, p) ? x.b : x.a, b = near(y.a, p) ? y.b : y.a;
    walls0 = walls0.filter((w) => w !== y).map((w) => (w === x ? { ...w, a, b } : w));
  }
  // Innenwände dicht neben einer Außenwand (Raumkante des Bands 20 cm neben der Fassade): der Streifen dazwischen hat keine lichte
  // Fläche, sein Raum fand im Graphen keine Fläche, und der Editor lehnte im ganzen UG jede Änderung ab (Nutzer 11.12.2026: „Wände im
  // UG lassen sich nicht löschen“) – solche Wände entfallen, wenn sie auf ganzer Länge an Außenwänden liegen
  {
    const outer = walls0.filter((w) => w.kind === 'aussen');
    const near = (p: Pt, w: FpModelWall) => outer.some((o) => { const q = lineDist(p, o.a, o.b); return q.d < (o.thickness + w.thickness) / 2 + 0.05 && q.s > -0.02 && q.s < 1.02; });
    const dup = new Set(walls0.filter((w) => w.kind === 'innen' && !w.id.startsWith('w') && len(sub(w.b, w.a)) > 0.6 && [0.1, 0.3, 0.5, 0.7, 0.9].every((k) => near([w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k], w))).map((w) => w.id));
    if (dup.size) { walls0 = walls0.filter((w) => !dup.has(w.id)); pruneStubs(); }
  }
  let { faces } = graphAndFaces(walls0 as never);
  // Splitterflächen (< 0,3 m², z. B. 25-cm-Streifen zwischen Raumkanten des Generators) blieben Löcher ohne Raum und blockierten die
  // Wände daneben: ihre längste Innenwand entfällt, die Fläche gehört dann zum Nachbarraum
  for (let it = 0; it < 8; it++) {
    // auch Streifen ohne lichte Fläche (schmaler als die Wände, z. B. Raumkante 10 cm neben der Außenwand): der Raum darin hatte keine
    // Fläche im Graphen, und der Editor lehnte im ganzen UG jede Änderung ab (Nutzer 11.12.2026: „Wände im UG lassen sich nicht löschen“)
    // … und Keile (mittlere Breite unter 35 cm zwischen den Achsen: zwei Raumkanten wenige Grad verdreht nebeneinander, wo Haus- und
    // Garagenachse nicht gleich laufen) – eine der beiden Wände entfällt
    const thin = (f: Face) => { const a = f.axis as Pt[]; let per = 0; for (let i = 0; i < a.length; i++) per += len(sub(a[(i + 1) % a.length]!, a[i]!)); return per > 0 && (2 * f.area) / per < 0.35; };
    const tiny = faces.filter((f) => f.area > 0 && (f.area < 0.3 || !f.clear?.length || thin(f)) && pointInRing(faceSeed(f) as P, outlineRing));
    const drop = new Set<string>();
    for (const f of tiny) {
      // Kernwände und Wände fremder Räume bleiben (sonst fiel die lange Kernwand neben einem Eckzwickel weg)
      const w = walls0.filter((x) => f.wallIds.includes(x.id) && !x.id.startsWith('w') && x.kind !== 'aussen' && !drop.has(x.id)).sort((x, y) => len(sub(y.b, y.a)) - len(sub(x.b, x.a)))[0];
      if (w) drop.add(w.id);
    }
    if (!drop.size) break;
    walls0 = walls0.filter((w) => !drop.has(w.id));
    pruneStubs();
    ({ faces } = graphAndFaces(walls0 as never));
  }

  // Wände, die nichts trennen (Nutzer 11.12.2026: „Vor- und Rücksprünge“): auf beiden Seiten dieselbe Fläche – Stummel an Kernecken
  // und Reste der Kantenzerlegung, die als Wandknubbel in den Raum ragten
  for (let it = 0; it < 4; it++) {
    // an mehreren Stellen und in zwei Abständen geprüft: mit halber Wandstärke Abstand allein lag der Punkt an einer spitzen Ecke
    // schon hinter der Nachbarwand, und eine Wand, die den Raum schließt, galt als überflüssig
    const side = (w: FpModelWall, sgn: 1 | -1, k: number, off: number) => {
      const d = sub(w.b, w.a), L = len(d) || 1;
      const m: Pt = [w.a[0] + d[0] * k - (d[1] / L) * sgn * off, w.a[1] + d[1] * k + (d[0] / L) * sgn * off];
      // kleinste Fläche: Kern und Schleuse stehen als Insel in der Garagenfläche, deren Umriss sie mit umfasst
      return faces.filter((f) => f.area > 0 && f.wallIds.includes(w.id) && pointInRing(m as P, f.axis as never)).sort((x, y) => x.area - y.area)[0];
    };
    const same = (w: FpModelWall) => [0.3, 0.5, 0.7].every((k) => [0.06, w.thickness / 2 + 0.05].every((off) => { const l = side(w, 1, k, off), r = side(w, -1, k, off); return !!l && l === r; }));
    // Wand ohne Raum auf beiden Seiten (Nutzer 13.12.2026: „merkwürdige Wandfetzen“): ein Keil des Restbodens längs einer schrägen
    // Außenwand liegt größtenteils in der Wand, seine Innenkante blieb als freie Wand mit Zacke an der Ecke stehen
    const roomFace = (f: Face | undefined) => !!f && f.area >= 0.3 && pointInRing(faceSeed(f) as P, outlineRing);
    const noRoom = (w: FpModelWall) => [0.25, 0.5, 0.75].every((k) => [1, -1].every((sg) => !roomFace(side(w, sg as 1 | -1, k, w.thickness / 2 + 0.05))));
    const idle = new Set(walls0.filter((w) => !w.id.startsWith('w') && w.kind === 'innen' && (same(w) || noRoom(w))).map((w) => w.id));
    if (!idle.size) break;
    walls0 = walls0.filter((w) => !idle.has(w.id));
    pruneStubs();
    ({ faces } = graphAndFaces(walls0 as never));
  }

  // Räume je Fläche: eigener UG-Raum, Kern (Treppenraum), fremder Raum (fest, ohne Einheit) oder Tiefgarage
  type Kind = 'own' | 'core' | 'other' | 'garage';
  type R = { f: Face; seed: Pt; kind: Kind; t?: (typeof TYPE)[string]; no?: number };
  const rs: R[] = [];
  for (const f of faces) {
    if (f.area < 0.3) continue;
    const seed = faceSeed(f) as Pt;
    if (!pointInRing(seed as P, outlineRing)) continue;
    const o = own.find((r) => pointInRing(seed as P, r.ring));
    if (o) { rs.push({ f, seed, kind: 'own', t: TYPE[o.kind]!, ...(o.no !== undefined ? { no: o.no } : {}) }); continue; }
    if (lv.cores.some((c) => pointInRing(seed as P, c))) { rs.push({ f, seed, kind: 'core' }); continue; }
    const x = lv.otherRooms.find((r) => pointInRing(seed as P, r.ring));
    if (x) { rs.push({ f, seed, kind: 'other', t: TYPE[x.kind] }); continue; }
    rs.push({ f, seed, kind: 'garage' });
  }
  // Ebenen nur mit Garage (2. UG und tiefer) sind auch bearbeitbar – dort gibt es nur die Garage selbst
  if (!rs.some((r) => r.kind === 'own' || r.kind === 'garage')) return null;
  const unitKey = (r: R): keyof typeof UNIT_NAME | null => (r.kind === 'garage' ? 'garage' : r.kind === 'own' ? r.t!.unit : null);
  const keys = (['garage', 'rooms', 'airlock'] as const).filter((k) => rs.some((r) => unitKey(r) === k));
  const unitNo = (k: keyof typeof UNIT_NAME) => keys.indexOf(k) + 1;

  const rooms: FpModelRoom[] = [];
  const roomOf = new Map<R, string>();
  rs.forEach((r, i) => {
    const id = `r${i + 1}`;
    roomOf.set(r, id);
    const uk = unitKey(r);
    rooms.push({ id, type: r.kind === 'garage' ? 'GARAGE' : r.kind === 'core' ? 'LANDING' : r.t?.type ?? 'NEBENRAUM', unitId: uk ? `u${unitNo(uk)}` : null, wallIds: r.f.wallIds, at: rp(r.seed), areaM2: Math.round(r.f.area * 1000) / 1000 });
  });
  const pip = (p: Pt, ring: readonly Pt[]) => pointInRing(p as P, ring as never);
  const faceSide = (w: FpModelWall, side: 1 | -1): R | undefined => {
    const d = sub(w.b, w.a), L = len(d) || 1;
    const m: Pt = [(w.a[0] + w.b[0]) / 2 - (d[1] / L) * side * (w.thickness / 2 + 0.05), (w.a[1] + w.b[1]) / 2 + (d[0] / L) * side * (w.thickness / 2 + 0.05)];
    // kleinste Fläche: ein frei stehender Kern mit Schleuse liegt als Insel im Umriss der Garagenfläche
    return rs.filter((r) => r.f.wallIds.includes(w.id) && pip(m, r.f.axis as Pt[])).sort((x, y) => x.f.area - y.f.area)[0];
  };
  const walls: FpModelWall[] = walls0.map((w) => {
    const L = faceSide(w, 1), Rr = faceSide(w, -1);
    const lu = L ? rooms.find((x) => x.id === roomOf.get(L))?.unitId : undefined, ru = Rr ? rooms.find((x) => x.id === roomOf.get(Rr))?.unitId : undefined;
    const kind = w.kind === 'innen' && lu && ru && lu !== ru ? 'trenn' : w.kind;
    const unitId = w.kind === 'innen' && lu && lu === ru ? lu : undefined;
    return { ...w, kind, ...(L ? { roomLeft: roomOf.get(L)! } : {}), ...(Rr ? { roomRight: roomOf.get(Rr)! } : {}), ...(unitId ? { unitId } : {}) };
  });

  // Türen der eigenen Räume (Kellerabteile ohne Tür, wie im UG-Blatt)
  const doors: FpModelDoor[] = [];
  for (const r of own) {
    if (r.kind === 'cellar') continue;
    for (const dr of r.doors ?? []) {
      const a = dr.at[0] as Pt, b = dr.at[1] as Pt;
      const mid: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const width = len(sub(b, a));
      if (width < 0.5) continue;
      const w = walls.filter((x) => x.thickness > 0).map((x) => ({ x, q: lineDist(mid, x.a, x.b) })).filter(({ x, q }) => q.d < x.thickness / 2 + 0.15 && q.s > 0 && q.s < 1 && Math.abs(cross(sub(b, a), sub(x.b, x.a))) / (width * q.L) < 0.1).sort((p, q) => p.q.d - q.q.d)[0];
      if (!w) continue;
      const t = w.q.s * w.q.L;
      if (doors.some((d) => d.wallId === w.x.id && Math.abs(d.t - t) < width)) continue;
      const into = rs.find((x) => x.kind === 'own' && pointInRing(x.seed as P, r.ring));
      doors.push({
        id: `t${doors.length + 1}`, wallId: w.x.id, t: r4(t), width: r4(width + 0.075), height: 2.135, clearWidth: r4(width), clearHeight: 2.06,
        hinge: 'a', swing: 'in', swingInto: into ? roomOf.get(into)! : null, kind: w.x.kind === 'aussen' ? 'treppenhaus' : 'innen',
        rooms: [w.x.roomLeft ?? null, w.x.roomRight ?? null]
      });
    }
  }

  // Stellplätze als Bauteile (Nutzer 10.12.2026: „Stellplätze angehen“): je Platz ein Möbel der Art STELLPLATZ im Garagenraum –
  // Rückseite = erste Kante des Platzes, Tiefe in den Platz; Bezug die nächste Wand (Lage längs, Abstand quer). So verschiebt, dreht und
  // löscht der Editor sie wie Möbel; ihr Umriss ist die Zeichnung (Art furniture, Kennung des Platzes).
  const furniture: FpModelFurniture[] = [];
  // Der Generator legt die Plätze bis an den Umriss (Außenkante) und an Räume heran bzw. halb unter sie; im Modell stehen Möbel vor
  // der Wandfläche. Plätze, die in die Außenwand oder in Räume, Kerne und ihre Wände ragen, rücken längs oder quer um das Nötigste
  // ab (höchstens 1 m); geht das nicht, entfallen sie (Browserprüfung 10.12.: nach einer Wandverschiebung meldete die Prüfung
  // MOEBEL-AUSSERHALB für jeden Platz an der Außenwand und an den Nebenräumen)
  const inner = inset(outlineRing, wallT - 0.02);
  const bbox = (r: readonly Pt[]) => r.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[0]), Math.max(b[3], q[1])], [Infinity, Infinity, -Infinity, -Infinity]);
  const blockers = [
    ...lv.cores.map((r) => ({ r, t: CORE_WALL })),
    ...own.map((r) => ({ r: r.ring, t: r.kind === 'cellar' ? CELLAR_WALL : WALL })),
    ...lv.otherRooms.filter((r) => r.kind !== 'storage' && r.kind !== 'installation').map((r) => ({ r: r.ring, t: WALL })),
    // Rampe: kein Platz darunter (Platzliste eines älteren Rampenstands, Nutzer 13.12.2026: „sonst welche von der Rampe verdeckt“)
    ...lv.garages.flatMap((g) => (g.ramp && g.ramp.length >= 3 ? [{ r: g.ramp as Pt[], t: 0.04 }] : [])),
    // Bogen einer gebogenen Rampe: je Bogenschritt ein Viereck (konvex für den Versatz)
    ...lv.garages.flatMap((g) => (g.bend ? bendQuads(g.bend).map((r) => ({ r: r as Pt[], t: 0.04 })) : []))
  ].map(({ r, t }) => { const ring = inset(r, -(t / 2 - 0.02)); return { ring, bb: bbox(ring) }; });
  const poly = (q: readonly Pt[]): Polygon => [[...q.map((c) => [c[0], c[1]] as [number, number]), [q[0]![0], q[0]![1]]]];
  const areaMP = (mp: ReturnType<typeof polygonClipping.intersection>) => mp.reduce((s, pg) => s + pg.reduce((t, ring, i) => t + (i ? -1 : 1) * Math.abs(area2(ring)), 0), 0);
  // polygon-clipping scheitert selten an Rundung („Unable to complete output ring“): dann zählt jede Ecke im Hindernis als Überlappung
  const cut = (q: readonly Pt[], r: readonly Pt[], none: number): number => { try { return areaMP(polygonClipping.intersection(poly(q), poly(r))); } catch { return none; } };
  const overlap = (q: readonly Pt[]): number => {
    const bb = bbox(q);
    let o = q.every((c) => pip(c, inner)) ? 0 : Math.max(0, Math.abs(area2(q)) - cut(q, inner, 0));
    for (const k of blockers) {
      if (k.bb[0] > bb[2] || k.bb[2] < bb[0] || k.bb[1] > bb[3] || k.bb[3] < bb[1]) continue;
      o += cut(q, k.ring, q.some((c) => pip(c, k.ring)) ? 1 : 0);
    }
    return o;
  };
  const OK_M2 = 0.01;
  // zusätzlich jede Ecke frei: eine schräg stehende Platzecke ragt sonst bei winziger Fläche über das Spiel der Prüfung (3 cm) hinaus
  const fits = (q: readonly Pt[]) => overlap(q) <= OK_M2 && q.every((c) => pip(c, inner)) && !blockers.some((k) => q.some((c) => pip(c, k.ring)));
  const placeSpot = (q: Pt[]): Pt[] | null => {
    if (fits(q)) return q;
    const e1 = sub(q[1]!, q[0]!), e2 = sub(q[2]!, q[1]!);
    const dirs = [e1, e2].map((e) => { const l = len(e) || 1; return [e[0] / l, e[1] / l] as Pt; }).flatMap((u) => [u, [-u[0], -u[1]] as Pt]);
    for (let k = 1; k <= 50; k++) {
      for (const u of dirs) {
        const moved = q.map((c) => [c[0] + u[0] * k * 0.02, c[1] + u[1] * k * 0.02] as Pt);
        if (fits(moved)) return moved;
      }
    }
    return null;
  };
  const spotDraw: FpDraw[] = [];
  const roomRings = [...lv.rooms, ...lv.otherRooms].filter((r) => r.kind !== 'storage' && r.kind !== 'installation').map((r) => r.ring);
  const garageRooms = rs.filter((r) => r.kind === 'garage');
  if (fixedSpots) for (const sp of fixedSpots) spotDraw.push({ s: 'furniture', k: 'poly', p: sp.map(([x, y]) => ({ x: r4(x), y: r4(y) })) });
  for (const g of fixedSpots ? [] : lv.garages) {
    for (const sp0 of g.spots) {
      if (sp0.length !== 4) continue;
      const c0: Pt = [sp0.reduce((a, q) => a + q[0], 0) / 4, sp0.reduce((a, q) => a + q[1], 0) / 4];
      if (roomRings.some((r) => pointInRing(c0 as P, r))) continue;
      const sp = placeSpot(sp0 as Pt[]);
      if (!sp) continue;
      const c: Pt = [sp.reduce((a, q) => a + q[0], 0) / 4, sp.reduce((a, q) => a + q[1], 0) / 4];
      const host = garageRooms.find((r) => pip(c, r.f.axis as Pt[]));
      if (!host) continue;
      // Kante p0→p1 als Rückseite, Tiefe nach links in den Platz (sonst die Kante umgekehrt)
      let p0 = sp[0] as Pt, p1 = sp[1] as Pt;
      const e = sub(p1, p0), w = len(e);
      if (w < 1) continue;
      const nl: Pt = [-e[1] / w, e[0] / w];
      if (dot(nl, sub(c, p0)) < 0) [p0, p1] = [p1, p0];
      // Tiefe senkrecht zur Rückseite, bei schräg beschnittenen Plätzen (Trapez am schiefen Umriss) die kleinere: das Möbel ist
      // ein Rechteck und ragte sonst über die schräge Kante durch die Wand (MOEBEL-AUSSERHALB nach jeder Bearbeitung)
      const nIn: Pt = dot(nl, sub(c, sp[0] as Pt)) < 0 ? [-nl[0], -nl[1]] : nl;
      const d = Math.min(...[sp[2]!, sp[3]!].map((q) => dot(nIn, sub(q as Pt, p0))));
      if (d < 3) continue;
      const rect: Pt[] = [p0, p1, [p1[0] + nIn[0] * d, p1[1] + nIn[1] * d], [p0[0] + nIn[0] * d, p0[1] + nIn[1] * d]];
      const back: Pt = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
      const ref = walls.filter((x) => x.thickness > 0).map((x) => ({ x, q: lineDist(back, x.a, x.b) })).sort((a, b) => a.q.d - b.q.d)[0];
      if (!ref) continue;
      const ax = sub(ref.x.b, ref.x.a), L = len(ax) || 1, ex = ax[0] / L, ey = ax[1] / L;
      const rel = sub(back, ref.x.a);
      // Kennung aus der Lage des Generatorplatzes (Dezimeter): bleibt stabil, wenn andere Plätze entfallen oder abrücken – gespeicherte
      // Bearbeitungen treffen denselben Platz
      const dm = (x: number) => (x < 0 ? `m${Math.round(-x * 10)}` : `${Math.round(x * 10)}`);
      let id = `p${dm(c0[0])}_${dm(c0[1])}`;
      while (furniture.some((f) => f.id === id)) id += 'x';
      furniture.push({ id, type: 'STELLPLATZ', roomId: roomOf.get(host)!, refWallId: ref.x.id, t: r4(rel[0] * ex + rel[1] * ey), offset: r4(-rel[0] * ey + rel[1] * ex), rotation: r4((Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180) / Math.PI), w: r4(w), d: r4(d) });
      spotDraw.push({ s: 'furniture', k: 'poly', p: rect.map(([x, y]) => ({ x: r4(x), y: r4(y) })), e: id });
    }
  }
  const model: FpModel = { frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } }, walls, doors, windows: [], openings: [], furniture, balconies: [], rooms, wallsFromModel: true };
  const ring = (r: readonly Pt[]): PtM[] => r.map((p) => ({ x: r4(p[0]), y: r4(p[1]) }));
  const units: FpUnit[] = keys.map((k) => {
    const mine = rs.filter((r) => unitKey(r) === k);
    let outline: Pt[] = mine.reduce((a, b) => (b.f.area > a.f.area ? b : a)).f.axis as Pt[];
    try {
      const u = polygonClipping.union(...(mine.map((r) => [(r.f.axis as Pt[]).map((p) => [p[0], p[1]] as [number, number])]) as [Polygon, ...Polygon[]]));
      const best = u.map((pg) => pg[0]!).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)))[0];
      if (best && best.length >= 4) outline = best.slice(0, -1) as Pt[];
    } catch { /* Rückfall: größte Fläche */ }
    const fr = mine.map((r) => ({ type: rooms.find((x) => x.id === roomOf.get(r))!.type, label: r.kind === 'garage' ? 'Tiefgarage' : r.no !== undefined ? `${r.t!.label} ${r.no}` : r.t!.label, areaM2: Math.round(r.f.area * 100) / 100, polygon: ring((r.f.clear.length ? r.f.clear : r.f.axis) as Pt[]) }));
    return { index: unitNo(k), unitType: '1Zi' as const, name: UNIT_NAME[k], woflvM2: Math.round(fr.reduce((s, r) => s + r.areaM2, 0) * 100) / 100, persons: 0, polygon: ring(outline), rooms: fr, freisitze: [] };
  });
  const drawing: FpDraw[] = [...lv.coreDraw.map((c) => ({ s: c.style as FpDrawStyle, k: c.kind, p: c.pts.map(([x, y]) => ({ x, y })) })), ...spotDraw];
  return {
    key: derivedKey(`ug:${lv.level}`, model),
    rank: 1,
    aborted: false,
    outline: ring(outlineRing as Pt[]),
    units,
    walls: [],
    doors: [],
    windows: [],
    cores: [],
    shafts: lv.shafts.map((r) => ring(r as Pt[])),
    circulation: [],
    drawing,
    metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} },
    grade: 'A',
    findings: [],
    conform: true,
    model: [model]
  };
}

/** UG-Varianten eines Gebäudes (je bearbeitbarer Ebene eine, Abschnittsnummer UG_BLOCK + Ebene − 1) */
export function basementVariants(levels: readonly BasementLevel[], wallT: number): { blockIndex: number; level: number; variant: FpVariant }[] {
  const out: { blockIndex: number; level: number; variant: FpVariant }[] = [];
  for (const lv of levels) {
    const v = basementVariant(lv, wallT);
    if (v) out.push({ blockIndex: UG_BLOCK + lv.level - 1, level: lv.level, variant: v });
  }
  return out;
}

/**
 * UG eines Gebäudes als bearbeitbarer Grundriss auf Ebene `level` (1 = 1. UG): UG-Ebene und Variante; null, wenn sich die Ebene nicht
 * als Grundriss bearbeiten lässt (dann zeigt der Arbeitsbereich das UG-Blatt)
 */
export function basementPlansOf(
  b: BuildingObject,
  objects: readonly PlotraObject[],
  plansOf: (o: BuildingObject) => readonly { blockIndex: number; variant: FpVariant }[],
  level: number,
  fixedSpots?: (lv: BasementLevel) => readonly Ring[] | null
): { lv: BasementLevel; variants: { blockIndex: number; variant: FpVariant }[] } | null {
  if (level < 1) return null;
  const plans = plansWithCoreMoves(plansOf(b));
  const bp = basementPlan(b, objects, plans, plansOf);
  const lv = bp?.levels.find((l) => l.level === level);
  if (!lv) return null;
  const v = basementVariant(lv, outerWallThickness(plans), fixedSpots?.(lv));
  return v ? { lv, variants: [{ blockIndex: UG_BLOCK + level - 1, variant: v }] } : null;
}
