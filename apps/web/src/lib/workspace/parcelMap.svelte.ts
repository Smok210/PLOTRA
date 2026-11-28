// Parcel picker on the Mapbox map of the new-project wizard ("Select site boundary"):
// parcels of the visible area are loaded from GET /property-search/parcels once zoomed in, drawn as thin grey lines,
// hovered/selected via feature-state; clicking selects adjoining parcels (a disconnected one starts over). The union
// outline (lon/lat) is handed to the workspace, which turns it into a "Site boundary" zone.
import type mapboxgl from 'mapbox-gl';
import { http, TIMEOUT } from '../api/http';
import { localToLonLat, lonLatToLocal, pointInPolygon, polygonArea } from '../util/geo';
import { adjoining, toLocalParcels, unionOutline, type LocalParcel } from './parcels.svelte';
import { enclosedNeighbours, isStreetUse } from './parcelEnclosed';

import { PAL } from '../palette.gen';
interface ParcelFeature {
  type: 'Feature';
  id: string;
  geometry: { type: 'MultiPolygon'; coordinates: number[][][][] };
  properties: { label?: string; area?: number; landUse?: string; location?: string; fid?: string };
}

export type ParcelMapStatus = 'zoom' | 'loading' | 'ready' | 'unsupported' | 'error';

const SRC = 'site-parcels';
const FILL = 'site-parcels-fill';
const LINE = 'site-parcels-line';
const MIN_ZOOM = 14.8;
const MAX_SPAN = 0.02; // degrees around the map centre (≈ 1.4 × 2.2 km in Saxony), below the API limit of 0.05

export class ParcelMapLayer {
  status = $state<ParcelMapStatus>('zoom');
  attribution = $state<string | null>(null);
  selectedIds = $state.raw<string[]>([]);
  hover = $state<{ label: string; area: number; landUse?: string; location?: string } | null>(null);
  restarted = $state(false);
  /** union outline of the selection as [lon, lat] ring and its bbox */
  site = $state.raw<{ ring: [number, number][]; bbox: [number, number, number, number]; area: number } | null>(null);

  private features = new Map<string, ParcelFeature>();
  private loaded: [number, number, number, number][] = [];
  private hoverId: string | null = null;
  private pending: AbortController | null = null;

  constructor(
    private map: mapboxgl.Map,
    private onSelection: () => void = () => undefined
  ) {
    map.on('style.load', () => this.attach());
    if (map.isStyleLoaded()) this.attach();
    map.on('moveend', () => void this.refresh());
    map.on('mousemove', FILL, (e) => this.onHover(e));
    map.on('mouseleave', FILL, () => this.setHover(null));
    map.on('click', FILL, (e) => this.onClick(e));
  }

  get selectedArea() {
    return this.selectedIds.reduce((s, id) => s + (this.features.get(id)?.properties.area ?? 0), 0);
  }
  get selectedLabels() {
    return this.selectedIds.map((id) => this.features.get(id)?.properties.label ?? id);
  }

  /** (re)add source and layers – also after a style switch (satellite) */
  private attach() {
    const m = this.map;
    if (m.getSource(SRC)) return;
    m.addSource(SRC, { type: 'geojson', data: this.collection(), promoteId: 'fid' });
    m.addLayer({
      id: FILL,
      type: 'fill',
      source: SRC,
      paint: {
        // angewählte Flurstücke Blau (Nutzer 26.11.2026), sonst Fog
        'fill-color': ['case', ['boolean', ['feature-state', 'selected'], false], PAL.siteSelect, PAL.fog100],
        'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.28, ['boolean', ['feature-state', 'hover'], false], 0.25, 0.01]
      }
    });
    m.addLayer({
      id: LINE,
      type: 'line',
      source: SRC,
      paint: {
        'line-color': ['case', ['boolean', ['feature-state', 'selected'], false], PAL.siteSelect, PAL.graphite75],
        'line-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2.5, 0.9],
        'line-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 1, 0.5]
      }
    });
    for (const id of this.selectedIds) m.setFeatureState({ source: SRC, id }, { selected: true });
  }

  private collection() {
    return { type: 'FeatureCollection' as const, features: [...this.features.values()].map((f) => ({ ...f, properties: { ...f.properties, fid: f.id } })) };
  }

  async refresh() {
    const m = this.map;
    if (m.getZoom() < MIN_ZOOM) {
      if (this.status !== 'unsupported') this.status = 'zoom';
      return;
    }
    const b = m.getBounds();
    if (!b) return;
    const c = m.getCenter();
    const half = MAX_SPAN / 2;
    const bbox: [number, number, number, number] = [
      Math.max(b.getWest(), c.lng - half),
      Math.max(b.getSouth(), c.lat - half),
      Math.min(b.getEast(), c.lng + half),
      Math.min(b.getNorth(), c.lat + half)
    ];
    if (this.loaded.some((l) => l[0] <= bbox[0] && l[1] <= bbox[1] && l[2] >= bbox[2] && l[3] >= bbox[3])) {
      if (this.status === 'zoom') this.status = 'ready';
      return;
    }
    this.pending?.abort();
    const ctrl = new AbortController();
    this.pending = ctrl;
    this.status = 'loading';
    try {
      const fc = await http.get<{ features: ParcelFeature[]; provider: string | null; attribution?: string }>('/property-search/parcels', {
        query: { bbox: bbox.map((v) => v.toFixed(6)).join(',') },
        // Bavaria derives parcels from map tiles; the first load of an area can take up to a minute
        timeout: TIMEOUT.long,
        signal: ctrl.signal
      });
      if (ctrl.signal.aborted) return;
      if (!fc.provider) {
        this.status = 'unsupported';
        return;
      }
      for (const f of fc.features ?? []) this.features.set(String(f.id), f);
      this.loaded.push(bbox);
      this.attribution = fc.attribution ?? null;
      (m.getSource(SRC) as mapboxgl.GeoJSONSource | undefined)?.setData(this.collection() as never);
      this.status = 'ready';
    } catch {
      if (!ctrl.signal.aborted) this.status = 'error';
    }
  }

  private onHover(e: mapboxgl.MapMouseEvent) {
    const f = this.map.queryRenderedFeatures(e.point, { layers: [FILL] })[0];
    this.setHover(f ? String(f.id) : null);
  }

  private setHover(id: string | null) {
    if (id === this.hoverId) return;
    if (this.hoverId) this.map.setFeatureState({ source: SRC, id: this.hoverId }, { hover: false });
    this.hoverId = id;
    this.map.getCanvas().style.cursor = id ? 'pointer' : '';
    if (id) this.map.setFeatureState({ source: SRC, id }, { hover: true });
    const p = id ? this.features.get(id)?.properties : undefined;
    this.hover = p ? { label: p.label ?? id!, area: p.area ?? 0, landUse: p.landUse, location: p.location } : null;
  }

  private local(ids: string[], ref: [number, number]): LocalParcel[] {
    return toLocalParcels(ids.map((id) => this.features.get(id)).filter(Boolean) as never, ref);
  }

  private onClick(e: mapboxgl.MapMouseEvent) {
    const f = this.map.queryRenderedFeatures(e.point, { layers: [FILL] })[0];
    if (!f) return;
    const id = String(f.id);
    this.restarted = false;
    let next: string[];
    if (this.selectedIds.includes(id)) next = this.selectedIds.filter((x) => x !== id);
    else if (!this.selectedIds.length) next = [id];
    else {
      const ref: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const [cand] = this.local([id], ref);
      const sel = this.local(this.selectedIds, ref);
      if (cand && sel.some((s) => adjoining(s, cand))) next = [...this.selectedIds, id];
      else {
        next = [id];
        this.restarted = true;
      }
    }
    this.setSelection(next);
  }

  setSelection(ids: string[]) {
    for (const id of this.selectedIds) if (!ids.includes(id)) this.map.setFeatureState({ source: SRC, id }, { selected: false });
    for (const id of ids) this.map.setFeatureState({ source: SRC, id }, { selected: true });
    this.selectedIds = ids;
    this.site = this.computeSite();
    this.onSelection();
  }

  /** geladene Flurstücke sind da (für den Vorschlag aus der Projektbeschreibung, Dok. 88 §14) */
  whenReady(timeoutMs = 8000): Promise<boolean> {
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        if (this.status === 'ready' && this.features.size) return resolve(true);
        if (this.status === 'unsupported' || this.status === 'error' || Date.now() - start > timeoutMs) return resolve(false);
        setTimeout(tick, 150);
      };
      tick();
    });
  }

  /** Flurstück an einem Punkt (lon/lat) bzw. mit dieser Nummer im Namen („Flurstück 2523/19“); null, wenn keines oder mehrere */
  findParcel(at: [number, number] | null, number?: string | null): string | null {
    if (number) {
      const re = new RegExp(`Flurstück ${number.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\d/])`);
      const hits = [...this.features.values()].filter((f) => re.test(f.properties.label ?? ''));
      if (hits.length === 1) return String(hits[0].id);
      if (hits.length > 1 && at) {
        const near = hits.find((f) => this.contains(f, at));
        if (near) return String(near.id);
      }
    }
    if (!at) return null;
    const f = [...this.features.values()].find((f) => this.contains(f, at));
    return f ? String(f.id) : null;
  }

  /**
   * Kleine, eingeschlossene Nachbar-Flurstücke zu `ids` (Restflächen am Block, Nutzer 28.11.2026: „beim Grundstück fehlt ein
   * Flurstück“) – siehe `enclosedNeighbours`. Nur aus den geladenen Flurstücken.
   */
  enclosedFor(ids: string[]): string[] {
    const first = this.features.get(ids[0] ?? '');
    const p0 = first?.geometry.coordinates[0]?.[0]?.[0];
    if (!p0) return [];
    const ref: [number, number] = [p0[0], p0[1]];
    const conv = (f: ParcelFeature) => ({
      id: String(f.id),
      ring: (f.geometry.coordinates[0]?.[0] ?? []).slice(0, -1).map((c) => lonLatToLocal(c[0], c[1], ref)),
      area: f.properties.area ?? 0,
      street: isStreetUse(f.properties.landUse)
    });
    const all = [...this.features.values()].map(conv);
    const sel = all.filter((p) => ids.includes(p.id));
    return enclosedNeighbours(sel, all);
  }

  /** Bezeichnungen (Nummern) der Flurstücke */
  labelsOf(ids: string[]): string[] {
    return ids.map((id) => (this.features.get(id)?.properties.label ?? id).replace(/^.*Flurstück\s*/, ''));
  }

  private contains(f: ParcelFeature, at: [number, number]): boolean {
    return f.geometry.coordinates.some((poly) => {
      const outer = poly[0];
      return !!outer && pointInPolygon({ x: at[0], y: at[1] }, outer.map((c) => ({ x: c[0], y: c[1] })));
    });
  }

  clear() {
    this.restarted = false;
    this.setSelection([]);
  }

  private computeSite() {
    if (!this.selectedIds.length) return null;
    const first = this.features.get(this.selectedIds[0]);
    const p0 = first?.geometry.coordinates[0]?.[0]?.[0];
    if (!p0) return null;
    const ref: [number, number] = [p0[0], p0[1]];
    const outline = unionOutline(this.local(this.selectedIds, ref));
    if (outline.length < 3) return null;
    const ring = outline.map((p) => localToLonLat(p, ref));
    const lons = ring.map((r) => r[0]);
    const lats = ring.map((r) => r[1]);
    const bbox: [number, number, number, number] = [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
    return { ring, bbox, area: polygonArea(outline) };
  }

  /** size of the site's bbox in metres */
  siteSizeM(): number {
    if (!this.site) return 0;
    const [w, s, e, n] = this.site.bbox;
    const a = lonLatToLocal(w, s, [w, s]);
    const b = lonLatToLocal(e, n, [w, s]);
    return Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }

  destroy() {
    this.pending?.abort();
  }
}
