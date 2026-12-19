/**
 * Verankerte Teilung (Konzept Schritt 2a) → Generator-Eingabe.
 *
 * Die Engine schreibt je Block eine {@link Teilung} (Treppenkerne + Felder + Typ je Feld) in gebäude-lokalen Metern.
 * Hier wird sie über den {@link BlockFrame} des Adapters in das Plan-mm-System des Generators zurückgerechnet und in
 * den bereits committeten Vertrag {@link GenInput.fixedCores} + {@link GenInput.anchoredDivision} überführt.
 *
 * Dieses Modul importiert bewusst NICHT @plotra/engine – die {@link Teilung} ist strukturell typisiert (dieselbe Form,
 * die der Engine-Writer emittiert), damit die Host-Schicht paketfrei bleibt (wie der übrige Adapter).
 */
import type { AnchoredDivision, AnchoredField, FixedCore, Polygon, Vec2 } from '@/model';
import { AXIS_GRID_MM, GRID_MM } from '@/model';
import { ENGINE_UNIT_TO_ZI, type BlockFrame, type PtM } from './adapter';

/** Kern der Teilung, gebäude-lokale Meter (strukturell, deckt die Engine-Form). */
export interface TeilungCore {
  id: string;
  /** Kern-Rechteck als Polygon (Punkte gegen den Uhrzeigersinn) */
  rect: PtM[];
  kind: FixedCore['kind'];
  /**
   * Externer Kern (Dok. 70, Knotenmodul „Kern im Keil“): der Kern steht im Nachbarstück (Keil) jenseits einer Haustrennwand dieses
   * Blocks; `a`/`b` = Stück der Trennwand (gebäude-lokale m), an dem Podest bzw. Flur des Kerns anliegen. Die Wohnung an der Fuge hat
   * dort ihre Tür. `rect` ist der Kern selbst (im Keil, nur Darstellung).
   */
  external?: { a: PtM; b: PtM };
}
/** Feld der Teilung (eine Einheit): eine oder mehrere Kacheln, fixer Engine-Wohnungstyp. */
export interface TeilungField {
  id: string;
  coreId: string;
  /** Engine-Wohnungstyp (Studio | 1-bed | 2-bed | 3-bed | 4-bed) */
  unitType: string;
  rects: PtM[][];
  nominalAreaM2: number;
  /** größerer Engine-Typ, den ein eigenes Wohnungsmuster des Büros hier tragen darf (Engine TeilungField.upType; flache Endfelder am Flurring) */
  upType?: string;
  /** Staffelgeschoss (Nutzer 17.12.2026: „Also der unten“): Muster der Wohnung darunter, die dieses Feld zuerst trägt (API) */
  patternIds?: string[];
  /** Staffelgeschoss an der schiefen Ecke: Feld aus der Teilung darunter (API withBelowFieldsSkew) – ohne Grundriss ein Typ kleiner */
  below?: boolean;
}
/** Laubengang (Galerie) der Teilung, gebäude-lokale Meter (Engine ab Revision 3). */
export interface TeilungGallery {
  id: string;
  rect: PtM[];
}
/** Vom Baukörper geschriebene Teilung (gebäude-lokale Meter). */
export interface Teilung {
  schema: 'plotra-teilung/1';
  revision: number;
  cores: TeilungCore[];
  fields: TeilungField[];
  typologyId: string;
  variantId: string;
  /** Erschließungsform; fehlt = Spänner; 'mittelgang' (Dok. 63): Giebelspänner mit Flur in der Tiefenmitte */
  access?: 'laubengang' | 'mittelgang' | 'flur';
  /** Dok. 81 §11: Hochhaus-Mittelgang – Brandschutzweg, für den die Engine den Kern reserviert hat (A = K1-M, B = K2-F2,
   *  C = zwei Treppenräume K3-F und K3-T) */
  hochhausRoute?: 'A' | 'B' | 'C';
  /** Mittelgang: Flur(e) der Teilung (nur Darstellung; den Flur legt das Giebelspänner-Gerüst des Generators selbst an) */
  corridors?: TeilungGallery[];
  /** Laubengang: Galerie(n) an der Kernfassade – der Adapter markiert diese Längsseite als Galerie (Fassaden-Tag 'gallery') */
  galleries?: TeilungGallery[];
  /** Eckkern mit Laubengängen (Engine LGE*_corner): Vorschau – der Generator plant den Winkel mit seinen Eckkern-Skeletten (GenInput.accessPreference) */
  eckkern?: boolean;
  /** Ersatzteilung der Engine (schiefe Ecke mit 4-Zi-Eckmuster), wenn diese Teilung keinen Grundriss bekommt */
  alt?: Teilung;
  /** Vorgabe des Nutzers (Engine userTeilung.ts, Dok. 52 E5): Felder mit vom Nutzer gesetzten Grenzen */
  user?: { source: string; fields: string[] };
  /**
   * Knotenmodul (Dok. 70, Engine knot.ts): Kerne im Nachbarstück (Keil), die Felder dieses Fugenabschnitts erschließen – Tür in der
   * Trennwand am Stück `external` (nicht in `cores`, damit Kennzahlen und Tiefgarage den Kern nur einmal zählen)
   */
  externalCores?: TeilungCore[];
  /** Knotenmodul: Geometrie des Keils (Rahmen A, host/keil.ts KeilSpec) */
  knot?: { kind: 'keil' | 'fuge' } & Record<string, unknown>;
}

const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

// ── Teilung an schiefen Ecken aufteilen ─────────────────────────────────────────────────────────────────────────────
const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;

/** Schwerpunkt eines Polygon-Rings (einfacher Punktmittelwert; die Ringe sind Rechtecke bzw. kachelweise gleich groß). */
function centroidOf(pts: PtM[]): PtM {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  const n = Math.max(1, pts.length);
  return { x: x / n, y: y / n };
}

/** Schwerpunkt eines Feldes: Mittel der Kachel-Schwerpunkte (jede Kachel zählt gleich, deckt L-förmige Felder). */
function fieldCentroid(rects: PtM[][]): PtM {
  const cs = rects.filter((r) => r.length).map(centroidOf);
  return cs.length ? centroidOf(cs) : { x: 0, y: 0 };
}

/** Kleinster quadrierter Abstand eines Punktes zu einer Mittellinie (Polylinie). */
function distSqToPolyline(pt: PtM, line: PtM[]): number {
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const ab = sub(b, a);
    const l2 = dot(ab, ab);
    const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(pt, a), ab) / l2)) : 0;
    const proj = { x: a.x + ab.x * t, y: a.y + ab.y * t };
    const d = sub(pt, proj);
    best = Math.min(best, dot(d, d));
  }
  return best;
}

/** Index des Teilstücks, dessen Mittellinie dem Punkt am nächsten liegt (Schwerpunkt-Projektion auf die Arme). */
function nearestPart(pt: PtM, partCenterlines: PtM[][]): number {
  let bi = 0;
  let bd = Infinity;
  for (let i = 0; i < partCenterlines.length; i++) {
    const d = distSqToPolyline(pt, partCenterlines[i]!);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  return bi;
}

/**
 * Verteilt eine block-weite {@link Teilung} (gebäude-lokale Meter) auf die an schiefen Ecken geteilten Teilstücke:
 * jeder Kern und jedes Feld geht an das Teilstück, dessen Mittellinie seinem Schwerpunkt am nächsten liegt (Projektion
 * auf die Arme). Ein die Ecke überspannendes Feld (L-Einheit) landet beim Teilstück, das seinen Schwerpunkt enthält
 * (kleine Ungenauigkeit in Kauf genommen). Die Koordinaten bleiben gebäude-lokal – jeder Rahmen des Teilstücks bildet
 * sie später über {@link teilungToAnchored} ab. Teilstücke ohne Kern und ohne Feld erhalten `undefined` (freie Suche).
 */
export function splitTeilung(teilung: Teilung, partCenterlines: PtM[][]): (Teilung | undefined)[] {
  const cores: TeilungCore[][] = partCenterlines.map(() => []);
  const fields: TeilungField[][] = partCenterlines.map(() => []);
  // Kerne nach Schwerpunkt dem Arm zuordnen (klein und fassadennah → zuverlässig; der sichere Gewinn, fixedCores).
  for (const c of teilung.cores) cores[nearestPart(centroidOf(c.rect), partCenterlines)]!.push(c);
  // Felder ebenfalls nach Schwerpunkt. Ein die schiefe Ecke überspannendes Feld (L-Einheit) geht an das Teilstück, das
  // seinen Schwerpunkt enthält (kleine Ungenauigkeit in Kauf genommen) – NICHT verworfen: die anchoredDivision des
  // Abschnitts bleibt so ein lückenloses Pflaster (die Segment-DP braucht zusammenhängende Felder). Macht die
  // Ungenauigkeit einen Abschnitt im Einzelfall unausplanbar, trägt ihn der bestehende Nie-0-Rückfall (freie Suche).
  for (const f of teilung.fields) fields[nearestPart(fieldCentroid(f.rects), partCenterlines)]!.push(f);
  // Laubengang: jede Galerie an das Teilstück ihres Arms (Seite des Fassaden-Tags je Teilstück). Eine Teilung nur aus Galerien
  // (Rückfallebene „freie Suche an der Galerie“, Regel LG-6) bleibt je Teilstück eine solche – sonst plante das Teilstück gar nicht
  const galleries: NonNullable<Teilung['galleries']>[] = partCenterlines.map(() => []);
  for (const g of teilung.galleries ?? []) galleries[nearestPart(centroidOf(g.rect), partCenterlines)]!.push(g);
  const galleryOnly = !teilung.cores.length && !teilung.fields.length;
  return partCenterlines.map((_, i) => {
    const gs = teilung.galleries ? { galleries: galleries[i]! } : {};
    if (cores[i]!.length || fields[i]!.length) return { ...teilung, cores: cores[i]!, fields: fields[i]!, ...gs };
    return galleryOnly && galleries[i]!.length ? { ...teilung, cores: [], fields: [], galleries: galleries[i]! } : undefined;
  });
}

/**
 * Rückabbildung gebäude-lokale Meter → Plan-mm (Umkehrung von {@link planToBuilding}). `ex`/`ey` sind orthonormal,
 * also ist die Basis durch Skalarprodukt invertierbar.
 */
export function buildingToPlan(p: PtM, f: BlockFrame): Vec2 {
  const dx = p.x - f.origin.x;
  const dy = p.y - f.origin.y;
  const u = dx * f.ex.x + dy * f.ex.y; // Projektion auf +x
  const v = dx * f.ey.x + dy * f.ey.y; // Projektion auf +y
  return { x: snap((u - f.shift.x) * 1000), y: snap((v - f.shift.y) * 1000) };
}

/** Achsparalleles Hüllrechteck (Plan-mm, gegen den Uhrzeigersinn) über alle Punkte der Feld-Kacheln. */
function boundingPolygon(rectsPlan: Vec2[][]): Polygon {
  const pts = rectsPlan.flat();
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  return { outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] };
}

/**
 * Teilung → verankerte Generator-Eingabe. Die Kern-Rechtecke werden als {@link FixedCore}-Polygone (Plan-mm)
 * übergeben; jedes Feld wird zu einem {@link AnchoredField} mit achsparallelem Feld-Rechteck (Plan-mm) und fixem
 * Zimmertyp ({@link ENGINE_UNIT_TO_ZI}). `tolMm` ist {@link AXIS_GRID_MM} (±1 Achsraster, 625 mm).
 * Felder mit unbekanntem Engine-Typ werden übersprungen.
 */
export function teilungToAnchored(teilung: Teilung, frame: BlockFrame): { fixedCores: FixedCore[]; anchoredDivision: AnchoredDivision } {
  const toPlanPoly = (rect: PtM[]): Polygon => ({ outer: rect.map((p) => buildingToPlan(p, frame)) });
  const fixedCores: FixedCore[] = [...teilung.cores, ...(teilung.externalCores ?? [])].map((c) => (c.external ? externalCoreOf(c, c.external, frame) : { id: c.id, polygon: toPlanPoly(c.rect), kind: c.kind }));
  const fields: AnchoredField[] = [];
  for (const f of teilung.fields) {
    const unitType = ENGINE_UNIT_TO_ZI[f.unitType];
    if (!unitType) continue; // unbekannter Typ (dürfte nicht vorkommen) – Feld wird nicht verankert
    const rectsPlan = f.rects.map((r) => r.map((p) => buildingToPlan(p, frame)));
    if (!rectsPlan.some((r) => r.length)) continue;
    const user = teilung.user?.fields.includes(f.id) ? { user: true as const } : {};
    const upType = f.upType ? ENGINE_UNIT_TO_ZI[f.upType] : undefined;
    fields.push({ rect: boundingPolygon(rectsPlan), rects: rectsPlan.filter((r) => r.length >= 3).map((r) => ({ outer: r })), unitType, ...user, ...(upType ? { upType } : {}), ...(f.patternIds?.length ? { patternIds: [...f.patternIds] } : {}), ...(f.below ? { below: true as const } : {}) });
  }
  // Dok. 78 G3: Punkthaus-Hochhaus – Flurstreifen neben dem Hochhauskern
  const flur = teilung.access === 'flur' && teilung.corridors?.length
    ? { access: 'Flur' as const, corridors: teilung.corridors.map((c) => toPlanPoly(c.rect)) } : {};
  return { fixedCores, anchoredDivision: { fields, tolMm: AXIS_GRID_MM, ...flur } };
}

/**
 * Externer Kern (Dok. 70) → Ersatzrechteck in Plan-mm jenseits der Trennwand: der echte Kern im Keil steht schräg zu diesem Block
 * (Flügel B) oder parallel (Flügel A); der Generator braucht nur die Lage der Anlage an der Trennwand. Das Rechteck reicht von der
 * Anlage 1 m nach außen (Seite: weg vom Block-Inneren, d. h. in Richtung des echten Kerns); der Generator legt dort einen Ersatz-Querkern an.
 */
function externalCoreOf(c: TeilungCore, ext: { a: PtM; b: PtM }, frame: BlockFrame): FixedCore {
  const a = buildingToPlan(ext.a, frame);
  const b = buildingToPlan(ext.b, frame);
  // Richtung nach außen: vom Mittelpunkt der Anlage zum Schwerpunkt des echten Kerns, auf die Normale der Anlage projiziert
  const k = centroidOf(c.rect.map((p) => buildingToPlan(p, frame)));
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const s = horizontal ? Math.sign(k.y - m.y) || 1 : Math.sign(k.x - m.x) || 1;
  const D = 1000;
  const outer = horizontal
    ? [{ x: Math.min(a.x, b.x), y: m.y }, { x: Math.max(a.x, b.x), y: m.y }, { x: Math.max(a.x, b.x), y: m.y + s * D }, { x: Math.min(a.x, b.x), y: m.y + s * D }]
    : [{ x: m.x, y: Math.min(a.y, b.y) }, { x: m.x + s * D, y: Math.min(a.y, b.y) }, { x: m.x + s * D, y: Math.max(a.y, b.y) }, { x: m.x, y: Math.max(a.y, b.y) }];
  return { id: c.id, polygon: { outer }, kind: c.kind, external: { a, b } };
}
