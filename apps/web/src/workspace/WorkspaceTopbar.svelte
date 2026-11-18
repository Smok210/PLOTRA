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

<AppTopbar quietPro kompakt>
  {#snippet left()}
    <div class="doc">
      <button class="project" onclick={onInfo} use:tooltip={{ text: t('Project info'), placement: 'bottom' }}>{ws.project?.name ?? ''}</button>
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
        <button
          class="scenario"
          ondblclick={startEdit}
          onclick={(e) => e.detail === 0 && startEdit()}
          use:tooltip={{ text: t('Double-click to rename'), placement: 'bottom' }}
          aria-label={t('Scenario {name} – double-click to rename', { name: variantName(ws.evaluation?.name) })}>{variantName(ws.evaluation?.name)}</button
        >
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
  /* Website-Sprache (18.11.): Projekt · Variante wie .wb-projekt im App-Fenster – auf Bühnengrün, Projekt gedämpft,
     Variante hell 600, Trenner ein halbtransparenter Mittelpunkt. */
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
  }
  .scenario {
    color: var(--g-text);
    font-weight: 600;
    max-width: 12rem;
    flex-shrink: 0;
  }
  .project:hover,
  .scenario:hover {
    background: var(--g-hover);
    color: #fff;
  }
  .rename {
    font-size: 12.5px;
    font-weight: 600;
    padding: 3px 6px;
    border-radius: var(--r-reiter);
    border: 1px solid var(--v-300);
    background: rgba(14, 36, 33, 0.6);
    color: #fff;
    box-shadow: 0 0 0 3px rgba(156, 138, 208, 0.28);
    outline: none;
    width: 11rem;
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
  /* Speicherstatus: „alles gespeichert“ zeigt nichts. Speichern/ungespeichert: Wolke gedämpft, Fehler: helles Rot auf Grün. */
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
    color: #fc9b82;
  }
  .sync:hover {
    background: var(--g-hover);
    color: #fff;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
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
