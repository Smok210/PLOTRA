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
  import LearningAdmin from './LearningAdmin.svelte';
  import { learningApi } from '../../lib/api/learning';

  let { params }: { params: Record<string, string> } = $props();
  let menuOpen = $state(false);

  const apiKeysAllowed = $derived($planType !== 'FREE');
  /** Lernen aus Korrekturen: Admin-Ansicht nur für Admins des Servers (ADMIN_EMAILS) */
  let learningAdmin = $state(false);
  $effect(() => {
    learningApi.status().then((s) => (learningAdmin = s.admin), () => (learningAdmin = false));
  });
  const NAV = $derived([
    {
      cat: 'Account',
      items: [
        ['account', 'Profile', 'user'],
        ['billing', 'Billing', 'receipt'],
        ['plans', 'Plans', 'sparkles']
      ]
    },
    { cat: 'Security', items: [['security', 'Password & Security', 'shield'], ...(apiKeysAllowed ? [['api-keys', 'API keys', 'lock']] : [])] },
    { cat: 'Privacy', items: [['privacy', 'Privacy Settings', 'eye']] },
    {
      cat: 'Workspace',
      items: [
        ['project-defaults', 'Project Defaults', 'sliders'],
        ['shared-links', 'Shared links', 'link'],
        ...(learningAdmin ? [['learning-admin', 'Learning (admin)', 'sparkles']] : [])
      ]
    }
  ]);
  const section = $derived(params.section);
  const valid = ['account', 'billing', 'plans', 'security', 'privacy', 'project-defaults', 'shared-links', 'api-keys', 'learning-admin'];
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
      {:else if section === 'api-keys'}<ApiKeys />
      {:else if section === 'learning-admin'}<LearningAdmin />{/if}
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
    width: max(17rem, 15%);
    max-width: 20rem;
    flex-shrink: 0;
    background: var(--green-50);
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
    margin-bottom: 1rem;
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
    color: var(--grey-400);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nav-category {
    font-size: var(--fs-2xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--grey-400);
    margin: 0.9rem 0 0.3rem;
  }
  .navItem {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    padding: 0.45rem 0.6rem;
    border-radius: var(--radius-sm);
    font-size: var(--fs-sm);
    color: var(--grey-600);
    text-decoration: none;
  }
  .navItem :global(.nav-icon) {
    color: var(--green-600);
    opacity: 0.7;
  }
  .navItem:hover {
    background: var(--green-200);
  }
  .navItem.active {
    background: var(--green-100);
    color: var(--green-600);
    font-weight: 600;
  }
  .content {
    flex: 1;
    min-width: 0;
    padding: 2.5rem;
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
      transition: transform 0.25s var(--ease-standard);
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
      background: #0000008c;
      z-index: var(--z-modal-backdrop);
    }
    .content {
      padding: 1.5rem 16px;
    }
  }
</style>
