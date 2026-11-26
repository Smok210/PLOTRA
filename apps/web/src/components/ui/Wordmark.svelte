<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { theme } from '../../lib/stores/theme.svelte';
  // PLOTRA: Logo D (P als Flurstück mit Grenzpunkten) mit dem angepassten DM-Sans-Schriftzug, wie auf plotra.ai.
  // hell = weiße Fassung für dunkelgrünen Grund (Anmeldeseiten, Kopfleiste).
  // zeichen = nur das Zeichen in Graphit (Redesign 25.11.2026), 28-px-Fläche mit Hover in Frost.
  interface Props {
    href?: string;
    size?: 'sm' | 'md' | 'lg';
    pro?: boolean;
    hell?: boolean;
    zeichen?: boolean;
  }
  let { href = '/', size = 'md', pro = false, hell = false, zeichen = false }: Props = $props();
  // dunkler Modus (Farbkonzept B): immer die weiße Fassung
  const weiss = $derived(hell || theme.dark);
  const src = $derived(zeichen ? (theme.dark ? '/plotra_symbol_weiss.svg' : '/plotra_symbol.svg') : weiss ? '/plotra_logo_weiss.svg' : '/plotra_logo.svg');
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
    width: 28px;
    height: 28px;
    border-radius: var(--r-knopf-s);
    flex: none;
    transition: background-color var(--ui-fast) var(--kurve);
  }
  .marke:hover {
    background: var(--frost);
  }
  .marke img {
    width: 18px;
    height: 18px;
  }
  .marke:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Höhe des Logos = 0,8 × Schriftgröße; Seitenverhältnis 5424 : 650 (Zeichen + Wortmarke, Redesign 25.11.2026) */
  .logo {
    height: 0.8em;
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
