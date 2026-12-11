// Fahrzeichen der Tiefgarage (Nutzer 11.12.2026: „Fahrgassen mit Pfeil in jede Richtung gekennzeichnet, genauso wie die Rampe“):
// je Fahrgasse ein Pfeilpaar (rechts fahren: Hin- und Rückrichtung je Fahrspur), auf der Rampe ein Pfeil je Spur (hinab/hinauf) und
// Querstriche je Meter Höhe. Alles in Gebäudekoordinaten (m); das Blatt rechnet in Bildschirmkoordinaten um.

type P = [number, number];

export interface GarageArrow {
  /** Schaft vom Ende zur Spitze */
  shaft: [P, P];
  /** Pfeilspitze (Dreieck) */
  head: [P, P, P];
}
export interface GarageMarks {
  arrows: GarageArrow[];
  /** Querstriche auf der Rampe */
  ticks: [P, P][];
}

/** Länge des Pfeils, Spitze und Abstand der Pfeilpaare längs einer Gasse (m) */
const ARROW_L = 1.8;
const HEAD_L = 0.45;
const HEAD_W = 0.36;
const PAIR_EVERY = 22;

function arrow(from: P, u: P, l = ARROW_L): GarageArrow {
  const n: P = [-u[1], u[0]];
  const tip: P = [from[0] + u[0] * l, from[1] + u[1] * l];
  const base: P = [tip[0] - u[0] * HEAD_L, tip[1] - u[1] * HEAD_L];
  return { shaft: [from, base], head: [tip, [base[0] + n[0] * HEAD_W / 2, base[1] + n[1] * HEAD_W / 2], [base[0] - n[0] * HEAD_W / 2, base[1] - n[1] * HEAD_W / 2]] };
}

/**
 * Pfeile für Fahrgassen (Mittellinien a→b) und Rampen (4 Punkte: 0–1 Einfahrtskante oben, 2–3 Mündung unten). `lane` = Abstand der
 * Fahrspurmitte von der Gassenachse; `slope` = Rampenlänge je Meter Höhe (Querstriche), 0 ohne Striche.
 */
export function garageMarks(lines: readonly (readonly [P, P])[], ramps: readonly (readonly P[])[], lane = 1.5, slope = 0): GarageMarks {
  const arrows: GarageArrow[] = [];
  const ticks: [P, P][] = [];
  for (const [a, b] of lines) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < ARROW_L * 2 + 1) continue;
    const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    // rechte Spur je Fahrtrichtung: in Richtung u rechts = −n
    const n: P = [-u[1], u[0]];
    const k = Math.max(1, Math.round(L / PAIR_EVERY));
    for (let i = 0; i < k; i++) {
      const s = (L * (i + 0.5)) / k;
      const c: P = [a[0] + u[0] * s, a[1] + u[1] * s];
      arrows.push(arrow([c[0] - n[0] * lane - u[0] * (ARROW_L / 2), c[1] - n[1] * lane - u[1] * (ARROW_L / 2)], u));
      arrows.push(arrow([c[0] + n[0] * lane + u[0] * (ARROW_L / 2), c[1] + n[1] * lane + u[1] * (ARROW_L / 2)], [-u[0], -u[1]]));
    }
  }
  for (const r of ramps) {
    if (r.length !== 4) continue;
    const top: P = [(r[0]![0] + r[1]![0]) / 2, (r[0]![1] + r[1]![1]) / 2], low: P = [(r[2]![0] + r[3]![0]) / 2, (r[2]![1] + r[3]![1]) / 2];
    const L = Math.hypot(low[0] - top[0], low[1] - top[1]);
    const w = Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1]);
    if (L < 2 || w < 1) continue;
    const u: P = [(low[0] - top[0]) / L, (low[1] - top[1]) / L];
    const e: P = [(r[1]![0] - r[0]![0]) / w, (r[1]![1] - r[0]![1]) / w];
    const at = (s: number, k: number): P => [top[0] + u[0] * s + e[0] * k, top[1] + u[1] * s + e[1] * k];
    if (slope > 0) for (let s = slope; s < L - 0.5; s += slope) ticks.push([at(s, -w / 2), at(s, w / 2)]);
    // je Spur ein Pfeil in der Rampenmitte: rechts hinab (in Richtung u rechts = −n), links hinauf
    const n: P = [-u[1], u[0]];
    const side = n[0] * e[0] + n[1] * e[1] > 0 ? -1 : 1;
    const l = Math.min(ARROW_L * 1.4, L * 0.6);
    const q = Math.min(w / 4, lane);
    arrows.push(arrow(at(L / 2 - l / 2, side * q), u, l));
    arrows.push(arrow(at(L / 2 + l / 2, -side * q), [-u[0], -u[1]], l));
  }
  return { arrows, ticks };
}

/**
 * Gassenachsen aus den Fahrflächen (Aufstellung „Netz“ liefert keine Mittellinien): je Fläche das Rechteck im Raster der Reihen
 * (`frameDeg`), Achse längs der langen Seite. Flächen schmaler als 3 m (Engstellen, Anschlüsse) bekommen keine Pfeile.
 */
export function lanesFromDrives(drives: readonly (readonly P[])[], frameDeg: number): [P, P][] {
  const a = (frameDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const out: [P, P][] = [];
  for (const d of drives) {
    if (d.length < 3) continue;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of d) { const u = x * c + y * s, v = -x * s + y * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const W = (pu: number, pv: number): P => [pu * c - pv * s, pu * s + pv * c];
    if (u1 - u0 >= v1 - v0) { if (v1 - v0 >= 3) out.push([W(u0, (v0 + v1) / 2), W(u1, (v0 + v1) / 2)]); }
    else if (u1 - u0 >= 3) out.push([W((u0 + u1) / 2, v0), W((u0 + u1) / 2, v1)]);
  }
  return out;
}
