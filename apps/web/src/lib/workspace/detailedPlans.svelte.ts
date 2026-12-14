// Detaillierte Grundrisse je Gebäude (Pro): Auftrag an den Server, Fortschritt per Socket, Variantenwahl je Block.
// Der Generator läuft ausschließlich auf dem Server; hier liegen nur Ergebnisse (FpPlan) und die Auswahl.
import { environmentApi, floorPlanApi, type StreetNoise } from '../api/endpoints';
import { ApiError } from '../api/http';
import { on } from '../socket';
import { notify, openUpgrade, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BuildingObject } from '../types';
import type { FpJob, FpPlan, FpVariant } from './floorPlanDto';
import { reverseRegion } from '../util/mapbox';
import { ASSUMED_WIND_DEG, FALLBACK_PROFILE, WIND_DIRS, isLegalState, lawOfRegion, resolveSetting, type DetectedLaw, type LegalState, type SiteRegion } from './siteDefaults';
import type { SiteWind } from './siteWind';
import { facadeGridOption, planGridOption, type FacadeDesign } from '../scene/facadeDesign';
import { isStaffelBlock } from './groundBlock';
import { stackOps } from '@plotra/engine/stack';

export type { LegalState } from './siteDefaults';
/**
 * Straßenlärm von Hand – nur der Rückfall ohne Lärmdaten (mit Werten der Lärmkarte lässt der Server ihn weg): 'auto' = Standard des
 * Generators (Straßenseite laut, Hof ruhig)
 */
export type StreetNoiseSetting = 'auto' | StreetNoise;
/** Hauptwindrichtung (Herkunft, Grad ab Nord) oder null = keine Windregel */
export type WindSetting = number | null;
/** Wahl des Nutzers für die Windrichtung: 'auto' = nicht übersteuert (Wert aus den Stationsdaten des Standorts, sonst Annahme) */
export type WindChoice = 'auto' | WindSetting;

/** Anrechnung der Freisitze auf die Wohnfläche: ein Viertel (Regel nach § 4 Nr. 4 WoFlV) oder die Hälfte (Nutzer 13.12.2026) */
export type FreisitzShare = 0.25 | 0.5;

const STREET_NOISE: readonly StreetNoiseSetting[] = ['auto', 'quiet', 'moderate', 'loud', 'very_loud'];

/**
 * Übersteuerungen des Nutzers je Projekt (localStorage `fpSite:<Projekt>`): nur gesetzte Felder übersteuern, alles andere gilt wie
 * erkannt. `wind: null` = bewusst ohne Windregel.
 */
export interface SiteOverrides {
  state?: LegalState;
  wind?: WindSetting;
  streetNoise?: StreetNoise;
  /** Balkone und Loggien zur Hälfte auf die Wohnfläche (§ 4 Nr. 4 WoFlV); fehlt = ein Viertel (Regel) */
  freisitzShare?: 0.5;
}

/** Gespeicherte Übersteuerungen prüfen (fremde oder alte Werte fallen weg) */
export function validOverrides(v: unknown): SiteOverrides {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: SiteOverrides = {};
  if (isLegalState(o['state'])) out.state = o['state'];
  if (o['wind'] === null || (typeof o['wind'] === 'number' && WIND_DIRS.includes(o['wind']))) out.wind = o['wind'] as WindSetting;
  const n = validStreetNoise(o['streetNoise']);
  if (n !== 'auto') out.streetNoise = n;
  if (o['freisitzShare'] === 0.5) out.freisitzShare = 0.5;
  return out;
}

/**
 * Werte der Berechnung: Übersteuerung vor erkanntem Wert (Landesrecht aus dem Standort; Wind aus den Stationsdaten des Standorts,
 * `detectedWind` = Auskunft des Servers, ohne sie die Annahme). Für die Anzeige; an den Server gehen nur die Übersteuerungen.
 */
export function effectiveSettings(law: DetectedLaw | null, o: SiteOverrides, detectedWind: number = ASSUMED_WIND_DEG): { legalState: LegalState; streetNoise: StreetNoiseSetting; windFromDeg: WindSetting } {
  return {
    legalState: resolveSetting(o.state, law?.profile ?? FALLBACK_PROFILE).value,
    streetNoise: o.streetNoise ?? 'auto',
    windFromDeg: resolveSetting<WindSetting>(o.wind, detectedWind).value
  };
}

/** Wahl des Nutzers für die Windrichtung aus den Übersteuerungen */
export function windChoiceOf(o: SiteOverrides): WindChoice {
  return o.wind === undefined ? 'auto' : o.wind;
}

/**
 * Umweltangaben der Anfrage: nur Übersteuerungen. Wind 'auto' → kein Feld (der Server bestimmt die Richtung aus den Stationsdaten am
 * Bezugspunkt – derselbe Wert wie in der Anzeige), null → `windFromDeg: null` (bewusst ohne Windregel), Zahl → diese Richtung.
 */
export function environmentBody(streetNoise: StreetNoiseSetting, wind: WindChoice): { streetNoise?: StreetNoise; windFromDeg?: number | null } {
  return {
    ...(streetNoise !== 'auto' ? { streetNoise } : {}),
    ...(wind !== 'auto' ? { windFromDeg: wind } : {})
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
    s: blocks.map((bl) => (bl as { sideSun?: unknown }).sideSun ?? null),
    // Dok. 52 E5: vom Nutzer gesetzte Feldgrenzen (Grundriss-Editor) – übernommen, ist der berechnete Grundriss veraltet
    u: blocks.map((bl) => (bl.teilung?.user ? bl.teilung.fields.filter((f) => bl.teilung!.user!.fields.includes(f.id)).map((f) => f.rects ?? null) : null)),
    // Staffelgeschoss (Dok. 118): Rücksprung, Seiten und Geschosse bestimmen dessen Grundriss – nur angehängt, wenn es eins gibt
    ...(stackOps(b as never).some((o) => o.type === 'staffel') ? { st: stackOps(b as never).filter((o) => o.type === 'staffel') } : {}),
    // Windmühlen-Punkthaus (Dok. 69 §13, einfaches Gebäude): Umriss, Geschosse und Teilung bestimmen die Grundrisse
    ...(b.detailing.type === 'basic' && b.detailing.fan
      ? {
          p: b.footprint.type === 'polygon' ? b.footprint.polygon.map((q) => [Math.round(q.x * 100), Math.round(q.y * 100)]) : null,
          f: b.detailing.floors.map((f) => [f.height, f.functionId]),
          fan: b.detailing.fan.units.map((u) => [u.unitType, u.polygon.map((q) => [Math.round(q.x * 100), Math.round(q.y * 100)])])
        }
      : {})
  });
}

/**
 * Signatur eines Ergebnisses: Gebäude plus die Einstellungen der Anfrage (Bundesland, Straßenlärm, Wahl der Windrichtung).
 * Prüfung 15.11.2026: vorher blieb ein Ergebnis nach geänderter Lärm- oder Windeinstellung „aktuell“. Ohne Übersteuerung steht
 * für den Wind „automatisch“ (kein Gradwert): der Server bestimmt ihn je Projektstandort; ein Ergebnis wird nicht veraltet, nur
 * weil die Auskunft zur Windrichtung erst nach dem Start der Berechnung eintrifft.
 */
export function planSignature(b: BuildingObject, legalState: LegalState, streetNoise: StreetNoiseSetting, wind: WindChoice, freisitzShare: FreisitzShare = 0.25): string {
  // Fassadenraster (Dok. 94): nur angehängt, wenn gewählt – ohne Raster bleiben die bisherigen Signaturen gültig
  // Seit 13.12.2026 ist das Raster die Vorgabe: ohne Wahl kein Anhang (ältere Ergebnisse bleiben gültig, neue rechnen mit Raster),
  // „wie im Grundriss“ ausdrücklich gewählt = `grid:none`
  const fd = b.properties?.facadeDesign as FacadeDesign | undefined;
  const grid = facadeGridOption(fd);
  // Raster je Seite (13.12.2026): nur angehängt, wenn eine Seite ein eigenes hat
  const sides = planGridOption(fd)?.sides;
  const sideSig = sides ? `|sides:${Object.entries(sides).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, g]) => `${k}=${g ? g.fieldMm : 'none'}`).join(',')}` : '';
  return `${buildingSignature(b)}|${JSON.stringify([legalState, environmentBody(streetNoise, wind)])}${grid ? `|grid:${grid.fieldMm}:${grid.widthsMm.join(',')}` : fd?.grid === 'plan' ? '|grid:none' : ''}${sideSig}${freisitzShare === 0.5 ? '|fs:0.5' : ''}`;
}

function validStreetNoise(v: unknown): StreetNoiseSetting {
  return STREET_NOISE.includes(v as StreetNoiseSetting) ? (v as StreetNoiseSetting) : 'auto';
}

/**
 * Übersteuerungen eines Projekts. Ohne eigenen Eintrag gelten die früheren, geräteweiten Angaben weiter (bis 17.11.2026 Auswahl in der
 * Karte: `fpStreetNoise`, `fpWindFromDeg`) – eine dort gewählte Lärmstufe bzw. Windrichtung war eine bewusste Wahl. Das frühere
 * Landesrecht (`fpLegalState`) nicht: es war eine Pflichtauswahl mit Vorgabe und galt für alle Projekte; jetzt bestimmt es der Standort.
 */
function loadOverrides(projectId: string): SiteOverrides {
  const own = storage.get<unknown>(`fpSite:${projectId}`, null);
  if (own) return validOverrides(own);
  const wind = storage.get<unknown>('fpWindFromDeg', null);
  return validOverrides({ streetNoise: storage.get<unknown>('fpStreetNoise', 'auto'), ...(typeof wind === 'number' ? { wind } : {}) });
}

/** Aufträge je Nutzer, die der Server gleichzeitig annimmt (FLOORPLAN_JOBS_PER_USER, Standard 2) */
const OPEN_JOBS = 2;
/** Abstand der Nachfrage nach einem freien Platz (ms) und höchstens so viele Versuche (≈ 20 min) */
const SLOT_POLL_MS = 1500;
const SLOT_ATTEMPTS = 800;
class DetailedPlans {
  entries = $state<Record<string, Entry>>({});
  /** Projekt, für das Standort und Übersteuerungen gelten */
  private siteProject = $state<string | null>(null);
  /** erkanntes Landesrecht des Projektstandorts; null, solange der Standort noch bestimmt wird */
  law = $state<DetectedLaw | null>(null);
  /** der Standort wird gerade bestimmt (Berechnung wartet darauf) */
  detecting = $state(false);
  overrides = $state<SiteOverrides>({});
  /**
   * Hauptwindrichtung des Standorts laut Server (Windrosen der DWD-Stationen am Bezugspunkt): undefined = wird geholt,
   * null = nicht abrufbar (Anzeige: Annahme; der Server bestimmt den Wert beim Berechnen selbst)
   */
  siteWind = $state<SiteWind | null | undefined>(undefined);
  private wired = false;
  private siteToken = 0;
  private siteKey: string | null = null;

  private get effective() {
    return effectiveSettings(this.law, this.overrides, this.siteWind?.windFromDeg);
  }
  /** Landesrecht der Berechnung: Übersteuerung, sonst aus dem Standort */
  get legalState(): LegalState {
    return this.effective.legalState;
  }
  /** Straßenlärm von Hand (Rückfall ohne Lärmdaten) */
  get streetNoise(): StreetNoiseSetting {
    return this.effective.streetNoise;
  }
  /** Hauptwindrichtung der Berechnung: Übersteuerung, sonst der Wert aus den Stationsdaten des Standorts, sonst die Annahme */
  get windFromDeg(): WindSetting {
    return this.effective.windFromDeg;
  }
  /** Wahl des Nutzers für die Windrichtung ('auto' = nicht übersteuert) */
  get windChoice(): WindChoice {
    return windChoiceOf(this.overrides);
  }

  /**
   * Standort des Projekts setzen (Karte „Detaillierte Grundrisse“): lädt die Übersteuerungen des Projekts und bestimmt das Bundesland
   * am Bezugspunkt – aus dem Zwischenspeicher (je Punkt auf ~100 m) oder über das Geocoding. Dazu die Hauptwindrichtung des Standorts
   * vom Server (eigene kleine Auskunft ohne Nebenwirkung; lädt keine Umweltdaten). `lookup`, `windLookup` nur für Tests.
   */
  async setSite(
    projectId: string,
    ref: readonly [number, number] | null | undefined,
    lookup: (lon: number, lat: number) => Promise<SiteRegion | null> = reverseRegion,
    windLookup: (projectId: string) => Promise<SiteWind | null> = (id) => environmentApi.wind(id).then((r) => r.wind ?? null)
  ): Promise<void> {
    const point = ref && Number.isFinite(ref[0]) && Number.isFinite(ref[1]) ? `${ref[0].toFixed(3)},${ref[1].toFixed(3)}` : null;
    const key = `${projectId}|${point}`;
    if (this.siteKey === key) return;
    this.siteKey = key;
    const token = ++this.siteToken;
    if (this.siteProject !== projectId) {
      this.siteProject = projectId;
      this.overrides = loadOverrides(projectId);
      this.law = null;
    }
    // Windrichtung am Bezugspunkt (der Server kennt ihn): unabhängig vom Landesrecht, ohne die Berechnung aufzuhalten
    this.siteWind = undefined;
    void windLookup(projectId)
      .catch((): SiteWind | null => null)
      .then((w) => {
        if (token === this.siteToken) this.siteWind = w;
      });
    if (!point) {
      this.law = lawOfRegion(null);
      this.detecting = false;
      return;
    }
    const cached = storage.get<SiteRegion | null>(`fpRegion:${point}`, null);
    if (cached) {
      this.law = lawOfRegion(cached);
      this.detecting = false;
      return;
    }
    this.detecting = true;
    const region = await lookup(ref![0], ref![1]).catch(() => null);
    if (token !== this.siteToken) return;
    if (region) storage.set(`fpRegion:${point}`, region);
    // ohne Treffer: nicht merken (beim nächsten Öffnen erneut versuchen) und einen neuen Versuch für denselben Punkt zulassen
    else this.siteKey = null;
    this.law = lawOfRegion(region);
    this.detecting = false;
  }
  private saveOverrides(o: SiteOverrides) {
    this.overrides = o;
    if (this.siteProject) storage.set(`fpSite:${this.siteProject}`, o);
  }

  /** Landesrecht übersteuern; null = wieder aus dem Standort */
  setLegalState(s: LegalState | null) {
    const { state: _s, ...rest } = this.overrides;
    void _s;
    this.saveOverrides(s ? { ...rest, state: s } : rest);
  }

  /** Straßenlärm von Hand (Rückfall ohne Lärmdaten); 'auto' = Standardannahme des Generators */
  setStreetNoise(s: StreetNoiseSetting) {
    const { streetNoise: _n, ...rest } = this.overrides;
    void _n;
    const v = validStreetNoise(s);
    this.saveOverrides(v === 'auto' ? rest : { ...rest, streetNoise: v });
  }

  /** Windrichtung übersteuern; 'auto' = wieder der Wert des Standorts (Stationsdaten, sonst Annahme), null = ohne Windregel */
  setWindFromDeg(d: WindChoice) {
    const { wind: _w, ...rest } = this.overrides;
    void _w;
    this.saveOverrides(d === 'auto' ? rest : validOverrides({ ...rest, wind: d }));
  }

  /** Freisitze auf die Wohnfläche: ein Viertel (Regel) oder die Hälfte */
  get freisitzShare(): FreisitzShare {
    return this.overrides.freisitzShare ?? 0.25;
  }
  setFreisitzShare(v: FreisitzShare) {
    const { freisitzShare: _f, ...rest } = this.overrides;
    void _f;
    this.saveOverrides(v === 0.5 ? { ...rest, freisitzShare: 0.5 } : rest);
  }

  /** Signatur für den Baukörper mit den aktuellen Einstellungen */
  signatureOf(b: BuildingObject): string {
    return planSignature(b, this.legalState, this.streetNoise, this.windChoice, this.freisitzShare);
  }

  entry(buildingId: string): Entry | undefined {
    return this.entries[buildingId];
  }

  /** Ergebnis gilt noch für den aktuellen Baukörper und die aktuellen Einstellungen */
  isCurrent(b: BuildingObject): boolean {
    const e = this.entries[b.id];
    return !!e?.job && e.signature === this.signatureOf(b);
  }

  /** Auftrag läuft – auch schon, während die Anfrage unterwegs ist (Eintrag ohne Auftrag und ohne Fehler): sonst zeigte der Plan
   * in dieser Lücke die übernommenen Grundriss-Wohnungen mit ihren Wänden (Nutzer 23.11.2026) */
  running(buildingId: string): boolean {
    const e = this.entries[buildingId];
    if (e && !e.job && !e.error) return true;
    const s = e?.job?.status;
    return s === 'queued' || s === 'running';
  }

  /** gewählte Variante je Block mit Plan (nur aktuelle Ergebnisse) */
  /**
   * gewählte Variante je Block: `which` 'regel' = Abschnitte des Regelgeschosses (Standard), 'staffel' = Staffelgeschosse (Dok. 118,
   * Abschnittsnummer STAFFEL_BLOCK + Abschnitt)
   */
  selected(b: BuildingObject, which: 'regel' | 'staffel' = 'regel'): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.isCurrent(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      if (isStaffelBlock(bl.blockIndex) !== (which === 'staffel')) continue;
      const v = bl.plan?.variants[e.choice[bl.blockIndex] ?? 0];
      if (bl.plan && v) out.push({ blockIndex: bl.blockIndex, plan: bl.plan, variant: v });
    }
    return out;
  }

  /** vorläufige beste Variante je Block, solange gerechnet wird (Zwischenstand des Generators) */
  previews(b: BuildingObject, which: 'regel' | 'staffel' = 'regel'): { blockIndex: number; plan: FpPlan; variant: FpVariant }[] {
    const e = this.entries[b.id];
    if (!e?.job || !this.running(b.id) || e.signature !== this.signatureOf(b)) return [];
    const out: { blockIndex: number; plan: FpPlan; variant: FpVariant }[] = [];
    for (const bl of e.job.blocks) {
      if (isStaffelBlock(bl.blockIndex) !== (which === 'staffel')) continue;
      const p = bl.plan ?? bl.preview ?? null;
      const v = p?.variants[bl.plan ? (e.choice[bl.blockIndex] ?? 0) : 0];
      if (p && v) out.push({ blockIndex: bl.blockIndex, plan: p, variant: v });
    }
    return out;
  }

  choose(buildingId: string, blockIndex: number, variant: number) {
    const e = this.entries[buildingId];
    if (!e) return;
    e.choice = { ...e.choice, [blockIndex]: variant };
    if (e.job?.status === 'done') this.keep(buildingId, false);
  }

  /**
   * Grundrisse behalten (Nutzer 10.12.2026): Aufträge leben auf dem Server nur 1 h; das fertige Ergebnis legt er je Variante und
   * Gebäude ab. `restore` holt es beim Öffnen der Variante zurück (nur für Gebäude ohne Eintrag dieser Sitzung); veraltet ist es wie
   * sonst über die Signatur. Ohne `scope` (Freigabe-Link, nur Lesen) wird nichts abgelegt.
   */
  private scope: { projectId: string; scenarioId: string } | null = null;
  async restore(projectId: string, scenarioId: string, writable: boolean, saved = floorPlanApi.saved) {
    this.scope = writable ? { projectId, scenarioId } : null;
    this.restoredFor = `${projectId}:${scenarioId}`;
    let list: Awaited<ReturnType<typeof floorPlanApi.saved>>;
    this.restoring = true;
    try {
      list = await saved(projectId, scenarioId);
    } catch {
      return; // ohne abgelegte Grundrisse wie bisher: neu berechnen
    } finally {
      if (this.restoredFor === `${projectId}:${scenarioId}`) this.restoring = false;
    }
    if (this.restoredFor !== `${projectId}:${scenarioId}`) return;
    for (const x of list) {
      if (this.entries[x.buildingId] || x.job?.status !== 'done') continue;
      const choice = Object.fromEntries(Object.entries(x.choice ?? {}).map(([k, v]) => [Number(k), v]));
      this.entries[x.buildingId] = { job: x.job, signature: x.signature, choice, error: null };
    }
  }
  private restoredFor: string | null = null;
  /** abgelegte Grundrisse werden geholt (Kennzahlen erst danach ablegen: vorher zählt das UG ohne Grundriss) */
  restoring = $state(false);

  private keep(buildingId: string, withJob: boolean) {
    const e = this.entries[buildingId];
    const sc = this.scope;
    if (!sc || !e?.job || e.job.status !== 'done') return;
    void floorPlanApi
      .keep({ ...sc, buildingId, choice: e.choice, ...(withJob ? { jobId: e.job.id, signature: e.signature } : {}) })
      .catch(() => {
        /* Ablegen ist ein Zusatz: der Grundriss gilt in dieser Sitzung trotzdem */
      });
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
    scenarioPrisms: { polygon: { x: number; y: number }[]; height: number; base?: number }[] = [],
    opts: { adopt?: (nb: BuildingObject) => void; current?: () => BuildingObject | undefined; userProjectDefaults?: unknown } = {}
  ) {
    this.wire();
    const signature = this.signatureOf(b);
    const mix = Object.fromEntries((b.targets?.targetUnitDistribution?.targetDistribution ?? []).filter((d) => d.percentage > 0).map((d) => [d.name, d.percentage]));
    this.entries[b.id] = { job: null, signature, choice: {}, error: null };
    const ticket = {};
    this.#tickets.set(b.id, ticket);
    const current = () => this.#tickets.get(b.id) === ticket;
    try {
      // Der Server rechnet je Nutzer höchstens OPEN_JOBS Aufträge zugleich (429 darüber). „Alle Häuser berechnen“ (Performance
      // 14.12.2026: das dritte Haus brach mit „A floor plan calculation is already running“ ab) wartet hier auf einen freien Platz
      let job: Awaited<ReturnType<typeof floorPlanApi.create>> | null = null;
      for (let attempt = 0; !job; attempt++) {
        await this.#slot(b.id);
        if (!current()) return;
        try {
          job = await floorPlanApi.create({
            projectId,
            building: $state.snapshot(b),
            state: this.legalState,
            effort,
            ...(Object.keys(mix).length ? { mix } : {}),
            ...environmentBody(this.streetNoise, this.windChoice),
            ...(this.freisitzShare === 0.5 ? { freisitzShare: 0.5 as const } : {}),
            ...(scenarioPrisms.length ? { scenarioPrisms } : {}),
            ...(opts.userProjectDefaults ? { userProjectDefaults: opts.userProjectDefaults } : {}),
            ...(planGridOption(b.properties?.facadeDesign as FacadeDesign | undefined) ? { facadeGrid: planGridOption(b.properties?.facadeDesign as FacadeDesign | undefined)! } : {})
          });
        } catch (err) {
          // nur „läuft schon“ bzw. „ausgelastet“ abwarten – das Stundenlimit (auch 429) sofort melden
          if (!(err instanceof ApiError) || err.status !== 429 || /hourly limit/i.test(err.message) || attempt >= SLOT_ATTEMPTS) throw err;
          await new Promise((r) => setTimeout(r, SLOT_POLL_MS));
          if (!current()) return;
        }
      }
      if (!current()) return;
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
      // alles aus dem Cache: sofort fertig
      if (jobView.status === 'done') this.keep(b.id, true);
      this.poll(job.id);
    } catch (err) {
      const e = this.entries[b.id]!;
      if (err instanceof ApiError && err.status === 461) {
        e.error = null;
        delete this.entries[b.id];
        openUpgrade(String(err.body?.reason) === 'OUT_OF_CREDITS' ? 'credit_cap_pro' : 'floor_plans');
        return;
      }
      e.error = err instanceof Error ? err.message : String(err);
      notify.error(e.error, t('Floor plans'));
    }
  }

  /** je Gebäude der zuletzt gestartete Auftrag (ein neuer Start löst einen wartenden ab) */
  #tickets = new Map<string, object>();
  /** wartet, bis weniger als OPEN_JOBS andere Aufträge dieser Sitzung laufen */
  async #slot(buildingId: string) {
    const busy = () => Object.keys(this.entries).filter((k) => k !== buildingId && !!this.entries[k]?.job && this.running(k)).length;
    for (let i = 0; i < SLOT_ATTEMPTS && busy() >= OPEN_JOBS; i++) await new Promise((r) => setTimeout(r, SLOT_POLL_MS));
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
      if (job.status === 'done' && was !== 'done') this.keep(bid, true);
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
