<script lang="ts">
  import { PAL } from '../../lib/palette.gen';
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

  // Farbfelder als Radiogruppe: Pfeiltasten wechseln und wählen (02.12.2026)
  function farbPfeil(e: KeyboardEvent, i: number, f: BuildingFunction) {
    const n = FUNCTION_SWATCHES.length;
    let j: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = (i + 1) % n;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = (i - 1 + n) % n;
    else return;
    e.preventDefault();
    recolor(f, FUNCTION_SWATCHES[j]);
    (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus();
  }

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
    const color = free[0] ?? FUNCTION_SWATCHES[ws.buildingFunctions.length % FUNCTION_SWATCHES.length];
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
    <div><span class="k">{t('Users')}</span><span class="v num">{($members.data ?? []).length || 1}</span></div>
    <div><span class="k">{t('Scenarios')}</span><span class="v num">{(($evals.data as any[]) ?? []).length || p?.numberOfEvaluations || 1}</span></div>
  </div>
  <section class="building-functions-section">
    <h6>{t('Building functions')}</h6>
    <ul>
      {#each ws.buildingFunctions as f (f.id)}
        <li>
          <span class="swatch-anchor" use:clickOutside={() => pickerFor === f.id && (pickerFor = null)}>
            <button class="swatch" disabled={f.catalog} style:background={f.color} aria-label={t('Change colour of {name}', { name: t(f.name) })} onclick={() => (pickerFor = pickerFor === f.id ? null : f.id)}></button>
            {#if pickerFor === f.id}
              <div class="color-picker" role="radiogroup" aria-label={t('Colours')}>
                {#each FUNCTION_SWATCHES as c, i (c)}
                  <button class="custom" role="radio" aria-checked={c === f.color} tabindex={c === f.color ? 0 : -1} aria-label={c} style:background={c} onclick={() => recolor(f, c)} onkeydown={(e) => farbPfeil(e, i, f)}></button>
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
              disabled={f.catalog}
              onclick={() => {
                editingId = f.id;
                draft = f.name;
              }}>{t(f.name)}</button
            >
          {/if}
          <IconButton size="small" icon="trash" label={t('Delete {name}', { name: t(f.name) })} disabled={f.catalog || PROTECTED.includes(f.id)} onclick={() => remove(f)} />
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
  /* Website-Sprache (18.11.2026): Titel 22/600, Eckdaten als Wertzeilen, Funktionen als Zeilen zwischen Haarlinien. */
  .head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 24px;
  }
  h3 {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
    margin: 0 0 4px;
  }
  .small {
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
  .detail-wrapper {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 24px;
    margin-bottom: 24px;
  }
  .detail-wrapper > div {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .k {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .v {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    text-align: right;
    overflow-wrap: anywhere;
  }
  .v.num {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  h6 {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    margin: 0 0 8px;
  }
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    margin: 0 0 12px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .swatch-anchor {
    position: relative;
  }
  .swatch {
    width: 16px;
    height: 16px;
    border-radius: var(--r-marke);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--graphite-100) 15%, transparent);
    display: block;
  }
  .swatch:focus-visible,
  .custom:focus-visible,
  .name:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .color-picker {
    position: absolute;
    top: 22px;
    left: 0;
    z-index: 5;
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    border-radius: var(--r-panel);
    padding: 8px;
    display: grid;
    grid-template-columns: repeat(6, 20px);
    gap: 4px;
  }
  .custom {
    width: 20px;
    height: 20px;
    border-radius: var(--r-marke);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--graphite-100) 15%, transparent);
  }
  .custom[aria-checked='true'] {
    outline: 2px solid var(--zustand);
    outline-offset: 2px;
  }
  .name {
    flex: 1;
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--tinte);
    border-radius: var(--r-marke);
  }
  .name-input {
    flex: 1;
    height: var(--h-bedien);
    font-size: var(--fs-ui);
    border: 1px solid var(--v-500);
    border-radius: var(--r-knopf-s);
    padding: 0 8px;
  }
  @media (max-width: 480px) {
    .detail-wrapper {
      grid-template-columns: 1fr;
    }
  }
</style>
