<script lang="ts">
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
</script>

<div class="welcome">
  <main class="content">
    <div class="top"><Wordmark href="/login" /><LanguageSelect compact /></div>
    {#if step}
      <!-- Fortschritt als Balken wie der Mixbalken der Website: erledigt/aktuell violett, offen Segmentgrund -->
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
  <!-- Designsystem D: dunkelgrüne Bühne mit Punktraster, darauf das Zeichen in Weiß und der Leitsatz (wie der Fuß von plotra.ai) -->
  <aside class="buehne" aria-hidden="true">
    <img class="zeichen" src="/plotra_symbol_weiss.svg" alt="" />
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
  /* Weiße Hälfte bündig an der Bühne: keine Karte auf Hintergrund.
     Das Punktraster ist ein Raster, kein Verlauf (harte Punkte auf Bühnengrün). */
  .welcome {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    background-color: var(--g-800);
    background-image: radial-gradient(#2e4f46 1.3px, transparent 1.5px);
    background-size: 22px 22px;
  }
  .content {
    background: var(--white);
    display: flex;
    flex-direction: column;
    padding: 20px clamp(20px, 3vw, 32px) 20px;
    min-width: 0;
  }
  .steps {
    display: flex;
    gap: 2px;
    width: 100%;
    max-width: 22rem;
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
    background: var(--v-500);
  }
  .inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: 22rem;
    width: 100%;
    margin: 0 auto;
    padding: 32px 0 10vh;
  }
  .steps + .inner {
    justify-content: flex-start;
    padding-top: 28px;
  }
  h2 {
    font-size: 28px;
    font-weight: 600;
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
    margin-top: 28px;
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
  /* Links: Violett 600 ohne Unterstreichung, Unterstreichung erst bei Hover */
  .body :global(a),
  .body :global(button.link) {
    color: var(--v-500);
    font-weight: 600;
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
    max-width: 22rem;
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
  .buehne {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 24px;
    padding: clamp(32px, 4vw, 56px);
  }
  .buehne ::selection {
    background: var(--v-300);
    color: var(--g-800);
  }
  .zeichen {
    width: 5.5rem;
    height: auto;
  }
  .leitsatz {
    margin: 0;
    max-width: 12em;
    color: var(--white);
    font-size: clamp(2rem, 3.4vw, 3.25rem);
    line-height: 1.04;
    font-weight: 600;
    letter-spacing: -0.04em;
    text-wrap: balance;
  }
  @media (prefers-reduced-motion: reduce) {
    .stufe,
    .legal a {
      transition: none;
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
