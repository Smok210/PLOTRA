<script lang="ts">
  // Fassade gestalten (Dok. 76): je Fenstertyp ein Symbol in drei Ansichten (Front, Seite, Draufsicht). Jede Änderung wirkt sofort
  // auf alle Öffnungen der Gruppe im 3D. Gespeichert je Gebäude als `properties.facadeDesign` (normales Speichern mit Undo).
  import { onDestroy, onMount } from 'svelte';
  import FacadeQuick from './FacadeQuick.svelte';
  import FacadeEdit from './FacadeEdit.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { stackParts } from '@plotra/engine/stack';
  import { buildingFacade, type FormatStats } from '../lib/scene/facade3d';
  import { fallbackOrderOf, isOfficeBuilding, lodgingFacadeOf, lodgingWindowsOf } from '../lib/scene/officeFacade';
  import { facadeOrder } from '../lib/scene/facadeStats';
  import {
    BALCONY, FACADE_MATS, FACADE_STYLES, GROUP_LABEL, PART_SHAPES, RAILINGS, ROOF_MATS, SCOPES, SCOPE_LABEL, SHADE_KINDS, SHADE_LABEL, SIDES, TRIM_DEFAULT, TRIM_KINDS, TRIM_LABEL, WALL_MATS, WALL_REF, anchorAs, anchorAt, anchorTo, kindOfGroup, archInfill, isOutlineShape, matOf, partMat, partOutline, resolveDesign, resolveParts, roundWindowParts,
    type Anchor, type AnchorAt, type FacadeDesign, type PartShape, type Railing, type Scope, type ShadeKind, type Side, type SymPart, type Trim, type TrimKind,
  } from '../lib/scene/facadeDesign';
  import type { BuildingObject } from '../lib/types';
  import { defaultRoof } from '../lib/scene/roofs';
  import { stackOps } from '@plotra/engine/stack';
  import { RULE_ACTIONS, RULE_ACTION_LABEL, RULE_PATTERNS, RULE_PATTERN_LABEL, RULE_TARGETS, RULE_TARGET_LABEL, newRule, patternHasN, type FacadeRule } from '../lib/scene/facadeRules';
  import { facadeContextOf } from '../lib/workspace/facadeContext';
  import { guardLawOf } from '../lib/workspace/guardLaw';
  import { facadeReportOf } from '../lib/workspace/facadeReport';
  import { daylightLawOf } from '../lib/workspace/daylightLaw';
  import { sampleThumb } from '../lib/scene/styleSample';
  import { designOfStyle, siteFacts, siteNote, suggestStyles } from '../lib/workspace/facadeSuggest';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { scenarioPrismsBody } from '../lib/scene/scenarioPrisms';
  import { floorPlansAllowed } from '../lib/stores/session';
  import { openUpgrade } from '../lib/stores/ui';
  import { centroid, footprintPolygon as fpPoly, transformPoints } from '../lib/util/geo';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import Select from '../components/ui/Select.svelte';
  import Checkbox from '../components/ui/Checkbox.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';
  import { notify, storage } from '../lib/stores/ui';
  import { objectLabel } from '../lib/workspace/factory';
  import { facadeStyleApi, type FacadeStyleEntry, type FacadeStyleLibrary } from '../lib/api/endpoints';
  import { tServer } from '../lib/i18n/index.svelte';
  import { highRiseBuilding, highRiseLawOf } from '../lib/workspace/highRiseLaw';
  import { TIMBER_STYLES, TIMBER_WALLS, parapetCheck } from '../lib/workspace/highRiseFacade';

  const ws = getWorkspace();

  const DEFAULT_SIZE: Record<string, [number, number, number]> = { window: [1.26, 1.38, 0.9], french: [1.26, 2.26, 0], glassDoor: [1.01, 2.2, 0], door: [1.01, 2.1, 0], shop: [2.6, 2.8, 0.25], stair: [1.2, 1.5, 1], entrance: [1.4, 2.5, 0], balcony: [3.2, 3, 0] };

  const buildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.properties?.isVisible !== false));
  /** Fassadenraster (Dok. 94): Gebäude mit Grundrissen, die nach einer Änderung des Rasters neu zu berechnen sind */
  // Dachform passend zur Fassade (Nutzer 29.11.2026): Satteldach bzw. Flachdach für das gewählte Gebäude, auf Klick
  const roofTypeOf = (b: BuildingObject | null): string => {
    const d = b?.detailing as { type: string; roof?: { type: string }; blocks?: { roof?: { type: string } }[] } | undefined;
    return (d?.type === 'detailed' ? d.blocks?.[0]?.roof?.type : d?.roof?.type) ?? 'flat';
  };
  /** Höhe des Erdgeschosses: detailliert die erste Geschosshöhe der Abschnitte, einfach das erste Geschoss; Volumen ohne Geschosse = null */
  const groundHeightOf = (b: BuildingObject | null): number | null => {
    const d = b?.detailing as { type: string; blocks?: { firstFloorHeight?: number }[]; floors?: { height: number }[] } | undefined;
    if (d?.type === 'detailed') return d.blocks?.[0]?.firstFloorHeight ?? null;
    if (d?.type === 'basic') return d.floors?.[0]?.height ?? null;
    return null;
  };
  /** Vorschlag der Ordnung: Staffelgeschoss (1 Geschoss, 2 m Rücksprung) als Operation des Geschossstapels, wie im Stapel-Panel */
  function addStaffel() {
    if (!building || ws.readOnly) return;
    ws.update(building.id, (o) => {
      const p = (o as BuildingObject).properties as Record<string, unknown>;
      const ops = (Array.isArray(p.stack) ? p.stack : []) as { type: string }[];
      if (ops.some((x) => x.type === 'staffel')) return o;
      const order = ['auskragung', 'ruecksprung', 'staffel', 'drehung'];
      const next = [...ops.filter((x) => x.type !== 'polygon'), { type: 'staffel', floors: 1, depth: 2 }].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
      p.stack = [...next, ...ops.filter((x) => x.type === 'polygon')];
      return o;
    });
  }
  /** Vorschlag der Ordnung: Erdgeschoss 4,50 m hoch (Sockelzone); detaillierte Grundrisse rechnen dann neu */
  function raiseGround() {
    if (!building || ws.readOnly) return;
    ws.update(building.id, (o) => {
      const d = (o as BuildingObject).detailing as { type: string; blocks?: { firstFloorHeight?: number }[]; floors?: { height: number }[] };
      if (d.type === 'detailed') d.blocks?.forEach((bl) => (bl.firstFloorHeight = 4.5));
      else if (d.type === 'basic' && d.floors?.[0]) d.floors[0].height = 4.5;
      return o;
    });
  }
  function setRoofForm(type: 'flat' | 'gable') {
    if (!building || ws.readOnly) return;
    const next = defaultRoof(type);
    ws.update(building.id, (o) => {
      const d = (o as BuildingObject).detailing as { type: string; roof?: unknown; blocks?: { roof?: unknown }[] };
      if (d.type === 'detailed') d.blocks?.forEach((bl) => (bl.roof = structuredClone(next)));
      else d.roof = next;
      return o;
    });
  }
  const stalePlans = $derived(buildings.filter((b) => b.detailing.type === 'detailed' && detailedPlans.entry(b.id)?.job && !detailedPlans.isCurrent(b) && !detailedPlans.running(b.id)));
  /** Gebäude mit Grundrissen: nach der Wahl eines Rasters neu berechnen (das Raster wirkt im Generator) */
  const planned = $derived(buildings.filter((b) => b.detailing.type === 'detailed' && effectivePlans(b).length > 0));
  async function recalcPlans() {
    if (!$floorPlansAllowed) return openUpgrade('floor_plans');
    const todo = stalePlans.length ? stalePlans : planned.filter((b) => !detailedPlans.running(b.id));
    for (const b of todo) {
      await detailedPlans.start(ws.projectId, b, 'normal', scenarioPrismsBody(ws.objects, b.id), {
        adopt: (nb) => ws.update(b.id, () => nb),
        current: () => ws.objects.find((o) => o.id === b.id) as BuildingObject | undefined,
        userProjectDefaults: ws.globalInputs
      });
    }
  }
  let buildingId = $state<string | null>(null);
  const building = $derived(buildings.find((b) => b.id === buildingId) ?? buildings.find((b) => b.id === ws.selectedId) ?? buildings[0] ?? null);
  const design = $derived(resolveDesign(building?.properties?.facadeDesign as FacadeDesign | undefined, building ? fallbackOrderOf(building) : null));
  const raw = $derived((building?.properties?.facadeDesign ?? {}) as FacadeDesign);

  // Formate je Gruppe aus dem Gebäude (alle Geschosse)
  const stats = $derived.by(() => {
    const s: FormatStats = new Map();
    if (!building || building.detailing.type !== 'detailed') return s;
    const st = stackParts(building as any);
    buildingFacade(building.detailing.blocks, effectivePlans(building), building.detailing.meshDatas, { seed: building.id, floorsOf: st ? (bi) => st.firstModified.get(bi) : undefined, design, stats: s, office: isOfficeBuilding(building), ...(lodgingFacadeOf(building) ? { lodging: lodgingFacadeOf(building)!, lodgingWindows: lodgingWindowsOf(building.detailing.meshDatas) } : {}), rotation: building.transformation.rotation ?? 0 });
    return s;
  });
  const groups = $derived(
    Object.keys(GROUP_LABEL)
      .filter((g) => stats.has(g))
      .map((g) => {
        const formats = [...stats.get(g)!.values()].sort((a, b) => b.count - a.count);
        return { id: g, formats, count: formats.reduce((n, f) => n + f.count, 0) };
      })
  );
  let groupSel = $state<string | null>(null);
  const group = $derived(groups.find((g) => g.id === groupSel) ?? groups[0] ?? null);
  let formatIdx = $state(0);
  const format = $derived.by(() => {
    if (group) return group.formats[Math.min(formatIdx, group.formats.length - 1)]!;
    return null;
  });
  const gid = $derived(group?.id ?? 'window:m');
  const size = $derived.by((): { W: number; H: number; sill: number } => {
    if (format) return { W: format.w, H: format.h, sill: format.sill };
    const d = DEFAULT_SIZE[kindOfGroup(gid)]!;
    return { W: d[0], H: d[1], sill: d[2] };
  });
  // Fassadenordnung (Dok. 76 §13): Geltungsbereich der Bearbeitung – ganzes Gebäude, eine Zone in der Höhe oder eine Seite
  let scopeSel = $state<Scope | null>(null);
  const scope = $derived(scopeSel);
  const scopeHas = (sc: Scope) => !!design.scopes[sc];
  // Lage des Gebäudes: Straßenkanten der Zone und Lärmdaten (für die Bereiche Straße/Hof und die Schallschutz-Regel)
  const fctx = $derived(building ? facadeContextOf(building, ws.objects, environmentData.of(building)) : null);
  // ---- Dok. 76 §21: Stil passend zum Ort, drei Varianten, was die Fassade über den Entwurf sagt ----
  const land = $derived(detailedPlans.law?.land ?? null);
  const facts = $derived.by(() => {
    if (!building) return null;
    const ring = transformPoints(fpPoly(building.footprint), building.transformation);
    return siteFacts(ring.length ? centroid(ring) : building.transformation.position, ws.contextSolids(), land);
  });
  /** Hochhaus (Dok. 81 Phase E): keine Holzfassade; ohne Sprinkler (Weg A) Brüstung 1 m je Geschoss */
  const highRise = $derived.by(() => {
    if (!building) return null;
    const ov = detailedPlans.overrides.state;
    const law = highRiseLawOf(ov === 'MBO' ? null : (ov ?? land));
    const hr = highRiseBuilding(building, law);
    if (!hr) return null;
    const plans = building.detailing.type === 'detailed' ? effectivePlans(building) : [];
    // Brüstung der Brandzellen (Nr. 8.1 Nr. 3) gilt für beide Wege ohne Sprinkler: A und C
    return { law, routeA: plans.some((p) => p.variant.hochhaus?.route === 'A' || p.variant.hochhaus?.route === 'C') };
  });
  const suggestions = $derived(facts ? suggestStyles(facts, !!highRise) : []);
  const note = $derived.by(() => {
    if (!facts) return '';
    const n = siteNote(facts);
    const ln = detailedPlans.law?.landName;
    return t(n.key, n.params) + (ln ? ` · ${ln}` : '');
  });
  /** Stilbilder (Dok. 76 §23): Musterhaus im jeweiligen Stil, mit den Schaltern des Gebäudes (Ecken, Eingänge, Sonnenschutz) */
  const keepFlags = $derived(Object.fromEntries((['shade', 'noise', 'pv', 'terrace', 'corner', 'entrance'] as const).flatMap((k) => (raw[k] ? [[k, $state.snapshot(raw[k])]] : []))) as FacadeDesign);
  const thumbOf = (id: string) => sampleThumb(designOfStyle(id, keepFlags));
  const suggested = $derived(suggestions.map((s) => s.id));
  /** Fassade des gewählten Gebäudes mit der Belichtungsprüfung des Landes */
  const insight = $derived.by(() => {
    if (!building || mode !== 'simple') return null;
    const plans = building.detailing.type === 'detailed' ? effectivePlans(building) : [];
    const fr = facadeReportOf(building, plans, daylightLawOf(land), { ...fctx?.context, guard: guardLawOf(land) });
    if (!fr) return null;
    // Fensterflächenanteil der Süd-, Südwest- und Westseiten (sommerlicher Wärmeschutz, DIN 4108-2)
    const sw = fr.stats.sides.filter((x) => x.compass === 'S' || x.compass === 'SW' || x.compass === 'W');
    const fa = sw.reduce((a, x) => a + x.facade, 0), wa = sw.reduce((a, x) => a + x.windows, 0);
    const shops = fr.rec.openings.filter((o) => o.kind === 'shop').length;
    // Öffnungsanteil für die Zielwerte der Ordnung: Fenster und Loggien (eine Loggia öffnet die Wand wie ein Fenster)
    const parapet = highRise?.routeA ? parapetCheck(fr.rec, highRise.law.cellParapet) : null;
    return { dim: fr.daylight.filter((r) => !r.ok).length, rooms: fr.daylight.length, swShare: fa > 20 ? wa / fa : 0, withPlans: fr.withPlans, shops, parapet, order: fr.withPlans ? facadeOrder(fr.rec) : null, share: fr.stats.total.facade > 0 ? (fr.stats.total.windows + (fr.stats.materials.find((m) => m.mat === 'recess')?.area ?? 0)) / fr.stats.total.facade : 0 };
  });
  const scopeOff = (sc: Scope) => (sc === 'street' || sc === 'court') && !fctx?.hasStreets;
  const wallHere = $derived((scope ? design.scopes[scope]?.wall : undefined) ?? design.wall);
  const custom = $derived(scope ? gid in (design.scopes[scope]?.groups ?? {}) : design.custom.has(gid));
  const parts = $derived((scope ? design.scopes[scope]?.groups[gid] : undefined) ?? design.groups[gid] ?? []);
  let partSel = $state<string | null>(null);
  // Mehrfachauswahl (Umschalt-Klick): gemeinsam verschieben und löschen; `partSel` bleibt das Bauteil mit Griffen
  let multi = $state<string[]>([]);
  // Verknüpfung der Ansichten: das überfahrene Bauteil leuchtet in allen drei Ansichten und in der Liste
  let hoverId = $state<string | null>(null);
  const part = $derived(parts.find((p) => p.id === partSel) ?? null);
  /** Balkon: Tiefe des Rahmens = Auskragung statt Laibung */
  const isBalcony = $derived(gid === BALCONY);
  const T = $derived(isBalcony ? (format?.depth ?? 1.6) : design.reveal);
  const boxes = $derived(resolveParts(parts, size.W, size.H, T, { guard: true, sill: size.sill > 0.05 }));

  // ---- Ansicht (Dok. 76 §18): einfach = Erscheinungsbild ohne Maße (Standard), Feinheiten = Bauteile in drei Ansichten ----
  // Arbeitsmodus (Dok. 61): nur im Modus „Entwurf“ steht der Schalter zu den Feinheiten oben und die letzte Ansicht wird gemerkt.
  // In den übrigen Modi (frühe Phase) öffnet der Editor immer einfach; die Feinheiten bleiben über eine Zeile am Ende erreichbar.
  const designMode = $derived(ws.project?.effectiveMode === 'design');
  // „Fenster und Balkone“ (13.12.2026): Ansicht aus den Grundrissen zum Ziehen, in jedem Arbeitsmodus, sobald Grundrisse da sind
  let mode = $state<'simple' | 'detail' | 'edit'>(ws.project?.effectiveMode === 'design' && storage.get<string>('facadeEditorMode', 'simple') === 'detail' ? 'detail' : 'simple');
  function setMode(m: 'simple' | 'detail' | 'edit') {
    mode = m;
    if (m !== 'edit') storage.set('facadeEditorMode', m);
  }
  const canEdit = $derived(!!building && building.detailing.type === 'detailed' && effectivePlans(building, false).length > 0);
  const modeOptions = $derived([
    { value: 'simple' as const, label: t('Simple') },
    ...(canEdit || mode === 'edit' ? [{ value: 'edit' as const, label: t('Windows and balconies') }] : []),
    ...(designMode || mode === 'detail' ? [{ value: 'detail' as const, label: t('Fine details') }] : []),
  ]);
  /**
   * In der einfachen Ansicht gilt eine Änderung für alle Gebäude – in der frühen Planung hat der Entwurf ein Erscheinungsbild.
   * Haben die Gebäude schon verschiedene Gestaltungen, gilt sie zunächst nur für das gewählte.
   */
  const sameEverywhere = () => new Set(buildings.map((b) => JSON.stringify(b.properties?.facadeDesign ?? null))).size <= 1;
  let allBuildings = $state(true);
  let allInit = false;
  $effect(() => {
    if (allInit || !buildings.length) return;
    allInit = true;
    allBuildings = sameEverywhere();
  });
  // Fassade beim Gestalten sichtbar: einblenden und die Färbung des Baukörpers aussetzen (sie blendet die Wandschicht aus)
  let colorBefore: typeof ws.colorBy | null = null;
  onMount(() => {
    if (!ws.showFacade) ws.setShowFacade(true);
    if (ws.colorBy !== 'none') {
      colorBefore = ws.colorBy;
      ws.colorBy = 'none';
    }
  });
  onDestroy(() => {
    if (colorBefore && ws.colorBy === 'none') ws.colorBy = colorBefore;
  });

  // ---- Speichern ----
  let pending = false;
  function write(next: FacadeDesign, record = true, save = true) {
    if (!building || ws.readOnly) return;
    if (mode === 'simple' && allBuildings && buildings.length > 1) {
      // ein Schritt für alle Gebäude
      const plain = structuredClone($state.snapshot(next)) as FacadeDesign;
      ws.commit(ws.objects.map((o) => (o.type === 'building' ? ({ ...o, properties: { ...o.properties, facadeDesign: structuredClone(plain) } } as typeof o) : o)), { record, save });
      return;
    }
    ws.update(building.id, (o) => ({ ...o, properties: { ...o.properties, facadeDesign: next } }) as typeof o, { record, save });
  }
  const patch = (p: Partial<FacadeDesign>) => write({ ...raw, ...p });
  /** Symbole des Geltungsbereichs schreiben (`groups` = neue Gruppen des Bereichs) */
  function writeGroups(fn: (g: Record<string, SymPart[]>) => Record<string, SymPart[]>, record = true, save = true) {
    if (!scope) return write({ ...raw, style: design.style, groups: fn({ ...(raw.groups ?? {}) }) }, record, save);
    const cur = raw.scopes?.[scope] ?? {};
    write({ ...raw, style: design.style, scopes: { ...(raw.scopes ?? {}), [scope]: { ...cur, groups: fn({ ...(cur.groups ?? {}) }) } } }, record, save);
  }
  function setParts(next: SymPart[], record = true, save = true) {
    writeGroups((g) => ({ ...g, [gid]: next }), record, save);
  }
  function setWall(v: string) {
    if (!scope) return patch({ style: design.style, wall: v });
    const cur = { ...(raw.scopes?.[scope] ?? {}) };
    if (v) cur.wall = v;
    else delete cur.wall;
    write({ ...raw, style: design.style, scopes: { ...(raw.scopes ?? {}), [scope]: cur } });
  }
  function resetScope() {
    if (!scope) return;
    const sc = { ...(raw.scopes ?? {}) };
    delete sc[scope];
    write({ ...raw, scopes: sc });
    partSel = null;
  }
  const TRIM_SIZE_LABEL: Record<TrimKind, string> = { plinth: 'Height', band: 'Height', pilaster: 'Width', cornice: 'Height' };
  function setTrim(k: TrimKind, v: Trim | null) {
    // ohne eigene Gliederung gilt die der Ordnung: von ihr aus weiterändern
    const tr = { ...(raw.trims ?? $state.snapshot(design.trims)) };
    if (v) tr[k] = v;
    else delete tr[k];
    write({ ...raw, style: design.style, trims: tr });
  }
  function setShade(on: boolean, p: { sides?: Side[]; add?: ShadeKind | '' } = {}) {
    // aus = Sonnenschutz an allen Seiten, wie im Symbol gezeichnet (ohne Angabe gilt sonst Ost, Süd, West)
    if (!on) return write({ ...raw, style: design.style, shade: { sides: [...SIDES], ...(design.shade.add ? { add: design.shade.add } : {}) } });
    const cur = design.shade.sides.length < 4 ? design.shade : { ...design.shade, sides: ['E', 'S', 'W'] as Side[] };
    const add = p.add === undefined ? cur.add : p.add || undefined;
    write({ ...raw, style: design.style, shade: { sides: p.sides ?? cur.sides, ...(add ? { add } : {}) } });
  }
  function setNoise(from: 'loud' | 'very_loud' | null) {
    write({ ...raw, style: design.style, noise: { from: from ?? 'off' } });
  }
  const SIDE_SHORT: Record<Side, string> = { N: 'North', E: 'East', S: 'South', W: 'West' };
  // ---- Fassadenregeln (facadeRules.ts, Dok. 85 §3): Öffnungen nach Muster und Ziel abwandeln ----
  function setRules(next: FacadeRule[]) {
    // mit einer Ordnung heißt „keine Regeln“ ausdrücklich leer (sonst gälten wieder die Muster der Ordnung)
    write({ ...raw, style: design.style, rules: next.length || design.order ? next : undefined });
  }
  const editRule = (id: string, p: Partial<FacadeRule>) => setRules(design.rules.map((r) => (r.id === id ? { ...r, ...p } : r)));
  /** Vorlagen wie bei Planimetric */
  const RULE_PRESETS: { label: string; rule: Partial<FacadeRule> }[] = [
    { label: 'Balcony on every 2nd axis, staggered', rule: { action: 'balcony', target: 'typical', pattern: 'stagger', n: 2 } },
    { label: 'Loggia in the top floor', rule: { action: 'loggia', target: 'top', pattern: 'alternate' } },
    { label: 'No windows at the ends', rule: { action: 'none', target: 'ends', pattern: 'all' } }
  ];
  function setStyle(id: string) {
    // neuer Stil: eigene Symbole, Wand und Dach verwerfen
    write({ style: id });
    partSel = null;
  }
  const SHAPE_LABEL: Record<PartShape, string> = { round: 'Round', ring: 'Ring', roundHole: 'Wall with round cut-out', arch: 'Arched top', archHole: 'Wall above an arch', poly: 'Free outline' };
  /** Material eines Bauteils (löst „wie die Wand“ auf) */
  const pm = (mat: string) => matOf(partMat(mat, wallHere));
  function makeRound() {
    const frame = parts.find((p) => p.name.startsWith('Frame'))?.mat ?? 'frame';
    setParts(roundWindowParts(frame));
    partSel = null;
  }
  function makeArch() {
    if (parts.some((p) => p.shape === 'archHole')) return;
    setParts([...parts.filter((p) => p.shape !== 'roundHole'), archInfill()]);
    partSel = null;
  }
  /** freie Form: ein Fünfeck als Ausgang, die Punkte lassen sich in der Frontansicht ziehen */
  function addFree() {
    const id = `u${Date.now().toString(36)}`;
    const p: SymPart = { id, name: t('Free shape'), mat: 'metal_dark', x: [{ at: 'frac', d: 0.2 }, { at: 'frac', d: 0.8 }], z: [{ at: 'frac', d: 0.2 }, { at: 'frac', d: 0.8 }], y: [{ at: 'end', d: 0 }, { at: 'end', d: 0.04 }], shape: 'poly', pts: [[0, 0], [1, 0], [1, 0.6], [0.5, 1], [0, 0.6]] };
    setParts([...parts, p]);
    partSel = id;
    multi = [];
  }
  function removeSelected() {
    const ids = new Set(multi);
    setParts(parts.filter((p) => !ids.has(p.id)));
    multi = [];
    partSel = null;
  }
  function setShape(v: string) {
    if (!part) return;
    const sh = (v || undefined) as PartShape | undefined;
    editPart(part.id, (p) => ({
      ...p,
      shape: sh,
      ring: sh === 'ring' ? (p.ring ?? 0.06) : undefined,
      rise: sh === 'arch' || sh === 'archHole' ? p.rise : undefined,
      pts: sh === 'poly' ? (p.pts ?? [[0, 0], [1, 0], [1, 1], [0, 1]]) : undefined,
      // Vieleck-Formen haben keine Schräge
      yTop: sh && isOutlineShape(sh) ? undefined : p.yTop,
    }));
  }
  const RAIL_LABEL: Record<Railing, string> = { glass: 'Glass', bars: 'Bars', solid: 'Solid parapet' };
  /** Gestaltung dieses Gebäudes auf alle Gebäude der Variante übertragen (ein Undo-Schritt) */
  function applyToAll() {
    if (!building || ws.readOnly) return;
    const d = structuredClone($state.snapshot(raw)) as FacadeDesign;
    const full: FacadeDesign = { ...d, style: design.style };
    ws.commit(ws.objects.map((o) => (o.type === 'building' && o.id !== building.id ? ({ ...o, properties: { ...o.properties, facadeDesign: structuredClone(full) } } as typeof o) : o)));
  }
  // Stilbibliothek am Server (Dok. 76 §16): eigene Stile, Stile des Projekts und des Büros. Ein Stil ist eine vollständige
  // Gestaltung und wird beim Wählen auf das Gebäude kopiert.
  let lib = $state<FacadeStyleLibrary>({ own: [], project: [], office: [], officeName: null });
  const libAll = $derived([...lib.own, ...lib.project, ...lib.office]);
  let naming = $state(false);
  let styleName = $state('');
  let styleScope = $state<FacadeStyleEntry['scope']>('user');
  let busy = $state(false);
  async function loadLib() {
    try {
      lib = await facadeStyleApi.list(ws.projectId);
    } catch {
      /* Bibliothek nicht erreichbar: der Editor arbeitet ohne gespeicherte Stile weiter */
    }
  }
  $effect(() => {
    // einmal je Projekt laden; Stile aus dem Browser-Speicher (ältere Fassung) einmalig als eigene Stile übernehmen
    void ws.projectId;
    (async () => {
      const local = storage.get<{ name: string; design: FacadeDesign }[]>('facadeStyles', []);
      if (local.length && !ws.readOnly) {
        let moved = 0;
        for (const st of local.slice(0, 20)) {
          try {
            await facadeStyleApi.save({ name: st.name, scope: 'user', design: st.design as Record<string, unknown> });
            moved++;
          } catch {
            break;
          }
        }
        if (moved === Math.min(local.length, 20)) storage.set('facadeStyles', []);
      }
      await loadLib();
    })();
  });
  async function saveOwnStyle() {
    const name = styleName.trim().slice(0, 60);
    if (!name || busy) return;
    busy = true;
    try {
      const d = { ...(structuredClone($state.snapshot(raw)) as FacadeDesign), style: design.style };
      await facadeStyleApi.save({ name, scope: styleScope, projectId: styleScope === 'project' ? ws.projectId : undefined, design: d as Record<string, unknown> });
      naming = false;
      styleName = '';
      await loadLib();
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      busy = false;
    }
  }
  function pickStyle(v: string) {
    if (v.startsWith('lib:')) {
      const own = libAll.find((x) => x.id === v.slice(4));
      if (own) write(structuredClone($state.snapshot(own.design)) as FacadeDesign);
      partSel = null;
    } else setStyle(v);
  }
  async function removeOwnStyle(id: string) {
    try {
      await facadeStyleApi.remove(id);
      await loadLib();
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  // Stil aus Referenzfoto: Claude schlägt eine Gestaltung vor; übernommen wird erst auf Knopfdruck
  let photoInput = $state<HTMLInputElement | null>(null);
  let proposal = $state<{ design: FacadeDesign; summary: string } | null>(null);
  let reading = $state(false);
  /** Bild auf höchstens 1600 px an der langen Kante verkleinern (JPEG): genug für Material und Gliederung, klein in der Übertragung */
  async function shrink(file: File): Promise<string> {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k));
    c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    img.close?.();
    return c.toDataURL('image/jpeg', 0.86);
  }
  async function readPhoto(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || reading) return;
    reading = true;
    proposal = null;
    try {
      const r = await facadeStyleApi.fromPhoto(await shrink(file));
      proposal = { design: r.design as FacadeDesign, summary: r.summary };
    } catch (err) {
      notify.error(tServer((err as Error).message) || t('The photo could not be read.'));
    } finally {
      reading = false;
    }
  }
  function applyProposal() {
    if (!proposal) return;
    write(structuredClone($state.snapshot(proposal.design)) as FacadeDesign);
    proposal = null;
    partSel = null;
    scopeSel = null;
  }

  function resetGroup() {
    writeGroups((g) => {
      delete g[gid];
      return g;
    });
    partSel = null;
  }
  function copyToSiblings() {
    const kind = kindOfGroup(gid);
    const src = parts.map((p) => ({ ...p }));
    writeGroups((g) => {
      for (const k of Object.keys(GROUP_LABEL)) if (kindOfGroup(k) === kind) g[k] = src.map((p) => ({ ...p }));
      return g;
    });
  }
  function editPart(id: string, fn: (p: SymPart) => SymPart, record = true, save = true) {
    setParts(parts.map((p) => (p.id === id ? fn({ ...p }) : p)), record, save);
  }
  function addPart() {
    const id = `u${Date.now().toString(36)}`;
    const p: SymPart = { id, name: t('New part'), mat: 'metal_dark', x: [{ at: 'start', d: 0 }, { at: 'end', d: 0 }], z: [{ at: 'end', d: 0 }, { at: 'end', d: 0.12 }], y: [{ at: 'end', d: 0 }, { at: 'end', d: 0.12 }] };
    setParts([...parts, p]);
    partSel = id;
  }
  function removePart(id: string) {
    setParts(parts.filter((p) => p.id !== id));
    if (partSel === id) partSel = null;
  }
  function duplicatePart(id: string) {
    const src = parts.find((p) => p.id === id);
    if (!src) return;
    const nid = `u${Date.now().toString(36)}`;
    setParts([...parts, { ...structuredClone($state.snapshot(src) as SymPart), id: nid, name: `${src.name} 2` }]);
    partSel = nid;
  }

  // ---- Zeichenfläche: drei Ansichten ----
  const PAD = 26;
  let boxW = $state(560), boxH = $state(420);
  const range = $derived.by(() => {
    let x0 = -0.22, x1 = size.W + 0.22, z0 = -0.22, z1 = size.H + 0.22, y0 = -0.08, y1 = T + 0.2;
    for (const b of boxes) {
      x0 = Math.min(x0, b.x0 - 0.06); x1 = Math.max(x1, b.x1 + 0.06);
      z0 = Math.min(z0, b.z0 - 0.06); z1 = Math.max(z1, b.z1 + 0.06);
      y1 = Math.max(y1, b.y1 + 0.06, b.yt1 + 0.06);
    }
    x0 = Math.max(x0, -1.2); x1 = Math.min(x1, size.W + 1.2); z0 = Math.max(z0, -0.8); z1 = Math.min(z1, size.H + 1.0); y1 = Math.min(y1, 2);
    return { x0, x1, z0, z1, y0, y1 };
  });
  const GAP = 34;
  // breite Fläche: alle drei Ansichten nebeneinander, sonst Draufsicht unter der Front
  const wide = $derived(boxW > boxH * 1.5);
  const scale = $derived.by(() => {
    const xr = range.x1 - range.x0, zr = range.z1 - range.z0, yr = range.y1 - range.y0;
    const sw = wide ? (boxW - 2 * PAD - 2 * GAP) / (2 * xr + yr) : (boxW - 2 * PAD - GAP) / (xr + yr);
    const sh = wide ? (boxH - 2 * PAD - 26) / Math.max(zr, yr) : (boxH - 2 * PAD - GAP - 14) / (zr + yr);
    return Math.max(20, Math.min(sw, sh, 260));
  });
  const geo = $derived.by(() => {
    const s = scale, r = range;
    const fw = (r.x1 - r.x0) * s, fh = (r.z1 - r.z0) * s, dw = (r.y1 - r.y0) * s;
    const fx = PAD, fy = PAD + 12;
    const sx = fx + fw + GAP;
    return { s, fw, fh, dw, fx, fy, sx, tx: wide ? sx + dw + GAP : fx, ty: wide ? fy : fy + fh + GAP };
  });
  const X = (x: number) => geo.fx + (x - range.x0) * geo.s;
  /** x in der Draufsicht (liegt bei breiter Fläche rechts neben der Seitenansicht) */
  const XT = (x: number) => geo.tx + (x - range.x0) * geo.s;
  const Z = (z: number) => geo.fy + (range.z1 - z) * geo.s;
  const SY = (y: number) => geo.sx + (y - range.y0) * geo.s;
  const TY = (y: number) => geo.ty + (y - range.y0) * geo.s;

  type View = 'front' | 'side' | 'top';
  /** `p<n>`: Punkt n eines freien Umrisses */
  type Grab = 'move' | 'x0' | 'x1' | 'z0' | 'z1' | 'y0' | 'y1' | 't0' | 't1' | `p${number}`;
  let drag: { id: string; view: View; grab: Grab; px: number; py: number; start: SymPart; others: SymPart[]; moved: boolean } | null = null;
  const snap = (v: number) => Math.round(v * 200) / 200;
  const shift = (a: Anchor, dm: number, sz: number): Anchor => anchorTo(a, snap(anchorAt(a, sz) + dm), sz);

  function down(e: PointerEvent, id: string, view: View, grab: Grab) {
    if (ws.readOnly) return;
    const p = parts.find((q) => q.id === id);
    if (!p) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey && grab === 'move') {
      // Umschalt-Klick: zur Auswahl hinzufügen oder herausnehmen, ohne zu ziehen
      const cur = multi.length ? multi : partSel ? [partSel] : [];
      multi = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      partSel = multi.at(-1) ?? null;
      return;
    }
    if (!multi.includes(id)) multi = [];
    partSel = id;
    const others = grab === 'move' ? parts.filter((q) => q.id !== id && multi.includes(q.id)).map((q) => structuredClone($state.snapshot(q) as SymPart)) : [];
    drag = { id, view, grab, px: e.clientX, py: e.clientY, start: structuredClone($state.snapshot(p) as SymPart), others, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  }
  function move(e: PointerEvent) {
    if (!drag || pending) return;
    const d = drag;
    const dx = (e.clientX - d.px) / geo.s, dy = (e.clientY - d.py) / geo.s;
    if (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 2) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      if (drag !== d) return;
      const { W, H } = size;
      // Achsen der Ansicht: Front x/z, Seite y/z, Draufsicht x/y
      const h = d.view === 'side' ? 'y' : 'x', v = d.view === 'top' ? 'y' : 'z';
      const dh = dx, dv = d.view === 'top' ? dy : -dy;
      const sz = (ax: string) => (ax === 'x' ? W : ax === 'z' ? H : T);
      /** Bauteil als Ganzes verschieben */
      const moved = (s: SymPart): SymPart => {
        const q: SymPart = { ...s, x: [...s.x], z: [...s.z], y: [...s.y], yTop: s.yTop ? [...s.yTop] : undefined };
        for (const i of [0, 1] as const) {
          for (const [ax, dm] of [[h, dh], [v, dv]] as ['x' | 'z' | 'y', number][]) if (!(ax === 'x' && s.repeat)) q[ax][i] = shift(s[ax][i], dm, sz(ax));
          if (q.yTop && s.yTop && (h === 'y' || v === 'y')) q.yTop[i] = shift(s.yTop[i], h === 'y' ? dh : dv, T);
        }
        return q;
      };
      const s = d.start;
      let q: SymPart = { ...s, x: [...s.x], z: [...s.z], y: [...s.y], yTop: s.yTop ? [...s.yTop] : undefined };
      const mv = (ax: 'x' | 'z' | 'y', i: 0 | 1, dm: number) => {
        if (ax === 'x' && s.repeat) return;
        q[ax][i] = shift(s[ax][i], dm, sz(ax));
      };
      if (d.grab === 'move') {
        q = moved(s);
      } else if (d.grab[0] === 'p') {
        // Punkt eines freien Umrisses: im Rahmen des Bauteils (0 … 1), auf 5 mm gerastet
        const i = Number(d.grab.slice(1));
        const bw = Math.max(0.01, anchorAt(s.x[1], W) - anchorAt(s.x[0], W)), bh = Math.max(0.01, anchorAt(s.z[1], H) - anchorAt(s.z[0], H));
        const pts = (s.pts ?? []).map((pt) => [...pt] as [number, number]);
        if (pts[i]) pts[i] = [snap(pts[i]![0] * bw + dx) / bw, snap(pts[i]![1] * bh - dy) / bh];
        q.pts = pts;
      } else if (d.grab === 't0' || d.grab === 't1') {
        const i = d.grab === 't0' ? 0 : 1;
        const base = s.yTop ?? s.y;
        q.yTop = [...base] as [Anchor, Anchor];
        q.yTop[i] = shift(base[i], dh, T);
      } else {
        const ax = d.grab[0] as 'x' | 'z' | 'y', i = Number(d.grab[1]) as 0 | 1;
        mv(ax, i, ax === h ? dh : dv);
      }
      const byId = new Map<string, SymPart>([[d.id, q], ...d.others.map((o) => [o.id, moved(o)] as [string, SymPart])]);
      setParts(parts.map((p) => byId.get(p.id) ?? p), !d.moved, false);
      d.moved = true;
    });
  }
  function up() {
    window.removeEventListener('pointermove', move);
    const d = drag;
    drag = null;
    // letzter Stand ist schon gesetzt; hier nur das Speichern anstoßen
    if (d?.moved) requestAnimationFrame(() => setParts(parts.map((p) => ({ ...p })), false, true));
  }

  const cm = (v: number) => Math.round(v * 1000) / 10;
  const num = (v: number, d = 2) => formatNumber(v, d);
  const AT: [AnchorAt, string][] = [['start', 'from start'], ['end', 'from end'], ['frac', 'share']];
  const EDGE_LABEL: Record<string, [string, string]> = { x: ['Left', 'Right'], z: ['Bottom', 'Top'], y: ['Inside', 'Outside'], yTop: ['Inside, top', 'Outside, top'] };
  const AXIS_AT: Record<string, [string, string]> = { x: ['from left', 'from right'], z: ['from bottom', 'from top'], y: ['from structure', 'from wall face'], yTop: ['from structure', 'from wall face'] };
  const sizeOf = (ax: string) => (ax === 'x' ? size.W : ax === 'z' ? size.H : T);
  function setEdge(ax: 'x' | 'z' | 'y' | 'yTop', i: 0 | 1, a: Anchor) {
    if (!part) return;
    editPart(part.id, (p) => {
      const cur = [...((p[ax] ?? p.y) as [Anchor, Anchor])] as [Anchor, Anchor];
      cur[i] = a;
      return { ...p, [ax]: cur };
    });
  }
  const edgeValue = (a: Anchor) => (a.at === 'frac' ? Math.round(a.d * 1000) / 10 : cm(a.d));
  const edgeParse = (a: Anchor, v: number): Anchor => ({ at: a.at, d: a.at === 'frac' ? v / 100 : v / 100 });
  /** Umriss einer Vieleck-Form als SVG-Punkte der Frontansicht */
  const outlinePts = (b: (typeof boxes)[number]) => (partOutline(b) ?? []).map(([x, z]) => `${X(x)},${Z(z)}`).join(' ');
  function removePoint(id: string, i: number) {
    editPart(id, (p) => ((p.pts?.length ?? 0) > 3 ? { ...p, pts: p.pts!.filter((_, k) => k !== i) } : p));
  }
  function insertPoint(id: string, i: number) {
    editPart(id, (p) => {
      const pts = p.pts ?? [];
      if (pts.length < 3 || pts.length >= 40) return p;
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
      return { ...p, pts: [...pts.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...pts.slice(i + 1)] as [number, number][] };
    });
  }
  const sidePts = (b: (typeof boxes)[number]) => `${SY(b.y0)},${Z(b.z0)} ${SY(b.y1)},${Z(b.z0)} ${SY(b.yt1)},${Z(b.z1)} ${SY(b.yt0)},${Z(b.z1)}`;
  // Auswahllisten für die gemeinsamen Auswahlfelder; Gruppen der Stil-Auswahl sind deaktivierte Kopfzeilen
  let savedPick = $state('');
  const styleOptions = $derived([
    ...FACADE_STYLES.map((s) => ({ value: s.id, label: t(s.label), disabled: !!highRise && TIMBER_STYLES.has(s.id) && design.style !== s.id })),
    ...(lib.own.length ? [{ value: 'grp-own', label: `${t('My styles')}`, gruppe: true }, ...lib.own.map((s) => ({ value: `lib:${s.id}`, label: s.name, disabled: false }))] : []),
    ...(lib.project.length ? [{ value: 'grp-project', label: `${t('Project styles')}`, gruppe: true }, ...lib.project.map((s) => ({ value: `lib:${s.id}`, label: s.name, disabled: false }))] : []),
    ...(lib.office.length ? [{ value: 'grp-office', label: `${lib.officeName ? `${t('Office styles')} · ${lib.officeName}` : t('Office styles')}`, gruppe: true }, ...lib.office.map((s) => ({ value: `lib:${s.id}`, label: s.name, disabled: false }))] : [])
  ]);
  const wallOptions = $derived([
    ...(scope ? [{ value: '', label: t('Like the building'), disabled: false }] : []),
    ...WALL_MATS.map((m) => ({ value: m, label: t(matOf(m).label), disabled: !!highRise && TIMBER_WALLS.has(m) && wallHere !== m }))
  ]);
  const shadeOptions = $derived([{ value: '', label: t('As drawn in the symbol') }, ...SHADE_KINDS.map((sk) => ({ value: sk, label: t(SHADE_LABEL[sk]) }))]);
  const trimMats = $derived(FACADE_MATS.filter((m) => m.look === 'opaque' && !m.id.startsWith('roof_') && m.id !== 'recess').map((m) => ({ value: m.id, label: t(m.label) })));
  const partMats = $derived([{ value: WALL_REF, label: t('Like the wall') }, ...FACADE_MATS.map((m) => ({ value: m.id, label: t(m.label) }))]);
</script>

<aside class="fe" class:simple={mode === 'simple'} class:edit={mode === 'edit'} aria-label={t('Design facade')}>
  <header>
    <h2>{t('Design facade')}</h2>
    {#if buildings.length > 1 && mode !== 'simple'}
      <div class="sel"><Select stretch size="small" ariaLabel={t('Building')} value={building?.id ?? ''} options={buildings.map((b, i) => ({ value: b.id, label: `${t('Building')} ${i + 1}` }))} onchange={(v) => { buildingId = v; groupSel = null; partSel = null; }} /></div>
    {/if}
    <span class="grow"></span>
    {#if modeOptions.length > 1}
      <SegmentedControl label={t('View')} value={mode} options={modeOptions} onchange={(v) => setMode(v)} />
    {/if}
    <IconButton icon="x" size="small" label={t('Close')} onclick={() => (ws.facadeEditorOpen = false)} />
  </header>

  {#if !building}
    <p class="empty">{t('No building with sections yet. Generate or draw a building first.')}</p>
  {:else if mode === 'edit'}
    {#key building.id}<FacadeEdit {building} readOnly={ws.readOnly} onDesign={(p) => patch(p)} />{/key}
  {:else if mode === 'simple'}
    {#if buildings.length > 1}
      <SegmentedControl stretch label={t('Applies to')} value={allBuildings ? 'all' : 'one'} options={[{ value: 'all', label: t('All buildings'), disabled: ws.readOnly && !allBuildings }, { value: 'one', label: t('This building only') }]} onchange={(v) => { if (v === 'all') { if (ws.readOnly) return; allBuildings = true; if (!sameEverywhere()) applyToAll(); } else allBuildings = false; }} />
      {#if !allBuildings}
        <div class="sel"><Select stretch size="small" ariaLabel={t('Building')} value={building?.id ?? ''} options={buildings.map((b) => ({ value: b.id, label: objectLabel(b) }))} onchange={(v) => { buildingId = v; groupSel = null; partSel = null; }} /></div>
      {/if}
    {/if}
    <FacadeQuick {design} {raw} office={!!building && isOfficeBuilding(building)} readOnly={ws.readOnly} hasStreets={!!fctx?.hasStreets} hasNoise={!!fctx?.hasNoise} {write} {thumbOf} {suggested} {note} {insight} highRise={!!highRise} noPlans={!buildings.some((b) => b.detailing.type === 'detailed')}
      marks={ws.facadeDaylightMarks} onMarks={(v) => (ws.facadeDaylightMarks = v)}
      onStreetView={() => (ws.streetViewOf = building!.id)}
      onRender={() => { ws.renderRequest++; ws.facadeEditorOpen = false; }}
      plansStale={stalePlans.length > 0} hasPlans={planned.length > 0} plansRunning={buildings.some((b) => detailedPlans.running(b.id))} onRecalc={recalcPlans}
      roofType={roofTypeOf(building)} onRoofForm={setRoofForm}
      hasStaffel={!!building && stackOps(building as never).some((o) => o.type === 'staffel')} groundHeight={groundHeightOf(building)} onStaffel={addStaffel} onTallBase={raiseGround} />
    {#if proposal}
      <div class="proposal" role="status">
        <p><b>{t('Suggestion from the photo')}</b> {proposal.summary}</p>
        <span class="grow"></span>
        <button type="button" class="link" onclick={applyProposal}>{t('Apply')}</button>
        <button type="button" class="link quiet" onclick={() => (proposal = null)}>{t('Discard')}</button>
      </div>
    {/if}
    {#if !ws.readOnly}
      <div class="tools simple">
        {#if naming}
          <input class="in" placeholder={t('Name of the style')} bind:value={styleName} onkeydown={(e) => e.key === 'Enter' && saveOwnStyle()} />
          <div class="sel for"><Select stretch size="small" ariaLabel={t('Visible to')} bind:value={styleScope} options={[{ value: 'user', label: t('Only me') }, { value: 'project', label: t('This project') }, ...(lib.officeName ? [{ value: 'office', label: `${t('My office')} · ${lib.officeName}` }] : [])]} /></div>
          <button type="button" class="link" disabled={busy} onclick={saveOwnStyle}>{t('Save')}</button>
          <button type="button" class="link quiet" onclick={() => (naming = false)}>{t('Cancel')}</button>
        {:else}
          {#if libAll.length}
            <div class="sel saved"><Select stretch size="small" ariaLabel={t('Saved styles')} bind:value={savedPick} placeholder={`${t('Saved styles')} …`} options={libAll.map((s) => ({ value: `lib:${s.id}`, label: s.name }))} onchange={(v) => { if (v) pickStyle(v); savedPick = ''; }} /></div>
          {/if}
          <button type="button" class="link" onclick={() => (naming = true)}>{t('Save as style')}</button>
          <button type="button" class="link" disabled={reading} onclick={() => photoInput?.click()}>{reading ? t('Reading the photo …') : t('Style from a photo')}</button>
          <input bind:this={photoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onchange={readPhoto} />
          {#if !designMode}<span class="grow"></span><button type="button" class="link quiet" onclick={() => setMode('detail')}>{t('Edit parts in detail')}</button>{/if}
        {/if}
      </div>
    {/if}
  {:else}
    <section class="row">
      <label><span>{t('Style')}</span>
        <div class="sel"><Select stretch size="small" ariaLabel={t('Style')} value={design.style} disabled={ws.readOnly} options={styleOptions} onchange={(v) => pickStyle(v)} /></div>
      </label>
      <label><span>{scope ? `${t('Wall')} · ${t(SCOPE_LABEL[scope])}` : t('Wall')}</span>
        <span class="swsel"><i style:background={matOf(wallHere).color}></i>
          <div class="sel"><Select stretch size="small" ariaLabel={scope ? `${t('Wall')} · ${t(SCOPE_LABEL[scope])}` : t('Wall')} value={scope ? (design.scopes[scope]?.wall ?? '') : design.wall} disabled={ws.readOnly} options={wallOptions} onchange={(v) => setWall(v)} /></div></span>
      </label>
      <label><span>{t('Roof')}</span>
        <span class="swsel"><i style:background={matOf(design.roof).color}></i>
          <div class="sel"><Select stretch size="small" ariaLabel={t('Roof')} value={design.roof} disabled={ws.readOnly} options={ROOF_MATS.map((m) => ({ value: m, label: t(matOf(m).label) }))} onchange={(v) => patch({ style: design.style, roof: v })} /></div></span>
      </label>
      <label class="narrow"><span>{t('Reveal')}</span>
        <span class="unit"><input class="in" type="number" min="4" max="50" step="1" value={cm(design.reveal)} disabled={ws.readOnly} onchange={(e) => patch({ style: design.style, reveal: Number(e.currentTarget.value) / 100 })} />cm</span>
      </label>
      <label class="mid"><span>{t('Railing')}</span>
        <div class="sel"><Select stretch size="small" ariaLabel={t('Railing')} value={design.railing} disabled={ws.readOnly} options={RAILINGS.map((r) => ({ value: r, label: t(RAIL_LABEL[r]) }))} onchange={(v) => patch({ style: design.style, railing: v })} /></div>
      </label>
      <label class="narrow"><span>{t('Parapet')}</span>
        <span class="unit"><input class="in" type="number" min="0" max="120" step="5" value={cm(design.parapet)} disabled={ws.readOnly} onchange={(e) => patch({ style: design.style, parapet: Number(e.currentTarget.value) / 100 })} />cm</span>
      </label>
    </section>

    {#if !ws.readOnly}
      <div class="tools">
        {#if naming}
          <input class="in" placeholder={t('Name of the style')} bind:value={styleName} onkeydown={(e) => e.key === 'Enter' && saveOwnStyle()} />
          <div class="sel for"><Select stretch size="small" ariaLabel={t('Visible to')} bind:value={styleScope} options={[{ value: 'user', label: t('Only me') }, { value: 'project', label: t('This project') }, ...(lib.officeName ? [{ value: 'office', label: `${t('My office')} · ${lib.officeName}` }] : [])]} /></div>
          <button type="button" class="link" disabled={busy} onclick={saveOwnStyle}>{t('Save')}</button>
          <button type="button" class="link quiet" onclick={() => (naming = false)}>{t('Cancel')}</button>
        {:else}
          <button type="button" class="link" onclick={() => (naming = true)}>{t('Save as style')}</button>
          <button type="button" class="link" disabled={reading} onclick={() => photoInput?.click()}>{reading ? t('Reading the photo …') : t('Style from a photo')}</button>
          <input bind:this={photoInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onchange={readPhoto} />
          {#each libAll.filter((x) => x.mine) as s (s.id)}
            <span class="chip" class:shared={s.scope !== 'user'} title={s.scope === 'project' ? t('Project styles') : s.scope === 'office' ? t('Office styles') : t('My styles')}>{s.name}<button type="button" class="mini" title={t('Delete')} aria-label={t('Delete')} onclick={() => removeOwnStyle(s.id)}>×</button></span>
          {/each}
          <span class="grow"></span>
          {#if buildings.length > 1}<button type="button" class="link" onclick={applyToAll}>{t('Apply to all buildings')}</button>{/if}
        {/if}
      </div>
    {/if}

    {#if proposal}
      <div class="proposal" role="status">
        <p><b>{t('Suggestion from the photo')}</b> {proposal.summary}</p>
        <span class="grow"></span>
        <button type="button" class="link" onclick={applyProposal}>{t('Apply to this building')}</button>
        <button type="button" class="link quiet" onclick={() => (proposal = null)}>{t('Discard')}</button>
      </div>
    {/if}

    <!-- Fassadenordnung: Geltungsbereich, Gliederung der Wand, Sonnenschutz nach Seite -->
    <nav class="scopes" aria-label={t('Applies to')}>
      <span>{t('Applies to')}</span>
      <button type="button" class:on={!scope} onclick={() => { scopeSel = null; partSel = null; }}>{t('Whole building')}</button>
      {#each SCOPES as sc (sc)}
        <button type="button" class:on={scope === sc} class:has={scopeHas(sc)} disabled={scopeOff(sc) && !scopeHas(sc)} title={scopeOff(sc) ? t('No street edge on the site yet.') : undefined} onclick={() => { scopeSel = sc; partSel = null; }}>{t(SCOPE_LABEL[sc])}</button>
      {/each}
      {#if scope && scopeHas(scope) && !ws.readOnly}<button type="button" class="link" onclick={resetScope}>{t('Reset')}</button>{/if}
    </nav>
    <details class="order">
      <summary>{t('Wall articulation and sun protection')}{#if Object.keys(design.trims).length || design.ownShade || design.ownNoise}<small> · {Object.keys(design.trims).length + (design.ownShade ? 1 : 0) + (design.ownNoise ? 1 : 0)}</small>{/if}</summary>
      <div class="trims">
        {#each TRIM_KINDS as k (k)}
          {@const tr = design.trims[k]}
          <Checkbox checked={!!tr} disabled={ws.readOnly} label={t(TRIM_LABEL[k])} onchange={(v) => setTrim(k, v ? { ...TRIM_DEFAULT[k] } : null)} />
          {#if tr}
            <span class="swsel"><i style:background={matOf(tr.mat).color}></i>
              <div class="sel"><Select stretch size="small" ariaLabel={t('Material')} value={tr.mat} disabled={ws.readOnly} options={trimMats} onchange={(v) => setTrim(k, { ...tr, mat: v })} /></div></span>
            <span class="unit">{t(TRIM_SIZE_LABEL[k])} <input class="in" type="number" min="5" step="5" value={cm(tr.size)} disabled={ws.readOnly} onchange={(e) => setTrim(k, { ...tr, size: Number(e.currentTarget.value) / 100 })} />cm</span>
            <span class="unit">{t('Projection')} <input class="in" type="number" min="1" step="1" value={cm(tr.out)} disabled={ws.readOnly} onchange={(e) => setTrim(k, { ...tr, out: Number(e.currentTarget.value) / 100 })} />cm</span>
          {:else}<span></span><span></span><span></span>{/if}
        {/each}
      </div>
      <div class="shade">
        <Checkbox checked={design.shade.sides.length < 4} disabled={ws.readOnly} label={t('Sun protection only on')} onchange={(v) => setShade(v)} />
        {#if design.shade.sides.length < 4}
          {@const sh = design.shade}
          {#each SIDES as sd (sd)}
            <Checkbox checked={sh.sides.includes(sd)} disabled={ws.readOnly} label={t(SIDE_SHORT[sd])} onchange={(v) => setShade(true, { sides: SIDES.filter((x) => (x === sd ? v : sh.sides.includes(x))) })} />
          {/each}
          <div class="sel add"><Select stretch size="small" ariaLabel={t('Sun protection')} value={sh.add ?? ''} disabled={ws.readOnly} options={shadeOptions} onchange={(v) => setShade(true, { add: v as ShadeKind | '' })} /></div>
        {/if}
      </div>
      <div class="shade">
        <Checkbox checked={!!design.noise} disabled={ws.readOnly} label={t('Sound-control glazing on facades from')} onchange={(v) => setNoise(v ? 'loud' : null)} />
        {#if design.noise}
          <div class="sel add"><Select stretch size="small" ariaLabel={t('Noise class')} value={design.noise.from} disabled={ws.readOnly} options={[{ value: 'loud', label: t('loud (noise level range IV)') }, { value: 'very_loud', label: t('very loud (noise level range V and above)') }]} onchange={(v) => setNoise(v as 'loud' | 'very_loud')} /></div>
          {#if !fctx?.hasNoise}<small class="note">{t('No noise data for this building yet.')}</small>{/if}
        {/if}
      </div>
    </details>

    <details class="order">
      <summary>{t('Facade rules')}{#if design.rules.length}<small> · {design.rules.length}</small>{/if}</summary>
      <p class="note">{t('Vary the openings by pattern: per window axis and floor, on floor plans and on the axis grid. The last matching rule wins.')}</p>
      {#each design.rules as r (r.id)}
        <div class="shade rule">
          <Checkbox checked={r.on !== false} disabled={ws.readOnly} ariaLabel={t('On')} onchange={(v) => editRule(r.id, { on: v ? undefined : false })} />
          <div class="sel"><Select stretch size="small" ariaLabel={t('Action')} value={r.action} disabled={ws.readOnly} options={RULE_ACTIONS.map((a) => ({ value: a, label: t(RULE_ACTION_LABEL[a]) }))} onchange={(v) => editRule(r.id, { action: v as FacadeRule['action'] })} /></div>
          <div class="sel"><Select stretch size="small" ariaLabel={t('Target')} value={r.target} disabled={ws.readOnly} options={RULE_TARGETS.map((a) => ({ value: a, label: t(RULE_TARGET_LABEL[a]) }))} onchange={(v) => editRule(r.id, { target: v as FacadeRule['target'] })} /></div>
          <div class="sel"><Select stretch size="small" ariaLabel={t('Pattern')} value={r.pattern} disabled={ws.readOnly} options={RULE_PATTERNS.map((a) => ({ value: a, label: t(RULE_PATTERN_LABEL[a]) }))} onchange={(v) => editRule(r.id, { pattern: v as FacadeRule['pattern'] })} /></div>
          {#if patternHasN(r.pattern)}
            <span class="unit">n <input class="in" type="number" min="2" max="12" step="1" value={r.n ?? 2} disabled={ws.readOnly} onchange={(e) => editRule(r.id, { n: Number(e.currentTarget.value) })} /></span>
          {/if}
          {#if r.pattern !== 'all' && r.pattern !== 'random'}
            <span class="unit">{t('Offset')} <input class="in" type="number" min="0" max="11" step="1" value={r.offset ?? 0} disabled={ws.readOnly} onchange={(e) => editRule(r.id, { offset: Number(e.currentTarget.value) })} /></span>
          {/if}
          {#if r.pattern === 'random'}
            <span class="unit">{t('Share')} <input class="in" type="number" min="0" max="100" step="5" value={Math.round((r.share ?? 0.3) * 100)} disabled={ws.readOnly} onchange={(e) => editRule(r.id, { share: Number(e.currentTarget.value) / 100 })} />%</span>
            <span class="unit">{t('Seed')} <input class="in" type="number" min="0" step="1" value={r.seed ?? 1} disabled={ws.readOnly} onchange={(e) => editRule(r.id, { seed: Number(e.currentTarget.value) })} /></span>
          {/if}
          {#if !ws.readOnly}<button type="button" class="link quiet" onclick={() => setRules(design.rules.filter((x) => x.id !== r.id))}>{t('Remove')}</button>{/if}
        </div>
      {/each}
      {#if !ws.readOnly}
        <div class="shade">
          <button type="button" class="link" disabled={design.rules.length >= 12} onclick={() => setRules([...design.rules, newRule()])}>{t('Add rule')}</button>
          {#each RULE_PRESETS as pr (pr.label)}
            <button type="button" class="link quiet" disabled={design.rules.length >= 12} onclick={() => setRules([...design.rules, newRule(pr.rule)])}>{t(pr.label)}</button>
          {/each}
        </div>
      {/if}
    </details>

    {#if !groups.length}
      <p class="empty">{building.detailing.type === 'detailed' ? t('No floor plans yet – calculate detailed floor plans in the “Floor plans” step first.') : t('This building has no floor plans: wall, roof and parapet apply, window types appear once it has sections with floor plans.')}</p>
    {:else}
      <nav class="types" aria-label={t('Window types')}>
        {#each groups as g (g.id)}
          <button type="button" class:on={g.id === gid} onclick={() => { groupSel = g.id; formatIdx = 0; partSel = null; }}>
            <b>{t(GROUP_LABEL[g.id]!)}</b>
            <small>{g.count}× · {g.formats.length === 1 ? `${num(g.formats[0]!.w)} × ${num(g.formats[0]!.h)} m` : t('{n} formats', { n: g.formats.length })}{(scope ? g.id in (design.scopes[scope]?.groups ?? {}) : design.custom.has(g.id)) ? ` · ${t('edited')}` : ''}</small>
          </button>
        {/each}
      </nav>
      {#if group && group.formats.length > 1}
        <div class="formats">
          <span>{t('Preview format')}</span>
          {#each group.formats.slice(0, 8) as f, i (i)}
            <button type="button" class:on={i === Math.min(formatIdx, group.formats.length - 1)} onclick={() => (formatIdx = i)}>{num(f.w)} × {num(f.h)} <small>{f.count}×</small></button>
          {/each}
        </div>
      {/if}

      <div class="canvas" bind:clientWidth={boxW} bind:clientHeight={boxH}>
        <svg width={boxW} height={boxH} role="application" aria-label={t('Symbol in three views')} onpointerdown={() => (partSel = null)}>
          <!-- Front -->
          <text class="vl" x={geo.fx} y={geo.fy - 8}>{t('Front view')}</text>
          <rect class="frame" x={geo.fx} y={geo.fy} width={geo.fw} height={geo.fh} />
          <rect class="wallfill" x={geo.fx} y={geo.fy} width={geo.fw} height={geo.fh} fill={matOf(wallHere).color} />
          <rect class="hole" x={X(0)} y={Z(size.H)} width={size.W * geo.s} height={size.H * geo.s} />
          <!-- Seite: Rohbau links, Wandschicht, außen rechts -->
          <text class="vl" x={geo.sx} y={geo.fy - 8}>{t('Side view')}</text>
          <rect class="frame" x={geo.sx} y={geo.fy} width={geo.dw} height={geo.fh} />
          <rect class="struct" x={geo.sx} y={geo.fy} width={SY(0) - geo.sx} height={geo.fh} />
          <rect class="wallfill" x={SY(0)} y={geo.fy} width={T * geo.s} height={Z(size.H) - geo.fy} fill={matOf(wallHere).color} />
          <rect class="wallfill" x={SY(0)} y={Z(0)} width={T * geo.s} height={geo.fy + geo.fh - Z(0)} fill={matOf(wallHere).color} />
          <!-- Draufsicht: Rohbau oben, außen unten -->
          <text class="vl" x={geo.tx} y={geo.ty - 8}>{t('Top view')}</text>
          <rect class="frame" x={geo.tx} y={geo.ty} width={geo.fw} height={geo.dw} />
          <rect class="struct" x={geo.tx} y={geo.ty} width={geo.fw} height={TY(0) - geo.ty} />
          <rect class="wallfill" x={geo.tx} y={TY(0)} width={XT(0) - geo.tx} height={T * geo.s} fill={matOf(wallHere).color} />
          <rect class="wallfill" x={XT(size.W)} y={TY(0)} width={geo.tx + geo.fw - XT(size.W)} height={T * geo.s} fill={matOf(wallHere).color} />

          {#each boxes as b, i (b.part.id + ':' + i)}
            {@const sel = b.part.id === partSel || multi.includes(b.part.id)}
            {@const hov = b.part.id === hoverId}
            {@const col = pm(b.part.mat)}
            {@const op = col.look === 'opaque' ? 0.92 : 0.55}
            {#if isOutlineShape(b.part.shape)}
              <polygon class="part" class:sel class:hov points={outlinePts(b)} fill={col.color} fill-opacity={op} onpointerdown={(e) => down(e, b.part.id, 'front', 'move')} onpointerenter={() => (hoverId = b.part.id)} onpointerleave={() => (hoverId = null)} role="presentation" />
            {:else if b.part.shape === 'roundHole'}
              <path class="part" class:sel class:hov fill-rule="evenodd" d={`M${X(b.x0)} ${Z(b.z1)}H${X(b.x1)}V${Z(b.z0)}H${X(b.x0)}Z M${X(b.x0)} ${(Z(b.z0) + Z(b.z1)) / 2}a${((b.x1 - b.x0) * geo.s) / 2} ${((b.z1 - b.z0) * geo.s) / 2} 0 1 0 ${(b.x1 - b.x0) * geo.s} 0a${((b.x1 - b.x0) * geo.s) / 2} ${((b.z1 - b.z0) * geo.s) / 2} 0 1 0 ${-(b.x1 - b.x0) * geo.s} 0Z`} fill={col.color} fill-opacity={op} onpointerdown={(e) => down(e, b.part.id, 'front', 'move')} role="presentation" />
            {:else if b.part.shape}
              <ellipse class="part" class:sel class:hov cx={(X(b.x0) + X(b.x1)) / 2} cy={(Z(b.z0) + Z(b.z1)) / 2} rx={((b.x1 - b.x0) * geo.s) / 2} ry={((b.z1 - b.z0) * geo.s) / 2} fill={b.part.shape === 'ring' ? 'none' : col.color} fill-opacity={op} stroke={b.part.shape === 'ring' ? col.color : undefined} stroke-width={b.part.shape === 'ring' ? Math.max(2, (b.part.ring ?? 0.06) * geo.s) : undefined} onpointerdown={(e) => down(e, b.part.id, 'front', 'move')} role="presentation" />
            {:else}
              <rect class="part" class:sel class:hov x={X(b.x0)} y={Z(b.z1)} width={(b.x1 - b.x0) * geo.s} height={(b.z1 - b.z0) * geo.s} fill={col.color} fill-opacity={op} onpointerdown={(e) => down(e, b.part.id, 'front', 'move')} onpointerenter={() => (hoverId = b.part.id)} onpointerleave={() => (hoverId = null)} role="presentation" />
            {/if}
            <polygon class="part" class:sel class:hov points={sidePts(b)} fill={col.color} fill-opacity={op} onpointerdown={(e) => down(e, b.part.id, 'side', 'move')} role="presentation" />
            <polygon class="grab" points={sidePts(b)} onpointerdown={(e) => down(e, b.part.id, 'side', 'move')} onpointerenter={() => (hoverId = b.part.id)} onpointerleave={() => (hoverId = null)} role="presentation" />
            <rect class="part" class:sel class:hov onpointerenter={() => (hoverId = b.part.id)} onpointerleave={() => (hoverId = null)} x={XT(b.x0)} y={TY(Math.min(b.y0, b.yt0))} width={(b.x1 - b.x0) * geo.s} height={Math.max(1.5, (Math.max(b.y1, b.yt1) - Math.min(b.y0, b.yt0)) * geo.s)} fill={col.color} fill-opacity={op} onpointerdown={(e) => down(e, b.part.id, 'top', 'move')} role="presentation" />
          {/each}

          {#each boxes.filter((b) => b.part.id === partSel).slice(0, 1) as b (b.part.id)}
            {@const mx = (X(b.x0) + X(b.x1)) / 2}
            {@const mz = (Z(b.z0) + Z(b.z1)) / 2}
            {@const my = (SY(b.y0) + SY(b.y1)) / 2}
            {@const myt = (TY(b.y0) + TY(b.y1)) / 2}
            {#if !b.part.repeat}
              <rect class="h ew" x={X(b.x0) - 4} y={mz - 7} width="8" height="14" onpointerdown={(e) => down(e, b.part.id, 'front', 'x0')} role="presentation" />
              <rect class="h ew" x={X(b.x1) - 4} y={mz - 7} width="8" height="14" onpointerdown={(e) => down(e, b.part.id, 'front', 'x1')} role="presentation" />
              <rect class="h ew" x={XT(b.x0) - 4} y={myt - 5} width="8" height="10" onpointerdown={(e) => down(e, b.part.id, 'top', 'x0')} role="presentation" />
              <rect class="h ew" x={XT(b.x1) - 4} y={myt - 5} width="8" height="10" onpointerdown={(e) => down(e, b.part.id, 'top', 'x1')} role="presentation" />
            {/if}
            <rect class="h ns" x={mx - 7} y={Z(b.z0) - 4} width="14" height="8" onpointerdown={(e) => down(e, b.part.id, 'front', 'z0')} role="presentation" />
            <rect class="h ns" x={mx - 7} y={Z(b.z1) - 4} width="14" height="8" onpointerdown={(e) => down(e, b.part.id, 'front', 'z1')} role="presentation" />
            <rect class="h ns" x={my - 5} y={Z(b.z0) - 4} width="10" height="8" onpointerdown={(e) => down(e, b.part.id, 'side', 'z0')} role="presentation" />
            <rect class="h ns" x={(SY(b.yt0) + SY(b.yt1)) / 2 - 5} y={Z(b.z1) - 4} width="10" height="8" onpointerdown={(e) => down(e, b.part.id, 'side', 'z1')} role="presentation" />
            <rect class="h ew" x={SY(b.y0) - 4} y={Z(b.z0) - 14} width="8" height="10" onpointerdown={(e) => down(e, b.part.id, 'side', 'y0')} role="presentation" />
            <rect class="h ew" x={SY(b.y1) - 4} y={Z(b.z0) - 14} width="8" height="10" onpointerdown={(e) => down(e, b.part.id, 'side', 'y1')} role="presentation" />
            <circle class="h ew" cx={SY(b.yt0)} cy={Z(b.z1) + 9} r="4.5" onpointerdown={(e) => down(e, b.part.id, 'side', 't0')} role="presentation" />
            <circle class="h ew" cx={SY(b.yt1)} cy={Z(b.z1) + 9} r="4.5" onpointerdown={(e) => down(e, b.part.id, 'side', 't1')} role="presentation" />
            <rect class="h ns" x={(XT(b.x0) + XT(b.x1)) / 2 - 7} y={TY(b.y0) - 4} width="14" height="8" onpointerdown={(e) => down(e, b.part.id, 'top', 'y0')} role="presentation" />
            <rect class="h ns" x={(XT(b.x0) + XT(b.x1)) / 2 - 7} y={TY(b.y1) - 4} width="14" height="8" onpointerdown={(e) => down(e, b.part.id, 'top', 'y1')} role="presentation" />
          {/each}
          <!-- freier Umriss: Punkte ziehen, Doppelklick löscht einen Punkt, das kleine Plus auf der Kante fügt einen ein -->
          {#each boxes.filter((b) => b.part.id === partSel && b.part.shape === 'poly').slice(0, 1) as b (b.part.id + ':pts')}
            {@const w = b.x1 - b.x0}
            {@const h = b.z1 - b.z0}
            {@const pts = b.part.pts ?? []}
            {#if !ws.readOnly}
              {#each pts as pt, i (i)}
                {@const nx = pts[(i + 1) % pts.length]!}
                <circle class="h add" cx={X(b.x0 + ((pt[0] + nx[0]) / 2) * w)} cy={Z(b.z0 + ((pt[1] + nx[1]) / 2) * h)} r="3" onpointerdown={(e) => { e.stopPropagation(); insertPoint(b.part.id, i); }} role="presentation" />
              {/each}
              {#each pts as pt, i (i)}
                <circle class="h pt" cx={X(b.x0 + pt[0] * w)} cy={Z(b.z0 + pt[1] * h)} r="5" onpointerdown={(e) => down(e, b.part.id, 'front', `p${i}`)} ondblclick={() => removePoint(b.part.id, i)} role="presentation" />
              {/each}
            {/if}
          {/each}
          <text class="dim" x={X(size.W / 2)} y={geo.fy + geo.fh + 13} text-anchor="middle">{num(size.W)} m</text>
          <text class="dim" x={geo.sx + geo.dw / 2} y={geo.fy + geo.fh + 13} text-anchor="middle">{isBalcony ? t('Depth') : t('Reveal')} {cm(T)} cm</text>
        </svg>
      </div>

      <div class="lower">
        <div class="plist">
          <div class="phead"><b>{t('Parts')}</b><span class="grow"></span>
            {#if !ws.readOnly}
              {#if multi.length > 1}<button type="button" class="link quiet" onclick={removeSelected}>{t('Delete {n} selected', { n: multi.length })}</button>{/if}
              <button type="button" class="link" onclick={addFree}>+ {t('Free shape')}</button>
              <button type="button" class="link" onclick={addPart}>+ {t('Part')}</button>
            {/if}
          </div>
          <ul>
            {#each parts as p (p.id)}
              <li class:on={p.id === partSel || multi.includes(p.id)} class:hov={p.id === hoverId} onpointerenter={() => (hoverId = p.id)} onpointerleave={() => (hoverId = null)}>
                <button type="button" class="pick" onclick={(e) => { if (e.shiftKey) { const cur = multi.length ? multi : partSel ? [partSel] : []; multi = cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]; partSel = multi.at(-1) ?? null; } else { multi = []; partSel = p.id; } }}><i style:background={pm(p.mat).color}></i>{t(p.name)}{p.repeat ? ' ⋯' : ''}{p.when === 'guard' ? ' ◦' : ''}</button>
                {#if !ws.readOnly}
                  <button type="button" class="mini" title={t('Duplicate')} aria-label={t('Duplicate')} onclick={() => duplicatePart(p.id)}>⧉</button>
                  <button type="button" class="mini" title={t('Delete')} aria-label={t('Delete')} onclick={() => removePart(p.id)}>×</button>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
        <div class="pedit">
          {#if part}
            <div class="pe-row">
              <input class="in name" value={t(part.name)} disabled={ws.readOnly} onchange={(e) => editPart(part.id, (p) => ({ ...p, name: e.currentTarget.value }))} aria-label={t('Name')} />
              <span class="swsel"><i style:background={pm(part.mat).color}></i>
                <div class="sel"><Select stretch size="small" ariaLabel={t('Material')} value={part.mat} disabled={ws.readOnly} options={partMats} onchange={(v) => editPart(part.id, (p) => ({ ...p, mat: v }))} /></div></span>
            </div>
            {#each (part.yTop ? ['x', 'z', 'y', 'yTop'] : ['x', 'z', 'y']) as ax (ax)}
              {#if !(ax === 'x' && part.repeat)}
                {#each [0, 1] as i (i)}
                  {@const a = ((part as any)[ax] as [Anchor, Anchor])[i]!}
                  <div class="edge">
                    <span>{t(EDGE_LABEL[ax]![i]!)}</span>
                    <span class="unit"><input class="in" type="number" step={a.at === 'frac' ? 1 : 0.5} value={edgeValue(a)} disabled={ws.readOnly} onchange={(e) => setEdge(ax as any, i as 0 | 1, edgeParse(a, Number(e.currentTarget.value)))} />{a.at === 'frac' ? '%' : 'cm'}</span>
                    <div class="sel"><Select stretch size="small" ariaLabel={t('Anchor')} value={a.at} disabled={ws.readOnly} options={AT.map(([k, l], n) => ({ value: k, label: t(n < 2 ? AXIS_AT[ax]![n]! : l) }))} onchange={(v) => setEdge(ax as any, i as 0 | 1, anchorAs(a, v as AnchorAt, sizeOf(ax)))} /></div>
                  </div>
                {/each}
              {/if}
            {/each}
            <div class="opts">
              <label>{t('Shape')}
                <div class="sel shape"><Select stretch size="small" ariaLabel={t('Shape')} value={part.shape ?? ''} disabled={ws.readOnly} options={[{ value: '', label: t('Box') }, ...PART_SHAPES.map((sh) => ({ value: sh, label: t(SHAPE_LABEL[sh]) }))]} onchange={(v) => setShape(v)} /></div>
              </label>
              {#if part.shape === 'ring'}
                <span class="unit">{t('Ring width')} <input class="in" type="number" min="1" step="0.5" value={cm(part.ring ?? 0.06)} disabled={ws.readOnly} onchange={(e) => editPart(part.id, (p) => ({ ...p, ring: Math.max(0.01, Number(e.currentTarget.value) / 100) }))} />cm</span>
              {/if}
              {#if part.shape === 'arch' || part.shape === 'archHole'}
                <span class="unit">{t('Arch rise')} <input class="in" type="number" min="2" step="1" placeholder={t('semicircle')} value={part.rise ? cm(part.rise) : ''} disabled={ws.readOnly} onchange={(e) => editPart(part.id, (p) => ({ ...p, rise: e.currentTarget.value ? Math.max(0.02, Number(e.currentTarget.value) / 100) : undefined }))} />cm</span>
              {/if}
              {#if part.shape === 'poly'}<small class="note">{t('Drag the points in the front view; double-click removes a point, the small dot on an edge adds one.')}</small>{/if}
              <Checkbox checked={!!part.yTop} disabled={ws.readOnly || isOutlineShape(part.shape)} label={t('Sloped in side view')} onchange={(v) => editPart(part.id, (p) => ({ ...p, yTop: v ? ([...p.y] as [Anchor, Anchor]) : undefined }))} />
              <Checkbox checked={!!part.repeat} disabled={ws.readOnly} label={t('Repeat across width')} onchange={(v) => editPart(part.id, (p) => ({ ...p, repeat: v ? { pitch: 1.1, min: 0 } : undefined, x: v ? [{ at: 'start', d: 0.05 }, { at: 'start', d: 0 }] : [{ at: 'start', d: 0 }, { at: 'end', d: 0 }] }))} />
              {#if part.repeat}
                <span class="unit">{t('Width')} <input class="in" type="number" min="1" step="0.5" value={cm(Math.abs(part.x[0].d))} disabled={ws.readOnly} onchange={(e) => editPart(part.id, (p) => ({ ...p, x: [{ at: 'start', d: Number(e.currentTarget.value) / 100 }, p.x[1]] }))} />cm</span>
                <span class="unit">{t('Spacing up to')} <input class="in" type="number" min="5" step="5" value={cm(part.repeat.pitch)} disabled={ws.readOnly} onchange={(e) => editPart(part.id, (p) => ({ ...p, repeat: { pitch: Math.max(0.05, Number(e.currentTarget.value) / 100), min: p.repeat?.min ?? 0 } }))} />cm</span>
              {/if}
            </div>
          {:else}
            <p class="hint">{t('Click a part in one of the views or in the list. Drag it to move, drag the handles to resize – all windows of this type follow.')}</p>
          {/if}
        </div>
      </div>
      {#if !ws.readOnly}
        <footer>
          <Button size="small" onclick={makeRound} disabled={kindOfGroup(gid) !== 'window' && kindOfGroup(gid) !== 'stair'}>{t('Round window')}</Button>
          <Button size="small" onclick={makeArch} disabled={isBalcony || kindOfGroup(gid) === 'door' || parts.some((p) => p.shape === 'archHole')}>{t('Arched window')}</Button>
          <Button size="small" onclick={copyToSiblings} disabled={!gid.includes(':')}>{t('Apply to all widths')}</Button>
          <Button size="small" onclick={resetGroup} disabled={!custom}>{scope ? t('Reset to building') : t('Reset to style')}</Button>
        </footer>
      {/if}
    {/if}
  {/if}
</aside>

<style>
  .fe {
    position: absolute;
    /* rechts neben dem Schritt-Panel statt darüber (--ws-panel, 02.12.2026); die übrigen Leisten rücken über --ws-left daneben */
    left: calc(var(--ws-panel, 0px) + 12px);
    top: 12px;
    bottom: 12px;
    width: min(640px, calc(100% - var(--ws-panel, 0px) - var(--ws-right, 0px) - 420px));
    min-width: 440px;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px 16px;
    background: var(--white, var(--white));
    border: 1px solid var(--grey-200, var(--fog-50));
    border-radius: var(--r-panel);
    box-shadow: 0 8px 28px color-mix(in srgb, var(--shadow-ink) 14%, transparent);
    color: var(--grey-700, var(--graphite-100));
    font-size: var(--p-schrift-13);
    overflow-x: hidden;
    overflow-y: auto;
  }
  /* Kopf mit dem X bleibt beim Rollen stehen (Nutzer 12.12.2026): über den Innenabstand der Karte gezogen */
  header {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 8px;
    margin: -12px -16px -8px;
    padding: 12px 16px 8px;
    background: var(--white);
  }
  /* einfache Ansicht: schmale Spalte, die Szene bleibt groß */
  .fe.simple { width: 372px; min-width: 340px; gap: 12px; }
  /* Fenster und Balkone: breite Ansicht der Fassade */
  .fe.edit { width: min(860px, calc(100% - var(--ws-panel, 0px) - var(--ws-right, 0px) - 300px)); }
  /* Auswahlfelder (Select) füllen ihren Wrapper; Breiten legen die Wrapper fest */
  .sel { min-width: 0; flex: none; }
  .swsel > .sel { flex: 1; }
  .tools.simple { padding-top: 12px; border-top: 1px solid var(--grey-200, var(--fog-50)); }
  .tools .sel.saved { width: 100%; }
  h2 { margin: 0; font-size: var(--p-schrift-15); font-weight: var(--p-gewicht-betont); }
  .grow { flex: 1; }
  .row { display: flex; flex-wrap: wrap; gap: 8px 12px; }
  .row label { display: flex; flex-direction: column; gap: 2px; flex: 1 1 120px; min-width: 0; }
  .row label.narrow { flex: 0 0 78px; }
  .row label.mid { flex: 0 1 110px; }
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; font-size: var(--p-schrift-12); }
  .tools .in { width: 180px; }
  .tools .sel.for { width: 150px; }
  .chip.shared { border-color: var(--blue-300, var(--fog-100)); }
  .proposal { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 8px 12px; border: 1px solid var(--blue-300, var(--fog-100)); border-radius: var(--r-kasten); background: var(--blue-100, var(--frost-50)); font-size: var(--p-schrift-12); }
  .proposal p { margin: 0; flex: 1 1 260px; line-height: var(--p-zeile-klein); }
  .link.quiet { color: var(--grey-500, var(--graphite-75)); font-weight: var(--p-gewicht-normal); }
  .chip { display: inline-flex; align-items: center; height: var(--h-mini); padding: 0 2px 0 8px; border: 1px solid var(--grey-200, var(--fog-50)); border-radius: var(--p-radius-bedien); font-size: var(--p-schrift-12); }
  .row label > span:first-child { font-size: var(--p-schrift-11); color: var(--grey-500, var(--graphite-75)); }
  .in {
    height: var(--h-bedien);
    min-width: 0;
    width: 100%;
    padding: 0 6px;
    border: 1px solid var(--grey-300, var(--fog-75));
    border-radius: var(--p-radius-bedien);
    background: var(--white, var(--white));
    color: inherit;
    font: inherit;
  }
  .in:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .swsel { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .swsel i, .pick i { flex: none; width: 14px; height: 14px; border-radius: var(--r-balken); border: 1px solid color-mix(in srgb, var(--graphite-100) 25%, transparent); }
  .unit { display: flex; align-items: center; gap: 4px; font-size: var(--p-schrift-11); color: var(--grey-500, var(--graphite-75)); white-space: nowrap; }
  .unit .in { width: 56px; }
  .types { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; flex: none; }
  /* Kacheln und Chips: 24 hoch (Chip) bzw. Kachel; gewählt = weiß mit 2-px-Petrol-Kante */
  .types button {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    padding: 6px 10px;
    border: 1px solid var(--grey-200, var(--fog-50));
    border-radius: var(--p-radius-bedien);
    background: var(--grey-50, var(--frost-10));
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .types button:active, .formats button:active, .scopes button:not(.link):active, .link:active { transform: scale(0.97); }
  .types button:focus-visible, .formats button:focus-visible, .scopes button:focus-visible, .link:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .types button.on { background: var(--white); border-color: transparent; box-shadow: var(--wahl-kante); }
  .types b { font-weight: var(--p-gewicht-betont); font-size: var(--p-schrift-12); }
  .types small, .formats small { font-size: var(--p-schrift-12); color: var(--grey-500, var(--graphite-75)); }
  .formats { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: var(--p-schrift-12); color: var(--grey-500, var(--graphite-75)); }
  .formats button { height: var(--h-mini); padding: 0 8px; border: 1px solid var(--grey-200, var(--fog-50)); border-radius: var(--p-radius-bedien); background: none; font: inherit; font-size: var(--p-schrift-12); color: var(--grey-700, var(--graphite-100)); cursor: pointer; }
  .formats button.on { background: var(--white); border-color: transparent; box-shadow: var(--wahl-kante); }
  .scopes, .order, .row, .tools, header, .formats { flex: none; }
  .scopes { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: var(--p-schrift-12); color: var(--grey-500, var(--graphite-75)); }
  .scopes button:not(.link) { height: var(--h-mini); padding: 0 8px; border: 1px solid var(--grey-200, var(--fog-50)); border-radius: var(--p-radius-bedien); background: none; font: inherit; font-size: var(--p-schrift-12); color: var(--grey-700, var(--graphite-100)); cursor: pointer; }
  .scopes button.has { border-color: var(--blue-300, var(--fog-100)); }
  .scopes button.has::after { content: ' •'; color: var(--blue-400, var(--graphite-100)); }
  .scopes button.on { background: var(--white); border-color: transparent; box-shadow: var(--wahl-kante); }
  .order { font-size: var(--p-schrift-12); }
  .order summary { cursor: pointer; font-weight: var(--p-gewicht-betont); }
  .order summary small { font-weight: var(--p-gewicht-normal); color: var(--grey-500, var(--graphite-75)); }
  .trims { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content max-content; align-items: center; gap: 4px 12px; padding-top: 8px; }
  .shade { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; padding-top: 8px; }
  .sel.add { width: 170px; }
  .rule { gap: 4px 8px; }
  .rule .unit input { width: 52px; }
  .scopes button:disabled { opacity: 0.45; cursor: default; }
  .note { color: var(--grey-500, var(--graphite-75)); }
  .canvas { flex: 3 1 300px; min-height: 240px; border: 1px solid var(--grey-200, var(--fog-50)); border-radius: var(--r-kasten); background: var(--grey-50, var(--frost-10)); overflow: hidden; }
  svg { display: block; touch-action: none; user-select: none; }
  .vl { font-size: 10.5px; fill: var(--grey-400, var(--graphite-50)); }
  .dim { font-size: 10px; fill: var(--grey-400, var(--graphite-50)); }
  .frame { fill: var(--white); stroke: var(--grey-300, var(--fog-75)); stroke-width: 0.6; }
  .wallfill { fill-opacity: 0.55; stroke: none; }
  .hole { fill: var(--white); stroke: var(--grey-400, var(--graphite-50)); stroke-width: 0.6; stroke-dasharray: 3 2; }
  .struct { fill: var(--grey-200, var(--fog-50)); }
  .part { stroke: color-mix(in srgb, var(--graphite-100) 55%, transparent); stroke-width: 0.6; cursor: move; }
  .part.sel { stroke: var(--blue-400, var(--graphite-100)); stroke-width: 1.6; }
  .part.hov { stroke: var(--blue-400, var(--graphite-100)); stroke-width: 1.1; stroke-dasharray: 3 2; }
  li.hov { background: var(--grey-100, var(--fog-10)); }
  .h.pt { cursor: move; }
  .h.add { cursor: copy; stroke-width: 0.8; fill: var(--blue-100, var(--frost-50)); }
  /* dünne Bauteile (Markise, Blech) bleiben greifbar */
  .grab { fill: none; stroke: transparent; stroke-width: 9; pointer-events: stroke; cursor: move; }
  .h { fill: var(--white); stroke: var(--blue-400, var(--graphite-100)); stroke-width: 1.2; }
  .h.ew { cursor: ew-resize; }
  .h.ns { cursor: ns-resize; }
  .lower { display: flex; gap: 12px; flex: 1 1 170px; min-height: 140px; max-height: 240px; }
  .plist { flex: 0 0 42%; display: flex; flex-direction: column; min-height: 0; }
  .phead { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; padding-bottom: 4px; }
  .phead .link { white-space: nowrap; }
  /* Textknopf 24 */
  .link { display: inline-flex; align-items: center; height: var(--h-mini); border: 0; background: none; color: var(--blue-400, var(--graphite-100)); font: inherit; font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); cursor: pointer; padding: 0; }
  ul { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; }
  li { display: flex; align-items: center; min-height: var(--h-bedien); border-radius: var(--p-radius-bedien); }
  li.on { background: var(--wahl-zeile); }
  .pick { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 6px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mini { display: inline-flex; align-items: center; justify-content: center; width: var(--h-mini); height: var(--h-mini); border: 0; border-radius: var(--p-radius-bedien); background: none; color: var(--grey-400, var(--graphite-50)); cursor: pointer; font-size: var(--p-schrift-13); padding: 0; }
  @media (hover: hover) and (pointer: fine) {
  .mini:hover { color: var(--grey-700, var(--graphite-100)); }
}
  .pedit { flex: 1; min-width: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
  .pe-row { display: flex; gap: 8px; }
  .pe-row .name { flex: 1; }
  .edge { display: grid; grid-template-columns: 78px 84px 1fr; align-items: center; gap: 8px; font-size: var(--p-schrift-12); }
  .opts { display: flex; flex-wrap: wrap; gap: 4px 12px; padding-top: 4px; font-size: var(--p-schrift-12); }
  .opts label { display: flex; align-items: center; gap: 4px; }
  .sel.shape { width: 150px; }
  .hint, .empty { margin: 0; color: var(--grey-500, var(--graphite-75)); line-height: var(--p-zeile-klein); }
  footer { display: flex; gap: 8px; justify-content: flex-end; }
</style>
