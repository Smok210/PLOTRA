<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import Avatar from '../ui/Avatar.svelte';
  import Icon from '../ui/Icon.svelte';
  import { user, displayName, planType, logout } from '../../lib/stores/session';
  import { clickOutside } from '../../lib/actions/tooltip';
  import { APP_VERSION } from '../../lib/config';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import { theme, type ThemeChoice } from '../../lib/stores/theme.svelte';
  import { isAdminUser } from '../../lib/api/admin';

  /** Arbeitsbereich: Tastenkürzel-Übersicht (Dok. 74: aus der Ansichtsleiste hierher) */
  /** oben = Menü öffnet nach oben links (Avatar unten in der Projektleiste der Startseite) */
  let { onShortcuts, oben = false }: { onShortcuts?: () => void; oben?: boolean } = $props();
  let open = $state(false);
  /** Verwaltung nur für Verwalter (ADMIN_EMAILS); erst beim Öffnen des Menüs gefragt */
  let admin = $state(false);
  $effect(() => {
    if (open) void isAdminUser($user?.email).then((a) => (admin = a));
  });
  let btn: HTMLButtonElement | undefined = $state();

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      open = false;
      btn?.focus();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="profile" use:clickOutside={() => (open = false)}>
  <button
    bind:this={btn}
    class="clickable"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-label={t('Account menu for {name}', { name: $displayName })}
    onclick={() => (open = !open)}
  >
    <Avatar name={$user?.firstName ?? ''} email={$user?.email ?? ''} />
  </button>
  {#if open}
    <div class="dropdownMenu" class:oben role="menu">
      <div class="userDetails">
        <Avatar name={$user?.firstName ?? ''} email={$user?.email ?? ''} size="2.5rem" />
        <div class="who">
          <strong>{$displayName}</strong>
          <span class="email">{$user?.email}</span>
        </div>
      </div>
      <div class="planDetails">
        <span>{t('Plan')}</span>
        <span class="plan-name">{$planType ? $planType.charAt(0) + $planType.slice(1).toLowerCase() : ''}</span>
      </div>
      <div class="planDetails">
        <span>{t('Language')}</span>
        <LanguageSelect compact />
      </div>
      <!-- Schnellwahl Farbmodus (Farbkonzept B); dieselbe Wahl wie in den Einstellungen -->
      <div class="planDetails themeRow">
        <span>{t('Appearance')}</span>
        <SegmentedControl
          stretch
          label={t('Appearance')}
          value={theme.choice}
          onchange={(v: ThemeChoice) => theme.set(v)}
          options={[
            { value: 'light', label: t('Light mode') },
            { value: 'dark', label: t('Dark mode') },
            { value: 'system', label: t('Match system') }
          ]}
        />
      </div>
      {#if onShortcuts}
        <button role="menuitem" onclick={() => { open = false; onShortcuts(); }}><Icon name="keyboard" size={16} /> {t('Keyboard shortcuts')} <kbd class="kbd">?</kbd></button>
      {/if}
      <a role="menuitem" href="/settings/account" onclick={() => (open = false)}><Icon name="settings" size={16} /> {t('Settings')}</a>
      {#if admin}<a role="menuitem" href="/admin/overview" onclick={() => (open = false)}><Icon name="shield" size={16} /> {t('Administration')}</a>{/if}
      <a role="menuitem" href="/invitations" onclick={() => (open = false)}><Icon name="mail" size={16} /> {t('Invitations')}</a>
      <a role="menuitem" href="/plans" onclick={() => (open = false)}><Icon name="card" size={16} /> {t('Plans')}</a>
      <a role="menuitem" href="/book-demo" onclick={() => (open = false)}><Icon name="calendar" size={16} /> {t('Book a demo')}</a>
      <button role="menuitem" onclick={() => logout()}><Icon name="logout" size={16} /> {t('Log out')}</button>
      <div class="version">v{APP_VERSION}</div>
    </div>
  {/if}
</div>

<style>
  .profile {
    position: relative;
  }
  /* Auslöser in der grünen Kopfleiste: Avatar 28 px auf Bühnengrün hell, Fokus Flieder */
  .clickable {
    border-radius: 50%;
    display: flex;
    outline: 2px solid transparent;
    outline-offset: 2px;
    transition: outline-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .clickable :global(.itemCircle) {
    width: 28px;
    height: 28px;
    font-size: var(--p-schrift-12);
    background: var(--g-700);
    color: var(--g-text);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .clickable:hover :global(.itemCircle) {
    background: var(--g-600);
  }
}
  .clickable:focus-visible {
    outline: 2px solid var(--fokus);
  }
  /* Menü als Schwebepanel: Radius 10, Haarlinie als Ring plus Schwebeschatten */
  .dropdownMenu {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    width: 16rem;
    max-width: calc(100vw - 24px);
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    padding: 6px;
    z-index: var(--z-modal);
    display: flex;
    flex-direction: column;
    gap: 1px;
    color: var(--tinte);
    transform-origin: top right;
    animation: menu-in var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  /* Farbmodus: Name über der Segmentschiene, damit „Hell · Dunkel · System“ in voller Breite passt */
  .planDetails.themeRow {
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    gap: 6px;
    padding-block: 8px;
    text-align: start;
  }
  .dropdownMenu.oben {
    top: auto;
    bottom: calc(100% + 8px);
    right: auto;
    left: 0;
    transform-origin: bottom left;
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-6px) scale(0.985);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dropdownMenu {
      animation: none;
    }
  }
  .userDetails {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 8px 8px 10px;
  }
  .who {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .who strong {
    font-weight: var(--p-gewicht-betont);
  }
  .email {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Wertzeilen: Name gedämpft links, Wert rechts */
  .planDetails {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 34px;
    padding: 0 4px 0 8px;
    border-top: 1px solid var(--linie-2);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .planDetails + [role='menuitem'] {
    margin-top: 6px;
    position: relative;
  }
  .planDetails + [role='menuitem']::before {
    content: '';
    position: absolute;
    left: -6px;
    right: -6px;
    top: -4px;
    border-top: 1px solid var(--linie-2);
  }
  [role='menuitem'] {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
    padding: 0 8px;
    border-radius: var(--r-knopf-s);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    text-decoration: none;
    text-align: left;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .kbd {
    margin-left: auto;
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--tinte-2);
    border: 1px solid var(--linie);
    border-radius: var(--r-marke);
    padding: 2px 4px;
  }
  [role='menuitem'] :global(svg) {
    color: var(--tinte-2);
  }
  [role='menuitem']:focus-visible {
    background: var(--hover);
  }
  @media (hover: hover) and (pointer: fine) {
  [role='menuitem']:hover {
    background: var(--hover);
  }
}
  .plan-name {
    padding-right: 4px;
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .version {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--ui-text-3);
    padding: 6px 8px 2px;
  }
</style>
