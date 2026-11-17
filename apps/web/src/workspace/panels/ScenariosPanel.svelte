<script lang="ts">
  // Varianten (intern: evaluations/scenarios), im ersten Ablauf-Schritt: Liste mit Vorschaubild (Mini-Grundriss) und BGF/NUF/WE
  // für jede Variante, „Weitere Variante“ (übernimmt Grundstück und generative Zonen), Kopie, Sortierung,
  // Vergleich (alle oder Auswahl), Mehrfachauswahl → Löschen, Favorit.
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import PanelHeader from './PanelHeader.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import MiniPlan from '../MiniPlan.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { evaluationApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { navigate } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';
  import { formatNumber } from '../../lib/util/math';
  import { computeScenarioStatistics } from '../../lib/workspace/statistics';
  import { variantName } from '../../lib/workspace/variants';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { Evaluation, PlotraObject } from '../../lib/types';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { onCompare }: { onCompare: (ids: string[]) => void } = $props();
  const ws = getWorkspace();
  const client = useQueryClient();
  // Übersicht mit Objekten aller Varianten: Vorschaubild und Kennzahlen auch für die nicht geöffneten
  // (die Liste /evaluation/list liefert keine Objekte, img_url wird nie gesetzt → vorher nur die aktive mit Bild).
  // staleTime 0: nach dem Wechsel der Variante den zuletzt bearbeiteten Stand der vorigen neu holen.
  const list = createQuery({ queryKey: qk.evaluationOverview(ws.projectId), queryFn: () => evaluationApi.overview(ws.projectId), staleTime: 0 });

  let sort = $state<'name' | 'createdAt' | 'updatedAt'>('name');
  let asc = $state(true);
  let selected = $state<string[]>([]);
  let copying = $state(false);
  let creating = $state(false);
  let confirmDelete = $state(false);

  const items = $derived.by(() => {
    const l = [...((($list.data as Evaluation[]) ?? []) as Evaluation[])];
    const dir = asc ? 1 : -1;
    l.sort((a, b) => (sort === 'name' ? dir * a.name.localeCompare(b.name, undefined, { numeric: true }) : dir * (new Date(a[sort] ?? 0).getTime() - new Date(b[sort] ?? 0).getTime())));
    return l;
  });

  /** Objekte je Variante: die geöffnete live aus dem Arbeitsbereich, die übrigen aus der Übersicht */
  const objectsOf = (e: Evaluation): PlotraObject[] | undefined => (e._id === ws.evaluationId ? ws.objects : e.plotraObjects);
  // Kennzahlen wie im Vergleich und im Kennzahlen-Panel aus der Geometrie (gespeicherte Statistik nur als Rückfall)
  const computed = $derived(
    new Map(
      items
        .filter((e) => e._id !== ws.evaluationId && Array.isArray(e.plotraObjects))
        .map((e) => [e._id, computeScenarioStatistics(e.plotraObjects, Number(e.config?.blockPlanConfig?.outerWallThickness ?? 0.5))])
    )
  );

  function stat(e: Evaluation, name: string): number | undefined {
    // nicht geöffnete Variante: die beim Speichern aus der vollen Geometrie berechneten Kennzahlen zuerst
    const saved = e._id !== ws.evaluationId ? ((e as { statisticsRaw?: any }).statisticsRaw ?? null) : null;
    if (saved?.areas && saved?.quantities) {
      if (name === 'GFA') return saved.areas.grossFloorArea;
      if (name === 'NIA') return saved.areas.netInternalArea;
      if (name === 'NUMBER_OF_APTS') return saved.quantities.numberOfUnits;
    }
    const live = e._id === ws.evaluationId ? ws.stats : computed.get(e._id);
    if (live) {
      if (name === 'GFA') return live.areas.grossFloorArea;
      if (name === 'NIA') return live.areas.netInternalArea;
      if (name === 'NUMBER_OF_APTS') return live.quantities.numberOfUnits;
    }
    const s = e.statistics as any;
    if (Array.isArray(s)) return s.find((x: any) => x.name === name)?.value;
    if (s?.areas) return name === 'GFA' ? s.areas.grossFloorArea : name === 'NIA' ? s.areas.netInternalArea : s.quantities?.numberOfUnits;
    return undefined;
  }

  async function createVariant() {
    creating = true;
    const res = await ws.createVariant();
    creating = false;
    if (res?._id) {
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      notify.success(t('{name} created', { name: variantName(res.name) }));
      navigate(`/project/${ws.projectId}/scenario/${res._id}`);
    }
  }

  async function copy() {
    copying = true;
    const res = await ws.duplicate();
    copying = false;
    if (res?._id) {
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      notify.success(t('{name} created', { name: variantName(res.name) }));
      navigate(`/project/${ws.projectId}/scenario/${res._id}`);
    }
  }

  async function favourite(e: Evaluation) {
    try {
      if (e.favouriteId) await evaluationApi.unfavourite(e.favouriteId);
      else await evaluationApi.favourite(e._id);
      client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
    } catch (err) {
      notify.error(tServer((err as Error).message));
    }
  }

  async function removeSelected() {
    try {
      const ids = [...selected];
      if (ids.length === items.length) return void notify.error(t('A project needs at least one scenario.'));
      await evaluationApi.removeMany(ws.projectId, ids).catch(async () => {
        for (const id of ids) await evaluationApi.remove(id);
      });
      selected = [];
      confirmDelete = false;
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      if (ids.includes(ws.evaluationId)) navigate(`/project/${ws.projectId}`);
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }

  function open(e: Evaluation) {
    if (e._id !== ws.evaluationId) navigate(`/project/${ws.projectId}/scenario/${e._id}`);
  }
</script>

<PanelHeader title={t('Scenarios')} />
<div class="scenario-list-controls">
  <div class="actions">
    <span class="grow wide" use:tooltip={t('New scenario with the same site and generative zones – for comparable results')}>
      <Button variant="primary" size="small" icon="plus" stretch loading={creating} disabled={ws.readOnly} onclick={createVariant}>{t('New scenario')}</Button>
    </span>
    <span class="grow" use:tooltip={t('Create copy of current scenario')}>
      <Button size="small" icon="copy" stretch loading={copying} disabled={ws.readOnly} onclick={copy}>{t('Copy')}</Button>
    </span>
  </div>
  <!-- eine Zeile: Vergleichen links, Sortierung rechts (17.11.) -->
  <div class="sort-row">
    <span use:tooltip={items.length < 2 ? t('Create at least a second scenario to compare.') : selected.length >= 2 ? t('Compare selected scenarios') : t('Compare all scenarios')}>
      <Button size="small" variant="ghost" icon="step-compare" disabled={items.length < 2} onclick={() => onCompare(selected.length >= 2 ? selected : items.map((e) => e._id))}>
        {t('Compare')}
      </Button>
    </span>
    <span class="spacer"></span>
    <Select
      size="small"
      ariaLabel={t('Sort scenarios by')}
      bind:value={sort}
      options={[
        { value: 'name', label: t('Name') },
        { value: 'createdAt', label: t('Created') },
        { value: 'updatedAt', label: t('Last edited') }
      ]}
    />
    <IconButton shape="square" size="small" icon={asc ? 'sort-asc' : 'sort-desc'} label={asc ? t('Sort ascending') : t('Sort descending')} onclick={() => (asc = !asc)} />
  </div>
  {#if selected.length}
    <div class="selection-toolbar">
      <span>{t('{n} selected', { n: selected.length })}</span>
      <span class="sep">·</span>
      <button class="link" disabled={selected.length < 2} onclick={() => onCompare(selected)}>{t('Compare')}</button>
      <span class="sep">·</span>
      <IconButton size="small" icon="trash" label={t('Delete selected scenarios')} disabled={ws.readOnly} onclick={() => (confirmDelete = true)} />
    </div>
  {/if}
</div>

{#if $list.isPending}
  <div class="skeleton-box" style="height: 7rem"></div>
{:else if !items.length}
  <p class="empty">{t('There are no scenarios.')}</p>
{:else}
  <ul class="cards">
    {#each items as e (e._id)}
      <li class="scenario-card" class:active={e._id === ws.evaluationId} class:highlighted={selected.includes(e._id)}>
        <div class="select-chip">
          <Checkbox
            ariaLabel={t('Select {name}', { name: variantName(e.name) })}
            checked={selected.includes(e._id)}
            onchange={(v) => (selected = v ? [...selected, e._id] : selected.filter((x) => x !== e._id))}
          />
        </div>
        <button class="body" onclick={() => open(e)} aria-current={e._id === ws.evaluationId ? 'true' : undefined}>
          <span class="thumb">
            {#if objectsOf(e)}<MiniPlan objects={objectsOf(e) ?? []} label={t('Plan of {name}', { name: variantName(e.name) })} />
            {:else if e.imgUrl && e.imgUrl !== 'no-thumbnail'}<img src={e.imgUrl} alt="" />
            {:else}<span class="ph"></span>{/if}
          </span>
          <span class="info">
            <strong class="name">{variantName(e._id === ws.evaluationId ? (ws.evaluation?.name ?? e.name) : e.name)}</strong>
            <span class="param-grid">
              <span>{t('GFA')}</span><span>{formatNumber(stat(e, 'GFA') ?? 0, -1)}</span>
              <span>{t('NIA')}</span><span>{formatNumber(stat(e, 'NIA') ?? 0, -1)}</span>
              <span>{t('Units')}</span><span>{formatNumber(stat(e, 'NUMBER_OF_APTS') ?? 0, 0)}</span>
            </span>
          </span>
        </button>
        <button class="favourite-chip" class:on={!!e.favouriteId} aria-pressed={!!e.favouriteId} aria-label={e.favouriteId ? t('Remove from favourites') : t('Add to favourites')} onclick={() => favourite(e)}>
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20z" /></svg>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<Modal bind:open={confirmDelete} title={t('Delete scenarios')} width="26rem">
  <p>{t('Delete {n} scenario(s)? This action cannot be undone.', { n: selected.length })}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmDelete = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={removeSelected}>{t('Delete')}</Button>
  {/snippet}
</Modal>

<style>
  .scenario-list-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 16px;
  }
  .actions,
  .sort-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .actions {
    gap: 8px;
  }
  .spacer {
    flex: 1;
  }
  .actions > :global(*),
  .grow {
    flex: 1;
    display: flex;
  }
  .grow.wide {
    flex: 1.6;
  }
  .selection-toolbar {
    display: flex;
    align-items: center;
    gap: 6px;
    background: var(--ui-accent-soft);
    border-radius: var(--ui-r-sm);
    padding: 2px 4px 2px 8px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text);
  }
  .sep {
    color: var(--grey-400);
  }
  .link {
    color: var(--ui-accent-ink);
    font-weight: 600;
  }
  .link:disabled {
    color: var(--grey-400);
    cursor: not-allowed;
  }
  .empty {
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  .cards {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  /* aktive Variante = Auswahl (Violett), markierte = zarte Fläche; Grünblau bleibt dem Hauptknopf */
  .scenario-card {
    position: relative;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    transition: border-color var(--ui-fast) var(--ui-ease);
  }
  .scenario-card:hover {
    border-color: var(--ui-line-strong);
  }
  .scenario-card.active {
    border-color: var(--ui-select);
  }
  .scenario-card.highlighted {
    background: var(--ui-accent-soft);
  }
  .select-chip {
    position: absolute;
    left: 0.45rem;
    top: 0.45rem;
    z-index: 2;
  }
  .body {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    padding: 6px;
    width: 100%;
    text-align: left;
  }
  .thumb img,
  .ph {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border-radius: var(--ui-r-sm);
    background: var(--ui-sunken);
    object-fit: cover;
  }
  .info {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding-top: 0.2rem;
  }
  .name {
    font-size: var(--ui-fs-2);
    color: var(--ui-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding-right: 1.1rem;
  }
  .param-grid {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem 0.5rem;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .param-grid span:nth-child(even) {
    text-align: right;
    white-space: nowrap;
    color: var(--ui-text);
    font-variant-numeric: tabular-nums;
  }
  .favourite-chip {
    position: absolute;
    right: 0.45rem;
    top: 0.45rem;
    fill: none;
    stroke: var(--grey-400);
    stroke-width: 2;
    display: flex;
  }
  .favourite-chip.on {
    fill: var(--blue-400);
    stroke: var(--blue-400);
  }
</style>
