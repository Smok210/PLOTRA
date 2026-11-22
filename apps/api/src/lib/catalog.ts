import type { AppConfig } from '../config.js';

export { isMapLayer, layerCatalog, layersAt } from './layerCatalog.js';

/**
 * Tarife (Nutzerentscheidung 18.11.2026, gleich mit der Website plotra.ai/preise): Free 0 € · Pro 79 €/Monat ohne Grundrisse ·
 * Studio 249 €/Monat mit Grundrissen · Enterprise auf Anfrage. Studio lässt sich 7 Tage testen, aber nur mit vorher
 * abgeschlossenem Jahresabo (Tarif TRIAL in dieser Zeit). priceIds sind Platzhalter, bis Stripe eingerichtet ist.
 */
export const PLANS = [
  {
    title: 'Free',
    planType: 'FREE',
    credits: 50,
    creditsInterval: 'month',
    interval: null,
    priceId: null,
    monthlyPriceCents: 0,
    currency: 'eur',
    projectLimit: 1,
    floorPlans: false,
    features: ['1 project', '50 credits per month', 'AI renders', 'AI agent'],
  },
  {
    title: 'Pro',
    planType: 'PRO',
    credits: 1000,
    creditsInterval: 'month',
    interval: 'month',
    priceId: 'price_plotraProMonthly',
    monthlyPriceCents: 7900,
    currency: 'eur',
    projectLimit: null,
    floorPlans: false,
    features: ['Unlimited projects', '1,000 credits per month', 'All exports (.pdf, .png, .dxf, .svg, .3dm, .obj, .xlsx, .csv)', 'Team collaboration'],
  },
  {
    title: 'Studio',
    planType: 'STUDIO',
    credits: 2500,
    creditsInterval: 'month',
    interval: 'month',
    priceId: 'price_plotraStudioMonthly',
    monthlyPriceCents: 24900,
    currency: 'eur',
    projectLimit: null,
    floorPlans: true,
    trial: { days: 7, requiresCommitment: 'year' },
    features: ['Everything in Pro', 'Floor plans down to the furniture', '2,500 credits per month', '7-day trial with an annual subscription'],
  },
  {
    title: 'Enterprise',
    planType: 'ENTERPRISE',
    credits: null,
    creditsInterval: null,
    interval: null,
    priceId: null,
    monthlyPriceCents: null,
    currency: 'eur',
    priceLabel: 'Custom',
    custom: true,
    projectLimit: null,
    floorPlans: true,
    features: ['Custom credits', 'SSO', 'Dedicated support', 'Custom data integrations'],
  },
];

/** Tarife mit Grundrissen: Studio, Enterprise und der 7-Tage-Test von Studio (TRIAL) */
export const FLOORPLAN_PLANS: ReadonlySet<string> = new Set(['STUDIO', 'ENTERPRISE', 'TRIAL']);
/** Tarife mit Umweltdaten (Lärm, Besonnung, Gefahren): ab Pro */
export const ENVIRONMENT_PLANS: ReadonlySet<string> = new Set(['PRO', 'STUDIO', 'ENTERPRISE', 'TRIAL']);

/** Rough IANA time zone from coordinates (offline; Germany/Sweden/Latvia special-cased). */
export function timeZoneAt(lon: number, lat: number): { timeZone: string; utcOffsetMinutes: number } {
  const inBox = (b: number[]) => lon >= b[0]! && lon <= b[2]! && lat >= b[1]! && lat <= b[3]!;
  if (inBox([5.8, 47.2, 15.1, 55.1])) return { timeZone: 'Europe/Berlin', utcOffsetMinutes: 60 };
  if (inBox([10.9, 55.3, 24.2, 69.1])) return { timeZone: 'Europe/Stockholm', utcOffsetMinutes: 60 };
  if (inBox([20.9, 55.6, 28.3, 58.1])) return { timeZone: 'Europe/Riga', utcOffsetMinutes: 120 };
  const hours = Math.round(lon / 15);
  return { timeZone: hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`, utcOffsetMinutes: hours * 60 };
}
