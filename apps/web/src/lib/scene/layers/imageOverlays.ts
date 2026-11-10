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
