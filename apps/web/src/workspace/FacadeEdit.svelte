<script lang="ts">
  // Fassade bearbeiten (Fassadenwerkzeug, Ansicht „Fenster und Balkone“): Ansicht einer Fassadenseite aus den Grundrissen, darunter
  // der Fassadenstreifen im Grundriss. Fenster ziehen, einfügen, Format ändern; Balkone längs ziehen oder in die Wohnung ziehen –
  // dort rasten sie als Loggia ein. Alles läuft über die Planoperationen des Grundrissblatts (planEditor): Grundriss, 3D und
  // Kennzahlen (Wohnfläche, BGF R/S) folgen aus derselben Quelle.
  import { stackParts } from '@plotra/engine/stack';
  import type { BuildingObject } from '../lib/types';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { planEditor } from '../lib/workspace/planEditor.svelte';
  import { parseFpModel, type FpModel, type FpVariant } from '../lib/workspace/floorPlanDto';
  import type { PlanOp } from '../lib/workspace/planEditTypes';
  import { blockFloors, buildingFacade, emptyRecord, type FacadeFloor } from '../lib/scene/facade3d';
  import { resolveDesign } from '../lib/scene/facadeDesign';
  import { fallbackOrderOf } from '../lib/scene/officeFacade';
  import { primPath, sideElevation } from '../lib/workspace/facadeEditDetail';
  import { elevationPatterns } from '../lib/scene/facadeElevation';
  import { SHADOW } from '../lib/scene/facadeShade';
  import { compassOf, type Compass } from '../lib/scene/facadeStats';
  import { dragBalcony, dragWindow, editableParts, facadeSides, newWindowAt, resizeWindow, type EditBalcony, type EditBlock, type EditSide, type EditWindow } from '../lib/workspace/facadeEditModel';
  import { stepWindowT, windowPartner, windowWidthChoices, WINDOW_SILL_M } from '../lib/workspace/planOpening';
  import { rasterLines, stepWindowRaster, wallRaster } from '@plotra/planedit/planRaster';
  import { rasterSpecFor } from '../lib/workspace/facadeRaster';
  import { loggiaFurnishOps } from '../lib/workspace/loggiaFurnish';
  import { DEFAULT_FACADE_GRID, FACADE_GRIDS, FACADE_GRID_LABEL, MINOR_GRIDS, minorGridOf, sideOf, type FacadeDesign, type FacadeGrid, type Side } from '../lib/scene/facadeDesign';
  import { LOGGIA_MIN_DEPTH_M, snapLoggia } from '@plotra/planedit/planBalcony';
  import { editId, modelIds } from '../lib/workspace/planFurniture';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Select from '../components/ui/Select.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';

  interface Props { building: BuildingObject; readOnly?: boolean; /** Gestaltung ändern (Raster je Seite, Unterraster) */ onDesign?: (p: Partial<FacadeDesign>) => void }
  let { building, readOnly = false, onDesign }: Props = $props();

  const ELEVATION: Record<Compass, () => string> = {
    N: () => t('North elevation'), NE: () => t('North-east elevation'), E: () => t('East elevation'), SE: () => t('South-east elevation'),
    S: () => t('South elevation'), SW: () => t('South-west elevation'), W: () => t('West elevation'), NW: () => t('North-west elevation'),
  };

  // ---- Pläne: gespeicherter Stand (zum Rechnen) und gezeigter Stand (mit laufender Vorschau) ----
  const plans = $derived(effectivePlans(building, false));
  $effect(() => {
    for (const x of plans) { const s = planEditor.shown(building.id, x.blockIndex); if (s && 'pending' in s) void planEditor.ensureBase(building.id, x.blockIndex); }
  });
  const blocksOf = (live: boolean): { blocks: EditBlock[]; locked: number; variants: { blockIndex: number; variant: FpVariant }[] } => {
    const blocks: EditBlock[] = [];
    const variants: { blockIndex: number; variant: FpVariant }[] = [];
    let locked = 0;
    for (const x of plans) {
      let v: FpVariant = x.base;
      if (live) { const s = planEditor.shown(building.id, x.blockIndex); if (s && !('pending' in s) && s.res.parts) v = s.res.variant; }
      else { const c = planEditor.committed(building.id, x.blockIndex); if (c?.res.parts) v = c.res.variant; }
      variants.push({ blockIndex: x.blockIndex, variant: v });
      const parts = parseFpModel(v);
      if (editableParts(parts)) blocks.push({ blockIndex: x.blockIndex, parts, units: v.units });
      else locked++;
    }
    return { blocks, locked, variants };
  };
  const now = $derived(blocksOf(false));
  const live = $derived(blocksOf(true));
  const sidesNow = $derived(facadeSides(now.blocks));
  const sidesLive = $derived(facadeSides(live.blocks));

  let sideKey = $state<string | null>(null);
  const sideNow = $derived(sidesNow.find((s) => s.key === sideKey) ?? sidesNow[0] ?? null);
  const side = $derived(sidesLive.find((s) => s.key === sideNow?.key) ?? sideNow);
  const rotation = $derived(building.transformation.rotation ?? 0);
  const design = $derived(building.properties?.facadeDesign as FacadeDesign | undefined);
  /** Fassadenraster einer Wand (Seite aus ihrer Außennormalen) */
  const rasterOf = (part: FpModel, wallId: string) => rasterSpecFor(design, rotation, part, wallId);
  const sideOptions = $derived(sidesNow.map((s) => ({ value: s.key, label: `${ELEVATION[compassOf(s.n, rotation)]()} · ${formatNumber(s.width, 1)} m` })));

  // ---- Geschosse je Abschnitt (wie das 3D: bis zum ersten veränderten Geschoss des Stapels) ----
  const floors = $derived.by(() => {
    const out = new Map<number, FacadeFloor[]>();
    if (building.detailing.type !== 'detailed') return out;
    const st = stackParts(building as never);
    building.detailing.blocks.forEach((bl, bi) => {
      const all = blockFloors(bl), lim = st?.firstModified.get(bi);
      out.set(bi, lim !== undefined && lim < all.length ? all.slice(0, Math.max(0, lim)) : all);
    });
    return out;
  });
  // ---- Darstellung: schematisch oder detailliert wie das 3D (dieselben Bauteile, Nutzer 13.12.2026) ----
  const VIEW_KEY = 'plotra.facadeEdit.view';
  let view = $state<'simple' | 'detailed'>((typeof localStorage !== 'undefined' && localStorage.getItem(VIEW_KEY) === 'simple') ? 'simple' : 'detailed');
  const setView = (v: string) => { view = v === 'simple' ? 'simple' : 'detailed'; try { localStorage.setItem(VIEW_KEY, view); } catch { /* privat */ } };
  const resolved = $derived(resolveDesign(design ?? null, fallbackOrderOf(building)));
  /** Bauteile des ganzen Gebäudes wie im 3D, aus dem gezeigten Stand (mit laufender Vorschau) */
  const detailRec = $derived.by(() => {
    const d = building.detailing;
    if (view !== 'detailed' || d.type !== 'detailed') return null;
    const st = stackParts(building as never);
    const rec = emptyRecord(resolved);
    buildingFacade(d.blocks, live.variants, d.meshDatas, { proxy: false, seed: building.id, floorsOf: st ? (bi) => st.firstModified.get(bi) : undefined, parts: st?.parts, design: resolved, record: rec, rotation });
    return rec;
  });
  const detail = $derived(detailRec && side ? sideElevation(detailRec, resolved, side, rotation) : null);
  /** Fugenbild je Wandmaterial im Maßstab des Blatts; Elemente hinter bzw. vor der Schattenebene */
  const detailBack = $derived(detail ? detail.prims.filter((p) => p.depth <= detail.front) : []);
  const detailFront = $derived(detail ? detail.prims.filter((p) => p.depth > detail.front) : []);
  const detailTop = $derived(detail ? Math.max(...detail.prims.flatMap((p) => p.rings.flatMap((r) => r.map(([, z]) => z)))) : -Infinity);
  const zRange = $derived.by(() => {
    let lo = Infinity, hi = -Infinity;
    for (const bi of side?.blocks ?? []) for (const f of floors.get(bi) ?? []) { lo = Math.min(lo, f.z); hi = Math.max(hi, f.z + f.h); }
    // Attika und Dachaufbauten der detaillierten Ansicht passen mit aufs Blatt
    if (Number.isFinite(lo) && detailTop > hi) hi = Math.min(detailTop, hi + 4);
    return Number.isFinite(lo) ? { lo, hi } : { lo: 0, hi: 3 };
  });

  // ---- Maßstab und Lage auf dem Blatt (px) ----
  const PAD = 14, GAP = 26, INSIDE = 3.4, OUTSIDE = 2.9, LABEL = 34;
  let boxW = $state(600);
  // Ansicht und Grundrissstreifen sollen zusammen ins Fenster passen (hohe Häuser: kleinerer Maßstab)
  let winH = $state(900);
  const S = $derived(side ? Math.max(9, Math.min(34, (boxW - 2 * PAD - LABEL) / Math.max(4, side.width), (winH * 0.62 - 2 * PAD - GAP) / (zRange.hi - zRange.lo + INSIDE + OUTSIDE))) : 20);
  const X = (u: number) => PAD + LABEL + u * S;
  const elevH = $derived((zRange.hi - zRange.lo) * S);
  const Y = (z: number) => PAD + (zRange.hi - z) * S;
  const stripTop = $derived(PAD + elevH + GAP);
  const YS = (v: number) => stripTop + (INSIDE - v) * S;
  const svgW = $derived(side ? X(side.width) + PAD : 300);
  const svgH = $derived(stripTop + (INSIDE + OUTSIDE) * S + PAD);
  const pats = $derived(detail ? elevationPatterns(detail, S) : []);
  const patIds = $derived(new Set(pats.map((p) => p.mat)));

  // ---- Auswahl, Werkzeug, Ziehen ----
  type Sel = { kind: 'window' | 'balcony'; id: string; blockIndex: number };
  let sel = $state<Sel | null>(null);
  let adding = $state(false);
  let ghost = $state<ReturnType<typeof newWindowAt>>(null);
  let note = $state<string | null>(null);
  let history = $state<number[]>([]);
  let undone = $state<number[]>([]);
  interface Drag { kind: 'window' | 'balcony'; item: EditWindow | EditBalcony; x: number; y: number; plan: boolean; moved: boolean; op: PlanOp | null; snap?: string; blocked?: boolean }
  let drag = $state<Drag | null>(null);
  let svg = $state<SVGSVGElement | null>(null);
  /** der Klick, der auf ein Drücken auf einem Bauteil folgt, gilt nicht dem Blatt (Auswahl bleibt) */
  let onItem = false;

  const selWindow = $derived(sel?.kind === 'window' ? (side?.windows.find((f) => f.id === sel!.id && f.blockIndex === sel!.blockIndex) ?? null) : null);
  const selBalcony = $derived(sel?.kind === 'balcony' ? (side?.balconies.find((b) => b.id === sel!.id && b.blockIndex === sel!.blockIndex) ?? null) : null);
  const partsNow = (bi: number): FpModel[] => now.blocks.find((b) => b.blockIndex === bi)?.parts ?? [];

  function begin(bi: number) {
    const p = plans.find((x) => x.blockIndex === bi);
    if (p) planEditor.begin(building.id, bi, p.base);
  }
  function commit(bi: number, op: PlanOp): boolean {
    begin(bi);
    // Balkon ↔ Loggia bzw. Loggia verschoben: der Raum dahinter richtet sich in einem Schritt mit neu ein
    const e = planEditor.entry(building.id, bi);
    let furn: PlanOp[] = [];
    if (e?.base && (op.op === 'balcony.set' || op.op === 'balcony.move')) {
      const ids = modelIds(partsNow(bi));
      const n = e.ops.length;
      furn = loggiaFurnishOps(e.base, e.ops, op, (k) => editId('nf', `loggia:${op.id}:${n}:${k}`, (x) => ids.has(x) || ids.has(`${x}.r`) || ids.has(`${x}.d`)));
    }
    const ok = furn.length ? planEditor.pushGroup(building.id, bi, [op, ...furn], 'furnish') : planEditor.push(building.id, bi, op);
    if (ok) { history = [...history, bi]; undone = []; note = null; }
    else note = t('This change does not fit here.');
    return ok;
  }
  // Rückgängig: zuerst die Schritte dieser Sitzung in ihrer Reihenfolge, sonst der letzte Schritt eines Abschnitts der Seite
  // (auch nach dem erneuten Öffnen und für Schritte aus dem Grundrissblatt)
  const undoBlock = $derived(history[history.length - 1] ?? sideNow?.blocks.find((bi) => planEditor.canUndo(building.id, bi)));
  const redoBlock = $derived(undone[undone.length - 1] ?? sideNow?.blocks.find((bi) => planEditor.canRedo(building.id, bi)));
  function undo() {
    const bi = undoBlock;
    if (bi === undefined) return;
    planEditor.undo(building.id, bi);
    if (history.length) history = history.slice(0, -1);
    undone = [...undone, bi];
  }
  function redo() {
    const bi = redoBlock;
    if (bi === undefined) return;
    planEditor.redo(building.id, bi);
    if (undone.length) undone = undone.slice(0, -1);
    history = [...history, bi];
  }

  const at = (e: PointerEvent): { x: number; y: number } => { const r = svg!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  function down(e: PointerEvent, kind: 'window' | 'balcony', id: string, bi: number, plan: boolean) {
    if (e.button !== 0 || adding) return;
    onItem = true;
    sel = { kind, id, blockIndex: bi };
    note = null;
    svg?.focus();
    if (readOnly || !sideNow) return;
    const item = kind === 'window' ? sideNow.windows.find((f) => f.id === id && f.blockIndex === bi) : sideNow.balconies.find((b) => b.id === id && b.blockIndex === bi);
    if (!item || (kind === 'balcony' && !(item as EditBalcony).editable)) return;
    const p = at(e);
    drag = { kind, item, x: p.x, y: p.y, plan, moved: false, op: null };
    svg?.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!svg || !sideNow) return;
    const p = at(e);
    if (!drag) {
      if (adding && !readOnly) ghost = p.y >= PAD && p.y <= PAD + elevH + GAP + (INSIDE + OUTSIDE) * S ? newWindowAt(now.blocks, sideNow, (p.x - PAD - LABEL) / S, rasterOf) : null;
      return;
    }
    if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < 3) return;
    drag.moved = true;
    const du = (p.x - drag.x) / S;
    let op: PlanOp | null;
    if (drag.kind === 'window') op = dragWindow(now.blocks, sideNow, drag.item as EditWindow, du, rasterOf);
    else {
      const r = dragBalcony(now.blocks, sideNow, drag.item as EditBalcony, du, drag.plan ? INSIDE - (p.y - stripTop) / S : null);
      op = r.op;
      drag.snap = r.snap;
      drag.blocked = r.blocked;
    }
    drag.op = op;
    begin(drag.item.blockIndex);
    planEditor.setPreview(building.id, drag.item.blockIndex, op);
  }
  function up(e: PointerEvent) {
    if (!drag) return;
    svg?.releasePointerCapture(e.pointerId);
    const d = drag;
    drag = null;
    if (d.op) commit(d.item.blockIndex, d.op);
    else {
      planEditor.setPreview(building.id, d.item.blockIndex, null);
      if (d.blocked) note = t('No room for a loggia here: the room behind is too narrow.');
    }
  }
  function clickSheet() {
    if (onItem) { onItem = false; return; }
    if (adding && ghost && !readOnly) {
      const ids = modelIds(partsNow(ghost.blockIndex));
      const n = planEditor.entry(building.id, ghost.blockIndex)?.ops.length ?? 0;
      const id = editId('nfw', `facade:${ghost.wallId}:${n}`, (x) => ids.has(x) || ids.has(`${x}.d`));
      const g = ghost;
      if (commit(g.blockIndex, { op: 'window.add', id, wallId: g.wallId, t: g.t, width: g.width })) sel = { kind: 'window', id, blockIndex: g.blockIndex };
      ghost = null;
      return;
    }
    sel = null;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') { adding = false; ghost = null; sel = null; return; }
    if (readOnly || !selWindow) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeWindow(); return; }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const part = partsNow(selWindow.blockIndex)[selWindow.partIndex], f = part?.windows.find((x) => x.id === selWindow.id);
    const w = sideNow?.walls.find((x) => x.blockIndex === selWindow.blockIndex && x.partIndex === selWindow.partIndex && x.wall.id === selWindow.wallId);
    if (!part || !f || !w) return;
    const right = e.key === 'ArrowRight';
    const dir = (right ? 1 : -1) * (w.k > 0 ? 1 : -1) as 1 | -1;
    const tt = (e.shiftKey ? null : stepWindowRaster(part, f, dir, rasterOf(part, f.wallId))) ?? stepWindowT(part, f, dir, e.shiftKey);
    if (tt !== null) commit(selWindow.blockIndex, { op: 'window.move', id: f.id, t: tt });
  }

  // ---- Format des gewählten Fensters ----
  function setWidth(w: number) {
    if (!selWindow) return;
    const op = resizeWindow(now.blocks, selWindow, w);
    if (op) commit(selWindow.blockIndex, op);
    else note = t('This width does not fit here.');
  }
  const setFrench = (v: boolean) => selWindow && commit(selWindow.blockIndex, { op: 'window.set', id: selWindow.id, frenchDoor: v });
  const setSill = (cm: number) => selWindow && Number.isFinite(cm) && commit(selWindow.blockIndex, { op: 'window.set', id: selWindow.id, sill: Math.max(0.3, Math.min(1.5, cm / 100)) });
  function removeWindow() {
    if (!selWindow || selWindow.door) return;
    if (commit(selWindow.blockIndex, { op: 'window.remove', id: selWindow.id })) sel = null;
  }
  const widthOptions = $derived(selWindow ? windowWidthChoices({ frenchDoor: selWindow.french }).map((w) => ({ value: String(w), label: `${formatNumber(w, 3)} m` })) : []);

  // ---- Balkon ↔ Loggia über Knöpfe (ohne Ziehen) ----
  function toLoggia() {
    if (!selBalcony) return;
    const part = partsNow(selBalcony.blockIndex)[selBalcony.partIndex], b = part?.balconies.find((x) => x.id === selBalcony.id);
    const s = part && b ? snapLoggia(part, b, b.t) : null;
    if (!s) { note = t('No room for a loggia here: the room behind is too narrow.'); return; }
    commit(selBalcony.blockIndex, { op: 'balcony.set', id: selBalcony.id, kind: 'loggia', t: s.t, width: s.width, depth: s.depth, project: s.project });
  }
  const toBalcony = () => selBalcony && commit(selBalcony.blockIndex, { op: 'balcony.set', id: selBalcony.id, kind: 'balcony' });
  const setDepth = (cm: number) => selBalcony?.recess && Number.isFinite(cm) && commit(selBalcony.blockIndex, { op: 'balcony.set', id: selBalcony.id, kind: 'loggia', t: selBalcony.t, width: selBalcony.width, depth: Math.max(LOGGIA_MIN_DEPTH_M, cm / 100) });

  const hasDoor = (f: EditWindow): boolean => { const p = partsNow(f.blockIndex)[f.partIndex]; const m = p?.windows.find((x) => x.id === f.id); return !!(p && m && windowPartner(p, m)); };
  const isSel = (kind: Sel['kind'], id: string, bi: number) => sel?.kind === kind && sel.id === id && sel.blockIndex === bi;
  const floorsOfWall = (bi: number) => floors.get(bi) ?? [];
  /** Raster beim Ziehen eines Fensters bzw. beim Einfügen: Linien der Wand in der Ansicht (u) */
  const rasterWall = $derived.by(() => {
    if (!sideNow) return null;
    const f = drag?.moved && drag.kind === 'window' ? (drag.item as EditWindow) : null;
    const ref = f ? { blockIndex: f.blockIndex, partIndex: f.partIndex, wallId: f.wallId } : adding && ghost ? { blockIndex: ghost.blockIndex, partIndex: sideNow.walls.find((w) => w.blockIndex === ghost!.blockIndex && w.wall.id === ghost!.wallId)?.partIndex ?? 0, wallId: ghost.wallId } : null;
    if (!ref) return null;
    const w = sideNow.walls.find((x) => x.blockIndex === ref.blockIndex && x.partIndex === ref.partIndex && x.wall.id === ref.wallId);
    const part = partsNow(ref.blockIndex)[ref.partIndex];
    const r = part && w ? wallRaster(part, ref.wallId, rasterOf(part, ref.wallId)) : null;
    if (!r || !w) return null;
    return { blockIndex: ref.blockIndex, lines: rasterLines(r, r.lo, r.hi).map((l) => ({ u: w.uA + w.k * l.t, kind: l.kind })).filter((l) => l.u >= -0.5 && l.u <= (sideNow?.width ?? 0) + 0.5) };
  });
  // ---- Raster dieser Seite ----
  const sideDir = $derived<Side | null>(sideNow ? sideOf(sideNow.n, rotation) : null);
  const sideGrid = $derived(sideDir ? design?.gridSides?.[sideDir] ?? 'all' : 'all');
  const allGrid = $derived(design?.grid ?? DEFAULT_FACADE_GRID);
  const gridOptions = $derived([{ value: 'all', label: `${t('Like the building')} (${t(FACADE_GRID_LABEL[allGrid])})` }, ...FACADE_GRIDS.map((g) => ({ value: g, label: g === 'plan' ? t('No grid') : t(FACADE_GRID_LABEL[g]) }))]);
  function setSideGrid(v: string) {
    if (!sideDir || !onDesign) return;
    const next = { ...(design?.gridSides ?? {}) };
    if (v === 'all') delete next[sideDir];
    else next[sideDir] = v as FacadeGrid;
    onDesign({ gridSides: Object.keys(next).length ? next : undefined });
  }
  const minorOptions = MINOR_GRIDS.map((m) => ({ value: String(m), label: `${formatNumber(m * 100, 2)} cm` }));

  const multi = $derived((side?.blocks.length ?? 0) > 0 && Math.max(...[...floors.values()].map((f) => f.filter((x) => !x.commercial).length), 0) > 1);
</script>

<svelte:window bind:innerHeight={winH} />

{#if !sidesNow.length}
  <p class="empty">{now.locked ? t('The floor plans of this building cannot be edited in the elevation (skewed corner). Edit them in the floor plan sheet.') : t('Calculate the floor plans first – windows and balconies come from them.')}</p>
{:else if side && sideNow}
  <div class="bar">
    <div class="sel"><Select stretch size="small" ariaLabel={t('Elevation')} value={sideNow.key} options={sideOptions} onchange={(v) => { sideKey = v; sel = null; ghost = null; }} /></div>
    <SegmentedControl label={t('Display')} value={view} options={[{ value: 'simple', label: t('Simple') }, { value: 'detailed', label: t('Detailed') }]} onchange={setView} />
    <span class="grow"></span>
    {#if !readOnly}
      <Button size="small" icon="plus" selected={adding} onclick={() => { adding = !adding; ghost = null; sel = null; }}>{t('Insert window')}</Button>
      <IconButton icon="undo" size="small" label={t('Undo')} disabled={undoBlock === undefined} onclick={undo} />
      <IconButton icon="redo" size="small" label={t('Redo')} disabled={redoBlock === undefined} onclick={redo} />
    {/if}
  </div>
  {#if onDesign}
    <!-- Fassadenraster dieser Seite (übergeordnet, je Seite) und Feinraster (untergeordnet, für das Gebäude) -->
    <div class="grids">
      <label><span>{t('Grid of this side')}</span>
        <div class="sel g"><Select stretch size="small" ariaLabel={t('Grid of this side')} value={sideGrid} disabled={readOnly} options={gridOptions} onchange={setSideGrid} /></div></label>
      <label><span>{t('Fine grid')}</span>
        <div class="sel m"><Select stretch size="small" ariaLabel={t('Fine grid')} value={String(minorGridOf(design))} disabled={readOnly} options={minorOptions} onchange={(v) => onDesign?.({ gridMinor: Number(v) })} /></div></label>
    </div>
  {/if}

  <div class="sheet" bind:clientWidth={boxW}>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <svg bind:this={svg} width={svgW} height={svgH} class:adding class:det={!!detail} role="application" aria-label={t('Elevation with windows and balconies')} tabindex="0"
      onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={() => { if (!drag) ghost = null; }} onclick={clickSheet} onkeydown={key}>
      <!-- Ansicht: detailliert aus den Bauteilen des 3D, sonst schematisch; Fenster und Balkone liegen als Griffe darüber -->
      {#if detail}
        <defs>
          <clipPath id="fe-clip-{building.id}"><rect x={X(-0.6)} y="0" width={(side.width + 1.2) * S} height={stripTop - GAP / 2} /></clipPath>
          {#each pats as pt (pt.mat)}
            <pattern id="fe-m-{building.id}-{pt.mat}" patternUnits="userSpaceOnUse" width={pt.w * S} height={pt.h * S} x={X(0)} y={Y(0) - pt.h * S}>
              <g stroke={pt.color} stroke-width="0.6" stroke-opacity="0.75">
                {#each pt.lines as [a, b, c, d], li (li)}<line x1={a * S} y1={(pt.h - b) * S} x2={c * S} y2={(pt.h - d) * S} />{/each}
              </g>
              {#each pt.dots ?? [] as [x, z, r], di (di)}<circle cx={x * S} cy={(pt.h - z) * S} r={Math.max(0.5, r * S)} fill={pt.color} />{/each}
            </pattern>
          {/each}
        </defs>
        <g class="detail" pointer-events="none" clip-path="url(#fe-clip-{building.id})">
          {#snippet prim(p: (typeof detailBack)[number])}
            <path d={primPath(p, X, Y)} fill={p.fill} fill-rule="evenodd" fill-opacity={p.opacity} stroke={p.stroke} stroke-width={p.stroke ? Math.max(0.5, (p.sw ?? 0.01) * S) : undefined} />
            {#if p.mat && patIds.has(p.mat)}<path d={primPath(p, X, Y)} fill="url(#fe-m-{building.id}-{p.mat})" fill-rule="evenodd" />{/if}
          {/snippet}
          {#each detailBack as p, i (i)}{@render prim(p)}{/each}
          <!-- Schatten 45° von links oben: Laibungen, Platten, Geländer, Vorsprünge -->
          {#each [false, true] as light (light)}
            <g fill={SHADOW.fill} opacity={light ? SHADOW.light : SHADOW.opacity}>
              {#each detail.shadows.filter((x) => !!x.light === light) as sh, si (si)}<path d={'M' + sh.ring.map(([x, z]) => `${X(x).toFixed(1)},${Y(z).toFixed(1)}`).join('L') + 'Z'} />{/each}
            </g>
          {/each}
          {#each detailFront as p, i (i)}{@render prim(p)}{/each}
        </g>
      {:else}
        {#each side.walls as w (w.blockIndex + ':' + w.partIndex + ':' + w.wall.id)}
          {#each floorsOfWall(w.blockIndex) as fl, fi (fi)}
            <rect class="wall" class:shop={fl.commercial} class:gallery={w.gallery} x={X(w.u0)} y={Y(fl.z + fl.h)} width={(w.u1 - w.u0) * S} height={fl.h * S} />
          {/each}
        {/each}
      {/if}
      {#if rasterWall}
        {@const fls = floorsOfWall(rasterWall.blockIndex)}
        {@const top = fls.length ? Math.max(...fls.map((x) => x.z + x.h)) : 0}
        <g class="raster" pointer-events="none">
          {#each rasterWall.lines as l, i (i)}<line class={l.kind} x1={X(l.u)} x2={X(l.u)} y1={Y(top) - (l.kind === 'major' ? 8 : 4)} y2={Y(0)} />{/each}
        </g>
      {/if}
      {#each side.blocks as bi (bi)}
        {#each floorsOfWall(bi) as fl, fi (fi)}
          {#if bi === side.blocks[0]}<text class="lv" x={PAD + LABEL - 6} y={Y(fl.z + fl.h / 2) + 3} text-anchor="end">{fi === 0 ? t('GF') : fi}</text>{/if}
        {/each}
      {/each}
      {#each side.balconies as b (b.blockIndex + ':' + b.id)}
        {#each floorsOfWall(b.blockIndex).filter((f) => !f.commercial) as fl, fi (fi)}
          {#if b.recess || b.loggia}
            <rect class="recess" class:on={isSel('balcony', b.id, b.blockIndex)} x={X(b.u - b.width / 2)} y={Y(fl.z + fl.h - 0.25)} width={b.width * S} height={(fl.h - 0.25) * S} />
          {/if}
        {/each}
      {/each}
      {#each side.doors as d (d.blockIndex + ':' + d.id)}
        {#each floorsOfWall(d.blockIndex).filter((f) => !f.commercial) as fl, fi (fi)}
          <rect class="door" class:back={d.recessed} x={X(d.u - d.width / 2)} y={Y(fl.z + d.height)} width={d.width * S} height={d.height * S} />
        {/each}
      {/each}
      {#each side.windows as f (f.blockIndex + ':' + f.id)}
        {#each floorsOfWall(f.blockIndex).filter((x) => !x.commercial) as fl, fi (fi)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g class="win" class:on={isSel('window', f.id, f.blockIndex)} class:back={f.recessed} class:ro={readOnly} onpointerdown={(e) => down(e, 'window', f.id, f.blockIndex, false)}>
            <rect x={X(f.u - f.width / 2)} y={Y(fl.z + f.sill + f.height)} width={f.width * S} height={f.height * S} />
            {#if f.width > 1.3}<line x1={X(f.u)} x2={X(f.u)} y1={Y(fl.z + f.sill + f.height)} y2={Y(fl.z + f.sill)} />{/if}
          </g>
        {/each}
      {/each}
      {#each side.balconies as b (b.blockIndex + ':' + b.id)}
        {#each floorsOfWall(b.blockIndex).filter((f) => !f.commercial) as fl, fi (fi)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <g class="bal" class:on={isSel('balcony', b.id, b.blockIndex)} class:fixed={!b.editable || readOnly} onpointerdown={(e) => down(e, 'balcony', b.id, b.blockIndex, false)}>
            <rect class="rail" x={X(b.u - b.width / 2)} y={Y(fl.z + 1)} width={b.width * S} height={1 * S} />
            {#if (!b.recess && !b.loggia) || b.project > 0.05}<rect class="slab" x={X(b.u - b.width / 2) - 1} y={Y(fl.z) - 2} width={b.width * S + 2} height="3" />{/if}
          </g>
        {/each}
      {/each}
      {#if ghost}
        {#each floorsOfWall(ghost.blockIndex).filter((x) => !x.commercial) as fl, fi (fi)}
          <rect class="ghost" x={X(ghost.u - ghost.width / 2)} y={Y(fl.z + WINDOW_SILL_M + 1.385)} width={ghost.width * S} height={1.385 * S} />
        {/each}
      {/if}
      <line class="ground" x1={X(0) - 8} x2={X(side.width) + 8} y1={Y(zRange.lo)} y2={Y(zRange.lo)} />

      <!-- Fassadenstreifen im Grundriss: innen oben, außen unten -->
      <text class="lv" x={PAD + LABEL - 6} y={YS(INSIDE / 2 + 0.4)} text-anchor="end">{t('inside')}</text>
      <text class="lv" x={PAD + LABEL - 6} y={YS(-OUTSIDE / 2)} text-anchor="end">{t('outside')}</text>
      {#each side.walls as w (w.blockIndex + ':' + w.partIndex + ':' + w.wall.id)}
        <rect class="room" x={X(w.u0)} y={YS(INSIDE)} width={(w.u1 - w.u0) * S} height={(INSIDE - w.wall.thickness) * S} />
        <rect class="cut" x={X(w.u0)} y={YS(w.wall.thickness)} width={(w.u1 - w.u0) * S} height={w.wall.thickness * S} />
        {#each w.joints as j, ji (ji)}
          <rect class="cut" x={X(j) - 0.06 * S} y={YS(INSIDE)} width={0.12 * S} height={(INSIDE - w.wall.thickness) * S} />
        {/each}
      {/each}
      {#each side.balconies as b (b.blockIndex + ':' + b.id)}
        {@const th = side.walls.find((w) => w.blockIndex === b.blockIndex && w.wall.id === b.wallId)?.wall.thickness ?? 0.3}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <g class="pbal" class:on={isSel('balcony', b.id, b.blockIndex)} class:fixed={!b.editable || readOnly} onpointerdown={(e) => down(e, 'balcony', b.id, b.blockIndex, true)}>
          {#if b.recess}
            <rect class="cut" x={X(b.u - b.width / 2) - th * S} y={YS(b.depth + th)} width={(b.width + 2 * th) * S} height={(b.depth + th) * S} />
            <rect class="floor" x={X(b.u - b.width / 2)} y={YS(b.depth)} width={b.width * S} height={b.depth * S} />
            <line class="rail" x1={X(b.u - b.width / 2)} x2={X(b.u + b.width / 2)} y1={YS(0.05)} y2={YS(0.05)} />
            <text class="name" x={X(b.u)} y={YS(b.depth / 2) + 3} text-anchor="middle">{t('Loggia')}</text>
          {:else}
            <rect class="floor" x={X(b.u - b.width / 2)} y={YS(0)} width={b.width * S} height={b.depth * S} />
            <text class="name" x={X(b.u)} y={YS(-b.depth / 2) + 3} text-anchor="middle">{b.loggia ? t('Loggia') : t('Balcony')}</text>
          {/if}
        </g>
      {/each}
      {#each side.windows as f (f.blockIndex + ':' + f.id)}
        {@const th = side.walls.find((w) => w.blockIndex === f.blockIndex && w.wall.id === f.wallId)?.wall.thickness ?? 0.3}
        {@const lb = f.recessed ? side.balconies.find((b) => b.recess && b.blockIndex === f.blockIndex && b.wallId === f.wallId && Math.abs(b.u - f.u) <= b.width / 2) : undefined}
        {@const v0 = lb ? lb.depth : 0}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <g class="pwin" class:on={isSel('window', f.id, f.blockIndex)} onpointerdown={(e) => down(e, 'window', f.id, f.blockIndex, false)}>
          <rect x={X(f.u - f.width / 2)} y={YS(v0 + th)} width={f.width * S} height={th * S} />
          <line x1={X(f.u - f.width / 2)} x2={X(f.u + f.width / 2)} y1={YS(v0 + th / 2)} y2={YS(v0 + th / 2)} />
        </g>
      {/each}
      {#if ghost}
        <rect class="ghost" x={X(ghost.u - ghost.width / 2)} y={YS(0.3)} width={ghost.width * S} height={0.3 * S} />
      {/if}
    </svg>
  </div>

  {#if drag?.moved && drag.kind === 'balcony' && drag.plan}
    <p class="hint live">{drag.snap ? t('Release: becomes a loggia.') : drag.op?.op === 'balcony.set' ? t('Release: becomes a balcony again.') : drag.blocked ? t('No room for a loggia here: the room behind is too narrow.') : t('Drag into the apartment to make it a loggia.')}</p>
  {:else if note}
    <p class="hint warn" role="status">{note}</p>
  {:else if adding}
    <p class="hint">{t('Click on the facade where the window should go. It snaps to the grid of the wall.')}</p>
  {/if}

  {#if selWindow}
    <div class="props">
      <b>{selWindow.door ? t('Balcony door') : selWindow.french ? t('French window') : t('Window')}</b>
      <label><span>{t('Width')}</span>
        <div class="sel w"><Select stretch size="small" ariaLabel={t('Width')} value={String(selWindow.width)} disabled={readOnly} options={widthOptions.some((o) => o.value === String(selWindow.width)) ? widthOptions : [{ value: String(selWindow.width), label: `${formatNumber(selWindow.width, 3)} m` }, ...widthOptions]} onchange={(v) => setWidth(Number(v))} /></div></label>
      <SegmentedControl label={t('Type')} value={selWindow.french ? 'french' : 'sill'} disabled={readOnly || hasDoor(selWindow)} options={[{ value: 'sill', label: t('With sill') }, { value: 'french', label: t('Floor-to-ceiling') }]} onchange={(v) => setFrench(v === 'french')} />
      {#if !selWindow.french}
        <label><span>{t('Sill height')}</span>
          <span class="unit"><input class="in" type="number" min="30" max="150" step="5" value={Math.round(selWindow.sill * 100)} disabled={readOnly} onchange={(e) => setSill(Number(e.currentTarget.value))} />cm</span></label>
      {/if}
      <span class="grow"></span>
      {#if !readOnly && !selWindow.door}<Button size="small" variant="ghost" icon="trash" onclick={removeWindow}>{t('Remove')}</Button>{/if}
    </div>
  {:else if selBalcony}
    <div class="props">
      <b>{selBalcony.recess || selBalcony.loggia ? t('Loggia') : t('Balcony')}</b>
      <span class="dim">{formatNumber(selBalcony.width, 2)} × {formatNumber(selBalcony.depth, 2)} m</span>
      {#if selBalcony.recess}
        <label><span>{t('Depth')}</span>
          <span class="unit"><input class="in" type="number" min={LOGGIA_MIN_DEPTH_M * 100} step="12.5" value={Math.round(selBalcony.depth * 1000) / 10} disabled={readOnly} onchange={(e) => setDepth(Number(e.currentTarget.value))} />cm</span></label>
      {/if}
      <span class="grow"></span>
      {#if !selBalcony.editable}
        <span class="dim">{t('Loggia from the floor plan – edit it in the floor plan sheet.')}</span>
      {:else if !readOnly}
        {#if selBalcony.recess}<Button size="small" onclick={toBalcony}>{t('Make it a balcony')}</Button>{:else}<Button size="small" onclick={toLoggia}>{t('Make it a loggia')}</Button>{/if}
      {/if}
    </div>
  {/if}

  <p class="hint">
    {t('Drag windows and balconies along the facade. Drag a balcony into the apartment in the plan strip and it snaps in as a loggia; living area and gross floor area follow.')}
    {#if multi}{t('Changes apply to all regular floors of the section.')}{/if}
    {#if now.locked}{t('Sections with a skewed corner are missing here; edit them in the floor plan sheet.')}{/if}
  </p>
{/if}

<style>
  .empty { margin: 0; color: var(--graphite-75); line-height: var(--p-zeile-klein); }
  .bar { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .bar .sel { width: 230px; min-width: 0; }
  .grow { flex: 1; }
  .sheet { overflow-x: auto; border: 1px solid var(--fog-50); border-radius: var(--r-kasten); background: var(--frost-10); }
  svg { display: block; outline: none; user-select: none; touch-action: none; }
  svg:focus-visible { box-shadow: inset 0 0 0 2px var(--petrol-50); }
  svg.adding { cursor: crosshair; }
  .wall { fill: var(--white); stroke: var(--fog-100); stroke-width: 1; }
  .wall.shop { fill: var(--fog-10); }
  .wall.gallery { fill: var(--fog-10); }
  .ground { stroke: var(--graphite-100); stroke-width: 1.5; }
  .lv, .name { font-size: var(--p-schrift-11); fill: var(--graphite-75); pointer-events: none; }
  .win { cursor: ew-resize; }
  .win.ro, .bal.fixed, .pbal.fixed { cursor: default; }
  .win rect { fill: var(--frost-100); stroke: var(--graphite-75); stroke-width: 1; }
  .win line { stroke: var(--graphite-75); stroke-width: 1; }
  .win.back rect { fill: var(--fog-50); }
  .win:hover rect, .pwin:hover rect { stroke: var(--petrol-100); }
  .win.on rect, .pwin.on rect { fill: var(--petrol-10); stroke: var(--petrol-100); stroke-width: 2; }
  .door { fill: var(--fog-25); stroke: var(--fog-150); stroke-width: 1; }
  .door.back { fill: var(--fog-50); }
  /* detailliert: Griffe unsichtbar, beim Zeigen und in der Auswahl als Rahmen */
  .det .win rect, .det .win.back rect { fill: transparent; stroke: transparent; }
  .det .win line { stroke: transparent; }
  .det .win:hover rect { stroke: var(--petrol-100); stroke-width: 1.5; }
  .det .win.on rect { fill: color-mix(in srgb, var(--petrol-100) 12%, transparent); stroke: var(--petrol-100); stroke-width: 2; }
  .det .door, .det .recess:not(.on) { fill: transparent; stroke: none; }
  .det .recess.on { fill: transparent; }
  .det .bal .rail, .det .bal .slab { fill: transparent; stroke: transparent; }
  .det .bal:hover .rail { stroke: var(--petrol-100); stroke-width: 1.5; }
  .det .bal.on .rail { stroke: var(--petrol-100); stroke-width: 2; fill: color-mix(in srgb, var(--petrol-100) 12%, transparent); }
  .raster line { stroke: var(--ui-select); stroke-width: 0.75; stroke-opacity: 0.35; }
  .raster line.major { stroke-width: 1.5; stroke-opacity: 0.85; }
  .raster line.centre { stroke-opacity: 0.6; stroke-dasharray: 3 3; }
  .grids { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; margin-top: 8px; }
  .grids label { display: flex; align-items: center; gap: 8px; font-size: var(--p-schrift-12); color: var(--graphite-75); }
  .grids .sel.g { width: 220px; min-width: 0; }
  .grids .sel.m { width: 104px; min-width: 0; }
  .recess { fill: var(--fog-75); stroke: var(--fog-150); stroke-width: 1; }
  .recess.on { stroke: var(--petrol-100); stroke-width: 2; }
  .bal { cursor: ew-resize; }
  .bal .rail { fill: color-mix(in srgb, var(--graphite-75) 16%, transparent); stroke: var(--graphite-75); stroke-width: 1; }
  .bal .slab { fill: var(--graphite-100); }
  .bal:hover .rail, .pbal:hover .floor { stroke: var(--petrol-100); }
  .bal.on .rail { stroke: var(--petrol-100); stroke-width: 2; fill: color-mix(in srgb, var(--petrol-100) 14%, transparent); }
  .ghost { fill: color-mix(in srgb, var(--petrol-100) 18%, transparent); stroke: var(--petrol-100); stroke-width: 1; stroke-dasharray: 4 3; pointer-events: none; }
  .room { fill: var(--white); }
  .cut { fill: var(--graphite-75); }
  .pwin { cursor: ew-resize; }
  .pwin rect { fill: var(--white); stroke: var(--graphite-75); stroke-width: 1; }
  .pwin line { stroke: var(--graphite-75); stroke-width: 1; }
  .pbal { cursor: move; }
  .pbal .floor { fill: var(--frost-50); stroke: var(--graphite-75); stroke-width: 1; }
  .pbal .rail { stroke: var(--graphite-100); stroke-width: 2; }
  .pbal.on .floor { fill: var(--petrol-10); stroke: var(--petrol-100); stroke-width: 2; }
  .props { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 16px; padding: 12px; border: 1px solid var(--fog-50); border-radius: var(--r-kasten); }
  .props b { align-self: center; font-weight: var(--p-gewicht-betont); }
  .props label { display: flex; flex-direction: column; gap: 2px; }
  .props label > span:first-child { font-size: var(--p-schrift-11); color: var(--graphite-75); }
  .props .sel.w { width: 110px; }
  .props .dim { align-self: center; color: var(--graphite-75); }
  .unit { display: inline-flex; align-items: center; gap: 4px; }
  .in { height: var(--h-bedien); width: 72px; padding: 0 8px; border: 1px solid var(--fog-50); border-radius: var(--p-radius-bedien); background: var(--white); color: inherit; font: inherit; }
  .hint { margin: 0; font-size: var(--p-schrift-12); line-height: var(--p-zeile-klein); color: var(--graphite-75); }
  .hint.warn, .hint.live { color: var(--graphite-100); }
</style>
