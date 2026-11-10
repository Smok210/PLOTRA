<script lang="ts">
  import ParkingPanel from './ParkingPanel.svelte';
  import PanelHeader from './PanelHeader.svelte';
  import BuildingPanel from './BuildingPanel.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import { normalizeContextBuildings } from '../../lib/scene/contextData';
  import { TREE_SOURCE_LABEL } from '../../lib/workspace/contextTrees.svelte';
  import Select from '../../components/ui/Select.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { footprintPolygon, polygonArea } from '../../lib/util/geo';
  import { formatNumber, isSanitizedName } from '../../lib/util/math';
  import type { PlotraObject } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    contextSelection: { id: string; height: number; area: number } | null;
  }
  let { contextSelection }: Props = $props();
  const ws = getWorkspace();
  const cb = $derived(ws.contextBuildings);
  const ct = $derived(ws.contextTrees);
  const cbInfo = $derived(cb.selectedId !== null ? cb.info(cb.selectedId) : undefined);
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
  const area = $derived(o && 'footprint' in o && o.footprint ? polygonArea(footprintPolygon(o.footprint)) : 0);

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
  const icon = $derived(!o ? 'sliders' : o.type === 'building' ? 'building' : o.type === 'zone' ? 'zone' : o.type === 'parking' ? 'parking' : o.type === 'road' ? 'road' : o.type === 'park' ? 'park' : o.type === 'imageOverlay' ? 'image' : 'tree');
</script>

{#if o}
  <div class="obj-head">
    <Icon name={icon} size={16} />
    <h3 class="title" title={objectLabel(o)}>{objectLabel(o)}</h3>
    <IconButton size="small" icon={o.properties.isLocked ? 'lock' : 'unlock'} label={o.properties.isLocked ? t('Unlock') : t('Lock')} disabled={ws.readOnly} onclick={() => toggle('isLocked')} />
    <IconButton size="small" icon={o.properties.isVisible === false ? 'eye-off' : 'eye'} label={o.properties.isVisible === false ? t('Show') : t('Hide')} disabled={ws.readOnly} onclick={() => toggle('isVisible')} />
    <IconButton size="small" icon="trash" label={t('Delete')} disabled={ws.readOnly || !!o.properties.isLocked} onclick={() => ws.remove(o.id)} />
  </div>

  {#if o.type === 'building'}
    <BuildingPanel building={o} />
  {:else if o.type === 'zone' && o.properties.type === 'generative-zone'}
    <!-- the generator lives in the step "Design" (left panel); here only the facts and the way there -->
    <div class="generic">
      {#if area}<div class="kv"><span>{t('Area')}</span><strong>{formatNumber(area, 0)} m²</strong></div>{/if}
      {#if !(ws.step === 'design' && ws.panelOpen)}
        <Button variant="primary" size="small" icon="zone-gen" stretch onclick={() => ws.setStep('design')}>{t('Open generator')}</Button>
      {:else}
        <p class="muted small">{t('The generator for this zone is open on the left.')}</p>
      {/if}
    </div>
  {:else}
    <div class="generic">
      {#if 'name' in o.properties}
        <TextInput label={t('Name')} bind:value={nameDraft} onblur={commitName} onkeydown={(e) => e.key === 'Enter' && commitName()} error={nameError} disabled={ws.readOnly} />
      {/if}
      {#if area}<div class="kv"><span>{t('Area')}</span><strong>{formatNumber(area, 0)} m²</strong></div>{/if}
      {#if o.type === 'parking'}
        <Select
          label={t('Parking type')}
          stretch
          value={o.properties.type}
          onchange={(v) => setProp('type', v)}
          options={[
            { value: 'ground-parking', label: t('Surface parking') },
            { value: 'underground-parking', label: t('Underground parking') },
            { value: 'parking-house', label: t('Parking house') },
            { value: 'elevated-courtyard-parking', label: t('Elevated courtyard parking') }
          ]}
        />
        <ParkingPanel parking={o} />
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
        <Select label={t('Road type')} stretch value={o.properties.roadType} onchange={(v) => setProp('roadType', v)} options={[{ value: 'street', label: t('Street') }, { value: 'path', label: t('Path') }]} />
      {:else if o.type === 'zone' && o.properties.type === 'site-boundary'}
        <p class="muted small">{t('The total FAR includes all buildings placed inside a site boundary.')}</p>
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
    <IconButton size="small" icon="trash" label={t('Delete context tree')} disabled={ws.readOnly} onclick={() => ct.remove(tree.id)} />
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
    <h3 class="title" title={t('An existing building imported from OpenStreetMap.')}>{t('Context building')}</h3>
    <span class="tag">{t('Map-based')}</span>
    <IconButton size="small" icon="eye" label={t('Hide context building')} disabled={ws.readOnly} onclick={() => cb.setHidden(cbInfo.mapboxBuildingId, true)} />
    <IconButton size="small" icon="trash" label={t('Delete context building')} disabled={ws.readOnly} onclick={() => cb.remove(cbInfo.mapboxBuildingId)} />
  </div>
  <div class="generic">
    <Slider
      label={t('Height [m]')}
      value={cb.heightPreview?.id === cbInfo.mapboxBuildingId ? cb.heightPreview.height : cbInfo.height}
      min={0}
      max={Math.max(100, Math.ceil(cbInfo.height / 10) * 10)}
      step={0.1}
      decimals={1}
      disabled={ws.readOnly}
      oninput={(v) => cb.previewHeight(cbInfo.mapboxBuildingId, v)}
      onchange={(v) => cb.setHeight(cbInfo.mapboxBuildingId, v)}
    />
    <p class="hint-box">{t('Context buildings are not included in statistics. Map-based buildings can not be edited or detailed.')}</p>
    <div class="info-box">
      <span>{t('Footprint area: {value} m²', { value: formatNumber(cbArea, 0) })}</span>
      {#if cbInfo.storeys}<span>{t('Storeys (cadastre): {n}', { n: cbInfo.storeys })}</span>{/if}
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
  .tag {
    font-size: var(--fs-2xs);
    color: var(--grey-400);
    margin-right: auto;
    white-space: nowrap;
  }
  .info-box {
    display: inline-flex;
    flex-direction: column;
    gap: 0.15rem;
    align-self: flex-start;
    padding: 0.5rem 0.6rem;
    border-radius: var(--radius-sm);
    background: var(--grey-100);
    font-size: var(--fs-2xs);
    color: var(--grey-500);
  }
  .obj-head {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-bottom: 0.9rem;
    color: var(--grey-600);
  }
  .title {
    flex: 1;
    font-size: var(--fs-sm);
    font-weight: 500;
    color: var(--grey-700);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    margin-left: 0.25rem;
    letter-spacing: 0;
  }
  .empty-state {
    font-style: italic;
    color: var(--grey-400);
    font-size: var(--fs-xs);
  }
  .generic {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .kv {
    display: flex;
    justify-content: space-between;
    font-size: var(--fs-xs);
  }
  .hint-box {
    background: var(--grey-100);
    border-radius: var(--radius-md);
    padding: 0.6rem;
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
  .small {
    font-size: var(--fs-xs);
  }
</style>
