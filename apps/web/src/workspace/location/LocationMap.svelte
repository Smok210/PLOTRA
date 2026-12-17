<script lang="ts" module>
  import { getContext } from 'svelte';
  import type { Pt } from '../../lib/workspace/siteMapDraw';

  /** Schnittstelle für Ebenen über dem Plan (Skizzieren, Bearbeiten, Blattexport) */
  export interface LocationMapApi {
    /** Bildschirmpunkt (clientX/clientY) → Planmeter (x Ost, y Nord) */
    toMap(clientX: number, clientY: number): Pt;
    /** Planmeter → Punkt relativ zur linken oberen Ecke des Plans (px) */
    toScreen(x: number, y: number): Pt;
    /** Planmeter → Koordinaten der Ebene `overlay` (dort gilt: x·k, −y·k; die Verschiebung macht die Gruppe) */
    toLayer(x: number, y: number): Pt;
    /** aktueller Maßstab (px je m) */
    readonly k: number;
    /** das SVG-Element (z. B. für den Blattexport) */
    svg(): SVGSVGElement | null;
    fit(): void;
  }
  export const LOCATION_MAP_CTX = Symbol('locationMap');
  /** in Komponenten innerhalb von `overlay`/`hud` */
  export function getLocationMap(): LocationMapApi | undefined {
    return getContext<LocationMapApi | undefined>(LOCATION_MAP_CTX);
  }
</script>

<script lang="ts">
  import { siteMapPalette } from '../../lib/mapPalette';
  import { theme } from '../../lib/stores/theme.svelte';
  // Standort-Tool (Dok. 59): der 2D-Analyseplan in der Mitte des Schritts „Standort“. Liest den Speicher `siteMap`
  // (Plan, Änderungen, Ansicht, Fortbewegung, Themen, Ebenen, Luftlinien-Ringe, gewähltes Ziel, Werkzeug) und zeichnet als SVG:
  //   – Grund: Schwarzplan in Planmetern in einer skalierten Gruppe (ein Pfad je Klasse, Detailstufe nach Maßstab);
  //   – darüber eine Bildschirmebene (nur verschoben, Koordinaten x·k / −y·k), damit Linien, Pfeile, Pins und Schrift bei
  //     jedem Zoom scharf und gleich groß bleiben. Beim Verschieben ändert sich nur das transform-Attribut.
  //   – vier Ansichten (Dok. 59): Erreichbarkeit (zuschaltbar mit Luftlinien-Ringen 250 / 500 / 1000 m), Wege,
  //     Netz & Struktur, Schichten. Der frühere „Umgebungs-Scan“ ist keine eigene Ansicht mehr (Entscheidung 19.11.2026).
  // Bedienung: Ziehen verschiebt, Mausrad/Zwei-Finger-Geste zoomt, Knöpfe +/−/Einpassen, Pfeiltasten/+/−/0 per Tastatur.
  // Anfangs eingepasst auf die größte Isochrone der gewählten Fortbewegung (15 min zu Fuß / 6 min Rad). Ebenen über dem Plan kommen über `overlay` (SVG, Bildschirmebene)
  // und `hud` (HTML) und erreichen die Umrechnung über das Argument oder getLocationMap().
  // Ladeanzeige: solange der Plan geladen oder gerechnet wird, laufen Ringe und Radarstrahl um das Grundstück („Umgebung wird
  // kartiert …“) – ohne Plan in der Mitte, beim Neuberechnen über dem bisherigen Plan (`loading` erzwingt die Anzeige).
  import { onDestroy, setContext, untrack, type Snippet } from 'svelte';
  import { siteMap, viewLabel, viewCaption, type LayerSheet, type MapView } from '../../lib/workspace/siteMap.svelte';
  import type { MapPoi, SiteMap, TravelMode } from '../../lib/workspace/siteMapTypes';
  import { siteAnalysis, categoryLabel, type PoiGroup } from '../../lib/workspace/siteAnalysis.svelte';
  import {
    applyEdits,
    basePaths,
    bboxFlat,
    cleanIsochrones,
    cullPins,
    fitView,
    flatPath,
    formatRoute,
    isoLabelItems,
    layerClipRings,
    lodTolerance,
    netMinutes,
    pinBox,
    placeLabels,
    poisInReach,
    routeFor,
    textWidth,
    AIR_RINGS,
    ringLabel,
    MAP_GROUP_COLOR,
    type Box,
    type PlacedLabel
  } from '../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import PoiSymbols, { PIN_PATH } from './map/PoiSymbols.svelte';
  import MapBase from './map/MapBase.svelte';
  import Pins, { type PinItem } from './map/Pins.svelte';
  import ReachLayer from './map/ReachLayer.svelte';
  import RoutesLayer from './map/RoutesLayer.svelte';
  import NetworkLayer from './map/NetworkLayer.svelte';
  import ScanLayer from './map/ScanLayer.svelte';
  import LayersStack from './map/LayersStack.svelte';
  import SketchLayer from './map/SketchLayer.svelte';
  import MapFurniture from './map/MapFurniture.svelte';
  import MapLegend from './map/MapLegend.svelte';
  import SketchEditor from './SketchLayer.svelte';
  import { siteMapContext, TERRAIN_CREDIT } from '../../lib/workspace/siteMapContext.svelte';
  import { localToLonLat } from '../../lib/workspace/siteMapTerrain';
  import { planBrief } from '../../lib/workspace/planBrief.svelte';
  import { transitStop } from '../../lib/workspace/transitStop.svelte';
  import TransitStopCard from './TransitStopCard.svelte';

  interface Props {
    /** Plan statt siteMap.map (Vorschau, Tests, Blattexport) */
    map?: SiteMap | null;
    /** Ladeanzeige erzwingen (Ringe mit endlos umlaufendem Radarstrahl) */
    loading?: boolean;
    /** ohne Bedienung und Animation (Blattexport) */
    still?: boolean;
    /** feste Größe (px), sonst füllt der Plan sein Elternelement */
    width?: number;
    height?: number;
    /** Ansichtstitel oben links (im Schritt zeigt ihn die Kopfzeile des Blatts, daher aus) */
    caption?: boolean;
    /** Zoomknöpfe und Legende */
    controls?: boolean;
    legendOpen?: boolean;
    /** SVG über dem Plan, in Koordinaten der Bildschirmebene (api.toLayer) */
    overlay?: Snippet<[LocationMapApi]>;
    /** HTML über dem Plan (z. B. Texteingabe der Skizzen) */
    hud?: Snippet<[LocationMapApi]>;
    /** Untertitel der Ebene „Planungsrecht“; Standard aus der Standortanalyse (§ 30/34/35) */
    planningNote?: string;
    /** Ansicht statt siteMap.view (Blattexport je Ansicht) */
    view?: MapView;
    /** fester Ausschnitt statt Einpassen (Blattexport im Maßstab): k px/m, Mitte (cx, cy) in Planmetern */
    fixed?: { k: number; cx: number; cy: number };
    /** Fortbewegung, Themen, Ebenen und gewähltes Ziel statt des Speichers (Berichtsblätter mit festgehaltenem Stand) */
    mode?: TravelMode;
    groups?: PoiGroup[];
    sheets?: LayerSheet[];
    selected?: string | null;
    /** Luftlinien-Ringe in der Erreichbarkeit statt siteMap.airRings (Berichtsblätter) */
    rings?: boolean;
  }
  let {
    map: mapProp = undefined,
    loading = false,
    still = false,
    width,
    height,
    caption = false,
    controls = true,
    // ohne Vorgabe startet die Legende eingeklappt (einzeilige Vorschau der ersten Zeichen, Vereinfachung 19.11.2026)
    legendOpen = $bindable<boolean | undefined>(undefined),
    overlay,
    hud,
    planningNote,
    view: viewProp = undefined,
    fixed = undefined,
    mode: modeProp = undefined,
    groups: groupsProp = undefined,
    sheets: sheetsProp = undefined,
    selected: selectedProp = undefined,
    rings: ringsProp = undefined
  }: Props = $props();

  const pid = $props.id();
  const uid = 'lm' + pid.replace(/[^a-zA-Z0-9_-]/g, '');

  /* ---------------- Daten ---------------- */
  const m = $derived(mapProp !== undefined ? mapProp : siteMap.map);
  /** Ladeanzeige ohne Plan: erster Abruf bzw. erste Berechnung */
  const busy = $derived(loading || (!m && (siteMap.status === 'loading' || siteMap.status === 'running' || siteMap.status === 'idle')));
  /** Neuberechnung mit sichtbarem bisherigem Plan (nur der Live-Plan im Schritt, nicht Vorschau oder Blattexport) */
  const computing = $derived(!busy && !!m && !still && mapProp === undefined && siteMap.status === 'running');
  const view = $derived<MapView>(viewProp ?? siteMap.view);
  const mode = $derived(modeProp ?? siteMap.mode);
  const reach = $derived(m?.reach[mode]);
  const groups = $derived(groupsProp ?? siteMap.groups);
  const sheets = $derived(sheetsProp ?? siteMap.sheets);
  const selectedId = $derived(selectedProp !== undefined ? selectedProp : siteMap.selectedPoi);
  /** Luftlinien-Ringe: Zuschaltung der Erreichbarkeit */
  const showRings = $derived(view === 'reach' && !!m && (ringsProp ?? siteMap.airRings));
  const edited = $derived(m ? applyEdits(m.structure, siteMap.edits) : { axes: [], corridors: [] });
  const poiById = $derived(new Map((m?.pois ?? []).map((p) => [p.id, p])));
  const selected = $derived(selectedId ? (poiById.get(selectedId) ?? null) : null);
  const plotBox = $derived(m ? bboxFlat([m.base.plot]) : null);
  const stand = $derived(m?.sources.find((s) => s.id === 'osm')?.stand ?? m?.sources[0]?.stand ?? m?.computedAt);
  const planPara = $derived.by(() => {
    const p = siteAnalysis.analysis?.planning?.hint.paragraph;
    return p && p !== 'unknown' ? p : undefined;
  });
  const planNote = $derived.by(() => {
    if (planningNote) return planningNote;
    const p = siteAnalysis.analysis?.planning?.hint.paragraph;
    return p && p !== 'unknown' ? t('§ {p} BauGB (indicative)', { p }) : undefined;
  });

  /**
   * Schichten: Inhalte, die der Plan nicht mitbringt (siteMapContext) – Höhenlinien aus dem Höhenmodell der App, falls der Plan
   * keine hat, und die Kartenbilder der Planungsebenen des Projekts. Geladen nur vom Live-Plan (Vorschau und Blattexport
   * lesen den Zwischenspeicher); nicht in geteilten Ansichten (die Ebenen des Projekts brauchen eine Anmeldung).
   */
  const terrainExtra = $derived(m && !m.base.contours.length ? siteMapContext.terrainFor(m.base.origin) : undefined);
  const layerMap = $derived.by((): SiteMap | null => {
    if (!m || !terrainExtra?.contours.length) return m ?? null;
    return {
      ...m,
      base: { ...m.base, contours: terrainExtra.contours },
      layers: { ...m.layers, terrainRange: m.layers.terrainRange ?? Math.round(terrainExtra.range * 10) / 10 }
    };
  });
  const planningRasters = $derived(view === 'layers' && !siteMap.sharedView ? siteMapContext.planningFor(siteMap.projectId, m?.base.origin) : []);
  /** Zeichen der Planebenen, je Farbe einmal (zwei Dresdner Ebenen teilen sich Rot und Blau – die erste Ebene benennt sie) */
  const planningLegend = $derived([...planningRasters.flatMap((r) => r.legend ?? []).reduce((m, c) => (m.has(c.color.toLowerCase()) ? m : m.set(c.color.toLowerCase(), c)), new Map<string, { color: string; label: string }>()).values()].slice(0, 5));
  $effect(() => {
    if (!m || view !== 'layers' || mapProp !== undefined) return;
    // Höhenmodell immer: die Ebenen liegen auf dem Relief (auch wenn die Höhenlinien aus dem Plan stammen)
    siteMapContext.ensureTerrain(m.base.origin);
    if (sheets.includes('planning') && siteMap.projectId && !siteMap.sharedView) siteMapContext.ensurePlanning(siteMap.projectId, m.base.origin);
  });

  /* ---------------- Ausschnitt ---------------- */
  let cw = $state(0);
  let ch = $state(0);
  const W = $derived(width ?? cw);
  const H = $derived(height ?? ch);
  const K_MAX = 6;
  const kMinFor = (mp: SiteMap | null | undefined, w: number, h: number) => Math.max(0.01, Math.min(w, h) / (2 * (mp?.base.radius ?? 1600) * 1.25));

  /**
   * Rahmen zum Einpassen: größte Isochrone der Fortbewegung (15 min zu Fuß, 6 min Rad) und Grundstück; ohne Plan ein Umkreis
   * von gut 1 km. Ohne Isochronen der Fortbewegung die zu Fuß.
   */
  function fitBoxFor(mp: SiteMap | null | undefined, md: TravelMode): Box {
    if (!mp) return { x: -1150, y: -1150, w: 2300, h: 2300 };
    const src = mp.reach[md]?.isochrones.length ? mp.reach[md].isochrones : mp.reach.walk.isochrones;
    const isos = [...src].sort((a, b) => b.minutes - a.minutes);
    const b = bboxFlat([...(isos[0]?.rings ?? []), mp.base.plot]);
    return b && b.w > 50 ? b : { x: -900, y: -900, w: 1800, h: 1800 };
  }
  function fitFor(mp: SiteMap | null | undefined, w: number, h: number) {
    if (fixed) return { k: fixed.k, tx: w / 2 - fixed.cx * fixed.k, ty: h / 2 + fixed.cy * fixed.k };
    const c = fitBoxFor(mp, mode);
    const v = fitView(c, w, h, Math.min(48, Math.min(w, h) * 0.06));
    const kk = Math.min(K_MAX, Math.max(kMinFor(mp, w, h), v.k));
    return { k: kk, tx: w / 2 - (c.x + c.w / 2) * kk, ty: h / 2 + (c.y + c.h / 2) * kk };
  }
  // feste Größe (Blattexport, Server-Rendering): sofort eingepasst, ohne auf den ersten Effekt zu warten
  const init = untrack(() => (width && height ? fitFor(m, width, height) : { k: 0.3, tx: 0, ty: 0 }));
  let k = $state(init.k);
  let tx = $state(init.tx);
  let ty = $state(init.ty);
  let svgEl = $state<SVGSVGElement | null>(null);
  let userMoved = false;
  let fittedOrigin = '';
  let fittedMode: TravelMode | '' = '';

  const kMin = $derived(kMinFor(m, W, H));
  const legendShown = $derived(legendOpen ?? false);
  /** Legende der Schichten-Ansicht (unten rechts, s. MapLegend .right: right 12 px, bottom 32 px) – der Stapel hält sie frei */
  let legendW = $state(0);
  let legendH = $state(0);
  const legendBox = $derived<Box | undefined>(
    controls && !busy && view === 'layers' && legendW > 0 && legendH > 0 ? { x: W - 12 - legendW, y: H - 32 - legendH, w: legendW, h: legendH } : undefined
  );
  /** Zoom relativ zum Einpassen (1 = eingepasst) – „Netz & Struktur“ zeigt Erschließungsachsen erst beim Hineinzoomen */
  const zoom = $derived(view === 'network' && W > 0 && H > 0 && !fixed ? k / fitFor(m, W, H).k : 1);
  /** Bezugsfläche der Achsengewichtung: 10-Minuten-Fläche zu Fuß (geglättet, wie der Schichtenstapel) */
  const tenMin = $derived(view === 'network' && m ? layerClipRings(m.reach) : undefined);

  function fit() {
    if (W <= 0 || H <= 0) return;
    const v = fitFor(m, W, H);
    k = v.k;
    tx = v.tx;
    ty = v.ty;
    userMoved = false;
  }
  // einpassen: beim ersten Plan und bei neuem Ort immer; bei Größenänderung und beim Wechsel der Fortbewegung (Rad reicht
  // weiter als zu Fuß) nur, solange der Nutzer nicht selbst verschoben oder gezoomt hat
  $effect(() => {
    const w = W;
    const h = H;
    const key = m ? m.base.origin.join(',') : 'none';
    const md = mode;
    if (w <= 0 || h <= 0) return;
    untrack(() => {
      if (key !== fittedOrigin || !userMoved) {
        fittedOrigin = key;
        fittedMode = md;
        fit();
      } else if (md !== fittedMode) fittedMode = md;
    });
  });

  // Schichten (Nutzer 26.11.2026): Zoomen und Verschieben wie im Plan. Der Stapel ist in Bildpunkten des eingepassten
  // Ausschnitts gezeichnet; der Ausschnitt (k, tx, ty) wirkt relativ zum Einpassen. Beim Wechsel zu „Schichten“ wird
  // eingepasst, beim Zurückwechseln der vorige Ausschnitt des Plans wiederhergestellt.
  const layersFit = $derived(fitFor(m, W, H));
  const layersTransform = $derived.by(() => {
    const z = k / layersFit.k;
    return `translate(${tx - z * layersFit.tx} ${ty - z * layersFit.ty}) scale(${z})`;
  });
  let planView: { k: number; tx: number; ty: number } | null = null;
  let lastView = untrack(() => view);
  $effect(() => {
    const v = view;
    untrack(() => {
      if (v === lastView) return;
      if (v === 'layers') {
        planView = { k, tx, ty };
        fit();
      } else if (lastView === 'layers' && planView) {
        ({ k, tx, ty } = planView);
        planView = null;
      }
      lastView = v;
    });
  });

  function clampK(v: number) {
    return Math.min(K_MAX, Math.max(kMin, v));
  }
  function zoomAt(sx: number, sy: number, factor: number) {
    const nk = clampK(k * factor);
    if (nk === k) return;
    tx = sx - (sx - tx) * (nk / k);
    ty = sy - (sy - ty) * (nk / k);
    k = nk;
    userMoved = true;
  }
  function zoomButton(f: number) {
    zoomAt(W / 2, H / 2, f);
  }

  const api: LocationMapApi = {
    toMap(clientX, clientY) {
      const r = svgEl?.getBoundingClientRect();
      const sx = clientX - (r?.left ?? 0);
      const sy = clientY - (r?.top ?? 0);
      return [(sx - tx) / k, -(sy - ty) / k];
    },
    toScreen: (x, y) => [x * k + tx, -y * k + ty],
    toLayer: (x, y) => [x * k, -y * k],
    get k() {
      return k;
    },
    svg: () => svgEl,
    fit
  };
  setContext(LOCATION_MAP_CTX, api);
  export const toMap = api.toMap;
  export const toScreen = api.toScreen;
  export function svgElement() {
    return svgEl;
  }
  export function fitToView() {
    fit();
  }

  /* ---------------- Bedienung ---------------- */
  const pointers = new Map<number, { x: number; y: number }>();
  let dragDist = 0;
  /** Klick statt Verschieben, solange der Zeiger höchstens so weit (px) vom Aufsetzpunkt wandert; echte Mäuse und Trackpads zittern beim Klicken um einige Pixel */
  const CLICK_SLOP = 6;
  let downAt = { x: 0, y: 0 };
  let pinch: { d: number; mx: number; my: number } | null = null;
  // Kartenfarben im Farbmodus (Farbkonzept B); der Blattexport (still) bleibt hell wie der gedruckte Bericht
  const mapPal = $derived(siteMapPalette(theme.dark && !still));
  const pannable = $derived(!still && !!m);

  function local(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = svgEl!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  /**
   * Liegt der Klick auf der Schicht „Planungsrecht“ und im Bild einer Planebene? Dann die Pläne an dieser Stelle abfragen;
   * die Karte klappt nur auf, wenn dort ein Plan liegt (planBrief.show). Der Punkt wird über die Abbildung der Schicht
   * (isometrisch) in Planmeter und weiter in Länge/Breite zurückgerechnet.
   */
  /** Klick in den Plan: zuerst Haltestelle (Linien und Takt), sonst auf der Ebene „Planungsrecht“ der Steckbrief des Bebauungsplans */
  function onMapClick(e: MouseEvent) {
    if (dragDist > CLICK_SLOP || e.defaultPrevented) return;
    if (stopAt(e)) return;
    if (transitStop.open) transitStop.close();
    if (view === 'layers') planBriefAt(e);
  }
  /** Haltestelle unter dem Zeiger (Trefferfläche mit data-stop, auch unter darüberliegenden Ebenen des Stapels) */
  function stopAt(e: MouseEvent): boolean {
    const origin = m?.base.origin;
    if (!svgEl || !origin || !siteMap.projectId || siteMap.sharedView) return false;
    // mehrere Trefferflächen unter dem Zeiger: die Haltestelle, deren Mitte am nächsten liegt
    let el: Element | undefined;
    let best = Infinity;
    for (const c of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!svgEl.contains(c) || !c.hasAttribute('data-stop')) continue;
      const b = c.getBoundingClientRect();
      const d = Math.hypot(b.x + b.width / 2 - e.clientX, b.y + b.height / 2 - e.clientY);
      if (d < best) {
        best = d;
        el = c;
      }
    }
    if (!el) return false;
    const x = Number(el.getAttribute('data-x'));
    const y = Number(el.getAttribute('data-y'));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    openStop(x, y, el.getAttribute('data-name') || undefined, el.getAttribute('data-kind'), e.clientX, e.clientY);
    return true;
  }
  /** Abfahrten einer Haltestelle (Planmeter x/y) neben dem Bildschirmpunkt cx/cy zeigen */
  function openStop(x: number, y: number, name: string | undefined, kind: string | null | undefined, cx: number, cy: number): boolean {
    const origin = m?.base.origin;
    if (!origin || !siteMap.projectId || siteMap.sharedView) return false;
    const [lon, lat] = localToLonLat(x, y, origin);
    planBrief.close();
    void transitStop.show(siteMap.projectId, cx, cy, lon, lat, name, kind === 'tram' || kind === 'rail' ? kind : 'bus');
    return true;
  }
  /** Punkt ausgewählt (Erreichbarkeit, Wege, Netz): Haltestellen zeigen zusätzlich ihre Abfahrten */
  function selectPoi(id: string, at?: { x: number; y: number }) {
    siteMap.selectedPoi = siteMap.selectedPoi === id ? null : id;
    const p = poiById.get(id);
    if (at && p && (p.category === 'tram' || p.category === 'bus' || p.category === 'rail') && siteMap.selectedPoi === id) openStop(p.at[0], p.at[1], p.name, p.category, at.x, at.y);
    else if (transitStop.open) transitStop.close();
  }
  function planBriefAt(e: MouseEvent) {
    // nach einem Ziehen (Verschieben des Plans) kein Klick
    if (dragDist > CLICK_SLOP || e.defaultPrevented) return;
    const origin = m?.base.origin;
    if (!svgEl || !origin || !siteMap.projectId || siteMap.sharedView || !planningRasters.length) return;
    const top = document.elementsFromPoint(e.clientX, e.clientY).find((el) => svgEl!.contains(el));
    const sheet = top?.closest('[data-sheet]') as SVGGraphicsElement | null;
    const ctm = sheet?.getAttribute('data-sheet') === 'planning' ? sheet.getScreenCTM() : null;
    if (!ctm) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    // Planmeter: x nach Osten, y nach Süden (SVG)
    const hit = planningRasters.filter((r) => r.layerId && p.x >= r.rect.x0 && p.x <= r.rect.x1 && -p.y >= r.rect.y0 && -p.y <= r.rect.y1);
    if (!hit.length) return;
    const [lon, lat] = localToLonLat(p.x, -p.y, origin);
    void planBrief.show(siteMap.projectId, e.clientX, e.clientY, lon, lat, hit.map((r) => r.layerId!).slice(0, 8));
  }
  function onpointerdown(e: PointerEvent) {
    if (!pannable || e.defaultPrevented || (e.pointerType === 'mouse' && e.button !== 0)) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, local(e));
    dragDist = 0;
    downAt = local(e);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
  }
  function onpointermove(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      tx += p.x - prev.x;
      ty += p.y - prev.y;
      // größter Abstand vom Aufsetzpunkt, nicht die Summe der Zitterbewegungen
      dragDist = Math.max(dragDist, Math.hypot(p.x - downAt.x, p.y - downAt.y));
      if (dragDist > CLICK_SLOP) userMoved = true;
    } else if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      tx += mx - pinch.mx;
      ty += my - pinch.my;
      zoomAt(mx, my, d / Math.max(1, pinch.d));
      pinch = { d, mx, my };
      dragDist += 10;
    }
  }
  function onpointerup(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    // Klick ins Leere hebt die Auswahl auf
    if (pointers.size === 0 && dragDist <= CLICK_SLOP && !e.defaultPrevented) {
      if (siteMap.selectedPoi) siteMap.selectedPoi = null;
      if (siteMap.tool === 'edit' && siteMap.selectedShape) siteMap.selectedShape = null;
    }
  }

  // Mausrad: nicht passiv (Seite soll nicht scrollen); Zoom einmal je Bild gebündelt
  let wheelAcc = 0;
  let wheelAt = { x: 0, y: 0 };
  let wheelRaf = 0;
  $effect(() => {
    const el = svgEl;
    if (!el || still) return;
    const h = (e: WheelEvent) => {
      if (!pannable) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      wheelAcc += e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0018);
      wheelAt = local(e);
      if (!wheelRaf)
        wheelRaf = requestAnimationFrame(() => {
          wheelRaf = 0;
          zoomAt(wheelAt.x, wheelAt.y, Math.exp(-Math.max(-1, Math.min(1, wheelAcc))));
          wheelAcc = 0;
        });
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  });
  onDestroy(() => wheelRaf && cancelAnimationFrame(wheelRaf));

  function onkeydown(e: KeyboardEvent) {
    if (!pannable || e.target !== e.currentTarget) return;
    const step = 60;
    const map: Record<string, () => void> = {
      ArrowLeft: () => (tx += step),
      ArrowRight: () => (tx -= step),
      ArrowUp: () => (ty += step),
      ArrowDown: () => (ty -= step),
      '+': () => zoomButton(1.25),
      '=': () => zoomButton(1.25),
      '-': () => zoomButton(0.8),
      '0': () => fit(),
      Escape: () => (siteMap.selectedPoi = null)
    };
    const f = map[e.key];
    if (!f) return;
    e.preventDefault();
    f();
    if (e.key !== '0') userMoved = true;
  }

  /* ---------------- Inhalte ---------------- */
  const paths = $derived(m ? basePaths(m.base, lodTolerance(k)) : null);

  /** sichtbarer Ausschnitt in Koordinaten der Bildschirmebene (x·k, −y·k) – Rahmen für Pins und Beschriftungen */
  const viewBox = $derived<Box>({ x: -tx, y: -ty, w: W, h: H });
  const labelBounds = $derived<Box>({ x: -tx + 8, y: -ty + 8, w: Math.max(0, W - 16), h: Math.max(0, H - 16) });

  /** Grundstückspin: Spitze knapp über dem nördlichsten Eckpunkt, damit er die violette Fläche nicht verdeckt */
  const PLOT_PIN_S = 1.3;
  const plotNorth = $derived.by((): Pt => {
    const f = m?.base.plot ?? [];
    let best: Pt = [0, 0];
    for (let i = 0; i + 1 < f.length; i += 2) if (i === 0 || f[i + 1] > best[1]) best = [f[i], f[i + 1]];
    return best;
  });
  const plotPin = $derived({ x: plotNorth[0] * k, y: -plotNorth[1] * k - 2 });
  /** ab gut 60 px Ausdehnung ist das Grundstück selbst deutlich genug – dann ohne Pin */
  const showPlotPin = $derived(!plotBox || Math.max(plotBox.w, plotBox.h) * k < 60);
  const plotD = $derived(m ? flatPath(m.base.plot, true, k) : '');
  /** Flächen, die kein Pin und keine Beschriftung belegen darf: Grundstück (mit Rand) und sein Pin */
  const reserved = $derived.by((): Box[] => {
    const o: Box[] = [];
    if (plotBox) o.push({ x: plotBox.x * k - 4, y: -(plotBox.y + plotBox.h) * k - 4, w: plotBox.w * k + 8, h: plotBox.h * k + 8 });
    if (showPlotPin) o.push(pinBox(plotPin.x, plotPin.y, PLOT_PIN_S));
    // Beschriftung der Luftlinien-Ringe: Pins und Minutenbeschriftung weichen ihr aus
    if (showRings) for (const r of AIR_RINGS) o.push(ringLabel(r, k, `${formatNumber(r, 0)} m`).box);
    return o;
  });

  /** Isochronen ohne Splitter und ihre Minutenbeschriftung – vor den Pins gesetzt, damit kein Pin sie verdeckt */
  const isos = $derived(reach ? cleanIsochrones(reach) : []);
  /**
   * Pins, die in der Erreichbarkeit immer voll stehen (gewählt, nächstes Ziel je Kategorie, s. `pins`): sie haben Vorrang
   * vor der Minutenbeschriftung – die Beschriftung weicht entlang des Rings zur nächsten freien Stelle aus.
   */
  const forcedPinBoxes = $derived.by((): Box[] => {
    if (!m || !reach || view !== 'reach') return [];
    const ids = new Set<string>();
    if (W * H >= 300000) for (const r of reach.routes) ids.add(r.poiId);
    if (selected) ids.add(selected.id);
    const o: Box[] = [];
    for (const id of ids) {
      const p = poiById.get(id);
      if (!p || (id !== selected?.id && !groups.includes(p.group))) continue;
      o.push(pinBox(p.at[0] * k, -p.at[1] * k));
    }
    return o;
  });
  /**
   * Minutenbeschriftung zuerst: sie meidet die erzwungenen Pins, solange entlang des Rings (oder etwas außerhalb) eine freie
   * Stelle bleibt; findet sie keine, steht sie trotzdem – dann weicht der Pin (cullPins `hard`) seitlich aus, statt die Zahl
   * zu verdecken. Gezeichnet wird sie über den Pins.
   */
  const isoLabels = $derived.by((): PlacedLabel[] => {
    if (view !== 'reach' || !isos.length) return [];
    return placeLabels(isoLabelItems(isos, k), reserved, labelBounds, forcedPinBoxes);
  });

  /**
   * Pins der Ansicht ohne Überlappung im Bildraum (Vereinfachung 19.11.2026: ruhigere Ziele). Pin wird nur das gewählte Ziel
   * und das nächste Ziel je Kategorie der aktiven Themen (dieselben Zeilen wie die Zielliste rechts); alle übrigen Ziele in
   * Reichweite stehen als kleiner Punkt in der Themenfarbe. Reihenfolge: gewählt, nächstes je Kategorie, dann Ziele in der
   * mittleren Reichweite (10 min zu Fuß / 4 min Rad), dann der Rest nach Netzentfernung – so verdrängt kein Punkt einen Pin.
   */
  const pins = $derived.by((): { items: PinItem[]; dots: PinItem[] } => {
    if (!m || !reach || (view !== 'reach' && view !== 'routes')) return { items: [], dots: [] };
    const nearest = new Set(reach.routes.map((r) => r.poiId));
    let list: MapPoi[] =
      view === 'reach'
        ? poisInReach(m.pois, reach, groups)
        : reach.routes
            .map((r) => poiById.get(r.poiId))
            .filter((p): p is MapPoi => !!p && groups.includes(p.group))
            .sort((a, b) => (reach.poiNet[a.id] ?? 0) - (reach.poiNet[b.id] ?? 0));
    if (view === 'reach') {
      const mins = [...reach.isochrones].map((i) => i.minutes).sort((a, b) => a - b);
      const midM = ((mins[Math.floor(mins.length / 2)] ?? 0) * reach.speedKmh * 1000) / 60;
      const tier = (p: MapPoi) => (nearest.has(p.id) ? 0 : (reach.poiNet[p.id] ?? Infinity) <= midM ? 1 : 2);
      list = list.map((p, i) => ({ p, i, t: tier(p) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.p);
    }
    if (selected) list = [selected, ...list.filter((p) => p.id !== selected.id)];
    const pts = list.map((p): Pt => [p.at[0] * k, -p.at[1] * k]);
    const cull = cullPins(pts, {
      margin: 2,
      reserved,
      hard: isoLabels.map((l) => l.box),
      view: viewBox,
      // nur das gewählte und das nächste Ziel je Kategorie dürfen Pin werden; alles andere bleibt Punkt
      pinnable: (i) => list[i].id === selected?.id || nearest.has(list[i].id),
      // erzwungen: das gewählte Ziel; in „Wege“ alle Wegziele (jede Beschriftung braucht ihren Pin, dichte rücken seitlich);
      // in „Erreichbarkeit“ das nächste je Kategorie – auf kleinen Flächen (Telefon) nur vorrangig, nicht erzwungen
      keep: (i) => list[i].id === selected?.id || view === 'routes' || (view === 'reach' && W * H >= 300000 && nearest.has(list[i].id))
    });
    const items: PinItem[] = cull.pins.map((i) => {
      const sh = cull.shift.get(i);
      return { poi: list[i], x: pts[i][0], y: pts[i][1], dx: sh?.[0], dy: sh?.[1] };
    });
    const dots: PinItem[] = cull.dots.map((i) => ({ poi: list[i], x: pts[i][0], y: pts[i][1] }));
    // Zeichenreihenfolge: von Nord nach Süd, damit untere Pins die oberen überdecken; der gewählte zuletzt
    items.sort((a, b) => (a.poi.id === selected?.id ? 1 : 0) - (b.poi.id === selected?.id ? 1 : 0) || a.y - b.y);
    return { items, dots };
  });
  /** Hindernisse für alle übrigen Beschriftungen: Pins, Punkte, Grundstück, Minutenbeschriftung */
  const obstacles = $derived.by((): Box[] => {
    const o: Box[] = pins.items.map((p) => pinBox(p.x + (p.dx ?? 0), p.y + (p.dy ?? 0)));
    for (const d of pins.dots) o.push({ x: d.x - 4, y: d.y - 4, w: 8, h: 8 });
    if (view !== 'layers') o.push(...reserved);
    for (const l of isoLabels) o.push(l.box);
    return o;
  });
  /** Beschriftung des gewählten Ziels in der Erreichbarkeit („6 min · 480 m“), über den Pins */
  const selLabel = $derived.by(() => {
    if (!selected || !reach || view !== 'reach') return null;
    const route = routeFor(reach, selected);
    const net = reach.poiNet[selected.id];
    const text = route ? formatRoute(route.minutes, route.length, formatNumber) : net !== undefined ? formatRoute(netMinutes(net, reach), net, formatNumber) : '';
    if (!text) return null;
    // am (ggf. seitlich gerückten) Pinkopf
    const it = pins.items.find((p) => p.poi.id === selected.id);
    const x = selected.at[0] * k + (it?.dx ?? 0);
    const y = -selected.at[1] * k + (it?.dy ?? 0);
    const own = pinBox(x, y);
    const others = obstacles.filter((b) => Math.abs(b.x - own.x) > 0.5 || Math.abs(b.y - own.y) > 0.5);
    const off = 14;
    const pl = placeLabels(
      [
        {
          id: 's',
          x,
          y,
          w: textWidth(text, 12, true),
          h: 13,
          force: true,
          candidates: [
            { dx: off, dy: -off, anchor: 'start' },
            { dx: -off, dy: -off, anchor: 'end' },
            { dx: off, dy: 6, anchor: 'start' },
            { dx: -off, dy: 6, anchor: 'end' },
            { dx: 0, dy: -38, anchor: 'middle' },
            { dx: 0, dy: 18, anchor: 'middle' },
            // weiter weg, falls dicht gesetzte Nachbarpins die nahen Stellen belegen
            { dx: off + 14, dy: -off - 14, anchor: 'start' },
            { dx: -off - 14, dy: -off - 14, anchor: 'end' },
            { dx: off + 14, dy: 20, anchor: 'start' },
            { dx: -off - 14, dy: 20, anchor: 'end' },
            { dx: 0, dy: -54, anchor: 'middle' },
            { dx: 0, dy: 34, anchor: 'middle' }
          ]
        }
      ],
      others,
      labelBounds
    );
    return pl[0] ? { ...pl[0], text } : null;
  });

  /* ---------------- Tooltip ---------------- */
  let hover = $state<PinItem | null>(null);
  /** Abstand des Tooltips über der Spitze: Pinkopf (38 px) oder Punkt (10 px) */
  const hoverOff = $derived(hover && pins.dots.some((d) => d.poi.id === hover!.poi.id) ? 10 : 38);
  const hoverText = $derived.by(() => {
    if (!hover || !reach) return null;
    const p = hover.poi;
    const net = reach.poiNet[p.id];
    const route = routeFor(reach, p);
    const sub = route ? formatRoute(route.minutes, route.length, formatNumber) : net !== undefined ? formatRoute(netMinutes(net, reach), net, formatNumber) : '';
    return { title: p.name ?? categoryLabel(p.category), cat: categoryLabel(p.category), sub };
  });

  /* ---------------- Texte ---------------- */
  const cap = $derived(busy ? { title: t('Mapping the surroundings…'), text: '' } : { title: viewLabel(view), text: viewCaption(view, mode) });
  /** Ringe der Ladeanzeige ohne Plan: 1-km-Ring auf gut ein Drittel der kürzeren Seite, Platz für die Beschriftung oben */
  const kIdle = $derived(Math.min(W, H) / 2900);
  const emptyText = $derived.by(() => {
    if (m || busy) return null;
    if (siteMap.reason === 'no-plot') return t('Draw the site boundary first to analyse the surroundings.');
    if (siteMap.reason === 'no-plan-data') return t('There are no surroundings data for this location yet.');
    return t('The surroundings could not be loaded.');
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="lm"
  class:still
  class:pannable
  class:sketching={siteMap.tool !== 'select' && siteMap.tool !== 'edit'}
  bind:clientWidth={cw}
  bind:clientHeight={ch}
  style:width={width ? `${width}px` : undefined}
  style:height={height ? `${height}px` : undefined}
  style:--map-ground={mapPal.ground}
  style:--map-road={mapPal.road}
  style:--map-road-edge={mapPal.roadEdge}
  style:--map-green={mapPal.green}
  style:--map-area={mapPal.area}
  style:--map-water={mapPal.water}
  style:--map-water-edge={mapPal.waterEdge}
  style:--map-building={mapPal.building}
  style:--map-building-line={mapPal.buildingLine}
  style:--grp-edu={MAP_GROUP_COLOR.education}
  style:--grp-sup={MAP_GROUP_COLOR.supply}
  style:--grp-mob={MAP_GROUP_COLOR.mobility}
  style:--grp-lei={MAP_GROUP_COLOR.leisure}
  style:--grp-grn={MAP_GROUP_COLOR.green}
  role="application"
  aria-roledescription={t('Site analysis plan')}
  aria-label={t('Site analysis plan')}
  tabindex={still ? undefined : 0}
  onkeydown={still ? undefined : onkeydown}
>
  {#if W > 0 && H > 0}
    <!-- svelte-ignore a11y_click_events_have_key_events (Klick auf eine Planfläche: reine Zeigerbedienung, der Steckbrief ist auch über die Zeile „Bebauungsplan“ erreichbar) -->
    <svg
      bind:this={svgEl}
      xmlns="http://www.w3.org/2000/svg"
      width={W}
      height={H}
      viewBox="0 0 {W} {H}"
      role="group"
      aria-label={cap.title}
      onpointerdown={still ? undefined : onpointerdown}
      onpointermove={still ? undefined : onpointermove}
      onpointerup={still ? undefined : onpointerup}
      onclick={still ? undefined : onMapClick}
      onpointercancel={still ? undefined : onpointerup}
    >
      <PoiSymbols {uid} />
      <rect width={W} height={H} class="m-ground" />

      {#if m && paths}
        {#if view === 'layers'}
          <g transform={layersTransform}>
          <LayersStack
            map={layerMap ?? m}
            planning={planningRasters}
            terrainCredit={terrainExtra?.contours.length ? TERRAIN_CREDIT : undefined}
            {sheets} axes={edited.axes} w={W} h={H} top={caption ? 88 : 28} {uid} planningNote={planNote} planningPara={planPara} avoid={legendBox} animate={!still} spread={siteMap.spread} />
          </g>
        {:else}
          <g transform="translate({tx} {ty}) scale({k})">
            <MapBase {paths} {k} faded={view === 'network'} />
          </g>
          <g transform="translate({tx} {ty})">
            {#if view === 'reach' && reach}
              <ReachLayer {reach} {k} {selected} />
              <!-- Luftlinien-Ringe über den Isochronenflächen: wo die Isochrone innerhalb des Rings bleibt, ist der Weg ein Umweg -->
              {#if showRings}<ScanLayer {k} {uid} {still} />{/if}
            {:else if view === 'routes' && reach}
              <RoutesLayer
                {reach}
                pois={poiById}
                {groups}
                {k}
                selected={selectedId}
                {obstacles}
                bounds={labelBounds}
                anchors={new Map(pins.items.map((p) => [p.poi.id, [p.x + (p.dx ?? 0), p.y + (p.dy ?? 0)] as Pt]))}
              />
            {:else if view === 'network'}
              <NetworkLayer
                structure={m.structure}
                axes={edited.axes}
                corridors={edited.corridors}
                {k}
                {uid}
                selectedShape={siteMap.selectedShape}
                editable={siteMap.tool === 'edit' && siteMap.canEdit && !still}
                onselectshape={(id) => (siteMap.selectedShape = id)}
                {obstacles}
                bounds={labelBounds}
                area={tenMin}
                {zoom}
                pinned={Object.keys(siteMap.edits.moved)}
              />
            {/if}

            <!-- Grundstück noch einmal über den Linien: die einzige violette Fläche bleibt immer voll sichtbar -->
            <path d={plotD} class="m-plot" />

            <SketchLayer sketches={siteMap.edits.sketches} {k} {uid} selected={siteMap.selectedShape} />

            {#if showPlotPin}
              <g class="pin plot" transform="translate({plotPin.x} {plotPin.y}) scale({PLOT_PIN_S})" aria-hidden="true">
                <path d={PIN_PATH} class="pin-b" />
                <use href="#{uid}-i-loc" x="-7" y="-27" width="14" height="14" class="pin-i" />
              </g>
            {/if}

            <Pins
              {uid}
              items={pins.items}
              dots={pins.dots}
              selected={selectedId}
              interactive={!still}
              onselect={selectPoi}
              onhover={(p) => (hover = p)}
            />

            <!-- Minuten der Isochronen über den Pins: auch eine unvermeidbare Berührung verdeckt die Zahl nie -->
            {#each isoLabels as l (l.id)}
              <text x={l.x} y={l.y} text-anchor={l.anchor} class="t-lab iso-t">{l.id} min</text>
            {/each}

            {#if selLabel}
              <text x={selLabel.x} y={selLabel.y} text-anchor={selLabel.anchor} class="t-lab sel">{selLabel.text}</text>
            {/if}

            {#if overlay}{@render overlay(api)}{:else if !still && mapProp === undefined}<SketchEditor {api} part="svg" />{/if}
          </g>
        {/if}
      {:else if busy}
        <!-- Ladeanzeige ohne Plan: Ringe und Strahl um die Mitte -->
        <g transform="translate({W / 2} {H / 2})">
          <ScanLayer k={kIdle} {uid} sweep {still} />
          <g class="pin plot" transform="translate(0 -4) scale({PLOT_PIN_S})" aria-hidden="true">
            <path d={PIN_PATH} class="pin-b" />
            <use href="#{uid}-i-loc" x="-7" y="-27" width="14" height="14" class="pin-i" />
          </g>
        </g>
      {/if}

      {#if computing}
        <!-- Neuberechnung: bisheriger Plan gedämpft, Ringe und Strahl um das Grundstück (Schichten: um die Mitte) -->
        <g class="busy-veil" aria-hidden="true">
          <rect width={W} height={H} class="veil" />
          {#if view === 'layers'}
            <g transform="translate({W / 2} {H / 2})"><ScanLayer k={kIdle} {uid} sweep /></g>
          {:else}
            <g transform="translate({tx} {ty})">
              <ScanLayer {k} {uid} sweep />
              <path d={plotD} class="m-plot" />
            </g>
          {/if}
        </g>
      {/if}

      {#if m && view !== 'layers'}
        <MapFurniture {k} w={W} h={H} {stand} />
      {:else if m}
        <MapFurniture {k} w={W} h={H} {stand} scale={false} north={false} />
      {/if}
    </svg>
  {/if}

  {#if caption}
    <div class="lm-cap hk-float">
      <b>{cap.title}</b>
      {#if cap.text}<span>{cap.text}</span>{/if}
    </div>
  {/if}

  {#if controls && !still && m}
    <div class="lm-zoom hk-float">
      <IconButton icon="plus" label={t('Zoom in')} size="small" placement="left" onclick={() => zoomButton(1.4)} disabled={k >= K_MAX} />
      <IconButton icon="minus" label={t('Zoom out')} size="small" placement="left" onclick={() => zoomButton(1 / 1.4)} disabled={k <= kMin} />
      <IconButton icon="fit" label={t('Fit to view')} size="small" placement="left" onclick={fit} />
    </div>
  {/if}

  {#if controls && m && !busy}
    <MapLegend {view} {mode} {uid} targets={groups.length > 0} rings={showRings} sketches={siteMap.edits.sketches.length > 0}
      planHatch={view === 'layers' && sheets.includes('planning') && (planPara === '30' || planPara === '34') && !planningRasters.length}
      planLegend={sheets.includes('planning') ? planningLegend : []}
      bind:open={() => legendShown, (v) => (legendOpen = v)}
      bind:width={legendW}
      bind:height={legendH}
    />
  {/if}

  {#if hover && hoverText && !still && hover.poi.id !== selectedId}
    <div class="lm-tip" role="tooltip" style:left="{hover.x + (hover.dx ?? 0) + tx}px" style:top="{hover.y + (hover.dy ?? 0) + ty - hoverOff}px">
      <b>{hoverText.title}</b>
      {#if hoverText.title !== hoverText.cat}<span>{hoverText.cat}</span>{/if}
      {#if hoverText.sub}<span class="hk-num">{hoverText.sub}</span>{/if}
    </div>
  {/if}

  {#if emptyText}
    <div class="lm-empty hk-float"><p>{emptyText}</p></div>
  {/if}

  {#if (busy || computing) && !still}
    <div class="lm-busy hk-float" class:first={busy} role="status">
      <b>{t('Mapping the surroundings…')}</b>
      {#if busy}<span>{t('Paths, destinations and buildings come from our own OpenStreetMap file. The first calculation takes a few seconds.')}</span>{/if}
    </div>
  {/if}

  {#if m && !still && mapProp === undefined}<TransitStopCard />{/if}

  {#if hud && m && !still}{@render hud(api)}{:else if m && !still && mapProp === undefined}<SketchEditor {api} part="hud" />{/if}
</div>

<style>
  /* Farben nur aus den Tokens (tokens.css, ui.css); fehlende Plantöne als Mischungen davon. Vier Farben, kein Orange. */
  .lm {
    /* Grundkarte wie die Mapbox-Karte der 3D-Szene: eine Farbquelle (lib/mapPalette.ts, als --map-* am Element gesetzt).
       Weiße Straßen mit feiner Kante auf salbeigrauem Grund, Wasser blau mit kräftigerer Uferlinie (Barriere) */
    --m-ground: var(--map-ground);
    --m-street: var(--map-road);
    --m-street-edge: var(--map-road-edge);
    --m-bldg: var(--map-building);
    --m-bldg-line: var(--map-building-line);
    --m-green: var(--map-green);
    --m-area: var(--map-area);
    --m-water: var(--map-water);
    --m-water-edge: var(--map-water-edge);
    --m-tree: var(--fog-100);
    --m-plot: var(--grundstueck);
    --m-halo: var(--m-ground);
    --m-ink: var(--tinte);
    --m-ink2: var(--tinte-2);
    --m-ink3: var(--grey-400);
    --m-accent: var(--v-500);
    --m-accent-soft: var(--v-100);
    --m-surface: var(--ui-surface);
    --pin: var(--tinte);
    --pin-ink: var(--white);
    /* Themenfarben: eine Quelle (siteMapDraw MAP_GROUP_COLOR, als --grp-* am Element gesetzt) für Plan, Chips, Zeilen,
       A3-Blatt (paletteOf liest --c-*), 3D und Bericht. Bildung blaugrau (grey-500): Violett gehört dem Grundstück */
    --c-edu: var(--grp-edu, var(--theme-edu)); /* Variante C (26.11.): kräftige Themenfarben, dazu je Thema ein eigenes Zeichen */
    --c-sup: var(--grp-sup, var(--theme-sup));
    --c-mob: var(--grp-mob, var(--theme-mob));
    --c-lei: var(--grp-lei, var(--theme-lei));
    --c-grn: var(--grp-grn, var(--theme-grn));
    /* Linien in Grün (Grünzug, Weg zum Grün) in der Themenfarbe Grün */
    --m-green-line: var(--theme-grn);
    /* Einfassung des Wegs zum Grün */
    --m-green-case: var(--theme-grn);
    /* Erreichbarkeit: Petrol-Flächen, die sich nach innen verdichten, mit durchgezogener Kante je Stufe */
    --m-reach-line: var(--reach-line);
    /* ÖPNV (Linien, Haltestellen, Beschriftung): Petrol wie die Erreichbarkeit – eigene Familie neben dem Netzblau der Straßen
       (Nutzer 17.12.2026; Umkehrung Straßen Petrol / ÖPNV Blau ausprobiert und verworfen) */
    --m-transit: var(--reach-line);
    --m-reach-fill: var(--reach-fill);
    /* Deckkraft je Stufe (0 = 5 min innen, 2 = 15 min außen) und Kante der äußeren Stufen; Dunkelmodus siehe unten */
    --m-reach-a0: 0.28;
    --m-reach-a1: 0.16;
    --m-reach-a2: 0.08;
    --m-reach-k1: 0.85;
    --m-reach-k2: 0.65;
    /* Netz & Struktur (Nutzer 26.11.2026): Achsen (Straßen) und Knoten in Indigo statt Graphit, Nebenachsen zart */
    --m-net: var(--network);
    --m-net-soft: var(--network-soft);
    /* zarte Achsen (Nebenachsen ohne Bezug zur 10-Minuten-Fläche) */
    --m-accent-minor: var(--network-minor);
    --u-residential: var(--linie);
    --u-mixed: var(--green-200);
    --u-commercial: var(--grey-400);
    --u-public: var(--v-200);
    --u-other: var(--segment);

    position: relative;
    width: 100%;
    height: 100%;
    min-height: 240px;
    overflow: hidden;
    background: var(--m-ground);
    font-family: var(--font-family-sans);
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
    outline: none;
  }
  .lm:focus-visible {
    box-shadow: inset 0 0 0 2px var(--focus-ring-color);
  }
  .lm.pannable svg {
    cursor: grab;
  }
  .lm.pannable svg:active {
    cursor: grabbing;
  }
  .lm.sketching svg {
    cursor: crosshair;
  }
  /* Dunkelmodus: die Grundkarte kommt aus siteMapPalette (--map-*), Schrift und Flächen aus den Tokens, die selbst umschalten */
  :global(:root[data-theme='dark']) .lm {
    --m-tree: var(--fog-75);
    /* Petrol hell (reach-fill dunkel) auf dunklem Grund: etwas mehr Deckkraft, damit die äußere Stufe noch trägt (≈ 10 / 26 / 50 %) */
    --m-reach-a0: 0.32;
    --m-reach-a1: 0.18;
    --m-reach-a2: 0.1;
    --m-reach-k1: 0.75;
    --m-reach-k2: 0.55;
  }
  svg {
    position: absolute;
    inset: 0;
    display: block;
  }

  /* ---------- Grund ---------- */
  .lm :global(.m-ground) { fill: var(--m-ground); }
  .lm :global(.base) { transition: opacity var(--ui-fast) var(--p-kurve-aus); }
  .lm :global(.base.faded) { opacity: 0.5; }
  .lm :global(.m-green) { fill: var(--m-green); }
  .lm :global(.m-water) { fill: var(--m-water); stroke: var(--m-water-edge); stroke-width: 1; }
  .lm :global(.m-water-l) { fill: none; stroke: var(--m-water-edge); stroke-linecap: round; stroke-linejoin: round; }
  .lm :global(.m-st) { fill: none; stroke: var(--m-street); stroke-linecap: round; stroke-linejoin: round; }
  .lm :global(.m-st-case) { fill: none; stroke: var(--m-street-edge, var(--m-street)); stroke-linecap: round; stroke-linejoin: round; }
  /* Ebene Erschließung (Schichten): dort sind die Straßen der Inhalt, also dunkel statt weiß */
  .lm :global(.m-st-access) { stroke: var(--m-bldg-line); }
  .lm :global(.m-bridge) { fill: none; stroke: var(--m-bldg-line); stroke-linecap: butt; }
  .lm :global(.m-rail) { fill: none; stroke: var(--m-bldg-line); stroke-width: 1.4; stroke-dasharray: 6 3; }
  /* weiße Gebäude mit sehr feiner Haarlinie (immer an; 19.11. von 0,6 auf 0,3 px) */
  .lm :global(.m-b) { fill: var(--m-bldg); stroke: var(--m-bldg-line); stroke-width: 0.3; stroke-linejoin: round; }
  .lm :global(.m-tree) { fill: var(--m-tree); }
  .lm :global(.m-plot) { fill: var(--m-plot); }
  .lm :global(.m-plot-l) { fill: none; stroke: var(--m-plot); stroke-width: 2; }

  /* ---------- Beschriftung ---------- */
  .lm :global(.t-lab) {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    fill: var(--m-ink);
    paint-order: stroke;
    stroke: var(--m-halo);
    stroke-width: 4px;
    stroke-linejoin: round;
    pointer-events: none;
  }
  .lm :global(.t-lab.s) { font-family: var(--font-family-sans); font-size: var(--p-schrift-11); font-weight: var(--p-gewicht-betont); fill: var(--m-ink2); }
  .lm :global(.t-lab.st) { font-family: var(--font-family-sans); font-size: var(--p-schrift-11); font-weight: var(--p-gewicht-betont); fill: var(--m-transit); }
  .lm :global(.t-lab.bt) { fill: var(--m-transit); }
  .lm :global(.t-lab.b) { font-family: var(--font-family-sans); font-weight: var(--p-gewicht-betont); font-size: var(--p-schrift-12); }
  .lm :global(.t-lab.sel) { fill: var(--m-accent); }
  /* Minuten der Isochronen: Zahl in Geist Mono Variable 12 px (Breite in isoLabelItems mit ISO_FONT_PX), etwas kräftiger */
  .lm :global(.t-lab.iso-t) { font-family: var(--font-family-mono); font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); fill: var(--m-reach-line); }

  /* ---------- Pins ---------- */
  .lm :global(.g-edu) { --c: var(--c-edu); }
  .lm :global(.g-sup) { --c: var(--c-sup); }
  .lm :global(.g-mob) { --c: var(--c-mob); }
  .lm :global(.g-lei) { --c: var(--c-lei); }
  .lm :global(.g-grn) { --c: var(--c-grn); }
  /* Pin: heller Kopf (Fläche), dunkles Piktogramm, Rahmen in der Themenfarbe; darunter ein Halo gegen den Kartengrund */
  .lm :global(.pin) { cursor: pointer; outline: none; }
  .lm :global(.pin-h) { fill: none; stroke: var(--m-halo); stroke-width: 4.4; stroke-linejoin: round; }
  .lm :global(.pin-b) { fill: var(--m-surface); stroke: var(--c, var(--pin)); stroke-width: 1.8; stroke-linejoin: round; }
  .lm :global(.pin-i) { color: var(--m-ink); }
  .lm :global(.pin:focus-visible .pin-b) { stroke-width: 2.6; }
  @media (hover: hover) and (pointer: fine) {
  .lm :global(.pin:hover .pin-b) { stroke-width: 2.6; }
}
  .lm :global(.pin:focus-visible .pin-h) { stroke: var(--m-accent-soft); stroke-width: 7; }
  /* gewählt: Kopf bleibt hell (violett gefüllt ist nur das Grundstück), ein violetter Ring außen um den Halo */
  .lm :global(.pin-ring) { fill: none; stroke: var(--m-accent); stroke-width: 7.5; stroke-linejoin: round; }
  .lm :global(.pin.plot) { cursor: default; pointer-events: none; }
  .lm :global(.pin.plot .pin-b) { fill: var(--m-plot); stroke: var(--m-halo); stroke-width: 1.2; }
  .lm :global(.pin.plot .pin-i) { color: var(--white); }
  /* weiteres Ziel: kleiner Punkt in der Themenfarbe mit feinem Halo */
  .lm :global(.pin-dot) { fill: var(--c, var(--pin)); stroke: var(--m-halo); stroke-width: 1; }
  .lm :global(.pin-dot-g) { cursor: pointer; }
  .lm :global(.pin-dot-hit) { fill: transparent; stroke: none; }
  @media (hover: hover) and (pointer: fine) {
  .lm :global(.pin-dot-g:hover .pin-dot) { stroke: var(--m-ink); stroke-width: 1.2; }
}
  .lm :global(.pin-lead) { stroke: var(--c, var(--pin)); stroke-width: 1; opacity: 0.7; }

  /* ---------- Reichweite und Wege ---------- */
  /* Erreichbarkeit (Nutzer 07.12.2026): alle Stufen in einem Petrol, nach außen nimmt nur die Deckkraft ab – keine grauen oder
     weißlichen Töne mehr, die im Dunkelmodus wie Milchflecken wirkten. Die Flächen liegen übereinander (15 → 10 → 5 min), innen
     summiert sich die Deckkraft (hell ≈ 8 / 23 / 44 %). Jede Stufe hat ihre eigene Kante, nach außen etwas zarter. */
  .lm :global(.iso) { fill: none; stroke: var(--m-reach-line); stroke-width: 1.4; stroke-linejoin: round; }
  .lm :global(.iso.stufe-1) { stroke-opacity: var(--m-reach-k1); }
  .lm :global(.iso.stufe-2) { stroke-opacity: var(--m-reach-k2); }
  .lm :global(.iso-f) { fill: var(--m-reach-fill); fill-opacity: var(--m-reach-a2); stroke: none; }
  .lm :global(.iso-f.stufe-1) { fill-opacity: var(--m-reach-a1); }
  .lm :global(.iso-f.stufe-0) { fill-opacity: var(--m-reach-a0); }
  .lm :global(.route) { fill: none; stroke: var(--c); stroke-width: 3.2; stroke-linejoin: round; stroke-linecap: round; transition: opacity var(--ui-fast) var(--p-kurve-aus); }
  .lm :global(.route-c) { fill: none; stroke: var(--m-halo); stroke-width: 6.5; stroke-linejoin: round; stroke-linecap: round; }
  .lm :global(.air) { fill: none; stroke: var(--c); stroke-width: 1.3; stroke-dasharray: 2 4; opacity: 0.9; }
  .lm :global(.routes.has-sel .route:not(.sel)),
  .lm :global(.routes.has-sel .air:not(.sel)) { opacity: 0.22; }
  .lm :global(.routes.has-sel .route-c:not(.sel)) { opacity: 0.4; }
  .lm :global(.routes.has-sel .route.sel) { stroke-width: 4.2; }
  /* Weg zum Grün: durchgezogen (durchgezogen = Weg, gestrichelt bleibt der Reichweite vorbehalten), heller Grünton auf
     schmaler Einfassung in Nahversorgungsgrün – so von dessen vollem Strich unterscheidbar, ohne die Linienart zu wechseln */
  .lm :global(.route-k) { fill: none; stroke: var(--m-green-case); stroke-width: 4.8; stroke-linejoin: round; stroke-linecap: round; transition: opacity var(--ui-fast) var(--p-kurve-aus); }
  .lm :global(.routes.has-sel .route-k:not(.sel)) { opacity: 0.22; }
  .lm :global(.routes.has-sel .route-k.sel) { stroke-width: 5.8; }
  .lm :global(.route.g-grn) { stroke: var(--c-grn); }
  .lm :global(.air.g-grn) { stroke: var(--m-green-line); }

  /* ---------- Netz & Struktur ---------- */
  .lm :global(.axis) { fill: none; stroke: var(--m-net); stroke-linecap: round; stroke-linejoin: round; }
  /* zarte Achse: Netzandeutung ohne Pfeil, tritt hinter die kräftigen zurück */
  .lm :global(.axis-minor) { stroke: var(--m-accent-minor); }
  /* Knoten = Achsenkreuzung: kleine Raute in Achsfarbe, bewusst leiser als Haltestellen */
  .lm :global(.knot) { fill: var(--m-halo); stroke: var(--m-net); stroke-width: 1.6; stroke-linejoin: round; }
  .lm :global(.tram) { fill: none; stroke: var(--m-transit); stroke-width: 2.6; stroke-linecap: round; }
  /* Eisenbahn zurückhaltend: dünne graue Linie mit Schwellen, damit Gleisbündel die Achsen nicht überdecken */
  .lm :global(.rail-l) { fill: none; stroke: var(--m-ink3); stroke-width: 1.4; }
  .lm :global(.rail-t) { fill: none; stroke: var(--m-ink3); stroke-width: 5; stroke-dasharray: 1 7; opacity: 0.6; }
  .lm :global(.bus) { fill: none; stroke: var(--m-transit); stroke-width: 1.4; stroke-dasharray: 5 4; opacity: 0.75; }
  /* Haltestelle: kleiner gefüllter Punkt auf der Linie (Ringe bedeuten „Knoten“) */
  /* Haltestelle: gefüllter Punkt mit hellem Ring, damit er auf Linien und Achsen steht */
  .lm :global(.stop) { fill: var(--m-transit); stroke: var(--m-halo); stroke-width: 2; paint-order: stroke; }
  .lm :global(.stop-bus) { fill: var(--m-transit); }
  /* Trefferfläche einer Haltestelle: unsichtbar, größer als der Punkt; nicht in Blattexporten (still) */
  .lm :global(.stop-hit) { fill: transparent; stroke: none; cursor: pointer; }
  .lm.still :global(.stop-hit) { display: none; }
  .lm :global(.corr) { fill: none; stroke: var(--m-green-line); stroke-width: 4; stroke-dasharray: 0.1 9; stroke-linecap: round; }
  .lm :global(.barrier) { fill: none; stroke: var(--m-ink3); stroke-width: 10; stroke-dasharray: 1.5 3.5; opacity: 0.35; }
  .lm :global(.bridge path) { fill: none; stroke: var(--m-ink); stroke-width: 1.6; stroke-linecap: round; }
  .lm :global(.sel-halo) { fill: none; stroke: var(--m-net-soft); stroke-width: 16; stroke-linecap: round; stroke-linejoin: round; opacity: 0.9; }
  .lm :global(.hit) { fill: none; stroke: transparent; stroke-width: 18; stroke-linecap: round; cursor: pointer; pointer-events: stroke; outline: none; }
  .lm :global(.hit:focus-visible) { stroke: var(--m-accent-soft); }
  .lm :global(.mk-accent) { fill: var(--m-net); }
  .lm :global(.mk-green) { fill: var(--m-green-line); }
  .lm :global(.mk-ink) { fill: var(--m-ink); }
  .lm :global(.hatch-l) { stroke: var(--m-accent); stroke-width: 1.1; }
  .lm :global(.plan-hatch) { fill: none; stroke: var(--m-accent); opacity: 0.45; }
  .lm :global(.plan-area) { opacity: 0.55; }

  /* ---------- Luftlinien-Ringe und Ladeanzeige ---------- */
  /* Ring: fein gepunktet in Tinte 2 – klar von der Isochrone (kräftiger, lang gestrichelt) getrennt */
  .lm :global(.ring) { fill: none; stroke: var(--m-ink2); stroke-width: 1.1; stroke-dasharray: 2 4; stroke-linecap: round; }
  .lm :global(.t-lab.ring-t) { font-family: var(--font-family-mono); font-size: var(--p-schrift-11); font-weight: var(--p-gewicht-betont); fill: var(--m-ink2); }
  .lm :global(.sweep-s0) { stop-color: var(--m-accent); stop-opacity: 0.02; }
  .lm :global(.sweep-s1) { stop-color: var(--m-accent); stop-opacity: 0.18; }
  .lm :global(.sweep-l) { stroke: var(--m-accent); stroke-width: 1.5; }
  .lm :global(.busy-veil) { pointer-events: none; }
  .lm :global(.veil) { fill: var(--m-ground); opacity: 0.55; }

  /* ---------- Schichten ---------- */
  .lm :global(.sheet-bg) { fill: var(--m-surface); opacity: 0.94; }
  .lm :global(.sheet-l) { fill: none; stroke: var(--m-ink2); stroke-width: 1.1; stroke-linejoin: round; }
  /* Schichten auf dem Gelände (04.12.2026): Hangschattierung, Grundstückssäule, Hervorheben beim Zeigen */
  .lm :global(.hs) { opacity: 0.5; }
  .lm :global(.hs.hs-strong) { opacity: 1; }
  .lm :global(.hs-d) { fill: var(--m-ink); }
  .lm :global(.hs-d0) { fill-opacity: 0.05; }
  .lm :global(.hs-d1) { fill-opacity: 0.1; }
  .lm :global(.hs-d2) { fill-opacity: 0.17; }
  .lm :global(.hs-d3) { fill-opacity: 0.26; }
  .lm :global(.hs-l) { fill: var(--white, #fff); }
  .lm :global(.hs-l0) { fill-opacity: 0.18; }
  .lm :global(.hs-l1) { fill-opacity: 0.32; }
  .lm :global(.pillar) { fill: var(--m-plot); opacity: 0.16; pointer-events: none; }
  .lm :global(.lay-g) { transition: opacity var(--p-dauer-flaeche, 200ms) var(--p-kurve-aus, ease-out); }
  .lm :global(.layers:has(.lay-g:hover) .lay-g:not(:hover)) { opacity: 0.4; }
  .lm :global(.hb-r) { stroke: var(--m-bldg-line); stroke-width: 0.4; stroke-linejoin: round; }
  .lm :global(.hb-w), .lm :global(.hb-s) { stroke: var(--m-bldg-line); stroke-width: 0.3; stroke-linejoin: round; }
  .lm :global(.hb-r.hb1) { fill: var(--height-1); }
  .lm :global(.hb-r.hb2) { fill: var(--height-2); }
  .lm :global(.hb-r.hb3) { fill: var(--height-3); }
  .lm :global(.hb-r.hb4) { fill: var(--height-4); }
  .lm :global(.hb-r.hb5) { fill: var(--height-5); }
  .lm :global(.hb-w.hb1) { fill: color-mix(in srgb, var(--height-1) 88%, #000); }
  .lm :global(.hb-w.hb2) { fill: color-mix(in srgb, var(--height-2) 88%, #000); }
  .lm :global(.hb-w.hb3) { fill: color-mix(in srgb, var(--height-3) 88%, #000); }
  .lm :global(.hb-w.hb4) { fill: color-mix(in srgb, var(--height-4) 88%, #000); }
  .lm :global(.hb-w.hb5) { fill: color-mix(in srgb, var(--height-5) 88%, #000); }
  .lm :global(.hb-s.hb1) { fill: color-mix(in srgb, var(--height-1) 74%, #000); }
  .lm :global(.hb-s.hb2) { fill: color-mix(in srgb, var(--height-2) 74%, #000); }
  .lm :global(.hb-s.hb3) { fill: color-mix(in srgb, var(--height-3) 74%, #000); }
  .lm :global(.hb-s.hb4) { fill: color-mix(in srgb, var(--height-4) 74%, #000); }
  .lm :global(.hb-s.hb5) { fill: color-mix(in srgb, var(--height-5) 74%, #000); }
  .lm :global(.catch) { fill: var(--c-mob); opacity: 0.09; }
  .lm :global(.bus-l) { fill: none; stroke: var(--m-ink3); stroke-dasharray: 4 3; }
  .lm :global(.reach-band) { fill: var(--m-reach-fill); fill-opacity: var(--m-reach-a2); stroke: var(--m-reach-line); stroke-opacity: var(--m-reach-k2); stroke-width: 0.8; stroke-linejoin: round; }
  .lm :global(.reach-10) { fill-opacity: var(--m-reach-a1); stroke-opacity: var(--m-reach-k1); }
  .lm :global(.reach-5) { fill-opacity: var(--m-reach-a0); stroke-opacity: 1; }
  .lm :global(.poi-dot) { stroke: var(--m-surface); stroke-width: 1; }
  .lm :global(.barrier-l) { fill: none; stroke: var(--m-ink2); stroke-width: 5; stroke-dasharray: 1.2 2.4; stroke-linejoin: round; }
  .lm :global(.bridge-pt) { fill: var(--m-surface); stroke: var(--m-ink2); stroke-width: 1.4; }
  .lm :global(.contour) { fill: none; stroke: var(--m-ink3); stroke-width: 0.8; }
  .lm :global(.contour.major) { stroke-width: 1.3; }
  .lm :global(.u-b) { stroke: var(--m-bldg-line); stroke-width: 0.5; }
  .lm :global(.u-residential) { fill: var(--u-residential); }
  .lm :global(.u-mixed) { fill: var(--u-mixed); }
  .lm :global(.u-commercial) { fill: var(--u-commercial); }
  .lm :global(.u-public) { fill: var(--u-public); }
  .lm :global(.u-other) { fill: var(--u-other); }
  .lm :global(.u-ghost) { fill: none; stroke: var(--m-bldg-line); stroke-width: 0.5; }
  .lm :global(.conn) { stroke: var(--m-accent); stroke-width: 0.5; stroke-dasharray: 2 3; } /* Grundstückssäule zart (Nutzer 26.11.) */
  .lm :global(.lay-t) { font-family: var(--font-family-sans); font-size: var(--p-schrift-15); font-weight: var(--p-gewicht-betont); fill: var(--m-ink); }
  .lm :global(.lay-s) { font-family: var(--font-family-sans); font-size: var(--p-schrift-12); fill: var(--m-ink2); }
  .lm :global(.lay-ln) { stroke: var(--m-ink3); stroke-width: 0.8; }
  .lm :global(.lay-c) { font-family: var(--font-family-sans); font-size: 10.5px; fill: var(--m-ink3); }
  /* Kartenbild eines Planungsdienstes (Maske): Festsetzungen als Tintenton, die Dienstfarben bleiben draußen */
  .lm :global(.plan-raster) { opacity: 0.85; }

  /* ---------- Skizzen ---------- */
  .lm :global(.sk) { --sk: var(--m-accent); }
  .lm :global(.sk-green) { --sk: var(--m-green-line); }
  .lm :global(.sk-ink) { --sk: var(--m-ink); }
  /* Skizzenlinie durchgezogen und dünn in Tinte (gestrichelt = Reichweite, kräftig violett = Achse); Violett nur, wenn
     der Nutzer es als Ton wählt oder die Skizze gewählt ist */
  .lm :global(.sk-arrow),
  .lm :global(.sk-line) { fill: none; stroke: var(--sk); stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
  .lm :global(.sk-arrow) { stroke-width: 2.2; }
  .lm :global(.sk-area) { fill: var(--sk); fill-opacity: 0.12; stroke: var(--sk); stroke-width: 1.8; stroke-linejoin: round; }
  .lm :global(.sk-text) { fill: var(--sk); }
  /* runde Endpunkte des Legendenzeichens „Eigene Skizze“ */
  .lm :global(.sk-end) { fill: var(--sk); }

  /* ---------- Planrand ---------- */
  .lm :global(.scale-bg) { fill: var(--m-ground); opacity: 0.85; }
  .lm :global(.scale-l) { stroke: var(--m-ink); stroke-width: 1.4; fill: none; }
  .lm :global(.scale-t) { font-family: var(--font-family-mono); font-size: 10.5px; fill: var(--m-ink2); }
  .lm :global(.north path) { fill: var(--m-ink); }
  .lm :global(.note-t) { font-family: var(--font-family-sans); font-size: 10.5px; fill: var(--m-ink3); paint-order: stroke; stroke: var(--m-halo); stroke-width: 3px; }
  .lm :global(.lay-note) { font-size: var(--p-schrift-11); fill: var(--m-ink2); stroke: var(--m-surface); }
  /* in der Titelspalte (kein Platz auf der Ebene): Halo gegen den Kartengrund */
  .lm :global(.lay-note.off) { stroke: var(--m-halo); }

  /* ---------- HTML über dem Plan ---------- */
  .lm-cap {
    position: absolute;
    left: 12px;
    top: 12px;
    max-width: min(340px, calc(100% - 80px));
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    pointer-events: none;
    z-index: 2;
  }
  .lm-cap b {
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  .lm-cap span {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    line-height: var(--p-zeile-klein);
  }
  .lm-zoom {
    position: absolute;
    right: 12px;
    top: 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 2px;
    z-index: 2;
  }
  .lm-tip {
    position: absolute;
    transform: translate(-50%, -100%);
    background: var(--tooltip-bg, var(--g-900));
    color: var(--g-text);
    border-radius: var(--r-kasten);
    padding: 6px 10px;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    display: flex;
    flex-direction: column;
    pointer-events: none;
    white-space: nowrap;
    z-index: 3;
  }
  .lm-tip b {
    font-weight: var(--p-gewicht-betont);
  }
  .lm-tip span {
    color: var(--g-text-2);
  }
  .lm-tip .hk-num {
    color: var(--g-text);
  }
  .lm-empty {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    padding: 12px 16px;
    max-width: min(360px, calc(100% - 32px));
    font-size: var(--ui-fs-2);
    color: var(--ui-text-2);
    text-align: center;
    z-index: 2;
  }
  .lm-empty p {
    margin: 0;
  }
  /* „Umgebung wird kartiert …“: oben mittig über den Ringen, ohne Plan mit kurzer Erklärung */
  .lm-busy {
    position: absolute;
    left: 50%;
    top: 12px;
    transform: translateX(-50%);
    max-width: min(380px, calc(100% - 32px));
    padding: 8px 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    text-align: center;
    pointer-events: none;
    z-index: 2;
  }
  .lm-busy b {
    font-size: var(--ui-fs-2);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  .lm-busy span {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    line-height: var(--p-zeile-klein);
  }
  .lm-busy.first {
    top: 16px;
  }
  @media (max-width: 600px) {
    .lm-cap span {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .lm :global(.base) { transition: none; }
  }
</style>
