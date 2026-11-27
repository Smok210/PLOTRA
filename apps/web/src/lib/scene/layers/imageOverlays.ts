// Uploaded reference images ("imageOverlay" scenario objects) – placement and the debounced
// reference persistence (PATCH /reference/:id 1 s after a change of properties or placement).
import { miscApi } from '../../api/endpoints';
import { t } from '../../i18n/index.svelte';
import { localToLonLat, rotatePoint, rotationToRad } from '../../util/geo';
import type { GenericObject, PlotraObject, Point2 } from '../../types';

export type ImageOverlayObject = GenericObject & {
  type: 'imageOverlay';
  footprint: { type: 'polygon'; polygon: Point2[] };
  properties: GenericObject['properties'] & { imageUrl: string; name: string; opacity: number; stackIndex?: number };
};

export const isImageOverlay = (o: PlotraObject): o is ImageOverlayObject => o.type === 'imageOverlay';

/** Paper formats (mm) – default A3; fixed scale 1:500. */
export const PAPER_FORMATS = [
  { id: 'A0', width: 841, height: 1189 },
  { id: 'A1', width: 594, height: 841 },
  { id: 'A2', width: 420, height: 594 },
  { id: 'A3', width: 297, height: 420 },
  { id: 'A4', width: 210, height: 297 },
  { id: 'A5', width: 148, height: 210 }
];
export const DEFAULT_PAPER = 'A3';
export const DEFAULT_SCALE = 500;
/** Long side of the paper in metres at the scale (A3 @ 1:500 → 210 m). */
export const paperSizeMeters = (paper = PAPER_FORMATS[3], scale = DEFAULT_SCALE) => (Math.max(paper.width, paper.height) / 1000) * scale;
const FALLBACK_M_PER_PX = 0.2;

function loadImageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error(t('Failed to load image from URL')));
    img.src = url;
  });
}

/** Build the overlay object centred on `center` (local metres), long side = sizeMeters; corners NW, NE, SE, SW (+ closing). */
export async function createImageOverlay(
  ref: { _id: string; imageUrl: string; name: string; stackIndex: number },
  center: Point2,
  sizeMeters?: number
): Promise<ImageOverlayObject> {
  const img = await loadImageSize(ref.imageUrl);
  const mPerPx = sizeMeters ? sizeMeters / Math.max(img.width, img.height) : FALLBACK_M_PER_PX;
  const w = img.width * mPerPx;
  const h = img.height * mPerPx;
  const nw = { x: -w / 2, y: h / 2 };
  const polygon = [nw, { x: w / 2, y: h / 2 }, { x: w / 2, y: -h / 2 }, { x: -w / 2, y: -h / 2 }, { ...nw }];
  return {
    id: ref._id,
    type: 'imageOverlay',
    footprint: { type: 'polygon', polygon },
    transformation: { position: { ...center }, rotation: 0 },
    properties: { imageUrl: ref.imageUrl, name: ref.name, isLocked: false, isVisible: true, opacity: 1, stackIndex: ref.stackIndex }
  };
}

/** World corners as a closed lon/lat ring. */
export function overlayRing(o: ImageOverlayObject, ref: [number, number]): number[][] {
  const rad = rotationToRad(o.transformation.rotation);
  const pts = o.footprint.polygon.slice(0, 4).map((p) => {
    const r = rotatePoint(p, rad);
    return localToLonLat({ x: r.x + o.transformation.position.x, y: r.y + o.transformation.position.y }, ref);
  });
  return [...pts, pts[0]];
}

/** Persists overlay changes: compare serialized properties/placement, PATCH after 1 s. */
export class ReferenceSync {
  private last = new Map<string, { properties: string; placement: string }>();
  private pending = new Map<string, Record<string, unknown>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private referencePoint: () => [number, number],
    private enabled = true
  ) {}

  observe(objects: PlotraObject[]) {
    const seen = new Set<string>();
    for (const o of objects) {
      if (!isImageOverlay(o)) continue;
      seen.add(o.id);
      const { name, isLocked, isVisible, opacity, stackIndex } = o.properties;
      const cur = { properties: JSON.stringify({ name, isLocked, isVisible, opacity, stackIndex }), placement: JSON.stringify({ footprint: o.footprint, transformation: o.transformation }) };
      const prev = this.last.get(o.id);
      this.last.set(o.id, cur);
      if (!prev || !this.enabled) continue;
      const propsChanged = prev.properties !== cur.properties;
      const placed = prev.placement !== cur.placement;
      if (!propsChanged && !placed) continue;
      this.schedule(o.id, { name, isLocked, isVisible, opacity, stackIndex, ...(placed ? { coordinates: overlayRing(o, this.referencePoint()) } : {}) });
    }
    for (const id of [...this.last.keys()]) if (!seen.has(id)) this.last.delete(id);
  }

  /** Newly placed overlay: remember it and persist its coordinates right away (→ updateImageOverlay). */
  placed(o: ImageOverlayObject) {
    this.seen(o);
    if (this.enabled) void miscApi.updateReference(o.id, { coordinates: overlayRing(o, this.referencePoint()) }).catch(() => {});
  }

  /** Mark an object as already persisted (e.g. right after creation). */
  seen(o: ImageOverlayObject) {
    const { name, isLocked, isVisible, opacity, stackIndex } = o.properties;
    this.last.set(o.id, { properties: JSON.stringify({ name, isLocked, isVisible, opacity, stackIndex }), placement: JSON.stringify({ footprint: o.footprint, transformation: o.transformation }) });
  }

  private schedule(id: string, body: Record<string, unknown>) {
    this.pending.set(id, { ...(this.pending.get(id) ?? {}), ...body });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 1000);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const jobs = [...this.pending];
    this.pending.clear();
    await Promise.all(
      jobs.map(([id, body]) =>
        miscApi.updateReference(id, clean(body)).catch((e) => {
          console.error(`Failed to update image overlay ${id}:`, e);
        })
      )
    );
  }
}

const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/* ---------------- Skalieren und Einpassen (hochgeladene Pläne) ---------------- */

/** Ecken NW, NE, SE, SW in lokalen Metern der Szene */
export function overlayCorners(o: ImageOverlayObject): Point2[] {
  const rad = rotationToRad(o.transformation.rotation);
  return o.footprint.polygon.slice(0, 4).map((p) => {
    const r = rotatePoint(p, rad);
    return { x: r.x + o.transformation.position.x, y: r.y + o.transformation.position.y };
  });
}

/** Breite und Höhe des Blatts im Gelände (m) */
export function overlaySize(o: ImageOverlayObject): { width: number; height: number } {
  const [nw, ne, , sw] = o.footprint.polygon;
  return { width: Math.hypot(ne.x - nw.x, ne.y - nw.y), height: Math.hypot(sw.x - nw.x, sw.y - nw.y) };
}

/** Blatt um den Punkt `anchor` (lokale Meter) mit dem Faktor `f` skalieren; Seitenverhältnis und Drehung bleiben */
export function scaleOverlay(o: ImageOverlayObject, f: number, anchor?: Point2): Pick<ImageOverlayObject, 'footprint' | 'transformation'> {
  const pos = o.transformation.position;
  const a = anchor ?? pos;
  return {
    footprint: { type: 'polygon', polygon: o.footprint.polygon.map((p) => ({ x: p.x * f, y: p.y * f })) },
    transformation: { ...o.transformation, position: { x: a.x + (pos.x - a.x) * f, y: a.y + (pos.y - a.y) * f } }
  };
}

/** Faktor, wenn Ecke `i` nach `p` gezogen wird und die gegenüberliegende Ecke stehen bleibt (Projektion auf die Diagonale) */
export function cornerScale(o: ImageOverlayObject, i: number, p: Point2): { f: number; anchor: Point2 } {
  const c = overlayCorners(o);
  const anchor = c[(i + 2) % 4];
  const d = { x: c[i].x - anchor.x, y: c[i].y - anchor.y };
  const l2 = d.x * d.x + d.y * d.y || 1;
  const f = Math.max(0.02, ((p.x - anchor.x) * d.x + (p.y - anchor.y) * d.y) / l2);
  return { f, anchor };
}

/**
 * Lage aus der Einpassung (planFit.ts, Abbildung Gelände → Bild mit `w`×`h` Bildpunkten um den Bezugspunkt `origin`) als Lage
 * des Blatts: Mitte, Drehung, Ecken um die Mitte.
 */
export function overlayFromFit(fit: { rot: number; k: number; ox: number; oy: number }, origin: Point2, w: number, h: number): Pick<ImageOverlayObject, 'footprint' | 'transformation'> {
  const a = (fit.rot * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = (w / 2 - fit.ox) / fit.k;
  const y = (h / 2 - fit.oy) / fit.k;
  const center = { x: origin.x + c * x + s * y, y: origin.y + s * x - c * y };
  const hw = w / fit.k / 2;
  const hh = h / fit.k / 2;
  const nw = { x: -hw, y: hh };
  return {
    footprint: { type: 'polygon', polygon: [nw, { x: hw, y: hh }, { x: hw, y: -hh }, { x: -hw, y: -hh }, { ...nw }] },
    transformation: { position: center, rotation: Math.round(fit.rot * 1000) / 1000 }
  };
}

/**
 * Blatt über zwei Strecken einpassen (Nutzer 27.11.2026): Strecke `p` im Plan (lokale Meter, heutige Lage) soll auf Strecke `q`
 * im Bestand fallen. Maßstab = |q| / |p|; `rotate`: Drehung und Lage gleich mit (pA → qA, pB → qB), sonst nur der Maßstab um
 * pA (Seitenverhältnis bleibt).
 */
export function alignOverlay(
  o: ImageOverlayObject,
  pA: Point2,
  pB: Point2,
  qA: Point2,
  qB: Point2,
  rotate = true
): Pick<ImageOverlayObject, 'footprint' | 'transformation'> | null {
  const lp = Math.hypot(pB.x - pA.x, pB.y - pA.y);
  const lq = Math.hypot(qB.x - qA.x, qB.y - qA.y);
  if (!(lp > 1e-6) || !(lq > 1e-6)) return null;
  const f = lq / lp;
  if (!rotate) return scaleOverlay(o, f, pA);
  const th = Math.atan2(qB.y - qA.y, qB.x - qA.x) - Math.atan2(pB.y - pA.y, pB.x - pA.x);
  const c = Math.cos(th);
  const s = Math.sin(th);
  const pos = o.transformation.position;
  const dx = pos.x - pA.x;
  const dy = pos.y - pA.y;
  let rot = (o.transformation.rotation ?? 0) + (th * 180) / Math.PI;
  rot = ((((rot + 180) % 360) + 360) % 360) - 180;
  return {
    footprint: { type: 'polygon', polygon: o.footprint.polygon.map((p) => ({ x: p.x * f, y: p.y * f })) },
    transformation: { ...o.transformation, position: { x: qA.x + f * (c * dx - s * dy), y: qA.y + f * (s * dx + c * dy) }, rotation: Math.round(rot * 1000) / 1000 }
  };
}

/** Blattlage aus den Ecken NW, NE, SW im Gelände (lokale Meter); Breite/Höhe aus den Abständen, Drehung aus NW → NE */
export function overlayFromCorners(nw: Point2, ne: Point2, sw: Point2): Pick<ImageOverlayObject, 'footprint' | 'transformation'> {
  const hw = Math.hypot(ne.x - nw.x, ne.y - nw.y) / 2;
  const hh = Math.hypot(sw.x - nw.x, sw.y - nw.y) / 2;
  const rot = (Math.atan2(ne.y - nw.y, ne.x - nw.x) * 180) / Math.PI;
  const p0 = { x: -hw, y: hh };
  return {
    footprint: { type: 'polygon', polygon: [p0, { x: hw, y: hh }, { x: hw, y: -hh }, { x: -hw, y: -hh }, { ...p0 }] },
    transformation: { position: { x: (ne.x + sw.x) / 2, y: (ne.y + sw.y) / 2 }, rotation: Math.round(rot * 1000) / 1000 }
  };
}
