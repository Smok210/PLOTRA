<script lang="ts">
  // Berichtsblatt „Hochhaus“ (Dok. 77, Stufe 1): links die Anforderungen der strengsten Stufe mit Fundstelle, getrennt nach den
  // Wegen ohne und mit Sprinkler; rechts die Gebäude über der Grenze und die Geschosszahlen, an denen die Stufen wechseln.
  import Icon from '../components/ui/Icon.svelte';
  import { highRiseRequirements, strictestTier, tierLabel, type HighRiseBuilding, type HighRiseLaw, type LawText } from '../lib/workspace/highRiseLaw';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let { list, law }: { list: { id: string; label: string; hr: HighRiseBuilding }[]; law: HighRiseLaw } = $props();

  const tier = $derived(strictestTier(list.map((x) => x.hr.tier)));
  const rows = $derived(tier ? highRiseRequirements(law, tier) : []);
  const above = $derived(tier === 'above');
  const top = $derived([...list].sort((a, b) => b.hr.level - a.hr.level)[0]);
  const tx = (x: LawText) => t(x.text, x.params);
  const BUILDING_ROWS = 8;
  /** Fundstelle ohne den Namen der Richtlinie (steht im Spaltenkopf) */
  const nums = (ref: string) => ref.replace(`${law.short} Nr. `, '');
</script>

<div class="hh" data-testid="report-high-rise">
  <section class="hh-main">
    <h3>{t('What applies')}{#if tier}<span class="aside">{tx(tierLabel(tier, law))}</span>{/if}</h3>
    <table class="tbl">
      <thead>
        <tr>
          <th></th>
          {#if above}<th>{t('Requirement')}</th>{:else}<th>{t('Without sprinkler')}</th><th>{t('With sprinkler')}</th>{/if}
          <th>{t('Source')} · {law.short} Nr.</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r (r.id)}
          <tr>
            <td class="k">{t(r.title, r.titleParams)}</td>
            {#if above}
              <td>{r.sprinkler ? tx(r.sprinkler) : ''}</td>
            {:else if r.structural && !r.sprinkler}
              <td colspan="2">{tx(r.structural)}</td>
            {:else}
              <td>{r.structural ? tx(r.structural) : '–'}</td>
              <td>{r.sprinkler ? tx(r.sprinkler) : '–'}</td>
            {/if}
            <td class="law">{nums(r.ref)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if !law.exact}<p class="hint">{t('No high-rise directive of this state on file: the model directive (MHHR 2008) is used as an approximation.')}</p>{/if}
  </section>
  <aside class="hh-side">
    {#if top}
      <div class="hero">
        <span class="hero-l"><Icon name="building" size={20} />{t('Top floor level above ground')}</span>
        <span class="hero-v">{formatNumber(top.hr.level, 1)}<small>m</small></span>
      </div>
      <section class="blk">
        <h3>{t('Buildings above the high-rise limit')}</h3>
        <table class="tbl">
          <thead><tr><th>{t('Building')}</th><th class="r">{t('Floors')}</th><th class="r">m</th><th>{t('Height band')}</th></tr></thead>
          <tbody>
            {#each list.slice(0, BUILDING_ROWS) as x (x.id)}
              <tr><td>{x.label}</td><td class="r">{x.hr.floors}</td><td class="r">{formatNumber(x.hr.level, 1)}</td><td>{tx(tierLabel(x.hr.tier, law))}</td></tr>
            {/each}
          </tbody>
        </table>
        {#if list.some((x) => x.hr.sectionsAbove < x.hr.sections)}<p class="hint">{t('Lower sections of the same building count as high-rise too unless a fire wall separates them.')}</p>{/if}
      </section>
      <section class="blk">
        <h3>{t('Where the bands change')}<span class="aside">{t('at these storey heights')}</span></h3>
        <ul class="marks">
          <li><strong>{top.hr.marks.below}</strong>{t('storeys: not a high-rise')}</li>
          {#if top.hr.marks.twoStairs !== null}<li><strong>{top.hr.marks.twoStairs}</strong>{t('storeys: two ordinary stairwells still possible')}</li>{/if}
          <li><strong>{top.hr.marks.oneSafetyStair}</strong>{t('storeys: one safety stairwell is enough, sprinkler avoidable')}</li>
        </ul>
      </section>
      <section class="blk">
        <p class="hint">{t('PLOTRA does not calculate floor plans for high-rises yet. This sheet lists what the design has to provide.')}</p>
      </section>
    {/if}
  </aside>
</div>

<style>
  .hh {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 36px;
    padding: 18px 0 12px;
  }
  .hh-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hh-side {
    width: 380px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .hh-side > .blk {
    padding-top: 18px;
    border-top: 1px solid var(--ui-line);
  }
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .aside {
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text-2);
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .hero-l {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-2);
    font-size: 15px;
  }
  .hero-v {
    font-size: 54px;
    font-weight: 600;
    line-height: 1.1;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .hero-v small {
    font-size: 0.42em;
    font-weight: 500;
    color: var(--ui-text-2);
    margin-left: 0.3em;
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  .tbl th,
  .tbl td {
    padding: 4px 14px 4px 0;
    border-bottom: 1px solid var(--ui-line);
    text-align: left;
    vertical-align: top;
    font-weight: 500;
    line-height: 1.3;
  }
  .tbl th {
    color: var(--ui-text-2);
    font-size: 13px;
  }
  .tbl td.k {
    font-weight: 600;
    white-space: nowrap;
  }
  .tbl td.law {
    color: var(--ui-text-2);
    font-size: 12.5px;
    white-space: nowrap;
    padding-right: 0;
  }
  .r {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .marks {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 14px;
  }
  .marks strong {
    display: inline-block;
    min-width: 2.2em;
    font-variant-numeric: tabular-nums;
  }
  .hint {
    margin: 0;
    color: var(--ui-text-2);
    font-size: 13px;
    line-height: 1.4;
  }
</style>
