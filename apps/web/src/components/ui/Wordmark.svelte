<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import Mark from './Mark.svelte';
  import Wortmarke from './Wortmarke.svelte';
  // Plotra (Marke „Farbfeld“, wie der Website-Kopf): Zeichen (vier Baufeld-Ecken als Achskreuz) und Wortmarke „Plotra.“
  // als feste Kontur aus packages/marke (19.12.2026). Beides in currentColor: hell/dunkel folgt der Textfarbe.
  // hell = weiße Fassung für dunklen Grund. zeichen = nur das Zeichen, 28-px-Fläche mit Hover in Frost.
  interface Props {
    href?: string;
    size?: 'sm' | 'md' | 'lg';
    pro?: boolean;
    hell?: boolean;
    zeichen?: boolean;
  }
  let { href = '/', size = 'md', pro = false, hell = false, zeichen = false }: Props = $props();
</script>

{#snippet inhalt()}<Mark size="1.2em" /><Wortmarke class="wort" hoehe="0.64em" />{#if pro}<span class="pro">Pro</span>{/if}{/snippet}

{#if zeichen}
  <a href={href || '/'} class="marke" aria-label={t('PLOTRA – home')}><Mark size={20} /></a>
{:else if href}
  <a {href} class="wordmark {size}" class:hell aria-label={t('PLOTRA – home')}>{@render inhalt()}</a>
{:else}
  <span class="wordmark {size}" class:hell role="img" aria-label="Plotra">{@render inhalt()}</span>
{/if}

<style>
  .marke {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: var(--r-knopf-s);
    flex: none;
    color: var(--ink, var(--graphite-100));
    transition: background-color var(--ui-fast) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .marke:hover {
    background: var(--frost);
  }
}
  .marke:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Zeichen 1,2 em, Wortmarke 0,64 em hoch (Versalhöhe ≈ Zeichen / 1,9), Abstand 0,45 em */
  .wordmark {
    color: var(--ink, var(--graphite-100));
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 0.45em;
    white-space: nowrap;
    line-height: 1;
  }
  .wordmark.hell {
    color: #fff;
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
    font-weight: var(--p-gewicht-betont);
    letter-spacing: 0;
  }
</style>
