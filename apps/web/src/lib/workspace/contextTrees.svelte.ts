// Context trees – same entity-store pattern as context buildings (labels
// "Hide context tree" / "Show tree" / "Delete context tree"): select, hide/show, delete (removed from the list),
// undoable commands, persisted 1 s after the last edit via PATCH /project/context-trees/:projectId.
import { projectApi } from '../api/endpoints';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { Command } from './contextBuildings.svelte';

export interface RawContextTree {
  id: string;
  position: [number, number];
  elevation: number;
  height: number;
  hidden?: boolean;
  crownDiameter?: number;
  species?: string;
  source?: 'register' | 'osm' | 'fill' | 'topoexport' | 'lidar' | 'canopy' | 'ortho';
}

export const TREE_SOURCE_LABEL: Record<string, string> = {
  register: 'Tree register',
  osm: 'OpenStreetMap',
  fill: 'Generated (wooded area)',
  lidar: 'Detected from laser scan',
  canopy: 'Detected from canopy height map',
  ortho: 'Detected from aerial photo'
};

export class ContextTreesStore {
  entities = $state.raw<RawContextTree[]>([]);
  selectedId = $state<string | null>(null);
  hiddenPreviewId = $state<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;
  private dirty = false;
  private failing = false;

  constructor(
    private projectId: string,
    private record: (cmd: Command) => void
  ) {}

  load(raw: unknown) {
    this.entities = Array.isArray(raw) ? (raw as RawContextTree[]).filter((t) => t && Array.isArray(t.position)) : [];
  }

  getById(id: string) {
    return this.entities.find((t) => t.id === id);
  }

  get selected() {
    return this.selectedId === null ? undefined : this.getById(this.selectedId);
  }

  select(id: string | null) {
    this.selectedId = id;
  }

  setHidden(id: string, hidden: boolean) {
    const tree = this.getById(id);
    if (!tree || !!tree.hidden === hidden) return;
    const apply = (h: boolean) => {
      this.entities = this.entities.map((x) => (x.id === id ? { ...x, hidden: h } : x));
      this.triggerSave();
    };
    apply(hidden);
    this.record({ title: hidden ? t('Hide context tree') : t('Show tree'), redo: () => apply(hidden), undo: () => apply(!hidden) });
    if (hidden && this.selectedId === id) this.selectedId = null;
  }

  remove(id: string) {
    const index = this.entities.findIndex((t) => t.id === id);
    if (index === -1) return;
    const entity = this.entities[index];
    const redo = () => {
      this.entities = this.entities.filter((t) => t.id !== id);
      this.triggerSave();
    };
    const undo = () => {
      const next = [...this.entities];
      next.splice(Math.min(index, next.length), 0, entity);
      this.entities = next;
      this.triggerSave();
    };
    redo();
    this.record({ title: t('Delete context tree'), redo, undo });
    if (this.selectedId === id) this.selectedId = null;
  }

  private triggerSave() {
    this.dirty = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.persist(), 1000);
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
    if (this.saving) return this.triggerSave();
    this.saving = true;
    this.dirty = false;
    try {
      await projectApi.updateContextTrees(this.projectId, { trees: this.entities });
      this.failing = false;
    } catch (e) {
      console.error(e);
      if (!this.failing) notify.error(t("Couldn't save context trees"));
      this.failing = true;
    } finally {
      this.saving = false;
      if (this.dirty) this.triggerSave();
    }
  }
}
