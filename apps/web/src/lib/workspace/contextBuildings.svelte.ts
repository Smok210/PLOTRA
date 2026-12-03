// Context buildings: project-level entities from
// GET /project/:id/context, selection, height preview + change (heightDelta), hide/show, remove (deleted from the
// list), every change as an undoable command, persisted 1 s after the last edit via PATCH /project/context-buildings.
import { projectApi } from '../api/endpoints';
import { lonLatToLocal, localToLonLat } from '../util/geo';
import type { Point2 } from '../types';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';

export interface Lod2PartData {
  roofType?: string;
  /** wall/roof surfaces: t = 'w' | 'r' | 'c', ring = [lon, lat, z, …] with z above the building ground */
  surfaces: { t: string; ring: number[] }[];
}

export interface RawContextBuilding {
  mapboxBuildingId: number;
  /** minHeight: Unterkante des Teils (m über Gelände), z. B. Auskragung eines in die Umgebung übernommenen Gebäudes */
  parts: { footprints: number[][][][]; height: number; minHeight?: number; lod2?: Lod2PartData }[];
  /** 'lod2' = official LoD2 model of the state (roof shapes), 'osm', 'overture'; absent = Mapbox */
  source?: string;
  /** state whose LoD2 model the building comes from (absent on older Saxony imports) */
  state?: string;
  gmlId?: string;
  heightDelta: number;
  elevation: number;
  hidden?: boolean;
  /** storeys above ground from the cadastre (LoD2, not recorded in every state); null/absent = not recorded → not shown */
  storeysAboveGround?: number | null;
}

export interface Command {
  title: string;
  undo: () => void;
  redo: () => void;
}

/** a wall of a footprint (local metres) with its outward normal */
export interface WallEdge {
  a: Point2;
  b: Point2;
  n: Point2;
}

/** tolerance (m) for points that lie on a wall plane */
const WALL_TOL = 0.35;

/**
 * push/pull a wall – every point lying on the wall (in plan within 0.35 m of the edge, also slightly beyond
 * its ends) moves by `offset` along the wall's outward normal. The neighbouring walls stretch with it; for LoD2
 * buildings the eaves/gable points on that wall move too, so the roof follows (extrusion in plan).
 */
export function pushPointOnWall(p: Point2, w: WallEdge, offset: number): Point2 | null {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const L = Math.hypot(dx, dy);
  if (L < 1e-6) return null;
  const ux = dx / L;
  const uy = dy / L;
  const rx = p.x - w.a.x;
  const ry = p.y - w.a.y;
  const t = rx * ux + ry * uy;
  const off = Math.abs(rx * uy - ry * ux);
  if (off > WALL_TOL || t < -WALL_TOL || t > L + WALL_TOL) return null;
  return { x: p.x + w.n.x * offset, y: p.y + w.n.y * offset };
}

/** `_ae`: base height from the map data = tallest part. */
export const baseHeight = (b: RawContextBuilding) => Math.max(0, ...b.parts.map((p) => p.height ?? 0));
/** effective height. */
export const effectiveHeight = (b: RawContextBuilding) => Math.max(0, baseHeight(b) + (b.heightDelta ?? 0));

export class ContextBuildingsStore {
  entities = $state.raw<RawContextBuilding[]>([]);
  selectedId = $state<number | null>(null);
  /** live height while the slider is dragged (`previewHeight`) */
  heightPreview = $state<{ id: number; height: number } | null>(null);
  /** hidden building temporarily shown while hovering its row in the list (`previewHidden`) */
  hiddenPreviewId = $state<number | null>(null);
  /** licence notes of the official LoD2 models in use (from GET /project/:id/context) */
  attribution = $state<string[]>([]);

  private editRevision = 0;
  private persistedRevision = 0;
  private saveInFlight = false;
  private saveFailing = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private projectId: string,
    private record: (cmd: Command) => void,
    private readOnly = false
  ) {}

  load(raw: unknown) {
    this.entities = Array.isArray(raw) ? (raw as RawContextBuilding[]).filter((b) => b && Array.isArray(b.parts)) : [];
  }

  getById(id: number) {
    return this.entities.find((b) => b.mapboxBuildingId === id);
  }

  get selected() {
    return this.selectedId === null ? undefined : this.getById(this.selectedId);
  }

  /**
   * Building info: height and footprint area (computed by the caller). No estimated floors
   * (height / 3 m) – wrong for old buildings with 3.5–4.5 m storeys; only recorded storeys are shown
   * (cadastre via LoD2, `storeysAboveGround`) and nothing otherwise (user decision).
   */
  info(id: number) {
    const b = this.getById(id);
    if (!b) return undefined;
    const height = effectiveHeight(b);
    return { mapboxBuildingId: id, height, storeys: b.storeysAboveGround ?? null, elevation: b.elevation };
  }

  select(id: number | null) {
    this.selectedId = id;
  }

  /* ---------- edits (all undoable, `buildUpdateCommandTitle`) ---------- */

  previewHeight(id: number, height: number) {
    this.heightPreview = { id, height };
  }

  clearHeightPreview() {
    this.heightPreview = null;
  }

  setHeight(id: number, height: number) {
    const b = this.getById(id);
    if (!b || this.readOnly) return;
    const before = effectiveHeight(b);
    if (Math.abs(before - height) < 1e-6) return this.clearHeightPreview();
    const title = height === 0 ? t('Remove context building') : before === 0 ? t('Add back context building') : t('Update context building height');
    this.exec({ title, redo: () => this.applyPatch(id, { height }), undo: () => this.applyPatch(id, { height: before }) });
  }

  setHidden(id: number, hidden: boolean) {
    const b = this.getById(id);
    if (!b || this.readOnly) return;
    const before = !!b.hidden;
    if (before === hidden) return;
    this.exec({
      title: hidden ? t('Hide context building') : t('Show context building'),
      redo: () => this.applyPatch(id, { hidden }),
      undo: () => this.applyPatch(id, { hidden: before })
    });
    if (hidden && this.selectedId === id) this.selectedId = null;
  }

  /** mehrere Gebäude in einem Schritt aus- oder einblenden (Bestand auf dem Grundstück abreißen), ein Rückgängig-Schritt */
  setHiddenMany(ids: number[], hidden: boolean) {
    if (this.readOnly) return;
    const change = ids.filter((id) => {
      const b = this.getById(id);
      return b && !!b.hidden !== hidden;
    });
    if (!change.length) return;
    const set = new Set(change);
    const apply = (v: boolean) => {
      this.entities = this.entities.map((b) => (set.has(b.mapboxBuildingId) ? { ...b, hidden: v } : b));
      this.triggerSave();
    };
    this.exec({ title: hidden ? t('Demolish existing buildings') : t('Show existing buildings again'), redo: () => apply(hidden), undo: () => apply(!hidden) });
    if (hidden && this.selectedId !== null && set.has(this.selectedId)) this.selectedId = null;
  }

  /**
   * move a context building by (dx, dy) metres (east/north) – footprints and LoD2 surfaces are shifted in
   * lon/lat around the reference latitude `lat`. Undoable like the other edits.
   */
  translate(id: number, dx: number, dy: number, lat: number) {
    const b = this.getById(id);
    if (!b || this.readOnly || (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01)) return;
    const dLon = dx / (111320 * Math.cos((lat * Math.PI) / 180));
    const dLat = dy / 110540;
    const shift = (sx: number, sy: number) => (e: RawContextBuilding): RawContextBuilding => ({
      ...e,
      parts: e.parts.map((p) => ({
        ...p,
        footprints: p.footprints.map((poly) => poly.map((ring) => ring.map(([lon, la, ...rest]) => [lon + sx, la + sy, ...rest]))),
        ...(p.lod2
          ? { lod2: { ...p.lod2, surfaces: p.lod2.surfaces.map((sf) => ({ ...sf, ring: sf.ring.map((v, i) => (i % 3 === 0 ? v + sx : i % 3 === 1 ? v + sy : v)) })) } }
          : {})
      }))
    });
    const apply = (sx: number, sy: number) => {
      this.entities = this.entities.map((e) => (e.mapboxBuildingId === id ? shift(sx, sy)(e) : e));
      this.triggerSave();
    };
    this.exec({ title: t('Move context building'), redo: () => apply(dLon, dLat), undo: () => apply(-dLon, -dLat) });
  }

  /** push/pull a wall of a context building by `offset` metres (see pushPointOnWall); undoable */
  pushWall(id: number, wall: WallEdge, offset: number, ref: [number, number]) {
    const b = this.getById(id);
    if (!b || this.readOnly || Math.abs(offset) < 0.05) return;
    const move = (lon: number, lat: number): [number, number] | null => {
      const q = pushPointOnWall(lonLatToLocal(lon, lat, ref), wall, offset);
      return q ? localToLonLat(q, ref) : null;
    };
    const next: RawContextBuilding = {
      ...b,
      parts: b.parts.map((p) => ({
        ...p,
        footprints: p.footprints.map((poly) =>
          poly.map((ring) =>
            ring.map((c) => {
              const m = move(c[0], c[1]);
              return m ? [+m[0].toFixed(7), +m[1].toFixed(7), ...c.slice(2)] : c;
            })
          )
        ),
        ...(p.lod2
          ? {
              lod2: {
                ...p.lod2,
                surfaces: p.lod2.surfaces.map((sf) => {
                  const r = [...sf.ring];
                  for (let i = 0; i + 2 < r.length; i += 3) {
                    const m = move(r[i], r[i + 1]);
                    if (m) {
                      r[i] = +m[0].toFixed(7);
                      r[i + 1] = +m[1].toFixed(7);
                    }
                  }
                  return { ...sf, ring: r };
                })
              }
            }
          : {})
      }))
    };
    const set = (e: RawContextBuilding) => {
      this.entities = this.entities.map((x) => (x.mapboxBuildingId === id ? e : x));
      this.triggerSave();
    };
    this.exec({ title: t('Extrude context building'), redo: () => set(next), undo: () => set(b) });
  }

  /** ohne eigenen Rückgängig-Schritt einfügen bzw. entfernen (für zusammengesetzte Befehle, z. B. Gebäude → Umgebung) */
  insertQuiet(b: RawContextBuilding) {
    if (this.readOnly || this.entities.some((x) => x.mapboxBuildingId === b.mapboxBuildingId)) return;
    this.addEntity(b, this.entities.length);
  }
  removeQuiet(id: number) {
    if (this.readOnly) return;
    if (this.selectedId === id) this.selectedId = null;
    this.removeEntity(id);
  }
  /** freie, negative Id für ein selbst angelegtes Umgebungsgebäude (Kartendaten haben positive Ids) */
  nextUserId(): number {
    const min = Math.min(0, ...this.entities.map((b) => b.mapboxBuildingId));
    return min - 1;
  }

  /** `remove` (command): the building is removed from the list (persisted without it). */
  remove(id: number) {
    const index = this.entities.findIndex((b) => b.mapboxBuildingId === id);
    if (index === -1 || this.readOnly) return;
    const entity = this.entities[index];
    this.exec({
      title: t('Remove context building'),
      redo: () => this.removeEntity(id),
      undo: () => this.addEntity(entity, index)
    });
    if (this.selectedId === id) this.selectedId = null;
  }

  private exec(cmd: Command) {
    cmd.redo();
    this.record(cmd);
  }

  /** `applyPatch`: height → heightDelta relative to the map-data height. */
  private applyPatch(id: number, patch: { height?: number; hidden?: boolean }) {
    this.entities = this.entities.map((b) => {
      if (b.mapboxBuildingId !== id) return b;
      const next = { ...b };
      if (patch.height !== undefined) next.heightDelta = patch.height - baseHeight(b);
      if (patch.hidden !== undefined) next.hidden = patch.hidden;
      return next;
    });
    this.heightPreview = null;
    this.triggerSave();
  }

  private removeEntity(id: number) {
    this.entities = this.entities.filter((b) => b.mapboxBuildingId !== id);
    this.triggerSave();
  }

  private addEntity(b: RawContextBuilding, index: number) {
    const next = [...this.entities];
    next.splice(Math.min(index, next.length), 0, b);
    this.entities = next;
    this.triggerSave();
  }

  /* ---------- persistence (`persistToDatabase`, debounce 1 s) ---------- */

  private triggerSave() {
    if (this.readOnly) return;
    this.editRevision++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.persist(), 1000);
  }

  hasUnpersistedEdits() {
    return this.saveInFlight || this.editRevision !== this.persistedRevision;
  }

  async flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.persist();
    }
  }

  private async persist() {
    this.timer = null;
    if (this.saveInFlight) {
      this.triggerSaveLater();
      return;
    }
    const rev = this.editRevision;
    this.saveInFlight = true;
    try {
      const buildings = this.entities.map((b) => ({ mapboxBuildingId: b.mapboxBuildingId, parts: b.parts, elevation: b.elevation, heightDelta: b.heightDelta ?? 0, hidden: b.hidden, ...(b.source ? { source: b.source, gmlId: b.gmlId } : {}), ...(b.storeysAboveGround !== undefined ? { storeysAboveGround: b.storeysAboveGround } : {}), ...((b as { partsRev?: number }).partsRev !== undefined ? { partsRev: (b as { partsRev?: number }).partsRev } : {}) }));
      await projectApi.updateContextBuildings(this.projectId, { buildings });
      this.persistedRevision = rev;
      this.saveFailing = false;
      if (this.editRevision !== rev) this.triggerSaveLater();
    } catch (e) {
      console.error(e);
      if (!this.saveFailing) notify.error(t("Couldn't save context buildings"));
      this.saveFailing = true;
    } finally {
      this.saveInFlight = false;
    }
  }

  private triggerSaveLater() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.persist(), 1000);
  }
}
