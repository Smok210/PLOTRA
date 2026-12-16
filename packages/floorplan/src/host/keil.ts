/**
 * Knotenmodul „Kern im Keil“ (Dok. 70 §7, Nutzerskizze 21.11.2026, Engine knot.ts): Grundrisse am Keil einer stumpfen Ecke.
 *
 * Treppenhaus polygonal an der Innenecke: Block aus Treppe und Aufzug rechtwinklig zu Flügel B (Querkern des Generators, eigener Kern
 * des Keil-Plans), Podest zur Außenecke; Schacht hinter dem Aufzug und Podest-Verlängerung bis Schnitt A' nehmen den Winkel auf (vom
 * Host gezeichnet). Die Grundrisse planen die Wohnungen rechtwinklig und setzen sie danach auf ihren echten Umriss (Stufe 1, Dok. 70 §7):
 *  - **Eckwohnung** (Rahmen B, unter dem Podest): rechtwinklige Platte mit der Fläche der echten Wohnung, danach zeilenweise auf die
 *    rechte Grenze (Fassade A, Wand unter dem Podest) gestreckt bzw. gestaucht;
 *  - **Fugenwohnung A** (Rahmen A): rechtwinklig geplant mit einem Ende in der Mitte zwischen Schnitt A' und dem Fuß unter dem
 *    Treppenhaus, danach zeilenweise auf beide verschoben (gestufter Übergang zur Podest-Verlängerung).
 * Jede Variante wird danach geprüft (Mindestfläche und -breite je Raum, Fensteranteil der Aufenthaltsräume); was die Regeln nicht
 * hält, wird nicht ausgeliefert.
 * Dok. 97 Stufe 1 (Nutzer 30.11.2026): die Eckwohnung wird zuerst neu gezogen statt gestreckt (keilRedraw – Raumfolge der Platte,
 * Wände als Geraden in Rahmen B bzw. A); erst wenn das die Regeln nicht hält, gestaucht (keilWarp) bzw. nur an den Rändern verschoben.
 * Dok. 97 Stufe 2: die Fugenwohnung A wird ebenso neu gezogen (fugeRedraw – Wände im Rahmen A, Ende auf Wand an der Eckwohnung, Seite
 * des Treppenhauses und Senkrechte durch P1); die bisherige Abbildung (fugeWarp) bleibt Rückfall.
 * Das Bauteilmodell von Keil und Fugenwohnung A liegt im Gebäuderahmen (bearbeitbar), sonst rechtwinklig (`skew.rectified`).
 */
import type { FacadeTagInput, FixedCore, GenInput, Polygon, Vec2 } from '@/model';
import { ENGINE_UNIT_TO_ZI, blockToGenInput, type AdapterResult, type BlockFrame, type BlockGeometry, type ProjectSettings, type PtM } from './adapter';
import type { SkewRules } from './skew';
import { modelToBuilding, rectifyModelByProbe, type FloorPlanModelDTO, type ProbeWall, type SkewedVariantLike } from './model';
import { checkPlanDTO, countByRule } from './dtoChecks';
import type { FloorPlanVariantDTO } from './dto';

/** Keil der Engine (Teilung.knot, kind 'keil') */
export interface KeilSpec {
  kind: 'keil';
  /** Rahmen A (Ursprung Ao, x längs Flügel A, y zur Innenseite) und Rahmen B (Ursprung Bo, x zum Keil, y zur Innenseite von B) */
  origin: PtM;
  ex: PtM;
  ey: PtM;
  originB: PtM;
  exB: PtM;
  eyB: PtM;
  w: number;
  theta: number;
  a: number;
  s: number;
  coreD: number;
  coreW: number;
  landing: number;
  /** Verschiebung des Blocks längs Schnitt B zur Eckwohnung (m) */
  slide?: number;
  /** Rahmen A: Keil, Schacht (Innenecke – Block – Senkrechte durch P1), Ecken des Blocks P1, P2 (Podestecke), P2s, Eckwohnung */
  keil: PtM[];
  /** Keil ohne den Fuß der Fugenwohnung A (fehlt bei älteren Teilungen) */
  net?: PtM[];
  shaft: PtM[];
  P1: PtM;
  P2: PtM;
  P2s: PtM;
  E: PtM[];
  /** Eckwohnung im Rahmen B */
  EB: PtM[];
  unitType: string;
}

/** Fugenabschnitt A mit Fuß (Teilung.knot, kind 'fuge') */
export interface FugeSpec {
  kind: 'fuge';
  origin: PtM;
  ex: PtM;
  ey: PtM;
  s: number;
  /** Ende im Keil: Wand zur Eckwohnung bei footX bis zur Podestecke P2, Seite des Blocks P2 → P2s (Tür) → P1, Senkrechte durch P1 */
  footX: number;
  P2: PtM;
  P2s: PtM;
  P1: PtM;
  /** um so viel länger geplant als bis Schnitt A' (m) */
  planExt?: number;
  /** Fläche des Fußes (m², für D-11 gegen die ganze Wohnung) */
  footArea?: number;
  /** als L-Platte planen (Engine KEIL_L_PLATE) */
  lPlate?: true;
  w: number;
}

/**
 * Abbildung Plan → echter Umriss: nur Punkte am Rand der Platte (Band einer Wandstärke) werden auf den Umriss verschoben, alles andere
 * bleibt, wo es ist – Innenwände bleiben gerade und rechtwinklig; Wände, die auf den Rand stoßen, werden auf ihrer Linie verlängert
 * oder gekürzt. `split`: Zeilen bzw. Spalten, an denen der Umriss knickt (dort werden Kanten geteilt).
 */
export type EdgeWarp = ((p: P) => P) & {
  split?: { rows: number[]; cols: number[] };
  /** Strecken (Plattenkoordinaten), an denen Linien geteilt werden – Kanten einer stückweise linearen Abbildung (fanBend) */
  cuts?: [P, P][];
  cutRows?: number[];
  /** Abbildung für alles außer der Randwand selbst (Räume, Innenwände): nur waagrecht, damit Wände an der Tür gerade bleiben */
  interior?: (p: P) => P;
  /** Linienzug liegt ganz im Randband (Wand am Ende) */
  isEdge?: (pts: P[]) => boolean;
  /** Linienabbildung (Dok. 97): Polygon bzw. Linienzug als Ganzes – jede Kante auf ihre Zielgerade, Ecken als Schnittpunkte */
  poly?: (pts: P[], closed: boolean) => P[];
  /** Spalten, an denen Wandflächen geteilt werden (wie cutRows) */
  cutCols?: number[];
  /** Drehung starrer Gruppen (Möbel) an ihrem Mittelpunkt (rad) */
  rotAt?: (c: P) => number;
  /** neue Mitte starrer Gruppen (Möbel) aus Mitte und Umriss (Rahmen); sonst die Abbildung der Mitte */
  rigid?: (c: P, box: { x0: number; y0: number; x1: number; y1: number }) => P;
};

const G = 0.125;
/** größte Fläche der rechtwinklig geplanten Eckwohnung (m², 2 Zi mit Wohnküche ≤ Höchstfläche B2) */
const KEIL_PLATE_MAX_AREA = 72;
/** Fugenwohnung A: Breite der Zone vor dem Ende, über die der Fuß unter dem Block gestreckt wird (m) */
const KEIL_FOOT_ZONE = 6.0;
/** Trennwand am Fuß: Stärke links (Fugenwohnung A) und rechts (Eckwohnung) von footX – wie die Raumkanten beider Pläne */
const FOOT_WALL: [number, number] = [0.1, 0.3];
/** wie KEIL_DOOR_DROP der Engine: Türzeilen der Fugenwohnung A unter der Podestecke */
const DOOR_DROP = 0.6;
/** L-Platte: kleinste waagrechte Länge des Podestendes für den Eingang an der Oberkante des Fußes, und Länge der Anlage */
const L_DOOR_MIN = 1.2;
const L_DOOR_LEN = 1.625;
/** Eckwohnung unter dieser Fläche (Achsmaß): ohne Abstellraum geplant, D-11 aus */
const KEIL_E_SMALL = 62.5;
const fl = (v: number): number => Math.floor(v / G + 1e-9) * G;
/** Verlängerung an Trennwänden (wie PARTY_EXTEND_M): Raumkante 0,10 m vor der Linie */
const EXT = 0.25;
/** Außenwand des Generators (design.walls outer) */
const WALL = 0.35;
/** Eingang der Eckwohnung: Stück des Podests an der Seite von Flügel A (wie Skizze; über die ganze Podestbreite lief die Diele zu lang) */
const KEIL_ENTRY = 2.0;
/** kleinste Breite der Platte der Eckwohnung (Messung 21.11.2026: 2 Zi über Eck plant ab 8,0 m, mit 7,1 m nicht) */
const KEIL_PLATE_MIN_W = 8.0;
/** … für die 1-Zi-Eckwohnung (flache Winkel) */
const KEIL_PLATE_MIN_W_1ZI = 6.25;
/** Platte etwas kleiner als die echte Eckwohnung: die Abbildung auf den Umriss streckt dann eher (Messung 100–150°: mit 1,0 scheitern
 *  145°/150° an der Wohnküche, mit 0,95 keiner) */
const KEIL_PLATE_AREA_F = 0.95;

type P = { x: number; y: number };
type Frame = { origin: P; ex: P; ey: P };
export const toFrame = (f: Frame, b: P): P => {
  const d = { x: b.x - f.origin.x, y: b.y - f.origin.y };
  return { x: d.x * f.ex.x + d.y * f.ex.y, y: d.x * f.ey.x + d.y * f.ey.y };
};
export const fromFrame = (f: Frame, p: P): P => ({ x: r3(f.origin.x + f.ex.x * p.x + f.ey.x * p.y), y: r3(f.origin.y + f.ex.y * p.x + f.ey.y * p.y) });

/** Rahmen ↔ Plan: Plan-x = x − ux, Plan-y = ±y (rechtshändig; ein gespiegelter Rahmen läuft mit Plan-y gegen Rahmen-y) */
export function planMapOf(f: Frame, ux: number, ymax: number): { toPlan: (p: PtM) => Vec2; frame: BlockFrame } {
  const right = f.ex.x * f.ey.y - f.ex.y * f.ey.x > 0;
  const sy = right ? 1 : -1;
  const vy = right ? 0 : ymax + 1;
  const toPlan = (p: PtM): Vec2 => ({ x: Math.round((p.x - ux) * 1000), y: Math.round((sy * p.y + vy) * 1000) });
  const ey = { x: -f.ex.y, y: f.ex.x };
  const origin = { x: f.origin.x + f.ex.x * ux + f.ey.x * sy * -vy, y: f.origin.y + f.ex.y * ux + f.ey.y * sy * -vy };
  return { toPlan, frame: { origin, ex: { ...f.ex }, ey, shift: { x: 0, y: 0 } } };
}

/** Polygon mit Fassaden-Tag je Kante (Kante i von Punkt i zu i+1) in Plan-mm, gegen den Uhrzeigersinn */
export function planPolygon(pts: PtM[], tags: (string[] | null)[], toPlan: (p: PtM) => Vec2): { outline: Polygon; facadeTags: FacadeTagInput[] } {
  let ring = pts.map(toPlan);
  let tg = tags.slice();
  let a2 = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a2 += p.x * q.y - q.x * p.y;
  }
  if (a2 < 0) {
    const n = ring.length;
    ring = ring.slice().reverse();
    tg = Array.from({ length: n }, (_, j) => tags[(n - 2 - j + n) % n] ?? null);
  }
  const facadeTags: FacadeTagInput[] = [];
  tg.forEach((t, i) => {
    if (t?.length) facadeTags.push({ edgeIndex: i, tags: t as FacadeTagInput['tags'] });
  });
  return { outline: { outer: ring }, facadeTags };
}

export function polyAreaM(p: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i]!;
    const q = p[(i + 1) % p.length]!;
    a += u.x * q.y - q.x * u.y;
  }
  return Math.abs(a) / 2;
}

/** rechter Rand eines Polygons in Zeile y (größtes x der Schnittpunkte); null außerhalb */

/** Profilangaben der Regelprüfung (wie skew.ts SkewBend.profile) */
export type KnotProfile = Record<string, unknown>;
export type KeilFrame = BlockFrame & { keil: KeilSpec; profile: KnotProfile };
/** L-Platte der Fugenwohnung A (Rahmen A): oberer Arm bis zur Senkrechten durch P1 (xTop), Fuß bis zur Wand an der Eckwohnung, Stufe
 *  in Höhe der Podestecke (yStep); Eingang an der Oberkante des Fußes (cx0 … cx1) unter dem Podestende */
export interface FugeL { xTop: number; yStep: number; cx0: number; cx1: number }
export type FugeFrame = BlockFrame & { fuge: FugeSpec; profile: KnotProfile; planEnd: number; lplate?: FugeL };

/** Platte der Eckwohnung im Rahmen B: x ∈ [0, X0], y ∈ [0, yL] (yL = Unterkante Podest) */
export function keilPlate(k: KeilSpec): { X0: number; yL: number; yW: number; xs: number } {
  const yL = k.w - k.coreD - (k.slide ?? 0);
  const area = polyAreaM(k.EB);
  const po = Math.max(...k.EB.filter((p) => Math.abs(p.y) < 1e-3).map((p) => p.x));
  // links von xs bleibt der Plan unverändert (Kernanschluss), rechts davon wird er auf den Umriss abgebildet (keilWarp)
  const xs = Math.max(0, Math.min(k.coreW, po - 1.5));
  // 95 % der Fläche der echten Wohnung, höchstens KEIL_PLATE_MAX_AREA
  const minW = k.unitType === 'Studio' ? KEIL_PLATE_MIN_W_1ZI : KEIL_PLATE_MIN_W;
  const X0 = fl(Math.max(minW, (Math.min(area, KEIL_PLATE_MAX_AREA) * KEIL_PLATE_AREA_F) / yL));
  return { X0, yL, yW: yL, xs };
}

export function profileOf(input: GenInput): KnotProfile {
  const profile: KnotProfile = { state: input.state, funding: input.funding, mode: input.mode };
  for (const key of ['municipality', 'projectOverrides', 'overrideJustifications', 'ruleOverrides', 'deviations', 'learnedRoomScale'] as const) if (input[key] !== undefined) profile[key] = input[key];
  return profile;
}

/**
 * Generator-Eingabe der Eckwohnung (Rahmen B): Rechteck unter dem Podest mit der Fläche der echten Wohnung; an Schnitt B Trennwand, die
 * Oberkante ragt eine Außenwandstärke in den Kern (Raumkante = Kernkante); rechts bis zur Höhe der Wandecke Fassade A, darüber Wand.
 * Eigener Querkern über der Platte (Aufzug zu Flügel A), Eingang über die ganze Podestbreite.
 */
export function keilGenInput(block: BlockGeometry, k: KeilSpec, project: ProjectSettings): (Extract<AdapterResult, { ok: true }> & { frame: KeilFrame }) | { ok: false; reason_de: string } {
  const { X0, yL } = keilPlate(k);
  if (yL < 5 || X0 < k.coreW) return { ok: false, reason_de: 'Keil zu eng für Treppenhaus und Eckwohnung' };
  const zi = ENGINE_UNIT_TO_ZI[k.unitType];
  if (!zi) return { ok: false, reason_de: 'Wohnungstyp der Eckwohnung unbekannt' };
  const base = blockToGenInput({ ...block, centerline: [block.centerline[0]!, { x: block.centerline[0]!.x + k.exB.x * 10, y: block.centerline[0]!.y + k.exB.y * 10 }], teilung: undefined, partyEnds: {}, partySpans: undefined, sideTags: undefined, sideNoise: undefined, sideSun: undefined, widths: undefined }, project);
  if (!base.ok) return base;
  const fB: Frame = { origin: k.originB, ex: k.exB, ey: k.eyB };
  const { toPlan, frame } = planMapOf(fB, -EXT, k.w + 1);
  const nw = ['noWindows'];
  // unten Fassade B, rechts Fassade A, oben Kern bzw. Wand zum Fuß der Fugenwohnung A
  const { outline, facadeTags } = planPolygon(
    [{ x: -EXT, y: 0 }, { x: X0, y: 0 }, { x: X0, y: yL + WALL }, { x: -EXT, y: yL + WALL }],
    [null, null, nw, nw],
    toPlan,
  );
  const rect = (a: PtM, b: PtM): Polygon => {
    const p = toPlan(a);
    const q = toPlan(b);
    return { outer: [{ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, { x: Math.min(p.x, q.x), y: Math.max(p.y, q.y) }] };
  };
  const core = rect({ x: 0, y: yL }, { x: k.coreW, y: yL + k.coreD });
  const fixedCore: FixedCore = { id: 'keil', polygon: core, kind: 'stair+lift', external: { a: toPlan({ x: k.coreW - KEIL_ENTRY, y: yL }), b: toPlan({ x: k.coreW, y: yL }), own: true } };
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: frame.ey.x * Math.cos(rot) - frame.ey.y * Math.sin(rot), y: frame.ey.x * Math.sin(rot) + frame.ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;
  const { facadeTags: _ft, partyWallSpans: _pw, environment: _env, fixedCores: _fc, anchoredDivision: _ad, ...rest } = base.input;
  void _ft;
  void _pw;
  void _env;
  void _fc;
  void _ad;
  const input: GenInput = {
    ...rest,
    outline,
    northDeg,
    facadeTags,
    fixedCores: [fixedCore],
    anchoredDivision: { fields: [{ rect: rect({ x: 0, y: 0 }, { x: X0, y: yL }), unitType: zi }], tolMm: 625 },
    pipeline: project.pipeline ?? 'v2',
    noFreeFallback: true,
    // D-11 gegen die echte Eckwohnung (nach dem Setzen), nicht gegen die Platte
    nufHintM2: Math.round(polyAreaM(k.EB) * 0.85 * 10) / 10,
    // kleine Eckwohnung (Nutzer 21.11.2026): 2 Zi auch ohne Abstellraum und unter dem Mindestwert des Wohnungsmix (D-11 ist nur
    // Entwurfsziel); ab KEIL_E_SMALL mit Abstellraum wie sonst
    ...(polyAreaM(k.EB) < KEIL_E_SMALL
      ? {
          options: { ...(rest.options ?? {}), storage: { ...(rest.options?.storage ?? {}), enabled: false } },
          ruleOverrides: { ...(rest.ruleOverrides ?? {}), 'D-11': { enabled: false } } as GenInput['ruleOverrides'],
        }
      : {}),
  };
  const keilFrame: KeilFrame = { ...frame, keil: k, profile: profileOf(input) };
  const back = (p: PtM): PtM => fromFrame({ origin: k.origin, ex: k.ex, ey: k.ey }, p);
  return { ok: true, input, frame: keilFrame, outlineM: k.keil.map(back), approximated: false };
}

/**
 * Generator-Eingabe der Fugenwohnung A mit Fuß: rechtwinklig mit dem Ende in der Mitte zwischen Schnitt A' und der rechten Kante des
 * Fußes (Mittellinie und Anlage am Treppenhaus entsprechend verlängert); die Trennwand am Ende schneidet erst das Setzen (placeFugeDTO).
 */
export function fugeGenInput(block: BlockGeometry, f: FugeSpec, project: ProjectSettings): (Extract<AdapterResult, { ok: true }> & { frame: FugeFrame }) | { ok: false; reason_de: string } {
  // Platte um planExt über Schnitt A' hinaus (Fläche des Fußes): fugeWarp bildet das Ende auf Fuß, Tür und Seite des Blocks ab
  const shift = f.planExt ?? 0;
  const cl = block.centerline;
  const end = cl[cl.length - 1]!;
  const ext = (p: PtM): PtM => ({ x: p.x + f.ex.x * shift, y: p.y + f.ex.y * shift });
  const t = block.teilung!;
  const mod: BlockGeometry = {
    ...block,
    centerline: [...cl.slice(0, -1), ext(end)],
    teilung: {
      ...t,
      externalCores: (t.externalCores ?? []).map((c) => (c.external ? { ...c, external: { a: ext(c.external.a), b: ext(c.external.b) } } : c)),
      fields: t.fields.map((fd) => ({ ...fd, rects: [fd.rects[0]!.map((p) => (toFrame(f, p).x > -f.s - 0.01 ? ext(p) : p))] })),
    },
  };
  const a = blockToGenInput(mod, project);
  if (!a.ok) return a;
  // Schnitt am Ende setzt placeFugeDTO (gestuft); der Schnitt am Anfang bleibt
  const startCut = a.frame.cuts?.filter((c) => Math.hypot(c.p.x - ext(end).x, c.p.y - ext(end).y) > 1e-3) ?? [];
  // D-11 gegen die ganze Wohnung (Rechteck + Fuß), nicht gegen die Platte
  if (f.footArea) a.input.nufHintM2 = Math.round((polyAreaM(t.fields[0]!.rects[0]!.map((p) => toFrame(f, p))) + f.footArea) * 0.85 * 10) / 10;
  const frame: FugeFrame = { ...a.frame, ...(startCut.length ? { cuts: startCut } : { cuts: undefined }), fuge: f, profile: profileOf(a.input), planEnd: -f.s + shift };
  if (!startCut.length) delete (frame as { cuts?: unknown }).cuts;
  const lp = !f.planExt ? fugeLPlate(a.input, frame, f) : null;
  if (lp) return { ...a, input: lp.input, frame: { ...frame, lplate: lp.l } };
  return { ...a, frame };
}

/**
 * Fugenwohnung A als L-Platte (Nutzer 21.11.2026: Fläche des Fußes selbst planen statt strecken): Rechteck bis Schnitt A', oberer Arm bis
 * zur Senkrechten durch P1, Fuß bis zur Wand an der Eckwohnung (footX) in Höhe der Podestecke (yStep = P2.y). Eingang an der Oberkante
 * des Fußes unter dem Podestende; das Dreieck zwischen Stufe und Blockseite nehmen die Räume des Fußes auf (fugeWarpL). Nur wenn das
 * Podestende waagrecht lang genug für eine Tür ist (sonst null: rechteckige Platte mit fugeWarp).
 */
function fugeLPlate(input: GenInput, frame: FugeFrame, f: FugeSpec): { input: GenInput; l: FugeL } | null {
  const hx = f.P2.x - f.P2s.x;
  if (hx < L_DOOR_MIN || !f.lPlate) return null;
  const fA: Frame = { origin: f.origin, ex: f.ex, ey: f.ey };
  const A = (q: P): P => toFrame(fA, planToWorld(frame, q));
  const plan = (pA: P): Vec2 => {
    const wpt = { x: f.origin.x + f.ex.x * pA.x + f.ey.x * pA.y, y: f.origin.y + f.ex.y * pA.x + f.ey.y * pA.y };
    const dx = wpt.x - frame.origin.x;
    const dy = wpt.y - frame.origin.y;
    const u = dx * frame.ex.x + dy * frame.ex.y - (frame.shift?.x ?? 0);
    const v = dx * frame.ey.x + dy * frame.ey.y - (frame.shift?.y ?? 0);
    return { x: Math.round(u * 1000), y: Math.round(v * 1000) } as Vec2;
  };
  const xs0 = Math.min(...input.outline.outer.map((q) => A({ x: q.x / 1000, y: q.y / 1000 }).x));
  const E = EXT;
  const xTop = Math.max(-f.s, f.P1.x);
  const yStep = f.P2.y;
  const fx = f.footX;
  if (fx - xTop < 1.5) return null;
  const { outline, facadeTags } = planPolygon(
    [{ x: xs0, y: 0 }, { x: fx + E, y: 0 }, { x: fx + E, y: yStep }, { x: xTop + E, y: yStep }, { x: xTop + E, y: f.w }, { x: xs0, y: f.w }],
    [null, ['noWindows'], ['noWindows'], ['noWindows'], null, ['noWindows']],
    plan,
  );
  const box = (a: P, b: P): Polygon => {
    const p = plan(a);
    const q = plan(b);
    return { outer: [{ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.min(p.y, q.y) }, { x: Math.max(p.x, q.x), y: Math.max(p.y, q.y) }, { x: Math.min(p.x, q.x), y: Math.max(p.y, q.y) }] } as Polygon;
  };
  const upper = box({ x: xs0 + E, y: 0 }, { x: xTop, y: f.w });
  const foot = box({ x: xTop, y: 0 }, { x: fx, y: yStep });
  const lRing = planPolygon([{ x: xs0 + E, y: 0 }, { x: fx, y: 0 }, { x: fx, y: yStep }, { x: xTop, y: yStep }, { x: xTop, y: f.w }, { x: xs0 + E, y: f.w }], [null, null, null, null, null, null], plan).outline;
  // Eingang: Oberkante des Fußes unter dem Podestende (P2s.x … P2.x), Ersatzkern darüber
  const cx1 = fx - 0.125;
  const cx0 = Math.max(xTop + 0.5, fx - Math.min(hx, L_DOOR_LEN));
  const ad = input.anchoredDivision!;
  const core0 = input.fixedCores![0]!;
  const fixedCores: FixedCore[] = [{ ...core0, polygon: box({ x: cx0, y: yStep }, { x: cx1, y: yStep + 1 }), external: { a: plan({ x: cx0, y: yStep }), b: plan({ x: cx1, y: yStep }) } }];
  const next: GenInput = {
    ...input,
    outline,
    facadeTags,
    fixedCores,
    anchoredDivision: { ...ad, fields: [{ ...ad.fields[0]!, rect: lRing, rects: [upper, foot] }] },
  };
  return { input: next, l: { xTop, yStep, cx0, cx1 } };
}

/**
 * Abbildung der L-Platte: Oberkante des Fußes senkrecht auf die Blockseite (P2 → P1) – die Räume des Fußes wachsen in das Dreieck unter
 * dem Block, senkrechte Wände bleiben senkrecht; alles andere bleibt (Fuß und oberer Arm sind schon die echten Kanten).
 */
export function fugeWarpL(f: FugeSpec, l: FugeL): EdgeWarp {
  const band = WALL + 0.1;
  const diagY = (x: number): number => {
    const t = Math.max(0, Math.min(1, (f.footX - x) / Math.max(1e-6, f.footX - f.P1.x)));
    return f.P2.y + t * (f.P1.y - f.P2.y);
  };
  const g = ((p: P): P => {
    if (p.x > l.xTop + 0.01 && p.x <= f.footX + band && p.y >= l.yStep - band && p.y <= l.yStep + band) return { x: p.x, y: p.y + diagY(p.x) - l.yStep };
    return p;
  }) as EdgeWarp;
  g.split = { rows: [], cols: [l.xTop + 0.01, l.cx0, l.cx1] };
  return g;
}

/** Plan (m, ohne Rahmenversatz) → Welt: Rahmenversatz shift wie im Adapter (Plan-Ursprung = kleinste Rahmenkoordinate) */
export function planToWorld(f: BlockFrame, q: P): P {
  const u = q.x + (f.shift?.x ?? 0);
  const v = q.y + (f.shift?.y ?? 0);
  return { x: f.origin.x + f.ex.x * u + f.ey.x * v, y: f.origin.y + f.ex.y * u + f.ey.y * v };
}

/** Kanten in Stücke von höchstens `step` m teilen (die Abbildung ist nur stückweise linear) */
function densify(pts: P[], closed: boolean, step = 0.5, xCut?: number): P[] {
  const out: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    out.push(a);
    const b = closed ? pts[(i + 1) % n]! : pts[i + 1];
    if (!b) break;
    const ts: number[] = [];
    const k = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
    for (let j = 1; j < k; j++) ts.push(j / k);
    // Sprungstelle der Abbildung (Kernkante): Punkt knapp davor und genau darauf
    if (xCut !== undefined && (a.x - xCut) * (b.x - xCut) < 0) {
      const t = (xCut - a.x) / (b.x - a.x);
      const e = 1e-4 / Math.abs(b.x - a.x);
      ts.push(a.x < b.x ? t - e : t + e, t);
    }
    ts.sort((u, v) => u - v);
    for (const t of ts) out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** fast kollineare Zwischenpunkte entfernen (nach der Abbildung) */
/** Kanten an den Knickzeilen (y = rows) und -spalten (x = cols) des Umrisses teilen */
function splitAt(pts: P[], closed: boolean, rows: number[], cols: number[]): P[] {
  const out: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    out.push(a);
    if (!closed && i === n - 1) break;
    const b = pts[(i + 1) % n]!;
    const ts: number[] = [];
    for (const r of rows) if ((a.y - r) * (b.y - r) < 0) ts.push((r - a.y) / (b.y - a.y));
    for (const c of cols) if ((a.x - c) * (b.x - c) < 0) ts.push((c - a.x) / (b.x - a.x));
    ts.sort((x, y) => x - y);
    for (const t of ts) if (t > 1e-6 && t < 1 - 1e-6) out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** Kanten an Strecken teilen (Schnittpunkte einfügen) */
export function cutAt(pts: P[], closed: boolean, cuts: readonly [P, P][] | undefined): P[] {
  if (!cuts?.length) return pts;
  const out: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    out.push(a);
    if (!closed && i === n - 1) break;
    const b = pts[(i + 1) % n]!;
    const ts: number[] = [];
    for (const [c, d] of cuts) {
      const r = { x: b.x - a.x, y: b.y - a.y };
      const s2 = { x: d.x - c.x, y: d.y - c.y };
      const den = r.x * s2.y - r.y * s2.x;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c.x - a.x) * s2.y - (c.y - a.y) * s2.x) / den;
      const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
      // Kante um 0,4 m verlängert (Wandflächen reichen über den Umriss)
      const ext = 0.4 / (Math.hypot(s2.x, s2.y) || 1);
      if (t > 1e-6 && t < 1 - 1e-6 && u > -ext && u < 1 + ext) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (const t of ts) out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

function simplify(pts: P[], closed: boolean): P[] {
  if (pts.length <= (closed ? 3 : 2)) return pts;
  const out: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]!;
    if (!closed && (i === 0 || i === n - 1)) {
      out.push(p);
      continue;
    }
    const a = out.length ? out[out.length - 1]! : pts[(i - 1 + n) % n]!;
    const b = pts[(i + 1) % n]!;
    const cr = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x);
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > 1e-9 && Math.abs(cr) / l < 0.002) continue;
    out.push(p);
  }
  return out.length >= (closed ? 3 : 2) ? out : pts;
}

type Half = { p: P; n: P };
const sideOf = (q: P, c: Half): number => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
/** Polygon auf die Halbebene side ≤ 0 schneiden */
function clipPolyHalf(pts: P[], c: Half): P[] {
  const out: P[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const fa = sideOf(a, c);
    const fb = sideOf(b, c);
    if (fa <= 1e-6) out.push(a);
    if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}
/** Linienzug auf die Halbebene side ≤ 0 schneiden (Stücke) */
function clipLineHalf(pts: P[], c: Half): P[][] {
  const runs: P[][] = [];
  let cur: P[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const fa = sideOf(a, c);
    if (fa <= 1e-6) cur.push(a);
    const b = pts[i + 1];
    if (!b) break;
    const fb = sideOf(b, c);
    if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
      const t = fa / (fa - fb);
      const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      cur.push(m);
      if (fa < -1e-6) {
        runs.push(cur);
        cur = [];
      } else cur = [m];
    }
  }
  if (cur.length) runs.push(cur);
  return runs.filter((r) => r.length >= 2);
}

/** Teil eines Polygons bzw. Linienzugs außerhalb des Kernrechtecks (vier disjunkte Streifen um den Kern) */
function minusRect(pts: P[], closed: boolean, R: { x0: number; y0: number; x1: number; y1: number }): P[][] {
  const H = (px: number, py: number, nx: number, ny: number): Half => ({ p: { x: px, y: py }, n: { x: nx, y: ny } });
  const strips: Half[][] = [
    [H(0, R.y0, 0, 1)],
    [H(0, R.y1, 0, -1)],
    [H(0, R.y0, 0, -1), H(0, R.y1, 0, 1), H(R.x0, 0, 1, 0)],
    [H(0, R.y0, 0, -1), H(0, R.y1, 0, 1), H(R.x1, 0, -1, 0)],
  ];
  const out: P[][] = [];
  for (const hs of strips) {
    if (closed) {
      let q = pts;
      for (const h of hs) q = q.length >= 3 ? clipPolyHalf(q, h) : q;
      if (q.length >= 3 && Math.abs(ringArea(q)) > 1e-5) out.push(q);
    } else {
      let runs = [pts];
      for (const h of hs) runs = runs.flatMap((r) => clipLineHalf(r, h));
      out.push(...runs.filter((r) => Math.hypot(r[r.length - 1]!.x - r[0]!.x, r[r.length - 1]!.y - r[0]!.y) > 1e-4));
    }
  }
  return out;
}

/** Wand- und Fensterzone (verschoben, nicht gestreckt) */
const ZONE = 0.6;

/**
 * Abbildung der Eckwohnung (Rahmen B): Zeile y – x ∈ [xs, X0] linear auf [xs, R(y)], R = rechter Rand der echten Wohnung (Fassade A,
 * darüber die Wand unter dem Podest); links von xs (unter dem Podest, Schnitt B) unverändert.
 */
export function keilWarp(k: KeilSpec, mode: 'scale' | 'edge' = 'scale'): EdgeWarp {
  if (mode === 'edge') return keilWarpEdge(k);
  const { X0, yL } = keilPlate(k);
  // Eckwohnung im Rahmen B: [F (Wand unter der Podestecke an Fassade A), PoB, Bo, P3, P2]
  const F = k.EB[0]!;
  const PoB = k.EB[1]!;
  const P2 = k.EB[4]!;
  const band = WALL + 0.1;
  const fA = (y: number): number => (F.y > 1e-6 ? PoB.x + ((F.x - PoB.x) * Math.max(0, Math.min(F.y, y))) / F.y : PoB.x);
  const yW = (x: number): number => (F.x - P2.x > 1e-6 ? P2.y + ((Math.max(P2.x, Math.min(F.x, x)) - P2.x) / (F.x - P2.x)) * (F.y - P2.y) : P2.y);
  const cx = Math.min(X0, F.x);
  const corner = { x: cx, y: yW(cx) };
  // Rechts der Podestecke fällt die Wand unter dem Podest (P2 → F). Über der Fassade B (ys) wird die Platte deshalb in der Höhe gestaucht,
  // linear über die ganze Breite bis auf die Höhe der Ecke am rechten Rand (Nutzer 30.11.2026, Winkelbau 102°): vorher rückte nur die
  // Oberkante, die obere Raumzeile wurde zum Splitter (Abstellraum 1,70 m → 0,30 m). Senkrechte Wände bleiben senkrecht, waagrechte
  // bleiben gerade (keine Knicke an der Podestecke, die der Editor nicht verschieben kann); die Oberkante folgt der Wand unter dem Podest.
  const ys = WALL;
  const rEnd = Math.min(1, Math.max(0.5, (corner.y - ys) / Math.max(1e-6, yL - ys)));
  const sy = (x: number, y: number): number => {
    // Oberkante (Wand unter dem Podest bzw. Kern) verschieben, Wandstärke bleibt
    if (y >= yL - band) return y + yW(x) - yL;
    if (y <= ys) return y;
    const r = 1 - (1 - rEnd) * Math.max(0, Math.min(1, x / X0));
    return ys + (y - ys) * r;
  };
  // rechter Rand der echten Wohnung in Höhe y: Fassade A bis F, darüber die Wand unter dem Podest bis zur Ecke der Platte
  const R = (y: number): number => (y <= F.y ? fA(y) : F.x + (cx - F.x) * Math.min(1, (y - F.y) / Math.max(1e-6, corner.y - F.y)));
  const f = ((p: P): P => {
    if (p.x >= X0 - band) {
      // rechter Rand → Fassade A; über deren Ende (F) auf die Wand unter dem Podest bis zur Ecke der Platte
      const y = sy(X0, p.y);
      return { x: p.x + R(y) - X0, y };
    }
    return { x: p.x, y: sy(p.x, p.y) };
  }) as EdgeWarp;
  // Zeile der Platte, die am rechten Rand auf F fällt (Wechsel Fassade A → Wand unter dem Podest)
  const yFp = corner.y - ys > 1e-6 && F.y > ys ? ys + ((F.y - ys) * (yL - ys)) / (corner.y - ys) : F.y;
  f.split = { rows: [yFp], cols: [P2.x, X0 - band] };
  f.cutRows = [yFp];
  return f;
}

/** bisherige Abbildung (nur die Ränder rücken): Rückfall, wenn die gestauchte Fassung die Regeln nicht hält */
function keilWarpEdge(k: KeilSpec): EdgeWarp {
  const { X0, yL } = keilPlate(k);
  // Eckwohnung im Rahmen B: [F (Wand unter der Podestecke an Fassade A), PoB, Bo, P3, P2]
  const F = k.EB[0]!;
  const PoB = k.EB[1]!;
  const P2 = k.EB[4]!;
  const band = WALL + 0.1;
  const fA = (y: number): number => (F.y > 1e-6 ? PoB.x + ((F.x - PoB.x) * Math.max(0, Math.min(F.y, y))) / F.y : PoB.x);
  const yW = (x: number): number => (F.x - P2.x > 1e-6 ? P2.y + ((Math.max(P2.x, Math.min(F.x, x)) - P2.x) / (F.x - P2.x)) * (F.y - P2.y) : P2.y);
  const cx = Math.min(X0, F.x);
  const corner = { x: cx, y: yW(cx) };
  const f = ((p: P): P => {
    if (p.x >= X0 - band) {
      // rechter Rand → Fassade A; über deren Ende (F) auf die Wand unter dem Podest bis zur Ecke der Platte
      if (p.y <= F.y) return { x: p.x + fA(p.y) - X0, y: p.y };
      const t = Math.min(1, (p.y - F.y) / Math.max(1e-6, yL - F.y));
      const tx = F.x + (corner.x - F.x) * t;
      const ty = F.y + (corner.y - F.y) * t;
      return { x: p.x + tx - X0, y: ty + (p.y - (F.y + t * (yL - F.y))) };
    }
    // oberer Rand rechts der Podestecke → Wand unter dem Podest (zum Fuß der Fugenwohnung A)
    if (p.y >= yL - band && p.x > P2.x) return { x: p.x, y: p.y + yW(p.x) - yL };
    return p;
  }) as EdgeWarp;
  f.split = { rows: [F.y], cols: [P2.x, X0 - band] };
  f.cutRows = [F.y];
  return f;
}

type Line = { p: P; d: P };
const cutLines = (l1: Line, l2: Line): P | null => {
  const cr = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
  if (Math.abs(cr) < 1e-6) return null;
  const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / cr;
  return { x: l1.p.x + l1.d.x * t, y: l1.p.y + l1.d.y * t };
};
const onLine = (l: Line, q: P): P => {
  const t = (q.x - l.p.x) * l.d.x + (q.y - l.p.y) * l.d.y;
  return { x: l.p.x + l.d.x * t, y: l.p.y + l.d.y * t };
};
const unit = (a: P, b: P): P => {
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
};

/** Linienabbildung der Eckwohnung (Dok. 97 Stufe 1) mit den Größen für das Teilen der Modellwände */
export type KeilRedraw = EdgeWarp & { poly: NonNullable<EdgeWarp['poly']>; xb: number; xc: number; yA: number };

/**
 * Eckwohnung neu ziehen statt verzerren (Dok. 97 Stufe 1, Nutzer 30.11.2026): von der rechtwinklig geplanten Platte bleibt die
 * Raumfolge; jede Wand wird als Gerade in ihrem Rahmen neu gezogen, Ecken sind Schnittpunkte der Geraden.
 *  - Rahmen A (Wand unter dem Podest P2 → F und senkrecht dazu Fassade A): Räume an der Oberkante ganz rechts der Podestecke (z. B.
 *    Abstellraum/HWR) – ihre waagrechten Wände laufen parallel zur Wand unter dem Podest im selben Abstand wie in der Platte, Wände
 *    zwischen zwei solchen Räumen senkrecht dazu;
 *  - Rahmen B: alles andere (unter dem Kern, Fassade B, Schnitt B); der rechte Rand liegt auf Fassade A.
 * Welcher Raum die schräge Ecke aufnimmt, folgt aus der Geometrie (Nutzer 30.11.2026), nicht aus der Nutzung: an der Grenze der Rahmen
 * (linke Wand der A-Räume, xb) springt eine durchlaufende Wand auf ihre A-Gerade (Versatz statt Knick).
 * `snap`: Grenze auf die Podestecke rücken, wenn sie knapp daneben liegt (hält der Nachbarraum damit die Regeln nicht: ohne).
 */
export function keilRedraw(k: KeilSpec, roomsB: P[][], snap = true): KeilRedraw | null {
  const { X0, yL } = keilPlate(k);
  const F = k.EB[0]!;
  const PoB = k.EB[1]!;
  const P2 = k.EB[4]!;
  const band = WALL + 0.1;
  if (F.x - P2.x < 1 || F.y >= P2.y) return null;
  const box = (r: P[]) => ({ x0: Math.min(...r.map((q) => q.x)), y0: Math.min(...r.map((q) => q.y)), x1: Math.max(...r.map((q) => q.x)), y1: Math.max(...r.map((q) => q.y)) });
  const boxes = roomsB.filter((r) => r.length >= 3).map(box);
  // Räume des Rahmens A: an der Oberkante (unter der Wand zum Fuß) und ganz rechts der Podestecke
  // ohne solchen Raum (steile Keile: ein Raum über die ganze Tiefe reicht über die Podestecke) gelten nur die Geraden des Umrisses –
  // Innenwände bleiben in Rahmen B, der Raum an der Oberkante knickt einmal an der Podestecke
  // (nicht über die ganze Tiefe: ein Raum an Fassade B bleibt in Rahmen B)
  const aRooms = boxes.filter((b) => b.y1 >= yL - band && b.x0 >= P2.x - 0.05 && b.x1 >= X0 - band && b.y0 > band + 0.5);
  const ax0 = aRooms.length ? Math.min(...aRooms.map((b) => b.x0)) : Infinity;
  const ay0 = aRooms.length ? Math.min(...aRooms.map((b) => b.y0)) : Infinity;
  // Grenze der Rahmen: rechte Kante des Nachbarraums links der A-Räume (Wandfläche), Modellwand in der Mitte der Wand
  const left = boxes.filter((b) => !aRooms.includes(b) && b.x1 <= ax0 + 0.01 && b.x1 > ax0 - 0.5 && b.y1 > ay0 + 0.1);
  const xb = !aRooms.length ? Infinity : left.length ? Math.max(...left.map((b) => b.x1)) : ax0 - 0.1;
  const xc = (xb + ax0) / 2;
  const yA = ay0 - 0.2;
  // liegt die Grenze knapp rechts der Podestecke, rückt die Wand dorthin: der Nachbarraum (meist die Diele) bleibt rechtwinklig unter
  // dem Kern, statt unter der Wand zum Fuß abgeschrägt zu werden (Skizze Dok. 97: Diele bis P2)
  const shift = snap && xb > P2.x + 1e-3 && xb - P2.x < 1.0 ? P2.x - xb : 0;
  // Richtungen: u längs der Wand unter dem Podest (zur Fassade A), n senkrecht dazu in die Wohnung; fA längs Fassade A
  const u = unit(P2, F);
  let n = { x: u.y, y: -u.x };
  if (n.y > 0) n = { x: -n.x, y: -n.y };
  const fA = unit(PoB, F);
  const yW = (x: number): number => P2.y + ((x - P2.x) * u.y) / u.x;
  // Fassade B (unten) bleibt immer in Rahmen B; oberhalb der Platte (Kern) gilt nichts von hier
  const inA = (x: number, y: number): boolean => y > band && y <= yL + band && ((y >= yL - band && x > P2.x + 1e-6) || (y >= yA && x > xb + 1e-6));
  const hLine = (c: number, a: boolean): Line => (a ? { p: { x: P2.x + n.x * (yL - c), y: P2.y + n.y * (yL - c) }, d: u } : { p: { x: 0, y: c }, d: { x: 1, y: 0 } });
  const vLine = (c: number, y: number): Line => {
    if (c >= X0 - band) return { p: { x: PoB.x + (c - X0), y: PoB.y }, d: fA };
    // zwischen zwei Räumen des Rahmens A: senkrecht zur Wand unter dem Podest
    if (y >= yA && c > ax0 + 0.2) return { p: { x: c, y: yW(c) }, d: fA };
    const s0 = shift && y >= yA && c >= xb - 0.01 && c <= ax0 + 0.01 ? shift : 0;
    return { p: { x: c + s0, y: 0 }, d: { x: 0, y: 1 } };
  };
  const pointMap = (q: P): P => cutLines(hLine(q.y, inA(q.x, q.y)), vLine(q.x, q.y)) ?? q;
  const eps = 1e-3;
  const lineOf = (a: P, b: P): Line => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return vLine(a.x, a.y);
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (Math.abs(dy) <= eps) return hLine(m.y, inA(m.x, m.y));
    if (Math.abs(dx) <= eps) return vLine(m.x, m.y);
    const pa = pointMap(a);
    return { p: pa, d: unit(pa, pointMap(b)) };
  };
  // waagrechte Kanten teilen: an der Podestecke (Knick der Oberkante) und an der Grenze der Rahmen (doppelter Punkt = Versatz)
  const split = (pts: P[], closed: boolean): P[] => {
    const out: P[] = [];
    const m = pts.length;
    for (let i = 0; i < m; i++) {
      const a = pts[i]!;
      out.push(a);
      if (!closed && i === m - 1) break;
      const b = pts[(i + 1) % m]!;
      if (Math.abs(b.y - a.y) > eps) continue;
      const cuts: { x: number; twice: boolean }[] = [];
      if (a.y >= yL - band && (a.x - P2.x) * (b.x - P2.x) < 0) cuts.push({ x: P2.x, twice: false });
      if (Number.isFinite(xb) && a.y >= yA && (a.x - xb) * (b.x - xb) < 0 && Math.abs(xb - P2.x) > 1e-3) cuts.push({ x: xb, twice: true });
      cuts.sort((s, t) => (b.x > a.x ? s.x - t.x : t.x - s.x));
      for (const c of cuts) {
        out.push({ x: c.x, y: a.y });
        if (c.twice) out.push({ x: c.x, y: a.y });
      }
    }
    return out;
  };
  const poly = (pts0: P[], closed: boolean): P[] => {
    const pts = split(pts0, closed);
    const m = pts.length;
    if (m < 2) return pts.map(pointMap);
    const lines: Line[] = [];
    for (let i = 0; i < (closed ? m : m - 1); i++) lines.push(lineOf(pts[i]!, pts[(i + 1) % m]!));
    const res: P[] = [];
    for (let i = 0; i < m; i++) {
      let q: P | null = null;
      if (closed || (i > 0 && i < m - 1)) {
        const l0 = lines[(i - 1 + lines.length) % lines.length]!;
        const l1 = lines[i % lines.length]!;
        q = cutLines(l0, l1) ?? onLine(l1, pointMap(pts[i]!));
      } else {
        // Ende eines Linienzugs: auf der eigenen Geraden bis zur Querlinie im Endpunkt; bei senkrechten Stücken an der Grenze der
        // Rahmen die Querlinie, die das Stück verlängert (schließt den Versatz)
        const own = lines[i === 0 ? 0 : lines.length - 1]!;
        const p = pts[i]!;
        const o = pts[i === 0 ? 1 : m - 2]!;
        if (Math.abs(o.x - p.x) <= eps && Math.abs(o.y - p.y) > eps) {
          const far = pointMap(o);
          const cands = [hLine(p.y, inA(p.x - 0.02, p.y)), hLine(p.y, inA(p.x + 0.02, p.y))].map((l) => cutLines(own, l)).filter((x): x is P => !!x);
          q = cands.sort((s, t) => Math.hypot(t.x - far.x, t.y - far.y) - Math.hypot(s.x - far.x, s.y - far.y))[0] ?? null;
        } else if (Math.abs(o.y - p.y) <= eps && p.y >= yL - band && Math.abs(p.x - P2.x) < 1e-3) {
          // Oberkante an der Podestecke geteilt: Gehrung mit dem Stück auf der anderen Seite (beide Stücke enden im selben Punkt)
          q = cutLines(own, hLine(p.y, !inA((p.x + o.x) / 2, p.y)));
        } else if (Math.abs(o.y - p.y) <= eps) q = cutLines(own, vLine(p.x, p.y));
        q = q ?? onLine(own, pointMap(p));
      }
      res.push(q);
    }
    // doppelte Punkte (Versatz der Länge 0) entfernen
    return res.filter((q, i) => {
      const prev = res[(i - 1 + res.length) % res.length]!;
      return (i === 0 && !closed) || Math.hypot(q.x - prev.x, q.y - prev.y) > 1e-4;
    });
  };
  const ang = Math.atan2(u.y, u.x);
  const f = pointMap as KeilRedraw;
  f.poly = poly;
  f.rotAt = (c: P): number => (c.y >= yA && c.x > xb ? ang : 0);
  // Wandflächen an der Podestecke teilen: die Kernwand knickt dort mit der Wand zum Fuß
  f.cutCols = [P2.x];
  f.xb = xb;
  f.xc = xc;
  f.yA = yA;
  return f;
}

/**
 * Abbildung der Fugenwohnung A (Rahmen A): Zeile y – das Ende der Platte (planEnd) rückt auf das echte Ende (unter dem Fuß footX, über
 * dem Übergang Schnitt A'), die Zone vor dem Ende wird linear mitgenommen.
 */
export function fugeWarp(f: FugeSpec, planEnd: number, planStart: number, yFootIn?: number): EdgeWarp {
  // Randwand am Ende je Planzeile: Wand zur Eckwohnung (footX); die Türzeilen (DOOR_DROP unter der Podestecke, 1,25 m) liegen auf dem
  // Podestende P2 → P2s, darüber die Seite des Blocks bis P1, dann die Senkrechte durch P1
  const door = 1.25;
  const y0 = f.P2.y - DOOR_DROP;
  const yP1 = Math.min(f.w - 0.25, Math.max(f.P1.y, y0 + door + 0.25));
  const knots: { y: number; p: P }[] = [
    { y: 0, p: { x: f.footX, y: 0 } },
    { y: y0, p: f.P2 },
    { y: y0 + door, p: f.P2s },
    { y: yP1, p: f.P1 },
    { y: f.w, p: { x: f.P1.x, y: f.w } },
  ];
  const end = (y: number): P => {
    for (let i = 0; i + 1 < knots.length; i++) {
      const a = knots[i]!;
      const b = knots[i + 1]!;
      if (y <= b.y || i + 2 === knots.length) {
        const t = b.y - a.y > 1e-9 ? Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y))) : 1;
        return { x: a.p.x + (b.p.x - a.p.x) * t, y: a.p.y + (b.p.y - a.p.y) * t };
      }
    }
    return knots[knots.length - 1]!.p;
  };
  const lineX = (y: number): number => (Math.abs(f.P1.y - f.P2.y) > 1e-6 ? f.P2.x + ((y - f.P2.y) * (f.P1.x - f.P2.x)) / (f.P1.y - f.P2.y) : f.P1.x);
  const band = WALL + 0.1;
  // Zeilen unter der Podestecke (Fuß, Ende senkrecht bei footX): Streckung gleichmäßig über die letzten Meter verteilt – senkrechte
  // Wände bleiben senkrecht, die Räume am Ende wachsen gemeinsam (Fensteranteil)
  const xs = Math.max(planStart + 1.0, planEnd - KEIL_FOOT_ZONE);
  const yFoot = yFootIn ?? f.P2.y - 0.3;
  const kFoot = (f.footX - xs) / (planEnd - xs);
  const g = ((p: P): P => {
    if (p.y <= yFoot && p.x > xs) return { x: xs + (p.x - xs) * kFoot, y: p.y };
    if (p.x < planEnd - band) return p;
    const yc = Math.max(0, Math.min(f.w, p.y));
    const e = end(yc);
    return { x: p.x + e.x - planEnd, y: p.y + e.y - yc };
  }) as EdgeWarp;
  // Räume und Innenwände: waagrecht bis zum echten Ende in derselben Zeile (Wand zur Eckwohnung, Seite des Blocks, Senkrechte)
  const endX = (y: number): number => (y <= f.P2.y ? f.footX : y <= f.P1.y ? lineX(y) : f.P1.x);
  g.interior = (p: P): P => {
    if (p.y <= yFoot && p.x > xs) return { x: xs + (p.x - xs) * kFoot, y: p.y };
    if (p.x < planEnd - band) return p;
    return { x: p.x + endX(Math.max(0, Math.min(f.w, p.y))) - planEnd, y: p.y };
  };
  g.isEdge = (pts: P[]): boolean => pts.length > 0 && pts.every((q) => q.x >= planEnd - band);
  g.split = { rows: [yFoot, y0, y0 + door, yP1, f.P2.y, f.P1.y].filter((y) => y > 0 && y < f.w), cols: [xs, planEnd - band] };
  return g;
}

/** Linienabbildung der Fugenwohnung A (Dok. 97 Stufe 2) mit den Zeilen (Plan), an denen Modellwände geteilt werden */
export type FugeRedraw = EdgeWarp & { poly: NonNullable<EdgeWarp['poly']>; rows: number[]; jogRow: number; endX: number; xs: number };

/**
 * Fugenwohnung A neu ziehen statt verzerren (Dok. 97 Stufe 2): von der rechtwinklig geplanten Platte bleibt die Raumfolge; alle Wände
 * sind Geraden im Rahmen A (parallel bzw. senkrecht zu Fassade A), einzige andere Richtung ist die Seite des Treppenhauses (P2 → P1,
 * Rahmen B). Ecken sind Schnittpunkte der Geraden.
 *  - Lage nach Fläche (Regel 4/5): eine Wandzeile am Ende, die knapp über der Podestecke bzw. knapp unter P1 läge, rückt auf diese
 *    Höhe – sonst bliebe unter der Seite des Treppenhauses ein Keil des Nachbarraums;
 *  - Zeilen bis zur Höhe des Fußes (unter yS, einer Raumgrenze ab der Podestecke): senkrechte Wände in der Zone vor dem Ende gleichmäßig
 *    bis zur Wand an der Eckwohnung (footX) auseinandergezogen – sie bleiben senkrecht, eine durchlaufende Wand versetzt an yS;
 *  - Ende der Platte → Wand an der Eckwohnung, Seite des Treppenhauses, Senkrechte durch P1 (Abstand zur Achse senkrecht zur Wand);
 *    den Winkel des Treppenhauses nimmt der Raum am Ende auf (Geometrie, Nutzer 30.11.2026);
 *  - Wohnungstür mittig im Podestende (P2 → P2s), Laibungen senkrecht zur Seite des Treppenhauses.
 * null, wenn keine Raumgrenze die Zeilen trennt oder eine Wand der gestreckten Zone über die Seite des Treppenhauses liefe.
 */
export function fugeRedraw(f: FugeSpec, planEnd: number, planStart: number, roomsA: P[][], door: { a: P; b: P } | null, moveRows = true): FugeRedraw | null {
  const band = WALL + 0.1;
  const eps = 1e-3;
  const xTop = Math.max(-f.s, f.P1.x);
  const dL = unit(f.P2, f.P1);
  if (Math.abs(dL.y) < 0.05 || Math.abs(dL.x) < 1e-6) return null;
  const Lx = (y: number): number => f.P2.x + ((y - f.P2.y) * dL.x) / dL.y;
  const Q = { x: xTop, y: f.P2.y + ((xTop - f.P2.x) * dL.y) / dL.x };
  if (Q.y < f.P2.y || Q.y > f.w) return null;
  const endX = (y: number): number => (y < f.P2.y ? f.footX : y < Q.y ? Lx(y) : xTop);
  const xs = Math.max(planStart + 1.0, planEnd - KEIL_FOOT_ZONE);
  const k = (f.footX - xs) / (planEnd - xs);
  if (!(k > 0.5)) return null;
  const isEnd = (x: number): boolean => x >= planEnd - band;
  const box = (r: P[]) => ({ x0: Math.min(...r.map((q) => q.x)), y0: Math.min(...r.map((q) => q.y)), x1: Math.max(...r.map((q) => q.x)), y1: Math.max(...r.map((q) => q.y)) });
  const boxes0 = roomsA.filter((r) => r.length >= 3).map(box);
  // Lage nach Fläche (Regel 4/5): eine Raumgrenze am Ende zwischen Podestecke und Q gäbe dem Raum darüber eine spitze Ecke (Winkel der
  // Seite des Treppenhauses gegen die Waagrechte) und einen Streifen darunter. Sie rückt auf die nähere zulässige Höhe: so weit unter
  // die Podestecke, dass der Raum darüber an der Wand zur Eckwohnung beginnt (FOOT_MIN), oder knapp unter Q. Andere Grenzen bleiben.
  const FOOT_MIN = 1.3;
  // Räume am Ende mit der Höhe ihres Stücks am Ende (L-förmige Räume: nur das Stück an der Kante)
  const ends0 = roomsA
    .filter((r) => r.length >= 3)
    .map((r) => {
      const ys = r.flatMap((q, i) => {
        const n = r[(i + 1) % r.length]!;
        return Math.abs(n.x - q.x) <= eps && isEnd(q.x) ? [q.y, n.y] : [];
      });
      return ys.length ? { ...box(r), y0: Math.min(...ys), y1: Math.max(...ys) } : null;
    })
    .filter((b): b is NonNullable<typeof b> => !!b)
    .sort((a, b) => a.y0 - b.y0);
  const knots: { from: number; to: number }[] = [];
  for (const hi of moveRows ? ends0 : []) {
    // Nachbar darunter am Ende: der Raum, dessen Oberkante am nächsten unter der Unterkante liegt
    const lo = ends0.filter((b) => b !== hi && b.y1 <= hi.y0 + 0.01).sort((a, b) => b.y1 - a.y1)[0];
    if (!lo) continue;
    const gap = hi.y0 - lo.y1;
    if (gap < -0.01 || gap > 0.4) continue;
    const cw = (lo.y1 + hi.y0) / 2;
    const down = f.P2.y - FOOT_MIN;
    const up = Q.y - 0.08;
    if (cw <= down || cw >= Q.y - 0.15) {
      knots.push({ from: cw, to: cw });
      continue;
    }
    // Wandachse 8 cm unter Q (mehr als eine halbe Wandstärke: die Ecke der Außenwand an Q wird kein T-Stoß an ihr)
    // der Nachbar am Ende behält wenigstens FOOT_MIN
    const opts = [down, up].filter((t) => Math.abs(t - cw) <= 1.5 && (t < cw ? t - lo.y0 >= FOOT_MIN : hi.y1 - t >= FOOT_MIN)).sort((a, b) => Math.abs(a - cw) - Math.abs(b - cw));
    knots.push({ from: cw, to: opts[0] ?? cw });
  }
  const ks = [{ from: 0, to: 0 }, ...knots, { from: f.w, to: f.w }].sort((a, b) => a.from - b.from);
  const mono = ks.every((q, i) => i === 0 || (q.from - ks[i - 1]!.from > 0.3 && q.to - ks[i - 1]!.to > 0.3));
  const kk = mono ? ks : [ks[0]!, ks[ks.length - 1]!];
  const lerp = (y: number, a: 'from' | 'to', b: 'from' | 'to'): number => {
    for (let i = 0; i + 1 < kk.length; i++) {
      const p = kk[i]!;
      const q = kk[i + 1]!;
      if (y <= q[a] || i + 2 === kk.length) return p[b] + ((y - p[a]) * (q[b] - p[b])) / (q[a] - p[a] || 1);
    }
    return y;
  };
  const R = (y: number): number => lerp(y, 'from', 'to');
  const Rinv = (y: number): number => lerp(y, 'to', 'from');
  const RP = (q: P): P => ({ x: q.x, y: R(q.y) });
  const boxes = boxes0.map((b) => ({ ...b, y0: R(b.y0), y1: R(b.y1) }));
  const zone = boxes.filter((b) => b.x1 > xs + 0.1);
  const sx = (c: number): number => (c > xs ? xs + (c - xs) * k : c);
  // Grenze der gestreckten Zeilen: Raumgrenze in der Zone ab der Podestecke, die kein Raum der Zone kreuzt, und unter der keine Wand
  // über die Seite des Treppenhauses hinaus gestreckt wird
  const cands = [...new Set(zone.map((b) => b.y1))].filter((c) => c >= f.P2.y - 0.05).sort((a, b) => a - b);
  // zuerst eine Grenze, die kein Raum kreuzt; sonst eine, die nur Räume abseits des Endes kreuzen (deren senkrechte Kanten versetzen dort)
  let yS = NaN;
  for (const strict of [true, false]) {
    for (const c of cands) {
      const above = zone.filter((b) => b.y0 > c + 0.01).map((b) => b.y0);
      const y = above.length ? Math.min((c + Math.min(...above)) / 2, c + 0.1) : c + 0.05;
      if (zone.some((b) => b.y0 < y - 0.02 && b.y1 > y + 0.02 && strict)) continue;
      if (ends0.some((b) => R(b.y0) < y - 0.02 && R(b.y1) > y + 0.02)) continue;
      if (zone.some((b) => b.y0 < y && !isEnd(b.x1) && sx(b.x1) + 0.25 > endX(Math.min(b.y1, y)))) continue;
      // Räume am Ende: die linke Wand bleibt deutlich links vom Ende
      if (zone.some((b) => b.y0 < y && isEnd(b.x1) && sx(b.x0) + 1.0 > endX(Math.min(b.y1, y)))) continue;
      yS = y;
      break;
    }
    if (Number.isFinite(yS)) break;
  }
  if (!Number.isFinite(yS)) return null;
  const vertical: P = { x: 0, y: 1 };
  // Abstand zur Achse an der Seite des Treppenhauses senkrecht zu ihr (Wandstärke bleibt), nOut nach außen (zum Treppenhaus)
  const nOut = dL.x < 0 ? { x: dL.y, y: -dL.x } : { x: -dL.y, y: dL.x };
  const footL = (d: number): Line => ({ p: { x: f.footX + d, y: 0 }, d: vertical });
  const sideL = (d: number): Line => ({ p: { x: f.P2.x + nOut.x * d, y: f.P2.y + nOut.y * d }, d: dL });
  const topL = (d: number): Line => ({ p: { x: xTop + d, y: 0 }, d: vertical });
  // Gehrung: Ort der Ecken aller Abstände an der Podestecke bzw. an Q
  const miter = (l: (d: number) => Line, m: (d: number) => Line, at: P): Line => {
    const q = cutLines(l(1), m(1));
    return q ? { p: at, d: unit(at, q) } : { p: at, d: { x: 1, y: 0 } };
  };
  const mP2 = miter(footL, sideL, { x: f.footX, y: f.P2.y });
  const mQ = miter(sideL, topL, Q);
  // Wohnungstür am Ende: mittig im Podestende P2 → P2s (Breite bleibt); die Zeile, ab der das Ende der Platte an der Seite des
  // Treppenhauses liegt (rFoot), rückt unter die Tür, solange dort keine Raumkante anstößt
  let doorAt: ((y: number) => P) | null = null;
  let dy0 = Infinity;
  let dy1 = -Infinity;
  const dX = door ? door.a.x : NaN;
  if (door && isEnd(Math.min(door.a.x, door.b.x)) && Math.abs(door.a.x - door.b.x) < 1e-3) {
    dy0 = Math.min(R(door.a.y), R(door.b.y));
    dy1 = Math.max(R(door.a.y), R(door.b.y));
    const len = Math.abs(door.b.y - door.a.y);
    const dx = door.a.x - planEnd;
    const seg = Math.hypot(f.P2s.x - f.P2.x, f.P2s.y - f.P2.y);
    const t0 = Math.max(0, seg / 2 - len / 2);
    const A0 = { x: f.P2.x + nOut.x * dx + dL.x * t0, y: f.P2.y + nOut.y * dx + dL.y * t0 };
    const s = len / Math.max(1e-6, dy1 - dy0);
    doorAt = (y: number): P => ({ x: A0.x + dL.x * (y - dy0) * s, y: A0.y + dL.y * (y - dy0) * s });
  }
  let rFoot = f.P2.y;
  if (doorAt && dy0 < f.P2.y && dy1 > f.P2.y) {
    const r = dy0 - 0.02;
    if (!boxes.filter((b) => isEnd(b.x1)).some((b) => (b.y0 > r - 0.05 && b.y0 < f.P2.y + 0.05) || (b.y1 > r - 0.05 && b.y1 < f.P2.y + 0.05))) rFoot = r;
  }
  const inDoor = (y: number): boolean => y >= dy0 - 0.08 && y <= dy1 + 0.08;
  const rows = [rFoot, Q.y].filter((y) => y > 0 && y < f.w - 0.05 && (y !== Q.y || Q.y - f.P2.y > 0.05));
  // waagrechte Gerade; an den Teilungszeilen des Endes die Gehrung (dort schneiden sich die Geraden des Endes in jedem Abstand)
  const hLine = (c: number, x: number): Line =>
    isEnd(x + 0.01) && Math.abs(c - rFoot) < 2e-3 ? mP2 : isEnd(x + 0.01) && Math.abs(c - Q.y) < 2e-3 ? mQ : { p: { x: 0, y: c }, d: { x: 1, y: 0 } };
  const vLine = (c: number, y: number): Line => {
    if (isEnd(c)) {
      const d = c - planEnd;
      return y < rFoot ? footL(d) : y < Q.y ? sideL(d) : topL(d);
    }
    return { p: { x: y < yS ? sx(c) : c, y: 0 }, d: vertical };
  };
  // Punkte (Plan → Rahmen A): Tür auf ihre Stelle im Podestende, sonst Schnitt der beiden Geraden durch den Punkt
  const mapR = (q: P): P => (doorAt && Math.abs(q.x - dX) <= 0.05 && q.y >= dy0 - 0.01 && q.y <= dy1 + 0.01 ? doorAt(q.y) : (cutLines(hLine(q.y, q.x), vLine(q.x, q.y)) ?? q));
  const pointMap = (q: P): P => mapR(RP(q));
  const nL = { x: -dL.y, y: dL.x };
  const lineOf = (a: P, b: P): Line => {
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (Math.abs(b.y - a.y) <= eps) {
      // Laibung der Wohnungstür in der Wand am Ende: senkrecht zur Seite des Treppenhauses an der Tür
      if (doorAt && isEnd(Math.min(a.x, b.x)) && Math.abs(b.x - a.x) <= 0.5 && inDoor(m.y) && m.y > rFoot) return { p: doorAt(Math.max(dy0, Math.min(dy1, m.y))), d: nL };
      return hLine(m.y, Math.min(a.x, b.x));
    }
    if (Math.abs(b.x - a.x) <= eps) return vLine(m.x, m.y);
    const pa = mapR(a);
    return { p: pa, d: unit(pa, mapR(b)) };
  };
  // senkrechte Kanten teilen: am Ende an den Zeilen, an denen das echte Ende die Richtung wechselt; in der gestreckten Zone an yS
  // (doppelter Punkt: Versatz der durchlaufenden Wand)
  const split = (pts: P[], closed: boolean): P[] => {
    const out: P[] = [];
    const m = pts.length;
    for (let i = 0; i < m; i++) {
      const a = pts[i]!;
      out.push(a);
      if (!closed && i === m - 1) break;
      const b = pts[(i + 1) % m]!;
      if (Math.abs(b.x - a.x) > eps) continue;
      const cross = (r: number): boolean => (a.y - r) * (b.y - r) < 0 && Math.abs(a.y - r) > 2e-3 && Math.abs(b.y - r) > 2e-3;
      if (isEnd(a.x)) {
        for (const r of rows.filter(cross).sort((s, t) => (b.y > a.y ? s - t : t - s))) out.push({ x: a.x, y: r });
      } else if (a.x > xs + 1e-3 && cross(yS)) out.push({ x: a.x, y: yS }, { x: a.x, y: yS });
    }
    return out;
  };
  const isH = (a: P, b: P): boolean => Math.abs(b.y - a.y) <= eps && Math.abs(b.x - a.x) > eps;
  const poly = (pts00: P[], closed: boolean): P[] => {
    const pts = split(pts00.map(RP), closed);
    const m = pts.length;
    if (m < 2) return pts.map(mapR);
    const ne = closed ? m : m - 1;
    const lines: Line[] = [];
    for (let i = 0; i < ne; i++) lines.push(lineOf(pts[i]!, pts[(i + 1) % m]!));
    // Stirn einer waagrechten Wand an der Seite des Treppenhauses: senkrecht (die Wand bleibt ein Rechteck, das Stück jenseits der
    // Seite schneidet der Umriss ab) statt im flachen Winkel der Seite angeschrägt
    if (closed) {
      for (let i = 0; i < ne; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % m]!;
        const mid = (a.y + b.y) / 2;
        if (Math.abs(b.x - a.x) > eps || !isEnd(a.x) || Math.abs(b.y - a.y) > 0.4 || mid <= rFoot || mid >= Q.y) continue;
        const pa = pts[(i - 1 + m) % m]!;
        const nb = pts[(i + 2) % m]!;
        if (!isH(pa, a) || !isH(b, nb) || isEnd(Math.min(pa.x, nb.x))) continue;
        const q = cutLines(vLine(a.x, mid), hLine(mid, 0));
        if (q) lines[i] = { p: q, d: vertical };
      }
    }
    const res: P[] = [];
    for (let i = 0; i < m; i++) {
      let q: P | null = null;
      if (closed || (i > 0 && i < m - 1)) {
        q = cutLines(lines[(i - 1 + lines.length) % lines.length]!, lines[i % lines.length]!);
      } else {
        // Ende eines Linienzugs: auf der eigenen Geraden bis zur Querlinie im Endpunkt
        const own = lines[i === 0 ? 0 : lines.length - 1]!;
        const p = pts[i]!;
        const o = pts[i === 0 ? 1 : m - 2]!;
        q = Math.abs(o.x - p.x) <= eps ? cutLines(own, hLine(p.y, p.x)) : Math.abs(o.y - p.y) <= eps ? cutLines(own, vLine(p.x, p.y)) : null;
      }
      res.push(q ?? onLine(lines[Math.min(i, lines.length - 1)]!, mapR(pts[i]!)));
    }
    return res.filter((q, i) => {
      const prev = res[(i - 1 + res.length) % res.length]!;
      return (i === 0 && !closed) || Math.hypot(q.x - prev.x, q.y - prev.y) > 1e-4;
    });
  };
  const g = pointMap as FugeRedraw;
  g.poly = poly;
  // Möbel am Ende rücken mit der Wand am Ende (oberhalb der gestreckten Zeilen rückt das Ende auf die Senkrechte durch P1)
  g.rigid = (c: P, b: { x0: number; y0: number; x1: number; y1: number }): P => {
    const m = pointMap(c);
    const y0 = R(b.y0);
    const y1 = R(b.y1);
    if (y0 < yS || b.x1 < planEnd - band - 0.15) return m;
    const xr = Math.max(b.x1, planEnd - band);
    const need = Math.min(...[y0 + 1e-3, y1 - 1e-3].map((y) => (cutLines(hLine(y, 0), vLine(xr, y))?.x ?? xr) - xr));
    return need < 0 ? { x: m.x + need, y: m.y } : m;
  };
  // Wandflächen an den Zeilen teilen, an denen das Ende die Richtung wechselt, und an yS (Versatz) – Zeilen im Plan
  g.cutRows = [...rows, yS].map(Rinv);
  g.rows = rows.map(Rinv);
  g.jogRow = Rinv(yS);
  g.endX = planEnd - band;
  g.xs = xs;
  return g;
}

/** Regelprüfung nach dem Setzen: Mindestflächen/-breiten (nur kleiner gewordene Räume) und Fensteranteil der Aufenthaltsräume */
export type KnotCheck = (before: unknown, after: unknown) => string[];

/**
 * Gemeinsames Setzen: Plan (m, IDENTITY_FRAME) → Rahmen → Abbildung → gebäude-lokal. Kern, Podest und Kernwände bleiben starr, Möbel
 * und Türsymbole werden verschoben; Wände in `holes` (Rahmen) entfallen.
 */
export function placeWarped(v: Record<string, unknown>, toR: (q: P) => P, fromR: (p: P) => P, warp: EdgeWarp, holes: { x0: number; y0: number; x1: number; y1: number }[], coreStatic: boolean): Record<string, unknown> {
  const isPt = (o: Record<string, unknown>): boolean => Object.keys(o).length === 2 && typeof o.x === 'number' && typeof o.y === 'number';
  const walkMap = (val: unknown, f: (p: P) => P): unknown => {
    if (Array.isArray(val)) return val.map((x) => walkMap(x, f));
    if (val && typeof val === 'object') {
      const o = val as Record<string, unknown>;
      if (isPt(o)) return f(o as P);
      const out: Record<string, unknown> = {};
      for (const [key, x] of Object.entries(o)) out[key] = walkMap(x, f);
      return out;
    }
    return val;
  };
  const full = (q: P): P => fromR(warp(toR(q)));
  const plain = (q: P): P => fromR(toR(q));
  const dens = (pts: P[], closed: boolean): P[] => cutAt(warp.split ? splitAt(pts, closed, warp.split.rows, warp.split.cols) : densify(pts, closed), closed, warp.cuts);
  const mapFor = (pts: P[]): ((p: P) => P) => (warp.interior && !warp.isEdge?.(pts) ? warp.interior : warp);
  const mapR = (pts: P[], closed: boolean, f: (p: P) => P): P[] => (warp.poly ? warp.poly(pts, closed) : simplify(dens(pts, closed).map(f), closed));
  const mapPts = (pts: P[], closed: boolean): P[] => mapR(pts.map(toR), closed, warp.interior ?? warp).map(fromR);
  const rigid = new Set(['furniture', 'door', 'doorSwing']);
  const wallStyles = new Set(['wallOuter', 'wallParty', 'wallInner']);
  const drawingA = ((v.drawing as { s: string; k: string; p: P[]; e?: string }[] | undefined) ?? []).map((it) => ({ ...it, a: it.p.map(toR) }));
  const gkey = (it: { s: string; e?: string }) => `${it.s === 'furniture' ? 'f' : 'd'}|${it.e}`;
  // starre Gruppen (Möbel, Tür samt Aufschlag): verschoben; Türen zusätzlich um den Winkel ihrer Wand gedreht (Drehpunkt Türmitte)
  const doorsR = ((v.doors as { a: P; b: P }[] | undefined) ?? []).map((d) => ({ a: toR(d.a), b: toR(d.b) }));
  const offs = new Map<string, { c: P; m: P; rot: number }>();
  for (const it of drawingA) {
    if (!rigid.has(it.s) || !it.e || offs.has(gkey(it))) continue;
    const pts = drawingA.filter((x) => x.e === it.e && rigid.has(x.s) && gkey(x) === gkey(it)).flatMap((x) => x.a);
    let c = { x: (Math.min(...pts.map((q) => q.x)) + Math.max(...pts.map((q) => q.x))) / 2, y: (Math.min(...pts.map((q) => q.y)) + Math.max(...pts.map((q) => q.y))) / 2 };
    let rot = it.s === 'furniture' ? (warp.rotAt?.(c) ?? 0) : 0;
    if (it.s !== 'furniture') {
      const near = doorsR.map((d) => ({ d, dist: Math.hypot((d.a.x + d.b.x) / 2 - c.x, (d.a.y + d.b.y) / 2 - c.y) })).sort((x, y) => x.dist - y.dist)[0];
      if (near && near.dist < 1.5) {
        const d = near.d;
        c = { x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 };
        const a1 = warp(d.a);
        const b1 = warp(d.b);
        rot = Math.atan2(b1.y - a1.y, b1.x - a1.x) - Math.atan2(d.b.y - d.a.y, d.b.x - d.a.x);
      }
    }
    const box = { x0: Math.min(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), x1: Math.max(...pts.map((q) => q.x)), y1: Math.max(...pts.map((q) => q.y)) };
    offs.set(gkey(it), { c, m: it.s === 'furniture' && warp.rigid ? warp.rigid(c, box) : warp(c), rot });
  }
  const rigidMap = (o: { c: P; m: P; rot: number }, q: P): P => {
    const cs = Math.cos(o.rot);
    const sn = Math.sin(o.rot);
    const dx = q.x - o.c.x;
    const dy = q.y - o.c.y;
    return { x: o.m.x + dx * cs - dy * sn, y: o.m.y + dx * sn + dy * cs };
  };
  const drawing: { s: string; k: string; p: P[]; e?: string }[] = [];
  for (const it of drawingA) {
    const { a, ...rest } = it;
    const closed = it.k === 'poly';
    if (coreStatic && (it.s === 'core' || it.s === 'wallCore')) {
      for (const pc of it.s === 'wallCore' ? holes.reduce<P[][]>((acc, h) => acc.flatMap((q) => minusRect(q, closed, h)), [a]) : [a]) drawing.push({ ...rest, p: pc.map(fromR) });
      continue;
    }
    const off = it.e && rigid.has(it.s) ? offs.get(gkey(it)) : undefined;
    if (off) {
      drawing.push({ ...rest, p: a.map((q) => fromR(rigidMap(off, q))) });
      continue;
    }
    let pieces = wallStyles.has(it.s) ? holes.reduce<P[][]>((acc, h) => acc.flatMap((q) => minusRect(q, closed, h)), [a]) : [a];
    // Wandflächen an den Zeilen teilen, an denen der Umriss die Art wechselt (Fassade → Trennwand)
    if (closed && wallStyles.has(it.s) && warp.cutRows?.length) {
      for (const r of warp.cutRows) {
        pieces = pieces.flatMap((q) => [clipPolyHalf(q, { p: { x: 0, y: r }, n: { x: 0, y: 1 } }), clipPolyHalf(q, { p: { x: 0, y: r }, n: { x: 0, y: -1 } })].filter((x) => x.length >= 3 && ringArea(x) > 1e-4));
      }
    }
    if (closed && wallStyles.has(it.s) && warp.cutCols?.length) {
      for (const c of warp.cutCols) {
        pieces = pieces.flatMap((q) => [clipPolyHalf(q, { p: { x: c, y: 0 }, n: { x: 1, y: 0 } }), clipPolyHalf(q, { p: { x: c, y: 0 }, n: { x: -1, y: 0 } })].filter((x) => x.length >= 3 && ringArea(x) > 1e-4));
      }
    }
    for (const pc of pieces) drawing.push({ ...rest, p: mapR(pc, closed, mapFor(pc)).map(fromR) });
  }
  const walls = ((v.walls as { a: P; b: P; thicknessM: number }[] | undefined) ?? []).flatMap((w) =>
    holes.reduce<P[][]>((acc, h) => acc.flatMap((q) => minusRect(q, false, h)), [[toR(w.a), toR(w.b)]]).flatMap((r) => {
      const q = mapR(r, false, mapFor(r)).map(fromR);
      const segs: { a: P; b: P; thicknessM: number }[] = [];
      for (let i = 0; i + 1 < q.length; i++) segs.push({ ...w, a: q[i]!, b: q[i + 1]! });
      return segs;
    }));
  type U = { polygon?: P[]; rooms?: { polygon: P[] }[] };
  const units = ((v.units as U[] | undefined) ?? []).map((u) => ({
    ...(walkMap(u, full) as object),
    ...(u.polygon ? { polygon: mapPts(u.polygon, true) } : {}),
    ...(u.rooms ? { rooms: u.rooms.map((r) => ({ ...(walkMap(r, full) as object), polygon: mapPts(r.polygon, true) })) } : {}),
  }));
  const mapped = walkMap({ ...v, drawing: undefined, walls: undefined, units: undefined, cores: undefined, circulation: undefined, model: undefined, outline: undefined }, full) as Record<string, unknown>;
  const model = Array.isArray(v.model) ? (v.model as Record<string, unknown>[]).map((md) => ({ ...md, frame: walkMap(md.frame, plain), skew: { rectified: true, bends: [] } })) : undefined;
  const out: Record<string, unknown> = {
    ...mapped,
    units,
    walls,
    drawing,
    cores: walkMap(v.cores ?? [], coreStatic ? plain : full),
    circulation: walkMap(v.circulation ?? [], coreStatic ? plain : full),
    outline: v.outline ? mapPts(v.outline as P[], true) : undefined,
    ...(model ? { model } : {}),
  };
  if (!model) delete out.model;
  // Türen behalten ihre Breite (DIN 18100): Mitte und Richtung folgen der Wand
  if (Array.isArray(v.doors)) {
    out.doors = (v.doors as { a: P; b: P }[]).map((d) => {
      const L = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);
      const a1 = full(d.a);
      const b1 = full(d.b);
      const m = full({ x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 });
      const l1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1;
      const ux = (b1.x - a1.x) / l1;
      const uy = (b1.y - a1.y) / l1;
      return { ...d, a: { x: m.x - (ux * L) / 2, y: m.y - (uy * L) / 2 }, b: { x: m.x + (ux * L) / 2, y: m.y + (uy * L) / 2 } };
    });
  }
  return out;
}

/** Varianten nach dem Setzen prüfen; Rang neu, ohne regelsichere Variante bleibt die Meldung */
export function checked<T>(dto: T, variants: { before: Record<string, unknown>; after: Record<string, unknown> }[], check: KnotCheck | undefined, what: string): T {
  const kept: Record<string, unknown>[] = [];
  const problems: string[] = [];
  for (const { before, after } of variants) {
    const vio = check ? check(before, after) : [];
    if (vio.length) problems.push(...vio);
    else kept.push({ ...after, rank: kept.length + 1 });
  }
  const d = dto as unknown as { notice_de?: string | null };
  const notice = kept.length || !variants.length ? (d.notice_de ?? null) : `${what}: kein Grundriss hält nach dem Setzen auf die Schrägen die Regeln (${[...new Set(problems)].slice(0, 3).join('; ')}).`;
  return { ...(dto as object), variants: kept, notice_de: notice } as T;
}

/**
 * Modellwände an einer Spalte teilen (Knotenmodul, Eckwohnung im Keil): Wände der Oberkante, die über die Podestecke laufen, knicken
 * dort beim Setzen (keilWarp); die Probe bildet nur Wandenden ab – ungeteilt würde die Wand zur Schrägen über die ganze Länge.
 * `colOf` gibt die Spaltenkoordinate eines Modellpunkts (Rahmen B), `want` wählt die Wände. Türen, Fenster, Öffnungen, Möbel, Balkone
 * und Raumgrenzen gehen auf das Stück, in dem sie liegen.
 */
export function splitModelWallsAt(md: FloorPlanModelDTO, col: number, colOf: (p: P) => number, want: (a: P, b: P) => boolean): FloorPlanModelDTO {
  const walls: FloorPlanModelDTO['walls'] = [];
  const moved = new Map<string, { id: string; L1: number }>();
  const ids = new Set(md.walls.map((w) => w.id));
  for (const w of md.walls) {
    const A = { x: w.a[0], y: w.a[1] };
    const B = { x: w.b[0], y: w.b[1] };
    const ca = colOf(modelToBuilding(md.frame, w.a));
    const cb = colOf(modelToBuilding(md.frame, w.b));
    // nur echte Kreuzungen (kein Stück unter 1 cm, wenn die Wand an der Zeile endet)
    if (!(want(modelToBuilding(md.frame, w.a), modelToBuilding(md.frame, w.b)) && (ca - col) * (cb - col) < 0 && Math.abs(ca - col) > 0.01 && Math.abs(cb - col) > 0.01)) {
      walls.push(w);
      continue;
    }
    const t = (col - ca) / (cb - ca);
    const M: [number, number] = [Math.round((A.x + (B.x - A.x) * t) * 1000) / 1000, Math.round((A.y + (B.y - A.y) * t) * 1000) / 1000];
    // eindeutig, auch wenn die Wand schon einmal geteilt wurde (Podestecke, danach Grenze der Rahmen)
    let id2 = `${w.id}k`;
    while (ids.has(id2)) id2 += 'k';
    ids.add(id2);
    walls.push({ ...w, b: M }, { ...w, id: id2, a: M });
    moved.set(w.id, { id: id2, L1: Math.hypot(M[0] - A.x, M[1] - A.y) });
  }
  if (!moved.size) return md;
  const re = <O extends { wallId: string; t: number }>(o: O): O => {
    const m = moved.get(o.wallId);
    return m && o.t > m.L1 ? { ...o, wallId: m.id, t: Math.round((o.t - m.L1) * 1000) / 1000 } : o;
  };
  return {
    ...md,
    walls,
    doors: md.doors.map(re),
    windows: md.windows.map(re),
    ...(md.openings ? { openings: md.openings.map(re) } : {}),
    furniture: md.furniture.map((f) => {
      const m = f.refWallId ? moved.get(f.refWallId) : undefined;
      return m && f.t > m.L1 ? { ...f, refWallId: m.id, t: Math.round((f.t - m.L1) * 1000) / 1000 } : f;
    }),
    balconies: md.balconies.map((b) => {
      const m = b.facadeWallId ? moved.get(b.facadeWallId) : undefined;
      return m && b.t > m.L1 ? { ...b, facadeWallId: m.id, t: Math.round((b.t - m.L1) * 1000) / 1000 } : b;
    }),
    rooms: md.rooms.map((r) => ({ ...r, wallIds: r.wallIds.flatMap((id) => (moved.has(id) ? [id, moved.get(id)!.id] : [id])) })),
  };
}

/**
 * Bauteilmodell des Knotenmoduls in den Gebäuderahmen (Nutzer 30.11.2026: Eckwohnung im Keil ließ sich im Editor nicht bearbeiten, das
 * Modell lag im rechtwinkligen Rahmen). Wie Stufe 3 (rectifyModelByProbe): die Wandenden des Modells laufen durch dieselbe Abbildung
 * wie die Zeichnung (`full`; Kernwände mit `plain`, wenn der Kern starr bleibt), T-Stöße und durchlaufende Linien werden geschlossen,
 * Türen/Fenster/Möbel/Räume folgen der gesetzten Variante. Gelingt das nicht, bleibt das Modell rechtwinklig (nicht bearbeitbar).
 */
export function knotModelToBuilding(v0: Record<string, unknown>, after: Record<string, unknown>, plain: (q: P) => P, full: (q: P) => P, coreStatic: boolean | ((a: P, b: P) => boolean), seg?: (a: P, b: P, kind: string) => [P, P], rigidOpenings = false, snapM?: number, cornerM?: number): void {
  const src = v0.model as FloorPlanModelDTO[] | undefined;
  const placed = after.model as FloorPlanModelDTO[] | undefined;
  if (!Array.isArray(src) || !Array.isArray(placed) || src.length !== placed.length) return;
  const deep = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(deep);
    if (val && typeof val === 'object') {
      const o = val as Record<string, unknown>;
      if (Object.keys(o).length === 2 && typeof o.x === 'number' && typeof o.y === 'number') return plain(o as P);
      const r: Record<string, unknown> = {};
      for (const [key, x] of Object.entries(o)) r[key] = deep(x);
      return r;
    }
    return val;
  };
  // rechtwinklig gesetzte Ausgangsfassung im selben Rahmen wie das gesetzte Modell (Rahmen mit `plain`)
  // rigidOpenings: Türen und Fenster starr mit ihrer Wand (das Setzen hat sie geteilt oder verschoben, keine Zuordnung nach Index)
  const before = deep({ walls: v0.walls ?? [], doors: rigidOpenings ? [] : (v0.doors ?? []), windows: rigidOpenings ? [] : (v0.windows ?? []), drawing: v0.drawing ?? [], units: v0.units ?? [], circulation: v0.circulation ?? [] }) as SkewedVariantLike;
  const afterLike = { ...after, walls: after.walls ?? [], doors: rigidOpenings ? [] : (after.doors ?? []), windows: rigidOpenings ? [] : (after.windows ?? []), units: after.units ?? [], circulation: after.circulation ?? [] } as unknown as SkewedVariantLike;
  after.model = placed.map((md, i) => {
    const s0 = src[i]!;
    const probe: ProbeWall[] = s0.walls.map((w) => {
      const a = modelToBuilding(s0.frame, w.a);
      const b = modelToBuilding(s0.frame, w.b);
      const stat = typeof coreStatic === 'function' ? coreStatic(a, b) : coreStatic;
      if (stat && w.kind === 'kern') return [{ a: plain(a), b: plain(b) }];
      if (seg) {
        const [sa, sb] = seg(a, b, w.kind);
        return [{ a: sa, b: sb }];
      }
      return [{ a: full(a), b: full(b) }];
    });
    // knapper Fang zuerst; schließt das Modell nicht (Fünfeck Ø 34 15.12.2026: Innenwand endet 83 cm neben der Querwand, das Modell blieb
    // rechtwinklig und lag quer über den Räumen), ein weiterer Fang
    const moved = rectifyModelByProbe(md, probe, before, afterLike, snapM, cornerM) ?? (snapM !== undefined && snapM < 1.2 ? rectifyModelByProbe(md, probe, before, afterLike, 1.2, cornerM) : null);
    return moved ? { ...moved, skew: { rectified: false, bends: [], stage: 3 } } : md;
  });
}

/**
 * Setzt einen Keil-Grundriss (DTO im IDENTITY_FRAME, Plan-m) in den Gebäuderahmen: Eckwohnung auf ihr Fünfeck (keilWarp), Querkern starr,
 * Podest offen zur Podest-Verlängerung (Flügel A) und zur Tür der Fugenwohnung B (Schnitt B); Schacht und Podest-Verlängerung vom Host.
 */
export function placeKeilDTO<T>(dto: T, frame: KeilFrame, check?: KnotCheck): T {
  const k = frame.keil;
  const { yL } = keilPlate(k);
  const fB: Frame = { origin: k.originB, ex: k.exB, ey: k.eyB };
  const fA: Frame = { origin: k.origin, ex: k.ex, ey: k.ey };
  const pf = frame;
  const toB = (q: P): P => toFrame(fB, planToWorld(pf, q));
  const fromB = (p: P): P => fromFrame(fB, p);
  const warp = keilWarp(k);
  // Öffnungen der Kernwände am Podest: zur Fugenwohnung A (x = coreW, Tür in deren Wand) und zur Fuge B (x = 0)
  const holes = [
    { x0: k.coreW - 0.35, y0: yL + 0.05, x1: k.coreW + 0.35, y1: yL + k.landing - 0.05 },
    { x0: -0.35, y0: yL + 0.05, x1: 0.35, y1: yL + k.landing - 0.05 },
  ];
  const d = dto as unknown as { variants?: Record<string, unknown>[] };
  if (!Array.isArray(d.variants)) return dto;
  const bLine = { p: fromB({ x: 0, y: 0 }), n: { x: -k.exB.x, y: -k.exB.y } };
  // Wände der Oberkante (Platte und Kernwand darunter), die über die Podestecke laufen: dort teilen, sie knicken beim Setzen
  const P2x = k.EB[4]?.x ?? k.coreW;
  const colB = (q: P): number => toB(q).x;
  const topBand = (a: P, b: P): boolean => Math.min(toB(a).y, toB(b).y) >= yL - WALL - 0.1;
  const splitTop = (v0: Record<string, unknown>): Record<string, unknown> =>
    Array.isArray(v0.model) ? { ...v0, model: (v0.model as FloorPlanModelDTO[]).map((md) => splitModelWallsAt(md, P2x, colB, topBand)) } : v0;
  // Kernwände bleiben starr, soweit sie über dem Kern liegen; rechts der Podestecke folgen sie der Wand unter dem Podest
  const overCore = (a: P, b: P): boolean => (toB(a).x + toB(b).x) / 2 <= P2x + 1e-3;
  const place = (v00: Record<string, unknown>, w: EdgeWarp): Record<string, unknown> => {
    let v0 = splitTop(v00);
    const rd = w.poly ? (w as KeilRedraw) : null;
    // Linienabbildung: waagrechte Modellwände über die Grenze der Rahmen dort teilen (links Rahmen B, rechts Rahmen A)
    if (rd && Array.isArray(v0.model)) {
      const horiz = (a: P, b: P): boolean => {
        const pa = toB(a);
        const pb = toB(b);
        return Math.abs(pa.y - pb.y) < 1e-3 && Math.min(pa.y, pb.y) >= rd.yA && Math.max(pa.y, pb.y) <= yL + WALL + 0.1;
      };
      v0 = { ...v0, model: (v0.model as FloorPlanModelDTO[]).map((md) => splitModelWallsAt(md, rd.xc, colB, horiz)) };
    }
    const out = placeWarped(v0, toB, fromB, w, holes, true);
    restyleInnerWalls(out, k, fA);
    const A = (p: P) => fromFrame(fA, p);
    (out.drawing as unknown[]).push({ s: 'core', k: 'poly', p: k.shaft.map(A) }, ...keilWalls(k).map((q) => ({ s: q.s, k: 'poly', p: q.p.map(A) })));
    out.outline = (k.net ?? k.keil).map(A);
    dropOutside(out, out.outline as P[]);
    adjustAreas(v0, out, !!rd);
    const done = clipAtCuts(out, [bLine]);
    const seg = rd
      ? (a: P, b: P): [P, P] => {
          const q = rd.poly([toB(a), toB(b)], false);
          return [fromB(q[0]!), fromB(q[q.length - 1]!)];
        }
      : undefined;
    knotModelToBuilding(v0, done, (q) => fromB(toB(q)), (q) => fromB(w(toB(q))), overCore, seg);
    squareBalconies(done);
    keepOpeningsOnWalls(done);
    return done;
  };
  // gestaucht (kein Splitter in der oberen Raumzeile); hält die Variante damit die Regeln nicht (steile Keile, 135°: die Stauchung
  // kostet zu viel Fläche), die bisherige Abbildung, die nur die Ränder verschiebt
  const edge = keilWarp(k, 'edge');
  const ok = (v0: Record<string, unknown>, after: Record<string, unknown>): boolean => !check || !check(v0, after).length;
  const pairs = d.variants.map((v0) => {
    // zuerst neu gezogen (Dok. 97 Stufe 1), sonst gestaucht, sonst nur die Ränder verschoben
    const roomsB = ((v0.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => (u.rooms ?? []).map((r) => r.polygon.map(toB)));
    for (const snap of [true, false]) {
      const rd = keilRedraw(k, roomsB, snap);
      if (!rd) break;
      const after = place(v0, rd);
      if (ok(v0, after)) return { before: v0, after };
    }
    const after = place(v0, warp);
    if (ok(v0, after)) return { before: v0, after };
    return { before: v0, after: place(v0, edge) };
  });
  return checked(withVariants(dto, pairs.map((x) => x.after)), pairs, check, 'Eckwohnung im Keil');
}

/**
 * Balkone an der Fassade rechtwinklig (Eck-Matrix 02.12.2026, Keil 102°: die Linienabbildung zog die Seiten des Balkons an Fassade B
 * parallel zu Fassade A – Parallelogramm 102°/78°, Prüfregel RECHTWINKLIG): Kante auf dem Umriss bleibt, die Seiten stehen senkrecht
 * auf ihr, Tiefe = Abstand der Gegenkante.
 */
function squareBalconies(out: Record<string, unknown>): void {
  const ring = out.outline as P[] | undefined;
  if (!ring?.length) return;
  for (const u of (out.units as { freisitze?: { kind?: string; polygon: P[] }[] }[] | undefined) ?? []) {
    for (const f of u.freisitze ?? []) {
      const pg = f.polygon;
      if (f.kind !== 'balcony' || pg.length !== 4) continue;
      // Kante auf der Geraden einer Fassade (der Balkon darf über das Ende des Keils hinaus in den Fugenabschnitt reichen)
      const onFacade = (p: P, q: P): boolean =>
        ring.some((a0, j) => {
          const b0 = ring[(j + 1) % ring.length]!;
          const l = Math.hypot(b0.x - a0.x, b0.y - a0.y);
          if (l < 1) return false;
          const off = (x: P) => Math.abs(((x.x - a0.x) * (b0.y - a0.y) - (x.y - a0.y) * (b0.x - a0.x)) / l);
          const along = (x: P) => ((x.x - a0.x) * (b0.x - a0.x) + (x.y - a0.y) * (b0.y - a0.y)) / l;
          return off(p) < 0.05 && off(q) < 0.05 && Math.max(along(p), along(q)) > 0 && Math.min(along(p), along(q)) < l;
        });
      const i = [0, 1, 2, 3].find((k) => onFacade(pg[k]!, pg[(k + 1) % 4]!));
      if (i === undefined) continue;
      const a = pg[i]!;
      const b = pg[(i + 1) % 4]!;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.1) continue;
      const ux = (b.x - a.x) / L;
      const uy = (b.y - a.y) / L;
      // Normale zur Gegenkante (nach außen)
      const c = pg[(i + 2) % 4]!;
      let nx = -uy;
      let ny = ux;
      if ((c.x - a.x) * nx + (c.y - a.y) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      const dep = Math.max(...[pg[(i + 2) % 4]!, pg[(i + 3) % 4]!].map((q) => (q.x - a.x) * nx + (q.y - a.y) * ny));
      const r = (q: P): P => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 });
      const q = [a, b, { x: b.x + nx * dep, y: b.y + ny * dep }, { x: a.x + nx * dep, y: a.y + ny * dep }].map(r);
      f.polygon = [0, 1, 2, 3].map((k) => q[(k - i + 4) % 4]!);
    }
  }
}

/** kleinster Pfeiler am Wandende, wenn eine Öffnung zurückgeschoben wird (wie MIN_OPENING_PIER_M der Prüfregel) */
const END_PIER_M = 0.115;

/**
 * Öffnungen des Bauteilmodells auf ihrer Wand halten (Eck-Matrix 02.12.2026, Keil 102°: die Fassadenwand der Eckwohnung endet nach dem
 * Neuziehen früher, ein Fenster ragte 0,53 m über das Wandende – Prüfregel PFEILER): Mitte zurück auf die Wand, sofern sie lang genug ist.
 */
export function keepOpeningsOnWalls(out: Record<string, unknown>): void {
  for (const md of (out.model as FloorPlanModelDTO[] | undefined) ?? []) {
    const lenOf = new Map(md.walls.map((w) => [w.id, Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1])]));
    const fix = <O extends { wallId: string; t: number; width: number }>(o: O): O => {
      const L = lenOf.get(o.wallId);
      if (!L || L < o.width + 2 * END_PIER_M) return o;
      if (o.t - o.width / 2 < -0.005) return { ...o, t: Math.round((o.width / 2 + END_PIER_M) * 1000) / 1000 };
      if (o.t + o.width / 2 > L + 0.005) return { ...o, t: Math.round((L - o.width / 2 - END_PIER_M) * 1000) / 1000 };
      return o;
    };
    md.doors = md.doors.map(fix);
    // ein zurückgeschobenes Fenster, das dann eine andere Öffnung trifft, entfällt (sein Stück Fassade gibt es nicht mehr)
    const clash = (o: { id: string; wallId: string; t: number; width: number }): boolean =>
      [...md.doors, ...md.windows].some((x) => x.id !== o.id && x.wallId === o.wallId && Math.abs(x.t - o.t) < (x.width + o.width) / 2 + END_PIER_M - 1e-6);
    md.windows = md.windows.flatMap((o) => {
      const f = fix(o);
      return f !== o && clash(f) ? [] : [f];
    });
  }
}

/** Fugenabschnitt A mit Fuß: Ende auf Schnitt A' und den Fuß unter dem Treppenhaus (fugeRedraw, sonst fugeWarp), dort abgeschnitten */
export function placeFugeDTO<T>(dto: T, frame: FugeFrame, check?: KnotCheck): T {
  const f = frame.fuge;
  const fA: Frame = { origin: f.origin, ex: f.ex, ey: f.ey };
  const pf = frame;
  const toA = (q: P): P => toFrame(fA, planToWorld(pf, q));
  const fromA = (p: P): P => fromFrame(fA, p);
  const d = dto as unknown as { variants?: Record<string, unknown>[] };
  if (!Array.isArray(d.variants)) return dto;
  // Rahmen A → Plan (Umkehrung von toA; Rahmen orthonormal)
  const planOfA = (pA: P): P => {
    const w = { x: f.origin.x + f.ex.x * pA.x + f.ey.x * pA.y, y: f.origin.y + f.ex.y * pA.x + f.ey.y * pA.y };
    const dx = w.x - pf.origin.x;
    const dy = w.y - pf.origin.y;
    return { x: dx * pf.ex.x + dy * pf.ex.y - (pf.shift?.x ?? 0), y: dx * pf.ey.x + dy * pf.ey.y - (pf.shift?.y ?? 0) };
  };
  // Innenwände, die am Ende an der Kernwand enden, reichen im Modell bis zur Achse der Außenwand am Ende: Kern- und Außenwand laufen dort
  // nach dem Neuziehen parallel (Abstand unter einer Wandstärke) – sonst bliebe zwischen ihnen ein offener Streifen, und zwei Räume
  // teilten im Wandgraphen eine Fläche. Öffnungen und Möbel an der Wand behalten ihre Lage (t ab dem verlängerten Anfang).
  const extendToOuter = (md: FloorPlanModelDTO, endX: number): FloorPlanModelDTO => {
    const A = (m: [number, number]): P => toA(modelToBuilding(md.frame, m));
    const fr = md.frame;
    const o = modelToBuilding(fr, [0, 0]);
    const u = modelToBuilding(fr, [1, 0]);
    const v = modelToBuilding(fr, [0, 1]);
    const U = { x: u.x - o.x, y: u.y - o.y };
    const V = { x: v.x - o.x, y: v.y - o.y };
    const det = U.x * V.y - U.y * V.x;
    if (Math.abs(det) < 1e-12) return md;
    const modelOf = (q: P): [number, number] => {
      const dx = q.x - o.x;
      const dy = q.y - o.y;
      return [Math.round(((dx * V.y - dy * V.x) / det) * 1000) / 1000, Math.round(((U.x * dy - U.y * dx) / det) * 1000) / 1000];
    };
    const outer = md.walls.filter((w) => w.kind === 'aussen').map((w) => ({ a: A(w.a), b: A(w.b) })).filter((w) => Math.abs(w.a.x - w.b.x) < 0.01 && w.a.x >= endX);
    if (!outer.length) return md;
    const xo = Math.max(...outer.map((w) => w.a.x));
    const shiftT = new Map<string, number>();
    const walls = md.walls.map((w) => {
      if (w.kind !== 'innen' || w.thickness <= 0) return w;
      const a = A(w.a);
      const b = A(w.b);
      if (Math.abs(a.y - b.y) > 0.01) return w;
      const inRange = (q: P): boolean => outer.some((x) => q.y >= Math.min(x.a.y, x.b.y) - 0.01 && q.y <= Math.max(x.a.y, x.b.y) + 0.01);
      if (a.x >= endX && a.x < xo - 0.05 && a.x > b.x && inRange(a)) {
        shiftT.set(w.id, xo - a.x);
        return { ...w, a: modelOf(planOfA({ x: xo, y: a.y })) };
      }
      if (b.x >= endX && b.x < xo - 0.05 && b.x > a.x && inRange(b)) return { ...w, b: modelOf(planOfA({ x: xo, y: b.y })) };
      return w;
    });
    if (walls.every((w, i) => w === md.walls[i])) return md;
    const re = <X extends { wallId: string; t: number }>(x: X): X => (shiftT.has(x.wallId) ? { ...x, t: Math.round((x.t + shiftT.get(x.wallId)!) * 1000) / 1000 } : x);
    return {
      ...md,
      walls,
      doors: md.doors.map(re),
      windows: md.windows.map(re),
      ...(md.openings ? { openings: md.openings.map(re) } : {}),
      furniture: md.furniture.map((x) => (x.refWallId && shiftT.has(x.refWallId) ? { ...x, t: Math.round((x.t + shiftT.get(x.refWallId)!) * 1000) / 1000 } : x)),
      balconies: md.balconies.map((x) => (x.facadeWallId && shiftT.has(x.facadeWallId) ? { ...x, t: Math.round((x.t + shiftT.get(x.facadeWallId)!) * 1000) / 1000 } : x)),
    };
  };
  const place = (v00: Record<string, unknown>, warp: EdgeWarp): Record<string, unknown> => {
    const rd = warp.poly ? (warp as FugeRedraw) : null;
    let v0 = v00;
    // Linienabbildung: senkrechte Modellwände am Ende dort teilen, wo das echte Ende die Richtung wechselt (Podestecke, P1)
    if (rd && Array.isArray(v0.model)) {
      const atEnd = (a: P, b: P): boolean => {
        const pa = toA(a);
        const pb = toA(b);
        return Math.abs(pa.x - pb.x) < 0.01 && Math.min(pa.x, pb.x) >= rd.endX;
      };
      for (const r of rd.rows) v0 = { ...v0, model: (v0.model as FloorPlanModelDTO[]).map((md) => splitModelWallsAt(md, r, (q) => toA(q).y, atEnd)) };
      const inZone = (a: P, b: P): boolean => {
        const pa = toA(a);
        const pb = toA(b);
        return Math.abs(pa.x - pb.x) < 0.01 && pa.x > rd.xs + 1e-3 && pa.x < rd.endX;
      };
      v0 = { ...v0, model: (v0.model as FloorPlanModelDTO[]).map((md) => splitModelWallsAt(md, rd.jogRow, (q) => toA(q).y, inZone)) };
    }
    let out = placeWarped(v0, toA, fromA, warp, [], false);
    // Ende: links von Schnitt A' oder im Fuß (zwei konvexe Bereiche)
    const cutA = { p: fromA({ x: -f.s, y: 0 }), n: { x: f.ex.x, y: f.ex.y } };
    // Halbebene im Rahmen A: (q − a) · n ≤ 0
    const hp = (a: P, n: P): { p: P; n: P } => ({ p: fromA(a), n: { x: f.ex.x * n.x + f.ey.x * n.y, y: f.ex.y * n.x + f.ey.y * n.y } });
    const regions: { p: P; n: P }[][] = [[cutA]];
    // unter der Seite des Blocks (Gerade P2 → P1) bis zur Wand an der Eckwohnung
    const dx = f.P1.x - f.P2.x;
    const dy = f.P1.y - f.P2.y;
    const l = Math.hypot(dx, dy) || 1;
    const nUp = dx < 0 ? { x: dy / l, y: -dx / l } : { x: -dy / l, y: dx / l };
    regions.push([hp({ x: -f.s, y: 0 }, { x: -1, y: 0 }), hp({ x: f.footX, y: 0 }, { x: 1, y: 0 }), hp(f.P2, nUp)]);
    // links der Senkrechten durch P1 bis zur Innenfassade
    if (f.P1.x > -f.s + 1e-6) regions.push([hp({ x: -f.s, y: 0 }, { x: -1, y: 0 }), hp({ x: f.P1.x, y: 0 }, { x: 1, y: 0 })]);
    // Möbel, die der Schnitt anschneiden würde (an der Seite des Treppenhauses), entfallen ganz statt als Splitter zu bleiben
    const furnArea = (o: Record<string, unknown>): Map<string, number> => {
      const m = new Map<string, number>();
      for (const it of (o.drawing as { s: string; k: string; p: P[]; e?: string }[] | undefined) ?? []) if (it.s === 'furniture' && it.k === 'poly' && it.e) m.set(it.e, (m.get(it.e) ?? 0) + ringArea(it.p));
      return m;
    };
    const fa0 = furnArea(out);
    out = unionClip(out, regions);
    const fa1 = furnArea(out);
    const cut = new Set([...fa0].filter(([e, a0]) => a0 > 1e-3 && Math.abs((fa1.get(e) ?? 0) - a0) > 0.02 * a0).map(([e]) => e));
    if (cut.size) out.drawing = ((out.drawing as { s: string; e?: string }[] | undefined) ?? []).filter((it) => !(it.s === 'furniture' && it.e && cut.has(it.e)));
    // eigene Wände an der Grenze zur Eckwohnung entfallen (die Trennwand zeichnet der Keil, keilWalls)
    out.drawing = ((out.drawing as { s: string; p: P[] }[] | undefined) ?? []).filter((it) => {
      if (!it.s.startsWith('wall') || !it.p.length) return true;
      const a = it.p.map((q) => toFrame(fA, q));
      return !(a.every((q) => q.x >= f.footX - 0.5 && q.x <= f.footX + 0.05) && a.every((q) => q.y <= f.P2.y + 0.05));
    });
    adjustAreas(v0, out, !!rd);
    const seg = rd
      ? (a: P, b: P): [P, P] => {
          const q = rd.poly([toA(a), toA(b)], false);
          return [fromA(q[0]!), fromA(q[q.length - 1]!)];
        }
      : undefined;
    const plain = (q: P): P => fromA(toA(q));
    const full = (q: P): P => fromA(warp(toA(q)));
    if (rd && Array.isArray(v0.model)) {
      // zuerst mit Innenwänden bis zur Außenwand am Ende (Wandgraph geschlossen); gelingt die Übertragung so nicht, ohne
      const ext = { ...v0, model: (v0.model as FloorPlanModelDTO[]).map((md) => extendToOuter(md, rd.endX)) };
      const fresh = (src: Record<string, unknown>): FloorPlanModelDTO[] =>
        (src.model as FloorPlanModelDTO[]).map((md) => ({ ...md, frame: { o: plain(md.frame.o), ox: plain(md.frame.ox), oy: plain(md.frame.oy) }, skew: { rectified: true, bends: [] } }) as FloorPlanModelDTO);
      out.model = fresh(ext);
      knotModelToBuilding(ext, out, plain, full, false, seg);
      if ((out.model as FloorPlanModelDTO[]).some((m) => (m as { skew?: { rectified?: boolean } }).skew?.rectified)) {
        out.model = fresh(v0);
        knotModelToBuilding(v0, out, plain, full, false, seg);
      }
      return out;
    }
    knotModelToBuilding(v0, out, plain, full, false, seg);
    return out;
  };
  const ok = (v0: Record<string, unknown>, after: Record<string, unknown>): boolean => !check || !check(v0, after).length;
  // Güte einer gesetzten Fassung (Prüfregeln des ausgelieferten Plans; nicht bearbeitbar zählt wie ein Verstoß)
  const score = (v: Record<string, unknown>): number => {
    const c = countByRule(checkPlanDTO(v as unknown as FloorPlanVariantDTO));
    const rect = ((v.model as { skew?: { rectified?: boolean } }[] | undefined) ?? []).some((m) => m.skew?.rectified) ? 1 : 0;
    return 4 * c.STREIFEN + 3 * c.WAND + 3 * c.LOCH + 2 * c.TRAPEZ + c.RECHTWINKLIG + 5 * rect;
  };
  const pairs = d.variants.map((v0) => {
    const xsAll = ((v0.outline as P[] | undefined) ?? []).map((q) => toA(q).x);
    const planStart = xsAll.length ? Math.min(...xsAll) : frame.planEnd - 7;
    const cands: Record<string, unknown>[] = [];
    // neu gezogen (Dok. 97 Stufe 2), mit und ohne verschobene Wandzeilen; danach wie bisher zeilenweise verschoben – es gilt die regel-
    // konforme Fassung mit den wenigsten Befunden (bei Gleichstand die frühere)
    if (!frame.lplate) {
      const roomsA = ((v0.units as { rooms?: { polygon: P[] }[] }[] | undefined) ?? []).flatMap((u) => (u.rooms ?? []).map((r) => r.polygon.map(toA)));
      const ent = ((v0.doors as { a: P; b: P; kind?: string }[] | undefined) ?? []).find((x) => x.kind === 'entrance');
      for (const mv of [true, false]) {
        const rd = fugeRedraw(f, frame.planEnd, planStart, roomsA, ent ? { a: toA(ent.a), b: toA(ent.b) } : null, mv);
        if (rd) cands.push(place(v0, rd));
      }
    }
    // Grenze der Fuß-Streckung: über der höchsten Wand der Zone, die ganz unter der Podestecke liegt (keine Wand wird dort geteilt)
    const zx = Math.max(planStart + 1.0, frame.planEnd - KEIL_FOOT_ZONE);
    let yFoot = f.P2.y - 0.3;
    const wallsA = ((v0.drawing as { s: string; p: P[] }[] | undefined) ?? []).filter((it) => it.s === 'wallInner' || it.s === 'wallParty' || it.s === 'wallOuter').map((it) => it.p.map(toA));
    const tops = wallsA.filter((q) => q.some((pt) => pt.x > zx) && Math.max(...q.map((pt) => pt.y)) <= f.P2.y + 0.05 && Math.min(...q.map((pt) => pt.y)) > 0.5).map((q) => Math.max(...q.map((pt) => pt.y)));
    if (tops.length) yFoot = Math.max(...tops) + 0.01;
    const warp = frame.lplate ? fugeWarpL(f, frame.lplate) : fugeWarp(f, frame.planEnd, planStart, yFoot);
    const old = place(v0, warp);
    const good = [...cands, old].filter((a) => ok(v0, a));
    if (!good.length) return { before: v0, after: old };
    const scored = good.map((a, i) => ({ a, s: score(a), i }));
    return { before: v0, after: scored.sort((x, y) => x.s - y.s || x.i - y.i)[0]!.a };
  });
  return checked(withVariants(dto, pairs.map((x) => x.after)), pairs, check, 'Fugenwohnung am Keil');
}

/**
 * Die Platte der Eckwohnung hat nur Außenwände; was nach dem Setzen nicht an Fassade A (y = 0) oder Fassade B liegt, ist die Wand zum
 * Fuß bzw. zur Fugenwohnung A (Trennwand) oder zur Podest-Verlängerung (Kernwand).
 */
function restyleInnerWalls(out: Record<string, unknown>, k: KeilSpec, fA: Frame): void {
  const E = k.E;
  const po = E[1]!;
  const bo = E[2]!;
  const footX = E[0]!.x;
  const dB = { x: bo.x - po.x, y: bo.y - po.y };
  const lB = Math.hypot(dB.x, dB.y);
  const offB = (q: P): number => Math.abs(((q.x - po.x) * dB.y - (q.y - po.y) * dB.x) / lB);
  const kindAt = (pts: P[]): 'party' | 'core' | null => {
    if (!pts.length) return null;
    const c = pts.map((q) => toFrame(fA, q)).reduce((m, q) => ({ x: m.x + q.x / pts.length, y: m.y + q.y / pts.length }), { x: 0, y: 0 });
    if (c.y < 0.6 || offB(c) < 0.6) return null;
    return Math.abs(c.x - footX) < 0.7 ? 'party' : 'core';
  };
  // Wand zum Fuß: die abgebildete Plattenwand wird verworfen, keilWalls zeichnet sie gerade (FOOT_WALL); Kernwände bleiben
  const drawing = ((out.drawing as { s: string; p: P[] }[] | undefined) ?? []).filter((it) => {
    if (it.s !== 'wallOuter') return true;
    const kd = kindAt(it.p);
    if (kd === 'party') return false;
    if (kd) it.s = 'wallCore';
    return true;
  });
  out.drawing = drawing;
  for (const w of (out.walls as { a: P; b: P; kind: string }[] | undefined) ?? []) {
    if (w.kind !== 'outer') continue;
    const kd = kindAt([w.a, w.b]);
    if (kd) w.kind = kd;
  }
}

/** Möbel, die nach dem Setzen über den Umriss ragen (starr verschoben an einer Schräge), entfallen */
export function dropOutside(out: Record<string, unknown>, ring: P[]): void {
  const inside = (q: P): boolean => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!;
      const b = ring[j]!;
      if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const items = (out.drawing as { s: string; p: P[]; e?: string }[] | undefined) ?? [];
  const bad = new Set(items.filter((it) => it.s === 'furniture' && it.e && it.p.some((q) => !inside(q))).map((it) => it.e));
  out.drawing = items.filter((it) => !(it.s === 'furniture' && it.e && bad.has(it.e)));
}

export function withVariants<T>(dto: T, variants: Record<string, unknown>[]): T {
  return { ...(dto as object), variants } as T;
}

/** Zeichnung und Wände auf die Vereinigung konvexer Bereiche (je eine Liste von Halbebenen side ≤ 0) schneiden */
export function unionClip(v: Record<string, unknown>, regions: { p: P; n: P }[][]): Record<string, unknown> {
  const drawing = (v.drawing as { s: string; k: string; p: P[] }[]).flatMap((it) =>
    regions.flatMap((hs) => {
      if (it.k === 'poly') {
        let p = it.p;
        for (const h of hs) p = p.length >= 3 ? clipPolyHalf(p, h) : p;
        return p.length >= 3 && ringArea(p) > 1e-4 ? [{ ...it, p: p.map((q) => ({ x: r3(q.x), y: r3(q.y) })) }] : [];
      }
      let runs = [it.p];
      for (const h of hs) runs = runs.flatMap((r) => clipLineHalf(r, h));
      return runs.map((p) => ({ ...it, p: p.map((q) => ({ x: r3(q.x), y: r3(q.y) })) }));
    }));
  const walls = ((v.walls as { a: P; b: P; thicknessM: number }[] | undefined) ?? []).flatMap((w) =>
    regions.flatMap((hs) => {
      let runs = [[w.a, w.b]];
      for (const h of hs) runs = runs.flatMap((r) => clipLineHalf(r, h));
      return runs.filter((r) => Math.hypot(r[r.length - 1]!.x - r[0]!.x, r[r.length - 1]!.y - r[0]!.y) > 1e-3).map((r) => ({ ...w, a: r[0]!, b: r[r.length - 1]! }));
    }));
  return { ...v, drawing, walls };
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Wände des Treppenhauses vom Host (Rahmen A): Innenfassade über dem Schacht, halbe Trennwand an Schnitt A' längs des Schachts (längs der
 * Podest-Verlängerung liegt die Tür der Fugenwohnung A in deren Trennwand), halbe Trennwände unter der Podest-Verlängerung (zum Fuß
 * der Fugenwohnung A und zur Eckwohnung).
 */
function keilWalls(k: KeilSpec): { s: string; p: P[] }[] {
  const out: { s: string; p: P[] }[] = [];
  const h = 0.1;
  const w = k.w;
  // Schacht [(P1.x, w), Pi, Pis, P1]: Außenwand an der Innenfassade A, Trennwand zur Fugenwohnung A an der Senkrechten durch P1
  const x1 = k.P1.x;
  if (x1 < -0.05) out.push({ s: 'wallOuter', p: [{ x: x1, y: w - WALL }, { x: 0, y: w - WALL }, { x: 0, y: w }, { x: x1, y: w }] });
  if (w - k.P1.y > 0.05) out.push({ s: 'wallParty', p: [{ x: x1, y: k.P1.y }, { x: x1 + h, y: k.P1.y }, { x: x1 + h, y: w }, { x: x1, y: w }] });
  // Trennwand zwischen dem Fuß der Fugenwohnung A und der Eckwohnung: senkrecht bei footX, von der Fassade bis zur Podestecke
  const fx = k.E[0]!.x;
  out.push({ s: 'wallParty', p: [{ x: fx - FOOT_WALL[0], y: WALL }, { x: fx + FOOT_WALL[1], y: WALL }, { x: fx + FOOT_WALL[1], y: k.P2.y }, { x: fx - FOOT_WALL[0], y: k.P2.y }] });
  return out;
}

type Ring = { x: number; y: number }[];
function ringArea(p: Ring | undefined): number {
  if (!p || p.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i]!;
    const q = p[(i + 1) % p.length]!;
    a += u.x * q.y - q.x * u.y;
  }
  return Math.abs(a) / 2;
}

/** Raum- und Wohnungsflächen um den Zuwachs der abgebildeten Polygone erhöhen (Aufenthaltsräume ganz, Freisitze nicht); `net`: auch
 *  verkleinern (Linienabbildung, Dok. 97: Wände werden neu gezogen, Räume können kleiner werden) */
export function adjustAreas(before: Record<string, unknown>, after: Record<string, unknown>, net = false): void {
  type R = { areaM2: number; polygon: Ring; type?: string };
  type U = { rooms: R[]; woflvM2?: number; polygon?: Ring };
  const bu = (before.units as U[] | undefined) ?? [];
  const au = (after.units as U[] | undefined) ?? [];
  let total = 0;
  au.forEach((u, i) => {
    const b = bu[i];
    if (!b) return;
    let grow = 0;
    u.rooms.forEach((r, j) => {
      const g = ringArea(r.polygon) - ringArea(b.rooms[j]?.polygon);
      if (g > 0.005 || (net && g < -0.005)) {
        r.areaM2 = Math.round((r.areaM2 + g) * 100) / 100;
        grow += g;
      }
    });
    if (typeof u.woflvM2 === 'number') u.woflvM2 = Math.round((u.woflvM2 + grow) * 100) / 100;
    total += grow;
  });
  const m = after.metrics as { wohnflaecheM2?: number } | undefined;
  if (m && typeof m.wohnflaecheM2 === 'number') after.metrics = { ...m, wohnflaecheM2: Math.round((m.wohnflaecheM2 + total) * 100) / 100 };
}

/** Zeichnung, Umriss und Wände an Schnitt A' und Schnitt B abschneiden (wie clipAtParty, ohne das Bauteilmodell) */
function clipAtCuts(v: Record<string, unknown>, cuts: { p: P; n: P }[]): Record<string, unknown> {
  const side = (q: P, c: { p: P; n: P }) => (q.x - c.p.x) * c.n.x + (q.y - c.p.y) * c.n.y;
  const clipPoly = (pts: P[], c: { p: P; n: P }): P[] => {
    const out: P[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const fa = side(a, c);
      const fb = side(b, c);
      if (fa <= 1e-6) out.push(a);
      if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
        const t = fa / (fa - fb);
        out.push({ x: r3(a.x + (b.x - a.x) * t), y: r3(a.y + (b.y - a.y) * t) });
      }
    }
    return out;
  };
  const clipLine = (pts: P[], c: { p: P; n: P }): P[][] => {
    const runs: P[][] = [];
    let cur: P[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const fa = side(a, c);
      if (fa <= 1e-6) cur.push(a);
      const b = pts[i + 1];
      if (!b) break;
      const fb = side(b, c);
      if ((fa < -1e-6 && fb > 1e-6) || (fa > 1e-6 && fb < -1e-6)) {
        const t = fa / (fa - fb);
        cur.push({ x: r3(a.x + (b.x - a.x) * t), y: r3(a.y + (b.y - a.y) * t) });
        if (fa < -1e-6) {
          runs.push(cur);
          cur = [];
        }
      }
    }
    if (cur.length) runs.push(cur);
    return runs.filter((r) => r.length >= 2);
  };
  const drawing = (v.drawing as { s: string; k: string; p: P[] }[]).flatMap((it) => {
    if (it.k === 'poly') {
      let p = it.p;
      for (const c of cuts) p = p.length >= 3 ? clipPoly(p, c) : p;
      return p.length >= 3 ? [{ ...it, p }] : [];
    }
    let runs = [it.p];
    for (const c of cuts) runs = runs.flatMap((r) => clipLine(r, c));
    return runs.map((p) => ({ ...it, p }));
  });
  const walls = ((v.walls as { a: P; b: P; thicknessM: number }[] | undefined) ?? []).flatMap((w) => {
    let runs = [[w.a, w.b]];
    for (const c of cuts) runs = runs.flatMap((r) => clipLine(r, c));
    return runs.map((r) => ({ ...w, a: r[0]!, b: r[r.length - 1]! }));
  });
  return { ...v, drawing, walls };
}

/** Keil-Teilung erkennen */
export function keilOf(block: Pick<BlockGeometry, 'teilung'>): KeilSpec | null {
  const kn = (block.teilung as { knot?: KeilSpec } | undefined)?.knot;
  return kn?.kind === 'keil' ? kn : null;
}

/** Fugenabschnitt A mit Fuß erkennen */
export function fugeOf(block: Pick<BlockGeometry, 'teilung'>): FugeSpec | null {
  const kn = (block.teilung as { knot?: FugeSpec } | undefined)?.knot;
  return kn?.kind === 'fuge' ? kn : null;
}

/** Regeln aus dem Profil für die Prüfung nach dem Setzen (wie skew.ts) */
export function knotCheck(rules: SkewRules | undefined, checkSkew: (before: unknown, after: unknown, rules: SkewRules | undefined) => string[]): KnotCheck {
  return (before, after) => {
    // Fenster dürfen beim Stauchen kürzer werden, solange der Fensteranteil reicht (unten geprüft); Räume dürfen mehr als 15 % kleiner
    // werden, solange Mindestfläche und -breite halten (Platte größer als die Wohnung, Nutzer 21.11.2026)
    const vio = checkSkew(before, after, rules).filter((x) => !/^Fenster \d+: /.test(x) && !/mehr als 15 % kleiner/.test(x));
    if (!rules) return vio;
    // Fensteranteil der Aufenthaltsräume auch bei gewachsenen Räumen (die Fenster wachsen nicht immer mit)
    type R = { type?: string; label?: string; polygon: P[] };
    type U = { rooms: R[] };
    type W = { a: P; b: P; heightM: number };
    const a = after as { units: U[]; windows: W[] };
    const b = before as { units: U[]; windows: W[] };
    const ratio = (v: { units: U[]; windows: W[] }, ui: number, ri: number): number => {
      const room = v.units[ui]!.rooms[ri]!;
      const area = ringArea(room.polygon);
      if (area <= 0) return 0;
      let win = 0;
      for (const w of v.windows ?? []) {
        const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
        let best = { d: 0.5, u: -1, r: -1 };
        v.units.forEach((u, uu) => u.rooms.forEach((rr, rj) => { const dd = distToRing(mid, rr.polygon); if (dd < best.d) best = { d: dd, u: uu, r: rj }; }));
        if (best.u === ui && best.r === ri) win += Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) * w.heightM;
      }
      return win / area;
    };
    a.units.forEach((u, ui) => u.rooms.forEach((r, ri) => {
      if (!rules.habitable(r.type ?? '')) return;
      const rb = b.units[ui]?.rooms[ri] ? ratio(b, ui, ri) : 0;
      const ra = ratio(a, ui, ri);
      if (ra + 1e-9 < rules.windowRatio && rb + 1e-9 >= rules.windowRatio) vio.push(`Wohnung ${ui + 1}, ${r.label ?? r.type}: Fensteranteil ${ra.toFixed(3)} unter ${rules.windowRatio.toFixed(3)}`);
    }));
    return vio;
  };
}

function distToRing(p: P, ring: P[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t));
  }
  return best;
}
