<script lang="ts">
  // /shared/project?token=… – öffentliche Nur-Lese-Ansicht. Eingeloggte Mitglieder → normaler Editor.
  import { onMount } from 'svelte';
  import ReadOnlyScene from '../workspace/ReadOnlyScene.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import Select from '../components/ui/Select.svelte';
  import Button from '../components/ui/Button.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import { WorkspaceStore } from '../lib/workspace/store.svelte';
  import { shareApi } from '../lib/api/endpoints';
  import { query, navigate } from '../lib/router';
  import { authStatus, user } from '../lib/stores/session';
  import { storage } from '../lib/stores/ui';
  import { t } from '../lib/i18n/index.svelte';
  import { variantName } from '../lib/workspace/variants';

  const token = $query.get('token') ?? '';
  let ws = $state<WorkspaceStore | null>(null);
  let status = $state<'loading' | 'ready' | 'unavailable'>('loading');
  let evaluations = $state<{ _id: string; name: string }[]>([]);
  let evalId = $state<string | null>(null);

  async function loadEval(id: string) {
    if (!ws) return;
    ws.loading = true;
    try {
      const ev = await shareApi.sharedEvaluation(id, token);
      ws.evaluationId = id;
      ws.applyEvaluation(ev);
    } finally {
      ws.loading = false;
    }
  }

  onMount(async () => {
    if (!token) {
      status = 'unavailable';
      return;
    }
    try {
      const res: any = await shareApi.sharedProject(token);
      const project = res.project ?? res;
      // Eingeloggtes Mitglied → Editor
      if ($authStatus === 'authenticated' && project?.creator?.userId && project.creator.userId === $user?._id) {
        navigate(`/project/${project._id}`, { replace: true });
        return;
      }
      storage.set('plotra-shared-access', { token, projectId: project._id }, 'session');
      evaluations = res.evaluations ?? [];
      evalId = res.evaluationId ?? evaluations[0]?._id ?? null;
      const store = new WorkspaceStore(project._id, evalId ?? '');
      store.readOnly = true;
      store.shareToken = token;
      store.project = project;
      ws = store;
      if (evalId) await loadEval(evalId);
      status = 'ready';
    } catch {
      status = 'unavailable';
    }
  });
</script>

{#if status === 'loading'}
  <div class="center"><Spinner size={32} /></div>
{:else if status === 'unavailable' || !ws}
  <main class="center">
    <Wordmark />
    <h3>{t('This link is no longer available')}</h3>
    <p class="muted">{t('The link may have expired or been revoked. Ask the person who shared it with you for a new one.')}</p>
    <Button href="/login">{t('Go to PLOTRA')}</Button>
  </main>
{:else}
  <ReadOnlyScene {ws}>
    {#snippet header()}
      <header class="bar">
        <Wordmark href="/login" />
        <span class="name">{ws?.project?.name}</span>
        {#if evaluations.length > 1}
          <Select
            size="small"
            ariaLabel={t('Scenario')}
            bind:value={evalId}
            onchange={(v) => v && loadEval(v)}
            options={evaluations.map((e) => ({ value: e._id, label: variantName(e.name) }))}
          />
        {:else}
          <span class="muted">{variantName(ws?.evaluation?.name)}</span>
        {/if}
        <span class="view-only">{t('View only')}</span>
        <span class="spacer"></span>
        <Button size="small" variant="primary" href="/signup">{t('Try PLOTRA')}</Button>
      </header>
    {/snippet}
  </ReadOnlyScene>
{/if}

<style>
  .view-only {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    white-space: nowrap;
  }
  .center {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    text-align: center;
    padding: 16px;
    max-width: 32rem;
    margin: 0 auto;
  }
  .bar {
    height: var(--topbar-height);
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0 1rem;
    border-bottom: 1px solid var(--grey-200);
    min-width: 0;
  }
  .name {
    font-size: var(--fs-sm);
    color: var(--grey-700);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .spacer {
    flex: 1;
  }
</style>
