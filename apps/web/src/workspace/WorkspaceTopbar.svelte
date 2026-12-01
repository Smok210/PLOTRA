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
    /** KI-Assistent ein-/ausblenden (Chat-Spalte links, wie im Lovable-Editor oben links umschaltbar) */
    onAssistant?: () => void;
    assistantOpen?: boolean;
  }
  let { onShare, onInfo, onShortcuts, onCompare, onAssistant, assistantOpen = false }: Props = $props();
  /** Projektmenü: Projektinfo, Arbeitsmodus, Tastenkürzel – vorher drei getrennte Bedienelemente in der Leiste */
  let projectOpen = $state(false);
  let modeOpen = $state(false);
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

<AppTopbar quietPro hidePro kompakt {onShortcuts}>
  {#snippet left()}
    <div class="doc">

      <span class="project-menu" use:clickOutside={() => (projectOpen = false)}>
        <button class="project" aria-haspopup="menu" aria-expanded={projectOpen} onclick={() => (projectOpen = !projectOpen)} onkeydown={(e) => e.key === 'Escape' && (projectOpen = false)}><span class="project-name">{ws.project?.name ?? ''}</span><Icon name="chevron-down" size={12} /></button>
        {#if projectOpen}
          <div class="project-pop" role="menu" aria-label={t('Project')}>
            <button role="menuitem" class="pm-item" onclick={() => { projectOpen = false; onInfo(); }}><Icon name="info" size={16} />{t('Project info')}</button>
            <span class="pm-sep"></span>
            <a role="menuitem" class="pm-item" href="/"><Icon name="arrow-left" size={16} />{t('All projects')}</a>
          </div>
        {/if}
      </span>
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
      <!-- Arbeitsmodus als eigenes Menü in der Kopfleiste (Lovable-Mockup: Projekt ▾ · Variante ▾ · Modus ▾) -->
      {#if ws.project}
        <span class="project-menu" use:clickOutside={() => (modeOpen = false)}>
          <button class="project mode-trigger" aria-haspopup="menu" aria-expanded={modeOpen} onclick={() => (modeOpen = !modeOpen)} onkeydown={(e) => e.key === 'Escape' && (modeOpen = false)}><span class="project-name">{mode.label()}</span><Icon name="chevron-down" size={12} /></button>
          {#if modeOpen}
            <div class="project-pop" role="menu" aria-label={t('Work mode')}>
              <span class="pm-head">{t('Work mode')}</span>
              {#each WORK_MODES as m (m)}
                {@const pm = MODE_PRESETS[m]}
                <button role="menuitemradio" aria-checked={mode.id === m} class="pm-item pm-mode" class:on={mode.id === m} disabled={!canSetMode && mode.id !== m} onclick={() => { modeOpen = false; void setMode(m); }}>
                  <Icon name={pm.icon} size={16} /><span class="pm-text"><span>{pm.label()}</span><small>{pm.subtitle()}</small></span>{#if mode.id === m}<Icon name="check" size={14} />{/if}
                </button>
              {/each}
            </div>
          {/if}
        </span>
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
    gap: 2px;
    min-width: 0;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-eng);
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
    height: 32px;
    padding: 0 8px;
    border-radius: var(--r-knopf);
    font-size: var(--p-schrift-12);
    min-width: 2.5rem;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .project {
    color: var(--g-text);
    flex-shrink: 1;
    max-width: 13rem;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .project-menu {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }
  .project-pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 60;
    width: 280px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    background: var(--white);
    border: 1px solid var(--fog);
    box-shadow: var(--schatten-feld);
    color: var(--tinte);
    animation: pm-in var(--p-dauer-bedien) var(--p-kurve-aus) both;
  }
  @keyframes pm-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .project-pop {
      animation: none;
    }
  }
  .pm-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    border-radius: var(--r-knopf);
    font-size: var(--p-schrift-13);
    text-align: left;
    color: var(--tinte);
    text-decoration: none;
  }
  .pm-item:focus-visible {
    background: var(--hover);
    outline: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .pm-item:hover:not(:disabled) {
    background: var(--hover);
    outline: none;
  }
}
  .pm-item:disabled {
    opacity: 0.45;
  }
  .pm-item :global(svg) {
    flex: none;
    color: var(--tinte-2);
  }
  .pm-mode.on :global(svg) {
    color: var(--tinte);
  }
  .pm-text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .pm-text small {
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .pm-head {
    padding: 10px 10px 4px;
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .pm-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--linie-2);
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
    font-weight: var(--p-gewicht-normal);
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
  @media (hover: hover) and (pointer: fine) {
  .project:hover,
.scenario:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
}
  .rename {
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    padding: 2px 6px;
    border-radius: var(--r-knopf-s);
    border: 1px solid var(--v-300);
    background: var(--white);
    color: var(--ink);
    width: 11rem;
  }
  /* Arbeitsmodus: leise Marke neben der Variante, wie die Projektzeile gedämpft; Auswahl als natives Menü */
  .mode {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    margin-left: 6px;
    padding: 2px 6px 2px 6px;
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--r-marke);
    color: var(--g-text-2);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .mode:focus-within {
    background: var(--g-hover);
    color: var(--g-text);
  }
  @media (hover: hover) and (pointer: fine) {
  .mode:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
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
    background: var(--white);
  }
  .mode:has(select:focus-visible) {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .nur-ansehen {
    flex: none;
    margin-left: 6px;
    padding: 2px 6px;
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--r-marke);
    color: var(--g-text);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
  }
  /* Speicherstatus: „alles gespeichert“ zeigt nichts. Speichern/ungespeichert: Wolke gedämpft, Fehler: Rot. */
  .sync {
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: var(--r-knopf-s);
    flex-shrink: 0;
    margin-left: 2px;
    color: var(--g-text-2);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .sync.bad {
    color: var(--ui-danger);
  }
  @media (hover: hover) and (pointer: fine) {
  .sync:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
}
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .project[aria-expanded='true'] { background: var(--frost); }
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
