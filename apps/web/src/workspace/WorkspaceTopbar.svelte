<script lang="ts">
  // Kopfzeile des Arbeitsbereichs (Redesign 2026-11-09):
  // links Projekt / Szenario (+ Speicherstatus), Mitte Ablauf-Schritte, rechts Rückgängig/Wiederholen · Teilen · Credits · Profil.
  // Hochladen und Export sind in die Schritte „Grundstück“ bzw. „Vergleichen“ gewandert.
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
    import StepTabs from './StepTabs.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { tooltip } from '../lib/actions/tooltip';
  import VariantOverview from './VariantOverview.svelte';
  import Menue from '../components/ui/Menue.svelte';
  import MenuePunkt from '../components/ui/MenuePunkt.svelte';
  import Schwebe from '../components/ui/Schwebe.svelte';
  import { DropdownMenu, Popover } from 'bits-ui';
  import { navigate } from '../lib/router';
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
  /** aus dem Projektmenü: erst nach dem Schließen (120 ms) und der Fokus-Rückgabe an den Auslöser umbenennen,
      sonst nimmt die Rückgabe dem Feld den Fokus und speichert sofort */
  function renameFromMenu() {
    setTimeout(startEdit, 200);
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

      <span class="project-menu">
        <DropdownMenu.Root bind:open={projectOpen}>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <!-- Volltext per Tooltip, weil der Name bei wenig Platz gekürzt wird -->
              <button {...props} class="project" use:tooltip={{ text: ws.project?.name ?? '', placement: 'bottom', disabled: projectOpen || !ws.project?.name }}><span class="project-name">{ws.project?.name ?? ''}</span><Icon name="chevron-down" size={12} /></button>
            {/snippet}
          </DropdownMenu.Trigger>
          <Menue align="start" breite="280px" ariaLabel={t('Project')}>
            <MenuePunkt onSelect={() => onInfo()}><Icon name="info" size={16} /><span class="p-punkt-text">{t('Project info')}</span></MenuePunkt>
            {#if !ws.readOnly}
              <!-- Umbenennen auch ohne Doppelklick erreichbar -->
              <MenuePunkt onSelect={renameFromMenu}><Icon name="pencil" size={16} /><span class="p-punkt-text">{t('Rename the scenario')}</span></MenuePunkt>
            {/if}
            <DropdownMenu.Separator class="p-trenner" />
            <MenuePunkt onSelect={() => navigate('/')}><Icon name="arrow-left" size={16} /><span class="p-punkt-text">{t('All projects')}</span></MenuePunkt>
          </Menue>
        </DropdownMenu.Root>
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
        <span class="variants">
          <Popover.Root bind:open={variantsOpen}>
            <Popover.Trigger>
              {#snippet child({ props })}
                <button
                  {...props}
                  class="scenario"
                  ondblclick={() => { variantsOpen = false; startEdit(); }}
                  use:tooltip={{ text: variantName(ws.evaluation?.name), description: ws.readOnly ? t('Scenarios') : t('Double-click to rename'), placement: 'bottom', disabled: variantsOpen }}
                  ><span class="scenario-name">{variantName(ws.evaluation?.name)}</span><Icon name="chevron-down" size={12} /></button>
              {/snippet}
            </Popover.Trigger>
            <Schwebe roh align="start" side="bottom">
              <VariantOverview onClose={() => (variantsOpen = false)} onCompare={(ids) => onCompare?.(ids)} onRename={() => { variantsOpen = false; renameFromMenu(); }} />
            </Schwebe>
          </Popover.Root>
        </span>
      {/if}
      <!-- Arbeitsmodus als eigener Knopf (02.12.2026): Haarlinie, Symbol + Text, wird nie gekürzt -->
      {#if ws.project}
        <span class="mode-menu">
          <DropdownMenu.Root bind:open={modeOpen}>
            <DropdownMenu.Trigger>
              {#snippet child({ props })}
                <button {...props} class="mode-trigger" aria-label="{t('Work mode')}: {mode.label()}" use:tooltip={{ text: t('Work mode'), placement: 'bottom', disabled: modeOpen }}><Icon name={mode.icon} size={16} /><span>{mode.label()}</span><Icon name="chevron-down" size={12} /></button>
              {/snippet}
            </DropdownMenu.Trigger>
            <Menue align="start" breite="280px" ariaLabel={t('Work mode')}>
              <div class="p-gruppe-titel">{t('Work mode')}</div>
              {#each WORK_MODES as m (m)}
                {@const pm = MODE_PRESETS[m]}
                <MenuePunkt class="pm-punkt" checked={mode.id === m} disabled={!canSetMode && mode.id !== m} onSelect={() => void setMode(m)}>
                  <Icon name={pm.icon} size={16} /><span class="pm-text"><span>{pm.label()}</span><small>{pm.subtitle()}</small></span>
                </MenuePunkt>
              {/each}
            </Menue>
          </DropdownMenu.Root>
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
  /* Kürzungsreihenfolge (02.12.2026 umgedreht): erst das Projekt (steht auch im Seitentitel und in der Übersicht),
     dann die Variante – sie ist das, woran gerade gearbeitet wird; der Modus nie */
  .project {
    color: var(--g-text);
    flex-shrink: 100;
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
  /* Arbeitsmodus-Punkt: zwei Zeilen (Name, Erklärung), Symbol oben */
  :global(.pm-punkt) {
    align-items: flex-start;
    white-space: normal;
    padding-block: 6px;
  }
  :global(.pm-punkt > svg) {
    margin-top: 1px;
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
  /* Briefing 83 §3.1: „Projektname ▾“ – Name kürzt, der Pfeil bleibt sichtbar */
  .project-name,
  .scenario-name {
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
    /* 02.12.2026: flexibel bis 24rem statt fest 12rem – kürzt erst, wenn die Kopfleiste wirklich voll ist */
    max-width: 24rem;
    flex-shrink: 1;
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
  /* Arbeitsmodus: klar erkennbarer Knopf mit Haarlinie (32 hoch), Symbol + Text, schrumpft nicht */
  .mode-menu {
    display: inline-flex;
    flex: none;
    margin-left: 8px;
  }
  .mode-trigger {
    height: var(--h-bedien);
    display: inline-flex;
    align-items: center;
    gap: var(--p-abstand-bedien); /* 02.12.2026: Knopflücke 8, Polster 12/8, Höhe bleibt 32 */
    padding: 0 8px 0 var(--p-abstand-zeile);
    border: 1px solid var(--g-linie-stark);
    border-radius: var(--p-radius-bedien);
    color: var(--g-text);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .mode-trigger :global(svg) {
    flex: none;
  }
  .mode-trigger[aria-expanded='true'] {
    background: var(--g-hover);
  }
  .mode-trigger:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .mode-trigger:active {
    transform: scale(0.97);
  }
  @media (hover: hover) and (pointer: fine) {
    .mode-trigger:hover {
      background: var(--g-hover);
    }
  }
  .nur-ansehen {
    flex: none;
    margin-left: 4px;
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
