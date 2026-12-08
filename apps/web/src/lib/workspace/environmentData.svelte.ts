// Geladene Umweltdaten je Gebäude und Anzeige des Farbsaums (Dok. 49, Paket U4). Die Werte gelten für die Geometrie,
// für die sie geholt wurden (geometrySignature); eigene Korrekturen ändern sie nicht, sie liegen am Gebäude.
import { environmentApi } from '../api/endpoints';
import { ApiError } from '../api/http';
import { openUpgrade, storage } from '../stores/ui';
import type { BuildingObject } from '../types';
import type { BandMode, SiteEnvironment } from './environment';

export interface EnvEntry {
  status: 'loading' | 'done' | 'error';
  /** Geometrie, für die die Werte gelten */
  signature: string;
  environment: SiteEnvironment | null;
  /** Dienst auf dem Server abgeschaltet */
  disabled: boolean;
  timedOut: boolean;
  error: string | null;
}

/** Lage und Form der Fassaden: Mittellinien, Tiefen, Geschosse, Drehung, Lage (ohne Korrekturen) */
export function geometrySignature(b: BuildingObject): string {
  const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
  const fp = b.footprint as { width?: number; widths?: number[] };
  const r = (v: number) => Math.round(v * 10);
  return JSON.stringify({
    w: fp.width ?? null,
    ws: fp.widths ?? null,
    p: [r(b.transformation.position.x), r(b.transformation.position.y)],
    r: b.transformation.rotation,
    b: blocks.map((bl) => [bl.centerline.map((p) => [r(p.x), r(p.y)]), bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight, bl.widths ?? null])
  });
}

const BAND_MODES: readonly BandMode[] = ['off', 'noise', 'sun'];

class EnvironmentData {
  entries = $state<Record<string, EnvEntry>>({});
  bandMode = $state<BandMode>(BAND_MODES.includes(storage.get<BandMode>('envBandMode', 'off')) ? storage.get<BandMode>('envBandMode', 'off') : 'off');

  setBandMode(m: BandMode) {
    this.bandMode = BAND_MODES.includes(m) ? m : 'off';
    storage.set('envBandMode', this.bandMode);
  }

  entry(id: string): EnvEntry | undefined {
    return this.entries[id];
  }

  /** Werte gelten für die aktuelle Geometrie */
  isCurrent(b: BuildingObject): boolean {
    const e = this.entries[b.id];
    return !!e && e.status === 'done' && e.signature === geometrySignature(b);
  }

  /** Umweltdaten des Gebäudes, solange sie zur Geometrie passen */
  of(b: BuildingObject): SiteEnvironment | null {
    return this.isCurrent(b) ? (this.entries[b.id]?.environment ?? null) : null;
  }

  /** automatische Versuche je Gebäude und Geometrie (Leerantwort, Zeitüberschreitung, Fehler: bis zu drei) */
  private tries = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Von selbst laden (Nutzer 04.12.2026: Umweltdaten erst „nicht erkannt“, manuell problemlos): auch wenn sich die Geometrie seit
   * dem letzten Abruf geändert hat (Übernahme nach dem Berechnen) und nach Fehlern oder leeren Antworten – kurz verzögert, damit
   * sich die Geometrie erst setzt, und mit begrenzten Wiederholungen
   */
  autoLoad(projectId: string, b: BuildingObject): void {
    const e = this.entries[b.id];
    const signature = geometrySignature(b);
    if (e?.status === 'loading' && e.signature === signature) return;
    const bad = !e || e.signature !== signature || e.status === 'error' || (e.status === 'done' && !e.environment && !e.disabled);
    if (!bad) return;
    const key = `${b.id}|${signature}`;
    const n = this.tries.get(key) ?? 0;
    if (n >= 3) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tries.set(key, n + 1);
      void this.load(projectId, b);
    }, n === 0 ? 400 : 4000 * n);
  }

  async load(projectId: string, b: BuildingObject): Promise<void> {
    const signature = geometrySignature(b);
    if (this.entries[b.id]?.status === 'loading' && this.entries[b.id]?.signature === signature) return;
    this.entries[b.id] = { status: 'loading', signature, environment: null, disabled: false, timedOut: false, error: null };
    try {
      const r = await environmentApi.get({ projectId, building: $state.snapshot(b) });
      if (this.entries[b.id]?.signature !== signature) return;
      this.entries[b.id] = { status: 'done', signature, environment: r.environment, disabled: !r.enabled, timedOut: r.timedOut, error: null };
    } catch (err) {
      if (err instanceof ApiError && err.status === 461) {
        delete this.entries[b.id];
        openUpgrade('feature_gate');
        return;
      }
      if (this.entries[b.id]?.signature !== signature) return;
      this.entries[b.id] = { status: 'error', signature, environment: null, disabled: false, timedOut: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

export const environmentData = new EnvironmentData();
