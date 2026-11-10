<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Card from '../../components/ui/Card.svelte';
  import Button from '../../components/ui/Button.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import CopyField from '../../components/ui/CopyField.svelte';
  import { http } from '../../lib/api/http';
  import { notify } from '../../lib/stores/ui';
  import { formatDate } from '../../lib/util/math';

  const client = useQueryClient();
  const keys = createQuery({ queryKey: ['api-keys'], queryFn: () => http.get<any[]>('/api-key') });
  let name = $state('');
  let canWrite = $state(false);
  let created = $state<string | null>(null);

  async function create(e: Event) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const r: any = await http.post('/api-key', { name: name.trim(), canWrite });
      created = r?.key ?? r?.apiKey ?? null;
      name = '';
      client.invalidateQueries({ queryKey: ['api-keys'] });
    } catch (err) {
      notify.error((err as Error).message);
    }
  }
</script>

<h2 class="h">{t('API keys')}</h2>
<div class="stack">
  <Card title={t('Create key')}>
    <form class="f" onsubmit={create}>
      <TextInput bind:value={name} label={t('Name')} maxlength={100} />
      <Checkbox bind:checked={canWrite} label={t('Allow write access')} />
      <Button type="submit" variant="primary">{t('Create key')}</Button>
    </form>
    {#if created}<div class="mt"><p class="muted">{t('Copy this key now – it will not be shown again.')}</p><CopyField value={created} /></div>{/if}
  </Card>
  <Card title={t('Your keys')}>
    {#if !(($keys.data as any[]) ?? []).length}
      <div class="empty-state">{t('No API keys yet.')}</div>
    {:else}
      {#each ($keys.data as any[]) ?? [] as k (k.apiKeyId ?? k._id)}
        <div class="key">
          <span><strong>{k.name}</strong> <code>{k.prefix}…</code></span>
          <span class="muted">{k.lastUsedAt ? t('Last used {date}', { date: formatDate(k.lastUsedAt) }) : t('Never used')}</span>
          <Button size="small" onclick={() => http.del(`/api-key/${k.apiKeyId ?? k._id}`).then(() => client.invalidateQueries({ queryKey: ['api-keys'] }))}>{t('Delete')}</Button>
        </div>
      {/each}
    {/if}
  </Card>
</div>

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 1.5rem;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    max-width: 44rem;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    align-items: flex-start;
  }
  .mt {
    margin-top: 1rem;
  }
  .empty-state {
    border: 1px dashed var(--grey-300);
    border-radius: var(--radius-md);
    padding: 1rem;
    color: var(--grey-400);
  }
  .key {
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: space-between;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--grey-200);
    flex-wrap: wrap;
  }
</style>
