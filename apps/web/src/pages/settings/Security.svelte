<script lang="ts">
  import { t, tServer } from '../../lib/i18n/index.svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Card from './Section.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import PasswordRequirements from '../../components/ui/PasswordRequirements.svelte';
  import { authApi, userApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { notify, storage } from '../../lib/stores/ui';
  import { user, logout } from '../../lib/stores/session';
  import { formatDate } from '../../lib/util/math';

  const client = useQueryClient();
  const sessions = createQuery({ queryKey: qk.sessions, queryFn: authApi.sessions });

  let changing = $state(false);
  let current = $state('');
  let next = $state('');
  let confirm = $state('');
  let pwError = $state<string | null>(null);
  let pwLoading = $state(false);
  let confirmEndAll = $state(false);
  let confirmDelete = $state(false);

  const providers = $derived(($user?.ssoProviders as string[] | undefined) ?? []);

  async function changePassword(e: Event) {
    e.preventDefault();
    pwError = null;
    if (next.length < 10) return void (pwError = t('Password must contain at least 10 characters'));
    if (next !== confirm) return void (pwError = t('Passwords do not match.'));
    pwLoading = true;
    try {
      await authApi.changePassword(current, next);
      notify.success(t('Your password has been changed.'));
      changing = false;
      current = next = confirm = '';
    } catch (err) {
      pwError = tServer((err as Error).message);
    } finally {
      pwLoading = false;
    }
  }
  async function endSession(id: string) {
    try {
      await authApi.endSession(id);
      client.invalidateQueries({ queryKey: qk.sessions });
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
  async function endAll() {
    try {
      await authApi.endAllSessions();
      confirmEndAll = false;
      await logout();
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
  async function deleteAccount() {
    try {
      await userApi.deleteAccount();
      storage.remove('lastUsedSsoProvider');
      await logout();
    } catch (e) {
      notify.error((e as Error).message);
    }
  }
  function device(ua: string = '') {
    const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : t('Browser');
    const os = /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
    return os ? t('{browser} on {os}', { browser: b, os }) : b;
  }
</script>

<h2 class="h">{t('Password & Security')}</h2>
<div class="stack">
  <Card title={t('Signed in with')}>
    <p class="row"><Icon name="lock" size={16} /> {providers.length ? providers.join(', ') : t('Password')}</p>
  </Card>

  <Card title={t('Change password')}>
    {#if !changing}
      <Button onclick={() => (changing = true)}>{t('Change password')}</Button>
    {:else}
      <form class="pw" onsubmit={changePassword} novalidate>
        <TextInput bind:value={current} passwordToggle label={t('Current password')} autocomplete="current-password" />
        <TextInput bind:value={next} passwordToggle label={t('New password')} autocomplete="new-password" />
        <TextInput bind:value={confirm} passwordToggle label={t('Confirm new password')} autocomplete="new-password" />
        <PasswordRequirements password={next} {confirm} showMatch />
        {#if pwError}<div class="field-error" role="alert">{pwError}</div>{/if}
        <div class="row">
          <Button onclick={() => (changing = false)}>{t('Cancel')}</Button>
          <Button type="submit" variant="primary" loading={pwLoading} disabled={next.length < 10 || next !== confirm || !current}>{t('Save password')}</Button>
        </div>
      </form>
    {/if}
  </Card>

  <Card title={t('Additional sign-in options')}>
    <div class="sso">
      {#each [['google', 'Google'], ['microsoft', 'Microsoft']] as [key, label] (key)}
        <div class="sso-row">
          <span class="row"><Icon name={key} size={18} /> {label}</span>
          {#if providers.includes(key)}
            <Button size="small" onclick={() => authApi.ssoDisconnect(key).then(() => notify.success(t('{provider} disconnected', { provider: label })))}>{t('Disconnect')}</Button>
          {:else}
            <Button size="small" onclick={() => (window.location.href = authApi.ssoAuthorizeUrl(key as 'google' | 'microsoft', 'connect', location.href))}
              >{t('Connect')}</Button
            >
          {/if}
        </div>
      {/each}
    </div>
  </Card>

  <Card title={t('Active sessions')}>
    {#if $sessions.isPending}
      <p class="muted">{t('Loading…')}</p>
    {:else if !($sessions.data ?? []).length}
      <p class="muted">{t('No active sessions found.')}</p>
    {:else}
      <div class="table-wrap">
        <table class="sessions-table">
          <thead><tr><th>{t('Device')}</th><th>{t('Signed in')}</th><th><span class="visually-hidden">{t('Actions')}</span></th></tr></thead>
          <tbody>
            {#each $sessions.data ?? [] as s (s._id)}
              <tr>
                <td>{device(s.userAgent)}{#if s.ip}<br /><span class="muted wert ip">{s.ip}</span>{/if}</td>
                <td class="datum">{formatDate(s.createdAt)}</td>
                <td class="r">
                  {#if s.isCurrent}<span class="current">{t('Current session')}</span>{:else}<Button size="small" onclick={() => endSession(s._id)}>{t('Sign out')}</Button>{/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <div class="end-all"><Button size="small" onclick={() => (confirmEndAll = true)}>{t('End all sessions')}</Button></div>
    {/if}
  </Card>

  <Card title={t('Danger zone')}>
    <p class="muted">{t('Deleting your account removes all your projects and data permanently.')}</p>
    <div class="mt"><Button variant="danger" onclick={() => (confirmDelete = true)}>{t('Delete account')}</Button></div>
  </Card>
</div>

<Modal bind:open={confirmEndAll} title={t('End all sessions')} width="26rem">
  <p>{t('You will be signed out on all devices, including this one.')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmEndAll = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={endAll}>{t('End all sessions')}</Button>
  {/snippet}
</Modal>
<Modal bind:open={confirmDelete} title={t('Delete account')} width="26rem">
  <p>{t('This action cannot be undone. All data will be lost.')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmDelete = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={deleteAccount}>{t('Delete account')}</Button>
  {/snippet}
</Modal>

<style>
  .muted {
    color: var(--tinte-2);
  }
  .h {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 8px;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0;
    max-width: 44rem;
  }
  .row {
    margin: 0;
    font-size: var(--fs-sm);
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .pw {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 24rem;
  }
  .sso {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .sso-row {
    font-size: var(--fs-sm);
    color: var(--tinte);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .table-wrap {
    overflow-x: auto;
  }
  .sessions-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-sm);
  }
  .sessions-table th {
    text-align: left;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    padding: 0 12px 12px 0;
    border-bottom: 1px solid var(--tinte);
  }
  .sessions-table td {
    padding: 8px 12px 8px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte);
  }
  .sessions-table td.wert,
  .sessions-table td.datum,
  .ip {
    font-size: var(--p-schrift-12);
  }
  .r {
    text-align: right;
  }
  .current {
    font-size: var(--fs-xs);
    color: var(--tinte-2);
  }
  .end-all,
  .mt {
    margin-top: 0.75rem;
  }
</style>
