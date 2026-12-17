<script lang="ts">
  import { untrack } from 'svelte';
  // Szenario-Arbeitsbereich /project/:projectId/scenario/:evaluationId
  import { sectionFocus } from '../lib/workspace/sectionFocus.svelte';
  import { onMount, onDestroy } from 'svelte';
  import { installGarageWorker } from '../lib/engine/garageJobs.svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import WorkspaceTopbar from './WorkspaceTopbar.svelte';
  import AgentPanel from './AgentPanel.svelte';
  import { intakeFiles, readPlansFor } from '../lib/workspace/intake';
  import { agentAsk } from '../lib/workspace/agentAsk.svelte';
  import Viewport from './Viewport.svelte';
  import BottomToolbar from './BottomToolbar.svelte';
  import ToolPrompt from './ToolPrompt.svelte';
  import ParcelBar from './ParcelBar.svelte';
  import ViewToolbar from './ViewToolbar.svelte';
  import SceneLegend from './SceneLegend.svelte';
  import RoofVolumeBar from './RoofVolumeBar.svelte';
  import GenSearch from './GenSearch.svelte';
  import SceneFigures from './SceneFigures.svelte';
  import { objectLabel } from '../lib/workspace/factory';
  import MergePrompt from './MergePrompt.svelte';
  import { formatNumber } from '../lib/util/math';
  import StepPanel from './StepPanel.svelte';
  import Inspector from './Inspector.svelte';
  import PlanSheet from './PlanSheet.svelte';
  import LocationSheet from './location/LocationSheet.svelte';
  import { siteMap, viewLabel } from '../lib/workspace/siteMap.svelte';
  import { plan } from '../lib/workspace/planState.svelte';
  import UploadModal from './dialogs/UploadModal.svelte';
  import ProgramImportDialog from './dialogs/ProgramImportDialog.svelte';
  import ProgramSheet from './program/ProgramSheet.svelte';
  import { programImport } from '../lib/program/importState.svelte';
  import { programPresence } from '../lib/program/presence.svelte';
  import ShareDialog from './dialogs/ShareDialog.svelte';
  import BplanDialog from './dialogs/BplanDialog.svelte';
  import ProjectInfoDialog from './dialogs/ProjectInfoDialog.svelte';
  import EditProjectDialog from './dialogs/EditProjectDialog.svelte';
  import ExportDialog from './dialogs/ExportDialog.svelte';
  import ReportSheets from './ReportSheets.svelte';
  import CompareModal from './dialogs/CompareModal.svelte';
  import ShortcutsModal from './dialogs/ShortcutsModal.svelte';
  import FacadeEditor from './FacadeEditor.svelte';
  import ComplexDeleteDialog from './dialogs/ComplexDeleteDialog.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import PageLoader from '../components/ui/PageLoader.svelte';
  import { projectLoad } from '../lib/workspace/projectLoad.svelte';
  import Button from '../components/ui/Button.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { WorkspaceStore, type Step } from '../lib/workspace/store.svelte';
  import { isStepKey, keyForStep, stepAfterKey, stepName } from '../lib/modes/stepBar';
  import { setWorkspace } from '../lib/workspace/context';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { adoptionBlocks } from '../lib/workspace/adoptPlan';
  import { effectivePlans, plansOnFloor, staffelPlans } from '../lib/workspace/effectivePlans.svelte';
  import type { FpVariant } from '../lib/workspace/floorPlanDto';
  import { planEditor } from '../lib/workspace/planEditor.svelte';
  import { planEditApiFor } from '../lib/workspace/planEditApi';
  import { setFloorPlanBasement, setFloorPlanDetail, setFloorPlanEnv, setFloorPlanGround, type PlanItem } from '../lib/export/dxfPlan';
  import { sitePlanModel } from '../lib/workspace/sitePlan';
  import { fetchMapboxRoads } from '../lib/scene/contextData';
  import { basementPlan, planCoreProps, type PlanCoreProps } from '../lib/workspace/basementPlan';
  import { cellarUnitsFromPlans } from '../lib/workspace/cellarUnits';
  import BasementSheet from './BasementSheet.svelte';
  import { autoRampOf, rampHitsCore, rampToLocal } from '../lib/workspace/garageRamp';
  import { commercialGroundBlocks, hasGroundFloorPlan } from '../lib/workspace/groundFloorOf';
  import { groundFloorEditable, groundPlansOf } from '../lib/workspace/groundFloorModel';
  import { officePlansOf } from '../lib/workspace/officeFloorModel';
  import { programPlanOf } from '../lib/program/programPlan';
  import { ugPlansOf } from '../lib/workspace/planSpots.svelte';
  import { hasPlanDivision } from '../lib/workspace/floorPlan';
  import { persisted, notify, storage } from '../lib/stores/ui';
  import { projectStepKey, startViewFor } from '../lib/modes/startView';
  import { tooltip } from '../lib/actions/tooltip';
  import { user } from '../lib/stores/session';
  import { joinProjectRoom, leaveProjectRoom, on } from '../lib/socket';
  import { setLeaveGuard } from '../lib/router';
  import { miscApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { variantName } from '../lib/workspace/variants';
  import { markProjectOpened } from '../lib/stores/recentProjects';
  import { uid, deepClone } from '../lib/util/math';
  import type { BuildingObject, ContextBuildingNormalized, ParkingObject, PlotraObject } from '../lib/types';
  import { t, tServer } from '../lib/i18n/index.svelte';

  let { params }: { params: Record<string, string> } = $props();
  const ws = new WorkspaceStore(params.projectId, params.evaluationId);
  // Browserprüfung (nur Entwicklung): Arbeitsbereich für Skripte erreichbar, wie __plotraView
  if (import.meta.env.DEV) (window as unknown as { __plotraWs?: WorkspaceStore }).__plotraWs = ws;
  setWorkspace(ws);
  // Projektübersicht „Zuletzt geöffnet“ (geteilte Ansichten zählen nicht)
  if (!ws.shareToken) markProjectOpened(params.projectId);
  const client = useQueryClient();

  // redesign 2026-11-09: the agent starts closed (new key, so existing layouts do not reopen it)
  const chatLayout = persisted<{ open: boolean; dock: 'left' | 'right'; width: number; floating?: boolean }>('aiChatLayout2', {
    open: false,
    dock: 'left',
    width: 318
  });
  // Entwicklung: Store und Assistenten-Layout für Layout-Prüfskripte (Überlagerungen messen) erreichbar
  if (import.meta.env.DEV) Object.assign(window as any, { __plotraWs: ws, __plotraChat: chatLayout });

  let viewport: Viewport | undefined = $state();
  let contextBuildings = $state.raw<ContextBuildingNormalized[]>([]);
  let contextSelection = $state<{ id: string; height: number; area: number } | null>(null);
  let shareOpen = $state(false);
  let infoOpen = $state(false);
  let editOpen = $state(false);
  let exportOpen = $state(false);
  let reportOpen = $state(false);
  let shortcutsOpen = $state(false);
  function toggleAgent() {
    if (phone) phoneAgent = !phoneAgent;
    else chatLayout.update((c) => ({ ...c, open: !c.open }));
  }
  // Präsentieren (02.12.2026): per Klick sanft (160 ms Deckkraft), per Taste sofort; nicht gespeichert
  let presentInstant = $state(false);
  function setPresenting(on: boolean, byKey: boolean) {
    presentInstant = byKey;
    ws.presenting = on;
  }
  let compareOpen = $state(false);
  let compareIds = $state<string[]>([]);
  let clipboard: PlotraObject | null = null;
  let width = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);

  // Grundriss → 3D und Kennzahlen (Engine adoptFloorplan): nach der Berechnung und bei jeder Variantenwahl tragen die Volumen die
  // Wohnungen (und bei der freien Suche die Kerne) des gewählten detaillierten Grundrisses – auch wenn der Dienst eine Ersatzteilung
  // oder die freie Suche geplant hat, und unabhängig davon, ob die Karte „Detaillierte Grundrisse“ angezeigt wird.
  // Bearbeitete Abschnitte (Dok. 52 E3): es gilt der wirksame Plan (effectivePlans: gespeicherter Stand ohne Vorschau, Wohnflächen neu
  // berechnet); der Schlüssel enthält den Bearbeitungsstand, so wird nach jedem Schritt neu übernommen
  $effect(() => {
    if (ws.readOnly) return;
    void ws.adoptRetry;
    for (const o of ws.objects) {
      if (o.type !== 'building' || detailedPlans.running(o.id)) continue;
      // Staffelgeschosse (Dok. 118) nach den Regelgeschossen, nur in ihren Geschossen
      const todo = adoptionBlocks(o, [...effectivePlans(o), ...staffelPlans(o)]);
      if (todo.length) void ws.adoptFloorplan(o, todo);
    }
  });
  // gespeicherte Bearbeitungen laden, auch ohne geöffnetes Plan-Blatt (3D, Kennzahlen und Export folgen dem bearbeiteten Plan)
  $effect(() => {
    if (ws.projectId && ws.evaluationId) void planEditor.connect(ws.projectId, ws.evaluationId, planEditApiFor(ws.shareToken), ws.readOnly || !!ws.shareToken);
  });
  // bearbeitete Stellplätze (UG-Grundriss) ändern keine Objekte: Kennzahlen für Übersicht und Vergleich nachtragen (Nutzer 10.12.2026)
  let statsTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const n = ws.stats.quantities.numberOfParkingSpots;
    const saved = (ws.evaluation as { statisticsRaw?: { quantities?: { numberOfParkingSpots?: number } } } | null)?.statisticsRaw?.quantities?.numberOfParkingSpots;
    // erst wenn Grundrisse und Bearbeitungen geladen sind: davor stimmt die Zahl kurz nicht (UG ohne Grundriss)
    if (ws.readOnly || saved === undefined || saved === n || detailedPlans.restoring || planEditor.loading) return;
    clearTimeout(statsTimer);
    statsTimer = setTimeout(() => void ws.saveStatistics(), 1500);
    return () => clearTimeout(statsTimer);
  });
  // zuletzt berechnete Grundrisse der Variante zurückholen (Nutzer 10.12.2026: beim Neuladen behalten)
  $effect(() => {
    const p = ws.projectId, s = ws.evaluationId;
    if (p && s && !ws.shareToken) untrack(() => void detailedPlans.restore(p, s, !ws.readOnly));
  });
  // Landesrecht des Standorts auch ohne geöffnete Grundriss-Karte ermitteln (Prüfung bearbeiteter Pläne braucht es)
  $effect(() => {
    const ref = ws.referencePoint;
    const id = ws.projectId;
    if (id && !ws.shareToken) untrack(() => void detailedPlans.setSite(id, ref));
  });
  // Prüfung bearbeiteter Pläne nach dem Landesrecht des Standorts: neu prüfen, sobald es feststeht oder sich ändert
  $effect(() => {
    void detailedPlans.legalState;
    untrack(() => planEditor.recheckAll());
  });
  // DXF-Export der Grundrisse (lib/export/dxfPlan.ts): je Geschoss die Pläne wie im Plan-Blatt (plansOnFloor: Staffelgeschosse mit
  // eigenem Plan), bearbeitete Abschnitte mit Ausgangsfassung und Bearbeitung – gezeichnet wie dort (drawFromModel)
  const planItem = (b: BuildingObject, x: { blockIndex: number; variant: FpVariant }): PlanItem => {
    const c = planEditor.committed(b.id, x.blockIndex);
    return c?.res.parts ? { blockIndex: x.blockIndex, variant: c.res.variant, base: c.base, edit: { parts: c.res.parts, touchedWalls: c.res.touchedWalls, removed: c.res.removed, catalog: c.res.catalog } } : x;
  };
  setFloorPlanDetail((b, floor) => plansOnFloor(b, floor).map((x) => planItem(b, x)));
  // Umgebung fürs EG der Grundriss-DXF: Lageplan mit Nachbarn, Straßenachsen der Karte, Flurstücke falls geladen (Nutzer 15.12.2026)
  setFloorPlanEnv(async () => {
    const model = sitePlanModel(ws.objects, { floors: new Map(ws.stats.buildings.map((s) => [s.buildingId, s.floors])), context: contextBuildings });
    const bb = ws.project?.contextBounds;
    const ref = ws.referencePoint;
    const roads = bb && bb.length === 4 && ref[0] ? await fetchMapboxRoads(bb as [number, number, number, number], ref).catch(() => []) : [];
    return { model, roads, parcels: ws.parcels.status === 'ready' ? ws.parcels.parcels : [], context: true };
  });
  // … die Untergeschosse (vereinfachter UG-Plan aus den Tiefgaragen der Szene, basementPlan.ts)
  setFloorPlanBasement((b) => basementPlan(b, ws.objects, effectivePlans(b)));
  // … und EG mit Gewerbe / UG als Grundriss, bearbeitete Abschnitte im bearbeiteten Stand (wie das Planblatt)
  setFloorPlanGround((b, floor) => {
    const plans = effectivePlans(b);
    const vs = (floor === 0 ? groundPlansOf(b, ws.objects, plans)?.variants : floor < 0 ? ugPlansOf(b, ws.objects, -floor)?.variants : null) ?? (floor >= 0 ? officePlansOf(b, floor, programPlanOf(ws.objects), ws.objects) : null);
    // (EG/UG-Bearbeitungen stehen nicht in effectivePlans – planEditor.frozen lässt sie aus)
    return vs?.map((x) => planItem(b, x)) ?? null;
  });
  // UG als bearbeitbarer Grundriss im Grundrissblatt (basementModel.ts, Nutzer 10.12.2026), sonst das UG-Blatt
  const basementEditable = $derived.by(() => {
    if (plan.floor >= 0) return false;
    // gemeinsames Blatt aller Häuser (Nutzer 11.12.2026): das Grundrissblatt zeichnet die UG-Grundrisse aller Häuser, sobald eines einen hat
    const bs = ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject));
    return bs.some((x) => !!ugPlansOf(x, ws.objects, -plan.floor));
  });
  onDestroy(() => (setFloorPlanDetail(null), setFloorPlanBasement(null), setFloorPlanGround(null), setFloorPlanEnv(null)));
  // Kellerabteile nur für Wohnungen ohne Abstellraum (Nutzer 20.11.2026): die Zahl aus den Detailgrundrissen steht am Gebäude
  // (properties.cellarUnits), damit Garage, Statistik und UG-Plan – auch auf dem Server – dasselbe rechnen. Ohne Eintrag in
  // der Rückgängig-Liste; ohne Detailgrundriss bleibt die Angabe, wie sie ist.
  $effect(() => {
    if (ws.readOnly || ws.shareToken) return;
    const changes: [string, number][] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.detailing.type !== 'detailed') continue;
      const n = cellarUnitsFromPlans(o, effectivePlans(o));
      if (n !== null && n !== (o.properties as { cellarUnits?: number }).cellarUnits) changes.push([o.id, n]);
    }
    if (changes.length) untrack(() => changes.forEach(([id, n]) => ws.update(id, (x) => ({ ...x, properties: { ...x.properties, cellarUnits: n } }) as typeof x, { record: false })));
  });
  // Treppenräume und Podeste aus den Grundrissen (Nutzer 02.12.2026): am Gebäude gespeichert (properties.planCores, landingEdges),
  // damit Tiefgarage, Stellplatzzahl, Schleusen und Statistik – auch auf dem Server – mit dem wirklichen Treppenraum rechnen, auch
  // nachdem er im Grundriss-Editor verschoben wurde. Ohne Eintrag in der Rückgängig-Liste; ohne Grundriss bleibt die Angabe.
  $effect(() => {
    if (ws.readOnly || ws.shareToken) return;
    const changes: [string, PlanCoreProps][] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.detailing.type !== 'detailed') continue;
      const pc = planCoreProps(effectivePlans(o));
      if (!pc) continue;
      const cur = o.properties as { planCores?: unknown; landingEdges?: unknown };
      if (JSON.stringify([cur.planCores ?? null, cur.landingEdges ?? null]) !== JSON.stringify([pc.planCores, pc.landingEdges])) changes.push([o.id, pc]);
    }
    if (changes.length) untrack(() => changes.forEach(([id, pc]) => ws.update(id, (x) => ({ ...x, properties: { ...x.properties, ...pc } }) as typeof x, { record: false })));
  });
  // Rampe gegen die Treppenräume aus den Grundrissen (Nutzer 11.12.2026: „Die Rampe ist so gelegt worden, dass sie ein Treppenhaus
  // durchquert“): die Generierung kennt nur die Kerne der Baukörper; schneidet die gespeicherte Rampe einen Treppenraum des UG-Plans,
  // wählt die Engine eine neue Lage mit diesen Kernen (je Lage einmal, ohne Eintrag in der Rückgängig-Liste)
  const rampTried = new Set<string>();
  $effect(() => {
    if (ws.readOnly || ws.shareToken) return;
    const objs = ws.objects;
    for (const o of objs) {
      if (o.type !== 'parking' || !(o as ParkingObject).properties.garage?.ramp) continue;
      const po = o as ParkingObject;
      const key = JSON.stringify([po.id, po.properties.garage!.ramp, objs.map((x) => (x.type === 'building' ? (x.properties as { planCores?: unknown }).planCores ?? null : null))]);
      if (rampTried.has(key)) continue;
      rampTried.add(key);
      if (!rampHitsCore(po, objs)) continue;
      untrack(() => {
        const r = autoRampOf(po, objs);
        if (!r) return;
        ws.update(po.id, (x) => { const q = x as ParkingObject; return { ...q, properties: { ...q.properties, garage: { ...q.properties.garage!, ramp: rampToLocal(q, r.ramp) } } } as typeof x; }, { record: false });
      });
    }
  });

  $effect(() => {
    if (ws.evaluation) document.title = `${variantName(ws.evaluation.name)} · ${ws.project?.name ?? ''} · PLOTRA`;
  });

  $effect(() => {
    if (ws.selectedId) {
      contextSelection = null;
      ws.contextBuildings.select(null);
      ws.contextTrees.select(null);
    }
  });

  // floor plans step: apartments coloured by size in the 3D model as well (once per entering the step) –
  // nur wenn noch keine eigene Einfärbung gewählt ist; eine Wahl des Nutzers wird nicht überschrieben (Dok. 74 §8)
  // Beim Verlassen der Grundrisse wieder die vorherige Ansicht, falls die Wohnungsfarben nur automatisch gesetzt waren und der
  // Nutzer sie dort nicht geändert hat (Nutzer 01.12.2026: zurück zu Baukörper war immer die Wohnungsgrößen-Ansicht aktiv)
  let lastStep = ws.step;
  let autoUnitColor = false;
  $effect(() => {
    const st = ws.step;
    untrack(() => {
      if (st === 'plans' && lastStep !== 'plans' && ws.colorBy === 'none') {
        ws.colorBy = 'unit';
        autoUnitColor = true;
      } else if (st !== 'plans' && lastStep === 'plans') {
        if (autoUnitColor && ws.colorBy === 'unit') ws.colorBy = 'none';
        autoUnitColor = false;
      }
    });
    lastStep = st;
  });

  // Leiste des eingeklappten Panels: Name des Schritts im Arbeitsmodus (Städtebau: Gebiet, Bebauung), Taste 1–5 (lib/modes/stepBar.ts)
  const workMode = $derived(ws.project?.effectiveMode);
  const stepLabel = (s: Step) => stepName(s, workMode);
  /** Zusatz im Chip des eingeklappten Panels, wenn der Schritt einen hat („Standort · Erreichbarkeit“); sonst nur der Schrittname */
  const stepSubtitle = (s: Step): string | null => (s === 'location' ? viewLabel(siteMap.view) : null);
  const chipSub = $derived(stepSubtitle(ws.step));

  // Startansicht je Arbeitsmodus (Dok. 61 §5.2): einmal je Öffnen, sobald das Projekt (und sein Modus) geladen ist – nur ohne
  // gemerkten Schritt des Projekts (lib/modes/startView.ts); danach gilt die eigene Navigation
  let startApplied = false;
  $effect(() => {
    if (startApplied || ws.loading || ws.loadError || !ws.project) return;
    startApplied = true;
    untrack(() => {
      const start = startViewFor(ws.project?.effectiveMode, storage.get<string | null>(projectStepKey(ws.projectId), null), !!ws.shareToken);
      if (!start) return;
      if (ws.step !== start.step) ws.setStep(start.step, false);
      else storage.set(projectStepKey(ws.projectId), start.step);
      if (!start.fromMode) return;
      // Ansicht und Reiter des Standort-Plans ohne die gespeicherte Vorliebe zu überschreiben
      if (start.mapView && siteMap.view !== start.mapView) {
        siteMap.view = start.mapView;
        siteMap.selectedPoi = null;
      }
      if (start.detailTab) siteMap.detailTab = start.detailTab;
    });
  });

  // Standort-Tool (Dok. 59): Speicher öffnen, sobald das Projekt geladen ist (lädt den Analyseplan im Hintergrund, der
  // Plan im Schritt „Standort“ ist dann meist schon fertig); beim Verlassen des Arbeitsbereichs schließen
  $effect(() => {
    if (ws.loading || ws.loadError || !ws.projectId) return;
    const canEdit = !ws.readOnly && !ws.shareToken;
    const shared = !!ws.shareToken;
    const scenario = ws.evaluationId || null;
    untrack(() => siteMap.open(ws.projectId, canEdit, shared, scenario, ws.shareToken));
  });
  // Plan beim Betreten des Schritts „Standort“ (und vor Reichweiten in 3D) erneut abfragen: der Server rechnet neu, wenn
  // sich das Grundstück geändert hat; „noch kein Grundstück“ bleibt so nicht bis zum Neuladen der Seite stehen
  $effect(() => {
    const st = ws.step;
    if (st === 'location' || (st === 'design' && siteMap.scene.on)) untrack(() => siteMap.revalidate());
  });
  onDestroy(() => siteMap.close());
  onDestroy(() => projectLoad.cancel());

  const offs: (() => void)[] = [];
  onMount(() => {
    // Tiefgaragen im Hintergrund rechnen (Nutzer 11.12.2026: „Alles laggt extrem“)
    installGarageWorker();
    // Ladebild (App.svelte) nur beim Öffnen des Projekts; Variantenwechsel und Neuladen zeigen den kleinen Kreisel
    projectLoad.begin(ws.projectId);
    void ws.load();
    joinProjectRoom(ws.projectId);
    offs.push(
      on('evaluationUpdated', (p) => {
        // andere Varianten: Vorschaubilder und Vergleich neu laden
        if (p?.evaluationId && p.evaluationId !== ws.evaluationId) void client.invalidateQueries({ queryKey: qk.evaluationOverview(ws.projectId) });
        if (p?.evaluationId !== ws.evaluationId) return;
        if (p.updatedBy && p.updatedBy === $user?._id) return;
        if (p.checksum && p.checksum === ws.evaluation?.checksum) return;
        if (ws.saveState === 'saving') return;
        void ws.reloadEvaluation('remote');
      }),
      on('evaluationCreated', () => client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) })),
      on('projectUpdated', (p) => {
        // Projekt oder geöffnete Variante gelöscht, Zugang entzogen: neu laden (zeigt den Fehler); sonst still das Projekt holen
        const gone = p?.deleted || p?.removed || (Array.isArray(p?.deletedEvaluationIds) && p.deletedEvaluationIds.includes(ws.evaluationId));
        if (gone) void ws.load(ws.evaluationId);
        else void ws.refreshProject();
      }),
      on('contextBuildingsUpdated', (p) => {
        if (p?.projectId === ws.projectId) void ws.reloadContextBuildings();
      }),
      on('projectLayersUpdated', () => client.invalidateQueries({ queryKey: qk.layers(ws.projectId) }))
    );
    setLeaveGuard(() => {
      if (ws.saveState === 'failed' || ws.saveState === 'blocked' || ws.saveState === 'offline')
        return confirm(t('You have unsaved changes. Are you sure you want to leave?'));
      if (ws.saveState === 'dirty') void ws.flush();
      return true;
    });
    const onResize = () => (width = window.innerWidth);
    window.addEventListener('resize', onResize);
    offs.push(() => window.removeEventListener('resize', onResize));
  });
  onDestroy(() => {
    offs.forEach((f) => f());
    leaveProjectRoom(ws.projectId);
    setLeaveGuard(null);
    if (ws.saveState === 'dirty') void ws.flush();
  });

  function beforeUnload(e: BeforeUnloadEvent) {
    if (ws.saveState === 'dirty' || ws.saveState === 'saving' || ws.saveState === 'failed') {
      void ws.flush();
      e.preventDefault();
    }
  }

  function isTyping(e: KeyboardEvent) {
    const el = e.target as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  }

  function pickStep(step: Step) {
    if (ws.step === step) ws.setPanelOpen(!ws.panelOpen);
    else ws.setStep(step);
  }

  /** Tasten im Schritt „Standort“; true = behandelt oder bewusst ignoriert (nicht an die 3D-Szene weiterreichen) */
  function locationKey(e: KeyboardEvent, mod: boolean): boolean {
    const k = e.key;
    if (mod && (k === 's' || k === 'S')) return false;
    // Rückgängig/Wiederholen der Plan-Änderungen (Skizzen, Achsen, Grünzüge). Der Plan behandelt die Tasten selbst, solange
    // sein Skizzen-Werkzeug eingehängt ist (dann kommen sie hier nicht an); in den Schichten fehlt es – dann hier.
    if (mod && !e.defaultPrevented && (k === 'z' || k === 'Z' || k === 'y' || k === 'Y')) {
      e.preventDefault();
      if ((k === 'z' || k === 'Z') && !e.shiftKey) siteMap.undoEdits();
      else siteMap.redoEdits();
      return true;
    }
    if (mod) return true;
    if (['1', '2', '3', '4', '5', '6', '?'].includes(k) && !e.altKey) return false;
    if (k === 'Escape') {
      // erst Werkzeug, dann Auswahl aufheben (der Plan kann dieselbe Taste schon behandelt haben: dann ist nichts mehr zu tun)
      if (siteMap.tool !== 'select') siteMap.tool = 'select';
      else if (siteMap.selectedShape) siteMap.selectedShape = null;
      else if (siteMap.selectedPoi) siteMap.selectPoi(null);
      return true;
    }
    if ((k === 'Delete' || k === 'Backspace') && siteMap.selectedShape && siteMap.canEdit) {
      e.preventDefault();
      siteMap.removeShape(siteMap.selectedShape);
      siteMap.selectedShape = null;
      return true;
    }
    return true;
  }

  function onKeydown(e: KeyboardEvent) {
    if (isTyping(e)) return;
    // per Taste Ausgelöstes springt (02.12.2026): Schritte 1–5, Assistent 6, `?` und F ohne Einblendung; pointerdown setzt zurück
    ws.lastInputKeyboard = true;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    // Präsentieren: F schaltet um, Esc beendet (vor allen anderen Bedeutungen von Esc). P ist schon belegt
    // (Gebäudewerkzeug: Freiform-Polygon), F ist frei
    if (ws.presenting && e.key === 'Escape') {
      e.preventDefault();
      setPresenting(false, true);
      return;
    }
    if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat) {
      e.preventDefault();
      setPresenting(!ws.presenting, true);
      return;
    }
    // Grundriss-Editor aktiv: Tasten gehören dem Editor (Strg+Z, Entf, Pfeile) – sonst träfen sie Variante bzw. gewähltes Gebäude.
    // Ausnahme Ziffern 1–5: nutzt der Editor sie nicht (Maßeingabe → defaultPrevented), wechseln sie den Schritt wie sonst. Erst nach
    // dem Ende der Auslieferung entscheiden – der Editor hört ebenfalls am Fenster und kann nach uns an der Reihe sein.
    if (plan.editing && ws.step === 'plans') {
      if (isStepKey(e)) {
        const key = e.key;
        setTimeout(() => {
          const target = stepAfterKey(workMode, key, { consumed: e.defaultPrevented });
          if (target) pickStep(target);
        });
      }
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    // Schritt „Standort“: das Blatt deckt die Szene ab – Kamera-, Objekt- und Rückgängig-Tasten der 3D-Szene greifen nicht
    if (ws.step === 'location' && locationKey(e, mod)) return;
    if (viewport?.handleKey(e)) {
      e.preventDefault();
      return;
    }
    const k = e.key;
    if (mod && (k === 's' || k === 'S')) {
      e.preventDefault();
      void ws.flush();
    } else if (mod && (k === 'z' || k === 'Z') && !e.shiftKey) {
      e.preventDefault();
      ws.undo();
    } else if (mod && (k === 'y' || k === 'Y' || ((k === 'z' || k === 'Z') && e.shiftKey))) {
      e.preventDefault();
      ws.redo();
    } else if (mod && (k === 'c' || k === 'C') && ws.selected) {
      clipboard = deepClone($state.snapshot(ws.selected) as PlotraObject);
    } else if (mod && (k === 'v' || k === 'V') && clipboard && !ws.readOnly) {
      const copy = deepClone(clipboard);
      copy.id = uid();
      copy.transformation = { ...copy.transformation, position: { ...copy.transformation.position, x: copy.transformation.position.x + 10, y: copy.transformation.position.y - 10 } };
      // die Kopie eines Verbundteils (Dok. 69) steht für sich, sie gehört nicht zum Verbund des Originals
      if (copy.properties && 'complexId' in copy.properties) delete (copy.properties as Record<string, unknown>).complexId;
      ws.add([copy]);
      ws.selectedId = copy.id;
    } else if (k === '?') {
      shortcutsOpen = !shortcutsOpen;
    } else if (k === 'Escape') {
      if (viewport?.cancelDraw()) return;
      if (ws.parcelMode && ws.parcels.selectedIds.length) {
        ws.parcels.clear();
        return;
      }
      if (ws.tool !== 'select') ws.setTool('select');
      else if (ws.transformMode !== 'none') ws.transformMode = 'none';
      else if (sectionFocus.of(ws.selectedId) !== null) sectionFocus.clear(); // erst den Abschnitt, dann das Gebäude abwählen
      else {
        ws.selectedId = null;
        ws.selectPartOnly();
        contextSelection = null;
        ws.contextBuildings.select(null);
        ws.contextTrees.select(null);
      }
    } else if (k === 'Enter' && ws.tool === 'select' && !mod) {
      ws.setTool(ws.lastTool);
    } else if (isStepKey(e)) {
      // Tasten je Arbeitsmodus: 1–4 = sichtbare Leiste, 5 = eingeklappter/ausgeblendeter Schritt (Entwurf: 1–5 wie bisher)
      const target = stepAfterKey(workMode, k);
      if (target) pickStep(target);
    } else if (k === '6' && !mod && !e.altKey) {
      // KI-Assistent klappt wie die Schritt-Panels ein und aus
      toggleAgent();
    } else if ((k === 'b' || k === 'B') && !mod && !ws.readOnly) {
      if (ws.step !== 'design') ws.setStep('design', false);
      ws.setTool('building');
      ws.selectedId = null;
    } else if ((k === 'd' || k === 'D') && !mod && !ws.readOnly) {
      // Messwerkzeug (Werkzeugkasten Bearbeiten)
      ws.setTool(ws.tool === 'measure' ? 'select' : 'measure');
    } else if ((k === 'm' || k === 'M') && ws.selected && !ws.readOnly) {
      if (ws.tool !== 'select') ws.setTool('select');
      ws.transformMode = ws.transformMode === 'move' ? 'none' : 'move';
    } else if ((k === 'u' || k === 'U') && !mod && ws.selected?.type === 'building' && !ws.readOnly) {
      // Nutzung der Auswahl (Dok. 121 N0b; N ist schon Norden): Menü in der Auswahlleiste
      ws.useMenuOpen = true;
    } else if ((k === 'r' || k === 'R') && ws.selected && !ws.readOnly) {
      if (ws.tool !== 'select') ws.setTool('select');
      ws.transformMode = ws.transformMode === 'rotate' ? 'none' : 'rotate';
    } else if ((k === 'Delete' || k === 'Backspace') && ws.selectedId && !ws.readOnly) {
      e.preventDefault();
      // Teil eines Gebäudeverbunds: Rückfrage, ob der ganze Verbund gemeint ist (ComplexDeleteDialog)
      ws.requestRemove(ws.selectedId);
    } else if ((k === 'Delete' || k === 'Backspace') && ws.contextBuildings.selectedId !== null && !ws.readOnly) {
      e.preventDefault();
      ws.contextBuildings.remove(ws.contextBuildings.selectedId);
    } else if ((k === 'Delete' || k === 'Backspace') && ws.contextTrees.selectedId !== null && !ws.readOnly) {
      e.preventDefault();
      ws.contextTrees.remove(ws.contextTrees.selectedId);
    } else if (k.startsWith('Arrow') && ws.view && ws.tool === 'select' && e.shiftKey) {
      // Shift + arrows: pan the view
      e.preventDefault();
      ws.view.panCamera(k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0, k === 'ArrowUp' ? 1 : k === 'ArrowDown' ? -1 : 0);
    } else if ((k === '+' || k === '=' || k === '-' || k === '_') && ws.view && !mod) {
      e.preventDefault();
      ws.view.zoomCamera(k === '-' || k === '_' ? 1.25 : 0.8);
    } else if ((k === 'n' || k === 'N') && ws.view && !mod) {
      ws.view.northUp(true);
    } else if ((k === 'h' || k === 'H') && ws.view && !mod) {
      ws.view.resetView();
    } else if ((k === 'x' || k === 'X') && ws.view && !mod && !e.altKey) {
      // Explosionsaxonometrie an/aus (Planimetric-Taste X)
      ws.setExplode(!ws.explode);
    } else if (k.startsWith('Arrow') && ws.view && ws.tool === 'select') {
      e.preventDefault();
      const step = Math.PI / 18;
      if (k === 'ArrowLeft') ws.view.rotateCamera(step);
      if (k === 'ArrowRight') ws.view.rotateCamera(-step);
      if (k === 'ArrowUp') ws.view.rotateCamera(0, -step / 2);
      if (k === 'ArrowDown') ws.view.rotateCamera(0, step / 2);
    }
  }

  const narrow = $derived(width < 1024);
  const phone = $derived(width < 640);
  // Auf Telefonen ist das angedockte Panel ausgeblendet (nicht persistiert) – Öffnen erfolgt schwebend
  let phoneAgent = $state(false);
  // Projektbeschreibung aus der Grundstücksauswahl (Dok. 88): Assistent öffnen und die Beschreibung als erste Nachricht senden
  const intakeKey = `plotra.intake.${params.projectId}`;
  let intakePrompt = $state<string | null>(null);
  /** Einstieg über die Adresse (Nutzer 28.11.2026): Assistent offen und fragt, was gebaut werden soll; erste Nachricht = Beschreibung */
  let intakeAsk = $state(false);
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(intakeKey) : null;
    const v = raw ? (JSON.parse(raw) as { prompt?: string; ask?: boolean; at?: number }) : null;
    const fresh = !!v && Date.now() - (v.at ?? 0) < 30 * 60_000;
    if (fresh && v?.prompt) intakePrompt = v.prompt;
    else if (fresh && v?.ask) intakeAsk = true;
    else if (raw) sessionStorage.removeItem(intakeKey);
  } catch {
    /* kein Speicher */
  }
  // mit Beschreibung: im Schritt „Baukörper“ starten, Panel zu – die Szene zeigt, was der Assistent baut
  if (intakePrompt || intakeAsk) {
    ws.setStep('design', false);
    // nur für diesen Einstieg zu (nicht gespeichert): Chat links, Szene groß; das Panel bleibt einen Klick entfernt
    ws.panelOpen = false;
  }
  $effect(() => {
    if (!intakePrompt && !intakeAsk) return;
    if (typeof window !== 'undefined' && window.innerWidth < 768) phoneAgent = true;
    else chatLayout.update((c) => (c.open && !c.floating ? c : { ...c, open: true, floating: false, width: Math.max(c.width, 360) }));
  });
  // nur Planunterlagen ohne Beschreibung (Dok. 88 §14): nach dem Laden den Steckbrief öffnen und lesen lassen – ohne Chat
  let intakePlans: File[] = intakePrompt ? [] : intakeFiles.take(params.projectId);
  $effect(() => {
    if (!intakePlans.length || ws.loading || ws.loadError) return;
    const files = intakePlans;
    intakePlans = [];
    void readPlansFor(params.projectId, files);
  });
  // Alternative als eigene Variante (Generator-Rangliste): nach dem Laden der Kopie dort erzeugen
  let pickTaken = false;
  $effect(() => {
    if (pickTaken || ws.loading || ws.loadError) return;
    pickTaken = true;
    untrack(() => void ws.takePendingPick());
  });
  // „Assistent fragen“ / „Beheben lassen“ (Dok. 88 §14): Chatfenster öffnen; die Anfrage übernimmt der Chat selbst
  $effect(() => {
    if (!agentAsk.request || ws.readOnly) return;
    if (phone) phoneAgent = true;
    else chatLayout.update((c) => (c.open ? c : { ...c, open: true }));
  });
  function consumeIntake() {
    intakePrompt = null;
    intakeAsk = false;
    try {
      sessionStorage.removeItem(intakeKey);
    } catch {
      /* kein Speicher */
    }
  }
  const openCompare = (ids: string[]) => {
    compareIds = ids;
    compareOpen = true;
  };
  // Dok. 74 Stufe 2: am Desktop immer angedockt (kein Abdocken, kein Seitenwechsel mehr); schwebend nur auf dem Telefon
  const docked = $derived($chatLayout.open && !phone);
  const floatingOpen = $derived(phone && phoneAgent);

  // Statuszeile unter der Szene (Lovable-Entwurf `.project-status`): Koordinaten in Mono, Auswahl, Variante und Modus
  const coords = $derived.by(() => {
    const [lon, lat] = ws.referencePoint;
    if (!lon && !lat) return '';
    return t('{lat}° N · {lon}° E', { lat: formatNumber(lat, 3), lon: formatNumber(lon, 3) });
  });
  /** Grundrissblatt deckt die Szene ganz ab: Szenen-Werkzeuge ausblenden */
  // Raumprogramm (Dok. 121 N4): Schritt „Programm“ nur mit Programm; ohne Programm zurück zum Baukörper
  $effect(() => {
    const on = ws.objects.some((o) => o.type === 'program');
    programPresence.on = on;
    // erst nach dem Laden: vorher ist die Objektliste leer
    if (!on && !ws.loading && ws.step === 'program') ws.setStep('design', false);
  });
  /** Datei irgendwo auf der Arbeitsfläche abgelegt (nicht auf einer eigenen Ablage): Tabellen als Raumprogramm anbieten, sonst Upload */
  function onFileDragOver(e: DragEvent) {
    if (ws.readOnly || !e.dataTransfer?.types.includes('Files') || e.defaultPrevented) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
  async function onFileDrop(e: DragEvent) {
    const file = e.dataTransfer?.files?.[0];
    if (ws.readOnly || !file || e.defaultPrevented) return;
    e.preventDefault();
    if (ws.uploadOpen) return;
    if (await programImport.offer(file)) return;
    if (/\.(xlsx|xlsm|csv|tsv)$/i.test(file.name)) {
      notify.error(t('No room table recognised in {f}.', { f: file.name }));
      return;
    }
    programImport.dropped = file;
    ws.uploadOpen = true;
  }
  const planSheetOpen = $derived(ws.step === 'plans' && !!plan.sheet);
  const selectionText = $derived(ws.selected ? `${t('Selected')}: ${objectLabel(ws.selected)}` : contextSelection ? `${t('Selected')}: ${t('Context building')}` : t('No selection'));

  /** KI-Assistent außerhalb der Werkzeugleiste: offener Planbogen (Knopf links neben dessen Zoom) und Schritt „Standort“ (Ecke, die das Blatt frei hält) */
  /** Schritte, deren Blatt die Szene ganz abdeckt: ohne Inspektor und Szenen-Werkzeuge (Standort, Programm) */
  const sheetStep = $derived(ws.step === 'location' || (ws.step === 'program' && programPresence.on));
  const agentLoose = $derived(!ws.readOnly && (sheetStep || planSheetOpen) && !floatingOpen && !docked);
  const agentInDock = $derived(!floatingOpen && !docked && !ws.readOnly);

  /**
   * Freie Arbeitsfläche (02.12.2026, Überlagerungen): misst, was links und rechts tatsächlich belegt ist – Schritt-Panel,
   * Fassaden-Panel daneben, Inspektor – und schreibt es als --ws-panel / --ws-left / --ws-right an die Szene. Alle
   * Schwebeleisten richten sich danach, statt eine feste Panelbreite anzunehmen. Layoutmaße (offset*), nicht
   * getBoundingClientRect: das Hereingleiten der Panels (transform) soll die Leisten nicht mitziehen.
   * --ws-nav-h: Höhe der Tastenkürzel-Leiste über der Werkzeugzeile, damit Hinweise darüber ausweichen.
   */
  function freeArea(node: HTMLElement) {
    const set = (k: string, v: number | null) => (v === null ? node.style.removeProperty(k) : node.style.setProperty(k, `${Math.round(v)}px`));
    const phone = window.matchMedia('(max-width: 640px)');
    const place = () => {
      // Telefon: Panels liegen als Blatt über der Szene, die Leisten bleiben am Rand (Regeln in den Komponenten)
      if (phone.matches) return ['--ws-panel', '--ws-left', '--ws-right', '--ws-nav-h'].forEach((k) => set(k, null));
      const kids = Array.from(node.children) as HTMLElement[];
      const panel = kids.find((e) => e.classList.contains('step-panel'));
      const fe = kids.find((e) => e.classList.contains('fe'));
      const insp = kids.find((e) => e.classList.contains('inspector'));
      const nav = kids.find((e) => e.classList.contains('nav-help'));
      const rightW = insp ? node.clientWidth - insp.offsetLeft : 0;
      let panelRight = panel ? panel.offsetLeft + panel.offsetWidth : 0;
      // schmales Fenster: bleibt neben Panel, Fassaden-Panel (Mindestbreite) und Inspektor keine 360 px Szene, nimmt das
      // Fassaden-Panel den Platz des Schritt-Panels ein (Panel bleibt offen, nur verdeckt). Rechnung ohne den
      // aktuellen Zustand, damit sie nicht hin und her springt.
      const replace = !!fe && !!panel && node.clientWidth - panelRight - rightW - parseFloat(getComputedStyle(fe).minWidth || '0') - 24 < 360;
      node.classList.toggle('fe-replaces-panel', replace);
      if (replace) panelRight = 0;
      set('--ws-panel', panel ? panelRight : null);
      set('--ws-left', panel || fe ? Math.max(panelRight, fe ? fe.offsetLeft + fe.offsetWidth : 0) : null);
      set('--ws-right', insp ? rightW : null);
      set('--ws-nav-h', nav ? nav.offsetHeight + 12 : null);
    };
    // ResizeObserver meldet nach dem Layout: dort direkt messen; neue Kinder (Panel auf/zu) per Zeitgeber nachmessen
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(place, 0);
    };
    const ro = new ResizeObserver(place);
    ro.observe(node);
    const watch = () => {
      ro.disconnect();
      ro.observe(node);
      for (const e of node.querySelectorAll<HTMLElement>(':scope > :is(.step-panel, .fe, .inspector, .nav-help)')) ro.observe(e);
      later();
    };
    const mo = new MutationObserver(watch);
    mo.observe(node, { childList: true }); // Panels und Leisten sind direkte Kinder der Szene
    watch();
    return {
      destroy: () => {
        ro.disconnect();
        mo.disconnect();
        clearTimeout(timer);
      }
    };
  }

  /**
   * Planbogen offen: der Knopf steht links neben der Zoom-Leiste des Blatts, auf derselben Höhe – so verdeckt er weder
   * Plan noch Hinweiszeile. Blätter ohne Zoom (Untergeschoss, Erdgeschoss): rechts über der Hinweiszeile.
   */
  function besideSheetZoom(node: HTMLElement) {
    const main = node.parentElement!;
    const place = () => {
      const mr = main.getBoundingClientRect();
      const zr = main.querySelector<HTMLElement>('.sheet .zoom')?.getBoundingClientRect();
      const nr = main.querySelector<HTMLElement>('.sheet .note')?.getBoundingClientRect();
      if (zr && zr.width) {
        node.style.right = `${mr.right - zr.left + 8}px`;
        node.style.bottom = `${mr.bottom - zr.bottom + (zr.height - node.offsetHeight) / 2}px`;
      } else {
        node.style.right = '12px';
        node.style.bottom = `${(nr && nr.height ? mr.bottom - nr.top : 0) + 12}px`;
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    // höchstens einmal je Bild messen; das Blatt gleitet beim Öffnen herein: nach der Bewegung noch einmal setzen
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), place()));
      clearTimeout(timer);
      timer = setTimeout(place, 320);
    };
    const ro = new ResizeObserver(later);
    ro.observe(main);
    const mo = new MutationObserver(later);
    mo.observe(main, { childList: true, subtree: true });
    later();
    return {
      destroy: () => {
        ro.disconnect();
        mo.disconnect();
        cancelAnimationFrame(frame);
        clearTimeout(timer);
      }
    };
  }
</script>

<svelte:window onkeydown={onKeydown} onpointerdowncapture={() => (ws.lastInputKeyboard = false)} onbeforeunload={beforeUnload} ondragover={onFileDragOver} ondrop={onFileDrop} />

<div class="scene-page">
  <WorkspaceTopbar onShare={() => (shareOpen = true)} onInfo={() => (infoOpen = true)} onShortcuts={() => (shortcutsOpen = true)} onCompare={(ids) => { compareIds = ids; compareOpen = true; }} onAssistant={toggleAgent} assistantOpen={$chatLayout.open || phoneAgent} />
  {#if narrow && !phone}
    <div class="desktop-hint" role="status">{t('Use PLOTRA on desktop to generate more scenarios')}</div>
  {/if}

  {#if ws.loading && projectLoad.open}
    <div class="center"></div>
  {:else if ws.loading}
    <div class="center laden"><PageLoader fixed={false} label={t('Loading scenario')} /></div>
  {:else if ws.loadError}
    <div class="center">
      <p>{tServer(ws.loadError)}</p>
      <Button href="/">{t('Back to my projects')}</Button>
    </div>
  {:else}
    <div class="body" class:dock-right={$chatLayout.dock === 'right'}>
      {#if docked}
        <AgentPanel
          dock={$chatLayout.dock}
          width={phone ? width : $chatLayout.width}
          onDock={(d) => chatLayout.update((c) => ({ ...c, dock: d }))}
          onMinimize={() => chatLayout.update((c) => ({ ...c, open: false }))}
          onResize={(w) => chatLayout.update((c) => ({ ...c, width: w }))}
          onFloat={() => chatLayout.update((c) => ({ ...c, floating: true }))}
          initialPrompt={intakePrompt}
          {intakeAsk}
          onInitialConsumed={consumeIntake}
          onCompare={openCompare}
        />
      {/if}
      <main class="viewport" use:freeArea class:presenting={!!ws.presenting} class:present-instant={presentInstant} class:panel-open={ws.panelOpen} class:insp-open={width >= 768 && !sheetStep && (!!ws.selected || !!contextSelection)} aria-label={t('Scenario viewport')}>
        <Viewport bind:this={viewport} onContextLoaded={(b) => (contextBuildings = b)} onContextSelect={(c) => (contextSelection = c)} />

        {#if ws.panelOpen}
          <StepPanel
            {contextBuildings}
            onClose={() => ws.setPanelOpen(false)}
            onExport={() => (exportOpen = true)}
            onReport={() => (reportOpen = true)}
          />
        {/if}
        {#if !sheetStep}
          <!-- Kopfzeile der Szene: eingeklapptes Panel. Kein Pfad „Variante / Schritt“ mehr – beides steht schon in der Kopfzeile (Nutzer 30.11.) -->
          <div class="scene-top">
            {#if !ws.panelOpen}
              <button class="scene-btn wide" aria-expanded="false" use:tooltip={{ text: t('Show panel'), shortcut: keyForStep(workMode, ws.step), placement: 'bottom' }} onclick={() => ws.setPanelOpen(true)}>
                <Icon name="panel" size={16} /><span>{stepLabel(ws.step)}{#if chipSub}<span class="reopen-sub"> · {chipSub}</span>{/if}</span>
              </button>
            {/if}
          </div>
        {:else if !ws.panelOpen}
          <button class="panel-reopen hk-float" aria-expanded="false" use:tooltip={{ text: t('Show panel'), shortcut: keyForStep(workMode, ws.step), placement: 'right' }} onclick={() => ws.setPanelOpen(true)}>
            <span>{stepLabel(ws.step)}{#if chipSub}<span class="reopen-sub"> · {chipSub}</span>{/if}</span>
            <Icon name="chevron-right" size={16} />
          </button>
        {/if}
        {#if ws.step === 'plans' && plan.sheet}
          <!-- Untergeschosse (negative Geschossnummern): eigenes, vereinfachtes Blatt ohne Editor -->
          {#if plan.floor < 0 && !basementEditable}<BasementSheet />{:else}<PlanSheet />{/if}
        {/if}
        {#if ws.step === 'location'}
          <LocationSheet />
        {/if}
        {#if ws.step === 'program' && programPresence.on}
          <ProgramSheet />
        {/if}
        <!-- Schritt „Standort“: kein Inspektor, keine Szenen-Werkzeuge – das Blatt deckt die Szene ab -->
        {#if width >= 768 && !sheetStep}
          <Inspector
            {contextSelection}
            onClear={() => {
              ws.selectedId = null;
              ws.transformMode = 'none';
              contextSelection = null;
              ws.contextBuildings.select(null);
              ws.contextTrees.select(null);
            }}
          />
        {/if}

        {#if !ws.readOnly && !sheetStep}
          <ToolPrompt />
          <ParcelBar />
          <!-- Grundrissblatt offen: es füllt die Fläche, die Szenen-Werkzeuge gelten dort nicht (Nutzer 30.11.) -->
          {#if !planSheetOpen}<BottomToolbar showAgent={agentInDock} onAgent={toggleAgent} onPresent={() => setPresenting(!ws.presenting, false)} />{/if}
        {/if}
        {#if ws.facadeEditorOpen && !sheetStep}
          <FacadeEditor />
        {/if}
        {#if !sheetStep}
          <!-- in „Auswerten“ stehen dieselben Kennzahlen im Panel: dort keine zweite Box in der Szene (Nutzer 30.11.) -->
          {#if !(ws.step === 'review' && ws.panelOpen)}<SceneFigures shifted={!ws.panelOpen} />{/if}
          <GenSearch />
          {#if !planSheetOpen}
            <ViewToolbar />
            <SceneLegend />
          {/if}
          <RoofVolumeBar />
        {/if}

        {#if floatingOpen}
          <AgentPanel
            floating
            dock={$chatLayout.dock}
            width={Math.min($chatLayout.width, width - 32)}
            onDock={(d) => chatLayout.update((c) => ({ ...c, dock: d }))}
            onMinimize={() => (phone ? (phoneAgent = false) : chatLayout.update((c) => ({ ...c, open: false })))}
            onResize={(w) => chatLayout.update((c) => ({ ...c, width: w }))}
            onFloat={() => (phone ? (phoneAgent = false) : chatLayout.update((c) => ({ ...c, floating: false })))}
            initialPrompt={intakePrompt}
            {intakeAsk}
            onInitialConsumed={consumeIntake}
            onCompare={openCompare}
          />
        {/if}
        <!-- KI-Assistent (Nutzer 27.11.2026: Kernfunktion): sonst letzter Eintrag der Werkzeugleiste unten (BottomToolbar, 02.12.2026).
             Ohne Werkzeugleiste ein Symbolknopf an einer Stelle, die nichts verdeckt; verschwindet, solange der Assistent offen ist -->
        {#if agentLoose && planSheetOpen}
          <button class="agent-loose" use:besideSheetZoom aria-label={t('Open AI assistant')} use:tooltip={{ text: t('AI assistant'), description: t('Ask, explain, change the scenario'), shortcut: '6', placement: 'top' }} onclick={toggleAgent}>
            <span class="agent-spark"><Icon name="plotra" size={16} /></span>
          </button>
        {:else if agentLoose}
          <button class="agent-loose on-sheet" aria-label={t('Open AI assistant')} use:tooltip={{ text: t('AI assistant'), description: t('Ask, explain, change the scenario'), shortcut: '6', placement: 'top' }} onclick={toggleAgent}>
            <span class="agent-spark"><Icon name="plotra" size={16} /></span>
          </button>
        {/if}
        {#if ws.mergeAsk && !ws.computing}<MergePrompt />{/if}
        {#if ws.computing === 'generate'}
          <div class="computing" role="status"><Spinner size={20} /> {t('Generating buildings…')}</div>
        {:else if Object.keys(ws.garagePending).length}
          <div class="computing" role="status"><Spinner size={20} /> {t('Planning the underground garage…')}</div>
        {/if}
      </main>
    </div>
    <!-- Statusleiste nur mit der Auswahl; Koordinaten nur beim Messen, die Variante steht schon in der Kopfzeile (Nutzer 30.11.) -->
    <footer class="status-line" class:presenting={!!ws.presenting} class:present-instant={presentInstant} aria-label={t('Status')}>
      <span class="mono">{ws.tool === 'measure' ? coords : ''}</span>
      <span>{ws.tool === 'measure' ? t('Measure') : selectionText}</span>
      <span></span>
    </footer>
  {/if}
</div>

<ShareDialog bind:open={shareOpen} />
<ProjectInfoDialog
  bind:open={infoOpen}
  onEdit={() => {
    infoOpen = false;
    editOpen = true;
  }}
/>
<EditProjectDialog bind:open={editOpen} />
  {#if !ws.readOnly}<UploadModal /><ProgramImportDialog />{/if}
<ReportSheets bind:open={reportOpen} {contextBuildings} onExport={() => (exportOpen = true)} />
<ExportDialog bind:open={exportOpen} {contextBuildings} onLayouts={() => (reportOpen = true)} />
<ShortcutsModal bind:open={shortcutsOpen} instant={ws.lastInputKeyboard} step={ws.step} />
<ComplexDeleteDialog />
<BplanDialog />
{#if compareOpen}<CompareModal bind:open={compareOpen} ids={compareIds} />{/if}

<style>
  /* Plan-Blätter (Regelgeschoss, EG, UG): Hinweiszeile unter dem Plan in allen Geschossen gleich hoch, sonst wäre die Zeichenfläche
     je Geschoss anders hoch und der Plan spränge beim Geschosswechsel in Maßstab und Lage (Nutzer 08.12.2026); längerer Text rollt */
  :global(section.sheet > footer.note) {
    box-sizing: border-box;
    height: calc(3lh + 21px);
    overflow-y: auto;
  }
  .scene-page {
    height: 100vh;
    height: 100dvh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .desktop-hint {
    background: var(--g-900);
    color: var(--g-text);
    font-size: var(--p-schrift-12);
    text-align: center;
    padding: 0.35rem 1rem;
  }
  .center {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    padding: 16px;
    text-align: center;
  }
  /* Wechsel der Variante: das Ladebild füllt den Bereich unter der Kopfleiste */
  .center.laden {
    align-items: stretch;
    padding: 0;
  }
  /* Lovable-Editor-Rahmen (25.11.2026 abends): Chat-Spalte links auf dem Seitengrund, die Szene rechts daneben als
     gerundete Karte mit kleinem Abstand zum Fensterrand */
  .body {
    flex: 1;
    display: flex;
    gap: 0;
    min-height: 0;
    position: relative;
  }
  .body.dock-right {
    flex-direction: row-reverse;
  }
  /* --ws-left: Breite, die das angedockte Schritt-Panel links belegt. Die Schwebeelemente (Assistent, Legende,
     Werkzeugleisten, Hinweise) lesen sie, damit sie auf der freien Arbeitsfläche liegen. */
  /* 02.12.2026 (Überlagerungen): --ws-left/--ws-right/--ws-panel setzt freeArea aus den gemessenen Panels; die Klassen
     unten sind nur der erste Stand vor der Messung. --ws-mitte/--ws-frei: Mitte und Breite der freien Szene,
     --ws-unten: Oberkante der Werkzeugzeile (eine Leistenhöhe mehr, wenn die Ansichtsleiste aufsteigt). */
  .viewport {
    --ws-left: 0px;
    --ws-right: 0px;
    --ws-panel: 0px;
    --ws-mitte: calc(50% + (var(--ws-left) - var(--ws-right)) / 2);
    --ws-frei: calc(100% - var(--ws-left) - var(--ws-right));
    --ws-unten: 64px;
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    background: var(--paper);
    isolation: isolate;
  }
  @media (max-width: 640px) {
    .body {
      padding: 0;
    }
    .viewport {
      border: 0;
      border-radius: 0;
    }
  }
  .viewport.panel-open {
    --ws-left: var(--ws-panel-w);
    --ws-panel: var(--ws-panel-w);
  }
  .viewport:global(.fe-replaces-panel) > :global(.step-panel) {
    visibility: hidden;
  }
  .viewport:has(> :global(.dock.lift)) {
    --ws-unten: 116px;
  }
  /* Inspector rechts als eigene Spalte: die Ansichtsleiste rückt daneben */
  .viewport.insp-open {
    --ws-right: 272px;
  }
  @media (max-width: 640px) {
    .viewport.panel-open {
      --ws-left: 0px;
    }
  }
  /* 44-px-Leiste wie das App-Fenster der Website, Arbeitsfläche #F5F5F5 */
  .scene-page {
    --topbar-height: 48px;
    background: var(--flaeche);
    /* Grundschrift der Arbeitsfläche (17.12.2026): Panels, Leisten und schwebende Kästen erben 13 px statt 16 px vom Browser */
    font-size: var(--p-text-ui);
    line-height: var(--p-zeile-ui);
  }
  .scene-top {
    position: absolute;
    top: 12px;
    left: calc(var(--ws-left) + 14px);
    z-index: 21;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--p-schrift-11);
    color: var(--ink-60);
    pointer-events: none;
  }
  .scene-top > * { pointer-events: auto; }
  .scene-btn {
    height: var(--h-bedien);
    min-width: var(--h-bedien);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 6px;
    background: var(--white);
    border: 1px solid var(--fog);
    border-radius: var(--r-knopf);
    color: var(--slate);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .scene-btn:hover { background: var(--frost); }
}
  .scene-btn.wide { padding: 0 10px 0 8px; }
  .panel-reopen {
    position: absolute;
    top: var(--ws-gap);
    left: var(--ws-gap);
    z-index: 20;
    height: 32px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 8px 0 12px;
    border-radius: var(--r-knopf);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .panel-reopen:hover {
    background: var(--hover);
  }
}
  /* Zusatz des Schritts (z. B. gewählte Ansicht im Standort): leiser als der Schrittname */
  .reopen-sub {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .panel-reopen :global(svg) {
    color: var(--tinte-2);
  }
  /* KI-Assistent ohne Werkzeugleiste (Planbogen, Standort): weißer Symbolknopf 32 px wie die übrigen Schwebeleisten;
     Lage beim Planbogen setzt besideSheetZoom */
  .agent-loose {
    position: absolute;
    right: 12px;
    bottom: 12px;
    z-index: 30;
    width: var(--h-bedien);
    height: var(--h-bedien);
    display: grid;
    place-items: center;
    border-radius: var(--r-knopf);
    border: 0;
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    cursor: pointer;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus),
      opacity var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
    .agent-loose:hover {
      background: var(--hover);
    }
  }
  /* Präsentieren: ausgeblendet wie die übrigen Schwebeelemente (Regeln unten) */
  .viewport.presenting .agent-loose {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition:
      opacity var(--p-dauer-bedien) var(--p-kurve-aus),
      visibility 0s linear var(--p-dauer-bedien);
  }
  .viewport.present-instant .agent-loose {
    transition: none;
  }
  .agent-loose:active {
    transform: scale(0.97);
  }
  .agent-loose:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Standort: in der Ecke unten links, die das Blatt freihält (LocationSheet --loc-safe-bottom-left: 48 px + 12 px Luft;
     Blatt randlos seit 02.12.2026) */
  .agent-loose.on-sheet {
    right: auto;
    left: calc(var(--ws-left, 0px) + 12px + 8px);
    bottom: calc(12px + 8px);
  }
  .agent-spark {
    width: var(--h-mini);
    height: var(--h-mini);
    display: grid;
    place-items: center;
    border-radius: var(--r-knopf-s);
    background: color-mix(in srgb, var(--site-select) 12%, var(--sage-100));
    color: var(--site-select);
  }

  /* Präsentieren: Hinweise, Kennzahlen, Legenden, Assistent und Statuszeilen treten zurück – Szene, Kopfleiste, linkes Panel,
     Werkzeug- und Ansichtsleiste bleiben. Sanft per Klick, sofort per Taste oder bei reduzierter Bewegung. */
  .viewport :global(:is(.scene-figures, .scene-legend, .tool-prompt, .search-bar, .walk-hint, .nav-help, .computing)),
  .status-line > span {
    transition:
      opacity var(--p-dauer-bedien) var(--p-kurve-aus),
      visibility 0s linear 0s;
  }
  .viewport.presenting :global(:is(.scene-figures, .scene-legend, .tool-prompt, .search-bar, .walk-hint, .nav-help, .computing)),
  .status-line.presenting > span {
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition:
      opacity var(--p-dauer-bedien) var(--p-kurve-aus),
      visibility 0s linear var(--p-dauer-bedien);
  }
  .viewport.present-instant :global(:is(.scene-figures, .scene-legend, .tool-prompt, .search-bar, .walk-hint, .nav-help, .computing)),
  .status-line.present-instant > span {
    transition: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .viewport :global(:is(.scene-figures, .scene-legend, .tool-prompt, .search-bar, .walk-hint, .nav-help, .computing)),
    .status-line > span {
      transition: none;
    }
  }

  /* Statuszeile (Lovable `.project-status`): 28 px, weiß mit Nebel-Linie, Mono-Kleintext */
  .status-line {
    flex: none;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-abstand-zeile); /* 02.12.2026: Ebene zeile statt 10 */
    padding: 0 16px;
    background: var(--white);
    border-top: 1px solid var(--fog);
    color: var(--ink-60);
    font: var(--p-schrift-11) var(--font-family-mono);
    white-space: nowrap;
  }
  .status-line > span {
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .status-line .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-11);
  }
  @media (max-width: 640px) {
    .status-line {
      display: none;
    }
  }
  .computing {
    position: absolute;
    top: var(--ws-gap);
    left: var(--ws-mitte);
    transform: translateX(-50%);
    z-index: 30;
    background: var(--white);
    padding: 8px 12px;
    border: 1px solid var(--fog);
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
</style>
