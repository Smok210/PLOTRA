<script lang="ts">
  // Kennzahlen eines Untergeschosses im Panel „Grundrisse“ (Nutzer 20.11.2026): BGF getrennt von der Wohnfläche, Kellerabteile,
  // Technik, Fahrradraum, Stellplätze. Daten aus dem vereinfachten UG-Plan (lib/workspace/basementPlan.ts).
  import { t } from '../../lib/i18n/index.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { BuildingObject } from '../../lib/types';
  import { getWorkspace } from '../../lib/workspace/context';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { basementPlan } from '../../lib/workspace/basementPlan';
  import { floorName } from '../../lib/workspace/floorName';
  import { formatNumber } from '../../lib/util/math';
  import Row from '../../components/panel/Row.svelte';
  import Rows from '../../components/panel/Rows.svelte';
  import { levelPlanSpots } from '../../lib/workspace/planSpots.svelte';
  import { outerWallThickness } from '../../lib/workspace/outerWall';

  interface Props { building: BuildingObject; level: number }
  let { building, level }: Props = $props();
  const ws = getWorkspace();

  const bp = $derived(basementPlan(building, ws.objects, effectivePlans(building)));
  const lv = $derived(bp?.levels.find((l) => l.level === level) ?? null);
  const totalGfa = $derived((bp?.levels ?? []).reduce((s, l) => s + l.gfa, 0));
  /** im Grundrissblatt bearbeitetes UG (Stellplätze als Bauteile, basementModel.ts): Zugang/Abgang dieser Ebene, sonst null */
  const planSpots = $derived(lv?.garages.length ? levelPlanSpots(building, lv, outerWallThickness(effectivePlans(building)), ws.objects) : null);
  const removed = $derived((lv?.garages ?? []).reduce((s, g) => s + g.displaced, 0));
  /** Dok. 81 Phase F: Technikräume des Hochhauses (Quelltexte wie in der Engine) */
  const HH_LABEL: Record<string, string> = { sprinkler: 'Sprinkler control room', fireWater: 'Fire water booster', emergencyPower: 'Emergency power supply', pressurisation: 'Pressurisation plant' };
  const area = (kind: string) => (lv?.rooms ?? []).filter((r) => r.kind === kind).reduce((s, r) => s + r.area, 0);
</script>

{#if bp && lv}
  <div class="group">
    <div class="row-head">
      <span class="hk-group-title">{t('Basement')} · {floorName(-level)}</span>
      <span class="tag">{t('simplified')}</span>
    </div>
    <!-- Wertzeilen (Panel-Inhalt 17.12.2026): Herleitungen als Tooltip am Namen, sichtbar bleiben nur Handlungshinweise in einer Zeile -->
    <Rows>
      <Row label={t('GFA of this basement level')} hint={t('Basement areas count towards the GFA below ground, not towards the living area.')} value={`${formatNumber(lv.gfa, 0)} m²`} />
      {#if bp.levels.length > 1}<Row label={t('GFA of all basement levels')} value={`${formatNumber(totalGfa, 0)} m²`} />{/if}
      {#if level === 1}
        <Row label={t('Cellar compartments')} hint={t('State building law requires a sufficiently large storage room per apartment (inside or outside the apartment, no size given). House rule: 5.0 m² storage per apartment, of it at least 1.0 m² in the apartment – the rest as a cellar compartment.')} warn={bp.cellars.placed < bp.cellars.needed} value={`${bp.cellars.placed} / ${bp.cellars.needed} × ${formatNumber(bp.cellars.areaEach, 1)} m²`} />
        {#if bp.technical}<Row label={t('Utility connection and plant room')} value={`${formatNumber(area('utility') + area('technical'), 1)} m²`} />{/if}
        {#if bp.bikes.placed}<Row label={t('Bicycle room')} value={`${bp.bikes.placed} · ${formatNumber(area('bike'), 1)} m²`} />{/if}
        {#if area('waste')}<Row label={t('Waste room')} value={`${formatNumber(area('waste'), 1)} m²`} />{/if}
        {#if area('storage')}<Row label={t('Storage rooms')} value={`${formatNumber(area('storage'), 1)} m²`} />{/if}
        {#if area('installation')}<Row label={t('Installation space')} value={`${formatNumber(area('installation'), 1)} m²`} />{/if}
      {/if}
      {#if level === 1 && bp.highRise}
        {@const hr = bp.highRise}
        <Row label={t('Safety airlocks to the garage')} hint={hr.route === 'C' ? t('High-rise with two stairwells, without sprinkler: fire water booster for the wet risers and emergency power supply in the basement; each stairwell reaches the garage through a safety airlock. Areas are assumptions.') : hr.route === 'A' ? t('High-rise without sprinkler: fire water booster for the wet riser and emergency power supply in the basement; the stairwell reaches the garage through a safety airlock. Areas are assumptions.') : t('High-rise with sprinkler: sprinkler control room with water supply, fire water booster, emergency power supply and pressurisation plant in the basement; each stairwell reaches the garage through a safety airlock. Areas are assumptions.')} warn={hr.airlocks.placed < hr.airlocks.needed} value={`${hr.airlocks.placed} / ${hr.airlocks.needed}`} />
        {#each hr.rooms as x (x.kind)}
          <Row label={t(HH_LABEL[x.kind] ?? x.kind)} warn={!x.placed} value={x.placed ? `${formatNumber(area(x.kind), 1)} m²` : t('no room')} />
        {/each}
      {/if}
      {#if lv.garages.length}
        <Row label={t('Parking spaces on this level')} hint={removed ? t('{n} parking spaces of the garage layout give way to the cellar zone here.', { n: removed }) : undefined}>
          {planSpots?.spots ?? lv.spots}{#if planSpots?.edited}<span class="ed">· {t('edited')}</span>{/if}
        </Row>
      {/if}
    </Rows>
    {#if level === 1 && bp.highRise}
      {#if bp.highRise.separateStair}<p class="hint warn" use:tooltip={{ text: t('Basement stair'), description: t('The external safety stairwell must not lead into the basement (no. 4.2.4): plan a separate basement stair.') }}>{t('Plan a separate basement stair')}</p>{/if}
      {#if bp.highRise.airlocks.placed < bp.highRise.airlocks.needed || bp.highRise.rooms.some((x) => !x.placed)}<p class="hint warn">{t('Not every high-rise room found space next to the cores – check the basement plan.')}</p>{/if}
    {/if}
    {#if level === 1 && bp.cellars.placed < bp.cellars.needed}
      <p class="hint warn" use:tooltip={{ text: t('Cellar compartments'), description: t('{n} cellar compartments find no room next to the cores – provide storage in the apartments or another basement.', { n: bp.cellars.needed - bp.cellars.placed }) }}>{t('Cellar compartments without space: {n}', { n: bp.cellars.needed - bp.cellars.placed })}</p>
    {/if}
    {#if level === 1 && bp.bikes.spaces > 0 && !bp.bikes.placed && lv.garages.length}
      <p class="hint warn">{t('Bicycle room: plan at ground level')}</p>
    {/if}
  </div>
{/if}

<style>
  .ed { font-weight: var(--p-gewicht-normal); color: var(--tinte-2); }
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
