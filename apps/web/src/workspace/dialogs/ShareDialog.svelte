<script lang="ts">
  // Projekt teilen: Einladung (E-Mail + Rolle) mit SICHTBARER Validierung, Share-Link mit Ablauf.
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Avatar from '../../components/ui/Avatar.svelte';
  import CopyField from '../../components/ui/CopyField.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Menue from '../../components/ui/Menue.svelte';
  import MenuePunkt from '../../components/ui/MenuePunkt.svelte';
  import { DropdownMenu } from 'bits-ui';
  import type { ProjectMember } from '../../lib/types';
  import { projectApi, shareApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { isEmail } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { user } from '../../lib/stores/session';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { open = $bindable() }: { open: boolean } = $props();
  const ws = getWorkspace();
  const client = useQueryClient();
  const roles = createQuery({ queryKey: qk.roles, queryFn: projectApi.availableRoles });
  const members = createQuery({ queryKey: qk.members(ws.projectId), queryFn: () => projectApi.members(ws.projectId) });

  let email = $state('');
  let roleId = $state<string | null>(null);
  let error = $state<string | null>(null);
  let sending = $state(false);
  let expiry = $state<number | null>(30);
  let link = $state<string | null>(null);
  let creating = $state(false);

  $effect(() => {
    const r = $roles.data;
    if (r?.length && !roleId) roleId = r.find((x) => x.name === 'Viewer')?._id ?? r[0]._id;
  });

  const INVITE_ERRORS = (): Record<string, string> => ({
    USER_DOES_NOT_EXIST: t('This person does not have a PLOTRA account yet. Use “Invite to PLOTRA” on the home page.'),
    USER_ALREADY_MEMBER: t('This person is already a member of the project.'),
    USER_ALREADY_INVITED: t('This person has already been invited.'),
    USER_IS_MYSELF: t('You cannot invite yourself.'),
    NO_PERMISSION_TO_INVITE_AS_ROLE: t('You are not allowed to invite with this role.')
  });

  async function invite(e: Event) {
    e.preventDefault();
    error = null;
    const addr = email.trim().toLowerCase();
    if (!addr) return void (error = t('Please enter an email address.'));
    if (!isEmail(addr)) return void (error = t('Please enter a valid email.'));
    if (addr === $user?.email?.toLowerCase()) return void (error = t('You cannot invite yourself.'));
    if (!roleId) return void (error = t('Please choose a role.'));
    sending = true;
    try {
      await projectApi.invite(ws.projectId, addr, roleId);
      notify.success(t('Invitation sent to {email}', { email: addr }));
      email = '';
      client.invalidateQueries({ queryKey: qk.members(ws.projectId) });
    } catch (err) {
      const body = (err as any).body ?? {};
      const code = String(body.code ?? body.errorCode ?? (err as Error).message);
      error = INVITE_ERRORS()[code] ?? tServer((err as Error).message);
    } finally {
      sending = false;
    }
  }

  // Mitglieder verwalten (02.12.2026): Rolle ändern und entfernen über die vorhandene API, nur mit Recht „Mitglieder ändern“;
  // der Eigentümer und man selbst bleiben ohne Menü (die API lehnt beides ab)
  const canManage = $derived(!!ws.project?.userPermissions?.includes('UPDATE:PROJECT:MEMBERS'));
  const manageable = (m: ProjectMember) => canManage && m.role?.name !== 'Owner' && m.email?.toLowerCase() !== $user?.email?.toLowerCase();
  let memberBusy = $state<string | null>(null);
  async function changeRole(m: ProjectMember, id: string) {
    if (m.role?._id === id) return;
    memberBusy = m._id;
    try {
      await projectApi.updateMemberRole(ws.projectId, m._id, id);
      await client.invalidateQueries({ queryKey: qk.members(ws.projectId) });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      memberBusy = null;
    }
  }
  async function removeMember(m: ProjectMember) {
    memberBusy = m._id;
    try {
      await projectApi.removeMember(ws.projectId, m._id);
      notify.success(t('{name} removed from the project', { name: [m.firstName, m.lastName].filter(Boolean).join(' ') || m.email || '' }));
      await client.invalidateQueries({ queryKey: qk.members(ws.projectId) });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      memberBusy = null;
    }
  }

  // one sentence with the link as {link} placeholder (word order differs per language)
  const manageHint = $derived(t('You can find and revoke your shared links at any time under {link}').split('{link}'));

  async function createLink() {
    creating = true;
    try {
      const res = await shareApi.create(ws.projectId, expiry, ws.evaluationId);
      link = res.url;
      notify.success(t('Link created'));
      client.invalidateQueries({ queryKey: qk.shareLinks });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    } finally {
      creating = false;
    }
  }
</script>

<Modal bind:open title={t('Share project')} width="30rem">
  <form class="inviteMemberContainer" onsubmit={invite} novalidate>
    <div class="invite-row">
      <input
        class="control"
        class:error={!!error}
        type="email"
        placeholder="contact@email.com"
        aria-label={t('Email address')}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? 'invite-error' : undefined}
        bind:value={email}
        oninput={() => (error = null)}
      />
      <Select
        ariaLabel={t('Role')}
        bind:value={roleId}
        options={(($roles.data ?? []) as { _id: string; name: string }[]).map((r) => ({ value: r._id, label: t(r.name) }))}
      />
      <!-- Hauptaktion des Dialogs (02.12.2026): Einladen; Schließen über das X oben, kein zweiter Knopf unten -->
      <Button type="submit" variant="primary" loading={sending}>{t('Send invite')}</Button>
    </div>
    {#if error}<p id="invite-error" class="field-error" role="alert">{error}</p>{/if}
  </form>

  <ul class="members">
    {#each ($members.data ?? []) as m (m._id)}
      <li>
        <Avatar name={m.firstName} email={m.email} />
        <span class="who"><strong>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</strong><span class="muted">{m.email ?? ''}</span></span>
        <span class="role">{m.isPending ? t('Pending') : m.role?.name ? t(m.role.name) : ''}</span>
        {#if manageable(m)}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              {#snippet child({ props })}
                <IconButton {...props} size="small" icon="more" label={t('Member options')} hasMenu disabled={memberBusy === m._id} />
              {/snippet}
            </DropdownMenu.Trigger>
            <Menue align="end" breite="240px" ariaLabel={t('Member options')}>
              {#if !m.isPending}
                <div class="p-gruppe-titel">{t('Role')}</div>
                {#each (($roles.data ?? []) as { _id: string; name: string }[]) as r (r._id)}
                  <MenuePunkt checked={m.role?._id === r._id} onSelect={() => void changeRole(m, r._id)}><span class="p-punkt-text">{t(r.name)}</span></MenuePunkt>
                {/each}
                <DropdownMenu.Separator class="p-trenner" />
              {/if}
              <MenuePunkt onSelect={() => void removeMember(m)}><Icon name="trash" size={16} /><span class="p-punkt-text">{m.isPending ? t('Withdraw invitation') : t('Remove from project')}</span></MenuePunkt>
            </Menue>
          </DropdownMenu.Root>
        {/if}
      </li>
    {/each}
  </ul>

  <div class="createLinkContainer">
    <h6>{t('Share with a link')}</h6>
    <p class="muted">{t('Anyone with the link can view this project. They cannot make changes.')}</p>
    <div class="link-row">
      <Select
        ariaLabel={t('Link expiry')}
        stretch
        bind:value={expiry}
        options={[
          { value: 7, label: t('Expires in {n} days', { n: 7 }) },
          { value: 30, label: t('Expires in {n} days', { n: 30 }) },
          { value: 90, label: t('Expires in {n} days', { n: 90 }) },
          { value: null, label: t('Never expires') }
        ]}
      />
      <Button loading={creating} onclick={createLink}>{t('Create link')}</Button>
    </div>
    {#if link}
      <CopyField value={link} label={t('Share link')} />
      <p class="manageHint">{manageHint[0]}<a href="/settings/shared-links">{t('Settings → Shared links')}</a>{manageHint[1] ?? ''}</p>
    {/if}
  </div>
</Modal>

<style>
  .invite-row {
    display: flex;
    gap: 8px;
  }
  .invite-row .control {
    flex: 1;
    min-width: 0;
    height: var(--h-gross); /* 02.12.2026: 40 wie Rolle und Knopf daneben, vorher 44 */
    min-height: 0;
  }
  /* Mitglieder als Zeilen zwischen Haarlinien */
  .members {
    list-style: none;
    padding: 0 0 24px;
    margin: 24px 0;
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--linie-2);
  }
  .members li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 0;
  }
  .members li + li {
    border-top: 1px solid var(--linie-2);
  }
  .who {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    min-width: 0;
  }
  .who strong {
    font-weight: var(--p-gewicht-betont);
  }
  /* lange E-Mail-Adressen brechen um statt abgeschnitten zu werden (02.12.2026) */
  .who .muted,
  .who strong {
    overflow-wrap: anywhere;
  }
  .who .muted {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .role {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .createLinkContainer {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .createLinkContainer > .muted {
    margin: 0;
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
  h6 {
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
    margin: 0;
  }
  .link-row {
    display: flex;
    gap: 8px;
  }
  .manageHint {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .manageHint a {
    color: var(--v-500);
    font-weight: var(--p-gewicht-betont);
    text-decoration: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .manageHint a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  @media (max-width: 480px) {
    .invite-row,
    .link-row {
      flex-direction: column;
    }
  }
</style>
