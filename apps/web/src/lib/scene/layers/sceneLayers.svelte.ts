// Kartenebenen der Szene: Katalog (je Projektort gefiltert, mit Datenprüfung) + im Projekt aktivierte Ebenen,
// Sichtbarkeit/Deckkraft je Ebene mit verzögertem Speichern, Auflegen auf das Gelände, Live-Kacheln,
// Stapelreihenfolge (automatisch nach Thema), Socket-Abgleich und Fehlerbehandlung.
import * as THREE from 'three';
import { miscApi } from '../../api/endpoints';
import { on as onSocket } from '../../socket';
import { notify } from '../../stores/ui';
import { t, tServer } from '../../i18n/index.svelte';
import { lonLatToLocal } from '../../util/geo';
import type { SceneView } from '../SceneView';
import type { ImageOverlayObject } from './imageOverlays';

export type LayerType = 'static' | 'live' | 'staticWithFeatures';

/** Themen in Panel-Reihenfolge (oben → unten); Analysekarten (Planungsrecht, Umwelt) zuerst (Nutzer 27.11.2026) */
export const LAYER_GROUPS = ['planning', 'environment', 'protection', 'cadastre', 'value', 'demography', 'base'] as const;
export type LayerGroup = (typeof LAYER_GROUPS)[number];

/** Zeichenreihenfolge im Stapel (unten → oben): Grundlage zuunterst, Linien (Kataster) und eigene Pläne obenauf. */
export const STACK_RANK: Record<LayerGroup | 'reference', number> = {
  base: 0,
  demography: 1,
  environment: 1,
  protection: 2,
  value: 3,
  planning: 4,
  cadastre: 5,
  reference: 6
};

export const groupOf = (metadata?: Record<string, any>): LayerGroup => {
  const g = metadata?.group ?? metadata?.category;
  return (LAYER_GROUPS as readonly string[]).includes(g) ? g : 'environment';
};

/** data: Daten am Projektort · noData: Dienst liefert hier nichts (ausgeblendet) · unknown: Dienst hat nicht geantwortet */
export type DataStatus = 'checking' | 'data' | 'noData' | 'unknown';

export interface CatalogSceneLayer {
  id: string;
  displayName: string;
  dataSource: string;
  group: LayerGroup;
  serviceType: string;
  metadata?: Record<string, any>;
  status: DataStatus;
  isLive: boolean;
}

export interface ImportedSceneLayer {
  projectLayerId: string;
  layerId: string;
  displayName: string;
  dataSource: string;
  category: string;
  importedAt: number;
  stackIndex: number;
  metadata?: Record<string, any>;
  type: LayerType;
  serviceUrl?: string;
  imageUrl?: string;
  previewUrl?: string;
  featuresUrl?: string;
  group: LayerGroup;
  /** false: Ebene ist nicht mehr im Katalog (Dienst entfernt) */
  available: boolean;
}

/** One entry of the shared stack: map layers and uploaded references sorted by stackIndex. */
export type StackEntry =
  | { kind: 'wms'; id: string; stackIndex: number; layer: ImportedSceneLayer }
  | { kind: 'reference'; id: string; stackIndex: number; overlay: ImageOverlayObject };

export interface OverlayProvider {
  get: () => ImageOverlayObject[];
  /** apply new stackIndex values to the overlay objects */
  setStackIndices: (m: Map<string, number>) => void;
}

export interface LayerState {
  visible: boolean;
  opacity: number;
}

interface Terrain {
  key: string;
  w: number;
  h: number;
  center: { x: number; y: number };
  /** WGS84 [w, s, e, n] */
  bounds: [number, number, number, number];
}

interface Overlay {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  texture: THREE.Texture;
  terrain: string;
}

const EM = 4096;
const STATE_DEBOUNCE_MS = 1000; // `xa(1)`
const EARTH_CIRCUMFERENCE = 40075016.7;
const OVERLAY_LIFT = 0.05;
const OVERLAY_STEP = 0.005;

/** Image size: long side 4096 px. */
export function imageSize(aspect: number) {
  return aspect >= 1 ? { width: EM, height: Math.max(1, Math.round(EM / aspect)) } : { width: Math.max(1, Math.round(EM * aspect)), height: EM };
}

export function toMercator(lon: number, lat: number): [number, number] {
  const R = 6378137;
  return [(R * lon * Math.PI) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
}

/** Tile index. */
export function tileOf(lon: number, lat: number, z: number) {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * n;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return { x: Math.floor(x), y: Math.floor(y), z };
}

/** Tile corners. */
export function tileCorners(z: number, x: number, y: number) {
  const n = 2 ** z;
  const lon = (v: number) => (v / n) * 360 - 180;
  const lat = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * v) / n))) * 180) / Math.PI;
  return { nw: [lon(x), lat(y)] as [number, number], ne: [lon(x + 1), lat(y)] as [number, number], sw: [lon(x), lat(y + 1)] as [number, number] };
}

/** Zoom choice for live layers: enough tile pixels for the canvas resolution, clamped 10…20. */
export function liveZoom(pxPerMeter: number, lat: number, tilePixels: number, minZoom = 10, maxZoom = 20) {
  const mPerTileAtZ0 = EARTH_CIRCUMFERENCE * Math.cos((lat * Math.PI) / 180);
  const z = Math.ceil(Math.log2((pxPerMeter * mPerTileAtZ0) / tilePixels));
  return Math.min(Math.max(z, minZoom), maxZoom);
}

/** `{z}/{x}/{y}` template fill. */
export const fillTile = (url: string, t: { z: number; x: number; y: number }) => url.replace('{z}', `${t.z}`).replace('{x}', `${t.x}`).replace('{y}', `${t.y}`);

/** Live preview URL: tile z=15 at the reference point, or a ±0.05° GetMap with 128 px. */
export function livePreviewUrl(url: string, lon: number, lat: number, size = 128) {
  if (url.includes('{z}')) return fillTile(url, tileOf(lon, lat, 15));
  const [x0, y0] = toMercator(lon - 0.05, lat - 0.05);
  const [x1, y1] = toMercator(lon + 0.05, lat + 0.05);
  return url
    .replace('{bbox-epsg-3857}', `${x0},${y0},${x1},${y1}`)
    .replace(/WIDTH=\d+/i, `WIDTH=${size}`)
    .replace(/HEIGHT=\d+/i, `HEIGHT=${size}`);
}

/** Ids des Stapels unten → oben, stabil nach STACK_RANK sortiert. */
export function rankedOrder(entries: { id: string; kind: 'wms' | 'reference'; layer?: { group: LayerGroup } }[]): string[] {
  const rank = (e: (typeof entries)[number]) => (e.kind === 'wms' && e.layer ? STACK_RANK[e.layer.group] : STACK_RANK.reference);
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i)
    .map((x) => x.e.id);
}

/**
 * Vorgeladene Kartenbilder (Dok. 56 §3): Der Server legt alle Ebenen mit Daten unsichtbar im Projekt ab; der Browser lädt und
 * dekodiert ihre Bilder in Leerlaufzeiten vor, damit das Einschalten sofort zeigt. Gehalten wird nur das dekodierte Bild – die
 * Textur entsteht erst beim Einschalten (15 Texturen à 4096² würden über 1 GB Grafikspeicher belegen).
 */
const imageCache = new Map<string, Promise<HTMLImageElement>>();
const IMAGE_CACHE_MAX = 40;

function cachedImage(src: string): Promise<HTMLImageElement> {
  let p = imageCache.get(src);
  if (!p) {
    p = loadImage(src).then(async (img) => {
      await img.decode?.().catch(() => undefined);
      return img;
    });
    p.catch(() => imageCache.delete(src));
    imageCache.set(src, p);
    while (imageCache.size > IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value!);
  }
  return p;
}

const idle = (fn: () => void) =>
  typeof (globalThis as any).requestIdleCallback === 'function' ? (globalThis as any).requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 200);

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load layer image: ${src}`));
    img.src = src;
  });
}

export class SceneLayers {
  /** Katalog am Projektort (inkl. bereits aktivierter Ebenen) */
  catalogue = $state.raw<CatalogSceneLayer[]>([]);
  imported = $state.raw<ImportedSceneLayer[]>([]);
  previewsLoading = $state(true);
  /** 256-px-Vorschaubild je Katalogebene genau am Projektort (aus der Datenprüfung des Servers; Dok. 46) */
  thumbs = $state.raw<Record<string, string>>({});
  states = $state.raw<Record<string, LayerState>>({});
  loading = $state.raw<Set<string>>(new Set());
  /** projectLayerIds, deren Bild nicht geladen werden konnte */
  failed = $state.raw<Set<string>>(new Set());
  /** catalogue ids, die gerade aktiviert werden (Bild wird beim Anbieter geholt) */
  activating = $state.raw<Set<string>>(new Set());

  private catalog: CatalogSceneLayer[] = [];
  private overlays_ = new Map<string, Overlay>();
  private pending = new Map<string, Promise<void>>();
  private failedUrls = new Set<string>();
  private failedLayerIds = new Set<string>();
  private urlRefreshed = new Set<string>();
  private persisted = new Map<string, LayerState>();
  private dirty = new Set<string>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncing = false;
  private resyncQueued = false;
  private refreshUrlsPromise: Promise<void> | null = null;
  private disposers: (() => void)[] = [];
  private disposed = false;
  private terrain: Terrain | null = null;
  private group = new THREE.Group();

  constructor(
    private view: SceneView,
    private projectId: string,
    private referencePoint: () => [number, number],
    private readOnly = false,
    private overlays: OverlayProvider = { get: () => [], setStackIndices: () => {} }
  ) {
    this.group.name = 'map-layers';
    view.scene.add(this.group);
    // Kartenebenen liegen auf dem 3D-Gelände (22.11.2026, wie Hektar): die Szene legt sie mit dem Relief auf
    view.drapedRoots.push(this.group);
  }

  /* ---------------- lifecycle ---------------- */

  async initialize() {
    const previews = this.readOnly ? Promise.resolve([]) : miscApi.layerPreviews(this.projectId).catch(() => []);
    const [catalog, imported] = await Promise.all([this.readOnly ? [] : this.fetchCatalog(), this.fetchImported()]);
    if (this.disposed) return;
    this.catalog = catalog;
    for (const l of imported) this.seedState(l);
    this.setImported(imported.map((l) => this.toImported(l)));
    this.reconcile();
    if (this.readOnly) return;
    this.disposers.push(onSocket('projectLayersUpdated', (p) => (p === this.projectId || p?.projectId === this.projectId) && this.resync()));
    void previews.then((p) => this.applyPreviews(p as any[]));
  }

  dispose() {
    this.disposed = true;
    this.flushStates();
    for (const d of this.disposers) d();
    this.disposeOverlays();
    this.view.scene.remove(this.group);
    this.view.drapedRoots = this.view.drapedRoots.filter((g) => g !== this.group);
  }

  /** Called by the viewport whenever the terrain (ground plane) changes. */
  setTerrain(t: Terrain | null) {
    if (this.terrain?.key === t?.key) return;
    this.terrain = t;
    this.disposeOverlays();
    if (t) this.group.position.set(t.center.x, 0, -t.center.y);
    this.reconcile();
  }

  /* ---------------- data ---------------- */

  private async fetchCatalog(): Promise<CatalogSceneLayer[]> {
    const [lon, lat] = this.referencePoint();
    const data = await miscApi.layerCatalog(lon, lat).catch(() => null);
    if (!data) return [];
    return (data as any[])
      .filter((l) => l.layerType === 'WMS' || l.layerType === 'OGC_API')
      .map((l) => ({
        id: l.layerId,
        displayName: l.layerName,
        dataSource: l.layerDataSource,
        group: groupOf(l.metadata),
        serviceType: l.serviceType,
        metadata: l.metadata,
        // Live-Kacheln (Mapbox) gibt es überall; statische Dienste prüft der Server am Projektort
        status: l.isLive ? 'data' : 'checking',
        isLive: !!l.isLive
      }));
  }

  private async fetchImported(): Promise<any[]> {
    try {
      return await miscApi.projectLayers(this.projectId);
    } catch {
      return [];
    }
  }

  private toImported(l: any): ImportedSceneLayer {
    const base = {
      projectLayerId: l._id,
      layerId: l.layerId,
      displayName: l.layerName,
      dataSource: l.layerDataSource,
      category: l.category,
      importedAt: new Date(l.importedAt).getTime(),
      stackIndex: l.stackIndex,
      metadata: l.metadata,
      group: groupOf(l.metadata),
      available: l.available !== false
    };
    if (l.type === 'live') {
      const [lon, lat] = this.referencePoint();
      return { ...base, type: 'live', serviceUrl: l.serviceUrl, previewUrl: livePreviewUrl(l.serviceUrl, lon, lat) };
    }
    return { ...base, type: l.type === 'staticWithFeatures' ? 'staticWithFeatures' : 'static', imageUrl: l.imageUrl ?? undefined, previewUrl: l.imageUrl ?? undefined, featuresUrl: l.featuresUrl };
  }

  private applyPreviews(previews: { layerId: string; imageUrl: string | null; status: string }[]) {
    if (this.disposed) return;
    const byId = new Map(previews.map((p) => [p.layerId, p]));
    this.thumbs = Object.fromEntries(previews.filter((p) => p.imageUrl).map((p) => [p.layerId, p.imageUrl!]));
    this.catalog = this.catalog.map((c) => {
      if (c.isLive) return c;
      const st = byId.get(c.id)?.status;
      return { ...c, status: st === 'data' || st === 'noData' ? st : 'unknown' };
    });
    this.previewsLoading = false;
    this.publishAvailable();
  }

  private setImported(list: ImportedSceneLayer[]) {
    this.imported = [...list].sort((a, b) => a.stackIndex - b.stackIndex);
    this.publishAvailable();
    this.applyStack();
    this.schedulePrefetch();
  }

  private prefetching = false;
  /** Bilder unsichtbarer (vorgeladener) Ebenen nacheinander in Leerlaufzeiten laden und dekodieren */
  private schedulePrefetch() {
    if (this.prefetching || this.disposed) return;
    const next = this.imported.find((l) => l.type !== 'live' && l.imageUrl && !imageCache.has(l.imageUrl) && !this.failedUrls.has(l.imageUrl));
    if (!next?.imageUrl) return;
    this.prefetching = true;
    const url = next.imageUrl;
    idle(() => {
      void cachedImage(url)
        // fehlgeschlagene Bilder merken – sonst fordert die nächste Leerlaufrunde dieselbe URL endlos neu an
        .catch(() => void this.failedUrls.add(url))
        .finally(() => {
          this.prefetching = false;
          if (!this.disposed) this.schedulePrefetch();
        });
    });
  }

  private publishAvailable() {
    this.catalogue = this.catalog;
  }

  resync() {
    if (this.resyncing) {
      this.resyncQueued = true;
      return;
    }
    this.resyncing = true;
    void this.applyServerLayers().finally(() => {
      this.resyncing = false;
      if (this.resyncQueued) {
        this.resyncQueued = false;
        this.resync();
      }
    });
  }

  private async applyServerLayers() {
    const server = await miscApi.projectLayers(this.projectId).catch(() => undefined);
    if (!server || this.disposed) return;
    const ids = new Set(server.map((l: any) => l._id));
    for (const l of this.imported) if (!ids.has(l.projectLayerId)) this.forget(l);
    const known = new Map(this.imported.map((l) => [l.projectLayerId, l]));
    for (const l of server as any[]) {
      const cur = known.get(l._id);
      if (!cur) {
        this.seedState(l);
        continue;
      }
      if (cur.importedAt !== new Date(l.importedAt).getTime()) this.discardOverlay(l._id);
      const p = this.persisted.get(l._id);
      const s = this.states[l._id];
      const untouched = p && !this.dirty.has(l._id) && s && s.visible === p.visible && s.opacity === p.opacity;
      if (untouched && (p.visible !== l.isVisible || p.opacity !== l.opacity)) this.seedState(l);
    }
    this.setImported(server.map((l: any) => this.toImported(l)));
    this.reconcile();
  }

  /** Re-fetch signed image URLs. */
  private refreshUrls = () => {
    this.refreshUrlsPromise ??= this.fetchImported()
      .then((server) => {
        if (this.disposed) return;
        const byId = new Map(server.map((l: any) => [l._id, l]));
        this.setImported(
          this.imported.map((l) => {
            const s = byId.get(l.projectLayerId);
            return l.type !== 'live' && s && s.type !== 'live' ? { ...l, imageUrl: s.imageUrl, previewUrl: s.imageUrl, featuresUrl: s.featuresUrl } : l;
          })
        );
        for (const l of this.imported) if (this.urlRefreshed.has(l.projectLayerId) && l.imageUrl) this.failedUrls.delete(l.imageUrl);
        this.reconcile();
      })
      .finally(() => (this.refreshUrlsPromise = null));
  };

  /* ---------------- actions ---------------- */

  /** bbox (EPSG:3857) + pixel size of the terrain. */
  computeStaticRequest() {
    const t = this.requireTerrain();
    const [x0, y0] = toMercator(t.bounds[0], t.bounds[1]);
    const [x1, y1] = toMercator(t.bounds[2], t.bounds[3]);
    return { bbox: [x0, y0, x1, y1], ...imageSize((x1 - x0) / (y1 - y0)) };
  }

  async importLayer(c: CatalogSceneLayer) {
    const extra = c.isLive ? {} : this.computeStaticRequest();
    const { layer, warning } = (await miscApi.addLayer({ projectId: this.projectId, layerId: c.id, ...extra })) as any;
    if (this.disposed) return;
    this.setImported([...this.imported.filter((l) => l.projectLayerId !== layer._id), this.toImported(layer)]);
    this.seedState(layer);
    this.reconcile();
    if (warning) notify.warning(`${layer.layerName}: ${tServer(warning)}`);
  }

  /** Schalter im Panel: Ebene beim ersten Einschalten ins Projekt holen, danach nur noch sichtbar schalten. */
  async activate(c: CatalogSceneLayer) {
    const have = this.imported.find((l) => l.layerId === c.id);
    if (have) {
      this.setVisible(have.projectLayerId, true);
      // vorgeladene Ebenen kommen parallel an – Stapel beim ersten Einschalten nach Thema ordnen
      this.autoOrder();
      return;
    }
    if (this.activating.has(c.id)) return;
    this.activating = new Set(this.activating).add(c.id);
    try {
      try {
        await this.importLayer(c);
      } catch (e) {
        // Der Server hat die Ebene inzwischen vorgeladen (409): Liste neu holen und nur sichtbar schalten
        if ((e as { status?: number })?.status !== 409) throw e;
        await this.applyServerLayers();
        const got = this.imported.find((l) => l.layerId === c.id);
        if (got) this.setVisible(got.projectLayerId, true);
        return;
      }
      this.autoOrder();
    } finally {
      const next = new Set(this.activating);
      next.delete(c.id);
      this.activating = next;
    }
  }

  /** Stapel nach Thema ordnen (STACK_RANK), innerhalb eines Themas bleibt die bisherige Reihenfolge. */
  autoOrder() {
    const cur = this.stack();
    const next = rankedOrder(cur);
    const same = next.every((id, i) => id === cur[i].id) && cur.every((e, i) => e.stackIndex === i);
    if (!same && !this.readOnly) this.reorderStack(next);
  }

  async refreshLayer(l: ImportedSceneLayer) {
    const { layer, warning } = (await miscApi.refreshLayer(l.projectLayerId, this.computeStaticRequest())) as any;
    if (this.disposed) return;
    const next = this.toImported(layer);
    const same = this.imported.some((x) => x.projectLayerId === next.projectLayerId && x.importedAt === next.importedAt);
    this.setImported(this.imported.map((x) => (x.projectLayerId === next.projectLayerId ? next : x)));
    this.urlRefreshed.delete(next.projectLayerId);
    this.failedLayerIds.delete(next.projectLayerId);
    this.markFailed(next.projectLayerId, false);
    if (!same) this.discardOverlay(next.projectLayerId);
    this.reconcile();
    if (warning) notify.warning(`${layer.layerName}: ${tServer(warning)}`);
  }

  async removeLayer(l: ImportedSceneLayer) {
    await miscApi.removeLayer(l.projectLayerId);
    if (this.disposed) return;
    this.forget(l);
    this.setImported(this.imported.filter((x) => x.projectLayerId !== l.projectLayerId));
    this.reconcile();
  }

  /** orderedIds: bottom → top over the whole shared stack (map layers + references). */
  reorderStack(orderedIds: string[]) {
    const idx = new Map(orderedIds.map((id, i) => [id, i]));
    const before = this.imported;
    this.setImported(before.map((l) => ({ ...l, stackIndex: idx.get(l.projectLayerId) ?? l.stackIndex })));
    const refs = new Map<string, number>();
    for (const o of this.overlays.get()) {
      const i = idx.get(o.id);
      if (i !== undefined && i !== o.properties.stackIndex) refs.set(o.id, i);
    }
    if (refs.size) this.overlays.setStackIndices(refs);
    const snapshot = this.imported;
    miscApi.reorderLayers({ projectId: this.projectId, orderedIds }).catch(() => {
      if (!this.disposed && this.imported === snapshot) this.setImported(before);
    });
  }

  /* ---------------- state ---------------- */

  getState(id: string): LayerState {
    return this.states[id] ?? { visible: false, opacity: 1 };
  }

  setVisible(id: string, visible: boolean) {
    this.states = { ...this.states, [id]: { ...this.getState(id), visible } };
    this.afterStateChange();
  }

  setOpacity(id: string, opacity: number) {
    this.states = { ...this.states, [id]: { ...this.getState(id), opacity } };
    this.afterStateChange();
  }

  private seedState(l: any) {
    const s = { visible: !!l.isVisible, opacity: l.opacity ?? 1 };
    this.persisted.set(l._id, s);
    this.states = { ...this.states, [l._id]: s };
  }

  private afterStateChange() {
    this.reconcile();
    for (const l of this.imported) {
      const p = this.persisted.get(l.projectLayerId);
      const s = this.states[l.projectLayerId];
      if (p && s && (p.visible !== s.visible || p.opacity !== s.opacity)) this.dirty.add(l.projectLayerId);
    }
    if (this.dirty.size === 0 || this.readOnly) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.saveDirty(), STATE_DEBOUNCE_MS);
  }

  private flushStates() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.saveDirty();
    }
  }

  private async saveDirty() {
    this.saveTimer = null;
    const ids = [...this.dirty];
    this.dirty.clear();
    await Promise.all(
      ids.map(async (id) => {
        const p = this.persisted.get(id);
        const s = this.states[id];
        if (!p || !s || (s.visible === p.visible && s.opacity === p.opacity)) return;
        try {
          await miscApi.layerState(id, { isVisible: s.visible, opacity: s.opacity });
          this.persisted.set(id, s);
        } catch {
          this.dirty.add(id);
        }
      })
    );
  }

  private forget(l: ImportedSceneLayer) {
    this.discardOverlay(l.projectLayerId);
    this.clearFailure(l);
    this.persisted.delete(l.projectLayerId);
    this.dirty.delete(l.projectLayerId);
    const { [l.projectLayerId]: _, ...rest } = this.states;
    this.states = rest;
  }

  /* ---------------- rendering ---------------- */

  private requireTerrain(): Terrain {
    if (!this.terrain) throw new Error('Terrain is not ready');
    return this.terrain;
  }

  /** Shared stack bottom → top (references without stackIndex go to the top). */
  stack(overlayObjects: ImageOverlayObject[] = this.overlays.get()): StackEntry[] {
    return [
      ...this.imported.map((l) => ({ kind: 'wms' as const, id: l.projectLayerId, stackIndex: l.stackIndex, layer: l })),
      ...overlayObjects.map((o) => ({ kind: 'reference' as const, id: o.id, stackIndex: o.properties.stackIndex ?? Number.MAX_SAFE_INTEGER, overlay: o }))
    ].sort((a, b) => a.stackIndex - b.stackIndex);
  }

  private positions = new Map<string, number>();

  private stackPosition(id: string) {
    return this.positions.get(id) ?? 0;
  }

  /** Applies stack and drape order. Call whenever imported layers or overlay objects change. */
  applyStack() {
    this.positions = new Map(this.stack().map((e, i) => [e.id, i]));
    for (const [id, o] of this.overlays_) this.applyStackPosition(o, this.stackPosition(id));
    this.view.setDrapeOrder(this.positions);
    this.view.invalidate();
  }

  private applyStackPosition(o: Overlay, pos: number) {
    o.material.polygonOffsetFactor = -1 - pos;
    o.material.polygonOffsetUnits = -1 - pos;
    // Höhe nur als kleiner Abstand (22.11.2026): 10 cm je Ebene ließen bei 18 importierten Ebenen eine Karte bis zu 1,8 m über
    // dem Gelände schweben. Die Reihenfolge regeln renderOrder und polygonOffset.
    o.mesh.position.y = OVERLAY_LIFT + OVERLAY_STEP * pos;
    o.mesh.renderOrder = 1 + pos;
  }


  reconcile() {
    if (this.disposed) return;
    const t = this.terrain;
    for (const l of this.imported) {
      const s = this.getState(l.projectLayerId);
      const o = this.overlays_.get(l.projectLayerId);
      if (!s.visible) {
        if (l.type === 'live') this.discardOverlay(l.projectLayerId);
        else if (o) o.mesh.visible = false;
        this.clearFailure(l);
        continue;
      }
      if (!t) continue;
      if (o && o.terrain === t.key) {
        o.mesh.visible = true;
        o.material.opacity = s.opacity;
        continue;
      }
      if (!this.hasFailed(l)) this.requestOverlay(l, t);
    }
    this.view.invalidate();
  }

  private requestOverlay(l: ImportedSceneLayer, t: Terrain) {
    if (this.pending.has(l.projectLayerId)) return;
    this.loading = new Set(this.loading).add(l.projectLayerId);
    const job = this.buildOverlay(l, t).finally(() => {
      this.pending.delete(l.projectLayerId);
      const next = new Set(this.loading);
      next.delete(l.projectLayerId);
      this.loading = next;
      this.reconcile();
    });
    this.pending.set(l.projectLayerId, job);
  }

  private async buildOverlay(l: ImportedSceneLayer, t: Terrain) {
    let tex: THREE.Texture;
    try {
      if (l.type === 'live') tex = await this.compositeLiveTexture(l, t);
      else {
        if (!l.imageUrl) throw new Error('no image');
        tex = new THREE.Texture(await cachedImage(l.imageUrl));
        tex.needsUpdate = true;
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = this.view.renderer.capabilities.getMaxAnisotropy();
    } catch {
      this.handleFailure(l);
      return;
    }
    const stillWanted = !this.disposed && this.terrain?.key === t.key && this.imported.some((x) => x.projectLayerId === l.projectLayerId) && this.getState(l.projectLayerId).visible;
    if (!stillWanted) {
      tex.dispose();
      return;
    }
    this.mountOverlay(l, t, tex);
  }

  /** Live texture: tiles at a matching zoom composed onto a terrain-sized canvas. */
  private async compositeLiveTexture(l: ImportedSceneLayer, t: Terrain): Promise<THREE.Texture> {
    const url = l.serviceUrl ?? '';
    const [west, south, east, north] = t.bounds;
    const { width, height } = imageSize(t.w / t.h);
    const ref = this.referencePoint();
    const z = liveZoom(width / t.w, (south + north) / 2, url.includes('@2x') || url.includes('/tiles/512/') ? 512 : 256);
    const a = tileOf(west, north, z);
    const b = tileOf(east, south, z);
    const nwLocal = lonLatToLocal(west, north, ref);
    const seLocal = lonLatToLocal(east, south, ref);
    const sx = width / (seLocal.x - nwLocal.x);
    const sy = height / (nwLocal.y - seLocal.y);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to get canvas context');
    let loaded = 0;
    const jobs: Promise<void>[] = [];
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) {
      for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
        const c = tileCorners(z, x, y);
        const nw = lonLatToLocal(c.nw[0], c.nw[1], ref);
        const ne = lonLatToLocal(c.ne[0], c.ne[1], ref);
        const sw = lonLatToLocal(c.sw[0], c.sw[1], ref);
        const left = Math.round((nw.x - nwLocal.x) * sx);
        const top = Math.round((nwLocal.y - nw.y) * sy);
        const right = Math.round((ne.x - nwLocal.x) * sx);
        const bottom = Math.round((nwLocal.y - sw.y) * sy);
        jobs.push(
          loadImage(fillTile(url, { z, x, y }))
            .then((img) => {
              ctx.drawImage(img, left, top, right - left, bottom - top);
              loaded++;
            })
            .catch(() => console.warn(`Failed to load tile ${z}/${x}/${y}`))
        );
      }
    }
    await Promise.all(jobs);
    if (loaded === 0) throw new Error(`No tiles loaded for layer ${l.layerId}`);
    return new THREE.CanvasTexture(canvas);
  }

  /** Clone of the terrain surface with an unlit, transparent, non-depth-writing material. */
  private mountOverlay(l: ImportedSceneLayer, t: Terrain, texture: THREE.Texture) {
    this.discardOverlay(l.projectLayerId);
    const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: this.getState(l.projectLayerId).opacity, depthWrite: false, polygonOffset: true });
    // Raster wie das Geländenetz (≈ 3 m), damit die Ebene beim Auflegen dem Relief folgt; flache Lage bleibt gespeichert
    const geometry = new THREE.PlaneGeometry(t.w, t.h, Math.max(1, Math.min(320, Math.round(t.w / 3))), Math.max(1, Math.min(320, Math.round(t.h / 3))));
    geometry.rotateX(-Math.PI / 2);
    geometry.userData.noSubdivide = true;
    geometry.userData.keepFlat = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.category = 'map-layer';
    mesh.userData.projectLayerId = l.projectLayerId;
    const o: Overlay = { mesh, material, texture, terrain: t.key };
    this.applyStackPosition(o, Math.max(0, this.stackPosition(l.projectLayerId)));
    this.group.add(mesh);
    this.overlays_.set(l.projectLayerId, o);
    this.urlRefreshed.delete(l.projectLayerId);
    this.view.invalidate();
  }

  private markFailed(id: string, on: boolean) {
    if (this.failed.has(id) === on) return;
    const next = new Set(this.failed);
    if (on) next.add(id);
    else next.delete(id);
    this.failed = next;
  }

  private handleFailure(l: ImportedSceneLayer) {
    const warn = () => {
      this.markFailed(l.projectLayerId, true);
      notify.warning(t('Failed to load layer image “{name}”.', { name: l.displayName }));
    };
    if (l.type !== 'live') {
      if (l.imageUrl) this.failedUrls.add(l.imageUrl);
      else this.failedLayerIds.add(l.projectLayerId);
      // first failure: signed URLs may have expired → refresh them once
      if (this.urlRefreshed.has(l.projectLayerId) || !l.imageUrl) return warn();
      this.urlRefreshed.add(l.projectLayerId);
      this.refreshUrls();
      return;
    }
    this.failedLayerIds.add(l.projectLayerId);
    warn();
  }

  private hasFailed(l: ImportedSceneLayer) {
    return this.failedLayerIds.has(l.projectLayerId) || (l.type !== 'live' && !!l.imageUrl && this.failedUrls.has(l.imageUrl));
  }

  private clearFailure(l: ImportedSceneLayer) {
    this.markFailed(l.projectLayerId, false);
    this.failedLayerIds.delete(l.projectLayerId);
    if (l.imageUrl) this.failedUrls.delete(l.imageUrl);
    this.urlRefreshed.delete(l.projectLayerId);
  }

  private discardOverlay(id: string) {
    const o = this.overlays_.get(id);
    if (!o) return;
    this.group.remove(o.mesh);
    o.mesh.geometry.dispose();
    o.material.dispose();
    o.texture.dispose();
    this.overlays_.delete(id);
  }

  private disposeOverlays() {
    for (const id of [...this.overlays_.keys()]) this.discardOverlay(id);
  }
}
