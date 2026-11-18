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
      <!-- Grenzpunkte wie die Schrittleiste: erledigt/aktuell = voller Punkt, offen = Ring -->
      <div class="steps" role="progressbar" aria-valuemin="1" aria-valuemax={step.total} aria-valuenow={step.index} aria-label={t('Sign-up progress')}>
        {#each Array.from({ length: step.total }) as _, i (i)}
          <span class="punkt" class:voll={i < step.index}></span>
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
  /* Weiße Hälfte bündig an der Bühne: keine Karte auf Hintergrund */
  .welcome {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    background-color: var(--grey-700);
    background-image: radial-gradient(#2e4f49 1.3px, transparent 1.5px);
    background-size: 22px 22px;
  }
  .content {
    background: var(--white);
    display: flex;
    flex-direction: column;
    padding: 1.5rem 2rem 1.25rem;
    min-width: 0;
  }
  .steps {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    max-width: 22rem;
    margin: 0 auto;
    padding-top: 12vh;
  }
  .punkt {
    box-sizing: border-box;
    flex: none;
    width: var(--punkt-s);
    height: var(--punkt-s);
    border-radius: 50%;
    border: var(--punkt-s-rand) solid var(--grey-700);
    background: var(--white);
    transition: background-color 160ms ease-out;
  }
  .punkt.voll {
    background: var(--grey-700);
  }
  .inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: 22rem;
    width: 100%;
    margin: 0 auto;
    padding: 2rem 0 10vh;
  }
  .steps + .inner {
    justify-content: flex-start;
    padding-top: 1.5rem;
  }
  h2 {
    font-size: var(--fs-xl);
    color: var(--grey-700);
    text-wrap: balance;
  }
  .sub {
    color: var(--grey-500);
    margin-top: 0.6rem;
    white-space: pre-line;
    line-height: 1.5;
  }
  .body {
    margin-top: 1.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  /* Fußzeile an derselben linken Kante wie das Formular (eine Achse) */
  .legal {
    display: flex;
    justify-content: flex-start;
    max-width: 22rem;
    width: 100%;
    margin: 0 auto;
    gap: 0.25rem 1.25rem;
    flex-wrap: wrap;
    font-size: var(--ui-fs-1);
    color: var(--grey-500);
  }
  .legal a {
    color: var(--grey-500);
    text-decoration: none;
  }
  .legal a:hover {
    color: var(--grey-700);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .buehne {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 1.5rem;
    padding: 3rem;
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
    line-height: 1.1;
    font-weight: 600;
    letter-spacing: -0.025em;
  }
  @media (prefers-reduced-motion: reduce) {
    .punkt {
      transition: none;
    }
  }
  @media (max-width: 900px) {
    .welcome {
      grid-template-columns: 1fr;
    }
    .content {
      min-height: 100vh;
      padding: 1.25rem 16px;
    }
    .buehne {
      display: none;
    }
  }
</style>
