<script lang="ts">
  import StreetEdges from './StreetEdges.svelte';
  import ParkingPanel from './ParkingPanel.svelte';
  import VegetationSettings from './VegetationSettings.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import { parkSettings, parkTrees, rowSettings, rowTrees, treeSettings, vegetationObstacles, type ParkSettings, type RowSettings, type TreeSettings } from '../../lib/workspace/vegetation';
  import PanelHeader from './PanelHeader.svelte';
  import BuildingPanel from './BuildingPanel.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import { normalizeContextBuildings } from '../../lib/scene/contextData';
  import { TREE_SOURCE_LABEL } from '../../lib/workspace/contextTrees.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import PictoPicker from '../../components/ui/PictoPicker.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { footprintPolygon, polygonArea, polylineLength } from '../../lib/util/geo';
  import { formatNumber, isSanitizedName } from '../../lib/util/math';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { TERRAIN_MOD_DEFAULTS } from '../../lib/scene/terrainMod';
  import type { PlotraObject } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';
  import { overlaySize, scaleOverlay, type ImageOverlayObject } from '../../lib/scene/layers/imageOverlays';
  import { infoWidth, planFitter } from '../../lib/workspace/planFit.svelte';
  import { isCadOverlay, type CadOverlayObject } from '../../lib/cad/cadOverlay';
  import { UNIT_TO_M, georefPlacement, isModelOverlay, loadModel, loadedModel, modelScale, type ModelOverlayObject, type ModelUnit, type ModelUp } from '../../lib/scene/modelImport';
  import { cadTools } from '../../lib/cad/cadTools.svelte';

  interface Props {
    contextSelection: { id: string; height: number; area: number } | null;
  }
  let { contextSelection }: Props = $props();
  const ws = getWorkspace();
  const cb = $derived(ws.contextBuildings);
  const ct = $derived(ws.contextTrees);
  const cbInfo = $derived(cb.selectedId !== null ? cb.info(cb.selectedId) : undefined);
  /** Umgebungsgebäude aus einem Gebäude der Planung (Gebäude → Umgebung, 03.12.2026) */
  const cbFromPlan = $derived(cbInfo ? ws.contextBuildings.getById(cbInfo.mapboxBuildingId)?.source === 'user' : false);
  /** Herkunft des Umgebungsgebäudes: Overture-Lückenfüller (Dok. 85 §5) mit Quelle und Lizenzhinweis */
  const cbOverture = $derived.by(() => {
    if (!cbInfo) return null;
    const raw = cb.entities.find((e) => e.mapboxBuildingId === cbInfo.mapboxBuildingId) as { source?: string; overtureSource?: string } | undefined;
    return raw?.source === 'overture' ? (raw.overtureSource ?? 'Overture') : null;
  });
  /** footprint area from the stored footprints in local metres */
  const cbArea = $derived.by(() => {
    const e = cb.selected;
    if (!e) return 0;
    return normalizeContextBuildings([{ ...e, hidden: false }], ws.referencePoint).reduce((sum, p) => {
      let a = 0;
      for (let i = 0; i < p.polygon.length; i++) {
        const q = p.polygon[i];
        const r = p.polygon[(i + 1) % p.polygon.length];
        a += q.x * r.y - r.x * q.y;
      }
      return sum + Math.abs(a) / 2;
    }, 0);
  });
  const o = $derived(ws.selected);
  const area = $derived(o && o.type !== 'treeRow' && o.type !== 'cadOverlay' && o.type !== 'modelOverlay' && 'footprint' in o && o.footprint ? polygonArea(footprintPolygon(o.footprint)) : 0);
  /** Grundstück der Außenanlagen (Grundstücksgrenze, sonst Generative Zone) */
  /** Geländemodellierung: Umfang des Plateaus (Kachel „Umfang“) */
  const perimeter = $derived.by(() => {
    if (o?.type !== 'terrainMod') return 0;
    const q = footprintPolygon(o.footprint);
    return q.length > 1 ? polylineLength([...q, q[0]]) : 0;
  });
  const rowLength = $derived(o?.type === 'treeRow' && o.footprint.type === 'polyline' ? polylineLength(o.footprint.points) : 0);

  /** hochgeladener Plan: Breite im Gelände; Änderung skaliert um die Mitte (Seitenverhältnis bleibt) */
  const planWidth = $derived(o?.type === 'imageOverlay' || o?.type === 'cadOverlay' || o?.type === 'modelOverlay' ? overlaySize(o as ImageOverlayObject).width : 0);
  // Planangaben (PDF: Blattgröße, Maßstab, Fangpunkte) laden, sobald ein Plan ausgewählt ist
  $effect(() => {
    if (o?.type === 'imageOverlay') void planFitter.loadInfo(o.id);
  });
  function setPlanWidth(v: string) {
    const w = Number(String(v).replace(',', '.'));
    if (!o || (o.type !== 'imageOverlay' && o.type !== 'cadOverlay' && o.type !== 'modelOverlay') || !(w > 1) || !planWidth) return;
    const f = w / planWidth;
    ws.update(o.id, (x) => ({ ...x, ...scaleOverlay(x as ImageOverlayObject, f) }) as PlotraObject);
  }

  /** 3D-Modell (Nutzer 01.12.2026): geladene Größe für die Anzeige (Höhe in der Szene = Höhe × Maßstab) */
  let modelInfo = $state<{ id: string; h: number; meshes: number; triangles: number; geo: boolean } | null>(null);
  $effect(() => {
    if (!o || !isModelOverlay(o)) return;
    const m = o.properties.model;
    const id = o.id;
    const ready = loadedModel(m);
    const info = (r: NonNullable<ReturnType<typeof loadedModel>>) => {
      const g = georefPlacement(r, ws.referencePoint);
      return { id, h: r.size.y, meshes: r.meshes, triangles: r.triangles, geo: !!g && !('error' in g) && g.distance <= 30_000 };
    };
    if (ready) modelInfo = info(ready);
    else void loadModel(m).then((r) => (modelInfo = info(r))).catch(() => (modelInfo = null));
  });
  function setModel(patch: Partial<ModelOverlayObject['properties']['model']>) {
    if (!o || !isModelOverlay(o)) return;
    ws.update(o.id, (x) => {
      const mo = x as ModelOverlayObject;
      return { ...mo, properties: { ...mo.properties, model: { ...mo.properties.model, ...patch } } } as unknown as PlotraObject;
    });
  }
  /** steht das Modell (noch) an seinen Koordinaten? (Lage auf 5 cm, Drehung auf 0,1°) */
  const atCoords = $derived.by(() => {
    if (!o || !isModelOverlay(o) || modelInfo?.id !== o.id || !modelInfo.geo) return false;
    const r = loadedModel(o.properties.model);
    const g = r ? georefPlacement(r, ws.referencePoint, modelScale(o)) : null;
    if (!g || 'error' in g) return false;
    const dr = Math.abs((((o.transformation.rotation ?? 0) - g.rotation) % 360 + 540) % 360 - 180);
    return Math.hypot(o.transformation.position.x - g.position.x, o.transformation.position.y - g.position.y) < 0.05 && dr < 0.1;
  });
  /** IFC-Georeferenz: Modell wieder an seine Koordinaten setzen (Maßstab der Szene bleibt) */
  function placeAtCoordinates() {
    if (!o || !isModelOverlay(o)) return;
    const r = loadedModel(o.properties.model);
    if (!r) return;
    const g = georefPlacement(r, ws.referencePoint, modelScale(o));
    if (!g || 'error' in g) return;
    ws.update(o.id, (x) => {
      const mo = x as ModelOverlayObject;
      return { ...mo, transformation: { ...mo.transformation, position: g.position, rotation: g.rotation }, properties: { ...mo.properties, model: { ...mo.properties.model, georef: g.kind } } } as unknown as PlotraObject;
    });
    ws.view?.focusPoint(g.position);
  }
  /** OBJ: Einheit wechseln – Umriss und Bezugsbreite im Verhältnis der Einheiten mitnehmen, die Lage bleibt */
  function setModelUnit(u: ModelUnit) {
    if (!o || !isModelOverlay(o)) return;
    const f = UNIT_TO_M[u] / UNIT_TO_M[o.properties.model.unit];
    ws.update(o.id, (x) => {
      const mo = x as ModelOverlayObject;
      const sc = scaleOverlay(mo as unknown as ImageOverlayObject, f);
      return { ...mo, ...sc, properties: { ...mo.properties, model: { ...mo.properties.model, unit: u, base: mo.properties.model.base * f } } } as unknown as PlotraObject;
    });
  }
  /** OBJ: Achse oben wechseln – Grundfläche neu messen, Umriss passend setzen (Maßstab bleibt) */
  async function setModelUp(up: ModelUp) {
    if (!o || !isModelOverlay(o)) return;
    const id = o.id;
    const s = modelScale(o);
    const r = await loadModel({ ...o.properties.model, up });
    ws.update(id, (x) => {
      const mo = x as ModelOverlayObject;
      const w = Math.max(0.5, r.size.x) / 2;
      const d = Math.max(0.5, r.size.z) / 2;
      const poly = [{ x: -w, y: d }, { x: w, y: d }, { x: w, y: -d }, { x: -w, y: -d }].map((p) => ({ x: p.x * s, y: p.y * s }));
      return { ...mo, footprint: { type: 'polygon', polygon: poly }, properties: { ...mo.properties, model: { ...mo.properties.model, up, base: Math.max(0.5, r.size.x) } } } as unknown as PlotraObject;
    });
  }

  /** importierte Zeichnung: Ebene ein-/ausblenden (alle: i = -1) */
  function setCadLayer(i: number, v: boolean) {
    if (!o || !isCadOverlay(o)) return;
    ws.update(o.id, (x) => {
      const c = (x as CadOverlayObject).properties.cad;
      return { ...x, properties: { ...x.properties, cad: { ...c, layers: c.layers.map((l, k) => (i < 0 || k === i ? { ...l, v } : l)) } } } as PlotraObject;
    });
  }

  function toggle(key: 'isLocked' | 'isVisible') {
    if (!o) return;
    ws.update(o.id, (x) => ({ ...x, properties: { ...x.properties, [key]: !x.properties[key] } }) as PlotraObject);
  }
  function setProp(key: string, value: unknown) {
    if (!o) return;
    ws.update(o.id, (x) => ({ ...x, properties: { ...x.properties, [key]: value } }) as PlotraObject);
  }
  let nameDraft = $state('');
  let nameError = $state<string | null>(null);
  $effect(() => {
    nameDraft = String((o?.properties as any)?.name ?? '');
    nameError = null;
  });
  function commitName() {
    if (!o || nameDraft === (o.properties as any).name) return;
    if (!isSanitizedName(nameDraft)) {
      nameError = t('Names can be 1 to 100 characters without special characters.');
      return;
    }
    setProp('name', nameDraft.trim());
  }
  const icon = $derived(!o ? 'sliders' : o.type === 'building' ? 'building' : o.type === 'zone' ? 'zone' : o.type === 'parking' ? 'parking' : o.type === 'road' ? 'road' : o.type === 'park' ? 'veg-park' : o.type === 'terrainMod' ? 'terrain' : o.type === 'treeRow' ? 'veg-row' : o.type === 'tree' ? 'veg-tree' : o.type === 'imageOverlay' ? 'image' : o.type === 'cadOverlay' ? 'cad' : o.type === 'modelOverlay' ? 'cube' : 'tree');
  // Vegetation: Anzahl Bäume (Park hängt an Gebäuden/Straßen/Stellplätzen, die ihn verdrängen)
  const treeCount = $derived(!o ? 0 : o.type === 'park' ? parkTrees(o, vegetationObstacles(ws.objects)).length : o.type === 'treeRow' ? rowTrees(o).length : 0);
  function setPark(p: Partial<ParkSettings>) {
    const map: Record<string, string> = { spacing: 'treeSpacing', height: 'treeHeight', variation: 'heightVariation', edge: 'edgeDistance', seed: 'seed' };
    for (const [k, v] of Object.entries(p)) setProp(map[k], v);
  }
  function setRow(p: Partial<RowSettings>) {
    if (!o || o.type !== 'treeRow') return;
    const props: Record<string, unknown> = {};
    if (p.spacing !== undefined) props.treeSpacing = p.spacing;
    if (p.height !== undefined) props.treeHeight = p.height;
    // die Breite der Reihe (Auswahlband, Lageplan) folgt der Krone
    const width = p.height !== undefined ? Math.max(2, +(p.height * 0.6).toFixed(1)) : o.footprint.width;
    ws.update(o.id, (x) => ({ ...x, footprint: { ...(x as any).footprint, width }, properties: { ...x.properties, ...props } }) as PlotraObject);
  }
  function setTree(p: Partial<TreeSettings>) {
    if (!o || o.type !== 'tree') return;
    const props: Record<string, unknown> = {};
    if (p.height !== undefined) {
      props.treeHeight = p.height;
      // Krone wächst mit, solange sie nicht eigens eingestellt wurde
      if (o.properties.crownDiameter === undefined) props.crownDiameter = Math.max(1.5, +(p.height * 0.6).toFixed(1));
    }
    if (p.crown !== undefined) props.crownDiameter = p.crown;
    ws.update(o.id, (x) => ({ ...x, properties: { ...x.properties, ...props } }) as PlotraObject);
  }
</script>

{#if o}
  <!-- Löschen steht in der Auswahl-Leiste unten und auf Entf; nicht neben ✕, wo ein Fehlklick das Objekt löscht -->
  <div class="obj-head">
    <Icon name={icon} size={16} />
    <h3 class="title" title={objectLabel(o)}>{objectLabel(o)}</h3>
    <IconButton size="small" icon={o.properties.isLocked ? 'lock' : 'unlock'} label={o.properties.isLocked ? t('Unlock') : t('Lock')} disabled={ws.readOnly} onclick={() => toggle('isLocked')} />
    <IconButton size="small" icon={o.properties.isVisible === false ? 'eye-off' : 'eye'} label={o.properties.isVisible === false ? t('Show') : t('Hide')} disabled={ws.readOnly} onclick={() => toggle('isVisible')} />
  </div>

  {#if o.type === 'building'}
    <BuildingPanel building={o} />
    <!-- gezeichnetes Gebäude als Bestand übernehmen (Nutzer 03.12.2026) -->
    {#if !ws.readOnly}
      <div class="to-context">
        <Button variant="secondary" size="small" icon="context" stretch disabled={!!o.properties.isLocked} onclick={() => ws.convertToContext(o!.id)} data-testid="convert-to-context">{t('Convert to context building')}</Button>
        <p class="muted small">{t('Becomes part of the surroundings: no longer counted in the planning and key figures, still casts shadows and counts for setbacks. Undo with Ctrl/⌘ + Z.')}</p>
      </div>
    {/if}
  {:else if o.type === 'zone' && o.properties.type === 'generative-zone'}
    <!-- the generator lives in the step "Design" (left panel); here only the facts and the way there -->
    <div class="generic">
      {#if area}<div class="kv"><span>{t('Area')}</span><strong>{formatNumber(area, 0)} m²</strong></div>{/if}
      {#if !(ws.step === 'design' && ws.panelOpen)}
        <Button variant="secondary" size="small" icon="zone-gen" stretch onclick={() => ws.setStep('design')}>{t('Open generator')}</Button>
      {:else}
        <p class="muted small">{t('The generator for this zone is open on the left.')}</p>
      {/if}
      <!-- Grundstückskanten werden automatisch erkannt; korrigieren nur, wenn eine Kante falsch erkannt wurde (Nutzer 27.11.2026) -->
      <Disclosure id="edges-fix" icon="building-line" title={t('Edge detected wrongly?')}><StreetEdges zone={o} disabled={ws.readOnly} /></Disclosure>
    </div>
  {:else}
    <div class="generic">
      {#if 'name' in o.properties}
        <TextInput label={t('Name')} bind:value={nameDraft} onblur={commitName} onkeydown={(e) => e.key === 'Enter' && commitName()} error={nameError} disabled={ws.readOnly} />
      {/if}
      {#if area && o.type !== 'terrainMod'}<div class="kv"><span>{t('Area')}</span><strong>{formatNumber(area, 0)} m²</strong></div>{/if}
      {#if rowLength}<div class="kv"><span>{t('Length')}</span><strong>{formatNumber(rowLength, 1)} m</strong></div>{/if}
      {#if o.type === 'parking'}
        <!-- Parkierungsart als Bildsymbole (Dok. 74 Stufe 3) -->
        <PictoPicker
          label={t('Parking type')}
          columns={4}
          value={o.properties.type as string}
          disabled={ws.readOnly || o.properties.isLocked}
          onchange={(v) => setProp('type', v)}
          options={[
            { value: 'ground-parking', icon: 'park-surface', label: t('Surface parking') },
            { value: 'underground-parking', icon: 'park-garage', label: t('Underground parking') },
            { value: 'parking-house', icon: 'park-both', label: t('Parking house') },
            { value: 'elevated-courtyard-parking', icon: 'park-courtyard', label: t('Elevated courtyard parking') }
          ]}
        />
        <ParkingPanel parking={o} />
      {:else if o.type === 'terrainMod'}
        <!-- Geländemodellierung (04.12.2026, Aufbau wie Hektars Terrain Modification Tool seit 07.12.2026): Höhe, Böschungsform
             und -breite bzw. -neigung, Erdarbeiten mit Erklärung, Fläche/Umfang als Kacheln, Volumen mit Anteilsbalken -->
        {@const p = o.properties}
        {@const bal = ws.terrainBalance[o.id]}
        {@const off = ws.readOnly || p.isLocked}
        {@const profile = p.profile ?? 'straight'}
        {#if ws.terrainDatum == null}
          <p class="muted small">{t('Turn on 3D terrain to model the ground.')}</p>
        {/if}
        <Slider label={t('Level above sea level')} unit="m" value={p.level} min={Math.floor(p.level - 30)} max={Math.ceil(p.level + 30)} step={0.1} decimals={1} disabled={off} onchange={(v) => setProp('level', v)} />
        <SegmentedControl
          label={t('Embankment')}
          stretch
          disabled={off}
          value={profile}
          options={[
            { value: 'smooth' as const, label: t('Smooth'), icon: 'slope-smooth' },
            { value: 'straight' as const, label: t('Straight'), icon: 'slope-straight' }
          ]}
          onchange={(v) => {
            setProp('profile', v);
            if (v === 'smooth' && p.width == null) setProp('width', TERRAIN_MOD_DEFAULTS.width);
          }}
        />
        {#if profile === 'smooth'}
          <Slider label={t('Embankment width')} unit="m" value={p.width ?? TERRAIN_MOD_DEFAULTS.width} min={1} max={30} step={0.5} decimals={1} disabled={off} onchange={(v) => setProp('width', v)} />
        {:else}
          <Slider label={t('Embankment slope 1 :')} value={p.slope} min={0.5} max={5} step={0.1} decimals={1} disabled={off} onchange={(v) => setProp('slope', v)} />
        {/if}
        <div class="tm-mode">
          <SegmentedControl
            label={t('Earthworks')}
            stretch
            disabled={off}
            value={p.mode}
            options={[
              { value: 'cutfill' as const, label: t('Cut & fill') },
              { value: 'cut' as const, label: t('Cut only') },
              { value: 'fill' as const, label: t('Fill only') }
            ]}
            onchange={(v) => setProp('mode', v)}
          />
          <p class="muted small">
            {p.mode === 'cut'
              ? t('Only lowers the ground: cuts where it lies above the level.')
              : p.mode === 'fill'
                ? t('Only raises the ground: fills where it lies below the level.')
                : t('Levels the area to the set height: cuts above it, fills below it.')}
          </p>
        </div>
        <dl class="ui-zahlen ui-zahlen--kasten tm-zahlen">
          <div><dd class="hk-num">{formatNumber(area, 0)}</dd><dt>{t('Area')} (m²)</dt></div>
          <div><dd class="hk-num">{formatNumber(perimeter, 1)}</dd><dt>{t('Boundary length')} (m)</dt></div>
        </dl>
        {#if bal}
          {@const total = bal.cut + bal.fill}
          <div class="tm-volumen">
            <span class="tm-volumen-titel">{t('Volume')}</span>
            <div class="tm-balken" role="img" aria-label="{t('Cut')} {formatNumber(Math.round(bal.cut), 0)} m³, {t('Fill')} {formatNumber(Math.round(bal.fill), 0)} m³">
              {#if total > 0}
                <i class="abtrag" style:flex-grow={bal.cut}></i>
                <i class="auftrag" style:flex-grow={bal.fill}></i>
              {/if}
            </div>
            <div class="kv"><span><b class="tm-marke abtrag"></b>{t('Cut')}</span><strong>{formatNumber(Math.round(bal.cut), 0)} m³</strong></div>
            <div class="kv"><span><b class="tm-marke auftrag"></b>{t('Fill')}</span><strong>{formatNumber(Math.round(bal.fill), 0)} m³</strong></div>
            <div class="kv"><span>{t('Net')}</span><strong>{bal.net > 0 ? '+' : ''}{formatNumber(Math.round(bal.net), 0)} m³</strong></div>
            <p class="muted small">{Math.abs(bal.net) < 0.05 * Math.max(1, total) ? t('Cut and fill are balanced.') : bal.net > 0 ? t('Soil must be brought in.') : t('Surplus soil must be removed.')}</p>
          </div>
        {/if}
      {:else if o.type === 'park'}
        <VegetationSettings kind="park" value={parkSettings(o)} count={treeCount} disabled={ws.readOnly || o.properties.isLocked} onchange={setPark} />
      {:else if o.type === 'treeRow'}
        <VegetationSettings kind="row" value={rowSettings(o)} count={treeCount} disabled={ws.readOnly || o.properties.isLocked} onchange={setRow} />
      {:else if o.type === 'tree'}
        <VegetationSettings kind="tree" value={treeSettings(o)} disabled={ws.readOnly || o.properties.isLocked} onchange={setTree} />
        {#if !o.properties.planted}<p class="muted small">{t('Placed by the generator. It is replaced when the zone is generated again.')}</p>{/if}
      {:else if o.type === 'road' && o.footprint.type === 'polyline'}
        <Slider
          label={t('Road width')}
          unit="m"
          value={o.footprint.width}
          min={3}
          max={40}
          step={0.5}
          onchange={(v) => ws.update(o.id, (x) => ({ ...x, footprint: { ...(x as any).footprint, width: v } }) as PlotraObject)}
        />
        <Select size="small" label={t('Road type')} stretch value={o.properties.roadType} onchange={(v) => setProp('roadType', v)} options={[{ value: 'street', label: t('Street') }, { value: 'path', label: t('Path') }]} />
      {:else if o.type === 'imageOverlay'}
        {@const busy = planFitter.running === o.id}
        {@const locked = ws.readOnly || !!o.properties.isLocked}
        {@const inf = planFitter.info[o.id]}
        {@const sheetW = infoWidth(inf)}
        <label class="plan-width">
          <span>{t('Width')}</span>
          <input type="number" min="1" step="1" value={Math.round(planWidth)} disabled={locked} onchange={(e) => setPlanWidth(e.currentTarget.value)} />
          <span class="muted">m</span>
        </label>
        {#if inf?.sheet}
          <!-- PDF: Maßstab aus Blattgröße und Breite; Planmaßstab aus dem Plantext -->
          <div class="kv"><span>{t('Scale')}</span><strong class="hk-num">1:{formatNumber((planWidth * 1000) / inf.sheet.w, 0)}</strong></div>
          {#if sheetW && inf.scale && Math.abs(planWidth / sheetW - 1) > 0.002}
            <Button variant="secondary" size="small" stretch disabled={locked} onclick={() => planFitter.setWidth(ws, o.id, sheetW)}>{t('Set to 1:{m} from the PDF', { m: String(inf.scale) })}</Button>
          {/if}
        {/if}
        <Button variant="secondary" size="small" icon="ruler" stretch disabled={locked || busy} onclick={() => { ws.setTool('measure'); planFitter.calibrating = o.id; }}>{t('Fit by two lines')}</Button>
        {#if busy}
          <p class="muted small hk-num">{t('Fitting to the existing buildings … {p} %', { p: Math.round(planFitter.progress * 100) })}</p>
        {:else if planFitter.last[o.id] && planFitter.last[o.id] !== 'placed'}
          <p class="muted small">{t('Not fitted automatically. Click a line in the plan and the same line on an existing building.')}</p>
        {:else}
          <p class="muted small">{t('The plan is fitted to the existing buildings automatically on upload. If it is off: click a line in the plan and the same line on an existing building.')}</p>
        {/if}
      {:else if isModelOverlay(o)}
        {@const m = o.properties.model}
        {@const locked = ws.readOnly || !!o.properties.isLocked}
        {@const sc = modelScale(o)}
        <p class="muted small">
          {t('3D model ({format}) from “{file}”.', { format: m.format.toUpperCase(), file: m.fileName })}
          {#if modelInfo?.id === o.id}{modelInfo.meshes > 1 ? t('{h} m high · {n} parts', { h: formatNumber(modelInfo.h * sc, 1), n: modelInfo.meshes }) : t('{h} m high', { h: formatNumber(modelInfo.h * sc, 1) })}{/if}
        </p>
        <label class="plan-width">
          <span>{t('Width')}</span>
          <input type="number" min="1" step="0.1" value={Math.round(planWidth * 10) / 10} disabled={locked} onchange={(e) => setPlanWidth(e.currentTarget.value)} />
          <span class="muted">m</span>
        </label>
        <label class="plan-width">
          <span>{t('Height above ground')}</span>
          <input type="number" step="0.1" value={m.elevation ?? 0} disabled={locked} onchange={(e) => setModel({ elevation: Number(String(e.currentTarget.value).replace(',', '.')) || 0 })} />
          <span class="muted">m</span>
        </label>
        {#if m.format === 'obj'}
          <SegmentedControl label={t('Unit of the file')} stretch value={m.unit} onchange={(v) => setModelUnit(v as ModelUnit)} options={[{ value: 'mm', label: 'mm' }, { value: 'cm', label: 'cm' }, { value: 'm', label: 'm' }]} />
          <SegmentedControl label={t('Up axis')} stretch value={m.up} onchange={(v) => void setModelUp(v as ModelUp)} options={[{ value: 'y', label: t('Y up') }, { value: 'z', label: t('Z up') }]} />
          <p class="muted small">{t('If the model lies on its side, switch the up axis; if it is far too big or small, the unit.')}</p>
        {/if}
        {#if modelInfo?.id === o.id && modelInfo.geo}
          <p class="muted small">{atCoords ? t('Placed at the coordinates from the IFC file.') : t('The IFC file has coordinates; the model was moved by hand.')}</p>
          <Button variant="secondary" size="small" icon="target" stretch disabled={locked || atCoords} onclick={placeAtCoordinates}>{t('Place at coordinates')}</Button>
        {/if}
        <p class="muted small">{t('Move and rotate it like other objects; the corners change the size.')}</p>
      {:else if isCadOverlay(o)}
        {@const cad = o.properties.cad}
        {@const busy = planFitter.running === o.id}
        {@const locked = ws.readOnly || !!o.properties.isLocked}
        <p class="muted small">
          {cad.georef === 'wgs84' ? t('Placed from WGS84 coordinates.') : cad.georef === 'utm' ? t('Placed from UTM coordinates (ETRS89).') : t('Placed by hand – the file has no coordinates.')}
          {#if cad.truncated}{t('Simplified: the file has too many points.')}{/if}
        </p>
        <label class="plan-width">
          <span>{t('Width')}</span>
          <input type="number" min="1" step="1" value={Math.round(planWidth)} disabled={locked} onchange={(e) => setPlanWidth(e.currentTarget.value)} />
          <span class="muted">m</span>
        </label>
        <div class="cad-layers">
          <div class="cad-layers-head">
            <span>{t('Layers')}</span>
            <button type="button" class="link" disabled={ws.readOnly} onclick={() => setCadLayer(-1, !cad.layers.every((l) => l.v))}>{cad.layers.every((l) => l.v) ? t('Hide all') : t('Show all')}</button>
          </div>
          <ul>
            {#each cad.layers as l, i (i)}
              <li>
                <Checkbox checked={l.v} disabled={ws.readOnly} onchange={(v) => setCadLayer(i, v)}>
                  {#snippet children()}
                    <span class="lrow"><span class="swatch" style:background-color={l.c}></span><span class="lname" title={l.n}>{l.n}</span></span>
                  {/snippet}
                </Checkbox>
              </li>
            {/each}
          </ul>
        </div>
        <Button variant="secondary" size="small" icon="fit" stretch disabled={locked || busy} onclick={() => void planFitter.fit(ws, o.id)}>{t('Fit to existing buildings')}</Button>
        <Button variant="secondary" size="small" icon="ruler" stretch disabled={locked || busy} onclick={() => { planFitter.cadInfo(o); ws.setTool('measure'); planFitter.calibrating = o.id; }}>{t('Fit by two lines')}</Button>
        <Button variant="secondary" size="small" icon="zone-site" stretch disabled={ws.readOnly} onclick={() => { ws.setTool('select'); cadTools.outlinePick = o.id; }}>{t('Use outline as site boundary')}</Button>
        {#if busy}
          <p class="muted small hk-num">{t('Fitting to the existing buildings … {p} %', { p: Math.round(planFitter.progress * 100) })}</p>
        {:else if cadTools.outlinePick === o.id}
          <p class="muted small">{t('Click inside a closed outline of the drawing (Esc: cancel).')}</p>
        {/if}
      {:else if o.type === 'zone' && o.properties.type === 'site-boundary'}
        <p class="muted small">{t('The total FAR includes all buildings placed inside a site boundary.')}</p>
        <Disclosure id="edges-fix" icon="building-line" title={t('Edge detected wrongly?')}><StreetEdges zone={o} disabled={ws.readOnly} /></Disclosure>
      {:else if o.type === 'zone' && o.properties.type === 'google-clip'}
        <p class="muted small">{t('The Google 3D model is hidden in this area (above 0.35 m) and closed with a flat ground. It has no effect on planning, figures or setback areas.')}</p>
      {:else if o.type === 'zone' && o.properties.type === 'statistics-zone'}
        <p class="muted small">{t('Statistics for this zone are shown in the Statistics panel.')}</p>
      {/if}
    </div>
  {/if}
{:else if ct.selected}
  {@const tree = ct.selected}
  <!-- Context tree (list actions: "Hide context tree", "Delete context tree") -->
  <div class="obj-head">
    <Icon name="tree" size={16} />
    <h3 class="title">{t('Context tree')}</h3>
    <span class="tag">{t(TREE_SOURCE_LABEL[tree.source ?? 'osm'] ?? 'Map-based')}</span>
    <IconButton size="small" icon="eye" label={t('Hide context tree')} disabled={ws.readOnly} onclick={() => ct.setHidden(tree.id, true)} />
  </div>
  <div class="generic">
    <div class="info-box">
      <span>{t('Height: {value} m', { value: formatNumber(tree.height, 1) })}</span>
      {#if tree.crownDiameter}<span>{t('Crown diameter: {value} m', { value: formatNumber(tree.crownDiameter, 1) })}</span>{/if}
      {#if tree.species}<span>{t('Species: {species}', { species: tree.species })}</span>{/if}
    </div>
    <p class="hint-box">{t('Context trees are not included in statistics.')}</p>
  </div>
{:else if cb.selected && cbInfo}
  <!-- Context building (title "Context building", tag "Map-based", hide + delete, Height [m]) -->
  <div class="obj-head">
    <Icon name="cube" size={16} />
    <h3 class="title" title={cbFromPlan ? t('Taken over from a building of the planning.') : t('An existing building imported from OpenStreetMap.')}>{t('Context building')}</h3>
    <span class="tag">{cbFromPlan ? t('From the planning') : t('Map-based')}</span>
    <IconButton size="small" icon="eye" label={t('Hide context building')} disabled={ws.readOnly} onclick={() => cb.setHidden(cbInfo.mapboxBuildingId, true)} />
  </div>
  <div class="generic">
    <Slider
      label={t('Height')}
      unit="m"
      value={cb.heightPreview?.id === cbInfo.mapboxBuildingId ? cb.heightPreview.height : cbInfo.height}
      min={0}
      max={Math.max(100, Math.ceil(cbInfo.height / 10) * 10)}
      step={0.1}
      decimals={1}
      disabled={ws.readOnly}
      oninput={(v) => cb.previewHeight(cbInfo.mapboxBuildingId, v)}
      onchange={(v) => cb.setHeight(cbInfo.mapboxBuildingId, v)}
    />
    <p class="hint-box">{cbFromPlan ? t('Context buildings are not included in statistics. Taken over from a building of the planning – undo the conversion with Ctrl/⌘ + Z.') : t('Context buildings are not included in statistics. Map-based buildings can not be edited or detailed.')}</p>
    <div class="info-box">
      <span>{t('Footprint area: {value} m²', { value: formatNumber(cbArea, 0) })}</span>
      {#if cbInfo.storeys}<span>{t('Storeys (cadastre): {n}', { n: cbInfo.storeys })}</span>{/if}
      {#if cbOverture}<span>{t('Source: Overture Maps ({provider}), added where the map had a gap · ODbL / CDLA', { provider: cbOverture })}</span>{/if}
    </div>
  </div>
{:else if contextSelection}
  <PanelHeader title={`${t('Context building')} · ${t('Map-based')}`} />
  <div class="generic">
    <Slider label={t('Height')} unit="m" value={contextSelection.height} min={1} max={200} step={0.5} disabled />
    <p class="hint-box">{t('Context buildings are not included in statistics. Map-based buildings can not be edited or detailed.')}</p>
    <div class="kv"><span>{t('Footprint area')}</span><strong>{formatNumber(contextSelection.area, 0)} m²</strong></div>
  </div>
{:else}
  <PanelHeader title={t('Object Properties')} />
  <p class="empty-state">
    {ws.tool === 'building' ? t('Draw a building on the map to place it.') : ws.tool === 'zone' ? t('Use a site tool to create an object!') : t('Select an object on the map to view its properties or generation inputs.')}
  </p>
{/if}

<style>
  /* Website-Sprache (18.11.2026): Kopf mit Objektname 13,5/600, Wertzeilen (Name gedämpft, Wert Geist Mono Variable),
     Erläuterungen als leise Sätze ohne Kasten. */
  .tag {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    margin-right: auto;
    white-space: nowrap;
  }
  .info-box {
    display: flex;
    flex-direction: column;
    font-size: var(--fs-wert);
    color: var(--tinte);
  }
  .info-box span {
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
    font-variant-numeric: tabular-nums;
  }
  .info-box span:last-child {
    border-bottom: 0;
  }
  .obj-head {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: var(--h-bedien);
    margin-bottom: 12px;
    color: var(--tinte-2);
  }
  .title {
    flex: 1;
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    /* lange Namen (Flurstück, Zone) zweizeilig statt nach 20 Zeichen abgeschnitten; voller Name im title */
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    line-height: var(--p-zeile-ui);
    min-width: 0;
    margin: 0 0 0 4px;
    letter-spacing: -0.01em;
  }
  .empty-state {
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
  .generic {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Wertzeile: Name links gedämpft, Wert rechts in Geist Mono Variable */
  .kv {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .kv strong {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }
  .hint-box {
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .small {
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
  /* Geländemodellierung (07.12.2026): Abtrag Gelborange, Auftrag Wasserblau – das Paar der Datenfarben „Wasserblau gegen
     Gelborange“ (packages/marke/DESIGN.md), kein Orange (Warnung) und kein Rot */
  .tm-mode {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .tm-mode p {
    margin: 0;
  }
  .tm-zahlen {
    font-size: var(--ui-fs-1);
  }
  .tm-volumen {
    --abtrag: var(--gelb-300);
    --auftrag: var(--wasser-75);
    display: flex;
    flex-direction: column;
  }
  .tm-volumen-titel {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    margin-bottom: 8px;
  }
  /* Anteil Abtrag/Auftrag: Balken eckig (--r-balken), Teile per flex-grow im Verhältnis der Massen */
  .tm-balken {
    display: flex;
    height: 8px;
    gap: 2px;
    margin-bottom: 4px;
    background: var(--linie-2);
    overflow: hidden;
  }
  .tm-balken i {
    flex-basis: 0;
    min-width: 0;
  }
  .tm-balken .abtrag,
  .tm-marke.abtrag {
    background: var(--abtrag);
  }
  .tm-balken .auftrag,
  .tm-marke.auftrag {
    background: var(--auftrag);
  }
  .tm-marke {
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 8px;
    vertical-align: 0;
  }
  .tm-volumen p {
    margin: 8px 0 0;
  }
  .cad-layers {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .cad-layers-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .cad-layers .link {
    border: none;
    background: none;
    padding: 0;
    color: var(--v-500);
    font: inherit;
    cursor: pointer;
  }
  .cad-layers ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 220px;
    overflow-y: auto;
  }
  /* Zeilen sind Häkchen-Zeilen (Checkbox); Stil über die Klasse, weil die Zeile in der Komponente liegt */
  .cad-layers :global(.cb) {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
    font-size: var(--fs-ui);
    color: var(--tinte);
    cursor: pointer;
  }
  .cad-layers .swatch {
    width: 12px;
    height: 12px;
    border-radius: 2px;
    flex-shrink: 0;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.15);
  }
  .cad-layers .lrow {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .cad-layers .lname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .plan-width {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8125rem;
  }
  .plan-width span:first-child {
    flex: 1;
  }
  .plan-width input {
    width: 5.5rem;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--hk-line, var(--fog-50));
    border-radius: var(--r-knopf);
    font: inherit;
    text-align: right;
    background: transparent;
    color: inherit;
  }
  .to-context {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 0 4px;
    border-top: 1px solid var(--linie);
    margin-top: 8px;
  }
</style>
