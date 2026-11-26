// Isometrie für die Projektübersicht: der Arbeitsbereich nimmt nach dem Öffnen (sobald die Szene steht) und nach dem
// Speichern eine Isometrie der geplanten Gebäude auf und legt sie am Projekt ab. Gedrosselt: erst nach einer Ruhezeit ohne
// weitere Änderung, höchstens alle `minGapMs`, in einer Leerlaufphase des Browsers; ein unverändertes Bild wird nicht erneut
// geschickt. Fehler bleiben still – die Übersicht zeigt dann weiter das Grundstück.

export interface IsoSnapshotOptions {
  /** Bild aufnehmen (JPEG-Data-URL) oder null (nichts aufzunehmen) */
  capture: () => string | null;
  upload: (image: string) => Promise<unknown>;
  /** Szene bereit (geladen, gespeichert, Seite sichtbar)? Sonst später erneut versuchen */
  ready: () => boolean;
  /** Ruhezeit nach der letzten Anforderung */
  settleMs?: number;
  /** Mindestabstand zwischen zwei Aufnahmen */
  minGapMs?: number;
  now?: () => number;
}

export class IsoSnapshot {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private idle: number | undefined;
  private last = -Infinity;
  private lastImage: string | null = null;
  private busy = false;
  private disposed = false;
  private readonly settleMs: number;
  private readonly minGapMs: number;
  private readonly now: () => number;

  constructor(private readonly o: IsoSnapshotOptions) {
    this.settleMs = o.settleMs ?? 5000;
    this.minGapMs = o.minGapMs ?? 30_000;
    this.now = o.now ?? (() => Date.now());
  }

  /** Aufnahme anfordern; jede weitere Anforderung verschiebt sie um die Ruhezeit */
  schedule() {
    if (this.disposed) return;
    this.arm(this.settleMs);
  }

  private arm(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fire(), ms);
  }

  private fire() {
    if (this.disposed) return;
    if (this.busy || !this.o.ready()) return this.arm(this.settleMs);
    const wait = this.last + this.minGapMs - this.now();
    if (wait > 0) return this.arm(wait);
    const run = () => {
      this.idle = undefined;
      void this.run();
    };
    if (typeof requestIdleCallback === 'function') this.idle = requestIdleCallback(run, { timeout: 2000 });
    else run();
  }

  /** sofort aufnehmen und ablegen (ohne Ruhezeit und Drossel) */
  async run(): Promise<void> {
    if (this.disposed || this.busy || !this.o.ready()) return;
    this.busy = true;
    this.last = this.now();
    try {
      const img = this.o.capture();
      if (!img || img === this.lastImage) return;
      await this.o.upload(img);
      this.lastImage = img;
    } catch (e) {
      console.warn('[iso] Aufnahme fehlgeschlagen', e);
    } finally {
      this.busy = false;
    }
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    if (this.idle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(this.idle);
  }
}
