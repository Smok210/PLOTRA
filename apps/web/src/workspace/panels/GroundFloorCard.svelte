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
  import Row from '../../components/panel/Row.svelte';
  import Rows from '../../components/panel/Rows.svelte';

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
    <Rows>
      <Row label={t('Commercial space')} value={`${gp.commercialUnits} × · ${formatNumber(gp.commercialM2, 0)} m²`} />
      <Row label={t('Ancillary rooms')} value={`${formatNumber(gp.ancillaryM2, 0)} m²`} />
      <Row label={t('Mailboxes')} value={String(gp.mailboxColumns * MAILBOX_ROWS)} />
      <!-- Herleitung des Rasters als Tooltip (Panel-Inhalt 17.12.2026) -->
      <Row label={t('Column grid')} hint={t('Grid {a} m: three parking spaces of 2.40 m between the columns of the garage, two facade bays of 3.75 m above. Walls of the floors above that are not on an axis are carried by transfer beams.', { a: formatNumber(gp.axis, 2) })} value={`${formatNumber(gp.axis, 2)} m`} />
      <Row label={t('Walls above on an axis')} value={`${gp.wallsOnAxis} / ${gp.wallsTotal}`} />
      <Row label={t('Transfer beams')} value={String(gp.beams)} warn={gp.beams > 0} />
    </Rows>
    {#if gp.unplacedM2 > 0.5}<p class="hint warn">{t('Ancillary rooms without space: {a} m²', { a: formatNumber(gp.unplacedM2, 0) })}</p>{/if}
  </div>
{/if}

<style>
  .group {
    display: flex;
    flex-direction: column;
    min-width: 0;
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
  .hint {
    margin: 4px 0 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .hint.warn {
    color: var(--ui-warn-text);
  }
</style>
