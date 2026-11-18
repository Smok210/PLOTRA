<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // PLOTRA: Logo D (P als Flurstück mit Grenzpunkten) mit dem angepassten DM-Sans-Schriftzug, wie auf plotra.ai.
  // hell = weiße Fassung für dunkelgrünen Grund (Anmeldeseiten, Kopfleiste).
  // zeichen = nur das Zeichen (weiße Fassung) in einer 24×24-Kachel in Tiefgrün, wie die Marke im App-Fenster der Website.
  interface Props {
    href?: string;
    size?: 'sm' | 'md' | 'lg';
    pro?: boolean;
    hell?: boolean;
    zeichen?: boolean;
  }
  let { href = '/', size = 'md', pro = false, hell = false, zeichen = false }: Props = $props();
  const src = $derived(zeichen ? '/plotra_symbol_weiss.svg' : hell ? '/plotra_logo_weiss.svg' : '/plotra_logo.svg');
</script>

{#if zeichen}
  <a href={href || '/'} class="marke" aria-label={t('PLOTRA – home')}><img {src} alt="PLOTRA" /></a>
{:else if href}
  <a {href} class="wordmark {size}" aria-label={t('PLOTRA – home')}><img {src} alt="PLOTRA" class="logo" />{#if pro}<span class="pro">Pro</span>{/if}</a>
{:else}
  <span class="wordmark {size}"><img {src} alt="PLOTRA" class="logo" />{#if pro}<span class="pro">Pro</span>{/if}</span>
{/if}

<style>
  .marke {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-knopf-s);
    background: var(--g-900);
    flex: none;
  }
  .marke img {
    width: 11px;
    height: 15px;
  }
  .marke:focus-visible {
    outline: 2px solid var(--v-300);
    outline-offset: 2px;
  }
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
  /* „Pro“ als Text ohne Rahmen (17.11.): die Auszeichnung tragen die Eckpunkte der Tarifkarte */
  .pro {
    font-size: 0.6em;
    color: var(--v-500);
    font-weight: 600;
    letter-spacing: 0;
  }
</style>
