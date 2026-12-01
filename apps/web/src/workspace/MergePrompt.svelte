<script lang="ts">
  // Rückfrage nach einer Bearbeitung (Nutzer 30.11.2026): das bearbeitete Gebäude berührt ein anderes → „verbinden?“.
  // Leise Leiste oben in der Szene statt Dialog; Esc oder „Getrennt lassen“ schließt sie, jede neue Bearbeitung ersetzt sie.
  import Button from '../components/ui/Button.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const ask = $derived(ws.mergeAsk);
  const text = $derived(
    !ask
      ? ''
      : ask.otherId === null
        ? t('The ends of this building touch. Close it into a ring?')
        : ask.kind === 'joint'
          ? t('Touches {name}. Join both into a building complex with new unit divisions?', { name: ask.name })
          : ask.closed
            ? t('Closes the block with {name}. Join into one ring?', { name: ask.name })
            : t('Touches {name}. Join both into one building?', { name: ask.name })
  );
  let busy = $state(false);
  async function yes() {
    busy = true;
    try {
      await ws.answerMerge(true);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => ask && e.key === 'Escape' && ws.answerMerge(false)} />

{#if ask}
  <div class="merge-ask" role="alertdialog" aria-label={t('Join buildings')}>
    <Icon name="overlap" size={16} />
    <span>{text}</span>
    <Button size="small" variant="primary" loading={busy} onclick={yes}>{t('Join')}</Button>
    <Button size="small" variant="ghost" disabled={busy} onclick={() => ws.answerMerge(false)}>{t('Keep separate')}</Button>
  </div>
{/if}

<style>
  .merge-ask {
    position: absolute;
    top: var(--ws-gap);
    left: calc(50% + var(--ws-left, 0px) / 2);
    transform: translateX(-50%);
    z-index: 31;
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(640px, calc(100% - 32px));
    padding: 8px 8px 8px 12px;
    background: var(--white);
    border: 1px solid var(--fog);
    font-size: var(--p-schrift-13);
    color: var(--ink);
  }
  .merge-ask > span {
    flex: 1;
    min-width: 0;
  }
  .merge-ask > :global(svg) {
    flex: none;
    color: var(--ink-60);
  }
</style>
