// Detaillierte Grundrisse je Gebäude (Pro): Auftrag an den Server, Fortschritt per Socket, Variantenwahl je Block.
// Der Generator läuft ausschließlich auf dem Server; hier liegen nur Ergebnisse (FpPlan) und die Auswahl.
import { floorPlanApi, type StreetNoise } from '../api/endpoints';
import { ApiError } from '../api/http';
import { on } from '../socket';
import { notify, openUpgrade, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BuildingObject } from '../types';
import type { FpJob, FpPlan, FpVariant } from './floorPlanDto';

export type LegalState = 'SN' | 'BY';
/** Straßenlärm im geschlossenen Blockrand: 'auto' = Standard des Generators (Straßenseite laut, Hof ruhig) */
export type StreetNoiseSetting = 'auto' | StreetNoise;
/** Hauptwindrichtung (Herkunft, Grad ab Nord) oder null = keine Windregel */
export type WindSetting = number | null;

const STREET_NOISE: readonly StreetNoiseSetting[] = ['auto', 'quiet', 'moderate', 'loud', 'very_loud'];
const WIND_DIRS: readonly number[] = [0, 45, 90, 135, 180, 225, 270, 315];

/** Umweltangaben der Anfrage (nur gesetzte Werte, damit Cache-Schlüssel ohne Angaben unverändert bleiben) */
export function environmentBody(streetNoise: StreetNoiseSetting, windFromDeg: WindSetting): { streetNoise?: StreetNoise; windFromDeg?: number } {
  return {
    ...(streetNoise !== 'auto' ? { streetNoise } : {}),
    ...(windFromDeg !== null ? { windFromDeg } : {})
  };
}

interface Entry {
  job: FpJob | null;
  /** Signatur von Blockgeometrie und Einstellungen, für die das Ergebnis gilt (Änderung → veraltet) */
  signature: string;
  /** gewählte Variante je Block (Index in plan.variants) */
  choice: Record<number, number>;
  error: string | null;
  /**
   * Regel UMW-L12: Laubengang-Fassung an der Lärmseite, die der Server bewertet und nicht gewählt hat (Gebäude und Bewertung), zum
   * Übernehmen in der Karte
   */
  noiseAlternative?: { building: BuildingObject; summary_de: string } | null;
  /** Übernahme eines Gebäudes vom Server (Teilung nach Lärm, genutzte Ersatzteilungen) – siehe start `opts` */
  adopt?: { adopt: (nb: BuildingObject) => void; current?: () => BuildingObject | undefined; done?: boolean };
}

/**
 * Geometrie und Gebäudedaten, die das Ergebnis bestimmen: Mittellinien, Tiefe, Geschosse, Drehung, Wohnungsmix sowie
 * Lärm- und Besonnungswerte je Fassade am Gebäude (detailing.blocks[i].sideNoise / sideSun: eigene Korrekturen aus dem
 * Panel „Umwelt“, die der Server vor seinen Umweltdaten übernimmt; eine Korrektur macht das Ergebnis veraltet)
 */
export function buildingSignature(b: BuildingObject): string {
  const blocks = b.detailing.type === 'detailed' ? b.detailing.blocks : [];
  const fp = b.footprint as { width?: number; widths?: number[] };
  return JSON.stringify({
    w: fp.width ?? null,
    // Tiefe je Schenkel: eine geänderte Seitentiefe macht die Grundrisse veraltet, auch wenn die Mittellinien gleich bleiben
    ws: fp.widths ?? null,
    r: b.transformation.rotation,
    b: blocks.map((bl) => [bl.centerline.map((p) => [Math.round(p.x * 100), Math.round(p.y * 100)]), bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight, bl.widths ?? null]),
    m: b.targets?.targetUnitDistribution?.targetDistribution ?? null,
    n: blocks.map((bl) => (bl as { sideNoise?: unknown }).sideNoise ?? null),
    s: blocks.map((bl) => (bl as { sideSun?: unknown }).sideSun ?? null)
  });
}

/**
 * Signatur eines Ergebnisses: Gebäude plus die Einstellungen der Anfrage (Bundesland, Straßenlärm, Windrichtung).
 * Prüfung 15.11.2026: vorher blieb ein Ergebnis nach geänderter Lärm- oder Windeinstellung „aktuell“.
 */
export function planSignature(b: BuildingObject, legalState: LegalState, streetNoise: StreetNoiseSetting, windFromDeg: WindSetting): string {
  return `${buildingSignature(b)}|${JSON.stringify([legalState, environmentBody(streetNoise, windFromDeg)])}`;
}

function validStreetNoise(v: unknown): StreetNoiseSetting {
  return STREET_NOISE.includes(v as StreetNoiseSetting) ? (v as StreetNoiseSetting) : 'auto';
}

function validWind(v: unknown): WindSetting {
  return typeof v === 'number' && WIND_DIRS.includes(v) ? v : null;
}

class DetailedPlans {
  entries = $state<Record<string, Entry>>({});
  legalState = $state<LegalState>(storage.get<LegalState>('fpLegalState', 'SN'));
  streetNoise = $state<StreetNoiseSetting>(validStreetNoise(storage.get<unknown>('fpStreetNoise', 'auto')));
  windFromDeg = $state<WindSetting>(validWind(storage.get<unknown>('fpWindFromDeg', null)));
  private wired = false;

  setLegalState(s: LegalState) {
    this.legalState = s;
    storage.set('fpLegalState', s);
  }

  setStreetNoise(s: StreetNoiseSetting) {
    this.streetNoise = validStreetNoise(s);
    storage.set('fpStreetNoise', this.streetNoise);
  }

  setWindFromDeg(d: WindSetting) {
    this.windFromDeg = validWind(d);
    storage.set('fpWindFromDeg', this.windFromDeg);
  }

  /** Signatur für den Baukörper mit den aktuellen Einstellungen */
  signatureOf(b: BuildingObject): string {
    return planSignature(b, this.legalState, this.streetNoise, this.windFromDeg);
  }

  entry(buildingId: string): Entry | undefined {
    return this.entries[buildingId];
  }

  /** Ergebnis gilt noch für den aktuellen Baukörper und die aktuellen Einstellungen */
  isCurrent(b: BuildingObject): boolean {
    const e = this.entries[b.id];
    return !!e?.job && e.signature === this.signatureOf(b);
  }

  running(buildingId: string): boolean {
    const s = this.entries[buildingId]?.job?.status;
    return s === 'queued' || s === 'running';
  }

  /** gewählte Variante je Block mit Plan (nur aktuelle Ergebnisse) */
  selected(b: BuildingObject): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.isCurrent(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      const v = bl.plan?.variants[e.choice[bl.blockIndex] ?? 0];
      if (bl.plan && v) out.push({ blockIndex: bl.blockIndex, plan: bl.plan, variant: v });
    }
    return out;
  }

  /** vorläufige beste Variante je Block, solange gerechnet wird (Zwischenstand des Generators) */
  previews(b: BuildingObject): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.running(b.id) || e.signature !== this.signatureOf(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      const p = bl.plan ?? bl.preview ?? null;
      const v = p?.variants[bl.plan ? (e.choice[bl.blockIndex] ?? 0) : 0];
      if (p && v) out.push({ blockIndex: bl.blockIndex, plan: p, variant: v });
    }
    return out;
  }

  choose(buildingId: string, blockIndex: number, variant: number) {
    const e = this.entries[buildingId];
    if (e) e.choice = { ...e.choice, [blockIndex]: variant };
  }

  /**
   * `scenarioPrisms`: Baukörper der übrigen Gebäude des Szenarios (Besonnung des Grundrisses, UMW-B5). `opts.adopt`: übernimmt das
   * Gebäude, wenn der Server die Teilung mit den Lärmwerten neu abgeleitet hat (Regel UMW-L12) – 3D, Kennzahlen und Grundrisse zeigen
   * dann dieselbe Teilung. `opts.current` liefert das Gebäude, wie es jetzt im Arbeitsbereich steht: hat der Nutzer es während der
   * Anfrage geändert, wird nichts übernommen (seine Änderung bleibt, das Ergebnis gilt dann als veraltet). `opts.userProjectDefaults`:
   * Projekteinstellungen der Engine für diese Neuberechnung.
   */
  async start(
    projectId: string,
    b: BuildingObject,
    effort: 'fast' | 'normal' = 'normal',
    scenarioPrisms: { polygon: { x: number; y: number }[]; height: number }[] = [],
    opts: { adopt?: (nb: BuildingObject) => void; current?: () => BuildingObject | undefined; userProjectDefaults?: unknown } = {}
  ) {
    this.wire();
    const signature = this.signatureOf(b);
    const mix = Object.fromEntries((b.targets?.targetUnitDistribution?.targetDistribution ?? []).filter((d) => d.percentage > 0).map((d) => [d.name, d.percentage]));
    this.entries[b.id] = { job: null, signature, choice: {}, error: null };
    try {
      const job = await floorPlanApi.create({
        projectId,
        building: $state.snapshot(b),
        state: this.legalState,
        effort,
        ...(Object.keys(mix).length ? { mix } : {}),
        ...environmentBody(this.streetNoise, this.windFromDeg),
        ...(scenarioPrisms.length ? { scenarioPrisms } : {}),
        ...(opts.userProjectDefaults ? { userProjectDefaults: opts.userProjectDefaults } : {})
      });
      const { building: adopted, alternativeBuilding, ...jobView } = job;
      let sig = signature;
      if (adopted) {
        const nb = { ...(adopted as BuildingObject), id: b.id };
        // die Grundrisse entstehen aus diesem Gebäude; übernommen wird es nur, wenn das Gebäude seit der Anfrage unverändert ist
        sig = this.signatureOf(nb);
        const now = opts.current?.();
        if (opts.adopt && (!now || this.signatureOf(now) === signature)) opts.adopt(nb);
        else if (opts.adopt) notify.info(t('The building changed during the request – the noise-based division was not adopted. Calculate the floor plans again.'), t('Floor plans'));
      }
      const alt = jobView.noiseTeilung?.alternative;
      const noiseAlternative = alternativeBuilding && alt && !alt.selected ? { building: { ...(alternativeBuilding as BuildingObject), id: b.id }, summary_de: alt.summary_de } : null;
      this.entries[b.id] = { ...this.entries[b.id]!, job: jobView, signature: sig, noiseAlternative, ...(opts.adopt ? { adopt: { adopt: opts.adopt, current: opts.current } } : {}) };
      this.poll(job.id);
    } catch (err) {
      const e = this.entries[b.id]!;
      if (err instanceof ApiError && err.status === 461) {
        e.error = null;
        delete this.entries[b.id];
        openUpgrade(String(err.body?.reason) === 'OUT_OF_CREDITS' ? 'credit_cap_pro' : 'feature_gate');
        return;
      }
      e.error = err instanceof Error ? err.message : String(err);
      notify.error(e.error, t('Floor plans'));
    }
  }

  async cancel(buildingId: string) {
    const id = this.entries[buildingId]?.job?.id;
    if (!id) return;
    try {
      const job = await floorPlanApi.cancel(id);
      this.entries[buildingId]!.job = job;
    } catch {
      /* Auftrag ist bereits beendet */
    }
  }

  /** Rückfall ohne Socket (und für Zwischenstände): alle 3 s nachsehen, solange der Auftrag läuft */
  private poll(jobId: string) {
    const tick = () => {
      const e = Object.values(this.entries).find((x) => x.job?.id === jobId);
      if (!e?.job || (e.job.status !== 'queued' && e.job.status !== 'running')) return;
      void this.refresh(jobId).finally(() => setTimeout(tick, 3000));
    };
    setTimeout(tick, 3000);
  }

  private async refresh(jobId: string) {
    const bid = Object.keys(this.entries).find((k) => this.entries[k]?.job?.id === jobId);
    if (!bid) return;
    try {
      const { building: adopted, ...job } = await floorPlanApi.get(jobId);
      const e = this.entries[bid]!;
      const was = e.job?.status;
      // Block mit Grundriss aus einer Ersatzteilung: der Server schickt das Gebäude mit dieser Teilung (Befund, Lärm- und Mixangaben
      // passen dann zum Grundriss); übernommen nur, wenn das Gebäude seit der Anfrage unverändert ist, und nur einmal je Auftrag
      let adopt = e.adopt;
      if (adopted && job.status === 'done' && adopt && !adopt.done) {
        const nb = { ...(adopted as BuildingObject), id: bid };
        const now = adopt.current?.();
        if (!now || this.signatureOf(now) === e.signature) adopt.adopt(nb);
        adopt = { ...adopt, done: true };
      }
      this.entries[bid] = { ...e, job, ...(adopt ? { adopt } : {}) };
      if (job.status === 'failed' && was !== 'failed') notify.warning(job.error ?? t('No floor plan was found for this building.'), t('Floor plans'));
    } catch (err) {
      this.entries[bid]!.error = err instanceof Error ? err.message : String(err);
    }
  }

  private wire() {
    if (this.wired) return;
    this.wired = true;
    on('floorPlanProgress', (p: { jobId: string; status: FpJob['status']; progress: FpJob['progress'] }) => {
      const bid = Object.keys(this.entries).find((k) => this.entries[k]?.job?.id === p?.jobId);
      const e = bid ? this.entries[bid] : undefined;
      if (!e?.job) return;
      const before = e.job.progress;
      e.job = { ...e.job, status: p.status, progress: p.progress };
      // neuer Zwischenstand (bereits gefundene Varianten) oder nächster Abschnitt → sofort holen
      const newRev = (p.progress?.previewRev ?? 0) > (before?.previewRev ?? 0);
      const nextBlock = !!p.progress && !!before && p.progress.blockIndex !== before.blockIndex;
      if (newRev || nextBlock) void this.refresh(p.jobId);
    });
    on('floorPlanReady', (p: { jobId: string }) => void this.refresh(p?.jobId));
  }
}

export const detailedPlans = new DetailedPlans();
