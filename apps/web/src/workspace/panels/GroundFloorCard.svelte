<script lang="ts">
  // Kennzahlen des Erdgeschosses mit Gewerbe (Dok. 96): Gewerbe- und Nebenraumfläche, Briefkästen, Stützenraster, Abfangträger.
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';
  import { getWorkspace } from '../../lib/workspace/context';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { groundFloorOf } from '../../lib/workspace/groundFloorOf';
  import { MAILBOX_ROWS } from '../../lib/workspace/groundFloorPlan';
  import { formatNumber } from '../../lib/util/math';

  interface Props { building: BuildingObject }
  let { building }: Props = $props();
  const ws = getWorkspace();
  const land = $derived(detailedPlans.overrides.state === 'MBO' ? null : (detailedPlans.overrides.state ?? detailedPlans.law?.land ?? null));
  const gp = $derived(groundFloorOf(building, ws.objects, effectivePlans(building), land));
</script>

{#if gp}
  <div class="group">
    <div class="row-head">
      <span class="hk-group-title">{t('Ground floor with commercial use')}</span>
      <span class="tag">{t('derived')}</span>
    </div>
    <div class="kv"><span>{t('Commercial space')}</span><b>{gp.commercialUnits} × · {formatNumber(gp.commercialM2, 0)} m²</b></div>
    <div class="kv"><span>{t('Ancillary rooms')}</span><b>{formatNumber(gp.ancillaryM2, 0)} m²</b></div>
    <div class="kv"><span>{t('Mailboxes')}</span><b>{gp.mailboxColumns * MAILBOX_ROWS}</b></div>
    <div class="kv"><span>{t('Column grid')}</span><b>{formatNumber(gp.axis, 2)} m</b></div>
    <div class="kv"><span>{t('Walls above on an axis')}</span><b>{gp.wallsOnAxis} / {gp.wallsTotal}</b></div>
    <div class="kv" class:short={gp.beams > 0}><span>{t('Transfer beams')}</span><b>{gp.beams}</b></div>
    <p class="hint">{t('Grid {a} m: three parking spaces of 2.40 m between the columns of the garage, two facade bays of 3.75 m above. Walls of the floors above that are not on an axis are carried by transfer beams.', { a: formatNumber(gp.axis, 2) })}</p>
    {#if gp.unplacedM2 > 0.5}<p class="hint warn">{t('{a} m² of ancillary rooms find no space in the entrance zones.', { a: formatNumber(gp.unplacedM2, 0) })}</p>{/if}
  </div>
{/if}

<style>
  .group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 4px;
  }
  .tag {
    font-size: var(--p-schrift-11);
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--salbei-2);
    color: var(--tinte-2);
  }
  .kv {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 6px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte-2);
    font-size: var(--fs-wert);
  }
  .kv b {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    white-space: nowrap;
  }
  .kv.short b {
    color: var(--ui-warn);
  }
  .hint {
    margin: 6px 0 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .hint.warn {
    color: var(--ui-warn);
  }
</style>
