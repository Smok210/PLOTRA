/**
 * Adapter zwischen dem Baukörper-Modell der Engine (Block: Mittellinie in m, Tiefe, Geschosse – gebäudelokale
 * Koordinaten) und dem Grundrissgenerator (GenInput: rechtwinkliger Geschossumriss in mm, Fassaden-Tags, Nord).
 *
 * Blockrahmen: Ursprung im ersten Mittellinienpunkt, +x entlang des ersten Segments, +y nach links (Normale).
 * Der Umriss wird in diesem Rahmen achsparallel aufgebaut, auf das 125-mm-Raster gerundet und an (0, 0) verschoben.
 * `BlockFrame` bildet Generator-Koordinaten (Plan, mm) zurück auf gebäudelokale Meter ab.
 */
import { teilungWithRectFields } from './fieldRects';
import { validCustomPatterns } from './customPatterns';
import { UPGRADE_PATTERNS } from './upgradePatterns';
import { MAX_SKEW_DEG, rectifyBends, rectifyStaffel, rectifyTeilung, skewRoomMinScale, type SkewBend } from './skew';
import type { FacadeNoiseInput, FacadeNoiseLevel, FacadeSunInput, FacadeSunLevel, SiteHazardsInput, FacadeTag, NoiseClass, FacadeTagInput, FundingId, GenInput, MixTarget, PartyWallSpanInput, Polygon, RoomType, RulesJson, ScoreTermId, SkewJointInput, StateId, UnitTypeKey, Vec2 } from '@/model';
import { AXIS_GRID_MM, GRID_MM, LEARNED_ROOM_SCALE_MAX, LEARNED_ROOM_SCALE_MIN, MODEL_SCHEMA_VERSION } from '@/model';
import { resolveWeights, SCORE_TERM_IDS } from '@/score';
import rulesJson from '@/data/rules.json';
import { buildingToPlan, splitTeilung, teilungToAnchored, type Teilung } from './teilung';
import { union } from '@/site';
import { fugeGenInput, fugeOf, keilGenInput, keilOf } from './keil';
import { fanArmBlocks, fanArmGenInput, fanArmOf, type FanArmSpec } from './windmill';

/** Punkt in Metern (gebäudelokal, x Ost, y Nord bei Gebäudedrehung 0). */
export interface PtM { x: number; y: number }

/** Geometrie und Höhen eines Blocks, wie sie die Engine liefert (unabhängig vom Engine-Paket formuliert). */
export interface BlockGeometry {
  /** Wohnung einer Windmühle (Vieleck-Punkthaus, Dok. 69 §13, host/windmill.ts): eigene Platte, Rand auf das Vieleck gesetzt */
  fanArm?: FanArmSpec;
  /** Mittellinie in m, gebäudelokal (Block.centerline) */
  centerline: PtM[];
  /** Gebäudetiefe in m (Footprint.width) */
  width: number;
  /**
   * Tiefe je Segment der Mittellinie (Block.widths, Tiefe je Schenkel, Nutzer 14.11.2026); fehlt = `width` überall. An Knicken
   * zwischen verschieden tiefen Schenkeln schneiden sich die Versatzlinien (Gehrung) – kein Versatz in der Fassade.
   */
  widths?: number[];
  numberOfFloors: number;
  /** m */
  firstFloorHeight: number;
  /** m */
  floorHeight: number;
  /** Enden, an denen ein anderer Block anschließt (Trennwand ohne Fenster); Standard: freie Giebel */
  partyEnds?: { start?: boolean; end?: boolean };
  /**
   * Trennwand-Spannen an den Längsseiten (Paket G2, Dok. 56 §1.2): Stücke, an die ein anderer Block bzw. Teilstück stößt (Stoß-Ecke,
   * Laubengang LG-2 und Spänner). `a`/`b` liegen auf der Mittellinie (gebäudelokale m), `side` wie sideTags. Der Adapter gibt sie als
   * GenInput.partyWallSpans weiter (keine Fenster, keine Freisitze); schiefe Ecken drehen sie mit (rectifySpans).
   */
  partySpans?: PartySpan[];
  /** Fassaden-Tags je Längsseite: right = rechts der Laufrichtung (Strip y0), left = links (y1) */
  sideTags?: { right?: FacadeTag[]; left?: FacadeTag[] };
  /**
   * Lärmwerte je Seite (Regelwerk Umweltfaktoren UMW-L*): Schnittstelle für Lärmkarten der App/des Servers (Pegel in
   * dB(A), Lärmpegelbereich oder Klasse). right/left = Längsseiten wie sideTags, start/end = Stirnseiten. Eine Angabe
   * ersetzt die Lärmwirkung der Tags noisy/quiet derselben Seite; ohne Angabe gelten die Tags (Blockrand: außen laut,
   * Hof ruhig).
   */
  sideNoise?: { right?: FacadeNoiseLevel; left?: FacadeNoiseLevel; start?: FacadeNoiseLevel; end?: FacadeNoiseLevel };
  /**
   * Besonnung/Tageslicht je Seite (UMW-B5–B8, Dok. 49): aus der Sonnenrechnung des Servers, Seiten wie sideNoise. Ohne Angabe gilt
   * die Näherung EV-13 je Himmelsrichtung. `bySeg`: Werte je Mittellinien-Segment (Gebäudekoordinaten), über die Lage den
   * Umrisskanten zugeordnet (sideSunOfEdge).
   */
  sideSun?: { right?: SideSunLevel; left?: SideSunLevel; start?: SideSunLevel; end?: SideSunLevel };
  /** Standortgefahren des Grundstücks (UMW-H*, UMW-R1, UMW-S1, Dok. 49), für alle Blöcke des Gebäudes gleich */
  hazards?: SiteHazardsInput;
  /** Gebäudedrehung in Grad gegen den Uhrzeigersinn (Building.transformation.rotation), Standard 0 */
  buildingRotationDeg?: number;
  /**
   * Verankerte Teilung des Blocks (Konzept Schritt 2a), gebäude-lokale Meter. Ist sie gesetzt, erzeugt der Adapter
   * daraus {@link GenInput.fixedCores} + {@link GenInput.anchoredDivision}; fehlt sie, sucht der Generator wie bisher frei.
   */
  teilung?: Teilung;
  /**
   * Staffelgeschoss (Dok. 118, Engine staffel.ts): Kerne des Regelgeschosses, die über den zurückgesprungenen Umriss hinausragen
   * (gebäudelokale m). Der Umriss des Generators ist dann Rechteck ∪ Kerne; die Treppe läuft durch. Fassadenangaben gelten für die
   * Kanten auf den Linien des Rechtecks; die Kanten der Kerne bekommen keine.
   */
  /**
   * Schächte des Geschosses darunter (gebäudelokal, m): das Staffelgeschoss übernimmt sie, damit Bäder übereinander liegen (Nutzer
   * 12.12.2026: „Statt dem Abstellraum könnte im Staffelgeschoss doch auch das Bad sein“). Nur Schächte, die ganz im Umriss liegen.
   */
  fixedShafts?: PtM[][];
  /** Treppe und Aufzug der Kerne des Geschosses darunter (gebäudelokal, m): das Staffelgeschoss nimmt die Kerne in derselben Lage
   *  (Nutzer 13.12.2026: „Treppen und Aufzug (generell Kerne) sollten in allen Geschossen immer gleich sein!“) */
  fixedCoreLayouts?: { stair: PtM[]; lift?: PtM[] }[];
  staffel?: {
    cores: PtM[][];
    /** Vieleck-Staffelgeschoss (Ecke, Knoten …): ganzer Umriss des Geschosses (gebäudelokal, inkl. Kerne), ersetzt den Umriss aus der Mittellinie */
    outline?: PtM[];
    /** Kanten von `outline`, die an einen anderen Abschnitt stoßen (Trennwand, keine Fenster) */
    party?: number[];
    /** aus der schiefen Ecke in die rechtwinklige Fassung gedreht (staffelSkewInput): Felder an den Umriss rücken */
    rectified?: true;
  };
  /**
   * Gesetzt von splitObliqueCorners an jedem Teilstück eines Blocks MIT Teilung (auch wenn das Stück weder Kern noch
   * Feld der Teilung trägt): der Generator erfindet dann nie einen eigenen Kern, das Stück bleibt ungeplant (Dok. 41).
   */
  fromTeilung?: true;
}

/** Trennwand-Spanne an einer Längsseite eines Blocks (BlockGeometry.partySpans) */
export interface PartySpan {
  side: 'left' | 'right';
  /** Endpunkte auf der Mittellinie, gebäudelokale m */
  a: PtM;
  b: PtM;
}

/** Engine-Wohnungstypen → Zimmerzahl des Generators (Studio = 1 Zi, n-bed = n+1 Zi). */
export const ENGINE_UNIT_TO_ZI: Record<string, UnitTypeKey> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi', '3-bed': '4Zi', '4-bed': '5Zi' };
export const ZI_TO_ENGINE_UNIT: Record<UnitTypeKey, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };

export const DEFAULT_MIX: readonly MixTarget[] = [
  { unitType: '2Zi', share: 0.3 },
  { unitType: '3Zi', share: 0.4 },
  { unitType: '4Zi', share: 0.3 },
];

export interface ProjectSettings {
  state: StateId;
  funding?: FundingId;
  /** Anteile je Engine-Typ (Studio, 1-bed …) oder je Zimmerzahl; Summe beliebig (wird normiert) */
  mix?: Record<string, number>;
  seed?: number;
  effort?: GenInput['effort'];
  nVariants?: number;
  /** Sicherheitsbremse je Teiljob in ms (Server: großzügig, damit Ergebnisse reproduzierbar und cachebar bleiben) */
  safetyMs?: number;
  /** Pfad bei vorhandener Teilung: 'v2' (Standard, Dok. 41) oder 'legacy' (Projektion der Felder, Wandsuche) */
  pipeline?: 'legacy' | 'v2';
  /** Rückfall auf die freie Suche, wenn die Teilung keine Variante liefert (Standard: aus, Dok. 41) */
  freeFallback?: boolean;
  /** Ecken teilen: nur schiefe (Standard) oder alle – Rückfall, wenn ein Winkel keine Variante liefert */
  splitCorners?: 'oblique' | 'all';
  /**
   * Lärmseite (sideTags/sideNoise) auch in leicht schiefen Ecken (Standard: ja). Liefert die Ecke damit keinen
   * Grundriss, rechnen Server und Eck-Matrix sie mit `false` noch einmal ohne Lärmangaben (Rückfall, siehe
   * blockToGenInputs `quietRetry`).
   */
  skewNoise?: boolean;
  /** Hauptwindrichtung (Herkunft, Grad ab Nord im Uhrzeigersinn) für die Freisitzlage (UMW-W1); ohne: keine Windregel */
  windFromDeg?: number;
  /** Fassadenraster (Dok. 94 §7 Schritt 1): Fenster auf Feldmitten, Breiten aus der Familie (GenInput.options.facadeGrid) */
  facadeGrid?: { fieldMm: number; widthsMm: number[]; sides?: Partial<Record<'N' | 'E' | 'S' | 'W', { fieldMm: number; widthsMm: number[] } | null>> };
  /** Freisitze auf die Wohnfläche: 0,25 (Regel nach § 4 Nr. 4 WoFlV) oder bis 0,5 (GenInput.options.freisitzShare) */
  freisitzShare?: number;
  /**
   * Lärmstufe der Straßenseite (Projekteinstellung der App, UMW-L*): gilt für jede Seite mit Tag 'street' (geschlossener
   * Blockrand, ringSideTags), die keine eigene Lärmangabe (sideNoise) hat. Ohne Angabe gilt das Tag (laut).
   */
  streetNoise?: NoiseClass;
  /**
   * Reserve auf die Mindestmaße der Räume in einem spitzen schiefen Eckgelenk (skewRoomMinScale); Standard: an. Rückfall des Servers,
   * wenn die Ecke mit Reserve keinen Grundriss bekommt: die Reserve gilt für alle Wohnungen des Abschnitts, auch für die außerhalb des
   * Gelenks, deren Räume beim Zurückdrehen nicht schrumpfen (Leipziger 1 mit 13/12 m, 84°-Ecke: 2-Zi-Feld 9,53 × 5,78 m am Ende des
   * ersten Schenkels nur ohne Reserve planbar). Die Regelprüfung nach dem Zurückdrehen (skewAcceptor) bleibt in beiden Fällen.
   */
  skewReserve?: boolean;
  /** false: Eckkern an schiefen Ecken nicht an die Fassadeninnenkante (Rückfall des Servers, wenn mit angerücktem Kern nichts plant) */
  skewCoreInner?: boolean;
  /**
   * Schiefe Ecken: Gelenkdaten an den Generator (GenInput.skewJoints, Kosten gegen Ketten aus Nebenräumen, gen/unit/skewJoint.ts).
   * Standard: aus. Grund (Prüfung 17.11.2026): die so erreichten Pläne der Stufe 2 haben an 96°-Ecken Löcher zwischen Eckraum und
   * Nachbarräumen (Rückdrehen Stufe 2, host/skew.ts) – erst einschalten, wenn das Rückdrehen sie schließt.
   */
  skewChains?: boolean;
  /**
   * Lernen aus Korrekturen (Dok. 52 §3, L-b): vom Server bestimmte, wirksame Präferenzen des anfragenden Nutzers (global + Büro).
   * `roomScale`: Faktor je Raumtyp auf das Raumgrößen-Ziel (GenInput.learnedRoomScale); `weightScale`: Faktor je Score-Term auf das
   * Gewicht des Standard-Presets (wird zu GenInput.weightsOverride). Beide auf 0,7…1,3 begrenzt; Faktor 1 entfällt. Ohne Angabe
   * (oder leer) ist die Eingabe des Generators unverändert – gleicher Cache-Schlüssel wie ohne Lernen.
   */
  learned?: LearnedSettings;
  /**
   * Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026, vom Assistenten entworfen und freigegeben): werden geprüft
   * (validCustomPatterns) und der Bibliothek angehängt (GenInput.options.customPatterns). Ohne Angabe unverändert.
   */
  customPatterns?: unknown[];
}

/** Gelernte Präferenzen je Anfrage (ProjectSettings.learned) */
export interface LearnedSettings {
  roomScale?: Partial<Record<string, number>>;
  weightScale?: Partial<Record<string, number>>;
}

const clampLearned = (f: unknown): number | null => {
  if (typeof f !== 'number' || !Number.isFinite(f) || f <= 0) return null;
  const c = Math.round(Math.min(LEARNED_ROOM_SCALE_MAX, Math.max(LEARNED_ROOM_SCALE_MIN, f)) * 1000) / 1000;
  return c === 1 ? null : c;
};

/**
 * Gelernte Präferenzen → Felder der Generator-Eingabe: `learnedRoomScale` (Raumtypen, sortiert, begrenzt) und `weightsOverride`
 * (Gewicht des Standard-Presets × Faktor je Term; die übrigen Terme skaliert der Generator auf Σ = 1, score/weights fixWeights).
 * Unbekannte Raumtypen bzw. Terme und Faktoren ≈ 1 entfallen.
 */
export function learnedGenFields(l: LearnedSettings | undefined): Pick<GenInput, 'learnedRoomScale' | 'weightsOverride'> {
  const out: Pick<GenInput, 'learnedRoomScale' | 'weightsOverride'> = {};
  if (!l) return out;
  const rooms = (rulesJson as unknown as RulesJson).roomTypes as Record<string, unknown>;
  const rs: Partial<Record<RoomType, number>> = {};
  for (const k of Object.keys(l.roomScale ?? {}).sort()) {
    const c = clampLearned(l.roomScale![k]);
    if (c !== null && k in rooms) rs[k as RoomType] = c;
  }
  if (Object.keys(rs).length) out.learnedRoomScale = rs;
  const ws = l.weightScale ?? {};
  const terms = Object.keys(ws).filter((k) => (SCORE_TERM_IDS as readonly string[]).includes(k)).sort() as ScoreTermId[];
  if (terms.length) {
    const base = resolveWeights(rulesJson as unknown as RulesJson, 'Default');
    const wo: Partial<Record<ScoreTermId, number>> = {};
    for (const t of terms) {
      const c = clampLearned(ws[t]);
      if (c !== null && base[t] > 0) wo[t] = Math.round(base[t] * c * 1e6) / 1e6;
    }
    if (Object.keys(wo).length) out.weightsOverride = wo;
  }
  return out;
}

/** Rückabbildung Generator-Plan (mm) → gebäudelokale Meter. */
export interface BlockFrame {
  origin: PtM;
  /** Einheitsvektor des Blockrahmens +x (gebäudelokal) */
  ex: PtM;
  /** Einheitsvektor des Blockrahmens +y (links der Laufrichtung) */
  ey: PtM;
  /** Verschiebung (m) zwischen Blockrahmen und Plan-Nullpunkt */
  shift: PtM;
  /**
   * Schnitte an Haustrennwänden (gebäudelokal): die Zeichnung endet an der Linie durch `p` mit Außennormale `n`. Der
   * Generator rechnet an solchen Enden über die Grenze hinaus (siehe PARTY_EXTEND_M); jeder Abschnitt zeichnet nur
   * seine Hälfte der Trennwand – zusammen eine Haustrennwand statt zweier Außenwände (Nutzer 11.11.2026).
   */
  cuts?: { p: PtM; n: PtM }[];
}

/**
 * Verlängerung (m) eines Abschnitts an einem Ende zum Nachbarabschnitt. Der Generator setzt überall die Außenwand
 * (design.walls outer 0,35) ab und rechnet im 125-mm-Raster: 0,25 m Verlängerung legen die Raumkante 0,10 m vor die
 * Grenze – zusammen mit dem Nachbarn eine Trennwand von 0,20 m (statt zweier Außenwände, 0,70 m).
 */
export const PARTY_EXTEND_M = 0.25;

export type AdapterResult =
  | { ok: true; input: GenInput; frame: BlockFrame; outlineM: PtM[]; /** schiefe Knicke, vom Generator angenähert */ approximated: boolean }
  | { ok: false; reason_de: string };

const EPS = 1e-6;
const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const len = (a: PtM): number => Math.hypot(a.x, a.y);
const unit = (a: PtM): PtM => {
  const l = len(a);
  return { x: a.x / l, y: a.y / l };
};
const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

/** Abbildung Plan-mm → gebäudelokale m. */
export function planToBuilding(p: Vec2, f: BlockFrame): PtM {
  const u = p.x / 1000 + f.shift.x;
  const v = p.y / 1000 + f.shift.y;
  return { x: round3(f.origin.x + f.ex.x * u + f.ey.x * v), y: round3(f.origin.y + f.ex.y * u + f.ey.y * v) };
}
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Normiert einen Mix (Engine-Typen oder Zimmerzahlen) auf MixTarget[]; leer → DEFAULT_MIX. */
export function toMix(mix: Record<string, number> | undefined): MixTarget[] {
  if (!mix) return DEFAULT_MIX.map((m) => ({ ...m }));
  const acc = new Map<UnitTypeKey, number>();
  for (const [k, v] of Object.entries(mix)) {
    const zi = (ENGINE_UNIT_TO_ZI[k] ?? (/^[1-5]Zi$/.test(k) ? (k as UnitTypeKey) : null));
    if (!zi || !(v > 0)) continue;
    acc.set(zi, (acc.get(zi) ?? 0) + v);
  }
  const total = [...acc.values()].reduce((s, v) => s + v, 0);
  if (!(total > 0)) return DEFAULT_MIX.map((m) => ({ ...m }));
  return [...acc.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([unitType, v]) => ({ unitType, share: Math.round((v / total) * 1000) / 1000 }));
}

/** Entfernt doppelte und kollineare Mittellinienpunkte. */
function simplify(cl: PtM[]): PtM[] {
  return simplifyW(cl).pts;
}

/** Tiefe je Segment eines Blocks (Länge = Segmente der Mittellinie) */
export function blockDepths(block: Pick<BlockGeometry, 'centerline' | 'width' | 'widths'>): number[] {
  const n = Math.max(0, block.centerline.length - 1);
  return Array.from({ length: n }, (_, i) => {
    const v = block.widths?.[i];
    return typeof v === 'number' && v > 0 ? v : block.width;
  });
}

/** Wie simplify, führt die Tiefe je Segment mit (ein kollinearer Punkt zwischen verschieden tiefen Segmenten bleibt) */
function simplifyW(cl: PtM[], wsIn?: number[]): { pts: PtM[]; ws: number[] } {
  const pts: PtM[] = [];
  const ws0: number[] = [];
  cl.forEach((p, i) => {
    if (!pts.length || len(sub(p, pts[pts.length - 1]!)) > 1e-3) {
      if (pts.length) ws0.push(wsIn?.[i - 1] ?? 0);
      pts.push(p);
    }
  });
  const out: PtM[] = [];
  const ws: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i > 0 && i < pts.length - 1) {
      const d0 = unit(sub(p, pts[i - 1]!));
      const d1 = unit(sub(pts[i + 1]!, p));
      if (Math.abs(d0.x * d1.y - d0.y * d1.x) < 1e-3 && dot(d0, d1) > 0 && Math.abs((ws0[i - 1] ?? 0) - (ws0[i] ?? 0)) < 1e-6) continue;
    }
    if (out.length) ws.push(ws0[i - 1] ?? 0);
    out.push(p);
  }
  return { pts: out, ws };
}

/**
 * Gehrungspunkt am Knick zwischen einem Segment mit Normale nIn/Abstand hIn und einem mit nOut/hOut: Punkt m (relativ zum
 * Mittellinienpunkt) mit m·nIn = hIn und m·nOut = hOut. Bei gleichem Abstand ist das (nIn + nOut)·h / (1 + nIn·nOut).
 */
function miterOffset(nIn: PtM, nOut: PtM, hIn: number, hOut: number): PtM {
  const det = nIn.x * nOut.y - nIn.y * nOut.x;
  if (Math.abs(det) < 1e-9) return { x: nIn.x * hIn, y: nIn.y * hIn };
  return { x: (hIn * nOut.y - hOut * nIn.y) / det, y: (nIn.x * hOut - nOut.x * hIn) / det };
}

/** Abstand (m), bis zu dem eine Trennwand-Spanne auf einem Mittellinien-Segment liegt (Rundung der Engine-Koordinaten) */
const SPAN_ON_SEG_M = 0.05;

/**
 * Segment der Mittellinie `cl`, auf dessen Achse die Spanne a–b liegt (gleiche Richtung, Abstand ≤ SPAN_ON_SEG_M, Überlappung
 * mit dem Segment); −1, wenn keines passt (Spanne eines anderen Teilstücks).
 */
function spanSegment(cl: readonly PtM[], a: PtM, b: PtM): number {
  const ab = sub(b, a);
  const lab = len(ab);
  if (!(lab > 1e-6)) return -1;
  let best = -1;
  let bestOv = 0;
  for (let i = 0; i + 1 < cl.length; i++) {
    const p = cl[i]!;
    const d = sub(cl[i + 1]!, p);
    const l = len(d);
    if (!(l > 1e-6)) continue;
    const u = { x: d.x / l, y: d.y / l };
    if (Math.abs(u.x * ab.y - u.y * ab.x) / lab > 1e-3) continue;
    const off = (q: PtM): number => Math.abs(u.x * (q.y - p.y) - u.y * (q.x - p.x));
    if (off(a) > SPAN_ON_SEG_M || off(b) > SPAN_ON_SEG_M) continue;
    const ta = dot(sub(a, p), u);
    const tb = dot(sub(b, p), u);
    const ov = Math.min(l, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb));
    if (ov > bestOv + 1e-9) {
      bestOv = ov;
      best = i;
    }
  }
  return best;
}

/**
 * Trennwand-Spannen in die rechtwinklige Fassung schiefer Knicke mitnehmen (rectifyBends dreht Schenkel B und alle folgenden um die
 * echte Innenecke P um −Δ, Knick für Knick): Spannen auf einem Segment ab dem Knick drehen mit. Das Segment je Spanne wird an der
 * ursprünglichen Mittellinie bestimmt; Spannen ohne Segment bleiben unverändert.
 */
export function rectifySpans(spans: readonly PartySpan[] | undefined, original: readonly PtM[], bends: readonly SkewBend[]): PartySpan[] | undefined {
  if (!spans?.length) return spans ? [] : undefined;
  const rotP = (q: PtM, c: PtM, a: number): PtM => {
    const s = Math.sin(a);
    const co = Math.cos(a);
    const d = sub(q, c);
    return { x: c.x + d.x * co - d.y * s, y: c.y + d.x * s + d.y * co };
  };
  return spans.map((sp) => {
    const seg = spanSegment(original, sp.a, sp.b);
    if (seg < 0) return { ...sp };
    let a = sp.a;
    let b = sp.b;
    for (const bd of bends) {
      // Segment `seg` liegt zwischen Punkt seg und seg+1; der Knick an Punkt index dreht die Segmente ab index
      if (seg < bd.index) continue;
      a = rotP(a, bd.P, -bd.delta);
      b = rotP(b, bd.P, -bd.delta);
    }
    return { side: sp.side, a, b };
  });
}

/** Block mit rechtwinkliger Fassung (rectifyBends) inkl. mitgedrehter Trennwand-Spannen */
function rectifiedWithSpans(block: BlockGeometry, r: { block: BlockGeometry; bends: SkewBend[] }): BlockGeometry {
  if (!block.partySpans?.length) return r.block;
  return { ...r.block, partySpans: rectifySpans(block.partySpans, block.centerline, r.bends) };
}

/**
 * Block → GenInput. Rechtwinklige Knicke (Riegel, Winkel, U) exakt; schiefe Knicke zwischen 30° und 150° werden als
 * schräger Umriss übergeben und vom Generator angenähert (`approximated`); spitzere/flachere liefern `ok: false`.
 */
export function blockToGenInput(blockIn: BlockGeometry, project: ProjectSettings): AdapterResult {
  // Vieleck-Staffelgeschoss: der Umriss kommt fertig (keine Verlängerung an Trennwänden, kein Schnitt beim Platzieren)
  const block: BlockGeometry = blockIn.staffel?.outline ? { ...blockIn, partyEnds: undefined, partySpans: undefined } : blockIn;
  const { pts: cl, ws: depth } = simplifyW(block.centerline, blockDepths(block));
  if (cl.length < 2) return { ok: false, reason_de: 'Mittellinie zu kurz' };
  if (!(block.width > 3) || depth.some((d) => !(d > 3))) return { ok: false, reason_de: 'Gebäudetiefe unter 3 m' };
  const ex = unit(sub(cl[1]!, cl[0]!));
  const ey = { x: -ex.y, y: ex.x };
  // Mittellinie im Blockrahmen
  const loc = cl.map((p) => {
    const d = sub(p, cl[0]!);
    return { x: dot(d, ex), y: dot(d, ey) };
  });
  // Haustrennwand an einem Ende: Mittellinie um PARTY_EXTEND_M über die Grenze verlängern (Schnitt beim Platzieren)
  const cuts: { p: PtM; n: PtM }[] = [];
  if (block.partyEnds?.start) {
    const d = unit(sub(loc[1]!, loc[0]!));
    loc[0] = { x: loc[0]!.x - d.x * PARTY_EXTEND_M, y: loc[0]!.y - d.y * PARTY_EXTEND_M };
    const n = unit(sub(cl[0]!, cl[1]!));
    cuts.push({ p: { ...cl[0]! }, n });
  }
  if (block.partyEnds?.end) {
    const k = loc.length - 1;
    const d = unit(sub(loc[k]!, loc[k - 1]!));
    loc[k] = { x: loc[k]!.x + d.x * PARTY_EXTEND_M, y: loc[k]!.y + d.y * PARTY_EXTEND_M };
    const n = unit(sub(cl[k]!, cl[k - 1]!));
    cuts.push({ p: { ...cl[k]! }, n });
  }
  // Segmentrichtungen: rechtwinklige Knicke werden exakt achsparallel geführt; schiefe Knicke (30°–150° Richtungs-
  // änderung) bleiben schräg – der Generator nähert sie rechtwinklig an und weist den Rest als Restfläche aus.
  const dirs: PtM[] = [];
  let oblique = false;
  for (let i = 0; i < loc.length - 1; i++) {
    const d = unit(sub(loc[i + 1]!, loc[i]!));
    const axial = Math.abs(d.x) <= EPS || Math.abs(d.y) <= EPS || Math.min(Math.abs(d.x), Math.abs(d.y)) <= 0.009;
    if (axial) dirs.push(Math.abs(d.x) >= Math.abs(d.y) ? { x: Math.sign(d.x), y: 0 } : { x: 0, y: Math.sign(d.y) });
    else {
      oblique = true;
      dirs.push(d);
    }
  }
  for (let i = 1; i < dirs.length; i++) {
    const a = dirs[i - 1]!;
    const b = dirs[i]!;
    if (Math.abs(a.x * b.y - a.y * b.x) < 0.5) return { ok: false, reason_de: `Knick an Punkt ${i + 1} ist zu spitz oder zu flach` };
  }
  const left = (d: PtM): PtM => ({ x: -d.y, y: d.x });
  /** halbe Tiefe je Segment (Tiefe je Schenkel) */
  const hs = depth.map((d) => d / 2);
  /** Versatz um die halbe Tiefe nach links (s = 1) bzw. rechts (s = −1); an Knicken Gehrung der beiden Versatzlinien */
  const offset = (i: number, s: 1 | -1): PtM => {
    const nIn = i > 0 ? left(dirs[i - 1]!) : null;
    const nOut = i < dirs.length ? left(dirs[i]!) : null;
    const hIn = i > 0 ? hs[i - 1]! : hs[0]!;
    const hOut = i < dirs.length ? hs[i]! : hIn;
    const m = nIn && nOut ? miterOffset(nIn, nOut, hIn, hOut) : nIn ? { x: nIn.x * hIn, y: nIn.y * hIn } : { x: nOut!.x * hOut, y: nOut!.y * hOut };
    const p = loc[i]!;
    return { x: p.x + s * m.x, y: p.y + s * m.y };
  };
  const right = loc.map((_, i) => offset(i, -1));
  const leftPts = loc.map((_, i) => offset(i, 1)).reverse();
  const ringM = [...right, ...leftPts];
  // Orientierung: gegen den Uhrzeigersinn (Fläche > 0), sonst Abbruch (Selbstüberschneidung)
  let area2 = 0;
  for (let i = 0; i < ringM.length; i++) {
    const a = ringM[i]!;
    const b = ringM[(i + 1) % ringM.length]!;
    area2 += a.x * b.y - b.x * a.y;
  }
  if (!(area2 > 0)) return { ok: false, reason_de: 'Umriss überschneidet sich' };
  const minX = Math.min(...ringM.map((p) => p.x));
  const minY = Math.min(...ringM.map((p) => p.y));
  const outer: Vec2[] = ringM.map((p) => ({ x: snap((p.x - minX) * 1000), y: snap((p.y - minY) * 1000) }));
  const outline: Polygon = { outer };

  // Kanten: 0 … m−1 rechte Seite, m Endkappe, m+1 … 2m linke Seite, 2m+1 Anfangskappe
  const m = loc.length - 1;
  const facadeTags: FacadeTagInput[] = [];
  const push = (edgeIndex: number, tags: readonly FacadeTag[] | undefined) => {
    if (tags?.length) facadeTags.push({ edgeIndex, tags: [...tags] });
  };
  // Laubengang der Teilung: die Längsseite mit der Galerie bekommt den Tag 'gallery' (Galerie im Umriss, Generator RFC 023)
  // (Eckkern mit Laubengängen: die Galerien legt der Generator selbst an der Innenseite an – keine Galerie-Fassade vorgeben)
  const gallerySide = block.teilung?.eckkern ? null : galleryFacadeSide(block, cl[0]!, ey);
  const withGallery = (tags: FacadeTag[] | undefined, side: 'left' | 'right'): FacadeTag[] | undefined =>
    gallerySide === side ? [...new Set([...(tags ?? []), 'gallery' as FacadeTag])] : tags;
  for (let i = 0; i < m; i++) push(i, withGallery(block.sideTags?.right, 'right'));
  push(m, block.partyEnds?.end ? ['noWindows'] : undefined);
  for (let i = m + 1; i <= 2 * m; i++) push(i, withGallery(block.sideTags?.left, 'left'));
  push(2 * m + 1, block.partyEnds?.start ? ['noWindows'] : undefined);
  // Trennwand-Spannen an den Längsseiten (G2): Segment der Mittellinie suchen, auf die Fassadenlinie versetzen, in Plan-mm
  const partyWallSpans: PartyWallSpanInput[] = [];
  for (const sp of block.partySpans ?? []) {
    const toLoc = (p: PtM): PtM => {
      const d = sub(p, cl[0]!);
      return { x: dot(d, ex), y: dot(d, ey) };
    };
    const pa = toLoc(sp.a);
    const pb = toLoc(sp.b);
    const i = spanSegment(loc, pa, pb);
    if (i < 0) continue;
    const n = left(dirs[i]!);
    const s = sp.side === 'left' ? 1 : -1;
    const toPlan = (p: PtM): Vec2 => ({ x: Math.round((p.x + s * n.x * hs[i]! - minX) * 1000), y: Math.round((p.y + s * n.y * hs[i]! - minY) * 1000) });
    partyWallSpans.push({ edgeIndex: sp.side === 'right' ? i : 2 * m - i, a: toPlan(pa), b: toPlan(pb) });
  }
  // Lärmwerte je Seite (UMW-L*), gleiche Kantennummern wie die Tags
  const facadeNoise: FacadeNoiseInput[] = [];
  const pushNoise = (edgeIndex: number, n: FacadeNoiseLevel | undefined) => {
    if (n && (n.levelDbA !== undefined || n.lpb !== undefined || n.class !== undefined)) facadeNoise.push({ edgeIndex, ...n });
  };
  // Projekteinstellung Straßenlärm: Längsseiten mit Tag 'street' ohne eigene Lärmangabe
  const street = project.streetNoise && NOISE_CLASSES.has(project.streetNoise) ? { class: project.streetNoise, source_de: 'Projekteinstellung Straßenlärm' } : undefined;
  const sideNoise = (side: 'right' | 'left'): FacadeNoiseLevel | undefined =>
    block.sideNoise?.[side] ?? (street && block.sideTags?.[side]?.includes('street') ? street : undefined);
  for (let i = 0; i < m; i++) pushNoise(i, sideNoise('right'));
  if (!block.partyEnds?.end) pushNoise(m, block.sideNoise?.end);
  for (let i = m + 1; i <= 2 * m; i++) pushNoise(i, sideNoise('left'));
  if (!block.partyEnds?.start) pushNoise(2 * m + 1, block.sideNoise?.start);
  // Besonnung je Seite (UMW-B5–B8), gleiche Kantennummern; Trennwände an anschließenden Blöcken haben keine Fenster
  const facadeSun: FacadeSunInput[] = [];
  const pushSun = (edgeIndex: number, v: FacadeSunLevel | undefined) => {
    if (v && (v.hours21Mar !== undefined || v.hours17Jan !== undefined || v.vscPct !== undefined)) facadeSun.push({ edgeIndex, ...v });
  };
  // Längsseiten: Wert des Segments mit derselben Lage (bySeg), sonst der Seite; linke Kanten laufen rückwärts (Kante m+1+k = Segment m−1−k)
  for (let i = 0; i < m; i++) pushSun(i, sideSunOfEdge(block.sideSun?.right, cl[i]!, cl[i + 1]!));
  if (!block.partyEnds?.end) pushSun(m, levelOnly(block.sideSun?.end));
  for (let i = m + 1; i <= 2 * m; i++) pushSun(i, sideSunOfEdge(block.sideSun?.left, cl[2 * m - i]!, cl[2 * m - i + 1]!));
  if (!block.partyEnds?.start) pushSun(2 * m + 1, levelOnly(block.sideSun?.start));
  const hazards = block.hazards && Object.keys(block.hazards).length ? block.hazards : undefined;
  const wind = project.windFromDeg;
  const hasWind = typeof wind === 'number' && Number.isFinite(wind);
  // Windrichtung ist weltbezogen: der Generator rechnet Azimute mit northDeg, die Angabe gilt unverändert
  const environment = facadeNoise.length || hasWind || facadeSun.length || hazards
    ? {
        ...(facadeNoise.length ? { facadeNoise } : {}),
        ...(hasWind ? { windFromDeg: wind } : {}),
        ...(facadeSun.length ? { facadeSun } : {}),
        ...(hazards ? { hazards } : {}),
      }
    : undefined;

  // Nord: Azimut (im Uhrzeigersinn ab Nord) der Plan-+Y-Richtung in Weltkoordinaten
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: ey.x * Math.cos(rot) - ey.y * Math.sin(rot), y: ey.x * Math.sin(rot) + ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;

  const storeys = Math.max(1, Math.round(block.numberOfFloors));
  const storeyHeight = Math.round(block.floorHeight * 1000);
  const topFloorFFL = storeys <= 1 ? 0 : Math.round(block.firstFloorHeight * 1000) + (storeys - 2) * storeyHeight;
  const input: GenInput = {
    schemaVersion: MODEL_SCHEMA_VERSION,
    outline,
    northDeg,
    ...(facadeTags.length ? { facadeTags } : {}),
    ...(partyWallSpans.length ? { partyWallSpans } : {}),
    ...(environment ? { environment } : {}),
    state: project.state,
    funding: project.funding ?? 'free',
    mode: 'standard',
    building: { storeys, storeyHeight, slabThickness: 250, topFloorFFL },
    mix: toMix(project.mix),
    preset: 'Default',
    nVariants: project.nVariants ?? 10,
    seed: project.seed ?? 20261110,
    effort: project.effort ?? 'normal',
    exploration: false,
    coresInsideOutline: true,
    ...(project.safetyMs ? { budgetOverride: { safetyMs: project.safetyMs } } : {}),
    ...learnedGenFields(project.learned),
  };
  const custom = validCustomPatterns(project.customPatterns);
  if (custom.length) input.options = { ...(input.options ?? {}), customPatterns: custom };
  if (project.facadeGrid) input.options = { ...(input.options ?? {}), facadeGrid: project.facadeGrid };
  if (typeof project.freisitzShare === 'number' && project.freisitzShare > 0.2501 && project.freisitzShare <= 0.5) input.options = { ...(input.options ?? {}), freisitzShare: project.freisitzShare };
  const frame: BlockFrame = { origin: { ...cl[0]! }, ex, ey, shift: { x: minX, y: minY }, ...(cuts.length ? { cuts } : {}) };
  if (block.fixedShafts?.length) {
    const o = input.outline.outer;
    const inside = (q: { x: number; y: number }) => { let c = false; for (let i = 0, j = o.length - 1; i < o.length; j = i++) { const A = o[i]!, B = o[j]!; if ((A.y > q.y) !== (B.y > q.y) && q.x < ((B.x - A.x) * (q.y - A.y)) / (B.y - A.y) + A.x) c = !c; } return c; };
    const sh = block.fixedShafts.map((r) => r.map((q) => buildingToPlan(q, frame))).filter((r) => r.length >= 3 && r.every(inside));
    if (sh.length) input.fixedShafts = sh.map((outer) => ({ outer }));
  }
  if (block.fixedCoreLayouts?.length) {
    const pl = (r: PtM[]) => ({ outer: r.map((q) => buildingToPlan(q, frame)) });
    input.fixedCoreLayouts = block.fixedCoreLayouts.filter((c) => c.stair.length >= 3).map((c) => ({ stair: pl(c.stair), ...(c.lift && c.lift.length >= 3 ? { lift: pl(c.lift) } : {}) }));
  }
  // verankerte Teilung des Baukörpers: Kerne + Felder je Feldtyp an den Generator durchreichen (sonst freie Suche)
  if (block.teilung?.eckkern) {
    // Eckkern mit Laubengängen (Nutzer 29.11.2026): der Generator plant den Winkel mit seinen Eckkern-Skeletten statt verankert
    input.accessPreference = 'eckkernLaubengang';
  } else if (block.teilung) {
    const { fixedCores, anchoredDivision } = teilungToAnchored(block.teilung, frame);
    // Nutzer 29.11.2026: Felder mit größerem Typ für eigene Muster (flache Endfelder am Flurring) – nur anheben, wenn das Büro ein
    // freigegebenes Muster dieses Typs hat; der Generator plant sie ohne Grundriss aus einem eigenen Muster wieder mit dem alten Typ
    // Nutzer 30.11.2026: dazu eingebaute Muster für alle Büros (host/upgradePatterns.ts), nur in den angehobenen Feldern
    const builtin = validCustomPatterns(UPGRADE_PATTERNS).filter((p) => !custom.some((c) => c.id === p.id));
    const used = new Set<string>();
    for (const f of anchoredDivision.fields) {
      const up = f.upType;
      delete f.upType;
      if (!up || up === f.unitType) continue;
      const mine = custom.some((p) => p.unitTypes.includes(up));
      const ours = builtin.filter((p) => p.unitTypes.includes(up));
      if (mine || ours.length) {
        f.fallbackType = f.unitType;
        f.unitType = up;
        for (const p of ours) used.add(p.id);
      }
    }
    if (used.size) {
      const add = builtin.filter((p) => used.has(p.id));
      input.options = { ...(input.options ?? {}), customPatterns: [...(input.options?.customPatterns ?? []), ...add], upgradeOnlyPatterns: add.map((p) => p.id) };
    }
    if (fixedCores.length) input.fixedCores = fixedCores;
    // Nutzer 04.12.2026: Eckkern in der Flucht der Außenwände (an schiefen Knicken entfernt, s. blockToGenInputs)
    if (fixedCores.length) input.coreFacadeFlush = true;
    if (anchoredDivision.fields.length) input.anchoredDivision = anchoredDivision;
    // Mittelgang der Teilung (Dok. 63): Giebelspänner-Gerüst verlangen
    if (input.anchoredDivision && block.teilung.access === 'mittelgang') input.anchoredDivision.access = 'Mittelgang';
    // Dok. 81 §11: Hochhaus-Mittelgang – der Kern der Teilung bestimmt den Brandschutzweg (K1-M = Weg A, K2-F2 = Weg B)
    // Dok. 81 §18: am Laubengang reserviert die Teilung mit Weg C zwei Treppenräume an der Galerie
    if (input.anchoredDivision && (block.teilung.access === 'mittelgang' || block.teilung.access === 'laubengang' || block.teilung.access === 'flur') && block.teilung.hochhausRoute) input.anchoredDivision.hochhausRoute = block.teilung.hochhausRoute;
    // Dok. 41 Schritt 1c/1d: mit einer Teilung plant der Generator im neuen Pfad (gemeinsamer Querkern, Felder
    // unverändert als Slots). Vergleichslauf 12.11.2026 auf 23 Abschnitten: 8 statt 14 Rückfälle auf die freie Suche,
    // 157 s statt 872 s. ProjectSettings.pipeline = 'legacy' schaltet zurück.
    if (input.anchoredDivision) input.pipeline = project.pipeline ?? 'v2';
    if (input.pipeline === 'v2' && !project.freeFallback) input.noFreeFallback = true;
  } else if (block.fromTeilung) {
    // Teilstück eines Blocks mit Teilung ohne eigenen Kern/Feld: nicht frei planen (Dok. 41)
    input.pipeline = project.pipeline ?? 'v2';
    input.noFreeFallback = !project.freeFallback;
    input.anchoredDivision = { fields: [], tolMm: AXIS_GRID_MM };
  }
  // Staffelgeschoss: der Generator darf hinter dem durchlaufenden Kern eine schmalere Hinterzone hinnehmen (skeleton.ts A-14)
  if (block.staffel) input.staffelFloor = true;
  if (block.staffel?.outline || block.staffel?.cores.length) {
    // herausragende Kerne nur, wenn die Teilung sie so führt: die letzte Ersatzteilung der Engine schneidet die Kerne auf den Umriss
    // des Staffelgeschosses zu (Schwerpunkt verschoben → kein Anbau)
    const cen = (r0: readonly PtM[]) => ({ x: r0.reduce((a, p) => a + p.x, 0) / r0.length, y: r0.reduce((a, p) => a + p.y, 0) / r0.length });
    const tc = (block.teilung?.cores ?? []).map((k) => cen(k.rect));
    const outCores = block.staffel.cores.filter((c) => !tc.length || tc.some((q) => len(sub(q, cen(c))) < 0.05));
    const r = staffelOutline(input, outCores, frame, block.staffel.outline, block.staffel.party);
    if (!r) return { ok: false, reason_de: 'Staffelgeschoss: Umriss und Treppenkern lassen sich nicht vereinigen' };
    if (block.staffel.rectified && input.anchoredDivision) snapStaffelFields(input.anchoredDivision.fields, r, (input.fixedCores ?? []).map((c) => c.polygon.outer));
    return { ok: true, input, frame, outlineM: r.map((p) => planToBuilding(p, frame)), approximated: oblique };
  }
  return { ok: true, input, frame, outlineM: outer.map((p) => planToBuilding(p, frame)), approximated: oblique };
}

/**
 * Felder eines gedrehten Staffelgeschosses (schiefe Ecke) an das Raster der rechtwinkligen Fassung: die Engine schnitt sie in der
 * schiefen Fassung zu (Vierecke an der Gehrung, Enden vor der schrägen Stirn) – gedreht bleiben schräge Kanten und Lücken bis 0,5 m,
 * an denen kein Grundgerüst die Teilung trägt (ANCHOR-INCOMPATIBLE). Je Feldrechteck: Hüllrechteck; jede Seite auf die nächste
 * Achse der Nachbarn (Felder, Kerne, Wandachse des Umrisses) bis 0,3 m; danach freie Seiten bis 0,8 m an die Wandachse des Umrisses.
 */
export function snapStaffelFields(fields: { rect: { outer: Vec2[] }; rects?: { outer: Vec2[] }[] }[], ring: readonly Vec2[], cores: readonly (readonly Vec2[])[]): void {
  const INSET = 125;
  const box = (pts: readonly Vec2[]) => ({ x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) });
  type B = ReturnType<typeof box>;
  const tiles = (f: (typeof fields)[number]) => f.rects ?? [f.rect];
  const all: B[][] = fields.map((f) => tiles(f).map((r) => box(r.outer)));
  const coreB = cores.map(box);
  const ob = box(ring);
  // Wandachsen des Umrisses: senkrechte/waagrechte Kanten, um INSET nach innen
  const edgesX: { c: number; lo: number; hi: number; inward: 1 | -1 }[] = [];
  const edgesY: { c: number; lo: number; hi: number; inward: 1 | -1 }[] = [];
  let area2 = 0;
  for (let i = 0; i < ring.length; i++) { const a = ring[i]!, b = ring[(i + 1) % ring.length]!; area2 += a.x * b.y - b.x * a.y; }
  const ccw = area2 > 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    // Innen liegt links der Kante (gegen den Uhrzeigersinn)
    if (a.x === b.x) edgesX.push({ c: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y), inward: (b.y > a.y) === ccw ? -1 : 1 });
    else if (a.y === b.y) edgesY.push({ c: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x), inward: (b.x > a.x) === ccw ? 1 : -1 });
  }
  const xs = new Set<number>(), ys = new Set<number>();
  for (const e of edgesX) xs.add(e.c + e.inward * INSET);
  for (const e of edgesY) ys.add(e.c + e.inward * INSET);
  for (const c of coreB) { xs.add(c.x0); xs.add(c.x1); ys.add(c.y0); ys.add(c.y1); }
  const snap = (v: number, set: Set<number>, own: number[]) => {
    let best = v, bd = 301;
    for (const c of set) if (!own.includes(c) && Math.abs(c - v) < bd) { bd = Math.abs(c - v); best = c; }
    return best;
  };
  // Achsen der übrigen Felder (genau rechteckige zuerst – sie sind schon im Raster)
  all.forEach((rs, fi) => rs.forEach((b, ri) => {
    const exact = tiles(fields[fi]!)[ri]!.outer.every((p) => (p.x === b.x0 || p.x === b.x1) && (p.y === b.y0 || p.y === b.y1));
    if (exact) { xs.add(b.x0); xs.add(b.x1); ys.add(b.y0); ys.add(b.y1); }
  }));
  for (const rs of all) for (const b of rs) {
    const own = { x: [] as number[], y: [] as number[] };
    b.x0 = snap(b.x0, xs, own.x); b.x1 = snap(b.x1, xs, own.x); b.y0 = snap(b.y0, ys, own.y); b.y1 = snap(b.y1, ys, own.y);
  }
  const free = (q: B, self: B) => q.x1 > q.x0 && q.y1 > q.y0 && ![...all.flat(), ...coreB].some((o) => o !== self && Math.min(o.x1, q.x1) - Math.max(o.x0, q.x0) > 1 && Math.min(o.y1, q.y1) - Math.max(o.y0, q.y0) > 1);
  for (const rs of all) for (const b of rs) {
    for (const e of edgesX) {
      const t = e.c + e.inward * INSET;
      if (Math.min(e.hi, b.y1) - Math.max(e.lo, b.y0) < (b.y1 - b.y0) * 0.5) continue;
      if (e.inward === -1 && t > b.x1 && t - b.x1 <= 800 && free({ ...b, x0: b.x1, x1: t }, b)) b.x1 = t;
      if (e.inward === 1 && t < b.x0 && b.x0 - t <= 800 && free({ ...b, x0: t, x1: b.x0 }, b)) b.x0 = t;
    }
    for (const e of edgesY) {
      const t = e.c + e.inward * INSET;
      if (Math.min(e.hi, b.x1) - Math.max(e.lo, b.x0) < (b.x1 - b.x0) * 0.5) continue;
      if (e.inward === -1 && t > b.y1 && t - b.y1 <= 800 && free({ ...b, y0: b.y1, y1: t }, b)) b.y1 = t;
      if (e.inward === 1 && t < b.y0 && b.y0 - t <= 800 && free({ ...b, y0: t, y1: b.y0 }, b)) b.y0 = t;
    }
    void ob;
  }
  fields.forEach((f, fi) => {
    tiles(f).forEach((r, ri) => {
      const b = all[fi]![ri]!;
      r.outer = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
    });
    if (f.rects) {
      const bb = box(f.rects.flatMap((r) => r.outer));
      f.rect = { outer: [{ x: bb.x0, y: bb.y0 }, { x: bb.x1, y: bb.y0 }, { x: bb.x1, y: bb.y1 }, { x: bb.x0, y: bb.y1 }] };
    }
  });
}

/**
 * Staffelgeschoss (Dok. 118): Umriss des Generators = Rechteck ∪ herausragende Kerne (Plan-mm, Raster). Die kantenbezogenen Angaben
 * (Fassaden-Tags, Lärm, Besonnung, Trennwand-Spannen) wandern auf die neuen Kanten, die auf der Linie ihrer alten Kante liegen;
 * die Seitenkanten und die Stirn des Kerns bekommen keine. Gibt den neuen Ring zurück (null, wenn die Vereinigung zerfällt).
 */
export function staffelOutline(input: GenInput, cores: readonly (readonly PtM[])[], frame: BlockFrame, polygon?: readonly PtM[], party?: readonly number[]): Vec2[] | null {
  const old = input.outline.outer;
  const toM = (p: Vec2) => ({ x: p.x / 1000, y: p.y / 1000 });
  const coreRings = cores.filter((c) => c.length >= 3).map((c) => c.map((p) => toM(buildingToPlan(p, frame))));
  const base = polygon && polygon.length >= 3 ? polygon.map((p) => toM(buildingToPlan(p, frame))) : old.map(toM);
  const u = union([base, ...coreRings]);
  if (u.length !== 1) return null;
  const ring: Vec2[] = [];
  for (const p of u[0]!) {
    const q = { x: snap(p.x * 1000), y: snap(p.y * 1000) };
    if (!ring.length || ring[ring.length - 1]!.x !== q.x || ring[ring.length - 1]!.y !== q.y) ring.push(q);
  }
  if (ring.length > 1 && ring[0]!.x === ring[ring.length - 1]!.x && ring[0]!.y === ring[ring.length - 1]!.y) ring.pop();
  // kollineare Punkte entfernen, gegen den Uhrzeigersinn
  for (let i = 0; i < ring.length && ring.length > 3; ) {
    const a = ring[(i - 1 + ring.length) % ring.length]!, b = ring[i]!, c = ring[(i + 1) % ring.length]!;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) === 0) ring.splice(i, 1);
    else i++;
  }
  let a2 = 0;
  for (let i = 0; i < ring.length; i++) a2 += ring[i]!.x * ring[(i + 1) % ring.length]!.y - ring[(i + 1) % ring.length]!.x * ring[i]!.y;
  if (a2 < 0) ring.reverse();
  if (ring.length < 4) return null;
  // neue Kante → alte Kante: gleiche Richtung, überlappend, auf derselben Linie oder weiter außen (zurückgesprungene Fassade) – die nächste
  const onLine = (p: Vec2, a: Vec2, b: Vec2): boolean => {
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L <= 2;
  };
  const match = ring.map((p, j) => {
    const q = ring[(j + 1) % ring.length]!;
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const d = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
    const n = { x: d.y, y: -d.x }; // außen (Ring gegen den Uhrzeigersinn)
    let best = -1;
    let bestS = Infinity;
    old.forEach((a, i) => {
      const b = old[(i + 1) % old.length]!;
      const Lo = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      if (((b.x - a.x) * d.x + (b.y - a.y) * d.y) / Lo < 0.999) return;
      const ta = (a.x - p.x) * d.x + (a.y - p.y) * d.y;
      const tb = (b.x - p.x) * d.x + (b.y - p.y) * d.y;
      if (Math.min(tb, L) - Math.max(ta, 0) < Math.min(500, L / 2)) return;
      const sd = (a.x - p.x) * n.x + (a.y - p.y) * n.y;
      if (sd < -2 || sd > 6000 || sd >= bestS) return;
      best = i;
      bestS = sd;
    });
    return { i: best, s: bestS };
  });
  const map = match.map((m) => m.i);
  /** Kante liegt auf der alten Linie (nicht zurückgesprungen) */
  const flush = match.map((m) => m.i >= 0 && m.s <= 2);
  const remap = <T extends { edgeIndex: number }>(xs: T[] | undefined, keep?: (x: T, j: number) => boolean): T[] | undefined => {
    if (!xs?.length) return xs;
    const out: T[] = [];
    map.forEach((i, j) => { if (i >= 0) for (const x of xs) if (x.edgeIndex === i && (!keep || keep(x, j))) out.push({ ...x, edgeIndex: j }); });
    return out.length ? out : undefined;
  };
  input.outline = { outer: ring };
  // Trennwand- und Galerie-Angaben nur an Kanten, die nicht zurückspringen; im Vieleck setzt die Engine die Trennwände selbst
  let tags = remap(input.facadeTags, (x, j) => flush[j]! || !x.tags.some((t) => t === 'noWindows' || t === 'gallery'))?.map((x) => (flush[x.edgeIndex] ? x : { ...x, tags: x.tags.filter((t) => t !== 'noWindows' && t !== 'gallery') }));
  if (polygon) tags = tags?.map((x) => ({ ...x, tags: x.tags.filter((t) => t !== 'noWindows') }));
  if (party?.length && polygon) {
    // Engine-Kanten → Kanten des Rasterrings (Mittelpunkt auf der Kante)
    const pr = polygon.map((p) => buildingToPlan(p, frame));
    for (const k of party) {
      const a = pr[k];
      const b = pr[(k + 1) % pr.length];
      if (!a || !b) continue;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const j = ring.findIndex((p, jj) => {
        const q = ring[(jj + 1) % ring.length]!;
        const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        const off = Math.abs((q.x - p.x) * (m.y - p.y) - (q.y - p.y) * (m.x - p.x)) / L;
        const t = ((m.x - p.x) * (q.x - p.x) + (m.y - p.y) * (q.y - p.y)) / L;
        return off <= GRID_MM && t >= -GRID_MM && t <= L + GRID_MM;
      });
      if (j < 0) continue;
      const e = (tags ??= []).find((x) => x.edgeIndex === j);
      if (e) e.tags = [...new Set([...e.tags, 'noWindows' as FacadeTag])];
      else tags.push({ edgeIndex: j, tags: ['noWindows'] });
    }
  }
  tags = tags?.filter((x) => x.tags.length);
  if (tags?.length) input.facadeTags = tags;
  else delete input.facadeTags;
  if (input.environment) {
    const n = remap(input.environment.facadeNoise);
    const sn = remap(input.environment.facadeSun);
    input.environment = { ...input.environment, ...(n ? { facadeNoise: n } : {}), ...(sn ? { facadeSun: sn } : {}) };
    if (!n) delete input.environment.facadeNoise;
    if (!sn) delete input.environment.facadeSun;
  }
  if (input.partyWallSpans?.length) {
    const spans: PartyWallSpanInput[] = [];
    for (const sp of input.partyWallSpans) {
      const m = { x: (sp.a.x + sp.b.x) / 2, y: (sp.a.y + sp.b.y) / 2 };
      const j = ring.findIndex((p, k) => map[k] === sp.edgeIndex && onLine(m, p, ring[(k + 1) % ring.length]!) && Math.min(p.x, ring[(k + 1) % ring.length]!.x) - 2 <= m.x && m.x <= Math.max(p.x, ring[(k + 1) % ring.length]!.x) + 2 && Math.min(p.y, ring[(k + 1) % ring.length]!.y) - 2 <= m.y && m.y <= Math.max(p.y, ring[(k + 1) % ring.length]!.y) + 2);
      if (j >= 0) spans.push({ ...sp, edgeIndex: j });
    }
    if (spans.length) input.partyWallSpans = spans;
    else delete input.partyWallSpans;
  }
  return ring;
}

/**
 * Längsseite des Blocks mit dem Laubengang der Teilung; null ohne Galerie. Jede Galerie zählt auf der Seite des
 * Mittellinien-Segments, dem ihr Schwerpunkt am nächsten liegt (Laubengang-Ecke, Regel LG-2: je Arm eine Galerie an der
 * Hofseite – der gemeinsame Schwerpunkt beider Galerien läge im Rahmen des ersten Segments auf der falschen Seite). `origin`/`ey`
 * (Rahmen des ersten Segments) gelten nur für eine Mittellinie ohne Segment.
 */
export function galleryFacadeSide(block: Pick<BlockGeometry, 'teilung' | 'centerline'>, origin: PtM, ey: PtM): 'left' | 'right' | null {
  const gs = block.teilung?.access === 'laubengang' ? block.teilung.galleries ?? [] : [];
  if (!gs.length) return null;
  const cl = simplify(block.centerline);
  let vote = 0;
  for (const g of gs) {
    if (!g.rect.length) continue;
    const c = { x: g.rect.reduce((a, p) => a + p.x, 0) / g.rect.length, y: g.rect.reduce((a, p) => a + p.y, 0) / g.rect.length };
    let side = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const t = Math.max(0, Math.min(1, dot(sub(c, a), d) / (dot(d, d) || 1)));
      const dd = len(sub(c, { x: a.x + d.x * t, y: a.y + d.y * t }));
      if (dd < bd - 1e-9) {
        bd = dd;
        side = d.x * (c.y - a.y) - d.y * (c.x - a.x);
      }
    }
    if (cl.length < 2) side = dot(sub(c, origin), ey);
    vote += Math.sign(side);
  }
  return vote === 0 ? null : vote > 0 ? 'left' : 'right';
}

/** Minimale Form eines Engine-Gebäudes (Building mit detailing 'detailed'), unabhängig vom Engine-Paket. */
export interface EngineBuildingLike {
  footprint: { type: string; width?: number; points?: PtM[] };
  /**
   * sideNoise je Block: Lärmwerte der Fassaden (Regelwerk Umweltfaktoren), z. B. vom Server aus einer Lärmkarte gesetzt;
   * right/left = rechts/links der Laufrichtung der Mittellinie, start/end = Stirnseiten. Ungültige Angaben entfallen.
   */
  detailing: { type: string; blocks?: { centerline: PtM[]; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; widths?: number[]; typologyId?: string; teilung?: Teilung; sideNoise?: unknown; sideSun?: unknown; staffelCores?: PtM[][]; staffelOutline?: PtM[]; staffelParty?: number[] }[] };
  /** Standortgefahren des Grundstücks (vom Server aus öffentlichen Karten gesetzt, Dok. 49); ungültige Angaben entfallen */
  environment?: { hazards?: unknown };
  transformation?: { rotation?: number };
}

/** Kleinster Sinus zwischen stoßendem Block und Längsseite, bis zu dem die Spanne verlängert wird (sonst kein Stoß) */
const SPAN_MIN_SIN = 0.3;

/**
 * Trennwand-Spanne auf der Längsseite von `cl`, an die ein Blockende `p` (Richtung `into` in den stoßenden Block, halbe Tiefe
 * `half`) stößt – gleiche Prüfung wie onSide in blocksOfBuilding (Abstand der halben Tiefe ± 0,5 m, nicht an den Enden). Endpunkte
 * auf der Mittellinie von `cl`; null ohne Stoß.
 */
export function sideSpan(p: PtM, into: PtM, half: number, cl: readonly PtM[], ws: readonly number[] | undefined, width: number): PartySpan | null {
  for (let k = 0; k + 1 < cl.length; k++) {
    const h = (ws?.[k] ?? width) / 2;
    const a = cl[k]!;
    const d = sub(cl[k + 1]!, a);
    const l2 = dot(d, d);
    if (l2 < 1e-9) continue;
    const t = dot(sub(p, a), d) / l2;
    const along = Math.sqrt(l2);
    if (t * along < 0.5 || (1 - t) * along < 0.5) continue;
    const foot = { x: a.x + d.x * t, y: a.y + d.y * t };
    const off = len(sub(p, foot));
    if (Math.abs(off - h) > 0.5) continue;
    const u = { x: d.x / along, y: d.y / along };
    const sin = Math.abs(u.x * into.y - u.y * into.x);
    if (sin < SPAN_MIN_SIN) continue;
    const cross = u.x * (p.y - a.y) - u.y * (p.x - a.x);
    // das Blockende liegt auf der Fassadenlinie: seine Seitenlinien schneiden sie bei Station ± half / sin (schräger Stoß länger)
    const mid = t * along;
    const hw = half / sin;
    const s0 = Math.max(0, mid - hw);
    const s1 = Math.min(along, mid + hw);
    if (s1 - s0 < 0.5) continue;
    return { side: cross > 0 ? 'left' : 'right', a: { x: a.x + u.x * s0, y: a.y + u.y * s0 }, b: { x: a.x + u.x * s1, y: a.y + u.y * s1 } };
  }
  return null;
}

/**
 * Blöcke eines Engine-Gebäudes als BlockGeometry. Ein Blockende, das mit dem Ende eines anderen Blocks
 * zusammenfällt (≤ 0,5 m) oder auf dessen Längsseite liegt (Stoß), gilt als Trennwand zum Nachbarblock (keine Fenster).
 */
export function blocksOfBuilding(b: EngineBuildingLike): BlockGeometry[] {
  // Vieleck-Punkthaus mit Windmühlen-Teilung (Dok. 69 §13): ein Block je Wohnung
  const arms = fanArmBlocks(b as Parameters<typeof fanArmBlocks>[0]);
  if (arms.length) return arms;
  const blocks = b.detailing.type === 'detailed' ? (b.detailing.blocks ?? []) : [];
  const width = b.footprint.width;
  if (!width) return [];
  const ends = blocks.map((bl) => [bl.centerline[0]!, bl.centerline[bl.centerline.length - 1]!] as const);
  // Blockende am Ende eines anderen Blocks – oder auf dessen Längsseite (Laubengang-Ecke als Stoß, Engine Regel LG-2: der abgehende
  // Arm stößt mit seinem Anfang an die Hofseite des ankommenden, der bis an die Außenecke läuft)
  // Tiefe je Schenkel: Abstand der Hofseite nach der Tiefe des jeweiligen Segments des Nachbarblocks (Block.widths)
  const onSide = (p: PtM, cl: readonly PtM[], ws?: readonly number[]): boolean => {
    for (let i = 0; i + 1 < cl.length; i++) {
      const half = (ws?.[i] ?? width) / 2;
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const l2 = dot(d, d);
      if (l2 < 1e-9) continue;
      const t = dot(sub(p, a), d) / l2;
      const along = Math.sqrt(l2);
      // nur innerhalb der Längsseite (nicht an den Enden – dort gilt der Abstand der Endpunkte)
      if (t * along < 0.5 || (1 - t) * along < 0.5) continue;
      const off = len(sub(p, { x: a.x + d.x * t, y: a.y + d.y * t }));
      if (Math.abs(off - half) <= 0.5) return true;
    }
    return false;
  };
  const touches = (p: PtM, self: number): boolean =>
    ends.some((e, j) => j !== self && (len(sub(e[0], p)) <= 0.5 || len(sub(e[1], p)) <= 0.5)) || blocks.some((bl, j) => j !== self && onSide(p, bl.centerline, bl.widths));
  // Paket G2 (Dok. 56 §1.2): das Wandstück der Längsseite, an das ein Blockende stößt, ist Trennwand (Spanne = Breite des stoßenden
  // Blocks auf der Fassadenlinie, bei schrägem Stoß verlängert); sonst blieb es Fassade und bekam Fenster an der Brandwand
  const spans: PartySpan[][] = blocks.map(() => []);
  blocks.forEach((bl, i) => {
    const cl = bl.centerline;
    const n = cl.length;
    if (n < 2) return;
    const atEnd = [
      { p: cl[0]!, into: unit(sub(cl[1]!, cl[0]!)), w: bl.widths?.[0] ?? width },
      { p: cl[n - 1]!, into: unit(sub(cl[n - 2]!, cl[n - 1]!)), w: bl.widths?.[n - 2] ?? width },
    ];
    for (const e of atEnd) {
      blocks.forEach((other, j) => {
        if (j === i) return;
        const sp = sideSpan(e.p, e.into, e.w / 2, other.centerline, other.widths, width);
        if (sp) spans[j]!.push(sp);
      });
    }
  });
  const ring = closedRing(b.footprint);
  return blocks.map((bl, i) => ({
    centerline: bl.centerline.map((p) => ({ x: p.x, y: p.y })),
    width: bl.widths?.[0] ?? width,
    ...(bl.widths?.length ? { widths: bl.widths.slice() } : {}),
    numberOfFloors: bl.numberOfFloors,
    firstFloorHeight: bl.firstFloorHeight,
    floorHeight: bl.floorHeight,
    partyEnds: { start: touches(ends[i]![0], i), end: touches(ends[i]![1], i) },
    ...(spans[i]!.length ? { partySpans: spans[i] } : {}),
    ...(ring ? { sideTags: ringSideTags(ring, bl.centerline) } : {}),
    ...sideNoiseOf(bl.sideNoise),
    ...sideSunOf(bl.sideSun),
    ...hazardsOf(b.environment?.hazards, i),
    buildingRotationDeg: b.transformation?.rotation ?? 0,
    // Feldstücke als Rechtecke (Editor „Wohnung teilen“ schrieb Vielecke, fieldRects.ts)
    ...(bl.teilung ? { teilung: teilungWithRectFields(bl.teilung) } : {}),
    // Staffelgeschoss (Dok. 118, Engine staffelPlanBuilding): herausragende Kerne
    ...(bl.staffelCores || bl.staffelOutline?.length
      ? {
          staffel: {
            cores: (bl.staffelCores ?? []).map((c) => c.map((p) => ({ x: p.x, y: p.y }))),
            ...(bl.staffelOutline?.length ? { outline: bl.staffelOutline.map((p) => ({ x: p.x, y: p.y })), party: [...(bl.staffelParty ?? [])] } : {}),
          },
        }
      : {}),
  }));
}

const LPB_IDS = new Set(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']);
const NOISE_CLASSES = new Set(['quiet', 'moderate', 'loud', 'very_loud']);

/** Lärmwert einer Seite aus Gebäudedaten (unbekannte Herkunft): nur gültige Felder, sonst undefined. */
function noiseLevelOf(v: unknown): FacadeNoiseLevel | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: FacadeNoiseLevel = {};
  if (typeof o['levelDbA'] === 'number' && Number.isFinite(o['levelDbA']) && o['levelDbA'] >= 0 && o['levelDbA'] <= 140) out.levelDbA = o['levelDbA'];
  // Lärmkarten (Dok. 49 U1): Lnight (UMW-L9) und Lden (UMW-L11); wirken nur zusammen mit einer Tagangabe
  for (const k of ['levelNightDbA', 'levelDenDbA'] as const) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 140) out[k] = v;
  }
  if (typeof o['lpb'] === 'string' && LPB_IDS.has(o['lpb'])) out.lpb = o['lpb'] as FacadeNoiseLevel['lpb'];
  if (typeof o['class'] === 'string' && NOISE_CLASSES.has(o['class'])) out.class = o['class'] as FacadeNoiseLevel['class'];
  if (out.levelDbA === undefined && out.lpb === undefined && out.class === undefined) return undefined;
  if (typeof o['source_de'] === 'string' && o['source_de'].length <= 200) out.source_de = o['source_de'];
  return out;
}

/** BlockGeometry.sideNoise aus den Blockdaten des Gebäudes (Schnittstelle für Lärmkarten), leer ohne gültige Angabe. */
export function sideNoiseOf(v: unknown): { sideNoise?: NonNullable<BlockGeometry['sideNoise']> } {
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  const out: NonNullable<BlockGeometry['sideNoise']> = {};
  for (const k of ['right', 'left', 'start', 'end'] as const) {
    const n = noiseLevelOf(o[k]);
    if (n) out[k] = n;
  }
  return Object.keys(out).length ? { sideNoise: out } : {};
}

const num = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined;

/** Besonnung eines Mittellinien-Segments (Gebäudekoordinaten a → b) */
export interface SunSegmentLevel {
  a: PtM;
  b: PtM;
  hours21Mar?: number;
  hours17Jan?: number;
  vscPct?: number;
}
/** Besonnung einer Seite, optional je Segment */
export type SideSunLevel = FacadeSunLevel & { bySeg?: SunSegmentLevel[] };

/** Höchster Abstand (m) zwischen Kantenmitte und Segment der Sonnenrechnung (Teilstücke, gerade gerückte schiefe Ecken) */
const SUN_SEG_MATCH_M = 3;
/** Mindestübereinstimmung der Richtung (cos ≈ 25°: gerade gerückte schiefe Ecken bis MAX_SKEW_DEG) */
const SUN_SEG_MATCH_COS = 0.9;

function distPointSegM(p: PtM, a: PtM, b: PtM): number {
  const d = sub(b, a);
  const l2 = dot(d, d);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0;
  return len(sub(p, { x: a.x + d.x * t, y: a.y + d.y * t }));
}

function levelOnly(v: SideSunLevel | undefined): FacadeSunLevel | undefined {
  if (!v) return undefined;
  const { bySeg: _b, ...rest } = v;
  void _b;
  return rest;
}

/**
 * Besonnung einer Längskante (Mittellinien-Segment p → q des Teilstücks, Gebäudekoordinaten): das Segment der Sonnenrechnung mit
 * gleicher Richtung, das der Kantenmitte am nächsten liegt (≤ SUN_SEG_MATCH_M); sonst der Wert der Seite.
 */
export function sideSunOfEdge(v: SideSunLevel | undefined, p: PtM, q: PtM): FacadeSunLevel | undefined {
  if (!v) return undefined;
  const base = levelOnly(v)!;
  if (!v.bySeg?.length) return base;
  const d = unit(sub(q, p));
  const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  let best: { s: SunSegmentLevel; dist: number } | null = null;
  for (const s of v.bySeg) {
    if (dot(unit(sub(s.b, s.a)), d) < SUN_SEG_MATCH_COS) continue;
    const dist = distPointSegM(mid, s.a, s.b);
    if (dist <= SUN_SEG_MATCH_M && (!best || dist < best.dist)) best = { s, dist };
  }
  if (!best) return base;
  const { a: _a, b: _bb, ...vals } = best.s;
  void _a;
  void _bb;
  return { ...base, ...vals };
}

/** Besonnungswert einer Seite aus Gebäudedaten (unbekannte Herkunft): nur gültige Felder, sonst undefined. */
function sunLevelOf(v: unknown): SideSunLevel | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const out: SideSunLevel = {};
  const h21 = num(o['hours21Mar'], 0, 24);
  const h17 = num(o['hours17Jan'], 0, 24);
  const vsc = num(o['vscPct'], 0, 100);
  if (h21 !== undefined) out.hours21Mar = h21;
  if (h17 !== undefined) out.hours17Jan = h17;
  if (vsc !== undefined) out.vscPct = vsc;
  if (h21 === undefined && h17 === undefined && vsc === undefined) return undefined;
  if (typeof o['source_de'] === 'string' && o['source_de'].length <= 200) out.source_de = o['source_de'];
  const pt = (x: unknown): PtM | undefined => {
    const r = x as { x?: unknown; y?: unknown } | null;
    return r && typeof r.x === 'number' && typeof r.y === 'number' && Number.isFinite(r.x) && Number.isFinite(r.y) ? { x: r.x, y: r.y } : undefined;
  };
  if (Array.isArray(o['bySeg'])) {
    const segs: SunSegmentLevel[] = [];
    for (const e of (o['bySeg'] as unknown[]).slice(0, 64)) {
      if (!e || typeof e !== 'object') continue;
      const r = e as Record<string, unknown>;
      const a = pt(r['a']);
      const b = pt(r['b']);
      if (!a || !b) continue;
      const s: SunSegmentLevel = { a, b };
      const sh21 = num(r['hours21Mar'], 0, 24);
      const sh17 = num(r['hours17Jan'], 0, 24);
      const sv = num(r['vscPct'], 0, 100);
      if (sh21 !== undefined) s.hours21Mar = sh21;
      if (sh17 !== undefined) s.hours17Jan = sh17;
      if (sv !== undefined) s.vscPct = sv;
      if (sh21 !== undefined || sh17 !== undefined || sv !== undefined) segs.push(s);
    }
    if (segs.length) out.bySeg = segs;
  }
  return out;
}

/** BlockGeometry.sideSun aus den Blockdaten des Gebäudes (Schnittstelle Sonnenrechnung), leer ohne gültige Angabe. */
export function sideSunOf(v: unknown): { sideSun?: NonNullable<BlockGeometry['sideSun']> } {
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  const out: NonNullable<BlockGeometry['sideSun']> = {};
  for (const k of ['right', 'left', 'start', 'end'] as const) {
    const n = sunLevelOf(o[k]);
    if (n) out[k] = n;
  }
  return Object.keys(out).length ? { sideSun: out } : {};
}

/**
 * BlockGeometry.hazards aus den Gebäudedaten (Schnittstelle Standortgefahren), leer ohne gültige Angabe. Mit `blockIndex`
 * gelten die Hochwasser- und Starkregenwerte des Blocks aus `hazards.blocks` (Werte am jeweiligen Baukörper, Paket U3) vor
 * denen des Gebäudes; Radon und Störfall gelten für das ganze Gebäude. Eine eigene Angabe am Gebäude (manuelle Korrektur)
 * schreibt der Server (apps/api applyEnvironment) in jeden Eintrag von `hazards.blocks`, sie hat so auch hier Vorrang.
 */
export function hazardsOf(v: unknown, blockIndex?: number): { hazards?: SiteHazardsInput } {
  if (!v || typeof v !== 'object') return {};
  const site = v as Record<string, unknown>;
  const per = blockIndex !== undefined && Array.isArray(site['blocks'])
    ? (site['blocks'] as unknown[]).find((x): x is Record<string, unknown> => !!x && typeof x === 'object' && (x as Record<string, unknown>)['blockIndex'] === blockIndex)
    : undefined;
  // Liste vorhanden, aber ohne Eintrag des Blocks: Hochwasser/Starkregen dieses Blocks nicht bekannt (keine Wirkung)
  const blockList = blockIndex !== undefined && Array.isArray(site['blocks']);
  const o: Record<string, unknown> = blockList
    ? { ...site, floodHQ100: per?.['floodHQ100'], floodHQextrem: per?.['floodHQextrem'], floodDesignated: per?.['floodDesignated'], heavyRainDepthM: per?.['heavyRainDepthM'] }
    : site;
  const out: SiteHazardsInput = {};
  if (typeof o['floodHQ100'] === 'boolean') out.floodHQ100 = o['floodHQ100'];
  if (typeof o['floodHQextrem'] === 'boolean') out.floodHQextrem = o['floodHQextrem'];
  if (typeof o['floodDesignated'] === 'boolean') out.floodDesignated = o['floodDesignated'];
  const fd = num(o['floodDepthM'], 0, 20);
  if (fd !== undefined) out.floodDepthM = fd;
  const hr = num(o['heavyRainDepthM'], 0, 20);
  if (hr !== undefined) out.heavyRainDepthM = hr;
  const r = o['radon'];
  if (r && typeof r === 'object') {
    const ro = r as Record<string, unknown>;
    const radon: NonNullable<SiteHazardsInput['radon']> = {};
    const pot = num(ro['potential'], 0, 10000);
    if (pot !== undefined) radon.potential = pot;
    if (typeof ro['precautionArea'] === 'boolean') radon.precautionArea = ro['precautionArea'];
    if (Object.keys(radon).length) out.radon = radon;
  }
  const sv = o['seveso'];
  if (sv && typeof sv === 'object') {
    const so = sv as Record<string, unknown>;
    const d = num(so['distanceM'], 0, 1e6);
    const g = num(so['guidanceDistanceM'], 0, 1e5);
    if (d !== undefined) out.seveso = { distanceM: d, ...(g !== undefined ? { guidanceDistanceM: g } : {}) };
  }
  if (Array.isArray(o['sources_de'])) {
    const src = o['sources_de'].filter((x): x is string => typeof x === 'string' && x.length <= 300).slice(0, 20);
    if (src.length) out.sources_de = src;
  }
  return Object.keys(out).length ? { hazards: out } : {};
}

/** Geschlossener Ring der Footprint-Mittellinie (Blockrand mit Innenhof), sonst null. */
function closedRing(fp: EngineBuildingLike['footprint']): PtM[] | null {
  const pts = fp.type === 'polyline' ? fp.points ?? [] : [];
  if (pts.length < 4 || len(sub(pts[0]!, pts[pts.length - 1]!)) > 0.5) return null;
  return pts.slice(0, -1);
}

function insideRing(ring: readonly PtM[], p: PtM): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, c = ring[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Lärmseite im geschlossenen Blockrand (Nutzer 14.11.2026: „alle straßenzugewandten Seiten sind lärmbelastet … Schlafräume
 * an den straßenabgewandten Seiten, Wohnräume zur Straße“): die Außenseite ist Straße/laut, die Hofseite ruhig.
 * Seite links/rechts der Laufrichtung des ersten Segments, geprüft mit einem Punkt knapp neben der Mittellinie.
 */
function ringSideTags(ring: readonly PtM[], cl: readonly PtM[]): NonNullable<BlockGeometry['sideTags']> {
  const a = cl[0]!, c = cl[1] ?? cl[0]!;
  const d = unit(sub(c, a));
  const mid = { x: (a.x + c.x) / 2 - d.y * 0.2, y: (a.y + c.y) / 2 + d.x * 0.2 };
  const street: FacadeTag[] = ['street', 'noisy'];
  const court: FacadeTag[] = ['court', 'quiet'];
  return insideRing(ring, mid) ? { left: court, right: street } : { left: street, right: court };
}

/**
 * Teilt einen Block an schiefen Knicken (nicht rechtwinklig) in gerade Teilstücke, die sich an der inneren Ecke
 * berühren; der Keil an der Außenecke bleibt frei. Rechtwinklige Knicke bleiben im Teilstück (Winkel-Grundrisse).
 * Die Trennstellen werden als Trennwand ohne Fenster markiert. Ohne schiefe Knicke: [block].
 */
export function splitObliqueCorners(block: BlockGeometry, all = false): BlockGeometry[] {
  const { pts: cl, ws: depth } = simplifyW(block.centerline, blockDepths(block));
  if (cl.length < 3) return [block];
  const uniform = depth.every((d) => Math.abs(d - depth[0]!) < 1e-6);
  const parts: BlockGeometry[] = [];
  let start: PtM = cl[0]!;
  let pts: PtM[] = [start];
  let ptsW: number[] = [];
  let startParty = block.partyEnds?.start ?? false;
  /** Teilstück mit eigener Tiefe je Segment (Tiefe je Schenkel); bei einheitlicher Tiefe wie bisher ohne Liste */
  const piece = (centerline: PtM[], ws: number[], partyEnds: BlockGeometry['partyEnds']): BlockGeometry => {
    const { widths: _w, ...rest } = block;
    void _w;
    return uniform ? { ...block, teilung: undefined, centerline, partyEnds } : { ...rest, teilung: undefined, centerline, partyEnds, width: ws[0]!, widths: ws };
  };
  for (let k = 1; k < cl.length - 1; k++) {
    const p = cl[k]!;
    const dIn = unit(sub(p, cl[k - 1]!));
    const dOut = unit(sub(cl[k + 1]!, p));
    const cross = dIn.x * dOut.y - dIn.y * dOut.x;
    const cos = dot(dIn, dOut);
    const orthogonal = Math.abs(cos) < 0.0175; // ≈ 1°
    if ((orthogonal && !all) || Math.abs(cross) < 1e-6) {
      ptsW.push(depth[k - 1]!);
      pts.push(p);
      continue;
    }
    // innere Ecke: Gehrungspunkt auf der Innenseite der Drehung (links bei Linksdrehung); bei verschieden tiefen Schenkeln der
    // Schnitt der beiden Innenfassaden
    const s = cross > 0 ? 1 : -1;
    const nIn = { x: -dIn.y, y: dIn.x };
    const nOut = { x: -dOut.y, y: dOut.x };
    const m = miterOffset(nIn, nOut, depth[k - 1]! / 2, depth[k]! / 2);
    const inner = { x: p.x + s * m.x, y: p.y + s * m.y };
    const eIn = dot(sub(inner, p), dIn); // ≤ 0: Teilstück endet vor dem Knick
    const eOut = dot(sub(inner, p), dOut); // ≥ 0: nächstes beginnt nach dem Knick
    const end = { x: p.x + dIn.x * eIn, y: p.y + dIn.y * eIn };
    // Teilung wird unten auf die Teilstücke verteilt (jedes Stück trägt die Kerne/Felder seines Arms, eigener Rahmen)
    parts.push(piece([...pts, end], [...ptsW, depth[k - 1]!], { start: startParty, end: true }));
    start = { x: p.x + dOut.x * eOut, y: p.y + dOut.y * eOut };
    pts = [start];
    ptsW = [];
    startParty = true;
  }
  if (!parts.length) return [block];
  pts.push(cl[cl.length - 1]!);
  ptsW.push(depth[depth.length - 1]!);
  parts.push(piece(pts, ptsW, { start: startParty, end: block.partyEnds?.end ?? false }));
  // verankerte Teilung über die schiefe Ecke retten: jeder Kern/jedes Feld an das Teilstück seines Arms (Schwerpunkt),
  // damit jedes Stück mit fixedCores + anchoredDivision schnell plant (≈1 Skelett statt der freien Suche über 12).
  if (block.teilung) {
    const split = splitTeilung(block.teilung, parts.map((b) => b.centerline));
    parts.forEach((b, i) => { b.teilung = split[i]; b.fromTeilung = true; });
  }
  // Teilstücke unter 6 m Länge tragen keinen Grundriss und bleiben frei
  return parts.filter((b) => len(sub(b.centerline[b.centerline.length - 1]!, b.centerline[0]!)) >= 6);
}

/**
 * Laubengang-Eckabschnitt (Engine LG4–6_corner, eine Ecke, Teilung mit Zugang 'laubengang') als Stoß zweier gerader Teilstücke
 * (Regel LG-2c, Prüfung 15.11.2026): der Generator plant den Laubengang über Eck weder verankert (feste Kerne an zwei Armen, A-16)
 * noch frei in vertretbarer Zeit (96–111 s, fast nur 1-Zi-Wohnungen). Wie an den rechtwinkligen Stoß-Ecken der Engine wird die Ecke
 * deshalb in der rechtwinkligen Fassung geteilt: der erste Arm läuft bis an die Außenecke (Giebel, Eckwohnung mit zwei
 * Straßenfassaden), der zweite beginnt an dessen Hofseite (Trennwand vor der Galerie des ersten). Jedes Teilstück trägt Kerne,
 * Felder und Galerie seines Arms (splitTeilung) und plant als gerader Laubengang. An einer schiefen Ecke (bis MAX_SKEW_DEG) bekommen
 * beide Teilstücke den Knick zum Zurückdrehen: der zweite Arm dreht starr um die Innenecke, das Eckquadrat des ersten wird auf das
 * echte Viereck verzogen – die Stirnwand des zweiten Arms liegt danach genau auf der verzogenen Hofseite des ersten.
 * null: kein Laubengang-Eckabschnitt (oder Knick zu schief).
 */
export function laubengangCornerParts(block: BlockGeometry): { parts: BlockGeometry[]; bends: SkewBend[] } | null {
  if (block.teilung?.access !== 'laubengang') return null;
  // Eckkern mit Laubengängen: der Winkel bleibt ganz (ein Kern für beide Arme)
  if (block.teilung.eckkern) return null;
  const { pts: cl0, ws: depth0 } = simplifyW(block.centerline, blockDepths(block));
  if (cl0.length !== 3) return null;
  const dA0 = unit(sub(cl0[1]!, cl0[0]!));
  const dB0 = unit(sub(cl0[2]!, cl0[1]!));
  const dev = Math.abs((Math.acos(Math.max(-1, Math.min(1, dot(dA0, dB0)))) * 180) / Math.PI - 90);
  if (dev > MAX_SKEW_DEG) return null;
  const blk: BlockGeometry = { ...block, centerline: cl0, ...(block.widths ? { widths: depth0 } : {}) };
  const r = rectifyBends(blk);
  const rect: BlockGeometry = r ? { ...rectifiedWithSpans(blk, r), teilung: rectifyTeilung(block.teilung, blk, r.bends) } : blk;
  const [a, K, b] = rect.centerline as [PtM, PtM, PtM];
  // Tiefe je Schenkel: der erste Arm reicht um die halbe Tiefe des zweiten über den Knick (bis an dessen Außenfassade), der zweite
  // beginnt um die halbe Tiefe des ersten hinter dem Knick (an dessen Hofseite); jedes Teilstück behält die Tiefe seines Arms
  const [wA, wB] = depth0 as [number, number];
  const dA = unit(sub(K, a));
  const dB = unit(sub(b, K));
  const { widths: _w, ...base } = rect;
  void _w;
  const own = (w: number): Pick<BlockGeometry, 'width' | 'widths'> => (Math.abs(wA - wB) < 1e-6 ? { width: block.width } : { width: w, widths: [w] });
  const A: BlockGeometry = { ...base, ...own(wA), teilung: undefined, centerline: [a, { x: K.x + dA.x * (wB / 2), y: K.y + dA.y * (wB / 2) }], partyEnds: { start: block.partyEnds?.start ?? false, end: false } };
  const B: BlockGeometry = { ...base, ...own(wB), teilung: undefined, centerline: [{ x: K.x + dB.x * (wA / 2), y: K.y + dB.y * (wA / 2) }, b], partyEnds: { start: true, end: block.partyEnds?.end ?? false } };
  // Paket G2 (Dok. 56 §1.2): die letzten wB m der Hofseite des ersten Arms sind der Stoß des zweiten – Trennwand statt Fassade
  // (vorher ohne Tag: Fenster der Eckwohnung an der Brandwand)
  const turn = dA.x * dB.y - dA.y * dB.x;
  A.partySpans = [
    ...(A.partySpans ?? []),
    { side: turn > 0 ? 'left' : 'right', a: { x: K.x - dA.x * (wB / 2), y: K.y - dA.y * (wB / 2) }, b: { x: K.x + dA.x * (wB / 2), y: K.y + dA.y * (wB / 2) } },
  ];
  const parts = [A, B];
  const split = splitTeilung(rect.teilung!, parts.map((p) => p.centerline));
  // Felder auf das eigene Teilstück zuschneiden (Prüfung 15.11.2026, Trapez-Blockrand 80,5°): an der spitzen Ecke ragt das erste Feld
  // des zweiten Arms nach dem Zurückdrehen mit seiner schrägen Stirnwand bis 1,4 m in das Eckquadrat des ersten Arms; mit dem
  // überstehenden Feld legte der Generator dort ein zu großes Schlafen mit zu kleinem Fenster (LBO-FENSTER) und die Ecke fiel auf
  // die freie Suche. Der Keil gehört im Grundriss zum Eckquadrat des ersten Arms (er wird beim Zurückdrehen dorthin verzogen).
  const cut = (t: Teilung | undefined, p0: PtM, n: PtM): Teilung | undefined =>
    t && { ...t, fields: t.fields.map((f) => ({ ...f, rects: f.rects.map((q) => clipHalfPlane(q, p0, n)).filter((q) => q.length >= 3) })) };
  const startB = B.centerline[0]!;
  const endA = A.centerline[1]!;
  split[0] = cut(split[0], endA, { x: -dA.x, y: -dA.y });
  split[1] = cut(split[1], startB, dB);
  parts.forEach((p, i) => {
    p.teilung = split[i];
    p.fromTeilung = true;
  });
  // Lärmwerte der Stirnseiten: die Außenecke (Ende des ersten Arms) und der Stoß (Anfang des zweiten) sind keine Blockenden
  if (A.sideNoise) {
    const { end: _e, ...rest } = A.sideNoise;
    void _e;
    A.sideNoise = rest;
  }
  if (B.sideNoise) {
    const { start: _s, ...rest } = B.sideNoise;
    void _s;
    B.sideNoise = rest;
  }
  if (A.sideSun) {
    const { end: _e, ...rest } = A.sideSun;
    void _e;
    A.sideSun = rest;
  }
  if (B.sideSun) {
    const { start: _s, ...rest } = B.sideSun;
    void _s;
    B.sideSun = rest;
  }
  // Lärmseite in schiefen Ecken: wie blockToGenInputs (Rückfall ohne Lärmangaben über skewNoise false)
  return { parts, bends: r ? r.bends : [] };
}

/** Polygon auf die Halbebene dot(q − p0, n) ≥ 0 zuschneiden (Sutherland–Hodgman, konvexe und einfache Polygone). */
export function clipHalfPlane(poly: readonly PtM[], p0: PtM, n: PtM): PtM[] {
  const side = (q: PtM): number => dot(sub(q, p0), n);
  const out: PtM[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const sa = side(a);
    const sb = side(b);
    if (sa >= -1e-9) out.push(a);
    if ((sa >= -1e-9) !== (sb >= -1e-9)) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * Eckgelenke der schiefen Knicke in Plan-Koordinaten (GenInput.skewJoints): Innenecke, Richtungen in beide Schenkel und Tiefen wie
 * im Rückdrehen (host/skew.ts skewDTO: u längs dBrect, v längs −dA). Der Generator bevorzugt damit starr zurückdrehbare Grundrisse.
 */
export function skewJointsOf(bends: readonly SkewBend[], frame: BlockFrame): SkewJointInput[] {
  const toPlan = (p: PtM): Vec2 => {
    const dx = p.x - frame.origin.x;
    const dy = p.y - frame.origin.y;
    return { x: Math.round((dx * frame.ex.x + dy * frame.ex.y - frame.shift.x) * 1000), y: Math.round((dx * frame.ey.x + dy * frame.ey.y - frame.shift.y) * 1000) };
  };
  const vec = (d: PtM): Vec2 => ({ x: d.x * frame.ex.x + d.y * frame.ex.y, y: d.x * frame.ey.x + d.y * frame.ey.y });
  return bends.filter((b) => !!b.P).map((b) => ({
    p: toPlan(b.P),
    intoA: vec({ x: -b.dA.x, y: -b.dA.y }),
    intoB: vec(b.dBrect),
    spanU: Math.round(2 * b.h * 1000),
    spanV: Math.round(2 * (b.hB ?? b.h) * 1000),
    tan: Math.tan(Math.abs(b.delta)),
    shrink: skewRoomMinScale([b]) > 1,
  }));
}

/**
 * Block → ein oder mehrere Generator-Eingaben. Knicke, die höchstens MAX_SKEW_DEG vom rechten Winkel abweichen, werden
 * nicht geteilt: der Block wird rechtwinklig geplant (Teilung mitgedreht) und danach über `parts[0].skew` zurückgedreht
 * (`placeDTO(dto, frame, skew)`); die Übergangswohnung des zweiten Schenkels wird zum Trapez. Liegt ein Knick darüber,
 * wird wie bisher geteilt (siehe splitObliqueCorners).
 */
/** Vieleck-Staffelgeschoss an einer schiefen Ecke: rechtwinklige Fassung mit Knickdaten zum Zurückdrehen (null: nicht schief / nicht planbar) */
function staffelSkewInput(block: BlockGeometry, project: ProjectSettings): Extract<ReturnType<typeof blockToGenInputs>, { ok: true }> | null {
  const r = rectifyBends(block);
  if (!r?.bends.length) return null;
  const st = rectifyStaffel(block, r.bends);
  if (!st) return null;
  const { turnedCores, ...stGeom } = st;
  const rect: BlockGeometry = { ...r.block, ...stGeom, ...(block.teilung ? { teilung: rectifyTeilung(block.teilung, block, r.bends) } : {}) };
  const a = blockToGenInput(rect, project);
  if (!a.ok) return null;
  const i = a.input;
  const profile: Record<string, unknown> = { state: i.state, funding: i.funding, mode: i.mode };
  for (const k of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations', 'learnedRoomScale'] as const) if (i[k] !== undefined) profile[k] = i[k];
  // zurückgedrehte Ecke: Kern an die Fassadeninnenkante wie im Regelgeschoss (Nutzer 12.12.2026)
  const { coreFacadeFlush: flush, ...plain } = i;
  const input = flush && process.env['SKEW_CORE_INNER'] !== '0' && project.skewCoreInner !== false ? { ...plain, coreInnerFlush: true } : i;
  // Kerne von unten (Nutzer 17.12.2026: Treppen in allen Geschossen exakt gleich): Zurückdrehen als genaue Umkehrung von rectifyStaffel
  const exact = (i: number) => (block.fixedCoreLayouts?.length ? { coreExact: true as const, turnedCores: turnedCores[i] ?? [] } : {});
  return { ok: true, parts: [{ ...a, input, skew: r.bends.map((b, bi) => ({ ...b, profile, ...exact(bi), ...(block.teilung?.user ? { userTeilung: true as const } : {}) })) }], split: false, skewed: true };
}

export function blockToGenInputs(block: BlockGeometry, project: ProjectSettings): { ok: true; parts: (Extract<AdapterResult, { ok: true }> & { skew?: SkewBend[] })[]; split: boolean; skewed?: boolean; /** schiefe Ecke mit Lärmangaben: ohne Grundriss mit skewNoise false erneut rechnen */ quietRetry?: true; /** spitzes Gelenk mit Reserve geplant (skewRoomMinScale); Rückfall ohne Reserve möglich */ reserved?: boolean } | { ok: false; reason_de: string } {
  // Vieleck-Staffelgeschoss (Dok. 118): ein Lauf über den ganzen Umriss, ohne Teilen an Ecken und ohne Knotenmodule
  if (block.staffel?.outline) {
    // schiefe Ecke (Nutzer 17.12.2026): wie das Regelgeschoss rechtwinklig planen und zurückdrehen – sonst bekam der Generator ein
    // Vieleck mit schrägen Kanten, fand kein Grundgerüst (A-10, ANCHOR-INCOMPATIBLE) und die Ecke blieb schematisch
    const sk = project.splitCorners !== 'all' && process.env['STAFFEL_SKEW'] !== '0' ? staffelSkewInput(block, project) : null;
    if (sk) return sk;
    const a = blockToGenInput(block, project);
    return a.ok ? { ok: true, parts: [a], split: false } : a;
  }
  // Windmühle (Dok. 69 §13): Wohnung eines Vieleck-Punkthauses – rechteckige Platte, danach auf das Vieleck gesetzt
  const arm = fanArmOf(block);
  if (arm) {
    const a = fanArmGenInput(block, arm, project);
    return a.ok ? { ok: true, parts: [a], split: false } : a;
  }
  // Knotenmodul (Dok. 70): Keil einer stumpfen Ecke – Eckwohnung rechtwinklig um den eigenen Kern, danach auf die Schrägen gesetzt
  const keil = keilOf(block);
  if (keil) {
    const a = keilGenInput(block, keil, project);
    return a.ok ? { ok: true, parts: [a], split: false } : a;
  }
  // Fugenabschnitt A mit Fuß unter dem Treppenhaus (Dok. 70 §7)
  const fuge = fugeOf(block);
  if (fuge) {
    const a = fugeGenInput(block, fuge, project);
    return a.ok ? { ok: true, parts: [a], split: false } : a;
  }
  const lg = project.splitCorners !== 'all' ? laubengangCornerParts(block) : null;
  if (lg) {
    const parts: (Extract<AdapterResult, { ok: true }> & { skew?: SkewBend[] })[] = [];
    // schiefe Laubengang-Ecke: Lärmseite wie in den übrigen schiefen Ecken (Umweltfaktoren) – mit Lärmangaben zuerst, Rückfall des
    // Servers ohne sie (skewNoise false, quietRetry)
    const quiet = lg.bends.length > 0 && project.skewNoise === false;
    const hasNoise = lg.bends.length > 0 && lg.parts.some((p) => !!(p.sideTags || p.sideNoise));
    let reserved = false;
    for (const [pi, p0] of lg.parts.entries()) {
      let p = p0;
      if (quiet) {
        const { sideTags: _t, sideNoise: _n, ...stripped } = p0;
        void _t;
        void _n;
        p = stripped;
      }
      const a = blockToGenInput(p, project);
      if (!a.ok) return a;
      if (!lg.bends.length) {
        parts.push(a);
        continue;
      }
      const i = a.input;
      const profile: Record<string, unknown> = { state: i.state, funding: i.funding, mode: i.mode };
      for (const k of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations', 'learnedRoomScale'] as const) if (i[k] !== undefined) profile[k] = i[k];
      // Reserve auf die Mindestmaße nur für den ersten Arm: nur sein Eckquadrat wird beim Zurückdrehen verzogen, der zweite Arm
      // dreht starr (Prüfung 15.11.2026, Trapez-Blockrand 80,5°/99,5°: mit der Reserve fanden die 1-Zi-Felder von 4,9–5,5 m beider
      // Arme keinen Grundriss, die Ecken fielen auf die freie Suche). Die Regelprüfung nach dem Zurückdrehen (skewAcceptor) bleibt.
      // Rückfall des Servers ohne Reserve (skewReserve false) wie bei den übrigen schiefen Ecken.
      const k = pi === 0 ? skewRoomMinScale(lg.bends) : 1;
      const reserve = k > 1 && project.skewReserve !== false;
      if (reserve) reserved = true;
      const { coreFacadeFlush: _flush, ...plain0 } = a.input; // zurückgedrehte Ecke: Kern an die Fassadeninnenkante (Nutzer 12.12.2026)
      const plain = _flush && process.env['SKEW_CORE_INNER'] !== '0' && project.skewCoreInner !== false ? { ...plain0, coreInnerFlush: true } : plain0;
      const input0 = reserve ? { ...plain, options: { ...(plain.options ?? {}), skewRoomMinScale: k } } : plain;
      const joints = project.skewChains === true ? skewJointsOf(lg.bends, a.frame) : [];
      const input = joints.length ? { ...input0, skewJoints: joints } : input0;
      parts.push({ ...a, input, skew: lg.bends.map((bd) => ({ ...bd, profile, ...(block.teilung?.user ? { userTeilung: true as const } : {}) })) });
    }
    return {
      ok: true,
      parts,
      split: false,
      ...(lg.bends.length ? { skewed: true } : {}),
      ...(hasNoise && !quiet ? { quietRetry: true as const } : {}),
      ...(reserved ? { reserved: true } : {}),
    };
  }
  if (project.splitCorners !== 'all') {
    const r = rectifyBends(block);
    if (r) {
      const rb = rectifiedWithSpans(block, r);
      const rect0: BlockGeometry = block.teilung ? { ...rb, teilung: rectifyTeilung(block.teilung, block, r.bends) } : rb;
      // Lärmseite (UMW-L*) auch in leicht schiefen Ecken; mit ihr verwarf das Zurückdrehen in der Eck-Matrix 14.11.2026
      // alle Kandidaten dreier 84°-Ecken, die ohne sie planten – daher der Rückfall ohne Lärmangaben (skewNoise false,
      // Server/Eck-Matrix rechnen die Ecke dann noch einmal, wenn sie keinen Grundriss bekommt)
      const hasNoise = !!(rect0.sideTags || rect0.sideNoise);
      const quiet = project.skewNoise === false;
      const { sideTags: _t, sideNoise: _n, ...stripped } = rect0;
      void _t;
      void _n;
      const rect: BlockGeometry = quiet ? stripped : rect0;
      const a = blockToGenInput(rect, project);
      if (a.ok) {
        // Profil-Eingaben mitgeben: die Regelprüfung nach dem Zurückdrehen holt ihre Schwellen aus demselben Profil wie der Generator
        const i = a.input;
        const profile: Record<string, unknown> = { state: i.state, funding: i.funding, mode: i.mode };
        for (const k of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations', 'learnedRoomScale'] as const) if (i[k] !== undefined) profile[k] = i[k];
        // spitzes Gelenk: Reserve auf die Mindestmaße der Räume (sie schrumpfen beim Zurückdrehen), siehe skewRoomMinScale
        const k = skewRoomMinScale(r.bends);
        const reserve = k > 1 && project.skewReserve !== false;
        const { coreFacadeFlush: _flush, ...plain0 } = a.input; // zurückgedrehte Ecke: Kern an die Fassadeninnenkante (Nutzer 12.12.2026)
      const plain = _flush && process.env['SKEW_CORE_INNER'] !== '0' && project.skewCoreInner !== false ? { ...plain0, coreInnerFlush: true } : plain0;
        const input0 = reserve ? { ...plain, options: { ...(plain.options ?? {}), skewRoomMinScale: k } } : plain;
        const joints = project.skewChains === true ? skewJointsOf(r.bends, a.frame) : [];
        const input = joints.length ? { ...input0, skewJoints: joints } : input0;
        return { ok: true, parts: [{ ...a, input, skew: r.bends.map((b) => ({ ...b, profile, ...(block.teilung?.user ? { userTeilung: true as const } : {}) })) }], split: false, skewed: true, ...(hasNoise && !quiet ? { quietRetry: true as const } : {}), ...(reserve ? { reserved: true } : {}) };
      }
    }
  }
  const pieces = splitObliqueCorners(block, project.splitCorners === 'all');
  const parts: Extract<AdapterResult, { ok: true }>[] = [];
  for (const b of pieces) {
    const a = blockToGenInput(b, project);
    if (!a.ok) return a;
    parts.push(a);
  }
  if (!parts.length) return { ok: false, reason_de: 'Teilstücke zu kurz' };
  // geteilt auch dann, wenn ein kurzes Reststück an einem schiefen Knick weggelassen wurde
  const changed = pieces.length > 1 || pieces[0] !== block;
  return { ok: true, parts, split: changed };
}
