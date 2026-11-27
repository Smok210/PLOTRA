// Tiefe und Länge rechteckiger Flächen-Baukörper (Nutzer 27.11.2026): Liniengebäude haben schon den Regler „Gebäudetiefe“,
// gezeichnete oder generierte Rechtecke (Punkthäuser, Volumen) hatten keinen. Tiefe = kurze Seite, Länge = lange Seite; beide
// ändern sich mittig um die Achse, die Lage des Baukörpers bleibt.

export type Pt = { x: number; y: number };

export type RectDims = {
  /** lange Seite (m) */
  length: number;
  /** kurze Seite (m) */
  depth: number;
  /** Index der Ecke, an der eine lange Seite beginnt (Kante i → i+1 ist lang) */
  longEdge: number;
};

const ANGLE_TOL = (3 * Math.PI) / 180;

/** Umriss ohne doppelten Schlusspunkt und ohne Punkte auf einer Geraden */
function corners(poly: Pt[]): Pt[] {
  let pts = poly.slice();
  if (pts.length > 1) {
    const a = pts[0]!, z = pts[pts.length - 1]!;
    if (Math.hypot(a.x - z.x, a.y - z.y) < 1e-6) pts.pop();
  }
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[(i + pts.length - 1) % pts.length]!, c = pts[i]!, n = pts[(i + 1) % pts.length]!;
      const ux = c.x - p.x, uy = c.y - p.y, vx = n.x - c.x, vy = n.y - c.y;
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1e-6 || lv < 1e-6 || Math.abs(ux * vy - uy * vx) / (lu * lv) < Math.sin(ANGLE_TOL / 3)) {
        pts.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** Maße, wenn der Umriss ein Rechteck ist (vier Ecken, rechte Winkel ± 3°), sonst null */
export function rectDims(poly: Pt[]): RectDims | null {
  const c = corners(poly);
  if (c.length !== 4) return null;
  const e = c.map((p, i) => {
    const q = c[(i + 1) % 4]!;
    return { x: q.x - p.x, y: q.y - p.y, l: Math.hypot(q.x - p.x, q.y - p.y) };
  });
  for (let i = 0; i < 4; i++) {
    const a = e[i]!, b = e[(i + 1) % 4]!;
    if (a.l < 1e-3 || Math.abs((a.x * b.x + a.y * b.y) / (a.l * b.l)) > Math.sin(ANGLE_TOL)) return null;
  }
  const l0 = (e[0]!.l + e[2]!.l) / 2, l1 = (e[1]!.l + e[3]!.l) / 2;
  return l0 >= l1 ? { length: l0, depth: l1, longEdge: 0 } : { length: l1, depth: l0, longEdge: 1 };
}

/**
 * Rechteck mit neuer Länge und/oder Tiefe, mittig um den Schwerpunkt, gleiche Ausrichtung und Eckreihenfolge. Wird die Tiefe
 * größer als die Länge, bleibt die Achse trotzdem die alte (die Seiten tauschen nur ihre Rolle). null, wenn kein Rechteck.
 */
export function resizeRect(poly: Pt[], next: { length?: number; depth?: number }): Pt[] | null {
  const d = rectDims(poly);
  if (!d) return null;
  const c = corners(poly);
  const p0 = c[d.longEdge]!, p1 = c[(d.longEdge + 1) % 4]!, p2 = c[(d.longEdge + 2) % 4]!;
  const cx = c.reduce((s, p) => s + p.x, 0) / 4, cy = c.reduce((s, p) => s + p.y, 0) / 4;
  // Achsen: u entlang der langen Seite, v quer dazu (zur gegenüberliegenden Seite hin)
  const ul = Math.hypot(p1.x - p0.x, p1.y - p0.y);
  const ux = (p1.x - p0.x) / ul, uy = (p1.y - p0.y) / ul;
  const side = (p2.x - p1.x) * -uy + (p2.y - p1.y) * ux >= 0 ? 1 : -1;
  const vx = -uy * side, vy = ux * side;
  const L = Math.max(0.5, next.length ?? d.length) / 2, D = Math.max(0.5, next.depth ?? d.depth) / 2;
  const at = (su: number, sv: number): Pt => ({ x: cx + ux * su * L + vx * sv * D, y: cy + uy * su * L + vy * sv * D });
  // gleiche Reihenfolge wie vorher: p0 (−,−), p1 (+,−), p2 (+,+), p3 (−,+)
  const out: Pt[] = new Array(4);
  out[d.longEdge] = at(-1, -1);
  out[(d.longEdge + 1) % 4] = at(1, -1);
  out[(d.longEdge + 2) % 4] = at(1, 1);
  out[(d.longEdge + 3) % 4] = at(-1, 1);
  return out;
}
