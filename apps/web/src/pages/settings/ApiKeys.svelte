<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Card from './Section.svelte';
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
          <span class="muted used">{k.lastUsedAt ? t('Last used {date}', { date: formatDate(k.lastUsedAt) }) : t('Never used')}</span>
          <Button size="small" onclick={() => http.del(`/api-key/${k.apiKeyId ?? k._id}`).then(() => client.invalidateQueries({ queryKey: ['api-keys'] }))}>{t('Delete')}</Button>
        </div>
      {/each}
    {/if}
  </Card>
</div>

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
    font-size: var(--fs-sm);
    color: var(--tinte-2);
  }
  .key code {
    padding: 1px 6px;
    border-radius: calc(var(--p-radius-bedien) / 2);
    background: var(--salbei);
    color: var(--tinte);
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
  }
  .key strong {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .used {
    font-size: var(--p-schrift-12);
  }
  .key {
    font-size: var(--p-schrift-13);
    display: flex;
    gap: 1rem;
    align-items: center;
    justify-content: space-between;
    padding: 10px 0;
    border-bottom: 1px solid var(--linie-2);
    flex-wrap: wrap;
  }
</style>
