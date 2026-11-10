/**
 * RFC 014 – policies of score/ that depend on project options but must also hold in rescore (main thread, no GenInput):
 *
 *  - U2 mix policy (rules.json `mixPolicy`): Grundrissqualität i. d. R. vor Wohnungsmix. `default` = weak mix weighting,
 *    `strict` (option „Mix strikt einhalten“) = the weighting before RFC 014.
 *  - „Sonderlösungen zulassen“: Sonderlösungen (Variant.sonderloesung) are proposed only when the project allows them
 *    (ProjectOptions.templateVariants = 'sonderloesungen').
 *
 * The resolved options travel with the variant in FloorMetrics.reportOnly (keys below, 0/1), written by
 * computeMetrics from GenInput.options. scoreVariant, selectVariants and rescore read them there, so a variant
 * persisted before RFC 014 (keys absent) is scored with the defaults. The constants mirror rules.json 1.3.0
 * (`mixPolicy`, `variantProfiles`, `organisation`, `circulation`); a test compares them with src/data/rules.json
 * (score/ must not import rules/, module-contracts §0.2).
 */
import type { FloorMetrics, MixPolicyRules, ProjectOptions, RulesJson } from '@/model';

export type MixPolicy = MixPolicyRules['default'];

/** rules.json 1.3.0 `mixPolicy` (RFC 014 U2). */
export const MIX_POLICY: Readonly<{ default: Readonly<MixPolicy>; strict: Readonly<MixPolicy> }> = Object.freeze({
  default: Object.freeze({ dpMixWeight: 0.5, selectPrefRatio: 0.97, scoreMixWeight: 0.05 }),
  strict: Object.freeze({ dpMixWeight: 1.5, selectPrefRatio: 0.85, scoreMixWeight: 0.15 }),
});

/** FloorMetrics.reportOnly key: 1 = option „Mix strikt einhalten“ was on for this variant. */
export const OPT_MIX_STRICT = 'optMixStrict';
/** FloorMetrics.reportOnly key: 1 = Sonderlösungen allowed (templateVariants 'sonderloesungen'). */
export const OPT_SONDERLOESUNGEN = 'optSonderloesungen';
/** FloorMetrics.reportOnly key: 1 = Referenzmodus on (informational; the generator decides about reference candidates). */
export const OPT_REFERENCE_MODE = 'optReferenceMode';

/** FloorMetrics.reportOnly key: 1 = option „Alle Wohnungen durchgesteckt“ (several cores on a short bar allowed). */
export const OPT_ALL_THROUGH = 'optAllThrough';
/** RFC 024 L6: office attitude towards the Laubengang (+1 Gewinn, 0 neutral, −1 Nachteil). */
export const OPT_GALLERY_ATTITUDE = 'optGalleryAttitude';
/** RFC 024 L6: the floor has an open gallery (FloorMetrics.reportOnly, 1/0). */
export const HAS_GALLERY = 'hasGallery';
/** RFC 024 L6: shift of the group nutzung for the attitude ('gewinn' +, 'nachteil' −). */
export const GALLERY_ATTITUDE_SHIFT = 0.05;

/** Whether the project allows Sonderlösungen (RFC 013/014: only with template variants 'sonderloesungen'). */
export function sonderloesungenAllowed(o: Pick<ProjectOptions, 'templateVariants'>): boolean {
  return o.templateVariants === 'sonderloesungen';
}

/** reportOnly flags of the resolved options (written by computeMetrics). */
export function optionFlags(o: ProjectOptions): Record<string, number> {
  return {
    [OPT_MIX_STRICT]: o.mixStrict ? 1 : 0,
    [OPT_REFERENCE_MODE]: o.referenceMode ? 1 : 0,
    [OPT_SONDERLOESUNGEN]: sonderloesungenAllowed(o) ? 1 : 0,
    [OPT_ALL_THROUGH]: o.allThrough ? 1 : 0,
    [OPT_GALLERY_ATTITUDE]: o.galleryAttitude === 'gewinn' ? 1 : o.galleryAttitude === 'nachteil' ? -1 : 0,
  };
}

/** Mix policy (rules.json values when given, else the mirrored constants). */
export function mixPolicyOf(strict: boolean, rules?: Pick<RulesJson, 'mixPolicy'> | null): MixPolicy {
  const r = rules?.mixPolicy?.[strict ? 'strict' : 'default'];
  const d = strict ? MIX_POLICY.strict : MIX_POLICY.default;
  const num = (v: unknown, f: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : f);
  return {
    dpMixWeight: num(r?.dpMixWeight, d.dpMixWeight),
    selectPrefRatio: num(r?.selectPrefRatio, d.selectPrefRatio),
    scoreMixWeight: num(r?.scoreMixWeight, d.scoreMixWeight),
  };
}

/** Option „Mix strikt einhalten“ of a scored variant (absent ⇒ false = RFC 014 default). */
export function isMixStrict(m: Pick<FloorMetrics, 'reportOnly'> | undefined): boolean {
  return m?.reportOnly?.[OPT_MIX_STRICT] === 1;
}

/** Option „Alle Wohnungen durchgesteckt“ of a scored variant (absent ⇒ false). */
export function isAllThrough(m: Pick<FloorMetrics, 'reportOnly'> | undefined): boolean {
  return m?.reportOnly?.[OPT_ALL_THROUGH] === 1;
}

/** Sonderlösungen allowed for a scored variant (absent ⇒ true: variants from before RFC 014 carry no Sonderlösung). */
export function allowsSonderloesung(m: Pick<FloorMetrics, 'reportOnly'> | undefined): boolean {
  const v = m?.reportOnly?.[OPT_SONDERLOESUNGEN];
  return v === undefined || v === 1;
}
