<script lang="ts">
  import Modal from '../../components/ui/Modal.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  let { open = $bindable() }: { open: boolean } = $props();
  const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const GROUPS = $derived<[string, [string, string][]][]>([
    [t('Navigation'), [[t('Right mouse drag / {mod} + drag', { mod: MOD }), t('Orbit')], [t('Left or middle mouse drag'), t('Pan')], [t('Scroll'), t('Zoom to cursor')], ['← / → · ↑ / ↓', t('Rotate · Tilt')], ['Shift + ← ↑ → ↓', t('Pan')], ['+ / −', t('Zoom')], ['N · H', t('North up · Home view')]]],
    [t('Pedestrian view'), [[t('Click on the ground'), t('Stand there (eye level 1.7 m)')], [t('Drag'), t('Look around')], ['W A S D · ↑ ↓', t('Walk')], ['← / →', t('Turn')], ['Shift', t('Faster')], [t('Scroll'), t('Step')], ['Esc', t('End')]]],
    [t('General'), [[MOD + ' + S', t('Save scenario')], [MOD + ' + Z · ' + MOD + ' + Y / ' + MOD + ' + Shift + Z', t('Undo · Redo')], [MOD + ' + C · ' + MOD + ' + V', t('Copy · Paste selection')], [t('Esc · Del / ⌫'), t('Deselect · Delete selection')], ['?', t('Toggle this sheet')]]],
    [t('Tools'), [['B', t('Building tool')], ['Esc · ↵', t('Cancel tool · Reactivate last tool')], ['⌫', t('Remove last point')], ['← / ↑ / →', t('Building alignment left/center/right')], ['0–9', t('Type building width / height')], [t('Enter / Double-click'), t('Finish drawing')], ['P / L', t('Polygon / Line footprint')]]],
    [t('Selection'), [['M · R · Esc', t('Move · Rotate · Deselect')], ['0–9 · ↵', t('Type distance (move) or angle (rotate) · Confirm')], ['D', t('Measure distance')]]],
    [t('Floor plan editor'), [[t('Drag'), t('Move furniture, door or interior wall')], [MOD + ' + Z · ' + MOD + ' + Shift + Z', t('Undo · Redo')], ['R', t('Rotate furniture 90°')], [MOD + ' + D', t('Duplicate furniture')], [t('Del / ⌫'), t('Delete selection')], ['← ↑ → ↓ · Shift', t('Move wall by 62.5 mm · by 0.25 m')], ['← ↑ → ↓ · Shift', t('Move furniture, door or window by 5 cm · by 25 cm')], ['Esc', t('Deselect')]]]
  ]);
</script>

<Modal bind:open title={t('Keyboard shortcuts')} width="34rem">
  <div class="keyboard-shortcuts-modal">
    {#each GROUPS as [title, rows] (title)}
      <h6>{title}</h6>
      {#each rows as [k, a] (k + a)}
        <div class="shortcut-row"><span class="shortcut-key">{k}</span><span>{a}</span></div>
      {/each}
    {/each}
  </div>
</Modal>

<style>
  h6 {
    margin: 0.75rem 0 0.35rem;
    font-size: var(--fs-xs);
    color: var(--grey-400);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .shortcut-row {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    font-size: var(--fs-xs);
    padding: 0.2rem 0;
  }
  .shortcut-key {
    font-family: var(--font-mono);
    background: var(--grey-100);
    border: 1px solid var(--grey-300);
    border-radius: var(--radius-xs);
    padding: 0 6px;
  }
</style>
