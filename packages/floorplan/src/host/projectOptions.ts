// Nutzeroptionen des Büros (RFC 011, D1–D4) in der Oberfläche: kompakt speichern (nur Abweichungen vom Standard,
// damit die Standardeingabe G1 entspricht) und Kennzahlen je Wohnung ableiten (Küchenart, Abstellbilanz).
import {
  DEFAULT_PROJECT_OPTIONS,
  type FreisitzMode,
  type GalleryAttitude,
  type FireRoute,
  type SecondEscapeMode,
  type KitchenMode,
  type ProjectOptions,
  type ProjectOptionsInput,
  type Room,
  type StorageOptions,
  type TemplateVariantMode,
  type TraceSource,
  type TraceStep,
  type Unit,
  type Variant,
} from '@/model';
import { resolveProjectOptions } from '@/core';

export interface OptionsPatch {
  storage?: Partial<StorageOptions>;
  avoidPassThrough?: boolean;
  kitchenMode?: KitchenMode;
  dataPatternsPreview?: boolean;
  templateVariants?: TemplateVariantMode;
  /** RFC 014 (U2) „Mix strikt einhalten“ */
  mixStrict?: boolean;
  /** RFC 014 (U4) „Referenzmodus (Schweizer Vorbilder)“ */
  referenceMode?: boolean;
  /** RFC 017 (E3) „Aufzug ab n Geschossen“, null = nur nach Gesetz */
  liftFromStoreys?: number | null;
  /** „Alle Wohnungen durchgesteckt“ (Nutzer 03.11.2026) */
  allThrough?: boolean;
  /** RFC 017 „Freisitz“ */
  freisitz?: FreisitzMode;
  /** RFC 024 „2. Rettungsweg“ */
  secondEscape?: SecondEscapeMode;
  /** RFC 024 „Laubengang“ (Haltung) */
  galleryAttitude?: GalleryAttitude;
  /** Dok. 78 G1 „Brandschutz“ im Hochhaus */
  fireRoute?: FireRoute;
  /** Dok. 78 G1 Hochhaus-Vorschau */
  highRisePreview?: boolean;
}

/** Flächen in der Oberfläche auf 0,1 m² runden (Eingabefelder). */
export function roundArea(x: number): number {
  return Number.isFinite(x) ? Math.max(0, Math.round(x * 10) / 10) : 0;
}

/** Vollständige Optionen → nur die vom Standard abweichenden Felder; `undefined`, wenn alles Standard ist. */
export function compactOptions(o: ProjectOptions): ProjectOptionsInput | undefined {
  const d = DEFAULT_PROJECT_OPTIONS;
  const out: ProjectOptionsInput = {};
  const storage: Partial<StorageOptions> = {};
  for (const k of ['enabled', 'targetM2', 'cellarM2', 'countNiches', 'hwr'] as const) {
    if (o.storage[k] !== d.storage[k]) (storage as Record<string, unknown>)[k] = o.storage[k];
  }
  if (Object.keys(storage).length) out.storage = storage;
  if (o.avoidPassThrough !== d.avoidPassThrough) out.avoidPassThrough = o.avoidPassThrough;
  if (o.kitchenMode !== d.kitchenMode) out.kitchenMode = o.kitchenMode;
  if (o.dataPatternsPreview !== d.dataPatternsPreview) out.dataPatternsPreview = o.dataPatternsPreview;
  if (o.templateVariants !== d.templateVariants) out.templateVariants = o.templateVariants;
  if (o.mixStrict !== d.mixStrict) out.mixStrict = o.mixStrict;
  if (o.referenceMode !== d.referenceMode) out.referenceMode = o.referenceMode;
  if (o.liftFromStoreys !== d.liftFromStoreys) out.liftFromStoreys = o.liftFromStoreys;
  if (o.allThrough !== d.allThrough) out.allThrough = o.allThrough;
  if (o.freisitz !== d.freisitz) out.freisitz = o.freisitz;
  if (o.secondEscape !== d.secondEscape) out.secondEscape = o.secondEscape;
  if (o.galleryAttitude !== d.galleryAttitude) out.galleryAttitude = o.galleryAttitude;
  if (o.fireRoute !== undefined && o.fireRoute !== 'auto') out.fireRoute = o.fireRoute;
  if (o.highRisePreview === true) out.highRisePreview = true;
  return Object.keys(out).length ? out : undefined;
}

/** Bereinigt (z. B. alten gespeicherten Zustand): ungültige Werte → Standard, Standardwerte weglassen. */
export function normalizeOptions(input: ProjectOptionsInput | null | undefined): ProjectOptionsInput | undefined {
  return compactOptions(resolveProjectOptions(input ?? undefined));
}

/** Änderung eines oder mehrerer Felder auf die (kompakt gespeicherten) Optionen anwenden. */
export function patchOptions(cur: ProjectOptionsInput | undefined, p: OptionsPatch): ProjectOptionsInput | undefined {
  const r = resolveProjectOptions(cur);
  return compactOptions(
    resolveProjectOptions({
      storage: { ...r.storage, ...p.storage },
      avoidPassThrough: p.avoidPassThrough ?? r.avoidPassThrough,
      kitchenMode: p.kitchenMode ?? r.kitchenMode,
      dataPatternsPreview: p.dataPatternsPreview ?? r.dataPatternsPreview,
      templateVariants: p.templateVariants ?? r.templateVariants,
      mixStrict: p.mixStrict ?? r.mixStrict,
      referenceMode: p.referenceMode ?? r.referenceMode,
      // null is a value here („nur nach Gesetz“), so no `??`
      liftFromStoreys: p.liftFromStoreys !== undefined ? p.liftFromStoreys : r.liftFromStoreys,
      allThrough: p.allThrough ?? r.allThrough,
      freisitz: p.freisitz ?? r.freisitz,
      secondEscape: p.secondEscape ?? r.secondEscape,
      galleryAttitude: p.galleryAttitude ?? r.galleryAttitude,
      fireRoute: p.fireRoute ?? r.fireRoute,
      highRisePreview: p.highRisePreview ?? r.highRisePreview,
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// RFC 014: Sonderlösungen, Quellen (Strategie / Schweizer Vorbild / Baustein)
// ---------------------------------------------------------------------------------------------------------------------

/** „Sonderlösungen zulassen“ ⇔ Vorlagenvarianten mit Sonderlösungen (RFC 013/014). */
export function sonderloesungenAllowed(o: Pick<ProjectOptions, 'templateVariants'>): boolean {
  return o.templateVariants === 'sonderloesungen';
}

/**
 * Schalter „Sonderlösungen zulassen“ auf die Vorlagenvarianten abbilden: an ⇒ 'sonderloesungen' (schließt die
 * Varianten im Regelwerk ein), aus ⇒ 'vorlagen' (die Varianten im Regelwerk bleiben).
 */
export function templateModeFor(base: TemplateVariantMode, sonder: boolean): TemplateVariantMode {
  if (sonder) return 'sonderloesungen';
  return base === 'sonderloesungen' ? 'vorlagen' : base;
}

/** Quelle mit dem Ort ihres Trace-Schritts (Wohnung oder Geschoss). */
export interface SourceEntry {
  source: TraceSource;
  step: TraceStep;
  unitId: string | null;
}

/** Benannte Quellen einer Variante (Geschoss-Trace und Wohnungs-Traces), je (Wohnung, Art, Id) nur einmal. */
export function sourcesOf(v: Pick<Variant, 'trace' | 'floor'>): SourceEntry[] {
  const out: SourceEntry[] = [];
  const seen = new Set<string>();
  const add = (step: TraceStep, unitId: string | null) => {
    if (!step.source) return;
    const k = `${unitId ?? ''}|${step.source.kind}|${step.source.id}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ source: step.source, step, unitId });
  };
  for (const t of v.trace) add(t, null);
  for (const u of v.floor.units) for (const t of u.trace) add(t, u.id);
  return out;
}

/** Bildunterschrift eines Schweizer Vorbilds: „Vorbild: Swiss Dwellings v3 / 3C-SD, Site <id>“. */
export function referenceCaption(s: Pick<TraceSource, 'dataset' | 'siteId' | 'id'>): string {
  const ds = s.dataset === '3CSD' ? '3C-SD' : s.dataset === 'SDv3' ? 'Swiss Dwellings v3' : 'Swiss Dwellings v3 / 3C-SD';
  return `Vorbild: ${ds}${s.siteId !== undefined ? `, Site ${s.siteId}` : ''}`;
}

/** Anzahl Wohnungen einer Variante, die einem Schweizer Vorbild folgen (Abzeichen in der Liste). */
export function referenceUnitCount(v: Pick<Variant, 'trace' | 'floor'>): number {
  return new Set(sourcesOf(v).filter((e) => e.source.kind === 'reference').map((e) => e.unitId ?? '')).size;
}

// ---------------------------------------------------------------------------------------------------------------------
// Kennzahlen je Wohnung
// ---------------------------------------------------------------------------------------------------------------------

/** Küchenart einer erzeugten Wohnung (Anzeige, D4). */
export type KitchenKind = 'geschlossen' | 'offen' | 'wohnkuecheAbtrennbar' | 'wohnkueche' | 'kochnische' | 'keine';

const isKitchenType = (t: Room['type']) => t === 'KUECHE' || t === 'KOCHNISCHE';

/** Küchennische eines zusammengelegten Raums (Room.bays, RFC 011, z. B. 'k' in 'k+e+w') oder null. */
export function kitchenBayOf(r: Pick<Room, 'bays' | 'mergedTags'>): NonNullable<Room['bays']>[number] | null {
  if (r.mergedTags.length < 2) return null;
  return r.bays?.find((b) => isKitchenType(b.type) || b.tag === 'k') ?? null;
}

/**
 * Wohnküche = Küche in einem zusammengelegten Raum (Typ WOHNKUECHE oder Küchennische in `bays`), „abtrennbar“ nur mit
 * Nische. Eigener Küchenraum: offen, wenn eine Öffnung ohne Tür zu einem anderen Raum führt, sonst geschlossen.
 */
export function kitchenKindOf(u: Pick<Unit, 'rooms' | 'openings'>): KitchenKind {
  const bayRoom = u.rooms.find((r) => kitchenBayOf(r));
  if (bayRoom) return kitchenBayOf(bayRoom)!.type === 'KOCHNISCHE' ? 'kochnische' : 'wohnkuecheAbtrennbar';
  if (u.rooms.some((r) => r.type === 'WOHNKUECHE')) return 'wohnkueche';
  const k = u.rooms.find((r) => r.type === 'KUECHE');
  if (k) return u.openings.some((o) => o.between.includes(k.id)) ? 'offen' : 'geschlossen';
  if (u.rooms.some((r) => r.type === 'KOCHNISCHE')) return 'kochnische';
  return 'keine';
}

export type StorageBalance = NonNullable<Unit['metrics']['storage']>;

/** Abstellbilanz einer Wohnung oder null (Option aus bzw. ältere Ergebnisse ohne Kennzahl). */
export function storageOf(u: Pick<Unit, 'metrics'>): StorageBalance | null {
  return u.metrics.storage ?? null;
}

/** Wohnungen mit gescheiterter Abstellprüfung (EV-STORAGE) laut Prüfbericht der Variante. */
export function storageShortUnitIds(v: Pick<Variant, 'report'>): Set<string> {
  const ids = new Set<string>();
  for (const f of [...v.report.hard, ...v.report.warnings, ...v.report.info]) {
    if (f.ruleId === 'EV-STORAGE' && f.status === 'fail') for (const id of f.elementIds) ids.add(id);
  }
  return ids;
}

/** HWR-Räume einer Wohnung (Label-Variante von ABSTELL, RFC 011). */
export function isHwr(r: Pick<Room, 'variant' | 'type'>): boolean {
  return r.variant === 'HWR';
}

// ---------------------------------------------------------------------------------------------------------------------
// Datenmuster (RFC 012)
// ---------------------------------------------------------------------------------------------------------------------

/** Prüfstatus eines Datenmusters in einer Wohnung (aus dem Trace-Schritt PATTERN_APPLIED), sonst null (Handmuster). */
export function dataPatternOf(u: Pick<Unit, 'trace'>): { status: 'kandidat' | 'freigegeben'; source_de: string } | null {
  for (const t of u.trace) {
    if (t.code !== 'PATTERN_APPLIED') continue;
    const s = t.params?.['dataPattern'];
    if (s === 'kandidat' || s === 'freigegeben') return { status: s, source_de: t.source_de ?? '' };
  }
  return null;
}

/** Anzahl Wohnungen einer Variante je Prüfstatus der Datenmuster. */
export function dataPatternCounts(v: Pick<Variant, 'floor'>): { kandidat: number; freigegeben: number } {
  const n = { kandidat: 0, freigegeben: 0 };
  for (const u of v.floor.units) {
    const d = dataPatternOf(u);
    if (d) n[d.status]++;
  }
  return n;
}

export const DATA_PATTERN_BADGE_DE: Readonly<Record<'kandidat' | 'freigegeben', string>> = {
  kandidat: 'Muster aus Daten (Kandidat)',
  freigegeben: 'Muster aus Daten (freigegeben)',
};
