<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Button from '../../components/ui/Button.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import CopyField from '../../components/ui/CopyField.svelte';
  import { shareApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { notify } from '../../lib/stores/ui';
  import { formatDate } from '../../lib/util/math';
  import type { ShareLink } from '../../lib/types';

  const client = useQueryClient();
  const links = createQuery({ queryKey: qk.shareLinks, queryFn: shareApi.list });
  let toRevoke = $state<ShareLink | null>(null);
  let busy = $state(false);

  async function revoke() {
    if (!toRevoke) return;
    busy = true;
    try {
      await shareApi.revoke(toRevoke.shareLinkId ?? (toRevoke as any)._id);
      notify.success(t('Link revoked'));
      toRevoke = null;
      client.invalidateQueries({ queryKey: qk.shareLinks });
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      busy = false;
    }
  }
</script>

<h2 class="h">{t('Shared links')}</h2>
<p class="sub">{t('Links that give view-only access to a project without needing a PLOTRA account. Revoking a link stops it from working immediately.')}</p>

{#if $links.isPending}
  <div class="skeleton-box" style="height: 6rem; max-width: 48rem"></div>
{:else if !($links.data ?? []).length}
  <p class="empty">{t('You have no active shared links')}</p>
{:else}
  <ul class="list">
    {#each $links.data ?? [] as l (l.shareLinkId ?? (l as any)._id)}
      <li class="item">
        <div class="thumb">{#if l.projectThumbnail}<img src={l.projectThumbnail} alt="" />{/if}</div>
        <div class="info">
          <strong>{l.projectName ?? t('Project')}</strong>
          <span class="muted">{t('Created {date}', { date: formatDate(l.createdAt) })} · {l.expiresAt ? t('Expires {date}', { date: formatDate(l.expiresAt) }) : t('Never expires')}</span>
          <CopyField value={l.url} label={t('Share link')} />
        </div>
        <Button size="small" variant="secondary" onclick={() => (toRevoke = l)}>{t('Revoke')}</Button>
      </li>
    {/each}
  </ul>
{/if}

<Modal open={!!toRevoke} onclose={() => (toRevoke = null)} title={t('Revoke link')} width="26rem">
  <p>{t('Anyone using this link will lose access immediately.')}</p>
  {#snippet footer()}
    <Button onclick={() => (toRevoke = null)}>{t('Cancel')}</Button>
    <Button variant="danger" loading={busy} onclick={revoke}>{t('Revoke link')}</Button>
  {/snippet}
</Modal>

<style>
  .h {
    font-size: var(--fs-xl);
  }
  .sub {
    color: var(--grey-400);
    margin: 0.5rem 0 1.5rem;
    max-width: 44rem;
  }
  .empty {
    color: var(--grey-400);
    font-style: italic;
  }
  .list {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 48rem;
  }
  .item {
    display: flex;
    gap: 1rem;
    align-items: center;
    border: 2px solid var(--grey-200);
    border-radius: var(--radius-lg);
    padding: 0.75rem;
    flex-wrap: wrap;
  }
  .thumb {
    width: 80px;
    height: 56px;
    background: var(--grey-100);
    border-radius: var(--radius-sm);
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
    gap: 0.3rem;
    font-size: var(--fs-sm);
  }
  .muted {
    font-size: var(--fs-xs);
  }
</style>
