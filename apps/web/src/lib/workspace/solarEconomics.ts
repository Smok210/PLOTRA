// Solar Stufe 3 (Dok. 129 §5.4–5.5): Erlös, Investition und einfache Amortisation (ohne Zins) je Gebäude als eigene Anlage.
//   Einspeisen: Volleinspeisung, bis 100 kWp EEG-Vergütung, darüber Direktvermarktung (anzulegender Wert − Vermarktungskosten).
//   Mieterstrom: 30 % des Ertrags nutzen die Bewohner (Mieterstrompreis = 90 % des Haushaltsstrompreises + Mieterstromzuschlag),
//   der Rest geht als Teileinspeisung ins Netz. Über 1 MW kein Mieterstrom (dann Einspeisen).
// Sätze aus solarTariffs.ts mit Stand; Erträge kommen aus der Belegung (solar.ts, kWh/kWp nach Verschattung).
import type { RoofFace, SolarResult } from './solar';
import { SOLAR_TARIFFS as T, blendedCt, costPerKwp } from './solarTariffs';
import type { SolarYieldResponse } from './solarYield';
import { panelOrientations, roundOrientation } from './solarYield';
import type { SolarRacking } from './solar';

export type SolarUse = 'feed-in' | 'tenant';

export interface SolarEconomics {
  mode: SolarUse;
  /** Erlös je Jahr (€) */
  revenue: number;
  /** Betriebskosten je Jahr (€) */
  operating: number;
  /** Investition netto (€) */
  investment: number;
  /** Jahre bis zur Amortisation (null: nie) */
  payback: number | null;
  /** Stromgestehungskosten (ct/kWh) über die Laufzeit, mit Zins und Leistungsabnahme */
  lcoeCt: number;
  /** Rendite (interner Zinsfuß über die Laufzeit; null: negativ) */
  irr: number | null;
  /** vermiedenes CO₂ je Jahr (t) */
  co2: number;
  /** Erläuterung in Sätzen (englische Quelltexte für t()) */
  lines: { text: string; params?: Record<string, string> }[];
}

export interface EconomicsOptions {
  mode: SolarUse;
  /** eigene Investition je kWp (sonst nach Größe) */
  costPerKwp?: number | null;
  /** formatiert Zahlen für die Erläuterung */
  fmt?: (v: number, d: number) => string;
}

export function solarEconomics(r: SolarResult, o: EconomicsOptions): SolarEconomics | null {
  if (r.kwhYear === null || r.kwp <= 0) return null;
  const fmt = o.fmt ?? ((v: number, d: number) => v.toFixed(d));
  let revenue = 0;
  let investment = 0;
  let tenantBlocked = false;
  let direct = false;
  for (const p of r.perBuilding) {
    if (p.kwp <= 0) continue;
    const kwh = r.used.filter((u) => u.face.buildingId === p.buildingId).reduce((s, u) => s + u.kwp * (u.face.kwh ?? 0), 0);
    investment += p.kwp * (o.costPerKwp ?? costPerKwp(p.kwp));
    const tenant = o.mode === 'tenant' && p.kwp <= T.tenantMaxKwp;
    if (o.mode === 'tenant' && !tenant) tenantBlocked = true;
    const isDirect = p.kwp > T.directFrom;
    if (isDirect) direct = true;
    if (tenant) {
      const self = kwh * T.tenantSelfShare;
      const feed = kwh - self;
      const priceCt = T.householdCt * T.tenantPriceShare + blendedCt(T.tenantPremium, p.kwp);
      const feedCt = isDirect ? blendedCt(T.directPartial, p.kwp) - T.directCostCt : blendedCt(T.partial, p.kwp);
      revenue += (self * priceCt + feed * feedCt) / 100;
    } else {
      const ct = isDirect ? blendedCt(T.directFull, p.kwp) - T.directCostCt : blendedCt(T.full, p.kwp);
      revenue += (kwh * ct) / 100;
    }
  }
  const operating = investment * T.operatingShare;
  const net = revenue - operating;
  const lines: SolarEconomics['lines'] = [];
  if (o.mode === 'tenant')
    lines.push({
      text: 'Tenant electricity: {self} of the yield used in the building at {price} ct/kWh (90 % of the household price) plus premium, the rest fed in.',
      params: { self: `${fmt(T.tenantSelfShare * 100, 0)} %`, price: fmt(T.householdCt * T.tenantPriceShare, 1) }
    });
  else lines.push({ text: 'Full feed-in at the EEG rate for the size of each building’s system.' });
  if (direct) lines.push({ text: 'Above 100 kWp: direct marketing at the applicable value minus marketing costs.' });
  if (tenantBlocked) lines.push({ text: 'Above 1 MW no tenant electricity premium: feed-in.' });
  lines.push({ text: 'Operating costs {p} of the investment per year; simple payback without interest.', params: { p: `${fmt(T.operatingShare * 100, 1)} %` } });
  lines.push({ text: 'Rates {valid}.', params: { valid: T.valid } });
  const kwh = r.kwhYear;
  return {
    mode: o.mode,
    revenue,
    operating,
    investment,
    payback: net > 0 ? investment / net : null,
    lcoeCt: lcoe(investment, operating, kwh),
    irr: irr(investment, revenue, operating),
    co2: (kwh * T.co2KgPerKwh) / 1000,
    lines
  };
}

/** Faktor der Leistungsabnahme im Jahr y (1-basiert) */
const deg = (y: number) => Math.pow(1 - T.degradation, y - 1);

/** Stromgestehungskosten (ct/kWh): Barwert der Kosten / Barwert der Erzeugung (Fraunhofer-ISE-Methode) */
export function lcoe(investment: number, operating: number, kwhYear: number): number {
  let cost = investment;
  let energy = 0;
  for (let y = 1; y <= T.years; y++) {
    const d = Math.pow(1 + T.rate, y);
    cost += operating / d;
    energy += (kwhYear * deg(y)) / d;
  }
  return energy > 0 ? (cost / energy) * 100 : 0;
}

/** interner Zinsfuß: Investition heute, danach Erlös (mit Leistungsabnahme) minus Betrieb; Halbierung zwischen −50 % und 100 % */
export function irr(investment: number, revenue: number, operating: number): number | null {
  const npv = (q: number) => {
    let v = -investment;
    for (let y = 1; y <= T.years; y++) v += (revenue * deg(y) - operating) / Math.pow(1 + q, y);
    return v;
  };
  if (npv(0) <= 0) return null;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (npv(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** typischer Monatsverlauf in Deutschland (Anteil am Jahresertrag), wenn PVGIS keine Monatswerte liefert */
const MONTH_SHARE = [0.026, 0.046, 0.083, 0.114, 0.134, 0.134, 0.134, 0.119, 0.093, 0.062, 0.031, 0.021];

/** Ertrag je Monat (kWh) der Belegung: PVGIS-Monatswerte je Ausrichtung, auf den Jahresertrag nach Verschattung skaliert */
export function monthlyYield(r: SolarResult, yields: SolarYieldResponse | null, racking: SolarRacking): number[] | null {
  if (r.kwhYear === null) return null;
  const table = new Map((yields?.yields ?? []).map((y) => [`${y.tilt},${y.azimuth}`, y.monthly]));
  const out = new Array<number>(12).fill(0);
  for (const u of r.used) {
    const kwhYear = u.kwp * (u.face.kwh ?? 0);
    const profile = profileOf(u.face, racking, table);
    for (let m = 0; m < 12; m++) out[m]! += kwhYear * profile[m]!;
  }
  return out;
}

function profileOf(f: RoofFace, racking: SolarRacking, table: Map<string, number[]>): number[] {
  const acc = new Array<number>(12).fill(0);
  for (const o of panelOrientations(f, racking)) {
    const r = roundOrientation(o.tilt, o.azimuth);
    const m = table.get(`${r.tilt},${r.azimuth}`);
    const sum = m?.reduce((s, x) => s + x, 0) ?? 0;
    const share = m && m.length === 12 && sum > 0 ? m.map((x) => x / sum) : MONTH_SHARE.map((x) => x / MONTH_SHARE.reduce((s, y) => s + y, 0));
    for (let i = 0; i < 12; i++) acc[i]! += o.weight * share[i]!;
  }
  return acc;
}
