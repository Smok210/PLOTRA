<script lang="ts">
  // Volumen auf dem Dach (Dok. 121 §14.4): Leiste während des Zeichnens – Geschosse und Nutzung des neuen Volumens, Abbrechen/Fertig.
  // Gezeichnet wird in Viewport.svelte (Klicks auf die Dachebene, Doppelklick/Enter schließt, Esc bricht ab).
  import NumberStepper from '../components/ui/NumberStepper.svelte';
  import Select from '../components/ui/Select.svelte';
  import Button from '../components/ui/Button.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const options = $derived(ws.buildingFunctions.map((f) => ({ value: f.id, label: t(f.name) })));
</script>

{#if ws.roofDraw}
  {@const r = ws.roofDraw}
  <div class="roof-bar hk-float" role="toolbar" aria-label={t('Add a volume on the roof')}>
    <span class="title">{t('Draw the outline on the roof')}</span>
    <NumberStepper value={r.floors} min={1} max={20} label={t('Floors')} size="sm" onchange={(n) => (ws.roofDraw = { ...r, floors: n })} />
    <Select size="small" ariaLabel={t('Use')} value={r.use} {options} onchange={(v) => v && (ws.roofDraw = { ...r, use: v })} />
    <Button size="small" variant="ghost" onclick={() => (ws.roofDraw = null)}>{t('Cancel')}</Button>
    <span class="hint">{t('Click corners · double-click or Enter finishes · Shift: 45° steps')}</span>
  </div>
{/if}

<style>
  .roof-bar {
    position: absolute;
    top: 14px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    border-radius: var(--p-radius-flaeche, 16px);
    max-width: min(720px, calc(100% - 28px));
    font-size: var(--ui-fs-1);
  }
  .title {
    color: var(--tinte);
  }
  .hint {
    flex-basis: 100%;
    color: var(--tinte-2);
  }
</style>
