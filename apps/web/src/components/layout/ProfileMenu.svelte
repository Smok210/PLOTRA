<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import LanguageSelect from '../../lib/i18n/LanguageSelect.svelte';
  import Avatar from '../ui/Avatar.svelte';
  import Icon from '../ui/Icon.svelte';
  import { user, displayName, planType, logout } from '../../lib/stores/session';
  import { clickOutside } from '../../lib/actions/tooltip';
  import { APP_VERSION } from '../../lib/config';

  let open = $state(false);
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
    <div class="dropdownMenu" role="menu">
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
      <a role="menuitem" href="/settings/account" onclick={() => (open = false)}><Icon name="settings" size={16} /> {t('Settings')}</a>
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
  .clickable {
    border-radius: 50%;
    outline: 2px solid transparent;
    display: flex;
    transition: outline-color var(--transition-control);
  }
  .clickable:hover {
    outline: 2px solid var(--grey-300);
  }
  .dropdownMenu {
    position: absolute;
    right: 0;
    top: calc(100% + 8px);
    width: 16rem;
    max-width: calc(100vw - 24px);
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    border: 1px solid var(--grey-200);
    padding: 0.5rem;
    z-index: var(--z-modal);
    display: flex;
    flex-direction: column;
    animation: menu-in 160ms ease-out;
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dropdownMenu {
      animation: none;
    }
  }
  .userDetails {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 0.5rem;
  }
  .who {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: var(--fs-sm);
    color: var(--grey-700);
  }
  .email {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .planDetails {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0.5rem;
    margin: 0.25rem 0;
    border-top: 1px solid var(--grey-200);
    font-size: var(--fs-xs);
    color: var(--grey-600);
  }
  .planDetails + .planDetails {
    margin-top: 0;
  }
  .planDetails + [role='menuitem'] {
    margin-top: 0.25rem;
    border-top: 1px solid var(--grey-200);
    border-radius: 0;
  }
  [role='menuitem'] {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.55rem 0.5rem;
    border-radius: var(--radius-sm);
    font-size: var(--fs-sm);
    color: var(--grey-600);
    text-decoration: none;
    text-align: left;
  }
  [role='menuitem']:hover,
  [role='menuitem']:focus-visible {
    background: var(--grey-100);
  }
  .plan-name {
    font-weight: 600;
    color: var(--grey-700);
  }
  .version {
    font-size: var(--ui-fs-1);
    color: var(--grey-500);
    padding: 0.25rem 0.5rem 0;
  }
</style>
