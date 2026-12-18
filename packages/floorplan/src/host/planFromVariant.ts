/**
 * Muster aus Plan, Stufe 3 (Dok. 131): eine Wohnung eines ausgelieferten bzw. im Editor bearbeiteten Grundrisses (FloorPlanVariantDTO,
 * gebäudelokale Meter) als Skizze im Musterrahmen (mm, Tagseite S bei y = 0, Nachtseite N) samt Feld (Prüfstand-Spec).
 *
 *  1. Rahmen: die Wohnung wird auf ihre Achsen gedreht (längste Kante), auf (0, 0) geschoben und so um 90° gewendet, dass die
 *     Fassade mit den meisten Schlafräumen oben liegt (N). Schräge Wohnungen (nicht rechtwinklig) gehen nicht.
 *  2. Räume: Nettopolygone → Rechtecke → auf die Wandachsen (Innenwände, Wohnungsgrenze) geschoben, damit sie das Feld lückenlos
 *     teilen wie im Generator.
 *  3. Kennungen wie die Vorlagen (d, fl, k+e+w, s, z1 …, b, wc, a, hwr, f) aus Raumart und Beschriftung (Wohnen/Kochen/Essen).
 *  4. Türen, Durchgänge (Nachbarräume ohne Wand dazwischen), Eingang, Freisitz und Schacht als Absichten; Türbreiten für Ebene 4.
 *  5. Feld: Fassaden, Nachbarn und Kern je Seite aus den Wänden an der Wohnungsgrenze, Eingang, Schächte, Kerbe; Feldart daraus.
 * Möbel (Ebene 5) noch nicht: sie hängen im Bauteilmodell an Wandrahmen.
 */
import type { DoorIntent, Rect, RoomType, SlotKind, Typology, UnitTypeKey } from '@/model';
import type { BenchVariant, Spec } from '@/gen/unit/library/derivability';
import type { FloorPlanVariantDTO } from './dto';
import type { PtM } from './adapter';
import { patternFromSketch, type PlanSketch, type SketchDoor } from './planPatterns';

type Side = 'S' | 'N' | 'W' | 'E';
type P = { x: number; y: number };

/** Feldart → Typologie (erste der Prüfstand-Tabelle derivability TYPOLOGIES_OF) */
const TYPOLOGY_OF: Readonly<Record<BenchVariant, Typology>> = {
  dual: 'Zweispaenner',
  laubengang: 'Laubengang',
  single: 'Mittelgang',
  'single-rand': 'Mittelgang',
  'single-flur': 'Vierspaenner',
  corner: 'Punkthaus',
  head: 'Zweispaenner',
  'L-dual': 'Zweispaenner',
  'L-head': 'Zweispaenner',
  'L-corner': 'Punkthaus',
  'L-single': 'Mittelgang',
};
const SLOT_OF: Readonly<Record<BenchVariant, SlotKind>> = {
  dual: 'dual',
  laubengang: 'dual',
  single: 'single',
  'single-rand': 'single',
  'single-flur': 'single',
  corner: 'corner',
  head: 'head',
  'L-dual': 'L',
  'L-head': 'L',
  'L-corner': 'L',
  'L-single': 'L',
};
/** Knoten der Vorlagen je Wohnungstyp (rules.json unitTemplates, ohne ext) */
const TEMPLATE_TAGS: Readonly<Record<UnitTypeKey, readonly string[]>> = {
  '1Zi': ['d', 'w', 'k', 'b', 'a', 'f'],
  '2Zi': ['d', 'w', 'e', 'k', 's', 'b', 'a', 'f'],
  '3Zi': ['d', 'fl', 'w', 'e', 'k', 's', 'z1', 'b', 'a', 'f'],
  '4Zi': ['d', 'fl', 'w', 'e', 'k', 's', 'z1', 'z2', 'b', 'wc', 'a', 'f'],
  '5Zi': ['d', 'fl', 'w', 'e', 'k', 's', 'z1', 'z2', 'z3', 'b', 'wc', 'b2', 'a', 'f'],
};
const WET: ReadonlySet<string> = new Set(['BAD', 'WC', 'KUECHE', 'WOHNKUECHE', 'KOCHNISCHE']);
const NIGHT: ReadonlySet<string> = new Set(['SCHLAFEN', 'ZIMMER']);
/** Kanten näher als das gelten als eine Achse (Nettofläche: halbe Wanddicke + Putz) */
const SNAP_MM = 220;
const OPEN_MIN_MM = 900;
/** schmalere Reststücke nach dem Einrasten fallen weg (die Skizze füllt die Zelle mit dem Nachbarraum) */
const SLIVER_MM = 300;
/** Stufe eines Raums, schmaler als ein Durchgang: geht an den Nachbarraum (cedeStrips) */
const STEP_MM = 500;

export interface PlanUnitField {
  variant: BenchVariant;
  spec: Spec;
  /** Achsfläche der Wohnung (m²) als Zielfläche des Feldes */
  targetM2: number;
}
export interface PlanUnitSketch {
  ok: boolean;
  errors: string[];
  sketch: PlanSketch | null;
  field: PlanUnitField | null;
}

/* ---------------- Rahmen ---------------- */

interface Frame {
  /** gebäudelokale Meter → Musterrahmen (mm) */
  pt(p: PtM): P;
  W: number;
  D: number;
}

function frameOf(poly: readonly PtM[], theta: number, quarter: number, mirror = false): Frame {
  const a = -theta - (quarter * Math.PI) / 2;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const rot = (p: PtM): P => ({ x: (p.x * c - p.y * s) * 1000, y: (p.x * s + p.y * c) * 1000 });
  const ps = poly.map(rot);
  const x0 = Math.min(...ps.map((p) => p.x));
  const y0 = Math.min(...ps.map((p) => p.y));
  const r5 = (v: number) => Math.round(v / 5) * 5;
  const W = r5(Math.max(...ps.map((p) => p.x)) - x0);
  const pt = (p: PtM): P => {
    const q = rot(p);
    const x = r5(q.x - x0);
    return { x: mirror ? W - x : x, y: r5(q.y - y0) };
  };
  return { pt, W, D: r5(Math.max(...ps.map((p) => p.y)) - y0) };
}

/** Richtung der längsten Kante (rad, 0…π/2) */
function mainAngle(poly: readonly PtM[]): number {
  let best = 0;
  let len = -1;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > len) {
      len = l;
      best = Math.atan2(b.y - a.y, b.x - a.x);
    }
  }
  const q = Math.PI / 2;
  return ((best % q) + q) % q;
}

/* ---------------- Rechtecke ---------------- */

const inside = (poly: readonly P[], x: number, y: number): boolean => {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
};

/**
 * Schmale Stufe eines Raums (dünner als STEP_MM, schmaler als ein Durchgang – meist Wanddicke zwischen zwei Achsen) an den Raum auf ihrer anderen Langseite
 * abgeben: sonst wird sie im Muster ein Teilstück unter der Mindestbreite, oder ihr Raum zerfällt in schmale Spalten
 * (Lang Whg. 1: Wohnküche mit 17,5 cm Stufe zur Diele – die Diele übernimmt sie, die Wohnküche bleibt ein Rechteck).
 */
function cedeStrips(rooms: { rects: Rect[]; area: number }[]): void {
  const cover = (rs: readonly Rect[], x: number, y: number) => rs.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1);
  const regrid = (rs: readonly Rect[]): Rect[] => rectsOf((x, y) => cover(rs, x, y), rs.flatMap((q) => [q.x0, q.x1]), rs.flatMap((q) => [q.y0, q.y1]));
  // eine abgegebene Stufe geht nicht zurück (Lang15 Whg. 1: Diele und Wohnküche reichten dieselbe 17,5 cm Stufe hin und her)
  const given: Rect[] = [];
  const inGiven = (q: Rect) => given.some((g) => q.x0 >= g.x0 && q.x1 <= g.x1 && q.y0 >= g.y0 && q.y1 <= g.y1);
  for (let pass = 0; pass < 2; pass++) {
    for (const r of rooms) {
      for (const horiz of [true, false]) {
        const pieces = horiz
          ? regrid(r.rects)
          : rectsOf((y, x) => cover(r.rects, x, y), r.rects.flatMap((q) => [q.y0, q.y1]), r.rects.flatMap((q) => [q.x0, q.x1])).map((q) => ({ x0: q.y0, y0: q.x0, x1: q.y1, y1: q.x1 }));
        if (pieces.length < 2) continue;
        for (const q of pieces) {
          const thin = horiz ? q.y1 - q.y0 : q.x1 - q.x0;
          const long = horiz ? q.x1 - q.x0 : q.y1 - q.y0;
          if (thin >= STEP_MM || long < 2 * SLIVER_MM || inGiven(q)) continue;
          // die eigene Seite (der Raum setzt sich dort fort) und die andere Seite
          const mid = horiz ? (q.x0 + q.x1) / 2 : (q.y0 + q.y1) / 2;
          const at = (side: 0 | 1) => (horiz ? { x: mid, y: side ? q.y1 + 1 : q.y0 - 1 } : { x: side ? q.x1 + 1 : q.x0 - 1, y: mid });
          for (const side of [0, 1] as const) {
            const own = at(side === 0 ? 1 : 0);
            if (!cover(r.rects, own.x, own.y)) continue;
            const o = at(side);
            const other = rooms.find((x) => x !== r && cover(x.rects, o.x, o.y));
            if (!other) continue;
            // die andere Seite muss die ganze Langseite der Stufe berühren
            const n = 8;
            let full = true;
            for (let k = 1; k < n; k++) {
              const t = horiz ? q.x0 + ((q.x1 - q.x0) * k) / n : q.y0 + ((q.y1 - q.y0) * k) / n;
              const p = horiz ? { x: t, y: o.y } : { x: o.x, y: t };
              if (!cover(other.rects, p.x, p.y)) full = false;
            }
            if (!full) continue;
            r.rects = regrid(r.rects.flatMap((x) => minus(x, q)));
            other.rects = regrid([...other.rects, q]);
            given.push(q);
            r.area = areaOf(r.rects);
            other.area = areaOf(other.rects);
            break;
          }
        }
      }
    }
  }
}

/** Rechtwinkliges Polygon (oder Restfläche eines Rahmens) als Rechtecke: Zellen des Rasters der Ecken, zeilenweise zusammengefasst */
function rectsOf(test: (x: number, y: number) => boolean, xsIn: readonly number[], ysIn: readonly number[]): Rect[] {
  const xs = [...new Set(xsIn)].sort((a, b) => a - b);
  const ys = [...new Set(ysIn)].sort((a, b) => a - b);
  const rows: Rect[][] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    const row: Rect[] = [];
    let open: Rect | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const x0 = xs[i]!;
      const x1 = xs[i + 1]!;
      const y0 = ys[j]!;
      const y1 = ys[j + 1]!;
      if (x1 - x0 < 1 || y1 - y0 < 1) continue;
      if (test((x0 + x1) / 2, (y0 + y1) / 2)) {
        if (open && open.x1 === x0) open.x1 = x1;
        else {
          open = { x0, y0, x1, y1 };
          row.push(open);
        }
      } else open = null;
    }
    rows.push(row);
  }
  // gleiche Streifen übereinander zusammenfassen
  const out: Rect[] = [];
  for (const row of rows) {
    for (const r of row) {
      const up = out.find((o) => o.x0 === r.x0 && o.x1 === r.x1 && o.y1 === r.y0);
      if (up) up.y1 = r.y1;
      else out.push({ ...r });
    }
  }
  return out;
}

const areaOf = (rs: readonly Rect[]) => rs.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0);

/* ---------------- Seiten ---------------- */

function sideOfSeg(a: P, b: P, W: number, D: number, tol: number): Side | null {
  if (Math.abs(a.y - b.y) <= 20) {
    const y = (a.y + b.y) / 2;
    if (Math.abs(y) <= tol) return 'S';
    if (Math.abs(y - D) <= tol) return 'N';
  }
  if (Math.abs(a.x - b.x) <= 20) {
    const x = (a.x + b.x) / 2;
    if (Math.abs(x) <= tol) return 'W';
    if (Math.abs(x - W) <= tol) return 'E';
  }
  return null;
}
/** Abschnitt einer Strecke längs ihrer Seite (S/N: x, W/E: y) */
const along = (side: Side, a: P, b: P): [number, number] =>
  side === 'S' || side === 'N' ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];

type Iv = [number, number];
function merge(ivs: Iv[]): Iv[] {
  const s = ivs.filter((v) => v[1] - v[0] > 50).sort((a, b) => a[0] - b[0]);
  const out: Iv[] = [];
  for (const v of s) {
    const last = out[out.length - 1];
    if (last && v[0] <= last[1] + 50) last[1] = Math.max(last[1], v[1]);
    else out.push([v[0], v[1]]);
  }
  return out;
}
function cut(ivs: Iv[], by: Iv[]): Iv[] {
  let cur = ivs;
  for (const [c0, c1] of by) {
    cur = cur.flatMap(([a, b]): Iv[] =>
      b <= c0 || a >= c1
        ? [[a, b]]
        : (
            [
              [a, Math.min(b, c0)],
              [Math.max(a, c1), b],
            ] as Iv[]
          ).filter((v) => v[1] - v[0] > 50),
    );
  }
  return cur;
}
const overlap = (a: Iv, b: Iv): Iv | null =>
  Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 50 ? [Math.max(a[0], b[0]), Math.min(a[1], b[1])] : null;

interface Edge {
  side: Side;
  /** Lage der Kante (x bei W/O, y bei S/N) */
  at: number;
  iv: Iv;
}
/** Kanten eines achsparallelen Polygons mit der Richtung nach außen */
function boundaryEdges(poly: readonly P[]): Edge[] {
  const ccw =
    poly.reduce((s, p, i) => s + p.x * poly[(i + 1) % poly.length]!.y - poly[(i + 1) % poly.length]!.x * p.y, 0) > 0;
  const out: Edge[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dy) <= 20 && Math.abs(dx) > 20) {
      // waagrecht: bei Gegenuhrzeigersinn liegt außen rechts von a → b
      const outN = ccw ? dx < 0 : dx > 0;
      out.push({ side: outN ? 'N' : 'S', at: (a.y + b.y) / 2, iv: along('S', a, b) });
    } else if (Math.abs(dx) <= 20 && Math.abs(dy) > 20) {
      const outE = ccw ? dy > 0 : dy < 0;
      out.push({ side: outE ? 'E' : 'W', at: (a.x + b.x) / 2, iv: along('W', a, b) });
    }
  }
  return out;
}
/** Strecke a–b liegt auf der Linie der Kante (Abstand ≤ tol, gleiche Richtung) */
function onEdge(e: Edge, a: P, b: P, tol: number): boolean {
  if (e.side === 'S' || e.side === 'N') return Math.abs(a.y - b.y) <= 20 && Math.abs((a.y + b.y) / 2 - e.at) <= tol;
  return Math.abs(a.x - b.x) <= 20 && Math.abs((a.x + b.x) / 2 - e.at) <= tol;
}
/** Rechteck r ohne q (bis zu vier Stücke) */
function minus(r: Rect, q: Rect): Rect[] {
  if (q.x1 <= r.x0 || q.x0 >= r.x1 || q.y1 <= r.y0 || q.y0 >= r.y1) return [r];
  const out: Rect[] = [];
  if (q.y0 > r.y0) out.push({ x0: r.x0, y0: r.y0, x1: r.x1, y1: q.y0 });
  if (q.y1 < r.y1) out.push({ x0: r.x0, y0: q.y1, x1: r.x1, y1: r.y1 });
  const y0 = Math.max(r.y0, q.y0);
  const y1 = Math.min(r.y1, q.y1);
  if (q.x0 > r.x0) out.push({ x0: r.x0, y0, x1: q.x0, y1 });
  if (q.x1 < r.x1) out.push({ x0: q.x1, y0, x1: r.x1, y1 });
  return out;
}

/* ---------------- Kennungen ---------------- */

function tagsOf(
  unitType: UnitTypeKey,
  rooms: readonly { type: string; label: string; cx: number; cy: number; area: number }[],
): (string | null)[] {
  const tpl = TEMPLATE_TAGS[unitType];
  const used = new Set<string>();
  const take = (t: string): string => {
    let tag = t;
    for (let n = 2; used.has(tag); n++) tag = `${t}${n}`;
    used.add(tag);
    return tag;
  };
  const merged = (type: string, label: string): string => {
    const l = label.toLowerCase();
    const m: string[] = [];
    if (type === 'WOHNKUECHE' || l.includes('kochen') || type === 'KUECHE' || type === 'KOCHNISCHE') m.push('k');
    if (type === 'WOHNKUECHE' || l.includes('essen') || type === 'ESSEN') m.push('e');
    if (type === 'WOHNKUECHE' || l.includes('wohnen') || type === 'WOHNEN') m.push('w');
    const keep = m.filter((x) => tpl.includes(x));
    return keep.length ? keep.join('+') : m.join('+');
  };
  // Zimmer der Lage nach (oben vor unten, links vor rechts) – Vorher und Nachher bekommen so meist dieselbe Nummer
  const order = rooms.map((r, i) => ({ r, i })).sort((a, b) => b.r.cy - a.r.cy || a.r.cx - b.r.cx);
  const out: (string | null)[] = rooms.map(() => null);
  for (const { r, i } of order) {
    const lab = r.label.split('\n')[0] ?? '';
    switch (r.type) {
      case 'DIELE':
        out[i] = take('d');
        break;
      case 'FLUR':
        out[i] = take('fl');
        break;
      case 'SCHLAFEN':
        out[i] = take('s');
        break;
      case 'BAD':
        out[i] = used.has('b') ? take('b2') : take('b');
        break;
      case 'WC':
        out[i] = take('wc');
        break;
      case 'ABSTELL':
        out[i] = lab.startsWith('HWR') ? take('hwr') : take('a');
        break;
      case 'WOHNEN':
      case 'WOHNKUECHE':
      case 'KUECHE':
      case 'ESSEN':
      case 'KOCHNISCHE':
        out[i] = take(merged(r.type, lab));
        break;
      default:
        out[i] = null;
    }
  }
  let z = 0;
  for (const { r, i } of order) if (r.type === 'ZIMMER') out[i] = take(`z${++z}`);
  return out;
}

/* ---------------- Hauptfunktion ---------------- */

/**
 * Skizze und Feld der Wohnung `unitIndex` von `after` (bearbeitet); `before` (Ausgangsfassung, optional) im selben Rahmen für die
 * Änderungsliste. Fehler als Text (keine Ausnahme).
 */
export function planUnitSketches(
  after: FloorPlanVariantDTO,
  unitIndex: number,
  before?: FloorPlanVariantDTO | null,
): { after: PlanUnitSketch; before: PlanUnitSketch | null } {
  const ua = after.units.find((u) => u.index === unitIndex) ?? after.units[unitIndex];
  if (!ua) return { after: fail(`Wohnung ${unitIndex + 1} nicht im Plan.`), before: null };
  const theta = mainAngle(ua.polygon);
  // Rahmen: rechtwinklig? Nachtseite oben
  const f0 = frameOf(ua.polygon, theta, 0);
  const skew = ua.polygon.some((p, i) => {
    const a = f0.pt(p);
    const b = f0.pt(ua.polygon[(i + 1) % ua.polygon.length]!);
    return Math.abs(a.x - b.x) > 30 && Math.abs(a.y - b.y) > 30;
  });
  if (skew)
    return {
      after: fail(
        'Die Wohnung ist nicht rechtwinklig (schräge Kante) – Muster gehen nur aus rechtwinkligen Wohnungen.',
      ),
      before: null,
    };
  // Tagseite S wie der Musterrahmen der Engine: die Fassade (bzw. eine von zweien) liegt unten – eine Wohnung mit nur einer
  // langen Fassade (Eck-, einseitige Wohnung) hatte sie sonst oben, die Engine dreht sie im echten Feld nach S und das Muster
  // legte die Schlafräume innen ohne Fenster an (Winkel Whg. 1: „Schlafen: kein Fassadenkontakt“, Dok. 131 Stufe 4).
  // Unter den Lagen mit einer Fassade unten (≥ 60 % der längsten) gewinnt die mit den meisten Schlafraum-Fassaden oben (zweiseitig).
  const lay = [0, 1, 2, 3].map((q) => {
    const f = frameOf(ua.polygon, theta, q);
    return { q, south: facadeLen(after, f, 'S'), night: nightContact(after, ua, f) };
  });
  const maxSouth = Math.max(...lay.map((l) => l.south));
  const cands = lay.filter((l) => maxSouth <= 0 || l.south >= 0.6 * maxSouth);
  let quarter = cands[0]!.q;
  let bestKey = -1;
  for (const l of cands) {
    const key = l.night * 1e3 + l.south / 1e3;
    if (key > bestKey + 1) {
      bestKey = key;
      quarter = l.q;
    }
  }
  // gespiegelt wie der Musterrahmen der Engine (gen/unit/engine/frame.ts patternTransform): Tagseite S, Eingang bevorzugt
  // im Westen, sonst in der linken Hälfte – sonst spiegelt die Engine das Feld und die feste Reihenfolge des Musters legt
  // die Räume auf die falsche Seite (Lang Whg. 4: Wohnen auf der Kerbe)
  let fr = frameOf(ua.polygon, theta, quarter);
  let a = sketchOf(after, ua, fr);
  const e = a.sketch?.entry;
  if (e && (e.side === 'E' || ((e.side === 'S' || e.side === 'N') && (e.lo + e.hi) / 2 > (a.sketch?.W ?? 0) / 2))) {
    fr = frameOf(ua.polygon, theta, quarter, true);
    a = sketchOf(after, ua, fr);
  }
  // schmale Stufen nur abgeben, wenn die Wohnung danach noch in durchgehende Teilungen zerfällt (Winkel Whg. 2/3)
  let cede = true;
  if (a.sketch && !patternFromSketch(a.sketch).ok) {
    const plain = sketchOf(after, ua, fr, false);
    if (plain.sketch && patternFromSketch(plain.sketch).ok) {
      a = plain;
      cede = false;
    }
  }
  let b: PlanUnitSketch | null = null;
  if (before) {
    const ub = before.units.find((u) => u.index === unitIndex) ?? before.units[unitIndex];
    if (!ub) b = fail('Die Wohnung fehlt in der Ausgangsfassung.');
    else if (ub.unitType !== ua.unitType) b = fail('Vorher und Nachher sind verschiedene Wohnungstypen.');
    else {
      b = sketchOf(before, ub, fr, cede);
      if (b.sketch && a.sketch && (Math.abs(b.sketch.W - a.sketch.W) > 30 || Math.abs(b.sketch.D - a.sketch.D) > 30))
        b = fail('Die Wohnungsgrenze wurde verändert – Vorher und Nachher lassen sich nicht vergleichen.');
    }
  }
  return { after: a, before: b };
}

function fail(msg: string): PlanUnitSketch {
  return { ok: false, errors: [msg], sketch: null, field: null };
}

/** Länge der Außenwände (ohne Laubengang) auf einer Kante des Rahmens (mm) */
function facadeLen(v: FloorPlanVariantDTO, f: Frame, side: Side): number {
  let len = 0;
  for (const w of v.walls) {
    if (w.kind !== 'outer') continue;
    const wa = f.pt(w.a);
    const wb = f.pt(w.b);
    if (sideOfSeg(wa, wb, f.W, f.D, 400) !== side) continue;
    const o = overlap(along(side, wa, wb), [0, side === 'S' || side === 'N' ? f.W : f.D]);
    if (o) len += o[1] - o[0];
  }
  return len;
}

/** Länge der Fassadenkanten von Schlafräumen an der Nordkante (mm) in diesem Rahmen */
function nightContact(v: FloorPlanVariantDTO, u: FloorPlanVariantDTO['units'][number], f: Frame): number {
  let len = 0;
  const outer = v.walls.filter((w) => w.kind === 'outer' || w.kind === 'gallery');
  for (const r of u.rooms) {
    if (!NIGHT.has(r.type)) continue;
    const ps = r.polygon.map(f.pt);
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i]!;
      const b = ps[(i + 1) % ps.length]!;
      if (Math.abs(a.y - b.y) > 20 || Math.abs((a.y + b.y) / 2 - f.D) > 400) continue;
      // nur an einer Außenwand
      const iv = along('N', a, b);
      for (const w of outer) {
        const wa = f.pt(w.a);
        const wb = f.pt(w.b);
        if (sideOfSeg(wa, wb, f.W, f.D, 400) !== 'N') continue;
        const o = overlap(iv, along('N', wa, wb));
        if (o) len += o[1] - o[0];
      }
    }
  }
  return len;
}

function sketchOf(v: FloorPlanVariantDTO, u: FloorPlanVariantDTO['units'][number], fr: Frame, cede = true): PlanUnitSketch {
  const errors: string[] = [];
  const W = fr.W;
  const D = fr.D;
  // innere Ecken der Wohnungsgrenze (Kerbe) auf die Wandachsen wie die Räume – sonst bleibt ein Streifen, der weder Raum
  // noch Kerbe ist (Lang15 Whg. 9: Kerbe bis 1,375 m, Räume ab der Achse 1,50 m)
  const wallAx = { x: [] as number[], y: [] as number[] };
  for (const w of v.walls) {
    const a = fr.pt(w.a);
    const b = fr.pt(w.b);
    if (Math.abs(a.x - b.x) <= 20) wallAx.x.push((a.x + b.x) / 2);
    else if (Math.abs(a.y - b.y) <= 20) wallAx.y.push((a.y + b.y) / 2);
  }
  const snapIn = (val: number, max: number, ax: readonly number[]): number => {
    if (val <= 0 || val >= max) return val;
    let best = val;
    let d = 151;
    for (const l of ax) {
      const dd = Math.abs(l - val);
      if (dd < d && l > 0 && l < max) {
        d = dd;
        best = Math.round(l / 5) * 5;
      }
    }
    return best;
  };
  const poly = u.polygon.map(fr.pt).map((p) => ({ x: snapIn(p.x, W, wallAx.x), y: snapIn(p.y, D, wallAx.y) }));
  const inUnit = (x: number, y: number) => inside(poly, x, y);
  // Kerbe: Rahmen ohne Wohnung
  const voids: Rect[] = rectsOf(
    (x, y) => !inUnit(x, y),
    [0, W, ...poly.map((p) => p.x)],
    [0, D, ...poly.map((p) => p.y)],
  );
  // Achsen: Wohnungsgrenze und Wände in der Wohnung
  const xs = new Set<number>([0, W, ...poly.map((p) => p.x)]);
  const ys = new Set<number>([0, D, ...poly.map((p) => p.y)]);
  const innerWalls: { a: P; b: P }[] = [];
  /** Wandflächen je Richtung: Lage der Fläche, Achse der Wand, Ausdehnung längs der Wand */
  const faces: Record<'x' | 'y', { f: number; ax: number; lo: number; hi: number }[]> = { x: [], y: [] };
  for (const w of v.walls) {
    const a = fr.pt(w.a);
    const b = fr.pt(w.b);
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    if (mx < -300 || mx > W + 300 || my < -300 || my > D + 300) continue;
    const t2 = (w.thicknessM * 1000) / 2;
    if (Math.abs(a.x - b.x) <= 20) {
      const ax = Math.round(mx / 5) * 5;
      xs.add(ax);
      for (const f of [ax - t2, ax + t2]) faces.x.push({ f, ax, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
    } else if (Math.abs(a.y - b.y) <= 20) {
      const ax = Math.round(my / 5) * 5;
      ys.add(ax);
      for (const f of [ax - t2, ax + t2]) faces.y.push({ f, ax, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
    }
    if ((w.kind === 'inner' || w.kind === 'shaft') && inUnit(mx, my)) innerWalls.push({ a, b });
  }
  const snapTo = (lines: ReadonlySet<number>, v0: number): number => {
    let best = v0;
    let d = SNAP_MM + 1;
    for (const l of lines) {
      const dd = Math.abs(l - v0);
      if (dd < d) {
        d = dd;
        best = l;
      }
    }
    return d <= SNAP_MM ? best : Math.round(v0 / 25) * 25;
  };
  // Raumkante = Fläche einer Wand: auf deren Achse, wenn die Wand an dieser Kante entlangläuft (Lang15 Whg. 9: die Wohnküche
  // beginnt an der Fläche der Trennwand 1,375 + 0,125 m; die nächste Achse wäre eine fremde Innenwand bei 1,50 m gewesen)
  const bound = { x: [0, W, ...poly.map((p) => p.x)], y: [0, D, ...poly.map((p) => p.y)] };
  const snapEdge = (axis: 'x' | 'y', v0: number, lo: number, hi: number): number => {
    // auf der Wohnungsgrenze (Außenwand: Grenze = Wandfläche) bleibt die Grenze
    for (const b of bound[axis]) if (Math.abs(b - v0) <= 30) return b;
    let best: number | null = null;
    let d = 30;
    for (const f of faces[axis]) {
      if (Math.min(hi, f.hi) - Math.max(lo, f.lo) <= 100) continue;
      const dd = Math.abs(f.f - v0);
      if (dd < d) {
        d = dd;
        best = f.ax;
      }
    }
    return best ?? snapTo(axis === 'x' ? xs : ys, v0);
  };
  // Räume: Nettopolygon → Rechtecke → auf Achsen
  const raw = u.rooms
    .filter((r) => r.type !== 'FREISITZ' && r.type !== 'SCHACHT')
    .map((r) => {
      const ps = r.polygon.map(fr.pt);
      // zeilen- und spaltenweise zerlegt; es gilt die Zerlegung, die beim Weglassen schmaler Streifen am wenigsten Fläche
      // verliert (Lang Whg. 1: die Stufe der Wohnküche an der Diele, 22 cm tief, fiel zeilenweise als Streifen weg – Wohnküche
      // und Diele berührten sich nicht mehr, der offene Übergang fehlte)
      const byRows = rectsOf((x, y) => inside(ps, x, y), ps.map((p) => p.x), ps.map((p) => p.y));
      const byCols = rectsOf((y, x) => inside(ps, x, y), ps.map((p) => p.y), ps.map((p) => p.x)).map((q) => ({ x0: q.y0, y0: q.x0, x1: q.y1, y1: q.x1 }));
      const snapAll = (net: Rect[]) =>
        net
          .map((q) => ({ x0: snapEdge('x', q.x0, q.y0, q.y1), y0: snapEdge('y', q.y0, q.x0, q.x1), x1: snapEdge('x', q.x1, q.y0, q.y1), y1: snapEdge('y', q.y1, q.x0, q.x1) }))
          .filter((q) => q.x1 - q.x0 >= SLIVER_MM && q.y1 - q.y0 >= SLIVER_MM);
      const sr = snapAll(byRows);
      const sc = snapAll(byCols);
      const snapped = areaOf(sc) > areaOf(sr) + 1e4 ? sc : sr;
      // überlappende Stücke eines Raums zusammenfassen
      const gx = snapped.flatMap((q) => [q.x0, q.x1]);
      const gy = snapped.flatMap((q) => [q.y0, q.y1]);
      const rects = rectsOf((x, y) => snapped.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1), gx, gy);
      const cx = ps.reduce((s, p) => s + p.x, 0) / Math.max(1, ps.length);
      const cy = ps.reduce((s, p) => s + p.y, 0) / Math.max(1, ps.length);
      return { type: r.type as string, label: r.label, rects, cx, cy, area: areaOf(rects) };
    })
    .filter((r) => r.rects.length > 0);
  if (cede) cedeStrips(raw);
  const tags = tagsOf(u.unitType, raw);
  const rooms: PlanSketch['rooms'] = [];
  raw.forEach((r, i) => {
    const tag = tags[i];
    if (!tag) {
      errors.push(`Raumart ${r.type} kann (noch) nicht in ein Muster.`);
      return;
    }
    rooms.push({
      tag,
      type: (r.type === 'WOHNEN' && tag.includes('k') && tag.includes('w') && u.unitType !== '1Zi'
        ? 'WOHNKUECHE'
        : r.type) as RoomType,
      rects: r.rects,
    });
  });
  const roomAt = (x: number, y: number) =>
    rooms.find((r) => r.rects.some((q) => x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1));

  // Kanten der Wohnungsgrenze: Seite = Richtung nach außen (auch die Flächen einer Kerbe), Lage der Kante, Abschnitt
  const edges = boundaryEdges(poly);
  const boundary: Record<Side, Iv[]> = { S: [], N: [], W: [], E: [] };
  for (const e of edges) boundary[e.side].push(e.iv);
  const kinds: Record<'facade' | 'party' | 'core', Record<Side, Iv[]>> = {
    facade: { S: [], N: [], W: [], E: [] },
    party: { S: [], N: [], W: [], E: [] },
    core: { S: [], N: [], W: [], E: [] },
  };
  let gallery = false;
  const known: Iv[][] = edges.map(() => []);
  for (const w of v.walls) {
    const k =
      w.kind === 'outer' || w.kind === 'gallery'
        ? 'facade'
        : w.kind === 'party'
          ? 'party'
          : w.kind === 'core'
            ? 'core'
            : null;
    if (!k) continue;
    const a = fr.pt(w.a);
    const b = fr.pt(w.b);
    const tol = Math.max(60, (w.thicknessM * 1000) / 2 + 60);
    for (const [ei, e] of edges.entries()) {
      if (!onEdge(e, a, b, tol)) continue;
      const o = overlap(along(e.side, a, b), e.iv);
      if (o) {
        kinds[k][e.side].push(o);
        known[ei]!.push(o);
        if (w.kind === 'gallery') gallery = true;
      }
    }
  }
  // Treppenhaus/Erschließung ohne eigene Kernwand an der Grenze: was an der Grenze weder Fassade noch Nachbar ist, gilt als Kern
  for (const [ei, e] of edges.entries())
    for (const rest of cut([e.iv], merge(known[ei]!))) if (rest[1] - rest[0] >= 500) kinds.core[e.side].push(rest);

  // Eingang
  let entry: PlanSketch['entry'] | undefined;
  const ent = v.doors
    .filter((d) => d.kind === 'entrance')
    .map((d) => ({ a: fr.pt(d.a), b: fr.pt(d.b) }))
    .flatMap((d) =>
      edges.filter((e) => onEdge(e, d.a, d.b, 400) && overlap(along(e.side, d.a, d.b), e.iv)).map((e) => ({ ...d, e })),
    );
  if (!ent.length) errors.push('Kein Wohnungseingang an der Wohnungsgrenze gefunden.');
  else {
    const { a: da, b: db, e } = ent[0]!;
    const c = (along(e.side, da, db)[0] + along(e.side, da, db)[1]) / 2;
    const lo = Math.max(e.iv[0], Math.min(e.iv[1] - 1500, Math.round((c - 750) / 125) * 125));
    entry = { side: e.side, lo, hi: lo + 1500, at: e.at };
  }

  // Schächte
  const shafts: Rect[] = [];
  for (const sp of v.shafts) {
    const ps = sp.map(fr.pt);
    const r: Rect = {
      x0: Math.min(...ps.map((p) => p.x)),
      y0: Math.min(...ps.map((p) => p.y)),
      x1: Math.max(...ps.map((p) => p.x)),
      y1: Math.max(...ps.map((p) => p.y)),
    };
    const gap = Math.max(r.x0 - W, -r.x1, r.y0 - D, -r.y1, 0);
    if (gap > 300) continue;
    // nur Schächte an dieser Wohnung (berührt einen ihrer Räume)
    const touches = rooms.some((rm) =>
      rm.rects.some((q) => Math.max(r.x0 - q.x1, q.x0 - r.x1, r.y0 - q.y1, q.y0 - r.y1) <= 300),
    );
    if (!touches) continue;
    // reicht der Schacht nur in die Grenzwand hinein (≤ 0,3 m), zählt der Teil außerhalb
    const inPart = rectsOf(
      (x, y) => inUnit(x, y),
      [r.x0, r.x1, ...poly.map((p) => p.x)].filter((x) => x >= r.x0 && x <= r.x1),
      [r.y0, r.y1, ...poly.map((p) => p.y)].filter((y) => y >= r.y0 && y <= r.y1),
    );
    if (inPart.length && inPart.every((q) => Math.min(q.x1 - q.x0, q.y1 - q.y0) < 300)) {
      const rest = inPart
        .reduce((rs, q) => rs.flatMap((r0) => minus(r0, q)), [r])
        .sort((p1, p2) => areaOf([p2]) - areaOf([p1]));
      if (rest[0]) shafts.push(rest[0]);
    } else shafts.push(r);
  }

  // Absichten
  const intents: DoorIntent[] = [];
  const doors: SketchDoor[] = [];
  const pair = new Set<string>();
  const add = (i: DoorIntent) => {
    const key = [i.a, i.b].sort().join('|') + i.kind;
    if (pair.has(key)) return;
    pair.add(key);
    intents.push(i);
  };
  if (entry) {
    const c = (entry.lo + entry.hi) / 2;
    const inset = 300;
    const p =
      entry.side === 'S'
        ? { x: c, y: entry.at + inset }
        : entry.side === 'N'
          ? { x: c, y: entry.at - inset }
          : entry.side === 'W'
            ? { x: entry.at + inset, y: c }
            : { x: entry.at - inset, y: c };
    const rm = roomAt(p.x, p.y);
    if (rm) add({ a: rm.tag, b: 'EXT', kind: 'entrance' });
    else errors.push('Der Eingang führt in keinen Raum der Wohnung.');
  }
  const hasF = u.freisitze.length > 0 || v.doors.some((d) => d.kind === 'freisitz');
  for (const d0 of v.doors) {
    if (d0.kind === 'entrance') continue;
    const a = fr.pt(d0.a);
    const b = fr.pt(d0.b);
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (!inUnit(m.x, m.y) && d0.kind !== 'freisitz') continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = -(b.y - a.y) / Math.max(1, len);
    const ny = (b.x - a.x) / Math.max(1, len);
    const r1 = roomAt(m.x + nx * 250, m.y + ny * 250);
    const r2 = roomAt(m.x - nx * 250, m.y - ny * 250);
    if (d0.kind === 'freisitz') {
      const rm = r1 ?? r2;
      if (rm && hasF) add({ a: rm.tag, b: 'f', kind: 'door' });
      continue;
    }
    if (!r1 || !r2 || r1 === r2) continue;
    add({ a: r1.tag, b: r2.tag, kind: 'door' });
    doors.push({
      a: r1.tag,
      b: r2.tag,
      widthMm: Math.round(len / 5) * 5,
      at: { x: Math.round(m.x), y: Math.round(m.y) },
    });
  }
  // Durchgänge: Nachbarräume ohne Wand und ohne Tür dazwischen
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const A = rooms[i]!;
      const B = rooms[j]!;
      if (pair.has([A.tag, B.tag].sort().join('|') + 'door')) continue;
      for (const qa of A.rects) {
        for (const qb of B.rects) {
          const vert = qa.x1 === qb.x0 || qb.x1 === qa.x0;
          const hor = qa.y1 === qb.y0 || qb.y1 === qa.y0;
          let seg: { line: number; iv: Iv; v: boolean } | null = null;
          if (vert) {
            const o = overlap([qa.y0, qa.y1], [qb.y0, qb.y1]);
            if (o) seg = { line: qa.x1 === qb.x0 ? qa.x1 : qb.x1, iv: o, v: true };
          } else if (hor) {
            const o = overlap([qa.x0, qa.x1], [qb.x0, qb.x1]);
            if (o) seg = { line: qa.y1 === qb.y0 ? qa.y1 : qb.y1, iv: o, v: false };
          }
          if (!seg || seg.iv[1] - seg.iv[0] < OPEN_MIN_MM) continue;
          const walled = merge(
            innerWalls.flatMap((w): Iv[] => {
              if (seg!.v && Math.abs(w.a.x - w.b.x) <= 20 && Math.abs(w.a.x - seg!.line) <= 120)
                return [along('W', w.a, w.b)];
              if (!seg!.v && Math.abs(w.a.y - w.b.y) <= 20 && Math.abs(w.a.y - seg!.line) <= 120)
                return [along('S', w.a, w.b)];
              return [];
            }),
          );
          const free = cut([seg.iv], walled).reduce((s, v2) => s + v2[1] - v2[0], 0);
          if (free >= OPEN_MIN_MM) add({ a: A.tag, b: B.tag, kind: 'open' });
        }
      }
    }
  }
  // Schacht nur Lagehinweis (gen/floor/context.ts): liegt er bis 30 cm neben einem Nassraum, ohne ihn zu berühren (der
  // gezeichnete Schacht steckt in der Wand nebenan), rückt er an seiner Wand entlang auf die Seite des Raums (Winkel Whg. 1: Bad 22,5 cm
  // neben dem Schacht in der Dielenwand – der Rücktest fand „Bad nicht am Schacht“)
  const touches = (sh: Rect) => rooms.some((rm) => WET.has(rm.type) && rm.rects.some((q) => Math.max(sh.x0 - q.x1, q.x0 - sh.x1, sh.y0 - q.y1, q.y0 - sh.y1) <= 0));
  for (const rm of rooms) {
    if (!WET.has(rm.type)) continue;
    for (const sh of shafts) {
      if (touches(sh)) continue;
      for (const q of rm.rects) {
        const dx = Math.max(sh.x0 - q.x1, q.x0 - sh.x1);
        const dy = Math.max(sh.y0 - q.y1, q.y0 - sh.y1);
        if (dx <= 0 && dy > 0 && dy <= 300) {
          const t = sh.y0 >= q.y1 ? Math.max(q.y0, q.y1 - (sh.y1 - sh.y0)) - sh.y0 : q.y0 - sh.y0;
          sh.y0 += t;
          sh.y1 += t;
          break;
        }
        if (dy <= 0 && dx > 0 && dx <= 300) {
          const t = sh.x0 >= q.x1 ? Math.max(q.x0, q.x1 - (sh.x1 - sh.x0)) - sh.x0 : q.x0 - sh.x0;
          sh.x0 += t;
          sh.x1 += t;
          break;
        }
      }
    }
  }
  for (const rm of rooms) {
    if (!WET.has(rm.type)) continue;
    if (shafts.some((s) => rm.rects.some((q) => Math.max(s.x0 - q.x1, q.x0 - s.x1, s.y0 - q.y1, q.y0 - s.y1) <= 300)))
      add({ a: rm.tag, b: 'SHAFT', kind: 'adjShaft' });
  }

  // Feld
  const fac = (Object.keys(kinds.facade) as Side[]).filter((s) =>
    merge(kinds.facade[s]).some((iv) => iv[1] - iv[0] >= 1000),
  );
  const opp = (fac.includes('S') && fac.includes('N')) || (fac.includes('W') && fac.includes('E'));
  const L = voids.some((q) => !shafts.some((s) => s.x0 === q.x0 && s.y0 === q.y0));
  let variant: BenchVariant;
  if (L) variant = fac.length >= 3 ? 'L-head' : fac.length === 2 ? (opp ? 'L-dual' : 'L-corner') : 'L-single';
  else if (gallery) variant = 'laubengang';
  else variant = fac.length >= 3 ? 'head' : fac.length === 2 ? (opp ? 'dual' : 'corner') : 'single';
  if (!fac.length) errors.push('Die Wohnung hat keine Fassade.');
  const entryIv: Iv[] = entry ? [[entry.lo, entry.hi]] : [];
  const ivsOf = (k: 'facade' | 'party' | 'core', cutEntry: boolean) =>
    (Object.keys(kinds[k]) as Side[]).flatMap((s) =>
      (cutEntry && entry && entry.side === s ? cut(merge(kinds[k][s]), entryIv) : merge(kinds[k][s])).map(
        ([lo, hi]) => ({ side: s, lo, hi }),
      ),
    );
  const nightSide: Side = fac.includes('N') ? 'N' : (fac[0] ?? 'N');
  const spec: Spec = {
    W,
    D,
    nightSide,
    voids: voids.map((q) => ({ ...q })),
    facades: ivsOf('facade', false),
    entry: entry ? { side: entry.side, lo: entry.lo, hi: entry.hi } : { side: 'W', lo: 0, hi: 1500 },
    party: ivsOf('party', true),
    core: ivsOf('core', true),
    shafts: shafts
      .filter((q) => !voids.some((vd) => q.x0 >= vd.x0 && q.x1 <= vd.x1 && q.y0 >= vd.y0 && q.y1 <= vd.y1))
      .map((q) => ({ ...q })),
  };
  const sketch: PlanSketch = {
    unitType: u.unitType,
    W,
    D,
    rooms,
    intents,
    ...(hasF ? { extraTags: [{ tag: 'f', type: 'FREISITZ' as RoomType }] } : {}),
    voids,
    slotKind: SLOT_OF[variant],
    typology: TYPOLOGY_OF[variant],
    ...(entry ? { entry } : {}),
    ...(doors.length ? { doors } : {}),
  };
  if (!rooms.length) errors.push('Die Wohnung hat keine Räume.');
  const targetM2 = Math.round((W * D - voids.reduce((sum, q) => sum + (q.x1 - q.x0) * (q.y1 - q.y0), 0)) / 1e5) / 10;
  return { ok: errors.length === 0, errors, sketch, field: { variant, spec, targetM2 } };
}
