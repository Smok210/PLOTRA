// Eignungsprofil (Dok. 60, Stufen 1 und 2): Zustand des Reiters „Eignung“ im Schritt „Standort“ und des Berichtsblatts
// „Eignungsprofil“. Datenvertrag suitabilityTypes.ts.
// Je Projekt und Variante (?scenario=, wie Standort-Plan und Standortanalyse); neu laden bei Variantenwechsel und bei den Ereignissen
// 'suitabilityUpdated', 'siteMapUpdated', 'siteAnalysisUpdated' (die Eingaben ändern sich). Das Profil liegt am Projekt (Server):
// es beschreibt die geplante Nutzung und soll für alle Bearbeiter gleich sein; ohne Schreibrecht wechselt die Wahl nur lokal.
// Prüfliste (je Variante) und Berichtsblatt (am Projekt) speichert nur, wer Schreibrecht hat.
import { http, TIMEOUT } from '../api/http';
import { on as onSocket } from '../socket';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { ChecklistItemId, ChecklistStatus, CriterionId, SubAreaId, SuitabilityProfile, SuitabilityProfileId, SuitabilityResponse } from './suitabilityTypes';

export type SuitabilityStatus = 'idle' | 'loading' | 'running' | 'ready' | 'unavailable' | 'error';

/** solange etwas gerechnet wird, so oft nachsehen (Ereignis kann verloren gehen) */
const POLL_MS = 6000;

class SuitabilityStore {
  projectId = $state<string | null>(null);
  scenarioId: string | null = null;
  status = $state<SuitabilityStatus>('idle');
  data = $state.raw<SuitabilityResponse | null>(null);
  /** gewähltes Profil (aus der Antwort; ohne Schreibrecht nur lokal geändert) */
  profileId = $state<SuitabilityProfileId>('family');
  canEdit = $state(false);
  /** aufgeklappter Teilbereich */
  open_ = $state<SubAreaId | null>(null);
  /** gerade gesendete Markierung (Kriterium) */
  saving = $state<CriterionId | null>(null);
  /** gerade gesendeter Prüflistenpunkt */
  savingItem = $state<ChecklistItemId | null>(null);
  /** Berichtsblatt wird gerade umgeschaltet */
  savingReport = $state(false);
  private localProfile = false;
  private off: (() => void) | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;

  readonly profile: SuitabilityProfile | null = $derived(this.data?.profiles?.[this.profileId] ?? null);

  open(projectId: string, scenarioId: string | null, canEdit: boolean) {
    this.canEdit = canEdit;
    if (this.projectId === projectId) {
      if (scenarioId === this.scenarioId) return;
      this.scenarioId = scenarioId;
      this.data = null;
      void this.load();
      return;
    }
    this.close();
    this.projectId = projectId;
    this.scenarioId = scenarioId;
    const mine = (p: unknown) => p === projectId || (p as { projectId?: string } | null)?.projectId === projectId;
    const offs = [
      onSocket('suitabilityUpdated', (p) => mine(p) && void this.load()),
      onSocket('siteMapUpdated', (p) => mine(p) && void this.load()),
      onSocket('siteAnalysisUpdated', (p) => mine(p) && void this.load()),
    ];
    this.off = () => offs.forEach((f) => f());
    void this.load();
  }

  close() {
    this.off?.();
    this.off = null;
    if (this.poll) clearTimeout(this.poll);
    this.poll = null;
    this.projectId = null;
    this.scenarioId = null;
    this.data = null;
    this.status = 'idle';
    this.open_ = null;
    this.localProfile = false;
  }

  private qs(): string {
    return this.scenarioId ? `?scenario=${encodeURIComponent(this.scenarioId)}` : '';
  }

  private adopt(r: SuitabilityResponse) {
    this.data = r;
    if (!this.localProfile) this.profileId = r.profile;
    this.status = r.status === 'running' ? 'running' : r.status === 'unavailable' ? 'unavailable' : 'ready';
    if (this.poll) clearTimeout(this.poll);
    this.poll = r.status === 'running' ? setTimeout(() => void this.load(), POLL_MS) : null;
  }

  async load() {
    const id = this.projectId;
    if (!id) return;
    const sc = this.scenarioId;
    if (!this.data) this.status = 'loading';
    try {
      const r = await http.get<SuitabilityResponse>(`/suitability/${id}${this.qs()}`, { timeout: TIMEOUT.long });
      if (this.projectId !== id || this.scenarioId !== sc) return;
      this.adopt(r);
    } catch {
      if (this.projectId === id && this.scenarioId === sc) this.status = this.data ? 'ready' : 'error';
    }
  }

  /** Profil wählen: mit Schreibrecht am Projekt speichern, sonst nur hier */
  async setProfile(p: SuitabilityProfileId) {
    const id = this.projectId;
    if (!id || p === this.profileId) return;
    this.profileId = p;
    if (!this.canEdit) {
      this.localProfile = true;
      return;
    }
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/profile${this.qs()}`, { profile: p });
      if (this.projectId === id) this.adopt(r);
    } catch {
      notify.error(t('The suitability profile could not be saved.'));
    }
  }

  /** Ausschlussgrund bzw. fehlende Prüfung als geprüft markieren oder die Markierung zurücknehmen */
  async setChecked(criterion: CriterionId, kind: 'found' | 'missing', checked: boolean) {
    const id = this.projectId;
    if (!id || !this.canEdit) return;
    const sc = this.scenarioId;
    this.saving = criterion;
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/marks${this.qs()}`, { criterion, kind, checked });
      if (this.projectId === id && this.scenarioId === sc) this.adopt(r);
    } catch {
      notify.error(t('The check mark could not be saved.'));
    } finally {
      this.saving = null;
    }
  }

  /** Prüflistenpunkt: Status und (optional) Notiz; ohne `note` bleibt die Notiz, wie sie ist */
  async setChecklist(item: ChecklistItemId, status: ChecklistStatus, note?: string) {
    const id = this.projectId;
    if (!id || !this.canEdit) return;
    const sc = this.scenarioId;
    this.savingItem = item;
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/checklist${this.qs()}`, { item, status, ...(note !== undefined ? { note } : {}) });
      if (this.projectId === id && this.scenarioId === sc) this.adopt(r);
    } catch {
      notify.error(t('The checklist could not be saved.'));
    } finally {
      this.savingItem = null;
    }
  }

  /** Berichtsblatt „Eignungsprofil“ in die Präsentationsblätter aufnehmen bzw. herausnehmen (am Projekt) */
  async setReport(on: boolean): Promise<boolean> {
    const id = this.projectId;
    if (!id || !this.canEdit) return false;
    this.savingReport = true;
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/report${this.qs()}`, { report: on });
      if (this.projectId === id) this.adopt(r);
      return true;
    } catch {
      notify.error(t('The report sheet could not be saved.'));
      return false;
    } finally {
      this.savingReport = false;
    }
  }

  toggle(a: SubAreaId) {
    this.open_ = this.open_ === a ? null : a;
  }
}

export const suitability = new SuitabilityStore();
