/**
 * Grundstückspaket (SiteBundle, RFC 026 A2): Austauschformat zwischen Geo-Providern (services/geo, Fixtures, später
 * Online-Dienste) und der App. Absolute UTM-Koordinaten; `assembleSite` baut daraus das SiteModel im lokalen Rahmen
 * (Ursprung = Schwerpunkt des Baugrundstücks, auf 1 m gerundet).
 */
import type {
  ContextBuilding, DataSourceRef, GroundImage, Parcel, PlanningLaw, SiteModel, Sourced, StateId, ValueSource, XY,
} from '@/model';
import { lonLatToUtm, unproject, utmZoneOf } from './crs';
import { absArea, ccw, centroid, intersect, pointInRing, sumArea, union } from './metric';

export const SITE_BUNDLE_SCHEMA = 'bkgh-site-bundle/1' as const;

export interface BundleParcel {
  kennzeichen: string;
  id?: string;
  gemarkung?: string;
  number: string;
  ags?: string;
  areaM2: number;
  lage?: string;
  nutzung?: string;
  aktualitaet?: string;
  drawn?: boolean;
  selected?: boolean;
  ring: [number, number][];
}
export interface BundleBuilding {
  id: string;
  function?: string;
  roofType?: string;
  storeys?: number;
  groundZ: number;
  heightM: number;
  eavesM?: number;
  footprint: [number, number][];
  faces?: { kind: 'wall' | 'roof' | 'ground'; ring: [number, number, number][] }[];
}
export interface SiteBundle {
  schema: typeof SITE_BUNDLE_SCHEMA;
  id: string;
  name: string;
  state: StateId;
  municipality?: string;
  ags?: string;
  crs: SiteModel['crs'];
  address?: string;
  bbox: [number, number, number, number];
  selectedParcels: string[];
  parcels: BundleParcel[];
  streetEdges?: number[];
  buildings: BundleBuilding[];
  terrain?: { x0: number; y0: number; cellM: number; nx: number; ny: number; z: (number | null)[] };
  images: { file: string; kind: 'luftbild' | 'karte'; bbox: [number, number, number, number]; attribution_de: string }[];
  /** Vorbelegung Baurecht aus Daten (Teilmenge von PlanningLaw, plus GR/GF absolut) */
  law: Partial<Record<keyof PlanningLaw | 'grAbsM2' | 'gfAbsM2', Sourced<unknown>>>;
  notes_de: string[];
  sources: DataSourceRef[];
}

const STREET_USE = /straßenverkehr|strassenverkehr|weg|platz|verkehrsbegleit/i;

export interface AssembleOptions {
  /** Kennzeichen der gewählten Flurstücke (Standard: bundle.selectedParcels) */
  selected?: string[];
  /** Dateiname → URL (UI: Vite-Asset-URL) */
  imageUrl?: (file: string) => string;
  /** halbe Straßenbreite für die Straßenerkennung (m) */
  probeM?: number;
}

export function assembleSite(b: SiteBundle, opt: AssembleOptions = {}): { site: SiteModel; lawHints: Partial<PlanningLaw>; notes_de: string[] } {
  const sel = new Set(opt.selected ?? b.selectedParcels);
  const chosen = b.parcels.filter((p) => sel.has(p.kennzeichen));
  if (!chosen.length) throw new Error('assembleSite: kein Flurstück gewählt');
  const abs = union(chosen.map((p) => p.ring.map(([x, y]) => ({ x, y }))));
  const main = abs.sort((p, q) => absArea(q) - absArea(p))[0] as XY[];
  const c = centroid(main);
  const origin = { x: Math.round(c.x), y: Math.round(c.y) };
  const L = ([x, y]: [number, number] | [number, number, number]): XY => ({ x: x - origin.x, y: y - origin.y });
  const ll = unproject(origin.x, origin.y, b.crs);
  const conv = lonLatToUtm(ll.lon, ll.lat, utmZoneOf(b.crs)).convergenceDeg;
  const srcOf = (id: string): DataSourceRef | undefined => b.sources.find((s) => s.id === id);
  const alkis = srcOf('alkis');
  const parcelSource = (p: BundleParcel): ValueSource =>
    p.drawn
      ? { origin: 'annahme', label_de: 'Grenze nachgezeichnet (keine amtlichen Vektordaten)', licence: srcOf('parzellen')?.licence }
      : { origin: 'daten', label_de: alkis?.title_de ?? 'ALKIS', licence: alkis?.licence, url: alkis?.url, date: p.aktualitaet?.replace(/Z$/, '') };
  const toParcel = (p: BundleParcel): Parcel => ({
    id: `${p.gemarkung ?? ''} ${p.number}`.trim(),
    gemarkung: p.gemarkung,
    number: p.number,
    ring: ccw(p.ring.map(L)),
    areaM2: p.areaM2,
    use: p.nutzung?.split(';')[0],
    address: p.lage,
    source: parcelSource(p),
  });
  const parcels = chosen.map(toParcel);
  const parcelsAround = b.parcels.filter((p) => !sel.has(p.kennzeichen)).map(toParcel);
  const boundary = ccw(main.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y })));

  // Straßenkanten: vorgegeben oder über angrenzende Verkehrsflurstücke (Kantenmitte 1 m nach außen)
  let streetEdges = b.streetEdges;
  if (!streetEdges) {
    const streets = parcelsAround.filter((p) => STREET_USE.test(p.use ?? ''));
    streetEdges = [];
    for (let i = 0; i < boundary.length; i++) {
      const a = boundary[i] as XY, q = boundary[(i + 1) % boundary.length] as XY;
      const len = Math.hypot(q.x - a.x, q.y - a.y);
      if (len < 1) continue;
      const d = opt.probeM ?? 1.0;
      const m = { x: (a.x + q.x) / 2 + ((q.y - a.y) / len) * d, y: (a.y + q.y) / 2 - ((q.x - a.x) / len) * d };
      if (streets.some((s) => pointInRing(m, s.ring))) streetEdges.push(i);
    }
  }

  const lod2 = srcOf('lod2');
  const buildings: ContextBuilding[] = b.buildings.map((g) => {
    const fp = ccw(g.footprint.map(L));
    const a = absArea(fp);
    const inside = a > 0 ? sumArea(intersect(fp, boundary)) / a : 0;
    const onSite = inside > 0.5;
    return {
      id: g.id,
      footprint: fp,
      groundZ: g.groundZ,
      heightM: g.heightM,
      eavesM: g.eavesM,
      roofType: g.roofType,
      storeys: g.storeys ?? estimateStoreys(g),
      faces: g.faces?.map((f) => ({ kind: f.kind, ring: f.ring.map(([x, y, z]) => [x - origin.x, y - origin.y, z] as [number, number, number]) })),
      lod: 'LoD2',
      onSite,
      // Nutzervorgabe 06.11.2026: Bestand auf dem Grundstück ist überplanbar – Standard Abbruch (umschaltbar)
      demolish: onSite,
      source: { origin: 'daten', label_de: lod2?.title_de ?? 'LoD2', licence: lod2?.licence, url: lod2?.url },
    };
  });

  const t = b.terrain;
  const dgm = srcOf('dgm');
  const groundImages: GroundImage[] = b.images.map((im) => ({
    url: opt.imageUrl ? opt.imageUrl(im.file) : im.file,
    minX: im.bbox[0] - origin.x, minY: im.bbox[1] - origin.y, maxX: im.bbox[2] - origin.x, maxY: im.bbox[3] - origin.y,
    kind: im.kind,
    attribution_de: im.attribution_de,
  }));

  const site: SiteModel = {
    id: b.id,
    name: b.name,
    crs: b.crs,
    origin,
    lonLat: ll,
    convergenceDeg: conv,
    state: b.state,
    municipality: b.municipality,
    ags: b.ags,
    address: b.address ?? chosen.find((p) => p.lage)?.lage,
    parcels,
    parcelsAround,
    boundary,
    streetEdges,
    buildings,
    terrain: t
      ? {
          x0: t.x0 - origin.x, y0: t.y0 - origin.y, cellM: t.cellM, nx: t.nx, ny: t.ny,
          z: fillGaps(t.z),
          source: { origin: 'daten', label_de: dgm?.title_de ?? 'DGM', licence: dgm?.licence },
        }
      : undefined,
    groundImages,
    sources: b.sources,
  };
  return { site, lawHints: lawHintsOf(b, absArea(boundary)), notes_de: b.notes_de };
}

function estimateStoreys(g: BundleBuilding): number {
  const h = g.eavesM ?? g.heightM;
  return Math.max(1, Math.round(h / 3.1));
}

function fillGaps(z: (number | null)[]): number[] {
  const ok = z.filter((v): v is number => v != null);
  const m = ok.length ? ok.reduce((a, v) => a + v, 0) / ok.length : 0;
  return z.map((v) => (v == null ? m : v));
}

/** Teil-Baurecht aus dem Paket; GR/GF absolut ⇒ GRZ/GFZ über die Grundstücksfläche (abgeleitet). */
function lawHintsOf(b: SiteBundle, areaM2: number): Partial<PlanningLaw> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b.law)) if (k !== 'grAbsM2' && k !== 'gfAbsM2') out[k] = v;
  const gr = b.law.grAbsM2 as Sourced<number> | undefined;
  const gf = b.law.gfAbsM2 as Sourced<number> | undefined;
  if (gr && areaM2 > 0) out.grz = { value: Math.round((gr.value / areaM2) * 100) / 100, source: { ...gr.source, label_de: `${gr.source.label_de} ⇒ GRZ = GR / ${Math.round(areaM2)} m²` } };
  if (gf && areaM2 > 0) out.gfz = { value: Math.round((gf.value / areaM2) * 100) / 100, source: { ...gf.source, label_de: `${gf.source.label_de} ⇒ GFZ = GF / ${Math.round(areaM2)} m²` } };
  return out as Partial<PlanningLaw>;
}
