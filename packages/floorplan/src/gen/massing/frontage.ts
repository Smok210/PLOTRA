/**
 * Randbebauung an der Bauflucht (Nutzer 06.11.2026: „Wurde ein Blockrand untersucht? Warum wurde nicht die Bauflucht
 * aufgenommen und/oder bis an die Grundstücksgrenze gebaut?“).
 *
 * Baukörper folgen den Straßenkanten des Grundstücks – auch schräg und polygonal, nicht nur im Rechteckraster:
 *  - Streifen der Tiefe D je Straßenkante, Vorderkante in der Bauflucht (Vorzone), über die Kantenenden verlängert und
 *    auf die bebaubare Fläche beschnitten; Ecken schließen sich so von selbst (Blockrandecke).
 *  - Zusammenhängende Folgen von Straßenkanten ⇒ Riegel (1), Winkel (2), U/Blockrand (≥ 3) an der Straße.
 *  - Geschlossene Bauweise (§ 22 Abs. 3 BauNVO bzw. § 34-Rahmen): an seitlichen Nachbargrenzen (die an eine Straßen-
 *    kante anschließen) wird ohne Abstandsfläche bis an die Grenze gebaut (§ 6 Abs. 1 S. 3 SächsBO / Art. 6 Abs. 1 S. 3
 *    BayBO; Brandwand nötig). Hintere Grenzen und offene Bauweise: Abstandsfläche auf dem eigenen Grundstück.
 *  - Nachbar-Abstandsflächen bleiben frei; GR/GF-Grenzen wie bei allen Massen (Prüfung in evaluateMassing).
 */
import type { MassingBuilding, MassingTypology, MassingVolume, PlanningLaw, SiteModel, XY } from '@/model';
import { absArea, ccw, intersect, offset, subtract, union } from '@/site';

export interface FrontageCandidate {
  typology: MassingTypology;
  edges: number[];
  buildings: MassingBuilding[];
}

/** Seitliche Nachbargrenzen: Nicht-Straßenkanten, die an eine Straßenkante anschließen. */
export function sideEdges(boundary: readonly XY[], streetEdges: readonly number[]): number[] {
  const n = boundary.length, st = new Set(streetEdges);
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (!st.has(i) && (st.has((i + n - 1) % n) || st.has((i + 1) % n))) out.push(i);
  return out;
}

/** Streifen entlang Kante a→b nach innen (CCW: links), von f bis f + D, am Anfang um `ext`, am Ende um `ext2` verlängert. */
function strip(a: XY, b: XY, f: number, D: number, ext: number, ext2 = ext): XY[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const nx = -uy, ny = ux;
  const a2 = { x: a.x - ux * ext, y: a.y - uy * ext }, b2 = { x: b.x + ux * ext2, y: b.y + uy * ext2 };
  return [
    { x: a2.x + nx * f, y: a2.y + ny * f }, { x: b2.x + nx * f, y: b2.y + ny * f },
    { x: b2.x + nx * (f + D), y: b2.y + ny * (f + D) }, { x: a2.x + nx * (f + D), y: a2.y + ny * (f + D) },
  ];
}

export function frontageCandidates(
  site: SiteModel, law: PlanningLaw, opt: { depthsM: number[]; storeys: number; storeyHeightM: number; stackedSetbackM: number; Teff: number; front: number; forbidden: XY[][]; minLengthM: number; grenz?: boolean },
): FrontageCandidate[] {
  const B = ccw(site.boundary);
  const n = B.length;
  const streets = (site.streetEdges ?? []).filter((i) => {
    const a = B[i]!, b = B[(i + 1) % n]!;
    return Math.hypot(b.x - a.x, b.y - a.y) >= 6;
  });
  if (!streets.length) return [];
  // Grenzbebauung nur bei geschlossener Bauweise und wenn gewünscht (zweiter Durchlauf ohne, falls ein Nachbar
  // zurückspringt und seine Abstandsfläche auf dem Grundstück liegt)
  const closed = law.buildingMode.value === 'geschlossen' && opt.grenz !== false;
  const sides = new Set(closed ? sideEdges(B, site.streetEdges ?? []) : []);
  // bebaubare Fläche: Grundstück − Vorzonen − Abstandsflächen-Streifen an Nachbargrenzen (außer Grenzbebauung) − Nachbar-AF
  const cuts: XY[][] = [];
  for (let i = 0; i < n; i++) {
    const a = B[i]!, b = B[(i + 1) % n]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.1) continue;
    if ((site.streetEdges ?? []).includes(i)) { if (opt.front > 0.01) cuts.push(strip(a, b, -1, opt.front + 1, 1)); }
    else if (!sides.has(i)) cuts.push(strip(a, b, -1, opt.Teff + 1, opt.Teff + 1));
  }
  // Nachbar-Abstandsflächen auf dem Grundstück, ohne Splitter < 1,5 m (LoD2/ALKIS-Versatz an Grenzwänden)
  const nbOnSite = opt.forbidden.flatMap((r) => intersect(r, B)).flatMap((r) => offset(r, -0.75)).flatMap((r) => offset(r, 0.75)).filter((r) => absArea(r) > 2);
  const nbUse = nbOnSite;
  let region = subtract(B, [...cuts, ...nbUse]).filter((r) => absArea(r) > 10);
  if (law.buildableArea?.value?.length) region = region.flatMap((r) => law.buildableArea!.value.flatMap((q) => intersect(r, q))).filter((r) => absArea(r) > 10);
  if (!region.length) return [];
  // Rückfall je Flügelende, wenn die Grenze nicht erreicht wird (Nachbar-AF auf dem Grundstück): Stirnwand mit eigener
  // Abstandsfläche – T zur Grenze und T zur Nachbar-Abstandsfläche (keine Überdeckung, Nutzer 06.11.2026)
  const openCuts = [...cuts];
  for (const i of sides) openCuts.push(strip(B[i]!, B[(i + 1) % n]!, -1, opt.Teff + 1, opt.Teff + 1));
  let regionOpen = subtract(B, [...openCuts, ...nbOnSite.flatMap((r) => offset(r, opt.Teff))]).filter((r) => absArea(r) > 10);
  if (law.buildableArea?.value?.length) regionOpen = regionOpen.flatMap((r) => law.buildableArea!.value.flatMap((q) => intersect(r, q))).filter((r) => absArea(r) > 10);
  const touches = (r: XY[], i: number) => {
    const p = B[i]!, q = B[(i + 1) % n]!;
    return r.some((a, k) => { const b = r[(k + 1) % r.length]!; return distPS(a, p, q) <= 0.2 && distPS(b, p, q) <= 0.2 && Math.hypot(b.x - a.x, b.y - a.y) > 1; });
  };

  // fast gerade aufeinanderfolgende Straßenkanten (Knick < 20°) zu einer Flucht zusammenfassen
  const dir = (i: number) => { const a = B[i]!, b = B[(i + 1) % n]!; return Math.atan2(b.y - a.y, b.x - a.x); };
  const bend = (i: number, j: number) => { let d = Math.abs(dir(i) - dir(j)) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; return (d * 180) / Math.PI; };
  // zusammenhängende Folgen von Straßenkanten (zyklisch)
  const st = new Set(streets);
  const runs: number[][] = [];
  const all = streets.length === n;
  for (const i of streets) {
    if (!all && st.has((i + n - 1) % n)) continue; // Anfang einer Folge
    const run = [i];
    let j = (i + 1) % n;
    while (st.has(j) && j !== i) { run.push(j); j = (j + 1) % n; }
    runs.push(run);
    if (all) break;
  }
  // je Folge: Fluchten = Gruppen fast gerader Kanten
  const fronts: { edges: number[]; a: XY; b: XY; first: number; last: number }[][] = runs.map((run) => {
    const groups: number[][] = [];
    for (const i of run) {
      const g = groups[groups.length - 1];
      if (g && bend(g[g.length - 1]!, i) < 20) g.push(i);
      else groups.push([i]);
    }
    return groups.map((g) => ({ edges: g, a: B[g[0]!]!, b: B[(g[g.length - 1]! + 1) % n]!, first: g[0]!, last: g[g.length - 1]! }));
  });
  const subsets: { edges: number[]; a: XY; b: XY; first: number; last: number }[][] = [];
  for (const fr of fronts) for (let s0 = 0; s0 < fr.length; s0++) for (let L = 1; L <= fr.length - s0; L++) subsets.push(fr.slice(s0, s0 + L));

  const out: FrontageCandidate[] = [];
  for (const D of opt.depthsM) {
    for (const frs of subsets) {
      const edges = frs.flatMap((f) => f.edges);
      const vols: MassingVolume[] = [];
      for (const fr of frs) {
        const { a, b } = fr;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 6) continue;
        // an seitlichen Grenzen (Grenzbebauung) bis an die Grenze verlängern, sonst nur bis knapp über die Ecke
        const extA = sides.has((fr.first + n - 1) % n) ? 80 : D + 2;
        const extB = sides.has((fr.last + 1) % n) ? 80 : D + 2;
        const s = strip(a, b, opt.front, D, extA, extB);
        const pick = (reg: XY[][]) => reg.flatMap((r) => intersect(s, r)).filter((r) => absArea(r) > 20).sort((p, q) => absArea(q) - absArea(p))[0];
        let fp = pick(region);
        const sideA = (fr.first + n - 1) % n, sideB = (fr.last + 1) % n;
        const missA = sides.has(sideA) && fp && !touches(fp, sideA), missB = sides.has(sideB) && fp && !touches(fp, sideB);
        if (missA || missB) fp = pick(regionOpen);
        if (!fp) continue;
        vols.push({
          id: `v${vols.length + 1}`, footprint: ccw(fp), axisDeg: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI, depthM: D,
          storeys: opt.storeys, storeyHeightM: opt.storeyHeightM, stackedSetbackM: opt.stackedSetbackM,
        });
      }
      if (!vols.length) continue;
      // Hof: nicht benachbarte Flügel halten 2 T Abstand (gegenüberliegende Abstandsflächen dürfen sich nicht überdecken,
      // § 6 Abs. 3 SächsBO / Art. 6 Abs. 3 BayBO) – der spätere Flügel wird gekürzt
      for (let j = 2; j < vols.length; j++) for (let i = 0; i <= j - 2; i++) {
        const keep = subtract(vols[j]!.footprint, offset(vols[i]!.footprint, 2 * opt.Teff)).filter((r) => absArea(r) > 20).sort((p, q) => absArea(q) - absArea(p))[0];
        if (keep) vols[j] = { ...vols[j]!, footprint: ccw(keep) };
      }
      const u = union(vols.map((v) => v.footprint));
      if (u.length !== 1) continue; // nicht zusammenhängend (z. B. Lücke an der Ecke)
      const longest = Math.max(...vols.map((v) => edgeLen(v.footprint)));
      if (longest < opt.minLengthM) continue;
      const k = vols.length;
      // geschlossene Bauweise mit ≥ 3 Straßenseiten: der Block schließt mit der Brandwand an der Nachbargrenze ⇒ Blockrand
      const typology: MassingTypology = k === 1 ? 'riegel' : k === 2 ? 'winkel' : k >= 4 || edges.length === n || closed ? 'blockrand' : 'u';
      out.push({ typology, edges, buildings: [{ id: 'b1', typology, volumes: vols.map((v, k) => ({ ...v, id: `b1v${k + 1}` })) }] });
    }
  }
  return out;
}

function edgeLen(r: readonly XY[]): number {
  let m = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    m = Math.max(m, Math.hypot(b.x - a.x, b.y - a.y));
  }
  return m;
}

/** Wand liegt auf einer seitlichen Nachbargrenze (Grenzbebauung bei geschlossener Bauweise). */
export function onSideBoundary(a: XY, b: XY, boundary: readonly XY[], sides: readonly number[], tol = 0.2): boolean {
  const B = ccw(boundary);
  for (const i of sides) {
    const p = B[i]!, q = B[(i + 1) % B.length]!;
    if (distPS(a, p, q) <= tol && distPS(b, p, q) <= tol) return true;
  }
  return false;
}
function distPS(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

