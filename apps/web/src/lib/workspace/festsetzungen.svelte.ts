// Zeichnerische Festsetzungen aus XPlanung (Dok. 121 §3.1/§6): Baugrenzen, Baulinien, überbaubare Flächen, Baugebiete und
// Geltungsbereiche im Umkreis des Grundstücks, vom Server (GET /bplan/:projectId/xplan) in lokale Meter umgerechnet.
import { http, TIMEOUT } from '../api/http';
import { lonLatToLocal } from '../util/geo';
import type { Point2 } from '../types';
import type { BplanZone } from './bplanTypes';

export type FestsetzungKind = 'scope' | 'zone' | 'buildable' | 'boundary' | 'line' | 'street';
export type XplanZoneValues = Omit<BplanZone, 'id' | 'origin' | 'confirmed'>;

interface XplanFeatureJson {
  kind: FestsetzungKind;
  plan: string;
  geometry: { type: 'Polygon' | 'MultiPolygon' | 'LineString' | 'MultiLineString'; coordinates: unknown };
  zone?: XplanZoneValues;
}
export interface XplanResponse {
  service: { id: string; name: string } | null;
  plans: string[];
  features: XplanFeatureJson[];
  unavailable?: boolean;
}

/** Festsetzung in lokalen Metern: Flächen als Ringe (erster = außen), Linien als offene Züge */
export interface Festsetzung {
  kind: FestsetzungKind;
  plan: string;
  /** Flächen: Polygone mit Ringen; Linien: leer */
  polygons: Point2[][][];
  lines: Point2[][];
  zone?: XplanZoneValues;
  /** Ringe/Linien in Länge/Breite (für die Übernahme in den Steckbrief) */
  rings?: [number, number][][];
}

type Pos = [number, number];

const inRing = (pt: Point2, ring: Point2[]): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** GeoJSON → lokale Meter */
export function toLocalFestsetzungen(features: XplanFeatureJson[], ref: [number, number]): Festsetzung[] {
  const pt = (c: Pos): Point2 => lonLatToLocal(c[0], c[1], ref);
  const ring = (r: Pos[]): Point2[] => {
    const out = r.map(pt);
    const a = out[0];
    const b = out[out.length - 1];
    if (out.length > 1 && a && b && Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) out.pop();
    return out;
  };
  const out: Festsetzung[] = [];
  for (const f of features) {
    const g = f.geometry;
    const base = { kind: f.kind, plan: f.plan, ...(f.zone ? { zone: f.zone } : {}) };
    if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as Pos[][][];
      out.push({ ...base, polygons: polys.map((p) => p.map(ring).filter((r) => r.length >= 3)).filter((p) => p.length), lines: [], rings: polys.map((p) => p[0]!).filter(Boolean) });
    } else {
      const ls = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as Pos[][];
      out.push({ ...base, polygons: [], lines: ls.map((l) => l.map(pt)).filter((l) => l.length >= 2) });
    }
  }
  return out.filter((f) => f.polygons.length || f.lines.length);
}

class FestsetzungenStore {
  status = $state<'idle' | 'loading' | 'ready' | 'none' | 'error'>('idle');
  items = $state.raw<Festsetzung[]>([]);
  plans = $state.raw<string[]>([]);
  source = $state<string | null>(null);
  #key = '';

  /** einmal je Projekt, Variante und Bezugspunkt */
  async load(projectId: string, ref: [number, number], scenarioId?: string | null) {
    const key = `${projectId}|${scenarioId ?? ''}|${ref[0].toFixed(6)},${ref[1].toFixed(6)}`;
    if (key === this.#key && this.status !== 'error') return;
    this.#key = key;
    this.status = 'loading';
    try {
      const r = await http.get<XplanResponse>(`/bplan/${projectId}/xplan`, { query: scenarioId ? { scenario: scenarioId } : {}, timeout: TIMEOUT.long });
      if (key !== this.#key) return;
      this.items = toLocalFestsetzungen(r.features, ref);
      this.plans = r.plans;
      this.source = r.service?.name ?? null;
      this.status = r.unavailable ? 'error' : this.items.length ? 'ready' : 'none';
    } catch {
      if (key === this.#key) this.status = 'error';
    }
  }

  clear() {
    this.#key = '';
    this.items = [];
    this.plans = [];
    this.source = null;
    this.status = 'idle';
  }

  /** Plan, dessen Geltungsbereich den Bezugspunkt (Grundstück, lokal 0/0) enthält */
  get planAtPlot(): string | null {
    for (const f of this.items) if (f.kind === 'scope' && f.polygons.some((p) => p[0] && inRing({ x: 0, y: 0 }, p[0]))) return f.plan;
    return null;
  }

  /**
   * Baugebiete (je Nutzungsschablone einmal) für den Steckbrief: aus dem Plan am Grundstück, sonst aus allen; gleiche Namen
   * werden durchnummeriert („WA 1“, „WA 2“)
   */
  get zones(): XplanZoneValues[] {
    const seen = new Set<string>();
    const out: XplanZoneValues[] = [];
    const plan = this.planAtPlot;
    for (const f of this.items) {
      if (f.kind !== 'zone' || !f.zone || (plan && f.plan !== plan)) continue;
      const k = JSON.stringify(f.zone);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(f.zone);
    }
    const count = new Map<string, number>();
    for (const z of out) count.set(z.name, (count.get(z.name) ?? 0) + 1);
    const n = new Map<string, number>();
    return out.map((z) => {
      if ((count.get(z.name) ?? 0) < 2) return z;
      const i = (n.get(z.name) ?? 0) + 1;
      n.set(z.name, i);
      return { ...z, name: `${z.name} ${i}`.slice(0, 40) };
    });
  }
}

export const festsetzungen = new FestsetzungenStore();
