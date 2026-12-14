// Bebauungsplan-Steckbrief im Browser (Dok. 75 §3, Stufe 1): ein Speicher je geöffnetem Projekt. Steckbrief-Dialog, Standort-Panel
// und Statistik lesen daraus. Datenvertrag: bplanTypes.ts (GET/PUT /api/bplan/:projectId).
import { http, TIMEOUT } from '../api/http';
import { miscApi } from '../api/endpoints';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BplanFile, BplanGeoref, BplanRecord, BplanResponse, BplanShared, BplanWindow, BplanZone } from './bplanTypes';

/** Vorschlag aus dem Lesen der Planunterlagen (POST /bplan/:id/read) */
export interface BplanProposal {
  record: Pick<BplanRecord, 'planName' | 'stage' | 'date' | 'baunvo'> & { zones: BplanZone[] };
  /** Fundstelle je Baugebiet, gleiche Reihenfolge wie zones */
  evidence: string[];
  remarks: string;
  scale?: string;
}
/** Einpassung des Blatts und Vorschlag des Baugebiets am Grundstück (Antwort von POST /bplan/:id/read) */
export interface BplanPlacement {
  trusted: boolean;
  georef?: BplanGeoref;
  suggestion?: { index: number; distance: number; ambiguous: boolean };
  reason?: string;
}
/** Plan, den der Dienst am Grundstück als PDF führt (GET /bplan/:id/plan-documents) */
export interface PlanDocument {
  id: string;
  /** Name der Unterlage; fehlt er, gilt die Kennung */
  name?: string;
  /** Bezeichnung des Plans, wenn sie von der Kennung abweicht */
  plan?: string;
  part?: 'drawing' | 'text';
  date?: string;
  kind: 'bplan' | 'older';
  source: string;
  attribution: string;
  license: string;
}
/** Plan an einem Punkt der Karte, mit seinen Unterlagen (GET /bplan/:id/plans-at) */
export interface PlanBrief {
  name: string;
  date?: string;
  kind: 'bplan' | 'older';
  /** Plan im Verfahren (Entwurf) */
  draft: boolean;
  /** Verfahrensstand im Wortlaut */
  stage?: string;
  source: string;
  attribution: string;
  license: string;
  documents: { id: string; name: string; part?: 'drawing' | 'text' }[];
}
/** so lange darf das Lesen dauern (viele Bilder, große Blätter) */
const READ_TIMEOUT = 4 * 60_000;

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
  /** von anderen Nutzern für den Plan am Grundstück bestätigte Werte (nur, solange das Projekt keine eigenen hat) */
  shared = $state<BplanShared | null>(null);
  status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  saving = $state(false);
  /** Steckbrief-Dialog (einmal im Arbeitsbereich eingehängt); beim Schließen werden die Wartenden von openForRead geweckt */
  #dialogOpen = $state(false);
  #waiters: (() => void)[] = [];
  get dialogOpen() {
    return this.#dialogOpen;
  }
  set dialogOpen(v: boolean) {
    this.#dialogOpen = v;
    if (!v) {
      const w = this.#waiters;
      this.#waiters = [];
      for (const f of w) f();
    }
  }
  /** Unterlagen, die der Dialog beim Öffnen übernimmt und sofort lesen lässt (aus dem Chat, Dok. 88 §14) */
  pendingRead = $state.raw<BplanFile[] | null>(null);

  /** Steckbrief mit diesen Unterlagen öffnen und lesen lassen; löst auf, sobald der Dialog geschlossen ist */
  openForRead(files: BplanFile[]): Promise<void> {
    this.pendingRead = files;
    this.dialogOpen = true;
    return new Promise((resolve) => this.#waiters.push(resolve));
  }

  open(projectId: string) {
    if (this.projectId === projectId) return;
    this.projectId = projectId;
    this.record = null;
    void this.load();
  }

  close() {
    this.projectId = null;
    this.record = null;
    this.shared = null;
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
      this.shared = r.shared ?? null;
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
      if (this.projectId === id) {
        this.record = r.record;
        if (r.record?.zones.length) this.shared = null;
      }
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

  /** Planunterlagen von Claude lesen lassen; der Vorschlag wird nicht gespeichert */
  async read(fileIds: string[], scenarioId?: string | null): Promise<{ proposal: BplanProposal; placement: BplanPlacement | null } | null> {
    const id = this.projectId;
    if (!id || !fileIds.length) return null;
    try {
      const r = await http.post<{ proposal: BplanProposal; placement?: BplanPlacement | null }>(`/bplan/${id}/read${scenarioId ? `?scenario=${encodeURIComponent(scenarioId)}` : ''}`, { fileIds }, { timeout: READ_TIMEOUT });
      return { proposal: r.proposal, placement: r.placement ?? null };
    } catch (e) {
      const status = (e as { status?: number })?.status;
      notify.error(
        status === 429
          ? t('The hourly limit for reading plans is reached. Please try again later.')
          : status === 503
            ? t('Reading plans is not available right now.')
            : status === 413
              ? t('The plan documents are too large to read in one pass.')
              : t('The plan could not be read. You can enter the values by hand.')
      );
      return null;
    }
  }

  /** Pläne, die das Amt am Grundstück als PDF führt (zurzeit Hamburg) */
  async planDocuments(scenarioId?: string | null): Promise<PlanDocument[]> {
    const id = this.projectId;
    if (!id) return [];
    try {
      const r = await http.get<{ documents: PlanDocument[] }>(`/bplan/${id}/plan-documents`, scenarioId ? { query: { scenario: scenarioId } } : undefined);
      return r.documents ?? [];
    } catch {
      return [];
    }
  }

  /** Pläne, die die eingeblendeten Planebenen an einem Punkt als Fläche zeigen (Klick in der 3D-Ansicht); leer ohne Treffer */
  async plansAt(projectId: string, lon: number, lat: number, layerIds: string[]): Promise<PlanBrief[]> {
    // der Speicher ist nicht in jedem Schritt geöffnet (erst Standort/Auswerten laden den Steckbrief): Projekt vom Aufrufer
    const id = projectId;
    if (!id) return [];
    try {
      const r = await http.get<{ plans: PlanBrief[]; unavailable?: boolean }>(`/bplan/${id}/plans-at`, { query: { lon: lon.toFixed(6), lat: lat.toFixed(6), layers: layerIds.slice(0, 8).join(',') }, timeout: TIMEOUT.long });
      return r.plans ?? [];
    } catch {
      return [];
    }
  }

  /** Plan vom Amt holen und als Unterlage des Projekts ablegen */
  async fetchPlan(docId: string, scenarioId?: string | null): Promise<BplanFile | null> {
    const id = this.projectId;
    if (!id) return null;
    try {
      const r = await http.post<{ file: BplanFile }>(`/bplan/${id}/fetch-plan${scenarioId ? `?scenario=${encodeURIComponent(scenarioId)}` : ''}`, { id: docId }, { timeout: TIMEOUT.long });
      return r.file;
    } catch {
      notify.error(t('The plan could not be fetched from the authority.'));
      return null;
    }
  }

  /** Baufenster aus der eingepassten Planzeichnung erkennen lassen (nur farbige PDF-Pläne); null bei Fehler */
  /** Teilblatt einer Collage (georef.crop) als eigene Bilddatei des Projekts */
  async panel(georef: BplanGeoref): Promise<{ fileId: string; name: string } | null> {
    const id = this.projectId;
    if (!id) return null;
    try {
      return await http.post<{ fileId: string; name: string }>(`/bplan/${id}/panel`, { georef }, { timeout: TIMEOUT.long });
    } catch {
      return null;
    }
  }

  async windows(georef: BplanGeoref): Promise<BplanWindow[] | null> {
    const id = this.projectId;
    if (!id) return null;
    try {
      const r = await http.post<{ windows: BplanWindow[] }>(`/bplan/${id}/windows`, { georef }, { timeout: TIMEOUT.long });
      return r.windows ?? [];
    } catch {
      notify.error(t('The building windows could not be determined.'));
      return null;
    }
  }

  draft(): BplanRecord {
    return this.record ? (JSON.parse(JSON.stringify(this.record)) as BplanRecord) : empty();
  }
}

export const bplan = new BplanStore();
