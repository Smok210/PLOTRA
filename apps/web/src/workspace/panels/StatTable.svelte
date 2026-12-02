<script lang="ts">
  import Icon from '../../components/ui/Icon.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { StatRow } from '../../lib/workspace/statistics';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    title: string;
    info?: string;
    rows: StatRow[];
    reference?: StatRow[] | null;
  }
  let { title, info, rows, reference = null }: Props = $props();
  const fmt = (r: StatRow) => (r.value === undefined ? '–' : formatNumber(r.value, r.decimals));
</script>

<section class="stat-section">
  <h3>{title}{#if info}<button type="button" class="i" use:tooltip={{ text: title, description: info }} aria-label={t('About {title}: {info}', { title, info })}><Icon name="info" size={13} /></button>{/if}</h3>
  <dl>
    {#each rows as r (r.key)}
      {#if r.divider}<hr />{/if}
      <div class="row" class:indent={r.indent}>
        <dt use:tooltip={{ text: r.label, description: r.description, placement: 'left' }}>
          <span class="dash" aria-hidden="true">–</span>{r.label}
        </dt>
        <dd class="value-cell tabular">
          {fmt(r)}
          {#if reference}
            {@const ref = reference.find((x) => x.key === r.key)}
            {#if ref && ref.value !== undefined && r.value !== undefined && Math.abs(r.value - ref.value) > 1e-6}
              {@const diff = r.value - ref.value}
              <span class="difference" class:positive={diff > 0} class:negative={diff < 0}>{diff > 0 ? '+' : ''}{formatNumber(diff, r.decimals)}</span>
            {/if}
          {/if}
        </dd>
      </div>
    {/each}
  </dl>
</section>

<style>
  /* Wertzeilen wie `.wb-werte`: Name links gedämpft (Geist), Wert rechts in Geist Mono Variable, Haarlinie leise dazwischen */
  .stat-section + :global(.stat-section) {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  h3 {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
    color: var(--tinte);
    margin: 0 0 4px;
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .i {
    display: inline-flex;
    color: var(--ui-text-3);
    cursor: help;
  }
  dl {
    margin: 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    font-size: var(--fs-wert);
    padding: 6px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .indent dt {
    padding-left: 12px;
    color: var(--ui-text-3);
  }
  dt {
    color: var(--tinte-2);
    cursor: help;
  }
  /* redesign: no bullet dashes – alignment and the hairlines carry the structure */
  .dash {
    display: none;
  }
  dd {
    margin: 0;
    color: var(--tinte);
    font: 500 var(--fs-wert) / 1.3 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    text-align: right;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  /* Gruppentrenner: die Zeile davor trägt schon die Haarlinie, hier nur Luft */
  hr {
    border: none;
    margin: 6px 0 0;
  }
  .difference {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
  }
  .positive {
    color: var(--g-600);
  }
  .negative {
    color: var(--ui-danger);
  }
</style>
