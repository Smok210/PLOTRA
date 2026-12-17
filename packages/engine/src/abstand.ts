/**
 * Abstandsflächen (setback areas) after the German model building code (§ 6 MBO, Fassung 09/2024). The engine has no
 * Landesrecht switch: the values used here – 0.4 H, at least 3 m (§ 6 Abs. 5 S. 1), 75° (Abs. 3 Nr. 1), roofs below 70°
 * one third (Abs. 4), street middle (Abs. 2) – are the same in the MBO, § 6 SächsBO and Art. 6 BayBO (checked 17.11.2026
 * against the texts; profiles in packages/floorplan/src/data/state-profiles.json). A Land with other values would pass
 * them in `SetbackRules` (factor, minDepth). Rule:
 * in front of every external wall lies a free strip of depth `factor · H` (0.4 H), at least `minDepth` (3 m).
 * It must lie on the building's own plot and must not overlap another one; walls of the same building that stand
 * at more than 75° to each other are exempt from the overlap rule (inner corners).
 * Roofs (§ 6 Abs. 4 MBO/SächsBO, VwVSächsBO figures): eaves walls H = Hw + D/3 (pitch < 70°, else + D); gable walls are walls up
 * to the roof outline, so the area follows the gable (depth 0.4 · local height, pentagon / trapezoid); the high wall of
 * a monopitch roof reaches Hw + D. Not modelled: Baulast, 16 m privilege, Gewerbegebiete, dormers, sloped terrain,
 * the § 6 Abs. 5 relief for GK 1/2.
 */
import polygonClipping from 'polygon-clipping';
import { add, centroid, clipPolygon, dist, dot, ensureCCW, mul, norm, perp, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
import { profileHeightAt, profileRise, roofChain, roofProfile } from './roofProfile.js';
import type { Roof } from './types.js';

/**
 * Vorbauten (Dok. 68 §5.5, Stufe 4): bei der Bemessung der Abstandsflächen außer Betracht, wenn sie die Bedingungen des Landes
 * erfüllen. Werte aus den amtlich abgerufenen Fassungen (Referenzkorpus, Abruf 13.11.2026), § 6 Abs. 6 Nr. 2 bzw. Art. 6 / § 5:
 * - `maxDepth`: höchstens so weit vor die Außenwand,
 * - `maxShare`: insgesamt höchstens dieser Anteil der Breite der Außenwand (null = kein Anteilskriterium),
 * - `maxEach`: jeder Vorbau höchstens so breit (BayBO: je 5 m, LBO BW: 5 m),
 * - `minBoundaryDist`: Abstand der Vorderseite zur gegenüberliegenden Nachbargrenze (zur Straße hin nicht gefordert).
 */
export interface ProjectionRule {
  law: string;
  maxDepth: number;
  maxShare: number | null;
  maxEach: number | null;
  minBoundaryDist: number;
}

export const PROJECTION_RULES: Readonly<Record<string, ProjectionRule>> = {
  MBO: { law: 'MBO § 6 Abs. 6 Nr. 2', maxDepth: 1.5, maxShare: 1 / 3, maxEach: null, minBoundaryDist: 2 },
  SN: { law: 'SächsBO § 6 Abs. 6 Nr. 2', maxDepth: 1.5, maxShare: 1 / 3, maxEach: null, minBoundaryDist: 2 },
  BY: { law: 'BayBO Art. 6 Abs. 6 Nr. 2', maxDepth: 1.5, maxShare: 1 / 3, maxEach: 5, minBoundaryDist: 2 },
  NW: { law: 'BauO NRW § 6 Abs. 6 Nr. 2', maxDepth: 1.6, maxShare: 1 / 3, maxEach: null, minBoundaryDist: 2 },
  TH: { law: 'ThürBO § 6 Abs. 6 Nr. 2', maxDepth: 1.6, maxShare: 1 / 3, maxEach: null, minBoundaryDist: 2 },
  HH: { law: 'HBauO § 6 Abs. 6 Nr. 2', maxDepth: 1.5, maxShare: 1 / 3, maxEach: null, minBoundaryDist: 2.5 },
  BW: { law: 'LBO BW § 5 Abs. 6 Nr. 2', maxDepth: 1.5, maxShare: null, maxEach: 5, minBoundaryDist: 2 },
};

/** Regel des Landes (ISO-Kürzel wie „SN“); andere Länder und unbekannte Standorte: MBO (Näherung) */
export function projectionRuleFor(land?: string | null): ProjectionRule & { exact: boolean } {
  const r = land ? PROJECTION_RULES[land] : undefined;
  return r ? { ...r, exact: true } : { ...PROJECTION_RULES.MBO!, exact: false };
}

export interface SetbackRules {
  enabled: boolean;
  /** Bundesland (ISO 3166-2 ohne „DE-“) für die Vorbauten-Regel; fehlt = MBO */
  land?: string | null;
  /** Vorbauten nach Landesrecht außer Betracht lassen (Standard aus, Schalter in der App) */
  projections?: boolean;
  /** share of the wall height (MBO/SächsBO: 0.4) */
  factor: number;
  /** minimum depth in m (3 m) */
  minDepth: number;
  /** walls at more than this angle to each other may overlap (75°) */
  exemptAngleDeg: number;
  /** plot edges bordering a public street (zone-local), with half the street width */
  streets?: { a: V; b: V; half: number }[];
  /**
   * User setting (default off): setback areas of the same building may overlap and a wing may stand in the
   * building's own area (courtyards). § 6 (3) SächsBO/MBO by its wording forbids overlaps also within one building
   * except for walls at > 75°; the switch follows the user's approval practice. Buildings of one `group` (e.g. on a
   * shared underground garage) count as one building.
   */
  overlapSameBuilding?: boolean;
  /**
   * Grenzbebauung (Nutzer 20.11.2026, geschlossene Bauweise, § 6 Abs. 1 S. 3 MBO/SächsBO): a wall standing on a plot
   * edge to a neighbour (no street) needs no setback area there – neither the new wall nor a neighbour's wall on that
   * line (firewall). Per zone: `zone.properties.boundaryBuilding`; the generator passes it here.
   */
  boundaryBuilding?: boolean;
  /**
   * Anbaukanten (Dok. 121 K1, Nutzer 14.12.2026: Vorgabe): Nachbarkanten, an denen ein Nachbarhaus mit seiner Brandwand auf der
   * Grenze steht (`firewallEdges`). Dort gilt die Grenzbebauung wie mit `boundaryBuilding`, aber nur für diese Kanten.
   * Koordinaten wie das geprüfte Grundstück (im Generator zonenlokal).
   */
  boundaryEdges?: { a: V; b: V }[];
  /**
   * Feste Tiefe je Gebäudeklasse statt factor · H (MV § 6 Abs. 5 LBauO M-V: GK 1–3 3 m, GK 4 4 m, GK 5 5 m). Die
   * Gebäudeklasse wird aus der Wandhöhe geschätzt (gkOfWallHeight, ANNAHME: Fußboden oberstes Geschoss = H − 3,00 m).
   */
  depthByGK?: { GK3: number; GK4: number; GK5: number };
}

/** ANNAHME: Abstand Wandoberkante – Fußboden des obersten Geschosses (Geschoss + Attika), für die Gebäudeklasse aus H */
export const WALL_TOP_ABOVE_TOP_FFL = 3.0;
/** Gebäudeklasse aus der Wandhöhe (m): FFB oben ≤ 7 m → GK 1–3, ≤ 13 m → GK 4, sonst GK 5 (§ 2 Abs. 3 MBO) */
export const gkOfWallHeight = (h: number): 'GK3' | 'GK4' | 'GK5' => {
  const ffl = h - WALL_TOP_ABOVE_TOP_FFL;
  return ffl <= 7 + 1e-9 ? 'GK3' : ffl <= 13 + 1e-9 ? 'GK4' : 'GK5';
};

export const DEFAULT_SETBACK_RULES: SetbackRules = { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 };

/** Generator default: off; the UI switches it on per zone. */
export const resolveSetbackRules = (r?: Partial<SetbackRules> | null): SetbackRules => ({ ...DEFAULT_SETBACK_RULES, ...(r ?? {}), enabled: r?.enabled ?? false });

export const setbackDepth = (height: number, rules: SetbackRules = DEFAULT_SETBACK_RULES): number =>
  rules.depthByGK ? rules.depthByGK[gkOfWallHeight(height)] : Math.max(rules.minDepth, rules.factor * height);

/**
 * Pitched roof over one strip part: profile across `across` (unit vector, centred on `center`, width `span`);
 * monopitch rises towards +across (−across when flipped). Same geometry as the web roof renderer.
 */
export interface PartRoof {
  roof: Exclude<Roof, { type: 'flat' }>;
  center: V;
  across: V;
  span: number;
}

/** A building as solid strips (world/zone coordinates): each part a convex quad with its (eaves) height and roof. */
export interface SetbackBuilding {
  id: string;
  /** Buildings of the same group (e.g. on one underground garage) count as one building */
  group?: string;
  /** Id of the building complex (abutting parts of a split block) – merged before the check */
  complex?: string;
  /** `base`: Unterkante (m über Gelände) eines Teils im Geschossstapel (Dok. 68); fehlt = 0 */
  /** `block`: Hausabschnitt des Teils (gestapelte Gebäude, Dok. 126) – nur zur Zuordnung, die Prüfung liest es nicht */
  parts: { quad: V[]; height: number; roof?: PartRoof; base?: number; block?: number }[];
}


/**
 * Roof of a strip quad `[a−n·w/2, b−n·w/2, b+n·w/2, a+n·w/2]` (segmentRect order). Ridge along the strip, or across it
 * (`rotated`, gable / truncated gable): then the profile spans the strip length.
 */
export function partRoof(roof: Roof | undefined, quad: V[]): PartRoof | undefined {
  if (!roof || roof.type === 'flat' || quad.length !== 4) return undefined;
  const dir = norm(sub(quad[1], quad[0]));
  const len = dist(quad[0], quad[1]);
  const wid = dist(quad[1], quad[2]);
  if (len < 1e-6 || wid < 1e-6) return undefined;
  const rotated = (roof.type === 'gable' || roof.type === 'truncatedGable') && roof.rotated;
  return { roof, center: centroid(quad), across: rotated ? dir : perp(dir), span: rotated ? len : wid };
}

/** Roof height above the eaves at profile coordinate u (−span/2 … span/2), from the shared cross-section (roofProfile.ts). */
export function roofHeightAt(r: PartRoof, u: number): number {
  const h = r.span / 2;
  const prof = roofProfile(r.roof, r.span);
  return prof ? profileHeightAt(prof, Math.max(-h, Math.min(h, u))) : 0;
}

/** Highest point of the roof above the eaves (D). */
export function roofRise(r: PartRoof): number {
  const prof = roofProfile(r.roof, r.span);
  return prof ? profileRise(prof) : 0;
}

/** Profile break points (u) where the roof height changes slope. */
function roofBreaks(r: PartRoof): number[] {
  const prof = roofProfile(r.roof, r.span);
  if (!prof) return [];
  const h = r.span / 2;
  return [...new Set(roofChain(prof).pts.map((p) => p[0]).filter((u) => Math.abs(u) < h - 1e-9))];
}

export type SetbackIssue = 'plot' | 'overlap' | 'building';

export interface SetbackArea {
  buildingId: string;
  /** rectangle in front of the wall: [wall start, wall end, outer end, outer start] */
  polygon: V[];
  depth: number;
  height: number;
  /** outward normal of the wall */
  normal: V;
  ok: boolean;
  issues: SetbackIssue[];
  /** area (m²) of the rectangle falling off the plot or onto another area/building */
  conflictArea: number;
  /**
   * Notes that do not count as a violation. 'street': the area reaches past the middle of an adjoining street
   * (§ 6 Abs. 2 MBO/SächsBO). Since 20.11.2026 (user) only a note – in built-up streets this is common and usually
   * settled by the building line or a deviation (Abweichung).
   */
  notes?: ('street' | 'boundary')[];
  /** area (m²) beyond the street middle (note 'street') */
  streetExcess?: number;
  /** Teile der Fläche jenseits der Straßenmitte (Hinweis 'street'), zum Markieren im Plan (Nutzer 17.12.2026) */
  streetParts?: V[][];
  /** Unterkante der Wand über Gelände (Geschossstapel, Dok. 68); fehlt = 0 */
  base?: number;
  /**
   * Vorbau (Dok. 68 §5.5): die Fläche beginnt an der Außenwand dahinter (`polygon`); `ownCheck` ist der Teil vor der Vorderseite
   * des Vorbaus, gegen den das eigene Gebäude geprüft wird; `projection` = wie weit der Vorbau vortritt (m)
   */
  projection?: number;
  ownCheck?: V[];
  /** Länge der ganzen Wand, zu der die Fläche gehört (m) – kurze Sprungwände der Plastizität, s. STEP_WALL */
  wallLength?: number;
}

/**
 * Sprung- und Leibungswände (Plastizität, Loggien, Vor- und Rücksprünge bis 2 m, Nutzer 26.11.2026): ihre Flächen schneiden
 * sich mit Flächen und Teilen desselben Gebäudes zwangsläufig (gegenüberliegende Leibungen einer Loggia, Nachbarvorsprung).
 * Wie Vorbauten (§ 6 Abs. 6 MBO) bleiben solche Konflikte innerhalb eines Gebäudes außer Betracht; Grundstücksgrenze und
 * andere Gebäude prüft die Fläche weiter.
 */
const STEP_WALL = 2;

/** Ein außer Betracht gelassener Vorbau (Vorderseite a–c, Tiefe, Rechtsgrundlage) */
export interface ProjectionInfo {
  buildingId: string;
  a: V;
  c: V;
  depth: number;
  law: string;
}

export interface SetbackCheck {
  areas: SetbackArea[];
  violations: number;
  conflictArea: number;
  /** areas with a note 'street' only (past the street middle), not counted in `violations`; Grenzbebauung walls carry 'boundary' */
  notes: number;
  /** m² beyond the street middle */
  streetExcessArea: number;
  /** setback areas of existing (context) buildings that reach onto the checked plots, with their conflicts */
  context?: SetbackArea[];
  /** Straßenmitte vor den Straßenkanten der geprüften Grundstücke (Linienstücke), damit Überschreitungen erkennbar sind */
  streetMiddles?: [V, V][];
  /** Vorbauten, die nach Landesrecht außer Betracht blieben (Dok. 68 §5.5) */
  projections?: ProjectionInfo[];
  /** angewandte Vorbauten-Regel; `exact` = eigenes Landesrecht, sonst MBO als Näherung */
  projectionRule?: ProjectionRule & { exact: boolean };
}

const SAMPLE = 0.5;

/** Exposed wall runs of a building: quad edges not covered by another part of the same building. */
export interface ExposedWall {
  a: V;
  c: V;
  normal: V;
  height: number;
  roof?: PartRoof;
  base: number;
  /** Vorbau: Vorderseite liegt so weit vor der Außenwand (a/c schon auf die Außenwand zurückgesetzt) */
  projection?: number;
}

function exposedWalls(b: SetbackBuilding): ExposedWall[] {
  const out: ExposedWall[] = [];
  const quads = b.parts.map((p) => ({ quad: ensureCCW(p.quad), height: p.height, roof: p.roof, base: p.base ?? 0 }));
  // verdeckt: am Boden stehende Teile wie bisher von jedem anderen Teil; ein hochliegender Teil (Staffel, Auskragung)
  // nur von einem Teil, der seinen ganzen Höhenbereich abdeckt
  const covers = (o: { base: number; height: number }, q: { base: number; height: number }) => o.base <= q.base + 0.01 && (q.base <= 0.01 || o.height >= q.height - 0.01);
  quads.forEach((q, qi) => {
    const n = q.quad.length;
    for (let i = 0; i < n; i++) {
      const p0 = q.quad[i];
      const p1 = q.quad[(i + 1) % n];
      const L = dist(p0, p1);
      if (L < 0.3) continue;
      const dir = norm(sub(p1, p0));
      const normal = { x: dir.y, y: -dir.x }; // outward for CCW
      const steps = Math.max(1, Math.round(L / SAMPLE));
      let runStart: number | null = null;
      const flush = (endT: number) => {
        if (runStart !== null && endT - runStart > 0.3) out.push({ a: add(p0, mul(dir, runStart)), c: add(p0, mul(dir, endT)), normal, height: q.height, roof: q.roof, base: q.base });
        runStart = null;
      };
      for (let s = 0; s < steps; s++) {
        const t0 = (s / steps) * L;
        const tm = ((s + 0.5) / steps) * L;
        const probe = add(add(p0, mul(dir, tm)), mul(normal, 0.05));
        const covered = quads.some((o, oi) => oi !== qi && covers(o, q) && pointInPolygon(probe, o.quad));
        if (covered) flush(t0);
        else if (runStart === null) runStart = t0;
      }
      flush(L);
    }
  });
  return out;
}

/**
 * Wall height profile along a wall run (SächsBO § 6 Abs. 4): list of (s, H) with H linear in between.
 * - eaves wall (parallel to the ridge): constant Hw + h(edge) + roof above the wall (⅓ below 70°, else fully);
 *   a monopitch's high wall thus reaches Hw + D;
 * - gable wall (across the ridge): the gable is wall → H(s) = Hw + h(u(s)), counted fully;
 * - other (oblique) walls: conservative Hw + D.
 */
export function wallHeightProfile(a: V, c: V, Hw: number, r: PartRoof | undefined): { s: number; H: number }[] {
  const L = dist(a, c);
  if (!r) return [{ s: 0, H: Hw }, { s: L, H: Hw }];
  const dir = norm(sub(c, a));
  const cu = Math.abs(dot(dir, r.across));
  const D = roofRise(r);
  if (cu < 0.2) {
    const uE = dot(sub(mul(add(a, c), 0.5), r.center), r.across);
    const top = roofHeightAt(r, uE);
    const above = Math.max(0, D - top);
    const H = Hw + top + (r.roof.angle < 70 ? above / 3 : above);
    return [{ s: 0, H }, { s: L, H }];
  }
  if (cu > 0.95) {
    const u0 = dot(sub(a, r.center), r.across);
    const du = dot(dir, r.across);
    const ss = new Set<number>([0, L]);
    for (const ub of roofBreaks(r)) {
      const s = (ub - u0) / du;
      if (s > 1e-6 && s < L - 1e-6) ss.add(s);
    }
    return [...ss].sort((x, y) => x - y).map((s) => ({ s, H: Hw + roofHeightAt(r, u0 + du * s) }));
  }
  return [{ s: 0, H: Hw + D }, { s: L, H: Hw + D }];
}

/** All setback areas of the buildings (without checks). Walls with a varying height give one trapezoid per piece. */
export function setbackAreas(
  buildings: SetbackBuilding[],
  rules: SetbackRules = DEFAULT_SETBACK_RULES,
  adjust?: (b: SetbackBuilding, walls: ExposedWall[]) => ExposedWall[],
): SetbackArea[] {
  const areas: SetbackArea[] = [];
  for (const b of buildings) {
    const walls0 = exposedWalls(b);
    for (const w of adjust ? adjust(b, walls0) : walls0) {
      const prof = wallHeightProfile(w.a, w.c, w.height, w.roof);
      const dir = norm(sub(w.c, w.a));
      // depth = max(min, f·H): insert the points where f·H crosses the minimum so each piece is linear (convex)
      const pts: { s: number; H: number }[] = [];
      // feste Tiefe je Gebäudeklasse (MV): eine Tiefe je Wand, Klasse aus ihrer höchsten Stelle (Giebel) – keine Stufen am Giebel
      const fixed = rules.depthByGK ? rules.depthByGK[gkOfWallHeight(Math.max(...prof.map((x) => x.H)))] : null;
      for (let i = 0; i < prof.length; i++) {
        if (i > 0) {
          const p = prof[i - 1];
          const q = prof[i];
          const Hm = rules.minDepth / rules.factor;
          if ((p.H - Hm) * (q.H - Hm) < 0) pts.push({ s: p.s + ((Hm - p.H) / (q.H - p.H)) * (q.s - p.s), H: Hm });
        }
        pts.push(prof[i]);
      }
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1];
        const q = pts[i];
        if (q.s - p.s < 0.05) continue;
        const d0 = fixed ?? setbackDepth(p.H, rules);
        const d1 = fixed ?? setbackDepth(q.H, rules);
        const A = add(w.a, mul(dir, p.s));
        const C = add(w.a, mul(dir, q.s));
        areas.push({
          buildingId: b.id,
          wallLength: dist(w.a, w.c),
          polygon: [A, C, add(C, mul(w.normal, d1)), add(A, mul(w.normal, d0))],
          depth: Math.max(d0, d1),
          height: Math.max(p.H, q.H),
          normal: w.normal,
          ok: true,
          issues: [],
          conflictArea: 0,
          ...(w.base > 0.01 ? { base: w.base } : {}),
          ...(w.projection
            ? {
                projection: w.projection,
                ownCheck: [add(A, mul(w.normal, w.projection)), add(C, mul(w.normal, w.projection)), add(C, mul(w.normal, Math.max(d1, w.projection + 0.01))), add(A, mul(w.normal, Math.max(d0, w.projection + 0.01)))],
              }
            : {}),
        });
      }
    }
  }
  return areas;
}

/** Bounding boxes, cached per polygon: most pairs of areas / parts are far apart and need no clipping at all. */
type Box = [number, number, number, number];
const boxes = new WeakMap<V[], Box>();
const boxOf = (p: V[]): Box => {
  let b = boxes.get(p);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const q of p) {
      if (q.x < b[0]) b[0] = q.x;
      if (q.y < b[1]) b[1] = q.y;
      if (q.x > b[2]) b[2] = q.x;
      if (q.y > b[3]) b[3] = q.y;
    }
    boxes.set(p, b);
  }
  return b;
};
const apart = (a: V[], b: V[]): boolean => {
  const x = boxOf(a);
  const y = boxOf(b);
  return x[2] <= y[0] || y[2] <= x[0] || x[3] <= y[1] || y[3] <= x[1];
};

/** Overlap of a convex rectangle with any simple polygon. */
const overlapArea = (rect: V[], other: V[]) => {
  if (apart(rect, other)) return 0;
  const c = clipPolygon(ensureCCW(other), ensureCCW(rect));
  return c.length >= 3 ? polygonArea(c) : 0;
};

/**
 * A plot with the public streets along it: a setback area may extend onto a street up to its middle
 * (MBO/SächsBO § 6 Abs. 2), never onto another plot. `streets`: plot edges bordering a street with half its width.
 */
export interface SetbackPlot {
  polygon: V[];
  streets?: { a: V; b: V; half: number }[];
  /** Grenzbebauung allowed on the neighbour edges of this plot (see SetbackRules.boundaryBuilding) */
  boundaryBuilding?: boolean;
  /** Grenzbebauung nur an diesen Nachbarkanten (Anbau an Brandwände, see SetbackRules.boundaryEdges) */
  boundaryEdges?: { a: V; b: V }[];
}

/**
 * Does the wall a→b (of a setback area) stand on a neighbour edge (no street) of the plot, facing across it?
 * Both wall ends within `tol` of the same edge, parallel, the area (outward normal `n`) lying outside the plot.
 */
export function wallOnNeighbourEdge(a: V, b: V, n: V, plot: SetbackPlot, tol = 0.35, only?: readonly { a: V; b: V }[]): boolean {
  if (dist(a, b) < 1) return false;
  const P = plot.polygon;
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const q = P[(i + 1) % P.length];
    const L = dist(p, q);
    if (L < 1) continue;
    if (only && !edgeListed(p, q, only)) continue;
    const d = norm(sub(q, p));
    const off = (v: V) => Math.abs(dot(sub(v, p), { x: -d.y, y: d.x }));
    const along = (v: V) => dot(sub(v, p), d);
    if (off(a) > tol || off(b) > tol) continue;
    if (Math.min(along(a), along(b)) < -tol || Math.max(along(a), along(b)) > L + tol) continue;
    if (streetHalfFor(p, q, plot.streets) > 0) return false;
    // the area must lie on the far side of the edge (outside the plot)
    const mid = add(mul(add(a, b), 0.5), mul(n, 0.5));
    return !pointInPolygon(mid, P);
  }
  return false;
}

/** liegt die Kante p→q auf einer der gelisteten Kanten (beide Enden höchstens `tol` von deren Gerade, innerhalb ihrer Länge)? */
export function edgeListed(p: V, q: V, list: readonly { a: V; b: V }[], tol = 0.1): boolean {
  return list.some((e) => {
    const L = dist(e.a, e.b);
    if (L < 1e-6) return false;
    const d = norm(sub(e.b, e.a));
    const off = (v: V) => Math.abs(dot(sub(v, e.a), { x: -d.y, y: d.x }));
    const al = (v: V) => dot(sub(v, e.a), d);
    return off(p) <= tol && off(q) <= tol && Math.min(al(p), al(q)) >= -tol && Math.max(al(p), al(q)) <= L + tol;
  });
}

/** Anteil einer Nachbarkante, den Brandwände abdecken müssen, damit an ihr angebaut wird (Dok. 121 K1) */
export const FIREWALL_EDGE_SHARE = 0.5;
/** Abstand einer Nachbarwand von der Grenze, bis zu dem sie als Brandwand auf der Grenze gilt (m) */
export const FIREWALL_TOL_M = 1.0;
/**
 * Anbaukanten eines Grundstücks (Dok. 121 K0/K1): Nachbarkanten (keine Straße), an denen Wände bestehender Nachbarhäuser auf der
 * Grenze stehen – parallel (≤ 10°), beide Enden höchstens FIREWALL_TOL_M von der Kante, zusammen mindestens FIREWALL_EDGE_SHARE
 * der Kantenlänge (Stücke ab 2 m). Einmal je Grundstück; Vorfilter über Begrenzungsrechtecke.
 */
export function firewallEdges(polygon: V[], streets: SetbackRules['streets'], existing: readonly SetbackBuilding[], share = FIREWALL_EDGE_SHARE): { a: V; b: V; share: number; height: number }[] {
  const P = ensureCCW(polygon);
  const parts = existing.flatMap((e) => e.parts.filter((x) => x.quad.length >= 2 && x.height > 0.5 && (x.base ?? 0) < 0.5));
  if (!parts.length) return [];
  const box = parts.map((x) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const v of x.quad) { x0 = Math.min(x0, v.x); y0 = Math.min(y0, v.y); x1 = Math.max(x1, v.x); y1 = Math.max(y1, v.y); }
    return { x0, y0, x1, y1 };
  });
  const cosPar = Math.cos((10 * Math.PI) / 180);
  const out: { a: V; b: V; share: number; height: number }[] = [];
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length];
    const L = dist(p, q);
    if (L < 2 || streetHalfFor(p, q, streets) > 0) continue;
    const d = norm(sub(q, p));
    const nrm = { x: -d.y, y: d.x };
    const ex0 = Math.min(p.x, q.x) - FIREWALL_TOL_M, ex1 = Math.max(p.x, q.x) + FIREWALL_TOL_M;
    const ey0 = Math.min(p.y, q.y) - FIREWALL_TOL_M, ey1 = Math.max(p.y, q.y) + FIREWALL_TOL_M;
    const iv: [number, number][] = [];
    let hMax = 0;
    for (let k = 0; k < parts.length; k++) {
      const bx = box[k];
      if (bx.x1 < ex0 || bx.x0 > ex1 || bx.y1 < ey0 || bx.y0 > ey1) continue;
      const Q = parts[k].quad;
      for (let j = 0; j < Q.length; j++) {
        const u = Q[j], v = Q[(j + 1) % Q.length];
        const l = dist(u, v);
        if (l < 2 || Math.abs(dot(sub(v, u), d)) / l < cosPar) continue;
        if (Math.abs(dot(sub(u, p), nrm)) > FIREWALL_TOL_M || Math.abs(dot(sub(v, p), nrm)) > FIREWALL_TOL_M) continue;
        const s0 = Math.max(0, Math.min(dot(sub(u, p), d), dot(sub(v, p), d)));
        const s1 = Math.min(L, Math.max(dot(sub(u, p), d), dot(sub(v, p), d)));
        if (s1 - s0 >= 2) { iv.push([s0, s1]); hMax = Math.max(hMax, parts[k].height); }
      }
    }
    if (!iv.length) continue;
    iv.sort((x, y) => x[0] - y[0]);
    let cover = 0, c0 = iv[0][0], c1 = iv[0][1];
    for (const [s0, s1] of iv.slice(1)) {
      if (s0 <= c1 + 0.5) c1 = Math.max(c1, s1);
      else { cover += c1 - c0; c0 = s0; c1 = s1; }
    }
    cover += c1 - c0;
    if (cover >= share * L) out.push({ a: p, b: q, share: Math.round((cover / L) * 100) / 100, height: hMax });
  }
  return out;
}

/** Strips in front of the street edges (outside the plot, depth = half street width). */
function streetStrips(plot: V[], streets: { a: V; b: V; half: number }[]): V[][] {
  const P = ensureCCW(plot);
  const out: V[][] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const h = streetHalfFor(a, b, streets);
    if (h <= 0) continue;
    const d = norm(sub(b, a));
    const n = { x: d.y, y: -d.x }; // outward for CCW
    out.push([a, b, add(b, mul(n, h)), add(a, mul(n, h))]);
  }
  // Outer corner between two street edges (junction): the rectangles of both edges leave a wedge free; the area there
  // is street as well (up to both street middles) → parallelogram corner, corner + n1·h1 + n2·h2.
  for (let i = 0; i < P.length; i++) {
    const prev = P[(i - 1 + P.length) % P.length];
    const c = P[i];
    const next = P[(i + 1) % P.length];
    const h1 = streetHalfFor(prev, c, streets);
    const h2 = streetHalfFor(c, next, streets);
    if (h1 <= 0 || h2 <= 0) continue;
    const d1 = norm(sub(c, prev));
    const d2 = norm(sub(next, c));
    if (d1.x * d2.y - d1.y * d2.x <= 1e-9) continue; // only convex (left-turning) corners leave a gap
    const n1 = mul({ x: d1.y, y: -d1.x }, h1);
    const n2 = mul({ x: d2.y, y: -d2.x }, h2);
    out.push([c, add(c, n1), add(add(c, n1), n2), add(c, n2)]);
  }
  return out;
}

/**
 * Linie der Straßenmitte (Nutzer 17.12.2026: „Die Straßenmitte sollte erkennbar sein“) und der Streifen dahinter: je Straßenkante die
 * um die halbe Straßenbreite nach außen versetzte Kante; an Kreuzungsecken (zwei Straßenkanten, konvex) die Außenkanten des
 * Eckparallelogramms wie in `streetStrips`.
 */
function streetMiddleParts(plot: V[], streets: { a: V; b: V; half: number }[]): { lines: [V, V][]; beyond: V[][] } {
  const P = ensureCCW(plot);
  const lines: [V, V][] = [];
  const beyond: V[][] = [];
  const out = (a: V, b: V) => {
    const d = norm(sub(b, a));
    return { x: d.y, y: -d.x };
  };
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const h = streetHalfFor(a, b, streets);
    if (h <= 0) continue;
    const n = out(a, b);
    const a1 = add(a, mul(n, h));
    const b1 = add(b, mul(n, h));
    lines.push([a1, b1]);
    beyond.push([a1, b1, add(b1, mul(n, FAR_STREET)), add(a1, mul(n, FAR_STREET))]);
  }
  for (let i = 0; i < P.length; i++) {
    const prev = P[(i - 1 + P.length) % P.length];
    const c = P[i];
    const next = P[(i + 1) % P.length];
    const h1 = streetHalfFor(prev, c, streets);
    const h2 = streetHalfFor(c, next, streets);
    if (h1 <= 0 || h2 <= 0) continue;
    const d1 = norm(sub(c, prev));
    const d2 = norm(sub(next, c));
    if (d1.x * d2.y - d1.y * d2.x <= 1e-9) continue;
    const n1 = mul(out(prev, c), h1);
    const n2 = mul(out(c, next), h2);
    const corner = add(add(c, n1), n2);
    lines.push([add(c, n1), corner], [corner, add(c, n2)]);
  }
  return { lines, beyond };
}
const middleCache = new WeakMap<SetbackPlot, { lines: [V, V][]; beyond: V[][] }>();
const middleOf = (plot: SetbackPlot) => {
  let m = middleCache.get(plot);
  if (!m) {
    m = streetMiddleParts(plot.polygon, plot.streets?.filter((x) => x.half > 0) ?? []);
    middleCache.set(plot, m);
  }
  return m;
};

/**
 * Half street width for a plot edge. The edge counts as a street edge if at least 60 % of its length runs parallel
 * (≤ ~11°) and within `tol` metres of street segments – so edges of a simplified / trimmed zone (chords across slightly
 * kinked street edges) are still recognised. Returns the smallest half width along the matched part (conservative).
 */
export function streetHalfFor(a: V, b: V, streets: { a: V; b: V; half: number }[] | undefined, tol = 2): number {
  if (!streets?.length) return 0;
  const L = dist(a, b);
  if (L < 1e-6) return 0;
  const d = norm(sub(b, a));
  const N = Math.max(4, Math.min(40, Math.ceil(L / 2)));
  let hits = 0;
  let h = Infinity;
  for (let k = 0; k < N; k++) {
    const p = add(a, mul(d, ((k + 0.5) / N) * L));
    let best = 0;
    for (const s of streets) {
      const sl = dist(s.a, s.b);
      if (sl < 1e-6) continue;
      const sd = norm(sub(s.b, s.a));
      if (Math.abs(dot(d, sd)) < 0.98) continue;
      const t = dot(sub(p, s.a), sd);
      const off = Math.abs(dot(sub(p, s.a), { x: -sd.y, y: sd.x }));
      if (off <= tol && t >= -tol && t <= sl + tol) best = Math.max(best, s.half);
    }
    if (best > 0) {
      hits++;
      h = Math.min(h, best);
    }
  }
  return hits >= 0.6 * N ? h : 0;
}

/** The street strips of a plot, computed once per plot object (they were rebuilt for every single wall area). */
const stripCache = new WeakMap<SetbackPlot, V[][]>();
const stripsOf = (plot: SetbackPlot): V[][] => {
  let st = stripCache.get(plot);
  if (!st) {
    st = streetStrips(plot.polygon, plot.streets ?? []).map(ensureCCW);
    stripCache.set(plot, st);
  }
  return st;
};

/** Area of convex `rect` outside the plot and outside the street halves in front of it. */
function outsideArea(rect: V[], plot: SetbackPlot): number {
  const r = ensureCCW(rect);
  const area = (poly: V[]) => {
    const c = clipPolygon(ensureCCW(poly), r);
    return c.length >= 3 ? polygonArea(c) : 0;
  };
  // allowed = plot ∪ street strips, by inclusion–exclusion: strips overlap each other at reentrant plot corners and may
  // reach over the plot there; without the corrections those parts counted twice and hid real violations.
  // (convex pieces: rect, strips; the plot may be concave – it is only ever the subject of a convex clip)
  const strips = stripsOf(plot);
  // A strip that only touches the rectangle along a line (wall on the street line: the area starts exactly on the plot
  // edge) clips to a polygon without area. Used as a clip below it cuts nothing – every point lies "inside" a
  // degenerate polygon – so the whole plot area was subtracted from `allowed` and the wall got a phantom "plot"
  // violation of the size of the plot. Such leftovers are no strip part.
  const inRect = strips.map((st) => {
    if (apart(st, r)) return null;
    const c = clipPolygon(st, r);
    return c.length >= 3 && polygonArea(c) > 1e-6 ? ensureCCW(c) : null;
  });
  const sub = (a: V[] | null, clip: V[]) => {
    if (!a) return 0;
    const c = clipPolygon(a, clip);
    return c.length >= 3 ? polygonArea(c) : 0;
  };
  let allowed = area(plot.polygon);
  inRect.forEach((a, i) => {
    if (!a) return;
    allowed += polygonArea(a);
    // part of the strip that lies on the plot (already counted)
    const onPlot = clipPolygon(ensureCCW(plot.polygon), a);
    if (onPlot.length >= 3) allowed -= polygonArea(onPlot);
    for (let j = i + 1; j < strips.length; j++) allowed -= sub(a, strips[j]);
  });
  return Math.max(0, polygonArea(r) - allowed);
}

/** A neighbour's area whose wall lies on a neighbour edge of `plot` and points into it (firewall on the boundary). */
/**
 * Fläche einer Nachbarwand, die auf einer Kante des Grundstücks steht, an der angebaut werden darf (Grenzbebauung bzw.
 * Anbaukante, `only`): sie fällt für dieses Grundstück weg
 */
export function areaOfBoundaryWall(e: SetbackArea, plot: SetbackPlot, only?: readonly { a: V; b: V }[]): boolean {
  return onEdgeInto(e, plot, 0.8, only);
}
function onEdgeInto(e: SetbackArea, plot: SetbackPlot, tol = 0.8, only?: readonly { a: V; b: V }[]): boolean {
  const a = e.polygon[0];
  const b = e.polygon[1];
  if (dist(a, b) < 1) return false;
  const P = plot.polygon;
  for (let i = 0; i < P.length; i++) {
    const p = P[i];
    const q = P[(i + 1) % P.length];
    const L = dist(p, q);
    if (L < 1) continue;
    if (only && !edgeListed(p, q, only)) continue;
    const d = norm(sub(q, p));
    const off = (v: V) => Math.abs(dot(sub(v, p), { x: -d.y, y: d.x }));
    if (off(a) > tol || off(b) > tol) continue;
    const along = (v: V) => dot(sub(v, p), d);
    // overlapping the edge at all (the neighbour's wall may be longer than our edge)
    if (Math.max(along(a), along(b)) < 0 || Math.min(along(a), along(b)) > L) continue;
    if (streetHalfFor(p, q, plot.streets) > 0) return false;
    return pointInPolygon(add(mul(add(a, b), 0.5), mul(e.normal, 0.5)), P);
  }
  return false;
}

/**
 * The plot with its street strips reaching far across the street (instead of to the middle): what an area covers
 * beyond the street middle counts as allowed here, so `outsideArea` against it leaves only the hard part (neighbour
 * plots). Cached per plot object; null without streets.
 */
const FAR_STREET = 60;
const farCache = new WeakMap<SetbackPlot, SetbackPlot | null>();
function farStreetPlot(plot: SetbackPlot): SetbackPlot | null {
  if (!farCache.has(plot)) {
    const st = plot.streets?.filter((x) => x.half > 0) ?? [];
    farCache.set(plot, st.length ? { polygon: plot.polygon, streets: st.map((x) => ({ ...x, half: Math.max(x.half, FAR_STREET) })) } : null);
  }
  return farCache.get(plot)!;
}

/**
 * Check all setback areas: on the plot (if given), no overlap with each other (inner-corner exemption for walls of the
 * same building at > 75°), no building inside another building's area.
 * `existing`: buildings that already stand (context / neighbours). They throw setback areas as well: the new
 * buildings must not stand in them and the new areas must not overlap them; new areas must not fall on an existing
 * building. Only the existing areas reaching onto one of the checked plots are returned (`context`).
 */
export function checkSetbacks(
  buildings: SetbackBuilding[],
  plot: V[] | SetbackPlot | null | ((buildingId: string) => SetbackPlot | V[] | null),
  rules: SetbackRules = DEFAULT_SETBACK_RULES,
  tolArea = 0.5,
  existing: SetbackBuilding[] = [],
): SetbackCheck {
  // nur auf Wunsch (Dok. 68 §7 Nr. 2 offen; BayBO verlangt untergeordnete, eingeschossige Vorbauten): Standard aus
  const projRule = rules.projections ? projectionRuleFor(rules.land) : null;
  const projections: ProjectionInfo[] = [];
  const plotOf = (id: string): SetbackPlot | null => {
    const raw = typeof plot === 'function' ? plot(id) : plot;
    return !raw ? null : Array.isArray(raw) ? { polygon: raw } : raw;
  };
  const all = setbackAreas(buildings, rules, projRule ? (b, walls) => applyProjections(b, walls, projRule, plotOf(b.id), projections) : undefined);
  // Grenzbebauung: areas of walls on a neighbour edge fall away (kept with a note, not checked)
  const boundaryOk = (p: SetbackPlot | null) => !!p && (!!p.boundaryBuilding || !!rules.boundaryBuilding);
  const exempt: SetbackArea[] = [];
  const areas: SetbackArea[] = [];
  const groupOf = new Map(buildings.map((b) => [b.id, b.group ?? b.id]));
  const sameBuilding = (x: string, y: string) => x === y || (groupOf.get(x) ?? x) === (groupOf.get(y) ?? y);
  // Teile eines Gebäudekomplexes (complex, ohne mergeComplexes übergeben) gelten wie Flügel desselben Gebäudes
  // auch Bestand mit Komplex (Kopf einer Ensemble-Variante, an den neue Arme stoßen, 15.12.2026)
  const complexOf = new Map([...buildings, ...existing.filter((b) => b.complex)].map((b) => [b.id, b.complex ?? b.id]));
  const oneBody = (x: string, y: string) => x === y || (complexOf.has(x) && complexOf.get(x) === complexOf.get(y));
  const cosExempt = Math.cos((rules.exemptAngleDeg * Math.PI) / 180);
  const plots = new Map<string, SetbackPlot | null>();
  const plotFor = (id: string) => {
    if (!plots.has(id)) {
      const raw = typeof plot === 'function' ? plot(id) : plot;
      const p: SetbackPlot | null = !raw ? null : Array.isArray(raw) ? { polygon: raw } : raw;
      plots.set(id, p && p.polygon.length >= 3 ? { ...p, polygon: ensureCCW(p.polygon) } : null);
    }
    return plots.get(id)!;
  };
  const edgesOf = (p: SetbackPlot | null) => p?.boundaryEdges ?? rules.boundaryEdges;
  for (const a of all) {
    const pl = plotFor(a.buildingId);
    const be = edgesOf(pl);
    if (pl && (boundaryOk(pl) ? wallOnNeighbourEdge(a.polygon[0], a.polygon[1], a.normal, pl) : !!be?.length && wallOnNeighbourEdge(a.polygon[0], a.polygon[1], a.normal, pl, 0.35, be))) {
      a.notes = ['boundary'];
      exempt.push(a);
    } else areas.push(a);
  }
  // Brandwand im Komplex: eine Wand, vor der (0,5 m) ein anderer Teil desselben Komplexes steht, ist innen
  const bodies = [...buildings, ...existing.filter((b) => b.complex)];
  if (buildings.some((b) => b.complex))
    for (let i = areas.length - 1; i >= 0; i--) {
      const a = areas[i];
      const m = add(mul(add(a.polygon[0], a.polygon[1]), 0.5), mul(a.normal, 0.5));
      if (bodies.some((b) => oneBody(b.id, a.buildingId) && b.parts.some((p) => pointInPolygon(m, p.quad)))) {
        a.notes = ['boundary'];
        exempt.push(a);
        areas.splice(i, 1);
      }
    }
  for (const a of areas) {
    const plotCCW = plotFor(a.buildingId);
    if (plotCCW) {
      const off = outsideArea(a.polygon, plotCCW);
      if (off > tolArea) {
        // the part in front of a street edge but past its middle is only a note; the rest (neighbour plots) stays hard
        const far = farStreetPlot(plotCCW);
        const hard = far ? Math.min(off, outsideArea(a.polygon, far)) : off;
        const street = off - hard;
        if (hard > tolArea) {
          a.issues.push('plot');
          a.conflictArea += hard;
        }
        if (street > tolArea) {
          a.notes = ['street'];
          a.streetExcess = street;
          const parts = middleOf(plotCCW)
            .beyond.map((q) => clipPolygon(ensureCCW(a.polygon), ensureCCW(q)))
            .filter((c) => c.length >= 3 && polygonArea(c) > 0.05);
          if (parts.length) a.streetParts = parts;
        }
      }
    }
    for (const b of [...buildings, ...existing]) {
      for (const p of b.parts) {
        // own building: only parts the wall does not belong to and that lie in front of it; ein Vorbau steht in der Fläche
        // seiner Außenwand – geprüft wird das eigene Gebäude erst vor seiner Vorderseite
        const ov = overlapArea(oneBody(b.id, a.buildingId) && a.ownCheck ? a.ownCheck : a.polygon, p.quad);
        if (ov > tolArea) {
          // with the switch: wings of the same building (or of its group) may stand in its own areas (courtyards)
          if (rules.overlapSameBuilding && sameBuilding(b.id, a.buildingId)) continue;
          // Geschossstapel (Dok. 68): die Fläche einer hochliegenden Wand (Staffel, Rücksprung) liegt über dem eigenen Dach
          // darunter; hochliegende Teile des eigenen Gebäudes (Auskragung, gedrehte Geschosse) stehen nicht auf der Fläche
          if (b.id === a.buildingId && (a.base ?? 0) > 0.01 && p.height <= (a.base ?? 0) + 0.01) continue;
          if (b.id === a.buildingId && (p.base ?? 0) > 0.01) continue;
          if (sameBuilding(b.id, a.buildingId) && (a.wallLength ?? Infinity) <= STEP_WALL) continue;
          if (oneBody(b.id, a.buildingId)) {
            // a wing of the same building standing in front of the wall (e.g. courtyard opposite wall)
            const wallDir = norm(sub(a.polygon[1], a.polygon[0]));
            const partDir = norm(sub(p.quad[1], p.quad[0]));
            if (Math.abs(dot(wallDir, partDir)) < cosExempt) continue; // perpendicular wing at an inner corner
          }
          if (!a.issues.includes('building')) a.issues.push('building');
          a.conflictArea += ov;
        }
      }
    }
  }
  for (let i = 0; i < areas.length; i++) {
    for (let j = i + 1; j < areas.length; j++) {
      const A = areas[i];
      const B = areas[j];
      if (rules.overlapSameBuilding && sameBuilding(A.buildingId, B.buildingId)) continue;
      // Sprungwände der Plastizität (Loggienleibungen, Vorsprünge) gegeneinander und gegen die Fassaden desselben Gebäudes
      if (sameBuilding(A.buildingId, B.buildingId) && Math.min(A.wallLength ?? Infinity, B.wallLength ?? Infinity) <= STEP_WALL) continue;
      if (oneBody(A.buildingId, B.buildingId)) {
        // Geschossstapel (Dok. 68): Flächen übereinanderliegender Wände desselben Gebäudes sind keine Hofsituation
        if ((A.base ?? 0) > 0.01 || (B.base ?? 0) > 0.01) continue;
        // walls at > 75° to each other may overlap (inner corners); parallel walls (courtyards) may not. Maßgeblich ist der
        // Öffnungswinkel zwischen den Wänden (180° − Winkel der Außennormalen, HBO § 6 Abs. 3): stumpfe Innenecken (Knick 160°,
        // Kopf 139°) sind ebenso zulässig wie rechte – unzulässig nur Wände, die sich unter höchstens 75° gegenüberstehen
        if (dot(A.normal, B.normal) > -cosExempt) continue;
        // walls of the same façade line pointing the same way never overlap meaningfully
        if (dot(A.normal, B.normal) > 0.9) continue;
      }
      const ov = overlapArea(A.polygon, B.polygon);
      if (ov > tolArea) {
        for (const X of [A, B]) {
          if (!X.issues.includes('overlap')) X.issues.push('overlap');
          X.conflictArea += ov / 2;
        }
      }
    }
  }
  // existing buildings' areas: relevant where they reach onto a checked plot or touch a new area / building
  let context: SetbackArea[] | undefined;
  if (existing.length) {
    const plotsUsed = [...new Set(buildings.map((b) => plotFor(b.id)).filter((p): p is SetbackPlot => !!p))];
    // Grenzbebauung: a neighbour's wall on our neighbour edge (firewall) throws no area onto our plot
    const onOurBoundary = (e: SetbackArea) => plotsUsed.some((p) => (boundaryOk(p) ? onEdgeInto(e, p) : !!edgesOf(p)?.length && onEdgeInto(e, p, 0.8, edgesOf(p))));
    // Brandwand des Bestands an einen Teil seines Komplexes (Kopf mit Armen): innen
    const innerWall = (e: SetbackArea) => {
      if (!complexOf.has(e.buildingId)) return false;
      const m = add(mul(add(e.polygon[0], e.polygon[1]), 0.5), mul(e.normal, 0.5));
      return buildings.some((b) => oneBody(b.id, e.buildingId) && b.parts.some((p) => pointInPolygon(m, p.quad)));
    };
    context = setbackAreas(existing, rules).filter(
      (e) =>
        !onOurBoundary(e) &&
        !innerWall(e) &&
        (plotsUsed.some((p) => overlapArea(e.polygon, p.polygon) > tolArea) ||
          areas.some((a) => overlapArea(a.polygon, e.polygon) > tolArea) ||
          buildings.some((b) => b.parts.some((p) => overlapArea(e.polygon, p.quad) > tolArea))),
    );
    for (const e of context) {
      for (const a of areas) {
        if (oneBody(a.buildingId, e.buildingId)) {
          // Wände desselben Komplexes über Eck (> 75°) dürfen sich überdecken
          if (dot(a.normal, e.normal) > -cosExempt) continue;
        }
        const ov = overlapArea(a.polygon, e.polygon);
        if (ov > tolArea) {
          for (const X of [a, e]) if (!X.issues.includes('overlap')) X.issues.push('overlap');
          a.conflictArea += ov / 2;
          e.conflictArea += ov / 2;
        }
      }
      for (const b of buildings)
        for (const p of b.parts) {
          if (oneBody(b.id, e.buildingId) && Math.abs(dot(norm(sub(e.polygon[1], e.polygon[0])), norm(sub(p.quad[1], p.quad[0])))) < cosExempt) continue;
          const ov = overlapArea(e.polygon, p.quad);
          if (ov > tolArea) {
            if (!e.issues.includes('building')) e.issues.push('building');
            e.conflictArea += ov;
          }
        }
    }
  }
  let violations = 0;
  let conflictArea = 0;
  let notes = 0;
  let streetExcessArea = 0;
  for (const a of [...areas, ...(context ?? [])]) {
    a.ok = a.issues.length === 0;
    if (!a.ok) violations++;
    else if (a.notes?.includes('street')) notes++;
    conflictArea += a.conflictArea;
    streetExcessArea += a.streetExcess ?? 0;
  }
  for (const a of exempt) a.ok = true;
  const usedPlots = [...new Set(buildings.map((b) => plotFor(b.id)).filter((p): p is SetbackPlot => !!p && !!p.streets?.length))];
  const streetMiddles = usedPlots.flatMap((p) => middleOf(p).lines);
  return {
    ...(streetMiddles.length ? { streetMiddles } : {}),
    areas: [...areas, ...exempt],
    violations,
    conflictArea: Math.round(conflictArea * 10) / 10,
    notes,
    streetExcessArea: Math.round(streetExcessArea * 10) / 10,
    ...(context ? { context } : {}),
    ...(projRule ? { projectionRule: projRule } : {}),
    ...(projections.length ? { projections } : {}),
  };
}

/**
 * Vorbauten eines Gebäudes erkennen (nur am Boden stehende Wände): je Fassadenrichtung ist die Ebene mit der größten Wandlänge
 * die Außenwand; Wandstücke bis `maxDepth` davor sind Vorbauten, wenn sie zusammen höchstens `maxShare` der Fassadenbreite und
 * je höchstens `maxEach` einnehmen und ihre Vorderseite `minBoundaryDist` zur gegenüberliegenden Nachbargrenze hält (nicht zur
 * Straße). Ihre Fläche wird ab der Außenwand gemessen; die kurzen Seitenwände (bis `maxDepth`) entfallen.
 */
export function applyProjections(b: SetbackBuilding, walls: ExposedWall[], rule: ProjectionRule, plot: SetbackPlot | null, out: ProjectionInfo[]): ExposedWall[] {
  const ground = walls.filter((w) => w.base <= 0.01);
  if (ground.length < 3) return walls;
  const cos3 = Math.cos((3 * Math.PI) / 180);
  const L = (w: ExposedWall) => dist(w.a, w.c);
  const clusters: ExposedWall[][] = [];
  for (const w of ground) {
    const c = clusters.find((k) => dot(k[0]!.normal, w.normal) > cos3);
    if (c) c.push(w);
    else clusters.push([w]);
  }
  const replaced = new Map<ExposedWall, ExposedWall>();
  const fronts: { w: ExposedWall; s0: number; sf: number; n: V; t0: number; t1: number }[] = [];
  for (const k of clusters) {
    const n = k[0]!.normal;
    const t = { x: -n.y, y: n.x };
    const sOf = (w: ExposedWall) => (dot(w.a, n) + dot(w.c, n)) / 2;
    // Ebenen nach Lage gruppieren, Außenwand = Ebene mit der größten Länge
    const levels: { s: number; len: number }[] = [];
    for (const w of k) {
      const s = sOf(w);
      const lv = levels.find((x) => Math.abs(x.s - s) < 0.05);
      if (lv) lv.len += L(w);
      else levels.push({ s, len: L(w) });
    }
    const main = levels.reduce((m, x) => (x.len > m.len + 1e-6 ? x : m));
    const cands = k.filter((w) => {
      const d = sOf(w) - main.s;
      return d > 0.05 && d <= rule.maxDepth + 0.005;
    });
    if (!cands.length) continue;
    // Breite der Außenwand: Ausdehnung längs der Fassade über Außenwand und Vorbauten
    const span = k.filter((w) => {
      const d = sOf(w) - main.s;
      return d > -0.05 && d <= rule.maxDepth + 0.005;
    });
    const ts = span.flatMap((w) => [dot(w.a, t), dot(w.c, t)]);
    const W = Math.max(...ts) - Math.min(...ts);
    const ok = cands.filter((w) => {
      if (rule.maxEach !== null && L(w) > rule.maxEach + 1e-6) return false;
      if (!plot) return true;
      // Abstand der Vorderseite zur gegenüberliegenden Nachbargrenze (zur Straße hin nicht gefordert)
      const m = mul(add(w.a, w.c), 0.5);
      const hit = rayToPlot(m, n, plot);
      return !hit || hit.street || hit.dist >= rule.minBoundaryDist - 1e-6;
    });
    const total = ok.reduce((sum, w) => sum + L(w), 0);
    if (!ok.length || (rule.maxShare !== null && total > rule.maxShare * W + 1e-6)) continue;
    for (const w of ok) {
      const d = sOf(w) - main.s;
      replaced.set(w, { ...w, a: sub(w.a, mul(n, d)), c: sub(w.c, mul(n, d)), projection: d });
      const t0 = Math.min(dot(w.a, t), dot(w.c, t));
      const t1 = Math.max(dot(w.a, t), dot(w.c, t));
      fronts.push({ w, s0: main.s, sf: sOf(w), n, t0, t1 });
      out.push({ buildingId: b.id, a: w.a, c: w.c, depth: Math.round(d * 100) / 100, law: rule.law });
    }
  }
  if (!fronts.length) return walls;
  // Seitenwände der Vorbauten: kurz (bis maxDepth), zwischen Außenwand und Vorderseite eines anerkannten Vorbaus
  const isSide = (w: ExposedWall) =>
    w.base <= 0.01 &&
    L(w) <= rule.maxDepth + 0.05 &&
    fronts.some((f) => {
      if (Math.abs(dot(w.normal, f.n)) > 0.1) return false;
      const t = { x: -f.n.y, y: f.n.x };
      const sa = dot(w.a, f.n);
      const sc = dot(w.c, f.n);
      const lo = Math.min(sa, sc);
      const hi = Math.max(sa, sc);
      const tw = (dot(w.a, t) + dot(w.c, t)) / 2;
      return Math.abs(lo - f.s0) < 0.06 && Math.abs(hi - f.sf) < 0.06 && tw >= f.t0 - 0.06 && tw <= f.t1 + 0.06;
    });
  return walls.filter((w) => !isSide(w)).map((w) => replaced.get(w) ?? w);
}

/** erster Schnitt eines Strahls (Punkt p, Richtung n) mit dem Grundstücksrand: Abstand und ob die Kante an einer Straße liegt */
function rayToPlot(p: V, n: V, plot: SetbackPlot): { dist: number; street: boolean } | null {
  const P = plot.polygon;
  let best: { dist: number; street: boolean } | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const c = P[(i + 1) % P.length]!;
    const e = sub(c, a);
    const den = n.x * e.y - n.y * e.x;
    if (Math.abs(den) < 1e-9) continue;
    const w = sub(a, p);
    const t = (w.x * e.y - w.y * e.x) / den;
    const u = (w.x * n.y - w.y * n.x) / den;
    if (t <= 1e-6 || u < -1e-6 || u > 1 + 1e-6) continue;
    if (!best || t < best.dist) best = { dist: t, street: streetHalfFor(a, c, plot.streets) > 0 };
  }
  return best;
}

/** Height of a building with `floors` storeys. */
export const storeyHeight = (floors: number, first: number, typical: number) => (floors <= 0 ? 0 : first + (floors - 1) * typical);

/** Highest storey count whose setback depth does not exceed `depth` (0 if even one storey needs more). */
export function floorsForDepth(depth: number, rules: SetbackRules, first: number, typical: number): number {
  let f = 0;
  while (f < 300 && setbackDepth(storeyHeight(f + 1, first, typical), rules) <= depth + 1e-6) f++;
  return f;
}


/**
 * Inset with an individual distance per edge (edges of the CCW polygon), mitred. Returns null when an edge collapses
 * or flips – callers then fall back to a uniform inset.
 */
/**
 * Rückfall zu insetPolygonVar für Flächen, deren Einzug zerfällt (Fahnengrundstück: der schmale Zugang verschwindet): die Zone ohne
 * die Randstreifen je Kante (Tiefe wie depthOf), das größte Stück (15.12.2026)
 */
export function insetPolygonClip(polyIn: V[], depthOf: (a: V, b: V) => number): V[] | null {
  const P = ensureCCW(polyIn);
  const n = P.length;
  if (n < 3) return null;
  const ring = (pp: V[]) => [...pp.map((v) => [v.x, v.y] as [number, number]), [pp[0].x, pp[0].y] as [number, number]];
  const strips = P.map((a, i) => {
    const b = P[(i + 1) % n];
    const d = norm(sub(b, a));
    const o = mul({ x: -d.y, y: d.x }, depthOf(a, b));
    return [ring([a, b, add(b, o), add(a, o)])];
  });
  try {
    const res = polygonClipping.difference([ring(P)], ...strips);
    const big = res.map((pg) => pg[0].slice(0, -1).map(([x, y]) => ({ x, y }))).sort((u, v) => polygonArea(v) - polygonArea(u))[0];
    return big && big.length >= 3 && polygonArea(big) > 1 ? ensureCCW(big) : null;
  } catch {
    return null;
  }
}

export function insetPolygonVar(polyIn: V[], depthOf: (a: V, b: V) => number): V[] | null {
  const P = ensureCCW(polyIn);
  const n = P.length;
  if (n < 3) return null;
  const lines = P.map((a, i) => {
    const b = P[(i + 1) % n];
    const d = norm(sub(b, a));
    const inward = { x: -d.y, y: d.x };
    const depth = depthOf(a, b);
    return { p: add(a, mul(inward, depth)), d, inward, depth };
  });
  // per vertex the start point of the following edge (`to`) and the end point of the preceding one (`from`); a corner
  // between nearly parallel edges (< ~6°) with different depths gets a perpendicular step instead of the intersection
  // of the two offset lines, which would lie far away (spike)
  const from: V[] = [];
  const to: V[] = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i - 1 + n) % n];
    const B = lines[i];
    const den = A.d.x * B.d.y - A.d.y * B.d.x;
    if (Math.abs(den) < 0.1 && dot(A.d, B.d) > 0) {
      const ea = add(P[i], mul(A.inward, A.depth));
      const sb = add(P[i], mul(B.inward, B.depth));
      if (Math.abs(A.depth - B.depth) >= 0.3) {
        from.push(ea);
        to.push(sb);
      } else {
        // (almost) equal depths: one vertex, no micro-step
        const m = mul(add(ea, sb), 0.5);
        from.push(m);
        to.push(m);
      }
      continue;
    }
    if (Math.abs(den) < 1e-9) {
      from.push(B.p);
      to.push(B.p);
      continue;
    }
    const w = sub(B.p, A.p);
    const t = (w.x * B.d.y - w.y * B.d.x) / den;
    const x = add(A.p, mul(A.d, t));
    from.push(x);
    to.push(x);
  }
  for (let i = 0; i < n; i++) {
    const e = sub(from[(i + 1) % n], to[i]);
    if (dot(e, lines[i].d) < 0.5) return null; // collapsed or flipped
  }
  const out: V[] = [];
  for (let i = 0; i < n; i++) {
    if (dist(from[i], to[i]) > 1e-6) out.push(from[i]);
    out.push(to[i]);
  }
  return polygonArea(out) > 1 ? out : null;
}
