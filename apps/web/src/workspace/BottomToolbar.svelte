<script lang="ts">
  // Werkzeugleiste unten (Redesign 2026-11-09): nur Piktogramme, Werkzeuge des aktiven Ablauf-Schritts.
  // Keine Text-Menüs mehr: jede Zonenart ist ein eigenes Werkzeug. Tooltip = Name + Taste.
  // Auswahl-Leiste (Verschieben/Drehen/Abwählen) bleibt dunkelgrün daneben.
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { ZONE_LABEL } from '../lib/workspace/factory';
  import type { ZoneTool } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();

  type Z = { zone: ZoneTool; icon: string };
  const ZONES: Record<string, Z[]> = {
    site: [
      { zone: 'site-boundary', icon: 'zone-site' },
      { zone: 'generative-zone', icon: 'zone-gen' },
      { zone: 'road', icon: 'road' }
    ],
    design: [
      { zone: 'generative-zone', icon: 'zone-gen' },
      { zone: 'parking', icon: 'parking' },
      { zone: 'park', icon: 'park' }
    ],
    plans: [],
    review: [{ zone: 'statistics-zone', icon: 'zone-stats' }]
  };
  const zones = $derived(ZONES[ws.step] ?? []);
  const showBuilding = $derived(ws.step === 'design');

  function pickZone(z: ZoneTool) {
    if (ws.tool === 'zone' && ws.zoneTool === z) {
      ws.setTool('select');
      return;
    }
    ws.zoneTool = z;
    ws.setTool('zone');
    ws.selectedId = null;
  }
  const isZone = (z: ZoneTool) => ws.tool === 'zone' && ws.zoneTool === z;
</script>

<div class="dock" role="toolbar" aria-label={t('Site tools')}>
  <div class="group hk-float">
    <IconButton shape="square" icon="cursor" label={t('Select')} description="Esc" placement="top" selected={ws.tool === 'select'} pressed={ws.tool === 'select'} onclick={() => ws.setTool('select')} />
    {#if showBuilding || zones.length}<span class="sep" aria-hidden="true"></span>{/if}
    {#if showBuilding}
      <IconButton
        shape="square"
        icon="building"
        label={t('Building')}
        description="B"
        placement="top"
        selected={ws.tool === 'building'}
        pressed={ws.tool === 'building'}
        onclick={() => {
          ws.setTool(ws.tool === 'building' ? 'select' : 'building');
          ws.selectedId = null;
        }}
      />
    {/if}
    {#each zones as z (z.zone)}
      <IconButton shape="square" icon={z.icon} label={t(ZONE_LABEL[z.zone])} placement="top" selected={isZone(z.zone)} pressed={isZone(z.zone)} onclick={() => pickZone(z.zone)} />
    {/each}
  </div>

  {#if ws.tool === 'building'}
    <div class="group sub hk-float" role="toolbar" aria-label={t('Building footprint mode')}>
      <IconButton shape="square" size="small" icon="polyline" label={t('Line')} description="L" placement="top" selected={ws.buildingMode === 'polyline'} pressed={ws.buildingMode === 'polyline'} onclick={() => ws.setBuildingMode('polyline')} />
      <IconButton shape="square" size="small" icon="polygon" label={t('Freeform polygon')} description="P" placement="top" selected={ws.buildingMode === 'polygon'} pressed={ws.buildingMode === 'polygon'} onclick={() => ws.setBuildingMode('polygon')} />
    </div>
  {/if}
  {#if ws.tool === 'zone' && ws.zoneTool !== 'road'}
    <div class="group sub hk-float" role="toolbar" aria-label={t('Zone source')}>
      <IconButton shape="square" size="small" icon="polygon" label={t('Draw zone')} placement="top" selected={ws.zoneSource === 'draw'} pressed={ws.zoneSource === 'draw'} onclick={() => (ws.zoneSource = 'draw')} />
      <IconButton shape="square" size="small" icon="parcel" label={t('From parcels')} description={t('Pick cadastral parcels')} placement="top" selected={ws.zoneSource === 'parcels'} pressed={ws.zoneSource === 'parcels'} onclick={() => (ws.zoneSource = 'parcels')} />
    </div>
  {/if}
  {#if ws.selected && ws.tool === 'select' && !ws.readOnly}
    <div class="group selection" role="toolbar" aria-label={t('Selection')}>
      <IconButton shape="square" icon="move" label={t('Move')} description="M" placement="top" selected={ws.transformMode === 'move'} pressed={ws.transformMode === 'move'} disabled={!!ws.selected.properties?.isLocked} onclick={() => (ws.transformMode = ws.transformMode === 'move' ? 'none' : 'move')} />
      <IconButton shape="square" icon="rotate" label={t('Rotate')} description="R" placement="top" selected={ws.transformMode === 'rotate'} pressed={ws.transformMode === 'rotate'} disabled={!!ws.selected.properties?.isLocked} onclick={() => (ws.transformMode = ws.transformMode === 'rotate' ? 'none' : 'rotate')} />
      <IconButton
        shape="square"
        icon="trash"
        label={t('Delete')}
        description="Entf"
        placement="top"
        disabled={!!ws.selected.properties?.isLocked}
        onclick={() => ws.selectedId && ws.remove(ws.selectedId)}
      />
    </div>
  {/if}
</div>

<style>
  .dock {
    position: absolute;
    bottom: var(--ws-gap);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 25;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
  }
  .sep {
    width: 1px;
    height: 24px;
    margin: 0 4px;
    background: var(--ui-line);
  }
  .group :global(.ib) {
    color: var(--ui-text-2);
  }
  .group :global(.ib:hover:not(:disabled)) {
    background: var(--ui-hover);
    color: var(--ui-text);
  }
  .group :global(.ib.selected) {
    background: var(--ui-accent-soft);
    color: var(--ui-accent-strong);
    box-shadow: inset 0 0 0 1px var(--ui-accent-line);
  }
  .sub {
    animation: sub-in 140ms var(--ui-ease);
  }
  .selection {
    background: var(--ui-accent-strong);
    border-radius: var(--ui-r-lg);
    box-shadow: var(--ui-float-shadow);
    animation: sub-in 140ms var(--ui-ease);
  }
  .selection :global(.ib) {
    color: var(--green-50);
  }
  .selection :global(.ib:hover:not(:disabled)) {
    background: var(--green-700);
    color: var(--white);
  }
  .selection :global(.ib.selected) {
    background: var(--green-500);
    color: var(--white);
    box-shadow: none;
  }
  @keyframes sub-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  @media (max-width: 640px) {
    .dock {
      left: var(--ws-gap);
      transform: none;
      flex-wrap: wrap;
      max-width: calc(100% - 13rem);
    }
  }
</style>
