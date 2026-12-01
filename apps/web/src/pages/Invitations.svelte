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
    <h1>{t('Project invitations')}</h1>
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
              {#if p.city}<span class="muted">{p.city}</span>{/if}
              <span>{t('You have been invited as a project {role}', { role: t(String(inv.role?.name ?? inv.roleName ?? 'member').toLowerCase()) })}</span>
              {#if errors[pid]}<span class="field-error">{errors[pid]}</span>{/if}
            </div>
            <div class="actions">
              <Button onclick={() => act(inv, false)} disabled={busy === pid}>{t('Decline')}</Button>
              <Button variant={list.length === 1 ? 'primary' : 'secondary'} loading={busy === pid} onclick={() => act(inv, true)}>{t('Accept invitation')}</Button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </main>
</div>

<style>
  .wrap {
    width: min(52rem, 100% - 2 * clamp(20px, 4vw, 56px));
    margin: 0 auto;
    padding: clamp(40px, 6vw, 72px) 0;
  }
  h1 {
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 24px;
  }
  .loading {
    display: flex;
    gap: 8px;
    align-items: center;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .empty {
    font-size: var(--p-schrift-15);
    color: var(--tinte-2);
  }
  /* Zeilen zwischen Haarlinien statt Karten */
  .list {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--linie-2);
  }
  .invite {
    display: flex;
    gap: 16px;
    align-items: center;
    border-top: 1px solid var(--linie-2);
    padding: 16px 0;
    flex-wrap: wrap;
  }
  .thumb {
    width: 96px;
    height: 64px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--flaeche);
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
    gap: 2px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .info strong {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .info .muted {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .actions {
    display: flex;
    gap: 8px;
  }
</style>
