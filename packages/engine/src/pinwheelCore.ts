/**
 * Windmühlen-Kern (Dok. 69 §14, Nutzer 22.11.2026): Treppenhaus eines Vieleck-Punkthauses mit vier Wohnungen, je eine an einer Kernseite.
 *
 * Der Kern wird je Gebäude gesucht, nicht fest vorgegeben („die Form hängt stark von der Geometrie und der Lage der Wohnungseingänge
 * ab, tendenziell A und D; Stichflure können je nach Türlage entfallen oder gekürzt werden; A hängt von der Aufzugsgeometrie ab“):
 *  - **A**: zweiläufige Treppe und Aufzug in Ecken des Kerns, der Vorraum dazwischen;
 *  - **D**: dreiläufige Treppe um den Aufzug (Aufzug im Treppenauge) als Block; der Block darf an eine Seite oder in eine Ecke rücken,
 *    der Vorraum ist dann ein Ring, ein U oder ein L (nicht benötigte Flurstücke entfallen).
 * Zulässig ist ein Kern, wenn vor der Aufzugstür eine Bewegungsfläche von 1,5 × 1,5 m frei bleibt, vor dem Treppenausgang ein Podest
 * von Laufbreite × 1,25 m, zwischen Einbauten und Kernwand keine Engstelle unter 1,20 m bleibt (PASS_MIN), der Vorraum zusammenhängt und
 * jede Kernseite ein mindestens 1,2 m langes Stück Vorraum (Wohnungstür) hat.
 * Wertung: Fläche + Abweichung der Wohnungstüren von der Seitenmitte (Gewicht DOOR_WEIGHT) + Seitenunterschied; die Tür rückt im
 * Vorraum-Stück so weit wie möglich zur Seitenmitte.
 *
 * Koordinaten: Kernrechteck [0, w] × [0, h]; Seiten 0 unten (y = 0), 1 rechts (x = w), 2 oben (y = h), 3 links (x = 0).
 */

export interface CoreRect { x0: number; y0: number; x1: number; y1: number }
export interface CoreDoor {
  side: 0 | 1 | 2 | 3;
  a: number;
  b: number;
  /** Kreuzteilung (Dok. 69 §15): Kernecke der Wohnung, zu der die Tür gehört */
  corner?: { x: number; y: number };
}
export interface PinwheelCoreLayout {
  kind: 'A' | 'D';
  w: number;
  h: number;
  /** Treppe: bei A ein Rechteck, bei D der Block ohne den Aufzug (U-Form als Polygon) */
  stair: { x: number; y: number }[];
  lift: CoreRect;
  /** Aufzugstür (Strecke auf dem Schachtrand) */
  liftDoor: [{ x: number; y: number }, { x: number; y: number }];
  /** Stufenlinien (nur A) */
  treads: [{ x: number; y: number }, { x: number; y: number }][];
  /** Wohnungstür je Seite: Abschnitt [a, b] längs der Seite (x bei Seite 0/2, y bei Seite 1/3) */
  doors: CoreDoor[];
  /** alle Vorraum-Stücke je Seite (dort darf die Tür liegen; die Teilung wählt sie nach der Laufrichtung der Wohnung) */
  contacts: CoreDoor[];
}

export interface CoreParams {
  /** Aufzugsschacht im Lichten: Breite an der Tür, Tiefe (die Schachtwände LIFT_WALL kommen an jeder freien Seite dazu) */
  liftW: number;
  liftD: number;
  /** zweiläufige Treppe außen: Breite (beide Läufe), Länge (Läufe + Zwischenpodest) */
  stairW: number;
  stairL: number;
  /** Laufbreite (dreiläufig: Breite der Läufe um den Aufzug) */
  flight: number;
}

/** Bewegungsfläche vor der Aufzugstür (m) */
export const LIFT_FRONT = 1.5;
/** Podesttiefe vor dem Treppenausgang (m, ≥ Laufbreite) */
export const STAIR_LANDING = 1.25;
/** kleinste Länge des Vorraums an einer Kernseite für die Wohnungstür (m) und Tiefe des Vorraums dort */
export const DOOR_MIN = 1.2;
/** Länge der Tür-Anlage (Eingang des Grundrisses) höchstens (m) */
export const DOOR_ZONE = 1.8;
/** lichte Mindestbreite zwischen Einbauten und zwischen Einbau und Kernwand (Nutzer 22.11.2026: 1,20 m, Mindestbreite eines Flurs) */
export const PASS_MIN = 1.2;

/** Abstand zweier Rechtecke (0 bei Berührung oder Überlappung) */
function gap(a: R, b: R): number {
  const dx = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));
  const dy = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
  return Math.hypot(dx, dy);
}

/** keine Engstellen: Einbauten liegen an der Kernwand bzw. aneinander oder halten mindestens PASS_MIN Abstand */
function clearOk(w: number, h: number, solids: R[]): boolean {
  const eps = 1e-6;
  for (const s of solids) for (const d of [s.x0, s.y0, w - s.x1, h - s.y1]) if (d > eps && d < PASS_MIN - eps) return false;
  for (let i = 0; i < solids.length; i++)
    for (let j = i + 1; j < solids.length; j++) {
      const g = gap(solids[i]!, solids[j]!);
      if (g > eps && g < PASS_MIN - eps) return false;
    }
  return true;
}

/** Suche bis so viel über der kleinsten zulässigen Fläche (m²) und Gewicht der Türabweichung von der Seitenmitte (m² je m) */
export const CORE_SLACK = 10;
export const DOOR_WEIGHT = 3;
/** Kernwand: so weit ragt die Außenwand der Wohnungsplatte in den Kern (host/windmill.ts EXT 0,25 m) – der Kern wird innen gesucht und
 *  um diese Stärke je Seite größer ausgegeben */
export const CORE_WALL = 0.25;
/** Schachtwand des Aufzugs (m) – an Seiten, an denen der Schacht an der Kernwand liegt, ist die Kernwand die Schachtwand */
export const LIFT_WALL = 0.25;

/**
 * Maße aus dem Gebäude [A]: über 13 m Höhe (Fußboden des obersten Geschosses) ein Aufzug für Krankentragen (MBO § 39 Abs. 4; Kabine
 * 1,1 × 2,1 m, Schacht im Lichten 1,65 × 2,6 m), sonst der barrierefreie Aufzug mit 630 kg (DIN EN 81-70 Typ 2: Kabine 1,1 × 1,4 m,
 * Tür 0,9 m, Schacht im Lichten 1,65 × 1,75 m); Schachtwände 0,25 m (Nutzer 12.12.2026: „korrektes Maß barrierefreier Aufzüge mit
 * echten 25 cm Wandstärken“). Zweiläufige Treppe:
 * Steigung ≤ 0,175 m, Auftritt 0,27 m, Läufe je 1,25 m breit, Zwischenpodest 1,25 m.
 */
export function coreParams(floorHeights: number[]): CoreParams {
  const hs = floorHeights.length ? floorHeights : [3, 3, 3, 3];
  const top = hs.slice(0, -1).reduce((s, x) => s + x, 0);
  const storey = hs.length > 1 ? Math.max(...hs.slice(1)) : hs[0]!;
  const risers = Math.ceil(storey / 0.175);
  const run = (Math.ceil(risers / 2) - 1) * 0.27;
  const stretcher = top > 13;
  return { liftW: 1.65, liftD: stretcher ? 2.6 : 1.75, stairW: 2.6, stairL: Math.ceil((run + STAIR_LANDING) * 10) / 10, flight: 1.25 };
}

type R = CoreRect;
const overlaps = (a: R, b: R, eps = 1e-6) => a.x0 < b.x1 - eps && b.x0 < a.x1 - eps && a.y0 < b.y1 - eps && b.y0 < a.y1 - eps;
const inside = (a: R, w: number, h: number, eps = 1e-6) => a.x0 >= -eps && a.y0 >= -eps && a.x1 <= w + eps && a.y1 <= h + eps;

/** Rechteck vor einer Rechteckseite (dir 0 unten, 1 rechts, 2 oben, 3 links), Tiefe d, Breite mindestens minW (mittig) */
function front(r: R, dir: number, d: number, minW: number): R {
  if (dir === 0 || dir === 2) {
    const cx = (r.x0 + r.x1) / 2;
    const hw = Math.max(minW, r.x1 - r.x0) / 2;
    return dir === 0 ? { x0: cx - hw, y0: r.y0 - d, x1: cx + hw, y1: r.y0 } : { x0: cx - hw, y0: r.y1, x1: cx + hw, y1: r.y1 + d };
  }
  const cy = (r.y0 + r.y1) / 2;
  const hh = Math.max(minW, r.y1 - r.y0) / 2;
  return dir === 1 ? { x0: r.x1, y0: cy - hh, x1: r.x1 + d, y1: cy + hh } : { x0: r.x0 - d, y0: cy - hh, x1: r.x0, y1: cy + hh };
}

/** Rechteck der Größe (sx, sy) an Ankerposition (ax, ay ∈ 0 | 0.5 | 1) im Kern */
function at(w: number, h: number, sx: number, sy: number, ax: number, ay: number): R {
  const x0 = ax * (w - sx);
  const y0 = ay * (h - sy);
  return { x0, y0, x1: x0 + sx, y1: y0 + sy };
}

interface Cand {
  kind: 'A' | 'D';
  solids: R[];
  /** frei zu haltende Flächen (Bewegungsfläche, Podest) */
  free: R[];
  lift: R;
  liftDir: number;
  stair: R;
  stairDir: number;
}

function candidates(w: number, h: number, p: CoreParams, mode: 'side' | 'cross' = 'side'): Cand[] {
  const out: Cand[] = [];
  // Ankerpunkte: Ecken; bei der Kreuzteilung auch Seitenmitten (die Ecken brauchen dort Vorraum, Dok. 69 §15)
  const anchors: readonly (readonly [number, number])[] =
    mode === 'cross' ? [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] : [[0, 0], [1, 0], [1, 1], [0, 1]];
  // A: Treppe und Aufzug an Ankerpunkten (längs waagrecht oder senkrecht, Ausgang an einer freien Stirnseite), Aufzugstür nach innen
  for (const [sx, sy] of anchors)
    for (const horiz of [true, false]) {
      const stair = at(w, h, horiz ? p.stairL : p.stairW, horiz ? p.stairW : p.stairL, sx, sy);
      // Ausgang an einer Stirnseite, die nicht an der Kernwand liegt
      const exits = (horiz ? [3, 1] : [0, 2]).filter((d) => (d === 3 ? stair.x0 > 1e-6 : d === 1 ? stair.x1 < w - 1e-6 : d === 0 ? stair.y0 > 1e-6 : stair.y1 < h - 1e-6));
      for (const stairDir of exits) {
        const landing = front(stair, stairDir, STAIR_LANDING, 0);
        for (const [lx, ly] of anchors) {
          if (lx === sx && ly === sy) continue;
          for (const liftDir of [0, 1, 2, 3]) {
            const vertDoor = liftDir === 0 || liftDir === 2;
            // Schacht außen: lichtes Maß + Wand an der Türseite + Wand an jeder Seite, die nicht an der Kernwand liegt
            const across = vertDoor ? lx : ly, along = vertDoor ? ly : lx;
            const backFree = along === 0.5 || (along === 0 ? liftDir === 0 || liftDir === 3 : liftDir === 2 || liftDir === 1);
            const ow = p.liftW + (across === 0.5 ? 2 : 1) * LIFT_WALL;
            const od = p.liftD + (backFree ? 2 : 1) * LIFT_WALL;
            const lift = at(w, h, vertDoor ? ow : od, vertDoor ? od : ow, lx, ly);
            // Tür nicht zur Außenseite des Kerns
            if ((liftDir === 0 && lift.y0 < 1e-6) || (liftDir === 2 && lift.y1 > h - 1e-6) || (liftDir === 1 && lift.x1 > w - 1e-6) || (liftDir === 3 && lift.x0 < 1e-6)) continue;
            out.push({ kind: 'A', solids: [stair, lift], free: [landing, front(lift, liftDir, LIFT_FRONT, LIFT_FRONT)], lift, liftDir, stair, stairDir });
          }
        }
      }
    }
  // D: Block aus Aufzug und dreiläufiger Treppe, offene Seite dir (Aufzugstür und Treppenausgänge), Block an 9 Ankerpositionen
  for (const dir of [0, 1, 2, 3]) {
    const vert = dir === 0 || dir === 2;
    // Aufzug im Treppenauge: Schachtwände ringsum
    const lw = p.liftW + 2 * LIFT_WALL;
    const ld = p.liftD + 2 * LIFT_WALL;
    const bw = lw + 2 * p.flight;
    const bd = ld + p.flight;
    const sx = vert ? bw : bd;
    const sy = vert ? bd : bw;
    for (const ax of [0, 0.5, 1])
      for (const ay of [0, 0.5, 1]) {
        const block = at(w, h, sx, sy, ax, ay);
        // Aufzug an der offenen Seite in der Mitte des Blocks
        let lift: R;
        if (dir === 0) lift = { x0: block.x0 + p.flight, y0: block.y0, x1: block.x1 - p.flight, y1: block.y0 + ld };
        else if (dir === 2) lift = { x0: block.x0 + p.flight, y0: block.y1 - ld, x1: block.x1 - p.flight, y1: block.y1 };
        else if (dir === 1) lift = { x0: block.x1 - ld, y0: block.y0 + p.flight, x1: block.x1, y1: block.y1 - p.flight };
        else lift = { x0: block.x0, y0: block.y0 + p.flight, x1: block.x0 + ld, y1: block.y1 - p.flight };
        // vor der offenen Seite: Bewegungsfläche des Aufzugs und Podest beider Treppenläufe über die ganze Blockbreite
        out.push({ kind: 'D', solids: [block], free: [front(block, dir, LIFT_FRONT, LIFT_FRONT)], lift, liftDir: dir, stair: block, stairDir: dir });
      }
  }
  return out;
}

/** Vorraum-Stücke je Seite: Abschnitte, deren Band der Tiefe DOOR_MIN frei von Einbauten ist */
function contacts(w: number, h: number, solids: R[]): { side: 0 | 1 | 2 | 3; a: number; b: number }[] {
  const out: { side: 0 | 1 | 2 | 3; a: number; b: number }[] = [];
  const bands: { side: 0 | 1 | 2 | 3; band: R; len: number; along: (r: R) => [number, number] }[] = [
    { side: 0, band: { x0: 0, y0: 0, x1: w, y1: DOOR_MIN }, len: w, along: (r) => [r.x0, r.x1] },
    { side: 1, band: { x0: w - DOOR_MIN, y0: 0, x1: w, y1: h }, len: h, along: (r) => [r.y0, r.y1] },
    { side: 2, band: { x0: 0, y0: h - DOOR_MIN, x1: w, y1: h }, len: w, along: (r) => [r.x0, r.x1] },
    { side: 3, band: { x0: 0, y0: 0, x1: DOOR_MIN, y1: h }, len: h, along: (r) => [r.y0, r.y1] },
  ];
  for (const bd of bands) {
    const blocked = solids.filter((s) => overlaps(s, bd.band)).map(bd.along).sort((x, y) => x[0] - y[0]);
    let t = 0;
    for (const [a, b] of [...blocked, [bd.len, bd.len] as [number, number]]) {
      if (a - t >= DOOR_MIN - 1e-6) out.push({ side: bd.side, a: t, b: a });
      t = Math.max(t, b);
    }
  }
  return out;
}

/** Kernecken (Kreuzteilung): je Ecke die Vorraum-Stücke auf den beiden halben Seiten, die an die Ecke stoßen (geschnitten auf die Hälfte) */
export const CORNERS = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] as const;
function cornerGroups(ds: CoreDoor[], w: number, h: number): CoreDoor[][] {
  return CORNERS.map((c) => {
    const out: CoreDoor[] = [];
    // waagrechte Seite an der Ecke (unten bei y = 0, oben bei y = 1), Hälfte zur Ecke
    const hs = c.y === 0 ? 0 : 2;
    const [ha, hb] = c.x === 0 ? [0, w / 2] : [w / 2, w];
    const vs = c.x === 0 ? 3 : 1;
    const [va, vb] = c.y === 0 ? [0, h / 2] : [h / 2, h];
    for (const d of ds) {
      if (d.side === hs) {
        const a = Math.max(d.a, ha);
        const b = Math.min(d.b, hb);
        if (b - a >= DOOR_MIN - 1e-6) out.push({ side: d.side, a, b, corner: { x: c.x * w, y: c.y * h } });
      }
      if (d.side === vs) {
        const a = Math.max(d.a, va);
        const b = Math.min(d.b, vb);
        if (b - a >= DOOR_MIN - 1e-6) out.push({ side: d.side, a, b, corner: { x: c.x * w, y: c.y * h } });
      }
    }
    return out;
  });
}

/** Vorraum zusammenhängend (Raster 0,1 m): von der Bewegungsfläche aus erreichbar sind alle freien Flächen und je Seite ein Türstück */
function connected(w: number, h: number, c: Cand, doors: CoreDoor[], mode: 'side' | 'cross' = 'side'): boolean {
  const groupsOf = (ds: CoreDoor[], ww: number, hh: number): CoreDoor[][] => (mode === 'cross' ? cornerGroups(ds, ww, hh) : [0, 1, 2, 3].map((sd) => ds.filter((d) => d.side === sd)));
  const g = 0.1;
  const nx = Math.round(w / g);
  const ny = Math.round(h / g);
  const solid = (x: number, y: number) => c.solids.some((s) => x > s.x0 && x < s.x1 && y > s.y0 && y < s.y1);
  const ok = new Uint8Array(nx * ny);
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) ok[j * nx + i] = solid((i + 0.5) * g, (j + 0.5) * g) ? 0 : 1;
  const cell = (x: number, y: number) => Math.min(nx - 1, Math.max(0, Math.floor(x / g))) + Math.min(ny - 1, Math.max(0, Math.floor(y / g))) * nx;
  const f0 = c.free[c.free.length - 1]!;
  const start = cell((f0.x0 + f0.x1) / 2, (f0.y0 + f0.y1) / 2);
  if (!ok[start]) return false;
  const seen = new Uint8Array(nx * ny);
  const st = [start];
  seen[start] = 1;
  while (st.length) {
    const k = st.pop()!;
    const i = k % nx;
    const j = (k - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const q = b * nx + a;
      if (ok[q] && !seen[q]) {
        seen[q] = 1;
        st.push(q);
      }
    }
  }
  for (const f of c.free) if (!seen[cell((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)]) return false;
  for (const group of groupsOf(doors, w, h)) {
    const reach = group.some((d) => {
      const m = (d.a + d.b) / 2;
      const p = d.side === 0 ? [m, g / 2] : d.side === 1 ? [w - g / 2, m] : d.side === 2 ? [m, h - g / 2] : [g / 2, m];
      return !!seen[cell(p[0]!, p[1]!)];
    });
    if (!reach) return false;
  }
  return true;
}

function layoutOf(w: number, h: number, c: Cand, p: CoreParams, doors: CoreDoor[], mode: 'side' | 'cross' = 'side'): PinwheelCoreLayout {
  const L = c.lift;
  const d = c.liftDir;
  const liftDoor: PinwheelCoreLayout['liftDoor'] =
    d === 0 ? [{ x: L.x0 + 0.4, y: L.y0 }, { x: L.x1 - 0.4, y: L.y0 }] : d === 2 ? [{ x: L.x0 + 0.4, y: L.y1 }, { x: L.x1 - 0.4, y: L.y1 }] : d === 1 ? [{ x: L.x1, y: L.y0 + 0.4 }, { x: L.x1, y: L.y1 - 0.4 }] : [{ x: L.x0, y: L.y0 + 0.4 }, { x: L.x0, y: L.y1 - 0.4 }];
  const S = c.stair;
  let stair: { x: number; y: number }[];
  const treads: PinwheelCoreLayout['treads'] = [];
  if (c.kind === 'A') {
    stair = [{ x: S.x0, y: S.y0 }, { x: S.x1, y: S.y0 }, { x: S.x1, y: S.y1 }, { x: S.x0, y: S.y1 }];
    // Stufen: quer zur Laufrichtung alle 0,27 m vom Ausgang bis vor das Zwischenpodest, Mittellinie zwischen den Läufen
    const horiz = S.x1 - S.x0 > S.y1 - S.y0 + 1e-6;
    const len = horiz ? S.x1 - S.x0 : S.y1 - S.y0;
    const runEnd = len - STAIR_LANDING;
    for (let s = 0.27; s < runEnd - 1e-6; s += 0.27) {
      if (horiz) {
        const x = c.stairDir === 1 ? S.x1 - s : S.x0 + s;
        treads.push([{ x, y: S.y0 }, { x, y: S.y1 }]);
      } else {
        const y = c.stairDir === 2 ? S.y1 - s : S.y0 + s;
        treads.push([{ x: S.x0, y }, { x: S.x1, y }]);
      }
    }
    if (horiz) {
      const ym = (S.y0 + S.y1) / 2;
      const xa = c.stairDir === 1 ? S.x1 : S.x0;
      const xb = c.stairDir === 1 ? S.x1 - runEnd : S.x0 + runEnd;
      treads.push([{ x: xa, y: ym }, { x: xb, y: ym }]);
    } else {
      const xm = (S.x0 + S.x1) / 2;
      const ya = c.stairDir === 2 ? S.y1 : S.y0;
      const yb = c.stairDir === 2 ? S.y1 - runEnd : S.y0 + runEnd;
      treads.push([{ x: xm, y: ya }, { x: xm, y: yb }]);
    }
  } else {
    // U um den Aufzug: Block ohne Schacht (Schacht an der offenen Seite)
    const B = S;
    if (d === 0) stair = [{ x: B.x0, y: B.y0 }, { x: L.x0, y: B.y0 }, { x: L.x0, y: L.y1 }, { x: L.x1, y: L.y1 }, { x: L.x1, y: B.y0 }, { x: B.x1, y: B.y0 }, { x: B.x1, y: B.y1 }, { x: B.x0, y: B.y1 }];
    else if (d === 2) stair = [{ x: B.x0, y: B.y0 }, { x: B.x1, y: B.y0 }, { x: B.x1, y: B.y1 }, { x: L.x1, y: B.y1 }, { x: L.x1, y: L.y0 }, { x: L.x0, y: L.y0 }, { x: L.x0, y: B.y1 }, { x: B.x0, y: B.y1 }];
    else if (d === 1) stair = [{ x: B.x0, y: B.y0 }, { x: B.x1, y: B.y0 }, { x: B.x1, y: L.y0 }, { x: L.x0, y: L.y0 }, { x: L.x0, y: L.y1 }, { x: B.x1, y: L.y1 }, { x: B.x1, y: B.y1 }, { x: B.x0, y: B.y1 }];
    else stair = [{ x: B.x0, y: B.y0 }, { x: B.x1, y: B.y0 }, { x: B.x1, y: B.y1 }, { x: B.x0, y: B.y1 }, { x: B.x0, y: L.y1 }, { x: L.x1, y: L.y1 }, { x: L.x1, y: L.y0 }, { x: B.x0, y: L.y0 }];
  }
  void p;
  if (mode === 'cross') {
    // Kreuzteilung: je Kernecke das längste Vorraum-Stück auf den halben Seiten an der Ecke, Tür mittig darin
    const groups = cornerGroups(doors, w, h);
    const best: CoreDoor[] = groups.map((g) => {
      const dd = g.slice().sort((x, y) => y.b - y.a - (x.b - x.a))[0]!;
      const m = (dd.a + dd.b) / 2;
      const half = Math.min(DOOR_ZONE, dd.b - dd.a) / 2;
      return { ...dd, a: m - half, b: m + half };
    });
    return { kind: c.kind, w, h, stair, lift: L, liftDoor, treads, doors: best, contacts: groups.flat() };
  }
  // je Seite die Tür-Anlage (höchstens DOOR_ZONE) so nah an der Seitenmitte wie das Vorraum-Stück erlaubt (Messung 22.11.2026: Türen
  // am Anfang der Kernseite, an der Trennwand über dem Kern, fanden keinen Grundriss; in der Mitte plante jede Wohnung)
  const best: CoreDoor[] = [];
  for (const side of [0, 1, 2, 3] as const) {
    const mid = (side === 0 || side === 2 ? w : h) / 2;
    let pick: CoreDoor | null = null;
    let dev = Infinity;
    for (const dd of doors.filter((x) => x.side === side)) {
      const len = Math.min(DOOR_ZONE, dd.b - dd.a);
      const cx = Math.max(dd.a + len / 2, Math.min(dd.b - len / 2, mid));
      if (Math.abs(cx - mid) < dev) {
        dev = Math.abs(cx - mid);
        pick = { side, a: cx - len / 2, b: cx + len / 2 };
      }
    }
    best.push(pick!);
  }
  return { kind: c.kind, w, h, stair, lift: L, liftDoor, treads, doors: best, contacts: doors };
}

/** kleinster zulässiger Windmühlen-Kern (A oder D) für die Maße; null, wenn bis 9,5 m keiner passt */
export function pinwheelCore(p: CoreParams, opts: { kinds?: ('A' | 'D')[]; doorWeight?: number; slack?: number } = {}): PinwheelCoreLayout | null {
  const doorWeight = opts.doorWeight ?? DOOR_WEIGHT;
  const slack = opts.slack ?? CORE_SLACK;
  const sizes: { w: number; h: number }[] = [];
  for (let w = 4.5; w <= 9.5 + 1e-9; w += 0.1) for (let h = 4.5; h <= 9.5 + 1e-9; h += 0.1) sizes.push({ w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 });
  sizes.sort((a, b) => a.w * a.h - b.w * b.h);
  let best: { lay: PinwheelCoreLayout; score: number } | null = null;
  let minArea = Infinity;
  for (const { w, h } of sizes) {
    const area = w * h;
    if (area > minArea + slack) break;
    for (const c of candidates(w, h, p)) {
      if (opts.kinds && !opts.kinds.includes(c.kind)) continue;
      if (!c.solids.every((s) => inside(s, w, h))) continue;
      if (c.solids.length > 1 && overlaps(c.solids[0]!, c.solids[1]!)) continue;
      if (!c.free.every((f) => inside(f, w, h) && c.solids.every((s) => !overlaps(f, s)))) continue;
      if (!clearOk(w, h, c.solids)) continue;
      const doors = contacts(w, h, c.solids);
      if (![0, 1, 2, 3].every((s) => doors.some((d) => d.side === s))) continue;
      if (!connected(w, h, c, doors)) continue;
      minArea = Math.min(minArea, area);
      const lay = layoutOf(w, h, c, p, doors);
      // Wertung: Fläche + DOOR_WEIGHT je m Abweichung der Türmitte von der Seitenmitte + etwas für ungleiche Seiten (Arme gleich groß)
      const dev = lay.doors.reduce((acc, d) => acc + Math.abs((d.a + d.b) / 2 - (d.side === 0 || d.side === 2 ? w : h) / 2), 0);
      const score = area + doorWeight * dev + Math.abs(w - h);
      if (!best || score < best.score - 1e-9) best = { lay, score };
    }
  }
  return best ? withWall(best.lay, CORE_WALL) : null;
}

/**
 * Symmetrie k (0–7) des Kerns: 0–3 Drehung um k·90° gegen den Uhrzeigersinn, 4–7 zuvor an der Senkrechten gespiegelt. Seiten und
 * Vorraum-Stücke folgen.
 */
export function transformCore(l: PinwheelCoreLayout, k: number): PinwheelCoreLayout {
  let cur = l;
  if (k >= 4) cur = mirrorX(cur);
  for (let i = 0; i < k % 4; i++) cur = rot90(cur);
  return cur;
}

function mapLayout(l: PinwheelCoreLayout, w: number, h: number, f: (q: { x: number; y: number }) => { x: number; y: number }, door: (d: CoreDoor) => CoreDoor): PinwheelCoreLayout {
  const rect = (r: CoreRect): CoreRect => {
    const a = f({ x: r.x0, y: r.y0 });
    const b = f({ x: r.x1, y: r.y1 });
    return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
  };
  const door2 = (d: CoreDoor): CoreDoor => ({ ...door(d), ...(d.corner ? { corner: f(d.corner) } : {}) });
  return { ...l, w, h, stair: l.stair.map(f), lift: rect(l.lift), liftDoor: [f(l.liftDoor[0]), f(l.liftDoor[1])], treads: l.treads.map(([a, b]) => [f(a), f(b)]), doors: l.doors.map(door2), contacts: l.contacts.map(door2) };
}

/** an der Senkrechten x = w/2 spiegeln: Seite 1 ↔ 3, Lage längs Seite 0/2 gespiegelt */
function mirrorX(l: PinwheelCoreLayout): PinwheelCoreLayout {
  const w = l.w;
  return mapLayout(l, l.w, l.h, (q) => ({ x: w - q.x, y: q.y }), (d) =>
    d.side === 0 || d.side === 2 ? { side: d.side, a: w - d.b, b: w - d.a } : { side: (d.side === 1 ? 3 : 1) as 1 | 3, a: d.a, b: d.b });
}

/** um 90° gegen den Uhrzeigersinn: (x, y) → (h − y, x); neue Breite h, Höhe w; Seite s → s + 1 */
function rot90(l: PinwheelCoreLayout): PinwheelCoreLayout {
  const { w, h } = l;
  return mapLayout(l, h, w, (q) => ({ x: h - q.y, y: q.x }), (d) => {
    // alte Seite 0 (y = 0, längs x) → neue Seite 1 (x = h, längs y = x): gleiche Lage
    if (d.side === 0) return { side: 1, a: d.a, b: d.b };
    // alte Seite 1 (x = w, längs y) → neue Seite 2 (y = w, längs x = h − y)
    if (d.side === 1) return { side: 2, a: h - d.b, b: h - d.a };
    // alte Seite 2 (y = h, längs x) → neue Seite 3 (x = 0, längs y = x)
    if (d.side === 2) return { side: 3, a: d.a, b: d.b };
    // alte Seite 3 (x = 0, längs y) → neue Seite 0 (y = 0, längs x = h − y)
    return { side: 0, a: h - d.b, b: h - d.a };
  });
}

/**
 * alle zulässigen Kerne bis `slack` m² über dem kleinsten (je Größe und Bauart der nach eigener Türwertung beste), nach Fläche sortiert,
 * höchstens `max` – die Teilung wählt daraus mit der Laufrichtung der Wohnungen (fan.ts)
 */
export function pinwheelCores(p: CoreParams, opts: { slack?: number; max?: number; mode?: 'side' | 'cross' } = {}): PinwheelCoreLayout[] {
  const mode = opts.mode ?? 'side';
  const slack = opts.slack ?? 12;
  const max = opts.max ?? 120;
  const sizes: { w: number; h: number }[] = [];
  for (let w = 4.5; w <= 9.5 + 1e-9; w += 0.1) for (let h = 4.5; h <= 9.5 + 1e-9; h += 0.1) sizes.push({ w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 });
  sizes.sort((a, b) => a.w * a.h - b.w * b.h);
  const out: PinwheelCoreLayout[] = [];
  let minArea = Infinity;
  for (const { w, h } of sizes) {
    const area = w * h;
    if (area > minArea + slack || out.length >= max) break;
    const perKind = new Map<string, { lay: PinwheelCoreLayout; dev: number }>();
    for (const c of candidates(w, h, p, mode)) {
      if (!c.solids.every((s) => inside(s, w, h))) continue;
      if (c.solids.length > 1 && overlaps(c.solids[0]!, c.solids[1]!)) continue;
      if (!c.free.every((f) => inside(f, w, h) && c.solids.every((s) => !overlaps(f, s)))) continue;
      if (!clearOk(w, h, c.solids)) continue;
      const doors = contacts(w, h, c.solids);
      if (mode === 'cross' ? !cornerGroups(doors, w, h).every((g) => g.length) : ![0, 1, 2, 3].every((s) => doors.some((d) => d.side === s))) continue;
      if (!connected(w, h, c, doors, mode)) continue;
      minArea = Math.min(minArea, area);
      const lay = layoutOf(w, h, c, p, doors, mode);
      const dev = lay.doors.reduce((acc, d) => acc + Math.abs((d.a + d.b) / 2 - (d.side === 0 || d.side === 2 ? w : h) / 2), 0);
      const prev = perKind.get(c.kind);
      if (!prev || dev < prev.dev) perKind.set(c.kind, { lay, dev });
    }
    for (const { lay } of perKind.values()) out.push(withWall(lay, CORE_WALL));
  }
  return out;
}

/** Kern innen → außen: Wandstärke t ringsum, Einbauten und Türen verschoben */
function withWall(l: PinwheelCoreLayout, t: number): PinwheelCoreLayout {
  const m = (q: { x: number; y: number }) => ({ x: q.x + t, y: q.y + t });
  return {
    ...l,
    w: Math.round((l.w + 2 * t) * 100) / 100,
    h: Math.round((l.h + 2 * t) * 100) / 100,
    stair: l.stair.map(m),
    lift: { x0: l.lift.x0 + t, y0: l.lift.y0 + t, x1: l.lift.x1 + t, y1: l.lift.y1 + t },
    liftDoor: [m(l.liftDoor[0]), m(l.liftDoor[1])],
    treads: l.treads.map(([a, b]) => [m(a), m(b)]),
    doors: l.doors.map((d) => ({ ...d, a: d.a + t, b: d.b + t, ...(d.corner ? { corner: { x: d.corner.x === 0 ? 0 : d.corner.x + 2 * t, y: d.corner.y === 0 ? 0 : d.corner.y + 2 * t } } : {}) })),
    contacts: l.contacts.map((d) => ({ ...d, a: d.a + t, b: d.b + t, ...(d.corner ? { corner: { x: d.corner.x === 0 ? 0 : d.corner.x + 2 * t, y: d.corner.y === 0 ? 0 : d.corner.y + 2 * t } } : {}) })),
  };
}
