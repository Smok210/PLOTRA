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
  return { ...lv, cores: axes as Ring[], rooms, otherRooms, coreDraw: lv.coreDraw.filter((c) => c.style !== 'wallCore' || !onAxis(centre(c.pts))) };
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
export function straighten(r: readonly (readonly number[])[], tol: number): Ring {
  let ls = linesOf(r);
  for (let it = 0; it < 40 && ls.length > 4; it++) {
    let done = true;
    for (let j = 0; j < ls.length; j++) {
      const a = ls[(j - 1 + ls.length) % ls.length]!, e = ls[j]!, b = ls[(j + 1) % ls.length]!;
      if (e.L >= tol || Math.abs(cross(a.u, b.u)) > 0.03 || dot(a.u, b.u) < 0) continue;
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
  const outline = lv.outline.map((r) => straighten(r, GAP_MAX));
  const targets: Ln[] = [...outline.flatMap((r) => linesOf(r)), ...lv.cores.flatMap((r) => linesOf(r))];
  const snapRing = (r: Ring): Ring => {
    const ls = linesOf(straighten(r, GAP_MAX)).map((l) => ({ ...l }));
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
      if (best !== null) l.p = [l.p[0] + nOut[0] * best, l.p[1] + nOut[1] * best];
    }
    const pts = ringOf(ls);
    if (!pts) return r;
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
  const onOuter = (s: Seg) => outer.some((o) => { const da = lineDist(s.a, o.a, o.b), db = lineDist(s.b, o.a, o.b); const pad = 0.3 / da.L; return da.d < o.thickness / 2 + 0.3 && db.d < o.thickness / 2 + 0.3 && da.s > -pad && da.s < 1 + pad && db.s > -pad && db.s < 1 + pad; });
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
    kept.push({ ...s, a: snap(s.a, u), b: snap(s.b, u) });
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
  for (let it = 0; it < 4; it++) {
    const joined = (p: Pt, self: FpModelWall) => walls0.some((o) => o !== self && (Math.hypot(o.a[0] - p[0], o.a[1] - p[1]) < 0.03 || Math.hypot(o.b[0] - p[0], o.b[1] - p[1]) < 0.03 || (() => { const q = lineDist(p, o.a, o.b); return q.d < 0.03 && q.s > -0.01 && q.s < 1.01; })()));
    const stubs = new Set(walls0.filter((w) => !w.id.startsWith('w') && len(sub(w.b, w.a)) < 0.6 && (!joined(w.a, w) || !joined(w.b, w))).map((w) => w.id));
    if (!stubs.size) break;
    walls0 = walls0.filter((w) => !stubs.has(w.id));
  }
  // Innenwände dicht neben einer Außenwand (Raumkante des Bands 20 cm neben der Fassade): der Streifen dazwischen hat keine lichte
  // Fläche, sein Raum fand im Graphen keine Fläche, und der Editor lehnte im ganzen UG jede Änderung ab (Nutzer 11.12.2026: „Wände im
  // UG lassen sich nicht löschen“) – solche Wände entfallen, wenn sie auf ganzer Länge an Außenwänden liegen
  {
    const outer = walls0.filter((w) => w.kind === 'aussen');
    const near = (p: Pt, w: FpModelWall) => outer.some((o) => { const q = lineDist(p, o.a, o.b); return q.d < (o.thickness + w.thickness) / 2 + 0.05 && q.s > -0.02 && q.s < 1.02; });
    const dup = new Set(walls0.filter((w) => w.kind === 'innen' && !w.id.startsWith('w') && len(sub(w.b, w.a)) > 0.6 && [0.1, 0.3, 0.5, 0.7, 0.9].every((k) => near([w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k], w))).map((w) => w.id));
    if (dup.size) walls0 = walls0.filter((w) => !dup.has(w.id));
  }
  let { faces } = graphAndFaces(walls0 as never);
  // Splitterflächen (< 0,3 m², z. B. 25-cm-Streifen zwischen Raumkanten des Generators) blieben Löcher ohne Raum und blockierten die
  // Wände daneben: ihre längste Innenwand entfällt, die Fläche gehört dann zum Nachbarraum
  for (let it = 0; it < 8; it++) {
    // auch Streifen ohne lichte Fläche (schmaler als die Wände, z. B. Raumkante 10 cm neben der Außenwand): der Raum darin hatte keine
    // Fläche im Graphen, und der Editor lehnte im ganzen UG jede Änderung ab (Nutzer 11.12.2026: „Wände im UG lassen sich nicht löschen“)
    const tiny = faces.filter((f) => f.area > 0 && (f.area < 0.3 || !f.clear?.length) && pointInRing(faceSeed(f) as P, outlineRing));
    const drop = new Set<string>();
    for (const f of tiny) {
      // Kernwände und Wände fremder Räume bleiben (sonst fiel die lange Kernwand neben einem Eckzwickel weg)
      const w = walls0.filter((x) => f.wallIds.includes(x.id) && !x.id.startsWith('w') && x.kind !== 'aussen' && !drop.has(x.id)).sort((x, y) => len(sub(y.b, y.a)) - len(sub(x.b, x.a)))[0];
      if (w) drop.add(w.id);
    }
    if (!drop.size) break;
    walls0 = walls0.filter((w) => !drop.has(w.id));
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
    return rs.find((r) => r.f.wallIds.includes(w.id) && pip(m, r.f.axis as Pt[]));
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
    ...lv.otherRooms.filter((r) => r.kind !== 'storage' && r.kind !== 'installation').map((r) => ({ r: r.ring, t: WALL }))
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
  const plans = plansOf(b);
  const bp = basementPlan(b, objects, plans, plansOf);
  const lv = bp?.levels.find((l) => l.level === level);
  if (!lv) return null;
  const v = basementVariant(lv, outerWallThickness(plans), fixedSpots?.(lv));
  return v ? { lv, variants: [{ blockIndex: UG_BLOCK + level - 1, variant: v }] } : null;
}
