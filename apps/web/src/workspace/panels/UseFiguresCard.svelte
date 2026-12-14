<script lang="ts">
  // Kennzahlen der Nutzungen ohne Grundriss-Tiefe (Dok. 121 §14.2): Hotel, Büro, Rechenzentrum … sind bis N1/N2 Baukörper;
  // im Grundriss-Schritt zeigt diese Karte für das Haus BGF, NUF und Leitgröße je Nutzung.
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { useOf, useRows } from '@plotra/engine/uses';
  import type { BuildingObject } from '../../lib/types';

  let { building }: { building: BuildingObject } = $props();
  const ws = getWorkspace();

  const rows = $derived.by(() => {
    const s = ws.stats.buildings.find((x) => x.buildingId === building.id);
    if (!s) return [];
    return useRows([{ building: building as never, gfa: s.gfa, nia: s.nia, units: s.units }]).filter((r) => useOf(r.use)?.depth === 'massing' && r.use !== 'commercial');
  });
  const fn = (id: string) => ws.buildingFunctions.find((f) => f.id === id);
  const lead = (r: (typeof rows)[number]) =>
    (useOf(r.use)?.leads ?? [])
      .filter((l) => r.leads[l.id] !== undefined)
      .map((l) => `${formatNumber(r.leads[l.id]!, l.decimals)}${l.unit === 'M2' ? ' m²' : l.unit === 'MW' ? ' MW' : ''} ${t(l.label)}`)
      .join(' · ');
</script>

{#if rows.length}
  <div class="use-figures">
    {#each rows as r (r.use)}
      <div class="row">
        <span class="sw" style:background={fn(r.use)?.color ?? 'transparent'} aria-hidden="true"></span>
        <span class="name">{t(fn(r.use)?.name ?? r.use)}</span>
        <span class="v hk-num">{formatNumber(r.gfa, 0)} m² {t('GFA')} · {formatNumber(r.nia, 0)} m² {t('NIA')}</span>
        {#if lead(r)}<span class="lead">{lead(r)}</span>{/if}
      </div>
    {/each}
    <p class="hint">{t('These floors are planned as massing for now; floor plans for this use follow in a later stage.')}</p>
  </div>
{/if}

<style>
  .use-figures {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .row {
    display: grid;
    grid-template-columns: 12px 1fr;
    column-gap: 8px;
    row-gap: 2px;
    font-size: var(--ui-fs-1);
  }
  .sw {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    align-self: center;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
  }
  .name {
    color: var(--tinte);
  }
  .v,
  .lead {
    grid-column: 2;
    color: var(--tinte-2);
  }
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
</style>
