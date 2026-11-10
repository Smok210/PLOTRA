import type { AppConfig } from '../config.js';

export { layerCatalog, layersAt } from './layerCatalog.js';

export const PLANS = [
  {
    title: 'Free',
    planType: 'FREE',
    credits: 50,
    creditsInterval: 'day',
    interval: null,
    priceId: null,
    monthlyPriceCents: 0,
    currency: 'eur',
    projectLimit: 1,
    features: ['1 project', '50 credits per day', 'AI renders', 'AI agent'],
  },
  {
    title: 'Pro',
    planType: 'PRO',
    credits: 500,
    creditsInterval: 'month',
    interval: 'month',
    priceId: 'price_plotraProMonthly',
    monthlyPriceCents: 2500,
    currency: 'eur',
    projectLimit: null,
    features: ['Unlimited projects', '500 credits per month', 'Export (.pdf, .xlsx, .3dm, .obj)', 'Team collaboration'],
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
    features: ['Custom credits', 'SSO', 'Dedicated support', 'Custom data integrations'],
  },
];

/** Rough IANA time zone from coordinates (offline; Germany/Sweden/Latvia special-cased). */
export function timeZoneAt(lon: number, lat: number): { timeZone: string; utcOffsetMinutes: number } {
  const inBox = (b: number[]) => lon >= b[0]! && lon <= b[2]! && lat >= b[1]! && lat <= b[3]!;
  if (inBox([5.8, 47.2, 15.1, 55.1])) return { timeZone: 'Europe/Berlin', utcOffsetMinutes: 60 };
  if (inBox([10.9, 55.3, 24.2, 69.1])) return { timeZone: 'Europe/Stockholm', utcOffsetMinutes: 60 };
  if (inBox([20.9, 55.6, 28.3, 58.1])) return { timeZone: 'Europe/Riga', utcOffsetMinutes: 120 };
  const hours = Math.round(lon / 15);
  return { timeZone: hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`, utcOffsetMinutes: hours * 60 };
}
