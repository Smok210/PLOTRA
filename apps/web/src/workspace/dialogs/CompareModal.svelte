<script lang="ts">
  // Vollbild-Vergleich (clientseitig, ohne Request-Kosten): Spalten je Szenario mit „Reference“ für Deltas.
  import Modal from '../../components/ui/Modal.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import MiniPlan from '../MiniPlan.svelte';
  import StatTable from '../panels/StatTable.svelte';
  import { evaluationApi } from '../../lib/api/endpoints';
  import { computeScenarioStatistics, statRows } from '../../lib/workspace/statistics';
  import { getWorkspace } from '../../lib/workspace/context';
  import type { Evaluation } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  let { open = $bindable(), ids }: { open: boolean; ids: string[] } = $props();
  const ws = getWorkspace();
  let evals = $state<Evaluation[]>([]);
  let loading = $state(false);
  let reference = $state<string | null>(null);

  $effect(() => {
    if (!open) return;
    loading = true;
    reference = ids[0] ?? null;
    Promise.all(ids.map((id) => (id === ws.evaluationId && ws.evaluation ? Promise.resolve({ ...ws.evaluation, plotraObjects: ws.objects }) : evaluationApi.get(id))))
      .then((l) => (evals = l))
      .finally(() => (loading = false));
  });

  const columns = $derived(evals.map((e) => ({ e, rows: statRows(computeScenarioStatistics(e.plotraObjects ?? [])) })));
  const refRows = $derived(columns.find((c) => c.e._id === reference)?.rows ?? null);
</script>

<Modal bind:open variant="fullscreen" width="min(92vw, {Math.max(2, ids.length) * 37 + 2}rem)" padded={false}>
  <div class="compare-modal">
    {#if loading}
      <div class="center"><Spinner /></div>
    {:else}
      <div class="cols" style:grid-template-columns="repeat({columns.length}, minmax(17rem, 1fr))">
        {#each columns as c (c.e._id)}
          <section class="scenario" class:pinned={reference === c.e._id} class:shows-difference={reference !== c.e._id}>
            <header>
              <a href="/project/{ws.projectId}/scenario/{c.e._id}" onclick={() => (open = false)} class="title">{c.e.name} <Icon name="arrow-up-right" size={14} /></a>
              <button class="ref" class:on={reference === c.e._id} aria-pressed={reference === c.e._id} onclick={() => (reference = c.e._id)}>{t('Reference')}</button>
            </header>
            <div class="img"><MiniPlan objects={c.e.plotraObjects ?? []} label={t('Plan of {name}', { name: c.e.name })} /></div>
            <StatTable title={t('Areas')} info={t('Differences are shown relative to the reference scenario.')} rows={c.rows.areas} reference={reference === c.e._id ? null : refRows?.areas} />
            <StatTable title={t('Ratios')} rows={c.rows.ratios} reference={reference === c.e._id ? null : refRows?.ratios} />
            <StatTable title={t('Quantities')} rows={c.rows.quantities} reference={reference === c.e._id ? null : refRows?.quantities} />
          </section>
        {/each}
      </div>
    {/if}
    <div class="close"><IconButton icon="x" label={t('Close comparison')} onclick={() => (open = false)} /></div>
  </div>
</Modal>

<style>
  .compare-modal {
    position: relative;
  }
  .center {
    padding: 4rem;
    display: flex;
    justify-content: center;
  }
  .cols {
    display: grid;
    overflow-x: auto;
  }
  .scenario {
    padding: 1.25rem 1.5rem;
    border-right: 1px solid var(--grey-200);
    min-width: 0;
  }
  .scenario:last-child {
    border-right: none;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: var(--compare-header-height, 3rem);
    gap: 0.5rem;
    padding-right: 2rem;
  }
  .scenario:not(:last-child) header {
    padding-right: 0;
  }
  .title {
    font-size: var(--fs-lg);
    font-weight: 600;
    color: var(--grey-700);
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ref {
    font-size: var(--fs-2xs);
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-sm);
    padding: 3px 8px;
    flex-shrink: 0;
  }
  .ref.on {
    background: var(--green-600);
    color: var(--green-50);
    border-color: var(--green-600);
  }
  .img {
    margin: 0.5rem 0 1rem;
    max-width: 22rem;
  }
  .close {
    position: absolute;
    right: 0.75rem;
    top: 0.75rem;
  }
</style>
