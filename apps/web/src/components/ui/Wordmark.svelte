<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // PLOTRA: Logo D (P als Flurstück mit Grenzpunkten) mit dem angepassten DM-Sans-Schriftzug, wie auf plotra.ai.
  // hell = weiße Fassung für dunkelgrünen Grund (Anmeldeseiten).
  interface Props {
    href?: string;
    size?: 'sm' | 'md' | 'lg';
    pro?: boolean;
    hell?: boolean;
  }
  let { href = '/', size = 'md', pro = false, hell = false }: Props = $props();
  const src = $derived(hell ? '/plotra_logo_weiss.svg' : '/plotra_logo.svg');
</script>

{#if href}
  <a {href} class="wordmark {size}" aria-label={t('PLOTRA – home')}><img {src} alt="PLOTRA" class="logo" />{#if pro}<span class="pro">Pro</span>{/if}</a>
{:else}
  <span class="wordmark {size}"><img {src} alt="PLOTRA" class="logo" />{#if pro}<span class="pro">Pro</span>{/if}</span>
{/if}

<style>
  /* Höhe des Logos = 1,05 × Schriftgröße; Seitenverhältnis 4876 : 1050 */
  .logo {
    height: 1.05em;
    width: auto;
    display: block;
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
    background: var(--white);
    color: var(--blue-500);
    border: 1px solid var(--blue-400);
    border-radius: 3px;
    font-weight: 600;
    padding: 2px 5px;
    letter-spacing: 0;
  }
</style>
