/**
 * Prüfstand Tiefgarage (Nutzer 30.11.2026): „Alle Stellplätze müssen von einer Fahrgasse aus erreichbar sein. Die Fahrgasse sollte
 * möglichst als Rundweg von der Rampe aus einmal durch die Garage wieder zurück zur Rampe führen. Die Fahrgasse darf nicht von
 * einer Rampe gequert / blockiert werden.“ Unabhängig von der Garagenlogik: Rasterflutung (0,25 m) mit Fahrzeugbreite, von der
 * Rampenmündung aus.
 */
import { aisleDir, convexOverlap, fullAisleOf, spotSideGaps, type GarageLayout, type GarageProps } from '../src/garage.js';
import type { V } from '../src/geometry.js';

const CELL = 0.25;
/** halbe Fahrzeugbreite mit Abstand: einspurige Durchfahrt mindestens 2,60 m */
export const HALF = 1.3;

const inside = (p: V, poly: readonly V[]) => {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const u = poly[i]!, v = poly[j]!;
    if (u.y > p.y !== v.y > p.y && p.x < ((v.x - u.x) * (p.y - u.y)) / (v.y - u.y) + u.x) r = !r;
  }
  return r;
};

export interface AuditResult {
  spots: number;
  unreachable: number;
  /** Rampe (Rampenkörper) überlappt eine Fahrgasse bzw. die Gasse vor einem Stellplatz */
  rampOnDrive: number;
  rampOnSpotAisle: number;
  /** Rampenmündung ohne freie Durchfahrt */
  mouthBlocked: boolean;
  deadEnds: number;
  deadEndSpots: number;
  /** unerreichbare Stellplätze (zur Darstellung) */
  bad: V[][];
  /**
   * Restfläche (Nutzer 03.12.2026: „keine Restflächen, die einfach weiß bleiben“): m² innerhalb des Umrisses, die weder Stellplatz,
   * Kern, Raum/Hindernis noch Rampe sind und von keinem Fahrzeug überfahren werden (weiter als die halbe Fahrzeugbreite von jeder
   * erreichten Fahrspur)
   */
  leftover: number;
  /** Mittelpunkte der Restzellen (Darstellung) */
  leftoverCells: V[];
  /**
   * Breite nach Lage (Dok. 116): Plätze, an deren Längsseite Wand, Kern, Raum oder Rampe näher als `edgeWidths.gap` steht und die
   * schmaler sind als für begrenzte Plätze gefordert (nur mit props.edgeWidths)
   */
  narrow: number;
  narrowSpots: V[][];
}

/** Plätze, die für ihre Lage zu schmal sind (Wand, Kern, Raum, Rampe an der Längsseite) */
export function narrowSpots(outline: V[], walls: V[][], spots: V[][], edge: { one: number; both: number; gap: number }): V[][] {
  return spots.filter((sp) => {
    if (sp.length !== 4) return false;
    const f = { x: sp[1]!.x - sp[0]!.x, y: sp[1]!.y - sp[0]!.y }, s = { x: sp[3]!.x - sp[0]!.x, y: sp[3]!.y - sp[0]!.y };
    const fl = Math.hypot(f.x, f.y), sl = Math.hypot(s.x, s.y);
    if (sl < 1e-6 || fl > 1.8 * sl) return false;
    const w = Math.abs(f.x * s.y - f.y * s.x) / sl;
    const [gl, gr] = spotSideGaps(sp, outline, walls);
    const n = (gl < edge.gap - 1e-6 ? 1 : 0) + (gr < edge.gap - 1e-6 ? 1 : 0);
    return n > 0 && w < (n === 2 ? edge.both : edge.one) - 0.01;
  });
}

export function auditGarage(outline: V[], cores: V[][], ramp: V[] | null, props: GarageProps, l: GarageLayout, obstacles: V[][] = []): AuditResult {
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  const x0 = Math.min(...xs) - 1, y0 = Math.min(...ys) - 1;
  const nx = Math.ceil((Math.max(...xs) + 1 - x0) / CELL), ny = Math.ceil((Math.max(...ys) + 1 - y0) / CELL);
  const at = (i: number, j: number): V => ({ x: x0 + (i + 0.5) * CELL, y: y0 + (j + 0.5) * CELL });
  const blockedPolys = [...l.spots, ...cores, ...obstacles, ...(ramp ? [ramp] : [])];
  const bbox = blockedPolys.map((q) => ({ x0: Math.min(...q.map((p) => p.x)), x1: Math.max(...q.map((p) => p.x)), y0: Math.min(...q.map((p) => p.y)), y1: Math.max(...q.map((p) => p.y)) }));
  const blocked = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const p = at(i, j);
      if (!inside(p, outline)) { blocked[j * nx + i] = 1; continue; }
      for (let k = 0; k < blockedPolys.length; k++) {
        const b = bbox[k]!;
        if (p.x < b.x0 || p.x > b.x1 || p.y < b.y0 || p.y > b.y1) continue;
        if (inside(p, blockedPolys[k]!)) { blocked[j * nx + i] = 1; break; }
      }
    }
  // Abstand zum nächsten Hindernis (Chamfer 3-4)
  const D = new Float32Array(nx * ny).fill(1e9);
  for (let k = 0; k < D.length; k++) if (blocked[k]) D[k] = 0;
  const pass = (rev: boolean) => {
    const di = rev ? 1 : -1;
    for (let jj = 0; jj < ny; jj++) {
      const j = rev ? ny - 1 - jj : jj;
      for (let ii = 0; ii < nx; ii++) {
        const i = rev ? nx - 1 - ii : ii;
        const k = j * nx + i;
        for (const [a, b, w] of [[di, 0, 1], [0, di, 1], [di, di, 1.414], [-di, di, 1.414]] as const) {
          const i2 = i + a, j2 = j + b;
          if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
          const v = D[j2 * nx + i2]! + w * CELL;
          if (v < D[k]!) D[k] = v;
        }
      }
    }
  };
  pass(false);
  pass(true);
  const ok = (k: number) => D[k]! >= HALF;
  const cellOf = (p: V) => {
    const i = Math.floor((p.x - x0) / CELL), j = Math.floor((p.y - y0) / CELL);
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
  };
  // Start: Rampenmündung (Mitte der Kante ramp[2]–ramp[3]) 1,5 m in Fahrtrichtung
  const reached = new Uint8Array(nx * ny);
  let mouthBlocked = true;
  if (ramp && ramp.length === 4) {
    const a = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 };
    const b = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
    const L = Math.hypot(b.x - a.x, b.y - a.y), u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const queue: number[] = [];
    for (let s = 0.5; s <= 3; s += 0.25) {
      const k = cellOf({ x: b.x + u.x * s, y: b.y + u.y * s });
      if (k >= 0 && ok(k)) { reached[k] = 1; queue.push(k); mouthBlocked = false; break; }
    }
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q]!, i = k % nx, j = (k - i) / nx;
      for (const [a2, b2] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const i2 = i + a2, j2 = j + b2;
        if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
        const k2 = j2 * nx + i2;
        if (!reached[k2] && ok(k2)) { reached[k2] = 1; queue.push(k2); }
      }
    }
  }
  // Restfläche: freie Zellen ohne erreichte Fahrspur im Umkreis der halben Fahrzeugbreite (Chamfer-Abstand von den Fahrspuren)
  const R = new Float32Array(nx * ny).fill(1e9);
  for (let k = 0; k < R.length; k++) if (reached[k]) R[k] = 0;
  const pass2 = (rev: boolean) => {
    const di = rev ? 1 : -1;
    for (let jj = 0; jj < ny; jj++) {
      const j = rev ? ny - 1 - jj : jj;
      for (let ii = 0; ii < nx; ii++) {
        const i = rev ? nx - 1 - ii : ii;
        const k = j * nx + i;
        for (const [a, b, w] of [[di, 0, 1], [0, di, 1], [di, di, 1.414], [-di, di, 1.414]] as const) {
          const i2 = i + a, j2 = j + b;
          if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
          const v = R[j2 * nx + i2]! + w * CELL;
          if (v < R[k]!) R[k] = v;
        }
      }
    }
  };
  pass2(false);
  pass2(true);
  // genutzte Fahrfläche: Fahr- und Quergassen des Layouts, die volle Gasse vor jedem Stellplatz und die Rampenzonen; was frei bleibt
  // und keine davon ist, ist Restfläche – auch wenn ein Fahrzeug sie befahren könnte (leere Flächen neben den Gassen)
  const fullA = fullAisleOf(props);
  // die Schleppkurve hinter der Rampe ist Fahrfläche (10.12.2026)
  const used: V[][] = [...(l.drives ?? []), ...(l.rampTurn ?? []), ...l.spots.map((s) => { const n = aisleDir(s), a = fullA(s); return [s[0]!, s[1]!, { x: s[1]!.x + n.x * a, y: s[1]!.y + n.y * a }, { x: s[0]!.x + n.x * a, y: s[0]!.y + n.y * a }]; })];
  if (ramp && ramp.length === 4) {
    const a2 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, b2 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
    const L = Math.hypot(b2.x - a2.x, b2.y - a2.y), u = { x: (b2.x - a2.x) / L, y: (b2.y - a2.y) / L }, a = props.aisleWidth ?? 6.5;
    used.push([ramp[3]!, ramp[2]!, { x: ramp[2]!.x + u.x * a, y: ramp[2]!.y + u.y * a }, { x: ramp[3]!.x + u.x * a, y: ramp[3]!.y + u.y * a }]);
  }
  const ubox = used.map((q) => ({ x0: Math.min(...q.map((p) => p.x)), x1: Math.max(...q.map((p) => p.x)), y0: Math.min(...q.map((p) => p.y)), y1: Math.max(...q.map((p) => p.y)) }));
  // Restzellen: frei und nicht genutzt; Säume unter 1 m Breite (Abstand ≤ 0,5 m zu genutzter oder belegter Fläche) zählen nicht
  const isUsed = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (blocked[k]) { isUsed[k] = 1; continue; }
      const p = at(i, j);
      for (let m = 0; m < used.length; m++) {
        const b = ubox[m]!;
        if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && inside(p, used[m]!)) { isUsed[k] = 1; break; }
      }
    }
  const U = new Float32Array(nx * ny).fill(1e9);
  for (let k = 0; k < U.length; k++) if (isUsed[k]) U[k] = 0;
  for (const rev of [false, true]) {
    const di = rev ? 1 : -1;
    for (let jj = 0; jj < ny; jj++) {
      const j = rev ? ny - 1 - jj : jj;
      for (let ii = 0; ii < nx; ii++) {
        const i = rev ? nx - 1 - ii : ii;
        const k = j * nx + i;
        for (const [a, b, w] of [[di, 0, 1], [0, di, 1], [di, di, 1.414], [-di, di, 1.414]] as const) {
          const i2 = i + a, j2 = j + b;
          if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
          const v = U[j2 * nx + i2]! + w * CELL;
          if (v < U[k]!) U[k] = v;
        }
      }
    }
  }
  const leftoverCells: V[] = [];
  for (let k = 0; k < U.length; k++) if (!isUsed[k] && U[k]! > 0.5) { const i = k % nx; leftoverCells.push(at(i, (k - i) / nx)); }
  // Stellplatz erreicht: ein erreichter Platz der Fahrspur vor seiner Front (bis 3 m davor)
  const bad: V[][] = [];
  for (const s of l.spots) {
    const n = aisleDir(s);
    const m = { x: (s[0]!.x + s[1]!.x) / 2, y: (s[0]!.y + s[1]!.y) / 2 };
    let hit = false;
    for (let d = 0.5; d <= 3.5 && !hit; d += 0.25) {
      const k = cellOf({ x: m.x + n.x * d, y: m.y + n.y * d });
      if (k >= 0 && reached[k]) hit = true;
    }
    if (!hit) bad.push(s);
  }
  // Rampe gegen Fahrgassen
  let rampOnDrive = 0, rampOnSpotAisle = 0;
  if (ramp && ramp.length === 4) {
    for (const d of l.drives ?? []) if (convexOverlap(ramp, d, 0.05)) rampOnDrive++;
    const full = fullAisleOf(props);
    for (const s of l.spots) {
      const n = aisleDir(s), a = full(s);
      const f = [s[0]!, s[1]!, { x: s[1]!.x + n.x * a, y: s[1]!.y + n.y * a }, { x: s[0]!.x + n.x * a, y: s[0]!.y + n.y * a }];
      if (convexOverlap(f, ramp, 0.05)) rampOnSpotAisle++;
    }
  }
  const narrowL = props.edgeWidths ? narrowSpots(outline, [...cores, ...obstacles, ...(ramp ? [ramp] : [])], l.spots, props.edgeWidths) : [];
  return { narrow: narrowL.length, narrowSpots: narrowL, spots: l.spots.length, unreachable: bad.length, rampOnDrive, rampOnSpotAisle, mouthBlocked: !!ramp && mouthBlocked, deadEnds: l.deadEnds ?? 0, deadEndSpots: l.deadEndSpots ?? 0, bad, leftover: leftoverCells.length * CELL * CELL, leftoverCells };
}

/** SVG eines Garagengeschosses für die Durchsicht: Umriss, Kerne, Hindernisse, Fahrgassen, Stellplätze (unerreichbare rot), Rampe */
export function garageSvg(outline: V[], cores: V[][], ramp: V[] | null, l: GarageLayout, obstacles: V[][], bad: V[][], extra: { leftover?: V[]; buildings?: V[][] } = {}): string {
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  // quadratisch (Vorschaubilder werden quadratisch zugeschnitten)
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const side = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 6;
  const x0 = cx - side / 2, y0 = cy - side / 2, w = side, h = side;
  const P = (q: readonly V[]) => q.map((p) => `${p.x.toFixed(2)},${(-p.y).toFixed(2)}`).join(' ');
  const poly = (q: readonly V[], fill: string, stroke = '#333', sw = 0.08) => `<polygon points="${P(q)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  const badSet = new Set(bad);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-(y0 + h)} ${w} ${h}" width="${Math.round(w * 12)}" height="${Math.round(h * 12)}"><rect x="${x0}" y="${-(y0 + h)}" width="${w}" height="${h}" fill="#fff"/>${poly(outline, '#f4f4f4', '#000', 0.2)}${(l.drives ?? []).map((d) => poly(d, 'rgba(80,140,220,0.25)', '#58c', 0.05)).join('')}${l.spots.map((s) => poly(s, badSet.has(s) ? '#e55' : '#fff', '#555', 0.06)).join('')}${obstacles.map((o) => poly(o, '#cdb', '#686', 0.08)).join('')}${cores.map((c) => poly(c, '#999', '#000', 0.1)).join('')}${(l.columns ?? []).map((c) => poly(c, '#000', '#000', 0.02)).join('')}${(extra.leftover ?? []).map((c) => `<rect x="${(c.x - 0.125).toFixed(3)}" y="${(-c.y - 0.125).toFixed(3)}" width="0.25" height="0.25" fill="#f0a"/>`).join('')}${(extra.buildings ?? []).map((b) => `<polygon points="${P(b)}" fill="none" stroke="#000" stroke-width="0.15" stroke-dasharray="0.6 0.4"/>`).join('')}${ramp ? poly(ramp, 'rgba(255,150,0,0.6)', '#a50', 0.12) : ''}${ramp ? `<circle cx="${((ramp[2]!.x + ramp[3]!.x) / 2).toFixed(2)}" cy="${(-(ramp[2]!.y + ramp[3]!.y) / 2).toFixed(2)}" r="0.6" fill="#a50"/>` : ''}</svg>`;
}
