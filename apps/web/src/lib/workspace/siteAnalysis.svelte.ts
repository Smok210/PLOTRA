// Standortanalyse im Browser (Dok. 56 §4): Ergebnis vom Server (GET /site-analysis/:projectId), aktualisiert über das
// Projekt-Ereignis `siteAnalysisUpdated`. Ein Speicher je geöffnetem Projekt; Panel „Standort“, Szenen-Overlay und Berichtsseite
// lesen daraus. Das Datenmodell spiegelt apps/api src/lib/site/types.ts.
import { http, TIMEOUT } from '../api/http';
import { on as onSocket } from '../socket';
import { t } from '../i18n/index.svelte';
import { MAP_GROUP_COLOR } from './siteMapDraw';

export type LonLat = [number, number];
export interface SiteSource {
  id: string;
  name: string;
  attribution: string;
  license: string;
  stand?: string;
  url?: string;
}
export type PoiGroup = 'education' | 'supply' | 'mobility' | 'leisure' | 'green';
export type PoiCategory =
  | 'kita'
  | 'primary_school'
  | 'secondary_school'
  | 'supermarket'
  | 'bakery'
  | 'drugstore'
  | 'pharmacy'
  | 'gp'
  | 'doctor'
  | 'hospital'
  | 'rail'
  | 'tram'
  | 'bus'
  | 'carsharing'
  | 'playground'
  | 'sport'
  | 'culture'
  | 'gastro'
  | 'park'
  | 'forest'
  | 'water';
export interface Poi {
  name?: string;
  at: LonLat;
  distance: number;
  areaHa?: number;
  detail?: string;
}
export interface PoiTopic {
  category: PoiCategory;
  group: PoiGroup;
  nearest?: Poi;
  within500: number;
  within1000: number;
  items: Poi[];
}
export interface ZensusCell {
  population?: number;
  rentPerSqm?: number;
  meanAge?: number;
  shareUnder18?: number;
  share65plus?: number;
  vacancy?: number;
  householdSize?: number;
  livingSpacePerPerson?: number;
  ownerShare?: number;
}
export interface LandValue {
  value: number;
  year: number;
  stand: string;
  use?: string;
  development?: string;
  wgfz?: string;
  contribution?: string;
  redevelopment?: string;
  zone?: string;
  committee?: string;
  link?: string;
}
export interface ManualLandValue {
  value: number;
  stand?: string;
  use?: string;
  wgfz?: string;
  source?: string;
  note?: string;
  enteredBy?: string;
  enteredAt: string;
}
export type ManualLandValueInput = Pick<ManualLandValue, 'value' | 'stand' | 'use' | 'wgfz' | 'source' | 'note'>;
export interface PlanningHit {
  layerId: string;
  layerName: string;
  group: string;
  label: string;
  details: { key: string; value: string }[];
  /** Bebauungsplan: Stand, Lage (ganz / Teilfläche) und Seite des Plans */
  status?: 'in-force' | 'in-progress';
  share?: 'site' | 'part';
  link?: string;
}
export interface SiteAnalysis {
  revision: number;
  at: LonLat;
  computedAt: string;
  accessibility?: { radius: number; method: 'airline'; topics: PoiTopic[]; greenShare300?: number; source: SiteSource };
  demography?: { cell: ZensusCell; km: ZensusCell; stand: string; source: SiteSource };
  landValues?: {
    current?: LandValue;
    series: { year: number; value: number }[];
    changePa?: number;
    source: SiteSource;
    unavailable?: boolean;
    /** Landesportal zum Nachsehen und BORIS-D am Punkt */
    portal?: { name: string; url: string };
    viewUrl?: string;
    /** eigene Eingabe; official = abgefragter Wert */
    manual?: ManualLandValue;
    official?: LandValue;
  };
  planning?: {
    hits: PlanningHit[];
    checked: { layerId: string; layerName: string; ok: boolean }[];
    hint: { paragraph: '30' | '34' | '35' | 'unknown'; reason: string };
    noBplanData: boolean;
    bplanCoverage?: 'complete' | 'partial' | 'none';
    bplanSources?: { id: string; attribution: string; license: string }[];
  };
  failed: ('accessibility' | 'demography' | 'landValues' | 'planning')[];
  /** noch in Arbeit (Zwischenstand) */
  pending?: ('accessibility' | 'demography' | 'landValues' | 'planning')[];
  sources: SiteSource[];
}

export const POI_GROUPS: PoiGroup[] = ['education', 'supply', 'mobility', 'leisure', 'green'];

export function groupLabel(g: PoiGroup): string {
  return { education: t('Education'), supply: t('Daily needs'), mobility: t('Mobility'), leisure: t('Leisure'), green: t('Recreation & green') }[g];
}

export function categoryLabel(c: PoiCategory): string {
  return {
    kita: t('Day-care centre'),
    primary_school: t('Primary school'),
    secondary_school: t('Secondary school'),
    supermarket: t('Supermarket'),
    bakery: t('Bakery'),
    drugstore: t('Drugstore'),
    pharmacy: t('Pharmacy'),
    gp: t('General practitioner'),
    doctor: t('Other doctor'),
    hospital: t('Hospital'),
    rail: t('Rail station'),
    tram: t('Tram stop'),
    bus: t('Bus stop'),
    carsharing: t('Car sharing'),
    playground: t('Playground'),
    sport: t('Sports facility'),
    culture: t('Culture & community'),
    gastro: t('Restaurants & cafés'),
    park: t('Park'),
    forest: t('Forest'),
    water: t('Water')
  }[c];
}

/** Kürzel für die Marke in der Szene (ein bis zwei Zeichen) */
export const CATEGORY_MARK: Record<PoiCategory, string> = {
  kita: 'K',
  primary_school: 'GS',
  secondary_school: 'S',
  supermarket: 'SM',
  bakery: 'B',
  drugstore: 'D',
  pharmacy: 'A',
  gp: 'HA',
  doctor: 'Ä',
  hospital: 'KH',
  rail: 'S',
  tram: 'T',
  bus: 'H',
  carsharing: 'CS',
  playground: 'SP',
  sport: 'Sp',
  culture: 'Ku',
  gastro: 'Ga',
  park: 'P',
  forest: 'W',
  water: 'G'
};

/** Farbe je Thema – dieselbe Quelle wie der Analyseplan des Schritts „Standort“ (siteMapDraw MAP_GROUP_COLOR): Panel,
 *  Szenen-Overlay und Plan zeigen ein Thema immer in derselben Farbe (Designsystem D, kein Orange, Violett nur Grundstück) */
export const GROUP_COLOR: Record<PoiGroup, string> = MAP_GROUP_COLOR;

export type SiteStatus = 'idle' | 'loading' | 'running' | 'ready' | 'none' | 'error';

class SiteAnalysisStore {
  projectId = $state<string | null>(null);
  status = $state<SiteStatus>('idle');
  analysis = $state.raw<SiteAnalysis | null>(null);
  private off: (() => void) | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;

  /**
   * offene Variante (evaluationId): ihr Grundstück bestimmt die Luftlinien der Erreichbarkeit (?scenario=), wie im
   * Standort-Plan (siteMap.open); ohne: das zuletzt bearbeitete Szenario
   */
  scenarioId: string | null = null;

  /** Projekt öffnen: einmal laden und auf Aktualisierungen hören. Variantenwechsel lädt neu (gleiche Regel wie siteMap.open). */
  open(projectId: string, scenarioId: string | null = null) {
    if (this.projectId === projectId) {
      if (scenarioId === this.scenarioId) return;
      // anderes Grundstück: alte Luftlinien nicht als die dieser Variante zeigen
      this.scenarioId = scenarioId;
      this.analysis = null;
      void this.load();
      return;
    }
    this.close();
    this.projectId = projectId;
    this.scenarioId = scenarioId;
    this.off = onSocket('siteAnalysisUpdated', (p) => (p === projectId || p?.projectId === projectId) && void this.load());
    void this.load();
  }

  close() {
    this.off?.();
    this.off = null;
    if (this.poll) clearTimeout(this.poll);
    this.poll = null;
    this.projectId = null;
    this.scenarioId = null;
    this.analysis = null;
    this.status = 'idle';
  }

  /** Abfrage-Teil für die offene Variante */
  private qs(): string {
    return this.scenarioId ? `?scenario=${encodeURIComponent(this.scenarioId)}` : '';
  }

  async load() {
    const id = this.projectId;
    if (!id) return;
    const sc = this.scenarioId;
    if (!this.analysis) this.status = 'loading';
    try {
      const r = await http.get<{ status: 'ready' | 'running' | 'none'; analysis: SiteAnalysis | null }>(`/site-analysis/${id}${this.qs()}`, { timeout: TIMEOUT.long });
      // Antwort für ein anderes Projekt oder eine andere Variante verwerfen (inzwischen gewechselt)
      if (this.projectId !== id || this.scenarioId !== sc) return;
      if (r.analysis) this.analysis = r.analysis;
      this.status = r.status === 'running' ? 'running' : r.analysis ? 'ready' : 'none';
      // Ereignis kann verloren gehen (Verbindung kurz weg): solange gerechnet wird, alle 8 s nachsehen
      if (this.poll) clearTimeout(this.poll);
      this.poll = r.status === 'running' ? setTimeout(() => void this.load(), 8000) : null;
    } catch {
      if (this.projectId === id && this.scenarioId === sc) this.status = this.analysis ? 'ready' : 'error';
    }
  }

  /** eigenen Bodenrichtwert speichern (null = entfernen) */
  async setLandValue(input: ManualLandValueInput | null): Promise<boolean> {
    const id = this.projectId;
    if (!id) return false;
    try {
      const r = input
        ? await http.put<{ analysis: SiteAnalysis | null }>(`/site-analysis/${id}/land-value${this.qs()}`, input)
        : await http.del<{ analysis: SiteAnalysis | null }>(`/site-analysis/${id}/land-value${this.qs()}`);
      if (this.projectId === id && r.analysis) this.analysis = r.analysis;
      return true;
    } catch {
      return false;
    }
  }

  async refresh() {
    const id = this.projectId;
    if (!id) return;
    this.status = 'running';
    try {
      await http.post(`/site-analysis/${id}/refresh${this.qs()}`, {});
      if (this.poll) clearTimeout(this.poll);
      this.poll = setTimeout(() => void this.load(), 8000);
    } catch {
      this.status = this.analysis ? 'ready' : 'error';
    }
  }
}

export const siteAnalysis = new SiteAnalysisStore();

/** Entfernung lesbar: unter 1 km in 10-m-Schritten, darüber in km mit einer Nachkommastelle */
export function formatDistance(m: number, fmt: (v: number, d: number) => string): string {
  if (m === 0) return t('on the site');
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${fmt(m / 1000, 1)} km`;
}
