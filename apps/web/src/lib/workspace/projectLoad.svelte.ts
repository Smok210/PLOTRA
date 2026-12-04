// Ladefortschritt beim Öffnen eines Projekts (Ladebild mit dem Logo, workspace/ProjectLoader.svelte).
// Die Schritte sind die echten Ladevorgänge: Projekt und Variante (store.load), 3D-Szene, Grundkarte mit Gelände und
// Umgebung (Viewport). Jeder meldet sich selbst fertig; es gibt keinen geschätzten Fortschritt.
// Der Zustand liegt auf Modulebene und das Ladebild in App.svelte: so steht es schon, während der Arbeitsbereich
// nachgeladen wird, und übersteht den Wechsel /project/:id → /project/:id/scenario/:id.

export const LOAD_STEPS = ['project', 'scenario', 'scene', 'ground', 'context'] as const;
export type LoadStep = (typeof LOAD_STEPS)[number];
export type LoadState = 'pending' | 'active' | 'done' | 'skipped';

/** Mindestdauer des Ladebilds: ein fertig zwischengespeichertes Projekt soll nicht nur aufblitzen. */
const MIN_VISIBLE_MS = 900;
/** Zeit für das Schließen des Umrisses, bevor das Ladebild weicht. */
const CLOSE_MS = 700;
/** Obergrenze nach dem Laden der Variante: Karte und Umgebung dürfen den Arbeitsbereich nicht aufhalten. */
// 22.11.2026 von 10 s auf 25 s: Umgebungsgebäude brauchen auf dem Server teils länger; leere Szene nach dem Ladebild vermeiden
const MAX_AFTER_SCENARIO_MS = 25000;
/** Obergrenze, solange das amtliche 3D-Modell der Umgebung nachweislich noch geholt wird (erster Abruf eines Gebiets). */
// 04.12.2026: die Szene öffnete nach 25 s ohne Umgebungsgebäude; der erste LoD2-Abruf dauert auf dem Server oft länger.
// Das Ladebild bleibt, bis die Gebäude in der Szene stehen oder der Server meldet, dass keine kommen.
const MAX_FETCHING_MS = 180000;

const fresh = (): Record<LoadStep, LoadState> => ({ project: 'pending', scenario: 'pending', scene: 'pending', ground: 'pending', context: 'pending' });

class ProjectLoad {
  /** Ladebild sichtbar */
  open = $state(false);
  /** alle Schritte fertig: der Umriss schließt sich */
  complete = $state(false);
  states = $state<Record<LoadStep, LoadState>>(fresh());
  /** Projektname, sobald das Projekt geladen ist */
  name = $state('');
  projectId: string | null = null;
  /** die Umgebung wird beim Server erstmals geholt: längere Obergrenze, eigener Text im Ladebild */
  fetching = $state(false);
  private startedAt = 0;
  private cap: ReturnType<typeof setTimeout> | undefined;
  private timers: ReturnType<typeof setTimeout>[] = [];

  /** Schritte, die für dieses Projekt anfallen (ohne übersprungene) */
  get steps(): LoadStep[] {
    return LOAD_STEPS.filter((s) => this.states[s] !== 'skipped');
  }
  get doneCount(): number {
    return this.steps.filter((s) => this.states[s] === 'done').length;
  }

  /**
   * Öffnen eines Projekts beginnt. Je Projekt einmal: ein laufendes Ladebild läuft weiter, und der Wechsel der Variante
   * im geöffneten Projekt zeigt es nicht erneut (dort lädt nur die Variante, mit dem kleinen Kreisel).
   */
  begin(projectId: string) {
    if (this.projectId === projectId) return;
    this.clearTimers();
    this.projectId = projectId;
    this.name = '';
    this.states = { ...fresh(), project: 'active', scenario: 'active' };
    this.complete = false;
    this.fetching = false;
    this.open = true;
    this.startedAt = Date.now();
  }

  /** Die Umgebung wird noch geholt und kommt sicher nach: das Ladebild wartet länger darauf als auf einen ausbleibenden Schritt. */
  extend() {
    if (!this.open || this.complete) return;
    this.fetching = true;
    clearTimeout(this.cap);
    this.cap = setTimeout(() => this.cancel(), MAX_FETCHING_MS);
  }

  start(step: LoadStep) {
    if (this.open && this.states[step] === 'pending') this.states[step] = 'active';
  }

  done(step: LoadStep) {
    if (!this.open || this.states[step] === 'done') return;
    this.states[step] = 'done';
    if (import.meta.env.DEV) console.info(`[Ladebild] ${step} fertig nach ${Date.now() - this.startedAt} ms`);
    // nach der Variante folgen Szene, Karte und Umgebung; bleiben sie aus, gibt die Obergrenze den Arbeitsbereich frei
    if (step === 'scenario' && !this.fetching) {
      clearTimeout(this.cap);
      this.cap = setTimeout(() => this.cancel(), MAX_AFTER_SCENARIO_MS);
    }
    this.check();
  }

  /** Schritt fällt für dieses Projekt nicht an (z. B. noch kein Projektgebiet). */
  skip(step: LoadStep) {
    if (!this.open || this.states[step] === 'done') return;
    this.states[step] = 'skipped';
    this.check();
  }

  /** Ladebild sofort schließen (Fehler, Verlassen des Arbeitsbereichs, Obergrenze). */
  cancel() {
    this.clearTimers();
    this.open = false;
    this.complete = false;
  }

  /** Projekt verlassen: beim nächsten Öffnen, auch desselben Projekts, erscheint das Ladebild wieder. */
  leave() {
    this.cancel();
    this.projectId = null;
  }

  private check() {
    if (this.complete || this.steps.some((s) => this.states[s] !== 'done')) return;
    const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - this.startedAt));
    this.clearTimers();
    this.timers.push(
      setTimeout(() => {
        this.complete = true;
        this.timers.push(setTimeout(() => this.cancel(), CLOSE_MS));
      }, wait)
    );
  }

  private clearTimers() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    clearTimeout(this.cap);
    this.cap = undefined;
  }
}

export const projectLoad = new ProjectLoad();
