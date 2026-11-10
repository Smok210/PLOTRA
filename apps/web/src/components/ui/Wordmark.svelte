<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // PLOTRA: Symbol plus Schriftzug in der Textschrift, Gewicht 600, Laufweite 0,06 em.
  interface Props {
    href?: string;
    size?: 'sm' | 'md' | 'lg';
    pro?: boolean;
  }
  let { href = '/', size = 'md', pro = false }: Props = $props();
</script>

{#if href}
  <a {href} class="wordmark {size}" aria-label={t('PLOTRA – home')}><img src="/plotra_symbol.svg" alt="" class="symbol" />PLOTRA{#if pro}<span class="pro">Pro</span>{/if}</a>
{:else}
  <span class="wordmark {size}"><img src="/plotra_symbol.svg" alt="" class="symbol" />PLOTRA{#if pro}<span class="pro">Pro</span>{/if}</span>
{/if}

<style>
  .symbol {
    height: 1.15em;
    width: auto;
  }
  .wordmark {
    font-family: var(--font);
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--grey-700);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 0.5em;
    white-space: nowrap;
    line-height: 1;
  }
  .sm {
    font-size: 1.1rem;
  }
  .md {
    font-size: 1.35rem;
  }
  .lg {
    font-size: 2rem;
  }
  .pro {
    font-size: 0.55em;
    background: var(--green-600);
    color: var(--green-50);
    border-radius: 4px;
    padding: 2px 5px;
    letter-spacing: 0;
  }
</style>
