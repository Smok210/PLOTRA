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
        ['plans', 'Plans', 'card']
      ]
    },
    { cat: 'Security', items: [['security', 'Password & Security', 'shield'], ...(apiKeysAllowed ? [['api-keys', 'API keys', 'lock']] : [])] },
    { cat: 'Privacy', items: [['privacy', 'Privacy Settings', 'eye']] },
    {
      cat: 'Workspace',
      items: [
        ['project-defaults', 'Project Defaults', 'sliders'],
        ['shared-links', 'Shared links', 'link'],
        ...(learningAdmin ? [['admin', 'Administration', 'shield']] : [])
      ]
    }
  ]);
  const section = $derived(params.section);
  const valid = ['account', 'billing', 'plans', 'security', 'privacy', 'project-defaults', 'shared-links', 'api-keys', 'learning-admin'];
  $effect(() => {
    // Lernen (Verwaltung) ist in die Verwaltung umgezogen
    if (section === 'learning-admin') navigate('/admin/learning', { replace: true });
    else if (!valid.includes(section) || (section === 'api-keys' && !apiKeysAllowed)) navigate('/settings/account', { replace: true });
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
          <a class="navItem" class:active={section === key} aria-current={section === key ? 'page' : undefined} href={key === 'admin' ? '/admin/overview' : `/settings/${key}`} onclick={() => (menuOpen = false)}>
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
    width: 15rem;
    flex-shrink: 0;
    background: var(--white);
    border-right: 1px solid var(--linie);
    padding: 24px 16px;
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-inline); /* 02.12.2026: Menüzeilen 4, Name/Adresse darin ohne Lücke (vorher beide 2) */
  }
  .back {
    display: flex;
    gap: 8px;
    align-items: center;
    align-self: flex-start;
    padding: 2px 10px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
    color: var(--v-500);
    text-decoration: none;
    text-underline-offset: 3px;
    margin-bottom: 24px;
  }
  @media (hover: hover) and (pointer: fine) {
  .back:hover {
    text-decoration: underline;
  }
}
  .me {
    display: flex;
    flex-direction: column;
    gap: 0;
    padding: 0 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    margin-bottom: 12px;
    min-width: 0;
  }
  .me strong {
    font-weight: var(--p-gewicht-betont);
  }
  .me span {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Gruppentitel in normaler Schreibung (DESIGN.md: keine Versalien-Zeilen) */
  .nav-category {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    margin: 16px 12px 4px;
  }
  .navItem {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 34px;
    padding: 0 12px;
    border-radius: var(--r-knopf-s);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    text-decoration: none;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .navItem :global(.nav-icon) {
    color: var(--ui-text-3);
  }
  @media (hover: hover) and (pointer: fine) {
  .navItem:hover:not(.active) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  /* aktiver Ort: Petrol-Tönung, Text Graphit, kein Balken */
  .navItem.active {
    background: var(--wahl-zeile);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .navItem.active :global(.nav-icon) {
    color: var(--v-500);
  }
  .content {
    flex: 1;
    min-width: 0;
    padding: 32px clamp(24px, 4vw, 48px) 48px; /* 02.12.2026: Seitenrand höchstens 48 (kapitel) */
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
      transition: transform var(--p-dauer-wechsel) var(--p-kurve-aus);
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
      background: color-mix(in srgb, var(--shadow-ink) 65%, transparent);
      z-index: var(--z-modal-backdrop);
    }
    .content {
      padding: 24px 16px;
    }
  }
</style>
