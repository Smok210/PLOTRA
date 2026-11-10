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
  <aside class="video-panel" aria-hidden="true">
    <!-- PLOTRA: Lageplan eines fiktiven Grundstücks, erzeugt mit plotra_website/mockups/_gen/plan.py -->
    <img src="/anmeldung.svg" alt="" />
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
  }
  .content {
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
    background: var(--green-500);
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
  .video-panel {
    border-radius: var(--radius-xl);
    overflow: hidden;
    background: var(--white);
    border: 1px solid var(--grey-200);
    min-height: calc(100vh - 2rem);
  }
  .video-panel img {
    width: 100%;
    height: 100%;
    max-width: none;
    display: block;
    object-fit: cover;
  }
  @media (max-width: 900px) {
    .welcome {
      grid-template-columns: 1fr;
    }
    .video-panel {
      display: none;
    }
  }
</style>
