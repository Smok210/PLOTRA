/**
 * Übergabe Masse → Geschossprogramm (RFC 026, A6): je Gebäude ein Regelgeschoss als GenInput-Teil im lokalen
 * Planrahmen (mm, 125-mm-Raster) mit Nordrichtung und Fassadentags; der Rest (Profil, Mix, Optionen) kommt aus der UI.
 */
import type { FacadeTag, FacadeTagInput, FixedCore, MassingBuilding, MassingCore, MassingVariant, PlanFrame, Polygon, SiteModel, Vec2, XY } from '@/model';
import { absArea, offset, pointInRing, rotate, subtract, union } from '@/site';

export interface StoreyPart {
  /** Erdgeschoss, Regelgeschoss(e), Staffelgeschoss (RFC 026 §8) */
  kind: 'eg' | 'regel' | 'staffel';
  label_de: string;
  buildingId: string;
  volumeId: string;
  outline: Polygon;
  northDeg: number;
  facadeTags: FacadeTagInput[];
  storeys: number;
  storeyHeightMm: number;
  frame: PlanFrame;
  /** Regelgeschosse (Index ab 0 = EG) */
  storeyIdx: number[];
}

const snap = (v: number) => Math.round(v / 125) * 125;

/** Nur die Regelgeschosse (eine je Baukörper) – wie bisher. */
export function storeyPartsOf(site: SiteModel, m: MassingVariant): StoreyPart[] {
  return m.buildings.map((b) => partOf(site, b));
}

/**
 * Alle Geschossprogramme einer Masse (RFC 026 §8/§10). Einfache Baukörper (ein rechteckiges Volumen) wie bisher:
 * Regelgeschoss, Erdgeschoss, Staffel. Baukörper aus mehreren oder schrägen Volumen (Winkel, U, Blockrand an der
 * Bauflucht) werden in Flügel zerlegt: je Volumen das größte Rechteck über die volle Tiefe (Ecke gehört dem früheren
 * Flügel), Fassaden zum Nachbarflügel bzw. zur Nachbargrenze ohne Fenster (Brandwand), zum Hof 'court'. Reihenfolge:
 * erst alle Regelgeschosse (sie legen die Kerne fest), dann EG und Staffel.
 */
export function storeyProgramsOf(site: SiteModel, m: MassingVariant): StoreyPart[] {
  const regel: StoreyPart[] = [], rest: StoreyPart[] = [];
  m.buildings.forEach((b, bi) => {
    const n = b.volumes[0]!.storeys;
    const hn = m.buildings.length > 1 ? `Haus ${bi + 1} · ` : '';
    const simple = b.volumes.length === 1 && isRect(b.volumes[0]!.footprint);
    const wings: StoreyPart[] = simple ? [partOf(site, b)] : wingsOf(site, b);
    wings.forEach((base, wi) => {
      const wn = wings.length > 1 ? `${hn}Flügel ${wi + 1} · ` : hn;
      if (n >= 2) regel.push({ ...base, label_de: `${wn}Regelgeschoss${n > 2 ? ` (${n - 1}×)` : ''}` });
      if (b.groundUse !== 'gewerbe') rest.push({ ...base, kind: 'eg', label_de: `${wn}Erdgeschoss`, storeyIdx: [0] });
      const st = b.volumes[0]!.stackedSetbackM;
      if (st > 0) {
        const outline = simple ? stackedOutline(b, base.frame, st) : wingStacked(base, st);
        if (outline) rest.push({ ...base, kind: 'staffel', label_de: `${wn}Staffelgeschoss`, outline, storeyIdx: [n], facadeTags: base.facadeTags.filter((t) => t.tags.includes('noWindows')) });
      }
    });
  });
  return [...regel, ...rest];
}

function isRect(r: readonly XY[]): boolean {
  if (r.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = r[i]!, b = r[(i + 1) % 4]!, c = r[(i + 2) % 4]!;
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(dot) > 1e-3 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y)) return false;
  }
  return true;
}

/** Flügel eines Baukörpers: je Volumen das größte Rechteck über die volle Tiefe im Achsrahmen des Volumens. */
export function wingsOf(site: SiteModel, b: MassingBuilding): StoreyPart[] {
  const out: StoreyPart[] = [];
  const done: XY[][] = [];
  b.volumes.forEach((v) => {
    const piece = (done.length ? subtract(v.footprint, done) : [v.footprint]).sort((p, q) => absArea(q) - absArea(p))[0];
    done.push(v.footprint);
    if (!piece || absArea(piece) < 60) return;
    const theta = v.axisDeg;
    const loc = piece.map((p) => rotate(p, -theta));
    const w0 = Math.min(...loc.map((p) => p.y)), w1 = Math.max(...loc.map((p) => p.y));
    if (w1 - w0 < 6) return;
    // Bereich in Achsrichtung, in dem die volle Tiefe bebaut ist (Schnitt zweier Scanlinien nahe beider Längsseiten)
    const span = (w: number) => longestInterval(loc, w);
    const a = span(w0 + 0.3), c = span(w1 - 0.3);
    if (!a || !c) return;
    const u0 = Math.max(a[0], c[0]), u1 = Math.min(a[1], c[1]);
    if (u1 - u0 < 8) return;
    const rectL = [{ x: u0, y: w0 }, { x: u1, y: w0 }, { x: u1, y: w1 }, { x: u0, y: w1 }];
    const origin = rotate({ x: u0, y: w0 }, theta);
    const L = snap((u1 - u0) * 1000), D = snap((w1 - w0) * 1000);
    const outer: Vec2[] = [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }];
    const ring = rectL.map((p) => rotate(p, theta));
    const others = b.volumes.filter((o) => o !== v).map((o) => o.footprint);
    const facadeTags: FacadeTagInput[] = [];
    outer.forEach((pa, i) => {
      const pb = outer[(i + 1) % 4]!;
      const A = ring[i]!, B = ring[(i + 1) % 4]!;
      const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
      const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      const nrm = { x: (B.y - A.y) / len, y: -(B.x - A.x) / len }; // außen (CCW)
      const probe = { x: mid.x + nrm.x * 0.6, y: mid.y + nrm.y * 0.6 };
      const tags: FacadeTag[] = [];
      if (others.some((o) => pointInRing(probe, o)) || !pointInRing(probe, site.boundary)) tags.push('noWindows');
      else if (facesStreet(site, mid, nrm)) tags.push('street');
      else tags.push('court');
      void pa; void pb;
      facadeTags.push({ edgeIndex: i, tags });
    });
    const northDeg = Math.round(((((-theta + site.convergenceDeg) % 360) + 360) % 360) * 10) / 10;
    out.push({
      kind: 'regel', label_de: 'Regelgeschoss', buildingId: b.id, volumeId: v.id, outline: { outer }, northDeg, facadeTags,
      storeys: v.storeys + (v.stackedSetbackM > 0 ? 1 : 0), storeyHeightMm: Math.round(v.storeyHeightM * 1000),
      frame: { origin, rotDeg: theta }, storeyIdx: Array.from({ length: Math.max(1, v.storeys - 1) }, (_, k) => k + 1),
    });
  });
  return out;
}

/** Längstes Intervall [u0, u1] der waagrechten Linie y = w im Polygon. */
function longestInterval(r: readonly XY[], w: number): [number, number] | null {
  const xs: number[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    if ((a.y > w) !== (b.y > w)) xs.push(a.x + ((w - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  xs.sort((p, q) => p - q);
  let best: [number, number] | null = null;
  for (let i = 0; i + 1 < xs.length; i += 2) if (!best || xs[i + 1]! - xs[i]! > best[1] - best[0]) best = [xs[i]!, xs[i + 1]!];
  return best;
}

/** Staffel eines Flügels: Längsseiten und freie Enden um `st` eingezogen, Enden ohne Fenster (Anschluss) bleiben. */
function wingStacked(w: StoreyPart, st: number): Polygon | null {
  const o = w.outline.outer;
  const L = o[1]!.x, D = o[2]!.y, s = snap(st * 1000);
  const endA = w.facadeTags.find((t) => t.edgeIndex === 3)?.tags.includes('noWindows');
  const endB = w.facadeTags.find((t) => t.edgeIndex === 1)?.tags.includes('noWindows');
  const x0 = endA ? 0 : s, x1 = endB ? L : L - s;
  if (x1 - x0 < 6000 || D - 2 * s < 6000) return null;
  return { outer: [{ x: x0, y: s }, { x: x1, y: s }, { x: x1, y: D - s }, { x: x0, y: D - s }] };
}

/** Staffel: Umriss um `st` eingezogen, vereinigt mit den Kernen (die Treppe läuft durch), im Planrahmen (mm). */
function stackedOutline(b: MassingBuilding, frame: PlanFrame, st: number): Polygon | null {
  const u = union(b.volumes.map((v) => v.footprint));
  const inner = u.flatMap((r) => offset(r, -st)).filter((r) => absArea(r) > 20);
  const parts = union([...inner, ...(b.cores ?? []).map((c) => c.ring)]).sort((p, q) => absArea(q) - absArea(p));
  const main = parts[0];
  if (!main) return null;
  const local = main.map((p) => rotate({ x: p.x - frame.origin.x, y: p.y - frame.origin.y }, -frame.rotDeg));
  const outer = dedupe(local.map((p) => ({ x: snap(p.x * 1000), y: snap(p.y * 1000) })));
  return outer.length >= 4 ? { outer } : null;
}

/** Kerne der Masse (lokale m) als feste Kerne im Planrahmen eines Programms (mm, 125-mm-Raster). */
export function fixedCoresFor(cores: readonly MassingCore[], frame: PlanFrame): FixedCore[] {
  return cores.map((c) => ({
    id: `fix:${c.id}`,
    kind: c.kind,
    polygon: { outer: dedupe(c.ring.map((p) => rotate({ x: p.x - frame.origin.x, y: p.y - frame.origin.y }, -frame.rotDeg)).map((p) => ({ x: snap(p.x * 1000), y: snap(p.y * 1000) }))) },
  }));
}

/** Kerne eines Grundrisses (Planrahmen mm) zurück in lokale Grundstücks-m (Geschossstapel). */
export function coresFromPlan(polys: { id: string; outer: Vec2[]; lift: boolean }[], frame: PlanFrame, buildingId: string): MassingCore[] {
  return polys.map((c, i) => ({ id: `${buildingId}g${i + 1}`, ring: c.outer.map((p) => planToSite(p, frame)), kind: c.lift ? 'stair+lift' : 'stair', source: 'grundriss' }));
}

function partOf(site: SiteModel, b: MassingBuilding): StoreyPart {
  const v0 = b.volumes[0]!;
  const theta = ((v0.axisDeg % 180) + 180) % 180;
  const u = union(b.volumes.map((v) => v.footprint)).sort((p, q) => q.length - p.length)[0] ?? v0.footprint;
  const local = u.map((p) => rotate(p, -theta));
  const minX = Math.min(...local.map((p) => p.x)), minY = Math.min(...local.map((p) => p.y));
  const outer: Vec2[] = dedupe(local.map((p) => ({ x: snap((p.x - minX) * 1000), y: snap((p.y - minY) * 1000) })));
  const origin = rotate({ x: minX, y: minY }, theta);
  // Plan +Y = Richtung θ + 90° (gegen Uhrzeigersinn ab Ost) ⇒ Gitterazimut −θ; wahr = Gitter + Konvergenz
  const northDeg = Math.round(((((-theta + site.convergenceDeg) % 360) + 360) % 360) * 10) / 10;
  const facadeTags: FacadeTagInput[] = [];
  outer.forEach((a, i) => {
    const q = outer[(i + 1) % outer.length]!;
    const mid: XY = rotate({ x: (a.x + q.x) / 2000 + minX, y: (a.y + q.y) / 2000 + minY }, theta);
    const len = Math.hypot(q.x - a.x, q.y - a.y) || 1;
    const nrm = rotate({ x: (q.y - a.y) / len, y: -(q.x - a.x) / len }, theta);
    if (facesStreet(site, mid, nrm)) facadeTags.push({ edgeIndex: i, tags: ['street'] });
  });
  const n = v0.storeys;
  return {
    kind: 'regel',
    label_de: 'Regelgeschoss',
    buildingId: b.id,
    volumeId: v0.id,
    outline: { outer },
    northDeg,
    facadeTags,
    storeys: n + (v0.stackedSetbackM > 0 ? 1 : 0),
    storeyHeightMm: Math.round(v0.storeyHeightM * 1000),
    frame: { origin, rotDeg: theta },
    storeyIdx: Array.from({ length: Math.max(1, n - 1) }, (_, k) => k + 1),
  };
}

function dedupe(r: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of r) {
    const last = out[out.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) out.push(p);
  }
  if (out.length > 1 && out[0]!.x === out[out.length - 1]!.x && out[0]!.y === out[out.length - 1]!.y) out.pop();
  // kollineare Punkte entfernen
  return out.filter((p, i) => {
    const a = out[(i - 1 + out.length) % out.length]!, c = out[(i + 1) % out.length]!;
    return (p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x) !== 0;
  });
}

/** Fassade zeigt auf eine Straßenkante des Grundstücks (≤ 30 m, Normale ≤ 30° zur Richtung). */
function facesStreet(site: SiteModel, mid: XY, nrm: XY): boolean {
  for (const i of site.streetEdges ?? []) {
    const a = site.boundary[i]!, b = site.boundary[(i + 1) % site.boundary.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((mid.x - a.x) * dx + (mid.y - a.y) * dy) / l2));
    const px = a.x + t * dx - mid.x, py = a.y + t * dy - mid.y;
    const d = Math.hypot(px, py);
    if (d > 30 || d < 1e-6) continue;
    if ((px * nrm.x + py * nrm.y) / d > Math.cos(Math.PI / 6)) return true;
  }
  return false;
}

/** Plan-mm → lokale Grundstücks-m (für den Rückweg in 3D). */
export function planToSite(p: Vec2, frame: PlanFrame): XY {
  const q = rotate({ x: p.x / 1000, y: p.y / 1000 }, frame.rotDeg);
  return { x: q.x + frame.origin.x, y: q.y + frame.origin.y };
}
