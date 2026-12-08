import type { ProjectOptions, UnitPattern } from '@/model';
import { hashHex } from '@/core';
import { bundledDataPatterns, type DataPatternSet } from './data';
import { EK_2ZI_SUED_A, EK_3ZI_STREIFEN_A, LG_1ZI_A, LG_2ZI_A, LG_2ZI_DS_A, LG_3ZI_A, LG_3ZI_DS_A, VS_2ZI_KOMPAKT_A, Z3_2ZI_EINSEITIG_A, Z3_2ZI_MITTE_A, Z3_2ZI_MITTE_A_LO } from './einseitig';
import { LG_2ZI_DS_B } from './laubengangDS';
import { Z3_3ZI_FLACH_B, Z3_3ZI_FLACH_D, Z3_3ZI_FLACH_E, Z3_3ZI_FLACH_E_KG, Z3_3ZI_FLACH_E_KN } from './einseitigFlach';
import { MG_2ZI_SUED_A, MG_3ZI_NORD_A, MG_3ZI_NORD_C, MG_3ZI_SUED_A } from './giebel';
import { Z2_4ZI_MITTELZONE_A } from './vierzimmerMittelzone';
import { Z2_4ZI_TIEF_SCHMAL_A } from './vierzimmerTiefSchmal';
import { LG_TIEF_PATTERNS, LG_TIEF_WOHNFLUR_PATTERNS } from './laubengangTief';
import { kitchenVariants } from './kitchenVariants';
import { EK_3ZI_MITTE_A, EK_3ZI_MITTE_B, EK_3ZI_SPALTE_A, PH_3ZI_BAND_A, PH_3ZI_ECK_A, PH_4ZI_ECK_A } from './punkt';
import { PHASE_D_PATTERNS } from './vierzimmer';
import { TIEFE_FELDER_PATTERNS } from './tiefeFelder';
import { DREIZIMMER_TIEF_PATTERNS } from './dreizimmerTief';
import { EK_3ZI_L_SPANGE_A } from './eckL';
import { EK_4ZI_L_A } from './eckL4';
import { TYPOLOGIE_PATTERNS } from './typologien';
import { factoryVariants } from './variantenFabrik';
import { baukastenNeedsVariant, baukastenPatterns } from './zonenBaukasten';
import {
  Z2_2ZI_DIELE_A,
  Z2_3ZI_DIELE_MZ_A,
  Z2_3ZI_DURCH_A,
  Z2_3ZI_KERBE_A,
  Z2_3ZI_KERBE_C,
  Z2_3ZI_KERBE_D,
  Z2_3ZI_DURCH_A_LO,
  Z2_3ZI_KERN_A,
  Z2_3ZI_SCHALT_A,
  Z2_3ZI_WK_A,
  Z2_4ZI_NACHTFLUR_A,
  Z2_4ZI_TAGZIMMER_A,
  Z2_5ZI_NACHTFLUR_A,
} from './zweispaenner';

export { buildDataPatterns, parseAcceptedFile, parseCandidatesFile, PatternDataError, type DataPatternSet } from './data';
export { candidateReviewHash, guardrailViolations, SITE_SHARE_MAX, type PatternCandidate, type PatternCandidatesFile } from './dataSchemas';

/** Version of the authored hand library (part of LIBRARY_VERSION). */
export const HAND_LIBRARY_VERSION = 'lib-2026-12-08.1';

/** Authored base patterns (kitchen as authored: 'k+e' beside Wohnen or Wohnküche 'k+e+w'). */
const BASE: readonly UnitPattern[] = [
  LG_1ZI_A,
  LG_2ZI_A,
  LG_3ZI_A,
  LG_2ZI_DS_A,
  EK_2ZI_SUED_A,
  EK_3ZI_STREIFEN_A,
  LG_3ZI_DS_A,
  // Laubengang der Engine (14.11.2026): durchgesteckte 2 Zi im tieferen Streifen (Gebäudetiefe 11–12 m)
  LG_2ZI_DS_B,
  // RFC 023 Laubengang tief: Mittelwohnungen mit Nebenraumzone innen (library/laubengangTief.ts)
  ...LG_TIEF_PATTERNS,
  VS_2ZI_KOMPAKT_A,
  PH_3ZI_ECK_A,
  PH_3ZI_BAND_A,
  EK_3ZI_SPALTE_A,
  EK_3ZI_MITTE_A,
  EK_3ZI_MITTE_B,
  PH_4ZI_ECK_A,
  Z2_2ZI_DIELE_A,
  Z2_3ZI_KERBE_A,
  // Z2_3ZI_KERBE_B (Küchenzeile in der Mittelzone) not in the standard library: the kitchen needs ≥ 6 m², so the fixed
  // Mittelzone of 1,625 m grew in its units and the Diele lines no longer matched the neighbours (04.11.2026)
  Z2_3ZI_KERBE_C,
  Z2_3ZI_KERBE_D,
  Z2_3ZI_DIELE_MZ_A,
  Z2_3ZI_DURCH_A,
  // RFC 017 § 11: Loggia als Raumtrenner (tiefe Einheiten)
  Z2_3ZI_DURCH_A_LO,
  Z2_3ZI_KERN_A,
  Z2_3ZI_SCHALT_A,
  Z2_3ZI_WK_A,
  Z2_4ZI_NACHTFLUR_A,
  Z2_4ZI_TAGZIMMER_A,
  Z2_5ZI_NACHTFLUR_A,
  Z3_2ZI_EINSEITIG_A,
  // RFC 017 E1: 2 Zi in der Dreispänner-Mitte nach Büroskizze (gen/unit index.ts: die Zonen-Suche läuft daneben)
  Z3_2ZI_MITTE_A,
  // RFC 022 Giebelspänner: Süd-Eckwohnungen nach Nutzerskizze (library/giebel.ts); die Nord-Eckwohnung
  // MG-3Zi-NORD-a (Wohnküche als Verteiler) bindet an die Vorlagenvariante 'wohnflur' → WOHNFLUR_LIBRARY
  MG_3ZI_SUED_A,
  MG_2ZI_SUED_A,
  // RFC 017 § 11: Loggia als Raumtrenner in der Dreispänner-Mitte (Nutzerskizze 04.11.2026)
  Z3_2ZI_MITTE_A_LO,
  // Phase D (4-Zi-Handmuster: End-, L-Feld- und Eckwohnungen) – in die Standardbibliothek übernommen bei der Integration
  // Phase D B/C (Auftrag: 4-Zi-Varianten auf G1/G4/G5; Golden-Hashes bewusst neu erzeugt)
  ...PHASE_D_PATTERNS,
  // Dok. 41 Schritt 1f (12.11.2026), beide per `requires` auf Felder begrenzt, die in den Referenzfällen nicht vorkommen:
  // einseitige 3 Zi im flachen Feld vor dem Kern (Tiefe ≤ 6,75 m; Bad am Eingang am Kernschacht). Die wörtliche
  // Skizzen-Variante Z3_3ZI_FLACH_A (Bad am Flurende) ist nicht eingehängt: ihr Bad erreicht keinen Schacht.
  Z3_3ZI_FLACH_B,
  Z3_3ZI_FLACH_D,
  Z3_3ZI_FLACH_E,
  Z3_3ZI_FLACH_E_KG,
  Z3_3ZI_FLACH_E_KN,
  // durchgesteckte 4 Zi im schmalen tiefen Feld (Breite < 9,4 m, Tiefe 12–12,5 m): zwei Räume je Fassade, Nebenräume in
  // der unbelichteten Mittelzone (Büroregel 11.11.2026)
  Z2_4ZI_MITTELZONE_A,
  // Prüfstand Ecksituationen 13.11.2026: 4 Zi im 6,3–7,6 m breiten, 12,5–13,6 m tiefen Feld bei 14 m Gebäudetiefe
  // (library/vierzimmerTiefSchmal.ts; per `requires` auf dieses Feld begrenzt)
  Z2_4ZI_TIEF_SCHMAL_A,
  // Prüfstand Ecksituationen 12.11.2026: schmale tiefe Felder der Eckteilung bei 13,5–14 m Gebäudetiefe (library/tiefeFelder.ts)
  ...TIEFE_FELDER_PATTERNS,
  // Prüfstand Ecksituationen 13.11.2026: 3 Zi in den tiefen Feldern (12,5–13,6 m) der geraden Abschnitte bei 14 m Gebäudetiefe,
  // durchgesteckt und als L-Feld am Längskern (library/dreizimmerTief.ts; per `requires` auf diese Felder begrenzt)
  ...DREIZIMMER_TIEF_PATTERNS,
  // Nutzer 13.11.2026: Spange hinter den Aufenthaltsräumen auch im Eck-L-Feld (flacherer Kern, Band 6,8 m tief; library/eckL.ts)
  EK_3ZI_L_SPANGE_A,
  EK_4ZI_L_A,
  // Typologien aus Referenzen (05.12.2026, library/typologien.ts): Dreispänner-Endwohnung neben dem Kern (2/3 Zi),
  // einseitig flache 2 Zi am Mittelflur, 4 Zi mit Installationskern im Zweispänner 14 m – je per `requires` auf ihr Feld begrenzt
  ...TYPOLOGIE_PATTERNS,
];

const byId = (a: UnitPattern, b: UnitPattern) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Authored unit patterns (module-contracts §4.7, MVP M2 list plus Wohnküche, Sanitärkern, Schaltzimmer, 5 Zi), their
 * kitchen variants (RFC 011, D4: '-kn' separable kitchen bay, '-kg' closed kitchen; library/kitchenVariants) and the
 * bench-checked variants of the Variantenfabrik ('-V…', other room order; library/variantenFabrik.ts, varianten.json –
 * without kitchen variants of their own, the parent carries those) and the bench-checked floor plans of the
 * Zonenbaukasten ('ZB-…', zone schemes Tag-/Installations-/Nachtzone; library/zonenBaukasten.ts, zonenBaukasten.json –
 * kitchen as Wohnküche and as Kochen/Essen beside Wohnen enumerated there). Sorted by id. Every pattern carries a graph contract that must bind to exactly one certified instance.
 */
/** Zonenbaukasten-Muster (einmal aufgebaut) und die davon, die nur mit Vorlagenvariante binden */
const BAUKASTEN = baukastenPatterns();
const BAUKASTEN_WF = BAUKASTEN.filter(baukastenNeedsVariant);

export const HAND_LIBRARY: readonly UnitPattern[] = Object.freeze([...BASE, ...kitchenVariants(BASE), ...factoryVariants(BASE), ...BAUKASTEN.filter((p) => !baukastenNeedsVariant(p))].sort(byId));

/** Generated pattern (Variantenfabrik '-V…' or Zonenbaukasten 'ZB-…', kitchen suffix allowed) – not authored by hand. */
export function generatedPattern(id: string): boolean {
  return id.startsWith('ZB-') || /-V[rs][0-9x_rs]*(-k[gn])?$/.test(id);
}

/** Parents of the Variantenfabrik (library/variantenFabrik.ts): the authored base patterns, sorted by id. */
export const FACTORY_PARENTS: readonly UnitPattern[] = Object.freeze([...BASE].sort(byId));

/** Phase-D hand patterns (vierzimmer.ts: 4/5-Zi End-, L-Feld- and Eckwohnungen) and their kitchen variants – part of
 *  HAND_LIBRARY since the integration of Phase D B/C (listed separately for their own tests). */
export const PHASE_D_LIBRARY: readonly UnitPattern[] = Object.freeze([...PHASE_D_PATTERNS, ...kitchenVariants(PHASE_D_PATTERNS)].sort(byId));

/**
 * Authored hand patterns under office review that are active only with the preview option (empty: the typologies
 * derived from references, library/typologien.ts, are part of the standard library since 05.12.2026).
 */
export const HAND_PREVIEW: readonly UnitPattern[] = Object.freeze([]);

/** Data-mined patterns of the bundled files (RFC 012): office-approved ones and the unreviewed preview candidates. */
export const DATA_PATTERNS: DataPatternSet = bundledDataPatterns(new Set([...HAND_LIBRARY, ...HAND_PREVIEW].map((p) => p.id)));

/**
 * Default library (RFC 012, datensaetze-integration §2.4 Nr. 4): hand patterns ∪ office-approved data patterns
 * (patterns-accepted.json, decision 'freigegeben'), sorted by id. Unreviewed candidates are NOT part of it.
 */
export const LIBRARY: readonly UnitPattern[] = Object.freeze([...HAND_LIBRARY, ...DATA_PATTERNS.accepted].sort(byId));

/**
 * The generated patterns of the standard library (Variantenfabrik, Zonenbaukasten), sorted by id. They are part of LIBRARY
 * and of the catalog, but the automatic derivation (deriveUnit with any other library) skips them – the generator's
 * floors stay those of the hand patterns and the zone search (no regression in the golden cases and the conformity
 * tests, 05.12.2026). deriveUnit with exactly this array derives them: the Grundrissbibliothek pro Wohnung offers them as
 * alternatives of a unit (host/unitAlternatives.ts).
 */
// mit den Baukasten-Mustern der Vorlagenvariante (WOHNFLUR_LIBRARY): ohne „Vorlagenvarianten“ bleiben sie ungebunden und
// werden in deriveUnit übersprungen
export const GENERATED_LIBRARY: readonly UnitPattern[] = Object.freeze([...LIBRARY, ...BAUKASTEN_WF].filter((p) => generatedPattern(p.id)).sort(byId));


/**
 * Library with the option „Datenmuster (ungeprüft, Vorschau)“: LIBRARY ∪ the Phase-D hand patterns under review
 * (HAND_PREVIEW) ∪ the candidates the office has neither approved nor rejected, sorted by id. Identical array object
 * to LIBRARY when there is nothing to preview.
 */
export const LIBRARY_PREVIEW: readonly UnitPattern[] = DATA_PATTERNS.preview.length || HAND_PREVIEW.length
  ? Object.freeze([...LIBRARY, ...HAND_PREVIEW, ...DATA_PATTERNS.preview].sort(byId))
  : LIBRARY;

/**
 * Version of the pattern library (part of the derivation cache keys): hand library version plus the content hashes
 * of the office decisions and of the candidates file (datensaetze-integration §2.4 Nr. 4). Changing either file
 * invalidates the caches.
 */
export const LIBRARY_VERSION = `${HAND_LIBRARY_VERSION}+acc:${DATA_PATTERNS.acceptedHash}+cand:${DATA_PATTERNS.candidatesHash}`;

/**
 * RFC 022: hand patterns whose contract binds to a template variant (Vorlagenvariante 'wohnflur', status „vorlage“) –
 * active only with the option „Vorlagenvarianten“ (default 'vorlagen'); without variants they could not be certified.
 */
// RFC 023: the Laubengang-tief end unit binds to the variant 'arbeitszimmer' (Zimmer an der Wohnküche)
const WOHNFLUR_BASE: readonly UnitPattern[] = [MG_3ZI_NORD_A, MG_3ZI_NORD_C, ...LG_TIEF_WOHNFLUR_PATTERNS];
// MG-3Zi-NORD-c: Wohnküche aus drei Teilen (L) – keine Küchenvarianten (k / e+w getrennt passt nicht in das L)
// Zonenbaukasten mit Zimmer an der Wohnküche (C3_WK_AZ): ohne eigene Küchenvarianten, wie im Baukasten aufgezählt
export const WOHNFLUR_LIBRARY: readonly UnitPattern[] = Object.freeze([...WOHNFLUR_BASE, ...kitchenVariants(WOHNFLUR_BASE.filter((p) => p !== MG_3ZI_NORD_C && !LG_TIEF_WOHNFLUR_PATTERNS.includes(p))), ...BAUKASTEN_WF].sort(byId));
const LIBRARY_WF: readonly UnitPattern[] = Object.freeze([...LIBRARY, ...WOHNFLUR_LIBRARY].sort(byId));
const LIBRARY_PREVIEW_WF: readonly UnitPattern[] = Object.freeze([...LIBRARY_PREVIEW, ...WOHNFLUR_LIBRARY].sort(byId));

/** The library a generation runs with (stable array identity per option value – deriveUnit memoises per array). */
export function activeLibrary(options: Pick<ProjectOptions, 'dataPatternsPreview'> & Partial<Pick<ProjectOptions, 'templateVariants' | 'customPatterns'>> | undefined): readonly UnitPattern[] {
  const wf = options?.templateVariants !== undefined && options.templateVariants !== 'aus';
  const base = options?.dataPatternsPreview ? (wf ? LIBRARY_PREVIEW_WF : LIBRARY_PREVIEW) : wf ? LIBRARY_WF : LIBRARY;
  const custom = options?.customPatterns;
  return custom?.length ? withCustom(base, custom) : base;
}

/** eigene Muster des Büros angehängt – stabile Array-Identität je Grundbibliothek und Mustersatz (deriveUnit merkt sich je Array) */
const CUSTOM_LIBS = new Map<string, readonly UnitPattern[]>();
const CUSTOM_LIBS_MAX = 16;
export function customPatternsKey(custom: readonly UnitPattern[] | undefined): string {
  return custom?.length ? hashHex(custom.map((p) => [p.id, p.rules, p.contract, p.requires, p.slotKinds, p.typologies, p.modes, p.unitTypes, p.prior])) : '';
}
function withCustom(base: readonly UnitPattern[], custom: readonly UnitPattern[]): readonly UnitPattern[] {
  const baseKey = base === LIBRARY ? 'L' : base === LIBRARY_WF ? 'LW' : base === LIBRARY_PREVIEW ? 'P' : 'PW';
  const key = `${baseKey}|${customPatternsKey(custom)}`;
  const hit = CUSTOM_LIBS.get(key);
  if (hit) return hit;
  const ids = new Set(base.map((p) => p.id));
  const lib = Object.freeze([...base, ...custom.filter((p) => !ids.has(p.id))].sort(byId));
  if (CUSTOM_LIBS.size >= CUSTOM_LIBS_MAX) CUSTOM_LIBS.delete(CUSTOM_LIBS.keys().next().value!);
  CUSTOM_LIBS.set(key, lib);
  return lib;
}
