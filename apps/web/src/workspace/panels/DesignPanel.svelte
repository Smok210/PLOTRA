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
  <div class="zone-head">
    <Icon name="zone-gen" size={18} />
    <span class="zone-name" title={objectLabel(zone)}>{objectLabel(zone)}</span>
    <span class="zone-area"><span class="hk-num">{formatNumber(area(zone), 0)}</span> <span class="hk-unit">m²</span></span>
  </div>
  {#key zone.id}<GenerativeZonePanel {zone} />{/key}
{:else}
  <div class="empty">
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
  /* Zonenwahl als Segmentschiene (wie `.br-segment`), gewählte Zone weiß mit violettem Ring */
  .zones {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
    margin-bottom: 12px;
  }
  .zones button {
    flex: 1;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    padding: 4px 8px;
    border-radius: var(--r-knopf);
    color: var(--tinte-2);
    white-space: nowrap;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .zones button:hover {
    color: var(--tinte);
  }
}
  .zones button.on {
    background: var(--white);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    box-shadow: 0 0 0 1px var(--zustand);
  }
  .zones button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Titelzeile mit Wert: Name 13,5/600 Geist, Fläche Geist Mono Variable rechts */
  .zone-head {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--tinte-2);
    padding-bottom: 12px;
    margin-bottom: 12px;
    border-bottom: 1px solid var(--linie-2);
  }
  .zone-name {
    flex: 1;
    min-width: 0;
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .zone-area {
    flex: none;
    font: 500 var(--fs-wert) var(--font-family-mono);
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .zone-area :global(.hk-num) {
    color: var(--tinte-2);
  }
  /* leerer Zustand: Satz + Handlung, kein Bildkreis */
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 8px 0;
    gap: 6px;
  }
  .empty-title {
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
  }
  .empty-text {
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    max-width: 34ch;
  }
  .empty-actions {
    display: flex;
    gap: 8px;
    margin-top: 10px;
  }
</style>
