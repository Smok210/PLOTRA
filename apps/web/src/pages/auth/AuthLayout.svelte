<script lang="ts">
  import { PAL } from '../../lib/palette.gen';
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import type { Snippet } from 'svelte';
  import Wordmark from '../../components/ui/Wordmark.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  interface Props {
    title: string;
    subtitle?: string;
    step?: { index: number; total: number };
    children: Snippet;
    footer?: Snippet;
  }
  let { title, subtitle, step, children, footer }: Props = $props();
  // Bühne (Redesign 25.11.2026, Lovable-Anmeldung): das Zeichen auf seinem Konstruktionsraster, Grau auf Graphit
  const TICKS = [0, 18, 28, 40];
</script>

<div class="welcome">
  <main class="content">
    <div class="top"><Wordmark href="/login" /><LanguageSelect compact /></div>
    {#if step}
      <!-- Fortschritt als Balken: erledigt/aktuell Graphit, offen Frost -->
      <div class="steps" role="progressbar" aria-valuemin="1" aria-valuemax={step.total} aria-valuenow={step.index} aria-label={t('Sign-up progress')}>
        {#each Array.from({ length: step.total }) as _, i (i)}
          <span class="stufe" class:voll={i < step.index}></span>
        {/each}
      </div>
    {/if}
    <div class="inner">
      <h2>{title}</h2>
      {#if subtitle}<p class="sub">{subtitle}</p>{/if}
      <div class="body">{@render children()}</div>
    </div>
    <div class="legal">
      {#if footer}{@render footer()}{:else}
        <a href="/terms-and-conditions">{t('Terms & conditions')}</a><a href="/privacy-policy">{t('Privacy policy')}</a>
      {/if}
    </div>
  </main>
  <!-- Redesign 25.11.2026: Graphit-Bühne, darauf das Zeichen auf seinem Konstruktionsraster und der Leitsatz -->
  <aside class="buehne" aria-hidden="true">
    <svg class="konstruktion" viewBox="-30 -24 110 100">
      <defs><pattern id="auth-raster" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M4 0H0V4" fill="none" stroke={PAL.frost10} stroke-opacity=".05" stroke-width=".15" /></pattern></defs>
      <rect x="-30" y="-24" width="110" height="100" fill="url(#auth-raster)" />
      {#each TICKS as k (k)}
        <g stroke="var(--fog)" stroke-width=".2" stroke-opacity=".7">
          <line x1={k} y1="-10" x2={k} y2="50" /><line x1="-12" y1={k === 18 ? 12 : k} x2="52" y2={k === 18 ? 12 : k} />
        </g>
        <text x={k} y="-12" class="mass" text-anchor="middle">{k}</text>
      {/each}
      <g stroke="var(--fog)" stroke-width=".2" stroke-dasharray="1 1" stroke-opacity=".7">
        <line x1="-10" y1="-4" x2="36" y2="42" /><line x1="-10" y1="0" x2="34" y2="44" /><line x1="24" y1="-4" x2="52" y2="24" /><line x1="-10" y1="20" x2="18" y2="48" />
      </g>
      <path class="zeichen" d="M0 0H28L40 12V28H22L0 6ZM0 10L18 28V40H10L0 30Z" />
      <text x="46" y="7" class="mass">45°</text>
    </svg>
    <p class="leitsatz">{t('See what a plot can do.')}</p>
  </aside>
</div>

<style>
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  /* Papierhälfte bündig an der Graphit-Bühne: keine Karte auf Hintergrund */
  .welcome {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    background-color: var(--ink);
  }
  .content {
    background: var(--paper);
    display: flex;
    flex-direction: column;
    padding: 24px clamp(24px, 3vw, 40px);
    min-width: 0;
  }
  .steps {
    display: flex;
    gap: 2px;
    width: 100%;
    max-width: 340px;
    margin: 0 auto;
    padding-top: 12vh;
  }
  .stufe {
    flex: 1;
    height: 4px;
    border-radius: var(--r-balken);
    background: var(--segment);
    transition: background-color 240ms var(--kurve);
  }
  .stufe.voll {
    background: var(--zustand); /* Fortschritt: Petrol (Zustand) */
  }
  .inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: 340px;
    width: 100%;
    margin: 0 auto;
    padding: 64px 0;
  }
  .steps + .inner {
    justify-content: flex-start;
    padding-top: 28px;
  }
  h2 {
    font-size: 28px;
    font-weight: 500;
    line-height: 1.1;
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .sub {
    color: var(--tinte-2);
    margin-top: 10px;
    font-size: 15px;
    white-space: pre-line;
    line-height: 1.5;
  }
  .body {
    margin-top: 32px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Anmeldeseiten: Knöpfe und Felder 44 px wie die Panelknöpfe der Website */
  .body :global(.btn.medium),
  .body :global(.control),
  .body :global(.trigger.medium) {
    min-height: 44px;
  }
  /* Links: Graphit ohne Unterstreichung, Unterstreichung erst bei Hover */
  .body :global(a),
  .body :global(button.link) {
    color: var(--ink);
    font-weight: 500;
    text-decoration: none;
    text-underline-offset: 3px;
  }
  .body :global(a:hover),
  .body :global(button.link:hover) {
    text-decoration: underline;
  }
  /* Fußzeile an derselben linken Kante wie das Formular (eine Achse) */
  .legal {
    display: flex;
    justify-content: flex-start;
    max-width: 340px;
    width: 100%;
    margin: 0 auto;
    gap: 4px 20px;
    flex-wrap: wrap;
    font-size: 12.5px;
    color: var(--tinte-2);
  }
  .legal a {
    color: var(--tinte-2);
    text-decoration: none;
    text-underline-offset: 3px;
    transition: color 160ms var(--kurve);
  }
  .legal a:hover {
    color: var(--tinte);
    text-decoration: underline;
  }
  /* Grauverlauf unten rechts wie im Mockup (früher Farbverlauf „Sonnenstand“) */
  .buehne {
    background-color: var(--ink);
    /* Verlauf „Glow“ der Markenpalette: Graphite → Sunrise-Glühen unten rechts */
    background-image: radial-gradient(75% 65% at 92% 112%, var(--sunrise-100) 0%, color-mix(in srgb, var(--sunrise-100) 55%, transparent) 26%, color-mix(in srgb, var(--sunrise-100) 16%, transparent) 50%, transparent 74%);
    position: relative;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 24px;
    padding: 56px;
    overflow: hidden;
  }
  /* dunkler Modus: die Bühne bleibt eine dunkle Fläche (sonst kippte Graphit zu Hell), Zeichen und Leitsatz hell */
  :global(:root[data-theme='dark']) .buehne {
    background-color: var(--frost-50);
  }
  :global(:root[data-theme='dark']) .konstruktion .zeichen,
  :global(:root[data-theme='dark']) .konstruktion .mass {
    fill: var(--ink);
  }
  :global(:root[data-theme='dark']) .leitsatz {
    color: var(--ink);
  }
  .buehne ::selection {
    background: var(--slate);
    color: var(--white);
  }
  .konstruktion {
    position: absolute;
    top: 8%;
    left: 11%;
    width: 78%;
    height: auto;
    animation: konstruktion-in 700ms var(--kurve) both;
  }
  .konstruktion .zeichen {
    fill: var(--paper);
  }
  .konstruktion .mass {
    fill: var(--paper);
    fill-opacity: 0.55;
    font: 2.4px var(--font-family-mono);
  }
  @keyframes konstruktion-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  .leitsatz {
    margin: 0;
    max-width: 12em;
    color: var(--white);
    position: relative;
    font-size: 44px;
    line-height: 1.02;
    font-weight: 500;
    letter-spacing: -0.04em;
    text-wrap: balance;
  }
  @media (prefers-reduced-motion: reduce) {
    .stufe,
    .legal a {
      transition: none;
    }
    .konstruktion {
      animation: none;
    }
  }
  @media (max-width: 900px) {
    .welcome {
      grid-template-columns: 1fr;
    }
    .content {
      min-height: 100vh;
      padding: 20px 16px;
    }
    .buehne {
      display: none;
    }
  }
</style>
