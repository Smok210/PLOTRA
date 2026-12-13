/**
 * Project options of the office (RFC 011 D1–D4, RFC 012, RFC 013, RFC 014, RFC 017 E3): resolves the partial user input `GenInput.options`
 * against DEFAULT_PROJECT_OPTIONS field by field. Pure, deterministic; stage cache keys must use the RESOLVED value
 * (absent options ≡ explicit defaults).
 */
import { DEFAULT_PROJECT_OPTIONS, FIRE_ROUTES, FREISITZ_MODES, SECOND_ESCAPE_MODES, GALLERY_ATTITUDES, STRATEGY_MODES, TEMPLATE_VARIANT_MODES, type KitchenMode, type FacadeGridOption, type ProjectOptions, type ProjectOptionsInput, type StorageOptions } from '@/model';

const KITCHEN_MODES: readonly KitchenMode[] = ['auto', 'wohnkueche', 'geschlossen'];
const HWR_MODES: readonly StorageOptions['hwr'][] = ['auto', 'prefer', 'never'];

/** Non-negative finite area (m²) or the fallback. */
function area(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

/** Storey count n ≥ 1 (integer) or the fallback. */
function liftStoreys(v: unknown, fallback: number | null): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : fallback;
}

/** ein Feldraster prüfen: Feldmaß 1875–6000 mm, 1–3 Breiten 760–3010 mm (aufsteigend, ohne Doppel); sonst keins */
function gridSpec(v: unknown): { fieldMm: number; widthsMm: number[] } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { fieldMm?: unknown; widthsMm?: unknown };
  if (typeof o.fieldMm !== 'number' || !Number.isFinite(o.fieldMm) || o.fieldMm < 1875 || o.fieldMm > 6000) return null;
  const ws = Array.isArray(o.widthsMm) ? [...new Set(o.widthsMm.filter((w): w is number => typeof w === 'number' && Number.isFinite(w) && w >= 760 && w <= 3010 && w < (o.fieldMm as number)).map(Math.round))].sort((a, b) => a - b).slice(0, 3) : [];
  return ws.length ? { fieldMm: Math.round(o.fieldMm), widthsMm: ws } : null;
}
/** Fassadenraster prüfen: allgemeines Raster (gridSpec) und je Seite eins oder null (kein Raster); ohne beides keins */
function facadeGrid(v: unknown): FacadeGridOption | null {
  if (!v || typeof v !== 'object') return null;
  const base = gridSpec(v);
  const raw = (v as { sides?: unknown }).sides;
  const sides: NonNullable<FacadeGridOption['sides']> = {};
  if (raw && typeof raw === 'object') {
    for (const k of ['N', 'E', 'S', 'W'] as const) {
      const x = (raw as Record<string, unknown>)[k];
      if (x === null) sides[k] = null;
      else if (x !== undefined) { const g = gridSpec(x); if (g) sides[k] = g; }
    }
  }
  const hasSides = Object.keys(sides).length > 0;
  if (!base && !hasSides) return null;
  return { ...(base ?? { fieldMm: 0, widthsMm: [] }), ...(hasSides ? { sides } : {}) };
}

/** GenInput.options (partial, possibly from old UI state) → complete ProjectOptions. Invalid values fall back to defaults. */
export function resolveProjectOptions(input?: ProjectOptionsInput | null): ProjectOptions {
  const d = DEFAULT_PROJECT_OPTIONS;
  const s = input?.storage ?? {};
  const storage: StorageOptions = {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.storage.enabled,
    targetM2: area(s.targetM2, d.storage.targetM2),
    cellarM2: area(s.cellarM2, d.storage.cellarM2),
    countNiches: typeof s.countNiches === 'boolean' ? s.countNiches : d.storage.countNiches,
    hwr: s.hwr !== undefined && HWR_MODES.includes(s.hwr) ? s.hwr : d.storage.hwr,
  };
  return {
    storage,
    avoidPassThrough: typeof input?.avoidPassThrough === 'boolean' ? input.avoidPassThrough : d.avoidPassThrough,
    kitchenMode: input?.kitchenMode !== undefined && KITCHEN_MODES.includes(input.kitchenMode) ? input.kitchenMode : d.kitchenMode,
    // RFC 012: „Datenmuster (ungeprüft, Vorschau)“, default off
    dataPatternsPreview: typeof input?.dataPatternsPreview === 'boolean' ? input.dataPatternsPreview : d.dataPatternsPreview,
    // RFC 013: „Vorlagenvarianten“ ('aus' | 'vorlagen' | 'sonderloesungen'), default 'aus'
    templateVariants: input?.templateVariants !== undefined && TEMPLATE_VARIANT_MODES.includes(input.templateVariants) ? input.templateVariants : d.templateVariants,
    // RFC 014 (U2): „Mix strikt einhalten“, default off (Grundrissqualität vor Mix)
    mixStrict: typeof input?.mixStrict === 'boolean' ? input.mixStrict : d.mixStrict,
    // RFC 014 (U4): „Referenzmodus (Schweizer Vorbilder)“, default on in the internal test build
    referenceMode: typeof input?.referenceMode === 'boolean' ? input.referenceMode : d.referenceMode,
    // RFC 015: „Entwurfsstrategien“ ('aus' | 'standard' | 'sonderloesungen'), default 'aus'
    strategies: input?.strategies !== undefined && STRATEGY_MODES.includes(input.strategies) ? input.strategies : d.strategies,
    // RFC 017 (E3): „Aufzug ab n Geschossen“ (integer ≥ 1, null = nur Gesetz), default 4
    liftFromStoreys: input?.liftFromStoreys === null ? null : liftStoreys(input?.liftFromStoreys, d.liftFromStoreys),
    // Nutzer 03.11.2026: „Alle Wohnungen durchgesteckt“, default off
    allThrough: typeof input?.allThrough === 'boolean' ? input.allThrough : d.allThrough,
    // RFC 017: „Freisitz“ ('auto' | 'balkon' | 'loggia'), default 'auto'
    freisitz: input?.freisitz !== undefined && FREISITZ_MODES.includes(input.freisitz) ? input.freisitz : d.freisitz,
    // RFC 024 L3: „2. Rettungsweg“ ('leiter' | 'baulich'), default 'leiter'
    secondEscape: input?.secondEscape !== undefined && SECOND_ESCAPE_MODES.includes(input.secondEscape) ? input.secondEscape : d.secondEscape,
    // RFC 024 L6: „Laubengang“ ('gewinn' | 'neutral' | 'nachteil'), default 'neutral'
    galleryAttitude: input?.galleryAttitude !== undefined && GALLERY_ATTITUDES.includes(input.galleryAttitude) ? input.galleryAttitude : d.galleryAttitude,
    // spitzes schiefes Eckgelenk (host/skew): Reserve auf die Mindestmaße der Räume, nur wenn gesetzt
    // Dok. 78 G1: Brandschutzweg und Hochhaus-Vorschau, nur gesetzt, wenn vom Standard abweichend (Hashes stabil)
    ...(input?.fireRoute !== undefined && input.fireRoute !== 'auto' && FIRE_ROUTES.includes(input.fireRoute) ? { fireRoute: input.fireRoute } : {}),
    ...(input?.highRisePreview === true ? { highRisePreview: true } : {}),
    // eigene Muster des Büros (Nutzer 29.11.2026): nur gesetzt, wenn vorhanden
    ...(Array.isArray(input?.customPatterns) && input.customPatterns.length ? { customPatterns: input.customPatterns } : {}),
    ...(input?.wheelchairUnits === true ? { wheelchairUnits: true } : {}),
    // Fassadenraster (Dok. 94): Feld 1,875–6,0 m, bis zu drei Okta-Breiten 0,76–3,01 m; nur gesetzt, wenn gültig (Hashes stabil)
    ...(facadeGrid(input?.facadeGrid) ? { facadeGrid: facadeGrid(input?.facadeGrid)! } : {}),
    // Freisitze auf die Wohnfläche: ein Viertel bis zur Hälfte (§ 4 Nr. 4 WoFlV); nur gesetzt, wenn ≠ ein Viertel (Hashes stabil)
    ...(typeof input?.freisitzShare === 'number' && input.freisitzShare > 0.2501 && input.freisitzShare <= 0.5 ? { freisitzShare: input.freisitzShare } : {}),
    ...(typeof input?.skewRoomMinScale === 'number' && input.skewRoomMinScale > 1.0001 ? { skewRoomMinScale: Math.min(1.15, input.skewRoomMinScale) } : {}),
  };
}

/** Fresh mutable copy of the defaults (UI store, builders). */
export function defaultProjectOptions(): ProjectOptions {
  return resolveProjectOptions(undefined);
}
