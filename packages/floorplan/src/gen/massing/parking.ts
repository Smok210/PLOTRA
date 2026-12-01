/**
 * Stellplätze einer Masse geometrisch abbilden (RFC 026 §7, Nutzerauftrag 06.11.2026): Bedarf nach Satzung
 * (site/parking.ts) → ebenerdige Stellplatzreihen auf der Freifläche oder Tiefgarage unter den Baukörpern.
 *
 * Maße (SächsGarStellplVO § 4 / GaStellV § 4, research/stellplatzschluessel.json `geometry`): Stellplatz 2,50 × 5,00 m
 * (beidseitig begrenzt), Fahrgasse bei 90° SN 5,50 m / BY 6,00 m (Modul doppelt 15,5 bzw. 16 m), Rampe 3,50 m breit
 * (ANNAHME: gerade, mit Gegenverkehr-Reserve; Mindestbreite 2,75 m), Neigung ≤ 15 % ⇒ ≈ 20 m Länge inkl. Übergängen bei
 * 3,0 m Geschosshöhe. Abzug 10 % je Ebene für Treppen, Technik und Stützen. § 19 Abs. 4 BauNVO: Stellplätze und Tiefgarage zählen zur Überschreitung der Grundfläche
 * (+ grzOverrun, höchstens GRZ 0,8).
 * Automatik: bis 12 Plätze ebenerdig; sonst ebenerdig, wenn alle Plätze auf höchstens 35 % der Freifläche passen,
 * § 19 Abs. 4 reicht und das Haus nicht dicht ist (> 25 Plätze bei ≥ 4 Geschossen ⇒ Tiefgarage); sonst Tiefgarage
 * (1–3 Ebenen); was dann noch fehlt, ist ein roter Befund.
 */
import type { MassingBuilding, ParkingLayout, PlanningLaw, SiteModel, XY } from '@/model';
import { stateLaw } from '@/core';
import { absArea, intersect, offset, pointInRing, rotate, sumArea, union, PARKING_PLANNING, type ParkingDemand } from '@/site';

export const STALL_W = 2.5;
export const STALL_L = 5.0;
export const AISLE = 6.0;
/** Fahrgasse 90° für 2,50 m breite Stellplätze je Land */
/** Fahrgasse bei Senkrechtaufstellung (2,50 m breite Plätze) aus dem Landesprofil (parkingFahrgassen); ohne eigenes Profil nach M-GarVO. */
export const aisleFor = (state: string): number => stateLaw(state).aisle90M;
export const RAMP_W = 3.5;
export const RAMP_L = 20;
/** Kostenkennwerte (ANNAHME, research/stellplatzschluessel.json `planning`) */
export const COST_TG_PER_SPACE = PARKING_PLANNING.tgCostEurPerSpace;
export const COST_SURFACE_PER_SPACE = PARKING_PLANNING.surfaceCostEurPerSpace;
const G = 0.5;
/** Abstand Stellplätze zu Gebäuden (Wege, Fenster) und zur Grenze (Pflanzstreifen), ANNAHME */
const BUILDING_GAP = 3;
const EDGE_GAP = 1;
const MAX_OPEN_SHARE = 0.35;
/** Automatik (ANNAHME, Büropraxis): bis 12 Plätze immer ebenerdig; über 25 Plätzen ab 4 Geschossen Tiefgarage */
export const SURFACE_ALWAYS_UPTO = 12;
export const SURFACE_MAX_DENSE = 25;

export interface ParkingOptions {
  mode?: 'auto' | 'ebenerdig' | 'tiefgarage';
  /** Tiefgarage von Hand verschoben (m) */
  garageOffset?: XY;
}

/** Zufahrt höchstens so weit von der Straße (ANNAHME, sonst Fahrweg ≥ 2,75 m nötig, SächsGarStellplVO § 4 / GaStellV § 4) */
export const ACCESS_MAX_M = 15;

/**
 * Zufahrt und Fahrradraum ergänzen: Abstand des Rampenendes (bzw. der nächsten Fahrgasse) zur nächsten Straßenkante;
 * Fahrradplätze 1,5 m² netto × 1,3 (Gang), in der Tiefgarage, sonst als Fahrradraum im EG/Nebengebäude.
 */
export function finishParking(site: SiteModel, p: ParkingLayout): ParkingLayout {
  const streets = (site.streetEdges ?? []).map((i) => [site.boundary[i]!, site.boundary[(i + 1) % site.boundary.length]!] as const);
  const pts: XY[] = p.garage ? p.garage.ramp : p.surface.aisles.flat();
  let d = Infinity;
  for (const q of pts) for (const [a, b] of streets) d = Math.min(d, distPS(q, a, b));
  const access = pts.length && streets.length ? { distanceM: Math.round(d * 10) / 10, ok: d <= ACCESS_MAX_M } : undefined;
  const notes = p.notes_de.filter((n) => !n.startsWith('Zufahrt'));
  if (access) notes.push(access.ok ? `Zufahrt ${access.distanceM.toLocaleString('de-DE')} m von der Straße.` : `Zufahrt ${access.distanceM.toLocaleString('de-DE')} m von der Straße – Fahrweg ≥ 2,75 m über das Grundstück nötig.`);
  else if (p.provided && !streets.length) notes.push('Zufahrt: keine Straßenkante – im Lageplan festlegen.');
  const bikes = p.required.bike;
  const bikeRoom = bikes ? { count: bikes, areaM2: Math.round(bikes * PARKING_PLANNING.bikeM2PerSpace * 1.3), where_de: p.garage ? 'in der Tiefgarage' : 'Fahrradraum im EG bzw. Nebengebäude' } : undefined;
  if (bikeRoom) notes.push(`${bikeRoom.count} Fahrradplätze ≈ ${bikeRoom.areaM2} m² ${bikeRoom.where_de}.`);
  return { ...p, access, bikeRoom, notes_de: notes };
}

function distPS(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function layoutParking(site: SiteModel, law: PlanningLaw, buildings: MassingBuilding[], demand: ParkingDemand, opt: ParkingOptions = {}): ParkingLayout {
  const p = finishParking(site, layoutParkingRaw(site, law, buildings, demand, opt));
  return opt.mode || opt.garageOffset ? { ...p, manual: { mode: opt.mode === 'auto' ? undefined : opt.mode, garageOffset: opt.garageOffset } } : p;
}

function layoutParkingRaw(site: SiteModel, law: PlanningLaw, buildings: MassingBuilding[], demand: ParkingDemand, opt: ParkingOptions): ParkingLayout {
  const mode = opt.mode ?? law.parkingMode?.value ?? 'auto';
  const A = absArea(site.boundary);
  const fps = union(buildings.flatMap((b) => b.volumes.map((v) => v.footprint)));
  const built = fps.reduce((a, r) => a + absArea(r), 0);
  const grz = law.grz.value;
  const cap19 = Math.min(grz * A * (1 + law.grzOverrun.value), Math.max(0.8, grz) * A);
  const extraAllowed = Math.max(0, cap19 - built);
  const theta = buildings[0]?.volumes[0]?.axisDeg ?? 0;
  const req = { car: demand.car, bike: demand.bike, accessible: demand.accessible, statute_de: demand.statute_de, steps_de: demand.steps_de };
  const notes: string[] = [];
  const empty = { stalls: [], aisles: [], count: 0, areaM2: 0 };
  if (demand.car <= 0) {
    return { required: req, mode: 'keine', provided: 0, surface: empty, garage: null, sealedExtraM2: 0, costEur: 0, notes_de: ['Kein Stellplatzbedarf.'] };
  }

  const surface = surfaceRows(site, fps, theta, demand.car, [], aisleFor(site.state));
  const openArea = Math.max(1, A - built);
  const storeys = Math.max(1, ...buildings.flatMap((b) => b.volumes.map((v) => v.storeys)));
  const dense = demand.car > SURFACE_MAX_DENSE && storeys >= 4;
  const surfaceFits = surface.count >= demand.car && surface.areaM2 <= extraAllowed + 0.5 && surface.areaM2 <= MAX_OPEN_SHARE * openArea && !dense;
  if (mode === 'ebenerdig' || (mode === 'auto' && (surfaceFits || (demand.car <= SURFACE_ALWAYS_UPTO && surface.count >= demand.car)))) {
    if (surface.count < demand.car) notes.push(`Nur ${surface.count} von ${demand.car} Stellplätzen passen ebenerdig auf die Freifläche.`);
    if (surface.areaM2 > extraAllowed + 0.5) notes.push(`§ 19 Abs. 4 BauNVO: Stellplatzfläche ${Math.round(surface.areaM2)} m² > zulässige Überschreitung ${Math.round(extraAllowed)} m².`);
    notes.push('Zufahrt von der Straße im Lageplan prüfen.');
    return { required: req, mode: 'ebenerdig', provided: surface.count, surface, garage: null, sealedExtraM2: surface.areaM2, costEur: surface.count * COST_SURFACE_PER_SPACE, notes_de: notes };
  }

  const tg0 = garage(site, fps, theta, demand.car, extraAllowed, aisleFor(site.state));
  const off = opt.garageOffset;
  const tg = tg0 && off ? shiftGarage(site, fps, tg0, off) : tg0;
  if (tg0 && off && tg && 'inside' in tg && !tg.inside) notes.push('Verschobene Tiefgarage ragt über das Grundstück hinaus.');
  if (!tg) {
    notes.push('Keine Tiefgarage möglich (Grundstück zu schmal für eine Fahrgasse mit zwei Stellplatzreihen).');
    return { required: req, mode: surface.count ? 'ebenerdig' : 'keine', provided: surface.count, surface, garage: null, sealedExtraM2: surface.areaM2, costEur: surface.count * COST_SURFACE_PER_SPACE, notes_de: notes };
  }
  let provided = tg.count;
  let surf = empty as ParkingLayout['surface'];
  if (provided < demand.car && mode === 'auto') {
    // Rest ebenerdig, soweit § 19 Abs. 4 reicht
    const rest = surfaceRows(site, fps.concat([tg.ring]).filter((r) => absArea(r) > 1), theta, demand.car - provided, [tg.ramp], aisleFor(site.state));
    if (rest.count && rest.areaM2 + tg.extraM2 <= extraAllowed + 0.5) {
      surf = rest;
      provided += rest.count;
    }
  }
  if (tg.extraM2 > extraAllowed + 0.5) notes.push(`§ 19 Abs. 4 BauNVO: Tiefgarage außerhalb der Gebäude ${Math.round(tg.extraM2)} m² > zulässige Überschreitung ${Math.round(extraAllowed)} m² – Festsetzung/Befreiung nötig.`);
  if (provided < demand.car) notes.push(`Es fehlen ${demand.car - provided} Stellplätze (Ablöse oder Mobilitätskonzept prüfen).`);
  notes.push(`Tiefgarage ${tg.levels} Ebene${tg.levels > 1 ? 'n' : ''}, ${tg.count} Stellplätze, Rampe ${RAMP_W.toLocaleString('de-DE')} × ${RAMP_L} m (≤ 15 %).`);
  return {
    required: req,
    mode: surf.count ? 'gemischt' : 'tiefgarage',
    provided,
    surface: surf,
    garage: { ring: tg.ring, levels: tg.levels, ramp: tg.ramp, count: tg.count, areaM2: tg.areaM2 },
    sealedExtraM2: tg.extraM2 + surf.areaM2,
    costEur: tg.count * COST_TG_PER_SPACE + surf.count * COST_SURFACE_PER_SPACE,
    notes_de: notes,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Ebenerdige Reihen: Raster 0,5 m im Rahmen der Gebäudeachse, Module doppelt (16 m) oder einfach (11 m)
// ---------------------------------------------------------------------------------------------------------------

function surfaceRows(site: SiteModel, obstacles: XY[][], theta: number, want: number, extraObstacles: XY[][] = [], aisle = AISLE): ParkingLayout['surface'] {
  let best: ParkingLayout['surface'] = { stalls: [], aisles: [], count: 0, areaM2: 0 };
  for (const th of [theta, theta + 90]) {
    const r = surfaceRowsAt(site, obstacles, th, want, extraObstacles, aisle);
    if (r.count > best.count || (r.count === best.count && r.areaM2 < best.areaM2)) best = r;
    if (best.count >= want) break;
  }
  return best;
}

function surfaceRowsAt(site: SiteModel, obstacles: XY[][], th: number, want: number, extraObstacles: XY[][], aisle: number): ParkingLayout['surface'] {
  const allowed = offset(site.boundary, -EDGE_GAP).filter((r) => absArea(r) > 1).map((r) => r.map((p) => rotate(p, -th)));
  const obst = obstacles.flatMap((r) => offset(r, BUILDING_GAP)).concat(extraObstacles).map((r) => r.map((p) => rotate(p, -th)));
  if (!allowed.length) return { stalls: [], aisles: [], count: 0, areaM2: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of allowed) for (const p of r) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const nx = Math.ceil((maxX - minX) / G), ny = Math.ceil((maxY - minY) / G);
  const free = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = { x: minX + (i + 0.5) * G, y: minY + (j + 0.5) * G };
    free[j * nx + i] = allowed.some((r) => pointInRing(p, r)) && !obst.some((r) => pointInRing(p, r)) ? 1 : 0;
  }
  const colFree = (i: number, j0: number, h: number) => {
    for (let j = j0; j < j0 + h; j++) if (!free[j * nx + i]) return false;
    return true;
  };
  const runs = (j0: number, h: number): [number, number][] => {
    const out: [number, number][] = [];
    let s = -1;
    for (let i = 0; i <= nx; i++) {
      const f = i < nx && j0 + h <= ny && colFree(i, j0, h);
      if (f && s < 0) s = i;
      if (!f && s >= 0) { out.push([s, i]); s = -1; }
    }
    return out;
  };
  const sw = Math.round(STALL_W / G), sl = Math.round(STALL_L / G), ai = Math.round(aisle / G);
  const stalls: XY[][] = [], aisles: XY[][] = [];
  let count = 0;
  const rect = (x0: number, y0: number, x1: number, y1: number): XY[] =>
    [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map((p) => rotate({ x: minX + p.x * G, y: minY + p.y * G }, th));
  let j = 0;
  while (j < ny && count < want) {
    const dbl = runs(j, 2 * sl + ai).filter(([a, b]) => b - a >= 2 * sw);
    const sgl = dbl.length ? [] : runs(j, sl + ai).filter(([a, b]) => b - a >= 2 * sw);
    const use = dbl.length ? dbl : sgl;
    if (!use.length) { j++; continue; }
    const rows = dbl.length ? 2 : 1;
    for (const [a, b] of use) {
      const n = Math.floor((b - a) / sw);
      const x0 = a + Math.floor(((b - a) - n * sw) / 2);
      let placedHere = 0;
      for (let k = 0; k < n && count < want; k++) {
        for (let row = 0; row < rows && count < want; row++) {
          const y0 = row === 0 ? j : j + sl + ai;
          stalls.push(rect(x0 + k * sw, y0, x0 + (k + 1) * sw, y0 + sl));
          count++;
          placedHere = k + 1;
        }
      }
      if (placedHere) aisles.push(rect(x0, j + sl, x0 + placedHere * sw, j + sl + ai));
      if (count >= want) break;
    }
    j += rows === 2 ? 2 * sl + ai : sl + ai;
  }
  const areaM2 = stalls.length * STALL_W * STALL_L + aisles.reduce((a, r) => a + absArea(r), 0);
  return { stalls, aisles, count, areaM2 };
}

// ---------------------------------------------------------------------------------------------------------------
// Tiefgarage: Rechteck im Rahmen der Gebäudeachse, Module 16 m tief, mittig unter dem größten Baukörper
// ---------------------------------------------------------------------------------------------------------------

function garage(site: SiteModel, fps: XY[][], theta: number, want: number, extraAllowed: number, aisle = AISLE): { ring: XY[]; ramp: XY[]; levels: number; count: number; areaM2: number; extraM2: number } | null {
  const inner = offset(site.boundary, -0.5).filter((r) => absArea(r) > 1);
  if (!inner.length || !fps.length) return null;
  const main = [...fps].sort((a, b) => absArea(b) - absArea(a))[0] as XY[];
  const loc = (p: XY) => rotate(p, -theta);
  const m = main.map(loc);
  const cx = (Math.min(...m.map((p) => p.x)) + Math.max(...m.map((p) => p.x))) / 2;
  const cy = (Math.min(...m.map((p) => p.y)) + Math.max(...m.map((p) => p.y))) / 2;
  const innerL = inner.map((r) => r.map(loc));
  const inside = (r: XY[]) => r.every((p) => innerL.some((q) => pointInRing(p, q)));
  const mod = 2 * STALL_L + aisle;
  type Cand = { ring: XY[]; ramp: XY[]; levels: number; count: number; areaM2: number; extraM2: number; score: number };
  let best: Cand | null = null;
  for (const depthMods of [1, 2, 3]) {
    const D = depthMods * mod;
    for (const levels of [1, 2, 3]) {
      // Länge: so kurz wie möglich, so lang wie nötig (je Stellplatzpaar 2,5 m)
      const perLevelNeed = Math.ceil(want / levels / 0.9);
      const Lneed = Math.max(4 * STALL_W, Math.ceil(perLevelNeed / (2 * depthMods)) * STALL_W);
      let found = 0;
      for (let L = Lneed + 2 * STALL_W; L >= 4 * STALL_W && found < 3; L -= STALL_W) {
        let placed: XY[] | null = null;
        for (const dy of [0, -D / 4, D / 4, -D / 2, D / 2]) for (const dx of [0, -L / 4, L / 4, -L / 2, L / 2]) {
          if (placed) break;
          const r = [
            { x: cx - L / 2 + dx, y: cy - D / 2 + dy }, { x: cx + L / 2 + dx, y: cy - D / 2 + dy },
            { x: cx + L / 2 + dx, y: cy + D / 2 + dy }, { x: cx - L / 2 + dx, y: cy + D / 2 + dy },
          ];
          if (inside(r)) placed = r;
        }
        if (!placed) continue;
        const count = Math.floor((L / STALL_W) * 2 * depthMods * 0.9) * levels;
        const ring = placed.map((p) => rotate(p, theta));
        const area = L * D;
        const under = fps.reduce((a, f) => a + sumArea(intersect(ring, f)), 0);
        // Rampe an der Stirnseite, die einer Straßenkante am nächsten liegt (außerhalb, sonst in der Garage)
        const ramp = rampFor(site, placed, theta, inside);
        const rampArea = RAMP_W * RAMP_L;
        const extraM2 = Math.max(0, area - under) + (ramp.outside ? rampArea : 0);
        const got = ramp.outside ? count : Math.max(0, count - Math.ceil(rampArea / 25));
        const okArea = extraM2 <= extraAllowed + 0.5;
        const score = Math.min(got, want) * 10 - (got > want ? (got - want) * 2 : 0) - (okArea ? 0 : 400) - levels * 8 - extraM2 / 50;
        const c: Cand = { ring, ramp: ramp.ring, levels, count: got, areaM2: area * levels, extraM2, score };
        if (!best || c.score > best.score) best = c;
        found++;
      }
    }
  }
  if (!best) return null;
  const { score: _s, ...out } = best;
  void _s;
  return out;
}

function shiftGarage(site: SiteModel, fps: XY[][], g: NonNullable<ReturnType<typeof garage>>, off: XY): NonNullable<ReturnType<typeof garage>> & { inside: boolean } {
  const mv = (r: XY[]) => r.map((p) => ({ x: p.x + off.x, y: p.y + off.y }));
  const ring = mv(g.ring), ramp = mv(g.ramp);
  const inner = offset(site.boundary, -0.5).filter((r) => absArea(r) > 1);
  const inside = ring.every((p) => inner.some((q) => pointInRing(p, q)));
  const area = absArea(ring);
  const under = fps.reduce((a, f) => a + sumArea(intersect(ring, f)), 0);
  const rampOut = sumArea(intersect(ramp, site.boundary)) - fps.reduce((a, f) => a + sumArea(intersect(ramp, f)), 0);
  return { ...g, ring, ramp, extraM2: Math.max(0, area - under) + Math.max(0, rampOut), inside };
}

function rampFor(site: SiteModel, tgLocal: XY[], theta: number, inside: (r: XY[]) => boolean): { ring: XY[]; outside: boolean } {
  const [p0, p1, , p3] = tgLocal as [XY, XY, XY, XY];
  const yMid = (p0.y + p3.y) / 2;
  const street = (site.streetEdges ?? []).map((i) => {
    const a = site.boundary[i]!, b = site.boundary[(i + 1) % site.boundary.length]!;
    return rotate({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, -theta);
  });
  const target = street[0] ?? { x: p1.x + 100, y: yMid };
  const ends = [
    { r: [{ x: p1.x, y: yMid - RAMP_W / 2 }, { x: p1.x + RAMP_L, y: yMid - RAMP_W / 2 }, { x: p1.x + RAMP_L, y: yMid + RAMP_W / 2 }, { x: p1.x, y: yMid + RAMP_W / 2 }], at: { x: p1.x, y: yMid } },
    { r: [{ x: p0.x - RAMP_L, y: yMid - RAMP_W / 2 }, { x: p0.x, y: yMid - RAMP_W / 2 }, { x: p0.x, y: yMid + RAMP_W / 2 }, { x: p0.x - RAMP_L, y: yMid + RAMP_W / 2 }], at: { x: p0.x, y: yMid } },
  ].sort((a, b) => Math.hypot(a.at.x - target.x, a.at.y - target.y) - Math.hypot(b.at.x - target.x, b.at.y - target.y));
  for (const e of ends) if (inside(e.r)) return { ring: e.r.map((p) => rotate(p, theta)), outside: true };
  // Rampe innen entlang der Stirnseite
  const e = ends[0]!;
  const sgn = e.at.x === p1.x ? -1 : 1;
  const r = [{ x: e.at.x, y: yMid - RAMP_W / 2 }, { x: e.at.x + sgn * RAMP_L, y: yMid - RAMP_W / 2 }, { x: e.at.x + sgn * RAMP_L, y: yMid + RAMP_W / 2 }, { x: e.at.x, y: yMid + RAMP_W / 2 }];
  return { ring: r.map((p) => rotate(p, theta)), outside: false };
}
