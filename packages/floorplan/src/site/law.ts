/**
 * Baurecht (RFC 026, Auftrag §5): Vorbelegung je Grundstück. Reihenfolge der Quellen: Daten (B-Plan-Fixture,
 * Dienste) → abgeleitet (§ 34 aus der Umgebung) → Annahme (BauNVO § 17 Orientierungswerte, Landesrecht). Jede Zahl
 * trägt ihre Quelle und ist in der UI überschreibbar.
 */
import type { ContextBuilding, ContextFigures, LandUse, PlanningLaw, SiteModel, Sourced, ValueSource, XY } from '@/model';
import { absArea, centroid, intersect, pointInRing, sumArea } from './metric';
import { stateLaw } from '@/core';
import { setbackRuleFor } from './setbacks';
import { parkingStatuteDefault, STATE_PARKING, statuteFor } from './parking';

const ANNAHME = (label: string): ValueSource => ({ origin: 'annahme', label_de: `ANNAHME: ${label}` });
const S = <T>(value: T, source: ValueSource): Sourced<T> => ({ value, source });

/** Orientierungswerte für Obergrenzen, § 17 BauNVO (Fassung 2021). */
export const BAUNVO17: Record<LandUse, { grz: number; gfz: number | null }> = {
  WS: { grz: 0.2, gfz: 0.4 },
  WR: { grz: 0.4, gfz: 1.2 },
  WA: { grz: 0.4, gfz: 1.2 },
  WB: { grz: 0.6, gfz: 1.6 },
  MD: { grz: 0.6, gfz: 1.2 },
  MI: { grz: 0.6, gfz: 1.2 },
  MU: { grz: 0.8, gfz: 3.0 },
  MK: { grz: 1.0, gfz: 3.0 },
  GE: { grz: 0.8, gfz: 2.4 },
  SO: { grz: 0.8, gfz: 2.4 },
};
export const LAND_USE_LABEL_DE: Record<LandUse, string> = {
  WS: 'Kleinsiedlungsgebiet', WR: 'Reines Wohngebiet', WA: 'Allgemeines Wohngebiet', WB: 'Besonderes Wohngebiet',
  MD: 'Dorfgebiet', MI: 'Mischgebiet', MU: 'Urbanes Gebiet', MK: 'Kerngebiet', GE: 'Gewerbegebiet', SO: 'Sondergebiet',
};

/** Stellplatzschlüssel je Gemeinde (research/landesrecht-sachsen-bayern.md §24). */
export function parkingKey(state: SiteModel['state'], municipality?: string): Sourced<number> {
  // Pauschalwert je WE (Rückfall und Anzeige); der genaue Bedarf kommt aus parkingDemand (Satzung nach Größe/Förderung)
  const st = statuteFor(state, municipality);
  if (st) {
    const t = st.car.tiers;
    const v = t[t.length - 1]?.perUnit ?? 1;
    return S(v, { origin: st.confidence === 'niedrig' ? 'annahme' : 'daten', label_de: `${st.statute} ${st.name}, ${st.ref} (WE ${v.toLocaleString('de-DE')}${t.length > 1 ? ', gestaffelt' : ''})` });
  }
  const r = STATE_PARKING[state];
  // Recht ohne eigene Zahl (MBO: örtliche Bauvorschrift): begründeter Planungswert aus dem Profil, als ANNAHME ausgewiesen
  const assumed = stateLaw(state).parking;
  if (!r && assumed.assumedCarPerUnit != null) return S(assumed.assumedCarPerUnit, ANNAHME(`${assumed.assumption_de} (${assumed.ref})`));
  if (r?.defaultCarPerUnit == null) return S(0, { origin: 'annahme', label_de: `${r?.ref ?? 'Landesrecht'} – Satzung prüfen` });
  return S(r.defaultCarPerUnit, ANNAHME(`${r.ref}`));
}

/**
 * Faktische Bauflucht an den Straßenkanten (§ 34 BauGB, Nutzer 06.11.2026: Baukörper nicht automatisch bis an den
 * Grundstücksrand): Abstand der Nachbargebäude zur Straßenlinie (Verlängerung der Straßenkante, ± 60 m), Median.
 */
export function frontLineM(site: SiteModel): { m: number; n: number } | null {
  const ds: number[] = [];
  const B = site.boundary;
  for (const i of site.streetEdges ?? []) {
    const a = B[i] as XY, b = B[(i + 1) % B.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 5) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    // CCW-Ring: innen = links der Kante
    // nur Nachbarn an derselben Straße: in Verlängerung der Kante (± 40 m), mit einer zur Straße parallelen Fassade
    // (≤ 15°) nahe der Straßenlinie; Gebäude um die Ecke oder in zweiter Reihe zählen nicht
    for (const g of site.buildings) {
      if (g.onSite || absArea(g.footprint) < 50) continue;
      const c = centroid(g.footprint);
      const t = (c.x - a.x) * ux + (c.y - a.y) * uy;
      if (t < -40 || t > len + 40) continue;
      let best = Infinity;
      const F = g.footprint;
      for (let k = 0; k < F.length; k++) {
        const p = F[k] as XY, q = F[(k + 1) % F.length] as XY;
        const fl = Math.hypot(q.x - p.x, q.y - p.y);
        if (fl < 4) continue;
        const cos = Math.abs(((q.x - p.x) * ux + (q.y - p.y) * uy) / fl);
        if (cos < Math.cos((15 * Math.PI) / 180)) continue;
        const dp = -(p.x - a.x) * uy + (p.y - a.y) * ux, dq = -(q.x - a.x) * uy + (q.y - a.y) * ux;
        const dd = (dp + dq) / 2;
        if (dd >= -1 && dd <= 12) best = Math.min(best, dd);
      }
      if (Number.isFinite(best)) ds.push(Math.max(0, best));
    }
  }
  if (ds.length < 2) return null;
  ds.sort((x, y) => x - y);
  return { m: median(ds), n: ds.length };
}

/**
 * Vorzone zur Straße (Nutzer 06.11.2026: „Bauflucht folgen“): faktische Bauflucht der Nachbarn, auch unter 3 m bis 0 m
 * (Blockrand an der Straßenkante); ohne auswertbare Nachbarn 3 m (ANNAHME).
 */
export function frontSetbackDefault(site: SiteModel): Sourced<number> {
  const fl = frontLineM(site);
  if (!(site.streetEdges ?? []).length) return S(3, ANNAHME('keine Straßenkante – Vorzone 3 m'));
  if (fl) {
    const m = round1(Math.round(fl.m / 0.25) * 0.25);
    return S(m, { origin: 'abgeleitet', label_de: `§ 34 BauGB: faktische Bauflucht, Median von ${fl.n} Nachbargebäuden${m < 0.5 ? ' – Nachbarn stehen an der Straßenkante' : ''}` });
  }
  return S(3, ANNAHME('Vorzone 3 m zur Straße (keine Nachbarn zur Bauflucht)'));
}

/** Startwerte ohne Plandaten: § 34 ⇒ Werte aus der Umgebung, sonst WA nach § 17 BauNVO. */
export function lawDefaults(site: SiteModel, fig: ContextFigures | null, partial?: Partial<PlanningLaw>): PlanningLaw {
  const rule = setbackRuleFor(site.state);
  const lt = stateLaw(site.state);
  const use: LandUse = partial?.landUse?.value ?? 'WA';
  const o = BAUNVO17[use];
  const is34 = (partial?.basis?.value ?? 'innenbereich') === 'innenbereich';
  const from34 = is34 && fig && fig.buildingCount >= 3;
  const deriv = (label: string): ValueSource => ({ origin: 'abgeleitet', label_de: `§ 34 BauGB: ${label} (Umkreis ${fig?.radiusM ?? 0} m)` });
  const storeys34 = from34 && fig.storeysFrame ? Math.max(2, Math.round(fig.storeysFrame)) : null;
  const s85 = fig?.storeysFrame?.toFixed(1);
  const law: PlanningLaw = {
    basis: S('innenbereich', ANNAHME('keine B-Plan-Daten gefunden ⇒ Innenbereich § 34 BauGB')),
    landUse: S(use, ANNAHME(`${LAND_USE_LABEL_DE[use]} (Wohnnutzung)`)),
    housingShare: S(1, ANNAHME('reines Wohnen')),
    // § 34: das Maß folgt dem Rahmen der Umgebung; § 17 BauNVO gilt nur für B-Pläne (Nutzer 06.11.2026: Blockrand
    // in der Leipziger Vorstadt) – nur auf 0,8 begrenzt (Kappungsgrenze § 19 Abs. 4 als Plausibilität)
    grz: from34 && fig.grzApprox != null
      ? S(round2(clamp(fig.grzApprox, 0.25, 0.8)), deriv(`GRZ der Nachbarflurstücke (75 %)${fig.grzApprox > o.grz ? `, über dem § 17-Orientierungswert ${use} (${o.grz})` : ''}`))
      : S(o.grz, ANNAHME(`§ 17 BauNVO Orientierungswert ${use}`)),
    grzOverrun: S(0.5, { origin: 'annahme', label_de: '§ 19 Abs. 4 BauNVO: +50 % für Nebenanlagen/TG, höchstens GRZ 0,8' }),
    gfz: from34 && fig.gfzApprox != null
      ? S(round2(Math.max(fig.gfzApprox, 0.6)), deriv('GFZ der Nachbarflurstücke (75 %)'))
      : S(o.gfz, ANNAHME(`§ 17 BauNVO Orientierungswert ${use}`)),
    storeysMax: storeys34 != null
      ? S(storeys34, deriv(`Rahmen der Geschosszahl, 85 %-Wert (${s85})`))
      : S(5, ANNAHME('5 Vollgeschosse')),
    eavesMaxM: from34 && fig.eavesFrameM != null
      ? S(round1(fig.eavesFrameM + 1), deriv('Rahmen der Traufhöhen (85 %) + 1 m'))
      : S(null, ANNAHME('keine Traufhöhe festgesetzt')),
    heightMaxM: from34 && fig.heightFrameM != null
      ? S(round1(fig.heightFrameM + 1), deriv('Rahmen der Gebäudehöhen (85 %) + 1 m'))
      : S(null, ANNAHME('keine Gebäudehöhe festgesetzt')),
    buildingMode: S(from34 && fig.closedFrontage ? 'geschlossen' : 'offen',
      from34 ? deriv(fig.closedFrontage ? 'Grenzbebauung in der Umgebung' : 'Gebäude mit seitlichem Abstand') : ANNAHME('offene Bauweise')),
    buildingDepthM: S(from34 && fig.depthMedianM ? round1(Math.max(12, fig.depthMedianM + 2)) : null,
      from34 ? deriv('Bautiefe der Nachbarschaft + 2 m') : ANNAHME('keine Bebauungstiefe')),
    roofForm: S('flach', ANNAHME('Flachdach (Massenstudie)')),
    stackedTop: S(true, ANNAHME('Staffelgeschoss als Nicht-Vollgeschoss zulässig')),
    setbackFactor: S(rule.factor, { origin: 'daten', label_de: rule.ref }),
    setbackMinM: S(rule.minM, { origin: 'daten', label_de: rule.ref }),
    setbackDeviationM: S(0, ANNAHME(`keine Abweichung – Abstandsflächen bis zur Straßenmitte (${lt.texts.setbackStreetCentre}); darüber nur mit Abweichung (${lt.texts.deviation})`)),
    parkingPerUnit: parkingKey(site.state, site.municipality),
    parkingStatute: parkingStatuteDefault(site),
    subsidizedShare: S(0, ANNAHME('frei finanziert (Anteil gefördert 0 %)')),
    transitReduction: S(0, ANNAHME('kein ÖPNV-Abschlag')),
    parkingMode: S('auto', ANNAHME('automatisch: ebenerdig, wenn Platz und § 19 Abs. 4 reichen, sonst Tiefgarage')),
    frontSetbackM: frontSetbackDefault(site),
    playground: S(lt.playgroundStatutory, { origin: 'daten', label_de: lt.texts.playground }),
    greenShare: S(null, ANNAHME('keine Festsetzung')),
    landValueEurM2: S(null, ANNAHME('Bodenrichtwert unbekannt – BORIS prüfen')),
    notes_de: [],
  };
  return { ...law, ...(partial ?? {}) };
}

/**
 * § 34 BauGB: Rahmen der näheren Umgebung (Hauptgebäude ≥ 80 m² und ≥ 5 m hoch im Umkreis, ohne Bestand auf dem
 * Grundstück). Das Einfügen bemisst sich am Rahmen der vorhandenen Bebauung, nicht am Mittel ⇒ Vorschlag am oberen
 * Rand ohne Ausreißer (85 %-Wert). GRZ/GFZ je Nachbarflurstück (überbaute Fläche bzw. Geschossfläche / Flurstück),
 * 75 %-Wert über bebaute Flurstücke. Nur Vorschlag mit Begründung – die Bauaufsicht entscheidet.
 */
export function contextFigures(site: SiteModel, radiusM = 100): ContextFigures {
  const c = centroid(site.boundary);
  const circle: XY[] = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return { x: c.x + radiusM * Math.cos(a), y: c.y + radiusM * Math.sin(a) };
  });
  const near = site.buildings.filter((b) => !b.onSite && pointInRing(centroid(b.footprint), circle) && absArea(b.footprint) >= 80 && b.heightM >= 5);
  const reasons: string[] = [];
  if (!near.length) {
    return { radiusM, buildingCount: 0, eavesFrameM: null, heightFrameM: null, storeysFrame: null, depthMedianM: null, grzApprox: null, gfzApprox: null, closedFrontage: false, reasons_de: ['keine Hauptgebäude im Umkreis'] };
  }
  const storeysOf = (b: ContextBuilding) => b.storeys ?? Math.max(1, Math.round((b.eavesM ?? b.heightM) / 3.1));
  const eaves = near.map((b) => b.eavesM ?? b.heightM).sort((a, b) => a - b);
  const heights = near.map((b) => b.heightM).sort((a, b) => a - b);
  const storeys = near.map(storeysOf).sort((a, b) => a - b);
  const depths = near.map((b) => minWidth(b)).sort((a, b) => a - b);
  // GRZ/GFZ je bebautem Nachbarflurstück (Wohn-/Misch-/Gewerbeflächen), sonst grob über die Kreisfläche
  const grzs: number[] = [], gfzs: number[] = [];
  for (const p of site.parcelsAround ?? []) {
    if (!/wohn|misch|gewerbe|handel|besonderer/i.test(p.use ?? '') || !pointInRing(centroid(p.ring), circle) || p.areaM2 < 150) continue;
    let gr = 0, gf = 0;
    for (const b of near) {
      const a = sumArea(intersect(b.footprint, p.ring));
      gr += a;
      gf += a * storeysOf(b);
    }
    if (gr > 20) { grzs.push(gr / p.areaM2); gfzs.push(gf / p.areaM2); }
  }
  grzs.sort((a, b) => a - b);
  gfzs.sort((a, b) => a - b);
  let touching = 0;
  for (const b of near) if (near.some((o) => o !== b && touches(b, o))) touching++;
  const closed = touching / near.length >= 0.4;
  const e85 = quantile(eaves, 0.85), h85 = quantile(heights, 0.85), s85 = quantile(storeys, 0.85);
  reasons.push(`${near.length} Hauptgebäude im Umkreis von ${radiusM} m (≥ 80 m², ≥ 5 m)`);
  reasons.push(`Rahmen (85 %-Wert): ${s85.toFixed(1)} Geschosse, Traufe ${e85.toFixed(1)} m, Gebäudehöhe ${h85.toFixed(1)} m`);
  reasons.push(grzs.length ? `${grzs.length} bebaute Nachbarflurstücke: GRZ 75 % ${quantile(grzs, 0.75).toFixed(2)}, GFZ 75 % ${quantile(gfzs, 0.75).toFixed(2)}` : 'keine auswertbaren Nachbarflurstücke');
  reasons.push(closed ? 'überwiegend geschlossene Bauweise' : 'überwiegend offene Bauweise');
  return {
    radiusM,
    buildingCount: near.length,
    eavesFrameM: e85,
    heightFrameM: h85,
    storeysFrame: s85,
    depthMedianM: median(depths),
    grzApprox: grzs.length ? quantile(grzs, 0.75) : null,
    gfzApprox: gfzs.length ? quantile(gfzs, 0.75) : null,
    closedFrontage: closed,
    reasons_de: reasons,
  };
}

function touches(a: ContextBuilding, b: ContextBuilding): boolean {
  for (const p of a.footprint) for (let i = 0; i < b.footprint.length; i++) {
    const q = b.footprint[i] as XY, r = b.footprint[(i + 1) % b.footprint.length] as XY;
    if (distPointSeg(p, q, r) < 0.5) return true;
  }
  return false;
}
function distPointSeg(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** kleinste Ausdehnung des umschreibenden Rechtecks entlang der längsten Kante ≈ Bautiefe */
function minWidth(b: ContextBuilding): number {
  const r = b.footprint;
  let best = { len: 0, ux: 1, uy: 0 };
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XY, c = r[(i + 1) % r.length] as XY;
    const len = Math.hypot(c.x - a.x, c.y - a.y);
    if (len > best.len) best = { len, ux: (c.x - a.x) / len, uy: (c.y - a.y) / len };
  }
  let lo = Infinity, hi = -Infinity;
  for (const p of r) {
    const v = -best.uy * p.x + best.ux * p.y;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return hi - lo;
}
const median = (xs: number[]): number => quantile(xs, 0.5);
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return (sorted[lo] as number) + ((sorted[hi] as number) - (sorted[lo] as number)) * (i - lo);
}
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const round2 = (x: number): number => Math.round(x * 100) / 100;
const round1 = (x: number): number => Math.round(x * 10) / 10;
