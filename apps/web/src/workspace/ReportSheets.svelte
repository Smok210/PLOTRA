<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  import { fetchMapboxRoads, normalizeContextTrees, type RoadLine } from '../lib/scene/contextData';
  import { isTrafficParcel } from '../lib/workspace/parcels.svelte';
  // Layout-Blätter für die Präsentation (Lauf 2, 2026-11-10): fertige Seiten im Querformat aus dem aktuellen Szenario –
  // Grundstückspotenzial (Lageplan + Kennzahlen), Flächen & Wohnungen, Visualisierung, Grundriss, Standort, Eignung, Umwelt, Dichte.
  // Berichtsvorlage je Modus (Dok. 61 §5.4, lib/modes/reportTemplates.ts): Auswahl und Reihenfolge ohne gespeicherte Wahl des Projekts.
  // Jede Seite hat das logische Maß 1400 × 990 px (Seitenverhältnis DIN A); Vorschau und Druck skalieren sie nur.
  import { untrack } from 'svelte';
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import Glyph, { unitRooms } from '../components/ui/Glyph.svelte';
  import StatTile from '../components/charts/StatTile.svelte';
  import Meter from '../components/charts/Meter.svelte';
  import SegmentBar from '../components/charts/SegmentBar.svelte';
  import RankBars from '../components/charts/RankBars.svelte';
  import FloorPlanFigure from './FloorPlanFigure.svelte';
  import DetailedPlanFigure from './DetailedPlanFigure.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { buildReport, buildingBars, chainBars, mixBars, niceMax, parkingDemand } from '../lib/workspace/report';
  import { PLAN_COLORS, SETBACK_COLORS, sitePlanModel, sitePlanSVG } from '../lib/workspace/sitePlan';
  import { coverPlanSVG } from '../lib/workspace/coverPlan';
  import { setbackHeadline, setbackPlanAreas, setbackSummary } from '../lib/workspace/setbackSheet';
  import { extractFloor, hasPlanDivision, unitFloors } from '../lib/workspace/floorPlan';
  import { plan } from '../lib/workspace/planState.svelte';
  import { objectLabel } from '../lib/workspace/factory';
  import { unitRows } from '../lib/export/tables';
  import { siteTerrain } from '../lib/scene/terrain';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { footprintPolygon, localToLonLat, transformPoints } from '../lib/util/geo';
  import { formatNumber } from '../lib/util/math';
  import { openUpgrade, persisted, storage } from '../lib/stores/ui';
  import { EXPORT_GATE } from '../lib/config';
  import { planType } from '../lib/stores/session';
  import type { StatNorm } from '../lib/workspace/statistics';
  import type { BuildingObject, ContextBuildingNormalized, Render, ZoneObject } from '../lib/types';
  import { renderApi } from '../lib/api/endpoints';
  import { t } from '../lib/i18n/index.svelte';
  import { variantName } from '../lib/workspace/variants';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { siteAnalysis, categoryLabel, groupLabel, formatDistance, POI_GROUPS, type PoiCategory } from '../lib/workspace/siteAnalysis.svelte';
  import { MAP_GROUP_COLOR } from '../lib/workspace/siteMapDraw';
  import { hazardHints, hazardStatusLines, NOISE_CLASS_RANGE, NOISE_CLASSES, NOISE_COLORS, noiseClassLabel, overrideCount, SUN_BAND_LIMITS, SUN_BANDS, SUN_COLORS, type SunBand } from '../lib/workspace/environment';
  import { envPlanSVG, envSummary } from '../lib/workspace/envPlan';
  import { siteMap, MAP_VIEWS, MODE_VIEWS, VIEW_ICON, viewLabel, type MapView } from '../lib/workspace/siteMap.svelte';
  import { siteMapContext } from '../lib/workspace/siteMapContext.svelte';
  import { ISO_MINUTES, SPEED_KMH } from '../lib/workspace/siteMapTypes';
  import { networkNearest, reportKey, type MapReportSheet as ReportSheet } from '../lib/workspace/siteMapReport';
  import { buildViewSheet, renderPlan, sheetSources, type RenderedPlan } from './location/sheetExport';
  import { suitability } from '../lib/workspace/suitability.svelte';
  import type { SuitabilityCriterion, SuitabilitySubArea } from '../lib/workspace/suitabilityTypes';
  import { blockText, checklistLabel, criterionDetail, criterionLabel, criterionValue, exclusionText, marketCompare, marketLabel, marketNumber, marketPlain, marketUnit, marketValue, marketVintage, missingInfoLabel, pointsText, profileLabel, subAreaLabel } from '../lib/workspace/suitabilityText';
  import { annexSources, checklistCounts, keyStatements, locationHeadline, marketBars, overviewHeadline, planningSentence, riskHeadline, riskRows, riskStatusLabel, topCriteria } from '../lib/workspace/suitabilitySheets';
  import { prefixIds, unwrapSvg, SHEET_LAYOUT } from '../lib/workspace/siteMapSheet';
  import { chosenWithTemplate, mapEntryKey, orderSheets, reportSelectionKey, reportTemplate, templateIncludes, templateMapReport } from '../lib/modes/reportTemplates';
  import { openSpaceArea } from '@plotra/engine/siteFigures';
  import BplanReportBody from './BplanReportBody.svelte';
  import FacadeElevationBody from './FacadeElevationBody.svelte';
  import HighRiseBody from './HighRiseBody.svelte';
  import SunStudyBody from './SunStudyBody.svelte';
  import SolarReportBody from './SolarReportBody.svelte';
  import { solarFor, solarLand, solarSettingsOf, solarSettingsStore, solarUseOf } from '../lib/workspace/solarSettings';
  import { solarState } from '../lib/workspace/solarState.svelte';
  import { solarEconomics, monthlyYield } from '../lib/workspace/solarEconomics';
  import { BEAM_SHARE } from '../lib/workspace/solarYield';
  import { createSunStudy, type SunStudy } from '../lib/scene/sunStudyCapture';
  import { scenarioPrisms } from '../lib/scene/scenarioPrisms';
  import type { Prism } from '../lib/scene/sunAnalysis';
  import { DEFAULT_STUDY, studyHeadline, type StudySettings } from '../lib/workspace/sunStudy';
  import { effectivePlans, plansOnFloor } from '../lib/workspace/effectivePlans.svelte';
  import { groundPlansOf } from '../lib/workspace/groundFloorModel';
  import { ugPlansOf } from '../lib/workspace/planSpots.svelte';
  import { isStaffelBlock } from '../lib/workspace/groundBlock';
  import { chunk, defaultLook, groupFloors, labelsOf, PER_SHEET, planLegend, planSettingsOf, sheetCols, sheetLegend, unitSummary, type PlanColors, type PlanDetail, type PlanLook, type PlansPerSheet, type ReportPlanSettings } from '../lib/workspace/reportPlans';
  import type { FpVariant } from '../lib/workspace/floorPlanDto';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { facadeReportOf, type FacadeReportBuilding } from '../lib/workspace/facadeReport';
  import { facadeContextOf } from '../lib/workspace/facadeContext';
  import { guardLawOf } from '../lib/workspace/guardLaw';
  import { daylightLawOf } from '../lib/workspace/daylightLaw';
  import { highRiseBuilding, highRiseHeadline, highRiseLawOf, strictestTier, type HighRiseBuilding } from '../lib/workspace/highRiseLaw';
  import { highRisePlanSummary, withFacadeRows } from '../lib/workspace/highRiseChecks';
  import { highRiseFacadeCheck } from '../lib/workspace/highRiseFacade';
  import BplanReportExtra from './BplanReportExtra.svelte';
  import { roman } from '../lib/workspace/bplanForm';
  import { bplan } from '../lib/workspace/bplan.svelte';
  import { compareSurroundings, compareZone, surroundingsOf } from '../lib/workspace/bplanCompare';
  import { designFigures, windowsLocal } from '../lib/workspace/bplanDesign';
  import { bplanHeadline, concernHeadline, concerns } from '../lib/workspace/bplanSheet';
  import { BAUNVO_17, DENSITY_BANDS, SCALE_MAX, bandLabel, densityBand, densityFigures, densityHeadline, fitsBaugebiet, scalePos, suitabilityValue } from '../lib/workspace/densitySheet';

  interface Props {
    open: boolean;
    contextBuildings: ContextBuildingNormalized[];
    onExport: () => void;
  }
  let { open = $bindable(), contextBuildings, onExport }: Props = $props();
  const ws = getWorkspace();

  // ---- Inhalt -------------------------------------------------------------
  const norm = persisted<StatNorm>('statisticsNorm', 'din');
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));
  const report = $derived(buildReport(ws.stats, ws.stats, { norm: $norm, mixTarget: ws.mixTarget, objects: ws.objects, saved: ws.savedZoneInputs }));
  const A = $derived(report.areas);
  const Q = $derived(report.quantities);
  const R = $derived(report.ratios);
  const T = $derived(report.term);
  const chain = $derived(chainBars(report));
  const houses = $derived(buildingBars(report, 10));
  const mixRows = $derived(mixBars(report, (ty) => unitTypeColor(ty, order)));
  const parking = $derived(parkingDemand(report));
  const farMax = $derived(niceMax(Math.max(R.floorAreaRatio ?? 0, report.targets?.far ?? 0, 0.1) * 1.1));
  const scrMax = $derived(Math.min(1, niceMax(Math.max(R.siteCoverageRatio ?? 0, report.targets?.scrMax ?? 0, 0.1) * 1.1)));
  /** apartments per type: number, mean and total area (from the detailed buildings) */
  const typeRows = $derived.by(() => {
    const m = new Map<string, { n: number; nia: number }>();
    const types = new Set(order);
    for (const u of unitRows(ws.objects)) {
      if (!types.has(u.type)) continue; // commercial and special units are not part of the apartment mix
      const e = m.get(u.type) ?? { n: 0, nia: 0 };
      e.n += 1;
      e.nia += u.nia;
      m.set(u.type, e);
    }
    const total = [...m.values()].reduce((a, e) => a + e.n, 0);
    return [...m].map(([type, e]) => ({ type, n: e.n, share: e.n / total, avg: e.nia / e.n, sum: e.nia })).sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  });
  const pct = (v: number) => formatNumber(v * 100, 0);
  const n0 = (v: number) => formatNumber(v, 0);

  /** Straßenachsen aus Mapbox für die Lagepläne (Nutzer 17.12.2026: Straßen wie bei Mapbox, mit Namen) */
  let roadLines = $state<RoadLine[]>([]);
  $effect(() => {
    const b = ws.project?.contextBounds;
    const ref = ws.referencePoint;
    if (!open || !b || b.length !== 4 || !ref[0]) return;
    let live = true;
    fetchMapboxRoads(b as [number, number, number, number], ref).then((r) => live && (roadLines = r), () => {});
    // Flurstücke (Kataster) für Grenzen, Nummern und Straßenkanten; dieselben Daten wie die Straßenkanten-Erkennung
    void ws.parcels.load(b as [number, number, number, number], ref).catch(() => {});
    return () => (live = false);
  });
  const planTrees = $derived(ws.referencePoint[0] ? normalizeContextTrees(ws.contextTrees.entities, ws.referencePoint) : []);
  const planParcels = $derived(ws.parcels.status === 'ready' ? ws.parcels.parcels.map((p) => ({ polygons: p.polygons, label: p.label, road: isTrafficParcel(p) })) : []);
  const model = $derived(
    sitePlanModel(ws.objects, { floors: new Map(ws.stats.buildings.map((b) => [b.buildingId, b.floors])), context: contextBuildings, roads: roadLines, trees: planTrees, parcels: planParcels })
  );
  /** frame of the site plan on sheet 1 (px): 800 × 716 */
  const planSvg = $derived(model.empty ? '' : sitePlanSVG(model, { aspect: 800 / 716, title: t('Site plan') }));
  const planLayers = $derived(new Set(model.shapes.map((s) => s.layer)));
  const planHasParts = $derived(model.shapes.some((s) => s.parts?.length));
  const planHasStaffel = $derived(model.shapes.some((s) => s.parts?.some((p) => p.staffel)));

  // ---- Deckblatt (Nutzer 26.11.2026: „Blaupause“ in PLOTRA-Petrol) ---------------------------------------------------
  // Lageplan in weißen Linien auf Petrol, links Kicker, Titel, Untertitel, Ort und Datum, oben das Logo des Auftraggebers,
  // unten das des Verfassers. Alle Texte direkt auf dem Blatt bearbeitbar; Änderungen und Logos je Projekt auf diesem Gerät.
  type CoverField = 'kicker' | 'title' | 'subtitle' | 'place' | 'date' | 'client' | 'author';
  type CoverData = Partial<Record<CoverField, string>> & { clientLogo?: string; authorLogo?: string; /** Hintergrundfarbe (Nutzer 27.11.2026) */ bg?: string };
  const coverKey = (id: string) => `reportCover:${id}`;
  let cover = $state<CoverData>({});
  $effect(() => {
    const id = ws.projectId;
    cover = id ? storage.get<CoverData>(coverKey(id), {}) : {};
  });
  function setCover(patch: CoverData) {
    cover = { ...cover, ...patch };
    if (ws.projectId) storage.set(coverKey(ws.projectId), cover);
  }
  const coverDefaults = $derived<Record<CoverField, string>>({
    kicker: t('Feasibility study'),
    title: ws.project?.name ?? '',
    subtitle: variantName(ws.evaluation?.name),
    place: [ws.project?.city, ws.project?.district].filter(Boolean).join(' · '),
    date: new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    client: '',
    author: ''
  });
  const coverText = (f: CoverField) => cover[f] ?? coverDefaults[f];
  /** Kopfzeile aller Blätter = Titel und Untertitel des Deckblatts (Bericht 17.12.2026: „Leipziger Str. 1“ vorn, Flurstück im Kopf) */
  const headTitle = $derived(coverText('title') || ws.project?.name || '');
  const headSub = $derived(coverText('subtitle') || variantName(ws.evaluation?.name));
  /**
   * Text eines bearbeitbaren Deckblattfelds ohne Svelte-Textknoten: tippt man in ein leeres Feld, legt der Browser einen eigenen
   * Textknoten an, und Svelte schrieb seinen daneben – „Stadt Dresden Stadt Dresden“ (Bericht 17.12.2026). Das Feld setzt seinen
   * Text selbst, nur solange es nicht bearbeitet wird.
   */
  function coverField(node: HTMLElement, value: string) {
    node.textContent = value;
    return {
      update(v: string) {
        if (document.activeElement !== node && node.textContent !== v) node.textContent = v;
      }
    };
  }
  function editCover(f: CoverField, e: Event) {
    const v = ((e.currentTarget as HTMLElement).textContent ?? '').replace(/\s+/g, ' ').trim();
    setCover({ [f]: v === coverDefaults[f] ? undefined : v });
  }
  /** Logo einlesen: auf höchstens 900 px verkleinert, fast weiße Flächen durchsichtig (das Blatt zeigt Logos weiß) */
  function loadLogo(which: 'clientLogo' | 'authorLogo', e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 900 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const g = c.getContext('2d');
      if (!g) return;
      g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) if (d.data[i] > 235 && d.data[i + 1] > 235 && d.data[i + 2] > 235) d.data[i + 3] = 0;
      g.putImageData(d, 0, 0);
      URL.revokeObjectURL(url);
      setCover({ [which]: c.toDataURL('image/png') });
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }
  // Abstandsflächen (Vorlage Entwurf): Prüfung der App (ws.setbacks, mit Nachbargebäuden), Lageplan mit den Flächen
  const sbSum = $derived(ws.setbacks ? setbackSummary(ws.setbacks) : null);
  const sbHead = $derived(setbackHeadline(sbSum, ws.setbacksLoading));
  /** Planrahmen des Blatts (px): 860 × 700 */
  const sbSvg = $derived(model.empty ? '' : sitePlanSVG(model, { aspect: 860 / 700, title: t('Setback areas'), setbacks: setbackPlanAreas(ws.setbacks) }));
  // Bericht offen, Prüfung fehlt (z. B. direkt aus Grundstück geöffnet): einmal anstoßen
  $effect(() => {
    if (open && !ws.setbacks && !ws.setbacksLoading && Q.numberOfBuildings > 0) untrack(() => void ws.refreshSetbacks());
  });

  /** elevation and slope on the plot (only with a loaded terrain model) */
  const terrain = $derived.by(() => {
    const dem = ws.terrainDem;
    if (!dem) return null;
    const zones = ws.objects.filter((o) => o.type === 'zone') as any[];
    const sites = zones.filter((z) => z.properties?.type === 'site-boundary');
    const plot = (sites.length ? sites : zones.filter((z) => z.properties?.type === 'generative-zone'))[0];
    if (!plot) return null;
    return siteTerrain(dem, transformPoints(footprintPolygon(plot.footprint), plot.transformation), (p) => localToLonLat(p, ws.referencePoint));
  });

  /** floor plan sheet: the building chosen in the step "Floor plans", else the first one with apartments */
  const detailed = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject) && unitFloors(o as BuildingObject).length > 0));
  const fpBuilding = $derived(detailed.find((b) => b.id === plan.buildingId) ?? detailed[0]);
  const fpFloor = $derived.by(() => {
    if (!fpBuilding) return 0;
    const fl = unitFloors(fpBuilding);
    return fpBuilding.id === plan.buildingId && fl.includes(plan.floor) ? plan.floor : (fl.find((f) => f >= 1) ?? fl[0]);
  });
  const fp = $derived(fpBuilding ? extractFloor(fpBuilding, fpFloor) : null);

  /**
   * Grundrisse im Bericht (Nutzer 17.12.2026): alle Geschosse aller Häuser mit Grundriss – UG, EG, Obergeschosse (gleiche hintereinander
   * als „1.–4. OG“), Staffel. Wählbar, mit Darstellungstiefe und Farben; Einstellungen je Variante auf diesem Gerät.
   */
  type PlanItem = { blockIndex: number; variant: FpVariant };
  type PlanEntry = { key: string; b: BuildingObject; floors: number[]; label: string; items: PlanItem[] };
  const planEntries = $derived.by<PlanEntry[]>(() => {
    if (!open) return [];
    const many = detailed.length > 1;
    const out: PlanEntry[] = [];
    const pick = (xs: { blockIndex: number; variant: FpVariant }[]) => xs.map((x) => ({ blockIndex: x.blockIndex, variant: x.variant }));
    for (const b of detailed) {
      const name = (f: string) => (many ? `${objectLabel(b)} · ${f}` : f);
      const fl = unitFloors(b);
      try {
        const u = ugPlansOf(b, ws.objects, 1);
        if (u && u.variants.length && (!u.owner || u.owner.id === b.id)) out.push({ key: `${b.id}:ug`, b, floors: [-1], label: name(t('Basement')), items: pick(u.variants) });
      } catch {
        /* ohne UG */
      }
      let eg: PlanItem[] = [];
      try {
        const g = groundPlansOf(b, ws.objects, effectivePlans(b));
        eg = g ? pick(g.variants) : fl.includes(0) ? pick(plansOnFloor(b, 0)) : [];
      } catch {
        eg = [];
      }
      if (eg.length || fl.includes(0)) out.push({ key: `${b.id}:0`, b, floors: [0], label: name(floorLabel(0)), items: eg });
      const sig = (f: number) => plansOnFloor(b, f).map((x) => `${x.blockIndex}/${x.editKey}`).join(',');
      for (const grp of groupFloors(fl.filter((f) => f >= 1), sig)) {
        const items = pick(plansOnFloor(b, grp[0]!));
        const staffel = items.some((x) => isStaffelBlock(x.blockIndex));
        const lab = grp.length > 1 ? t('{a}.–{b}. floor', { a: grp[0]!, b: grp[grp.length - 1]! }) : floorLabel(grp[0]!);
        out.push({ key: `${b.id}:${grp[0]}`, b, floors: grp, label: name(staffel ? `${lab} · ${t('Setback storey')}` : lab), items });
      }
    }
    return out;
  });
  const planCfgKey = (id: string) => `reportPlans:${id}`;
  let planCfg = $state<ReportPlanSettings>(planSettingsOf(null));
  $effect(() => {
    const id = ws.evaluationId;
    planCfg = planSettingsOf(id ? storage.get<unknown>(planCfgKey(id), null) : null);
  });
  function setPlanCfg(patch: Partial<ReportPlanSettings>) {
    planCfg = { ...planCfg, ...patch };
    if (ws.evaluationId) storage.set(planCfgKey(ws.evaluationId), planCfg);
  }
  /** gewählte Grundrisse; ohne Wahl bei einem Plan je Blatt der im Schritt „Grundrisse“ gewählte, sonst alle */
  const planChosen = $derived.by<PlanEntry[]>(() => {
    const picked = planCfg.picks ? planEntries.filter((e) => planCfg.picks!.includes(e.key)) : [];
    if (picked.length) return picked;
    if (planCfg.perSheet > 1) return planEntries;
    const cur = planEntries.find((e) => e.b.id === fpBuilding?.id && e.floors.includes(fpFloor)) ?? planEntries[0];
    return cur ? [cur] : [];
  });
  /** Detaillierung und Farben eines Plans: gespeichert, sonst Vorgabe nach Geschoss */
  const lookOf = (e: PlanEntry): PlanLook => planCfg.looks[e.key] ?? defaultLook(e.floors[0]!, planCfg.perSheet);
  function setLook(e: PlanEntry, patch: Partial<PlanLook>) {
    setPlanCfg({ looks: { ...planCfg.looks, [e.key]: { ...lookOf(e), ...patch } } });
  }
  function togglePlanPick(k: string) {
    const cur = planChosen.map((e) => e.key);
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
    // Reihenfolge wie in der Liste (UG, EG, OG …)
    setPlanCfg({ picks: planEntries.map((e) => e.key).filter((x) => next.includes(x)) });
  }
  /** Blätter: je Blatt so viele Pläne wie eingestellt (das erste trägt den Schalter „Grundrisse“) */
  const planKey = (i: number): SheetKey => (i === 0 ? 'plans' : `plans-${i}`);
  const planPages = $derived(chunk(planChosen, planCfg.perSheet));
  const planOf = (k: SheetKey) => planPages.find((_, i) => planKey(i) === k) ?? null;
  const planUnitColor = (type: string) => unitTypeColor(type, order);
  /** Hintergrund des Deckblatts (wählbar) und Schriftfarbe dazu: auf hellem Grund dunkel */
  const coverBg = $derived(cover.bg ?? PAL.petrol100);
  const coverLight = $derived.by(() => {
    const m = /^#?([0-9a-f]{6})$/i.exec(coverBg);
    if (!m) return false;
    const n = parseInt(m[1]!, 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150;
  });
  const coverInk = $derived(coverLight ? PAL.graphite100 : PAL.white);
  const coverSvg = $derived(
    coverPlanSVG(model, {
      w: 1400,
      h: 990,
      ground: coverBg,
      ink: coverInk,
      base: siteMap.map && siteMap.projectId === ws.projectId ? siteMap.map.base : null,
      referencePoint: ws.referencePoint,
      context: contextBuildings
    })
  );
  const floorLabel = (f: number) => (f === 0 ? t('Ground floor') : t('{n}. floor', { n: f }));

  /**
   * Umwelt (Dok. 49, Paket U4): Fassadenwerte, Standortgefahren und Quellen eines Gebäudes mit geladenen Umweltdaten oder
   * eigenen Korrekturen – das im Schritt „Grundrisse“ gewählte, sonst das erste. Orientierend, ersetzt kein Gutachten.
   */
  const envBuildings = $derived(
    ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && (!!environmentData.of(o as BuildingObject) || overrideCount(o as BuildingObject) > 0))
  );
  const envBuilding = $derived(envBuildings.find((b) => b.id === plan.buildingId) ?? envBuildings[0]);
  const envData = $derived(envBuilding ? environmentData.of(envBuilding) : null);
  const envHints = $derived(hazardHints(envData?.hazards));
  const envSum = $derived(envBuilding ? envSummary(envBuilding, envData) : { facades: 0, noise: {}, loudestDb: null, sun: {}, sunMin: null, sunMax: null });
  const ENV_C = { building: PAL.white, line: PAL.graphite100, ink: PAL.graphite100 };
  const envNoiseSvg = $derived(envBuilding ? envPlanSVG(envBuilding, envData, 'noise', ENV_C, t('Noise at the facade')) : null);
  const envSunSvg = $derived(envBuilding ? envPlanSVG(envBuilding, envData, 'sun', ENV_C, t('Sunlight hours on 21 March')) : null);
  const sunBandText = (c: SunBand) =>
    c === 'none' ? t('under {h} h', { h: formatNumber(SUN_BAND_LIMITS[0], 1) }) : c === 'low' ? `${formatNumber(SUN_BAND_LIMITS[0], 1)}–${formatNumber(SUN_BAND_LIMITS[1], 0)} h` : c === 'medium' ? `${formatNumber(SUN_BAND_LIMITS[1], 0)}–${formatNumber(SUN_BAND_LIMITS[2], 0)} h` : t('{h} h and more', { h: formatNumber(SUN_BAND_LIMITS[2], 0) });

  /**
   * Fassade (Dok. 76 §12): Ansichten je Gebäude (ein Blatt je Gebäude, Gebäude mit Grundriss zuerst, höchstens FACADE_MAX) und ein
   * Blatt „Fenster und Belichtung“. Dieselbe Fassade wie im 3D, immer mit Wandschicht. Belichtung nach dem Landesrecht des Standorts
   * (Übersteuerung der Grundrissberechnung vor erkanntem Land; ohne Land die Musterbauordnung).
   */
  const FACADE_MAX = 10;
  const facadeLand = $derived.by(() => {
    const ov = detailedPlans.overrides.state;
    return ov === 'MBO' ? null : (ov ?? detailedPlans.law?.land ?? null);
  });
  const facadeLaw = $derived(daylightLawOf(facadeLand));
  /**
   * Hochhaus (Dok. 77, Stufe 1): Gebäude, deren oberster Fußboden über 22 m liegt, mit Höhenstufe; das Blatt nennt die Anforderungen
   * der Hochhausrichtlinie des Landes. Verfügbar nur, wenn es ein solches Gebäude gibt, dann aber vorausgewählt.
   */
  const highRiseLaw = $derived(highRiseLawOf(facadeLand));
  const highRiseList = $derived.by<{ id: string; label: string; hr: HighRiseBuilding }[]>(() => {
    if (!open) return [];
    const out: { id: string; label: string; hr: HighRiseBuilding }[] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.properties?.isVisible === false) continue;
      const hr = highRiseBuilding(o as BuildingObject, highRiseLaw);
      if (hr) out.push({ id: o.id, label: objectLabel(o as BuildingObject), hr });
    }
    return out.sort((a, c) => c.hr.level - a.hr.level);
  });
  /** Dok. 81 Phase B: Hochhausregeln aus den gewählten Grundrissen der Gebäude über der Grenze (null: noch kein Grundriss) */
  const highRisePlan = $derived.by(() => {
    if (!open || !highRiseList.length) return null;
    const ids = new Set(highRiseList.map((x) => x.id));
    // Höhenvergleich: nur das höchste Gebäude (dessen Regelgeschoss und Geschosszahl stehen auf dem Blatt)
    const topId = highRiseList[0]!.id;
    const all = ws.objects.filter((o) => o.type === 'building' && ids.has(o.id)).flatMap((o) => detailedPlans.selected(o as BuildingObject).map((s) => ({ id: o.id, v: s.variant })));
    const sum = highRisePlanSummary(all.map((x) => x.v.hochhaus), all.filter((x) => x.id === topId).map((x) => x.v));
    // Dok. 81 Phase E: Brüstung und nichtbrennbare Außenwand aus der gestalteten Fassade der Hochhäuser
    const checks = facadeList.filter((fr) => ids.has(fr.building.id) && fr.withPlans).map((fr) => highRiseFacadeCheck(fr.rec, fr.design, highRiseLaw.cellParapet));
    return sum ? withFacadeRows(sum, checks, highRiseLaw.cellParapet) : null;
  });
  const highRiseHead = $derived.by(() => {
    const tier = strictestTier(highRiseList.map((x) => x.hr.tier));
    if (!tier) return '';
    const h = highRiseHeadline(tier, highRiseLaw);
    return t(h.text, h.params);
  });
  const facadeList = $derived.by<FacadeReportBuilding[]>(() => {
    if (!open) return [];
    const out: FacadeReportBuilding[] = [];
    // Nachbarn in der Abwicklung (Dok. 76 §21): Umgebungsgebäude
    const solids = ws.contextSolids();
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.properties?.isVisible === false) continue;
      const b = o as BuildingObject;
      const fr = facadeReportOf(b, b.detailing.type === 'detailed' ? effectivePlans(b) : [], facadeLaw, { ...facadeContextOf(b, ws.objects, environmentData.of(b)).context, guard: guardLawOf(facadeLand) }, solids);
      if (fr) out.push(fr);
    }
    return out.sort((a, c) => Number(c.withPlans) - Number(a.withPlans)).slice(0, FACADE_MAX);
  });
  const facadeKey = (fr: FacadeReportBuilding, i: number): SheetKey => (i === 0 ? 'facade' : `facade-b-${fr.building.id}`);
  const facadeOf = (k: SheetKey) => facadeList.find((fr, i) => facadeKey(fr, i) === k);
  const envStatus = $derived(envData ? hazardStatusLines(envData, envHints) : []);

  // ---- Blätter ------------------------------------------------------------
  // Standort-Tool (Dok. 59): Planblätter A3 quer, die im Schritt „Standort“ übernommen wurden. Auswahl je Projekt auf dem
  // Server (siteMap.report = SiteMapEdits.report), jedes Blatt mit festgehaltener Ansicht, Fortbewegung, Themen und Ebenen –
  // der Bericht ist für alle gleich und ändert sich nicht mit der Bedienung im Schritt. Die Planblätter ersetzen den
  // Standortsteckbrief (Mockup Dok. 59); der Steckbrief bleibt als abwählbare Seite erhalten und ist ohne Planblätter gewählt.
  type MapSheetKey = `map-${string}`;
  type SuitKey = 'suitability' | 'suit-location' | 'suit-risks' | 'suit-annex';
  type SheetKey = 'cover' | 'site' | 'location' | MapSheetKey | SuitKey | 'areas' | 'setbacks' | 'view' | 'sun' | 'sun-maps' | 'plans' | `plans-${number}` | 'facade' | `facade-${string}` | 'highrise' | 'env' | 'density' | 'bplan' | 'solar';
  /** `parent`: Folgeblatt ohne eigenen Schalter (gewählt mit dem Blatt `parent`) */
  type SheetDef = { key: SheetKey; icon: string; title: string; available: boolean; map?: ReportSheet; parent?: SheetKey };
  const isMapKey = (k: SheetKey): k is MapSheetKey => k.startsWith('map-');
  const mapKey = (s: ReportSheet): MapSheetKey => `map-${reportKey(s)}`;
  const mapTitle = (s: ReportSheet) =>
    `${t('Location')}: ${viewLabel(s.view)}${MODE_VIEWS.includes(s.view) ? ` · ${s.mode === 'walk' ? t('On foot') : t('Bike')}` : ''}`;
  // Standortsteckbrief (Dok. 56 §4.3): Daten der Standortanalyse des Projekts
  $effect(() => {
    if (open && ws.projectId) siteAnalysis.open(ws.projectId, ws.evaluationId || null);
  });
  const site = $derived(siteAnalysis.projectId === ws.projectId ? siteAnalysis.analysis : null);
  const siteSpark = $derived.by(() => {
    const s = site?.landValues?.series ?? [];
    if (s.length < 2) return null;
    const W = 420;
    const H = 110;
    const pad = 14;
    const y0 = s[0]!.year;
    const y1 = s[s.length - 1]!.year;
    const vmin = Math.min(...s.map((p) => p.value));
    const vmax = Math.max(...s.map((p) => p.value));
    const span = vmax - vmin || vmax * 0.1 || 1;
    const x = (y: number) => pad + ((y - y0) / Math.max(1, y1 - y0)) * (W - 2 * pad);
    // oben Platz für die Wertbeschriftung, unten für die Jahreszahl
    const top = 24;
    const y = (v: number) => H - pad - ((v - vmin) / span) * (H - pad - top);
    return { W, H, pts: s.map((p) => ({ x: x(p.year), y: y(p.value), ...p })), path: s.map((p, i) => `${i ? 'L' : 'M'}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ') };
  });
  const sitePct = (v?: number) => (v === undefined ? '–' : `${formatNumber(v * 100, v < 0.1 ? 1 : 0)} %`);
  const siteNum = (v?: number, d = 0, unit = '') => (v === undefined ? '–' : `${formatNumber(v, d)}${unit}`);
  const SITE_PARAGRAPH: Record<string, string> = {
    '30': '§ 30 BauGB',
    '34': '§ 34 BauGB',
    '35': '§ 35 BauGB',
    unknown: '–'
  };
  /** Planblätter: übernommene in Berichtsreihenfolge; je Ansicht ohne Blatt ein Schalter, der den Stand des Schritts übernimmt */
  const mapSheets = $derived.by<SheetDef[]>(() => {
    const report = siteMap.report;
    const out: SheetDef[] = [];
    for (const v of MAP_VIEWS) {
      const own = report.filter((s) => s.view === v);
      const list = own.length ? own : [siteMap.currentSheet(v)];
      for (const s of list) out.push({ key: mapKey(s), icon: VIEW_ICON[v], title: mapTitle(s), available: siteMapReady, map: s });
    }
    return out;
  });
  // Eignungsprofil (Dok. 60; neu Konzept 61 §6, Rückmeldung 20.11.2026): drei Blätter – Übersicht, Lage und Umwelt, Risiken/Recht/
  // Markt – mit je einer Aussage als Überschrift, höchstens etwa acht Zahlen und Quellen als eine Fußzeile; Anhang (Kriterien,
  // Prüfliste, Gewichte, Markt, alle Quellen) nur auf Wunsch. Aufnahme der drei Blätter am Projekt (Server, suitability.data.report,
  // im Reiter „Eignung“ oder hier umschaltbar; ohne Schreibrecht nur lokal), Anhang je Gerät (suitability.annex).
  const suitCanEdit = $derived(!ws.readOnly && !ws.shareToken);
  $effect(() => {
    if (open && ws.projectId) suitability.open(ws.projectId, ws.evaluationId || null, suitCanEdit);
  });
  const suitData = $derived(suitability.projectId === ws.projectId ? suitability.data : null);
  const suit = $derived(suitData?.profiles?.[suitData.profile] ?? null);
  const suitList = $derived(suitData?.checklist ?? []);
  const suitCrits = $derived(suit ? suit.subAreas.flatMap((a) => a.criteria) : []);
  const suitFound = $derived(suitCrits.filter((c) => c.exclusion?.kind === 'found'));
  const suitProblems = $derived(suitList.filter((i) => i.status === 'problem'));
  /** Prüflisten-Kriterien (Altlasten) erscheinen in der Prüfliste, nicht als zweite offene Prüfung */
  const suitMissing = $derived.by(() => {
    const via = new Set(suitList.map((i) => i.criterion).filter(Boolean));
    return suitCrits.filter((c) => c.exclusion?.kind === 'missing' && !c.exclusion.checked && !via.has(c.id));
  });
  /** fehlende Auskünfte, die über die Prüfliste laufen und noch offen sind (Altlastenauskunft) */
  const suitListBlocks = $derived(suitList.filter((i) => i.status === 'open' && i.blocksWhenOpen));
  const suitCounts = $derived(checklistCounts(suitList));
  // Blatt 1
  const suitHead1 = $derived(suit ? overviewHeadline(suit, suitList) : '');
  const suitKeys = $derived(suit ? keyStatements(suit, suitList) : []);
  // Blatt 2
  const suitHead2 = $derived(suit ? locationHeadline(suit) : '');
  const suitTop = $derived(
    suit ? suit.subAreas.filter((a) => a.id === 'location' || a.id === 'environment').map((a) => ({ a, crits: topCriteria(a, 3) })) : []
  );
  // Blatt 3
  const suitHead3 = $derived(suit ? riskHeadline(suit, suitList, suitData?.market) : '');
  const suitRisks = $derived(suit ? riskRows(suit) : []);
  const suitPlanning = $derived(suit ? planningSentence(suit, { far: R.floorAreaRatio, units: Q.numberOfUnits || undefined }) : '');
  const suitRent = $derived(marketBars(suitData?.market, 'rent'));
  const suitVacancy = $derived(marketBars(suitData?.market, 'vacancy', false));
  /** Angebotsmiete (INKAR, Kreis) gegen den Bund – eine Zeile unter dem Mietvergleich */
  const suitOffer = $derived.by(() => {
    const f = suitData?.market?.figures.find((x) => x.id === 'offer_rent' && x.scope === 'district');
    if (!f || f.missing || f.value === null) return null;
    return { f, de: marketCompare(f, 'germany'), year: marketVintage(f) };
  });
  const suitOfferText = $derived.by(() => {
    if (!suitOffer) return '';
    const area = suitData?.market?.area?.cityDistrict ? t('City') : t('County');
    const parts = [`${t('Asking rent (re-letting)')}, ${area}: ${marketNumber(suitOffer.f, suitOffer.f.value)}`];
    if (suitOffer.de !== undefined) parts.push(`${t('Germany')} ${marketNumber(suitOffer.f, suitOffer.de)}`);
    return parts.join(' · ') + (suitOffer.year ? ` (${suitOffer.year})` : '');
  });
  const barMax = (bars: { value: number }[]) => Math.max(...bars.map((b) => b.value), 0) || 1;
  /** kleiner Erreichbarkeitsplan (Blatt 2): Blatt „Erreichbarkeit zu Fuß“ des Berichts, sonst alle Themen; gezeichnet wie die A3-Planblätter */
  const SUIT_REACH: ReportSheet = { view: 'reach', mode: 'walk', groups: ['education', 'supply', 'mobility', 'leisure', 'green'], sheets: [] };
  let suitReach = $state.raw<{ svg: string; plan: RenderedPlan; legend: { label: string; color: string; sym: 'plot' | 'iso' | 'pin' }[]; scale: string } | null>(null);
  $effect(() => {
    const m = siteMap.map;
    const want = open && siteMapReady && !!m && !!suit && isChosen('suitability');
    void siteMap.edits;
    if (!want || !m) {
      suitReach = null;
      return;
    }
    const st = siteMap.report.find((s) => s.view === 'reach' && s.mode === 'walk') ?? SUIT_REACH;
    const timer = setTimeout(() => {
      try {
        const r = renderPlan(m, 'reach', { ...st, rings: false });
        const { inner, viewBox } = unwrapSvg(prefixIds(r.svg, 'suitreach-'));
        const P = r.palette;
        // Maßstab auf dem gedruckten Blatt: Planrahmen A3 (288 mm) erscheint hier in SUIT_MAP_W von 1400 px Blattbreite (420 mm)
        const denom = r.plan.scale ? Math.round((r.plan.scale * SHEET_LAYOUT.frame.w) / ((SUIT_MAP_W / PAGE_W) * 420) / 500) * 500 : null;
        suitReach = {
          svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${t('Reach on foot')}">${inner}</svg>`,
          plan: r,
          scale: denom ? `${t('Scale')} 1 : ${formatNumber(denom, 0)} (A3)` : '',
          legend: [
            { sym: 'plot', label: t('Site'), color: P.accent },
            { sym: 'iso', label: t('Reach on foot: {list} min', { list: ISO_MINUTES.walk.join(' / ') }), color: P.ink },
            ...st.groups.map((g) => ({ sym: 'pin' as const, label: groupLabel(g), color: P.groups[g] }))
          ]
        };
      } catch {
        suitReach = null;
      }
    }, 0);
    return () => clearTimeout(timer);
  });
  const suitMapSources = $derived(suitReach && siteMap.map ? sheetSources(siteMap.map, 'reach', []) : []);
  // Anhang
  /** Kriterientabelle in zwei Spalten: Lage + Umwelt | Risiken + Planungsrecht */
  const suitCols = $derived(suit ? [suit.subAreas.filter((a) => a.id === 'location' || a.id === 'environment'), suit.subAreas.filter((a) => a.id === 'risks' || a.id === 'planning')] : []);
  const suitAnnexSources = $derived(annexSources(suitCrits.map((c) => c.source), suitData?.market?.sources ?? [], suitMapSources));
  const suitPct = (v: number) => `${formatNumber(v * 100, 0)}\u202F%`; // schmales Leerzeichen: in Geist Mono Variable wirkte das normale wie ein doppeltes
  const suitBar = (a: SuitabilitySubArea) => `${Math.max(0, Math.min(100, a.score ?? 0))}%`;
  const suitPts = (c: SuitabilityCriterion) => (c.points !== null && c.maxPoints !== null ? `${pointsText(c.points)} / ${pointsText(c.maxPoints)}` : '–');
  const suitDate = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }) : '');
  const suitChecked = (c: SuitabilityCriterion) =>
    c.exclusion?.checked ? (c.exclusion.checkedBy ? t('checked by {name} on {date}', { name: c.exclusion.checkedBy, date: suitDate(c.exclusion.checkedAt) }) : t('checked on {date}', { date: suitDate(c.exclusion.checkedAt) })) : t('not checked');
  /** Breite des kleinen Erreichbarkeitsplans auf Blatt 2 (px des Blatts) */
  const SUIT_MAP_W = 800;
  const isSuit = (k: SheetKey): k is SuitKey => k === 'suitability' || k.startsWith('suit-');
  /** Zeile über der Überschrift: Blattname und Profil */
  function suitKicker(k: SuitKey): string {
    const name = {
      suitability: t('Suitability – overview'),
      'suit-location': t('Location and environment'),
      'suit-risks': t('Risks, planning law, market'),
      'suit-annex': t('Suitability – annex')
    }[k];
    return suit ? `${name} · ${profileLabel(suit.id)}` : name;
  }
  /** Überschrift als Aussage (Blätter 1–3), im Anhang der Inhalt */
  function suitHeadline(k: SuitKey): string {
    return {
      suitability: suitHead1,
      'suit-location': suitHead2,
      'suit-risks': suitHead3,
      'suit-annex': t('All criteria, checklist and sources')
    }[k];
  }
  // Dichte und Freiraum (Vorlage Städtebau, Dok. 61 §5.4): Kennwerte wie die Projektübersicht, Umfeld aus der Eignung (alle Profile)
  const densNoise = $derived(suitabilityValue(suitData?.profiles, 'noise_lden'));
  const dens = $derived(
    densityFigures({
      siteArea: A.siteArea,
      units: Q.numberOfUnits,
      unitsByType: Q.unitsByType,
      far: R.floorAreaRatio,
      scr: R.siteCoverageRatio,
      openArea: openSpaceArea(A),
      greenShare: suitabilityValue(suitData?.profiles, 'green_share')?.value,
      transitPerHour: suitabilityValue(suitData?.profiles, 'transit_frequency')?.value,
      noiseLden: densNoise?.value,
      noiseBelow: densNoise?.below
    })
  );
  const densHead = $derived(densityHeadline(dens));
  // Vorhaben und Abweichungen (Dok. 75 §4.4): maßgebliches Baugebiet, sonst Rahmen der Umgebung (§ 34)
  $effect(() => {
    if (open && ws.projectId) bplan.open(ws.projectId);
  });
  const bpDesign = $derived(designFigures(ws.stats, ws.objects, windowsLocal(bplan.record?.windows, ws.referencePoint)));
  const bpAround = $derived(!bplan.activeZone && siteMap.projectId === ws.projectId && siteMap.map ? surroundingsOf(siteMap.map.base) : null);
  const bpRows = $derived(bplan.activeZone ? compareZone(bplan.activeZone, bpDesign) : bpAround?.count ? compareSurroundings(bpAround, bpDesign) : []);
  const bpHead = $derived(bplanHeadline(bplan.activeZone ? 'plan' : 'surroundings', bpRows, bplan.activeZone?.name));
  // Blätter „Nachbarschaft“ und „Belange“: Umgebung auch dann, wenn ein Baugebiet gilt
  const bpNeighbours = $derived(siteMap.projectId === ws.projectId && siteMap.map ? surroundingsOf(siteMap.map.base) : null);
  const densBand = $derived(densityBand(dens.unitsPerHa));
  const densFit = $derived(fitsBaugebiet(dens.grz, dens.gfz));
  /** Umfeldwert fehlt: noch in Arbeit oder keine Daten */
  const densMissing = $derived(!suitData || suitData.status === 'running' ? t('being calculated') : t('no data'));
  /** Marken der Orientierungswerte je Leiste, gleiche Werte zusammengefasst („WA · MI 1,2“) */
  function densTicks(field: 'grz' | 'gfz') {
    const m = new Map<number, string[]>();
    for (const b of BAUNVO_17) m.set(b[field], [...(m.get(b[field]) ?? []), b.id]);
    return [...m].map(([v, ids]) => ({ v, label: `${ids.join(' · ')} ${formatNumber(v, 1)}` }));
  }
  // ---- Solar (Dok. 129 S3) ---------------------------------------------------------------------------------------------------
  const solarSet = $derived(solarSettingsOf($solarSettingsStore, ws.evaluationId));
  const solarFaces = $derived(open ? solarFor(ws.objects, solarSet, solarLand()).result.faces : []);
  // Erträge und Verschattung wie im Reiter (geteilter Zustand; nur neue Ausrichtungen fragen PVGIS)
  $effect(() => {
    if (open && solarFaces.length) void solarState.ensureYields(ws.projectId, solarFaces, solarSet.racking);
  });
  $effect(() => {
    if (!open || !solarFaces.length) return;
    const objs = ws.objects;
    const ctx = ws.showContext ? contextBuildings : null;
    const [lon, la] = ws.referencePoint;
    solarState.scheduleShade([objs, ctx, solarFaces.length], solarFaces, () => [
      ...scenarioPrisms(objs),
      ...(ctx ?? []).map((b) => ({ polygon: b.polygon, height: b.height, scenario: false }))
    ], la, lon);
  });
  const solarCalc = $derived(open ? solarFor(ws.objects, solarSet, solarLand(), solarState.kwhOf(solarSet.racking, ws.referencePoint[1])) : null);
  const solarEcon = $derived(solarCalc ? solarEconomics(solarCalc.result, { mode: solarUseOf(ws.objects, solarSet), costPerKwp: solarSet.costPerKwp, fmt: formatNumber }) : null);
  const solarMonthly = $derived(solarCalc ? monthlyYield(solarCalc.result, solarState.yields, solarSet.racking) : null);
  const solarShadeLoss = $derived.by(() => {
    const sh = solarState.shade;
    const r = solarCalc?.result;
    if (!sh || !r?.kwp) return null;
    return r.used.reduce((s, u) => s + u.kwp * BEAM_SHARE * (1 - (sh.get(u.face.id) ?? 1)), 0) / r.kwp;
  });
  const solarHead = $derived.by(() => {
    const r = solarCalc?.result;
    if (!r?.kwp) return '';
    const mwh = r.kwhYear === null ? '' : t(', {n} MWh per year', { n: formatNumber(r.kwhYear / 1000, r.kwhYear < 100_000 ? 1 : 0) });
    const pay = solarEcon?.payback ? t(', pays back in about {n} years', { n: formatNumber(solarEcon.payback, 0) }) : '';
    return `${formatNumber(Math.round(r.kwp), 0)} kWp${mwh}${pay}`;
  });
  const solarLabel = (id: string) => {
    const b = ws.objects.find((o) => o.id === id);
    return b ? objectLabel(b as BuildingObject) : '';
  };
  const SHEETS = $derived<SheetDef[]>([
    { key: 'cover', icon: 'file', title: t('Cover page'), available: true },
    { key: 'site', icon: 'potential', title: t('Site potential'), available: true },
    { key: 'location', icon: 'target', title: t('Location profile'), available: !!site },
    ...mapSheets,
    // Eignungsprofil: ein Schalter für die drei Blätter, einer für den Anhang
    { key: 'suitability', icon: 'chart', title: t('Suitability profile'), available: !!suit },
    { key: 'suit-location', icon: 'chart', title: t('Location and environment'), available: !!suit, parent: 'suitability' },
    { key: 'suit-risks', icon: 'chart', title: t('Risks, planning law, market'), available: !!suit, parent: 'suitability' },
    { key: 'suit-annex', icon: 'table', title: t('Suitability – annex'), available: !!suit },
    { key: 'areas', icon: 'area', title: t('Areas and apartments'), available: Q.numberOfBuildings > 0 },
    { key: 'setbacks', icon: 'ruler', title: t('Setback areas'), available: Q.numberOfBuildings > 0 },
    { key: 'view', icon: 'cube', title: t('Visualisation'), available: true },
    // Besonnungsstudie (Nutzer 03.12.2026): Schattenstände der vier Stichtage aus der 3D-Ansicht, Sonnenstunden, VSC, Bewertung
    { key: 'sun', icon: 'sun', title: t('Sun study'), available: Q.numberOfBuildings > 0 },
    // zwei Blätter (Nutzer 03.12.2026): Schattenstände groß auf Blatt 1, Sonnenstunden, VSC und Bewertung auf dem Folgeblatt
    { key: 'sun-maps', icon: 'sun', title: t('Sunlight hours and sky component'), available: Q.numberOfBuildings > 0, parent: 'sun' },
    // Solar (Dok. 129 S3): Leistung, Ertrag je Monat, Pflicht, Wirtschaftlichkeit und Förderung
    { key: 'solar', icon: 'solar', title: t('Solar'), available: (solarCalc?.result.kwp ?? 0) > 0 },
    { key: 'plans', icon: 'step-plans', title: t('Floor plans'), available: planEntries.length > 0 || !!fp },
    ...planPages.slice(1).map((_, i): SheetDef => ({ key: planKey(i + 1), icon: 'step-plans', title: t('Floor plans'), available: true, parent: 'plans' })),
    // Fassade (Dok. 76 §12): ein Schalter für die Ansichten aller Gebäude und das Blatt „Fenster und Belichtung“
    ...facadeList.map((fr, i): SheetDef => ({ key: facadeKey(fr, i), icon: 'building', title: i ? `${t('Facade elevations')} · ${objectLabel(fr.building)}` : t('Facade elevations'), available: true, ...(i ? { parent: 'facade' as SheetKey } : {}) })),
    ...(facadeList.length ? [] : [{ key: 'facade', icon: 'building', title: t('Facade elevations'), available: false } as SheetDef]),
    { key: 'highrise', icon: 'building', title: t('High-rise'), available: highRiseList.length > 0 },
    { key: 'env', icon: 'globe', title: t('Environment'), available: !!envBuilding },
    { key: 'density', icon: 'view-network', title: t('Density and open space'), available: A.siteArea !== undefined },
    // Entscheidungsvorlage, Blatt 1 (Dok. 75 §4.4): Festsetzungen bzw. Rahmen der Umgebung gegen den Entwurf
    { key: 'bplan', icon: 'ruler', title: t('Project and deviations'), available: bpRows.length > 0 }
  ]);
  const siteMapReady = $derived(!!siteMap.map && siteMap.projectId === ws.projectId);

  /** Plan je übernommenem Blatt (Schlüssel wie mapKey), außerhalb des Bildschirms im Blattmaßstab gezeichnet (nach dem Öffnen) */
  let mapPlans = $state.raw<Partial<Record<MapSheetKey, RenderedPlan>>>({});
  $effect(() => {
    const m = siteMap.map;
    const list = open && siteMapReady && m ? siteMap.report : [];
    // Skizzen, Ausblenden und Verschieben ändern den Plan (Fortbewegung, Themen, Ebenen hält das Blatt selbst fest)
    void siteMap.edits;
    if (!list.length || !m) return;
    // Blätter „Schichten“: Höhenlinien und Planungsbilder nachladen; das Neuzeichnen folgt, sobald sie da sind
    void siteMapContext.terrain;
    void siteMapContext.planning;
    for (const s of list) {
      if (s.view !== 'layers' || siteMap.sharedView) continue;
      siteMapContext.ensureTerrain(m.base.origin);
      if (s.sheets.includes('planning') && siteMap.projectId) siteMapContext.ensurePlanning(siteMap.projectId, m.base.origin);
    }
    const timer = setTimeout(() => {
      const next: Partial<Record<MapSheetKey, RenderedPlan>> = {};
      for (const s of list) {
        try {
          next[mapKey(s)] = renderPlan(m, s.view, s);
        } catch {
          /* Blatt bleibt leer (Platzhalter) */
        }
      }
      mapPlans = next;
    }, 0);
    return () => clearTimeout(timer);
  });
  function mapSheetSvg(s: ReportSheet, key: MapSheetKey): string {
    const m = siteMap.map;
    const r = mapPlans[key];
    if (!m || !r) return '';
    const no = pageNo(key);
    return buildViewSheet(m, s.view, { project: headTitle, variant: headSub, number: String(no).padStart(2, '0'), page: `${no} / ${pages.length}`, date: today }, s, r);
  }
  /** nächstes Ziel zu Fuß entlang des Wegenetzes je Kategorie aus dem Analyseplan (Steckbrief), falls berechnet –
   *  Name und Entfernung stammen dann vom selben Ziel (nicht der Name des luftliniennächsten Ziels) */
  const walkByCategory = $derived(networkNearest(siteMapReady ? siteMap.map : null, 'walk'));
  /** kürzester Fußweg zu einer Haltestelle (Straßenbahn, Bus, Bahn) */
  const bpStop = $derived.by(() => {
    const l = (['tram', 'bus', 'rail'] as const).map((c) => walkByCategory.get(c)?.route.length).filter((v): v is number => v !== undefined);
    return l.length ? Math.min(...l) : undefined;
  });
  const bpFamily = $derived.by(() => {
    const by = Q.unitsByType ?? {};
    const all = Object.values(by).reduce((a, b) => a + b, 0);
    // Wohnungstypen zählen Schlafzimmer (Studio, 1-bed … 4-bed): drei und mehr Zimmer = ab „2-bed“
    const fam = Object.entries(by).reduce((a, [k, v]) => a + ((parseInt(k, 10) || 0) >= 2 ? v : 0), 0);
    return all ? fam / all : undefined;
  });
  const bpConcerns = $derived(
    concerns({
      noiseLden: dens.noiseLden,
      noiseBelow: dens.noiseBelow,
      transitPerHour: dens.transitPerHour,
      school: walkByCategory.get('primary_school')?.route.length,
      kita: walkByCategory.get('kita')?.route.length,
      supermarket: walkByCategory.get('supermarket')?.route.length,
      stop: bpStop,
      units: Q.numberOfUnits,
      familyShare: bpFamily,
      parking: { spots: parking.spots, required: parking.required }
    })
  );
  const bpCnHead = $derived(concernHeadline(bpConcerns));
  /** Zeile „Ziel“ / „Entfernung“: Netzroute, sonst Luftlinie der Standortanalyse */
  /** `minutes`: Gehzeit entlang des Wegenetzes, sonst aus der Luftlinie geschätzt (für den Minutenbalken) */
  function nearestRow(tp: { category: PoiCategory; nearest?: { name?: string; distance: number } }): { name?: string; value: string; minutes: number | null } {
    const w = walkByCategory.get(tp.category);
    if (w) return { name: w.poi?.name, value: `${Math.max(1, Math.round(w.route.minutes))} min · ${formatDistance(w.route.length, formatNumber)}`, minutes: w.route.minutes };
    return { name: tp.nearest?.name, value: tp.nearest ? formatDistance(tp.nearest.distance, formatNumber) : '–', minutes: tp.nearest ? tp.nearest.distance / ((SPEED_KMH.walk * 1000) / 60) : null };
  }
  /** Skala des Minutenbalkens im Standortsteckbrief (Marken bei 5, 10, 15 min) */
  const LOC_MIN_MAX = 20;
  const nearestStopWalk = $derived.by(() => {
    const s = siteMapReady ? siteMap.map?.structure.facts.nearestStop : undefined;
    return s ? { ...s, min: Math.max(1, Math.round(s.net / ((SPEED_KMH.walk * 1000) / 60))) } : null;
  });
  // ---- Berichtsvorlage je Modus (Dok. 61 §5.4) ----------------------------------
  // Auswahl der festen Blätter je Projekt und Gerät (reportSheets:<Projekt>); ohne Eintrag gilt die Vorlage des Projektmodus. Die
  // Planblätter (siteMap.report) und die Eignungsblätter (suitability.data.report) liegen am Projekt auf dem Server; ohne dortige Wahl
  // gilt ebenfalls die Vorlage (siteMap.reportDefault, suitability.reportDefault).
  const tpl = $derived(reportTemplate(ws.project?.effectiveMode));
  $effect(() => {
    siteMap.reportDefault = templateMapReport(tpl);
    suitability.reportDefault = templateIncludes(tpl, 'suitability');
  });
  let saved = $state<Partial<Record<string, boolean>> | null>(null);
  $effect(() => {
    const id = ws.projectId;
    saved = id ? storage.get<Partial<Record<string, boolean>> | null>(reportSelectionKey(id), null) : null;
  });
  function saveSelection(next: Partial<Record<string, boolean>> | null) {
    saved = next;
    if (!ws.projectId) return;
    if (next) storage.set(reportSelectionKey(ws.projectId), next);
    else storage.remove(reportSelectionKey(ws.projectId));
  }
  /** Vorgabe der Vorlage für einen Schalter */
  function templateDefault(k: SheetKey): boolean {
    if (isMapKey(k)) return templateMapReport(tpl).some((s) => mapEntryKey(s) === k);
    // Hochhaus: nur verfügbar, wenn ein Gebäude über der Grenze liegt – dann gehört das Blatt in jeden Bericht
    if (k === 'highrise') return true;
    return templateIncludes(tpl, k);
  }
  /** Auswahl weicht von der Vorlage ab (nur verfügbare Schalter zählen) */
  const offTemplate = $derived(SHEETS.some((s) => !s.parent && s.available && isChosen(s.key) !== templateDefault(s.key)));
  /** Vorlage wiederherstellen: eigene Auswahl löschen, Plan- und Eignungsblätter (mit Schreibrecht) auf die Vorlage, Anhang aus */
  function resetTemplate() {
    saveSelection(null);
    if (siteMapReady && siteMap.canEdit && !siteMap.sharedView) siteMap.setReport(templateMapReport(tpl));
    if (suitCanEdit && suitData && suitability.inReport !== templateIncludes(tpl, 'suitability')) void suitability.setReport(templateIncludes(tpl, 'suitability'));
    suitability.setAnnex(false);
  }
  /**
   * Blattauswahl „Entscheidungsvorlage“ (Dok. 75 §4.4/§4.5): Übersicht, Visualisierung, die drei Blätter zu Abweichungen,
   * Nachbarschaft und Belangen und die Abstandsflächen – für das Zustimmungsersuchen an die Gemeinde bzw. dessen Prüfung.
   * Eine Auswahl wie von Hand; „zurücksetzen“ stellt die Vorlage des Modus wieder her.
   */
  const DECISION_SHEETS: SheetKey[] = ['site', 'view', 'bplan', 'setbacks'];
  const isDecisionPaper = $derived(SHEETS.filter((s) => !s.parent && s.available).every((s) => isChosen(s.key) === DECISION_SHEETS.includes(s.key)));
  function decisionPaper() {
    saveSelection(Object.fromEntries(SHEETS.filter((s) => !s.parent && !isMapKey(s.key) && s.key !== 'suit-annex').map((s) => [s.key, DECISION_SHEETS.includes(s.key)])));
    if (siteMapReady && siteMap.canEdit && !siteMap.sharedView) siteMap.setReport([]);
    if (suitCanEdit && suitData && suitability.inReport) void suitability.setReport(false);
    suitability.setAnnex(false);
  }

  /** gewählt: eigene Auswahl des Projekts, sonst die Vorlage */
  const isChosen = (k: SheetKey): boolean => {
    if (isMapKey(k)) return siteMap.report.some((s) => mapKey(s) === k);
    const parent = SHEETS.find((s) => s.key === k)?.parent;
    if (parent) return isChosen(parent);
    if (k === 'suit-annex') return suitability.annex;
    if (k === 'suitability') {
      const local = saved?.suitability;
      return !suitCanEdit && local !== undefined ? local : suitability.inReport;
    }
    if (k === 'highrise' && typeof saved?.highrise !== 'boolean') return true;
    // Deckblatt: in jedem Bericht vorne, bis es abgewählt wird
    if (k === 'cover' && typeof saved?.cover !== 'boolean') return true;
    return chosenWithTemplate(saved, k, tpl);
  };
  function toggleSheet(k: SheetKey) {
    if (isMapKey(k)) {
      const def = mapSheets.find((s) => s.key === k);
      if (!def?.map) return;
      if (isChosen(k)) siteMap.removeReportSheet(reportKey(def.map));
      else siteMap.addReportSheet(def.map);
      return;
    }
    const on = isChosen(k);
    if (k === 'suit-annex') {
      suitability.setAnnex(!on);
      return;
    }
    if (k === 'suitability' && suitCanEdit) {
      void suitability.setReport(!on);
      return;
    }
    saveSelection({ ...saved, [k]: !on });
  }
  /** Blätter in der Reihenfolge der Vorlage, übrige dahinter */
  const ordered = $derived.by(() => {
    const o = orderSheets(SHEETS, tpl);
    return [...o.filter((d) => d.key === 'cover'), ...o.filter((d) => d.key !== 'cover')];
  });
  const pages = $derived(ordered.filter((s) => s.available && isChosen(s.key)));
  const pageNo = (k: SheetKey) => pages.findIndex((p) => p.key === k) + 1;
  const format = persisted<'a3' | 'a4'>('reportFormat', 'a3');

  // ---- Bild der Szene: einmal beim Öffnen, in Blattproportion ------------------
  let shot = $state('');
  function capture() {
    // Visualisierung ohne Schnitt (Nutzer 26.11.2026): ein offener Schnitt im 3D (Schnittregler) wird nur für die Aufnahme
    // geschlossen und danach wieder gesetzt
    const view = ws.view as (typeof ws.view & { setSectionCut?: (h: number | null) => void }) | null;
    const st = ws as typeof ws & { sectionOpen?: boolean; sectionHeight?: number };
    const cut = st.sectionOpen && typeof view?.setSectionCut === 'function' ? (st.sectionHeight ?? null) : null;
    try {
      if (cut !== null) view!.setSectionCut!(null);
      shot = view?.capturePNG(2560, 1360) ?? '';
    } catch {
      shot = '';
    } finally {
      if (cut !== null) view!.setSectionCut!(cut);
    }
  }
  $effect(() => {
    if (open) capture();
  });

  // ---- Visualisierungen (Nutzer 17.12.2026): die Renderings der Variante statt der 3D-Ansicht; die Aufnahme bleibt Rückfall -----
  let renderList = $state.raw<Render[]>([]);
  $effect(() => {
    if (!open) return;
    const id = ws.evaluationId;
    if (!id || ws.shareToken) {
      renderList = [];
      return;
    }
    let live = true;
    renderApi
      .list(id)
      .then((r) => live && (renderList = r))
      .catch(() => live && (renderList = []));
    return () => {
      live = false;
    };
  });
  /** bis zu drei Außenansichten, neueste zuerst; von einer Serie (Tageszeiten) nur das neueste Bild, Innenansichten nur als Auffüllung */
  const viewRenders = $derived.by(() => {
    const sorted = [...renderList].filter((r) => r.imageUrl && !r.uploaded).sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    const seen = new Set<string>();
    const pick = (list: Render[]) =>
      list.filter((r) => {
        if (!r.series) return true;
        if (seen.has(r.series)) return false;
        seen.add(r.series);
        return true;
      });
    const outside = pick(sorted.filter((r) => !r.interior));
    const inside = pick(sorted.filter((r) => r.interior));
    return [...outside, ...inside].slice(0, 3);
  });

  // Auswahl der Bilder (Bericht 17.12.2026): bis zu drei aus Renderings, aktueller 3D-Ansicht und einfachem Modell (weiß, von Südosten);
  // je Variante auf diesem Gerät. Ohne Wahl: die neuesten Renderings, sonst die 3D-Ansicht.
  type ViewItem = { key: string; label: string; src: string; thumb: string };
  const viewPickKey = (id: string) => `reportViewPicks:${id}`;
  let viewPicks = $state<string[] | null>(null);
  $effect(() => {
    const id = ws.evaluationId;
    viewPicks = id ? storage.get<string[] | null>(viewPickKey(id), null) : null;
  });
  let modelShot = $state('');
  const viewOptions = $derived<ViewItem[]>([
    ...[...renderList]
      .filter((r) => r.imageUrl)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .map((r, i) => ({ key: r._id, label: r.interior ? t('Interior view') : t('Rendering {n}', { n: i + 1 }), src: r.imageUrl, thumb: r.thumbnailUrl ?? r.imageUrl })),
    ...(shot ? [{ key: '3d', label: t('3D view'), src: shot, thumb: shot }] : []),
    { key: 'model', label: t('Simple model'), src: modelShot, thumb: modelShot }
  ]);
  const viewItems = $derived.by<ViewItem[]>(() => {
    const byKey = new Map(viewOptions.map((o) => [o.key, o]));
    const picked = (viewPicks ?? []).map((k) => byKey.get(k)).filter((o): o is ViewItem => !!o);
    if (picked.length) return picked.slice(0, 3);
    const auto = viewRenders.map((r) => byKey.get(r._id)).filter((o): o is ViewItem => !!o);
    return auto.length ? auto : byKey.get('3d') ? [byKey.get('3d')!] : [];
  });
  function toggleViewPick(k: string) {
    const cur = viewItems.map((x) => x.key);
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k].slice(-3);
    viewPicks = next;
    if (ws.evaluationId) storage.set(viewPickKey(ws.evaluationId), next);
  }
  /** einfaches Modell: weiße Baukörper auf heller Karte (wie die Projektübersicht), erst wenn gewählt */
  $effect(() => {
    if (!open || modelShot || !(viewPicks ?? []).includes('model')) return;
    untrack(() => {
      try {
        modelShot = ws.view?.captureIso(2560, 1360) ?? '';
      } catch {
        modelShot = '';
      }
    });
  });
  $effect(() => {
    if (!open) untrack(() => (modelShot = ''));
  });

  // ---- Besonnungsstudie: beim Öffnen aus der aktuellen Ansicht, neu bei geänderten Einstellungen -----------------
  const studySettings = persisted<StudySettings>('sunStudySettings', DEFAULT_STUDY);
  let study = $state.raw<SunStudy | null>(null);
  let studyProgress = $state<number | null>(null);
  let studyFailed = $state(false);
  let studyRun = 0;
  const sunChosen = $derived(open && pages.some((p) => p.key === 'sun'));
  /**
   * Frei sichtbarer Teil der 3D-Szene (Nutzer 03.12.2026: „Zoomstufe / Ausschnitt des 3D“): das Canvas reicht unter Schritt-Panel
   * und Inspektor; deren Breite steht als --ws-left / --ws-right an der Szene (Workspace › freeArea).
   */
  function visibleArea(canvas: HTMLCanvasElement): { x: number; y: number; w: number; h: number } | null {
    const main = canvas.closest<HTMLElement>('main.viewport');
    const r = canvas.getBoundingClientRect();
    if (!main || !r.width || !r.height) return null;
    const cs = getComputedStyle(main);
    const px = (k: string) => Math.max(0, parseFloat(cs.getPropertyValue(k)) || 0);
    const m = main.getBoundingClientRect();
    const left = Math.max(0, m.left + px('--ws-left') - r.left);
    const right = Math.max(0, r.right - (m.right - px('--ws-right')));
    const w = r.width - left - right;
    return w > 120 ? { x: left, y: 0, w, h: r.height } : null;
  }
  async function makeStudy() {
    const view = ws.view as (typeof ws.view & { setSectionCut?: (h: number | null) => void }) | null;
    if (!view) return;
    const run = ++studyRun;
    studyProgress = 0;
    studyFailed = false;
    // wie die Visualisierung: ein offener Schnitt wird nur für die Aufnahmen geschlossen
    const st = ws as typeof ws & { sectionOpen?: boolean; sectionHeight?: number };
    const cut = st.sectionOpen && typeof view.setSectionCut === 'function' ? (st.sectionHeight ?? null) : null;
    const [lon, lat] = ws.referencePoint;
    const prisms: Prism[] = scenarioPrisms(ws.objects);
    if (ws.showContext) for (const b of contextBuildings) prisms.push({ polygon: b.polygon, height: b.height, scenario: false, solidId: String(b.buildingId ?? b.id) });
    const sites = ws.objects
      .filter((o): o is ZoneObject => o.type === 'zone' && o.properties.isVisible !== false)
      .map((z) => transformPoints(footprintPolygon(z.footprint), z.transformation));
    try {
      if (cut !== null) view.setSectionCut!(null);
      // immer in der Standard-Kartenansicht (Nutzer 17.12.2026), gleich welche Modellart oder Grundkarte gerade gewählt ist
      const res = await view.withStandardMap(() => createSunStudy(view, {
        prisms,
        sites,
        area: visibleArea(view.renderer.domElement),
        lat,
        lon,
        settings: $studySettings,
        onProgress: (p) => run === studyRun && (studyProgress = p),
        cancelled: () => run !== studyRun || !open
      }));
      if (run !== studyRun) return;
      if (res) study = res;
      else if (open) studyFailed = true;
    } catch (e) {
      console.error('[Besonnungsstudie]', e);
      if (run === studyRun) studyFailed = true;
    } finally {
      if (cut !== null) view.setSectionCut!(cut);
      if (run === studyRun) studyProgress = null;
    }
  }
  $effect(() => {
    if (!sunChosen) return;
    void $studySettings;
    untrack(() => void makeStudy());
  });
  $effect(() => {
    if (!open) {
      studyRun++;
      untrack(() => (study = null));
    }
  });

  // ---- Vorschau-Maßstab -------------------------------------------------------
  const PAGE_W = 1400;
  let stageW = $state(1200);
  const scale = $derived(Math.max(0.3, Math.min(1, (stageW - 48) / PAGE_W)));

  // ---- Druck / PDF: Seiten in eine eigene Wurzel am <body> kopieren, alles andere ausblenden -----
  let pagesEl: HTMLElement | undefined = $state();
  /** px of the paper width at 96 dpi, minus a hair so that rounding never spills onto a second page */
  const PAPER = { a3: 1586.5, a4: 1121.5 };
  function print() {
    if (EXPORT_GATE === 'plan' && $planType === 'FREE') {
      openUpgrade('export');
      return;
    }
    printPages();
  }
  // dev hook like __plotraView: lets the browser check measure the print layout without the plan gate
  if (import.meta.env.DEV) (window as any).__plotraPrintSheets = () => printPages();
  // dev hook: open the sheets without the export dialog (layout checks with Playwright)
  if (import.meta.env.DEV) (window as any).__plotraOpenSheets = () => (open = true);
  function printPages() {
    if (!pagesEl) return;
    const k = PAPER[$format] / PAGE_W;
    const root = document.createElement('div');
    root.id = 'hk-print-root';
    root.dataset.theme = 'light'; // Druck immer hell, auch im dunklen Modus
    for (const p of pagesEl.querySelectorAll<HTMLElement>('.page')) {
      const c = p.cloneNode(true) as HTMLElement;
      c.style.zoom = String(k);
      // Deckblatt: Bedienelemente weg, leere Felder weg, nichts mehr bearbeitbar
      c.querySelectorAll('.no-print').forEach((e) => e.remove());
      c.querySelectorAll('[contenteditable]').forEach((e) => {
        e.removeAttribute('contenteditable');
        if (!e.textContent?.trim()) e.remove();
      });
      root.appendChild(c);
    }
    const style = document.createElement('style');
    style.textContent =
      `@page{size:${$format === 'a3' ? 'A3' : 'A4'} landscape;margin:0}` +
      `html.hk-printing,html.hk-printing body{background:${PAL.white}!important;height:auto!important;min-height:0!important;overflow:visible!important;margin:0!important}` +
      `html.hk-printing body>*:not(#hk-print-root){display:none!important}` +
      `#hk-print-root{display:block}` +
      `#hk-print-root .page{margin:0!important;box-shadow:none!important;border-radius:0!important;break-after:page;page-break-after:always;break-inside:avoid}` +
      `#hk-print-root .page:last-child{break-after:auto;page-break-after:auto}` +
      `#hk-print-root,#hk-print-root *{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}`;
    document.head.appendChild(style);
    document.body.appendChild(root);
    document.documentElement.classList.add('hk-printing');
    const title = document.title;
    document.title = `${headTitle || 'PLOTRA'} – ${coverText('kicker') || tpl.name()} – ${headSub}`.trim();
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      document.documentElement.classList.remove('hk-printing');
      root.remove();
      style.remove();
      document.title = title;
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    // give the copied images a moment to decode before the print dialog freezes the page
    // (a timer, not requestAnimationFrame: that one never fires in a background tab)
    setTimeout(() => {
      window.print();
      // browsers without a blocking dialog fire afterprint; the timeout is the safety net
      setTimeout(cleanup, 1500);
    }, 80);
  }

  function onKey(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      open = false;
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      print();
    }
  }
  const today = $derived(new Date().toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }));
  const LEGEND = $derived(
    (
      [
        ['site', t('Site boundary')],
        ['zone', t('Building zone')],
        ['building', planHasParts ? t('House sections · floors · height') : t('Buildings · floors')],
        ['staffel', t('S = setback storey')],
        ['parking', t('Parking')],
        ['road', report.norm === 'din' ? t('Traffic') : t('Roads')],
        ['park', report.norm === 'din' ? t('Green') : t('Parks')],
        ['context', t('Surroundings')]
      ] as const
    ).filter(([k]) => (k === 'staffel' ? planHasStaffel : planLayers.has(k)))
  );
</script>

<svelte:window onkeydowncapture={onKey} />

{#snippet pageHead(key: SheetKey, title: string)}
  <header class="p-head">
    <span class="p-no">{String(pageNo(key)).padStart(2, '0')}</span>
    <h2>{title}</h2>
    <span class="p-proj">
      <strong>{headTitle}</strong>
      <span>{headSub}</span>
    </span>
  </header>
{/snippet}
{#snippet pageFoot(key: SheetKey)}
  <footer class="p-foot">
    <span class="p-brand">PLOTRA</span>
    <span class="p-note"></span>
    <span class="p-date">{today}</span>
    <span class="p-page">{pageNo(key)} / {pages.length}</span>
  </footer>
{/snippet}
{#snippet suitHead(key: SuitKey)}
  <header class="p-head s-head">
    <span class="p-no">{String(pageNo(key)).padStart(2, '0')}</span>
    <div class="s-titles">
      <!-- Titel einzeilig und in einer Größe (Nutzer 03.12.2026): Blattname als Titel, die Aussage als Zeile darunter -->
      <h2 title={suitKicker(key)}>{suitKicker(key)}</h2>
      <p class="s-aussage" data-testid="report-suitability-headline">{suitHeadline(key)}</p>
    </div>
    <span class="p-proj">
      <strong>{headTitle}</strong>
      <span>{headSub}</span>
    </span>
  </header>
{/snippet}
{#snippet statementHead(key: SheetKey, kicker: string, headline: string)}
  <header class="p-head s-head">
    <span class="p-no">{String(pageNo(key)).padStart(2, '0')}</span>
    <div class="s-titles">
      <h2 title={kicker}>{kicker}</h2>
      <p class="s-aussage" data-testid="report-statement-headline">{headline}</p>
    </div>
    <span class="p-proj">
      <strong>{headTitle}</strong>
      <span>{headSub}</span>
    </span>
  </header>
{/snippet}
{#snippet densFig(label: string, value: string | null, unit: string, sub: string)}
  <div class="dn-fig" class:missing={value === null}>
    <span class="s-label">{label}</span>
    <span class="dn-v">{value ?? '–'}{#if value !== null && unit}<small>{unit}</small>{/if}</span>
    <small class="dn-sub">{sub}</small>
  </div>
{/snippet}
{#snippet densScale(label: string, value: number | null, max: number, digits: number, ticks: { v: number; label: string }[], bands?: { min: number; max: number; label: string; on: boolean }[])}
  <div class="dn-scale">
    <div class="dn-sh"><span class="s-label">{label}</span><b class="num">{value === null ? '–' : formatNumber(value, digits)}</b></div>
    <div class="dn-track">
      {#each bands ?? [] as b (b.label)}
        <i class="dn-band" class:on={b.on} style:left="{scalePos(b.min, max) * 100}%" style:width="{(scalePos(b.max, max) - scalePos(b.min, max)) * 100}%"></i>
      {/each}
      {#each ticks as tk (tk.v)}<i class="dn-tick" style:left="calc({scalePos(tk.v, max) * 100}% - {scalePos(tk.v, max) * 2}px)"></i>{/each}
      {#if value !== null}<i class="dn-mark" class:over={value > max} style:left="{scalePos(value, max) * 100}%"></i>{/if}
    </div>
    {#if ticks.length}
      <div class="dn-labels">
        {#each ticks as tk (tk.v)}
          {@const p = scalePos(tk.v, max)}
          <!-- Beschriftung am Rand nach innen ausgerichtet, damit sie nicht über die Leiste hinausragt -->
          <span class="dn-tl" class:end={p > 0.92} class:start={p < 0.08} style:left="{p * 100}%">{tk.label}</span>
        {/each}
      </div>
    {/if}
    {#if bands?.length}
      <ul class="dn-legend">
        {#each bands as b (b.label)}
          <li class:on={b.on}><i></i><span>{b.label}</span><small class="num">{formatNumber(b.min, 0)}–{formatNumber(b.max, 0)}</small></li>
        {/each}
      </ul>
    {/if}
  </div>
{/snippet}
{#snippet suitFoot(key: SuitKey)}
  <footer class="p-foot s-foot">
    <span class="p-brand">PLOTRA</span>
    <span class="p-note s-credits"></span>
    <span class="p-date">{today}</span>
    <span class="p-page">{pageNo(key)} / {pages.length}</span>
  </footer>
{/snippet}
{#snippet planLegendRow(legend: { label: string; fill: string }[], column = false)}
  <ul class="pl-legend" class:column>
    {#each legend as l (l.label)}<li><i style:background={l.fill}></i>{t(l.label)}</li>{/each}
    <li><i class="core"></i>{t('Stairs and lift')}</li>
  </ul>
{/snippet}
{#snippet planControls()}
  <!-- Einstellungen der Grundrissblätter, nur am Bildschirm: Layout für alle, Detaillierung und Farben je Grundriss -->
  <div class="pl-ctl no-print" data-testid="report-plan-settings">
    <div class="pl-row">
      <span class="pl-l">{t('Per sheet')}</span>
      <SegmentedControl
        label={t('Floor plans per sheet')}
        value={String(planCfg.perSheet)}
        onchange={(v) => setPlanCfg({ perSheet: Number(v) as PlansPerSheet })}
        options={PER_SHEET.map((n) => ({ value: String(n), label: String(n) }))}
      />
    </div>
    <ul class="pl-list" aria-label={t('Floor plans')}>
      {#each planEntries as e (e.key)}
        {@const on = planChosen.some((x) => x.key === e.key)}
        {@const lk = lookOf(e)}
        <li class:on>
          <label class="pl-pick"><input type="checkbox" checked={on} onchange={() => togglePlanPick(e.key)} />{e.label}</label>
          {#if on}
            <select aria-label={t('Detail')} value={lk.detail} onchange={(ev) => setLook(e, { detail: (ev.currentTarget as HTMLSelectElement).value as PlanDetail })}>
              <option value="schematic">{t('Schematic')}</option>
              <option value="detailed">{t('Detailed')}</option>
              <option value="furnished">{t('Furnished')}</option>
            </select>
            <select aria-label={t('Colours')} value={lk.colors} onchange={(ev) => setLook(e, { colors: (ev.currentTarget as HTMLSelectElement).value as PlanColors })}>
              <option value="none">{t('No colours')}</option>
              <option value="units">{t('Apartment size')}</option>
              <option value="rooms">{t('Room type')}</option>
            </select>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/snippet}
{#snippet figure(icon: string, label: string, value: string, unit?: string)}
  <div class="fig">
    <span class="fig-l"><Icon name={icon} size={18} />{label}</span>
    <span class="fig-v">{value}{#if unit}<small>{unit}</small>{/if}</span>
  </div>
{/snippet}

{#if open}
  <div class="report" role="dialog" aria-modal="true" aria-label={t('Presentation sheets')}>
    <header class="bar">
      <IconButton icon="arrow-left" label={t('Back to the model')} placement="bottom" onclick={() => (open = false)} />
      <span class="bar-title"><Icon name="layout" size={18} />{t('Presentation sheets')}</span>
      <!-- Berichtsvorlage des Projektmodus; „zurücksetzen“ nur, wenn die Auswahl abweicht -->
      <span class="tpl" data-testid="report-template">
        {t('Template')}: <strong>{tpl.name()}</strong>
        {#if offTemplate}<span aria-hidden="true">·</span><button class="tpl-reset" onclick={resetTemplate} title={t('Restore the sheets and order of the template')}>{t('reset')}</button>{/if}
        {#if bpRows.length > 0 && !isDecisionPaper}<span aria-hidden="true">·</span><button class="tpl-reset" data-testid="report-decision-paper" onclick={decisionPaper} title={t('Only the sheets for the request for consent: overview, visualisation, deviations, neighbourhood, public concerns, setback areas')}>{t('Decision paper')}</button>{/if}
      </span>
      <div class="picks" role="group" aria-label={t('Sheets')}>
        {#each ordered.filter((x) => !x.parent) as s (s.key)}
          <button
            class="pick"
            class:on={s.available && isChosen(s.key)}
            disabled={!s.available}
            aria-pressed={s.available && isChosen(s.key)}
            title={s.available ? s.title : t('{sheet}: nothing to show yet', { sheet: s.title })}
            class:compact={isMapKey(s.key)}
            onclick={() => toggleSheet(s.key)}
          >
            <Icon name={s.icon} size={16} /><span>{s.title}</span>
          </button>
        {/each}
      </div>
      <span class="spacer"></span>
      <SegmentedControl
        label={t('Paper size')}
        value={$format}
        onchange={(v) => format.set(v)}
        options={[
          { value: 'a3', label: 'A3' },
          { value: 'a4', label: 'A4' }
        ]}
      />
      <Button variant="secondary" icon="download" onclick={onExport}>{t('More formats')}</Button>
      <Button variant="primary" icon="print" disabled={!pages.length} onclick={print}>{t('PDF / Print')}</Button>
    </header>

    <div class="stage hk-scroll" bind:clientWidth={stageW}>
      {#if !pages.length}
        <p class="none">{t('Choose at least one sheet.')}</p>
      {/if}
      <div class="pages" bind:this={pagesEl} style:--k={scale}>
        {#each pages as pg (pg.key)}
          <div class="page-slot">
            {#if pg.key === 'cover'}
              <article class="page cover" class:light={coverLight} data-theme="light" aria-label={pg.title} style="--cv-bg: {coverBg}; --cv-ink: {coverInk}">
                <!-- Nutzer 27.11.2026: Lageplan im Hintergrund schwächer, damit Titel und Texte lesbar bleiben -->
                <svg class="cv-plan" viewBox="0 0 {PAGE_W} 990" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
                  <rect width={PAGE_W} height="990" fill={coverBg} />
                  <g opacity="0.35">{@html coverSvg}</g>
                </svg>
                <label class="cv-btn cv-color no-print" title={t('Background colour')}><span>{t('Background colour')}</span><input type="color" value={coverBg} onchange={(e) => setCover({ bg: (e.currentTarget as HTMLInputElement).value })} /></label>
                {#snippet logo(which: 'clientLogo' | 'authorLogo', field: 'client' | 'author', ph: string)}
                  <div class="cv-logo cv-{field}">
                    {#if cover[which]}
                      <img src={cover[which]} alt={coverText(field) || ph} />
                    {:else}
                      <div class="cv-edit cv-{field}-t" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={ph} data-ph={ph} onblur={(e) => editCover(field, e)} use:coverField={coverText(field)}></div>
                    {/if}
                    <span class="cv-tools no-print">
                      <label class="cv-btn"><Icon name="upload" size={14} /><span>{t('Logo')}</span><input type="file" accept="image/png,image/svg+xml,image/jpeg,image/webp" onchange={(e) => loadLogo(which, e)} /></label>
                      {#if cover[which]}<button type="button" class="cv-btn" onclick={() => setCover({ [which]: undefined })} aria-label={t('Remove logo')}><Icon name="trash" size={14} /></button>{/if}
                    </span>
                  </div>
                {/snippet}
                {@render logo('clientLogo', 'client', t('Client'))}
                <div class="cv-text">
                  <div class="cv-edit cv-kicker" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={t('Kicker')} data-ph={t('Kicker')} onblur={(e) => editCover('kicker', e)} use:coverField={coverText('kicker')}></div>
                  <div class="cv-edit cv-title" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={t('Title')} data-ph={t('Title')} onblur={(e) => editCover('title', e)} use:coverField={coverText('title')}></div>
                  <div class="cv-edit cv-sub" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={t('Subtitle')} data-ph={t('Subtitle')} onblur={(e) => editCover('subtitle', e)} use:coverField={coverText('subtitle')}></div>
                  <div class="cv-edit cv-sub" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={t('Place')} data-ph={t('Place')} onblur={(e) => editCover('place', e)} use:coverField={coverText('place')}></div>
                  <div class="cv-edit cv-date" contenteditable="plaintext-only" role="textbox" tabindex="0" aria-label={t('Date')} data-ph={t('Date')} onblur={(e) => editCover('date', e)} use:coverField={coverText('date')}></div>
                </div>
                {@render logo('authorLogo', 'author', t('Author'))}
                <span class="cv-brand">PLOTRA</span>
                <p class="cv-hint no-print">{t('Click a text to edit it.')}</p>
              </article>
            {:else if pg.map && isMapKey(pg.key)}
              <!-- Planblatt des Standort-Tools: dasselbe SVG wie „SVG herunterladen“, mit Seitenzahl -->
              {@const sheetSvg = mapSheetSvg(pg.map, pg.key)}
              <article class="page sheet-page" data-theme="light" aria-label={pg.title} data-testid="report-site-map">
                {#if sheetSvg}{@html sheetSvg}{:else}<p class="hint sheet-wait">{t('Drawing the plan…')}</p>{/if}
              </article>
            {:else}
            <!-- Blätter sind Papier: auch im dunklen Modus hell, ebenso im Druck (data-theme wandert mit der Kopie) -->
            <article class="page" data-theme="light" aria-label={pg.title}>
              {#if isSuit(pg.key)}{@render suitHead(pg.key)}{:else if pg.key === 'density'}{@render statementHead(pg.key, t('Density and open space'), densHead)}{:else if pg.key === 'bplan'}{@render statementHead(pg.key, t('Decision paper'), bpHead)}{:else if pg.key === 'setbacks'}{@render statementHead(pg.key, t('Setback areas'), sbHead)}{:else if pg.key === 'highrise'}{@render statementHead(pg.key, t('High-rise'), highRiseHead)}{:else if pg.key === 'sun'}{@render statementHead(pg.key, t('Sun study'), studyHeadline(study?.rating ?? null, study?.figures ?? null))}{:else if pg.key === 'solar'}{@render statementHead(pg.key, t('Solar'), solarHead)}{:else if pg.key === 'sun-maps'}{@render pageHead(pg.key, `${t('Sun study')} · ${t('Sunlight hours and sky component')}`)}{:else if facadeOf(pg.key)}{@render pageHead(pg.key, `${t('Facade elevations')} · ${objectLabel(facadeOf(pg.key)!.building)}`)}{:else if planOf(pg.key)?.length === 1}{@render pageHead(pg.key, `${t('Floor plan')} · ${planOf(pg.key)![0]!.label}`)}{:else if pg.key === 'plans'}{@render pageHead(pg.key, t('Floor plans'))}{:else}{@render pageHead(pg.key, pg.title)}{/if}

              {#if pg.key === 'site'}
                <div class="p-body site">
                  <div class="plan-col">
                    <div class="plan-frame">
                      {#if planSvg}{@html planSvg}{:else}<p class="hint">{t('Draw a site boundary or buildings to see the site plan.')}</p>{/if}
                    </div>
                    <ul class="legend">
                      {#each LEGEND as [k, l] (k)}
                        <li>
                          <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true">
                            {#if k === 'site'}<rect x="1.5" y="1.5" width="23" height="13" fill="none" stroke={PLAN_COLORS.site} stroke-width="2" stroke-dasharray="8 3 2 3" />
                            {:else if k === 'zone'}<rect x="1.5" y="1.5" width="23" height="13" fill={PLAN_COLORS.zone} fill-opacity="0.07" stroke={PLAN_COLORS.zone} stroke-width="1.4" stroke-dasharray="4 3" />
                            {:else if k === 'building'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.building} stroke={PLAN_COLORS.buildingLine} stroke-width="1.4" /><text x="13" y="11.5" font-size="9" font-weight="600" fill={PLAN_COLORS.ink} text-anchor="middle" font-family="Geist Variable, Geist, sans-serif">IV</text>
                            {:else if k === 'staffel'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.building} stroke={PLAN_COLORS.buildingLine} stroke-width="1.4" /><rect x="5" y="4" width="16" height="8" fill="none" stroke={PLAN_COLORS.buildingLine} stroke-width="0.8" stroke-dasharray="2 1.5" />
                            {:else if k === 'parking'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.parking} stroke={PLAN_COLORS.parkingLine} stroke-width="1" />
                            {:else if k === 'context'}<rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.context} stroke={PLAN_COLORS.contextLine} stroke-width="1" />
                            {:else}<rect x="0" y="0" width="26" height="16" fill={PLAN_COLORS[k]} />{/if}
                          </svg>{l}
                        </li>
                      {/each}
                    </ul>
                  </div>
                  <div class="side">
                    {#if A.siteArea === undefined}
                      <p class="hint">{t('Draw a site boundary to see the ratios and the use of the plot.')}</p>
                    {:else}
                      <div class="hero">
                        <span class="hero-l"><Icon name="zone-site" size={20} />{t('Site area')}</span>
                        <span class="hero-v">{n0(A.siteArea)}<small>m²</small></span>
                      </div>
                      <section class="blk">
                        <h3>{t('Density')}</h3>
                        <Meter icon="floors" label={T.far} description={t('Floor area ratio: gross floor area / site area.')} value={R.floorAreaRatio} max={farMax} target={report.targets?.far} />
                        <Meter icon="zone-site" label={T.scr} description={t('Site coverage ratio: built-up area / site area.')} value={R.siteCoverageRatio} max={scrMax} range={report.targets ? [report.targets.scrMin, report.targets.scrMax] : undefined} />
                      </section>
                      <section class="blk">
                        <h3>{t('Use of the plot')}</h3>
                        <SegmentBar segments={report.site.segments} label={t('Use of the plot')} height={26} />
                        {#if A.undergroundParkingArea}<p class="hint small">{t('Underground garage {a} m²: the area above stays open space (measured above ground) and counts towards GRZ II (§ 19 (4) BauNVO).', { a: n0(A.undergroundParkingArea) })}</p>{/if}
                      </section>
                    {/if}
                    <section class="blk figs">
                      {@render figure('area', T.gfa, n0(A.grossFloorArea), 'm²')}
                      {@render figure('units', t('Apartments'), n0(Q.numberOfUnits))}
                      {@render figure('building', t('Buildings'), n0(Q.numberOfBuildings))}
                      {@render figure('car', t('Parking spots'), n0(Q.numberOfParkingSpots))}
                    </section>
                    {#if terrain}
                      <section class="blk terrain">
                        <h3>{t('Terrain')}</h3>
                        <div class="terrain-row">
                          <Glyph kind="slope" value={terrain.meanSlope} size={44} />
                          <dl>
                            <div><dt>{t('Elevation')}</dt><dd>{formatNumber(terrain.min, 1)} – {formatNumber(terrain.max, 1)} <small>m</small></dd></div>
                            <div><dt>{t('Height difference')}</dt><dd>{formatNumber(terrain.max - terrain.min, 1)} <small>m</small></dd></div>
                            <div><dt>{t('Mean slope')}</dt><dd>{formatNumber(terrain.meanSlope, 1)} <small>%</small></dd></div>
                          </dl>
                        </div>
                      </section>
                    {/if}
                  </div>
                </div>
              {:else if pg.key === 'areas'}
                <div class="p-body areas">
                  <div class="tiles">
                    <StatTile icon="area" label={T.gfa} title={t('Gross floor area')} value={n0(A.grossFloorArea)} unit="m²" sub={t('{n} buildings · avg. {f} floors', { n: Q.numberOfBuildings, f: formatNumber(Q.averageFloors, 1) })} />
                    <StatTile icon="layout" label={T.nia} title={t('Net internal area')} value={n0(A.netInternalArea)} unit="m²" sub={R.niaGfaRatio === undefined ? undefined : t('{pct} of the {term}', { pct: `${pct(R.niaGfaRatio)} %`, term: T.gfa })} />
                    <StatTile icon="units" label={t('Apartments')} value={n0(Q.numberOfUnits)} sub={Q.numberOfUnits ? t('avg. {a} m²', { a: n0(A.averageUnitSize) }) : undefined} />
                    <StatTile icon="car" label={t('Parking spots')} value={n0(Q.numberOfParkingSpots)} sub={R.parkingPerApartment === undefined ? undefined : t('{r} per apartment', { r: formatNumber(R.parkingPerApartment, 2) })} />
                  </div>
                  <div class="cols">
                    <div class="col">
                      <section class="blk">
                        <h3><Icon name="area" size={18} />{t('From gross to usable floor area')}</h3>
                        <RankBars rows={chain} label={t('From gross to usable floor area')} labelWidth="11rem" barHeight={16} />
                      </section>
                      {#if houses.rows.length > 1}
                        <section class="blk">
                          <h3><Icon name="building" size={18} />{t('{term} per building', { term: T.gfa })}</h3>
                          <RankBars rows={houses.rows} label={t('{term} per building', { term: T.gfa })} labelWidth="11rem" barHeight={12} />
                          {#if houses.more}<p class="hint small">{t('+ {n} smaller buildings', { n: houses.more })}</p>{/if}
                        </section>
                      {/if}
                      <!-- Kennwerte gestrichen (Bericht 17.12.2026): GFZ/GRZ auf dem Grundstücksblatt, die übrigen in den Kacheln oben -->
                    </div>
                    <div class="col">
                      <section class="blk">
                        <h3>
                          <Icon name="mix" size={18} />{t('Unit mix')}
                          {#if report.mix.total}<span class="aside">{t('{pct} % on target', { pct: pct(report.mix.compliance) })}</span>{/if}
                        </h3>
                        {#if !report.mix.total}
                          <p class="hint small">{t('No apartments yet.')}</p>
                        {:else}
                          <RankBars rows={mixRows} label={t('Unit mix: actual share and target')} labelWidth="7rem" barHeight={24}>
                            {#snippet lead(r)}<span class="u-sw" style:background={r.color} aria-hidden="true"></span>{/snippet}
                          </RankBars>
                          <div class="key" aria-hidden="true">
                            <span><i class="k-bar"></i>{t('Actual')}</span>
                            <span><i class="k-mark"></i>{t('Target')}</span>
                            <span class="k-n">{t('Share · number')}</span>
                          </div>
                          {#if typeRows.length}
                            <table class="tbl mixtbl">
                              <thead>
                                <tr><th>{t('Type')}</th><th class="r">{t('Number')}</th><th class="r">{t('Share')}</th><th class="r">{t('avg. m²')}</th><th class="r">{t('Total m²')}</th></tr>
                              </thead>
                              <tbody>
                                {#each typeRows as r (r.type)}
                                  <tr>
                                    <td><span class="ty"><i class="sw" style:background={unitTypeColor(r.type, order)}></i>{t(r.type)}</span></td>
                                    <td class="r">{r.n}</td>
                                    <td class="r">{pct(r.share)} %</td>
                                    <td class="r">{formatNumber(r.avg, 1)}</td>
                                    <td class="r">{n0(r.sum)}</td>
                                  </tr>
                                {/each}
                              </tbody>
                            </table>
                          {/if}
                        {/if}
                      </section>
                      <section class="blk">
                        <h3><Icon name="car" size={18} />{t('Parking')}</h3>
                        <Meter label={t('Parking spots')} value={parking.spots} max={parking.max} decimals={0} target={parking.required} targetLabel={t('Demand')} />
                      </section>
                    </div>
                  </div>
                </div>
              {:else if pg.key === 'view'}
                <div class="p-body view">
                  {#if viewItems.length}
                    <div class="renders n{viewItems.length}">
                      {#each viewItems as v, i (v.key)}
                        <figure class="shot r{i}">{#if v.src}<img src={v.src} alt={v.label} />{:else}<p class="hint">{t('Drawing the plan…')}</p>{/if}</figure>
                      {/each}
                    </div>
                  {:else}
                    <div class="shot"><p class="hint">{t('The view of the 3D model could not be captured.')}</p></div>
                  {/if}
                  <!-- Bildauswahl nur am Bildschirm (no-print), höchstens drei -->
                  <div class="vp no-print" role="group" aria-label={t('Choose images (up to three)')}>
                    <span class="vp-l">{t('Choose images (up to three)')}</span>
                    {#each viewOptions as o (o.key)}
                      {@const on = viewItems.some((x) => x.key === o.key)}
                      <button type="button" class="vp-o" class:on aria-pressed={on} title={o.label} onclick={() => toggleViewPick(o.key)}>
                        {#if o.thumb}<img src={o.thumb} alt="" />{:else}<Icon name="cube" size={18} />{/if}
                        <span>{o.label}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {:else if planOf(pg.key)}
                {@const list = planOf(pg.key)!}
                {@const legend = sheetLegend(list.map((e) => ({ items: e.items, colors: lookOf(e).colors })), planUnitColor, order)}
                {#if list.length > 1}
                  <!-- mehrere Grundrisse je Blatt (Layout), jeder in seiner Detaillierung und seinen Farben -->
                  <div class="p-body plans-schema" data-testid="report-plans-grid">
                    <div class="ps-grid" style:--cols={sheetCols(list.length)}>
                      {#each list as e (e.key)}
                        {@const lk = lookOf(e)}
                        <figure class="ps-cell">
                          <div class="ps-fig">
                            {#if e.items.length}
                              <DetailedPlanFigure building={e.b} items={e.items} {order} title={e.label} colors={lk.colors} furniture={lk.detail === 'furnished'} labels={labelsOf(lk)} compact />
                            {:else if e.floors[0]! >= 0}
                              <FloorPlanFigure building={e.b} floor={e.floors[0]!} {order} rooms={lk.detail !== 'schematic'} title={e.label} />
                            {/if}
                          </div>
                          <figcaption>{e.label}</figcaption>
                        </figure>
                      {/each}
                    </div>
                    {@render planLegendRow(legend)}
                    {#if pg.key === 'plans'}{@render planControls()}{/if}
                  </div>
                {:else}
                  {@const e = list[0]!}
                  {@const lk = lookOf(e)}
                  {@const units = unitSummary(e.items, order)}
                  <div class="p-body plans">
                    <div class="fp-frame">
                      {#if e.items.length}
                        <DetailedPlanFigure building={e.b} items={e.items} {order} title={`${objectLabel(e.b)}, ${e.label}`} colors={lk.colors} furniture={lk.detail === 'furnished'} labels={labelsOf(lk)} compact={lk.detail === 'schematic'} />
                      {:else if e.floors[0]! >= 0}
                        <FloorPlanFigure building={e.b} floor={e.floors[0]!} {order} rooms={lk.detail !== 'schematic'} title={`${objectLabel(e.b)}, ${e.label}`} />
                      {/if}
                    </div>
                    <div class="side">
                      <div class="hero">
                        <span class="hero-l"><Icon name="building" size={20} />{objectLabel(e.b)}</span>
                        <span class="hero-v sm">{e.label.split(' · ').slice(-1)[0]}</span>
                        {#if e.floors.length > 1}<span class="hero-l">{t('{n} storeys with this plan', { n: e.floors.length })}</span>{/if}
                      </div>
                      {#if units.length}
                        <section class="blk">
                          <h3>{e.floors.length > 1 ? t('Apartments per storey') : t('Apartments on this floor')}</h3>
                          <table class="tbl">
                            <thead>
                              <tr><th>{t('Type')}</th><th class="r">{t('Number')}</th><th class="r">{t('avg. m²')}</th><th class="r">{t('Total m²')}</th></tr>
                            </thead>
                            <tbody>
                              {#each units as r (r.type)}
                                <tr>
                                  <td><span class="ty">{#if lk.colors === 'units'}<span class="u-sw" style:background={planUnitColor(r.type)} aria-hidden="true"></span>{/if}{t(r.type)}</span></td>
                                  <td class="r">{r.n}</td>
                                  <td class="r">{formatNumber(r.sum / r.n, 1)}</td>
                                  <td class="r">{n0(r.sum)}</td>
                                </tr>
                              {/each}
                            </tbody>
                            <tfoot>
                              <tr><td>{t('Total')}</td><td class="r">{units.reduce((x, r) => x + r.n, 0)}</td><td class="r"></td><td class="r">{n0(units.reduce((x, r) => x + r.sum, 0))}</td></tr>
                            </tfoot>
                          </table>
                        </section>
                      {/if}
                      {#if lk.colors === 'rooms' && legend.length}
                        <section class="blk">
                          <h3>{t('Room types')}</h3>
                          {@render planLegendRow(legend, true)}
                        </section>
                      {/if}
                      {#if pg.key === 'plans'}{@render planControls()}{/if}
                    </div>
                  </div>
                {/if}
              {:else if pg.key === 'location' && site}
                <div class="p-body loc loc-compact" data-testid="report-location">
                  <!-- Kennzahlen auf einen Blick; die Pläne der Ansichten folgen als eigene Blätter -->
                  <div class="strip loc-strip">
                    {@render figure('walk', t('Nearest stop'), nearestStopWalk ? `${nearestStopWalk.min} min` : '–', nearestStopWalk ? t('on foot') : undefined)}
                    {@render figure('target', t('Land value'), site.landValues?.current ? formatNumber(site.landValues.current.value, 0) : '–', site.landValues?.current ? '€/m²' : undefined)}
                    {@render figure('users', t('Residents within 1 km'), siteNum(site.demography?.km.population))}
                    {@render figure('zone-site', t('Planning'), site.planning ? SITE_PARAGRAPH[site.planning.hint.paragraph] : '–')}
                    {@render figure('tree', t('Green share'), siteMapReady && siteMap.map ? sitePct(siteMap.map.layers.greenShare500) : sitePct(site.accessibility?.greenShare300), siteMapReady ? '500 m' : '300 m')}
                  </div>
                  <div class="loc-row">
                  <section class="loc-main">
                    <h3><Icon name="walk" size={18} />{t('Accessibility')}<span class="aside">{walkByCategory.size ? t('On foot along the path network; otherwise straight line') : t('Straight-line distance from the centre of the site')}</span></h3>
                    {#if site.accessibility}
                      <!-- zwei Spalten, damit alle Themen auf das Blatt passen; der Name des nächsten Ziels steht als zweite Zeile -->
                      <div class="loc-tbls">
                        {#each [POI_GROUPS.slice(0, 2), POI_GROUPS.slice(2)] as half, hi (hi)}
                          <table class="tbl loc-tbl">
                            <thead><tr><th>{t('Destination')}</th><th class="r">{t('Distance')}</th><th class="mb-h">{t('5 · 10 · 15 min')}</th></tr></thead>
                            <tbody>
                              {#each half as g (g)}
                                <tr class="grp-row"><td colspan="3"><i style:background={MAP_GROUP_COLOR[g]}></i>{groupLabel(g)}</td></tr>
                                {#each site.accessibility.topics.filter((x) => x.group === g) as tp (tp.category)}
                                  {@const row = nearestRow(tp)}
                                  <tr>
                                    <td>{categoryLabel(tp.category)}{#if row.name}<span class="nm">{row.name}</span>{/if}</td>
                                    <td class="r">{row.value}</td>
                                    <td class="mb">
                                      {#if row.minutes !== null}<span class="mbar" class:far={row.minutes > 15} style:--w="{Math.min(1, row.minutes / LOC_MIN_MAX) * 100}%" style:--c={MAP_GROUP_COLOR[g]}></span>{/if}
                                    </td>
                                  </tr>
                                {/each}
                              {/each}
                            </tbody>
                          </table>
                        {/each}
                      </div>
                      {#if site.accessibility.greenShare300 !== undefined}<p class="hint small">{t('Green and wooded area within 300 m')}: {sitePct(site.accessibility.greenShare300)}</p>{/if}
                    {:else}
                      <p class="hint small">{t('Accessibility data could not be loaded.')}</p>
                    {/if}
                  </section>
                  <div class="side">
                    <section class="blk">
                      <h3>{t('Land value')}</h3>
                      {#if site.landValues?.current}
                        <p class="hint small">{[site.landValues.current.use, site.landValues.current.development, site.landValues.current.wgfz ? `WGFZ ${site.landValues.current.wgfz}` : '', site.landValues.current.stand ? t('Reference date {date}', { date: site.landValues.current.stand }) : ''].filter(Boolean).join(' · ')}</p>
                        {#if site.landValues.manual}<p class="hint small">{[t('Own entry'), site.landValues.manual.source].filter(Boolean).join(': ')}</p>{/if}
                        {#if siteSpark}
                          <svg viewBox="0 0 {siteSpark.W} {siteSpark.H}" width="100%" height={siteSpark.H} role="img" aria-label={t('Land value history')}>
                            <path d={siteSpark.path} fill="none" stroke="var(--v-500)" stroke-width="2" />
                            {#each siteSpark.pts as p (p.year)}
                              <circle cx={p.x} cy={p.y} r="3.5" fill={PAL.white} stroke="var(--v-500)" stroke-width="2" />
                              <text x={p.x} y={p.y - 8} text-anchor="middle" font-size="11" fill="var(--tinte-2)">{formatNumber(p.value, 0)}</text>
                              <text x={p.x} y={siteSpark.H - 1} text-anchor="middle" font-size="10" fill="var(--ui-text-3)">{p.year}</text>
                            {/each}
                          </svg>
                          {#if site.landValues.changePa !== undefined}<p class="hint small">{t('Average change')}: {site.landValues.changePa >= 0 ? '+' : '−'}{formatNumber(Math.abs(site.landValues.changePa) * 100, 1)}&nbsp;%&nbsp;p.&nbsp;a.</p>{/if}
                        {/if}
                      {:else}
                        <p class="hint small">{site.landValues?.unavailable ? t('No official land value service for this state.') : t('No land value zone at the site.')}</p>
                      {/if}
                    </section>
                    {#if site.demography}
                      <section class="blk">
                        <h3>{t('Population & housing')}<span class="aside">{t('Census 2022')}</span></h3>
                        <table class="tbl loc-tbl">
                          <thead><tr><th></th><th class="r">{t('Cell 100 m')}</th><th class="r">{t('Quarter 1 km')}</th></tr></thead>
                          <tbody>
                            <tr><td>{t('Residents')}</td><td class="r">{siteNum(site.demography.cell.population)}</td><td class="r">{siteNum(site.demography.km.population)}</td></tr>
                            <tr><td>{t('Net cold rent')}</td><td class="r">{siteNum(site.demography.cell.rentPerSqm, 2, ' €/m²')}</td><td class="r">{siteNum(site.demography.km.rentPerSqm, 2, ' €/m²')}</td></tr>
                            <tr><td>{t('Mean age')}</td><td class="r">{siteNum(site.demography.cell.meanAge, 1)}</td><td class="r">{siteNum(site.demography.km.meanAge, 1)}</td></tr>
                            <tr><td>{t('65 and older')}</td><td class="r">{sitePct(site.demography.cell.share65plus)}</td><td class="r">{sitePct(site.demography.km.share65plus)}</td></tr>
                            <tr><td>{t('Vacancy rate')}</td><td class="r">{sitePct(site.demography.cell.vacancy)}</td><td class="r">{sitePct(site.demography.km.vacancy)}</td></tr>
                          </tbody>
                        </table>
                      </section>
                    {/if}
                    {#if site.planning}
                      <section class="blk">
                        <h3>{t('Planning')}<span class="aside">{SITE_PARAGRAPH[site.planning.hint.paragraph]}</span></h3>
                        <p class="hint small">{site.planning.hint.reason}</p>
                        <ul class="env-list">
                          {#each site.planning.hits.slice(0, 6) as h, i (i)}<li><strong>{h.layerName}</strong> · {h.label}</li>{/each}
                          {#if !site.planning.hits.length}<li class="st">{t('No plan or protected area found at the site.')}</li>{/if}
                        </ul>
                      </section>
                    {/if}
                  </div>
                  </div>
                </div>
              {:else if pg.key === 'suitability' && suit && suitData}
                <!-- Blatt 1: Gesamtnote (oder Sperre), vier Teilnoten, drei Kernaussagen, Ausschlussgründe -->
                <div class="p-body s1" data-testid="report-suitability">
                  <section class="s1-score">
                    <div class="s1-total" class:blocked={suit.score === null}>
                      <span class="s-label">{t('Overall score')}</span>
                      {#if suit.score !== null}
                        <span class="s1-num"><b>{suit.score}</b><small>/ 100</small></span>
                      {:else}
                        <span class="s1-blocked">{blockText(suit.blocks)}</span>
                      {/if}
                      <span class="s1-meta">
                        <span>{t('Data basis')} <b>{suitPct(suit.dataBasis)}</b></span>
                        <!-- Stufe 5 (Entscheidung B): angepasste Gewichte sind auf dem Blatt gekennzeichnet -->
                        {#if suit.customWeights}<span class="s-pill" data-testid="report-suitability-custom">{t('adjusted weighting')}</span>{/if}
                      </span>
                    </div>
                    <div class="s1-areas">
                      {#each suit.subAreas as a (a.id)}
                        <div class="s1-area" class:prov={a.provisional}>
                          <span class="s1-an">{subAreaLabel(a.id)}{#if a.provisional}<small>{t('provisional')}</small>{/if}</span>
                          <b class="s1-as">{a.score ?? '–'}</b>
                          <span class="s-bar"><i style:width={suitBar(a)}></i></span>
                        </div>
                      {/each}
                    </div>
                  </section>
                  <section class="s1-side">
                    <ol class="s1-keys">
                      {#each suitKeys as k (k.kind)}
                        <li class="s1-key {k.kind}" class:problem={k.problem}>
                          <span class="s-label">{k.label}</span>
                          <strong>{k.text}</strong>
                          {#if k.value}<span class="s1-kv" class:num={/\d/.test(k.value)}>{k.value}</span>{/if}
                          <small>{k.note}</small>
                        </li>
                      {/each}
                    </ol>
                    <section class="s1-excl" class:has={suitFound.some((c) => !c.exclusion?.checked) || suitProblems.length > 0}>
                      <h3>{t('Exclusion reasons')}</h3>
                      <ul>
                        {#each suitProblems as i (i.id)}<li class="high"><strong>{checklistLabel(i.id)}</strong> – {t('problem in the site checklist')}</li>{/each}
                        {#each suitFound as c (c.id)}
                          <li class:high={!c.exclusion?.checked}><strong>{criterionLabel(c.id)}</strong>: {exclusionText(c)} – {c.exclusion?.checked ? t('checked') : t('not checked')}</li>
                        {/each}
                        {#each suitMissing as c (c.id)}<li>{t('{name} is missing', { name: missingInfoLabel(c.id) })} – {t('open')}</li>{/each}
                        {#each suitListBlocks as i (i.id)}<li>{checklistLabel(i.id)} – {t('open')}</li>{/each}
                        {#if !suitProblems.length && !suitFound.length && !suitMissing.length && !suitListBlocks.length}<li>{t('No exclusion reason found in the available data.')}</li>{/if}
                      </ul>
                    </section>
                  </section>
                </div>
              {:else if pg.key === 'suit-location' && suit}
                <!-- Blatt 2: kleiner Erreichbarkeitsplan, je Teilbereich die drei wichtigsten Kriterien -->
                <div class="p-body s2" data-testid="report-suitability-location">
                  <section class="s2-map" style:width="{SUIT_MAP_W}px">
                    <div class="s2-frame">
                      {#if suitReach}{@html suitReach.svg}{:else}<p class="hint">{siteMapReady ? t('Drawing the plan…') : t('No location plan for this project yet.')}</p>{/if}
                    </div>
                    {#if suitReach}
                      <ul class="s2-legend">
                        {#each suitReach.legend as l (l.label)}
                          <li><i class="sym {l.sym}" style:--c={l.color}></i>{l.label}</li>
                        {/each}
                        {#if suitReach.scale}<li class="s2-scale">{suitReach.scale}</li>{/if}
                      </ul>
                    {/if}
                  </section>
                  <section class="s2-side">
                    {#each suitTop as x (x.a.id)}
                      <div class="s2-group">
                        <h3>{subAreaLabel(x.a.id)}<span class="s2-sub"><b>{x.a.score ?? '–'}</b> / 100</span></h3>
                        <ul class="s2-crits">
                          {#each x.crits as c (c.id)}
                            {@const d = c.sides ? t('loud side / quiet side') : criterionDetail(c)}
                            {@const v = criterionValue(c)}
                            <li>
                              <span class="s2-cn">{criterionLabel(c.id)}</span>
                              <span class="s2-cv" class:num={/\d/.test(v)}>{v}</span>
                              {#if d}<small>{d}</small>{/if}
                            </li>
                          {/each}
                          {#if !x.crits.length}<li class="hint">{t('No data yet.')}</li>{/if}
                        </ul>
                      </div>
                    {/each}
                  </section>
                </div>
              {:else if pg.key === 'suit-risks' && suit && suitData}
                <!-- Blatt 3: Risiken mit Status, Planungsrecht in einem Satz, Mietvergleich -->
                <div class="p-body s3" data-testid="report-suitability-risks">
                  <section class="s3-risks">
                    <h3>{subAreaLabel('risks')}</h3>
                    <ul class="s3-list">
                      {#each suitRisks.filter((r) => r.status !== 'ok') as r (r.c.id)}
                        <li class="s3-row {r.status}" class:excl={r.exclusion && r.status === 'found'}>
                          <span class="s3-name">{criterionLabel(r.c.id)}</span>
                          <span class="s3-st">{riskStatusLabel(r.status, !!r.c.exclusion)}</span>
                          {#if r.text}<small>{r.text}</small>{/if}
                        </li>
                      {/each}
                    </ul>
                    <!-- ohne Befund in einer Zeile statt je einer Zeile „kein Treffer“ (Bericht 17.12.2026: weniger Text) -->
                    {#if suitRisks.some((r) => r.status === 'ok')}
                      <p class="s3-clear">
                        <strong>{riskStatusLabel('ok')}</strong>
                        {suitRisks.filter((r) => r.status === 'ok').map((r) => criterionLabel(r.c.id)).join(' · ')}
                      </p>
                    {/if}
                    <p class="s3-check">
                      <strong>{t('Site checklist')}</strong>
                      {t('{n} checked, {m} open', { n: suitCounts.checked, m: suitCounts.open })}{#if suitCounts.problem} · <span class="s3-problem">{t('{n} with a problem', { n: suitCounts.problem })}</span>{/if}
                    </p>
                  </section>
                  <section class="s3-side">
                    <div class="s3-block">
                      <h3>{subAreaLabel('planning')}</h3>
                      <p class="s3-sentence">{suitPlanning || t('No planning law information yet.')}</p>
                    </div>
                    <div class="s3-block" data-testid="report-suitability-market">
                      <h3>{t('Market')}<span class="aside">{t('figures without score')}</span></h3>
                      {#if suitRent}
                        {@const max = barMax(suitRent.bars)}
                        <p class="s-label">{marketLabel('rent')} · {marketUnit(suitRent.figure)}</p>
                        <ul class="s3-bars">
                          {#each suitRent.bars as b (b.level)}
                            <li class={b.level}><span>{b.label}</span><span class="s-bar"><i style:width="{(b.value / max) * 100}%"></i></span><b>{marketPlain(suitRent.figure, b.value)}</b></li>
                          {/each}
                        </ul>
                      {/if}
                      {#if suitVacancy}
                        {@const max = barMax(suitVacancy.bars)}
                        <p class="s-label">{marketLabel('vacancy')} · {marketUnit(suitVacancy.figure)}</p>
                        <ul class="s3-bars">
                          {#each suitVacancy.bars as b (b.level)}
                            <li class={b.level}><span>{b.label}</span><span class="s-bar"><i style:width="{(b.value / max) * 100}%"></i></span><b>{marketPlain(suitVacancy.figure, b.value)}</b></li>
                          {/each}
                        </ul>
                      {/if}
                      {#if suitOffer}
                        <p class="s3-offer">{suitOfferText}</p>
                      {/if}
                      {#if !suitRent && !suitVacancy}<p class="hint">{t('No market figures for this site.')}</p>{/if}
                    </div>
                  </section>
                </div>
              {:else if pg.key === 'suit-annex' && suit}
                <!-- Anhang auf einem Blatt (Bericht 17.12.2026): Kriterien als Punktebalken je Teilbereich, darunter Prüfliste,
                     Ausschlussgründe und Quellen. Markt und Gewichte stehen schon auf den Eignungsblättern und im Steckbrief. -->
                <div class="p-body sa1" data-testid="report-suitability-annex">
                  <div class="sa1-crit">
                    {#each suitCols as col, ci (ci)}
                      <div class="sa1-col">
                        {#each col as a (a.id)}
                          <section class="sa1-grp">
                            <h3>{subAreaLabel(a.id)}<span class="aside">{a.score === null ? '–' : formatNumber(a.score, 0)}<small> / 100</small> · {t('weight {n}', { n: a.weight })}</span></h3>
                            <ul>
                              {#each a.criteria as c (c.id)}
                                <li class:none={c.score === null} class:excl={c.exclusion?.kind === 'found' && !c.exclusion.checked}>
                                  <span class="sa1-n">{criterionLabel(c.id)}</span>
                                  <span class="sa1-v">{criterionValue(c)}</span>
                                  <span class="sa1-b" title={suitPts(c)}><i style:width={c.points !== null && c.maxPoints ? `${Math.max(0, Math.min(1, c.points / c.maxPoints)) * 100}%` : '0%'}></i></span>
                                </li>
                              {/each}
                            </ul>
                          </section>
                        {/each}
                      </div>
                    {/each}
                  </div>
                  <div class="sa1-foot">
                    <section>
                      <h3>{t('Site checklist')}<span class="aside">{t('{n} checked, {m} open', { n: suitCounts.checked, m: suitCounts.open })}</span></h3>
                      <ul class="sa1-chips">
                        {#each suitList as i (i.id)}<li class={i.status}>{checklistLabel(i.id)}</li>{/each}
                      </ul>
                      {#if suitFound.length}
                        <p class="sa1-excl">
                          {#each suitFound as c, k (c.id)}{k ? ' · ' : ''}<strong>{criterionLabel(c.id)}</strong> {exclusionText(c)} – {suitChecked(c)}{/each}
                        </p>
                      {/if}
                    </section>
                    <section>
                      <h3>{t('Sources and licences')}</h3>
                      <ol class="sa1-src">
                        {#each suitAnnexSources as s (s.name)}<li><strong>{s.name}</strong>{#if s.detail} {s.detail.replace(/\s*·?\s*https?:\/\/\S+/g, '')}{/if}</li>{/each}
                      </ol>
                    </section>
                  </div>
                </div>
              {:else if pg.key === 'setbacks'}
                <!-- Abstandsflächen: Lageplan mit den Flächen und Verstößen, kurze Tabelle mit Regel und Zahlen -->
                <div class="p-body sb" data-testid="report-setbacks">
                  <div class="plan-col">
                    <div class="plan-frame sb-frame">
                      {#if sbSvg}{@html sbSvg}{:else}<p class="hint">{t('Draw a site boundary or buildings to see the site plan.')}</p>{/if}
                    </div>
                    <ul class="legend">
                      <li><svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><defs><pattern id="sb-lg-h" patternUnits="userSpaceOnUse" width="4" height="4" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke={SETBACK_COLORS.free} stroke-opacity="0.6" stroke-width="1" /></pattern></defs><rect x="1" y="1" width="24" height="14" fill="url(#sb-lg-h)" stroke={SETBACK_COLORS.free} stroke-width="1" /></svg>{t('Setback area')}</li>
                      {#if sbSum?.contextAreas}<li><svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><rect x="1" y="1" width="24" height="14" fill="none" stroke={SETBACK_COLORS.existing} stroke-width="1.2" stroke-dasharray="3 2" /></svg>{t('Setback area of neighbouring buildings')}</li>{/if}
                      {#if sbSum?.streetNotes}<li><svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><rect x="1" y="1" width="24" height="14" fill="none" stroke={SETBACK_COLORS.street} stroke-width="1.4" stroke-dasharray="3 2" /></svg>{t('Note: past the street middle')}</li>{/if}
                      <li><svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><rect x="1" y="1" width="24" height="14" fill={SETBACK_COLORS.conflict} fill-opacity="0.38" stroke={SETBACK_COLORS.conflict} stroke-width="1.6" /></svg>{t('Conflict: off the plot or overlapping')}</li>
                      <li><svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true"><rect x="1" y="1" width="24" height="14" fill={PLAN_COLORS.building} stroke={PLAN_COLORS.buildingLine} stroke-width="1.4" /></svg>{t('Building')}</li>
                    </ul>
                  </div>
                  <div class="side">
                    {#if !sbSum}
                      <p class="hint">{ws.setbacksLoading ? t('Checking…') : t('No buildings to check.')}</p>
                    {:else}
                      <div class="hero" class:sb-bad={sbSum.violations > 0}>
                        <span class="hero-l"><Icon name="ruler" size={20} />{t('Walls with a violation')}</span>
                        <span class="hero-v">{n0(sbSum.violations)}<small>/ {n0(sbSum.areas)}</small></span>
                      </div>
                      <section class="blk">
                        <h3>{t('Check')}</h3>
                        <dl class="sb-kv">
                          <div><dt>{t('Setback areas (walls)')}</dt><dd class="num">{n0(sbSum.areas)}</dd></div>
                          {#if sbSum.violations}
                            <div class="sub"><dt>{t('off the plot')}</dt><dd class="num">{n0(sbSum.byIssue.plot)}</dd></div>
                            <div class="sub"><dt>{t('overlapping another area')}</dt><dd class="num">{n0(sbSum.byIssue.overlap)}</dd></div>
                            <div class="sub"><dt>{t('on another building')}</dt><dd class="num">{n0(sbSum.byIssue.building)}</dd></div>
                          {/if}
                          {#if sbSum.streetNotes}<div><dt>{t('Past the street middle (note)')}</dt><dd><span class="num">{n0(sbSum.streetNotes)}</span> · <span class="num">{n0(Math.round(sbSum.streetExcessArea))}</span> m²</dd></div>{/if}
                          <div><dt>{t('Conflict area')}</dt><dd><span class="num">{n0(Math.round(sbSum.conflictArea))}</span> m²</dd></div>
                          {#if sbSum.minDepthUsed !== null && sbSum.maxDepth !== null}<div><dt>{t('Depth of the areas')}</dt><dd><span class="num">{sbSum.minDepthUsed === sbSum.maxDepth ? formatNumber(sbSum.maxDepth, 1) : `${formatNumber(sbSum.minDepthUsed, 1)}–${formatNumber(sbSum.maxDepth, 1)}`}</span> m</dd></div>{/if}
                          <div><dt>{t('Neighbouring buildings')}</dt><dd>{sbSum.contextAreas === 1 ? t('1 area on the plot') : sbSum.contextAreas ? t('{n} areas on the plot', { n: n0(sbSum.contextAreas) }) : t('none on the plot')}</dd></div>
                        </dl>
                      </section>
                    {/if}
                    <section class="blk">
                      <h3>{t('Rule')}</h3>
                      <p class="sb-rule"><b>{formatNumber(sbSum?.factor ?? 0.4, 1)} H</b>, {t('at least')} <b>{formatNumber(sbSum?.minDepth ?? 3, 0)} m</b></p>
                    </section>
                  </div>
                </div>
              {:else if pg.key === 'density'}
                <!-- Dichte und Freiraum: acht Kennwerte, eine Grafik (Dichte gegen übliche Spannen und Orientierungswerte § 17 BauNVO) -->
                <div class="p-body dn" data-testid="report-density">
                  <section class="dn-figs">
                    {@render densFig(t('Units per hectare'), dens.unitsPerHa === null ? null : formatNumber(dens.unitsPerHa, 0), t('units/ha'), dens.ha === null ? t('needs a site boundary') : t('{n} units on {ha} ha', { n: formatNumber(dens.units, 0), ha: formatNumber(dens.ha, 2) }))}
                    {@render densFig(t('Residents per hectare'), dens.residentsPerHa === null ? null : formatNumber(dens.residentsPerHa, 0), t('res./ha'), t('estimated, ≈ {n} residents', { n: formatNumber(dens.residents, 0) }))}
                    {@render densFig(t('Open space'), dens.openShare === null ? null : pct(dens.openShare), '%', A.undergroundParkingArea ? t('unbuilt share above ground; underground garage {a} m² below counts towards GRZ II', { a: n0(A.undergroundParkingArea) }) : t('unbuilt share of the plot, without traffic and parking'))}
                    {@render densFig(t('Green share within 500 m'), dens.greenShare === null ? null : pct(dens.greenShare), '%', dens.greenShare === null ? densMissing : t('surroundings, from the suitability'))}
                    {@render densFig(t('Public transport'), dens.transitPerHour === null ? null : formatNumber(dens.transitPerHour, 0), t('dep./h'), dens.transitPerHour === null ? densMissing : t('departures in the 10-minute area, 7–9 am'))}
                    {@render densFig(t('Noise'), dens.noiseLden === null ? null : `${dens.noiseBelow ? '< ' : ''}${formatNumber(dens.noiseLden, 0)}`, 'dB', dens.noiseLden === null ? densMissing : t('Lden on the loud side'))}
                  </section>
                  <section class="dn-side">
                    <h3>{t('Density compared')}<span class="aside">{t('Guide values')}</span></h3>
                    {@render densScale(
                      t('Units per hectare'),
                      dens.unitsPerHa,
                      SCALE_MAX.unitsPerHa,
                      0,
                      [],
                      DENSITY_BANDS.map((b) => ({ min: b.min, max: b.max, label: bandLabel(b.id), on: b.id === densBand }))
                    )}
                    {@render densScale(T.far, dens.gfz, SCALE_MAX.gfz, 2, densTicks('gfz'))}
                    {@render densScale(T.scr, dens.grz, SCALE_MAX.grz, 2, densTicks('grz'))}
                    <p class="dn-fit">
                      {#if dens.grz === null && dens.gfz === null}{t('No ratios yet.')}
                      {:else if densFit}{t('Within the guide values for {area} (§ 17 BauNVO).', { area: densFit })}
                      {:else}{t('Above the guide values for core areas (MK, § 17 BauNVO).')}{/if}
                    </p>
                  </section>
                </div>
              {:else if pg.key === 'bplan'}
                <!-- Entscheidungsvorlage auf einem Blatt (Bericht 17.12.2026): links Abweichungen und Geschosse der Umgebung, rechts
                     Grundlage und Belange; Entwurf/Umgebung/Abstandsflächen als Kennzahl entfallen (stehen in Tabelle und eigenem Blatt) -->
                <div class="p-body dec" data-testid="report-decision">
                  <div class="dec-main">
                    <BplanReportBody rows={bpRows} around={bpAround} part="main" />
                    <section class="dec-nb">
                      <BplanReportExtra kind="neighbours" around={bpNeighbours} designStoreys={bpDesign.storeysMax} designHeight={bpDesign.heightMax} compact />
                    </section>
                  </div>
                  <div class="dec-side">
                    <BplanReportBody rows={bpRows} around={bpAround} part="side" />
                    <section class="dec-cn">
                      <h3>{t('Public concerns')}<span class="aside">{bpCnHead}</span></h3>
                      <BplanReportExtra kind="concerns" list={bpConcerns} compact />
                    </section>
                    <p class="dec-ref">{t('PLOTRA shows deviations, not whether they are permissible. Building regulations of the state (setback areas, parking, fire safety) apply unchanged.')} {t('Storey counts from OpenStreetMap. Guide values for a closer look, not limits.')}</p>
                  </div>
                </div>
              {:else if facadeOf(pg.key)}
                <FacadeElevationBody fr={facadeOf(pg.key)!} format={$format} idPrefix={pg.key} law={facadeLaw} />
              {:else if pg.key === 'sun' || pg.key === 'sun-maps'}
                <SunStudyBody part={pg.key === 'sun' ? 'shadows' : 'maps'} {study} progress={studyProgress} failed={studyFailed} settings={$studySettings} onsettings={(s) => studySettings.set(s)} onrerun={() => void makeStudy()} />
              {:else if pg.key === 'solar' && solarCalc}
                <SolarReportBody result={solarCalc.result} law={solarCalc.law} econ={solarEcon} monthly={solarMonthly} approx={solarState.approx} shadeLoss={solarShadeLoss} labelOf={solarLabel} land={solarLand()} />
              {:else if pg.key === 'highrise'}
                <HighRiseBody list={highRiseList} law={highRiseLaw} plan={highRisePlan} />
              {:else if pg.key === 'env' && envBuilding}
                <!-- Umwelt (Nutzer 17.12.2026: zu kompliziert): zwei Pläne mit Farbsaum statt Tabelle, Kennzahlen, Gefahren knapp -->
                <div class="p-body env" data-testid="report-environment">
                  <div class="env-figs">
                    {#each [{ mode: 'noise' as const, svg: envNoiseSvg, title: t('Noise at the facade') }, { mode: 'sun' as const, svg: envSunSvg, title: t('Sunlight hours on 21 March') }] as f (f.mode)}
                      <figure class="env-fig">
                        <figcaption>{f.title}</figcaption>
                        <div class="env-svg">
                          {#if f.svg}{@html f.svg}{:else}<p class="env-none">{t('No values for this building.')}</p>{/if}
                        </div>
                        <ul class="env-leg">
                          {#if f.mode === 'noise'}
                            {#each NOISE_CLASSES as c (c)}<li class:off={!envSum.noise[c]}><i style:background={NOISE_COLORS[c]}></i>{noiseClassLabel(c)} <small>{NOISE_CLASS_RANGE[c]}</small></li>{/each}
                          {:else}
                            {#each SUN_BANDS as c (c)}<li class:off={!envSum.sun[c]}><i style:background={SUN_COLORS[c]}></i>{sunBandText(c)}</li>{/each}
                          {/if}
                        </ul>
                      </figure>
                    {/each}
                  </div>
                  <div class="side">
                    <div class="hero">
                      <span class="hero-l"><Icon name="building" size={20} />{objectLabel(envBuilding)}</span>
                      <span class="hero-v sm">{t('{n} facades', { n: envSum.facades })}</span>
                    </div>
                    <dl class="env-kv">
                      {#if envSum.loudestDb !== null}<div><dt>{t('Loudest facade')}</dt><dd>{formatNumber(envSum.loudestDb, 0)} dB(A)</dd></div>{/if}
                      <div><dt>{t('Quiet facades')}</dt><dd>{envSum.noise.quiet ?? 0} / {envSum.facades}</dd></div>
                      {#if envSum.sunMin !== null}<div><dt>{t('Sun on 21 March')}</dt><dd>{formatNumber(envSum.sunMin, 1)}–{formatNumber(envSum.sunMax ?? 0, 1)} h</dd></div>{/if}
                      <div><dt>{t('Facades under 1.5 h')}</dt><dd>{envSum.sun.none ?? 0} / {envSum.facades}</dd></div>
                    </dl>
                    <section class="blk">
                      <h3>{t('Site hazards')}</h3>
                      <ul class="env-list">
                        {#each envHints as h (h.id)}<li class={h.severity}>{h.text}</li>{/each}
                        {#each envStatus as l (l.kind)}<li class="st {l.kind}">{l.text}</li>{/each}
                        {#if !envData}<li class="st unchecked">{t('Not checked: environmental data not loaded.')}</li>{/if}
                      </ul>
                    </section>
                    {#if envData?.sources.length}
                      <p class="env-src">{t('Sources')}: {envData.sources.filter((x) => x.ok).map((x) => x.attribution || x.name_de).join(' · ')}</p>
                    {/if}
                  </div>
                </div>
              {/if}

              {#if isSuit(pg.key)}{@render suitFoot(pg.key)}{:else}{@render pageFoot(pg.key)}{/if}
            </article>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .report {
    position: fixed;
    inset: 0;
    z-index: 1050;
    display: flex;
    flex-direction: column;
    background: var(--ui-sunken);
    color: var(--ui-text);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    background: var(--ui-surface);
    border-bottom: 1px solid var(--ui-line);
    flex-shrink: 0;
    flex-wrap: wrap;
  }
  .bar-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-3);
    font-weight: var(--p-gewicht-betont);
    margin-right: 8px;
    white-space: nowrap;
  }
  /* Berichtsvorlage des Modus (Dok. 61 §5.4) */
  .tpl {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    font-size: var(--ui-fs-2);
    color: var(--ui-text-2);
    white-space: nowrap;
  }
  .tpl strong {
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
  }
  .tpl-reset {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: var(--ui-accent-ink);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .tpl-reset:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .picks {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--ui-line);
    background: var(--ui-surface);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    white-space: nowrap;
    transition: background var(--ui-fast) var(--p-kurve-aus), color var(--ui-fast) var(--p-kurve-aus), border-color var(--ui-fast) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .pick:hover:not(:disabled) {
    background: var(--ui-hover);
  }
}
  /* gewählt = Kachel-Form: weiß mit 2-px-Petrol-Kante */
  .pick.on {
    background: var(--white);
    border-color: transparent;
    box-shadow: var(--wahl-kante);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .pick:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .pick:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Planblätter des Standort-Tools: nur Symbol (Name im Tooltip), damit die Leiste nicht überläuft */
  .pick.compact {
    padding: 0 8px;
  }
  .pick.compact span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  /* Planblatt A3: das SVG bringt Kopf, Rahmen und Fuß selbst mit */
  .page.sheet-page {
    padding: 0;
    align-items: center;
    justify-content: center;
  }
  .page.sheet-page :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .sheet-wait {
    font-size: var(--p-schrift-15);
  }
  .spacer {
    flex: 1;
  }
  .stage {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 24px;
  }
  .none {
    text-align: center;
    color: var(--ui-text-2);
    margin-top: 64px;
  }
  .pages {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }
  /* the slot takes the scaled size, the page keeps its logical size */
  .page-slot {
    width: calc(1400px * var(--k));
    height: calc(990px * var(--k));
    flex-shrink: 0;
  }
  .page-slot .page {
    transform: scale(var(--k));
    transform-origin: 0 0;
  }

  /* ---- Seite: 1400 × 990, alles darin in festen px ---- */
  .page {
    --chart-fs: 15px;
    --chart-fs-strong: 21px;
    --chart-fs-value: 34px;
    box-sizing: border-box;
    width: 1400px;
    height: 990px;
    padding: 40px 48px 32px;
    display: flex;
    flex-direction: column;
    background: var(--white);
    color: var(--ui-text);
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-klein);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--graphite-100) 10%, transparent);
    overflow: hidden;
  }
  /* ---------- Deckblatt ---------- */
  .page.cover {
    position: relative;
    padding: 0;
    color: var(--cv-ink, var(--white));
    background: var(--cv-bg, var(--petrol-100));
  }
  .cv-btn.cv-color {
    position: absolute;
    top: 52px;
    right: 48px;
    z-index: 2;
  }
  .cv-plan {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  /* Farbfläche in Hintergrundfarbe hinter den Texten (Nutzer 27.11.2026): der Lageplan läuft nicht durch die Schrift */
  .cv-text {
    position: absolute;
    left: 44px;
    top: 302px;
    max-width: 736px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 24px;
    background: var(--cv-bg, var(--petrol-100));
  }
  .cv-edit {
    outline: none;
    border-radius: var(--p-radius-bedien);
    min-width: 40px;
    /* normale Schreibung statt Versalien (02.12.2026) */
    overflow-wrap: break-word;
    hyphens: auto;
    transition: box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .cv-edit:hover {
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--white) 45%, transparent);
  }
}
  .cv-edit:focus {
    box-shadow: 0 0 0 1.5px var(--white);
  }
  .cv-edit:empty::before {
    content: attr(data-ph);
    opacity: 0.5;
  }
  /* Deckblatt-Titel wie die Website-H1: Funnel Display 500, normale Schreibung, -0,02 em (02.12.2026) */
  .cv-kicker,
  .cv-title {
    font-family: var(--font-family-display);
    font-size: var(--p-schrift-48);
    line-height: var(--p-zeile-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
  }
  .cv-title {
    margin-bottom: 16px;
  }
  .cv-sub {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-eng);
    font-weight: var(--p-gewicht-normal);
    letter-spacing: -0.01em;
  }
  .cv-date {
    margin-top: 10px;
    font: var(--p-gewicht-normal) var(--p-schrift-20)/var(--p-zeile-ui) var(--font-family-sans);
  }
  .cv-logo {
    position: absolute;
    left: 72px;
    display: flex;
    align-items: flex-end;
    gap: 10px;
  }
  .cv-client {
    top: 64px;
  }
  .cv-author {
    bottom: 60px;
  }
  .cv-logo img {
    display: block;
    max-width: 320px;
    max-height: 130px;
    object-fit: contain;
    object-position: left bottom;
    filter: brightness(0) invert(1);
  }
  .cv-client-t {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    max-width: 360px;
  }
  .cv-author-t {
    font-family: var(--font-family-display);
    font-size: var(--p-schrift-48);
    font-weight: var(--p-gewicht-betont);
    line-height: 1;
    letter-spacing: -0.02em;
    max-width: 520px;
  }
  .cv-tools {
    display: flex;
    gap: 4px;
    opacity: 0;
    transition: opacity var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .cv-logo:focus-within .cv-tools {
    opacity: 1;
  }
  @media (hover: hover) and (pointer: fine) {
  .cv-logo:hover .cv-tools {
    opacity: 1;
  }
}
  .cv-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--h-mini);
    padding: 0 8px;
    border-radius: var(--p-radius-bedien);
    border: 1px solid color-mix(in srgb, var(--white) 60%, transparent);
    background: color-mix(in srgb, var(--petrol-100) 70%, transparent);
    color: var(--white);
    font-size: var(--p-schrift-12);
    cursor: pointer;
  }
  .cv-btn input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }
  .cv-brand {
    position: absolute;
    right: 48px;
    bottom: 34px;
    font: var(--p-gewicht-betont) var(--p-schrift-13) var(--font-family-mono);
    letter-spacing: 0.08em;
    opacity: 0.7;
  }
  .cv-hint {
    position: absolute;
    right: 48px;
    top: 30px;
    margin: 0;
    font-size: var(--p-schrift-13);
    opacity: 0.75;
  }
  .p-head {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding-bottom: 12px;
    border-bottom: 2px solid var(--ui-text);
    flex-shrink: 0;
  }
  .p-no {
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-accent-strong);
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    letter-spacing: 0.04em;
  }
  /* Titel aller Blätter: eine Größe, eine Zeile (Nutzer 03.12.2026); zu lang = Auslassungspunkte */
  .p-head h2 {
    margin: 0;
    font-size: var(--p-schrift-28);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-titel);
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    /* Unterlängen (g, p, y) nicht abschneiden: Raum unter der Zeile, Lage bleibt gleich */
    padding-bottom: 0.18em;
    margin-bottom: -0.18em;
  }
  .p-proj {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-ui);
    color: var(--ui-text-2);
  }
  .p-proj strong {
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
  }
  .p-foot {
    display: flex;
    align-items: baseline;
    gap: 16px;
    padding-top: 10px;
    border-top: 1px solid var(--ui-line-strong);
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
    flex-shrink: 0;
  }
  .p-brand {
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.03em;
    font-size: var(--p-schrift-15);
    color: var(--ui-text);
  }
  .p-note {
    flex: 1;
  }
  .p-page {
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
  }
  .p-body {
    flex: 1;
    min-height: 0;
    padding: 20px 0 16px;
    display: flex;
    gap: 32px;
  }
  .hint {
    color: var(--ui-text-2);
    margin: 0;
  }
  .hint.small {
    font-size: var(--p-schrift-13);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 12px;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  h3 .aside {
    margin-left: auto;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .blk h3 {
    margin: 0;
  }
  .side {
    width: 432px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
    min-height: 0;
  }
  .side > .blk + .blk,
  .side > .hero + .blk {
    padding-top: 20px;
    border-top: 1px solid var(--ui-line);
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .hero-l {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-15);
  }
  .hero-v {
    font-size: var(--p-schrift-48);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.03em;
    line-height: var(--p-zeile-titel);
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .hero-v.sm {
    font-size: var(--p-schrift-32);
  }
  .hero-v small,
  .fig-v small {
    font-size: 0.42em;
    font-weight: var(--p-gewicht-betont);
    letter-spacing: 0;
    color: var(--ui-text-2);
    margin-left: 0.3em;
  }

  /* Blatt 1 */
  .plan-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .plan-frame {
    flex: 1;
    min-height: 0;
    border: 1px solid var(--ui-line-strong);
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--white);
  }
  .plan-frame :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .figs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 24px;
  }
  .fig {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .fig-l {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
    white-space: nowrap;
  }
  .fig-v {
    font-size: var(--p-schrift-24);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-eng);
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .terrain-row {
    display: flex;
    align-items: center;
    gap: 16px;
    color: var(--ui-text);
  }
  dl {
    flex: 1;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  dt {
    color: var(--ui-text-2);
  }
  dd {
    margin: 0;
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  dd small {
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
    font-size: 0.85em;
  }

  /* Blatt 2 */
  .p-body.areas {
    flex-direction: column;
    gap: 32px;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 16px;
    flex-shrink: 0;
  }
  .cols {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 48px;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 32px;
    min-width: 0;
  }
  .col > .blk + .blk {
    padding-top: 24px;
    border-top: 1px solid var(--ui-line);
  }
  .key {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .key span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .k-bar {
    width: 18px;
    height: 8px;
    border-radius: var(--r-balken);
    background: var(--ui-text-3);
  }
  .k-mark {
    width: 2px;
    height: 14px;
    background: var(--ui-text);
  }
  .k-n {
    margin-left: auto;
  }

  /* Blatt 3 */
  .p-body.view {
    flex-direction: column;
    gap: 20px;
  }
  .shot {
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .shot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  /* Grundrisse: Schema-Blatt, Legende, Einstellungen (Nutzer 17.12.2026) */
  .p-body.plans-schema {
    flex-direction: column;
    gap: 16px;
  }
  .ps-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    grid-auto-rows: minmax(0, 1fr);
    gap: 20px 32px;
  }
  .ps-cell {
    margin: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .ps-fig {
    flex: 1;
    min-height: 0;
  }
  .ps-cell figcaption {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    text-align: center;
  }
  .pl-legend {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px 20px;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
  }
  .pl-legend.column {
    flex-direction: column;
  }
  .pl-legend li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .pl-legend i {
    width: 14px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid var(--ui-line-strong);
  }
  .pl-legend i.core {
    background: repeating-linear-gradient(45deg, var(--ui-line-strong) 0 1px, transparent 1px 4px);
  }
  .pl-ctl {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: auto;
    padding: 10px 12px;
    border: 1px dashed var(--ui-line-strong);
    border-radius: 8px;
    font-size: var(--p-schrift-12);
  }
  .plans-schema .pl-ctl {
    margin-top: 0;
  }
  .pl-row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .pl-l {
    width: 64px;
    color: var(--ui-text-2);
  }
  .pl-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 220px;
    overflow: auto;
  }
  .pl-list li {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ui-text-2);
  }
  .pl-list li.on {
    color: var(--ui-text);
  }
  .pl-pick {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .pl-list select {
    font: inherit;
    font-size: var(--p-schrift-11);
    padding: 2px 4px;
    border: 1px solid var(--ui-line-strong);
    border-radius: 8px;
    background: var(--ui-surface, #fff);
    color: inherit;
  }
  /* Bildauswahl am Visualisierungsblatt (nur Bildschirm) */
  .vp {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border: 1px dashed var(--ui-line-strong);
    border-radius: 8px;
    flex-shrink: 0;
  }
  .vp-l {
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
    margin-right: 4px;
  }
  .vp-o {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    width: 84px;
    padding: 3px;
    border: 2px solid transparent;
    border-radius: 8px;
    background: none;
    cursor: pointer;
    font: inherit;
    font-size: 10px;
    color: var(--ui-text-2);
  }
  .vp-o img,
  .vp-o :global(svg) {
    width: 76px;
    height: 44px;
    object-fit: cover;
    border-radius: 4px;
    background: var(--ui-sunken);
  }
  .vp-o span {
    max-width: 76px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .vp-o.on {
    border-color: var(--tinte);
    color: var(--tinte);
  }
  /* Renderings: eins groß; zwei nebeneinander; drei = eins groß links, zwei rechts übereinander */
  .renders {
    flex: 1;
    min-height: 0;
    display: grid;
    gap: 12px;
  }
  .renders .shot {
    margin: 0;
    min-height: 0;
  }
  .renders.n2 {
    grid-template-columns: 1fr 1fr;
  }
  .renders.n3 {
    grid-template-columns: 2fr 1fr;
    grid-template-rows: 1fr 1fr;
  }
  .renders.n3 .r0 {
    grid-row: 1 / 3;
  }
  .strip {
    display: flex;
    gap: 0;
    flex-shrink: 0;
  }
  .strip :global(.fig) {
    flex: 1;
    padding-left: 20px;
    border-left: 1px solid var(--ui-line);
  }
  .strip :global(.fig:first-child) {
    padding-left: 0;
    border-left: none;
  }

  /* Blatt Standortsteckbrief (kompakt: Kennzahlenzeile, darunter Tabelle und Spalte) */
  .p-body.loc-compact {
    flex-direction: column;
    gap: 20px;
  }
  .loc-strip {
    flex-shrink: 0;
  }
  .loc-row {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 32px;
  }
  .loc-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .loc-tbl {
    font-size: var(--p-schrift-13);
  }
  .tbl.loc-tbl td,
  .tbl.loc-tbl th {
    padding: 2px 10px 2px 0;
  }
  .loc-tbls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
    align-items: start;
  }
  .tbl.loc-tbl td {
    vertical-align: top;
  }
  .tbl.loc-tbl .r {
    white-space: nowrap;
    padding-left: 8px;
  }
  .loc-tbl .nm {
    display: block;
    max-width: 230px;
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-ui);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ui-text-2);
  }
  /* Minutenbalken (Bericht 17.12.2026: Zahl der Ziele im Umkreis ersetzt) – Marken bei 5, 10 und 15 min auf 20 min */
  .loc-tbl .mb,
  .loc-tbl .mb-h {
    width: 112px;
    vertical-align: middle !important;
  }
  .loc-tbl .mb-h {
    font-weight: var(--p-gewicht-normal, 400);
    font-size: var(--p-schrift-11);
    color: var(--ui-text-3);
  }
  .mbar {
    display: block;
    position: relative;
    height: 8px;
    border-radius: var(--r-balken);
    background:
      linear-gradient(to right, transparent calc(25% - 0.5px), var(--ui-surface, #fff) calc(25% - 0.5px), var(--ui-surface, #fff) calc(25% + 0.5px), transparent calc(25% + 0.5px), transparent calc(50% - 0.5px), var(--ui-surface, #fff) calc(50% - 0.5px), var(--ui-surface, #fff) calc(50% + 0.5px), transparent calc(50% + 0.5px), transparent calc(75% - 0.5px), var(--ui-surface, #fff) calc(75% - 0.5px), var(--ui-surface, #fff) calc(75% + 0.5px), transparent calc(75% + 0.5px)),
      linear-gradient(to right, var(--c) var(--w), var(--ui-line) var(--w));
  }
  .mbar.far {
    opacity: 0.55;
  }
  .loc-tbl .grp-row td {
    padding-top: 8px;
    font-weight: var(--p-gewicht-betont);
  }
  .loc-tbl .grp-row i {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    margin-right: 6px;
  }

  /* Eignungsprofil (Konzept 61 §6): drei Blätter + Anhang in Designsystem D – eine Aussage als Überschrift, viel Weißraum, Zahlen in
     Geist Mono Variable, Balken in Tinte auf Segmentgrau (keine Ampel), Rot nur für Ausschlussgründe und Probleme der Prüfliste */
  /* Nummer und Titel auf derselben Grundlinie wie auf den übrigen Blättern (Aussage steht darunter) */
  .s-head {
    align-items: flex-start;
  }
  .s-head > .p-no {
    margin-top: 9px; /* wie auf den übrigen Blättern: Nummer unten bündig mit der Titelzeile (28 px) */
  }
  .s-titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .s-head h2 {
    color: var(--tinte);
  }
  /* Aussage des Blatts unter dem Titel: höchstens zwei Zeilen */
  .s-aussage {
    margin: 0;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .s-foot {
    align-items: baseline;
  }
  .s-credits {
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-klein);
  }
  .s-label {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .s-pill {
    display: inline-block;
    padding: 2px 10px;
    border: 1px solid var(--grey-300);
    border-radius: var(--r-marke);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    text-transform: none;
    letter-spacing: 0;
  }
  .s-bar {
    height: 10px;
    border-radius: var(--r-balken);
    background: var(--segment);
    overflow: hidden;
  }
  .s-bar i {
    display: block;
    height: 100%;
    background: var(--tinte);
    border-radius: var(--r-balken);
  }
  .num {
    font-family: var(--font-family-mono);
  }

  /* Dichte und Freiraum (Vorlage Städtebau): acht Kennwerte links, Vergleichsleisten rechts */
  .p-body.dn {
    padding-top: 40px;
    gap: 64px;
  }
  .dn-figs {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-auto-rows: min-content;
    column-gap: 48px;
    row-gap: 32px;
    align-content: start;
  }
  .dn-fig {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-left: 16px;
    border-left: 2px solid var(--grey-300);
  }
  .dn-v {
    font: var(--p-gewicht-betont) var(--p-schrift-60)/1 var(--font-family-mono);
    letter-spacing: -0.03em;
    color: var(--tinte);
  }
  .dn-v small {
    margin-left: 8px;
    font: var(--p-gewicht-normal) var(--p-schrift-20)/1 var(--font-family-mono);
    letter-spacing: 0;
    color: var(--tinte-2);
  }
  .dn-fig.missing .dn-v {
    color: var(--ui-text-3);
  }
  .dn-sub {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-ui);
    color: var(--tinte-2);
  }
  .dn-side {
    width: 600px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }
  .dn-side h3 {
    margin: 0;
    align-items: baseline;
    gap: 12px;
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .dn-side h3 .aside {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    text-transform: uppercase;
    letter-spacing: 0.02em;
  }
  .dn-scale {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .dn-sh {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .dn-sh b {
    font-size: var(--p-schrift-24);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .dn-track {
    position: relative;
    height: 14px;
    border-radius: var(--r-balken);
    background: var(--segment);
  }
  .dn-band {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--grey-300);
    border-right: 2px solid var(--ui-surface, var(--white));
  }
  .dn-band.on {
    background: var(--tinte-2);
  }
  .dn-tick {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 2px;
    background: var(--tinte-2);
  }
  .dn-mark {
    position: absolute;
    top: 50%;
    width: 22px;
    height: 22px;
    margin: -10px 0 0 -10px;
    border-radius: 50%;
    background: var(--tinte);
    border: 3px solid var(--ui-surface, var(--white));
    box-shadow: 0 0 0 1px var(--tinte);
  }
  .dn-mark.over {
    border-radius: var(--r-balken);
  }
  .dn-labels {
    position: relative;
    height: 18px;
  }
  .dn-legend {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 24px;
    row-gap: 6px;
  }
  .dn-legend li {
    display: grid;
    grid-template-columns: 12px minmax(0, 1fr) auto;
    align-items: baseline;
    column-gap: 8px;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-ui);
    color: var(--ui-text-3);
  }
  .dn-legend i {
    width: 12px;
    height: 8px;
    border-radius: var(--r-balken);
    background: var(--grey-300);
  }
  .dn-legend small {
    font-size: var(--p-schrift-12);
  }
  .dn-legend li.on {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .dn-legend li.on i {
    background: var(--tinte-2);
  }
  .dn-tl.start {
    transform: none;
  }
  .dn-tl.end {
    transform: translateX(-100%);
  }
  .dn-tl {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    font: var(--p-gewicht-normal) var(--p-schrift-12)/var(--p-zeile-eng) var(--font-family-mono);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .dn-fit {
    margin: 0;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .dn-ref {
    margin-top: auto;
    line-height: var(--p-zeile-klein);
  }

  /* Blatt 1: Übersicht */
  .p-body.s1 {
    padding-top: 40px;
    gap: 64px;
  }
  .s1-score {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 48px;
  }
  .s1-total {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .s1-num {
    display: flex;
    align-items: baseline;
    gap: 12px;
    color: var(--tinte);
  }
  .s1-num b {
    font: var(--p-gewicht-betont) 168px/0.9 var(--font-family-mono);
    letter-spacing: -0.04em;
  }
  .s1-num small {
    font: var(--p-gewicht-normal) var(--p-schrift-28)/1 var(--font-family-mono);
    color: var(--tinte-2);
  }
  .s1-blocked {
    font-size: var(--p-schrift-28);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
    max-width: 640px;
  }
  .s1-meta {
    display: flex;
    align-items: center;
    gap: 16px;
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  .s1-meta b {
    font: var(--p-gewicht-betont) var(--p-schrift-15)/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .s1-areas {
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .s1-area {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 64px;
    grid-template-rows: auto 12px;
    column-gap: 16px;
    row-gap: 8px;
    align-items: baseline;
  }
  .s1-an {
    font-size: var(--p-schrift-18);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .s1-an small {
    margin-left: 10px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-3);
  }
  .s1-as {
    font: var(--p-gewicht-betont) var(--p-schrift-28)/1 var(--font-family-mono);
    text-align: right;
    color: var(--tinte);
  }
  .s1-area .s-bar {
    grid-column: 1 / -1;
    height: 12px;
    border-radius: var(--r-balken);
  }
  .s1-area.prov .s1-an,
  .s1-area.prov .s1-as {
    color: var(--ui-text-3);
  }
  .s1-area.prov .s-bar i {
    background: var(--kipp-aus);
  }
  .s1-side {
    width: 560px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 40px;
  }
  .s1-keys {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }
  .s1-key {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 20px;
    border-left: 2px solid var(--grey-300);
  }
  .s1-key.plus {
    border-left-color: var(--green-500);
  }
  .s1-key.weakness {
    border-left-color: var(--v-400);
  }
  .s1-key.check {
    border-left-color: var(--tinte);
  }
  .s1-key.problem {
    border-left-color: var(--ui-danger);
  }
  .s1-key strong {
    font-size: var(--p-schrift-24);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
  }
  .s1-kv {
    font-size: var(--p-schrift-18);
    line-height: var(--p-zeile-klein);
    color: var(--tinte);
  }
  .s1-kv.num {
    font-family: var(--font-family-mono);
  }
  .s1-key small {
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .s1-excl {
    padding: 20px 24px;
    border: 1px solid var(--grey-300);
    border-radius: var(--r-kasten);
  }
  .s1-excl.has {
    border-color: var(--ui-danger);
  }
  .s1-excl h3 {
    margin-bottom: 10px;
  }
  .s1-excl ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  .s1-excl li.high,
  .s1-excl li.high strong {
    color: var(--ui-danger);
  }
  .s1-excl strong {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }

  /* Blatt 2: Lage und Umwelt */
  .p-body.s2 {
    padding-top: 24px;
    gap: 48px;
  }
  .s2-map {
    flex-shrink: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
  }
  .s2-frame {
    flex: 1;
    min-height: 0;
    max-height: 690px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    overflow: hidden;
    background: var(--grey-50);
  }
  .s2-frame :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .s2-legend {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .s2-legend li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .s2-legend .sym {
    display: inline-block;
    width: 14px;
    height: 10px;
  }
  .s2-legend .sym.plot {
    background: var(--c);
    border-radius: var(--r-balken);
  }
  .s2-legend .sym.iso {
    height: 0;
    width: 22px;
    border-top: 2px dashed var(--c);
  }
  .s2-legend .sym.pin {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 2.5px solid var(--c);
    background: var(--white);
    box-sizing: border-box;
  }
  .s2-legend .s2-scale {
    margin-left: auto;
    font-family: var(--font-family-mono);
  }
  .s2-side {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 32px;
  }
  .s2-group h3 {
    font-size: var(--p-schrift-20);
    margin-bottom: 12px;
    align-items: baseline;
  }
  .s2-sub {
    margin-left: auto;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .s2-sub b {
    font: var(--p-gewicht-betont) var(--p-schrift-20)/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .s2-crits {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .s2-crits li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--linie-2);
  }
  .s2-crits li:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .s2-cn {
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  .s2-cv {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
    color: var(--tinte);
  }
  .s2-cv.num {
    font: var(--p-gewicht-betont) var(--p-schrift-20)/var(--p-zeile-ui) var(--font-family-mono);
  }
  .s2-crits small {
    font-size: var(--p-schrift-13);
    color: var(--ui-text-3);
    display: -webkit-box;
    -webkit-line-clamp: 1;
    line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  /* Entscheidungsvorlage auf einem Blatt */
  .p-body.dec {
    gap: 56px;
  }
  .dec-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }
  .dec-nb {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .dec-side {
    width: 500px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }
  .dec-cn h3 {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin: 0 0 14px;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
  }
  .dec-cn h3 .aside {
    margin-left: auto;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
    text-align: right;
  }
  .dec-ref {
    margin: auto 0 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }

  /* Blatt 3: Risiken, Recht, Markt */
  .s3-clear {
    margin: 16px 0 0;
    font-size: var(--p-schrift-13);
    line-height: 1.6;
    color: var(--ui-text-2);
  }
  .s3-clear strong {
    display: block;
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
    margin-bottom: 2px;
  }
  .p-body.s3 {
    padding-top: 32px;
    gap: 64px;
  }
  .s3-risks {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .s3-risks h3,
  .s3-block h3 {
    font-size: var(--p-schrift-20);
    margin-bottom: 10px;
  }
  .s3-list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .s3-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 16px;
    padding: 10px 0;
    border-bottom: 1px solid var(--linie-2);
    align-items: baseline;
  }
  .s3-name {
    font-size: var(--p-schrift-16);
    color: var(--tinte);
  }
  .s3-st {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .s3-row small {
    grid-column: 1 / -1;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .s3-row.ok .s3-name,
  .s3-row.ok .s3-st {
    color: var(--ui-text-3);
    font-weight: var(--p-gewicht-normal);
  }
  .s3-row.found .s3-st {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .s3-row.excl .s3-name,
  .s3-row.excl .s3-st,
  .s3-row.excl small {
    color: var(--ui-danger);
  }
  .s3-row.excl .s3-name {
    font-weight: var(--p-gewicht-betont);
  }
  .s3-check {
    margin: 12px 0 0;
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  .s3-check strong {
    color: var(--tinte);
    margin-right: 8px;
  }
  .s3-problem {
    color: var(--ui-danger);
  }
  .s3-side {
    width: 600px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 40px;
  }
  .s3-block {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .s3-block h3 .aside {
    font-size: var(--p-schrift-13);
  }
  .s3-sentence {
    margin: 0;
    font-size: var(--p-schrift-20);
    line-height: var(--p-zeile-klein);
    color: var(--tinte);
  }
  .s3-offer {
    margin: 4px 0 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .s3-block .s-label {
    margin: 8px 0 0;
  }
  .s3-bars {
    list-style: none;
    margin: 0 0 6px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .s3-bars li {
    display: grid;
    grid-template-columns: 210px minmax(0, 1fr) 72px;
    align-items: center;
    gap: 12px;
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  .s3-bars b {
    font: var(--p-gewicht-betont) var(--p-schrift-18)/1 var(--font-family-mono);
    text-align: right;
    color: var(--tinte);
  }
  .s3-bars .s-bar {
    height: 14px;
    border-radius: var(--r-balken);
  }
  .s3-bars .s-bar i {
    border-radius: var(--r-balken);
    background: var(--grey-400);
  }
  .s3-bars li.plot .s-bar i,
  .s3-bars li.km .s-bar i {
    background: var(--tinte);
  }
  /* Bezugswert Deutschland: helles Grün statt Lila (Lila gehört dem Grundstück) */
  .s3-bars li.germany .s-bar i {
    background: var(--green-300);
  }

  /* Anhang: Kriterien, Prüfliste/Gewichte/Markt, Quellen */
  /* Anhang auf einem Blatt: Kriterien als Punktebalken, Prüfliste als Marken, Quellen klein in drei Spalten */
  .p-body.sa1 {
    flex-direction: column;
    gap: 28px;
  }
  .sa1-crit {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 56px;
  }
  .sa1-col {
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .sa1-grp h3 {
    display: flex;
    align-items: baseline;
    margin: 0 0 6px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--ui-line-strong);
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
  }
  .sa1-grp h3 .aside,
  .sa1-foot h3 .aside {
    margin-left: auto;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
    font-family: var(--font-family-num);
  }
  .sa1-grp ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sa1-grp li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 96px;
    align-items: center;
    gap: 14px;
    padding: 3px 0;
    font-size: var(--p-schrift-13);
  }
  .sa1-v {
    color: var(--ui-text-2);
    font-size: var(--p-schrift-12);
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sa1-b {
    display: block;
    height: 8px;
    border-radius: var(--r-balken);
    background: var(--ui-line);
    overflow: hidden;
  }
  .sa1-b i {
    display: block;
    height: 100%;
    background: var(--tinte);
  }
  .sa1-grp li.none {
    color: var(--ui-text-3);
  }
  .sa1-grp li.excl .sa1-v,
  .sa1-excl strong {
    color: var(--ui-danger, var(--graphite-100));
  }
  .sa1-foot {
    margin-top: auto;
    display: grid;
    grid-template-columns: 1fr 1.4fr;
    gap: 56px;
    padding-top: 16px;
    border-top: 1px solid var(--ui-line);
  }
  .sa1-foot h3 {
    display: flex;
    align-items: baseline;
    margin: 0 0 10px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .sa1-chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .sa1-chips li {
    padding: 2px 8px;
    border-radius: var(--r-balken);
    border: 1px solid var(--ui-line-strong);
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
  }
  .sa1-chips li.checked {
    background: var(--tinte);
    border-color: var(--tinte);
    color: var(--ui-surface, #fff);
  }
  .sa1-chips li.problem {
    border-color: var(--ui-danger, var(--graphite-100));
    color: var(--ui-danger, var(--graphite-100));
  }
  .sa1-excl {
    margin: 10px 0 0;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
  }
  .sa1-src {
    margin: 0;
    padding-left: 18px;
    columns: 2;
    column-gap: 28px;
    font-size: 9.5px;
    line-height: 1.35;
    color: var(--ui-text-2);
  }
  .sa1-src li {
    break-inside: avoid;
    margin-bottom: 2px;
  }
  .sa1-src strong {
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
  }
  .env-list.src {
    font-size: 9.5px;
    line-height: var(--p-zeile-klein);
    gap: 2px;
  }

  /* Blatt Umwelt */
  .env-figs {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
  }
  .env-fig {
    margin: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .env-fig figcaption {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .env-svg {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .env-svg :global(svg) {
    width: 100%;
    height: 100%;
  }
  .env-none {
    margin: auto;
    color: var(--ui-text-2);
    font-size: var(--p-schrift-12);
  }
  .env-leg {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    font-size: var(--p-schrift-12);
  }
  .env-leg li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .env-leg li.off {
    opacity: 0.4;
  }
  .env-leg small {
    color: var(--ui-text-2);
  }
  .env-leg i {
    width: 14px;
    height: 8px;
    border-radius: 2px;
  }
  .env-kv {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--p-schrift-13);
  }
  .env-kv > div {
    display: flex;
    justify-content: space-between;
    border-bottom: 1px solid var(--ui-line);
    padding-bottom: 4px;
  }
  .env-kv dt {
    color: var(--ui-text-2);
  }
  .env-kv dd {
    margin: 0;
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  .env-src {
    margin: auto 0 0;
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
  .env-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
  }
  .env-list li {
    padding-left: 8px;
    border-left: 2px solid var(--ui-line);
  }
  .env-list li.high {
    border-left-color: var(--ui-danger);
  }
  .env-list li.medium,
  .env-list li.failed,
  .env-list li.bad {
    border-left-color: var(--ui-warn-line);
  }
  .env-list li.st {
    color: var(--ui-text-2);
  }
  .env-list.src {
    font-size: var(--p-schrift-12);
  }

  /* Abstandsflächen */
  .hero.sb-bad .hero-v {
    color: var(--graphite-100);
  }
  .sb-kv {
    margin: 0;
  }
  .sb-kv > div {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 16px;
    padding: 8px 0;
    border-bottom: 1px solid var(--ui-line);
    font-size: var(--p-schrift-15);
  }
  .sb-kv dt {
    color: var(--ui-text-2);
  }
  .sb-kv dd {
    margin: 0;
    text-align: right;
    font-weight: var(--p-gewicht-betont);
  }
  .sb-kv .num {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
  }
  .sb-kv > div.sub dt {
    padding-left: 12px;
    font-size: var(--p-schrift-13);
  }
  .sb-rule {
    margin: 0;
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
  }
  .sb-rule b {
    font-weight: var(--p-gewicht-betont);
  }

  /* Blatt 4 */
  .fp-frame {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--ui-line-strong);
    padding: 16px;
    display: flex;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-15);
    font-variant-numeric: tabular-nums;
  }
  .tbl th {
    text-align: left;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
    padding: 0 0 8px;
    border-bottom: 1px solid var(--ui-line-strong);
  }
  .tbl td {
    padding: 8px 0;
    border-bottom: 1px solid var(--ui-line);
  }
  .tbl .r {
    text-align: right;
  }
  .tbl tfoot td {
    font-weight: var(--p-gewicht-betont);
    border-bottom: none;
    border-top: 1px solid var(--ui-text);
  }
  .tbl .strong {
    font-weight: var(--p-gewicht-betont);
  }
  .tbl small {
    margin-left: 0.3em;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
  }
  .tbl tbody tr:last-child td {
    border-bottom: none;
  }
  .tbl tfoot td {
    border-top: 1px solid var(--ui-text);
  }
  .mixtbl {
    margin-top: 6px;
  }
  .sw {
    width: 12px;
    height: 12px;
    border-radius: var(--r-balken);
    flex-shrink: 0;
  }
  .ty {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }

  @media (max-width: 900px) {
    .pick span {
      display: none;
    }
    .stage {
      padding: 12px;
    }
  }
  .u-sw {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 1px solid color-mix(in srgb, var(--graphite-100) 18%, transparent);
    flex-shrink: 0;
  }
</style>
