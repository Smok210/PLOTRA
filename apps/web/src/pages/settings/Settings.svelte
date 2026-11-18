<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import AppTopbar from '../../components/layout/AppTopbar.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { displayName, user, planType } from '../../lib/stores/session';
  import { navigate } from '../../lib/router';
  import Account from './Account.svelte';
  import Security from './Security.svelte';
  import Privacy from './Privacy.svelte';
  import ProjectDefaults from './ProjectDefaults.svelte';
  import SharedLinks from './SharedLinks.svelte';
  import Billing from './Billing.svelte';
  import SettingsPlans from './SettingsPlans.svelte';
  import ApiKeys from './ApiKeys.svelte';

  let { params }: { params: Record<string, string> } = $props();
  let menuOpen = $state(false);

  const apiKeysAllowed = $derived($planType !== 'FREE');
  const NAV = $derived([
    {
      cat: 'Account',
      items: [
        ['account', 'Profile', 'user'],
        ['billing', 'Billing', 'receipt'],
        ['plans', 'Plans', 'card']
      ]
    },
    { cat: 'Security', items: [['security', 'Password & Security', 'shield'], ...(apiKeysAllowed ? [['api-keys', 'API keys', 'lock']] : [])] },
    { cat: 'Privacy', items: [['privacy', 'Privacy Settings', 'eye']] },
    {
      cat: 'Workspace',
      items: [
        ['project-defaults', 'Project Defaults', 'sliders'],
        ['shared-links', 'Shared links', 'link']
      ]
    }
  ]);
  const section = $derived(params.section);
  const valid = ['account', 'billing', 'plans', 'security', 'privacy', 'project-defaults', 'shared-links', 'api-keys'];
  $effect(() => {
    if (!valid.includes(section) || (section === 'api-keys' && !apiKeysAllowed)) navigate('/settings/account', { replace: true });
  });
</script>

<div class="page">
  <AppTopbar>
    {#snippet leading()}
      <span class="burger"><IconButton icon="menu" label={t('Open settings menu')} onclick={() => (menuOpen = true)} /></span>
    {/snippet}
  </AppTopbar>
  <div class="layout">
    {#if menuOpen}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="curtain-menu-overlay" onclick={() => (menuOpen = false)}></div>
    {/if}
    <nav class="side-bar-menu" class:menu-open={menuOpen} aria-label={t('Settings')}>
      <div class="close-button"><IconButton icon="x" label={t('Close settings menu')} onclick={() => (menuOpen = false)} /></div>
      <a class="back" href="/"><Icon name="arrow-left" size={14} /> {t('Back to my projects')}</a>
      <div class="me">
        <strong>{$displayName}</strong>
        <span>{$user?.email}</span>
      </div>
      {#each NAV as group (group.cat)}
        <div class="nav-category">{t(group.cat)}</div>
        {#each group.items as [key, label, icon] (key)}
          <a class="navItem" class:active={section === key} aria-current={section === key ? 'page' : undefined} href="/settings/{key}" onclick={() => (menuOpen = false)}>
            <Icon name={icon} size={16} class="nav-icon" />
            {t(label)}
          </a>
        {/each}
      {/each}
    </nav>
    <main class="content">
      {#if section === 'account'}<Account />
      {:else if section === 'security'}<Security />
      {:else if section === 'privacy'}<Privacy />
      {:else if section === 'project-defaults'}<ProjectDefaults />
      {:else if section === 'shared-links'}<SharedLinks />
      {:else if section === 'billing'}<Billing />
      {:else if section === 'plans'}<SettingsPlans />
      {:else if section === 'api-keys'}<ApiKeys />{/if}
    </main>
  </div>
</div>

<style>
  .page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
  }
  .layout {
    flex: 1;
    display: flex;
    min-width: 0;
  }
  .side-bar-menu {
    width: 15rem;
    flex-shrink: 0;
    background: var(--white);
    border-right: 1px solid var(--grey-200);
    padding: 2rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .back {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    font-size: var(--fs-xs);
    color: var(--grey-500);
    text-decoration: none;
    margin-bottom: 1.5rem;
  }
  .back:hover {
    color: var(--grey-700);
  }
  .me {
    display: flex;
    flex-direction: column;
    font-size: var(--fs-sm);
    color: var(--grey-700);
    margin-bottom: 1rem;
    min-width: 0;
  }
  .me span {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Gruppentitel in normaler Schreibung (DESIGN.md: keine Versalien-Zeilen) */
  .nav-category {
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--grey-500);
    margin: 0.9rem 0 0.3rem;
  }
  .navItem {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    padding: 0.45rem 0.6rem;
    border-radius: var(--ui-r-sm);
    font-size: var(--fs-sm);
    color: var(--grey-500);
    text-decoration: none;
    transition: background-color 120ms ease-out, color 120ms ease-out;
  }
  .navItem :global(.nav-icon) {
    color: var(--grey-400);
  }
  .navItem:hover:not(.active) {
    background: var(--grey-50);
    color: var(--grey-700);
  }
  /* aktiver Ort = Flieder-Fläche ohne Linie, wie die gewählte Zeile im Objektbaum */
  .navItem.active {
    background: var(--blue-50);
    color: var(--blue-400);
    font-weight: 500;
  }
  .navItem.active :global(.nav-icon) {
    color: var(--blue-400);
  }
  .content {
    flex: 1;
    min-width: 0;
    padding: 2.5rem 3rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .navItem,
    .side-bar-menu {
      transition: none !important;
    }
  }
  .burger,
  .close-button,
  .curtain-menu-overlay {
    display: none;
  }
  @media (max-width: 767px) {
    .burger {
      display: inline-flex;
    }
    .side-bar-menu {
      position: fixed;
      left: 0;
      top: 0;
      bottom: 0;
      z-index: var(--z-modal);
      transform: translateX(-100%);
      transition: transform 180ms ease-out;
      width: min(18rem, 85vw);
      overflow-y: auto;
    }
    .side-bar-menu.menu-open {
      transform: none;
      box-shadow: var(--shadow-md);
    }
    .close-button {
      display: flex;
      justify-content: flex-end;
    }
    .curtain-menu-overlay {
      display: block;
      position: fixed;
      inset: 0;
      background: rgb(22 51 47 / 0.4);
      z-index: var(--z-modal-backdrop);
    }
    .content {
      padding: 1.5rem 16px;
    }
  }
</style>
