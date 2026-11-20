// Eignungsprofil (Dok. 60, Stufen 1 und 2): Zustand des Reiters „Eignung“ im Schritt „Standort“ und des Berichtsblatts
// „Eignungsprofil“. Datenvertrag suitabilityTypes.ts.
// Je Projekt und Variante (?scenario=, wie Standort-Plan und Standortanalyse); neu laden bei Variantenwechsel und bei den Ereignissen
// 'suitabilityUpdated', 'siteMapUpdated', 'siteAnalysisUpdated' (die Eingaben ändern sich). Das Profil liegt am Projekt (Server):
// es beschreibt die geplante Nutzung und soll für alle Bearbeiter gleich sein; ohne Schreibrecht wechselt die Wahl nur lokal.
// Prüfliste (je Variante) und Berichtsblatt (am Projekt) speichert nur, wer Schreibrecht hat.
// Stufe 5 (Entscheidung B): Gewichte je Profil am Projekt (Schreibrecht wie die Profilwahl, ohne Schreibrecht nicht änderbar).
// Die Knöpfe ändern einen Entwurf (Anteil sofort sichtbar), gespeichert wird 400 ms nach dem letzten Klick.
import { http, TIMEOUT } from '../api/http';
import { on as onSocket } from '../socket';
import { notify, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import { normalizeWeights } from './suitabilityText';
import { WEIGHT_MAX, WEIGHT_MIN, type ChecklistItemId, type ChecklistStatus, type CriterionId, type SubAreaId, type SuitabilityProfile, type SuitabilityProfileId, type SuitabilityResponse } from './suitabilityTypes';

export type SuitabilityStatus = 'idle' | 'loading' | 'running' | 'ready' | 'unavailable' | 'error';

/** solange etwas gerechnet wird, so oft nachsehen (Ereignis kann verloren gehen) */
const POLL_MS = 6000;
/** Gewichte: so lange nach dem letzten Klick warten, bevor gespeichert wird */
const WEIGHT_SAVE_MS = 400;

/** Entwurf der Gewichte eines Profils (Eingabewerte); fehlende Einträge = Stand der Antwort */
interface WeightDraft {
  profile: SuitabilityProfileId;
  subAreas: Partial<Record<SubAreaId, number>>;
  criteria: Partial<Record<CriterionId, number>>;
}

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
  /** Vorgabe der Berichtsvorlage des Projektmodus (Dok. 61 §5.4), solange am Projekt nicht ausdrücklich gewählt */
  reportDefault = $state(false);
  /** Eignungsblätter im Bericht: ausdrücklich gewählt (am Projekt), sonst die Vorlage */
  get inReport(): boolean {
    const d = this.data;
    if (d?.report) return true;
    return d?.reportChosen ? false : this.reportDefault;
  }
  /**
   * Anhang der Berichtsblätter (Kriterientabelle, Prüfliste, Gewichte, alle Quellen; Konzept 61 §6): nur auf Wunsch, Vorgabe aus.
   * Wahl je Gerät (wie die übrigen Blattchips im Bericht), im Reiter „Eignung“ und im Bericht umschaltbar.
   */
  annex = $state<boolean>(storage.get('reportSuitabilityAnnex', false));
  /** Gewichte anpassen: Knöpfe je Zeile sichtbar */
  editWeights = $state(false);
  /** noch nicht gespeicherte Gewichte */
  weightDraft = $state<WeightDraft | null>(null);
  savingWeights = $state(false);
  private weightTimer: ReturnType<typeof setTimeout> | null = null;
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
    if (this.weightTimer) clearTimeout(this.weightTimer);
    this.weightTimer = null;
    this.weightDraft = null;
    this.editWeights = false;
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

  setAnnex(on: boolean) {
    this.annex = on;
    storage.set('reportSuitabilityAnnex', on);
  }

  /* ---------------- Gewichte (Stufe 5) ---------------- */

  /** Eingabewert eines Teilbereichs bzw. Kriteriums im gewählten Profil (Entwurf vor Antwort) */
  inputWeight(kind: 'sub', id: SubAreaId): number;
  inputWeight(kind: 'crit', id: CriterionId): number;
  inputWeight(kind: 'sub' | 'crit', id: string): number {
    const p = this.profile;
    const d = this.weightDraft?.profile === this.profileId ? this.weightDraft : null;
    if (kind === 'sub') {
      const v = d?.subAreas[id as SubAreaId];
      return v ?? p?.subAreas.find((a) => a.id === id)?.inputWeight ?? 0;
    }
    const v = d?.criteria[id as CriterionId];
    return v ?? p?.subAreas.flatMap((a) => a.criteria).find((c) => c.id === id)?.inputWeight ?? 0;
  }

  /** normierter Anteil (%) je Teilbereich bzw. je Kriterium eines Teilbereichs aus den Eingabewerten (inkl. Entwurf) */
  shares(kind: 'sub'): Record<string, number>;
  shares(kind: 'crit', area: SubAreaId): Record<string, number>;
  shares(kind: 'sub' | 'crit', area?: SubAreaId): Record<string, number> {
    const p = this.profile;
    if (!p) return {};
    const ids = kind === 'sub' ? p.subAreas.map((a) => a.id) : (p.subAreas.find((a) => a.id === area)?.criteria.map((c) => c.id) ?? []);
    const vals = ids.map((id) => (kind === 'sub' ? this.inputWeight('sub', id as SubAreaId) : this.inputWeight('crit', id as CriterionId)));
    const norm = normalizeWeights(vals);
    return Object.fromEntries(ids.map((id, i) => [id, norm[i]!]));
  }

  /** Entwurf weicht vom gespeicherten Stand ab bzw. das Profil hat angepasste Gewichte */
  get customWeights(): boolean {
    const p = this.profile;
    if (!p) return false;
    const d = this.weightDraft?.profile === this.profileId ? this.weightDraft : null;
    if (!d) return p.customWeights;
    return p.subAreas.some((a) => this.inputWeight('sub', a.id) !== a.defaultWeight || a.criteria.some((c) => this.inputWeight('crit', c.id) !== c.defaultWeight));
  }

  /**
   * Gewicht setzen (Eingabewert, ganze Zahl 0–100); je Ebene muss ein Gewicht über 0 bleiben. Gespeichert wird gebündelt nach
   * WEIGHT_SAVE_MS. false, wenn der Wert nicht geht (kein Schreibrecht, Ebene sonst ganz 0).
   */
  setWeight(kind: 'sub' | 'crit', id: SubAreaId | CriterionId, value: number): boolean {
    const p = this.profile;
    if (!this.canEdit || !p || !this.projectId) return false;
    const v = Math.max(WEIGHT_MIN, Math.min(WEIGHT_MAX, Math.round(value)));
    const level = kind === 'sub' ? p.subAreas.map((a) => a.id as string) : (p.subAreas.find((a) => a.criteria.some((c) => c.id === id))?.criteria.map((c) => c.id as string) ?? []);
    const sum = level.reduce((s, x) => s + (x === id ? v : kind === 'sub' ? this.inputWeight('sub', x as SubAreaId) : this.inputWeight('crit', x as CriterionId)), 0);
    if (!(sum > 0)) return false;
    const d: WeightDraft = this.weightDraft?.profile === this.profileId ? { ...this.weightDraft } : { profile: this.profileId, subAreas: {}, criteria: {} };
    if (kind === 'sub') d.subAreas = { ...d.subAreas, [id]: v };
    else d.criteria = { ...d.criteria, [id]: v };
    this.weightDraft = d;
    if (this.weightTimer) clearTimeout(this.weightTimer);
    this.weightTimer = setTimeout(() => void this.saveWeights(), WEIGHT_SAVE_MS);
    return true;
  }

  /** Entwurf speichern (Antwort ersetzt den Entwurf, wenn inzwischen nicht weiter verstellt wurde) */
  async saveWeights() {
    const id = this.projectId;
    const d = this.weightDraft;
    this.weightTimer = null;
    if (!id || !d || !this.canEdit) return;
    this.savingWeights = true;
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/weights${this.qs()}`, {
        profile: d.profile,
        ...(Object.keys(d.subAreas).length ? { subAreas: d.subAreas } : {}),
        ...(Object.keys(d.criteria).length ? { criteria: d.criteria } : {})
      });
      if (this.projectId !== id) return;
      if (this.weightDraft === d) this.weightDraft = null;
      this.adopt(r);
    } catch {
      if (this.weightDraft === d) this.weightDraft = null;
      notify.error(t('The weights could not be saved.'));
    } finally {
      this.savingWeights = false;
    }
  }

  /** Standardgewichte des gewählten Profils wiederherstellen */
  async resetWeights() {
    const id = this.projectId;
    if (!id || !this.canEdit) return;
    if (this.weightTimer) clearTimeout(this.weightTimer);
    this.weightTimer = null;
    this.weightDraft = null;
    this.savingWeights = true;
    try {
      const r = await http.put<SuitabilityResponse>(`/suitability/${id}/weights${this.qs()}`, { profile: this.profileId, reset: true });
      if (this.projectId === id) this.adopt(r);
    } catch {
      notify.error(t('The weights could not be saved.'));
    } finally {
      this.savingWeights = false;
    }
  }

  toggle(a: SubAreaId) {
    this.open_ = this.open_ === a ? null : a;
  }
}

export const suitability = new SuitabilityStore();
