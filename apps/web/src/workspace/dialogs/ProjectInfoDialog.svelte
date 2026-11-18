<script lang="ts">
  // Projekt-Info: Region, Location, Users, Scenarios, Building functions (Farbe, Umbenennen, Löschen, + Add function).
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { projectApi, evaluationApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { notify } from '../../lib/stores/ui';
  import { getWorkspace } from '../../lib/workspace/context';
  import { FUNCTION_SWATCHES } from '../../lib/defaults';
  import { isSanitizedName } from '../../lib/util/math';
  import { clickOutside } from '../../lib/actions/tooltip';
  import type { BuildingFunction } from '../../lib/types';
  import { t, tServer, intlLocale } from '../../lib/i18n/index.svelte';

  let { open = $bindable(), onEdit }: { open: boolean; onEdit: () => void } = $props();
  const ws = getWorkspace();
  const client = useQueryClient();
  const members = createQuery({ queryKey: qk.members(ws.projectId), queryFn: () => projectApi.members(ws.projectId) });
  const evals = createQuery({ queryKey: qk.evaluations(ws.projectId), queryFn: () => evaluationApi.list(ws.projectId) });

  let editingId = $state<string | null>(null);
  let draft = $state('');
  let pickerFor = $state<string | null>(null);
  const PROTECTED = ['apartments', 'other'];

  function applyFunctions(res: unknown) {
    const list = Array.isArray(res) ? res : ((res as any)?.buildingFunctions ?? null);
    if (list && ws.project) ws.project = { ...ws.project, buildingFunctions: list as BuildingFunction[] };
    client.invalidateQueries({ queryKey: qk.projects });
  }

  async function add() {
    const used = new Set(ws.buildingFunctions.map((f) => f.color));
    const free = FUNCTION_SWATCHES.filter((c) => !used.has(c));
    const color = free[Math.floor(Math.random() * free.length)] ?? '#e5c7f5';
    try {
      applyFunctions(await projectApi.addFunction(ws.projectId, 'New function', color));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  async function rename(f: BuildingFunction) {
    editingId = null;
    const name = draft.trim();
    if (name === f.name) return;
    if (!isSanitizedName(name)) return void notify.error(t('Names can be 1 to 100 characters without special characters.'));
    try {
      applyFunctions(await projectApi.updateFunction(ws.projectId, f.id, { name }));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  async function recolor(f: BuildingFunction, color: string) {
    pickerFor = null;
    try {
      applyFunctions(await projectApi.updateFunction(ws.projectId, f.id, { color }));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  async function remove(f: BuildingFunction) {
    try {
      applyFunctions(await projectApi.deleteFunction(ws.projectId, f.id));
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
  const p = $derived(ws.project);
</script>

<Modal bind:open width="34rem">
  {#snippet header()}
    <div class="head">
      <div>
        <h3>{p?.name}</h3>
        <p class="muted small">
          {p?.createdAt
            ? t('This project was created by {name} on {date}', { name: [p?.creator?.firstName, p?.creator?.lastName].filter(Boolean).join(' ') || '–', date: new Date(p.createdAt).toLocaleString(intlLocale()) })
            : t('This project was created by {name}', { name: [p?.creator?.firstName, p?.creator?.lastName].filter(Boolean).join(' ') || '–' })}
        </p>
      </div>
      <IconButton icon="x" label={t('Close')} onclick={() => (open = false)} />
    </div>
  {/snippet}
  <div class="detail-wrapper">
    <div><span class="k">{t('Region')}</span><span class="v">{p?.city || '–'}</span></div>
    <div><span class="k">{t('Location')}</span><span class="v">{p?.district || '–'}</span></div>
    <div><span class="k">{t('Users')}</span><span class="v">{($members.data ?? []).length || 1}</span></div>
    <div><span class="k">{t('Scenarios')}</span><span class="v">{(($evals.data as any[]) ?? []).length || p?.numberOfEvaluations || 1}</span></div>
  </div>
  <section class="building-functions-section">
    <h6>{t('Building functions')}</h6>
    <ul>
      {#each ws.buildingFunctions as f (f.id)}
        <li>
          <span class="swatch-anchor" use:clickOutside={() => pickerFor === f.id && (pickerFor = null)}>
            <button class="swatch" style:background={f.color} aria-label={t('Change colour of {name}', { name: t(f.name) })} onclick={() => (pickerFor = pickerFor === f.id ? null : f.id)}></button>
            {#if pickerFor === f.id}
              <div class="color-picker" role="listbox" aria-label={t('Colours')}>
                {#each FUNCTION_SWATCHES as c (c)}
                  <button class="custom" role="option" aria-selected={c === f.color} aria-label={c} style:background={c} onclick={() => recolor(f, c)}></button>
                {/each}
              </div>
            {/if}
          </span>
          {#if editingId === f.id}
            <input
              class="name-input"
              aria-label={t('Function name')}
              bind:value={draft}
              onblur={() => rename(f)}
              onkeydown={(e) => {
                if (e.key === 'Enter') rename(f);
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  editingId = null;
                }
              }}
            />
          {:else}
            <button
              class="name"
              onclick={() => {
                editingId = f.id;
                draft = f.name;
              }}>{t(f.name)}</button
            >
          {/if}
          <IconButton size="small" icon="trash" label={t('Delete {name}', { name: t(f.name) })} disabled={PROTECTED.includes(f.id)} onclick={() => remove(f)} />
        </li>
      {/each}
    </ul>
    <Button size="small" icon="plus" onclick={add}>{t('Add function')}</Button>
  </section>
  {#snippet footer()}
    <Button icon="pencil" onclick={onEdit}>{t('Edit project details')}</Button>
  {/snippet}
</Modal>

<style>
  .head {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1.25rem;
  }
  h3 {
    font-size: var(--fs-xl);
  }
  .small {
    font-size: var(--ui-fs-1);
  }
  .detail-wrapper {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1rem;
    margin-bottom: 1.5rem;
  }
  .detail-wrapper > div {
    display: flex;
    flex-direction: column;
  }
  .k {
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
  .v {
    font-size: var(--fs-lg);
    color: var(--grey-700);
    overflow-wrap: anywhere;
  }
  h6 {
    font-size: var(--fs-xs);
    margin-bottom: 0.5rem;
  }
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-bottom: 0.75rem;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .swatch-anchor {
    position: relative;
  }
  .swatch {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    border: 1px solid var(--grey-300);
    display: block;
  }
  .color-picker {
    position: absolute;
    top: 22px;
    left: 0;
    z-index: 5;
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    border-radius: var(--ui-r);
    padding: 0.5rem;
    display: grid;
    grid-template-columns: repeat(6, 20px);
    gap: 4px;
  }
  .custom {
    width: 20px;
    height: 20px;
    border-radius: 4px;
    border: 1px solid var(--grey-300);
  }
  .custom[aria-selected='true'] {
    outline: 2px solid var(--ui-select);
  }
  .name {
    flex: 1;
    text-align: left;
    font-size: var(--fs-sm);
    color: var(--grey-700);
  }
  .name-input {
    flex: 1;
    font-size: var(--fs-sm);
    border: none;
    outline: 2px solid var(--focus-ring-color);
    border-radius: 4px;
    padding: 1px 4px;
  }
  @media (max-width: 480px) {
    .detail-wrapper {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
