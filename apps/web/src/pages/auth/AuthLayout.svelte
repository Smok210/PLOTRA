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
      <div class="steps" role="progressbar" aria-valuemin="1" aria-valuemax={step.total} aria-valuenow={step.index} aria-label={t('Sign-up progress')}>
        <span style:width="{(step.index / step.total) * 100}%"></span>
      </div>
    {/if}
    <div class="inner">
      <h2>{title}</h2>
      {#if subtitle}<p class="sub">{subtitle}</p>{/if}
      <div class="body">{@render children()}</div>
    </div>
    <div class="legal">
      {#if footer}{@render footer()}{:else}
        <a href="/terms-and-conditions">{t('Terms & conditions')}</a> | <a href="/privacy-policy">{t('Privacy policy')}</a>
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
  .welcome {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 1rem;
    padding: 1rem;
    background-color: var(--grey-700);
    background-image: radial-gradient(#2e4f49 1.3px, transparent 1.5px);
    background-size: 22px 22px;
  }
  .content {
    background: var(--white);
    border-radius: var(--ui-r);
    display: flex;
    flex-direction: column;
    padding: 1rem 1.5rem;
    min-width: 0;
  }
  .steps {
    height: 4px;
    background: var(--grey-200);
    border-radius: 2px;
    margin-top: 1.25rem;
    overflow: hidden;
  }
  .steps span {
    display: block;
    height: 100%;
    background: var(--blue-400);
    transition: width 0.3s;
  }
  .inner {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    max-width: 24rem;
    width: 100%;
    margin: 0 auto;
    text-align: center;
    padding: 2rem 0;
  }
  h2 {
    font-size: var(--fs-xl);
    color: var(--grey-600);
  }
  .sub {
    color: var(--grey-400);
    margin-top: 0.75rem;
    white-space: pre-line;
  }
  .body {
    margin-top: 1.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    text-align: left;
  }
  .legal {
    text-align: center;
    font-size: var(--fs-2xs);
    color: var(--grey-400);
  }
  .legal a {
    color: var(--grey-400);
  }
  .buehne {
    min-height: calc(100vh - 2rem);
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
  @media (max-width: 900px) {
    .welcome {
      grid-template-columns: 1fr;
    }
    .buehne {
      display: none;
    }
  }
</style>
