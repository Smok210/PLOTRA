// Bebauungsplan-Steckbrief im Browser (Dok. 75 §3, Stufe 1): ein Speicher je geöffnetem Projekt. Steckbrief-Dialog, Standort-Panel
// und Statistik lesen daraus. Datenvertrag: bplanTypes.ts (GET/PUT /api/bplan/:projectId).
import { http } from '../api/http';
import { miscApi } from '../api/endpoints';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BplanFile, BplanRecord, BplanResponse, BplanZone } from './bplanTypes';

const empty = (): BplanRecord => ({ zones: [], files: [] });
let seq = 0;
/** neue Kennung eines Baugebiets (eindeutig im Steckbrief) */
export const zoneId = (taken: string[]): string => {
  let id: string;
  do id = `z${Date.now().toString(36)}${(seq++).toString(36)}`;
  while (taken.includes(id));
  return id;
};

class BplanStore {
  projectId = $state<string | null>(null);
  record = $state<BplanRecord | null>(null);
  status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  saving = $state(false);
  /** Steckbrief-Dialog (einmal im Arbeitsbereich eingehängt) */
  dialogOpen = $state(false);

  open(projectId: string) {
    if (this.projectId === projectId) return;
    this.projectId = projectId;
    this.record = null;
    void this.load();
  }

  close() {
    this.projectId = null;
    this.record = null;
    this.status = 'idle';
    this.dialogOpen = false;
  }

  /** das für das Grundstück maßgebliche Baugebiet */
  get activeZone(): BplanZone | null {
    const r = this.record;
    if (!r?.zones.length) return null;
    return r.zones.find((z) => z.id === r.activeZoneId) ?? r.zones[0];
  }

  async load() {
    const id = this.projectId;
    if (!id) return;
    this.status = 'loading';
    try {
      const r = await http.get<BplanResponse>(`/bplan/${id}`);
      if (this.projectId !== id) return;
      this.record = r.record;
      this.status = 'ready';
    } catch {
      if (this.projectId === id) this.status = 'error';
    }
  }

  /** ganzen Steckbrief speichern; bei Fehler bleibt der bisherige Stand */
  async save(next: BplanRecord): Promise<boolean> {
    const id = this.projectId;
    if (!id) return false;
    this.saving = true;
    try {
      const body = { ...next, files: next.files.map((f) => ({ fileId: f.fileId, name: f.name })) };
      delete (body as { updatedAt?: string }).updatedAt;
      const r = await http.put<BplanResponse>(`/bplan/${id}`, body);
      if (this.projectId === id) this.record = r.record;
      return true;
    } catch {
      notify.error(t('The zoning record could not be saved.'));
      return false;
    } finally {
      this.saving = false;
    }
  }

  /** Planunterlage hochladen (vorhandener Upload) – gibt den Eintrag für den Steckbrief zurück */
  async upload(file: File): Promise<BplanFile | null> {
    const id = this.projectId;
    if (!id) return null;
    try {
      const r = await miscApi.upload(file, id);
      return { fileId: String(r.fileId), name: String(r.originalFileName ?? file.name), urls: (r.urls as string[]) ?? [], url: r.url as string, type: r.type as 'pdf' | 'image' };
    } catch {
      notify.error(t('The plan could not be uploaded. Use a PDF, PNG or JPEG file.'));
      return null;
    }
  }

  draft(): BplanRecord {
    return this.record ? (JSON.parse(JSON.stringify(this.record)) as BplanRecord) : empty();
  }
}

export const bplan = new BplanStore();
