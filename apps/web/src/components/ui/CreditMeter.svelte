<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Credit-Anzeige (17.11.): nur Zahl und Wort, „400 Credits“ in tabellarischen Ziffern – kein Icon, kein Dauerbalken.
  // Wenig Guthaben färbt den Text gelborange, leer rot. Den Balken gibt es nur mit Bezugsgröße (Einstellungen > Tarife).
  import { creditInfo } from '../../lib/stores/session';
  import { tooltip } from '../../lib/actions/tooltip';
  import { creditLevel } from '../../lib/util/credit';

  interface Props {
    /** Balken zum Monats-/Tageskontingent zeigen (nur dort, wo das Kontingent daneben steht) */
    bar?: boolean;
  }
  let { bar = false }: Props = $props();

  const level = $derived(creditLevel($creditInfo.ratio));
  const left = $derived(t('{remaining} of {max} credits left', { remaining: $creditInfo.remaining, max: $creditInfo.max }));
</script>

<a
  href="/settings/plans"
  class="credits {level}"
  class:empty={$creditInfo.remaining <= 0}
  class:withbar={bar}
  aria-label={left}
  use:tooltip={{ text: t('Credits'), description: left }}
>
  <span class="amount">{bar ? t('{n} credits left', { n: $creditInfo.remaining }) : t('{n} credits', { n: $creditInfo.remaining })}</span>
  {#if bar}
    <span class="bar" role="meter" aria-valuemin="0" aria-valuemax={$creditInfo.max} aria-valuenow={$creditInfo.remaining}>
      <span class="fill" style:width="{$creditInfo.ratio * 100}%"></span>
    </span>
  {/if}
</a>

<style>
  .credits {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
    color: var(--ui-text-2);
    padding: 4px 6px;
    border-radius: var(--ui-r-sm);
    font-size: var(--ui-fs-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    transition: background var(--ui-fast) ease-out;
  }
  .credits:hover {
    background: var(--ui-hover);
    color: var(--ui-text);
  }
  .withbar {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    width: 10rem;
    padding: 4px 0;
  }
  .withbar:hover {
    background: none;
  }
  .amount {
    line-height: 1.2;
  }
  .low .amount {
    color: var(--ui-warn);
  }
  .empty .amount {
    color: var(--ui-danger);
  }
  .bar {
    display: block;
    height: 4px;
    background: var(--grey-200);
    border-radius: 2px;
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--grey-700);
    transition: width 200ms ease-out;
  }
  .low .fill {
    background: var(--ui-warn);
  }
  .empty .fill {
    background: var(--ui-danger);
  }
</style>
