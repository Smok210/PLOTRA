/**
 * Dok. 96 Stufe 2 (Nutzer 30.11.2026): Erdgeschoss mit Gewerbe – Stützenraster passend zu den tragenden Wänden darüber. Die
 * Wohnungstrennwände eines geraden Abschnitts werden auf das Achsraster geschoben (Achsmaß 7,50 m = zwei Fassadenfelder à 3,75 m
 * = drei Stellplätze à 2,40 m; Studie Dok. 96 §5), sonst auf eine Feldlinie (halbe Achse, im EG mit Abfangträger). Eine Wand
 * bleibt, wo sie ist, wenn sie an einer Kernwand liegt, das Schieben eine Wohnung aus dem Flächenband ihres Typs bzw. unter die
 * Mindestbreite brächte oder das Ziel weiter als `maxShift` entfernt ist. Die Phase des Rasters je Strip so, dass möglichst viele
 * Wände mit wenig Verschiebung auf Achsen kommen.
 */
export interface SnapPiece {
  strip: unknown;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
export interface SnapOptions {
  /** Achsmaß (m) */
  axis: number;
  /** größte Verschiebung einer Wand (m) */
  maxShift: number;
  /** kleinste Breite eines Wohnungsstücks längs des Strips (m) */
  minWidth: number;
  /** Fläche je Wohnung zulässig? (Index, verschobene Kacheln, Kacheln vorher) */
  areaOk: (unit: number, tiles: SnapPiece[], before: SnapPiece[]) => boolean;
  /**
   * feste Phase je Strip (m, Lage einer Achse in Strip-Koordinaten): das Raster des Gebäudes läuft über alle Abschnitte durch
   * (Tiefgarage darunter). Ohne Angabe die beste Phase je Strip.
   */
  phaseOf?: (strip: unknown) => number;
}
export interface SnapResult<T extends SnapPiece> {
  tiles: T[][];
  /** Wände (Lagen) vorher/nachher auf Achse bzw. Feldlinie */
  moved: number;
  onAxis: number;
  onField: number;
  total: number;
  phase: Map<unknown, number>;
}

const EPS = 0.01;
/** kleinste Breite eines schon schmalen Wohnungsstücks (Raumbreite, m) */
const NARROW_MIN = 2.4;

/** Trennwandlagen eines Strips: x, an dem ein Stück einer Wohnung endet und ein Stück einer anderen beginnt */
function boundariesOf<T extends SnapPiece>(tiles: T[][], strip: unknown): number[] {
  const out: number[] = [];
  const pcs = tiles.flatMap((ts, u) => ts.filter((p) => p.strip === strip).map((p) => ({ p, u })));
  for (const a of pcs)
    for (const b of pcs) {
      if (a.u === b.u || Math.abs(a.p.x1 - b.p.x0) > EPS) continue;
      if (Math.min(a.p.y1, b.p.y1) - Math.max(a.p.y0, b.p.y0) < 0.5) continue;
      if (!out.some((x) => Math.abs(x - a.p.x1) < EPS)) out.push(a.p.x1);
    }
  return out.sort((x, y) => x - y);
}

const dist = (x: number, phase: number, step: number) => {
  const m = (((x - phase) % step) + step) % step;
  return Math.min(m, step - m);
};
const nearest = (x: number, phase: number, step: number) => phase + Math.round((x - phase) / step) * step;

/**
 * Trennwände eines Layouts auf das Achsraster schieben. `cores` sind fest (Kernwände bewegen sich nicht); Strips ohne Trennwand
 * bleiben unberührt.
 */
export function snapToAxes<T extends SnapPiece>(tiles: T[][], cores: readonly SnapPiece[], opts: SnapOptions): SnapResult<T> {
  const out = tiles.map((ts) => ts.map((p) => ({ ...p })));
  const strips = [...new Set(out.flat().map((p) => p.strip))];
  const F = opts.axis / 2;
  let moved = 0, onAxis = 0, onField = 0, total = 0;
  const phase = new Map<unknown, number>();
  for (const st of strips) {
    const coreX = cores.filter((c) => c.strip === st).flatMap((c) => [c.x0, c.x1]);
    const atCore = (x: number) => coreX.some((c) => Math.abs(c - x) < 0.3);
    const bs = boundariesOf(out, st).filter((x) => !atCore(x));
    if (!bs.length) continue;
    total += bs.length;
    // Phase: Kandidaten aus den Wandlagen (jede Wand einmal genau auf eine Achse), Wertung: Wände auf Achse, dann auf Feldlinie, dann Weg
    let best = { ph: 0, score: -Infinity };
    for (const ph0 of bs) {
      const ph = ((ph0 % opts.axis) + opts.axis) % opts.axis;
      let score = 0;
      for (const x of bs) {
        const da = dist(x, ph, opts.axis), df = dist(x, ph, F);
        if (da <= opts.maxShift) score += 3 - da;
        else if (df <= opts.maxShift) score += 1 - df;
      }
      if (score > best.score + 1e-9) best = { ph, score };
    }
    const fixed = opts.phaseOf?.(st);
    if (fixed !== undefined) best = { ph: ((fixed % opts.axis) + opts.axis) % opts.axis, score: 0 };
    phase.set(st, best.ph);
    // Wände einzeln schieben: erst auf die nächste Achse, sonst auf die nächste Feldlinie; nur wenn beide Nachbarn gültig bleiben
    for (const x of bs) {
      const targets = [nearest(x, best.ph, opts.axis), nearest(x, best.ph, F)].filter((t, i, a) => Math.abs(t - x) <= opts.maxShift && a.indexOf(t) === i);
      let done = false;
      for (const tx of targets) {
        if (Math.abs(tx - x) < EPS) { done = true; break; }
        if (coreX.some((c) => (c - x) * (c - tx) < 0 || Math.abs(c - tx) < 0.3)) continue;
        const hit = (p: T) => p.strip === st && (Math.abs(p.x0 - x) < EPS || Math.abs(p.x1 - x) < EPS);
        const trial = out.map((ts) => ts.map((p) => (!hit(p) ? p : { ...p, x0: Math.abs(p.x0 - x) < EPS ? tx : p.x0, x1: Math.abs(p.x1 - x) < EPS ? tx : p.x1 })));
        const touched = trial.map((ts, u) => (ts.some((p, k) => p !== out[u]![k]) ? u : -1)).filter((u) => u >= 0);
        // geschrumpfte Stücke nicht unter die Mindestbreite (schmale Stücke, die schon vorher schmaler waren, bleiben erlaubt)
        const narrow = touched.some((u) => trial[u]!.some((p, k) => {
          const o = out[u]![k]!;
          const w = p.x1 - p.x0, w0 = o.x1 - o.x0;
          // breite Stücke nicht unter die Mindestbreite; schon schmalere (Stück neben dem Kern) höchstens bis 2,40 m (Raumbreite)
          return p !== o && w < w0 - EPS && (w0 >= opts.minWidth ? w < opts.minWidth - EPS : w < NARROW_MIN - EPS);
        }));
        const ok = !narrow && touched.every((u) => opts.areaOk(u, trial[u]!, out[u]!));
        if (!ok) continue;
        for (const u of touched) out[u] = trial[u]!;
        moved++;
        done = true;
        break;
      }
      void done;
    }
    for (const x of boundariesOf(out, st).filter((q) => !atCore(q))) {
      if (dist(x, best.ph, opts.axis) < EPS) onAxis++;
      else if (dist(x, best.ph, F) < EPS) onField++;
    }
  }
  return { tiles: out, moved, onAxis, onField, total, phase };
}
