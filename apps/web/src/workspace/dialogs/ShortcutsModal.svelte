<script lang="ts">
  import Modal from '../../components/ui/Modal.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  let { open = $bindable() }: { open: boolean } = $props();
  const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const GROUPS = $derived<[string, [string, string][]][]>([
    [t('Workflow'), [['1–4', t('Choose a step; again: show or hide the panel')], ['5', t('AI assistant')]]],
    [t('Navigation'), [[t('Right mouse drag / {mod} + drag', { mod: MOD }), t('Orbit')], [t('Left or middle mouse drag'), t('Pan')], [t('Scroll'), t('Zoom to cursor')], ['← / → · ↑ / ↓', t('Rotate · Tilt')], ['Shift + ← ↑ → ↓', t('Pan')], ['+ / −', t('Zoom')], ['N · H', t('North up · Home view')]]],
    [t('Pedestrian view'), [[t('Click on the ground'), t('Stand there (eye level 1.7 m)')], [t('Drag'), t('Look around')], ['W A S D · ↑ ↓', t('Walk')], ['← / →', t('Turn')], ['Shift', t('Faster')], [t('Scroll'), t('Step')], ['Esc', t('End')]]],
    [t('General'), [[MOD + ' + S', t('Save scenario')], [MOD + ' + Z · ' + MOD + ' + Y / ' + MOD + ' + Shift + Z', t('Undo · Redo')], [MOD + ' + C · ' + MOD + ' + V', t('Copy · Paste selection')], [t('Esc · Del / ⌫'), t('Deselect · Delete selection')], ['?', t('Toggle this sheet')]]],
    [t('Tools'), [['B', t('Building tool')], ['Esc · ↵', t('Cancel tool · Reactivate last tool')], ['⌫', t('Remove last point')], ['← / ↑ / →', t('Building alignment left/center/right')], ['0–9', t('Type building width / height')], [t('Enter / Double-click'), t('Finish drawing')], ['P / L', t('Polygon / Line footprint')]]],
    [t('Selection'), [['M · R · Esc', t('Move · Rotate · Deselect')], ['0–9 · ↵', t('Type distance (move) or angle (rotate) · Confirm')], ['D', t('Measure distance')]]]
  ]);
  // Nur echte Tasten stehen als Taste (DM Mono, Haarlinie); Mausgesten und Wörter bleiben Text in DM Sans.
  const SEP = /^\s[+/·]\s$/;
  const NAMED = /^(Shift|Enter|Esc|Ctrl|Strg|Alt|Tab|Del|Entf|Supr|Suppr|Canc|Space)$/i;
  const isKey = (p: string) => NAMED.test(p) || ([...p].length === 1 && !/\p{Ll}/u.test(p)) || /^\d–\d$/.test(p);
  const parts = (k: string) => k.split(/(\s\+\s|\s\/\s|\s·\s|\s)/).filter((p) => p !== '');
</script>

<Modal bind:open title={t('Keyboard shortcuts')} width="34rem">
  <div class="keyboard-shortcuts-modal">
    {#each GROUPS as [title, rows] (title)}
      <h6>{title}</h6>
      {#each rows as [k, a] (k)}
        <div class="shortcut-row">
          <span class="keys">
            {#each parts(k) as p, i (i)}
              {#if SEP.test(p)}<span class="sep">{p.trim()}</span>{:else if /^\s$/.test(p)}{' '}{:else if isKey(p)}<kbd>{p}</kbd>{:else}{p}{/if}
            {/each}
          </span>
          <span class="action">{a}</span>
        </div>
      {/each}
    {/each}
  </div>
</Modal>

<style>
  h6 {
    margin: 18px 0 4px;
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  h6:first-child {
    margin-top: 0;
  }
  .shortcut-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
    font-size: var(--ui-fs-2);
    padding: 4px 0;
  }
  .keys {
    color: var(--ui-text-2);
  }
  .action {
    color: var(--ui-text);
    text-align: right;
  }
  .sep {
    margin: 0 4px;
    color: var(--ui-text-3);
  }
  kbd {
    display: inline-block;
    min-width: 20px;
    padding: 0 5px;
    border: 1px solid var(--ui-line-strong);
    border-radius: var(--ui-r-sm);
    font-family: var(--font-mono);
    font-size: var(--ui-fs-1);
    line-height: 18px;
    text-align: center;
    color: var(--ui-text);
    background: var(--ui-surface);
  }
</style>
