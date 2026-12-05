// Detaillierte Grundrisse je Gebäude (Pro): Auftrag an den Server, Fortschritt per Socket, Variantenwahl je Block.
// Der Generator läuft ausschließlich auf dem Server; hier liegen nur Ergebnisse (FpPlan) und die Auswahl.
import { environmentApi, floorPlanApi, type StreetNoise } from '../api/endpoints';
import { ApiError } from '../api/http';
import { on } from '../socket';
import { notify, openUpgrade, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BuildingObject } from '../types';
import type { FpJob, FpPlan, FpVariant } from './floorPlanDto';
import type { FpUnitSwap } from './unitAlternatives.svelte';
import { reverseRegion } from '../util/mapbox';
import { ASSUMED_WIND_DEG, FALLBACK_PROFILE, WIND_DIRS, isLegalState, lawOfRegion, resolveSetting, type DetectedLaw, type LegalState, type SiteRegion } from './siteDefaults';
import type { SiteWind } from './siteWind';
import { facadeGridOption, type FacadeDesign } from '../scene/facadeDesign';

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

const STREET_NOISE: readonly StreetNoiseSetting[] = ['auto', 'quiet', 'moderate', 'loud', 'very_loud'];

/**
 * Übersteuerungen des Nutzers je Projekt (localStorage `fpSite:<Projekt>`): nur gesetzte Felder übersteuern, alles andere gilt wie
 * erkannt. `wind: null` = bewusst ohne Windregel.
 */
export interface SiteOverrides {
  state?: LegalState;
  wind?: WindSetting;
  streetNoise?: StreetNoise;
}

/** Gespeicherte Übersteuerungen prüfen (fremde oder alte Werte fallen weg) */
export function validOverrides(v: unknown): SiteOverrides {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: SiteOverrides = {};
  if (isLegalState(o['state'])) out.state = o['state'];
  if (o['wind'] === null || (typeof o['wind'] === 'number' && WIND_DIRS.includes(o['wind']))) out.wind = o['wind'] as WindSetting;
  const n = validStreetNoise(o['streetNoise']);
  if (n !== 'auto') out.streetNoise = n;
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
  /**
   * Grundrissbibliothek pro Wohnung: übernommene Blockvarianten (an plan.variants angehängt) je Abschnitt und Variantenschlüssel – mit
   * der Variante des Servers, aus der sie entstanden sind, und den übernommenen Raumanordnungen (für die nächste Anfrage)
   */
  adopted?: Record<number, Record<string, { baseIndex: number; swaps: FpUnitSwap[] }>>;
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
export function planSignature(b: BuildingObject, legalState: LegalState, streetNoise: StreetNoiseSetting, wind: WindChoice): string {
  // Fassadenraster (Dok. 94): nur angehängt, wenn gewählt – ohne Raster bleiben die bisherigen Signaturen gültig
  const grid = facadeGridOption(b.properties?.facadeDesign as FacadeDesign | undefined);
  return `${buildingSignature(b)}|${JSON.stringify([legalState, environmentBody(streetNoise, wind)])}${grid ? `|grid:${grid.fieldMm}:${grid.widthsMm.join(',')}` : ''}`;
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

/** übernommene Blockvarianten (Grundrissbibliothek pro Wohnung) bleiben, wenn der Server den Auftrag noch einmal schickt */
function keepAdopted<J extends FpJob>(job: J, e: Entry): J {
  if (!e.adopted || !e.job) return job;
  const prev = e.job;
  return {
    ...job,
    blocks: job.blocks.map((bl) => {
      const keys = Object.keys(e.adopted?.[bl.blockIndex] ?? {});
      const old = prev.blocks.find((x) => x.blockIndex === bl.blockIndex)?.plan;
      if (!bl.plan || !old || !keys.length) return bl;
      const extra = old.variants.filter((v) => keys.includes(v.key) && !bl.plan!.variants.some((w) => w.key === v.key));
      return extra.length ? { ...bl, plan: { ...bl.plan, variants: [...bl.plan.variants, ...extra] } } : bl;
    })
  };
}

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

  /** Signatur für den Baukörper mit den aktuellen Einstellungen */
  signatureOf(b: BuildingObject): string {
    return planSignature(b, this.legalState, this.streetNoise, this.windChoice);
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
   * Grundrissbibliothek pro Wohnung: Anfrage für die gewählte Variante eines Abschnitts – die Variante des Servers und die schon
   * übernommenen Raumanordnungen (bei einer übernommenen Variante die ihrer Herkunft). null = kein fertiges, aktuelles Ergebnis.
   */
  alternativesBase(b: BuildingObject, blockIndex: number): { jobId: string; variantIndex: number; swaps: FpUnitSwap[]; variant: FpVariant } | null {
    const e = this.entries[b.id];
    if (!e?.job || e.job.status !== 'done' || !this.isCurrent(b)) return null;
    const plan = e.job.blocks.find((x) => x.blockIndex === blockIndex)?.plan;
    const i = e.choice[blockIndex] ?? 0;
    const v = plan?.variants[i];
    if (!v) return null;
    const o = e.adopted?.[blockIndex]?.[v.key];
    return { jobId: e.job.id, variantIndex: o ? o.baseIndex : i, swaps: o ? o.swaps : [], variant: v };
  }

  /**
   * Grundrissbibliothek pro Wohnung: eine Alternative übernehmen – ihre Blockvariante kommt zu den Varianten des Abschnitts (gleiche
   * schon vorhanden: diese) und wird gewählt. `baseIndex`/`swaps`: Variante des Servers und übernommene Raumanordnungen der neuen
   * Variante. Gilt wie die Variantenwahl für diese Sitzung; Plan-Blatt, 3D und Kennzahlen folgen der Wahl (effectivePlans).
   */
  adoptVariant(buildingId: string, blockIndex: number, variant: FpVariant, baseIndex: number, swaps: FpUnitSwap[]): number | null {
    const e = this.entries[buildingId];
    const bl = e?.job?.blocks.find((x) => x.blockIndex === blockIndex);
    if (!e?.job || !bl?.plan) return null;
    let i = bl.plan.variants.findIndex((x) => x.key === variant.key);
    if (i < 0) {
      i = bl.plan.variants.length;
      const plan = { ...bl.plan, variants: [...bl.plan.variants, variant] };
      e.job = { ...e.job, blocks: e.job.blocks.map((x) => (x === bl ? { ...x, plan } : x)) };
    }
    e.adopted = { ...e.adopted, [blockIndex]: { ...e.adopted?.[blockIndex], [variant.key]: { baseIndex, swaps } } };
    e.choice = { ...e.choice, [blockIndex]: i };
    return i;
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
    try {
      const job = await floorPlanApi.create({
        projectId,
        building: $state.snapshot(b),
        state: this.legalState,
        effort,
        ...(Object.keys(mix).length ? { mix } : {}),
        ...environmentBody(this.streetNoise, this.windChoice),
        ...(scenarioPrisms.length ? { scenarioPrisms } : {}),
        ...(opts.userProjectDefaults ? { userProjectDefaults: opts.userProjectDefaults } : {}),
        ...(facadeGridOption(b.properties?.facadeDesign as FacadeDesign | undefined) ? { facadeGrid: facadeGridOption(b.properties?.facadeDesign as FacadeDesign | undefined)! } : {})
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
        openUpgrade(String(err.body?.reason) === 'OUT_OF_CREDITS' ? 'credit_cap_pro' : 'floor_plans');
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
      this.entries[bid] = { ...e, job: keepAdopted(job, e), ...(adopt ? { adopt } : {}) };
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
