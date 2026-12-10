<script lang="ts">
  // Kennzahlen eines Untergeschosses im Panel „Grundrisse“ (Nutzer 20.11.2026): BGF getrennt von der Wohnfläche, Kellerabteile,
  // Technik, Fahrradraum, Stellplätze. Daten aus dem vereinfachten UG-Plan (lib/workspace/basementPlan.ts).
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';
  import { getWorkspace } from '../../lib/workspace/context';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { basementPlan } from '../../lib/workspace/basementPlan';
  import { floorName } from '../../lib/workspace/floorName';
  import { formatNumber } from '../../lib/util/math';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { UG_BLOCK } from '../../lib/workspace/groundBlock';
  import { parseFpModel, type FpModel } from '../../lib/workspace/floorPlanDto';

  interface Props { building: BuildingObject; level: number }
  let { building, level }: Props = $props();
  const ws = getWorkspace();

  const bp = $derived(basementPlan(building, ws.objects, effectivePlans(building)));
  const lv = $derived(bp?.levels.find((l) => l.level === level) ?? null);
  const totalGfa = $derived((bp?.levels ?? []).reduce((s, l) => s + l.gfa, 0));
  /** im Grundrissblatt bearbeitetes UG (Stellplätze als Bauteile, basementModel.ts): Zugang/Abgang dieser Ebene, sonst null */
  const editedSpots = $derived.by(() => {
    const c = planEditor.committed(building.id, UG_BLOCK + level - 1);
    if (!c?.res.parts) return null;
    const n = (ps: readonly FpModel[]) => ps.reduce((s, p) => s + p.furniture.filter((f) => f.type === 'STELLPLATZ').length, 0);
    const d = n(c.res.parts) - n(parseFpModel(c.base) ?? []);
    return d && lv ? lv.spots + d : null;
  });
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
    <div class="kv"><span>{t('GFA of this basement level')}</span><b>{formatNumber(lv.gfa, 0)} m²</b></div>
    {#if bp.levels.length > 1}<div class="kv"><span>{t('GFA of all basement levels')}</span><b>{formatNumber(totalGfa, 0)} m²</b></div>{/if}
    <p class="hint">{t('Basement areas count towards the GFA below ground, not towards the living area.')}</p>
    {#if level === 1}
      <div class="kv" class:short={bp.cellars.placed < bp.cellars.needed}><span>{t('Cellar compartments')}</span><b>{bp.cellars.placed} / {bp.cellars.needed} × {formatNumber(bp.cellars.areaEach, 1)} m²</b></div>
      {#if bp.technical}<div class="kv"><span>{t('Utility connection and plant room')}</span><b>{formatNumber(area('utility') + area('technical'), 1)} m²</b></div>{/if}
      {#if bp.bikes.placed}<div class="kv"><span>{t('Bicycle room')}</span><b>{bp.bikes.placed} · {formatNumber(area('bike'), 1)} m²</b></div>{/if}
      {#if area('waste')}<div class="kv"><span>{t('Waste room')}</span><b>{formatNumber(area('waste'), 1)} m²</b></div>{/if}
      {#if area('storage')}<div class="kv"><span>{t('Storage rooms')}</span><b>{formatNumber(area('storage'), 1)} m²</b></div>{/if}
      {#if area('installation')}<div class="kv"><span>{t('Installation space')}</span><b>{formatNumber(area('installation'), 1)} m²</b></div>{/if}
    {/if}
    {#if level === 1 && bp.highRise}
      {@const hr = bp.highRise}
      <div class="kv" class:short={hr.airlocks.placed < hr.airlocks.needed}><span>{t('Safety airlocks to the garage')}</span><b>{hr.airlocks.placed} / {hr.airlocks.needed}</b></div>
      {#each hr.rooms as x (x.kind)}
        <div class="kv" class:short={!x.placed}><span>{t(HH_LABEL[x.kind] ?? x.kind)}</span><b>{x.placed ? `${formatNumber(area(x.kind), 1)} m²` : t('no room')}</b></div>
      {/each}
      <p class="hint">{hr.route === 'C' ? t('High-rise with two stairwells, without sprinkler: fire water booster for the wet risers and emergency power supply in the basement; each stairwell reaches the garage through a safety airlock. Areas are assumptions.') : hr.route === 'A' ? t('High-rise without sprinkler: fire water booster for the wet riser and emergency power supply in the basement; the stairwell reaches the garage through a safety airlock. Areas are assumptions.') : t('High-rise with sprinkler: sprinkler control room with water supply, fire water booster, emergency power supply and pressurisation plant in the basement; each stairwell reaches the garage through a safety airlock. Areas are assumptions.')}</p>
      {#if hr.separateStair}<p class="hint warn">{t('The external safety stairwell must not lead into the basement (no. 4.2.4): plan a separate basement stair.')}</p>{/if}
      {#if hr.airlocks.placed < hr.airlocks.needed || hr.rooms.some((x) => !x.placed)}<p class="hint warn">{t('Not every high-rise room found space next to the cores – check the basement plan.')}</p>{/if}
    {/if}
    {#if lv.garages.length}
      <div class="kv"><span>{t('Parking spaces on this level')}</span><b>{editedSpots ?? lv.spots}{#if editedSpots !== null}<span class="ed"> · {t('edited')}</span>{/if}</b></div>
    {/if}
    {#if level === 1 && bp.cellars.placed < bp.cellars.needed}
      <p class="hint warn">{t('{n} cellar compartments find no room next to the cores – provide storage in the apartments or another basement.', { n: bp.cellars.needed - bp.cellars.placed })}</p>
    {/if}
    {#if level === 1 && bp.bikes.spaces > 0 && !bp.bikes.placed && lv.garages.length}
      <p class="hint">{t('No room left for the bicycle room in the basement – plan it at ground level.')}</p>
    {/if}
    {#if removed}
      <p class="hint">{t('{n} parking spaces of the garage layout give way to the cellar zone here.', { n: removed })}</p>
    {/if}
    <p class="hint">{t('State building law requires a sufficiently large storage room per apartment (inside or outside the apartment, no size given). House rule: 5.0 m² storage per apartment, of it at least 1.0 m² in the apartment – the rest as a cellar compartment.')}</p>
  </div>
{/if}

<style>
  .ed { font-weight: 400; color: var(--tinte-2); }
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
    gap: 8px;
    padding: 8px 0;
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
    color: var(--ui-danger);
  }
  .hint {
    margin: 8px 0 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .hint.warn {
    color: var(--ui-warn);
  }
</style>
