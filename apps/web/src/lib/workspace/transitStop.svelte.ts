// Steckbrief einer Haltestelle im Standort-Plan (GET /api/transit-stop/:projectId): Klick auf einen Haltestellenpunkt in „Netz &
// Struktur“ oder auf der Ebene „ÖPNV“ zeigt die Linien, die dort abfahren, mit Takt (werktags 7–9 Uhr, Fahrplandatei der API).
// Die Karte steht am Mauszeiger (TransitStopCard.svelte). Antworten je Punkt gemerkt, solange die Seite offen ist.
import { http } from '../api/http';

export type TransitMode = 'bus' | 'tram' | 'subway' | 'rail' | 'other';

export interface TransitStopLine {
  name: string;
  mode: TransitMode;
  /** Abfahrten je Stunde, beide Richtungen */
  perHour: number;
  /** Takt je Richtung (min), null unter einer Fahrt je Stunde und Richtung */
  everyMin: number | null;
}

export interface TransitStopInfo {
  name: string | null;
  distM: number;
  lines: TransitStopLine[];
  perHour: number;
  day: number;
  window: string;
  refDate: string;
  source: string;
}

export type TransitStopAnswer = { status: 'ok'; stop: TransitStopInfo } | { status: 'none' } | { status: 'nodata' };

class TransitStopStore {
  open = $state(false);
  /** Klickpunkt im Fenster (px) */
  x = $state(0);
  y = $state(0);
  loading = $state(false);
  failed = $state(false);
  /** Name und Art aus dem Plan (OSM) – Titel, solange die Antwort fehlt oder keine Station passt */
  osmName = $state<string | null>(null);
  osmKind = $state<'tram' | 'rail' | 'bus'>('bus');
  answer = $state.raw<TransitStopAnswer | null>(null);
  private seq = 0;
  private cache = new Map<string, TransitStopAnswer>();

  async show(projectId: string, x: number, y: number, lon: number, lat: number, name: string | undefined, kind: 'tram' | 'rail' | 'bus') {
    const mine = ++this.seq;
    this.x = x;
    this.y = y;
    this.osmName = name ?? null;
    this.osmKind = kind;
    this.failed = false;
    this.open = true;
    const key = `${projectId}|${lon.toFixed(5)}|${lat.toFixed(5)}|${name ?? ''}`;
    const hit = this.cache.get(key);
    if (hit) {
      this.answer = hit;
      this.loading = false;
      return;
    }
    this.answer = null;
    this.loading = true;
    try {
      const q = new URLSearchParams({ lon: lon.toFixed(6), lat: lat.toFixed(6), ...(name ? { name } : {}) });
      const r = await http.get<TransitStopAnswer>(`/transit-stop/${projectId}?${q}`);
      this.cache.set(key, r);
      if (mine !== this.seq) return;
      this.answer = r;
    } catch {
      if (mine !== this.seq) return;
      this.failed = true;
    } finally {
      if (mine === this.seq) this.loading = false;
    }
  }

  close() {
    this.seq++;
    this.open = false;
    this.loading = false;
  }
}

export const transitStop = new TransitStopStore();
