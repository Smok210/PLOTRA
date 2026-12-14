// Gelesenen Plan dem Grundstück zuordnen (Dok. 75 §5.4, Stufe 2): Blatt einpassen (bplanLocate.ts), die vom Modell genannten
// Lagen der Baugebiete ins Gelände umrechnen und das Baugebiet vorschlagen, das am Grundstück liegt. Nur ein Vorschlag: der
// Nutzer bestätigt. Ohne belastbare Einpassung gibt es keinen Vorschlag.
import { searchParcels } from '../parcels.js';
import { inHamburg } from './bplanFetch.js';
import type { BplanGeoref } from './bplanTypes.js';
import { boundaryPoints, fittingRegion, gridConvergence, locate, locateTrusted, metresPerPoint, pageEdges, parseScale, toGround, toLocalM, type LocateResult, type Pt, type Raster } from './bplanLocate.js';
import type { BplanReadResult, ReadFile } from './bplanRead.js';
import type { LonLat } from './types.js';

export interface PlaceDeps {
  /** Ringe der Flurstücke (Länge/Breite) im Umkreis; leer, wenn es für den Ort keine Daten gibt */
  parcelRings(origin: LonLat, radius: number): Promise<LonLat[][]>;
  pageEdges(pdf: Buffer, page: number, scale: number, res: number): Promise<{ raster: Raster; size: { w: number; h: number } } | null>;
}

/** Umkreis für die Prüfung, wie weit die Lage trägt (Teilblätter von Collagen) */
const FAR_RADIUS_M = 450;

const HH_PARCELS = 'https://geodienste.hamburg.de/HH_WFS_INSPIRE_Flurstuecke';

/** Grenzstücke der Hamburger Flurstücke (INSPIRE-Dienst, dl-de/by-2-0): je Grenzstück ein kurzer Linienzug in Länge/Breite */
export function parseInspireParcelLines(gml: string): LonLat[][] {
  const out: LonLat[][] = [];
  for (const m of gml.matchAll(/<gml:posList[^>]*>([^<]+)</g)) {
    const v = m[1].trim().split(/\s+/).map(Number);
    const line: LonLat[] = [];
    // Achsenfolge des Dienstes bei EPSG:4326: Breite, Länge
    for (let i = 0; i + 1 < v.length; i += 2) if (Number.isFinite(v[i]) && Number.isFinite(v[i + 1])) line.push([v[i + 1], v[i]]);
    if (line.length > 1) out.push(line);
  }
  return out;
}

/** Flurstücksgrenzen aus den offenen Katasterdiensten: Hamburg (INSPIRE-Grenzstücke), sonst der Katasterdienst der App (alle Länder außer Bayern) */
export const defaultPlaceDeps: PlaceDeps = {
  async parcelRings(origin, radius) {
    const dLat = (radius + 30) / 111_320;
    const dLon = dLat / Math.cos((origin[1] * Math.PI) / 180);
    const bbox: [number, number, number, number] = [origin[0] - dLon, origin[1] - dLat, origin[0] + dLon, origin[1] + dLat];
    if (inHamburg(origin)) {
      const url = `${HH_PARCELS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=cp:CadastralParcel&COUNT=4000&SRSNAME=urn:ogc:def:crs:EPSG::4326&BBOX=${bbox.join(',')},CRS:84`;
      const res = await fetch(url, { signal: AbortSignal.timeout(25_000), headers: { 'User-Agent': 'plotra/0.1' } });
      if (!res.ok) throw new Error(`parcel service responded ${res.status}`);
      return parseInspireParcelLines(await res.text());
    }
    const c = await searchParcels(bbox);
    return c.features.flatMap((f) => f.geometry.coordinates.flatMap((poly) => poly as LonLat[][]));
  },
  pageEdges,
};

/** Abstand eines Punkts zu einem Ring (Meter); 0, wenn er innen liegt */
export function distanceToRing(p: Pt, ring: Pt[]): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi;
    const dy = yj - yi;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - xi) * dx + (p[1] - yi) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - (xi + t * dx), p[1] - (yi + t * dy)));
  }
  return inside ? 0 : best;
}

/** größte Entfernung, bis zu der ein Baugebiet noch als „am Grundstück“ gilt (m) */
export const ZONE_NEAR_M = 40;

export interface ZoneSuggestion {
  /** Index des vorgeschlagenen Baugebiets (Reihenfolge des Vorschlags) */
  index: number;
  /** Abstand seiner Lage zum Grundstück (m); 0 = auf dem Grundstück */
  distance: number;
  /** ein zweites Baugebiet liegt ähnlich nah – der Nutzer muss wählen */
  ambiguous: boolean;
}

/** Baugebiet am Grundstück: das mit der nächsten Lage; null, wenn keins nah genug liegt */
export function suggestZone(points: (Pt | null)[], plot: Pt[]): ZoneSuggestion | null {
  const d = points.map((p, index) => ({ index, distance: p ? distanceToRing(p, plot) : Infinity })).sort((a, b) => a.distance - b.distance);
  const first = d[0];
  if (!first || !(first.distance <= ZONE_NEAR_M)) return null;
  const second = d[1];
  // zweites ebenfalls auf dem Grundstück, oder kaum weiter weg
  const ambiguous = !!second && second.distance <= ZONE_NEAR_M && (second.distance === 0 || second.distance < first.distance * 1.5 + 5);
  return { index: first.index, distance: Math.round(first.distance), ambiguous };
}

export interface PlacementResult {
  /** Einpassung belastbar? Sonst gibt es weder Lage noch Vorschlag */
  trusted: boolean;
  georef?: BplanGeoref;
  suggestion?: ZoneSuggestion;
  /** Kennwerte der Einpassung (Protokoll, Anzeige) */
  quality?: Pick<LocateResult, 'contrast' | 'onEdge' | 'runnerUp'>;
  /** warum keine Einpassung: kein Maßstab, keine Lageangaben, keine Flurstücksdaten, Blatt nicht lesbar, unsicher */
  reason?: 'no-scale' | 'no-anchors' | 'no-parcels' | 'no-sheet' | 'uncertain';
}

/**
 * Blatt mit den meisten Lageangaben einpassen und das Baugebiet am Grundstück vorschlagen.
 * `plot` ist der Grundstücksring (Länge/Breite), `origin` sein Bezugspunkt, `fileIds` die Kennungen zu `files` (gleiche Reihenfolge).
 */
export async function placeProposal(opts: { proposal: BplanReadResult; files: ReadFile[]; fileIds: string[]; plot: LonLat[]; origin: LonLat; deps?: PlaceDeps }): Promise<PlacementResult> {
  const deps = opts.deps ?? defaultPlaceDeps;
  const scale = parseScale(opts.proposal.scale);
  if (!scale) return { trusted: false, reason: 'no-scale' };
  const anchors = opts.proposal.anchors ?? [];
  // Blatt (Datei, Seite) mit den meisten Lageangaben; nur PDF
  const count = new Map<string, number>();
  for (const a of anchors) if (a && opts.files[a.file]?.mime === 'application/pdf') count.set(`${a.file}:${a.page}`, (count.get(`${a.file}:${a.page}`) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top) return { trusted: false, reason: 'no-anchors' };
  const [file, page] = top[0].split(':').map(Number);

  // Arbeitsauflösung: 0,25 m bei 1:500, 0,5 m bei 1:1000
  const res = Math.max(0.2, scale / 2000);
  const radius = Math.max(100, Math.min(260, scale * 0.26));
  const rings = await deps.parcelRings(opts.origin, radius);
  if (rings.length < 5) return { trusted: false, reason: 'no-parcels' };
  const sheet = await deps.pageEdges(opts.files[file].data, page, scale, res);
  if (!sheet) return { trusted: false, reason: 'no-sheet' };

  // erst der große Umkreis, bei unsicherem Ergebnis der halbe (kleine Planausschnitte)
  const rot = gridConvergence(opts.origin);
  let best: LocateResult | null = null;
  for (const r of [radius, radius / 2]) {
    const c = locate(sheet.raster, boundaryPoints(rings, opts.origin, r, 1), { rot });
    if (c && (!best || (locateTrusted(c) && !locateTrusted(best)))) best = c;
    if (locateTrusted(best)) break;
  }
  if (!best || !locateTrusted(best)) return { trusted: false, reason: 'uncertain', ...(best ? { quality: { contrast: best.contrast, onEdge: best.onEdge, runnerUp: best.runnerUp } } : {}) };
  const fit: LocateResult = best;

  const round = (v: number, n: number) => Math.round(v * 10 ** n) / 10 ** n;
  const mpp = metresPerPoint(scale);
  // Teilblatt einer Collage: wie weit die Lage trägt, mit Grenzen aus größerem Umkreis prüfen; scheitert still (dann ganzes Blatt)
  let crop: BplanGeoref['crop'];
  try {
    const far = await deps.parcelRings(opts.origin, FAR_RADIUS_M);
    const rect = fittingRegion(sheet.raster, fit, boundaryPoints(far, opts.origin, FAR_RADIUS_M, 2));
    if (rect) crop = { x: round(rect.x / mpp, 1), y: round(rect.y / mpp, 1), w: round(rect.w / mpp, 1), h: round(rect.h / mpp, 1) };
  } catch {
    crop = undefined;
  }
  const ground = anchors.map((a) => (a && a.file === file && a.page === page ? toGround([a.x * mpp, a.y * mpp], fit) : null));
  const plot = opts.plot.map((p) => toLocalM(p, opts.origin));
  return {
    trusted: true,
    georef: { fileId: opts.fileIds[file], page, scale, origin: opts.origin, ox: round(fit.ox, 2), oy: round(fit.oy, 2), rot: round(fit.rot, 3), k: fit.k, sheet: { w: round(sheet.size.w, 1), h: round(sheet.size.h, 1) }, ...(crop ? { crop } : {}) },
    suggestion: suggestZone(ground, plot) ?? undefined,
    quality: { contrast: round(fit.contrast, 2), onEdge: round(fit.onEdge, 2), runnerUp: round(fit.runnerUp, 2) },
  };
}
