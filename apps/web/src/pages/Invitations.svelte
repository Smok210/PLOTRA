<script lang="ts">
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { notify } from '../lib/stores/ui';
  import { navigate } from '../lib/router';
  import { staticMapUrl } from '../lib/util/mapbox';
  import { t, tServer } from '../lib/i18n/index.svelte';

  let { params = {} }: { params?: Record<string, string> } = $props();
  const client = useQueryClient();
  const invites = createQuery({ queryKey: qk.invitations, queryFn: projectApi.invitations });
  let busy = $state<string | null>(null);
  let errors = $state<Record<string, string>>({});

  const list = $derived.by(() => {
    const l: any[] = Array.isArray($invites.data) ? $invites.data : [];
    return params.projectId ? l.filter((i) => (i.projectId ?? i.project?._id) === params.projectId) : l;
  });

  async function act(inv: any, accept: boolean) {
    const pid = inv.projectId ?? inv.project?._id;
    busy = pid;
    try {
      if (accept) await projectApi.acceptInvite(pid);
      else await projectApi.declineInvite(pid);
      await client.invalidateQueries({ queryKey: qk.invitations });
      await client.invalidateQueries({ queryKey: qk.projects });
      if (accept) {
        notify.success(t('Invitation accepted'));
        navigate(`/project/${pid}`);
      }
    } catch (e) {
      errors = { ...errors, [pid]: tServer((e as Error).message) };
    } finally {
      busy = null;
    }
  }
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <h3>{t('Project invitations')}</h3>
    {#if $invites.isPending}
      <p class="loading"><Spinner size={18} /> {t('Loading project invitations')}</p>
    {:else if !list.length}
      <p class="empty">{t("You don't have any project invitations at the moment.")}</p>
    {:else}
      <ul class="list">
        {#each list as inv (inv._id ?? inv.projectId)}
          {@const p = inv.project ?? inv}
          {@const pid = inv.projectId ?? inv.project?._id}
          <li class="invite">
            <div class="thumb">{#if p.thumbnail || staticMapUrl(p.contextBounds)}<img src={p.thumbnail || staticMapUrl(p.contextBounds)} alt="" />{/if}</div>
            <div class="info">
              <strong>{p.projectName ?? p.name ?? t('Project')}</strong>
              <span class="muted">{p.city ?? ''}</span>
              <span>{t('You have been invited as a project {role}', { role: t(String(inv.role?.name ?? inv.roleName ?? 'member').toLowerCase()) })}</span>
              {#if errors[pid]}<span class="field-error">{errors[pid]}</span>{/if}
            </div>
            <div class="actions">
              <Button onclick={() => act(inv, false)} disabled={busy === pid}>{t('Decline')}</Button>
              <Button variant="primary" loading={busy === pid} onclick={() => act(inv, true)}>{t('Accept invitation')}</Button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </main>
</div>

<style>
  .wrap {
    max-width: 52rem;
    margin: 0 auto;
    padding: 3rem 16px;
  }
  h3 {
    margin-bottom: 1.5rem;
  }
  .loading {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .empty {
    color: var(--grey-500);
    font-style: italic;
  }
  .list {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .invite {
    display: flex;
    gap: 1rem;
    align-items: center;
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-lg);
    padding: 0.75rem;
    flex-wrap: wrap;
  }
  .thumb {
    width: 96px;
    height: 64px;
    border-radius: var(--radius-sm);
    background: var(--grey-100);
    overflow: hidden;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .info {
    flex: 1;
    min-width: 12rem;
    display: flex;
    flex-direction: column;
    font-size: var(--fs-sm);
  }
  .actions {
    display: flex;
    gap: 0.5rem;
  }
</style>
