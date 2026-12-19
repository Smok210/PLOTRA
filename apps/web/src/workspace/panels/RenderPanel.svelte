<script lang="ts">
  import { mitErweitert, panelKopf } from '../panelKopf.svelte';
  import { PAL } from '../../lib/palette.gen';
  import { matOf as facadeMatOf, resolveDesign, type FacadeDesign } from '../../lib/scene/facadeDesign';
  import { maskPreference, outlineMask } from '../../lib/scene/renderMask';
  import { panelRoof, panelWall, type PartMapInput } from '../../lib/scene/renderParts';
  import { movedBox, moveTree, plantAt, project, toScenario, type TreeMove } from '../../lib/scene/treeArrange';
  import { modelToWorld, worldToModel, type InteriorTarget } from '../../lib/scene/interiorScene';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { furnitureBack, partOfFurniture, placeFurniture } from '../../lib/workspace/planEdit';
  import { furnitureCenter } from '../../lib/workspace/planRotateBind';
  import type { FpModel } from '../../lib/workspace/floorPlanDto';
  import { walkPoints } from '../../lib/scene/streetFurniture';
  import { Matrix4 } from 'three';
  // KI-Render (Dok. 64 Stufe 1): Voreinstellungen → POST /api/render/image mit Render-Capture (schattierte Ansicht mit Materialfarbe,
  // Kanten und – falls vorhanden – Fassade aus dem Grundriss) und Linienzeichnung für die Treueprüfung. Den Prompt baut der Server.
  import { onDestroy, onMount, tick } from 'svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { PHOTOREAL_SOURCE } from '../../lib/config';
  import PanelHeader from './PanelHeader.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { renderApi } from '../../lib/api/endpoints';
  import { ApiError, Status } from '../../lib/api/http';
  import { qk } from '../../lib/query';
  import { notify, openUpgrade } from '../../lib/stores/ui';
  import { spendCredits } from '../../lib/stores/session';
  import { dayOfYear } from '../../lib/solar';
  import { buildingFloors } from '../../lib/workspace/statistics';
  import { centroid, footprintPolygon, transformPoints } from '../../lib/util/geo';
  import { downloadBlob } from '../../lib/scene/exporters';
  import { framesToVideo, videoType } from '../../lib/scene/video';
  import { on as onSocket } from '../../lib/socket';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { Render } from '../../lib/types';
  import { SceneView, type CameraPose } from '../../lib/scene/SceneView';
  import { placeStreetFurniture, streetEdges } from '../../lib/scene/streetFurniture';
  import { t, tServer, intlLocale } from '../../lib/i18n/index.svelte';
  import { objectLabel } from '../../lib/workspace/factory';

  const ws = getWorkspace();
  const client = useQueryClient();
  const renders = createQuery({ queryKey: qk.renders(ws.evaluationId), queryFn: () => renderApi.list(ws.evaluationId) });
  // Bildgrößen mit Credits; im Gratis-Tarif nur 1K, Monatsdeckel und Wasserzeichen (Dok. 64)
  const quota = createQuery({ queryKey: qk.renderQuota(), queryFn: () => renderApi.quota() });
  let size = $state<'1K' | '2K' | '4K' | null>(null);
  /** Referenzbilder als JPEG-Data-URL mit Zweck (siehe pickReference); bis zu MAX_REFERENCES (Nutzer 03.12.2026) */
  type RefImage = { id: string; src: string; name: string; purpose: 'surroundings' | 'mood' };
  const MAX_REFERENCES = 4;
  let references = $state<RefImage[]>([]);
  const reference = $derived(references.length > 0);
  // Modell (Dok. 64 Stufe 2): „Standard“ = Qwen-Image-Edit (günstiger), „Premium“ = Gemini; Gratis-Tarif nur Gemini
  let provider = $state<'gemini' | 'qwen'>('gemini');
  const qwenAvailable = $derived(!!$quota.data?.providers?.find((p) => p.id === 'qwen' && p.available));
  // mit Google-3D-Umgebung rendert immer Premium: Standard (Qwen) gibt dort das Eingabebild fast unverändert zurück (Vergleich 20.11.)
  // ebenso mit Referenzbild (Nutzer 29.11.2026: nur Gemini)
  const standardViaPremium = $derived(provider === 'qwen' && qwenAvailable && (ws.showGoogle3d || reference));
  const activeProvider = $derived(provider === 'qwen' && qwenAvailable && !ws.showGoogle3d && !reference ? 'qwen' : 'gemini');
  const providerSizes = $derived($quota.data?.providers?.find((p) => p.id === activeProvider)?.sizes ?? $quota.data?.sizes ?? []);
  const chosenSize = $derived.by(() => {
    const want = size ?? $quota.data?.defaultSize ?? '1K';
    return providerSizes.some((x) => x.size === want) ? want : (providerSizes.at(-1)?.size ?? '1K');
  });
  let style = $state('photorealistic');
  /** Renderstile mit Vorschaubild (Nutzer 17.12.): Reihenfolge = Kachelfeld */
  const RENDER_STYLE_LIST: { id: string; name: string; hint: string }[] = [
    { id: 'photorealistic', name: 'Photorealistic', hint: 'Like a photograph of the finished building' },
    { id: 'lineAndWash', name: 'Line and wash', hint: 'Ink lines with light watercolour washes' },
    { id: 'pencilSketch', name: 'Pencil sketch', hint: 'Freehand pencil sketch without colour' },
    { id: 'gouache', name: 'Gouache', hint: 'Painted in flat, matt colours' },
    { id: 'collage', name: 'Collage', hint: 'Cut-out paper and photo pieces, flat colour fields' },
    { id: 'physicalModel', name: 'Presentation model', hint: 'White model on a birch wood site model' }
  ];
  /** Stile mit echten Materialien bzw. reine Modellstile – wie MATERIAL_STYLES/MODEL_STYLES in renderPrompts.ts */
  const materialStyle = $derived(style === 'photorealistic' || style === 'collage' || style === 'gouache');
  const modelStyle = $derived(style === 'physicalModel');
  const unitCost = $derived(providerSizes.find((x) => x.size === chosenSize)?.credits ?? 3);
  /**
   * Ebenen (Dok. 115 Stufe B, Nano Banana 3): erst die Umgebung ohne Neubauten als neues HD-Foto (Google 3D nur als Vorlage), dann die
   * Neubauten per Maske hinein. Zwei Bilder; die Umgebung wird je Ansicht und Einstellungen wiederverwendet. Bis 2K, fotorealistisch.
   */
  let layered = $state(true);
  const layersPossible = $derived(!!$quota.data?.layers && style === 'photorealistic' && activeProvider === 'gemini' && chosenSize !== '4K');
  const layeredOn = $derived(layered && layersPossible && !ws.interior);
  /** Grundlage der Umgebung mit Google 3D (Nutzer 17.12.): fotografisch aus Modell + Bodenkarte oder nah am Scan */
  let envSource = $state<'photo' | 'scan'>('photo');
  /** Umgebung als eine Wahl aus drei Karten: ein Bild wie bisher, fotografisch neu gezeichnet oder nah am Google-3D-Scan */
  type EnvMode = 'single' | 'photo' | 'scan';
  const envMode = $derived<EnvMode>(!layered ? 'single' : ws.showGoogle3d ? envSource : 'photo');
  const envModes = $derived(
    [
      { id: 'single' as EnvMode, icon: 'image', name: 'Quick', sub: 'One image', hint: 'Surroundings and buildings in one image, as before.' },
      {
        id: 'photo' as EnvMode,
        icon: 'camera',
        name: 'Photographic',
        sub: 'Drawn anew',
        hint: ws.showGoogle3d
          ? 'Drawn from the 3D model and the ground map: sharp and photographic; tracks, roads and trees stay where they are, Google 3D gives colours and character.'
          : 'Surroundings and new buildings are rendered as separate layers: the surroundings are drawn anew from the 3D model, then the buildings are set in. Two images; the surroundings are reused for the same view.'
      },
      ...(ws.showGoogle3d
        ? [{ id: 'scan' as EnvMode, icon: 'globe', name: 'Close to the scan', sub: 'Like Google 3D', hint: 'Drawn over the Google 3D scan: the existing buildings stay recognisable, but trees and surfaces can look like the scan.' }]
        : [])
    ]
  );
  function setEnvMode(m: EnvMode) {
    layered = m !== 'single';
    if (m !== 'single') envSource = m;
  }

  // Innenansicht (Dok. 115 Stufe D): Raum aus dem Grundriss, Standpunkt wählbar, Vorschau des Lehmmodells mit echtem Ausblick
  // Fußgänger (Stufe D §6.1): Stadtmöbel auf den Gehwegen nahe der Kamera, Erdgeschoss je Gebäude aus der Geschossnutzung
  let streetFurnitureOn = $state(true);
  const walking = $derived(ws.walkMode === 'on');
  function streetEdgesNow() {
    const zones = ws.objects.flatMap((o) => {
      const halves = (o.properties as { streetHalfWidths?: number[] } | undefined)?.streetHalfWidths;
      if (o.type !== 'zone' || o.footprint.type !== 'polygon' || !Array.isArray(halves)) return [];
      return [{ ring: transformPoints(o.footprint.polygon, o.transformation), halves }];
    });
    return streetEdges(zones);
  }
  function streetItems() {
    return placeStreetFurniture(streetEdgesNow(), ws.view!.eyePoint()).slice(0, 120);
  }
  function groundFloorsOf(positions: Record<string, { x: number; y: number }>) {
    const fnName = new Map(ws.buildingFunctions.map((f) => [f.id, f.name]));
    return renderBuildings.flatMap((b) => {
      const pos = positions[b.id];
      if (!pos) return [];
      const d = (b as any).detailing;
      const ids: string[] = d?.type === 'detailed' ? d.blocks.map((bl: any) => bl.floorFunctionIds?.[0] ?? 'commercial') : d?.type === 'basic' ? [d.floors?.[0]?.functionId] : [d?.functionId];
      const names = ids.map((id) => `${id ?? ''} ${fnName.get(id) ?? ''}`);
      const use = names.some((n) => /office|büro/i.test(n))
        ? ('offices' as const)
        : names.some((n) => /commerc|retail|shop|gewerbe|laden|handel|gastro|caf/i.test(n))
          ? ('shops' as const)
          : ('homes' as const);
      return [{ x: pos.x, y: pos.y, use }];
    });
  }
  let interiorFloor = $state<'oak' | 'lightOak' | 'tiles' | 'screed'>('oak');
  let interiorWalls = $state<'white' | 'lime' | 'concrete'>('white');
  let interiorLight = $state<'daylight' | 'evening'>('daylight');
  let interiorPreview = $state<{ image: string; views: number } | null>(null);
  $effect(() => {
    const target = ws.interior;
    const idx = ws.interiorView;
    const view = ws.view;
    interiorPreview = null;
    if (!target || !view) return;
    const timer = setTimeout(() => {
      try {
        const shot = view.captureInterior(target, idx, 480, 360);
        interiorPreview = shot ? { image: shot.image, views: shot.views } : null;
        if (!shot) notify.error(t('No view point found in this room.'));
      } catch (e) {
        console.warn('[render] Innenansicht', e);
      }
    }, 50);
    return () => clearTimeout(timer);
  });
  async function shootInterior() {
    const target = ws.interior!;
    const shot = ws.view!.captureInterior(target, ws.interiorView, 1536, 1152);
    if (!shot) throw new Error(t('No view point found in this room.'));
    return {
      shot: { ...shot, mask: undefined as string | undefined, partMap: undefined as string | undefined, environment: undefined as string | undefined, environmentModel: undefined as string | undefined },
      ...settings(false, '4:3'),
      cameraPitchDeg: 0,
      interior: { ...shot.interior, floor: interiorFloor, walls: interiorWalls, light: interiorLight, buildingId: target.buildingId, ...(target.blockIndex !== undefined ? { blockIndex: target.blockIndex } : {}) },
      partLegend: undefined,
      buildingMaterials: undefined,
      materialLegend: undefined
    };
  }
  const sizeCost = $derived(unitCost * (layeredOn ? 2 : 1));
  const freeQuota = $derived($quota.data?.free ?? null);
  const freeLeft = $derived(freeQuota ? Math.max(0, freeQuota.limit - freeQuota.used) : null);
  const blockedFree = $derived(!!freeQuota && (freeLeft === 0 || freeQuota.paused));

  let facadeMaterial = $state('mixed');
  // Material je Gebäude (Dok. 64): gespeichert an der Variante als `properties.renderFacade` je Gebäude (normales Speichern mit Undo)
  const renderBuildings = $derived(ws.objects.filter((o) => o.type === 'building' && o.properties?.isVisible !== false));
  const savedFacade = (o: { properties?: Record<string, unknown> }) => {
    const v = o.properties?.renderFacade;
    return typeof v === 'string' && FACADE_OPTIONS.some(([k]) => k === v) ? v : null;
  };
  // eingeschaltet, sobald ein Gebäude ein eigenes Material hat; Ausschalten entfernt die gespeicherten Materialien
  let perBuilding = $state(false);
  let perBuildingInit = false;
  $effect(() => {
    if (perBuildingInit || !ws.objects.length) return;
    perBuildingInit = true;
    perBuilding = ws.objects.some((o) => o.type === 'building' && savedFacade(o));
  });
  function setPerBuilding(on: boolean) {
    perBuilding = on;
    if (on || ws.readOnly) return;
    if (!ws.objects.some((o) => o.type === 'building' && savedFacade(o))) return;
    ws.commit(
      ws.objects.map((o) => {
        if (o.type !== 'building' || !('renderFacade' in (o.properties ?? {}))) return o;
        const { renderFacade: _r, ...rest } = o.properties as Record<string, unknown>;
        return { ...o, properties: rest } as typeof o;
      })
    );
  }
  function setBuildingFacade(id: string, v: string) {
    ws.update(id, (o) => ({ ...o, properties: { ...o.properties, renderFacade: v } }) as typeof o);
  }
  const FACADE_OPTIONS = [
    ['mixed', 'Mixed'],
    ['redBrick', 'Red brick'],
    ['lightBrick', 'Light brick'],
    ['whiteRender', 'White render'],
    ['woodCladding', 'Wood cladding'],
    ['glassAndSteel', 'Glass and steel'],
    ['zinc', 'Zinc'],
    ['concrete', 'Concrete']
  ];
  /**
   * Gebäude mit eigener Fassadengestaltung (Dok. 76 §15): Die Materialauswahl hier gilt für sie nicht. Sie gehen als „wie
   * gestaltet“ ans Modell; welches Material wo sitzt, sagt die Materialkarte aus dem Capture.
   */
  const AS_MODELLED = 'asModelled';
  const designOf = (o: { properties?: Record<string, unknown> } | undefined) => (o?.properties?.facadeDesign ? resolveDesign(o.properties.facadeDesign as FacadeDesign) : null);
  const designMat = (o: { properties?: Record<string, unknown> } | undefined): string | null => (o?.properties?.facadeDesign ? AS_MODELLED : null);
  const designedCount = $derived(renderBuildings.filter((o) => designMat(o)).length);
  const allDesigned = $derived(renderBuildings.length > 0 && designedCount === renderBuildings.length);
  const matOf = (id: string) => {
    const b = ws.objects.find((o) => o.id === id);
    const own = designMat(b);
    if (own) return own;
    if (!perBuilding) return facadeMaterial;
    return (b && savedFacade(b)) ?? facadeMaterial;
  };
  let roof = $state('auto');
  let windowFrames = $state('auto');
  let groundFloor = $state('auto');
  let background = $state('auto');
  let vegetation = $state('auto');
  let light = $state('auto');
  let season = $state('auto');
  let mood = $state('natural');
  let weather = $state('partlyCloudy');
  // Belebung (Nutzer 02.12.2026: weitere Einstellungen) statt des Schalters „Menschen & Autos“
  let crowd = $state<'none' | 'few' | 'lively'>('few');
  let paving = $state('auto');
  let greening = $state('none');
  let adherence = $state('balanced');
  /**
   * Materialkarte gestalteter Gebäude (Nutzer 02.12.2026): Die Karte in reinen Farben färbte das Ergebnis ein. Standard sind jetzt
   * Grenzlinien (Schwarz auf Weiß, keine Farbe): Die Geometrie der Materialwechsel bleibt, die Farben kommen nur aus dem Eingabebild.
   */
  let materialMap = $state<'outline' | 'off'>('outline');
  let notes = $state('');
  const TIME_NAMES: Record<string, string> = { auto: 'From the sun position', morning: 'Morning', noon: 'Midday', afternoon: 'Afternoon', evening: 'Golden hour', dusk: 'Blue hour', night: 'Night' };
  const WEATHER_NAMES: Record<string, string> = { clear: 'Clear', partlyCloudy: 'Partly cloudy', overcast: 'Overcast', rain: 'Rain', snow: 'Snow', fog: 'Fog' };
  const SEASON_NAMES: Record<string, string> = { spring: 'Spring', summer: 'Summer', autumn: 'Autumn', winter: 'Winter' };
  const lightSummary = $derived(
    [light === 'auto' ? '' : t(TIME_NAMES[light] ?? light), season === 'auto' ? '' : t(SEASON_NAMES[season] ?? season), t(WEATHER_NAMES[weather] ?? weather)].filter(Boolean).join(' · ')
  );
  const facadeSummary = $derived(
    allDesigned ? t('From the facade design') : perBuilding ? t('Per building') : t(FACADE_OPTIONS.find(([k]) => k === facadeMaterial)?.[1] ?? 'Mixed')
  );
  /** wie viele Angaben vom Automatischen abweichen */
  const detailChanges = $derived(
    [roof !== 'auto', windowFrames !== 'auto', groundFloor !== 'auto', background !== 'auto', vegetation !== 'auto', paving !== 'auto', greening !== 'none', crowd !== 'few', adherence !== 'balanced'].filter(Boolean).length
  );
  const detailSummary = $derived(detailChanges ? t('{n} changed', { n: detailChanges }) : t('Automatic'));
  let loading = $state(false);

  // Referenzbild (Nutzer 29.11.2026): eigenes Foto als Vorlage für Bestand/Straßenraum oder für die Stimmung. Wird im Browser
  // auf 1536 px verkleinert und als JPEG neu kodiert (entfernt dabei auch Metadaten wie GPS); geht als letztes Bild ans Modell.
  let referenceInput = $state<HTMLInputElement | null>(null);
  const REFERENCE_MAX_BYTES = 20 * 1024 * 1024;
  /** ein Bild auf 1536 px verkleinern und als JPEG neu kodieren (entfernt Metadaten wie GPS) */
  async function toReference(file: File): Promise<string> {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1536 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return c.toDataURL('image/jpeg', 0.88);
  }
  async function pickReference(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    const free = MAX_REFERENCES - references.length;
    if (files.length > free) notify.info(t('Up to {n} reference images – the others were not added.', { n: MAX_REFERENCES }));
    for (const file of files.slice(0, Math.max(0, free))) {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        notify.error(t('Please choose a JPEG, PNG or WebP image.'));
        continue;
      }
      if (file.size > REFERENCE_MAX_BYTES) {
        notify.error(t('The image is too large (max. 20 MB).'));
        continue;
      }
      try {
        const src = await toReference(file);
        // erstes Bild: Umgebung, weitere: Stimmung (der Nutzer stellt es je Bild um)
        references = [...references, { id: Math.random().toString(36).slice(2, 9), src, name: file.name, purpose: references.length ? 'mood' : 'surroundings' }];
      } catch {
        notify.error(t("Couldn't read the image."));
      }
    }
  }
  function removeReference(id: string) {
    references = references.filter((r) => r.id !== id);
  }
  function setPurpose(id: string, purpose: 'surroundings' | 'mood') {
    references = references.map((r) => (r.id === id ? { ...r, purpose } : r));
  }
  let lightbox = $state<Render | null>(null);
  let confirmDelete = $state(false);
  /** Großansicht: Ergebnis oder eine Ebene (Umgebung, Neubau freigestellt) */
  let layerView = $state<'result' | 'environment' | 'building'>('result');
  const lightboxSrc = $derived(
    !lightbox ? '' : layerView === 'environment' && lightbox.layers ? lightbox.layers.environmentUrl : layerView === 'building' && lightbox.layers ? lightbox.layers.buildingUrl : lightbox.imageUrl
  );
  $effect(() => {
    if (!lightbox?.layers) layerView = 'result';
  });

  // Fläche ändern (Dok. 115 §4.4): Klick ins Ergebnis → Fläche aus der Bauteilkarte → neues Material → nur diese Fläche neu
  let picking = $state(false);
  let picked = $state<{ x: number; y: number; building: number | null; part: string; material: string } | null>(null);
  let fixMaterial = $state('');
  let fixing = $state(false);
  const EDITABLE_PARTS = new Set(['walls', 'trim', 'roof']);
  const ROOF_OPTIONS = [
    ['gravel', 'Gravel'],
    ['green', 'Green roof'],
    ['solar', 'Solar panels'],
    ['clayTile', 'Clay tiles'],
    ['standingSeam', 'Standing-seam metal']
  ];
  const PART_NAMES: Record<string, string> = { walls: 'Walls', trim: 'Facade trim', roof: 'Roof', awnings: 'Awnings', terrace: 'Roof terrace', pv: 'Solar panels', slabs: 'Balcony slabs', frames: 'Window frames', glazing: 'Windows', railings: 'Railings', sills: 'Window sills', doors: 'Doors' };
  const fixOptions = $derived(
    !picked
      ? []
      : picked.part === 'roof'
        ? ROOF_OPTIONS.map(([v, l]) => ({ value: `roof:${v}`, label: t(l) }))
        : FACADE_OPTIONS.filter(([v]) => v !== 'mixed').map(([v, l]) => ({ value: `panel:${v}`, label: t(l) }))
  );
  function materialName(ref: string) {
    const [ns, id] = ref.split(':');
    if (ns === 'design') return t('From the facade design');
    const hit = (ns === 'roof' ? ROOF_OPTIONS : FACADE_OPTIONS).find(([v]) => v === id);
    return hit ? t(hit[1]) : ref;
  }
  async function pickAt(e: MouseEvent) {
    if (!picking || !lightbox) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    try {
      const res = await renderApi.part(lightbox._id, { x, y });
      if (!res.part) {
        notify.info(t('Click on a surface of a new building.'));
        return;
      }
      picked = { x, y, ...res.part };
      fixMaterial = fixOptions.find((o) => o.value !== res.part!.material)?.value ?? '';
      picking = false;
    } catch (err) {
      notify.error(tServer((err as Error).message));
    }
  }
  async function applyFix() {
    if (!lightbox || !picked || !fixMaterial) return;
    fixing = true;
    try {
      const res = await renderApi.fix(lightbox._id, { x: picked.x, y: picked.y, material: fixMaterial });
      spendCredits($quota.data?.fixCredits ?? 2);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      picked = null;
      layerView = 'result';
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      fixing = false;
    }
  }
  $effect(() => {
    // anderes Rendering in der Großansicht: Auswahl und Baumanordnung zurücksetzen
    void lightbox?._id;
    picking = false;
    picked = null;
    arranging = false;
    moves = {};
    removed = {};
    planting = false;
    selectedTree = null;
  });

  // Bäume verschieben (Dok. 115 Stufe C): freistellen, ziehen (Größe nach Tiefe), übernehmen oder angleichen, optional im Modell versetzen
  let arranging = $state(false);
  let moves = $state<Record<number, TreeMove>>({});
  let treeBusy = $state<'cut' | 'save' | 'blend' | 'plant' | null>(null);
  // Dok. 117 E4: pflanzen (Klick auf den Boden, Art wählen) und löschen (Objekt anklicken, „Entfernen“)
  let removed = $state<Record<number, true>>({});
  let planting = $state(false);
  let plantObject = $state('lime');
  // Objektkatalog (Server PLANT_CATALOG): Höhe in m für die Bildhöhe an der Pflanzstelle
  const OUTDOOR: [string, string, number][] = [
    ['lime', 'Lime', 10], ['maple', 'Maple', 10], ['oak', 'Oak', 12], ['plane', 'Plane', 14], ['birch', 'Birch', 9], ['cherry', 'Ornamental cherry', 6], ['pine', 'Pine', 12],
    ['person', 'Person', 1.75], ['couple', 'Two people', 1.75], ['family', 'Parent with child', 1.75], ['cyclist', 'Cyclist', 1.8], ['car', 'Parked car', 1.5],
    ['lamp', 'Street lamp', 4.8], ['bench', 'Bench', 0.85], ['bikeRack', 'Bicycle stand', 0.8], ['planter', 'Planter', 1.1]
  ];
  const INDOOR: [string, string, number][] = [
    ['sofa', 'Sofa', 0.85], ['sessel', 'Armchair', 0.9], ['couchtisch', 'Coffee table', 0.45], ['esstisch', 'Dining table with chairs', 0.9], ['stuhl', 'Chair', 0.9],
    ['schreibtisch', 'Desk', 0.75], ['bett-doppel', 'Double bed', 0.9], ['bett-einzel', 'Single bed', 0.9], ['kleiderschrank', 'Wardrobe', 2.2], ['regal', 'Bookshelf', 2],
    ['stehlampe', 'Floor lamp', 1.6], ['zimmerpflanze', 'Indoor plant', 1.4], ['teppich', 'Rug', 0.05]
  ];
  const indoorBox = $derived(!!lightbox?.interior || (!!lightbox?.trees?.layers.length && lightbox.trees.layers.every((l) => l.kind === 'furniture')));
  const catalog = $derived(indoorBox ? INDOOR : OUTDOOR);
  $effect(() => {
    if (!catalog.some(([k]) => k === plantObject)) plantObject = catalog[0]![0];
  });
  const plantUnit = $derived($quota.data?.callCredits ?? 2);
  const groundY = () => {
    const ys = (lightbox?.trees?.layers ?? []).filter((l) => l.kind !== 'object').map((l) => l.world.y).sort((a, b) => a - b);
    return ys.length ? ys[Math.floor(ys.length / 2)]! : 0;
  };
  let selectedTree = $state<number | null>(null);
  const unplaced = $derived(lightbox?.trees ? lightbox.trees.layers.filter((l) => l.placed === false).length : 0);
  const treeChanges = $derived(Object.keys(moves).length + Object.keys(removed).length + unplaced);
  const resetTrees = () => ((moves = {}), (removed = {}), (selectedTree = null));
  // Schärfe: Pixelbreite der Objektbilder und des Ergebnisses (Server rechnet auf ≤ 2048 px); größer als 1,2 × → neu zeichnen
  let spriteW = $state<Record<number, number>>({});
  let resultW = $state(0);
  const enlargedCount = $derived.by(() => {
    if (!lightbox?.trees || !resultW) return 0;
    return lightbox.trees.layers.filter((l) => {
      const m = moves[l.key];
      return m && !removed[l.key] && m.scale > 1 && spriteW[l.key] && l.bbox.w * m.scale * resultW > 1.2 * spriteW[l.key]!;
    }).length;
  });
  async function plantClick(e: MouseEvent) {
    if (!planting || !lightbox?.trees || treeBusy) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const height = catalog.find(([k]) => k === plantObject)?.[2] ?? 10;
    // mit Kamera der Aufnahme: Bodenpunkt und Bildhöhe aus der Projektion; ohne (zerlegte Fotos): Bildhöhe grob nach der Objekthöhe
    const at = treeVp ? plantAt(treeVp, x, y, groundY(), height) : { world: undefined, heightFrac: Math.max(0.03, Math.min(0.8, (height / 10) * 0.4 * y)) };
    if (!at) {
      notify.info(t('Click on the ground, below the horizon.'));
      return;
    }
    treeBusy = 'plant';
    try {
      const res = await renderApi.plant(lightbox._id, [{ x, y, heightFrac: at.heightFrac, world: at.world, height, object: plantObject }]);
      spendCredits(plantUnit);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      planting = false;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      treeBusy = null;
    }
  }
  let alsoInModel = $state(true);
  /**
   * Möbel ↔ Grundriss (Dok. 117 §5.6): Bauteilmodell des Abschnitts, aus dem die Innenansicht stammt – bearbeiteter Stand des
   * Grundriss-Editors, sonst die Fassung beim Aufnehmen (nur solange derselbe Raum offen ist).
   */
  function planPartsOf(r: Render | null): { parts: FpModel[]; buildingId: string; blockIndex: number; transformation: InteriorTarget['transformation'] } | null {
    const it = r?.interior;
    if (!it?.buildingId) return null;
    const b = ws.objects.find((o) => o.id === it.buildingId);
    if (!b) return null;
    const blockIndex = it.blockIndex ?? 0;
    const parts = planEditor.committed(it.buildingId, blockIndex)?.res.parts ?? (ws.interior?.buildingId === it.buildingId ? [ws.interior.part] : null);
    if (!parts?.length) return null;
    const tr = b.transformation as { position: { x: number; y: number }; rotation: number };
    return { parts, buildingId: it.buildingId, blockIndex, transformation: { position: { x: tr.position.x, y: tr.position.y }, rotation: tr.rotation } };
  }
  const movedFurniture = $derived(
    lightbox?.interior?.buildingId && lightbox.trees ? Object.keys(moves).filter((k) => !removed[Number(k)] && lightbox!.trees!.layers.find((l) => l.key === Number(k))?.kind === 'furniture').length : 0
  );
  /** verschobene Möbel im Grundriss nachziehen: Versatz des Fußes (Welt) → Modellrahmen, Lage mit Wandfang wie beim Ziehen im Plan */
  function moveFurnitureInPlan(list: TreeMove[], layers: NonNullable<Render['trees']>['layers']): number {
    const pp = planPartsOf(lightbox);
    if (!pp) return 0;
    let n = 0;
    for (const m of list) {
      const l = layers.find((x) => x.key === m.key);
      if (!l || l.kind !== 'furniture' || !l.id || !m.world) continue;
      const part = partOfFurniture(pp.parts, l.id);
      const f = part?.furniture.find((x) => x.id === l.id);
      const back = part && f ? furnitureBack(part, f) : null;
      if (!part || !f || !back) continue;
      const a = worldToModel({ part, transformation: pp.transformation }, l.world);
      const b = worldToModel({ part, transformation: pp.transformation }, m.world);
      const pl = placeFurniture(part, f, [back[0] + b[0] - a[0], back[1] + b[1] - a[1]], f.rotation);
      if (planEditor.push(pp.buildingId, pp.blockIndex, { op: 'furniture.move', id: f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId })) n++;
    }
    return n;
  }
  /** Grundriss → Bild: Möbel, die im Plan woanders stehen (oder fehlen), als Verschiebungen vormerken; Speichern wie gewohnt */
  function furnitureFromPlan() {
    const pp = planPartsOf(lightbox);
    if (!pp || !lightbox?.trees || !treeVp) {
      notify.error(t('Open the floor plan of this building to take over the furniture.'));
      return;
    }
    let changed = 0;
    const next = { ...moves };
    const gone = { ...removed };
    for (const l of lightbox.trees.layers) {
      if (l.kind !== 'furniture' || !l.id) continue;
      const part = partOfFurniture(pp.parts, l.id);
      const f = part?.furniture.find((x) => x.id === l.id);
      const c = part && f ? furnitureCenter(part, f) : null;
      if (!part || !f || !c) {
        gone[l.key] = true;
        changed++;
        continue;
      }
      const w = modelToWorld({ part, transformation: pp.transformation } as InteriorTarget, c, l.world.y);
      if (Math.hypot(w.x - l.world.x, w.z - l.world.z) < 0.03) continue;
      const p = project(treeVp, w);
      const m = moveTree(treeVp, l, p.x, p.y);
      if (m) {
        next[l.key] = m;
        changed++;
      }
    }
    moves = next;
    removed = gone;
    if (!changed) notify.info(t('The furniture already matches the floor plan.'));
  }
  const treeVp = $derived(lightbox?.trees?.viewProj ? new Matrix4().fromArray(lightbox.trees.viewProj) : null);
  /** Dok. 117 E5: Personen (bei „belebt“ auch Autos) an Gehwegpunkten setzen */
  async function populate() {
    if (!lightbox?.trees) return;
    const before = lightbox.trees.layers.length;
    treeBusy = 'plant';
    try {
      const lively = lightbox.crowd === 'lively';
      const res = await renderApi.populate(lightbox._id, { count: lively ? 7 : 4, cars: lively ? 1 : 0 });
      spendCredits(plantUnit * Math.max(0, (res.trees?.layers.length ?? before) - before));
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      treeBusy = null;
    }
  }
  /** Dok. 117 E6: Objekte in Bildern ohne Baumkarte (Fotos, ältere Renderings) per Zerlegung erkennen */
  async function decompose() {
    if (!lightbox) return;
    treeBusy = 'cut';
    try {
      const res = await renderApi.decompose(lightbox._id);
      spendCredits($quota.data?.fixCredits ?? 2);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      arranging = !!res.trees?.layers.length;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      treeBusy = null;
    }
  }

  // Dok. 117 E7/E8: Wischregler Modell ↔ Bild, andere Stile, Tag bis Nacht, Ebenen-Export, Bauablauf, Schnitt
  let wipeOn = $state(false);
  let wipe = $state(50);
  let wipeDrag = false;
  let resultAspect = $state(4 / 3);
  /** angezeigte Größe des Ergebnisbilds: der Modellvergleich liegt genau darüber (der Rahmen kann breiter sein als das Bild, 16.12.) */
  let resultBox = $state<{ w: number; h: number } | null>(null);
  let resultObserver: ResizeObserver | null = null;
  function watchResult(im: HTMLImageElement) {
    resultObserver?.disconnect();
    resultObserver = new ResizeObserver(() => (resultBox = { w: im.clientWidth, h: im.clientHeight }));
    resultObserver.observe(im);
    resultBox = { w: im.clientWidth, h: im.clientHeight };
  }
  function wipeAt(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    wipe = Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100));
  }
  function wipeDown(e: PointerEvent) {
    wipeDrag = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    wipeAt(e);
  }
  const wipeMove = (e: PointerEvent) => wipeDrag && wipeAt(e);
  const wipeUp = () => (wipeDrag = false);
  function wipeKey(e: KeyboardEvent) {
    const d = e.key === 'ArrowLeft' ? -2 : e.key === 'ArrowRight' ? 2 : 0;
    if (!d) return;
    e.preventDefault();
    wipe = Math.min(100, Math.max(0, wipe + d * (e.shiftKey ? 5 : 1)));
  }
  let extraBusy = $state<string | null>(null);
  let seqOn = $state(false);
  let seqIndex = $state(0);
  let playing = $state(false);
  const STYLE_NAMES: Record<string, string> = Object.fromEntries(RENDER_STYLE_LIST.map((s) => [s.id, s.name]));
  const series = $derived(lightbox?.series ? ($renders.data ?? []).filter((r) => r.series === lightbox!.series).sort((a, b) => LIGHT_ORDER.indexOf(String(a.light)) - LIGHT_ORDER.indexOf(String(b.light))) : []);
  const LIGHT_ORDER = ['morning', 'noon', 'afternoon', 'evening', 'dusk', 'night'];
  const LIGHT_NAMES: Record<string, string> = { morning: 'Morning', noon: 'Noon', afternoon: 'Afternoon', evening: 'Evening', dusk: 'Dusk', night: 'Night' };
  $effect(() => {
    void lightbox?._id;
    wipeOn = false;
    seqOn = false;
    seqIndex = 0;
  });
  $effect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      if (seqOn && lightbox?.sequence) seqIndex = (seqIndex + 1) % lightbox.sequence.length;
      else if (series.length > 1) {
        const i = series.findIndex((r) => r._id === lightbox?._id);
        lightbox = series[(i + 1) % series.length]!;
      }
    }, 1100);
    return () => clearInterval(id);
  });
  async function runExtra(key: string, call: () => Promise<Render>, credits: number) {
    extraBusy = key;
    try {
      const res = await call();
      if (credits) spendCredits(credits);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      return res;
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
      return null;
    } finally {
      extraBusy = null;
    }
  }
  const restyle = (style: string) => lightbox && runExtra(`style:${style}`, () => renderApi.restyle(lightbox!._id, style), unitCost);
  /** Stapelbetrieb (Dok. 117 §10): halber Preis, Ergebnis kommt später (bis 24 h, meist schneller) */
  let cheapBatch = $state(false);
  const dayToNight = () =>
    lightbox &&
    runExtra(
      'relight',
      async () => {
        const res = await renderApi.relight(lightbox!._id, ['morning', 'noon', 'evening', 'night'], cheapBatch);
        if (!res.renders.length && res.source) {
          notify.info(t('Queued at half price. The images appear here when they are ready (usually within a few hours).'));
          return res.source;
        }
        return res.renders.at(-1)!;
      },
      0
    );
  const buildSequence = (ai: boolean) =>
    lightbox &&
    runExtra(ai ? 'seq-ai' : 'seq', () => renderApi.sequence(lightbox!._id, ai, ai && cheapBatch), 0).then((r) => {
      if (r?.batchJobs?.some((j) => j.kind === 'sequence' && j.state === 'running') && !r.sequence)
        notify.info(t('Queued at half price. The images appear here when they are ready (usually within a few hours).'));
      else if (r?.sequence) ((seqOn = true), (seqIndex = 0), (playing = true));
    });
  // fertiger Stapel: Liste neu laden, offenes Bild auffrischen
  onMount(() =>
    onSocket('onRenderBatchDone', async (p: { renderId: string; kind: string }) => {
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      if (lightbox?._id === p.renderId) {
        const fresh = ($renders.data ?? []).find((r) => r._id === p.renderId);
        if (fresh) lightbox = fresh;
      }
      notify.success(p.kind === 'sequence' ? t('The construction sequence is ready.') : t('The day-to-night series is ready.'));
    })
  );
  const cutaway = () => lightbox && runExtra('cut', () => renderApi.cutaway(lightbox!._id), $quota.data?.fixCredits ?? 2);
  async function exportLayers() {
    if (!lightbox) return;
    extraBusy = 'zip';
    try {
      downloadBlob(await renderApi.layersZip(lightbox._id), `plotra-ebenen-${lightbox._id}.zip`);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      extraBusy = null;
    }
  }
  /** Bauablauf oder Tag-bis-Nacht-Serie als Video (im Browser aufgenommen, kostet nichts) */
  let videoProgress = $state(0);
  async function exportVideo(kind: 'sequence' | 'series') {
    if (!lightbox) return;
    const urls = kind === 'sequence' ? (lightbox.sequence ?? []).map((f) => f.url) : series.map((r) => r.imageUrl);
    if (urls.length < 2) return;
    extraBusy = `video:${kind}`;
    videoProgress = 0;
    try {
      const { blob, ext } = await framesToVideo(urls, {
        hold: kind === 'sequence' ? 0.8 : 1.4,
        fade: kind === 'sequence' ? 0.4 : 1,
        onProgress: (f) => (videoProgress = f),
      });
      downloadBlob(blob, `plotra-${kind === 'sequence' ? 'bauablauf' : 'tag-nacht'}-${lightbox._id}.${ext}`);
    } catch (e) {
      notify.error(t((e as Error).message));
    } finally {
      extraBusy = null;
    }
  }
  const canVideo = typeof window !== 'undefined' && !!videoType();
  async function exportPsd() {
    if (!lightbox) return;
    extraBusy = 'psd';
    try {
      downloadBlob(await renderApi.layersPsd(lightbox._id), `plotra-ebenen-${lightbox._id}.psd`);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      extraBusy = null;
    }
  }
  /** Hochskalieren erst beim Export (Dok. 117 §5.8): einmal rechnen, danach liegt die Fassung bereit */
  async function upscale(size: '4K' | '8K') {
    if (!lightbox) return;
    extraBusy = size;
    try {
      const r = lightbox.upscaled?.[size] ? lightbox : await renderApi.upscale(lightbox._id, size);
      if (r !== lightbox) {
        lightbox = r;
        await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      }
      const url = r.upscaled?.[size];
      if (!url) return;
      const blob = await (await fetch(url)).blob();
      downloadBlob(blob, `render-${r._id}-${size}.${blob.type === 'image/png' ? 'png' : 'jpg'}`);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      extraBusy = null;
    }
  }
  let uploadInput = $state<HTMLInputElement | null>(null);
  async function uploadPhoto(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    (e.currentTarget as HTMLInputElement).value = '';
    if (!f) return;
    const data = await new Promise<string>((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => fail(r.error);
      r.readAsDataURL(f);
    });
    extraBusy = 'upload';
    try {
      const res = await renderApi.upload(ws.evaluationId, data);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
    } catch (err) {
      notify.error(tServer((err as Error).message) || t('The image could not be read.'));
    } finally {
      extraBusy = null;
    }
  }
  /** einzelne Bäume des Szenarios (Vegetation → Einzelbaum) lassen sich im Modell versetzen; Parks, Reihen und Kataster nicht */
  const singleTree = (id: string | null) => !!id && ws.objects.some((o) => o.id === id && o.type === 'tree');
  const movedModelTrees = $derived(lightbox?.trees ? lightbox.trees.layers.filter((l) => moves[l.key] && l.kind === 'scenario' && singleTree(l.id)).length : 0);
  async function cutTrees() {
    if (!lightbox) return;
    treeBusy = 'cut';
    try {
      const res = await renderApi.trees(lightbox._id);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      arranging = !!res.trees?.layers.length;
      if (!res.trees?.layers.length) notify.info(t('No tree could be cut out in this render.'));
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      treeBusy = null;
    }
  }
  let drag: { key: number; dx: number; dy: number; rect: DOMRect } | null = null;
  function treeDown(e: PointerEvent, key: number) {
    const layer = lightbox?.trees?.layers.find((l) => l.key === key);
    const frame = (e.currentTarget as HTMLElement).closest('.result-frame')?.getBoundingClientRect();
    if (!layer || !frame) return;
    selectedTree = key;
    planting = false;
    const foot = moves[key] ?? layer.foot;
    // Abstand Zeiger ↔ Fuß festhalten, damit der Baum nicht zum Zeiger springt
    drag = { key, dx: foot.x - (e.clientX - frame.left) / frame.width, dy: foot.y - (e.clientY - frame.top) / frame.height, rect: frame };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function treeMove(e: PointerEvent) {
    if (!drag || !lightbox?.trees) return;
    const layer = lightbox.trees.layers.find((l) => l.key === drag!.key)!;
    const x = (e.clientX - drag.rect.left) / drag.rect.width + drag.dx;
    const y = (e.clientY - drag.rect.top) / drag.rect.height + drag.dy;
    // ohne Kamera (zerlegte Fotos) nur verschieben, ohne Größenänderung
    const m = treeVp && layer.kind !== 'object' && layer.height > 0 ? moveTree(treeVp, layer, x, y) : { key: layer.key, x, y, scale: 1, world: layer.world };
    if (m) moves = { ...moves, [layer.key]: m };
  }
  function treeUp() {
    drag = null;
  }
  async function saveTrees(blend: boolean) {
    if (!lightbox?.trees) return;
    const list = Object.values(moves).filter((m) => !removed[m.key]);
    if (!treeChanges) return;
    treeBusy = blend ? 'blend' : 'save';
    try {
      const res = await renderApi.arrange(lightbox._id, {
        moves: [...list.map(({ key, x, y, scale }) => ({ key, x, y, scale })), ...Object.keys(removed).map((k) => ({ key: Number(k), x: 0, y: 0, scale: 1, remove: true }))],
        blend
      });
      const extra = enlargedCount * plantUnit;
      if (blend || extra) spendCredits((blend ? ($quota.data?.fixCredits ?? 2) : 0) + extra);
      // im Modell versetzen: nur Einzelbäume des Szenarios, Fuß aus dem Bild auf den Boden zurückgerechnet
      if (alsoInModel && !ws.readOnly) {
        const layers = lightbox.trees.layers;
        for (const m of list) {
          const l = layers.find((x) => x.key === m.key);
          if (!l || l.kind !== 'scenario' || !singleTree(l.id)) continue;
          const p = toScenario(m.world);
          ws.update(l.id!, (o) => ({ ...o, transformation: { ...o.transformation, position: { ...o.transformation.position, x: p.x, y: p.y } } }) as typeof o);
        }
        const inPlan = moveFurnitureInPlan(list, layers);
        if (inPlan) notify.success(t('{n} piece(s) of furniture moved in the floor plan', { n: inPlan }));
      }
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
      resetTrees();
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      treeBusy = null;
    }
  }

  // Rendering mit echter Umgebung: Google 3D beim Öffnen automatisch an, beim Verlassen wieder in den vorigen Zustand
  const googleAvailable = !!PHOTOREAL_SOURCE;
  let switchedGoogleOn = false;
  onMount(() => {
    if (googleAvailable && !ws.showGoogle3d) {
      ws.showGoogle3d = true;
      switchedGoogleOn = true;
    }
  });
  onDestroy(() => {
    resultObserver?.disconnect();
    if (switchedGoogleOn) ws.showGoogle3d = false;
  });

  function functionsPayload() {
    const view = ws.view;
    const fnName = new Map(ws.buildingFunctions.map((f) => [f.id, f.name]));
    const list: any[] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || list.length >= 30) continue;
      const c = centroid(transformPoints(footprintPolygon(o.footprint), o.transformation));
      const ext = view?.extent ?? { w: 600, h: 600 };
      const cx = view?.extentCenter ?? { x: 0, y: 0 };
      const ids: string[] =
        o.detailing.type === 'detailed' ? (o.detailing.blocks[0]?.floorFunctionIds ?? []) : o.detailing.type === 'basic' ? o.detailing.floors.map((f) => f.functionId) : [o.detailing.functionId];
      const floors: { floors: number; name: string }[] = [];
      for (const id of ids) {
        const name = fnName.get(id) ?? id;
        const last = floors[floors.length - 1];
        if (last?.name === name) last.floors++;
        else floors.push({ floors: 1, name });
      }
      list.push({
        x: Math.max(-1, Math.min(1, (c.x - cx.x) / (ext.w / 2))),
        y: Math.max(-1, Math.min(1, (c.y - cx.y) / (ext.h / 2))),
        floorCount: buildingFloors(o),
        floors
      });
    }
    return list;
  }

  /** Grundfarbe der geplanten Gebäude im Capture je Fassadenmaterial (das Modell veredelt nur, die Farbe gibt die Richtung vor) */
  const FACADE_COLOR: Record<string, string> = {
    mixed: PAL.fog25,
    redBrick: PAL.sunrise100,
    lightBrick: PAL.sunrise50,
    whiteRender: PAL.frost50,
    woodCladding: PAL.sunrise100,
    glassAndSteel: PAL.graphite50,
    zinc: PAL.graphite50,
    concrete: PAL.fog100
  };
  /** Seitenverhältnisse des Bildmodells (wie apps/api/src/lib/renderPrompts.ts) */
  const RATIOS = ['1:1', '4:3', '3:4', '3:2', '2:3', '5:4', '4:5', '16:9', '9:16', '21:9'] as const;
  function nearestRatio(w: number, h: number) {
    const r = w / Math.max(1, h);
    let best: (typeof RATIOS)[number] = '4:3';
    let diff = Infinity;
    for (const a of RATIOS) {
      const [x, y] = a.split(':').map(Number);
      const d = Math.abs(Math.log(r / (x / y)));
      if (d < diff) [best, diff] = [a, d];
    }
    return best;
  }
  const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

  /** Einstellungen, die den Prompt bestimmen (für Rendering und Test-Capture) */
  function settings(withPhoto: boolean, aspectRatio: string) {
    return {
      style,
      roof,
      windowFrames,
      groundFloor,
      background,
      vegetation,
      light,
      season,
      mood,
      aspectRatio,
      hasFacades: ws.facadeCount > 0,
      googleBackdrop: withPhoto,
      weather,
      timeOfDayMinutes: ws.sun.minutes,
      dayOfYear: dayOfYear(ws.sun.month, ws.sun.day),
      showPeopleAndCars: crowd !== 'none',
      crowd,
      paving,
      greening,
      adherence,
      facadeMaterial,
      notes: notes.trim().slice(0, 300),
      floorCounts: ws.objects.filter((o) => o.type === 'building').map((o) => Math.max(1, buildingFloors(o as any))),
      buildingFunctions: functionsPayload(),
      ...(ws.view?.cameraParams() ?? {})
    };
  }

  /** Ausschnitt der Aufnahme im Canvas (CSS-px): sichtbarer Teil ohne den Streifen unter dem Seitenpanel, mittig auf das Seitenverhältnis */
  function captureFrame(view: NonNullable<typeof ws.view>) {
    const rect = view.renderer.domElement.getBoundingClientRect();
    const panel = document.querySelector('.step-panel')?.getBoundingClientRect();
    const left = panel && panel.left <= rect.left + 4 && panel.right > rect.left ? Math.min(rect.width * 0.6, panel.right - rect.left) : 0;
    const vis = { x: left, y: 0, w: rect.width - left, h: rect.height };
    const aspectRatio = format === 'auto' ? nearestRatio(vis.w, vis.h) : format;
    const [rw, rh] = aspectRatio.split(':').map(Number) as [number, number];
    const cw = Math.min(vis.w, (vis.h * rw) / rh);
    const ch = Math.min(vis.h, (vis.w * rh) / rw);
    return { rect, vis, crop: { x: vis.x + (vis.w - cw) / 2, y: vis.y + (vis.h - ch) / 2, w: cw, h: ch }, aspectRatio, rw, rh };
  }

  /** Bildformat (Nutzer 16.12.): Automatisch = nächstes Format zur sichtbaren Ansicht, sonst fest; wird pro Browser gemerkt */
  const FORMAT_KEY = 'plotra.renderFormat';
  const savedFormat = typeof localStorage !== 'undefined' ? localStorage.getItem(FORMAT_KEY) : null;
  let format = $state<'auto' | (typeof RATIOS)[number]>(RATIOS.includes(savedFormat as (typeof RATIOS)[number]) ? (savedFormat as (typeof RATIOS)[number]) : 'auto');
  $effect(() => {
    try {
      localStorage.setItem(FORMAT_KEY, format);
    } catch {
      /* privates Fenster */
    }
  });
  const FORMAT_LABEL: Record<(typeof RATIOS)[number], string> = {
    '16:9': '{ratio} landscape',
    '3:2': '{ratio} landscape',
    '4:3': '{ratio} landscape',
    '5:4': '{ratio} landscape',
    '21:9': '{ratio} panorama',
    '1:1': '{ratio} square',
    '4:5': '{ratio} portrait',
    '3:4': '{ratio} portrait',
    '2:3': '{ratio} portrait',
    '9:16': '{ratio} portrait'
  };
  const FORMAT_ORDER = ['16:9', '3:2', '4:3', '5:4', '21:9', '1:1', '4:5', '3:4', '2:3', '9:16'] as const;
  /** Bildrahmen über der Ansicht: genau der Ausschnitt, der ans Modell geht (Bildschirm-px); null in der Innenansicht */
  let frameBox = $state<{ x: number; y: number; w: number; h: number; vis: { x: number; y: number; w: number; h: number }; ratio: string } | null>(null);
  $effect(() => {
    if (ws.interior) {
      frameBox = null;
      return;
    }
    void format;
    let raf = 0;
    const loop = () => {
      if (ws.view) {
        const { rect, vis, crop, aspectRatio } = captureFrame(ws.view);
        const b = { x: rect.left + crop.x, y: rect.top + crop.y, w: crop.w, h: crop.h };
        const v = { x: rect.left + vis.x, y: rect.top + vis.y, w: vis.w, h: vis.h };
        const f = frameBox;
        if (!f || f.ratio !== aspectRatio || Math.abs(f.x - b.x) + Math.abs(f.y - b.y) + Math.abs(f.w - b.w) + Math.abs(f.h - b.h) + Math.abs(f.vis.x - v.x) + Math.abs(f.vis.w - v.w) + Math.abs(f.vis.h - v.h) > 0.5)
          frameBox = { ...b, vis: v, ratio: aspectRatio };
        const pose = ws.view.cameraPose();
        const off = !!plateLock && (aspectRatio !== plateLock.ratio || !SceneView.samePose(pose, plateLock.pose));
        if (off !== lockOff) lockOff = off;
        // Kamera von der gewählten Ansicht weggedreht: Auswahl zurück auf „Aktuelle Ansicht“ (dieselbe Ansicht lässt sich wieder wählen)
        const chosen = viewId ? $views.data?.find((v) => v._id === viewId) : undefined;
        if (chosen && !SceneView.samePose(pose, chosen.pose, 0.5)) viewId = '';
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  });

  // ---- Gespeicherte Ansichten (Nutzer 16.12.): Kamera + Bildformat je Projekt, für Varianten und spätere Stände ----
  const views = createQuery({ queryKey: ['renderViews', ws.projectId], queryFn: () => renderApi.views(ws.projectId) });
  let viewId = $state('');
  let viewName = $state<string | null>(null);
  /** Ansicht anwenden: Bildformat, 3D, Kamera; der Fußgänger-Schalter folgt der Ansicht */
  function applyPose(p: CameraPose) {
    const view = ws.view;
    if (!view) return;
    if (p.format && (p.format === 'auto' || (RATIOS as readonly string[]).includes(p.format))) format = p.format as typeof format;
    if (ws.viewMode !== '3d') ws.viewMode = '3d';
    ws.walkMode = view.setCameraPose(p) ? 'on' : 'off';
  }
  function pickView(id: string) {
    viewId = id;
    const v = $views.data?.find((x) => x._id === id);
    if (v) applyPose(v.pose);
  }
  async function saveView() {
    const name = viewName?.trim();
    if (!name || !ws.view) return;
    try {
      const v = await renderApi.saveView(ws.projectId, name, { ...ws.view.cameraPose(), format });
      viewName = null;
      await client.invalidateQueries({ queryKey: ['renderViews', ws.projectId] });
      viewId = v._id;
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  async function removeView() {
    if (!viewId) return;
    try {
      await renderApi.removeView(ws.projectId, viewId);
      viewId = '';
      client.invalidateQueries({ queryKey: ['renderViews', ws.projectId] });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  // ---- Umgebung festhalten (Nutzer 16.12.): Platte eines Ebenen-Renderings bleibt, nur der Neubau wird neu eingesetzt ----
  type PlateLock = { renderId: string; pose: CameraPose; ratio: string; thumb?: string };
  const lockKey = `plotra.renderPlate.${ws.projectId}`;
  function readLock(): PlateLock | null {
    try {
      const v = JSON.parse(localStorage.getItem(lockKey) ?? 'null') as PlateLock | null;
      return v?.renderId && v.pose && v.ratio ? v : null;
    } catch {
      return null;
    }
  }
  let plateLock = $state<PlateLock | null>(typeof localStorage !== 'undefined' ? readLock() : null);
  /** Kamera oder Format weichen von der festgehaltenen Umgebung ab (im Rahmen-Takt geprüft) */
  let lockOff = $state(false);
  const canLock = (r: Render) => !!r.layers && !!r.cameraPose && !r.interior;
  function lockPlate(r: Render) {
    const pose = r.cameraPose as CameraPose;
    const ratio = String(r.aspectRatio ?? pose.format ?? '4:3');
    plateLock = { renderId: r._id, pose, ratio, thumb: r.layers?.environmentUrl };
    localStorage.setItem(lockKey, JSON.stringify(plateLock));
    applyPose({ ...pose, format: ratio });
    lightbox = null;
  }
  function releasePlate() {
    plateLock = null;
    localStorage.removeItem(lockKey);
  }

  /**
   * Eigenes Foto als Hintergrund (Dok. 117 §5.5): Foto halbdurchsichtig genau über dem Aufnahme-Ausschnitt; der Nutzer dreht die Kamera
   * (und stellt den Bildwinkel) bis Modell und Foto decken. Beim Rendern wird das Foto auf den Ausschnitt zugeschnitten und ist die Platte.
   */
  let backdrop = $state<{ name: string; url: string; img: HTMLImageElement } | null>(null);
  let backdropOpacity = $state(0.55);
  let backdropBox = $state<{ x: number; y: number; w: number; h: number } | null>(null);
  let backdropInput = $state<HTMLInputElement | null>(null);
  let fov = $state(35);
  async function pickBackdrop(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    (e.currentTarget as HTMLInputElement).value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      URL.revokeObjectURL(url);
      notify.error(t('The photo must be a JPEG or PNG image.'));
      return;
    }
    if (backdrop) URL.revokeObjectURL(backdrop.url);
    backdrop = { name: f.name, url, img };
    layered = true;
    fov = ws.view?.fovDeg ?? 35;
  }
  function clearBackdrop() {
    if (backdrop) URL.revokeObjectURL(backdrop.url);
    backdrop = null;
  }
  $effect(() => {
    backdropBox = backdrop && frameBox ? { x: frameBox.x, y: frameBox.y, w: frameBox.w, h: frameBox.h } : null;
  });
  /** Foto mittig auf width × height zuschneiden (wie object-fit: cover im Overlay), als JPEG-Base64 */
  function backdropData(width: number, height: number): string {
    const img = backdrop!.img;
    const k = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const sw = width / k;
    const sh = height / k;
    // Auflösung des Fotos nutzen (bis 2048 lange Seite), nicht nur die der Aufnahme
    const up = Math.min(2048 / Math.max(width, height), Math.max(1, sw / width));
    const c = document.createElement('canvas');
    c.width = Math.round(width * up);
    c.height = Math.round(height * up);
    c.getContext('2d')!.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.92).replace(/^data:image\/jpeg;base64,/, '');
  }
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Render-Capture in Viewport-Seitenverhältnis (lange Kante 1536 px); Fassade aus dem Grundriss vorübergehend eingeblendet */
  async function shoot() {
    if (ws.interior) return shootInterior();
    const view = ws.view!;
    const facadesWereOff = !ws.showFacade;
    try {
      if (facadesWereOff) {
        ws.showFacade = true;
        await tick();
        await frames();
      }
      const withPhoto = !!(ws.showGoogle3d && (await view.waitForGoogleTiles()));
      const { crop, aspectRatio, rw, rh } = captureFrame(view);
      const long = 1536;
      const width = rw >= rh ? long : Math.round((long * rw) / rh);
      const height = rw >= rh ? Math.round((long * rh) / rw) : long;
      const each = perBuilding || designedCount > 0;
      // gestaltete Gebäude: Baukörper in der Wandfarbe der Gestaltung (die Wandschicht liegt davor), sonst die Farbe des gewählten Materials
      const colorOf = (b: (typeof renderBuildings)[number]) => {
        const d = designOf(b);
        return d ? facadeMatOf(d.wall).color : (FACADE_COLOR[matOf(b.id)] ?? FACADE_COLOR.mixed);
      };
      const buildingColors = each ? Object.fromEntries(renderBuildings.map((b) => [b.id, colorOf(b)])) : undefined;
      const designs = renderBuildings.flatMap((b) => designOf(b) ?? []);
      // Bauteilkarte (Dok. 115 Stufe A): Wand- und Dachmaterial je Gebäude – aus der Gestaltung, sonst aus diesem Panel
      const parts: PartMapInput | undefined =
        modelStyle
          ? undefined
          : {
              buildings: Object.fromEntries(
                renderBuildings.map((b) => {
                  const d = designOf(b);
                  return [
                    b.id,
                    d
                      ? { wall: `design:${d.wall}`, roof: `design:${d.roof}`, pitchedRoof: null }
                      : { wall: panelWall(matOf(b.id)), roof: panelRoof(roof), pitchedRoof: roof === 'clayTile' || roof === 'standingSeam' ? panelRoof(roof) : null }
                  ];
                })
              ),
              skipPlainFrames: windowFrames !== 'auto'
            };
      const furnish = walking && streetFurnitureOn && materialStyle;
      // Bodenkarte für die Umgebungsplatte (Nutzer 16.12.: Gleise wurden zu Straßen); ohne Kartenbild einfach ohne
      const groundClasses = layeredOn && !!parts && (await view.prepareGroundClasses());
      const shot = view.captureForRender({
        groundClasses,
        width, height, crop, buildingColors, buildingColor: FACADE_COLOR[facadeMaterial] ?? FACADE_COLOR.mixed,
        environment: layeredOn && !!parts,
        // Bäume als verschiebbare Ebenen (Stufe C): Baumkarte und Ansicht ohne Bäume, nur fotorealistisch
        // im eigenen Foto stimmen die Modellbäume nicht mit den Fotobäumen überein → dort zerlegen statt Baumkarte
        trees: style === 'photorealistic' && activeProvider === 'gemini' && !backdrop,
        streetFurniture: furnish ? streetItems() : undefined,
        // Dok. 117: Geschosskarte für Bauablauf/Schnitt (mit Ebenen), Gehwegpunkte zum Beleben (Fußgänger)
        floors: layeredOn && !!parts,
        walk: walking ? walkPoints(streetEdgesNow(), ws.view!.eyePoint()) : undefined,
        maskMaterials: designs.length && !modelStyle ? maskPreference(designs) : undefined,
        parts,
        // Fugen, Bretter, Falze in der Materialfarbe (Dok. 115): das Modell liest das Material am Bild, ohne Kartenfarbe
        buildingPatterns: style === 'photorealistic' ? Object.fromEntries(renderBuildings.map((b) => [b.id, parts?.buildings[b.id]?.wall ?? null])) : undefined
      });
      // Material je Gebäude mit Bildposition (nur Gebäude, die im Bild sind)
      const buildingMaterials = each
        ? renderBuildings.filter((b) => shot.positions[b.id]).map((b) => ({ material: matOf(b.id), ...shot.positions[b.id] }))
        : undefined;
      const legend = shot.mask && shot.maskLegend.length ? shot.maskLegend : undefined;
      // ans Modell geht nur die Grenzlinienkarte (oder keine); die Bauteilkarte geht nur an den Server (Tabelle, Materialtreue)
      const mask = legend && materialMap === 'outline' ? await outlineMask(shot.mask!, 0) : undefined;
      const partsBody =
        shot.partMap && shot.partLegend?.length
          ? { partLegend: shot.partLegend, partPositions: Object.fromEntries(Object.entries(shot.positions).filter(([id]) => parts?.buildings[id])) }
          : {};
      const groundFloors = walking ? groundFloorsOf(shot.positions) : [];
      return {
        shot: { ...shot, mask, width, height },
        ...settings(withPhoto, aspectRatio),
        ...(groundFloors.length ? { groundFloors } : {}),
        ...(furnish ? { streetFurniture: true } : {}),
        ...partsBody,
        buildingMaterials,
        materialLegend: legend,
        ...(legend ? { materialMapKind: materialMap } : {})
      };
    } finally {
      if (facadesWereOff) ws.showFacade = false;
    }
  }

  // Admin: Test-Capture – Eingabebild, Linienzeichnung und Prompt ansehen, ohne das Modell aufzurufen
  let testShot = $state<{ image: string; lines: string; mask?: string; partMap?: string; groundMap?: string; prompt: string; model: string } | null>(null);
  async function testCapture() {
    if (!ws.view) return;
    try {
      const { shot, ...body } = await shoot();
      const withParts = shot.partMap && body.partLegend ? { ...body, partMap: shot.partMap, ...(layeredOn ? { layered: true } : {}) } : body;
      const p = await renderApi.preview(reference ? { ...withParts, referencePurposes: references.map((r) => r.purpose) } : withParts);
      // Ebenen: ans Modell geht die farbige Karte vom Server (die Grenzlinienkarte nur ohne Ebenen)
      const mask = layeredOn && shot.partMap ? p.materialMap : shot.mask;
      const prompt = p.materialMapText ? `${p.prompt}\n${p.materialMapText}` : p.prompt;
      testShot = { image: shot.image, lines: shot.lines, mask, partMap: shot.partMap, groundMap: 'groundMap' in shot ? shot.groundMap : undefined, prompt, model: p.model };
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  async function generate() {
    if (!ws.view) return;
    loading = true;
    try {
      const { shot, ...body } = await shoot();
      const b64 = (u: string) => u.replace(/^data:image\/png;base64,/, '');
      const res = await renderApi.create({
        evaluationId: ws.evaluationId,
        ...body,
        outputSize: chosenSize,
        provider: activeProvider,
        backdrop: 'studio',
        capture: b64(shot.image),
        lineDrawing: b64(shot.lines),
        ...(shot.mask && body.materialLegend ? { materialMask: b64(shot.mask) } : {}),
        ...(shot.partMap && body.partLegend ? { partMap: b64(shot.partMap) } : {}),
        ...(shot.treeMap && shot.withoutTrees && shot.trees?.length && shot.viewProj
          ? { treeMap: b64(shot.treeMap), withoutTrees: b64(shot.withoutTrees), trees: shot.trees.slice(0, 600), viewProj: shot.viewProj }
          : {}),
        ...(layeredOn && shot.environment && shot.partMap
          ? { layered: true, environment: b64(shot.environment), ...(shot.environmentModel ? { environmentModel: b64(shot.environmentModel), environmentSource: envSource } : {}) }
          : {}),
        ...(reference ? { references: references.map((r) => ({ image: r.src, purpose: r.purpose })) } : {}),
        ...('floorMap' in shot && shot.floorMap && layeredOn ? { floorMap: b64(shot.floorMap) } : {}),
        ...('groundMap' in shot && shot.groundMap && layeredOn ? { groundMap: b64(shot.groundMap) } : {}),
        ...('walkPoints' in shot && shot.walkPoints?.length && shot.viewProj ? { walkPoints: shot.walkPoints, viewProj: shot.viewProj } : {}),
        ...('sun' in shot && shot.sun ? { sunAzimuthDeg: shot.sun.azimuthDeg, sunElevationDeg: shot.sun.elevationDeg } : {}),
        ...(backdrop && layeredOn && shot.environment && 'width' in shot ? { backdropPhoto: backdropData(shot.width, shot.height) } : {}),
        ...(!ws.interior ? { cameraPose: { ...ws.view.cameraPose(), format } } : {}),
        ...(plateLock && !lockOff && layeredOn && !backdrop ? { plateFrom: plateLock.renderId } : {})
      });
      // Ebenen: die Umgebung kostet nur, wenn sie neu gerechnet wurde
      spendCredits(res.layered && res.plateCached ? unitCost : res.layered ? unitCost * 2 : unitCost);
      layerView = 'result';
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
    } catch (e) {
      const err = e as ApiError;
      const reason = err.body?.reason;
      if (err.status === Status.RequiresPlanUpgrade && (reason === 'FREE_RENDERS_USED' || reason === 'RENDER_SIZE_PLAN')) {
        notify.error(tServer(err.message));
        openUpgrade(ws.creditTrigger());
      } else if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else if (err.status === 429 && err.message !== 'The render limit has been reached.') notify.error(tServer(err.message));
      else if (err.status === 429) notify.error(t('The render limit has been reached.'));
      else if (err.status === 404 && plateLock && err.message === 'The locked surroundings are no longer available.') {
        releasePlate();
        notify.error(tServer(err.message));
      }
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      loading = false;
      client.invalidateQueries({ queryKey: qk.renderQuota() });
    }
  }

  let comparing = $state(false);
  /** `materialMap`: dasselbe Modell mit bzw. ohne Materialkarte neu rechnen (Vergleich der Kantentreue, Dok. 76 §15) */
  async function compare(r: Render, materialMap?: boolean) {
    comparing = true;
    try {
      const res = await renderApi.compare(r._id, materialMap === undefined ? {} : { materialMap });
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
    } catch (e) {
      notify.error(tServer((e as Error).message) || t('Failed to generate the render.'));
    } finally {
      comparing = false;
    }
  }

  async function download(r: Render) {
    // in der Ebenenansicht die gezeigte Ebene
    const url = r._id === lightbox?._id ? lightboxSrc : r.imageUrl;
    const suffix = url === r.imageUrl ? '' : layerView === 'environment' ? '-umgebung' : '-neubau';
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      downloadBlob(blob, `render-${r._id}${suffix}.${blob.type === 'image/jpeg' ? 'jpg' : 'png'}`);
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  }
  async function del() {
    if (!lightbox) return;
    try {
      await renderApi.remove(ws.evaluationId, lightbox._id);
      confirmDelete = false;
      lightbox = null;
      client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  mitErweitert();
</script>

<PanelHeader title={t('Render view')} beta />
<div class="form">
  {#if !ws.interior}
    <Select
      size="small"
      label={t('Image format')}
      stretch
      bind:value={format}
      options={[
        { value: 'auto', label: `${t('Automatic')} · ${format === 'auto' && frameBox ? frameBox.ratio : t('fits the view')}` },
        ...FORMAT_ORDER.map((r) => ({ value: r, label: t(FORMAT_LABEL[r], { ratio: r }) }))
      ]}
    />
    {#if viewName === null}
      <div class="view-row">
        <Select
          size="small"
          label={t('Saved views')}
          stretch
          value={viewId}
          onchange={(v: string) => pickView(v)}
          options={[{ value: '', label: $views.data?.length ? t('Current view') : t('No saved views yet') }, ...($views.data ?? []).map((v) => ({ value: v._id, label: v.name }))]}
        />
        {#if viewId}<IconButton size="small" icon="trash" label={t('Delete view')} disabled={ws.readOnly} onclick={removeView} />{/if}
        <IconButton size="small" icon="plus" label={t('Save view')} disabled={ws.readOnly} onclick={() => (viewName = '')} />
      </div>
    {:else}
      <form class="view-row" onsubmit={(e) => { e.preventDefault(); saveView(); }}>
        <!-- svelte-ignore a11y_autofocus -->
        <input class="control" maxlength="60" placeholder={t('Name of the view, e.g. corner by the tracks')} aria-label={t('Name of the view')} bind:value={viewName} autofocus />
        <Button size="small" variant="primary" type="submit" disabled={!viewName?.trim()}>{t('Save')}</Button>
        <Button size="small" variant="secondary" onclick={() => (viewName = null)}>{t('Cancel')}</Button>
      </form>
    {/if}
    {#if plateLock}
      <div class="plate-lock" class:off={lockOff}>
        {#if plateLock.thumb}<img src={plateLock.thumb} alt="" />{/if}
        <div>
          <strong use:tooltip={{ text: t('Surroundings locked'), description: t('Only the new buildings are rendered again, at half the price.') }}><Icon name="lock" size={12} /> {t('Surroundings locked')}</strong>
          {#if !layeredOn || lockOff}
            <p>{!layeredOn ? t('Only used with layers.') : t('View changed – surroundings no longer fit.')}</p>
          {/if}
          <div class="plate-actions">
            {#if lockOff}<button type="button" class="link" onclick={() => plateLock && applyPose({ ...plateLock.pose, format: plateLock.ratio })}>{t('Restore view')}</button>{/if}
            <button type="button" class="link" onclick={releasePlate}>{t('Release')}</button>
          </div>
        </div>
      </div>
    {/if}
  {/if}
  <div class="sect style-pick" role="radiogroup" aria-label={t('Style')}>
    <span class="sect-title">{t('Style')}</span>
    <div class="style-grid">
      {#each RENDER_STYLE_LIST as st (st.id)}
        <button type="button" role="radio" aria-checked={style === st.id} class="style-tile" class:on={style === st.id} title={t(st.hint)} onclick={() => (style = st.id)}>
          <i class="style-thumb"><img src="/render-stile/{st.id}.jpg" alt="" loading="lazy" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} /></i>
          <span>{t(st.name)}</span>
        </button>
      {/each}
    </div>
  </div>
  {#if ws.interior}
    <div class="interior-card">
      <div class="interior-head">
        <Icon name="image" size={14} />
        <span class="interior-title">{t('Interior view')} · {ws.interior.title}</span>
        <IconButton size="small" icon="x" label={t('Back to the exterior view')} onclick={() => (ws.interior = null)} />
      </div>
      {#if interiorPreview}
        <img class="interior-preview" src={interiorPreview.image} alt={t('Interior view')} />
      {:else}
        <div class="interior-preview empty">{t('Building the room …')}</div>
      {/if}
      {#if (interiorPreview?.views ?? 0) > 1}
        <Button size="small" icon="refresh" stretch onclick={() => (ws.interiorView += 1)}>{t('Other view point ({i} of {n})', { i: (ws.interiorView % interiorPreview!.views) + 1, n: interiorPreview!.views })}</Button>
      {/if}
      {#if materialStyle}
        <Select size="small" label={t('Floor')} stretch bind:value={interiorFloor} options={[{ value: 'oak', label: t('Oak parquet') }, { value: 'lightOak', label: t('Light oak boards') }, { value: 'tiles', label: t('Stone-look tiles') }, { value: 'screed', label: t('Polished screed') }]} />
        <Select size="small" label={t('Walls')} stretch bind:value={interiorWalls} options={[{ value: 'white', label: t('White plaster') }, { value: 'lime', label: t('Lime plaster') }, { value: 'concrete', label: t('Fair-faced concrete') }]} />
      {/if}
      <div class="choice">
        <span class="label">{t('Light')}</span>
        <SegmentedControl value={interiorLight} label={t('Light')} stretch options={[{ value: 'daylight', label: t('Daylight') }, { value: 'evening', label: t('Evening, lamps on') }]} onchange={(v) => (interiorLight = v as 'daylight' | 'evening')} />
      </div>
    </div>
  {/if}
  {#if layersPossible && !ws.interior}
    <!-- Umgebung als Bildkarten (Nutzer 17.12.: Panel zu textlastig) – Erklärung im Tooltip statt im Fließtext -->
    <div class="sect">
      <span class="sect-title">{t('Surroundings')}</span>
      <div class="env-grid" role="radiogroup" aria-label={t('Surroundings')} style="--n: {envModes.length}">
        {#each envModes as m (m.id)}
          <button type="button" role="radio" aria-checked={envMode === m.id} class="env-card" class:on={envMode === m.id} onclick={() => setEnvMode(m.id)} use:tooltip={{ text: t(m.name), description: t(m.hint), placement: 'top' }}>
            <Icon name={m.icon} size={18} />
            <span class="env-name">{t(m.name)}</span>
            <span class="env-sub">{t(m.sub)}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <div class="groups">
  {#if !modelStyle && !ws.interior}
    <Disclosure id="render-facade" icon="facade" title={t('Facade')} summary={facadeSummary}>
      <div class="group-body">
        {#if !allDesigned}
          <Select
            size="small"
            label={perBuilding || designedCount ? t('Facade material (other buildings)') : t('Facade material')}
            stretch
            bind:value={facadeMaterial}
            options={FACADE_OPTIONS.map(([value, label]) => ({ value, label: t(label) }))}
          />
        {/if}
        {#if designedCount}
          <!-- Materialgrenzen (Nutzer 02.12.2026): Linien statt Farbflächen, damit keine Kartenfarbe ins Bild gerät -->
          <div class="choice">
          <span class="label">{t('Material boundaries')} <span use:tooltip={{ text: t('Material boundaries'), description: materialMap === 'outline' ? t('The model gets the material boundaries as black lines, without colours. Keeps materials in place.') : t('The model only gets the material names. Boundaries may shift.') }}><Icon name="info" size={13} /></span></span>
          <SegmentedControl
            value={materialMap}
            label={t('Material boundaries')}
            stretch
            options={[
              { value: 'outline', label: t('As lines') },
              { value: 'off', label: t('Text only') }
            ]}
            onchange={(v) => (materialMap = v as 'outline' | 'off')}
          />
          </div>
        {/if}
        {#if renderBuildings.length - designedCount > 1}
          <Checkbox checked={perBuilding} disabled={ws.readOnly} onchange={(v: boolean) => setPerBuilding(v)} label={t('Material per building')} />
          {#if perBuilding}
            <div class="per-building">
              {#each renderBuildings.filter((x) => !designMat(x)) as b (b.id)}
                <Select
                  size="small"
                  label={objectLabel(b)}
                  stretch
                  value={matOf(b.id)}
                  disabled={ws.readOnly}
                  onchange={(v: string) => setBuildingFacade(b.id, v)}
                  options={FACADE_OPTIONS.map(([value, label]) => ({ value, label: t(label) }))}
                />
              {/each}
            </div>
          {/if}
        {/if}
      </div>
    </Disclosure>
    <Disclosure id="render-light" icon="sun" title={t('Light and weather')} summary={lightSummary}>
      <div class="group-body">
        <Select
          size="small"
          label={t('Time of day')}
          stretch
          bind:value={light}
          options={[
            ['auto', 'From the sun position'],
            ['morning', 'Morning'],
            ['noon', 'Midday'],
            ['afternoon', 'Afternoon'],
            ['evening', 'Golden hour'],
            ['dusk', 'Blue hour'],
            ['night', 'Night']
          ].map(([value, label]) => ({ value, label: t(label) }))}
        />
        <Select
          size="small"
          label={t('Season')}
          stretch
          bind:value={season}
          options={[
            ['auto', 'From the sun date'],
            ['spring', 'Spring'],
            ['summer', 'Summer'],
            ['autumn', 'Autumn'],
            ['winter', 'Winter']
          ].map(([value, label]) => ({ value, label: t(label) }))}
        />
        <Select
          size="small"
          label={t('Weather')}
          stretch
          bind:value={weather}
          options={[
            ['clear', 'Clear'],
            ['partlyCloudy', 'Partly cloudy'],
            ['overcast', 'Overcast'],
            ['rain', 'Rain'],
            ['snow', 'Snow'],
            ['fog', 'Fog']
          ].map(([value, label]) => ({ value, label: t(label) }))}
        />
        <Select
          size="small"
          label={t('Light mood')}
          stretch
          bind:value={mood}
          options={[
            ['natural', 'Natural'],
            ['warm', 'Warm and inviting'],
            ['crisp', 'Bright and crisp'],
            ['soft', 'Soft and calm'],
            ['dramatic', 'Dramatic'],
            ['hazy', 'Hazy and atmospheric']
          ].map(([value, label]) => ({ value, label: t(label) }))}
        />
      </div>
    </Disclosure>
    <!-- Freiraum und Details nur in den erweiterten Einstellungen (Nutzer 19.12.2026) -->
    {#if panelKopf.erweitert}
    <Disclosure id="render-details" icon="tree" title={t('Open space and details')} summary={detailSummary}>
      <div class="group-body">
        <div class="group-body flush">
          <Select
            size="small"
            label={t('Roof')}
            stretch
            bind:value={roof}
            options={[
              ['auto', 'Automatic'],
              ['gravel', 'Gravel'],
              ['green', 'Green roof'],
              ['solar', 'Solar panels'],
              ['clayTile', 'Clay tiles'],
              ['standingSeam', 'Standing-seam metal']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          <Select
            size="small"
            label={t('Window frames')}
            stretch
            bind:value={windowFrames}
            options={[
              ['auto', 'Automatic'],
              ['anthracite', 'Anthracite'],
              ['white', 'White'],
              ['timber', 'Timber'],
              ['aluminium', 'Aluminium']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          <Select
            size="small"
            label={t('Ground floor')}
            stretch
            bind:value={groundFloor}
            options={[
              ['auto', 'From the building uses'],
              ['shops', 'Shops and cafés'],
              ['residential', 'Apartments with front gardens'],
              ['office', 'Offices']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          <Select
            size="small"
            label={t('People and cars')}
            stretch
            bind:value={crowd}
            options={[
              ['none', 'No people or cars'],
              ['few', 'A few'],
              ['lively', 'Lively']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          <Select
            size="small"
            label={t('Planting')}
            stretch
            bind:value={vegetation}
            options={[
              ['auto', 'Automatic'],
              ['streetTrees', 'Trees'],
              ['meadow', 'Wild meadow'],
              ['lawn', 'Lawn and shrubs'],
              ['none', 'No added planting']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          {#if style !== 'lineAndWash'}
          <Select
            size="small"
            label={t('Paths and squares')}
            stretch
            bind:value={paving}
            options={[
              ['auto', 'Automatic'],
              ['concretePavers', 'Concrete pavers'],
              ['naturalStone', 'Natural stone'],
              ['asphalt', 'Asphalt'],
              ['gravel', 'Gravel surface']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          <Select
            size="small"
            label={t('Facade greening')}
            stretch
            bind:value={greening}
            options={[
              ['none', 'No greening'],
              ['climbers', 'Climbing plants'],
              ['balconyPlants', 'Balcony planting']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          {/if}
          {#if !ws.showGoogle3d}
          <Select
            size="small"
            label={t('Surroundings')}
            stretch
            bind:value={background}
            options={[
              ['auto', 'From the 3D context'],
              ['urban', 'City quarter'],
              ['suburban', 'Suburb'],
              ['rural', 'Countryside'],
              ['studio', 'Plain backdrop']
            ].map(([value, label]) => ({ value, label: t(label) }))}
          />
          {/if}
        </div>
        {#if walking && materialStyle}
          <Checkbox checked={streetFurnitureOn} onchange={(v: boolean) => (streetFurnitureOn = v)} label={t('Add street furniture')} />
        {/if}
        <div class="choice">
        <span class="label">{t('Faithfulness to the model')} <span use:tooltip={{ text: t('Faithfulness to the model'), description: adherence === 'strict' ? t('Only surfaces, light and planting change.') : adherence === 'creative' ? t('Small facade details and richer planting may be added; volumes and openings stay.') : t('Refines the model without inventing new elements.') }}><Icon name="info" size={13} /></span></span>
        <SegmentedControl
          value={adherence}
          label={t('Faithfulness to the model')}
          stretch
          options={[
            { value: 'strict', label: t('Strict') },
            { value: 'balanced', label: t('Balanced') },
            { value: 'creative', label: t('Creative') }
          ]}
          onchange={(v) => (adherence = v)}
        />
        </div>
      </div>
    </Disclosure>
    {/if}
  {/if}
    <!-- Referenzbilder und Notizen nur in den erweiterten Einstellungen (Nutzer 19.12.2026) -->
    {#if panelKopf.erweitert}
    <Disclosure id="render-refs" icon="image" title={t('Reference images')} summary={references.length ? t('{n} image(s)', { n: references.length }) : t('None added')}>
      <div class="group-body">
      <div class="reference">
        <span class="label">{t('Reference images')} <span class="optional">{t('optional, up to {n}', { n: MAX_REFERENCES })}</span></span>
        <input bind:this={referenceInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onchange={pickReference} />
        {#each references as r (r.id)}
          <div class="ref-item">
            <div class="ref-card">
              <img src={r.src} alt={t('Reference image')} />
              <span class="ref-name" title={r.name}>{r.name}</span>
              <IconButton icon="trash" label={t('Remove reference image')} variant="ghost" onclick={() => removeReference(r.id)} />
            </div>
            <SegmentedControl
              value={r.purpose}
              label={t('Use the reference for')}
              stretch
              options={[
                { value: 'surroundings', label: t('Surroundings') },
                { value: 'mood', label: t('Mood and style') }
              ]}
              onchange={(v) => setPurpose(r.id, v as 'surroundings' | 'mood')}
            />
          </div>
        {/each}
        {#if references.length < MAX_REFERENCES}
          <Button icon="upload" size="small" stretch disabled={ws.readOnly} onclick={() => referenceInput?.click()}>{references.length ? t('Add another reference image') : t('Upload reference images')}</Button>
        {/if}
      </div>
      </div>
    </Disclosure>
    <Disclosure id="render-notes" icon="pencil" title={t('Notes')} summary={notes.trim() ? notes.trim() : t('None added')}>
      <div class="group-body">
        <label class="label" for="render-notes">{t('Notes')} <span use:tooltip={{ text: t('Notes'), description: t('Describe details you want to see in the render (max. 300 characters).') }}><Icon name="info" size={13} /></span></label>
        <textarea id="render-notes" class="control" rows="3" maxlength="300" placeholder={t('Corten cladding on the tower, a market with stalls on the square…')} bind:value={notes}></textarea>
      </div>
    </Disclosure>
    {/if}
  </div>
  {#if $quota.data}
    <!-- Modellwahl entfällt (Dok. 74 §12): gerendert wird mit Premium -->
    <Select
      size="small"
      label={t('Image size')}
      stretch
      value={chosenSize}
      onchange={(v: string) => (size = v as '1K' | '2K' | '4K')}
      options={providerSizes.map((x) => ({
        value: x.size,
        label: t('{size} · {credits} credits', { size: x.size, credits: x.credits }),
        disabled: !($quota.data?.sizes.find((y) => y.size === x.size)?.allowed ?? true)
      }))}
    />
    {#if freeQuota}
      <p class="env-note">
        {#if freeQuota.paused}{t('Free renders paused for today.')}
        {:else}{t('{left} of {limit} free renders left this month · 1K with watermark', { left: freeLeft ?? 0, limit: freeQuota.limit })}{/if}
        <button type="button" class="link" onclick={() => openUpgrade(ws.creditTrigger())}>{t('Upgrade for 2K/4K without watermark')}</button>
      </p>
    {/if}
  {/if}
  {#if ws.showGoogle3d && !ws.google3dNote.startsWith('Google 3D')}<p class="env-note">{t('Surroundings: Google 3D (photorealistic)')}</p>{/if}
  <Button variant="primary" stretch {loading} disabled={ws.readOnly || blockedFree || (!!plateLock && lockOff && layeredOn && !ws.interior)} onclick={generate}>{t('Generate render')}</Button>
  {#if $quota.data?.admin}<Button stretch onclick={testCapture}>{t('Test capture (admin)')}</Button>{/if}
  {#if $quota.data?.layers}
    <input bind:this={uploadInput} type="file" accept="image/jpeg,image/png" hidden onchange={uploadPhoto} />
    <Button stretch variant="secondary" icon="upload" loading={extraBusy === 'upload'} disabled={ws.readOnly} onclick={() => uploadInput?.click()}>{t('Upload own photo')}</Button>
    {#if !ws.interior}
      <input bind:this={backdropInput} type="file" accept="image/jpeg,image/png" hidden onchange={pickBackdrop} />
      {#if backdrop}
        <div class="extra-card">
          <span class="label" use:tooltip={{ text: t('Design in your photo'), description: t('Turn and move the view until the model sits on the photo, then generate. The photo becomes the background; only the new buildings are added.') }}>{t('Design in your photo')}: {backdrop.name}</span>
          <label class="label" for="backdrop-opacity">{t('Photo opacity')}</label>
          <input id="backdrop-opacity" class="wipe-range" type="range" min="0" max="1" step="0.05" bind:value={backdropOpacity} />
          <label class="label" for="backdrop-fov">{t('Lens angle')} {Math.round(fov)}°</label>
          <input id="backdrop-fov" class="wipe-range" type="range" min="15" max="90" step="1" bind:value={fov} oninput={() => ws.view?.setFov(fov)} />
          {#if !layeredOn}<p class="design-note">{t('Needs a paid plan, photorealistic style and layers.')}</p>{/if}
          <Button size="small" variant="secondary" onclick={clearBackdrop}>{t('Remove photo')}</Button>
        </div>
      {:else}
        <Button stretch variant="secondary" icon="image" disabled={ws.readOnly} onclick={() => backdropInput?.click()}>{t('Place design in your photo')}</Button>
      {/if}
    {/if}
  {/if}
  {#if frameBox && !lightbox}
    <!-- Bildrahmen: genau der Ausschnitt, der ans Modell geht; außen abgedunkelt (nur über der sichtbaren Ansicht, nicht über dem Panel) -->
    <div use:portal class="render-frame-dim" style="left:{frameBox.vis.x}px;top:{frameBox.vis.y}px;width:{frameBox.vis.w}px;height:{frameBox.vis.h}px" aria-hidden="true">
      <div class="render-frame" style="left:{frameBox.x - frameBox.vis.x}px;top:{frameBox.y - frameBox.vis.y}px;width:{frameBox.w}px;height:{frameBox.h}px">
        <span class="render-frame-label">{frameBox.ratio}</span>
      </div>
    </div>
  {/if}
  {#if backdrop && backdropBox}
    <div
      use:portal
      class="photo-overlay"
      style="left:{backdropBox.x}px;top:{backdropBox.y}px;width:{backdropBox.w}px;height:{backdropBox.h}px"
      aria-hidden="true"
    >
      <img src={backdrop.url} alt="" style="opacity:{backdropOpacity}" />
      <div class="photo-horizon"></div>
    </div>
  {/if}
  {#if loading}<div class="skeleton-box placeholder" aria-label={t('Render in progress')}></div>{/if}
  {#if ($renders.data ?? []).length}
    <div class="gallery">
      {#each $renders.data ?? [] as r (r._id)}
        <button class="thumb" aria-label={t('Open render from {date}', { date: new Date(r.createdAt).toLocaleString(intlLocale()) })} onclick={() => (lightbox = r)}>
          <img src={r.thumbnailUrl ?? r.imageUrl} alt="" loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
</div>

<Modal open={!!lightbox} onclose={() => (lightbox = null)} variant="lightbox" width="96vw" padded={false}>
  {#if lightbox}
    <div class="result-frame" class:checker={layerView === 'building'}>
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <img
        src={arranging && lightbox.trees ? lightbox.trees.clearedUrl : seqOn && lightbox.sequence ? (lightbox.sequence[seqIndex]?.url ?? lightboxSrc) : lightboxSrc}
        alt={t('AI render of the scenario')}
        class:picking={picking || planting}
        onload={(e) => {
          const im = e.currentTarget as HTMLImageElement;
          resultW = im.naturalWidth * Math.min(1, 2048 / Math.max(im.naturalWidth, im.naturalHeight));
          resultAspect = im.naturalWidth / Math.max(1, im.naturalHeight);
          watchResult(im);
        }}
        onclick={(e) => (planting ? plantClick(e) : arranging ? (selectedTree = null) : pickAt(e))}
      />
      {#if arranging && lightbox.trees}
        {#each [...lightbox.trees.layers].filter((l) => !removed[l.key]).sort((a, b) => (moves[a.key]?.y ?? a.foot.y) - (moves[b.key]?.y ?? b.foot.y)) as l (l.key)}
          {@const m = moves[l.key]}
          {@const b = m ? movedBox(l, m) : l.bbox}
          <img
            class="tree-layer"
            class:moved={!!m || l.placed === false}
            class:selected={selectedTree === l.key}
            src={l.url}
            alt={t('Tree')}
            onload={(e) => (spriteW = { ...spriteW, [l.key]: (e.currentTarget as HTMLImageElement).naturalWidth })}
            draggable="false"
            style="left: {b.x * 100}%; top: {b.y * 100}%; width: {b.w * 100}%; height: {b.h * 100}%"
            onpointerdown={(e) => treeDown(e, l.key)}
            onpointermove={treeMove}
            onpointerup={treeUp}
            onpointercancel={treeUp}
          />
        {/each}
      {/if}
      {#if wipeOn && lightbox.modelUrl && !arranging && !seqOn}
        <!-- Vergleich wie auf der Website: Modell links, Rendering rechts, Griff in der Mitte der Linie, im Bild ziehen -->
        <!-- nur über dem Bild, nicht über den Zusatzknöpfen darunter (die liegen im selben Rahmen) -->
        <div class="wipe-box" style={resultBox ? `width: ${resultBox.w}px; height: ${resultBox.h}px` : `aspect-ratio: ${resultAspect}`}>
        <img class="wipe-model" src={lightbox.modelUrl} alt={t('Model view')} style="clip-path: inset(0 {100 - wipe}% 0 0)" />
        <span class="wipe-label a">{t('Model')}</span>
        <span class="wipe-label b">{t('Rendering')}</span>
        <div
          class="wipe-drag"
          role="slider"
          tabindex="0"
          aria-label={t('Compare with the model')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(wipe)}
          onpointerdown={wipeDown}
          onpointermove={wipeMove}
          onpointerup={wipeUp}
          onpointercancel={wipeUp}
          onkeydown={wipeKey}
        >
          <span class="wipe-line" style="left: {wipe}%"><i></i></span>
        </div>
        </div>
      {/if}
      {#if picked}
        <span class="pick-dot" style="left: {picked.x * 100}%; top: {picked.y * 100}%"></span>
      {/if}
      {#if lightbox.layers || (lightbox.editableParts && $quota.data?.layers) || (lightbox.decomposable && $quota.data?.layers)}
        <div class="layer-bar">
          {#if lightbox.layers}
            <SegmentedControl
              value={layerView}
              label={t('Layer')}
              options={[
                { value: 'result', label: t('Result') },
                { value: 'environment', label: t('Surroundings only') },
                { value: 'building', label: t('New buildings only') }
              ]}
              onchange={(v) => (layerView = v as typeof layerView)}
            />
          {/if}
          {#if canLock(lightbox) && !ws.readOnly}
            <span use:tooltip={{ text: t('Keep surroundings'), description: t('Next renders reuse these surroundings from the same view and only replace the new buildings – variants stay comparable, at half the price.') }}>
              <Button size="small" variant="secondary" icon="lock" disabled={plateLock?.renderId === lightbox._id} onclick={() => lightbox && lockPlate(lightbox)}>
                {plateLock?.renderId === lightbox._id ? t('Surroundings locked') : t('Keep surroundings')}
              </Button>
            </span>
          {/if}
          {#if lightbox.decomposable && !lightbox.trees && $quota.data?.layers && layerView === 'result'}
            <Button size="small" variant="secondary" icon="tree" loading={treeBusy === 'cut'} onclick={decompose}>{t('Detect objects ({credits} credits)', { credits: $quota.data?.fixCredits ?? 2 })}</Button>
          {/if}
          {#if lightbox.movableTrees && $quota.data?.layers && layerView === 'result'}
            <Button size="small" variant="secondary" icon="tree" loading={treeBusy === 'cut'} onclick={cutTrees}>{lightbox.interior ? t('Make furniture movable (from {credits} credits)', { credits: $quota.data?.fixCredits ?? 2 }) : t('Make trees movable (from {credits} credits)', { credits: $quota.data?.fixCredits ?? 2 })}</Button>
          {:else if lightbox.trees?.layers.length && layerView === 'result'}
            <Button size="small" variant={arranging ? 'primary' : 'secondary'} icon="tree" onclick={() => ((arranging = !arranging), (moves = {}), (picking = false), (picked = null))}>{lightbox.trees.layers.every((l) => l.kind === 'furniture') ? (arranging ? t('Moving furniture…') : t('Move furniture')) : arranging ? t('Moving trees…') : t('Move trees')}</Button>
          {/if}
          {#if lightbox.editableParts && $quota.data?.layers && layerView === 'result' && !arranging}
            <Button size="small" variant={picking ? 'primary' : 'secondary'} icon="target" onclick={() => ((picking = !picking), (picked = null))}>{picking ? t('Click on a surface…') : t('Change a surface')}</Button>
          {/if}
        </div>
      {/if}
      {#if arranging && lightbox.trees}
        <div class="fix-card">
          <p class="meta">{lightbox.trees.layers.every((l) => l.kind === 'furniture') ? t('Drag the furniture along the floor. It gets smaller towards the back, as in the model.') : t('Drag the trees. They get smaller towards the back, as in the model.')}</p>
          <div class="plant-row">
            <Select size="small" label={indoorBox ? t('Furniture') : t('Object')} bind:value={plantObject} options={catalog.map(([v, l]) => ({ value: v, label: t(l) }))} />
            <Button size="small" variant={planting ? 'primary' : 'secondary'} icon="tree" loading={treeBusy === 'plant'} disabled={!!treeBusy && treeBusy !== 'plant'} onclick={() => ((planting = !planting), (selectedTree = null))}>
              {treeBusy === 'plant' ? t('Creating the object…') : planting ? t('Click on the ground…') : t('Place ({credits} credits)', { credits: plantUnit })}
            </Button>
            {#if !indoorBox && lightbox.trees.viewProj}
              <Button size="small" variant="secondary" icon="users" disabled={!!treeBusy} onclick={populate}>{t('Add people')}</Button>
            {/if}
            <Button size="small" icon="trash" disabled={selectedTree === null || !!treeBusy} onclick={() => selectedTree !== null && ((removed = { ...removed, [selectedTree]: true }), (selectedTree = null))}>{t('Remove')}</Button>
          </div>
          {#if enlargedCount}
            <p class="design-note">{t('{n} enlarged object(s) will be redrawn sharp at the new size.', { n: enlargedCount })}</p>
          {/if}
          {#if lightbox.interior?.buildingId}
            <Button size="small" variant="secondary" disabled={!!treeBusy} onclick={furnitureFromPlan}>{t('Take over furniture from the floor plan')}</Button>
          {/if}
          {#if movedFurniture}
            <Checkbox checked={alsoInModel} disabled={ws.readOnly} onchange={(v: boolean) => (alsoInModel = v)} label={t('Also move {n} piece(s) of furniture in the floor plan', { n: movedFurniture })} />
          {:else if movedModelTrees}
            <Checkbox checked={alsoInModel} disabled={ws.readOnly} onchange={(v: boolean) => (alsoInModel = v)} label={t('Also move {n} tree(s) in the 3D model', { n: movedModelTrees })} />
          {/if}
          <div class="fix-actions">
            <Button size="small" disabled={!(Object.keys(moves).length + Object.keys(removed).length) || !!treeBusy} onclick={resetTrees}>{t('Reset')}</Button>
            <Button size="small" loading={treeBusy === 'save'} disabled={!treeChanges || !!treeBusy} onclick={() => saveTrees(false)}>{enlargedCount ? t('Save without shadows ({credits} credits)', { credits: enlargedCount * plantUnit }) : t('Save without shadows')}</Button>
            <Button size="small" variant="primary" loading={treeBusy === 'blend'} disabled={!treeChanges || !!treeBusy} onclick={() => saveTrees(true)}>{t('Save with shadows ({credits} credits)', { credits: ($quota.data?.fixCredits ?? 2) + enlargedCount * plantUnit })}</Button>
          </div>
        </div>
      {/if}
      {#if picked}
        <div class="fix-card">
          <p class="meta">
            {picked.building ? t('Building {n}', { n: picked.building }) + ' · ' : ''}{t(PART_NAMES[picked.part] ?? picked.part)} · {materialName(picked.material)}
          </p>
          {#if EDITABLE_PARTS.has(picked.part)}
            <Select size="small" label={t('New material')} stretch bind:value={fixMaterial} options={fixOptions} />
            <div class="fix-actions">
              <Button size="small" onclick={() => (picked = null)}>{t('Cancel')}</Button>
              <Button size="small" variant="primary" loading={fixing} disabled={!fixMaterial} onclick={applyFix}>{t('Render only this surface ({credits} credits)', { credits: $quota.data?.fixCredits ?? 2 })}</Button>
            </div>
          {:else}
            <p class="design-note">{t('Only walls, facade trim and roofs can be changed here.')}</p>
            <div class="fix-actions"><Button size="small" onclick={() => (picked = null)}>{t('Close')}</Button></div>
          {/if}
        </div>
      {/if}
      {#if layerView === 'result' && !arranging && !picked}
        <div class="extra-card">
          {#if lightbox.modelUrl}
            <div class="extra-row">
              <Button size="small" variant={wipeOn ? 'primary' : 'secondary'} aria-pressed={wipeOn} onclick={() => ((wipeOn = !wipeOn), (seqOn = false))}>{t('Compare with the model')}</Button>
            </div>
          {/if}
          {#if lightbox.sequence?.length}
            <div class="extra-row">
              <Button size="small" variant={seqOn ? 'primary' : 'secondary'} aria-pressed={seqOn} onclick={() => ((seqOn = !seqOn), (wipeOn = false), (playing = seqOn))}>{t('Construction sequence')}</Button>
              {#if seqOn}
                <input class="wipe-range" type="range" min="0" max={lightbox.sequence.length - 1} bind:value={seqIndex} aria-label={t('Construction sequence')} />
                <span class="meta">{t('Floor {n}', { n: lightbox.sequence[seqIndex]?.floors ?? 0 })}</span>
                <Button size="small" onclick={() => (playing = !playing)}>{playing ? t('Pause') : t('Play')}</Button>
              {/if}
              {#if canVideo}
                <Button size="small" variant="secondary" icon="download" loading={extraBusy === 'video:sequence'} disabled={!!extraBusy} onclick={() => exportVideo('sequence')}>
                  {extraBusy === 'video:sequence' ? `${Math.round(videoProgress * 100)} %` : t('As video')}
                </Button>
              {/if}
            </div>
          {/if}
          {#if series.length > 1}
            <div class="extra-row">
              {#each series as r (r._id)}
                <Button size="small" variant={r._id === lightbox._id ? 'primary' : 'secondary'} onclick={() => ((playing = false), (lightbox = r))}>{t(LIGHT_NAMES[String(r.light)] ?? String(r.light))}</Button>
              {/each}
              <Button size="small" onclick={() => (playing = !playing)}>{playing ? t('Pause') : t('Play')}</Button>
              {#if canVideo}
                <Button size="small" variant="secondary" icon="download" loading={extraBusy === 'video:series'} disabled={!!extraBusy} onclick={() => exportVideo('series')}>
                  {extraBusy === 'video:series' ? `${Math.round(videoProgress * 100)} %` : t('As video')}
                </Button>
              {/if}
            </div>
          {/if}
          {#if $quota.data?.layers}
            <div class="extra-row">
              {#if !lightbox.uploaded}
                {#each Object.keys(STYLE_NAMES).filter((k) => k !== (lightbox?.style ?? 'photorealistic')) as st (st)}
                  <Button size="small" variant="secondary" loading={extraBusy === `style:${st}`} disabled={!!extraBusy} onclick={() => restyle(st)}>{t(STYLE_NAMES[st]!)}</Button>
                {/each}
              {/if}
              <Checkbox checked={cheapBatch} onchange={(v: boolean) => (cheapBatch = v)} label={t('Half price, ready later')} />
              {#if lightbox.batchJobs?.length}
                <span class="meta">{t('{n} job(s) queued', { n: lightbox.batchJobs.filter((j) => j.state === 'running').length })}{lightbox.batchJobs.some((j) => j.state === 'failed') ? ` · ${t('a queued job failed')}` : ''}</span>
              {/if}
              <Button size="small" variant="secondary" icon="sun" loading={extraBusy === 'relight'} disabled={!!extraBusy} onclick={dayToNight}>{t('Day to night ({credits} credits)', { credits: Math.ceil((Math.max($quota.data?.fixCredits ?? 2, plantUnit) * 4) / (cheapBatch ? 2 : 1)) })}</Button>
              {#if lightbox.hasFloorMap}
                <Button size="small" variant="secondary" loading={extraBusy === 'seq'} disabled={!!extraBusy} onclick={() => buildSequence(false)}>{t('Construction sequence')}</Button>
                <Button size="small" variant="secondary" loading={extraBusy === 'seq-ai'} disabled={!!extraBusy} onclick={() => buildSequence(true)}>{t('Construction sequence with AI')}</Button>
                <Button size="small" variant="secondary" loading={extraBusy === 'cut'} disabled={!!extraBusy} onclick={cutaway}>{t('Cutaway ({credits} credits)', { credits: $quota.data?.fixCredits ?? 2 })}</Button>
              {/if}
              <Button size="small" variant="secondary" icon="download" loading={extraBusy === 'zip'} disabled={!!extraBusy} onclick={exportLayers}>{t('Export layers')}</Button>
              <Button size="small" variant="secondary" icon="download" loading={extraBusy === 'psd'} disabled={!!extraBusy} onclick={exportPsd}>{t('Layers as PSD')}</Button>
              {#if $quota.data?.layers}
                {#each ['4K', '8K'] as const as size (size)}
                  <Button size="small" variant="secondary" icon="download" loading={extraBusy === size} disabled={!!extraBusy} onclick={() => upscale(size)}>
                    {lightbox.upscaled?.[size] ? t('Download {size}', { size }) : t('Upscale to {size} ({credits} credits)', { size, credits: $quota.data?.upscaleCredits?.[size] ?? (size === '8K' ? 7 : 2) })}
                  </Button>
                {/each}
              {/if}
            </div>
            <p class="design-note">{t('AI steps are billed at the actual cost of the image service; the credit figures are estimates.')}</p>
          {/if}
        </div>
      {/if}
      <div class="result-actions">
        <IconButton icon="download" label={t('Download')} variant="secondary" onclick={() => lightbox && download(lightbox)} />
        <IconButton icon="trash" label={t('Delete render')} variant="secondary" onclick={() => (confirmDelete = true)} />
      </div>
    </div>
    {#if $quota.data?.admin && lightbox.prompt}
      <details class="admin">
        <summary>{t('Prompt and check (admin)')}</summary>
        <p class="meta">{lightbox.model} · {t('Edge fidelity')} {lightbox.fidelity ?? '–'} ·{#if lightbox.materialFidelity} {t('Material fidelity')} {lightbox.materialFidelity.score}{#if lightbox.materialFidelity.misses.length} ({lightbox.materialFidelity.misses.map((m) => `${m.building}/${m.part}`).join(', ')}){/if} ·{/if} {t('Attempts')} {lightbox.attempts ?? 1} · {Math.round(Number(lightbox.elapsedMs ?? 0) / 100) / 10} s</p>
        <pre>{lightbox.prompt}</pre>
        <Button loading={comparing} onclick={() => lightbox && compare(lightbox)}>{lightbox.provider === 'qwen' ? t('Render again with Premium (Gemini)') : t('Render again with Standard (Qwen)')}</Button>
        {#if lightbox.materialMap !== undefined && lightbox.provider !== 'qwen'}
          <Button loading={comparing} onclick={() => lightbox && compare(lightbox, !lightbox.materialMap)}>{lightbox.materialMap ? t('Render again without the material map') : t('Render again with the material map')}</Button>
        {/if}
      </details>
    {/if}
  {/if}
</Modal>
<Modal open={!!testShot} onclose={() => (testShot = null)} title={t('Test capture (admin)')} width="min(1100px, 94vw)">
  {#if testShot}
    <div class="test-shots">
      <figure><img src={testShot.image} alt={t('Input image for the model')} /><figcaption>{t('Input image for the model')}</figcaption></figure>
      <figure><img src={testShot.lines} alt={t('Line drawing for the edge check')} /><figcaption>{t('Line drawing for the edge check')}</figcaption></figure>
      {#if testShot.mask}<figure><img src={testShot.mask} alt={t('Material map for the model')} /><figcaption>{t('Material map for the model')}</figcaption></figure>{/if}
      {#if testShot.partMap}<figure><img src={testShot.partMap} alt={t('Part map (not sent to the model)')} /><figcaption>{t('Part map (not sent to the model)')}</figcaption></figure>{/if}
      {#if testShot.groundMap}<figure><img src={testShot.groundMap} alt={t('Ground map for the surroundings')} /><figcaption>{t('Ground map for the surroundings')}</figcaption></figure>{/if}
    </div>
    <p class="meta">{testShot.model} · {testShot.prompt.length} {t('characters')}</p>
    <pre class="test-prompt">{testShot.prompt}</pre>
  {/if}
</Modal>
<Modal bind:open={confirmDelete} title={t('Delete render')} width="24rem">
  <p>{t('This removes the render from the gallery. It cannot be restored.')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmDelete = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={del}>{t('Delete')}</Button>
  {/snippet}
</Modal>

<style>
  .render-frame-dim {
    position: fixed;
    z-index: 4;
    pointer-events: none;
    overflow: hidden;
  }
  .render-frame {
    position: absolute;
    outline: 1px solid rgba(255, 255, 255, 0.9);
    box-shadow:
      0 0 0 1px rgba(0, 0, 0, 0.35),
      0 0 0 100vmax rgba(20, 24, 26, 0.38);
  }
  .view-row {
    display: flex;
    align-items: flex-end;
    gap: var(--p-abstand-bedien);
  }
  .view-row .control {
    flex: 1;
    min-width: 0;
  }
  .plate-lock {
    display: flex;
    gap: var(--p-abstand-zeile);
    padding: var(--p-abstand-bedien);
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    font-size: var(--p-text-klein);
  }
  .plate-lock.off {
    border-color: var(--ui-warn-line);
  }
  .plate-lock img {
    width: 64px;
    height: 48px;
    object-fit: cover;
    border-radius: var(--r-balken);
    flex: none;
  }
  .plate-lock strong {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .plate-lock p {
    margin: 2px 0 4px;
    color: var(--tinte-2);
  }
  .plate-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    white-space: nowrap;
  }
  .render-frame-label {
    position: absolute;
    right: 6px;
    top: 6px;
    padding: 1px 6px;
    border-radius: var(--r-marke);
    font-size: var(--p-text-klein);
    font-variant-numeric: tabular-nums;
    color: #fff;
    background: rgba(20, 24, 26, 0.55);
  }
  .photo-overlay {
    position: fixed;
    z-index: 5;
    pointer-events: none;
    overflow: hidden;
    outline: 1px dashed var(--accent, #2a6f6f);
  }
  .photo-overlay img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .photo-horizon {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    border-top: 1px dashed rgba(255, 255, 255, 0.7);
  }
  .design-note {
    margin: 0;
    font-size: var(--p-schrift-12);
    color: var(--grey-500, var(--graphite-75));
  }
  .reference {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .reference .label {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  /* Wahl mit sichtbarer Beschriftung wie die Auswahlfelder (SegmentedControl trägt sie nur als aria-label; .label global) */
  .choice {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .reference .optional {
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .ref-item {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-bedien);
  }
  .ref-card {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 8px;
    border-radius: var(--r-kasten);
    box-shadow: inset 0 0 0 1px var(--linie);
  }
  .ref-card img {
    flex: none;
    width: 64px;
    height: 48px;
    object-fit: cover;
    border-radius: var(--r-balken);
  }
  .ref-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .env-note {
    margin: 0;
    font-size: 0.8rem;
    color: var(--tinte-2);
  }
  .env-note .link {
    display: block;
    margin-top: 2px;
    font-size: 0.8rem;
    color: var(--v-600, var(--tinte));
    text-decoration: underline;
  }
  /* Website-Sprache (18.11.2026): Bilder mit Radius 8 auf Arbeitsfläche, Aufklapper 13/600. */
  .form {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  textarea {
    resize: vertical;
  }
  .placeholder {
    height: 6rem;
  }
  .gallery {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
  .thumb {
    border-radius: var(--r-kasten);
    overflow: hidden;
    aspect-ratio: 4 / 3;
    background: var(--flaeche);
    box-shadow: inset 0 0 0 1px var(--linie);
  }
  .thumb:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .result-frame {
    position: relative;
  }
  /* Vollbild: so groß, wie das Fenster erlaubt, ohne Beschnitt und ohne Rollen */
  .result-frame {
    width: fit-content;
    max-width: 100%;
    margin: 0 auto;
  }
  .result-frame img {
    display: block;
    max-width: 100%;
    max-height: 88vh;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: var(--r-kasten);
  }
  .test-shots {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 12px;
  }
  .test-shots figure {
    margin: 0;
  }
  .test-shots img {
    width: 100%;
    border-radius: var(--r-kasten);
    box-shadow: inset 0 0 0 1px var(--linie);
  }
  .test-shots figcaption,
  .meta {
    font-size: 0.8rem;
    color: var(--tinte-2);
  }
  .test-prompt {
    white-space: pre-wrap;
    max-height: 16rem;
    overflow: auto;
    padding: 12px;
    border-radius: var(--r-kasten);
    background: var(--flaeche);
    font-size: 0.75rem;
  }
  .per-building {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-left: 12px;
    border-left: 2px solid var(--linie);
  }
  .admin {
    margin-top: 12px;
    font-size: 0.8rem;
    color: var(--tinte-2);
  }
  .admin summary {
    cursor: pointer;
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .admin .meta {
    margin: 8px 0;
  }
  .admin pre {
    white-space: pre-wrap;
    max-height: 18rem;
    overflow: auto;
    padding: 12px;
    border-radius: var(--r-kasten);
    background: var(--flaeche);
    font-size: 0.75rem;
  }
  /* oben rechts im Bild: unten liegen die Zusatzknöpfe (Dok. 117 §11, Prüfung 11.12.) */
  .result-actions {
    position: absolute;
    right: 12px;
    top: 12px;
    display: flex;
    gap: 8px;
  }
  /* Ebenen und Fläche ändern (Dok. 115 Stufe B) */
  .layer-bar {
    position: absolute;
    left: 12px;
    top: 12px;
    display: flex;
    flex-wrap: wrap;
    max-width: calc(100% - 112px);
    gap: 8px;
    align-items: center;
    padding: 4px;
    border-radius: var(--r-kasten);
    background: color-mix(in srgb, var(--p-farbe-flaeche) 88%, transparent);
  }
  .result-frame.checker img {
    background: repeating-conic-gradient(var(--p-farbe-vertieft) 0 25%, var(--p-farbe-flaeche) 0 50%) 0 0 / 24px 24px;
  }
  .interior-card {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-bedien);
    padding: var(--p-abstand-bedien);
    border-radius: var(--p-radius-bedien);
    background: var(--p-farbe-flaeche);
  }
  .interior-head {
    display: flex;
    align-items: center;
    gap: var(--p-abstand-bedien);
  }
  .interior-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--p-gewicht-betont);
  }
  .interior-preview {
    width: 100%;
    aspect-ratio: 4 / 3;
    border-radius: var(--p-radius-bedien);
    object-fit: cover;
    display: block;
  }
  .interior-preview.empty {
    display: grid;
    place-items: center;
    color: var(--p-farbe-text-leise, inherit);
    font-size: var(--p-text-klein);
  }
  .result-frame img.tree-layer {
    position: absolute;
    max-width: none;
    max-height: none;
    border-radius: 0;
    object-fit: fill;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }
  .result-frame img.tree-layer:active {
    cursor: grabbing;
  }
  .result-frame img.tree-layer.moved {
    filter: drop-shadow(0 0 1px var(--p-farbe-zustand));
  }
  .result-frame img.tree-layer.selected {
    filter: drop-shadow(0 0 2px var(--p-farbe-zustand)) drop-shadow(0 0 1px var(--p-farbe-zustand));
  }
  .result-frame img.wipe-model {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    object-fit: fill;
    pointer-events: none;
  }
  .wipe-box {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    overflow: hidden;
    border-radius: var(--r-kasten);
  }
  .wipe-drag {
    position: absolute;
    inset: 0;
    cursor: ew-resize;
    touch-action: none;
  }
  .wipe-drag:focus-visible {
    outline: none;
  }
  .wipe-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: #fff;
    box-shadow: 0 0 0 1px rgba(34, 41, 43, 0.2);
    pointer-events: none;
  }
  .wipe-line i {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 32px;
    height: 32px;
    margin: -16px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 0 0 1px rgba(34, 41, 43, 0.15), 0 6px 14px -6px rgba(0, 0, 0, 0.4);
  }
  .wipe-drag:focus-visible .wipe-line i {
    box-shadow: 0 0 0 2px var(--p-farbe-zustand), 0 6px 14px -6px rgba(0, 0, 0, 0.4);
  }
  /* unten, weil oben die Ebenenleiste und Laden/Löschen sitzen */
  .wipe-label {
    position: absolute;
    bottom: 12px;
    padding: var(--p-abstand-inline) var(--p-abstand-bedien);
    border-radius: var(--p-radius-bedien);
    background: rgba(255, 255, 255, 0.85);
    color: var(--tinte, #22292b);
    font-size: var(--p-schrift-12);
    pointer-events: none;
  }
  .wipe-label.a {
    left: 12px;
  }
  .wipe-label.b {
    right: 12px;
  }
  .extra-card {
    display: grid;
    gap: var(--p-abstand-bedien, 8px);
    margin-top: var(--p-abstand-bedien, 8px);
  }
  /* Beschriftungen auf dem dunklen Bildbetrachter lesbar */
  .extra-row :global(.cb .text) {
    color: #fff;
  }
  .extra-row .meta {
    color: rgba(255, 255, 255, 0.75);
  }
  .extra-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--p-abstand-bedien, 8px);
  }
  .wipe-range {
    flex: 1 1 160px;
    accent-color: var(--p-farbe-zustand);
  }
  .plant-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--p-abstand-bedien, 8px);
  }
  .result-frame img.picking {
    cursor: crosshair;
  }
  .pick-dot {
    position: absolute;
    width: 16px;
    height: 16px;
    margin: -8px 0 0 -8px;
    border-radius: 50%;
    border: 2px solid var(--p-farbe-auf-zustand);
    background: var(--p-farbe-zustand);
    box-shadow: 0 0 0 1px rgb(0 0 0 / 0.3);
    pointer-events: none;
  }
  .fix-card {
    position: absolute;
    left: 12px;
    bottom: 12px;
    width: min(320px, calc(100% - 24px));
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    border-radius: var(--r-kasten);
    background: var(--p-farbe-flaeche);
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.16);
  }
  .fix-card .meta {
    margin: 0;
  }
  .fix-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .style-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--p-abstand-bedien); }
  .style-tile { display: flex; flex-direction: column; gap: var(--p-abstand-inline); padding: 0; border: 0; background: none; cursor: pointer; text-align: left; color: inherit; font: inherit; min-width: 0; }
  .style-tile .style-thumb { display: block; aspect-ratio: 4 / 3; border-radius: var(--r-kasten); overflow: hidden; background: var(--p-farbe-vertieft); outline: 1px solid var(--linie); outline-offset: -1px; }
  .style-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .style-tile span { font-size: var(--p-text-mini); line-height: var(--p-zeile-eng); color: var(--tinte-2); overflow: hidden; hyphens: auto; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; min-height: 2.4em; }
  .style-tile:hover .style-thumb { outline-color: var(--tinte-2); }
  .style-tile.on .style-thumb { outline: 2px solid var(--p-farbe-zustand); outline-offset: -2px; }
  .style-tile.on span { color: var(--tinte); font-weight: var(--p-gewicht-betont); }
  .style-tile:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; border-radius: var(--r-kasten); }
  /* Gliederung (Nutzer 17.12.): wenige sichtbare Abschnitte, Rest in Gruppen mit Kurzfassung */
  .sect { display: flex; flex-direction: column; gap: 8px; }
  .sect-title { font-size: var(--p-schrift-13); font-weight: var(--p-gewicht-betont); color: var(--tinte); letter-spacing: -0.005em; }
  .env-grid { display: grid; grid-template-columns: repeat(var(--n, 3), minmax(0, 1fr)); gap: var(--p-abstand-bedien); }
  .env-card {
    display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0;
    padding: var(--p-abstand-bedien); border-radius: var(--r-kasten); text-align: left; font: inherit; cursor: pointer;
    color: var(--tinte-2); background: var(--flaeche); border: 1px solid var(--linie);
    transition: border-color var(--p-dauer-bedien, 120ms) ease-out, background-color var(--p-dauer-bedien, 120ms) ease-out;
  }
  .env-card :global(svg) { margin-bottom: 4px; }
  .env-name { font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); color: var(--tinte); line-height: var(--p-zeile-eng); overflow-wrap: anywhere; hyphens: auto; }
  .env-sub { font-size: var(--p-text-mini); line-height: var(--p-zeile-eng); color: var(--tinte-2); overflow-wrap: anywhere; hyphens: auto; }
  @media (hover: hover) and (pointer: fine) { .env-card:hover { border-color: var(--tinte-2); } }
  .env-card.on { border-color: var(--p-farbe-zustand); box-shadow: inset 0 0 0 1px var(--p-farbe-zustand); color: var(--p-farbe-zustand); }
  .env-card:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .groups { display: flex; flex-direction: column; border-bottom: 1px solid var(--linie-2); }
  .group-body { display: flex; flex-direction: column; gap: var(--p-abstand-zeile); padding: 0 2px var(--p-abstand-gruppe); }
  .group-body.flush { padding: 0; }
</style>
