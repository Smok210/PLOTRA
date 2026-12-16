// Ergebnisformat der Grundriss-Aufträge (Server: @plotra/floorplan, Schema plotra-floorplan/1).
// Koordinaten in gebäudelokalen Metern – derselbe Rahmen wie meshDatas. Der Generator selbst läuft nur auf dem Server.
// Gemeinsam für Web und API (@plotra/planedit); der Auftrag (FpJob, Web-spezifische Einstellungen) steht in apps/web floorPlanDto.ts.

import { faceAt, graphAndFaces } from './planGraph/faces.js';

export interface PtM { x: number; y: number }
export type FpUnitType = '1Zi' | '2Zi' | '3Zi' | '4Zi' | '5Zi';
export type FpWallKind = 'outer' | 'gallery' | 'parapet' | 'party' | 'core' | 'inner' | 'shaft';

export interface FpRoom { type: string; label: string; areaM2: number; polygon: PtM[] }
export interface FpUnit {
  index: number;
  unitType: FpUnitType;
  woflvM2: number;
  persons: number;
  polygon: PtM[];
  rooms: FpRoom[];
  freisitze: { kind: 'loggia' | 'balcony'; polygon: PtM[]; areaM2: number; /** von Hand schräg gestellte Loggia (Editor, planBalcony skew): Winkel gewollt, keine Prüfung auf rechte Winkel */ slanted?: true }[];
  /** Name statt Wohnungstyp (EG: „Gewerbe 1“, „Allgemeinflächen“, groundFloorModel.ts); Wohnungen ohne */
  name?: string;
  /** Nummer für Raumnummern (R n.m) statt `index`, wenn der Index nur im Abschnitt gilt (EG über alle Abschnitte, groundFloorModel.ts) */
  no?: number;
}
export interface FpOpening { a: PtM; b: PtM }
export interface FpDoor extends FpOpening { kind: 'entrance' | 'interior' | 'freisitz'; swing: 'in' | 'out' | 'sliding'; hinge: 'a' | 'b' }
export interface FpWindow extends FpOpening { sillM: number; heightM: number; frenchDoor: boolean }
export interface FpFinding { severity: 'hard' | 'warning'; category: string; title: string; message: string; refs: string[] }

export type FpDrawStyle = 'wallOuter' | 'wallParty' | 'wallCore' | 'wallInner' | 'window' | 'door' | 'doorSwing' | 'core' | 'furniture' | 'escape' | 'gap' | 'coreBase' | 'shaft' | 'label' | 'coreWall';
/** Zeichnung aus dem Zeichenmodell des Generators (Wände mit Aussparungen, Türaufschläge, Treppe, Aufzug, Möbel) */
export interface FpDraw {
  s: FpDrawStyle;
  /** 'text': Kernbeschriftung (Dok. 81), Text in `t`, ein Punkt in `p` */
  k: 'poly' | 'line' | 'text';
  t?: string;
  p: PtM[];
  /** Bauteil des Modells (Wand, Tür, Fenster, Möbel, Vorsatzschale), ab Dok. 53 E2 */
  e?: string;
  /** Art der Fläche; 'vorsatz' = Vorsatzschale (Keil an einer schiefen Ecke, `e` = Kennung in model.linings, Dok. 56 G3) */
  art?: string;
}

export interface FpVariant {
  key: string;
  rank: number;
  aborted: boolean;
  outline: PtM[];
  /** Stützen des Skelettbaus (Büro, Dok. 121): Umrisse der Stützenquerschnitte, als dunkle Quadrate gezeichnet */
  columns?: PtM[][];
  units: FpUnit[];
  walls: { a: PtM; b: PtM; thicknessM: number; kind: FpWallKind }[];
  doors: FpDoor[];
  windows: FpWindow[];
  cores: { stair: PtM[]; landing: PtM[]; lift?: PtM[] }[];
  shafts: PtM[][];
  circulation: { kind: 'GALLERY' | 'CORRIDOR' | 'LANDING'; polygon: PtM[] }[];
  /** ab DTO-Revision 3; ältere Ergebnisse ohne */
  drawing?: FpDraw[];
  metrics: { bgfM2: number; wohnflaecheM2: number; effizienz: number; wohnungen: number; mix: Partial<Record<FpUnitType, number>> };
  grade: 'A' | 'B' | 'C';
  findings: FpFinding[];
  conform: boolean;
  /** Bauteilmodell (Dok. 53 E2), je Teilstück ein Eintrag; ältere Ergebnisse ohne. Gelesen über parseFpModel */
  model?: unknown;
  /** Dok. 81 Phase B: Hochhausregeln mit Ergebnis und Messwert (ab DTO-Revision 48; unter der Hochhausgrenze und älter ohne) */
  hochhaus?: FpHochhaus;
}

export interface FpHochhausCheck {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'notCheckable';
  severity: string;
  message: string;
  measured?: number | string;
  required?: number | string;
  unit?: string;
}
export interface FpHochhaus {
  tier: string;
  route: string | null;
  built: boolean;
  topFloorM: number;
  core: string | null;
  checks: FpHochhausCheck[];
  /** Dok. 81 Phase F: Erdgeschoss aus dem Regelgeschoss (ab DTO-Revision 52) */
  groundFloor?: FpGroundFloor;
  /** Dok. 81 Phase F: Dach über den Hochhauskernen (ab DTO-Revision 53) */
  roof?: FpRoof;
}

/** Dach des Hochhauses: Aufbauten mit Höhe über Dach und Öffnung zur Rauchableitung; Höhen über Gelände in m */
export interface FpRoof {
  items: { kind: 'treppe' | 'aufzug' | 'schacht'; label: string; areaM2: number; heightM: number; ventM2: number; polygon: PtM[] }[];
  roofTopM: number;
  topM: number;
}

export type FpGroundRoomKind = 'foyer' | 'bmz' | 'muell' | 'fahrrad' | 'neben' | 'ausgang';
/** Erdgeschoss des Hochhauses: Wohnungen (Index wie `units[].index`), die der Eingangszone weichen, deren Räume und Türen */
export interface FpGroundFloor {
  units: number[];
  rooms: { kind: FpGroundRoomKind; label: string; areaM2: number; polygon: PtM[] }[];
  doors: { kind: 'feuerwehr' | 'kern' | 'aussen' | 'innen' | 'treppe'; a: PtM; b: PtM }[];
  stairExits: ('fassade' | 'gang' | 'ausgang' | 'keiner')[];
}

export interface FpPlan {
  schema: string;
  buildingId: string;
  blockIndex: number;
  variants: FpVariant[];
  notice_de: string | null;
  attribution: string | null;
}

export type FpBlockStatus = 'pending' | 'running' | 'done' | 'cached' | 'unsupported' | 'failed' | 'cancelled';
export type FpJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** Fortschritt: Arbeitspakete, bewertete Kandidaten, gefundene Varianten, Laufzeit; previewRev = neue Zwischenstände */
export interface FpProgress {
  blockIndex: number;
  phase?: string;
  jobsDone: number;
  jobsTotal: number;
  checked?: number;
  found?: number;
  elapsedMs?: number;
  previewRev?: number;
}

/** Zimmerzahl des Generators → Wohnungstyp der Engine (Farben, Legende) */
export const ZI_TO_UNIT: Record<FpUnitType, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };

// ---------------------------------------------------------------------------------------------------------------------
// Bauteilmodell (Dok. 53 E2): Wände (Mittelachse + Stärke), Türen/Fenster auf ihrer Wand, Möbel und Balkone an Wand bzw.
// Fassade, Räume aus Wänden. Lokaler, achsparalleler Rahmen des Plans in Metern, Punkte als [x, y]; `frame` = Bilder der
// lokalen Punkte (0, 0), (100 m, 0), (0, 100 m) im gebäudelokalen Rahmen. Das Web zeichnet daraus (E4, planModelDraw.ts).
// ---------------------------------------------------------------------------------------------------------------------

export type FpModelPt = [number, number];
export type FpModelWallKind = 'aussen' | 'trenn' | 'kern' | 'innen' | 'schacht' | 'bruestung' | 'virtuell';
/**
 * Fassade einer Wand (ab DTO-Revision 34): an der Galerie (Laubengang) bzw. ohne Fenster (Brandwand); fehlt = gewöhnlich bzw. Altplan.
 * Die Galeriewand ist eine Außenwand (ab DTO 35; DTO 34 lieferte sie als Brüstung, parseFpModel normalisiert).
 */
export type FpModelWallFacade = 'galerie' | 'nowindows';
export interface FpModelWall { id: string; a: FpModelPt; b: FpModelPt; thickness: number; kind: FpModelWallKind; tragend: boolean; /** fehlt = außen bzw. ohne Raum */ roomLeft?: string; roomRight?: string; /** fehlt bei Wänden des Geschosses */ unitId?: string; /** nur Fassadenwände, ab DTO 34 */ facade?: FpModelWallFacade; /** fest (nicht verschiebbar): Kernwände im EG, die mit den Geschossen darüber durchlaufen */ fixed?: boolean }
export type FpModelDoorKind = 'wohnungseingang' | 'innen' | 'freisitz' | 'treppenhaus';
/** Tür: Lage `t` längs der Wandachse (m ab a), Rohbaurichtmaße DIN 18100 (width/height) und lichte Maße */
export interface FpModelDoor {
  id: string;
  wallId: string;
  t: number;
  width: number;
  height: number;
  clearWidth: number;
  clearHeight: number;
  hinge: 'a' | 'b';
  swing: 'in' | 'out' | 'sliding';
  swingInto: string | null;
  kind: FpModelDoorKind;
  rooms: [string | null, string | null];
}
export interface FpModelWindow { id: string; wallId: string; t: number; width: number; height: number; sill: number; roomId: string | null; frenchDoor: boolean }
/** Wandöffnung ohne Tür (ab DTO-Revision 28): die Wand ist auf der Strecke t ± width/2 nicht gebaut */
export interface FpModelOpening { id: string; wallId: string; t: number; width: number; rooms: [string | null, string | null] }
/** Möbel: Mitte der Rückseite bei `t` längs der Bezugswand, `offset` von der Achse (links positiv); Drehung = Wandwinkel + k·90° */
export interface FpModelFurniture { id: string; type: string; roomId: string; refWallId: string | null; t: number; offset: number; rotation: number; w: number; d: number; /** Hauptobjekt der Gruppe (Stühle, Couchtisch); fehlt = eigene ID */ group?: string }
export interface FpModelBalcony { id: string; kind: 'balcony' | 'loggia'; facadeWallId: string | null; t: number; offset: number; width: number; depth: number; unitId: string; roomId: string | null; areaM2: number; /** in die Wohnung eingezogene Loggia (Editor, planBalcony.ts): t/Breite längs der Fassadenwand, Tiefe ab Außenkante nach innen */ recess?: boolean; /** Teil-Loggia (Nutzer 13.12.2026: „halb Loggia, halb Balkon“): so weit (m) kragt die eingezogene Loggia vor die Außenkante aus */ project?: number; /** schräge Loggia (Nutzer 13.12.2026: „Eckpunkte ziehen, um sie schräg zu machen“): Versatz der hinteren Ecken a und b gegenüber dem Rechteck – [längs a, tiefer a, längs b, tiefer b] (m) */ skew?: [number, number, number, number]; /** Maße des Balkons vor dem Einziehen (für den Rückweg) */ was?: { width: number; depth: number; offset: number; areaM2: number } }
export interface FpModelRoom { id: string; type: string; unitId: string | null; wallIds: string[]; at: FpModelPt; areaM2: number }
/** Vorsatzschale (Dok. 56 G3, ab DTO 30): Keil eines Nebenraums an einer schiefen Ecke, vor der Wand `wallId` im Raum `roomId` */
export interface FpModelLining { id: string; wallId: string | null; roomId: string | null; poly: FpModelPt[]; areaM2: number }
export interface FpModel {
  frame: { o: PtM; ox: PtM; oy: PtM };
  /**
   * schiefe Ecke: rectified true = Zeichnung zurückgedreht, Modell im rechtwinkligen Rahmen (Stufen 1–3); false = Modell selbst
   * zurückgedreht (Stufe 4, Dok. 53 E3 skewModel: gebäudelokale Koordinaten, Einheitsrahmen)
   */
  skew?: { rectified: boolean; bends: { P: PtM; deltaDeg: number }[]; stage?: number };
  walls: FpModelWall[];
  doors: FpModelDoor[];
  windows: FpModelWindow[];
  openings?: FpModelOpening[];
  furniture: FpModelFurniture[];
  balconies: FpModelBalcony[];
  rooms: FpModelRoom[];
  /** Vorsatzschalen (nur zurückgedrehte Pläne der Stufen 1 und 2) */
  linings?: FpModelLining[];
  /**
   * Sperrflächen im Modellrahmen: Treppenlauf, Podest, Aufzug und Schächte der Variante (`cores`, `shafts`). Nicht vom Generator
   * geliefert, sondern beim Lesen abgeleitet (parseFpModel); eine verschobene Kernwand rutscht nie hinein (planWall.ts wallMoveRange).
   */
  keepOut?: FpModelPt[][];
  /**
   * Treppenhaus verschoben (Editor, Operation core.move): Umriss des Kerns vor dem Verschieben (Modellrahmen, x0 y0 x1 y1) und
   * Versatz. Treppe, Podest und Aufzug der Zeichnung (`drawing`) wandern damit mit (planModelDraw.ts); mehrere Schritte addieren sich.
   */
  coreMoves?: { box: [number, number, number, number]; d: FpModelPt; /** Installationsschacht (shaft.move): `shafts` der Variante wandert mit */ shaft?: true }[];
  /** Wände ganz aus dem Modell zeichnen, ohne Zeichnung des Generators (Erdgeschoss aus dem Regelgeschoss, Nutzer 09.12.2026) */
  wallsFromModel?: boolean;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isStrN = (x: unknown): x is string | null => x === null || typeof x === 'string';
const isStrU = (x: unknown): x is string | undefined => x === undefined || typeof x === 'string';
const isPtM = (x: unknown): x is PtM => isObj(x) && isNum(x.x) && isNum(x.y);
const isMPt = (x: unknown): x is FpModelPt => Array.isArray(x) && x.length === 2 && isNum(x[0]) && isNum(x[1]);
const WALL_KINDS: ReadonlySet<string> = new Set(['aussen', 'trenn', 'kern', 'innen', 'schacht', 'bruestung', 'virtuell']);
const DOOR_KINDS: ReadonlySet<string> = new Set(['wohnungseingang', 'innen', 'freisitz', 'treppenhaus']);
const FACADES: ReadonlySet<unknown> = new Set([undefined, 'galerie', 'nowindows']);

const okWall = (w: unknown): w is FpModelWall =>
  isObj(w) && isStr(w.id) && isMPt(w.a) && isMPt(w.b) && isNum(w.thickness) && isStr(w.kind) && WALL_KINDS.has(w.kind) && typeof w.tragend === 'boolean' && isStrU(w.roomLeft) && isStrU(w.roomRight) && isStrU(w.unitId) && FACADES.has(w.facade);
const okDoor = (d: unknown): d is FpModelDoor =>
  isObj(d) && isStr(d.id) && isStr(d.wallId) && isNum(d.t) && isNum(d.width) && isNum(d.height) && isNum(d.clearWidth) && isNum(d.clearHeight) &&
  (d.hinge === 'a' || d.hinge === 'b') && (d.swing === 'in' || d.swing === 'out' || d.swing === 'sliding') && isStrN(d.swingInto) && isStr(d.kind) && DOOR_KINDS.has(d.kind) &&
  Array.isArray(d.rooms) && d.rooms.length === 2 && d.rooms.every(isStrN);
const okWindow = (w: unknown): w is FpModelWindow =>
  isObj(w) && isStr(w.id) && isStr(w.wallId) && isNum(w.t) && isNum(w.width) && isNum(w.height) && isNum(w.sill) && isStrN(w.roomId) && typeof w.frenchDoor === 'boolean';
const okOpening = (o: unknown): o is FpModelOpening =>
  isObj(o) && isStr(o.id) && isStr(o.wallId) && isNum(o.t) && isNum(o.width) && Array.isArray(o.rooms) && o.rooms.length === 2 && o.rooms.every(isStrN);
const okFurniture = (f: unknown): f is FpModelFurniture =>
  isObj(f) && isStr(f.id) && isStr(f.type) && isStr(f.roomId) && isStrN(f.refWallId) && isNum(f.t) && isNum(f.offset) && isNum(f.rotation) && isNum(f.w) && isNum(f.d) && (f.group === undefined || isStr(f.group));
const okBalcony = (b: unknown): b is FpModelBalcony =>
  isObj(b) && isStr(b.id) && (b.kind === 'balcony' || b.kind === 'loggia') && isStrN(b.facadeWallId) && isNum(b.t) && isNum(b.offset) && isNum(b.width) && isNum(b.depth) && isStr(b.unitId) && isStrN(b.roomId) && isNum(b.areaM2);
const okRoom = (r: unknown): r is FpModelRoom =>
  isObj(r) && isStr(r.id) && isStr(r.type) && isStrN(r.unitId) && Array.isArray(r.wallIds) && r.wallIds.every(isStr) && isMPt(r.at) && isNum(r.areaM2);
const okSkew = (s: unknown): boolean =>
  s === undefined || (isObj(s) && typeof s.rectified === 'boolean' && Array.isArray(s.bends) && s.bends.every((b) => isObj(b) && isPtM(b.P) && isNum(b.deltaDeg)));

const okLining = (l: unknown): l is FpModelLining =>
  isObj(l) && isStr(l.id) && isStrN(l.wallId) && isStrN(l.roomId) && Array.isArray(l.poly) && l.poly.length >= 3 && l.poly.every(isMPt) && isNum(l.areaM2);
function okModel(m: unknown): m is FpModel {
  if (!isObj(m) || !isObj(m.frame) || !isPtM(m.frame.o) || !isPtM(m.frame.ox) || !isPtM(m.frame.oy) || !okSkew(m.skew)) return false;
  const lists: [unknown, (x: unknown) => boolean][] = [[m.walls, okWall], [m.doors, okDoor], [m.windows, okWindow], [m.furniture, okFurniture], [m.balconies, okBalcony], [m.rooms, okRoom]];
  if (!lists.every(([l, ok]) => Array.isArray(l) && l.every(ok))) return false;
  if (m.openings !== undefined && !(Array.isArray(m.openings) && m.openings.every(okOpening))) return false;
  if (m.linings !== undefined && !(Array.isArray(m.linings) && m.linings.every(okLining))) return false;
  if (m.wallsFromModel !== undefined && typeof m.wallsFromModel !== 'boolean') return false;
  if (m.keepOut !== undefined && !(Array.isArray(m.keepOut) && m.keepOut.every((q) => Array.isArray(q) && q.every(isMPt)))) return false;
  // Verweise: Türen/Fenster auf bekannte Wände, Räume auf bekannte Wände
  const walls = new Set((m.walls as FpModelWall[]).map((w) => w.id));
  return (m.doors as FpModelDoor[]).every((d) => walls.has(d.wallId)) && (m.windows as FpModelWindow[]).every((w) => walls.has(w.wallId)) && ((m.openings ?? []) as FpModelOpening[]).every((o) => walls.has(o.wallId)) && (m.rooms as FpModelRoom[]).every((r) => r.wallIds.every((id) => walls.has(id)));
}

/**
 * Wand zwischen Wohnung und Laubengang aus DTO 34: Brüstung mit facade 'galerie' – ab DTO 35 liefert der Generator sie als Außenwand
 * (`aussen` + `galerie`). Ältere Pläne ohne `facade` (bis DTO 33) bleiben Brüstung (wie bisher: fest, keine Fenster).
 */
const legacyGallery = (w: FpModelWall): boolean => w.kind === 'bruestung' && w.facade === 'galerie';
/**
 * Offene Raumgrenze (virtuell, Stärke 0) mit nur einem eingetragenen Raum, die geometrisch aber zwei Räume derselben Wohnung trennt
 * (Knoten/Keil: Bad | Abstell, Schlafen | Abstell; Nutzer 14.12.2026: „Räume mit keiner echten Wand aber Trennlinie lassen sich weder
 * verzerren, noch löschen oder zusammenlegen“): die fehlende Seite aus den Flächen des Wandgraphen nachtragen. Dann gilt sie wie jede
 * offene Grenze zwischen zwei Räumen (isEditableWall, isOpenBoundary) – anwählbar, verschiebbar, löschbar. Offene Kanten zum Schacht
 * oder zur Loggia (dort liegt kein Raum) bleiben einseitig und fest. null: nichts zu ergänzen.
 */
function openSidesFilled(p: FpModel): FpModelWall[] | null {
  const open = p.walls.filter((w) => w.kind === 'virtuell' && !(w.thickness > 0) && (!w.roomLeft || !w.roomRight || w.roomLeft === w.roomRight));
  if (!open.length || !p.rooms.length) return null;
  let faces;
  try { faces = graphAndFaces(p.walls as never).faces; } catch { return null; }
  // Fläche → Raum nur, wo genau ein Raum darin liegt
  const byFace = new Map<unknown, string | null>();
  for (const r of p.rooms) { const f = faceAt(faces, r.at as never); if (f) byFace.set(f, byFace.has(f) ? null : r.id); }
  const unitOf = (id: string | undefined) => p.rooms.find((r) => r.id === id)?.unitId ?? null;
  const fill = new Map<string, { roomLeft: string; roomRight: string }>();
  for (const w of open) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 0.1)) continue;
    // Seiten an drei Stellen der Grenze (links = Normale nach links, wie fpWallPoint); alle drei müssen übereinstimmen
    const side = (s: 1 | -1): string | null => {
      let out: string | null | undefined;
      for (const t of [0.25, 0.5, 0.75]) {
        const f = faceAt(faces, fpWallPoint(w, len * t, s * 0.05) as never);
        const id = f ? byFace.get(f) ?? null : null;
        if (out === undefined) out = id; else if (out !== id) return null;
      }
      return out ?? null;
    };
    const L = side(1), R = side(-1);
    if (!L || !R || L === R) continue;
    if (w.roomLeft && w.roomLeft !== L && w.roomLeft !== R) continue;
    if (w.roomRight && w.roomRight !== L && w.roomRight !== R) continue;
    const u = unitOf(L);
    if (!u || u !== unitOf(R)) continue;
    fill.set(w.id, { roomLeft: L, roomRight: R });
  }
  if (!fill.size) return null;
  return p.walls.map((w) => { const f = fill.get(w.id); return f ? { ...w, ...f } : w; });
}

/** normalisierte Fassung je Modell (gleiche Eingabe → dasselbe Ergebnis, Verweise bleiben stabil) */
const normalized = new WeakMap<object, FpModel[]>();
/** Modelle, deren Form schon geprüft ist (okModel) */
const validModels = new WeakSet<object>();

/** gebäudelokal → Modellrahmen (Umkehrung von fpModelToBuilding; wie planWall.ts toLocal) */
function buildingToModel(frame: FpModel['frame'], p: PtM): FpModelPt {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx || 1;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [(dx * vy - dy * vx) / det, (ux * dy - uy * dx) / det];
}
const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/**
 * Sperrflächen eines Teilstücks (Treppenlauf, Podest, Aufzug, Schächte) im Modellrahmen: nur Flächen, die den Bereich seiner Wände
 * berühren (an einer Gebäudefuge liegt der Kern des anderen Teilstücks außerhalb). Zurückgedrehte Pläne (Stufen 1–3) nicht: ihr
 * Modellrahmen bildet die gebäudelokalen Flächen nicht ab (sie sind im Editor ohnehin gesperrt).
 */
function keepOutOf(p: FpModel, v: Partial<Pick<FpVariant, 'cores' | 'shafts'>>): FpModelPt[][] {
  if (p.skew?.rectified) return [];
  const polys: PtM[][] = [];
  for (const c of Array.isArray(v.cores) ? v.cores : []) for (const q of [c?.stair, c?.landing, c?.lift]) if (Array.isArray(q)) polys.push(q);
  for (const q of Array.isArray(v.shafts) ? v.shafts : []) if (Array.isArray(q)) polys.push(q);
  if (!polys.length || !p.walls.length) return [];
  const xs = p.walls.flatMap((w) => [w.a[0], w.b[0]]), ys = p.walls.flatMap((w) => [w.a[1], w.b[1]]);
  const x0 = Math.min(...xs) - 0.5, x1 = Math.max(...xs) + 0.5, y0 = Math.min(...ys) - 0.5, y1 = Math.max(...ys) + 0.5;
  const out: FpModelPt[][] = [];
  for (const q of polys) {
    if (q.length < 3 || !q.every(isPtM)) continue;
    const L = q.map((x) => buildingToModel(p.frame, x)).map(([x, y]) => [r4(x), r4(y)] as FpModelPt);
    if (L.every((x) => x[0] < x0) || L.every((x) => x[0] > x1) || L.every((x) => x[1] < y0) || L.every((x) => x[1] > y1)) continue;
    out.push(L);
  }
  return out;
}

/**
 * Bauteilmodell einer Variante (null: ohne Modell oder fehlerhaft – das Web zeichnet dann wie bisher aus `drawing`). Pläne aus DTO 34
 * werden beim Lesen normalisiert (Galeriewand als Außenwand, siehe legacyGallery); die gespeicherten Daten bleiben unverändert –
 * ohne solche Wände ist das Ergebnis die Eingabe selbst.
 */
export function parseFpModel(v: Pick<FpVariant, 'model'> & Partial<Pick<FpVariant, 'cores' | 'shafts'>>): FpModel[] | null {
  const m = v.model;
  if (!Array.isArray(m) || !m.length) return null;
  const parts = m as FpModel[];
  let out = normalized.get(parts);
  if (out) return out;
  // Formprüfung je Modell einmal (Messung 14.12.2026: parseFpModel läuft je Zugschritt hundertfach, okModel war ein Fünftel der Zeit)
  if (!validModels.has(parts)) {
    if (!m.every(okModel)) return null;
    validModels.add(parts);
  }
  // Sperrflächen aus Kern und Schächten (neue Objekte – die Variante ist oft reaktiver Zustand und wird nie verändert); ohne Kern bzw.
  // bei schon abgeleiteten Flächen (bearbeitete Fassung, applyPlanOps) bleibt das Teilstück, wie es ist
  const keep = parts.map((p) => (p.keepOut ? [] : keepOutOf(p, v)));
  const sides = parts.map(openSidesFilled);
  if (!parts.some((p) => p.walls.some(legacyGallery)) && keep.every((k) => !k.length) && sides.every((x) => !x)) return parts;
  out = parts.map((p, i) => {
    let q = sides[i] ? { ...p, walls: sides[i]! } : p;
    if (q.walls.some(legacyGallery)) q = { ...q, walls: q.walls.map((w) => (legacyGallery(w) ? { ...w, kind: 'aussen' as const } : w)) };
    if (keep[i]!.length) q = { ...q, keepOut: keep[i] };
    return q;
  });
  normalized.set(parts, out);
  return out;
}

/** lokaler Modellpunkt (m) → gebäudelokal (affin über `frame`) */
export function fpModelToBuilding(frame: FpModel['frame'], p: FpModelPt): PtM {
  const s = 1 / 100;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  return { x: frame.o.x + ux * p[0] + vx * p[1], y: frame.o.y + uy * p[0] + vy * p[1] };
}

/** Punkt auf der Achse einer Modellwand bei Lage t (m ab a), optional quer versetzt (links positiv), lokal */
export function fpWallPoint(w: Pick<FpModelWall, 'a' | 'b'>, t: number, offset = 0): FpModelPt {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const l = Math.hypot(dx, dy) || 1;
  const ex = dx / l, ey = dy / l;
  return [w.a[0] + ex * t - ey * offset, w.a[1] + ey * t + ex * offset];
}
