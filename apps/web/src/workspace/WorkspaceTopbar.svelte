<script lang="ts">
  // Kopfzeile des Arbeitsbereichs (Redesign 2026-11-09):
  // links Projekt / Szenario (+ Speicherstatus), Mitte Ablauf-Schritte, rechts Rückgängig/Wiederholen · Teilen · Credits · Profil.
  // Hochladen und Export sind in die Schritte „Grundstück“ bzw. „Vergleichen“ gewandert.
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
    import StepTabs from './StepTabs.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { clickOutside, tooltip } from '../lib/actions/tooltip';
  import VariantOverview from './VariantOverview.svelte';
  import { t, tServer } from '../lib/i18n/index.svelte';
  import { variantName } from '../lib/workspace/variants';
  import { MODE_PRESETS, WORK_MODES, modePreset, type WorkMode } from '../lib/modes/presets';
  import { projectApi } from '../lib/api/endpoints';
  import { notify } from '../lib/stores/ui';

  interface Props {
    onShare: () => void;
    onInfo: () => void;
    onShortcuts?: () => void;
    onCompare?: (ids: string[]) => void;
  }
  let { onShare, onInfo, onShortcuts, onCompare }: Props = $props();
  // Variantenübersicht am Namen (Dok. 74 §3.1): Klick öffnet sie, Doppelklick benennt um
  let variantsOpen = $state(false);
  let variantBtn: HTMLButtonElement | undefined = $state();
  const popLeft = $derived(variantsOpen && variantBtn ? Math.max(8, variantBtn.getBoundingClientRect().left - 8) : 8);
  const ws = getWorkspace();

  let editing = $state(false);
  let draft = $state('');
  let input: HTMLInputElement | undefined = $state();

  function startEdit() {
    if (ws.readOnly) return;
    draft = variantName(ws.evaluation?.name);
    editing = true;
    queueMicrotask(() => {
      input?.focus();
      input?.select();
    });
  }
  async function save() {
    if (!editing) return;
    editing = false;
    // unveränderter Anzeigename (z. B. übersetztes „Variante 2“) → gespeicherten Standardnamen behalten
    if (draft.trim() === variantName(ws.evaluation?.name)) return;
    await ws.rename(draft);
  }

  // Arbeitsmodus des Projekts (Dok. 61 §4): wirksamer Modus (am Projekt oder vom Ersteller); ändern setzt projects.mode
  const mode = $derived(modePreset(ws.project?.effectiveMode));
  const canSetMode = $derived(!ws.readOnly && !ws.shareToken && !!ws.project?.userPermissions?.includes('UPDATE:PROJECT'));
  async function setMode(m: WorkMode) {
    if (!ws.project || m === ws.project.effectiveMode) return;
    const prev = { mode: ws.project.mode, effectiveMode: ws.project.effectiveMode };
    ws.project = { ...ws.project, mode: m, effectiveMode: m };
    try {
      await projectApi.update(ws.projectId, { mode: m });
    } catch (e) {
      if (ws.project) ws.project = { ...ws.project, ...prev };
      notify.error(tServer((e as Error).message));
    }
  }

  const sync = $derived.by(() => {
    switch (ws.saveState) {
      case 'saving':
        return { tone: 'busy', label: t('Saving…') };
      case 'dirty':
        return { tone: 'busy', label: t('Unsaved changes') };
      case 'failed':
        return { tone: 'bad', label: t('Could not save your changes · click to retry') };
      case 'blocked':
        return { tone: 'bad', label: t('Out of credits – changes are kept locally') };
      case 'offline':
        return { tone: 'bad', label: t('You are offline, changes will not be saved until reconnected.') };
      default:
        return { tone: 'ok', label: t('All changes saved') };
    }
  });
</script>

<AppTopbar quietPro kompakt {onShortcuts}>
  {#snippet left()}
    <div class="doc">
      <button class="project" aria-haspopup="dialog" onclick={onInfo} use:tooltip={{ text: t('Project info'), placement: 'bottom' }}><span class="project-name">{ws.project?.name ?? ''}</span><Icon name="chevron-down" size={12} /></button>
      <i class="sep" aria-hidden="true">·</i>
      {#if editing}
        <input
          bind:this={input}
          class="rename"
          aria-label={t('Scenario name')}
          maxlength="100"
          bind:value={draft}
          onblur={save}
          onkeydown={(e) => {
            if (e.key === 'Enter') save();
            if (e.key === 'Escape') {
              e.stopPropagation();
              editing = false;
            }
          }}
        />
      {:else}
        <span class="variants" use:clickOutside={() => (variantsOpen = false)}>
          <button
            bind:this={variantBtn}
            class="scenario"
            aria-expanded={variantsOpen}
            aria-haspopup="dialog"
            onclick={() => (variantsOpen = !variantsOpen)}
            ondblclick={() => { variantsOpen = false; startEdit(); }}
            onkeydown={(e) => e.key === 'Escape' && (variantsOpen = false)}
            use:tooltip={{ text: t('Scenarios'), description: t('Click: overview of all scenarios · double-click: rename'), placement: 'bottom', disabled: variantsOpen }}
            aria-label={t('Scenario {name} – double-click to rename', { name: variantName(ws.evaluation?.name) })}>{variantName(ws.evaluation?.name)}<Icon name="chevron-down" size={12} /></button
          >
          {#if variantsOpen}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="variants-pop" style:left="{popLeft}px" onkeydown={(e) => e.key === 'Escape' && (variantsOpen = false)}>
              <VariantOverview onClose={() => (variantsOpen = false)} onCompare={(ids) => onCompare?.(ids)} />
            </div>
          {/if}
        </span>
      {/if}
      {#if ws.project}
        <label class="mode" use:tooltip={{ text: t('Work mode of this project'), description: mode.subtitle(), placement: 'bottom' }}>
          <Icon name={mode.icon} size={14} />
          {#if canSetMode}
            <select aria-label={t('Work mode of this project')} value={mode.id} onchange={(e) => setMode((e.currentTarget as HTMLSelectElement).value as WorkMode)}>
              {#each WORK_MODES as m (m)}<option value={m}>{MODE_PRESETS[m].label()}</option>{/each}
            </select>
            <Icon name="chevron-down" size={12} />
          {:else}
            <span>{mode.label()}</span>
          {/if}
        </label>
      {/if}
      {#if ws.readOnly}<span class="nur-ansehen">{t('View only')}</span>{:else if sync.tone !== 'ok'}
        <button
          class="sync {sync.tone}"
          aria-label={sync.label}
          use:tooltip={{ text: sync.label, placement: 'bottom' }}
          onclick={() => (ws.saveState === 'failed' || ws.saveState === 'dirty' || ws.saveState === 'offline' ? ws.flush() : undefined)}
        ><Icon name={sync.tone === 'bad' ? 'cloud-off' : 'cloud-sync'} size={16} /></button>
      {/if}
    </div>
  {/snippet}
  {#snippet center()}
    <StepTabs panelOpen={ws.panelOpen} onToggle={() => ws.setPanelOpen(!ws.panelOpen)} />
  {/snippet}
  {#snippet right()}
    {#if !ws.readOnly}
      <div class="actions">
        <IconButton class="hist" shape="square" size="small" icon="undo" label={t('Undo')} description="Ctrl/⌘ + Z" disabled={!ws.canUndo} onclick={() => ws.undo()} />
        <IconButton class="hist" shape="square" size="small" icon="redo" label={t('Redo')} description="Ctrl/⌘ + Y" disabled={!ws.canRedo} onclick={() => ws.redo()} />
        <span class="vr hist" aria-hidden="true"></span>
        <IconButton shape="square" size="small" icon="user-plus" label={t('Share project')} onclick={onShare} />
      </div>
    {/if}
  {/snippet}
</AppTopbar>

<style>
  /* Redesign 25.11.2026: Projekt · Variante auf weißer Leiste – Projekt Grau, Variante Graphit 500,
     Trenner ein halbtransparenter Mittelpunkt. Farben über die Rollen --g-*, die AppTopbar hell setzt. */
  .vr {
    width: 1px;
    height: 18px;
    background: var(--g-linie);
    flex-shrink: 0;
    margin-inline: 4px;
  }
  .doc {
    display: flex;
    align-items: center;
    gap: 0;
    min-width: 0;
    font-size: 12.5px;
    line-height: 1.2;
  }
  .sep {
    font-style: normal;
    color: var(--g-text-2);
    opacity: 0.5;
    margin-inline: 2px;
    flex-shrink: 0;
  }
  .project,
  .scenario {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 4px 6px;
    border-radius: var(--r-reiter);
    min-width: 2.5rem;
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve);
  }
  .project {
    color: var(--g-text-2);
    flex-shrink: 1;
    max-width: 14rem;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  /* Briefing 83 §3.1: „Projektname ▾“ – Name kürzt, der Pfeil bleibt sichtbar */
  .project-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .project :global(svg) {
    flex: none;
  }
  .scenario {
    color: var(--g-text);
    font-weight: 500;
    max-width: 12rem;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .scenario[aria-expanded='true'] {
    background: var(--frost);
  }
  .variants {
    display: contents;
  }
  .variants-pop {
    position: fixed;
    top: calc(var(--topbar-height, 44px) + 6px);
    z-index: 60;
  }
  .project:hover,
  .scenario:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
  .rename {
    font-size: 12.5px;
    font-weight: 600;
    padding: 3px 6px;
    border-radius: var(--r-reiter);
    border: 1px solid var(--v-300);
    background: #fff;
    color: var(--ink);
    box-shadow: 0 0 0 3px var(--frost);
    outline: none;
    width: 11rem;
  }
  /* Arbeitsmodus: leise Marke neben der Variante, wie die Projektzeile gedämpft; Auswahl als natives Menü */
  .mode {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin-left: 6px;
    padding: 2px 6px 2px 7px;
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--r-marke);
    color: var(--g-text-2);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve);
  }
  .mode:hover,
  .mode:focus-within {
    background: var(--g-hover);
    color: var(--g-text);
  }
  .mode select {
    appearance: none;
    background: transparent;
    border: 0;
    padding: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    outline: none;
  }
  .mode select option {
    color: var(--tinte);
    background: #fff;
  }
  .mode:has(select:focus-visible) {
    outline: 2px solid var(--v-300);
    outline-offset: 1px;
  }
  .nur-ansehen {
    flex: none;
    margin-left: 6px;
    padding: 2px 7px;
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--r-marke);
    color: var(--g-text);
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }
  /* Speicherstatus: „alles gespeichert“ zeigt nichts. Speichern/ungespeichert: Wolke gedämpft, Fehler: Rot. */
  .sync {
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: var(--r-reiter);
    flex-shrink: 0;
    margin-left: 2px;
    color: var(--g-text-2);
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve);
  }
  .sync.bad {
    color: var(--ui-danger);
  }
  .sync:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  @media (max-width: 1024px) {
    .mode,
    .project,
    .sep {
      display: none;
    }
  }
  /* schmal: Rückgängig/Wiederholen weichen den Schritt-Reitern (Tastenkürzel bleiben), sehr schmal auch der Variantenname */
  @media (max-width: 560px) {
    .actions :global(.hist) {
      display: none;
    }
  }
  @media (max-width: 400px) {
    .doc {
      display: none;
    }
  }
</style>
