// Plastizität der Fassadenansicht (Nutzer 13.12.2026: „Materialien und Tiefenwirkung / Plastizität mit korrekten Schattenwürfen“):
// Schattenkonstruktion nach der Regel der Ansichtszeichnung – Licht von links oben unter 45° in beiden Projektionen, ein Punkt im
// Abstand t vor einer Fläche wirft seinen Schatten um t nach rechts und um t nach unten. Schattenwerfer sind konvexe Körper
// (Balkonplatte, Geländerfeld, Lisene, vorspringende Wandscheibe), Empfänger die Wandflächen dahinter; der Schatten eines Körpers
// auf eine Fläche ist die konvexe Hülle seiner Eckpunkte, jeder um seinen eigenen Abstand zur Fläche verschoben, beschnitten auf die
// Fläche. Dazu der Laibungsschatten in jeder Öffnung (oben und links, so tief wie die Laibung).
//
// Materialien: Fugenbild je Wandmaterial (Klinker im Läuferverband, Schalungsstöße mit Ankerlöchern, senkrechte Schalung, Stehfalz,
// Plattenfugen, Naturstein), in Metern; gezeichnet als Überlagerung über der Grundfarbe, damit Abschattung schräger Flächen bleibt.

export type V2 = [number, number];
/** Eckpunkt eines Schattenwerfers: Lage in der Ansicht (x, z) und Tiefe zum Betrachter hin (größer = weiter vorn) */
export type V3 = [number, number, number];
export interface Caster { pts: V3[]; light?: boolean }
export interface Receiver { x0: number; x1: number; z0: number; z1: number; depth: number }
export interface ShadowPoly { ring: V2[]; light?: boolean }

const cross = (o: V2, a: V2, b: V2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** konvexe Hülle (gegen den Uhrzeigersinn) */
export function hull(points: V2[]): V2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const lo: V2[] = [], up: V2[] = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 1e-12) lo.pop(); lo.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]!; while (up.length >= 2 && cross(up[up.length - 2]!, up[up.length - 1]!, q) <= 1e-12) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

/** konvexes Vieleck auf ein achsparalleles Rechteck beschneiden (Sutherland–Hodgman) */
export function clipRect(poly: V2[], x0: number, x1: number, z0: number, z1: number): V2[] {
  let out = poly;
  const edge = (inside: (p: V2) => boolean, cut: (a: V2, b: V2) => V2) => {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i]!, b = src[(i + 1) % src.length]!;
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cut(a, b));
    }
  };
  const atX = (x: number) => (a: V2, b: V2): V2 => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atZ = (z: number) => (a: V2, b: V2): V2 => [a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]), z];
  edge((p) => p[0] >= x0, atX(x0));
  if (out.length) edge((p) => p[0] <= x1, atX(x1));
  if (out.length) edge((p) => p[1] >= z0, atZ(z0));
  if (out.length) edge((p) => p[1] <= z1, atZ(z1));
  return out;
}

const area = (r: V2[]): number => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** Schatten der Werfer auf die Empfänger (45° von links oben) */
export function castShadows(casters: readonly Caster[], receivers: readonly Receiver[]): ShadowPoly[] {
  const out: ShadowPoly[] = [];
  for (const c of casters) {
    if (c.pts.length < 2) continue;
    const front = Math.max(...c.pts.map((p) => p[2]));
    const cx0 = Math.min(...c.pts.map((p) => p[0])), cz1 = Math.max(...c.pts.map((p) => p[1]));
    for (const r of receivers) {
      const reach = front - r.depth;
      if (reach < 0.01) continue;
      // nur Flächen rechts unterhalb des Werfers können seinen Schatten tragen
      if (r.x1 < cx0 || r.z0 > cz1) continue;
      const proj = c.pts.map(([x, z, d]): V2 => { const t = Math.max(0, d - r.depth); return [x + t, z - t]; });
      const pxMax = Math.max(...proj.map((p) => p[0])), pzMin = Math.min(...proj.map((p) => p[1]));
      if (r.x0 > pxMax || r.z1 < pzMin) continue;
      const ring = clipRect(hull(proj), r.x0, r.x1, r.z0, r.z1);
      if (ring.length >= 3 && area(ring) > 1e-4) out.push({ ring, ...(c.light ? { light: true } : {}) });
    }
  }
  return out;
}

/** Laibungsschatten in einer Öffnung: oben und links ein Band der Tiefe s */
export function revealShadow(x0: number, x1: number, z0: number, z1: number, s: number): V2[] | null {
  const w = x1 - x0, h = z1 - z0;
  if (w <= 0 || h <= 0 || s <= 0) return null;
  const a = Math.min(s, w), b = Math.min(s, h);
  return [[x0, z0], [x0, z1], [x1, z1], [x1, z1 - b], [x0 + a, z1 - b], [x0 + a, z0]];
}

// ---- Materialbild ----

export interface MatPattern {
  /** Musterfeld in Metern */
  w: number;
  h: number;
  /** Fugen als Strecken [x1, z1, x2, z2] (m, z nach oben ab Musterursprung) */
  lines: [number, number, number, number][];
  /** Punkte (Ankerlöcher): [x, z, r] in m */
  dots?: [number, number, number][];
  /** Fugen dunkler (sonst heller) als die Grundfarbe */
  dark: boolean;
}

/**
 * Fugenbild eines Wandmaterials bei k px/m; null für glatte Oberflächen (Putz, Glas). Feine Teilungen werden bei kleinem Maßstab
 * zusammengefasst, damit das Bild nicht zu einer Fläche verschwimmt (mindestens ~3 px Abstand).
 */
export function matPattern(mat: string, k: number): MatPattern | null {
  const fold = (step: number): number => { let s = step; while (s * k < 3.2) s *= 2; return s; };
  if (mat.startsWith('brick')) {
    // Läuferverband: Schicht 8,33 cm (71 mm + Fuge), Stein 24 cm + Fuge, halbversetzt
    const c = fold(1 / 12), L = Math.max(0.25, c * 3);
    const lines: MatPattern['lines'] = [[0, 0, 2 * L, 0], [0, c, 2 * L, c]];
    // Stoßfugen nur in echter Schichthöhe (zusammengefasst lesen sie sich als meterlange Steine): dann nur Lagerfugen
    if (c === 1 / 12 && c * k >= 5) for (let i = 0; i < 2; i++) lines.push([i * L, 0, i * L, c], [i * L + L / 2, c, i * L + L / 2, 2 * c]);
    return { w: 2 * L, h: 2 * c, lines, dark: mat !== 'brick_dark' };
  }
  if (mat === 'concrete') {
    // Schalungstafeln 2,50 × 1,25 m mit Ankerlöchern
    return { w: 2.5, h: 1.25, lines: [[0, 0, 2.5, 0], [0, 0, 0, 1.25]], dots: k >= 12 ? [[0.42, 0.31, 0.02], [2.08, 0.31, 0.02], [0.42, 0.94, 0.02], [2.08, 0.94, 0.02]] : [], dark: true };
  }
  if (mat.startsWith('timber')) {
    const b = fold(0.14);
    return { w: b, h: 3, lines: [[0, 0, 0, 3]], dark: true };
  }
  if (mat === 'metal_dark') {
    const b = fold(0.5);
    return { w: b, h: 3, lines: [[0, 0, 0, 3]], dark: false };
  }
  if (mat === 'metal_light') return { w: 1.25, h: 0.625, lines: [[0, 0, 1.25, 0], [0, 0, 0, 0.625]], dark: true };
  if (mat === 'stone') {
    // Naturstein-Bekleidung: Platten 0,90 × 0,45 m, Reihen versetzt
    return { w: 1.8, h: 0.9, lines: [[0, 0, 1.8, 0], [0, 0.45, 1.8, 0.45], [0, 0, 0, 0.45], [0.9, 0, 0.9, 0.45], [0.45, 0.45, 0.45, 0.9], [1.35, 0.45, 1.35, 0.9]], dark: true };
  }
  return null;
}

/** Fugenfarbe zu einer Grundfarbe */
export function jointColor(hex: string, dark: boolean): string {
  const n = parseInt(hex.slice(1), 16);
  const to = dark ? 0 : 255, k = dark ? 0.32 : 0.28;
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - k) + to * k);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}

/** Farbe und Deckkraft des Schattens (voll bzw. durch Glas) */
export const SHADOW = { fill: '#1d2a30', opacity: 0.3, light: 0.12 };
