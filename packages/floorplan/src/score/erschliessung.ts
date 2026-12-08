/**
 * Erschließungsbilanz (Nutzer 03.11.2026: „VF des Laubengangs mit der des Treppenraumes abgleichen und die
 * Kosteneinsparung durch einen Kern weniger berücksichtigen“). The area of cores and galleries is already part of WF/BGF
 * (s_eff, saturated on most plates); this adds their construction cost per storey that the area does not show: a
 * notwendiger Treppenraum (stairs, walls, smoke vent, doors) and a lift stop per core, a gallery per m² (cantilevered
 * slab, parapet, drainage). Cost per m² WF of the storey; scoreVariant reduces S by up to ERSCHL_WEIGHT between
 * ERSCHL_COST_LO and ERSCHL_COST_HI. [ANNAHME BKG-H, Kostenkennwerte 2026 grob, vom Büro zu kalibrieren]
 */
import type { FloorPlan, Polygon, Rect } from '@/model';
import { pointInPolygon } from '@/geom';
import { stairAccess } from '@/core';

/** FloorMetrics.reportOnly key: Erschließungskosten je Geschoss in € je m² WF. */
export const ERSCHL_COST_KEY = 'erschlKostenProM2WF';
/**
 * Nutzer 06.11.2026: „Eine offene bzw. ungedämmte Erschließung ist a) günstiger im Bau und b) günstiger im Unterhalt.“
 * Cost of the access per storey = construction + operation over ERSCHL_OPS_YEARS, by area: a heated, enclosed
 * Treppenraum / Flur (inside the thermal envelope: KG 300/400 at the rate of the building, heating, cleaning,
 * maintenance) against an open gallery or an open stair (cantilevered slab, parapet, drainage; cleaning, winter service).
 * [ANNAHME BKG-H, Kostenkennwerte 2026 grob, vom Büro zu kalibrieren]
 */
/** Beheizte Erschließung, Bau je m² BGF(R) (€). */
export const HEATED_BUILD_PER_M2 = 2_800;
/** Beheizte Erschließung, Unterhalt je m² und Jahr (€: Heizung, Reinigung, Wartung, Rücklage). */
export const HEATED_OPS_PER_M2_YEAR = 25;
/** Offene Erschließung (Laubengang, offene Treppe), Bau je m² (€). */
export const OPEN_BUILD_PER_M2 = 1_000;
/** Offene Erschließung, Unterhalt je m² und Jahr (€: Reinigung, Winterdienst, Rücklage). */
export const OPEN_OPS_PER_M2_YEAR = 6;
/** Betrachtungszeitraum Unterhalt (Jahre). */
export const ERSCHL_OPS_YEARS = 30;
/** Aufzug je Haltestelle (€, anteilige Anlage, inkl. Wartung) [ANNAHME BKG-H]. */
export const LIFT_COST_PER_STOREY = 30_000;
/** RFC 024 L3: Sicherheitstreppenraum mit Druckbelüftung (Vorraum, Überdruckanlage) je Kern und Geschoss: Bau (€) und
 *  Wartung (€/a) [ANNAHME BKG-H] – only for enclosed stairs that are the only stair of their units. */
export const SAFETY_STAIR_BUILD_PER_STOREY = 15_000;
export const SAFETY_STAIR_OPS_PER_STOREY_YEAR = 400;
/** Below this cost per m² WF no deduction, above ERSCHL_COST_HI the full one (Bau + 30 Jahre Unterhalt). */
export const ERSCHL_COST_LO = 250;
export const ERSCHL_COST_HI = 900;
/** Largest share of S taken off for an expensive access. */
export const ERSCHL_WEIGHT = 0.08;

const HEATED_PER_M2 = HEATED_BUILD_PER_M2 + ERSCHL_OPS_YEARS * HEATED_OPS_PER_M2_YEAR;
const OPEN_PER_M2 = OPEN_BUILD_PER_M2 + ERSCHL_OPS_YEARS * OPEN_OPS_PER_M2_YEAR;
const areaM2 = (r: Rect): number => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
/** A core outside the thermal envelope: open stair, Laubengang stair, or a stair tower in front of the gallery (RFC 023). */
function openCore(k: FloorPlan['cores'][number], outline: Polygon | undefined): boolean {
  const kind = k.placement.baustein.kind;
  // the stair of a Laubengang house is open / unheated (outside the thermal envelope, Nutzer 06.11.2026: „offene bzw.
  // ungedämmte Erschließung“)
  if (kind === 'stairOutside' || kind === 'stairOutside1' || kind === 'liftOutside' || kind === 'stairLaubengang' || kind === 'stairLaubengang+liftOutside' || kind === 'stairLaubengang+lift') return true;
  if (!outline) return false;
  const r = k.placement.rect;
  const c = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  return !pointInPolygon(c, outline);
}

/** Access cost of one storey (€): heated cores/corridors and open galleries/stairs by area, lifts per stop. */
export function erschliessungKosten(floor: Pick<FloorPlan, 'cores' | 'circulation'> & { outline?: Polygon }, o: { escapeBuilt?: boolean } = {}): number {
  let c = 0;
  if (o.escapeBuilt && floor.outline) {
    const outline = floor.outline;
    const inside = (p: { x: number; y: number }) => pointInPolygon(p, outline);
    for (const k of floor.cores) {
      if (openCore(k, outline)) continue;
      const L = k.landing;
      const a = stairAccess({ x: (L.x0 + L.x1) / 2, y: (L.y0 + L.y1) / 2 }, floor.circulation, floor.cores, inside);
      if (a.stairs < 2 && !a.viaOpenAir) c += SAFETY_STAIR_BUILD_PER_STOREY + ERSCHL_OPS_YEARS * SAFETY_STAIR_OPS_PER_STOREY_YEAR;
    }
  }
  const coreIds = new Set<string>();
  for (const k of floor.cores) {
    coreIds.add(k.id);
    const open = openCore(k, floor.outline);
    // the landing is counted with the core (LANDING spaces of the core are skipped below)
    c += areaM2(k.placement.rect) * (open ? OPEN_PER_M2 : HEATED_PER_M2) + (k.liftRect ? LIFT_COST_PER_STOREY : 0);
  }
  for (const s of floor.circulation) {
    if (s.kind === 'LANDING' && coreIds.has(s.coreId)) {
      const k = floor.cores.find((x) => x.id === s.coreId);
      const r = k?.placement.rect;
      // landing extension beyond the core rect (RFC 022 connector) counts as heated circulation
      if (r && s.rect.x0 >= r.x0 && s.rect.x1 <= r.x1 && s.rect.y0 >= r.y0 && s.rect.y1 <= r.y1) continue;
    }
    c += areaM2(s.rect) * (s.kind === 'GALLERY' ? OPEN_PER_M2 : HEATED_PER_M2);
  }
  return c;
}

/** RFC 019 s_erschl: 1 up to ERSCHL_COST_LO € per m² WF, linear to 0 at ERSCHL_COST_HI (part of the group `wirtschaft`). */
export function sErschliessung(costPerM2: number | undefined): number {
  if (costPerM2 === undefined || !(costPerM2 > 0)) return 1;
  return 1 - Math.min(1, Math.max(0, (costPerM2 - ERSCHL_COST_LO) / (ERSCHL_COST_HI - ERSCHL_COST_LO)));
}

/** Factor on S for the access cost per m² WF (1 – ERSCHL_WEIGHT … 1); before RFC 019, kept for comparison. */
export function erschliessungFactor(costPerM2: number | undefined): number {
  return 1 - ERSCHL_WEIGHT * (1 - sErschliessung(costPerM2));
}
