<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import Avatar from '../ui/Avatar.svelte';
  import Icon from '../ui/Icon.svelte';
  import { user, displayName, planType, logout } from '../../lib/stores/session';
  import { APP_VERSION } from '../../lib/config';
  import SegmentedControl from '../ui/SegmentedControl.svelte';
  import Menue from '../ui/Menue.svelte';
  import MenuePunkt from '../ui/MenuePunkt.svelte';
  import { DropdownMenu } from 'bits-ui';
  import { navigate } from '../../lib/router';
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
</script>

<div class="profile">
  <DropdownMenu.Root bind:open>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          {...props}
          class="clickable"
          aria-label={t('Account menu for {name}', { name: $displayName })}
        >
          <Avatar name={$user?.firstName ?? ''} email={$user?.email ?? ''} />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <Menue side={oben ? 'top' : 'bottom'} align={oben ? 'start' : 'end'} breite="16rem">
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
      <DropdownMenu.Separator class="p-trenner" />
      {#if onShortcuts}
        <MenuePunkt onSelect={() => onShortcuts()}><Icon name="keyboard" size={16} /><span class="p-punkt-text">{t('Keyboard shortcuts')}</span> <kbd class="kbd">?</kbd></MenuePunkt>
      {/if}
      <MenuePunkt onSelect={() => navigate('/settings/account')}><Icon name="settings" size={16} /><span class="p-punkt-text">{t('Settings')}</span></MenuePunkt>
      {#if admin}<MenuePunkt onSelect={() => navigate('/admin/overview')}><Icon name="shield" size={16} /><span class="p-punkt-text">{t('Administration')}</span></MenuePunkt>{/if}
      <MenuePunkt onSelect={() => navigate('/invitations')}><Icon name="mail" size={16} /><span class="p-punkt-text">{t('Invitations')}</span></MenuePunkt>
      <MenuePunkt onSelect={() => navigate('/plans')}><Icon name="card" size={16} /><span class="p-punkt-text">{t('Plans')}</span></MenuePunkt>
      <MenuePunkt onSelect={() => navigate('/book-demo')}><Icon name="calendar" size={16} /><span class="p-punkt-text">{t('Book a demo')}</span></MenuePunkt>
      <MenuePunkt onSelect={() => logout()}><Icon name="logout" size={16} /><span class="p-punkt-text">{t('Log out')}</span></MenuePunkt>
      <div class="version">v{APP_VERSION}</div>
    </Menue>
  </DropdownMenu.Root>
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
    width: var(--h-bedien);
    height: var(--h-bedien);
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
  /* Farbmodus: Name über der Segmentschiene, damit „Hell · Dunkel · System“ in voller Breite passt */
  .planDetails.themeRow {
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    gap: 6px;
    padding-block: 8px;
    text-align: start;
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
  .kbd {
    margin-left: auto;
    font: var(--p-gewicht-betont) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--tinte-2);
    border: 1px solid var(--linie);
    border-radius: calc(var(--p-radius-bedien) / 2);
    padding: 2px 4px;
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
