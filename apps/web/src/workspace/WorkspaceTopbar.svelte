<script lang="ts">
  // Kopfzeile des Arbeitsbereichs (Redesign 2026-11-09):
  // links Projekt / Szenario (+ Speicherstatus), Mitte Ablauf-Schritte, rechts Rückgängig/Wiederholen · Teilen · Credits · Profil.
  // Hochladen und Export sind in die Schritte „Grundstück“ bzw. „Vergleichen“ gewandert.
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Badge from '../components/ui/Badge.svelte';
  import StepTabs from './StepTabs.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { tooltip } from '../lib/actions/tooltip';
  import { t } from '../lib/i18n/index.svelte';
  import { variantName } from '../lib/workspace/variants';

  interface Props {
    onShare: () => void;
    onInfo: () => void;
  }
  let { onShare, onInfo }: Props = $props();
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

<AppTopbar quietPro>
  {#snippet left()}
    <span class="vr" aria-hidden="true"></span>
    <div class="doc">
      <button class="project" onclick={onInfo} use:tooltip={{ text: t('Project info'), placement: 'bottom' }}>{ws.project?.name ?? ''}</button>
      <Icon name="chevron-right" size={14} class="sep" />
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
        <button
          class="scenario"
          ondblclick={startEdit}
          onclick={(e) => e.detail === 0 && startEdit()}
          use:tooltip={{ text: t('Double-click to rename'), placement: 'bottom' }}
          aria-label={t('Scenario {name} – double-click to rename', { name: variantName(ws.evaluation?.name) })}>{variantName(ws.evaluation?.name)}</button
        >
      {/if}
      {#if ws.readOnly}<Badge tone="grey">{t('View only')}</Badge>{:else if sync.tone !== 'ok'}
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
        <IconButton shape="square" size="small" icon="undo" label={t('Undo')} description="Ctrl/⌘ + Z" disabled={!ws.canUndo} onclick={() => ws.undo()} />
        <IconButton shape="square" size="small" icon="redo" label={t('Redo')} description="Ctrl/⌘ + Y" disabled={!ws.canRedo} onclick={() => ws.redo()} />
        <span class="vr" aria-hidden="true"></span>
        <IconButton shape="square" size="small" icon="user-plus" label={t('Share project')} onclick={onShare} />
      </div>
    {/if}
  {/snippet}
</AppTopbar>

<style>
  .vr {
    width: 1px;
    height: 20px;
    background: var(--ui-line);
    flex-shrink: 0;
  }
  .doc {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    font-size: var(--ui-fs-2);
  }
  .doc :global(.sep) {
    color: var(--ui-text-3);
    flex-shrink: 0;
  }
  .project,
  .scenario {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 4px 6px;
    border-radius: var(--ui-r-sm);
    min-width: 2.5rem;
  }
  .project {
    color: var(--ui-text-2);
    flex-shrink: 1;
    max-width: 14rem;
  }
  .scenario {
    color: var(--ui-text);
    font-weight: 600;
    max-width: 12rem;
    flex-shrink: 0;
  }
  .project:hover,
  .scenario:hover {
    background: var(--ui-hover);
  }
  .rename {
    font-size: var(--ui-fs-2);
    padding: 3px 6px;
    border-radius: var(--ui-r-sm);
    border: none;
    outline: 2px solid var(--focus-ring-color);
    width: 11rem;
  }
  .sync {
    width: 22px;
    height: 22px;
    display: grid;
    place-items: center;
    border-radius: var(--ui-r-sm);
    flex-shrink: 0;
  }
  /* Speicherstatus (17.11.): „alles gespeichert“ zeigt nichts – kein Kreis, der neben der Schrittleiste wie ein
     fünfter Punkt wirkt. Speichern/ungespeichert: Wolke in ui-text-3, Fehler: durchgestrichene Wolke in Rot. */
  .sync {
    color: var(--ui-text-3);
  }
  .sync.bad {
    color: var(--ui-danger);
  }
  .sync:hover {
    background: var(--ui-hover);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  @media (max-width: 1024px) {
    .project,
    .doc :global(.sep) {
      display: none;
    }
  }
</style>
