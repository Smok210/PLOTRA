<script lang="ts">
  // Schritt „Entwerfen“: Generator der gewählten (sonst ersten) generativen Zone.
  // Ohne Zone: leerer Zustand, der direkt ins Zeichnen bzw. in die Flurstückswahl führt.
  import Icon from '../../components/ui/Icon.svelte';
  import Button from '../../components/ui/Button.svelte';
  import GenerativeZonePanel from './GenerativeZonePanel.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { footprintPolygon, polygonArea } from '../../lib/util/geo';
  import { formatNumber } from '../../lib/util/math';
  import type { ZoneObject } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const zones = $derived(ws.objects.filter((o) => o.type === 'zone' && o.properties.type === 'generative-zone') as ZoneObject[]);
  let chosen = $state<string | null>(null);
  const zone = $derived.by(() => {
    const s = ws.selected;
    if (s && s.type === 'zone' && s.properties.type === 'generative-zone') return s as ZoneObject;
    return zones.find((z) => z.id === chosen) ?? zones[0];
  });
  const area = (z: ZoneObject) => polygonArea(footprintPolygon(z.footprint));

  function draw(source: 'draw' | 'parcels') {
    ws.zoneTool = 'generative-zone';
    ws.zoneSource = source;
    ws.setTool('zone');
    ws.selectedId = null;
  }
</script>

{#if zone}
  {#if zones.length > 1}
    <div class="zones" role="radiogroup" aria-label={t('Generative zones')}>
      {#each zones as z (z.id)}
        <button role="radio" aria-checked={z.id === zone.id} class:on={z.id === zone.id} onclick={() => (chosen = z.id, ws.selectedId === z.id || (ws.selectedId = null))}>
          {objectLabel(z)}
        </button>
      {/each}
    </div>
  {/if}
  <!-- Designsystem D: Kennung in Mono über der Zeile, wie „Flurstück 848/a“ auf plotra.ai -->
  <div class="zone-head">
    <span class="hk-kennung">{t('Generative zone')}</span>
    <div class="zone-row">
      <span class="zone-name" title={objectLabel(zone)}>{objectLabel(zone)}</span>
      <span class="zone-area"><span class="hk-num">{formatNumber(area(zone), 0)}</span> <span class="hk-unit">m²</span></span>
    </div>
  </div>
  {#key zone.id}<GenerativeZonePanel {zone} />{/key}
{:else}
  <div class="empty">
    <div class="picto" aria-hidden="true"><Icon name="zone-gen" size={44} strokeWidth={1.2} /></div>
    <p class="empty-title">{t('Where should it be built?')}</p>
    <p class="empty-text">{t('Draw a generative zone or pick parcels – then set targets and generate.')}</p>
    {#if !ws.readOnly}
      <div class="empty-actions">
        <Button variant="primary" size="small" icon="polygon" onclick={() => draw('draw')}>{t('Draw zone')}</Button>
        <Button variant="secondary" size="small" icon="parcel" onclick={() => draw('parcels')}>{t('From parcels')}</Button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .zones {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 10px;
  }
  .zones button {
    font-size: var(--ui-fs-1);
    padding: 4px 9px;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--ui-line);
    color: var(--ui-text-2);
  }
  .zones button.on {
    border-color: var(--ui-accent-line);
    background: var(--ui-accent-soft);
    color: var(--ui-accent-ink);
  }
  .zone-head {
    display: grid;
    gap: 2px;
    color: var(--ui-text-2);
    margin-bottom: 12px;
  }
  .zone-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .zone-name {
    flex: 1;
    min-width: 0;
    font-size: var(--ui-fs-3);
    font-weight: 600;
    color: var(--ui-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .zone-area {
    font-size: var(--ui-fs-2);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    padding: 40px 12px;
    gap: 8px;
  }
  .picto {
    width: 88px;
    height: 88px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--ui-accent-soft);
    color: var(--ui-accent);
    margin-bottom: 8px;
  }
  .empty-title {
    font-size: var(--ui-fs-3);
    font-weight: 600;
    color: var(--ui-text);
  }
  .empty-text {
    font-size: var(--ui-fs-2);
    color: var(--ui-text-2);
    max-width: 30ch;
  }
  .empty-actions {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
</style>
