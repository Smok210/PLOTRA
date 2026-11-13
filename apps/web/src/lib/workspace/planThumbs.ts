// Maßstäbliche Vorschaubilder von Grundrissen (Typengrundrisse, Teilungsvarianten, Bibliotheksmuster).
// Reine Geometrie ohne Svelte: alle Vorschauen einer Gruppe teilen sich EINEN Rahmen in Metern (gleicher Maßstab,
// keine Streckung). Jede Vorschau wird um ihre Hauptachse gedreht (längste Außenkante waagrecht) und im Rahmen
// zentriert. Gezeichnet wird in SVG mit viewBox in Metern (y nach oben → im SVG gespiegelt).
import type { FpVariant, PtM } from './floorPlanDto';
import { ZI_TO_UNIT } from './floorPlanDto';
import type { P, Ring } from './floorPlan';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Zeichnung eines Grundrisses in Metern: Umriss, Wohnungen (Typ), Kerne, Wände mit echter Dicke */
export interface ThumbShape {
  outline: Ring[];
  units: { ring: Ring; type: string }[];
  cores: Ring[];
  walls: Ring[];
}

export const emptyShape = (): ThumbShape => ({ outline: [], units: [], cores: [], walls: [] });

const allRings = (s: ThumbShape): Ring[] => [...s.outline, ...s.units.map((u) => u.ring), ...s.cores, ...s.walls];

export function ringsBounds(rings: Ring[]): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rings)
    for (const [x, y] of r) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}

export const shapeBounds = (s: ThumbShape): Bounds | null => ringsBounds(allRings(s));

/** Winkel (rad) der längsten Kante der größten Schleife – die Hauptachse des Abschnitts */
export function mainAxisAngle(rings: Ring[]): number {
  let best: Ring | null = null;
  let bestA = -1;
  for (const r of rings) {
    const a = Math.abs(ringArea(r));
    if (a > bestA) {
      bestA = a;
      best = r;
    }
  }
  if (!best || best.length < 2) return 0;
  let ang = 0;
  let len = -1;
  for (let i = 0; i < best.length; i++) {
    const a = best[i];
    const b = best[(i + 1) % best.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > len + 1e-6) {
      len = l;
      ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
  }
  // auf (−90°, 90°] falten: gleiche Achse, Zeichnung nicht auf dem Kopf
  while (ang <= -Math.PI / 2) ang += Math.PI;
  while (ang > Math.PI / 2) ang -= Math.PI;
  return ang;
}

function ringArea(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Zeichnung um −angle drehen (die Hauptachse wird waagrecht) */
export function rotateShape(s: ThumbShape, angle: number): ThumbShape {
  if (!angle) return s;
  const c = Math.cos(-angle), n = Math.sin(-angle);
  const rot = (r: Ring): Ring => r.map(([x, y]) => [x * c - y * n, x * n + y * c] as P);
  return { outline: s.outline.map(rot), units: s.units.map((u) => ({ ...u, ring: rot(u.ring) })), cores: s.cores.map(rot), walls: s.walls.map(rot) };
}

/** Zeichnung mit waagrechter Hauptachse (Winkel aus dem Umriss, sonst aus allen Schleifen) */
export function orient(s: ThumbShape, angle?: number): ThumbShape {
  return rotateShape(s, angle ?? mainAxisAngle(s.outline.length ? s.outline : allRings(s)));
}

/**
 * Gemeinsamer Rahmen (Breite × Höhe in Metern) für mehrere Vorschauen: die größte Ausdehnung plus Rand passt hinein,
 * das Seitenverhältnis `aspect` (Breite/Höhe) des Bildfelds bleibt erhalten. Gleich große Bildfelder mit diesem
 * Rahmen zeigen alle Grundrisse im selben Maßstab.
 */
export function commonFrame(boxes: (Bounds | null)[], aspect: number, padM = 0.8): { w: number; h: number } {
  let w = 0, h = 0;
  for (const b of boxes) {
    if (!b) continue;
    w = Math.max(w, b.maxX - b.minX);
    h = Math.max(h, b.maxY - b.minY);
  }
  if (w <= 0 && h <= 0) return { w: 10 * aspect, h: 10 };
  const fw = Math.max(w + 2 * padM, (h + 2 * padM) * aspect);
  return { w: fw, h: fw / aspect };
}

/** viewBox (SVG, y gespiegelt) eines Rahmens, zentriert auf die Zeichnung */
export function frameViewBox(b: Bounds | null, frame: { w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const cx = b ? (b.minX + b.maxX) / 2 : 0;
  const cy = b ? (b.minY + b.maxY) / 2 : 0;
  return { x: cx - frame.w / 2, y: -cy - frame.h / 2, w: frame.w, h: frame.h };
}

/** Maßstab in Pixel je Meter, wenn der Rahmen in ein Bildfeld der Breite `px` gezeichnet wird */
export const pxPerMetre = (frame: { w: number }, px: number) => px / frame.w;

/** runde Länge für den Maßstabsbalken: etwa ein Viertel der Rahmenbreite (1, 2, 5, 10, 20 … m) */
export function scaleBarMetres(frameW: number): number {
  const target = frameW / 4;
  const steps = [1, 2, 5];
  let best = 1;
  for (let e = 0; e < 4; e++)
    for (const s of steps) {
      const v = s * 10 ** e;
      if (v <= target) best = v;
    }
  return best;
}

/** Wand als Rechteck mit echter Dicke um die Achse a–b */
export function wallRing(a: PtM, b: PtM, thickness: number): Ring {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  const nx = (-dy / l) * (thickness / 2), ny = (dx / l) * (thickness / 2);
  return [
    [a.x + nx, a.y + ny],
    [b.x + nx, b.y + ny],
    [b.x - nx, b.y - ny],
    [a.x - nx, a.y - ny]
  ];
}

const ring = (pts: PtM[]): Ring => pts.map((p) => [p.x, p.y] as P);

/** Typengrundriss des Generators (FpVariant, gebäudelokale Meter) → Zeichnung mit echten Wänden */
export function fpVariantShape(v: FpVariant): ThumbShape {
  return {
    outline: v.outline.length >= 3 ? [ring(v.outline)] : [],
    units: v.units.filter((u) => u.polygon.length >= 3).map((u) => ({ ring: ring(u.polygon), type: ZI_TO_UNIT[u.unitType] ?? 'Generic' })),
    cores: v.cores.flatMap((c) => [c.stair, c.landing, ...(c.lift ? [c.lift] : [])]).filter((r) => r.length >= 3).map(ring),
    walls: v.walls.filter((w) => w.thicknessM > 0).map((w) => wallRing(w.a, w.b, w.thicknessM))
  };
}

/** SVG-Pfad einer Schleifenliste (y gespiegelt) */
export function ringsPath(rings: Ring[]): string {
  return rings.map((r) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(2)} ${(-y).toFixed(2)}`).join('') + 'Z').join('');
}
