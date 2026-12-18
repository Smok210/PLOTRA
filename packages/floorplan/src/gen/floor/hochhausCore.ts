/**
 * Dok. 78 G2 – Hochhauskerne für Weg B (Dok. 79, vom Büro gewählt 23.11.2026): K2-F2 „flach, getrennte Vorräume“
 * ('stairHH-flach', alle Länder; Mittelgang/Riegel) und K2-T1 „tief, gemeinsamer Vorraum“ ('stairHH-tief', nur wo das
 * Profil den gemeinsamen Vorraum bis 60 m kennt; Punkthaus).
 *
 * Kernrahmen wie in coreBaustein.ts: Ursprung unten links, Fassadenseite S (y = 0); `d` und `w` schließen das Podest ein.
 * Das Podest ist hier der Anfang des notwendigen Flurs vor den Flurtüren der Vorräume (die Flurform selbst ist Paket G3).
 * Alle Maße auf das 125-mm-Raster; Treppenlänge aus der Geschosshöhe wie die übrigen Kerne, Türabstände nach dem Profil
 * (law.hochhaus.stairDoorDistance, fireLiftDoorToCorridorDoor). Die Lage der Türen folgt den Plänen in Dok. 79; die Länge
 * der Vorräume wird so gerechnet, dass jeder Türabstand eingehalten ist. Engine-Gegenstück: engine coreDepth.ts hochhausCore.
 */
import {
  GRID_MM,
  type CirculationSpace, type CoreBaustein, type CoreLayout, type HochhausCoreDoor, type HochhausCoreLobby, type HochhausCoreParts, type HochhausLaw, type Mm, type ProfileView, type Rect, type Segment,
} from '@/model';
import { ceilTo, mm } from '@/core';
import { rect } from '@/geom';

const up = (x: Mm): Mm => ceilTo(x, GRID_MM);

/** Konstanten der Kernpläne (Dok. 79, Maße in mm). */
export const HH_CORE = {
  /** Geschosspodest im Treppenraum (vor der Treppenraumtür) */
  landing: 1500,
  /** Feuerwehraufzug: Schacht innen (Kabine 1,10 × 2,10 m) */
  fireLiftInner: [1700, 2600] as const,
  /** zweiter Aufzug: Schacht innen (Kabine 1,10 × 1,40 m) */
  liftInner: [1700, 1900] as const,
  /** lichte Tiefe der Vorräume K2-F2 (Treppentür und Flurtür an gegenüberliegenden Längswänden): 3,00 m = lichter Türabstand
   *  (Prüfbericht Dok. 80, 24.11.2026: gemessen wird zwischen den Türzargen an der Vorraumseite, nicht in der Wandachse); Kern
   *  ohne Flur 6,375 m tief (Dok. 79: 2,60 m und 5,975 m) */
  lobbyDepthFlach: 3000,
  /** lichte Tiefe des gemeinsamen Vorraums K2-T1 (Krankentrage vor dem Fahrkorb, Annahme 2,0 m) */
  lobbyDepthTief: 2000,
  /** lichte Tür: Treppenraum / Vorraum–Flur 1,20 m (Nr. 4.1.2: jeder Teil des Rettungswegs 1,20 m licht), Fahrschacht
   *  Feuerwehraufzug 1,10 m, zweiter Aufzug 0,90 m */
  door: { treppe: 1200, flur: 1200, fwa: 1100, aufzug: 900 },
  /** Abstand der Tür von der Raumecke */
  doorInset: 150,
  /** Schachtspalte neben dem Treppen-Vorraum (K2-F2) bzw. Technikraum neben der Treppe (K2-T1), mindestens */
  shaftMin: 1000,
  technikMin: 1875,
  /** Weg A (Nr. 4.2.7 Nr. 1): lichter Abstand Treppenraumtür zu jeder anderen Tür am voll vortretenden offenen Gang */
  gangDoorDistance: 1500,
  /** Weg A (Nr. 4.2.7 Nr. 2, letzter Satz): offener Gang nicht voll vortretend (Nische, Längsseite bündig) – 3,00 m */
  gangDoorDistanceRecessed: 3000,
  /** K1-M: Durchgang vom Mittelgang zum offenen Gang, licht (wie der Mittelgang) */
  passageWidth: 1500,
  /** Weg A (Nr. 4.2.7): offener Gang höchstens 2,00 m breit */
  gangMaxWidth: 2000,
  /** K1-G: Vorraum des zweiten Aufzugs (Nr. 7.1.2), licht (Dok. 79: 2,25 × 1,75 m) */
  lift2Lobby: [2250, 1750] as const,
  /** K1-G: Tür Vorraum zweiter Aufzug → offener Gang (kein Rettungsweg) */
  lift2LobbyDoor: 1000,
  /** Schacht hinter einem Aufzug erst ab dieser lichten Tiefe */
  shaftBehindMin: 500,
} as const;

export interface HochhausStair {
  /** Lauflänge einer zweiläufigen Treppe (coreBaustein stairDims.run) */
  run: Mm;
  /** Steigungen je Geschoss und Auftritt (Dok. 81 §22: einläufige Treppe des Scherentreppenhauses) */
  risers?: number;
  tread?: Mm;
  flightWidth: Mm;
  eye: Mm;
  wall: Mm;
}

/** Treppenraum licht: Länge = Geschosspodest + Lauf + Zwischenpodest (Laufbreite), Breite = zwei Läufe + Auge. */
export function hochhausStairRoom(st: HochhausStair): { len: Mm; wid: Mm } {
  return { len: up(HH_CORE.landing + st.run + st.flightWidth), wid: up(2 * st.flightWidth + st.eye) };
}

const hseg = (y: Mm, x0: Mm, x1: Mm): Segment => ({ a: { x: x0, y }, b: { x: x1, y } });
const vseg = (x: Mm, y0: Mm, y1: Mm): Segment => ({ a: { x, y: y0 }, b: { x, y: y1 } });

/** kürzester Abstand zweier Strecken */
export function segDist(p: Segment, q: Segment): number {
  const ptSeg = (pt: { x: number; y: number }, s: Segment): number => {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const L = dx * dx + dy * dy;
    const t = L === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - s.a.x) * dx + (pt.y - s.a.y) * dy) / L));
    return Math.hypot(pt.x - (s.a.x + t * dx), pt.y - (s.a.y + t * dy));
  };
  return Math.min(ptSeg(p.a, q), ptSeg(p.b, q), ptSeg(q.a, p), ptSeg(q.b, p));
}

/** waagrechter Mindestversatz, damit zwei Türen mit lichtem Abstand dy (Vorraumseiten der Wände) mindestens `dist` auseinander liegen */
const dxFor = (dist: Mm, dy: Mm): Mm => (dy >= dist ? 0 : Math.sqrt(dist * dist - dy * dy));

/** Schachtzone in getrennte Schächte (Trennwand 100 mm) längs der längeren Seite: Druckbelüftung, Elektro, zwei Sprinkler-Steigleitungen */
const SHAFT_USES = ['druck', 'elektro', 'sprinkler', 'sprinkler'] as const;
/** Weg A ohne Sprinkler: Elektro (Nr. 7.2.1) und nasse Steigleitung für den Wandhydranten am offenen Gang (Nr. 6.3.2.1) */
const SHAFT_USES_A = ['elektro', 'steigleitung'] as const;
const SHAFT_SEP = 100;
function splitShafts(z: Rect, n: number = SHAFT_USES.length): Rect[] {
  const alongX = z.x1 - z.x0 >= z.y1 - z.y0;
  const L = alongX ? z.x1 - z.x0 : z.y1 - z.y0;
  const each = Math.floor((L - (n - 1) * SHAFT_SEP) / n);
  return Array.from({ length: n }, (_, i) => {
    const a = (alongX ? z.x0 : z.y0) + i * (each + SHAFT_SEP);
    const b = i === n - 1 ? (alongX ? z.x1 : z.y1) : a + each;
    return alongX ? rect(a, z.y0, b, z.y1) : rect(z.x0, a, z.x1, b);
  });
}

export interface HochhausCoreGeometry {
  w: Mm;
  d: Mm;
  stair: Rect;
  /** Feuerwehraufzug; fehlt beim Treppenraum ohne Aufzüge (K3-T, Weg C) */
  lift?: Rect;
  landing: Rect;
  shafts: Rect[];
  parts: Omit<HochhausCoreParts, 'lift2Car'>;
}

/**
 * K2-F2 im Kernrahmen (Plan Dok. 79, an der Waagrechten gespiegelt: Kernblock an der Fassade S, Vorräume, Flur N).
 * x: Treppenraum (liegend) über Treppen-Vorraum + Schachtspalte | Feuerwehraufzug + zweiter Aufzug über dem Aufzugs-Vorraum.
 */
export function k2Flach(st: HochhausStair, law: HochhausLaw, flurDepth: Mm, wegC = false): HochhausCoreGeometry {
  const W = st.wall;
  const dist = mm(law.stairDoorDistance);
  const distF = mm(law.fireLiftDoorToCorridorDoor);
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const [fw, fd] = HH_CORE.fireLiftInner;
  const [aw, ad] = HH_CORE.liftInner;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const ld = HH_CORE.lobbyDepthFlach;
  // y: Kernblock, Vorräume, Flur
  const blockD = Math.max(sw, fd, ad);
  const yB0 = W;
  const yB1 = W + blockD;
  const yL0 = yB1 + W;
  const yL1 = yL0 + ld;
  const dCore = yL1 + W;
  const yInner = yB1 + W / 2; // Wandachse Kernblock | Vorräume (Treppen-, Fahrschachttüren)
  const yOuter = yL1 + W / 2; // Wandachse Vorräume | Flur (Flurtüren)
  const dy = ld; // lichter Abstand der Türzargen = Vorraumtiefe
  // Treppen-Vorraum: Treppentür am linken Ende, Flurtür am rechten Ende der Gegenwand
  const tvLen = up(ins + D.treppe + dxFor(dist, dy) + D.flur + ins);
  const tvX0 = W;
  const tvX1 = W + tvLen;
  // der liegende Treppenraum deckt Treppen-Vorraum und Schachtspalte; reicht er nicht, wird er länger (Podest)
  const stairX1 = W + Math.max(sl, tvLen + W + HH_CORE.shaftMin);
  // Aufzüge rechts der Treppe, Aufzugs-Vorraum darunter über beide Schächte
  const fX0 = stairX1 + W;
  const fX1 = fX0 + fw;
  const aX0 = fX1 + W;
  const aX1 = aX0 + aw;
  // Fahrschachttür FwA zur Flurtür: Flurtür am rechten Ende; der Vorraum wächst, bis der Abstand reicht
  const fDoor = hseg(yInner, fX0 + 200, fX0 + 200 + D.fwa);
  const vX1min = fDoor.b.x + dxFor(distF, dy) + D.flur + ins;
  const vX1 = Math.max(aX1, up(vX1min));
  const w = vX1 + W;
  const stair = rect(W, yB0, stairX1, yB0 + sw);
  const lobbies: HochhausCoreLobby[] = [
    { rect: rect(tvX0, yL0, tvX1, yL1), stair: true, fireLift: false },
    { rect: rect(fX0, yL0, vX1, yL1), stair: false, fireLift: true },
  ];
  const doors: HochhausCoreDoor[] = [
    { id: 'T', kind: 'treppe', seg: hseg(yInner, tvX0 + ins, tvX0 + ins + D.treppe), lobby: 0 },
    { id: 'C1', kind: 'flur', seg: hseg(yOuter, tvX1 - ins - D.flur, tvX1 - ins), lobby: 0 },
    { id: 'F', kind: 'fwa', seg: fDoor, lobby: 1 },
    { id: 'A', kind: 'aufzug', seg: hseg(yInner, Math.round((aX0 + aX1 - D.aufzug) / 2), Math.round((aX0 + aX1 + D.aufzug) / 2)), lobby: 1 },
    { id: 'C2', kind: 'flur', seg: hseg(yOuter, vX1 - ins - D.flur, vX1 - ins), lobby: 1 },
  ];
  // Weg C (K3-F): ohne Druckbelüftung und Sprinkler nur Elektro und nasse Steigleitung in der Schachtspalte
  const shafts = splitShafts(rect(tvX1 + W, yL0, fX0 - W, yL1), wegC ? SHAFT_USES_A.length : SHAFT_USES.length);
  return {
    w,
    d: dCore + flurDepth,
    stair,
    lift: rect(fX0, yB1 - fd, fX1, yB1),
    landing: rect(0, dCore, w, dCore + flurDepth),
    shafts,
    parts: { variant: wegC ? 'K3-F' : 'K2-F2', lobbies, lift2: rect(aX0, yB1 - ad, aX1, yB1), technik: [], doors, shaftUses: wegC ? [...SHAFT_USES_A] : [...SHAFT_USES] },
  };
}

/**
 * K2-T1 im Kernrahmen (Plan Dok. 79): S Treppenraum (liegend) + Technik, gemeinsamer Vorraum über die ganze Breite,
 * N Schächte + Feuerwehraufzug + zweiter Aufzug; Flurtür an der Stirnseite O, davor das Podest (Flurstreifen über die
 * ganze Kerntiefe – Ring oder Stich um den Kern ist Paket G3).
 */
export function k2Tief(st: HochhausStair, law: HochhausLaw, flurDepth: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const dist = mm(law.stairDoorDistance);
  const distF = mm(law.fireLiftDoorToCorridorDoor);
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const [fw, fd] = HH_CORE.fireLiftInner;
  const [aw, ad] = HH_CORE.liftInner;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const ld = HH_CORE.lobbyDepthTief;
  const yS1 = W + sw;
  const yL0 = yS1 + W;
  const yL1 = yL0 + ld;
  const yN0 = yL1 + W;
  const dCore = yN0 + Math.max(fd, ad) + W;
  const yBot = yS1 + W / 2;
  const yTop = yL1 + W / 2;
  const dy = ld; // lichter Abstand der Türzargen = Vorraumtiefe
  // Treppentür am Geschosspodest (linkes Ende), Fahrschachttür FwA so weit rechts, dass 3 m erreicht sind
  const tDoor = hseg(yBot, W + ins, W + ins + D.treppe);
  const fX0 = up(tDoor.b.x + dxFor(dist, dy) - 200);
  const fX1 = fX0 + fw;
  const aX0 = fX1 + W;
  const aX1 = aX0 + aw;
  const fDoor = hseg(yTop, fX0 + 200, fX0 + 200 + D.fwa);
  // Flurtür an der Stirnseite O im unteren Teil des Vorraums; Kernbreite, bis die Abstände reichen
  const cY0 = yL0 + 75;
  const cY1 = cY0 + D.flur;
  // Zargen an den Vorraumseiten: Fahrschachttür an der Oberkante (yL1), Flurtür an der Ostseite (Innenkante der Ostwand)
  const xFace = Math.max(
    fDoor.b.x + dxFor(distF, yL1 - cY1),
    aX1,
    tDoor.b.x + dxFor(dist, Math.max(0, cY0 - yL0)),
  );
  const wCore = Math.max(up(xFace + W), up(W + sl + W + HH_CORE.technikMin + W));
  const xAxisE = wCore - W / 2;
  const lobbies: HochhausCoreLobby[] = [{ rect: rect(W, yL0, wCore - W, yL1), stair: true, fireLift: true }];
  const doors: HochhausCoreDoor[] = [
    { id: 'T', kind: 'treppe', seg: tDoor, lobby: 0 },
    { id: 'F', kind: 'fwa', seg: fDoor, lobby: 0 },
    { id: 'A', kind: 'aufzug', seg: hseg(yTop, Math.round((aX0 + aX1 - D.aufzug) / 2), Math.round((aX0 + aX1 + D.aufzug) / 2)), lobby: 0 },
    { id: 'C', kind: 'flur', seg: vseg(xAxisE, cY0, cY1), lobby: 0 },
  ];
  return {
    w: wCore + flurDepth,
    d: dCore,
    stair: rect(W, W, W + sl, yS1),
    lift: rect(fX0, yN0, fX1, yN0 + fd),
    landing: rect(wCore, 0, wCore + flurDepth, dCore),
    shafts: splitShafts(rect(W, yN0, fX0 - W, dCore - W)),
    parts: { variant: 'K2-T1', lobbies, lift2: rect(aX0, yN0, aX1, yN0 + ad), technik: [rect(W + sl + W, W, wCore - W, yS1)], doors, shaftUses: [...SHAFT_USES] },
  };
}

/**
 * K1-G (Dok. 79, Weg A ohne Sprinkler) am Laubengang: die Galerie ist der offene Gang (Nr. 4.2.7) und zugleich das Podest
 * (y 0 … gw, Fassadenseite S). Dahinter im Baukörper, von links: Sicherheitstreppenraum (stehend, Fenster zum offenen Gang),
 * Vorraum mit zweitem Aufzug (Nr. 7.1.2), Feuerwehraufzug mit Fahrschachttür unmittelbar zum offenen Gang (Nr. 6.1.1.4 Satz 3:
 * kein Vorraum, keine Druckbelüftung). Treppenraumtür am rechten Ende des Treppenraums: zur Tür der linken Nachbarwohnung bleibt
 * die Breite des Treppenraums, zur Vorraumtür rechts mindestens 1,50 m (Nr. 4.2.7 Nr. 1, lichter Zargenabstand).
 */
export function k1Gang(st: HochhausStair, gw: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const [fw, fd] = HH_CORE.fireLiftInner;
  const [aw, ad] = HH_CORE.liftInner;
  const [vw, vd] = HH_CORE.lift2Lobby;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const y0 = gw + W;
  // Türen zum Gang an der Gangseite der Kernwand (Rand des Galeriestreifens): dort steht die Wand Kern | Galerie (walls.ts) und
  // dort wird der lichte Zargenabstand am Gang gemessen
  const yAx = gw;
  const xs0 = W;
  const xs1 = xs0 + sw;
  const xv0 = xs1 + W;
  const xv1 = xv0 + Math.max(vw, aw);
  const xf0 = xv1 + W;
  const xf1 = xf0 + fw;
  const w = up(xf1 + W);
  const inner = Math.max(sl, fd, vd + W + ad);
  const d = up(y0 + inner + W);
  const yIn = d - W; // Innenkante der Rückwand
  const tDoor = hseg(yAx, xs1 - ins - D.treppe, xs1 - ins);
  // Vorraumtür so weit rechts, dass zur Treppenraumtür 1,50 m bleiben; mindestens am rechten Ende des Vorraums
  const vDoorX0 = Math.max(xv1 - ins - HH_CORE.lift2LobbyDoor, tDoor.b.x + HH_CORE.gangDoorDistance);
  const vRect = rect(xv0, y0, xv1, y0 + vd);
  const lift2 = rect(xv0, y0 + vd + W, xv0 + aw, y0 + vd + W + ad);
  const fLift = rect(xf0, y0, xf1, y0 + fd);
  const lobbies: HochhausCoreLobby[] = [
    { rect: rect(0, 0, w, gw), stair: true, fireLift: true, open: true },
    { rect: vRect, stair: false, fireLift: false },
  ];
  const doors: HochhausCoreDoor[] = [
    { id: 'T', kind: 'treppe', seg: tDoor, lobby: 0 },
    { id: 'F', kind: 'fwa', seg: hseg(yAx, xf0 + 200, xf0 + 200 + D.fwa), lobby: 0 },
    { id: 'C', kind: 'flur', seg: hseg(yAx, vDoorX0, vDoorX0 + HH_CORE.lift2LobbyDoor), lobby: 1, onGang: true },
    { id: 'A', kind: 'aufzug', seg: hseg(y0 + vd + W / 2, Math.round((lift2.x0 + lift2.x1 - D.aufzug) / 2), Math.round((lift2.x0 + lift2.x1 + D.aufzug) / 2)), lobby: 1 },
  ];
  // Schächte hinter den Aufzügen (Elektro, Steigleitung), wo Tiefe bleibt
  const shafts: Rect[] = [];
  const uses: HochhausCoreParts['shaftUses'] = [];
  if (yIn - (fLift.y1 + W) >= HH_CORE.shaftBehindMin) { shafts.push(rect(xf0, fLift.y1 + W, xf1, yIn)); uses.push(SHAFT_USES_A[0]); }
  if (yIn - (lift2.y1 + W) >= HH_CORE.shaftBehindMin) { shafts.push(rect(xv0, lift2.y1 + W, xv1, yIn)); uses.push(SHAFT_USES_A[1]); }
  return {
    w,
    d,
    stair: rect(xs0, y0, xs1, y0 + sl),
    lift: fLift,
    landing: rect(0, 0, w, gw),
    shafts,
    parts: { variant: 'K1-G', lobbies, lift2, technik: [], doors, shaftUses: uses },
  };
}

/**
 * K1-M (Dok. 81 §11, Weg A ohne Sprinkler) im Nordband des Mittelgangs: der offene Gang ist eine Nische an der Fassade, die
 * Längsseite bündig mit ihr (y 0 … gw, Fassadenseite S; Nr. 4.2.7 Nr. 2 – Türabstand am Gang 3,00 m). Dahinter, von links:
 * Sicherheitstreppenraum (liegend, Treppenraumtür am linken Ende zum Gang, feste Verglasung zum Gang), Durchgang vom Mittelgang
 * zum offenen Gang (Stück des notwendigen Flurs, Stichflure ≤ 15 m führen zu ihm, Nr. 4.3.3 Satz 2), Feuerwehraufzug mit
 * Fahrschachttür zum Gang (Nr. 6.1.1.4 Satz 3). Hinter der Treppe zweiter Aufzug mit Vorraum zum Mittelgang (Nr. 7.1.2);
 * hinter dem Feuerwehraufzug Elektro und Steigleitung. Der Kern endet am Mittelgang (kein eigener Flurstreifen).
 */
export function k1Mittel(st: HochhausStair, gw: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const [fw, fd] = HH_CORE.fireLiftInner;
  const [aw, ad] = HH_CORE.liftInner;
  const [vw, vd] = HH_CORE.lift2Lobby;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const pw = HH_CORE.passageWidth;
  const y0 = gw + W;
  const yAx = gw;
  // der zweite Aufzug steht quer hinter der Treppe (Tür zur Seite des Vorraums): Schacht ad längs, aw tief
  const xs0 = W;
  const xs1 = xs0 + Math.max(sl, ad + W + vw);
  const xp0 = xs1 + W;
  const xp1 = xp0 + pw;
  const xf0 = xp1 + W;
  const xf1 = xf0 + fw;
  const w = up(xf1 + W);
  const yB0 = y0 + sw + W;
  const yIn = Math.max(yB0 + Math.max(aw, vd), y0 + fd + W + HH_CORE.shaftBehindMin);
  const d = up(yIn + W);
  const yBack = d - W / 2; // Wandachse Kern | Mittelgang
  const tDoor = hseg(yAx, xs0 + ins, xs0 + ins + D.treppe);
  // Fahrschachttür und Durchgangstür am Gang mindestens 3,00 m (lichter Zargenabstand) von der Treppenraumtür
  const dist = HH_CORE.gangDoorDistanceRecessed;
  const pDoorX0 = Math.max(xp0 + Math.round((pw - D.flur) / 2), tDoor.b.x + dist);
  const fDoorX0 = Math.max(xf0 + 200, tDoor.b.x + dist);
  const lift2 = rect(xs0, yB0, xs0 + ad, yB0 + aw);
  const vRect = rect(lift2.x1 + W, yB0, xs1, yIn);
  const pRect = rect(xp0, y0, xp1, yIn);
  const fLift = rect(xf0, y0, xf1, y0 + fd);
  const lobbies: HochhausCoreLobby[] = [
    { rect: rect(0, 0, w, gw), stair: true, fireLift: true, open: true, recessed: true },
    { rect: vRect, stair: false, fireLift: false },
    { rect: pRect, stair: false, fireLift: false, passage: true },
  ];
  const doors: HochhausCoreDoor[] = [
    { id: 'T', kind: 'treppe', seg: tDoor, lobby: 0 },
    { id: 'F', kind: 'fwa', seg: hseg(yAx, fDoorX0, fDoorX0 + D.fwa), lobby: 0 },
    { id: 'G', kind: 'flur', seg: hseg(yAx, pDoorX0, pDoorX0 + D.flur), lobby: 2, onGang: true },
    { id: 'C', kind: 'flur', seg: hseg(yBack, xp0 + Math.round((pw - D.flur) / 2), xp0 + Math.round((pw + D.flur) / 2)), lobby: 2 },
    { id: 'C2', kind: 'flur', seg: hseg(yBack, vRect.x1 - ins - HH_CORE.lift2LobbyDoor, vRect.x1 - ins), lobby: 1 },
    { id: 'A', kind: 'aufzug', seg: vseg(lift2.x1 + W / 2, Math.round((lift2.y0 + lift2.y1 - D.aufzug) / 2), Math.round((lift2.y0 + lift2.y1 + D.aufzug) / 2)), lobby: 1 },
  ];
  const shafts: Rect[] = [];
  const uses: HochhausCoreParts['shaftUses'] = [];
  const sy0 = fLift.y1 + W;
  if (yIn - sy0 >= HH_CORE.shaftBehindMin) {
    // Elektro und Steigleitung nebeneinander hinter dem Feuerwehraufzug (Trennwand 100 mm)
    const half = Math.floor((xf1 - xf0 - SHAFT_SEP) / 2);
    shafts.push(rect(xf0, sy0, xf0 + half, yIn), rect(xf0 + half + SHAFT_SEP, sy0, xf1, yIn));
    uses.push(...SHAFT_USES_A);
  }
  return {
    w,
    d,
    stair: rect(xs0, y0, xs1, y0 + sw),
    lift: fLift,
    landing: rect(0, 0, w, gw),
    shafts,
    parts: { variant: 'K1-M', lobbies, lift2, technik: [], doors, shaftUses: uses },
  };
}

/**
 * Dok. 78 § 4.4 K3, Weg C (zwei notwendige Treppenräume bis 30 m, Nr. 4.2.3 Satz 2): der zweite Treppenraum ohne Aufzüge –
 * der linke Teil von K2-F2. Treppenraum ohne Fenster (innen im Nordband) mit Vorraum, Türabstand 3 m (Nr. 4.2.9), daneben die
 * nasse Steigleitung für den Wandhydranten am Treppenraum (Nr. 6.3.2.1). Gleiche Tiefe wie K3-F, damit beide Kerne im Nordband
 * an derselben Flurkante enden. Engine-Gegenstück: coreDepth.ts hochhausCore('treppe').
 */
export function k3Treppe(st: HochhausStair, law: HochhausLaw, flurDepth: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const dist = mm(law.stairDoorDistance);
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const [, fd] = HH_CORE.fireLiftInner;
  const [, ad] = HH_CORE.liftInner;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const ld = HH_CORE.lobbyDepthFlach;
  // Kernblock so tief wie bei K3-F (dort bestimmt der Feuerwehraufzug die Tiefe)
  const blockD = Math.max(sw, fd, ad);
  const yB0 = W;
  const yL0 = W + blockD + W;
  const yL1 = yL0 + ld;
  const dCore = yL1 + W;
  const yInner = W + blockD + W / 2;
  const yOuter = yL1 + W / 2;
  const tvLen = up(ins + D.treppe + dxFor(dist, ld) + D.flur + ins);
  const tvX0 = W;
  const tvX1 = W + tvLen;
  const stairX1 = W + Math.max(sl, tvLen + W + HH_CORE.shaftMin);
  const w = stairX1 + W;
  const lobbies: HochhausCoreLobby[] = [{ rect: rect(tvX0, yL0, tvX1, yL1), stair: true, fireLift: false }];
  const doors: HochhausCoreDoor[] = [
    { id: 'T', kind: 'treppe', seg: hseg(yInner, tvX0 + ins, tvX0 + ins + D.treppe), lobby: 0 },
    { id: 'C1', kind: 'flur', seg: hseg(yOuter, tvX1 - ins - D.flur, tvX1 - ins), lobby: 0 },
  ];
  return {
    w,
    d: dCore + flurDepth,
    stair: rect(W, yB0, stairX1, yB0 + sw),
    landing: rect(0, dCore, w, dCore + flurDepth),
    shafts: [rect(tvX1 + W, yL0, stairX1, yL1)],
    parts: { variant: 'K3-T', lobbies, technik: [], doors, shaftUses: ['steigleitung'] },
  };
}

/** Dok. 81 §22: Trennwand zwischen den beiden Läufen des Scherentreppenhauses (feuerbeständig, Annahme 0,20 m) */
export const HH_SCISSOR_SEP = 200;
/** Dok. 81 §22: Vorraum des Feuerwehraufzugs im Kern K3-S, licht tief (Krankentrage vor dem Fahrkorb, wie K2-T1) */
const HH_SCISSOR_LOBBY = 2000;

/**
 * Dok. 81 §22, Weg C im Punkthaus: Kern K3-S mit Scherentreppenhaus – zwei notwendige Treppenräume als einläufige, gegenläufige Treppen
 * in einem Schacht (Trennwand dazwischen), je Geschoss ein Podest an jedem Schachtende; die Tür des einen Treppenraums liegt an der
 * einen, die des anderen an der anderen Stirnseite des Kerns, unmittelbar am notwendigen Flur (Nr. 4.2.9 verlangt Vorräume nur vor
 * innenliegenden Sicherheitstreppenräumen – Annahme, mit dem Prüfer zu klären). Davor die Aufzugsgruppe mit dem Vorraum des
 * Feuerwehraufzugs (Nr. 6.1.1.4, 6.1.3; mindestens 6 m², Fahrschachttür → Flurtür 3 m), Schächte für Elektro und nasse Steigleitung.
 * y: Schacht (hinten, S) | Aufzüge und Schächte | Vorraum | Flurstreifen (Podest des Bausteins). Engine: coreDepth.ts hochhausCore('schere').
 */
export function k3Schere(st: HochhausStair, law: HochhausLaw, flurDepth: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const fwq = st.flightWidth;
  const distF = mm(law.fireLiftDoorToCorridorDoor);
  const [fw, fd] = HH_CORE.fireLiftInner;
  const [aw, ad] = HH_CORE.liftInner;
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const risers = st.risers ?? 18;
  const tread = st.tread ?? 280;
  // einläufig über das ganze Geschoss: risers − 1 Auftritte, Geschosspodest an beiden Enden
  const ls = HH_CORE.landing + (risers - 1) * tread + HH_CORE.landing;
  const sw = 2 * fwq + HH_SCISSOR_SEP;
  // Aufzugsreihe: Feuerwehraufzug, zweiter Aufzug, zwei Schächte (Elektro, Steigleitung) je 1,0 m
  const rowMin = W + fw + W + aw + W + HH_CORE.shaftMin + SHAFT_SEP + HH_CORE.shaftMin + W;
  const w = up(Math.max(W + ls + W, rowMin));
  const yS0 = W;
  const yS1 = yS0 + sw;
  const yR0 = yS1 + W;
  const yR1 = yR0 + Math.max(fd, ad);
  const yV0 = yR1 + W;
  const yV1 = yV0 + HH_SCISSOR_LOBBY;
  const dCore = up(yV1 + W);
  const yV1e = dCore - W;
  const fX0 = W;
  const fX1 = fX0 + fw;
  const aX0 = fX1 + W;
  const aX1 = aX0 + aw;
  const zX0 = aX1 + W;
  const shZone = rect(zX0, yR0, Math.min(w - W, zX0 + 2 * HH_CORE.shaftMin + SHAFT_SEP), yR1);
  const tech = w - W - shZone.x1 - W >= 1000 ? [rect(shZone.x1 + W, yR0, w - W, yR1)] : [];
  const yInner = yR1 + W / 2;
  const yOuter = dCore - W / 2;
  const fDoor = hseg(yInner, fX0 + 200, fX0 + 200 + D.fwa);
  // Flurtür des Vorraums am rechten Ende: lichter Abstand zur Fahrschachttür mindestens distF
  const cX0 = Math.max(fDoor.b.x + dxFor(distF, yV1e - yV0), aX1 - D.flur);
  const cX1 = Math.min(w - W - ins, Math.max(cX0 + D.flur, w - W - ins));
  const sy = Math.round((yS0 + yS1 - D.treppe) / 2);
  const lobbies: HochhausCoreLobby[] = [{ rect: rect(W, yV0, w - W, yV1e), stair: false, fireLift: true }];
  const doors: HochhausCoreDoor[] = [
    // Treppenraumtüren unmittelbar am Flur (lobby −1): Stirnseiten des Schachts
    { id: 'T1', kind: 'treppe', seg: vseg(W / 2, sy, sy + D.treppe), lobby: -1 },
    { id: 'T2', kind: 'treppe', seg: vseg(w - W / 2, sy, sy + D.treppe), lobby: -1 },
    { id: 'F', kind: 'fwa', seg: fDoor, lobby: 0 },
    { id: 'A', kind: 'aufzug', seg: hseg(yInner, Math.round((aX0 + aX1 - D.aufzug) / 2), Math.round((aX0 + aX1 + D.aufzug) / 2)), lobby: 0 },
    { id: 'C', kind: 'flur', seg: hseg(yOuter, cX1 - D.flur, cX1), lobby: 0 },
  ];
  return {
    w,
    d: dCore + flurDepth,
    stair: rect(W, yS0, w - W, yS1),
    lift: rect(fX0, yR1 - fd, fX1, yR1),
    landing: rect(0, dCore, w, dCore + flurDepth),
    shafts: splitShafts(shZone, SHAFT_USES_A.length),
    parts: { variant: 'K3-S', lobbies, lift2: rect(aX0, yR1 - ad, aX1, yR1), technik: tech, doors, shaftUses: [...SHAFT_USES_A] },
  };
}

/**
 * Dok. 81 §18, Weg C am Laubengang: der zweite Treppenraum ohne Aufzüge an der Galerie (offener Gang, y 0 … gw). Dahinter von links:
 * notwendiger Treppenraum (stehend, Tür und Fenster zum offenen Gang – im Freien, daher ohne Vorraum, Nr. 4.2.9 gilt für Treppenräume
 * ohne Fenster), daneben der Schacht der nassen Steigleitung (Wandhydrant am Treppenraum, Nr. 6.3.2.1). Der Kern mit Aufzugsgruppe ist
 * K1-G (Feuerwehraufzug am offenen Gang). Engine-Gegenstück: coreDepth.ts hochhausCore('gangTreppe').
 */
export function k3Gang(st: HochhausStair, gw: Mm): HochhausCoreGeometry {
  const W = st.wall;
  const { len: sl, wid: sw } = hochhausStairRoom(st);
  const D = HH_CORE.door;
  const ins = HH_CORE.doorInset;
  const y0 = gw + W;
  const xs0 = W;
  const xs1 = xs0 + sw;
  const xh0 = xs1 + W;
  const xh1 = xh0 + HH_CORE.shaftMin;
  const w = up(xh1 + W);
  const d = up(y0 + sl + W);
  const lobbies: HochhausCoreLobby[] = [{ rect: rect(0, 0, w, gw), stair: true, fireLift: false, open: true }];
  const doors: HochhausCoreDoor[] = [{ id: 'T', kind: 'treppe', seg: hseg(gw, xs1 - ins - D.treppe, xs1 - ins), lobby: 0 }];
  return {
    w,
    d,
    stair: rect(xs0, y0, xs1, y0 + sl),
    landing: rect(0, 0, w, gw),
    shafts: [rect(xh0, y0, xh1, d - W)],
    parts: { variant: 'K3-GT', lobbies, technik: [], doors, shaftUses: ['steigleitung'] },
  };
}

/**
 * Weg C (Dok. 81 Phase G): Rauchschutztür im Flur zwischen zwei Hochhauskernen mit eigenem Treppenraum – in der Mitte zwischen den
 * Kernen (Zeichnung drawModel.ts rauchschutzPrims). Lage längs des Flurs (mm) oder null.
 */
export function smokeDoorAt(space: CirculationSpace, cores: readonly CoreLayout[]): number | null {
  const gap = (a: Rect, b: Rect): number => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  const pair = cores.filter((c) => !!c.hochhaus && !c.placement.baustein.hochhaus?.lobbies.some((l) => l.open) && gap(c.placement.rect, space.rect) <= 400);
  if (pair.length !== 2) return null;
  const r = space.rect;
  const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
  const iv = pair.map((c) => (horiz ? [c.placement.rect.x0, c.placement.rect.x1] : [c.placement.rect.y0, c.placement.rect.y1]) as [number, number]).sort((a, b) => a[0] - b[0]);
  return Math.round((iv[0]![1] + iv[1]![0]) / 2);
}

/**
 * Mittelflur mit einem Treppenkern (Nutzer 18.12.2026, Flur bis an beide Giebel): ist der Flur länger als ein Rauchabschnitt, sitzt je
 * eine Rauchschutztür (rauchdicht, selbstschließend) beiderseits des Kerns an seinen Kanten – jeder Abschnitt führt zum Treppenraum
 * (SächsBO § 36 Abs. 3). Lagen längs des Flurs (mm), innerhalb des Flurs; leer ohne angrenzenden Kern oder mit Hochhauskern-Paar.
 */
export function smokeDoorsBesideCore(space: CirculationSpace, cores: readonly CoreLayout[]): number[] {
  const gap = (a: Rect, b: Rect): number => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));
  const r = space.rect;
  const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
  const lo = horiz ? r.x0 : r.y0;
  const hi = horiz ? r.x1 : r.y1;
  const at = cores.filter((c) => !c.hochhaus && gap(c.placement.rect, r) <= 400);
  if (at.length !== 1) return [];
  const c = at[0]!.placement.rect;
  const a = horiz ? c.x0 : c.y0;
  const b = horiz ? c.x1 : c.y1;
  return [a, b].filter((m) => m > lo + 1000 && m < hi - 1000);
}

/** längster Rauchabschnitt eines Flurs, geteilt an den Türen `doors` (mm) */
export function longestSection(space: CirculationSpace, doors: readonly number[]): number {
  const r = space.rect;
  const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
  const cuts = [horiz ? r.x0 : r.y0, ...[...doors].sort((x, y) => x - y), horiz ? r.x1 : r.y1];
  let m = 0;
  for (let i = 1; i < cuts.length; i++) m = Math.max(m, cuts[i]! - cuts[i - 1]!);
  return m;
}

/** Rauchschutztür quer in einem Flurstück: Stück, Lage des Stücks (waagrecht = Lauf in x) und Stelle `m` entlang des Laufs */
export interface RingSmokeDoor {
  rect: Rect;
  horiz: boolean;
  m: number;
}

/**
 * Dok. 81 §22, Weg C im Punkthaus: Flurring um den Kern K3-S mit Scherentreppenhaus. Zwei Rauchschutztüren teilen den Ring in zwei
 * Rauchabschnitte mit je einem Treppenraum. Leer ohne diesen Ring.
 */
export function ringSmokeDoors(circulation: readonly CirculationSpace[], cores: readonly CoreLayout[]): RingSmokeDoor[] {
  const hh = cores.filter((c) => !!c.hochhaus);
  // Dok. 81 §22: Scherentreppenhaus K3-S im Ring – die Treppenraumtüren liegen an den beiden Seitenstreifen; je eine Rauchschutztür in der
  // Mitte des Kernflurs und des gegenüberliegenden Flurstücks teilt den Ring in zwei Hälften mit je einem Treppenraum
  const ks = hh.length === 1 && hh[0]!.placement.baustein.hochhaus?.variant === 'K3-S' ? hh[0]! : null;
  if (ks) {
    const kl = circulation.find((x) => x.kind === 'LANDING' && x.coreId === ks.id)?.rect;
    const strips = circulation.filter((x) => x.kind === 'CORRIDOR').map((x) => x.rect);
    if (!kl || strips.length < 3) return [];
    const kH = kl.x1 - kl.x0 >= kl.y1 - kl.y0;
    // gegenüberliegendes Flurstück: parallel zum Kernflur, am weitesten entfernt
    const par = strips.filter((q) => (q.x1 - q.x0 >= q.y1 - q.y0) === kH);
    const lc = { x: (kl.x0 + kl.x1) / 2, y: (kl.y0 + kl.y1) / 2 };
    const opp = [...par].sort((a, b) => Math.hypot((b.x0 + b.x1) / 2 - lc.x, (b.y0 + b.y1) / 2 - lc.y) - Math.hypot((a.x0 + a.x1) / 2 - lc.x, (a.y0 + a.y1) / 2 - lc.y))[0];
    if (!opp) return [];
    const m = Math.round(kH ? lc.x : lc.y);
    return [{ rect: kl, horiz: kH, m }, { rect: opp, horiz: kH, m }];
  }
  return [];
}

export interface HochhausCoreFinding {
  rule: string;
  ok: boolean;
  message_de: string;
}

const area = (r: Rect): number => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
const fmM = (v: number): string => (v / 1000).toFixed(2).replace('.', ',');

/** Prüft einen Hochhauskern gegen die Kernregeln der Stufe K (Dok. 78 § 5.2, 5.4). */
export function checkHochhausCore(cb: CoreBaustein, P: ProfileView): HochhausCoreFinding[] {
  const hh = cb.hochhaus;
  if (!hh) return [];
  const law = P.get('law.hochhaus');
  const out: HochhausCoreFinding[] = [];
  const dist = mm(law.stairDoorDistance);
  const distF = mm(law.fireLiftDoorToCorridorDoor);
  const doorsOf = (i: number): HochhausCoreDoor[] => hh.doors.filter((d) => d.lobby === i);
  // lichter Abstand der Türzargen: Tür auf die Vorraumseite ihrer Wand gelegt (Wandachse ± halbe Wandstärke)
  const face = (d: HochhausCoreDoor): Segment => {
    const r = hh.lobbies[d.lobby]?.rect;
    if (!r) return d.seg;
    const horiz = d.seg.a.y === d.seg.b.y;
    if (horiz) {
      const y = Math.abs(d.seg.a.y - r.y0) <= Math.abs(d.seg.a.y - r.y1) ? r.y0 : r.y1;
      return { a: { x: d.seg.a.x, y }, b: { x: d.seg.b.x, y } };
    }
    const x = Math.abs(d.seg.a.x - r.x0) <= Math.abs(d.seg.a.x - r.x1) ? r.x0 : r.x1;
    return { a: { x, y: d.seg.a.y }, b: { x, y: d.seg.b.y } };
  };
  const stairLobby = hh.lobbies.findIndex((l) => l.stair);
  const gang = stairLobby >= 0 && !!hh.lobbies[stairLobby]?.open;
  out.push({
    rule: 'HH-VORRAUM',
    ok: stairLobby >= 0,
    message_de: gang ? (hh.variant === 'K3-GT' ? 'Treppenraum mit Tür und Fenster zum offenen Gang (im Freien), ohne Vorraum (Nr. 4.2.9).' : 'Sicherheitstreppenraum am offenen Gang (Nr. 4.2.7), ohne Vorraum und Druckbelüftung.') : stairLobby >= 0 ? (hh.variant === 'K3-F' || hh.variant === 'K3-T' ? 'Vorraum vor dem notwendigen Treppenraum ohne Fenster vorhanden (Nr. 4.2.9).' : 'Vorraum vor dem Sicherheitstreppenraum vorhanden.') : 'Kein Vorraum vor dem Treppenraum.',
  });
  // Öffnungen des Treppenraums nur zum Vorraum bzw. offenen Gang: jede Treppenraumtür liegt an einem solchen
  const tDoors = hh.doors.filter((d) => d.kind === 'treppe');
  const tOk = tDoors.length > 0 && tDoors.every((d) => hh.lobbies[d.lobby]?.stair);
  out.push({ rule: 'HH-STR-OEFFNUNG', ok: tOk, message_de: tOk ? (gang ? 'Treppenraum öffnet sich nur zum offenen Gang.' : 'Treppenraum öffnet sich nur zum Vorraum.') : 'Treppenraumtür ohne Vorraum.' });
  // Türabstand: Treppenraumtür zu jeder anderen Tür im Vorraum; am offenen Gang 1,50 m zu jeder Tür am Gang (Nr. 4.2.7 Nr. 1)
  for (const t of tDoors) {
    const open = !!hh.lobbies[t.lobby]?.open;
    const need = open ? (hh.lobbies[t.lobby]?.recessed ? HH_CORE.gangDoorDistanceRecessed : HH_CORE.gangDoorDistance) : dist;
    const others = open ? hh.doors.filter((o) => o.lobby === t.lobby || o.onGang) : doorsOf(t.lobby);
    for (const o of others) {
      if (o === t) continue;
      const v = open ? segDist(t.seg, o.seg) : segDist(face(t), face(o));
      out.push({ rule: 'HH-TUERABSTAND', ok: v >= need - 1, message_de: `Tür ${t.id} → ${o.id}${open ? ' am offenen Gang' : ''}: ${fmM(v)} m (mindestens ${fmM(need)} m${open ? `, Nr. 4.2.7 Nr. ${need > HH_CORE.gangDoorDistance ? 2 : 1}` : ''}).` });
    }
  }
  if (gang) {
    const gw = hh.lobbies[stairLobby]!.rect;
    const width = Math.min(gw.x1 - gw.x0, gw.y1 - gw.y0);
    out.push({ rule: 'HH-OFFENER-GANG-BREITE', ok: width <= HH_CORE.gangMaxWidth + 1, message_de: `Offener Gang ${fmM(width)} m breit (höchstens ${fmM(HH_CORE.gangMaxWidth)} m).` });
  }
  // Weg C, K3-T: der zweite Treppenraum hat keine Aufzüge – Feuerwehraufzug und zweiter Aufzug liegen am Kern K3-F (dort geprüft)
  if (hh.variant === 'K3-T' || hh.variant === 'K3-GT') {
    const wOk = cb.flightWidth >= mm(law.escapeRouteWidth);
    out.push({ rule: 'HH-AUFZUG-TR', ok: true, message_de: `Treppenraum ohne Aufzüge; Feuerwehraufzug und zweiter Aufzug am anderen Treppenraum (${hh.variant === 'K3-GT' ? 'K1-G' : 'K3-F'}).` });
    out.push({ rule: 'HH-RW-BREITE', ok: wOk, message_de: `Laufbreite ${fmM(cb.flightWidth)} m (mindestens ${fmM(mm(law.escapeRouteWidth))} m).` });
    return out;
  }
  // Feuerwehraufzug: eigener Schacht mit Krankentragen-Kabine, Vorraum ≥ 6 m², Fahrschachttür zur Flurtür ≥ 3 m
  const fDoors = hh.doors.filter((d) => d.kind === 'fwa');
  out.push({ rule: 'HH-FWA', ok: !!cb.lift && fDoors.length > 0, message_de: cb.lift ? 'Feuerwehraufzug im eigenen Schacht.' : 'Kein Feuerwehraufzug.' });
  const car = cb.liftCar ? [...cb.liftCar].sort((a, b) => a - b) : null;
  const need = law.fireLiftCar.map((v) => mm(v)).sort((a, b) => a - b);
  const carOk = !!car && car[0]! >= need[0]! && car[1]! >= need[1]!;
  out.push({ rule: 'HH-FWA-KABINE', ok: carOk, message_de: car ? `Fahrkorb ${fmM(car[0]!)} × ${fmM(car[1]!)} m (mindestens ${fmM(need[0]!)} × ${fmM(need[1]!)} m).` : 'Fahrkorb unbekannt.' });
  for (const f of fDoors) {
    const lob = hh.lobbies[f.lobby];
    if (lob?.open) {
      out.push({ rule: 'HH-FWA-VORRAUM', ok: true, message_de: 'Fahrschachttür des Feuerwehraufzugs am offenen Gang – kein Vorraum nötig (Nr. 6.1.1.4 Satz 3).' });
      continue;
    }
    const a = lob ? area(lob.rect) : 0;
    const minA = law.fireLiftLobbyMinArea;
    out.push({ rule: 'HH-FWA-VORRAUM', ok: a >= minA - 1e-6, message_de: `Vorraum des Feuerwehraufzugs ${a.toFixed(2).replace('.', ',')} m² (mindestens ${minA} m²).` });
    for (const c of doorsOf(f.lobby).filter((d) => d.kind === 'flur')) {
      const v = segDist(face(f), face(c));
      out.push({ rule: 'HH-FWA-VORRAUM', ok: v >= distF - 1, message_de: `Fahrschachttür ${f.id} → Flurtür ${c.id}: ${fmM(v)} m (mindestens ${fmM(distF)} m).` });
    }
  }
  // gemeinsamer Vorraum von Treppe und Feuerwehraufzug nur, wo das Land ihn kennt (bis 60 m)
  const shared = hh.lobbies.some((l) => l.stair && l.fireLift && !l.open);
  out.push({
    rule: 'HH-VORRAUM-GEMEINSAM',
    ok: !shared || law.sharedLobbyUpTo60m,
    message_de: !shared ? (gang ? 'Treppe und Feuerwehraufzug am offenen Gang, kein gemeinsamer Vorraum.' : 'Getrennte Vorräume für Treppe und Feuerwehraufzug.') : law.sharedLobbyUpTo60m ? 'Gemeinsamer Vorraum von Treppe und Feuerwehraufzug (zulässig bis 60 m).' : 'Gemeinsamer Vorraum ist nach dieser Richtlinie nicht vorgesehen.',
  });
  // zwei Aufzüge, Vorraum vor jeder Fahrschachttür, kein Aufzug im Treppenraum
  const nLifts = (cb.lift ? 1 : 0) + (hh.lift2 ? 1 : 0);
  out.push({ rule: 'HH-AUFZUG-2', ok: nLifts >= law.liftsPerStorey, message_de: `${nLifts} Aufzüge je Geschoss (mindestens ${law.liftsPerStorey}).` });
  const liftDoors = hh.doors.filter((d) => d.kind === 'fwa' || d.kind === 'aufzug');
  const vOk = liftDoors.length === nLifts && liftDoors.every((d) => !!hh.lobbies[d.lobby]);
  out.push({ rule: 'HH-AUFZUG-VORRAUM', ok: vOk, message_de: vOk ? (gang ? 'Zweiter Aufzug mit Vorraum, Feuerwehraufzug am offenen Gang.' : 'Jede Fahrschachttür liegt an einem Vorraum.') : 'Fahrschachttür ohne Vorraum.' });
  const inStair = [cb.lift, hh.lift2].some((l) => !!l && l.x0 < cb.stair.x1 && cb.stair.x0 < l.x1 && l.y0 < cb.stair.y1 && cb.stair.y0 < l.y1);
  out.push({ rule: 'HH-AUFZUG-TR', ok: !inStair, message_de: inStair ? 'Aufzug liegt im Treppenraum.' : 'Kein Aufzug im Treppenraum.' });
  // lichte Breite der Treppe
  const wOk = cb.flightWidth >= mm(law.escapeRouteWidth);
  out.push({ rule: 'HH-RW-BREITE', ok: wOk, message_de: `Laufbreite ${fmM(cb.flightWidth)} m (mindestens ${fmM(mm(law.escapeRouteWidth))} m).` });
  return out;
}
