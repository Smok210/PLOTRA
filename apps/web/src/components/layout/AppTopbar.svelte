<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Kopfleiste (Redesign 25.11.2026): Weiß mit Haarlinie, Text Graphit, Nebentext Grau – wie der Editor-Kopf im Lovable-Stand.
  // links Marke (+ optionale Gruppe), Mitte Titel oder Schritt-Reiter, rechts Credits · Pro · Avatar.
  // 52 px auf den Seiten, 48 px im Arbeitsbereich (--topbar-height setzt Workspace). Kein Hauptknopf in der Leiste:
  // „Pro“ ist ein ruhiger Rahmenknopf, der eine Hauptknopf der Ansicht liegt im Inhalt.
  // Die Bauteile in der Leiste lesen die Rollen --g-* (früher „auf Bühnengrün“); .topbar setzt sie auf die helle Fassung.
  // Responsiv ohne Überlauf: Mitte schrumpft mit Ellipsis, Credits werden < 1024 px ausgeblendet.
  import type { Snippet } from 'svelte';
  import Wordmark from '../ui/Wordmark.svelte';
  import CreditMeter from '../ui/CreditMeter.svelte';
  import Icon from '../ui/Icon.svelte';
  import ProfileMenu from './ProfileMenu.svelte';
  import { planType, authStatus } from '../../lib/stores/session';

  interface Props {
    left?: Snippet;
    center?: Snippet;
    right?: Snippet;
    title?: string;
    showCredits?: boolean;
    leading?: Snippet;
    /** Arbeitsbereich: kurzer „Pro“-Knopf statt „Pro holen“ */
    quietPro?: boolean;
    /** Arbeitsbereich: 44-px-Leiste, Marke als Zeichen in der Kachel */
    kompakt?: boolean;
    /** Arbeitsbereich: Eintrag „Tastenkürzel“ im Profilmenü */
    onShortcuts?: () => void;
    /** Arbeitsbereich: kein „Pro“-Knopf in der Leiste (Tarife stehen im Profilmenü, Briefing 83 §3.1) */
    hidePro?: boolean;
  }
  let { left, center, right, title, showCredits = true, leading, quietPro = false, kompakt = false, onShortcuts, hidePro = false }: Props = $props();
</script>

<header class="topbar" class:kompakt>
  <div class="left">
    {@render leading?.()}
    <span class="logo">{#if kompakt}<Wordmark zeichen />{:else}<Wordmark size="sm" />{/if}</span>
    {@render left?.()}
  </div>
  <div class="center">
    {#if center}
      {@render center()}
    {:else if title}
      <h1 class="title">{title}</h1>
    {/if}
  </div>
  <div class="right">
    {@render right?.()}
    {#if $authStatus === 'authenticated'}
      {#if showCredits}<span class="credits"><CreditMeter /></span>{/if}
      {#if $planType === 'FREE' && !hidePro}
        <a class="pro" class:quiet={quietPro} href="/plans">{#if quietPro}Pro{:else}{t('Get Pro')}<Icon name="arrow-up-right" size={14} />{/if}</a>
      {/if}
      <ProfileMenu {onShortcuts} />
    {/if}
  </div>
</header>

<style>
  .topbar {
    height: var(--topbar-height);
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 0 var(--p-abstand-block); /* Abstände nach Ebenen 02.12.2026: Kopfleiste 24 links/rechts, Gruppen 12, in der Gruppe 4 */
    /* helle Fassung der Rollen „auf dunklem Grund“ für alles, was in der Leiste sitzt */
    --g-800: var(--white);
    --g-700: var(--frost);
    --g-text: var(--ink);
    --g-text-2: var(--ink-60);
    --g-hover: color-mix(in srgb, var(--graphite-100) 5%, transparent);
    --g-linie: var(--hairline);
    --g-linie-stark: var(--hairline);
    --v-300: var(--ink);
    border-bottom: 1px solid var(--hairline);
    background: var(--white);
    color: var(--ink);
    position: relative;
    z-index: var(--z-topbar);
  }
  .topbar.kompakt {
    padding: 0 var(--p-abstand-zeile);
    border-bottom-color: var(--fog);
    gap: var(--p-abstand-zeile);
  }
  .topbar.kompakt .left { gap: 4px; }
  .topbar.kompakt .right { gap: 4px; }
  .topbar ::selection {
    background: var(--hairline);
    color: var(--ink);
  }
  .topbar :global(:focus-visible) {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .left,
  .right {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .right {
    justify-content: flex-end;
    gap: var(--p-abstand-zeile);
  }
  .logo {
    flex-shrink: 0;
    display: flex;
    align-items: center;
  }
  .center {
    min-width: 0;
    display: flex;
    justify-content: center;
    overflow: hidden;
  }
  .title {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-eng);
    color: var(--ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: -0.01em;
  }
  /* Werkzeugknöpfe in der Leiste: Grau, Hover Frost */
  .topbar :global(.ib) {
    width: 32px;
    height: 32px;
    color: var(--g-text-2);
    border-radius: var(--r-knopf-s);
  }
  @media (hover: hover) and (pointer: fine) {
  .topbar :global(.ib:hover:not(:disabled)) {
    background: var(--g-hover);
    color: var(--ink);
  }
}
  .topbar :global(.ib:disabled) {
    opacity: 0.35;
  }
  /* „Pro“ / „Pro holen“: ruhiger Rahmenknopf mit Haarlinie */
  .pro {
    display: inline-flex;
    align-items: center;
    gap: var(--p-abstand-bedien);
    height: 28px;
    padding: 0 var(--p-abstand-zeile);
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--r-knopf-s);
    color: var(--g-text);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    text-decoration: none;
    white-space: nowrap;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .pro:hover {
    background: var(--g-hover);
    border-color: var(--fog);
  }
}
  .credits {
    display: flex;
    align-items: center;
  }
  @media (max-width: 1024px) {
    .credits {
      display: none;
    }
  }
  @media (max-width: 576px) {
    .topbar,
    .topbar.kompakt {
      padding: 0 12px;
      gap: 8px;
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .pro:not(.quiet) {
      display: none;
    }
  }
</style>
