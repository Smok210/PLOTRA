/**
 * Dok. 78 G1 – Hochhaus in der Vorprüfung: Höhenstufe aus dem obersten Fußboden und Brandschutzweg.
 *
 * Die Stufe ist keine Wahl (Nr. 4.2.1–4.2.3 SächsHHBauR/HHR BY, MHHR); der Weg ist die Wahl des Nutzers (Option `fireRoute`)
 * mit einer Voreinstellung (Dok. 78 § 7.4: bester Weg ohne Sprinkler, sonst Sprinkler). Die Kernbausteine der Wege kommen mit
 * G2 ff.; bis dahin ist jeder Weg „nicht gebaut“ und die Vorprüfung bricht ab, außer in der Hochhaus-Vorschau.
 */
import type { FireRoute, FireRouteOption, HochhausAssessment, HochhausLaw, HochhausTier, Mm, ProfileView } from '@/model';
import { mm } from '@/core';

type Route = FireRouteOption['route'];

/** Stufe aus dem obersten Fußboden; `tierHeights` aus dem Profil (SN/BY [30, 60], MBO [60]). Unter der Hochhausgrenze: null. */
export function hochhausTier(topFFL: Mm, hochhausAbove: number, law: Pick<HochhausLaw, 'tierHeights'>): HochhausTier | null {
  if (topFFL <= mm(hochhausAbove)) return null;
  const h = [...law.tierHeights].sort((a, b) => a - b);
  const has30 = h.includes(30);
  if (has30 && topFFL <= mm(30)) return 'bis30';
  if (topFFL <= mm(60)) return 'bis60';
  return 'ueber60';
}

export const TIER_LABEL_DE: Readonly<Record<HochhausTier, string>> = {
  bis30: 'über 22 bis 30 m',
  bis60: 'über 30 bis 60 m',
  ueber60: 'über 60 m',
};

/** Erste Stufe der Muster-Fassung heißt „über 22 bis 60 m“ (keine Grenze bei 30 m). */
export function tierLabel(tier: HochhausTier, law: Pick<HochhausLaw, 'tierHeights'>): string {
  if (tier === 'bis60' && !law.tierHeights.includes(30)) return 'über 22 bis 60 m';
  return TIER_LABEL_DE[tier];
}

export const ROUTE_LABEL_DE: Readonly<Record<Route, string>> = {
  A: 'baulich, ohne Sprinkler',
  B: 'mit Sprinkler',
  C: 'zwei Treppenräume',
  D: 'über 60 m',
};

/** Kernbausteine, die der Generator für einen Weg schon hat (Dok. 78 § 11.2: G2 = B, G4 = A, G5 = C). Weg A (K1-G, K1-M) nur am
 *  Laubengang und im Mittelgang (Dok. 81 Phase E, §11): `fireRouteOptions(…, formsA)`; Weg C (K3-F + K3-T) nur im Mittelgang, dessen
 *  Teilung die beiden Treppenräume reserviert (Dok. 81 Phase G): `fireRouteOptions(…, formsC)`. */
export const BUILT_ROUTES: ReadonlySet<Route> = new Set<Route>(['A', 'B', 'C']);

/** Erschließungsformen, an denen der Generator Weg A baut (Kern K1-G, Galerie = offener Gang; Mittelgang mit K1-M, Dok. 81 §11). */
export const ROUTE_A_FORMS: readonly string[] = ['Laubengang', 'Mittelgang'];

/** Zulässige Wege je Stufe und Land (Dok. 78 § 2.2, § 7.2). `formsA`: die Form des Abschnitts trägt Weg A (Laubengang). */
export function fireRouteOptions(tier: HochhausTier, law: HochhausLaw, formsA = false, formsC = false): FireRouteOption[] {
  const up60 = tier !== 'ueber60';
  const out: FireRouteOption[] = [
    {
      route: 'A', allowed: up60, built: BUILT_ROUTES.has('A') && formsA,
      reason_de: up60
        ? law.exteriorIfNoSprinkler
          ? 'ein Sicherheitstreppenraum außen am offenen Gang, Wohnungen als Brandzellen (Nr. 4.2.1, 4.2.7, 8.1)'
          : 'ein Sicherheitstreppenraum ohne Sprinkler, Wohnungen als Brandzellen (Nr. 4.2.1, 8)'
        : 'über 60 m sind mindestens zwei Sicherheitstreppenräume nötig (Nr. 4.2.2)',
    },
    {
      route: 'B', allowed: up60, built: BUILT_ROUTES.has('B'),
      reason_de: up60
        ? 'ein Sicherheitstreppenraum, auch innenliegend, mit druckbelüftetem Vorraum und Sprinkleranlage (Nr. 4.2.1, 4.2.8, 6.2.1)'
        : 'über 60 m sind mindestens zwei Sicherheitstreppenräume nötig (Nr. 4.2.2)',
    },
  ];
  const cOk = law.twoStairwellsUpTo30m && tier === 'bis30';
  out.push({
    route: 'C', allowed: cOk, built: BUILT_ROUTES.has('C') && formsC,
    reason_de: cOk
      ? 'zwei notwendige Treppenräume an einem Flur, bis 30 m (Nr. 4.2.3 Satz 2)'
      : law.twoStairwellsUpTo30m
        ? 'zwei gewöhnliche Treppenräume nur bis 30 m (Nr. 4.2.3 Satz 2)'
        : 'die Muster-Richtlinie kennt den Weg mit zwei gewöhnlichen Treppenräumen nicht',
  });
  out.push({
    route: 'D', allowed: tier === 'ueber60', built: BUILT_ROUTES.has('D'),
    reason_de: tier === 'ueber60'
      ? 'mindestens zwei Sicherheitstreppenräume, Sprinkler, Druckbelüftung (Nr. 4.2.2, 6.3.1.1)'
      : 'nur über 60 m',
  });
  return out;
}

/**
 * Gewählter Weg: der gewünschte, wenn zulässig; sonst der erste zulässige Weg, für den der Generator Kerne hat (Reihenfolge
 * ohne Sprinkler A vor C, dann B, über 60 m D); hat er für keinen zulässigen Weg Kerne, der erste zulässige (Vorschau/Bericht).
 */
export function chooseFireRoute(requested: FireRoute, options: readonly FireRouteOption[]): Route | null {
  const ok = (r: Route): boolean => options.some((o) => o.route === r && o.allowed);
  const built = (r: Route): boolean => options.some((o) => o.route === r && o.allowed && o.built);
  if (requested !== 'auto' && ok(requested)) return requested;
  for (const r of ['A', 'C', 'B', 'D'] as const) if (built(r)) return r;
  for (const r of ['A', 'C', 'B', 'D'] as const) if (ok(r)) return r;
  return null;
}

/** Einstufung für die Vorprüfung; null unter der Hochhausgrenze oder ohne Profilwert. */
export function assessHochhaus(P: ProfileView, topFFL: Mm, requested: FireRoute, preview: boolean, formsA = false, formsC = false): HochhausAssessment | null {
  const law = P.tryGet('law.hochhaus') as HochhausLaw | undefined;
  const above = P.get('law.hochhausAbove');
  if (!law) return null;
  const tier = hochhausTier(topFFL, above, law);
  if (!tier) return null;
  const options = fireRouteOptions(tier, law, formsA, formsC);
  const route = chooseFireRoute(requested, options);
  const built = !!route && options.some((o) => o.route === route && o.built);
  return { tier, topFFL, requested, route, options, preview, built };
}

/** Fußbodenhöhe, ab der die nächste Stufe beginnt (m), oder null in der obersten Stufe. */
export function nextTierLimit(tier: HochhausTier): number | null {
  if (tier === 'bis30') return 30;
  if (tier === 'bis60') return 60;
  return null;
}

/** Untere Grenze der Stufe (m): 22 (bzw. hochhausAbove), 30, 60. */
export function tierLowerLimit(tier: HochhausTier, hochhausAbove: number, law: Pick<HochhausLaw, 'tierHeights'>): number {
  if (tier === 'ueber60') return 60;
  if (tier === 'bis60' && law.tierHeights.includes(30)) return 30;
  return hochhausAbove;
}
