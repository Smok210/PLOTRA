<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Credit-Meter: Balkenfarbe nach Stand (≥ 60 % grün, ≥ 30 % gelb/orange, darunter dunkelrot).
  import { creditInfo } from '../../lib/stores/session';
  import Icon from './Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { creditLevel } from '../../lib/util/credit';

  interface Props {
    compact?: boolean;
  }
  let { compact = false }: Props = $props();

  const level = $derived(creditLevel($creditInfo.ratio));
</script>

<a
  href="/settings/plans"
  class="generation-bar {level}"
  class:compact
  aria-label={t('{remaining} of {max} credits left', { remaining: $creditInfo.remaining, max: $creditInfo.max })}
  use:tooltip={{ text: t('Credits'), description: t('{remaining} of {max} credits left', { remaining: $creditInfo.remaining, max: $creditInfo.max }) }}
>
  <Icon name="sparkles" size={16} />
  <span class="usage">
    <span class="usage-label">{compact ? $creditInfo.remaining : t('{n} credits left', { n: $creditInfo.remaining })}</span>
    <span class="bar" role="meter" aria-valuemin="0" aria-valuemax={$creditInfo.max} aria-valuenow={$creditInfo.remaining}>
      <span class="fill" style:width="{$creditInfo.ratio * 100}%"></span>
    </span>
  </span>
</a>

<style>
  .generation-bar {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    width: 10rem;
    text-decoration: none;
    color: var(--grey-600);
    padding: 4px 6px;
    border-radius: var(--radius-sm);
  }
  .generation-bar:hover {
    background: var(--grey-100);
  }
  .compact {
    width: auto;
    min-width: 4.5rem;
    gap: 0.4rem;
  }
  .compact .usage-label {
    font-variant-numeric: tabular-nums;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .usage {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: 1;
  }
  .usage-label {
    font-size: var(--fs-2xs);
    font-weight: 600;
    line-height: 1;
    color: var(--grey-700);
    white-space: nowrap;
  }
  .bar {
    display: block;
    height: 6px;
    background: var(--grey-200);
    border-radius: var(--ui-r-sm);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    border-radius: var(--ui-r-sm);
    transition: width 0.3s;
  }
  .high .fill {
    background: var(--green-300);
  }
  .medium .fill {
    background: var(--blue-300);
  }
  .low .fill {
    background: var(--pink-500);
  }
  .high :global(svg) {
    color: var(--green-500);
  }
  .medium :global(svg) {
    color: var(--blue-400);
  }
  .low :global(svg) {
    color: var(--pink-500);
  }
</style>
