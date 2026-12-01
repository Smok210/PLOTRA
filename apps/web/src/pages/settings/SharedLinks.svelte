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
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
  }
  .sub {
    color: var(--tinte-2);
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-text);
    margin: 10px 0 24px;
    max-width: 34em;
  }
  .empty {
    color: var(--tinte-2);
    font-size: var(--fs-sm);
  }
  .list {
    list-style: none;
    padding: 0;
    margin: 0;
    max-width: 48rem;
    border-bottom: 1px solid var(--linie-2);
  }
  .item {
    display: flex;
    gap: 1rem;
    align-items: flex-start;
    border-top: 1px solid var(--linie-2);
    padding: 1rem 0;
    flex-wrap: wrap;
  }
  .thumb {
    width: 72px;
    height: 48px;
    background: var(--hover);
    border: 1px solid var(--linie-2);
    border-radius: var(--r-kasten);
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
    color: var(--tinte-2);
  }
</style>
