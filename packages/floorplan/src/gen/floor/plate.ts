/**
 * S1 – Plattenanalyse (architektur-generator §4.2).
 *
 * LOCAL frame: plate rotated by −dominantAxisDeg about the plan position of the LOCAL origin (bbox starts at
 * (0, 0)), outline snapped to the 125 mm grid. Angled outlines are replaced by their inner rectilinear
 * approximation (N1 warning). Inner face = outline inset by design.walls.outer. Arms/joints from
 * geom.decomposeArms (arm: long ≥ 1,5 · depth); facade edges carry azimuth, sector, sun hours, weight and tags.
 */
import {
  GRID_MM,
  type Arm, type Deg, type FacadeEdge, type FacadeTag, type Finding, type GenInput, type Id, type JointCell, type M2,
  type Polygon, type PlateContext, type ProfileView, type Rect, type Segment, type Typology, type Vec2,
} from '@/model';
import { cmpStr, fmtM2, fmtNum, m2, makeId, resolveProjectOptions, toM } from '@/core';
import {
  areaMm2, aspect, bboxOf, clipDifference, decomposeArms, dominantAxisDeg, innerRectilinearApprox, insetRectilinear, isRectilinear,
  localFrameOrigin, maxRectDecomposition, normalizePolygon, outwardAzimuth, polygonArea, polygonBBox, polygonEdges, rect,
  rectsToPolygons, sector8, snapPolygon, toLocal, toLocalPoint,
} from '@/geom';
import { facesWind, laOfLevel, ldenOfLevel, measuredSunHours, nightClassOfLevel, noiseClassOfLevel, noiseTags } from '@/rules';
import { floorFinding } from './findings';
import { minUnitWidth, orientationWeightOf, outerWall, sunHoursOf } from './util';

/** NUF ≈ 0,85 · inner face area (inner walls, shafts) [ANNAHME BKG-H, wie Test-Builder]. */
export const NUF_FACTOR = 0.85;

/** Tolerance of a facade line match (mm). */
const ON_LINE = 1;

function ringSigned2(r: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as Vec2;
    const b = r[(i + 1) % r.length] as Vec2;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Distance from point to segment (float, for matching only). */
function distPointSeg(p: Vec2, s: Segment): number {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (s.a.x + t * dx), p.y - (s.a.y + t * dy));
}

function unitDir(s: Segment): { x: number; y: number } {
  const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  return { x: (s.b.x - s.a.x) / l, y: (s.b.y - s.a.y) / l };
}

/** Typology candidates of an arm from the depth bands (A-14, rules.typologies.depthBands). */
/** Typologies whose units all reach both long facades (option „Alle Wohnungen durchgesteckt“, Nutzer 03.11.2026). */
const THROUGH_TYPOLOGIES: readonly Typology[] = ['Zweispaenner', 'Laubengang'];

/** Typology restriction of the input: GenInput.typologies, narrowed to THROUGH_TYPOLOGIES with option allThrough. */
export function typologyRestriction(input: Pick<GenInput, 'typologies' | 'options'>): Typology[] | undefined {
  const base = input.typologies?.length ? input.typologies : undefined;
  if (!resolveProjectOptions(input.options).allThrough) return base;
  return (base ?? THROUGH_TYPOLOGIES).filter((t) => THROUGH_TYPOLOGIES.includes(t));
}

/** RFC 023: arm depth (m, incl. the gallery strip) from which the Laubengang is the deep variant (Nebenraumzone innen). */
export const LG_DEEP_FROM_M = 11.5;

/** v2: ein fester Kern, dessen Rand höchstens so weit von der Plattengrenze liegt, sitzt „an der Fassade“ (Wand, Fuge) – mm. */
const FIXED_CORE_FACADE_TOL_MM = 1000;

export function typologiesForDepth(depth: number, hasGallery: boolean, restrict?: readonly Typology[]): Typology[] {
  const d = toM(depth);
  const out: Typology[] = [];
  // RFC 023 (Nutzer 05.11.2026: „Laubengang-Typologien sollten nicht bis 11,5 m begrenzt werden“): the Laubengang is
  // enumerated for every bar depth from 6 m; deep arms (> LG_DEEP_FROM_M) get the deep variant – durchgesteckte
  // Wohnungen with the Nebenraumzone in the dark middle, Loggien at the garden side, end units over the full depth
  if (d >= 6) out.push('Laubengang');
  // a gallery inside the outline (facade tag 'gallery') reserves its strip: only Laubengang uses it
  if (d > 10 && !hasGallery) out.push('Zweispaenner', 'Dreispaenner');
  // RFC 018 §4 (Nutzer 03.11.2026): Vierspänner – Kern an der Fassade, vier Eingänge am Podest (zwei Endwohnungen wie
  // beim Dreispänner, zwei einseitige Mittelwohnungen) – ab 11,5 m Tiefe [ANNAHME BKG-H]
  if (d >= 11.5 && !hasGallery) out.push('Vierspaenner');
  // RFC 022 T3: Giebelspänner (typology 'Mittelgang': short corridor in the depth middle) for deep bars > 14 m; the
  // production BAY_MG additionally needs windowable gables
  if (d > 14 && !hasGallery) out.push('Mittelgang');
  const r = restrict?.length ? new Set(restrict) : null;
  return r ? out.filter((t) => r.has(t)) : out;
}

/**
 * Facade edges of the working outline (LOCAL, CCW). `seg` lies on the outer wall axis; sourceEdgeIndex is the
 * index of the best matching input edge (same outward direction, nearest midpoint).
 */
function facadeEdges(work: Polygon, original: Polygon, input: GenInput, rotDeg: Deg, wallHalf: number, P: ProfileView, origin: Vec2): FacadeEdge[] {
  const edges = polygonEdges(work);
  const origEdges: { seg: Segment; idx: number }[] = [];
  const o = original.outer;
  const ccw = ringSigned2(o) >= 0;
  for (let i = 0; i < o.length; i++) {
    const a = o[i] as Vec2;
    const b = o[(i + 1) % o.length] as Vec2;
    if (a.x === b.x && a.y === b.y) continue;
    origEdges.push({ seg: ccw ? { a, b } : { a: b, b: a }, idx: i });
  }
  // Regelwerk Umweltfaktoren (UMW-L*): eine Lärmangabe der Kante ersetzt die Lärm-Tags noisy/quiet der Kante und
  // setzt sie neu aus ihrer Stufe (laut/sehr laut → noisy, ruhig → quiet, mäßig → keiner), damit Tag-/Kernseite und
  // Freisitz der Stufe folgen; die Stufe selbst steht in FacadeEdge.noise (Kosten je Stufe)
  const noiseOf = (idx: number) => {
    const n = (input.environment?.facadeNoise ?? []).find((x) => x.edgeIndex === idx);
    const cls = n ? noiseClassOfLevel(n) : null;
    // UMW-L9/L11 (Lärmkarten, Dok. 49 U1): Nachtstufe und Lden, nur mit Tagangabe derselben Kante
    return n && cls ? { cls, la: laOfLevel(n), night: nightClassOfLevel(n), nightDb: n.levelNightDbA, den: ldenOfLevel(n) } : null;
  };
  const tagsOf = (idx: number): FacadeTag[] => {
    const ts = new Set<FacadeTag>();
    for (const t of input.facadeTags ?? []) if (t.edgeIndex === idx) for (const x of t.tags) ts.add(x);
    const n = noiseOf(idx);
    if (n) {
      ts.delete('noisy');
      ts.delete('quiet');
      for (const x of noiseTags(n.cls)) ts.add(x);
    }
    return [...ts].sort(cmpStr);
  };
  // Besonnung (UMW-B5): Sonnenstunden der Sonnenrechnung je Kante statt der Näherung EV-13 je Himmelsrichtung
  const sunOf = (idx: number) => {
    const s = (input.environment?.facadeSun ?? []).find((x) => x.edgeIndex === idx);
    const h = s ? measuredSunHours(s) : null;
    if (!s || h === null) return null;
    return {
      sunHours: h,
      sunMeasured: true as const,
      ...(typeof s.hours17Jan === 'number' && Number.isFinite(s.hours17Jan) ? { sunHours17Jan: Math.round(s.hours17Jan * 10) / 10 } : {}),
      ...(typeof s.vscPct === 'number' && Number.isFinite(s.vscPct) ? { vscPct: Math.round(s.vscPct * 10) / 10 } : {}),
    };
  };
  const wind = input.environment?.windFromDeg;
  const n = edges.length;
  const out: FacadeEdge[] = [];
  for (let i = 0; i < n; i++) {
    const e = edges[i] as Segment;
    const prev = edges[(i - 1 + n) % n] as Segment;
    const next = edges[(i + 1) % n] as Segment;
    const d = unitDir(e);
    const inward = { x: -d.y, y: d.x }; // left of a CCW edge
    const turn = (s1: Segment, s2: Segment) => {
      const p = unitDir(s1);
      const q = unitDir(s2);
      return p.x * q.y - p.y * q.x; // > 0 convex (left turn)
    };
    const ta = turn(prev, e);
    const tb = turn(e, next);
    const sa = ta > 1e-9 ? 1 : ta < -1e-9 ? -1 : 0;
    const sb = tb > 1e-9 ? 1 : tb < -1e-9 ? -1 : 0;
    const seg: Segment = {
      a: { x: Math.round(e.a.x + inward.x * wallHalf + d.x * wallHalf * sa), y: Math.round(e.a.y + inward.y * wallHalf + d.y * wallHalf * sa) },
      b: { x: Math.round(e.b.x + inward.x * wallHalf - d.x * wallHalf * sb), y: Math.round(e.b.y + inward.y * wallHalf - d.y * wallHalf * sb) },
    };
    // source edge: same direction (dot > 0.99), nearest midpoint
    const mid = { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 };
    let best: { idx: number; dist: number } | null = null;
    for (const oe of origEdges) {
      const od = unitDir(oe.seg);
      if (od.x * d.x + od.y * d.y < 0.99) continue;
      const dist = distPointSeg(mid, oe.seg);
      if (!best || dist < best.dist - 1e-9) best = { idx: oe.idx, dist };
    }
    if (!best) {
      for (const oe of origEdges) {
        const dist = distPointSeg(mid, oe.seg);
        if (!best || dist < best.dist - 1e-9) best = { idx: oe.idx, dist };
      }
    }
    const srcIdx = best?.idx ?? i;
    const approximated = !best || best.dist > GRID_MM;
    const az = outwardAzimuth(seg, input.northDeg, rotDeg);
    const sector = sector8(az);
    const noise = noiseOf(srcIdx);
    out.push({
      id: makeId('fac', i),
      seg,
      outwardAzimuth: az,
      sector,
      tags: tagsOf(srcIdx),
      ...(noise ? { noise: noise.cls } : {}),
      ...(noise && noise.la !== null ? { noiseDbA: noise.la } : {}),
      ...(noise?.night && noise.nightDb !== undefined ? { noiseNight: noise.night, noiseNightDbA: noise.nightDb } : {}),
      ...(noise && noise.den !== null ? { noiseDenDbA: noise.den } : {}),
      ...(typeof wind === 'number' && Number.isFinite(wind) && facesWind(az, wind) ? { windExposed: true as const } : {}),
      sunHours: sunHoursOf(sector),
      ...(sunOf(srcIdx) ?? {}),
      orientationWeight: orientationWeightOf(sector, P),
      kind: 'facade',
      sourceEdgeIndex: srcIdx,
      approximated,
    });
  }
  return splitPartySpans(out, input, rotDeg, origin);
}

/** Kürzere offene Reststücke neben einer Trennwand-Spanne tragen kein Fenster und gehören zur Spanne (mm). */
const PARTY_SPAN_REST_MIN_MM = 625;
/** Spannen kürzer als dies bleiben unbeachtet (Rundung, Berührung an der Ecke) – mm. */
const PARTY_SPAN_MIN_MM = 500;
/** Höchster Abstand der Spannenpunkte von der Fassadenachse (angenäherte Kanten, Raster) – mm. */
const PARTY_SPAN_LINE_TOL_MM = 1000;

/**
 * Paket G2 (Dok. 56 §1.2): Trennwand-Spannen (GenInput.partyWallSpans) als eigene Fassadenstücke mit Tag 'noWindows'. Stößt ein
 * Nachbarabschnitt an die Längsseite (Stoß-Ecke), ist das Wandstück dort Trennwand: keine Fenster, keine Freisitze, keine belichtete
 * Seite – alle Verbraucher lesen das Tag je Fassade. Das längste offene Reststück behält die ID der Kante (Editor, gelernte
 * Präferenzen), weitere Stücke bekommen abgeleitete IDs (`fac:i:tw:k` Trennwand, `fac:i:r:k` Rest). Keine kollinearen Umrisspunkte:
 * die Kantennummern und Fassaden-IDs der übrigen Kanten bleiben unverändert.
 */
function splitPartySpans(facades: FacadeEdge[], input: GenInput, rotDeg: Deg, origin: Vec2): FacadeEdge[] {
  const spans = input.partyWallSpans ?? [];
  if (!spans.length) return facades;
  const out: FacadeEdge[] = [];
  for (const f of facades) {
    const mine = spans.filter((s) => s.edgeIndex === f.sourceEdgeIndex);
    const L = Math.hypot(f.seg.b.x - f.seg.a.x, f.seg.b.y - f.seg.a.y);
    if (!mine.length || !(L > 0)) {
      out.push(f);
      continue;
    }
    const d = unitDir(f.seg);
    // Intervalle längs der Fassade (0 … L ab seg.a), in Plankoordinaten nach außen auf das Raster gerundet
    const base = f.seg.a.x * d.x + f.seg.a.y * d.y;
    let ivs: [number, number][] = [];
    for (const s of mine) {
      const pa = toLocalPoint(s.a, rotDeg, origin);
      const pb = toLocalPoint(s.b, rotDeg, origin);
      const ta = (pa.x - f.seg.a.x) * d.x + (pa.y - f.seg.a.y) * d.y;
      const tb = (pb.x - f.seg.a.x) * d.x + (pb.y - f.seg.a.y) * d.y;
      const off = (p: Vec2) => Math.abs((p.x - f.seg.a.x) * d.y - (p.y - f.seg.a.y) * d.x);
      if (off(pa) > PARTY_SPAN_LINE_TOL_MM || off(pb) > PARTY_SPAN_LINE_TOL_MM) continue;
      const lo = Math.max(0, Math.floor((base + Math.min(ta, tb)) / GRID_MM + 1e-9) * GRID_MM - base);
      const hi = Math.min(L, Math.ceil((base + Math.max(ta, tb)) / GRID_MM - 1e-9) * GRID_MM - base);
      if (hi - lo >= PARTY_SPAN_MIN_MM) ivs.push([lo, hi]);
    }
    if (!ivs.length) {
      out.push(f);
      continue;
    }
    ivs.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const iv of ivs) {
      const last = merged[merged.length - 1];
      if (last && iv[0] <= last[1] + PARTY_SPAN_REST_MIN_MM) last[1] = Math.max(last[1], iv[1]);
      else merged.push([iv[0], iv[1]]);
    }
    // kurze Reste an den Kantenenden zur Spanne
    const first = merged[0]!;
    if (first[0] < PARTY_SPAN_REST_MIN_MM) first[0] = 0;
    const lastIv = merged[merged.length - 1]!;
    if (L - lastIv[1] < PARTY_SPAN_REST_MIN_MM) lastIv[1] = L;
    ivs = merged;
    const pieces: { lo: number; hi: number; party: boolean }[] = [];
    let t = 0;
    for (const [lo, hi] of ivs) {
      if (lo > t) pieces.push({ lo: t, hi: lo, party: false });
      pieces.push({ lo, hi, party: true });
      t = hi;
    }
    if (t < L) pieces.push({ lo: t, hi: L, party: false });
    const open = pieces.filter((p) => !p.party);
    const keep = [...open].sort((p, q) => (q.hi - q.lo) - (p.hi - p.lo) || p.lo - q.lo)[0];
    const at = (u: number): Vec2 => (u <= 0 ? { ...f.seg.a } : u >= L ? { ...f.seg.b } : { x: Math.round(f.seg.a.x + d.x * u), y: Math.round(f.seg.a.y + d.y * u) });
    let nTw = 0;
    let nRest = 0;
    for (const p of pieces) {
      const id = p.party ? makeId(f.id, 'tw', nTw++) : p === keep ? f.id : makeId(f.id, 'r', nRest++);
      const cut: { a?: true; b?: true } = {};
      if (p.lo > 0) cut.a = true;
      if (p.hi < L) cut.b = true;
      out.push({
        ...f,
        id,
        seg: { a: at(p.lo), b: at(p.hi) },
        ...(p.party ? { tags: [...new Set<FacadeTag>([...f.tags, 'noWindows'])].sort(cmpStr) } : {}),
        ...(cut.a || cut.b ? { cut } : {}),
      });
    }
  }
  return out;
}

/** Inner-face line of a facade edge: the axis segment shifted inward by half the outer wall. */
export function facadeInnerLine(f: FacadeEdge, wallHalf: number): { horizontal: boolean; at: number; lo: number; hi: number } {
  const horizontal = f.seg.a.y === f.seg.b.y;
  const d = unitDir(f.seg);
  const inward = { x: -d.y, y: d.x };
  // Teilstück einer Kante (Trennwand-Spanne, G2): an der Trennstelle keine Zugabe, sonst überlappten sich die Stücke
  const ca = f.cut?.a ? 0 : wallHalf;
  const cb = f.cut?.b ? 0 : wallHalf;
  if (horizontal) {
    const aLow = f.seg.a.x <= f.seg.b.x;
    return { horizontal, at: f.seg.a.y + Math.round(inward.y * wallHalf), lo: Math.min(f.seg.a.x, f.seg.b.x) - (aLow ? ca : cb), hi: Math.max(f.seg.a.x, f.seg.b.x) + (aLow ? cb : ca) };
  }
  const aLow = f.seg.a.y <= f.seg.b.y;
  return { horizontal, at: f.seg.a.x + Math.round(inward.x * wallHalf), lo: Math.min(f.seg.a.y, f.seg.b.y) - (aLow ? ca : cb), hi: Math.max(f.seg.a.y, f.seg.b.y) + (aLow ? cb : ca) };
}

/** Facade ids touching a given side line of a rect (inner face), sorted. */
export function facadesOnRectSide(facades: readonly FacadeEdge[], wallHalf: number, r: Rect, side: 'S' | 'N' | 'W' | 'E'): Id[] {
  const out: Id[] = [];
  for (const f of facades) {
    const l = facadeInnerLine(f, wallHalf);
    if (side === 'S' || side === 'N') {
      if (!l.horizontal) continue;
      const at = side === 'S' ? r.y0 : r.y1;
      if (Math.abs(l.at - at) > ON_LINE) continue;
      if (Math.min(l.hi, r.x1) - Math.max(l.lo, r.x0) <= 0) continue;
      // outward normal must point away from the rect
      const outward = side === 'S' ? -1 : 1;
      const d = unitDir(f.seg);
      if (Math.sign(d.x) !== (outward < 0 ? 1 : -1)) continue;
    } else {
      if (l.horizontal) continue;
      const at = side === 'W' ? r.x0 : r.x1;
      if (Math.abs(l.at - at) > ON_LINE) continue;
      if (Math.min(l.hi, r.y1) - Math.max(l.lo, r.y0) <= 0) continue;
      const d = unitDir(f.seg);
      // CCW ring: west facade runs downwards (dy < 0), east facade upwards (dy > 0)
      if (Math.sign(d.y) !== (side === 'W' ? -1 : 1)) continue;
    }
    out.push(f.id);
  }
  return out.sort(cmpStr);
}

/** Joints smaller than this are snapping noise and ignored (see analysePlate). */
const NOISE_JOINT_MM2 = 1_000_000;
/** Fringe pruning gives up when it would drop more than this share of the inner face (ANNAHME BKG-H). */
export const FRINGE_MAX_LOSS_SHARE = 0.25;

/** True if some arm can own the joint: they touch and their union is a rectangle (= skeleton.jointOwners). */
function jointOwnable(j: Rect, arms: readonly Rect[]): boolean {
  return arms.some((r) => {
    const touchX = (r.x1 === j.x0 || r.x0 === j.x1) && Math.min(r.y1, j.y1) > Math.max(r.y0, j.y0);
    const touchY = (r.y1 === j.y0 || r.y0 === j.y1) && Math.min(r.x1, j.x1) > Math.max(r.x0, j.x0);
    return (touchX || touchY) && areaMm2(bboxOf([r, j])) === areaMm2(r) + areaMm2(j);
  });
}

/**
 * Fringe pruning (Phase E, Integrator Runde 1): the 125-mm staircase of an angled/curved outline (N1) and small
 * bumps leave joint cells that no arm can own; skeleton enumeration then rejects the WHOLE plate (0 variants – G7,
 * G11, 47 of 50 Refit outlines). Such joints are dropped from the usable plate and reported as Restfläche (loss)
 * – the residual wedge becomes a terrace/loggia zone outside the thermal envelope. Joints that an arm can own stay.
 * Without any arm (squat plates) the largest inscribed rectangle is kept. Gives up (returns null) if the loss would
 * exceed FRINGE_MAX_LOSS_SHARE (e.g. a kinked bar G8 needs local grids, not pruning).
 */
export function pruneFringe(inner: Polygon): { inner: Polygon; droppedMm2: number } | null {
  const total = polygonArea(inner);
  if (!(total > 0)) return null;
  let cur = inner;
  for (let it = 0; it < 4; it++) {
    const dec = decomposeArms(cur, 1.5);
    const curArea = polygonArea(cur);
    const bb = polygonBBox(cur);
    let keep: Rect[];
    if (!dec.arms.length) {
      if (cur.outer.length === 4 && areaMm2(bb) === curArea) break;
      const best = maxRectDecomposition(cur).sort((a, b) => areaMm2(b) - areaMm2(a) || a.y0 - b.y0 || a.x0 - b.x0)[0];
      if (!best) return null;
      keep = [best];
    } else {
      // every unownable joint goes, also the < 1 m² staircase noise (else the outer wall draws a 125-mm comb)
      const bad = dec.joints.filter((j) => !jointOwnable(j, dec.arms));
      if (!bad.length) break;
      keep = [...dec.arms, ...dec.joints.filter((j) => !bad.includes(j))];
    }
    const comps = rectsToPolygons(keep);
    const next = comps[0];
    if (!next) return null;
    if (polygonArea(next) >= curArea) break;
    cur = normalizePolygon(next);
  }
  const dropped = total - polygonArea(cur);
  if (dropped <= 0) return null;
  if (dropped > FRINGE_MAX_LOSS_SHARE * total) return null;
  return { inner: cur, droppedMm2: dropped };
}

/** Teilstück gilt als quadratisch (Armachse folgt dem festen Längskern), wenn Länge/Tiefe ≤ dieser Wert. */
const SQUAT_AXIS_MAX_ASPECT = 1.15;

/** Fixer 1: Restfläche pieces below this area are not kept (125-mm staircase slivers) – mm². */
export const RESIDUAL_MIN_MM2 = 50_000;

/** S1: plate analysis. */
export function analysePlate(input: GenInput, P: ProfileView): PlateContext {
  const warnings: Finding[] = [];
  const rotDeg = dominantAxisDeg(input.outline);
  const origin = localFrameOrigin(input.outline, rotDeg);
  const localRaw = toLocal(input.outline, rotDeg, origin);
  const snapped = snapPolygon(localRaw, GRID_MM);
  let work: Polygon;
  let lossMm2 = 0;
  const rectilinear = isRectilinear(snapped);
  if (rectilinear) {
    work = normalizePolygon(snapped);
  } else {
    const approx = innerRectilinearApprox(localRaw, GRID_MM);
    work = normalizePolygon(approx.poly);
    lossMm2 = Math.max(0, polygonArea(localRaw) - polygonArea(work));
    warnings.push(
      floorFinding(P, 'N1', {
        status: 'fail',
        message_de: `Schräge Umrisskanten wurden rechtwinklig angenähert; Flächenverlust ${fmtM2(m2(lossMm2))} (N1).`,
        measured: m2(lossMm2),
        unit: 'm2',
        idSuffix: 'approx',
      }),
    );
  }
  if (input.outline.holes?.length || work.holes?.length) {
    warnings.push(
      floorFinding(P, 'PLATTE-FORM', {
        status: 'fail',
        message_de: 'Umriss mit Hof: Innenhöfe werden nicht belegt – Platte besser in Teilbereiche teilen.',
        idSuffix: 'hof',
      }),
    );
  }
  const wall = outerWall(P);
  const half = Math.round(wall / 2);
  let inner = insetRectilinear(work, wall);
  // fringe pruning: unownable joint cells (staircase of angled edges, small bumps) would block every skeleton
  // Eckabschnitt (v2, fester Kern der Teilung): a squat L (corner square + short leg) splits into two arms + joint
  // instead of losing its short leg (decomposeArms, second pass); other inputs keep the single pass
  // Teilung mit L-Feldern (Kacheln eines Felds, z. B. Kreuzteilung der Windmühle): der kurze Schenkel neben dem Kern gehört zur Wohnung
  const lField = input.pipeline === 'v2' && !!input.anchoredDivision?.fields.some((f) => (f.rects?.length ?? 0) > 1);
  const relaxedArms = input.pipeline === 'v2' && (input.fixedCores?.length ?? 0) === 1 ? (lField ? 'leg' as const : true) : false;
  const pre0 = inner.outer.length >= 4 ? decomposeArms(inner, 1.5, relaxedArms) : null;
  const blocked = pre0 !== null && (pre0.arms.length
    ? pre0.joints.some((j) => areaMm2(j) >= NOISE_JOINT_MM2 && !jointOwnable(j, pre0.arms))
    : !(inner.outer.length === 4 && areaMm2(polygonBBox(inner)) === polygonArea(inner)));
  const pruned = blocked ? pruneFringe(inner) : null;
  if (pruned) {
    inner = pruned.inner;
    work = normalizePolygon(insetRectilinear(inner, -wall));
    lossMm2 += pruned.droppedMm2;
    warnings.push(
      floorFinding(P, 'PLATTE-FORM', {
        status: 'fail',
        message_de: `Unregelmäßige Plattenränder (Schrägen, Rundungen, kleine Vorsprünge) als Restfläche ausgeklammert: ${fmtM2(m2(pruned.droppedMm2))} – als Freisitz/Loggia oder Sonderlösung prüfen.`,
        measured: m2(pruned.droppedMm2),
        unit: 'm2',
        idSuffix: 'rest',
      }),
    );
  }
  // fixed cores and shafts in LOCAL
  const toLocalRect = (p: Polygon): Rect => polygonBBox(toLocal(p, rotDeg, origin));
  const toLocalPt = (q: Vec2): Vec2 => toLocal({ outer: [q] }, rotDeg, origin).outer[0] as Vec2;
  const fixedCoresLocal = (input.fixedCores ?? [])
    .map((c) => ({ id: c.id, rect: toLocalRect(c.polygon), kind: c.kind, ...(c.external ? { external: { a: toLocalPt(c.external.a), b: toLocalPt(c.external.b), ...(c.external.own ? { own: true as const } : {}) } } : {}) }))
    .sort((a, b) => cmpStr(a.id, b.id));
  const innerArea = polygonArea(inner);
  const facades = facadeEdges(work, localRaw, input, rotDeg, half, P, origin);

  // arms and joints
  const dec = inner.outer.length >= 4 ? decomposeArms(inner, 1.5, relaxedArms) : { arms: [] as Rect[], joints: [] as Rect[] };
  let armRects = dec.arms;
  let jointRects = dec.joints;
  const innerBB = inner.outer.length ? polygonBBox(inner) : rect(0, 0, 0, 0);
  const isSingleRect = inner.outer.length === 4 && areaMm2(innerBB) === innerArea;
  const ptRatio = (P.tryGet('design.typologies')?.['Punkthaus'] as { aspectRatio?: [number, number] } | undefined)?.aspectRatio ?? [1, 1.3];
  let shapeClass: PlateContext['shapeClass'];
  // Ein Punkthaus trägt 4 Wohnungen um einen Kern; dafür muss jede Seite ≥ 2 Wohnungsbreiten + Kern fassen. Kleine,
  // fast quadratische Stücke (z. B. Verbindungsstücke zwischen Eckkernen, ~15×13 m) sind sonst fälschlich „point" und
  // scheitern an D-11 (4 WE passen nicht) → still 0 Grundrisse (Nutzer 12.11.2026: „Ecken erzeugen keine Grundrisse").
  // Solche Stücke werden als kurzer Riegel behandelt (Zweispänner) statt als Punkthaus.
  const minPointSide = 2 * minUnitWidth(P) + 4000;
  const pointBigEnough = Math.min(innerBB.x1 - innerBB.x0, innerBB.y1 - innerBB.y0) >= minPointSide;
  // Gerader Abschnitt mit festem Kern an der Fassade (v2, Teilung der Engine): ein Punkthaus hat den Kern in der Mitte. Liegt
  // der feste Kern an einer Längs-/Stirnfassade, ist das Stück ein kurzer Riegel – bei 14,0 m Tiefe (17,1 × 14,0 m, Seitenverhältnis
  // 1,23 ≤ 1,3) wurde es sonst fälschlich Punkthaus (nur 4 WE, D-11 scheitert, ANCHOR-INCOMPATIBLE), bei 13 m (1,35) nicht.
  const fixedCoreOnFacade = input.pipeline === 'v2' && !!input.anchoredDivision?.fields.length && fixedCoresLocal.some((c) =>
    Math.min(c.rect.x0 - innerBB.x0, innerBB.x1 - c.rect.x1, c.rect.y0 - innerBB.y0, innerBB.y1 - c.rect.y1) <= FIXED_CORE_FACADE_TOL_MM);
  // Punkthaus der Engine (v2, 17.11.2026): fester Kern innen (nicht an der Fassade), die Felder der Teilung liegen als Windmühle
  // um ihn. Das freie Punkthaus-Skelett setzt einen eigenen Zentralkern und kennt keine Armrahmen – die Felder ließen sich nie
  // übernehmen („Kein Grundgerüst trägt die Teilung"). Solche Stücke gelten als ein Arm; das Skelett mit dem festen Innenkern
  // (skeleton.ts fixedInnerCoreSkeletons) übernimmt Kern und Felder unverändert.
  const fixedCoreInside = input.pipeline === 'v2' && !!input.anchoredDivision?.fields.length && fixedCoresLocal.length === 1 && !fixedCoreOnFacade;
  if (!armRects.length && isSingleRect && aspect(innerBB) <= ptRatio[1] + 1e-9 && pointBigEnough && !fixedCoreOnFacade && !fixedCoreInside) {
    shapeClass = 'point';
    jointRects = [];
  } else {
    if (!armRects.length && isSingleRect) {
      // squat bar (1,3 < aspect < 1,5): treat the whole plate as one arm
      armRects = [innerBB];
      jointRects = [];
    }
    // tiny leftovers (< 1 m²) are ignored as joints (snapping noise)
    jointRects = jointRects.filter((j) => areaMm2(j) >= NOISE_JOINT_MM2);
    if (armRects.length === 1 && jointRects.length === 0) shapeClass = 'bar';
    else if (armRects.length === 2 && jointRects.length === 1) shapeClass = 'L';
    else if (armRects.length === 3 && jointRects.length === 1) shapeClass = 'T';
    else if (armRects.length === 3 && jointRects.length === 2) shapeClass = 'U';
    else shapeClass = 'other';
  }

  const galleryTagged = (ids: Id[]) => ids.some((id) => facades.find((f) => f.id === id)?.tags.includes('gallery'));
  // Quadratisches Teilstück mit festem Längskern (v2, z. B. kurzer Zweispänner 12,15 × 12 m): die Engine legt den Kern mit
  // seiner langen Seite quer zur Blockrichtung an die Längsfassade. Bei Seitenverhältnis ≤ 1,15 ist die „längere“ Seite
  // Zufall – Armachse dann so wählen, dass der Kern quer zum Arm liegt (sonst gilt er als Eckkern der Armlänge, ANCHOR-INCOMPATIBLE).
  const squatCoreAxis = ((): 'x' | 'y' | null => {
    const fc = input.fixedCores ?? [];
    const r0 = armRects[0];
    if (input.pipeline !== 'v2' || fc.length !== 1 || armRects.length !== 1 || jointRects.length !== 0 || !r0) return null;
    if (aspect(r0) > SQUAT_AXIS_MAX_ASPECT + 1e-9) return null;
    const cr = polygonBBox(toLocal((fc[0] as { polygon: Polygon }).polygon, rotDeg, origin));
    const cw = cr.x1 - cr.x0;
    const ch = cr.y1 - cr.y0;
    if (Math.max(cw, ch) < 1.5 * Math.min(cw, ch)) return null;
    return ch > cw ? 'x' : 'y';
  })();
  const arms: Arm[] = armRects.map((r, i) => {
    const longAxis = squatCoreAxis ?? (r.x1 - r.x0 >= r.y1 - r.y0 ? 'x' : 'y');
    const length = longAxis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0;
    const depth = longAxis === 'x' ? r.y1 - r.y0 : r.x1 - r.x0;
    const fac = longAxis === 'x'
      ? { lo: facadesOnRectSide(facades, half, r, 'S'), hi: facadesOnRectSide(facades, half, r, 'N'), endLo: facadesOnRectSide(facades, half, r, 'W'), endHi: facadesOnRectSide(facades, half, r, 'E') }
      : { lo: facadesOnRectSide(facades, half, r, 'W'), hi: facadesOnRectSide(facades, half, r, 'E'), endLo: facadesOnRectSide(facades, half, r, 'S'), endHi: facadesOnRectSide(facades, half, r, 'N') };
    const touchesJoint = (end: 'lo' | 'hi') =>
      jointRects.some((j) => {
        if (longAxis === 'x') {
          const x = end === 'lo' ? r.x0 : r.x1;
          return (end === 'lo' ? j.x1 === x : j.x0 === x) && Math.min(j.y1, r.y1) > Math.max(j.y0, r.y0);
        }
        const y = end === 'lo' ? r.y0 : r.y1;
        return (end === 'lo' ? j.y1 === y : j.y0 === y) && Math.min(j.x1, r.x1) > Math.max(j.x0, r.x0);
      });
    const endOpen = { lo: fac.endLo.length > 0 && !touchesJoint('lo'), hi: fac.endHi.length > 0 && !touchesJoint('hi') };
    const hasGallery = galleryTagged([...fac.lo, ...fac.hi]);
    return {
      id: makeId('arm', i),
      rect: { ...r },
      longAxis,
      length,
      depth,
      facades: fac,
      endOpen,
      typologyCandidates: typologiesForDepth(depth, hasGallery, typologyRestriction(input)),
    };
  });

  // short end facades of arms are gables
  for (const a of arms) {
    for (const id of [...a.facades.endLo, ...a.facades.endHi]) {
      const f = facades.find((x) => x.id === id);
      if (f) f.kind = 'gable';
    }
  }

  const joints: JointCell[] = jointRects.map((j, i) => {
    const adj = arms
      .filter((a) => {
        const r = a.rect;
        const touchX = (r.x1 === j.x0 || r.x0 === j.x1) && Math.min(r.y1, j.y1) > Math.max(r.y0, j.y0);
        const touchY = (r.y1 === j.y0 || r.y0 === j.y1) && Math.min(r.x1, j.x1) > Math.max(r.x0, j.x0);
        return touchX || touchY;
      })
      .map((a) => a.id)
      .sort(cmpStr);
    const facadeIds = [...new Set((['S', 'N', 'W', 'E'] as const).flatMap((s) => facadesOnRectSide(facades, half, j, s)))].sort(cmpStr);
    const roles: JointCell['roles'] = facadeIds.length >= 2 ? ['cornerUnit', 'kopfUnit'] : ['kopfUnit'];
    return {
      id: makeId('joint', i),
      rect: { ...j },
      armIds: [adj[0] ?? '', adj[1] ?? adj[0] ?? ''] as [Id, Id],
      facadeIds,
      roles,
    };
  });

  if (shapeClass === 'T' || shapeClass === 'U' || shapeClass === 'other') {
    warnings.push(
      floorFinding(P, 'PLATTE-FORM', {
        status: 'fail',
        message_de: `Plattenform ${shapeClass === 'other' ? 'unregelmäßig' : shapeClass}: Gelenke werden als Eck-/Kopfwohnungen gelöst; ggf. in Teilbereiche teilen.`,
        idSuffix: 'form',
      }),
    );
  }

  // fixed cores and shafts in LOCAL
  const fixedShaftsLocal = (input.fixedShafts ?? []).map(toLocalRect).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const fixedCoreLayoutsLocal = (input.fixedCoreLayouts ?? []).map((c) => ({ stair: toLocalRect(c.stair), ...(c.lift ? { lift: toLocalRect(c.lift) } : {}) }));
  const skewJointsLocal = skewJointsToLocal(input, rotDeg, origin, fixedCoresLocal);
  // Planungshinweis Tagzone der verankerten Felder (Dok. 69 §16 R3): nur Pipeline v2 (dort gelten die Felder)
  const dayZonesLocal = input.pipeline === 'v2' ? (input.anchoredDivision?.fields ?? []).flatMap((f) => (f.dayZone ? [{ rect: toLocalRect(f.dayZone), lossMm2: Math.round((f.dayZoneLossM2 ?? 0) * 1e6), growthMm: Math.round((f.facadeGrowthM ?? 0) * 1000), ...(f.cornerNight ? { cornerNight: true } : {}), ...(f.cornerNight && f.realOutline ? { outline: f.realOutline.outer.map(toLocalPt) } : {}) }] : [])) : [];

  const nufEstimate: M2 = m2(innerArea * NUF_FACTOR);
  // Fixer 1: the real outline outside the usable plate (wedge, curve, staircase) is kept as Restfläche and drawn
  const residualLocal = rectilinear && !pruned ? [] : clipDifference(localRaw, work)
    .map((q) => ({ outer: q.outer.map((v) => ({ x: Math.round(v.x), y: Math.round(v.y) })), ...(q.holes?.length ? { holes: q.holes.map((h) => h.map((v) => ({ x: Math.round(v.x), y: Math.round(v.y) }))) } : {}) }))
    .filter((q) => polygonArea(q) >= RESIDUAL_MIN_MM2)
    .sort((a, b) => polygonArea(b) - polygonArea(a) || (a.outer[0]?.x ?? 0) - (b.outer[0]?.x ?? 0) || (a.outer[0]?.y ?? 0) - (b.outer[0]?.y ?? 0));
  return {
    input,
    frameRotationDeg: rotDeg,
    frameOrigin: origin,
    outlineLocal: work,
    innerLocal: inner,
    bbox: work.outer.length ? polygonBBox(work) : bboxOf([innerBB]),
    isRectilinear: rectilinear,
    facades,
    arms,
    joints,
    shapeClass,
    nufEstimate,
    approximationLoss: m2(lossMm2),
    ...(residualLocal.length ? { residualLocal } : {}),
    fixedCoresLocal,
    fixedShaftsLocal,
    ...(fixedCoreLayoutsLocal.length ? { fixedCoreLayoutsLocal } : {}),
    ...(skewJointsLocal.length ? { skewJointsLocal } : {}),
    ...(dayZonesLocal.length ? { dayZonesLocal } : {}),
    warnings,
  };
}

/** Reichweite der Anker-Bereiche (Schenkel, Fassaden) über das Gelenk hinaus; je Slot auf dessen Umgebung beschnitten */
const SKEW_FAR = 100_000;
/** Kern berührt die Gelenkseite zu einem Schenkel (Trennwand dazwischen), mm */
const SKEW_CORE_TOUCH = 450;

/**
 * Schiefe Eckgelenke (GenInput.skewJoints) im LOCAL-Rahmen: Gelenkrechteck und Anker der Lagen A/B (gen/unit/skewJoint.ts).
 * Kerne gehen wie im Host (host/skew.ts jointObjects) mit dem Schenkel, in den sie reichen, sonst mit der näheren Gelenkseite.
 */
function skewJointsToLocal(input: GenInput, rotDeg: Deg, origin: Vec2, cores: readonly { rect: Rect }[]): NonNullable<PlateContext['skewJointsLocal']> {
  const out: NonNullable<PlateContext['skewJointsLocal']> = [];
  for (const j of input.skewJoints ?? []) {
    const P = toLocalPoint(j.p, rotDeg, origin);
    const dir = (d: Vec2): Vec2 => {
      const q = toLocalPoint({ x: j.p.x + d.x * 10_000, y: j.p.y + d.y * 10_000 }, rotDeg, origin);
      const v = { x: (q.x - P.x) / 10_000, y: (q.y - P.y) / 10_000 };
      // LOCAL ist achsparallel zu den Schenkeln: auf die Achse runden
      return Math.abs(v.x) >= Math.abs(v.y) ? { x: Math.sign(v.x), y: 0 } : { x: 0, y: Math.sign(v.y) };
    };
    const A = dir(j.intoA);
    const B = dir(j.intoB);
    if (A.x * B.x + A.y * B.y !== 0) continue;
    const at = (u: number, v: number): Vec2 => ({ x: P.x + B.x * u + A.x * v, y: P.y + B.y * u + A.y * v });
    const box = (u0: number, u1: number, v0: number, v1: number): Rect => {
      const p = at(u0, v0);
      const q = at(u1, v1);
      return { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
    };
    const U = j.spanU;
    const V = j.spanV;
    const a: Rect[] = [box(-U - SKEW_FAR, 0, 0, SKEW_FAR)];
    const b: Rect[] = [box(0, SKEW_FAR, -V - SKEW_FAR, 0)];
    const jc: Rect[] = [];
    // spitzes Gelenk: ein Kern, der bis an einen Nachbarschenkel reicht, kann nicht in die andere Lage (der Keil schlösse sich
    // gegen die starren Räume des Schenkels); stumpfes Gelenk: der Keil öffnet sich (Trapezkern), Kerne binden nicht
    let canA = true;
    let canB = true;
    for (const c of cores) {
      const r = c.rect;
      const cs = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
      const uv = cs.map((p) => ({ u: (p.x - P.x) * B.x + (p.y - P.y) * B.y, v: (p.x - P.x) * A.x + (p.y - P.y) * A.y }));
      const near = uv.some((q) => q.u > -U - 1000 && q.u < 1000 && q.v > -V - 1000 && q.v < 1000);
      if (!near) continue;
      const hasA = uv.some((q) => q.v > 50);
      const hasB = uv.some((q) => q.u > 50);
      if (hasA && hasB) continue;
      if (hasA) a.push({ ...r });
      else if (hasB) b.push({ ...r });
      else if (j.shrink) {
        jc.push({ ...r });
        if (uv.some((q) => q.v > -SKEW_CORE_TOUCH)) canB = false;
        if (uv.some((q) => q.u > -SKEW_CORE_TOUCH)) canA = false;
      }
    }
    const coreFrames: ('A' | 'B')[] = canA && canB ? ['A', 'B'] : canA ? ['A'] : canB ? ['B'] : ['A', 'B'];
    out.push({
      joint: box(-U, 0, -V, 0),
      a,
      b,
      facA: box(-U - SKEW_FAR, -U, -V - SKEW_FAR, SKEW_FAR),
      facB: box(-U - SKEW_FAR, SKEW_FAR, -V - SKEW_FAR, -V),
      cores: jc,
      coreFrames: jc.length ? coreFrames : [],
      pi: { x0: P.x, y0: P.y, x1: P.x, y1: P.y },
      tan: j.tan,
      shrink: j.shrink,
    });
  }
  return out;
}

/**
 * Eckabschnitt der Baukörper-Engine (v2): L-Platte aus zwei Armen und einem Gelenk (Eckquadrat), ein fester Kern der
 * Teilung, dessen Schwerpunkt im Gelenk liegt. Der Kern bleibt dann unverändert an seiner Stelle (kein A-16-Verlegen), die
 * Felder der Teilung tragen die Wohnungen. Wohnungen je Kern: 3 → Dreispänner, 4 → Vierspänner, sonst Zweispänner.
 */
export interface FixedJointCore {
  joint: JointCell;
  core: { id: Id; rect: Rect };
  /** Wohnungen der Teilung */
  units: number;
  typology: Typology;
}

export function fixedJointCore(plate: PlateContext, input: Pick<GenInput, 'pipeline' | 'anchoredDivision'>): FixedJointCore | null {
  if (input.pipeline !== 'v2' || !input.anchoredDivision?.fields.length) return null;
  if (!plate.isRectilinear || plate.shapeClass !== 'L' || plate.arms.length !== 2 || plate.joints.length !== 1 || plate.fixedCoresLocal.length !== 1) return null;
  const joint = plate.joints[0] as JointCell;
  const core = plate.fixedCoresLocal[0] as { id: Id; rect: Rect };
  const cx = (core.rect.x0 + core.rect.x1) / 2;
  const cy = (core.rect.y0 + core.rect.y1) / 2;
  const j = joint.rect;
  if (!(cx > j.x0 && cx < j.x1 && cy > j.y0 && cy < j.y1)) return null;
  const units = input.anchoredDivision.fields.length;
  return { joint, core, units, typology: units === 3 ? 'Dreispaenner' : units === 4 ? 'Vierspaenner' : 'Zweispaenner' };
}

/**
 * Nutzer 04.12.2026 („Die Eckgeometrie der Treppenhäuser besteht immer noch aus versetzten Wänden“): die Teilung der Engine legt
 * den Eckkern an die Umrisslinie (Außenkante der Fassade), der Generator die Außenwand auf ihre Achse – an der Innenecke liefen
 * Kernwand und Außenwand um bis zu eine halbe Außenwandstärke versetzt weiter, ihre Achsen trafen sich in keinem Knoten. Eine
 * Kernkante, die höchstens eine Außenwandstärke neben der Achse einer gleichgerichteten Fassade liegt, die an der Kernecke endet
 * (nicht am Kern entlang läuft), rückt auf diese Achse: Kern- und Außenwand laufen in einer Flucht durch einen gemeinsamen Knoten.
 */
export function snapCoreToFacadeAxes(r: Rect, facades: readonly FacadeEdge[], wallHalf: number): Rect {
  const tol = 2 * wallHalf;
  const out: Rect = { ...r };
  for (const f of facades) {
    const h = f.seg.a.y === f.seg.b.y;
    if (!h && f.seg.a.x !== f.seg.b.x) continue;
    const line = h ? f.seg.a.y : f.seg.a.x;
    const lo = h ? Math.min(f.seg.a.x, f.seg.b.x) : Math.min(f.seg.a.y, f.seg.b.y);
    const hi = h ? Math.max(f.seg.a.x, f.seg.b.x) : Math.max(f.seg.a.y, f.seg.b.y);
    // die Fassade endet an einer Kernecke (Innenecke des Winkels): ein Fassadenende höchstens eine Außenwandstärke neben einer Kernecke
    const ends = [f.seg.a, f.seg.b];
    const corners = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x0, y: r.y1 }, { x: r.x1, y: r.y1 }];
    if (!ends.some((e) => corners.some((c) => Math.abs(c.x - e.x) <= tol && Math.abs(c.y - e.y) <= tol))) continue;
    // nicht am Kern entlang: Überdeckung bzw. Lücke mit der Kernkante höchstens eine Außenwandstärke
    const ov = Math.min(hi, h ? r.x1 : r.y1) - Math.max(lo, h ? r.x0 : r.y0);
    if (Math.abs(ov) > tol) continue;
    // nur verkleinern: der Kern rückt von der Umrisslinie auf die Achse, nie über sie hinaus
    if (h) {
      if (line > r.y0 && line - r.y0 <= tol) out.y0 = line;
      if (line < r.y1 && r.y1 - line <= tol) out.y1 = line;
    } else {
      if (line > r.x0 && line - r.x0 <= tol) out.x0 = line;
      if (line < r.x1 && r.x1 - line <= tol) out.x1 = line;
    }
  }
  return out.x1 - out.x0 > tol && out.y1 - out.y0 > tol ? out : r;
}

/**
 * Schiefe Ecke (Nutzer 12.12.2026: „Teste die rechtwinkliche Ecklösung und rutsche den Kern weiter zur Straße. Podesttiefe sollte
 * gleich Treppenbreite sein“): der feste Eckkern rückt mit der Kante, die in der Flucht einer an der Kernecke endenden Fassade liegt,
 * bis an deren Innenkante (Achse + halbe Wandstärke) – nicht nur auf die Achse wie {@link snapCoreToFacadeAxes}. Beim Zurückdrehen
 * bleibt der Kern dann rechtwinklig und ragt an der Innenecke nicht über die Fassade; den Keil nehmen die Wohnungen dahinter auf.
 */
export function snapCoreToFacadeInner(r: Rect, facades: readonly FacadeEdge[], wallHalf: number, coreWallHalf = 0): Rect {
  const ax = snapCoreToFacadeAxes(r, facades, wallHalf);
  if (ax === r) return r;
  // coreWallHalf > 0: Kernwandachse eine halbe Kernwand vor der Innenkante (Schachtseite in der Flucht der Fassadeninnenkante)
  const k = Math.max(0, wallHalf - coreWallHalf);
  const out: Rect = { ...ax };
  if (ax.x0 !== r.x0) out.x0 = ax.x0 + k;
  if (ax.x1 !== r.x1) out.x1 = ax.x1 - k;
  if (ax.y0 !== r.y0) out.y0 = ax.y0 + k;
  if (ax.y1 !== r.y1) out.y1 = ax.y1 - k;
  return out.x1 - out.x0 > 4 * wallHalf && out.y1 - out.y0 > 4 * wallHalf ? out : ax;
}

/** Half outer wall used by facade line matching (exported for context/skeleton). */
export function wallHalfOf(P: ProfileView): number {
  return Math.round(outerWall(P) / 2);
}

/** Debug string of a plate (deterministic, for traces/tests). */
export function plateSummary(p: PlateContext): string {
  return `${p.shapeClass}: ${p.arms.map((a) => `${a.id} ${fmtNum(toM(a.length), 2)}×${fmtNum(toM(a.depth), 2)}`).join(', ')}`;
}
