<script lang="ts">
  import AdminSearch from './AdminSearch.svelte';
  // Verwaltung (Nutzer 27.11.2026): eigene Seite /admin/:abschnitt, nur für Verwalter (ADMIN_EMAILS). Die Abschnitte stehen in
  // SECTIONS (Schlüssel, Name, Symbol, Komponente, nachgeladen) – ein neuer Abschnitt ist ein Eintrag plus eine Komponente.
  import type { Component } from 'svelte';
  import AppTopbar from '../../components/layout/AppTopbar.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { navigate } from '../../lib/router';
  import { adminApi } from '../../lib/api/admin';
  import { user } from '../../lib/stores/session';

  let { params }: { params: Record<string, string> } = $props();

  // `ownTitle`: der Abschnitt bringt seine Überschrift selbst mit
  const SECTIONS: { key: string; label: string; icon: string; group: string; ownTitle?: boolean; load: () => Promise<{ default: Component<any> }> }[] = [
    { key: 'overview', label: 'Übersicht', icon: 'chart', group: 'Betrieb', load: () => import('./AdminOverview.svelte') },
    { key: 'users', label: 'Nutzer', icon: 'users', group: 'Betrieb', load: () => import('./AdminUsers.svelte') },
    { key: 'projects', label: 'Projekte', icon: 'building', group: 'Betrieb', load: () => import('./AdminProjects.svelte') },
    { key: 'requests', label: 'Anfragen', icon: 'mail', group: 'Betrieb', load: () => import('./AdminRequests.svelte') },
    { key: 'newsletter', label: 'Newsletter', icon: 'send', group: 'Betrieb', load: () => import('./AdminNewsletter.svelte') },
    { key: 'credits', label: 'Credits', icon: 'card', group: 'Betrieb', load: () => import('./AdminCredits.svelte') },
    { key: 'renders', label: 'Renderings', icon: 'camera', group: 'Betrieb', load: () => import('./AdminRenders.svelte') },
    { key: 'notifications', label: 'Mitteilungen', icon: 'alert', group: 'Betrieb', load: () => import('./AdminNotifications.svelte') },
    { key: 'website', label: 'Website', icon: 'globe', group: 'Betrieb', load: () => import('./AdminWebsite.svelte') },
    { key: 'system', label: 'System', icon: 'gear', group: 'System', load: () => import('./AdminSystem.svelte') },
    { key: 'errors', label: 'Serverfehler', icon: 'alert', group: 'System', load: () => import('./AdminErrors.svelte') },
    { key: 'patterns', label: 'Wohnungsmuster', icon: 'layout', group: 'System', load: () => import('./AdminPatterns.svelte') },
    { key: 'flags', label: 'Funktionsschalter', icon: 'sliders', group: 'System', load: () => import('./AdminFlags.svelte') },
    { key: 'learning', label: 'Lernen aus Korrekturen', icon: 'star', group: 'System', ownTitle: true, load: () => import('../settings/LearningAdmin.svelte') },
    { key: 'audit', label: 'Protokoll', icon: 'list', group: 'System', load: () => import('./AdminAudit.svelte') }
  ];
  const groups = [...new Set(SECTIONS.map((s) => s.group))];

  let allowed = $state<boolean | null>(null);
  $effect(() => {
    adminApi.status().then(
      (s) => (allowed = s.admin),
      () => (allowed = false)
    );
  });
  const section = $derived(SECTIONS.find((s) => s.key === params.section) ?? null);
  $effect(() => {
    if (!section) navigate('/admin/overview', { replace: true });
  });
  $effect(() => {
    if (allowed === false) navigate('/', { replace: true });
  });
  // Abschnitt nachladen
  let Comp = $state<Component<any> | null>(null);
  let compKey = $state('');
  $effect(() => {
    const s = section;
    if (!s || !allowed) return;
    if (compKey === s.key && Comp) return;
    void s.load().then((m) => {
      if (section?.key !== s.key) return;
      Comp = m.default;
      compKey = s.key;
    });
  });
  let menuOpen = $state(false);
  $effect(() => {
    if (section) document.title = `${section.label} · Verwaltung · PLOTRA`;
  });
</script>

<div class="page">
  <AppTopbar>
    {#snippet leading()}
      <span class="burger"><IconButton icon="menu" label="Menü öffnen" onclick={() => (menuOpen = true)} /></span>
    {/snippet}
  </AppTopbar>
  {#if allowed}
    <div class="layout">
      {#if menuOpen}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="curtain" onclick={() => (menuOpen = false)}></div>
      {/if}
      <nav class="side" class:open={menuOpen} aria-label="Verwaltung">
        <a class="back" href="/"><Icon name="arrow-left" size={14} /> Zu meinen Projekten</a>
        <div class="me">
          <strong>Verwaltung</strong>
          <span>{$user?.email}</span>
        </div>
        <AdminSearch onpick={() => (menuOpen = false)} />
        {#each groups as g (g)}
          <div class="cat">{g}</div>
          {#each SECTIONS.filter((s) => s.group === g) as s (s.key)}
            <a class="item" class:active={section?.key === s.key} aria-current={section?.key === s.key ? 'page' : undefined} href="/admin/{s.key}" onclick={() => (menuOpen = false)}>
              <Icon name={s.icon} size={16} class="nav-icon" />{s.label}
            </a>
          {/each}
        {/each}
      </nav>
      <main class="content">
        {#if section && !section.ownTitle}<h1>{section.label}</h1>{/if}
        {#if Comp && compKey === section?.key}<Comp {params} />{:else}<p class="wait">Lädt …</p>{/if}
      </main>
    </div>
  {:else}
    <p class="wait pad">{allowed === null ? 'Lädt …' : 'Kein Zugang'}</p>
  {/if}
</div>

<style>
  .page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    background: var(--paper);
  }
  .layout {
    flex: 1;
    display: flex;
    min-width: 0;
  }
  .side {
    width: 15rem;
    flex-shrink: 0;
    background: var(--white);
    border-right: 1px solid var(--linie);
    padding: 24px 16px;
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-inline); /* 02.12.2026: wie Einstellungen */
  }
  .back {
    display: flex;
    gap: 8px;
    align-items: center;
    padding: 2px 10px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    text-decoration: none;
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
    margin-bottom: 8px;
    min-width: 0;
  }
  .me span {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cat {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    margin: 16px 12px 4px;
  }
  .item {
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
  }
  .item :global(.nav-icon) {
    color: var(--ui-text-3);
  }
  @media (hover: hover) and (pointer: fine) {
  .item:hover:not(.active) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .item.active {
    background: var(--wahl-zeile);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .content {
    flex: 1;
    min-width: 0;
    padding: 32px clamp(24px, 4vw, 48px) 48px;
  }
  h1 {
    margin: 0 0 24px;
    font-size: var(--p-schrift-24);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .wait {
    color: var(--tinte-2);
  }
  .pad {
    padding: 48px;
  }
  .burger {
    display: none;
  }
  .curtain {
    display: none;
  }
  @media (max-width: 900px) {
    .burger {
      display: inline-flex;
    }
    .side {
      position: fixed;
      inset: 0 auto 0 0;
      z-index: 20;
      transform: translateX(-100%);
      transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
    }
    .side.open {
      transform: none;
    }
    .curtain {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 19;
      background: color-mix(in srgb, var(--ink) 30%, transparent);
    }
  }
</style>
