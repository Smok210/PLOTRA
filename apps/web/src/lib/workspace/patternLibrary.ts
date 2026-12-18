// Grundrissbibliothek: Musterverzeichnis unseres Grundrissgenerators (GET /api/floor-plan-library, nur Lesen) –
// Suche, Filter nach Wohnungstyp und Feldart, Raumfarben und gemeinsamer Maßstab der Beispielgrundrisse.
import type { Bounds } from './planThumbs';
import { PAL } from '../palette.gen';
import { ROOM_FILL } from './roomColors';

export type CatalogRect = [number, number, number, number];
export interface PatternPreview {
  field: { w: number; d: number; variant: string; label_de: string };
  rooms: { type: string; rects: CatalogRect[] }[];
  voids: CatalogRect[];
  shafts: CatalogRect[];
}
export interface CatalogPattern {
  id: string;
  label_de: string;
  family: string;
  unitTypes: string[];
  slotKinds: string[];
  typologies: string[];
  modes: string[];
  requires: string;
  source_de: string | null;
  freisitz: 'loggia' | null;
  kitchenVariants: string[];
  preview: PatternPreview | null;
  /** Dok. 131 §18: Feldbreiten/-tiefen (m), in denen das Muster abgeleitet wurde (Prüfstand bzw. Feld des Plans), wo bekannt */
  widths?: [number, number] | null;
  depths?: [number, number] | null;
}
export interface PatternCatalog {
  schema: string;
  libraryVersion: string;
  handLibraryVersion: string;
  previewsVersion: string | null;
  patterns: CatalogPattern[];
}

/** Eigenes Wohnungsmuster des Büros (API /unit-patterns, Assistent design_unit_pattern) */
/** Nutzung eines Musters (Dok. 121 §18): Wohnen = Wohnungsmuster; Hotel, Wohnheim, Büro = Zimmer- bzw. Büromodule */
export type PatternUse = 'apartments' | 'hotel' | 'student' | 'office';
export const PATTERN_USE_LABEL: Record<PatternUse, string> = { apartments: 'Housing', hotel: 'Hotel', student: 'Student housing', office: 'Office' };
export const useOf = (p: { use?: string }): PatternUse => (p.use as PatternUse | undefined) ?? 'apartments';
/** Nutzungen, für die es neben Wohnen Muster gibt (leer = keine Nutzungswahl zeigen) */
export function otherUses(ps: readonly { use?: string }[]): PatternUse[] {
  const order: PatternUse[] = ['hotel', 'student', 'office'];
  const have = new Set(ps.map(useOf));
  return order.filter((u) => have.has(u));
}

export interface OfficePattern {
  id: string;
  label: string;
  unitType: string;
  /** Dok. 121 §18: fehlt bei älteren Antworten = Wohnen, Wohnung */
  use?: PatternUse;
  kind?: 'unit' | 'module';
  status: 'draft' | 'active' | 'off';
  slotKinds: string[];
  typologies: string[];
  family: string | null;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
  bench: {
    passes: boolean;
    derived: number;
    applicable: number;
    widths: [number, number] | null;
    depths: [number, number] | null;
    byVariant: { variant: string; label_de: string; applicable: number; derived: number }[];
    reasons: string[];
    rooms: { type: string; tag: string; areaM2: number }[];
    diagnosis?: unknown;
  };
  preview: PatternPreview | null;
}

/* ---------------- Muster aus Plänen (Dok. 131): Büro, Prüfung durch den Admin, allgemeine Muster ---------------- */

export type ChangeStrength = 'kern' | 'ziel' | 'ausweg' | null;
export interface PlanChange {
  no: number;
  kind: 'raumNeu' | 'raumWeg' | 'lage' | 'zuschnitt' | 'groesse' | 'tuer';
  tag: string;
  text_de: string;
  strength: ChangeStrength;
  gegenprobe?: 'passt' | 'passtNicht';
}
export interface PlanProbe {
  dW: number;
  dD: number;
  label_de: string;
  derived: boolean;
  reason_de: string | null;
}
/** Skizze im Musterrahmen (mm), wie die Engine sie aus der Wohnung des Plans liest */
export interface PlanSketchView {
  unitType: string;
  W: number;
  D: number;
  rooms: { tag: string; type: string; rects: { x0: number; y0: number; x1: number; y1: number }[] }[];
  voids: { x0: number; y0: number; x1: number; y1: number }[];
}
/** Prüfansicht: Rücktest im eigenen Feld, Probefelder, Änderungen gegenüber der Ausgangsfassung */
export interface PlanPatternCheck {
  reproduced: boolean;
  /** Räume des Plans unter einem Maß des Regelwerks, die das Muster einhält (deutsch, Dok. 131 §9) */
  notes_de?: string[];
  maxDevMm: number | null;
  devByTag: { tag: string; devMm: number }[];
  probes: PlanProbe[];
  changes: PlanChange[];
  sketchAfter?: PlanSketchView | null;
  sketchBefore?: PlanSketchView | null;
  field?: { variant: string; spec: { shafts: { x0: number; y0: number; x1: number; y1: number }[] }; targetM2: number } | null;
}
/** Nutzung eines Musters: Abschnitte mit dem Muster im besten Grundriss, Urteile der Bearbeitungen (letztes je Wohnung) */
export interface PatternUsage { sections: number; projects: number; units: number; kept: number; minor: number; edited: number }
/** „In 4 Abschnitten gewählt · 3 behalten · 1 stark bearbeitet“ (leer ohne Nutzung) */
export function usageText(u: PatternUsage | undefined, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (!u || (!u.sections && !u.kept && !u.minor && !u.edited)) return '';
  const parts = [t('Chosen in {n} sections', { n: u.sections })];
  if (u.kept) parts.push(t('{n} kept unchanged', { n: u.kept }));
  if (u.minor) parts.push(t('{n} lightly edited', { n: u.minor }));
  if (u.edited) parts.push(t('{n} heavily edited', { n: u.edited }));
  return parts.join(' · ');
}
/** Wirkung eines Musters an den Prüfgebäuden (Dok. 131 §18), berechnet im Hintergrund */
export interface PatternImpactState {
  status: 'running' | 'done' | 'failed';
  at: string;
  result?: {
    summary_de?: string;
    buildingsUsed?: number;
    buildingsWorse?: number;
    buildings?: { label_de: string; units: number; sBefore: number | null; sAfter: number | null; worse: boolean }[];
  };
  error?: string;
}
/** Muster aus einem Plan (Büro MU-…, allgemein PLOTRA-…) */
export interface PlanPattern extends OfficePattern {
  scope: 'office' | 'general';
  review: 'pending' | 'released' | 'rejected' | 'returned' | null;
  reviewNote: string | null;
  /** Nachprüfung nach einem Generator-Update fehlgeschlagen (Dok. 131 §9); `note_de` mit dem Grund */
  recheck?: { ok: false; at: string; note_de?: string; switchedOff?: boolean };
  /** Muster aus einem Plan: Feldtoleranz, mit der es gelesen wurde (Dok. 131 §7) */
  tolerance?: 'eng' | 'normal' | 'weit';
  /** Dok. 131 Stufe 5: Nutzung (Büro: eigene Zahlen; Verwaltung: alle Büros) */
  usage?: PatternUsage;
  /** Verwaltung: ähnliche Vorschläge in der Prüfliste (Anzahl weiterer, Büros insgesamt) */
  similar?: { count: number; offices: number; ids?: string[]; items?: { office: string; id: string }[] };
  releasedId: string | null;
  check: PlanPatternCheck | null;
  /** Dok. 131 §18: wiederkehrende Nacharbeit (Text deutsch vom Server; im Büro mit zuletzt bearbeitetem Projekt) */
  rework?: { kind: string; projects: number; of: number; meanDA: number | null; text_de: string; last?: { projectId: string; unitIndex: number } }[];
  /** Dok. 131 §18: Wirkung an den Prüfgebäuden (Verwaltung) */
  impact?: PatternImpactState;
  optedOut?: boolean;
  /** nur in der Verwaltung */
  officeKey?: string | null;
  originOffice?: string | null;
}
export const isPlanPatternId = (id: string) => id.startsWith('MU-') || id.startsWith('PLOTRA-');

/** Skizze (mm) → Vorschau (m) für PatternPlan */
export function sketchAsPreview(s: PlanSketchView, field?: PlanPatternCheck['field']): PatternPreview {
  const m = (r: { x0: number; y0: number; x1: number; y1: number }): CatalogRect => [r.x0 / 1000, r.y0 / 1000, r.x1 / 1000, r.y1 / 1000];
  return {
    field: { w: s.W / 1000, d: s.D / 1000, variant: field?.variant ?? '', label_de: '' },
    rooms: s.rooms.map((r) => ({ type: r.type, rects: r.rects.map(m) })),
    voids: s.voids.map(m),
    shafts: (field?.spec.shafts ?? []).map(m)
  };
}

/** Grundriss-Fassung auf die Felder gekürzt, die die Umwandlung liest (kleine Anfrage, keine Zeichnung, kein Bauteilmodell) */
export function trimVariantForPattern(v: {
  units: { index: number; unitType: string; polygon: { x: number; y: number }[]; rooms: { type: string; label: string; polygon: { x: number; y: number }[] }[]; freisitze: unknown[] }[];
  walls: { a: { x: number; y: number }; b: { x: number; y: number }; thicknessM: number; kind: string }[];
  doors: { a: { x: number; y: number }; b: { x: number; y: number }; kind: string }[];
  shafts: { x: number; y: number }[][];
}) {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const p = (q: { x: number; y: number }) => ({ x: r3(q.x), y: r3(q.y) });
  return {
    units: v.units.map((u) => ({ index: u.index, unitType: u.unitType, polygon: u.polygon.map(p), rooms: u.rooms.map((r) => ({ type: r.type, label: r.label, polygon: r.polygon.map(p) })), freisitze: u.freisitze.map(() => ({})) })),
    walls: v.walls.map((w) => ({ a: p(w.a), b: p(w.b), thicknessM: w.thicknessM, kind: w.kind })),
    doors: v.doors.map((d) => ({ a: p(d.a), b: p(d.b), kind: d.kind })),
    shafts: v.shafts.map((s) => s.map(p))
  };
}

/** Eigenes Muster als Eintrag des Verzeichnisses (gleiche Darstellung wie die Muster des Generators) */
export function officeAsCatalog(p: OfficePattern): CatalogPattern {
  return { id: p.id, label_de: p.label, family: p.family ?? 'GENERIC', unitTypes: [p.unitType], slotKinds: p.slotKinds, typologies: p.typologies, modes: [], requires: '', source_de: null, freisitz: null, kitchenVariants: [], preview: p.preview, widths: p.bench.widths, depths: p.bench.depths };
}

export interface PatternFilter {
  query: string;
  /** '1Zi' … '5Zi' oder null = alle */
  unitType: string | null;
  /** Feldart ('dual', 'single', 'L', …) oder null = alle */
  slotKind: string | null;
  /** Dok. 131 §18: Feldbreite bzw. -tiefe (m) des eigenen Felds; null/undefined = egal */
  width?: number | null;
  depth?: number | null;
}

/** Spielraum des Größenfilters: um eine bekannte Spanne (Prüfstand) bzw. um das Feld des Beispielgrundrisses (m) */
export const SIZE_SLACK_RANGE = 0.25;
export const SIZE_SLACK_EXAMPLE = 1.0;

/**
 * Passt das Muster zu einem Feld dieser Breite/Tiefe? Mit Spanne aus dem Prüfstand: innerhalb ± SIZE_SLACK_RANGE; sonst nach dem
 * Feld des Beispielgrundrisses ± SIZE_SLACK_EXAMPLE; ohne beides unbekannt (fällt beim Größenfilter heraus).
 */
export function sizeFits(p: Pick<CatalogPattern, 'widths' | 'depths' | 'preview'>, w: number | null | undefined, d: number | null | undefined): boolean {
  const one = (v: number | null | undefined, range: [number, number] | null | undefined, ex: number | undefined) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return true;
    if (range) return v >= range[0] - SIZE_SLACK_RANGE && v <= range[1] + SIZE_SLACK_RANGE;
    if (ex !== undefined) return Math.abs(v - ex) <= SIZE_SLACK_EXAMPLE;
    return false;
  };
  return one(w, p.widths, p.preview?.field.w) && one(d, p.depths, p.preview?.field.d);
}

/** Herkunft eines Musters in der Bibliothek */
export type PatternOrigin = 'office' | 'plotra' | 'builtin';

/** Sortierung nach Nutzung: mehr Wohnungen im besten Grundriss zuerst, dann mehr behalten als bearbeitet; sonst stabile Reihenfolge */
export function byUsage<T extends { usage?: PatternUsage }>(list: readonly T[]): T[] {
  const score = (u: PatternUsage | undefined) => (u ? u.units * 10 + u.kept - u.edited : 0);
  return list.map((x, i) => [x, i] as const).sort((a, b) => score(b[0].usage) - score(a[0].usage) || a[1] - b[1]).map(([x]) => x);
}

/** Normalisierung für die Suche: klein, ohne Akzente, ß → ss */
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss');

/** Muster nach Wohnungstyp, Feldart und Suchtext (alle Wörter müssen in Kennung, Beschreibung oder Herkunft vorkommen) */
export function filterPatterns(list: CatalogPattern[], f: PatternFilter): CatalogPattern[] {
  const words = norm(f.query).split(/\s+/).filter(Boolean);
  return list.filter((p) => {
    if (f.unitType && !p.unitTypes.includes(f.unitType)) return false;
    // Muster ohne Feldart gelten für alle Feldarten
    if (f.slotKind && p.slotKinds.length && !p.slotKinds.includes(f.slotKind)) return false;
    if (!sizeFits(p, f.width, f.depth)) return false;
    if (!words.length) return true;
    const hay = norm(`${p.id} ${p.label_de} ${p.source_de ?? ''} ${p.family} ${p.typologies.join(' ')}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Anzahl Muster je Wohnungstyp (Filter-Chips) */
export function countByUnitType(list: CatalogPattern[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of list) for (const u of p.unitTypes) out[u] = (out[u] ?? 0) + 1;
  return out;
}

/** Raumgruppe für die Farbe der Vorschau */
/**
 * Umriss eines Raums aus mehreren Rechtecken (L-Raum, Wohnküche mit Nische): nur die Außenkanten der Vereinigung, keine Linie
 * zwischen zwei Rechtecken desselben Raums (sonst sieht ein L-Raum aus wie zwei Räume). SVG-Pfad mit y nach oben (wie rectPath).
 */
export function roomOutlinePath(rects: CatalogRect[]): string {
  const q = (n: number) => Math.round(n * 1000) / 1000;
  const rs = rects.map(([a, b, c, d]) => [q(Math.min(a, c)), q(Math.min(b, d)), q(Math.max(a, c)), q(Math.max(b, d))] as const);
  const xs = [...new Set(rs.flatMap(([a, , c]) => [a, c]))].sort((m, n) => m - n);
  const ys = [...new Set(rs.flatMap(([, b, , d]) => [b, d]))].sort((m, n) => m - n);
  const inside = (x: number, y: number) => rs.some(([a, b, c, d]) => x > a && x < c && y > b && y < d);
  const segs: string[] = [];
  // senkrechte Kanten: je Gitterlinie x die Abschnitte, an denen innen/außen wechselt, zusammengefasst
  for (let i = 0; i < xs.length; i++) {
    let start: number | null = null;
    for (let j = 0; j < ys.length - 1; j++) {
      const cy = (ys[j]! + ys[j + 1]!) / 2;
      const l = i > 0 && inside((xs[i - 1]! + xs[i]!) / 2, cy);
      const r = i < xs.length - 1 && inside((xs[i]! + xs[i + 1]!) / 2, cy);
      if (l !== r) start ??= ys[j]!;
      else if (start !== null) (segs.push(`M${xs[i]} ${-start}V${-ys[j]!}`), (start = null));
    }
    if (start !== null) segs.push(`M${xs[i]} ${-start}V${-ys[ys.length - 1]!}`);
  }
  for (let j = 0; j < ys.length; j++) {
    let start: number | null = null;
    for (let i = 0; i < xs.length - 1; i++) {
      const cx = (xs[i]! + xs[i + 1]!) / 2;
      const b = j > 0 && inside(cx, (ys[j - 1]! + ys[j]!) / 2);
      const t = j < ys.length - 1 && inside(cx, (ys[j]! + ys[j + 1]!) / 2);
      if (b !== t) start ??= xs[i]!;
      else if (start !== null) (segs.push(`M${start} ${-ys[j]!}H${xs[i]!}`), (start = null));
    }
    if (start !== null) segs.push(`M${start} ${-ys[j]!}H${xs[xs.length - 1]!}`);
  }
  return segs.join('');
}

/** Raumfarben der Beispielgrundrisse = Raumfarben im Grundriss (`roomColors.ts`), je Gruppe für Legende und unbekannte Raumarten. */
export const ROOM_GROUP_FILL: Record<ReturnType<typeof roomGroup>, string> = {
  live: PAL.roomLiving,
  kitchen: PAL.roomKitchen,
  sleep: PAL.roomSleeping,
  wet: PAL.roomBath,
  circ: PAL.roomHall,
  store: PAL.roomStorage
};
export function previewRoomFill(type: string): string {
  return ROOM_FILL[type] ?? ROOM_GROUP_FILL[roomGroup(type)];
}

export function roomGroup(type: string): 'live' | 'sleep' | 'wet' | 'circ' | 'store' | 'kitchen' {
  switch (type) {
    case 'WOHNEN':
    case 'WOHNKUECHE':
    case 'ESSEN':
    // Büro (Dok. 121 §18, wie roomColors.ts auf wt/nutzungen)
    case 'BUERO':
    case 'KOMBIZONE':
      return 'live';
    case 'BESPRECHUNG':
    case 'TEEKUECHE':
    case 'FOYER':
      return 'kitchen';
    case 'GASTZIMMER':
      return 'sleep';
    case 'VORRAUM':
      return 'circ';
    case 'KUECHE':
    case 'KOCHNISCHE':
      return 'kitchen';
    case 'SCHLAFEN':
    case 'ZIMMER':
    case 'SCHALTZIMMER':
      return 'sleep';
    case 'BAD':
    case 'WC':
      return 'wet';
    case 'DIELE':
    case 'FLUR':
      return 'circ';
    default:
      return 'store';
  }
}

/** Ausdehnung eines Beispielgrundrisses (Feld) in Metern */
export const previewBounds = (p: PatternPreview): Bounds => ({ minX: 0, minY: 0, maxX: p.field.w, maxY: p.field.d });

/** Fläche (m², auf Wandachsen) eines Raums aus Rechtecken */
export const roomArea = (rects: CatalogRect[]) => rects.reduce((s, [x0, y0, x1, y1]) => s + (x1 - x0) * (y1 - y0), 0);
