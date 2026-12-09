// Prüfstand für EG und UG (Nutzer 05.12.2026: „genau geprüft werden ob: 1. der Grundriss keine Löcher hat, 2. die Garagengeometrie
// der Außenwände im Obergeschoss folgt, die Rampe korrekt gezeichnet und platziert wurde, ausreichend Stellplätze und Nebenräume
// erzeugt wurden …“). Reine Prüfungen auf den Plänen, wie Blatt und Statistik sie lesen – jede Abweichung als Befund mit Kennung.
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { frameOf as blockFrame, NARROW_M, narrowParts, sharedSegments as sharedSegmentsOf, upperWallThickness, type GroundFloorPlan } from './groundFloorPlan';
import { coreCoverage, coreOverRooms, groundFloorDrawing } from './groundFloorDraw';
import { outerWallBand } from './outerWall';
import { drawFromModel } from './planModelDraw';
import type { FpVariant } from './floorPlanDto';
import type { BasementLevel, BasementPlan } from './basementPlan';
import { rampSectionOf } from '@plotra/engine';
import { blocksAisle, floorLeftovers, notchCorners, openSides } from '@plotra/engine/basement';
import { pointInRing, ringArea, type P, type Ring } from './floorPlan';

export interface AuditIssue {
  /** Kennung der Regel, z. B. 'eg.hole' */
  rule: string;
  /** Erläuterung mit Kennzahl */
  detail: string;
}

const close = (r: Ring): [number, number][] => [...r.map((p) => [p[0], p[1]] as [number, number]), [r[0]![0], r[0]![1]]];
const mm = (x: number) => Math.round(x * 1000) / 1000;
const areaOf = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(ringArea(r.slice(0, -1) as P[])), 0), 0);
function op(kind: 'difference' | 'intersection' | 'union', a: Ring[], b: Ring[], snap = false, retry = false): MultiPolygon {
  const C = (r: Ring) => (snap ? close(r.map((p) => [mm(p[0]), mm(p[1])] as [number, number])) : close(r));
  const A = a.filter((r) => r.length >= 3).map((r) => [C(r)] as Polygon);
  const B = b.filter((r) => r.length >= 3).map((r) => [C(r)] as Polygon);
  if (!A.length) return [];
  try {
    const ua = polygonClipping.union(...(A as [Polygon, ...Polygon[]]));
    if (!B.length) return kind === 'intersection' ? [] : ua;
    const ub = polygonClipping.union(...(B as [Polygon, ...Polygon[]]));
    return polygonClipping[kind](ua, ub);
  } catch {
    // `retry` (UG-Boden): fast deckungsgleiche Kanten (Gassen zweier Reihen, Räume an Kernwänden) bringen die Verschneidung zu Fall –
    // noch einmal auf mm gerundet, sonst wäre die Prüfung an dieser Stelle blind
    return retry && !snap ? op(kind, a, b, true) : [];
  }
}

/** Richtung der längsten Kante (rad, modulo 90°) */
function frameOf(rings: Ring[]): number {
  let best = 0, ang = 0;
  for (const r of rings)
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > best) { best = l; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
    });
  return ang;
}
/** Abweichung einer Kante vom Rahmen (Grad, 0…45) */
const skew = (a: P, b: P, frame: number) => {
  const d = ((((Math.atan2(b[1] - a[1], b[0] - a[0]) - frame) * 180) / Math.PI) % 90 + 90) % 90;
  return Math.min(d, 90 - d);
};

/** Abstand eines Punkts zur Strecke a–b */
function distSeg(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-12)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
/** Kante a–b liegt auf den Wänden `walls` (Enden und Zwischenpunkte höchstens 15 cm daneben, gleiche Richtung bis 1°) */
function onWall(a: P, b: P, walls: [P, P][], tol = 0.15): boolean {
  const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const par = (w: [P, P]) => {
    const d = Math.abs(((Math.atan2(w[1][1] - w[0][1], w[1][0] - w[0][0]) - dir) % Math.PI + Math.PI) % Math.PI);
    return Math.min(d, Math.PI - d) < Math.PI / 180;
  };
  const cand = walls.filter(par);
  for (let k = 0; k <= 8; k++) {
    const p: P = [a[0] + ((b[0] - a[0]) * k) / 8, a[1] + ((b[1] - a[1]) * k) / 8];
    if (!cand.some((w) => distSeg(p, w[0], w[1]) <= tol)) return false;
  }
  return true;
}

/** Vergleich mit den Obergeschossen: deren Grundrisse (Abschnitt, Variante) und die Stärke der Außenwand des Blatts */
export interface GroundAuditUpper {
  plans: readonly { blockIndex: number; variant: FpVariant }[];
  wallT: number;
}

/**
 * EG wie die Obergeschosse (Nutzer 08.12.2026: „die EG entsprechen noch nicht der Darstellung der Obergeschosse“): Außenwand mit
 * denselben Linien und derselben Stärke, Kerne aus der Kernzeichnung darüber an derselben Stelle (nicht über Räumen des EG), Kern-
 * wände aus dem Bauteilmodell, nur Wandstärken, die es oben gibt, jede Tür mit Blatt und Aufschlag, Fenster wie darüber.
 */
function auditGroundVsUpper(gp: GroundFloorPlan, up: GroundAuditUpper): AuditIssue[] {
  const out: AuditIssue[] = [];
  const dr = groundFloorDrawing(gp, up.plans, up.wallT);
  const mine = up.plans.filter((p) => gp.blocks.some((b) => b.blockIndex === p.blockIndex));
  const models = mine.map((p) => drawFromModel(p.variant)).filter((m): m is NonNullable<typeof m> => !!m);
  // Außenwand: jedes Außenwandstück darüber liegt im Wandband des EG; Stärke wie dort
  const ogOuter = models.flatMap((m) => m.walls.filter((w) => w.kind === 'aussen' && w.ring.length >= 3).map((w) => w.ring.map((q) => [q.x, q.y] as P)));
  const band = outerWallBand(gp.blocks.map((b) => b.outline), up.wallT, 'union');
  const off = areaOf(op('difference', ogOuter, band.outer)) + areaOf(op('intersection', ogOuter, band.inner));
  if (off > 0.5) out.push({ rule: 'eg.outerWall', detail: `${off.toFixed(1)} m² Außenwand der Obergeschosse nicht in der Außenwand des EG` });
  const outerT = mine.flatMap((p) => p.variant.walls.filter((w) => w.kind === 'outer' && w.thicknessM > 0.1).map((w) => w.thicknessM)).sort((a, b) => a - b);
  const medT = outerT.length ? outerT[Math.floor(outerT.length / 2)]! : up.wallT;
  if (Math.abs(medT - up.wallT) > 0.01) out.push({ rule: 'eg.outerWall', detail: `Außenwand ${(up.wallT * 100).toFixed(1)} cm statt ${(medT * 100).toFixed(1)} cm wie darüber` });
  // Kerne: Zeichnung und Wände aus dem Regelgeschoss, nicht über Räumen
  const withCore = gp.blocks.filter((b) => b.stairs.length || b.lifts.length).length;
  if (models.length && withCore && !dr.stats.coreShapes) out.push({ rule: 'eg.coreDrawing', detail: 'Kerne nicht aus der Kernzeichnung der Obergeschosse (Treppe, Aufzug fehlen)' });
  if (models.length && withCore && !dr.stats.coreWallsFromModel) out.push({ rule: 'eg.coreDrawing', detail: 'Kernwände nicht aus dem Bauteilmodell der Obergeschosse' });
  const cov = coreCoverage(gp, up.plans);
  if (cov !== null && cov < 0.98) out.push({ rule: 'eg.coreDrawing', detail: `Treppe und Aufzug des EG nur zu ${(cov * 100).toFixed(0)} % unter der Kernzeichnung der Obergeschosse (Kern an anderer Stelle)` });
  const over = coreOverRooms(dr, gp);
  if (over > 0.5) out.push({ rule: 'eg.coreDrawing', detail: `Kernzeichnung der Obergeschosse liegt ${over.toFixed(1)} m² auf Räumen des EG (Kern an anderer Stelle)` });
  // Wandstärken: nur die der Obergeschosse (tragend wie Trenn-/Kernwand, leicht wie Innenwand)
  const ths = mine.map((p) => upperWallThickness(p.variant));
  const okT = (t: number) => ths.some((x) => Math.abs(x.heavy - t) < 0.011 || Math.abs(x.light - t) < 0.011);
  const odd = [...new Set(gp.blocks.flatMap((b) => b.partitions.map((w) => w.t)).filter((t) => !okT(t)).map((t) => (t * 100).toFixed(1)))];
  if (odd.length) out.push({ rule: 'eg.wallKinds', detail: `Wandstärken ${odd.join(', ')} cm gibt es in den Obergeschossen nicht` });
  // keine Schächte im EG (Nutzer 08.12.2026: „zeichne keine Schächte“)
  const shafts = gp.blocks.reduce((n, b) => n + b.shafts.length, 0) + dr.core.filter((x) => x.k === 'poly' && x.s === 'shaft').length;
  if (shafts) out.push({ rule: 'eg.shafts', detail: `${shafts} Schacht/Schächte im EG gezeichnet` });
  // gezeichnete Wand zwischen zwei Räumen (auch über die Fuge zweier Abschnitte) nicht dicker als die tragende Wand darüber
  // (Nutzer 08.12.2026: „Wandstärken … teilweise deutlich zu dick“ – Außenwand beidseits der Fuge, Trenn- und Kernwand doppelt)
  const maxT = Math.max(...ths.map((x) => x.heavy), 0.25) + 0.06;
  const walls = [...dr.heavy, ...dr.light];
  const inWall = (p: P) => walls.some((pg) => pointInRing(p, pg[0]!) && !pg.slice(1).some((h) => pointInRing(p, h)));
  const run = (m: P, n: P) => { let lo = 0, hi = 0; if (!inWall(m)) return 0; while (lo < 1 && inWall([m[0] - n[0] * (lo + 0.01), m[1] - n[1] * (lo + 0.01)])) lo += 0.01; while (hi < 1 && inWall([m[0] + n[0] * (hi + 0.01), m[1] + n[1] * (hi + 0.01)])) hi += 0.01; return lo + hi; };
  const allRooms = gp.blocks.flatMap((b) => b.rooms);
  const thick: number[] = [];
  const thickAt: string[] = [];
  for (let i = 0; i < allRooms.length; i++)
    for (let j = i + 1; j < allRooms.length; j++)
      for (const [a, c] of sharedSegmentsOf(allRooms[i]!.ring, allRooms[j]!.ring)) {
        const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.8) continue;
        const n: P = [-(c[1] - a[1]) / L, (c[0] - a[0]) / L];
        // (nicht im Anschluss an die Außenwand oder eine Querwand: dort liefe die Messung längs der anderen Wand)
        const nearOutline = (p: P) => gp.blocks.some((bl) => bl.outline.some((q, k) => distSeg(p, q, bl.outline[(k + 1) % bl.outline.length]!) < 0.6 && !(distSeg(a, q, bl.outline[(k + 1) % bl.outline.length]!) < 0.05 && distSeg(c, q, bl.outline[(k + 1) % bl.outline.length]!) < 0.05)));
        const samples = [0.2, 0.5, 0.8].map((k) => [a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k] as P).filter((p) => !nearOutline(p));
        const runs = samples.map((p) => run(p, n)).filter((x) => x > 0).sort((x, y) => x - y);
        const t = runs.length ? runs[Math.floor(runs.length / 2)]! : 0;
        if (t > maxT) { thick.push(t); thickAt.push(`${allRooms[i]!.label}/${allRooms[j]!.label}`); }
      }
  if (thick.length) out.push({ rule: 'eg.wallThick', detail: `${thick.length} Wand/Wände zwischen Räumen bis ${(Math.max(...thick) * 100).toFixed(0)} cm dick (darüber höchstens ${((maxT - 0.06) * 100).toFixed(0)} cm): ${thickAt.join(', ')}` });
  // Zugang zum Treppenraum: je Foyer eine Tür zum Podest (Nutzer 08.12.2026: „Türen fehlen … besonders zum Treppenhaus hin“)
  const foyers = gp.blocks.reduce((s, b) => s + (b.stairs.length ? b.rooms.filter((r) => r.kind === 'foyer').length : 0), 0);
  if (dr.stats.coreDoors < foyers) out.push({ rule: 'eg.coreAccess', detail: `${foyers - dr.stats.coreDoors} Foyer(s) ohne Tür zum Treppenraum` });
  // Türen mit Blatt und Aufschlag
  const egDoors = gp.blocks.reduce((s, b) => s + b.doors.length, 0);
  const swung = new Set(dr.doors.filter((d) => !d.sliding && d.id.startsWith('eg')).map((d) => d.id.replace(/^(eg\d+)[ab]?$/, '$1'))).size;
  if (swung < egDoors) out.push({ rule: 'eg.doorSwing', detail: `${egDoors - swung} Tür(en) ohne Blatt und Aufschlag` });
  // Fenster wie darüber
  const ogWindows = models.reduce((s, m) => s + m.windows.length, 0);
  if (ogWindows && !dr.windows.length) out.push({ rule: 'eg.windows', detail: `keine Fenster, darüber ${ogWindows}` });
  return out;
}

/** kleinster Raum im EG (m²) außer WC/Teeküche (Nutzer 08.12.2026: keine kleinteiligen Räume; früher 3,7–4,8 m²) */
export const GROUND_MIN_ROOM_M2 = 5;

/**
 * EG: lückenlos (Umriss = Räume + Kerne), Räume im Umriss, keine Überlappung, Türen der Nebenräume; mit `upper` zusätzlich die
 * Darstellung wie in den Obergeschossen (auditGroundVsUpper)
 */
export function auditGroundFloor(gp: GroundFloorPlan, upper?: GroundAuditUpper): AuditIssue[] {
  const out: AuditIssue[] = upper ? auditGroundVsUpper(gp, upper) : [];
  gp.blocks.forEach((b, bi) => {
    const filled = [...b.rooms.map((r) => r.ring), ...b.stairs, ...b.landings, ...b.lifts, ...b.shafts];
    const hole = areaOf(op('difference', [b.outline], filled));
    if (hole > 0.5) out.push({ rule: 'eg.hole', detail: `Abschnitt ${bi + 1}: ${hole.toFixed(1)} m² ohne Raum` });
    const outside = areaOf(op('difference', b.rooms.map((r) => r.ring), [b.outline]));
    if (outside > 0.5) out.push({ rule: 'eg.outside', detail: `Abschnitt ${bi + 1}: ${outside.toFixed(1)} m² Raum außerhalb des Umrisses` });
    const sum = b.rooms.reduce((s, r) => s + Math.abs(ringArea(r.ring)), 0);
    const union = areaOf(op('union', b.rooms.map((r) => r.ring), []));
    if (sum - union > 0.5) out.push({ rule: 'eg.overlap', detail: `Abschnitt ${bi + 1}: Räume überlappen um ${(sum - union).toFixed(1)} m²` });
    // Raumkanten im Raster des Abschnitts (Nutzer 08.12.2026: schräge Kante durch das Gewerbe am Eckabschnitt); Kanten auf dem Umriss
    // dürfen ihm folgen
    const fr = frameOf([b.outline]);
    const onOutline = (p: P) => b.outline.some((a, i) => distSeg(p, a, b.outline[(i + 1) % b.outline.length]!) < 0.05);
    const skewed = b.rooms.filter((r) => r.ring.some((a, i) => { const c = r.ring[(i + 1) % r.ring.length]!; return Math.hypot(c[0] - a[0], c[1] - a[1]) > 0.3 && skew(a, c, fr) > 2 && !(onOutline(a) && onOutline(c)); }));
    if (skewed.length) out.push({ rule: 'eg.skewEdge', detail: `Abschnitt ${bi + 1}: ${skewed.map((r) => r.label).join(', ')} mit schräger Kante` });
    // keine schmalen und kleinteiligen Räume (Nutzer 08.12.2026: „Vermeide kleinteilige und/oder schmale Räume im Erdgeschoss“);
    // Durchgang (Foyer, 1,80 m) und WC/Teeküche ausgenommen
    const bf = blockFrame(b.outline.map(([x, y]) => ({ x, y })));
    const thin = b.rooms.filter((r) => r.kind !== 'foyer' && r.kind !== 'sanitary' && narrowParts(r.ring, bf).narrow > 0.5);
    if (thin.length) out.push({ rule: 'eg.narrowRoom', detail: `Abschnitt ${bi + 1}: ${thin.map((r) => `${r.label} ${r.area.toFixed(1)} m²`).join(', ')} mit Teilen schmaler als ${NARROW_M.toFixed(2)} m` });
    const tiny = b.rooms.filter((r) => r.kind !== 'sanitary' && r.area < GROUND_MIN_ROOM_M2);
    if (tiny.length) out.push({ rule: 'eg.tinyRoom', detail: `Abschnitt ${bi + 1}: ${tiny.map((r) => `${r.label} ${r.area.toFixed(1)} m²`).join(', ')} unter ${GROUND_MIN_ROOM_M2} m²` });
    const core = b.partitions.filter((w) => w.kind === 'core').length;
    if ((b.stairs.length || b.lifts.length) && !core) out.push({ rule: 'eg.coreWalls', detail: `Abschnitt ${bi + 1}: Kern ohne Wände` });
    const needDoor = b.rooms.filter((r) => r.kind !== 'commercial' && r.kind !== 'foyer');
    const doors = b.doors.filter((d) => d.kind === 'inner').length;
    if (doors < needDoor.length) out.push({ rule: 'eg.doors', detail: `Abschnitt ${bi + 1}: ${needDoor.length - doors} Nebenraum/-räume ohne Tür` });
    // Ladentür in der Fassade, nicht auf der Grenze zweier Flügel im Laden (Nutzer 08.12.2026)
    const strayShop = b.doors.filter((d) => d.kind === 'shop' && !(onOutline(d.a) && onOutline(d.b))).length;
    if (strayShop) out.push({ rule: 'eg.shopDoor', detail: `Abschnitt ${bi + 1}: ${strayShop} Ladentür(en) nicht in der Außenwand` });
  });
  return out;
}

export interface BasementAuditOpts {
  /** Stellplatzbedarf (alle Ebenen); ohne Angabe keine Prüfung */
  required?: number;
  /** Fläche, um die der Umriss über den Block (`block`) hinausgehen darf – zusätzlich zur Rampe (Zufahrt, Stufen an schrägen Wänden), m² */
  beyondM2?: number;
  /** Grundstück (Koordinaten wie der Plan): die Garage liegt ganz darin */
  plot?: Ring;
  /**
   * Block der Baukörper darüber (Gebäude und der Hof zwischen ihnen, Koordinaten wie der Plan): die Garage folgt den Außenwänden und
   * geht nur um die Rampe (und `beyondM2`) darüber hinaus (Nutzer 07.12.2026: nicht das ganze Grundstück füllen)
   */
  block?: Ring[];
  /**
   * Nutzer 07.12.2026 (2): die Garage deckt den Block genau (Außenwände der Garage = Außenwände der Obergeschosse samt Hofschluss) –
   * höchstens `matchM2` m² des Blocks fehlen (ohne Angabe keine Prüfung)
   */
  matchM2?: number;
  /** Fahrgassenbreite vor senkrechten Stellplätzen (m) für die Prüfung leerer Flächen; Vorgabe 6,5 */
  aisle?: number;
  /** Bundesland (Kürzel) für den Rampenquerschnitt (ug.rampSection); ohne Angabe die M-GarVO */
  land?: string | null;
  /** Ausgabe (Zeichnung): je leerer Fläche die Mittelpunkte ihrer Rasterzellen (0,5 m) */
  emptyCells?: P[][];
  /** Ausgabe: Zellmitten, die das Fahrzeug (ug.driveReach) von der Rampe aus erreicht */
  driveCells?: P[];
}

/** Reststreifen hinter einer Reihe bis zur Außenwand: ab dieser Breite (m) gemeldet, bis WALL_STRIP_MAX (breiter ist es Raum) */
const WALL_STRIP_MIN = 0.3;
const WALL_STRIP_MAX = 3.5;
/** Kleingruppe von Stellplätzen (höchstens so viele nebeneinander) gilt neben einem Kern (Abstand m) als schlecht anfahrbar */
const STRAY_GROUP = 2;
const STRAY_CORE_M = 3;
/** … so weit (m) vom Kern frei und in Gassenbreite erreicht, ist eine Kleingruppe nicht vereinzelt */
const STRAY_FREE_M = 1.5;
/** Restfläche (weder Stellplatz, Raum, Fahrfläche, Türvorplatz, Weg einer Tür zur Fahrfläche noch Verbindung zweier Fahrflächen) ab
 * m² – darunter gehört sie zum Nachbarraum (Nutzer 08.12.2026: keine Kleinstflächen unter etwa 2 m²) */
export const EMPTY_AREA_M2 = 2;
/** … mit einem Quadrat dieser Seite (m) darin: schmaler ist kein Raum möglich, der Streifen gehört zum Gang */
export const EMPTY_WIDTH_M = 1.5;

/** Länge der freien Fläche vor der Rampenmündung, m */
const RAMP_MOUTH_M = 6;
/** Fahrweg (ug.driveReach): Spiel der halben Fahrzeugbreite gegen das Raster */
const DRIVE_TOL_M = 0.3;

/** Rechenrauschen der Überdeckung Raum/Fahrgasse, m² */
const DRIVE_NOISE_M2 = 0.3;

/**
 * Gasse vor jedem Stellplatz: Rechteck über die Einfahrtseite (die kurze Seite zum Boden, Ecken 0–1 des Rings) in Gassenbreite tief
 */
export function driveLanes(spots: Ring[], aisle: number): Ring[] {
  const out: Ring[] = [];
  for (const s of spots) {
    if (s.length !== 4) continue;
    const u: P = [s[1]![0] - s[0]![0], s[1]![1] - s[0]![1]];
    const lu = Math.hypot(u[0], u[1]) || 1;
    let n: P = [-u[1] / lu, u[0] / lu];
    if (n[0] * (s[3]![0] - s[0]![0]) + n[1] * (s[3]![1] - s[0]![1]) > 0) n = [-n[0], -n[1]];
    out.push([s[0]!, s[1]!, [s[1]![0] + n[0] * aisle, s[1]![1] + n[1] * aisle], [s[0]![0] + n[0] * aisle, s[0]![1] + n[1] * aisle]]);
  }
  return out;
}


/**
 * Garagenboden (Nutzer 07.12.2026, Durchsicht Neustadt 848/a): kein Raum mitten in einer Fahrgasse (ug.roomInAisle), keine
 * vereinzelten Stellplätze neben Kernen (ug.straySpot), keine Reststreifen zwischen Reihe und Außenwand (ug.wallStrip), keine leeren
 * Sackflächen ohne Nutzung (ug.emptyArea)
 */
function auditGarageFloor(lv: BasementLevel, frame: number, opts: BasementAuditOpts): AuditIssue[] {
  const out: AuditIssue[] = [];
  const opR = (k: 'difference' | 'intersection' | 'union', x: Ring[], y: Ring[]) => op(k, x, y, false, true);
  const g = lv.garages.find((x) => x.spots.length);
  if (!g) return out;
  const spots = lv.garages.flatMap((x) => x.spots);
  const rooms = [...lv.rooms, ...lv.otherRooms];
  const cores = [...lv.cores, ...lv.otherCores].filter((r) => r.length >= 3);
  const ramps = lv.garages.flatMap((x) => (x.ramp ? [x.ramp] : []));
  const bbOf = (r: Ring) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } return { r, x0, y0, x1, y1 }; };
  // Restflächen der Engine (schmaler Garagenboden vor der Fassadenflucht, blass gezeichnet – Nutzer 09.12.2026) sind gewollt: weder Nische
  // noch leere Fläche
  const rests = lv.garages.flatMap((x) => x.rests ?? []);
  const solids = [...spots, ...cores, ...rooms.map((r) => r.ring), ...ramps].map(bbOf);
  const restB = rests.map(bbOf);
  const inBB = (p: P, b: { x0: number; y0: number; x1: number; y1: number }) => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1;
  const inside = (p: P) => lv.outline.filter((r) => pointInRing(p, r)).length % 2 === 1;
  const floor = (p: P) => inside(p) && !solids.some((b) => inBB(p, b) && pointInRing(p, b.r));
  const fixedB = [...cores, ...rooms.map((r) => r.ring), ...rests].map(bbOf);
  const spotB = [...spots, ...ramps].map(bbOf);
  const floorAt = (p: P): 'floor' | 'fixed' | 'spot' => (!inside(p) || fixedB.some((b) => inBB(p, b) && pointInRing(p, b.r)) ? 'fixed' : spotB.some((b) => inBB(p, b) && pointInRing(p, b.r)) ? 'spot' : 'floor');
  // Räume in der Fahrgasse
  for (const r of rooms) {
    if (['cellar', 'corridor', 'airlock'].includes(r.kind)) continue;
    const sides = openSides(r.ring, frame, floorAt);
    if (blocksAisle(sides)) out.push({ rule: 'ug.roomInAisle', detail: `${r.label} (${r.area.toFixed(0)} m²) steht in der Fahrgasse (offen ${sides.open.map((x, i) => `${x.toFixed(1)}/${sides.len[i]!.toFixed(1)}`).join(', ')} m, an Wand/Kern/Raum ${sides.fixed.toFixed(1)} von ${sides.perimeter.toFixed(1)} m)` });
  }
  // vereinzelte Stellplätze neben Kernen: Gruppen nebeneinander (gemeinsame Längsseite)
  const touch = (a: Ring, b: Ring) => a.filter((p) => b.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.15)).length >= 2;
  const grp = spots.map((_, i) => i);
  const find = (i: number): number => (grp[i] === i ? i : (grp[i] = find(grp[i]!)));
  spots.forEach((a, i) => spots.forEach((b, j) => { if (j > i && touch(a, b)) grp[find(i)] = find(j); }));
  const size = new Map<number, number>();
  spots.forEach((_, i) => size.set(find(i), (size.get(find(i)) ?? 0) + 1));
  const nearCore = (s: Ring) => cores.some((c) => s.some((p) => c.some((a, k) => distSeg(p, a, c[(k + 1) % c.length]!) <= STRAY_CORE_M)) || c.some((p) => s.some((a, k) => distSeg(p, a, s[(k + 1) % s.length]!) <= STRAY_CORE_M)));
  const strayCand = spots.filter((s, i) => (size.get(find(i)) ?? 0) <= STRAY_GROUP && nearCore(s));
  /** Plätze, vor deren Einfahrt das Fahrzeug in Gassenbreite kommt (ug.driveReach) */
  const reachedSpots = new Set<Ring>();
  // Fahrfläche (Nutzer 07.12.2026 (2): „wieder Räume in der Fahrbahn“): vor jedem Platz eine Gasse in Gassenbreite über die ganze
  // Breite des Platzes (Einfahrt die kurze Seite zum Boden); kein Raum und kein Kern ragt hinein (bis 0,3 m² Rechenrauschen)
  const aw = opts.aisle ?? 6.5;
  const lanes = driveLanes(spots, aw).map(bbOf);
  const overlapOf = (ring: Ring) => {
    const b = bbOf(ring);
    const hit = lanes.filter((l) => l.x0 < b.x1 && l.x1 > b.x0 && l.y0 < b.y1 && l.y1 > b.y0).map((l) => l.r);
    return hit.length ? areaOf(opR('intersection', [ring], hit)) : 0;
  };
  for (const r of rooms) {
    const m2 = overlapOf(r.ring);
    if (m2 > DRIVE_NOISE_M2) out.push({ rule: 'ug.roomInDrive', detail: `${r.label} (${r.area.toFixed(0)} m²) ragt ${m2.toFixed(1)} m² in die Fahrgasse` });
  }
  for (const c of cores) {
    const m2 = overlapOf(c);
    if (m2 > DRIVE_NOISE_M2) out.push({ rule: 'ug.roomInDrive', detail: `Kern ragt ${m2.toFixed(1)} m² in die Fahrgasse` });
  }
  // Raumfront zur Fahrfläche gerade: keine einspringende Ecke, deren Nische Garagenboden ist
  const facade = lv.above.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as [P, P]));
  for (const r of rooms) {
    if (r.kind === 'corridor') continue;
    // eine Stufe an der Fassadenflucht darüber ist gewollt (Wände der Tiefgarage unter den Außenwänden, Nutzer 09.12.2026)
    const n = notchCorners(r.ring, floorAt).filter((c) => !facade.some(([a, b]) => distSeg(c.v, a, b) < 0.3)).length;
    if (n) out.push({ rule: 'ug.roomInDrive', detail: `${r.label} (${r.area.toFixed(0)} m²) mit ${n} Nische(n) zur Fahrfläche (Front nicht gerade)` });
  }
  // Reststreifen hinter Reihen bis zur Außenwand
  const edges = lv.outline.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as [P, P]));
  const ray = (p: P, d: P, segs: [P, P][]) => {
    let best = Infinity;
    for (const [a, b] of segs) {
      const ex = b[0] - a[0], ey = b[1] - a[1], den = d[0] * ey - d[1] * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den, u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
      if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
    }
    return best;
  };
  let strips = 0, stripM2 = 0;
  for (const s of spots) {
    if (s.length !== 4) continue;
    const bm: P = [(s[2]![0] + s[3]![0]) / 2, (s[2]![1] + s[3]![1]) / 2], fm: P = [(s[0]![0] + s[1]![0]) / 2, (s[0]![1] + s[1]![1]) / 2];
    const L = Math.hypot(bm[0] - fm[0], bm[1] - fm[1]);
    if (L < 1) continue;
    const d: P = [(bm[0] - fm[0]) / L, (bm[1] - fm[1]) / L];
    const pts = [s[2]!, s[3]!, bm].map((p) => [p[0] + d[0] * 0.02, p[1] + d[1] * 0.02] as P);
    const gs = pts.map((p) => ray(p, d, edges));
    const gap = Math.min(...gs);
    if (!(gap >= WALL_STRIP_MIN && gap <= WALL_STRIP_MAX)) continue;
    // der Streifen ist Garagenboden (kein Raum, Kern oder Stellplatz davor)
    const probe = pts.flatMap((p, k) => [0.5, 0.95].map((f) => [p[0] + d[0] * gs[k]! * f, p[1] + d[1] * gs[k]! * f] as P));
    if (probe.filter(floor).length < probe.length - 1) continue;
    strips++;
    stripM2 += gap * Math.hypot(s[1]![0] - s[0]![0], s[1]![1] - s[0]![1]);
  }
  if (strips) out.push({ rule: 'ug.wallStrip', detail: `${strips} Stellplatz/-plätze mit Reststreifen zur Außenwand (${stripM2.toFixed(0)} m²)` });
  // leere Flächen: gebraucht sind die Gasse vor jedem Platz, An- und Abfahrt samt Wendefläche vor der Rampenmündung (Fahrfläche) und
  // 1,5 m vor jeder Tür zur Garage (Türvorplatz)
  const a = opts.aisle ?? 6.5;
  const need: Ring[] = [];
  const needSpot: Ring[] = [];
  for (const s of spots) {
    if (s.length !== 4) continue;
    needSpot.push(s);
    const u: P = [s[1]![0] - s[0]![0], s[1]![1] - s[0]![1]];
    const lu = Math.hypot(u[0], u[1]) || 1;
    let n: P = [-u[1] / lu, u[0] / lu];
    if (n[0] * (s[3]![0] - s[0]![0]) + n[1] * (s[3]![1] - s[0]![1]) > 0) n = [-n[0], -n[1]];
    need.push([s[0]!, s[1]!, [s[1]![0] + n[0] * a, s[1]![1] + n[1] * a], [s[0]![0] + n[0] * a, s[0]![1] + n[1] * a]]);
  }
  // die Gasse reicht eine Platzbreite über das Ende ihrer Reihe hinaus (Wenden, Anschluss an die nächste Fahrfläche)
  const nSpotNeed = need.length;
  for (let k = 0; k < nSpotNeed; k++) {
    const [p0, p1, p2, p3] = need[k]! as [P, P, P, P];
    const L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1, t: P = [(p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L];
    need.push([[p0[0] - t[0] * L, p0[1] - t[1] * L], [p1[0] + t[0] * L, p1[1] + t[1] * L], [p2[0] + t[0] * L, p2[1] + t[1] * L], [p3[0] - t[0] * L, p3[1] - t[1] * L]]);
  }
  for (const r of ramps) {
    if (r.length !== 4) continue;
    const m0: P = [(r[2]![0] + r[3]![0]) / 2, (r[2]![1] + r[3]![1]) / 2], p0: P = [(r[0]![0] + r[1]![0]) / 2, (r[0]![1] + r[1]![1]) / 2];
    const L = Math.hypot(m0[0] - p0[0], m0[1] - p0[1]) || 1, u: P = [(m0[0] - p0[0]) / L, (m0[1] - p0[1]) / L];
    need.push([r[3]!, r[2]!, [r[2]![0] + u[0] * a, r[2]![1] + u[1] * a], [r[3]![0] + u[0] * a, r[3]![1] + u[1] * a]]);
    // Wendefläche dahinter (wie die Engine, rampZones: eine weitere Gassenlänge, Rampe plus Gassenbreite breit)
    const w = (Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1]) + a) / 2, n: P = [-u[1] * w, u[0] * w];
    const at = (k: number, sg: number): P => [m0[0] + u[0] * k + n[0] * sg, m0[1] + u[1] * k + n[1] * sg];
    need.push([at(a, -1), at(2 * a, -1), at(2 * a, 1), at(a, 1)]);
    // Abfahrt 6 m in Gassenbreite, mittig oder bündig mit einer Rampenkante (wie ug.rampMouth und die Engine)
    const rw = Math.hypot(r[3]![0] - r[2]![0], r[3]![1] - r[2]![1]), wa = Math.max(rw, a), na: P = [-u[1], u[0]];
    const at2 = (k: number, t: number): P => [m0[0] + u[0] * k + na[0] * t, m0[1] + u[1] * k + na[1] * t];
    for (const sh of [-(wa - rw) / 2, 0, (wa - rw) / 2]) need.push([at2(0, sh - wa / 2), at2(0, sh + wa / 2), at2(6, sh + wa / 2), at2(6, sh - wa / 2)]);
  }
  const nTraffic = need.length;
  for (const r of rooms) for (const d of r.doors ?? []) {
    if (d.to !== 'garage' && d.to !== 'aisle') continue;
    const [p, q] = d.at;
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const t: P = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
    for (const sg of [1, -1]) {
      const n: P = [-t[1] * sg, t[0] * sg];
      need.push([[p[0] - t[0] * 0.3, p[1] - t[1] * 0.3], [q[0] + t[0] * 0.3, q[1] + t[1] * 0.3], [q[0] + t[0] * 0.3 + n[0] * 1.5, q[1] + t[1] * 0.3 + n[1] * 1.5], [p[0] - t[0] * 0.3 + n[0] * 1.5, p[1] - t[1] * 0.3 + n[1] * 1.5]]);
    }
  }

  const needB = need.map(bbOf);
  const G = 0.5;
  const cf = Math.cos(frame), sf = Math.sin(frame);
  const toF = (p: P): P => [p[0] * cf + p[1] * sf, -p[0] * sf + p[1] * cf];
  const toW = (u: number, v: number): P => [u * cf - v * sf, u * sf + v * cf];
  const fs = lv.outline.flat().map(toF);
  const u0 = Math.min(...fs.map((p) => p[0])), v0 = Math.min(...fs.map((p) => p[1]));
  const nu = Math.ceil((Math.max(...fs.map((p) => p[0])) - u0) / G), nv = Math.ceil((Math.max(...fs.map((p) => p[1])) - v0) / G);
  if (nu * nv > 400_000) return out;
  // 0 belegt, 1 gebraucht, 2 frei
  const cls = new Uint8Array(nu * nv);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const p = toW(u0 + (i + 0.5) * G, v0 + (j + 0.5) * G);
    cls[i * nv + j] = !floor(p) ? 0 : needB.some((b) => inBB(p, b) && pointInRing(p, b.r)) ? 1 : 2;
  }
  // Restflächen (Nutzer 08.12.2026: „Restflächen hinter den Treppenkernen“): freier Boden, der weder Fahrfläche noch Türvorplatz noch
  // Weg einer Tür zur Fahrfläche ist (floorLeftovers, wie die Engine) – ab EMPTY_AREA_M2 mit einem Quadrat von EMPTY_WIDTH_M gemeldet
  const doorB = need.slice(nTraffic).map(bbOf), trafficB = need.slice(0, nTraffic).map(bbOf);
  const left = floorLeftovers({
    bbox: lv.outline.flat(),
    frame,
    // Restflächen sind begehbarer Garagenboden (Weg zur Schleusentür), aber keine leere Fläche
    floor: (p) => floor(p) && !restB.some((b) => inBB(p, b) && pointInRing(p, b.r)),
    traffic: (p) => trafficB.some((b) => inBB(p, b) && pointInRing(p, b.r)),
    door: (p) => doorB.some((b) => inBB(p, b) && pointInRing(p, b.r)),
    // eine Durchfahrt (gut 2,5 m breit) zwischen zwei Stellen der Fahrfläche ist Fahrfläche, keine Restfläche
    route: 2
  });
  const empty: number[] = [];
  const w = Math.round(EMPTY_WIDTH_M / G);
  for (const c of left) {
    if (c.area < EMPTY_AREA_M2) continue;
    const inC = new Set(c.ij.map(([i, j]) => i * 100_000 + j));
    const wide = c.ij.some(([i, j]) => {
      for (let x = 0; x < w; x++) for (let y = 0; y < w; y++) if (!inC.has((i + x) * 100_000 + j + y)) return false;
      return true;
    });
    if (!wide) continue;
    empty.push(c.area);
    opts.emptyCells?.push(c.cells);
  }
  if (empty.length) out.push({ rule: 'ug.emptyArea', detail: `${empty.length} leere Fläche(n) ohne Nutzung (${empty.map((x) => x.toFixed(0)).join(', ')} m²)` });
  // von den Gassen vor den Plätzen erreichbarer Boden (Raster wie oben)
  const cellOf = (p: P): number => {
    const f = toF(p);
    const i = Math.floor((f[0] - u0) / G), j = Math.floor((f[1] - v0) / G);
    return i < 0 || j < 0 || i >= nu || j >= nv ? -1 : i * nv + j;
  };
  const reach = new Uint8Array(nu * nv);
  {
    const st: number[] = [];
    for (let k = 0; k < cls.length; k++) {
      if (!cls[k]) continue;
      const p = toW(u0 + (Math.floor(k / nv) + 0.5) * G, v0 + ((k % nv) + 0.5) * G);
      if (lanes.some((l) => p[0] >= l.x0 && p[0] <= l.x1 && p[1] >= l.y0 && p[1] <= l.y1 && pointInRing(p, l.r))) { reach[k] = 1; st.push(k); }
    }
    while (st.length) {
      const k = st.pop()!;
      const i = Math.floor(k / nv), j = k % nv;
      for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
        const kk = x * nv + y;
        if (!reach[kk] && cls[kk]) { reach[kk] = 1; st.push(kk); }
      }
    }
  }
  const reached = (p: P) => { const k = cellOf(p); return k >= 0 && !!reach[k]; };
  // Fahrweg (Nutzer 08.12.2026: „von der Rampe muss ein Auto ungehindert bis zu jedem Stellplatz fahren“): Boden um die halbe
  // Fahrzeugbreite verkleinert (Gassenbreite, an der Rampe vorbei deren Breite), Flutung von der Abfahrt vor der Mündung – die Gasse vor
  // jedem Platz muss erreicht werden; ein Raum, der die Gasse einschnürt, unterbricht den Weg
  if (ramps.length && nSpotNeed) {
    const rampW = Math.min(...ramps.filter((r) => r.length === 4).map((r) => Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1])));
    const R = Math.max(1.25, Math.min(a, Number.isFinite(rampW) ? rampW : a) / 2 - DRIVE_TOL_M);
    const w = Math.max(0, Math.ceil(R / G - 0.5));
    const S = new Int32Array((nu + 1) * (nv + 1));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) S[(i + 1) * (nv + 1) + j + 1] = (cls[i * nv + j] ? 0 : 1) + S[i * (nv + 1) + j + 1]! + S[(i + 1) * (nv + 1) + j]! - S[i * (nv + 1) + j]!;
    const ok = new Uint8Array(nu * nv);
    for (let i = w; i < nu - w; i++)
      for (let j = w; j < nv - w; j++) {
        if (!cls[i * nv + j]) continue;
        const a0 = i - w, a1 = i + w, b0 = j - w, b1 = j + w;
        if (S[(a1 + 1) * (nv + 1) + b1 + 1]! - S[a0 * (nv + 1) + b1 + 1]! - S[(a1 + 1) * (nv + 1) + b0]! + S[a0 * (nv + 1) + b0]! === 0) ok[i * nv + j] = 1;
      }
    const mouths: { r: Ring; x0: number; x1: number; y0: number; y1: number }[] = ramps
      .filter((r) => r.length === 4)
      .map((r) => {
        const e0: P = [(r[0]![0] + r[1]![0]) / 2, (r[0]![1] + r[1]![1]) / 2], e1: P = [(r[2]![0] + r[3]![0]) / 2, (r[2]![1] + r[3]![1]) / 2];
        const L = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) || 1, u: P = [(e1[0] - e0[0]) / L, (e1[1] - e0[1]) / L];
        return bbOf([r[3]!, r[2]!, [r[2]![0] + u[0] * RAMP_MOUTH_M, r[2]![1] + u[1] * RAMP_MOUTH_M], [r[3]![0] + u[0] * RAMP_MOUTH_M, r[3]![1] + u[1] * RAMP_MOUTH_M]]);
      });
    const seen = new Uint8Array(nu * nv);
    const st: number[] = [];
    for (let k = 0; k < cls.length; k++) {
      if (!cls[k]) continue;
      const p = toW(u0 + (Math.floor(k / nv) + 0.5) * G, v0 + ((k % nv) + 0.5) * G);
      if (mouths.some((m) => inBB(p, m) && pointInRing(p, m.r))) { ok[k] = 1; seen[k] = 1; st.push(k); }
    }
    while (st.length) {
      const k = st.pop()!;
      const i = Math.floor(k / nv), j = k % nv;
      for (const [x, y] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]] as const) {
        if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
        const kk = x * nv + y;
        if (!seen[kk] && ok[kk]) { seen[kk] = 1; st.push(kk); }
      }
    }
    opts.driveCells?.push(...[...seen.keys()].filter((k) => seen[k]).map((k) => toW(u0 + (Math.floor(k / nv) + 0.5) * G, v0 + ((k % nv) + 0.5) * G)));
    let miss = 0;
    for (let n = 0; n < nSpotNeed; n++) {
      const b = bbOf(need[n]!);
      let hit = false;
      for (let k = 0; k < cls.length && !hit; k++) {
        if (!seen[k]) continue;
        const p = toW(u0 + (Math.floor(k / nv) + 0.5) * G, v0 + ((k % nv) + 0.5) * G);
        if (inBB(p, b) && pointInRing(p, b.r)) hit = true;
      }
      if (!hit) miss++;
      else reachedSpots.add(needSpot[n]!);
    }
    if (miss) out.push({ rule: 'ug.driveReach', detail: `${miss} Stellplatz/-plätze nicht in Gassenbreite (${(2 * R).toFixed(1)} m) von der Rampe erreichbar` });
  }
  // vereinzelte Plätze am Kern: schlecht anfahrbar, außer das Fahrzeug kommt in Gassenbreite vor sie und sie stehen frei vom Kern (Rest
  // einer Reihe, deren erster Platz einer Schleuse gewichen ist – Nutzer 08.12.2026, Kern 3 in Neustadt)
  const coreGap = (s: Ring) => Math.min(...cores.map((c) => Math.min(...s.map((p) => Math.min(...c.map((q, k) => distSeg(p, q, c[(k + 1) % c.length]!)))), ...c.map((p) => Math.min(...s.map((q, k) => distSeg(p, q, s[(k + 1) % s.length]!)))))));
  const stray = strayCand.filter((s) => !(reachedSpots.has(s) && coreGap(s) >= STRAY_FREE_M));
  if (stray.length) out.push({ rule: 'ug.straySpot', detail: `${stray.length} vereinzelte(r) Stellplatz/-plätze neben einem Kern (schlecht anfahrbar)` });
  // Rampe (Nutzer 07.12.2026 (3): „die Rampe muss von der Straße hinab in eine Fahrgasse führen“): vor der Mündung (ramp[2]–ramp[3])
  // Gassenbreite × RAMP_MOUTH_M frei von Räumen, Kernen und Plätzen und mit den Gassen verbunden; vor dem Portal (ramp[0]–ramp[1]) die
  // Zufahrt von der Straße – nicht im Haus über dem UG
  const houses = opts.block?.length ? opts.block : lv.above;
  // Querschnitt nach der Garagenverordnung (Land, Klasse nach der Nutzfläche dieser Ebene): Fahrbahnen, Gehweg, Borde
  const section = rampSectionOf(opts.land, areaOf(op('union', lv.outline, [])));
  for (const r of ramps) {
    if (r.length !== 4) continue;
    const rw0 = Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1]);
    if (rw0 < section.width - 0.02)
      out.push({ rule: 'ug.rampSection', detail: `Rampe ${rw0.toFixed(2)} m breit, nach ${section.rule.refs} mindestens ${section.width.toFixed(2)} m (Fahrbahn ${section.lane.toFixed(2)} m${section.walkway ? `, Gehweg ${section.walkway.toFixed(2)} m` : ''}${section.curb ? `, Borde je ${section.curb.toFixed(2)} m` : ''})` });
    const e0: P = [(r[0]![0] + r[1]![0]) / 2, (r[0]![1] + r[1]![1]) / 2], e1: P = [(r[2]![0] + r[3]![0]) / 2, (r[2]![1] + r[3]![1]) / 2];
    const L = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) || 1, u: P = [(e1[0] - e0[0]) / L, (e1[1] - e0[1]) / L];
    const rw = Math.hypot(r[3]![0] - r[2]![0], r[3]![1] - r[2]![1]), n: P = [-u[1], u[0]];
    const at = (k: number, t: number): P => [e1[0] + u[0] * k + n[0] * t, e1[1] + u[1] * k + n[1] * t];
    // Gassenbreite über der Mündung: mittig oder bündig mit einer Rampenkante (an der Wand) – die Lage mit der kleinsten Fläche
    // außerhalb der Garage
    const w = Math.max(rw, aw);
    const solid = [...rooms.map((x) => x.ring), ...cores, ...spots];
    const zones = [-(w - rw) / 2, 0, (w - rw) / 2].map((sh): Ring => [at(0.1, sh - w / 2), at(0.1, sh + w / 2), at(RAMP_MOUTH_M, sh + w / 2), at(RAMP_MOUTH_M, sh - w / 2)]);
    const fit = zones.map((z) => ({ z, outside: areaOf(opR('difference', [z], lv.outline)) })).sort((x, y) => x.outside - y.outside)[0]!;
    const zone = fit.z, outside = fit.outside;
    const hit = areaOf(opR('intersection', [zone], solid));
    if (hit > DRIVE_NOISE_M2 || outside > DRIVE_NOISE_M2) out.push({ rule: 'ug.rampMouth', detail: `vor der Mündung ${hit.toFixed(1)} m² belegt, ${outside.toFixed(1)} m² außerhalb der Garage` });
    else if (![0.5, 3, RAMP_MOUTH_M - 0.5].some((k) => reached(at(k, 0)))) out.push({ rule: 'ug.rampMouth', detail: 'die Mündung führt in keine Fahrgasse' });
    const before = [-1, 0, 1].map((t) => [e0[0] - u[0] * 2 + n[0] * t, e0[1] - u[1] * 2 + n[1] * t] as P);
    if (before.some((p) => lv.outline.filter((x) => pointInRing(p, x)).length % 2 === 1 && houses.some((x) => pointInRing(p, x)))) out.push({ rule: 'ug.rampMouth', detail: 'das Portal liegt im Garageninneren unter dem Haus – keine Zufahrt von der Straße' });
  }
  // Kerne als ein Rechteck (Nutzer 07.12.2026 (3): „einfaches Rechteck statt merkwürdiger Geometrie“): vier Ecken, rechte Winkel
  const odd = cores.filter((c) => {
    const q = c.filter((p, i) => Math.hypot(p[0] - c[(i + c.length - 1) % c.length]![0], p[1] - c[(i + c.length - 1) % c.length]![1]) > 0.02);
    const corners = q.filter((v, i) => {
      const a = q[(i + q.length - 1) % q.length]!, b = q[(i + 1) % q.length]!;
      const la = Math.hypot(v[0] - a[0], v[1] - a[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
      return Math.abs((v[0] - a[0]) * (b[1] - v[1]) - (v[1] - a[1]) * (b[0] - v[0])) > 0.02 * la * lb;
    });
    if (corners.length !== 4) return true;
    return corners.some((v, i) => {
      const a = corners[(i + 3) % 4]!, b = corners[(i + 1) % 4]!;
      const la = Math.hypot(v[0] - a[0], v[1] - a[1]), lb = Math.hypot(b[0] - v[0], b[1] - v[1]);
      return Math.abs((v[0] - a[0]) * (b[0] - v[0]) + (v[1] - a[1]) * (b[1] - v[1])) > 0.02 * la * lb;
    });
  });
  if (odd.length) out.push({ rule: 'ug.coreShape', detail: `${odd.length} Kern(e) nicht als Rechteck` });
  // Schleusen (Nutzer 07.12.2026 (3): „die Schleuse soll immer vom Treppenraum in die Garage führen“): eine Tür am Kern (bis 0,3 m
  // Fuge zur Kernwand), eine Tür auf Garagenboden, der von den Gassen erreichbar ist
  const onCore = (a: P, b: P) => cores.some((c) => [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as P].every((p) => c.some((q, k) => distSeg(p, q, c[(k + 1) % c.length]!) < 0.3)));
  for (const r of rooms.filter((x) => x.kind === 'airlock')) {
    const ds = r.doors ?? [];
    const core = ds.some((d) => d.to === 'core' && onCore(d.at[0], d.at[1]));
    const garage = ds.some((d) => {
      if (d.to !== 'garage') return false;
      const [a, b] = d.at;
      const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nn: P = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
      // die Seite der Tür außerhalb der Schleuse
      const sg = pointInRing([m[0] + nn[0] * 0.3, m[1] + nn[1] * 0.3], r.ring) ? -1 : 1;
      const p: P = [m[0] + nn[0] * 0.6 * sg, m[1] + nn[1] * 0.6 * sg];
      return floor(p) && reached(p);
    });
    if (!core || !garage) out.push({ rule: 'ug.airlockPath', detail: `${r.label} (${r.area.toFixed(0)} m²): ${!core ? 'keine Tür zum Treppenraum' : ''}${!core && !garage ? ', ' : ''}${!garage ? 'keine Tür auf erreichbaren Garagenboden' : ''}` });
  }
  out.push(...auditRoomAccess(rooms, cores, floor));
  return out;
}

/** kleinste Breite eines Rings: über alle Kanten der größte Abstand der Ecken zur Geraden der Kante, davon das Minimum */
function ringWidth(r: Ring): number {
  return Math.min(...r.map((a, i) => {
    const b = r[(i + 1) % r.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.15) return Infinity;
    return Math.max(...r.map((q) => Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) / L));
  }));
}

/**
 * Erschließung der Nebenräume (Nutzer 08.12.2026: „alle Nebenräume über Treppenraum bzw. Schleuse erschlossen, nicht von der
 * Garage“): jede Tür eines Raums führt in eine Schleuse, einen Kellergang, auf das Podest (Kern) oder – bei Abteilen – in den
 * Kellerraum; nur die Schleuse hat eine Tür auf den Garagenboden. Räume ohne Tür, Gänge unter 1,2 m und Zoneninseln ohne Weg zu einer
 * Schleuse oder einem Treppenraum werden gemeldet.
 */
function auditRoomAccess(rooms: BasementLevel['rooms'], cores: Ring[], floor: (p: P) => boolean): AuditIssue[] {
  const out: AuditIssue[] = [];
  const inR = (p: P, r: Ring) => pointInRing(p, r);
  // Punkt 0,4 m vor der Tür auf der Seite außerhalb des Raums
  const beyond = (d: { at: [P, P] }, ring: Ring): P => {
    const [a, b] = d.at;
    const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nn: P = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const sg = inR([m[0] + nn[0] * 0.2, m[1] + nn[1] * 0.2], ring) ? -1 : 1;
    return [m[0] + nn[0] * 0.4 * sg, m[1] + nn[1] * 0.4 * sg];
  };
  const access = (k: string) => k === 'airlock' || k === 'corridor';
  for (const r of rooms) {
    if (r.kind === 'airlock') continue;
    const ds = r.doors ?? [];
    if (!ds.length && r.kind !== 'cellar') { out.push({ rule: 'ug.roomAccess', detail: `${r.label} (${r.area.toFixed(1)} m²) ohne Tür` }); continue; }
    for (const d of ds) {
      const p = beyond(d, r.ring);
      const into = rooms.find((x) => x !== r && inR(p, x.ring));
      const ok = into ? access(into.kind) || (r.kind === 'cellar' && into.kind === 'cellarRoom') : cores.some((c) => inR(p, c));
      if (d.to === 'garage' || !ok) out.push({ rule: 'ug.roomAccess', detail: `${r.label} (${r.area.toFixed(1)} m²): Tür ${floor(p) || d.to === 'garage' ? 'zur Garage' : into ? `in ${into.label}` : 'ins Leere'} statt zu Schleuse, Kellergang oder Podest` });
    }
    if (r.kind === 'corridor' && ringWidth(r.ring) < 1.2 - 1e-3) out.push({ rule: 'ug.roomAccess', detail: `${r.label} (${r.area.toFixed(1)} m²) nur ${ringWidth(r.ring).toFixed(2)} m breit (mindestens 1,20 m)` });
  }
  // Zoneninseln: aneinandergrenzende Räume ohne Schleuse und ohne Tür zum Treppenraum
  const touch = (a: Ring, b: Ring) => a.some((p) => b.some((q, i) => distSeg(p, q, b[(i + 1) % b.length]!) < 0.05)) || b.some((p) => a.some((q, i) => distSeg(p, q, a[(i + 1) % a.length]!) < 0.05));
  const par = rooms.map((_, i) => i);
  const find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i]!)));
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) if (find(i) !== find(j) && touch(rooms[i]!.ring, rooms[j]!.ring)) par[find(i)] = find(j);
  // Abteile liegen im Kellerraum
  rooms.forEach((r, i) => {
    if (r.kind !== 'cellar') return;
    const c: P = [r.ring.reduce((a, p) => a + p[0], 0) / r.ring.length, r.ring.reduce((a, p) => a + p[1], 0) / r.ring.length];
    const j = rooms.findIndex((x) => x.kind === 'cellarRoom' && inR(c, x.ring));
    if (j >= 0) par[find(i)] = find(j);
  });
  const linked = new Set<number>();
  rooms.forEach((r, i) => { if (r.kind === 'airlock' || (r.doors ?? []).some((d) => cores.some((c) => inR(beyond(d, r.ring), c)))) linked.add(find(i)); });
  const islands = new Map<number, BasementLevel['rooms']>();
  rooms.forEach((r, i) => { if (!linked.has(find(i))) islands.set(find(i), [...(islands.get(find(i)) ?? []), r]); });
  for (const rs of islands.values()) out.push({ rule: 'ug.zoneIsland', detail: `Nebenraumzone (${rs.map((r) => `${r.label} ${r.area.toFixed(0)} m²`).join(', ')}) ohne Schleuse und ohne Tür zum Treppenraum` });
  return out;
}

/**
 * Block der Baukörper (Nutzer 07.12.2026): die Gebäude und der Hof zwischen ihnen – Vereinigung der Grundrisse mit ihrer konvexen Hülle
 * (wie die Engine den Garagenumriss bildet, garage.ts planGarageSized)
 */
export function blockOf(buildings: Ring[]): Ring[] {
  const pts = buildings.flat().map((p) => [p[0], p[1]] as P).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return buildings;
  const cr = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (src: P[]) => {
    const h: P[] = [];
    for (const p of src) {
      while (h.length >= 2 && cr(h[h.length - 2]!, h[h.length - 1]!, p) <= 0) h.pop();
      h.push(p);
    }
    h.pop();
    return h;
  };
  const hull = [...half(pts), ...half([...pts].reverse())];
  return op('union', [...buildings, hull], []).map((pg) => pg[0]!.slice(0, -1) as P[]);
}

/** Lager und Installationsflächen höchstens so groß (m²) – größere Restflächen gehören in Stellplätze, Gassen oder passende Räume */
export const FILL_ROOM_MAX_M2 = 60;
/** Fahrradstellplatz: Fläche je Rad (m², wie die Engine BIKE_M2) */
const BIKE_M2 = 2;

/**
 * UG (1. Ebene): Umriss rechtwinklig im Rahmen der Gebäude, im Grundstück und im Block der Gebäude (mit `plot`/`block`), Räume
 * innerhalb, Schleusen mit zwei Türen je Treppenraum, Rampe nicht halb unter der Außenwand, Stellplätze nach Bedarf, Stützen nicht auf
 * Plätzen, keine Kleinstflächen und übergroßen Resträume, jeder Raum mit Tür.
 */
export function auditBasement(bp: BasementPlan, opts: BasementAuditOpts = {}): AuditIssue[] {
  const out: AuditIssue[] = [];
  const lv: BasementLevel | undefined = bp.levels[0];
  if (!lv) return [{ rule: 'ug.missing', detail: 'kein Untergeschoss' }];
  const frame = frameOf(lv.above.length ? lv.above : lv.outline);
  // Umriss folgt den Außenwänden (Nutzer 07.12.2026 (2): genau den Außenwänden der Obergeschosse, auch schrägen – nicht rechtwinklig
  // abgetreppt): eine schräge Kante ist richtig, wenn sie auf einer Gebäudekante oder einer Hüllkante des Blocks liegt (gerade Wand
  // zwischen Gebäudeecken); falsch sind schräge Kanten, die keiner folgen (bis 1,5° Toleranz, außer kurzen an der Zufahrt)
  const walls = [...lv.above, ...(opts.block ?? [])].flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as [P, P]));
  const slanted = lv.outline.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as [P, P])).filter(([a, b]) => skew(a, b, frame) > 1.5 && Math.hypot(b[0] - a[0], b[1] - a[1]) > 1 && !onWall(a, b, walls));
  const slantLen = slanted.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  if (slantLen > 12) out.push({ rule: 'ug.slanted', detail: `${slanted.length} schräge Außenwand(e), ${slantLen.toFixed(1)} m` });
  // Räume innerhalb des Umrisses
  for (const r of lv.rooms) {
    const o = areaOf(op('difference', [r.ring], lv.outline));
    if (o > 0.3) out.push({ rule: 'ug.roomOutside', detail: `${r.label} (${r.area.toFixed(0)} m²) ragt ${o.toFixed(1)} m² über den Umriss` });
  }
  // Kleinstflächen (keine Abteile/Gänge)
  for (const r of lv.rooms) if (r.kind !== 'cellar' && r.kind !== 'corridor' && r.kind !== 'airlock' && r.area < 4) out.push({ rule: 'ug.tiny', detail: `${r.label} nur ${r.area.toFixed(1)} m²` });
  // Restflächen ohne Nutzung, die als Raum gelten (Nutzer 03.12.2026: keine großen weißen/fremden Flächen)
  for (const r of lv.rooms) if (r.kind === 'installation' && r.area > FILL_ROOM_MAX_M2) out.push({ rule: 'ug.bigRest', detail: `Restfläche ${r.area.toFixed(0)} m² als Installationsfläche` });
  // Nutzer 07.12.2026: keine übergroßen Resträume – Lager höchstens 60 m²; ein größerer Fahrradraum nur, soweit der Bedarf ihn braucht
  for (const r of lv.rooms) if (r.kind === 'storage' && r.area > FILL_ROOM_MAX_M2) out.push({ rule: 'ug.bigRoom', detail: `${r.label} ${r.area.toFixed(0)} m²` });
  const bikeM2 = lv.rooms.filter((r) => r.kind === 'bike').reduce((s0, r) => s0 + r.area, 0);
  const bikeNeed = bp.bikes.spaces * BIKE_M2;
  for (const r of lv.rooms) if (r.kind === 'bike' && r.area > FILL_ROOM_MAX_M2 && bikeM2 > bikeNeed * 1.1 + 5) out.push({ rule: 'ug.bigRoom', detail: `${r.label} ${r.area.toFixed(0)} m² bei ${bikeNeed.toFixed(0)} m² Fahrradbedarf (zusammen ${bikeM2.toFixed(0)} m²)` });
  // Schleusen: je Treppenraum eine, mit zwei Türen, 5–8 m²
  if (bp.airlocks.placed < bp.airlocks.needed) out.push({ rule: 'ug.airlockMissing', detail: `${bp.airlocks.needed - bp.airlocks.placed} Treppenraum/-räume ohne Schleuse` });
  for (const r of lv.rooms.filter((x) => x.kind === 'airlock')) {
    if ((r.doors?.length ?? 0) < 2) out.push({ rule: 'ug.airlockDoors', detail: `Schleuse mit ${r.doors?.length ?? 0} Tür(en)` });
    if (r.area < 4.5 || r.area > 14) out.push({ rule: 'ug.airlockSize', detail: `Schleuse ${r.area.toFixed(1)} m²` });
    // Garagenverordnung (nach M-GarVO, z. B. § 13 BbgGStV): Tür zur Garage mindestens 3 m von der Tür zum Treppenraum (Türmitten)
    const cd = r.doors?.find((x) => x.to === 'core'), gd = r.doors?.find((x) => x.to === 'garage');
    if (cd && gd) {
      const m = (x: typeof cd) => [(x.at[0][0] + x.at[1][0]) / 2, (x.at[0][1] + x.at[1][1]) / 2];
      const dd = Math.hypot(m(cd)[0]! - m(gd)[0]!, m(cd)[1]! - m(gd)[1]!);
      if (dd < 2.98) out.push({ rule: 'ug.airlockDoorDist', detail: `Schleuse: Türen nur ${dd.toFixed(1)} m auseinander (mindestens 3 m)` });
    }
  }
  // Nebenräume (außer Abteilen und Gängen) mit Tür – auch Installationsflächen (Nutzer 07.12.2026: jeder Raum hat eine Tür)
  for (const r of lv.rooms) if (!['cellar', 'corridor'].includes(r.kind) && !(r.doors?.length)) out.push({ rule: 'ug.roomDoor', detail: `${r.label} (${r.area.toFixed(1)} m²) ohne Tür` });
  // Stellplätze
  const perLevel = lv.garages.reduce((s, g) => s + g.spots.length, 0);
  const total = lv.garages.reduce((s, g) => s + g.spots.length + Math.max(0, g.levels - 1) * g.spotsPerLevel, 0);
  if (opts.required !== undefined && total < opts.required) out.push({ rule: 'ug.spots', detail: `${total} von ${opts.required} Stellplätzen` });
  if (lv.garages.length && perLevel === 0) out.push({ rule: 'ug.noSpots', detail: 'keine Stellplätze im 1. UG' });
  // Stellplätze im Umriss, nicht auf Kernen und Räumen
  const spots = lv.garages.flatMap((g) => g.spots);
  const solid = [...lv.cores, ...lv.otherCores, ...lv.rooms.map((r) => r.ring)];
  const onSolid = spots.filter((s) => areaOf(op('intersection', [s], solid)) > 0.3).length;
  if (onSolid) out.push({ rule: 'ug.spotOnSolid', detail: `${onSolid} Stellplatz/-plätze auf Kern oder Raum` });
  const outSpots = spots.filter((s) => areaOf(op('difference', [s], lv.outline)) > 0.3).length;
  if (outSpots) out.push({ rule: 'ug.spotOutside', detail: `${outSpots} Stellplatz/-plätze außerhalb des Umrisses` });
  out.push(...auditGarageFloor(lv, frame, opts));
  // Grundstück: die Garage liegt ganz darin (Nutzer 07.12.2026)
  if (opts.plot) {
    const o = areaOf(op('difference', lv.outline, [opts.plot]));
    if (o > 0.5) out.push({ rule: 'ug.outsidePlot', detail: `${o.toFixed(1)} m² Garage außerhalb des Grundstücks` });
  }
  // Block: Außenwände der Baukörper und der Hof zwischen ihnen; darüber hinaus nur die Rampe und eine kleine Zugabe
  if (opts.block?.length) {
    const beyond = areaOf(op('difference', lv.outline, opts.block));
    const ramps = lv.garages.reduce((s0, g) => s0 + (g.ramp ? areaOf(op('difference', [g.ramp], opts.block!)) : 0), 0);
    const allow = ramps + (opts.beyondM2 ?? 40);
    if (beyond > allow) out.push({ rule: 'ug.beyondBlock', detail: `${beyond.toFixed(0)} m² über den Block der Gebäude hinaus (zulässig ${allow.toFixed(0)} m²: Rampe und Zugabe)` });
    if (opts.matchM2 !== undefined) {
      const missing = areaOf(op('difference', opts.block, lv.outline));
      if (missing > opts.matchM2) out.push({ rule: 'ug.blockMismatch', detail: `${missing.toFixed(1)} m² des Blocks ohne Garage – die Außenwände der Garage folgen nicht genau denen der Obergeschosse` });
    }
  }
  // Rampe: ganz unter einem Gebäude (mit Tor) oder ganz daneben – nie halb unter der Außenwand
  for (const g of lv.garages) {
    if (!g.ramp) {
      if (g.levels > 0 && !g.areaOnly) out.push({ rule: 'ug.noRamp', detail: `${g.name}: keine Rampe` });
      continue;
    }
    const a = Math.abs(ringArea(g.ramp)) || 1;
    const under = areaOf(op('intersection', [g.ramp], lv.above)) / a;
    if (under > 0.1 && under < 0.9) out.push({ rule: 'ug.rampHalf', detail: `${g.name}: Rampe zu ${Math.round(under * 100)} % unter dem Gebäude` });
    const [r0, r1, r2] = g.ramp as [P, P, P, P];
    // im Raster des Gebäudes oder parallel zur nächsten Außenwand der Garage (Längsrampe unter dem Nachbarhaus folgt dessen Wand)
    const walls = lv.outline.flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]!] as [P, P])).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > 2 && [r0, r1, r2].some((q) => distSeg(q, a, b) < 3));
    const skOf = (f: number) => Math.max(skew(r0, r1, f), skew(r1, r2, f));
    const sk = Math.min(skOf(frame), ...walls.map(([a, b]) => skOf(Math.atan2(b[1] - a[1], b[0] - a[0]))));
    if (sk > 1.5) out.push({ rule: 'ug.rampSkew', detail: `${g.name}: Rampe ${sk.toFixed(0)}° schräg zum Gebäuderaster` });
  }
  return out;
}
