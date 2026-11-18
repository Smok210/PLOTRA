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
  <h4>{title}{#if info}<button type="button" class="i" use:tooltip={{ text: title, description: info }} aria-label={t('About {title}: {info}', { title, info })}><Icon name="info" size={13} /></button>{/if}</h4>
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
  .stat-section {
    margin-bottom: 1rem;
  }
  h4 {
    font-size: var(--ui-fs-3);
    font-weight: 600;
    color: var(--ui-text);
    margin-bottom: 0.5rem;
    display: flex;
    gap: 0.35rem;
    align-items: center;
  }
  .i {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    cursor: help;
  }
  dl {
    margin: 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: var(--ui-fs-2);
    padding: 3px 0;
  }
  .indent dt {
    padding-left: 0.9rem;
    color: var(--ui-text-3);
  }
  dt {
    color: var(--ui-text-2);
    cursor: help;
  }
  /* redesign: no bullet dashes – alignment and the hairlines carry the structure */
  .dash {
    display: none;
  }
  dd {
    margin: 0;
    color: var(--ui-text);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    text-align: right;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  hr {
    border: none;
    border-top: 1px solid var(--ui-line);
    margin: 0.35rem 0;
  }
  .difference {
    font-size: var(--ui-fs-1);
    font-weight: 600;
  }
  .positive {
    color: var(--ui-accent);
  }
  .negative {
    color: var(--ui-danger);
  }
</style>
