<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Topbar (60 px): links Wortmarke (+ optionale Gruppe), Mitte Titel, rechts Credits · Get Pro · Avatar.
  // Responsiv ohne Überlauf: Mitte schrumpft mit Ellipsis, Credits werden < 1024 px ausgeblendet.
  import type { Snippet } from 'svelte';
  import Wordmark from '../ui/Wordmark.svelte';
  import CreditMeter from '../ui/CreditMeter.svelte';
  import Button from '../ui/Button.svelte';
  import ProfileMenu from './ProfileMenu.svelte';
  import { planType, authStatus } from '../../lib/stores/session';

  interface Props {
    left?: Snippet;
    center?: Snippet;
    right?: Snippet;
    title?: string;
    showCredits?: boolean;
    leading?: Snippet;
    /** workspace: compact upgrade link instead of the filled button */
    quietPro?: boolean;
  }
  let { left, center, right, title, showCredits = true, leading, quietPro = false }: Props = $props();
</script>

<header class="topbar">
  <div class="left">
    {@render leading?.()}
    <span class="logo"><Wordmark /></span>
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
      {#if $planType === 'FREE'}
        {#if quietPro}<a class="pro-link" href="/plans">Pro</a>{:else}<span class="getpro"><Button variant="primary" size="small" iconRight="arrow-up-right" href="/plans">{t('Get Pro')}</Button></span>{/if}
      {/if}
      <ProfileMenu />
    {/if}
  </div>
</header>

<style>
  .topbar {
    height: var(--topbar-height);
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr);
    align-items: center;
    gap: 0.75rem;
    padding: 0 1.25rem 0 1.5rem;
    border-bottom: 1px solid var(--grey-200);
    background: var(--white);
    position: relative;
    z-index: var(--z-topbar);
  }
  .left,
  .right {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-width: 0;
  }
  .right {
    justify-content: flex-end;
  }
  .logo {
    flex-shrink: 0;
  }
  .center {
    min-width: 0;
    display: flex;
    justify-content: center;
    overflow: hidden;
  }
  .title {
    font-size: var(--fs-sm);
    font-weight: 500;
    color: var(--grey-700);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: 0;
  }
  .pro-link {
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--ui-accent-ink);
    text-decoration: none;
    padding: 3px 8px;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--ui-accent-line);
  }
  .pro-link:hover {
    background: var(--ui-accent-soft);
  }
  .getpro :global(.btn) {
    font-size: var(--fs-sm);
    padding: 7px 14px 7px 16px;
    min-height: 33px;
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
    .topbar {
      padding: 0 0.75rem;
      gap: 0.5rem;
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .getpro {
      display: none;
    }
  }
</style>
