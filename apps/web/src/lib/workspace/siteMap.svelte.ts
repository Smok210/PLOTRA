// Standort-Tool (Dok. 59): Zustand im Browser. Ein Speicher je geöffnetem Projekt; Schritt „Standort“ (LocationSheet),
// linke Spalte (LocationControls), Plan (LocationMap), rechte Spalte (LocationDetails), Skizzen und Blattexport lesen daraus.
// Daten: GET /site-map/:projectId, aktualisiert über das Projekt-Ereignis `siteMapUpdated`. Datenvertrag: siteMapTypes.ts.
import { ApiError, http, TIMEOUT } from '../api/http';
import { on as onSocket } from '../socket';
import { notify, storage } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { PoiGroup } from './siteAnalysis.svelte';
import type { LonLat } from './siteAnalysis.svelte';
import { EMPTY_EDITS, type ReportSheet, type SiteMap, type SiteMapEdits, type SiteMapEditsSaved, type SiteMapResponse, type Sketch, type SketchKind, type TravelMode } from './siteMapTypes';
import { editsEqual, mergeEdits, reframeEdits, sameOrigin, SyncedEditHistory } from './siteMapMerge';
import { dropLegacySheets, removeSheet, reportKey, reportOf, sameSheet, sheetFromState, upsertSheet, type MapReportSheet } from './siteMapReport';

// Der frühere „Umgebungs-Scan“ ist keine eigene Ansicht mehr (Nutzerentscheidung 19.11.2026): seine Ringe sind eine
// Zuschaltung der Erreichbarkeit („Luftlinien-Ringe“), sein Strahl die Ladeanzeige des Plans.
export type MapView = 'reach' | 'routes' | 'network' | 'layers';
export const MAP_VIEWS: MapView[] = ['reach', 'routes', 'network', 'layers'];
/** gespeicherte Ansicht (Einstellungen, ältere Stände mit 'scan') → gültige Ansicht; Unbekanntes wird zur Erreichbarkeit */
export function asMapView(v: unknown): MapView {
  return MAP_VIEWS.includes(v as MapView) ? (v as MapView) : 'reach';
}
export type LayerSheet = 'planning' | 'heights' | 'use' | 'access' | 'transit' | 'reach' | 'supply' | 'green' | 'water' | 'barriers' | 'ground';
/** alle Ebenen der Ansicht „Schichten“ in Stapelfolge (oben → unten); seit 04.12.2026 elf, zuschaltbar über die Legende */
export const LAYER_SHEETS: LayerSheet[] = ['planning', 'heights', 'use', 'access', 'transit', 'reach', 'supply', 'green', 'water', 'barriers', 'ground'];
/** Grundauswahl (die fünf Ebenen von früher) */
export const DEFAULT_SHEETS: LayerSheet[] = ['planning', 'use', 'access', 'green', 'ground'];
/** Gruppen der Ebenen für die Schalter */
export const SHEET_GROUPS: { label: () => string; sheets: LayerSheet[] }[] = [
  { label: () => t('Law and buildings'), sheets: ['planning', 'heights', 'use'] },
  { label: () => t('Networks'), sheets: ['access', 'transit', 'reach', 'supply'] },
  { label: () => t('Open space and terrain'), sheets: ['green', 'water', 'barriers', 'ground'] }
];
export const POI_GROUPS: PoiGroup[] = ['education', 'supply', 'mobility', 'leisure', 'green'];
/** Werkzeug auf dem Plan: Auswahl (Pins anklicken, Plan verschieben), Skizzieren, automatische Elemente bearbeiten */
export type MapTool = 'select' | SketchKind | 'edit';

/** Name der Ansicht (Schrittpanel, Blattkopf, Bericht) */
export function viewLabel(v: MapView): string {
  return { reach: t('Reach'), routes: t('Routes'), network: t('Network & structure'), layers: t('Layer stack') }[v];
}
/** Frage, die die Ansicht beantwortet (Untertitel über dem Plan, Blatt) */
export function viewCaption(v: MapView, mode: TravelMode = 'walk'): string {
  return {
    reach: mode === 'walk' ? t('What can be reached on foot in 5, 10 and 15 minutes, along real paths.') : t('What can be reached by bike in 2, 4 and 6 minutes, along real paths.'),
    routes: t('Shortest route to the nearest destination per topic. Dotted: the straight line for comparison.'),
    network: t('How the site is connected: main streets, nodes, public transport with stops, barriers and bridges.'),
    layers: t('Topics stacked on the terrain within the 10-minute area. The column carries the site through all levels.')
  }[v];
}
/** Symbol der Ansicht (components/ui/Icon) */
export const VIEW_ICON: Record<MapView, string> = { reach: 'view-reach', routes: 'view-routes', network: 'view-network', layers: 'view-layers' };
/** Name eines Blatts der Schichten-Ansicht (von oben nach unten) */
export function sheetLabel(s: LayerSheet): string {
  return {
    planning: t('Planning law'),
    heights: t('Building heights'),
    use: t('Uses'),
    access: t('Access'),
    transit: t('Public transport'),
    reach: t('Walking distance'),
    supply: t('Amenities'),
    green: t('Green and trees'),
    water: t('Water'),
    barriers: t('Barriers'),
    ground: t('Terrain and water')
  }[s];
}
/** Wirkt die Fortbewegung (zu Fuß / Rad) in dieser Ansicht? Netz und Schichten arbeiten mit festem Gebiet */
export const MODE_VIEWS: MapView[] = ['reach', 'routes'];

/** Inhalt des Plans in der 3D-Szene („In 3D zeigen“) */
export interface SceneState {
  on: boolean;
  view: MapView;
  mode: TravelMode;
  groups: PoiGroup[];
  /** gewähltes Ziel (eigener Weg) beim Übergeben */
  poi: string | null;
  /** Luftlinien-Ringe (nur Erreichbarkeit) */
  rings?: boolean;
}

export type SiteMapStatus = 'idle' | 'loading' | 'running' | 'ready' | 'unavailable' | 'error';
/** Speicherstand der Änderungen: gespeichert, wartet (0,8 s Ruhe), wird gesendet, fehlgeschlagen (wird wiederholt) */
export type EditsSaveState = 'saved' | 'pending' | 'saving' | 'failed';

/** Grenzen der Änderungen – dieselben wie im Server-Schema (apps/api/src/routes/siteMap.ts editsSchema). Der Browser
 *  lehnt Überschreitungen gleich ab, statt eine Änderung zu zeigen, die der Server mit 400 verwirft. */
export const EDIT_LIMITS = { sketches: 400, moved: 300, hidden: 500, coords: 4000, text: 300 } as const;
/** Wartezeiten bis zum erneuten Speichern nach Netz- oder Serverfehlern (ms); danach bleibt es bei der letzten */
/** Grundton neuer Skizzen: Tinte (--tinte). Violett (accent) füllt nur das Grundstück und färbt die Wege „Bildung“ –
 *  eine violette Skizze wäre davon nicht zu unterscheiden; sie bleibt eine ausdrückliche Wahl in der Werkzeugleiste. */
export const DEFAULT_SKETCH_TONE: Sketch['tone'] = 'ink';
const SAVE_RETRY_MS = [2000, 5000, 15000, 30000];

/** Rahmen, in dem Änderungen gezeichnet wurden: Variante (?scenario=) und Bezugspunkt des gezeigten Plans. Wird beim Ändern
 *  festgehalten und mit dem PUT gesendet – nicht erst beim Senden bestimmt, sonst landen Punkte, die kurz vor einem
 *  Variantenwechsel oder während einer Neuberechnung gezeichnet wurden, im Rahmen des anderen Plans. */
export interface EditFrame {
  scenarioId: string | null;
  origin: LonLat | null;
}

/** Fingerabdruck eines Plans: gleicher Stand → kein neues Objekt (sonst rechnen Plan, Beschriftung und Kennzahlen alles neu) */
export function mapStamp(m: SiteMap | null | undefined): string {
  return m ? `${m.revision}|${m.computedAt}|${m.base.origin[0]}|${m.base.origin[1]}` : '';
}
/** gleiche Änderungen (klein: Skizzen, ausgeblendete und verschobene Elemente, Berichtsblätter) */
export function sameEdits(a: SiteMapEdits, b: SiteMapEdits): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}
/** Wartezeit aus einer 429-Antwort (Sekunden): Feld retryAfter im Fehlertext des Servers */
function retryAfterSec(e: unknown): number | null {
  const v = e instanceof ApiError ? (e.body as { retryAfter?: unknown } | undefined)?.retryAfter : undefined;
  return typeof v === 'number' && v > 0 ? v : null;
}

/** Ansicht und Filter überdauern das Neuladen (je Browser); `airRings`: Luftlinien-Ringe in der Erreichbarkeit */
type Prefs = { view: MapView; mode: TravelMode; groups: PoiGroup[]; sheets: LayerSheet[]; airRings: boolean; spread: number };
const PREFS_KEY = 'siteMapPrefs';
const prefs = {
  get: (): Prefs => {
    const p: Prefs = { view: 'reach', mode: 'walk', groups: [...POI_GROUPS], sheets: [...DEFAULT_SHEETS], airRings: false, spread: 50, ...storage.get<Partial<Prefs>>(PREFS_KEY, {}) };
    // ältere Einstellungen mit der entfallenen Ansicht 'scan' → Erreichbarkeit
    // Luftlinien-Ringe haben seit Dok. 74 Stufe 4 keinen Schalter mehr: immer aus (die Tabelle „Im Umkreis“ bleibt)
    const sheets = Array.isArray(p.sheets) ? LAYER_SHEETS.filter((x) => p.sheets.includes(x)) : [...DEFAULT_SHEETS];
    const spread = typeof p.spread === 'number' && Number.isFinite(p.spread) ? Math.max(0, Math.min(100, p.spread)) : 50;
    return { ...p, sheets, spread, view: asMapView(p.view), airRings: false };
  },
  set: (p: Prefs) => storage.set(PREFS_KEY, p)
};

class SiteMapStore {
  projectId = $state<string | null>(null);
  /** offene Variante (evaluationId); ihr Grundstück bestimmt den Plan */
  scenarioId: string | null = null;
  status = $state<SiteMapStatus>('idle');
  /** Grund bei 'unavailable'; 'not-shared': Freigabe-Link, für den der Server keinen Plan herausgibt */
  reason = $state<SiteMapResponse['reason'] | 'not-shared'>(undefined);
  /** Zugangsschlüssel des Freigabe-Links (nur lesend, ohne Anmeldung) */
  private shareToken: string | null = null;
  map = $state.raw<SiteMap | null>(null);
  edits = $state.raw<SiteMapEdits>(EMPTY_EDITS);
  /** Schreibrecht (Skizzen, Bearbeiten); setzt die Arbeitsfläche */
  canEdit = $state(false);

  view = $state<MapView>('reach');
  mode = $state<TravelMode>('walk');
  groups = $state<PoiGroup[]>([...POI_GROUPS]);
  sheets = $state<LayerSheet[]>([...DEFAULT_SHEETS]);
  /** Fächer der Schichten (0 = dicht, 100 = weit; 50 = Grundabstand) */
  spread = $state(50);
  tool = $state<MapTool>('select');
  /** gewähltes Ziel (MapPoi.id) – Plan hebt es hervor, rechte Spalte zeigt Weg und Angaben */
  selectedPoi = $state<string | null>(null);
  /** gewähltes automatisches Element oder Skizze (Bearbeiten) */
  selectedShape = $state<string | null>(null);
  /** Luftlinien-Ringe 250 / 500 / 1000 m über der Erreichbarkeit (Zuschaltung, Standard aus) */
  airRings = $state(false);
  /** rechte Spalte: Kennzahlen der Ansicht oder Steckbrief (bisheriges Standort-Panel) */
  /** Reiter der rechten Spalte: Ansicht, Steckbrief, Eignung (Eignungsprofil, Dok. 60) */
  detailTab = $state<'view' | 'profile' | 'suitability'>('view');

  /* ---- Ausgabe und Bearbeiten (Skizzen, Berichtsblätter, 3D) ---- */
  /** Farbton für neue Skizzen: Tinte. Violett ist dem Grundstück und den Wegen vorbehalten und nur ausdrücklich wählbar */
  sketchTone = $state<Sketch['tone']>(DEFAULT_SKETCH_TONE);
  /** Rückgängig/Wiederholen der Änderungen (Skizzen, Ausblenden, Verschieben) möglich? */
  canUndo = $state(false);
  canRedo = $state(false);
  /** Inhalt des Plans in der 3D-Szene (außerhalb des Schritts „Standort“): beim Übergeben festgehaltene Ansicht,
   *  Fortbewegung, Themen und gewähltes Ziel – die Szene ändert sich nicht, wenn danach im Schritt umgeschaltet wird */
  scene = $state<SceneState>({ on: false, view: 'reach', mode: 'walk', groups: [...POI_GROUPS], poi: null });
  private history = new SyncedEditHistory();

  /** Planblätter im Bericht (A3 quer), je Projekt auf dem Server (SiteMapEdits.report); ohne Wahl die Grundauswahl */
  get report(): MapReportSheet[] {
    return reportOf(this.edits, this.reportDefault ?? undefined);
  }
  /** Grundauswahl ohne gespeicherte Wahl: Planblätter der Berichtsvorlage des Projektmodus (Dok. 61 §5.4); null = DEFAULT_REPORT */
  reportDefault = $state.raw<MapReportSheet[] | null>(null);
  /** Ansichten mit mindestens einem Blatt im Bericht */
  get reportViews(): MapView[] {
    const r = this.report;
    return MAP_VIEWS.filter((v) => r.some((s) => s.view === v));
  }

  /** Freigabe-Link ohne Anmeldung: der Analyseplan ist dort nicht abrufbar (die API verlangt Anmeldung) */
  sharedView = $state(false);
  /** Speicherstand der Änderungen (Kopfzeile des Blatts zeigt Fehler und „erneut versuchen“) */
  saveState = $state<EditsSaveState>('saved');

  private off: (() => void) | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** noch nicht vom Server bestätigter Stand der Änderungen (null = nichts offen) und sein Rahmen */
  private dirty: SiteMapEdits | null = null;
  private dirtyFrame: EditFrame = { scenarioId: null, origin: null };
  /** nach dem Speichern die Änderungen im Rahmen des jetzt gezeigten Plans neu holen (Variantenwechsel mit offenen Änderungen) */
  private reloadAfterSave = false;
  /** Fassung der Änderungen auf dem Server, auf der die eigenen beruhen (?base= beim Speichern: der Server führt dann
   *  gleichzeitige Änderungen anderer zusammen, statt sie zu überschreiben); null = unbekannt (letzter Stand gewinnt) */
  private baseVersion: number | null = null;
  /** Zähler der Abrufe: nur die Antwort des letzten zählt (eine langsame Antwort einer vorigen Variante wird verworfen) */
  private loadSeq = 0;
  /** ein PUT ist unterwegs – weitere warten, damit sie in Reihenfolge ankommen (der Server behält den letzten) */
  private inflight = false;
  /** der laufende PUT und sein Inhalt: close() wartet auf dessen Fassung, bevor es den letzten Stand sendet */
  private inflightSave: Promise<SiteMapEditsSaved | undefined> | null = null;
  private inflightBody: SiteMapEdits | null = null;
  private retries = 0;
  /** Zeitpunkt der letzten Antwort von GET (ms) und ob gerade geladen wird – revalidate() fragt nicht doppelt */
  private loadedAt = 0;
  private loading = false;

  constructor() {
    const p = prefs.get();
    this.view = p.view;
    this.mode = p.mode;
    this.groups = p.groups;
    this.sheets = p.sheets;
    this.spread = p.spread;
    this.airRings = p.airRings;
  }

  private savePrefs() {
    prefs.set({ view: this.view, mode: this.mode, groups: this.groups, sheets: this.sheets, airRings: this.airRings, spread: this.spread });
  }
  setView(v: MapView) {
    this.view = v;
    this.selectedPoi = null;
    this.savePrefs();
  }
  setMode(m: TravelMode) {
    this.mode = m;
    this.savePrefs();
  }
  toggleGroup(g: PoiGroup) {
    this.groups = this.groups.includes(g) ? this.groups.filter((x) => x !== g) : [...this.groups, g];
    this.savePrefs();
  }
  toggleSheet(s: LayerSheet) {
    this.sheets = this.sheets.includes(s) ? this.sheets.filter((x) => x !== s) : LAYER_SHEETS.filter((x) => x === s || this.sheets.includes(x));
    this.savePrefs();
  }
  /** Fächer der Schichten setzen (0–100); `save` erst beim Loslassen */
  setSpread(v: number, save = true) {
    this.spread = Math.max(0, Math.min(100, v));
    if (save) this.savePrefs();
  }
  /** Ebenen auf die Grundauswahl zurücksetzen */
  resetSheets() {
    this.sheets = [...DEFAULT_SHEETS];
    this.savePrefs();
  }

  /** Luftlinien-Ringe in der Erreichbarkeit zu- oder abschalten */
  setAirRings(on: boolean) {
    this.airRings = on;
    this.savePrefs();
  }
  /** Ziel wählen (Plan oder rechte Spalte); null hebt die Wahl auf */
  selectPoi(id: string | null) {
    this.selectedPoi = id;
    if (id) this.detailTab = 'view';
  }

  /** Projekt öffnen: einmal laden und auf Aktualisierungen hören. `shared`: Freigabe-Link ohne Anmeldung – nur lesend über
   *  den Freigabe-Schlüssel (`shareToken`); gibt der Server dort keinen Plan heraus (oder fehlt der Schlüssel), erklärt das
   *  Blatt, dass die Standortanalyse nicht freigegeben ist. */
  open(projectId: string, canEdit: boolean, shared = false, scenarioId: string | null = null, shareToken: string | null = null) {
    this.canEdit = canEdit && !shared;
    if (this.projectId === projectId && this.sharedView === shared && scenarioId !== this.scenarioId) {
      // andere Variante desselben Projekts: deren Grundstück gilt – Plan neu abfragen. Offene Änderungen gehen sofort im
      // Rahmen der bisherigen Variante hinaus (sie sind festgehalten); der Rückgängig-Verlauf gehört zum alten Plan
      this.scenarioId = scenarioId;
      this.selectedPoi = this.selectedShape = null;
      if (this.poll) clearTimeout(this.poll);
      this.poll = null;
      this.history.clear();
      this.syncHistory();
      if (this.unsaved) {
        this.reloadAfterSave = true;
        void this.flushEdits();
      }
      this.loadedAt = 0;
      void this.load();
      return;
    }
    this.scenarioId = scenarioId;
    if (this.projectId === projectId && this.sharedView === shared && (!shared || this.shareToken === shareToken)) return;
    this.close();
    this.projectId = projectId;
    this.sharedView = shared;
    this.shareToken = shared ? shareToken : null;
    if (shared) {
      // ohne Anmeldung kein Projektraum (keine Ereignisse): einmal lesend abrufen
      void this.load();
      return;
    }
    const offMap = onSocket('siteMapUpdated', (p) => {
      if (!(p === projectId || p?.projectId === projectId)) return;
      // Grundstück einer anderen Variante geändert: betrifft diesen Plan nicht (ohne gewählte Variante gilt die zuletzt geänderte)
      if (p?.evaluationId && this.scenarioId && p.evaluationId !== this.scenarioId) return;
      void this.load();
    });
    // Änderungen anderer Bearbeiter (Skizzen, Ausblenden, Verschieben) live übernehmen – eigene, noch nicht gespeicherte haben Vorrang
    const offEdits = onSocket('siteMapEditsUpdated', (p) => {
      if (p?.projectId !== projectId || !p.edits || this.unsaved || this.projectId !== projectId) return;
      // Skizzen liegen im Bezugssystem des Plans; anderer Ursprung (andere Variante/Grundstück) → umgerechnet neu laden
      const o = this.map?.base.origin;
      if (p.origin && o && (Math.abs(p.origin[0] - o[0]) > 1e-9 || Math.abs(p.origin[1] - o[1]) > 1e-9)) return void this.load();
      // verspätetes Ereignis einer älteren (z. B. der eigenen vorigen) Fassung: der gezeigte Stand ist schon neuer
      if (typeof p.version === 'number' && typeof this.baseVersion === 'number' && p.version <= this.baseVersion) return;
      this.adoptRemote(p.edits as SiteMapEdits);
      if (typeof p.version === 'number') this.baseVersion = p.version;
    });
    this.off = () => {
      offMap();
      offEdits();
    };
    void this.load();
  }

  close() {
    this.off?.();
    this.off = null;
    if (this.poll) clearTimeout(this.poll);
    if (this.saveTimer) clearTimeout(this.saveTimer);
    // noch nicht gespeicherte Änderungen nicht verlieren (Projekt verlassen innerhalb der 0,8 s): ein letzter Versuch
    const id = this.projectId;
    const last = this.dirty;
    if (id && last && this.canEdit) {
      // läuft noch ein PUT, beruht `last` auf dessen Inhalt: erst seine Fassung abwarten (sonst ginge die alte Fassung als
      // ?base= hinaus und der Server holte inzwischen Gelöschtes per Zusammenführung zurück)
      const frame = this.dirtyFrame;
      const sent = this.inflightBody;
      const send = (base: number | null, body: SiteMapEdits) =>
        http.put(`/site-map/${id}/edits${this.qs(frame, base)}`, body).catch(() => notify.error(t('The last change to the analysis plan could not be saved.')));
      const pending = this.inflightSave;
      const base0 = this.baseVersion;
      if (pending && sent) {
        void pending.then(
          (resp) => {
            const r = rebaseOnSaved(resp, sent, last, base0);
            void send(r.base, r.body);
          },
          () => void send(base0, last)
        );
      } else void send(base0, last);
    }
    this.inflightSave = null;
    this.inflightBody = null;
    this.dirty = null;
    this.dirtyFrame = { scenarioId: null, origin: null };
    this.reloadAfterSave = false;
    this.baseVersion = null;
    this.loadSeq++;
    this.shareToken = null;
    this.reason = undefined;
    this.inflight = false;
    this.retries = 0;
    this.saveState = 'saved';
    this.poll = this.saveTimer = null;
    this.loadedAt = 0;
    this.loading = false;
    this.sharedView = false;
    this.projectId = null;
    this.map = null;
    this.edits = EMPTY_EDITS;
    this.status = 'idle';
    this.selectedPoi = this.selectedShape = null;
    this.tool = 'select';
    this.history.clear();
    this.canUndo = this.canRedo = false;
    this.scene = { ...this.scene, on: false };
  }

  /** Variante, deren Grundstück der Server nimmt (?scenario=); ohne: die zuletzt geänderte Variante. Mit Rahmen (PUT): dessen
   *  Variante und Bezugspunkt (&origin=lon,lat), damit der Server die Punkte im Rahmen speichert, in dem sie gezeichnet wurden. */
  private qs(frame?: EditFrame, base?: number | null): string {
    const sc = frame ? frame.scenarioId : this.scenarioId;
    const parts: string[] = [];
    if (sc) parts.push(`scenario=${encodeURIComponent(sc)}`);
    if (frame?.origin) parts.push(`origin=${frame.origin[0]},${frame.origin[1]}`);
    if (typeof base === 'number') parts.push(`base=${base}`);
    return parts.length ? `?${parts.join('&')}` : '';
  }
  /** Rahmen des gerade gezeigten Plans */
  private frame(): EditFrame {
    const o = this.map?.base.origin;
    return { scenarioId: this.scenarioId, origin: o ? [o[0], o[1]] : null };
  }

  /** offene Änderungen (gezeigter Stand, Verlauf, wartender Stand) in den Rahmen eines neuen Bezugspunkts umrechnen */
  private reframeOpenEdits(from: LonLat, to: LonLat) {
    const target: LonLat = [to[0], to[1]];
    this.edits = reframeEdits(this.edits, from, target);
    this.history.map((e) => reframeEdits(e, from, target));
    if (this.dirty) {
      // der wartende Stand hat seinen eigenen Rahmen (festgehalten beim Ändern); danach gilt der neue Bezugspunkt
      const src = this.dirtyFrame.origin ?? from;
      this.dirty = reframeEdits(this.dirty, src, target);
      this.dirtyFrame = { scenarioId: this.dirtyFrame.scenarioId, origin: target };
    }
  }
  /** Stand `e` aus dem Rahmen `from` in den Rahmen `to` (fehlt einer: unverändert) */
  private static inFrame(e: SiteMapEdits, from: LonLat | null | undefined, to: LonLat | null | undefined): SiteMapEdits {
    return from && to ? reframeEdits(e, from, to) : e;
  }

  /** noch nicht bestätigte eigene Änderungen (haben Vorrang vor dem Stand des Servers) */
  get unsaved(): boolean {
    return !!this.dirty || this.inflight;
  }

  /**
   * Erneut abrufen, wenn der letzte Abruf älter als `maxAgeMs` ist und keiner läuft. Der Server rechnet nur, wenn das
   * Grundstück sich geändert hat (Hash) – sonst liefert er den gespeicherten Plan. Aufruf beim Betreten des Schritts
   * „Standort“ und vor dem Zeigen in 3D, damit ein geändertes Grundstück (oder „noch kein Grundstück“) nicht bis zum
   * Neuladen der Seite stehen bleibt.
   */
  revalidate(maxAgeMs = 3000) {
    if (!this.projectId || this.loading || Date.now() - this.loadedAt < maxAgeMs) return;
    void this.load();
  }

  /** Abruf des Plans: angemeldet am Projekt, im Freigabe-Link lesend über den Schlüssel */
  private fetchMap(id: string): Promise<SiteMapResponse> {
    if (this.sharedView) {
      const sc = this.scenarioId;
      if (!this.shareToken || !sc) return Promise.reject(new ApiError(404, 'NotShared', 'not shared'));
      return http.get<SiteMapResponse>(`/shared/project/evaluation/${encodeURIComponent(sc)}/site-map`, { query: { token: this.shareToken }, anonymous: true, timeout: TIMEOUT.long });
    }
    return http.get<SiteMapResponse>(`/site-map/${id}${this.qs()}`, { timeout: TIMEOUT.long });
  }

  async load() {
    const id = this.projectId;
    if (!id) return;
    const seq = ++this.loadSeq;
    // Antwort gehört zu Projekt UND Variante des Abrufs: eine spätere (andere Variante, close) macht sie wertlos
    const stale = () => seq !== this.loadSeq || this.projectId !== id;
    if (!this.map) this.status = 'loading';
    this.loading = true;
    try {
      const r = await this.fetchMap(id);
      if (stale()) return;
      // gleicher Stand wie gezeigt: das alte Objekt behalten, sonst zeichnen Plan, Beschriftung und Kennzahlen alles neu
      if (r.map && mapStamp(r.map) !== mapStamp(this.map)) {
        const before = this.map?.base.origin;
        this.map = r.map;
        // neuer Bezugspunkt (anderes Grundstück) mit offenen Änderungen: diese liegen noch im Rahmen des vorigen Plans. In den
        // neuen umrechnen – sonst zeigte der Plan sie versetzt, und die nächste Änderung speicherte alle unter dem neuen
        // Bezugspunkt, womit jede ältere Skizze dauerhaft um den Versatz verschoben wäre
        if (this.unsaved && before && !sameOrigin(before, r.map.base.origin)) this.reframeOpenEdits(before, r.map.base.origin);
      }
      // eigene, noch nicht gespeicherte Änderungen haben Vorrang vor dem Stand des Servers
      if (!this.unsaved) {
        const next = r.edits ?? EMPTY_EDITS;
        if (!sameEdits(next, this.edits)) this.adoptRemote(next);
        this.baseVersion = typeof r.editsVersion === 'number' ? r.editsVersion : null;
      }
      this.reason = r.reason;
      this.status = r.status === 'running' ? 'running' : r.status === 'unavailable' ? 'unavailable' : r.map ? 'ready' : 'error';
      // Ereignis kann verloren gehen (im Freigabe-Link gibt es keine): solange gerechnet wird, alle 8 s nachsehen
      if (this.poll) clearTimeout(this.poll);
      this.poll = r.status === 'running' ? setTimeout(() => void this.load(), 8000) : null;
    } catch (e) {
      if (stale()) return;
      if (this.sharedView && e instanceof ApiError && (e.status === 404 || e.status === 403 || e.status === 401)) {
        // Freigabe-Link: Plan nicht freigegeben (oder Link abgelaufen) – freundlicher Hinweis statt Verbindungsfehler
        this.status = 'unavailable';
        this.reason = 'not-shared';
        return;
      }
      this.status = this.map ? 'ready' : 'error';
    } finally {
      if (!stale()) {
        this.loading = false;
        this.loadedAt = Date.now();
      }
    }
  }

  /** neu berechnen; meldet, warum es nicht geht (Stundengrenze mit Wartezeit, kein Grundstück, Serverfehler) */
  async refresh() {
    const id = this.projectId;
    if (!id || this.sharedView) return;
    const before = this.status;
    this.status = 'running';
    try {
      const r = await http.post<{ status?: SiteMapResponse['status']; reason?: SiteMapResponse['reason'] }>(`/site-map/${id}/refresh${this.qs()}`, {});
      if (this.projectId !== id) return;
      if (r?.status === 'unavailable') {
        this.status = 'unavailable';
        this.reason = r.reason;
        if (r.reason === 'no-plot') notify.info(t('Draw or import the plot in the Site step first; the plan is then calculated automatically.'), t('No plot yet'));
        return;
      }
      if (this.poll) clearTimeout(this.poll);
      this.poll = setTimeout(() => void this.load(), 8000);
    } catch (e) {
      if (this.projectId !== id) return;
      // vorigen Zustand wiederherstellen (ein Fehler beim Anstoßen ändert am gezeigten Plan nichts)
      this.status = before === 'running' || before === 'idle' || before === 'loading' ? (this.map ? 'ready' : 'error') : before;
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 429) {
        const sec = retryAfterSec(e);
        const min = sec ? Math.max(1, Math.ceil(sec / 60)) : null;
        notify.warning(
          min ? t('You have recalculated many times in the last hour. Try again in {n} min.', { n: min }) : t('You have recalculated many times in the last hour. Try again later.'),
          t('Limit reached')
        );
      } else if (status === 403) {
        this.canEdit = false;
        notify.error(t('You no longer have write access to this project.'), t('Not recalculated'));
      } else {
        notify.error(t('The analysis plan could not be recalculated. Check your connection and try again.'), t('Not recalculated'));
      }
    }
  }

  /** Änderungen übernehmen und 0,8 s nach der letzten Änderung speichern (mit Eintrag im Rückgängig-Verlauf) */
  setEdits(next: SiteMapEdits) {
    this.history.push(this.edits, next);
    this.syncHistory();
    this.writeEdits(next);
  }
  private syncHistory() {
    this.canUndo = this.history.canUndo;
    this.canRedo = this.history.canRedo;
  }
  /** Stand eines anderen Bearbeiters zeigen (Ereignis, zusammengeführte Antwort, neu geladen). Der Rückgängig-Verlauf zieht die
   *  fremde Änderung nach – sonst schriebe Zurücknehmen einen alten Stand ohne sie und löschte sie für alle. */
  private adoptRemote(next: SiteMapEdits) {
    const before = this.edits;
    this.edits = next;
    this.history.rebase(before, next);
    this.syncHistory();
    this.dropStaleSelection();
  }
  /** letzte Änderung zurücknehmen; true, wenn es etwas zurückzunehmen gab */
  undoEdits(): boolean {
    if (!this.canEdit) return false;
    const prev = this.history.undo(this.edits);
    this.syncHistory();
    if (!prev) return false;
    // die Berichtsauswahl gehört nicht zum Rückgängig-Verlauf des Plans
    this.writeEdits({ ...prev, report: this.edits.report });
    this.dropStaleSelection();
    return true;
  }
  redoEdits(): boolean {
    if (!this.canEdit) return false;
    const next = this.history.redo(this.edits);
    this.syncHistory();
    if (!next) return false;
    this.writeEdits({ ...next, report: this.edits.report });
    this.dropStaleSelection();
    return true;
  }
  /** Auswahl einer Skizze aufheben, die es nach Rückgängig nicht mehr gibt */
  private dropStaleSelection() {
    const id = this.selectedShape;
    if (!id) return;
    const isAuto = !!this.map && [...this.map.structure.axes, ...this.map.structure.corridors].some((x) => x.id === id);
    if (isAuto ? this.edits.hidden.includes(id) : !this.edits.sketches.some((s) => s.id === id)) this.selectedShape = null;
  }
  /** Skizze ändern (Text, Farbton) */
  updateSketch(id: string, patch: Partial<Omit<Sketch, 'id'>>) {
    const e = this.edits;
    if (!e.sketches.some((s) => s.id === id)) return;
    const p = patch.text !== undefined ? { ...patch, text: patch.text.slice(0, EDIT_LIMITS.text) } : patch;
    this.setEdits({ ...e, sketches: e.sketches.map((s) => (s.id === id ? { ...s, ...p } : s)) });
  }

  /* ---- Planblätter im Bericht (ohne Eintrag im Rückgängig-Verlauf) ---- */
  /** aktueller Stand der Bedienung als Berichtsblatt */
  currentSheet(view: MapView = this.view): MapReportSheet {
    return sheetFromState(view, this.mode, this.groups, this.sheets, this.airRings);
  }
  /** Blatt mit gleichem Schlüssel wie der aktuelle Stand (Ansicht, bei Erreichbarkeit/Wegen auch Fortbewegung) */
  reportEntry(view: MapView = this.view): MapReportSheet | undefined {
    const k = reportKey(this.currentSheet(view));
    return this.report.find((s) => reportKey(s) === k);
  }
  /** Blatt aufnehmen oder auf den aktuellen Stand bringen: 'added' | 'updated' | 'unchanged' */
  addReportSheet(s: MapReportSheet = this.currentSheet()): 'added' | 'updated' | 'unchanged' {
    const list = this.report;
    const old = list.find((x) => reportKey(x) === reportKey(s));
    if (old && sameSheet(old, s)) return 'unchanged';
    this.setReport(upsertSheet(list, s));
    return old ? 'updated' : 'added';
  }
  removeReportSheet(key: string) {
    this.setReport(removeSheet(this.report, key));
  }
  setReport(list: ReportSheet[]) {
    this.writeEdits({ ...this.edits, report: list });
  }

  /** Änderungen anzeigen und 0,8 s nach der letzten speichern. Gesendet wird immer nur ein PUT zur Zeit (Reihenfolge),
   *  und immer der neueste Stand; schlägt er fehl, bleibt der Stand offen und wird wiederholt (siehe flushEdits). */
  private writeEdits(edits: SiteMapEdits) {
    // Blätter der entfallenen Ansicht 'scan' (ältere Stände) gehen nicht zurück an den Server
    const next = dropLegacySheets(edits);
    this.edits = next;
    if (!this.projectId || !this.canEdit) return;
    this.dirty = next;
    // Rahmen jetzt festhalten (gezeigter Plan, offene Variante) – nicht erst beim Senden
    this.dirtyFrame = this.frame();
    // nach einem Fehlschlag bleibt „nicht gespeichert“ stehen, bis ein Versuch gelingt
    if (!this.retries) this.saveState = 'pending';
    this.scheduleSave(800);
  }
  private scheduleSave(ms: number) {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flushEdits(), ms);
  }
  /** offenen Stand jetzt senden (auch: Knopf „Erneut versuchen“). Gibt zurück, wenn der Versuch beendet ist. */
  async flushEdits(): Promise<void> {
    const id = this.projectId;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!id || !this.dirty || !this.canEdit) return;
    // ein PUT unterwegs: der neue Stand folgt, sobald er zurück ist
    if (this.inflight) return;
    const body = this.dirty;
    const frame = this.dirtyFrame;
    this.dirty = null;
    this.inflight = true;
    if (!this.retries) this.saveState = 'saving';
    try {
      const save = http.put<SiteMapEditsSaved | undefined>(`/site-map/${id}/edits${this.qs(frame, this.baseVersion)}`, body);
      this.inflightSave = save;
      this.inflightBody = body;
      let resp = await save;
      if (this.projectId !== id) return;
      this.inflight = false;
      this.inflightSave = this.inflightBody = null;
      // Fassung des Servers IMMER übernehmen – auch wenn schon Neueres wartet. Der wartende Stand beruht auf `body`; ginge er mit
      // der alten Fassung hinaus, sähe der Server darin `body` als fremde Änderung und holte Gelöschtes zurück.
      if (resp && typeof resp.version === 'number') {
        // Antwort und gesendeter Stand liegen im Rahmen des PUT; hat der Plan inzwischen einen neuen Bezugspunkt, erst umrechnen
        const target = this.dirty ? this.dirtyFrame.origin : this.map?.base.origin;
        const sent = SiteMapStore.inFrame(body, frame.origin, target);
        if (resp.edits) resp = { ...resp, edits: SiteMapStore.inFrame(resp.edits, frame.origin, target) };
        if (this.dirty) {
          // Neueres wartet: ohne Zusammenführung gilt auf dem Server genau `body`; mit Zusammenführung zieht der wartende Stand
          // die Änderungen der anderen nach (gleiche Regeln wie der Server) – dann beruht er auf der neuen Fassung
          const r = rebaseOnSaved(resp, sent, this.dirty, this.baseVersion);
          this.baseVersion = r.base;
          if (!editsEqual(r.body, this.dirty)) {
            const before = this.edits;
            this.dirty = r.body;
            this.edits = r.body;
            this.history.rebase(before, r.body);
            this.syncHistory();
            this.dropStaleSelection();
          }
        } else {
          this.baseVersion = resp.version;
          if (resp.merged && resp.edits && !sameEdits(resp.edits, this.edits)) this.adoptRemote(resp.edits);
        }
      }
      if (this.retries) notify.success(t('Your changes to the analysis plan are saved again.'), t('Saved'));
      this.retries = 0;
      this.saveState = this.dirty ? 'pending' : 'saved';
      if (this.dirty) void this.flushEdits();
      else if (this.reloadAfterSave) {
        // gespeichert im Rahmen der vorigen Variante: Änderungen jetzt im Rahmen des gezeigten Plans holen
        this.reloadAfterSave = false;
        this.loadedAt = 0;
        void this.load();
      }
    } catch (e) {
      if (this.projectId !== id) return;
      this.inflight = false;
      this.inflightSave = this.inflightBody = null;
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 409 && e instanceof ApiError) {
        // Fassung zu alt zum Zusammenführen: Stand des Servers übernehmen; die eigene Änderung geht verloren (selten: >50 Fassungen)
        const b = e.body as { edits?: SiteMapEdits; version?: number };
        this.dirty = null;
        this.retries = 0;
        this.saveState = 'saved';
        this.baseVersion = typeof b.version === 'number' ? b.version : null;
        if (b.edits) this.edits = SiteMapStore.inFrame(b.edits, frame.origin, this.map?.base.origin);
        this.history.clear();
        this.syncHistory();
        notify.warning(t('Someone else changed the analysis plan at the same time. Their version is now shown; please repeat your last change.'), t('Not saved'));
        return;
      }
      if (status === 400 || status === 403 || status === 404 || status === 413) {
        // dauerhaft abgelehnt: Wiederholen hilft nicht – Stand des Servers übernehmen, damit nichts als gespeichert erscheint
        this.dirty = null;
        this.retries = 0;
        this.saveState = 'saved';
        if (status === 403) this.canEdit = false;
        this.history.clear();
        this.syncHistory();
        notify.error(
          status === 403
            ? t('You no longer have write access to this project. Your last change to the analysis plan was not saved.')
            : t('The change to the analysis plan was rejected by the server and has been undone.'),
          t('Not saved')
        );
        this.loadedAt = 0;
        void this.load();
        return;
      }
      // Netz, Zeitüberschreitung, Server: Stand offen halten (neuere Änderungen gehen vor) und später erneut senden
      if (!this.dirty) {
        this.dirty = body;
        this.dirtyFrame = frame;
      }
      // nur beim ersten Fehlschlag melden, nicht bei jeder Wiederholung
      if (!this.retries) notify.error(t('The analysis plan changes could not be saved. We will keep trying.'), t('Not saved'));
      this.saveState = 'failed';
      this.scheduleSave(SAVE_RETRY_MS[Math.min(this.retries, SAVE_RETRY_MS.length - 1)]!);
      this.retries++;
    }
  }
  /** Grenze erreicht? Dann Hinweis und false (die Änderung unterbleibt) */
  private within(n: number, max: number, msg: () => string): boolean {
    if (n <= max) return true;
    notify.warning(msg(), t('Limit reached'));
    return false;
  }
  /** Skizze hinzufügen; false, wenn eine Grenze erreicht ist */
  addSketch(s: Sketch): boolean {
    const e = this.edits;
    if (!this.within(e.sketches.length + 1, EDIT_LIMITS.sketches, () => t('At most {n} sketches per project.', { n: EDIT_LIMITS.sketches }))) return false;
    if (!this.within(s.pts.length, EDIT_LIMITS.coords, () => t('This sketch has too many points.'))) return false;
    const text = s.text !== undefined ? s.text.slice(0, EDIT_LIMITS.text) : undefined;
    this.setEdits({ ...e, sketches: [...e.sketches, text !== undefined ? { ...s, text } : s] });
    return true;
  }
  removeShape(id: string) {
    const e = this.edits;
    if (e.sketches.some((s) => s.id === id)) this.setEdits({ ...e, sketches: e.sketches.filter((s) => s.id !== id) });
    else if (!e.hidden.includes(id)) {
      if (!this.within(e.hidden.length + 1, EDIT_LIMITS.hidden, () => t('At most {n} suggestions can be removed.', { n: EDIT_LIMITS.hidden }))) return;
      this.setEdits({ ...e, hidden: [...e.hidden, id] });
    }
  }
  /** Skizze oder automatisches Element verschieben; false, wenn eine Grenze erreicht ist */
  moveShape(id: string, pts: number[]): boolean {
    const e = this.edits;
    if (!this.within(pts.length, EDIT_LIMITS.coords, () => t('This line has too many points to be edited.'))) return false;
    if (e.sketches.some((s) => s.id === id)) this.setEdits({ ...e, sketches: e.sketches.map((s) => (s.id === id ? { ...s, pts } : s)) });
    else {
      const n = Object.keys(e.moved).length + (id in e.moved ? 0 : 1);
      if (!this.within(n, EDIT_LIMITS.moved, () => t('At most {n} suggestions can be changed.', { n: EDIT_LIMITS.moved }))) return false;
      this.setEdits({ ...e, moved: { ...e.moved, [id]: pts } });
    }
    return true;
  }
  /** einen automatischen Vorschlag wiederherstellen (Ausblenden und Verschieben dieses einen Elements zurücknehmen) */
  restoreShape(id: string) {
    const e = this.edits;
    if (!e.hidden.includes(id) && !(id in e.moved)) return;
    const { [id]: _drop, ...moved } = e.moved;
    this.setEdits({ ...e, hidden: e.hidden.filter((x) => x !== id), moved });
  }
  /** automatische Vorschläge wiederherstellen (Ausblenden und Verschieben zurücknehmen; Skizzen bleiben) */
  resetAuto() {
    this.setEdits({ ...this.edits, hidden: [], moved: {} });
  }
}

export const siteMap = new SiteMapStore();

/**
 * Wartender Stand `pending` beruht auf dem gerade gespeicherten `sent`. Antwort ohne Zusammenführung: auf dem Server gilt `sent`
 * → `pending` beruht auf der neuen Fassung. Mit Zusammenführung: `pending` zieht die Änderungen der anderen nach (sent → resp.edits)
 * und beruht dann ebenfalls auf der neuen Fassung. Ohne verwertbare Antwort bleibt alles beim Alten (`fallbackBase`).
 */
export function rebaseOnSaved(
  resp: SiteMapEditsSaved | undefined,
  sent: SiteMapEdits,
  pending: SiteMapEdits,
  fallbackBase: number | null
): { base: number | null; body: SiteMapEdits } {
  if (!resp || typeof resp.version !== 'number') return { base: fallbackBase, body: pending };
  if (!resp.merged || !resp.edits) return { base: resp.version, body: pending };
  return { base: resp.version, body: mergeEdits(sent, resp.edits, pending) };
}
