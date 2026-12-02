<script lang="ts">
  // Fangleiste des Grundriss-Editors (Dok. 57 E1): Hauptschalter und je Fangart ein Schalter mit ihrem Symbol, wie die Fangleiste
  // eines CAD-Programms. Der Zustand liegt im Plan-Blatt und wird dort lokal gespeichert.
  // Dok. 74 (Vereinfachung): sichtbar sind nur Hauptschalter und Raster; die übrigen Fangarten klappen über „…“ auf.
  import { SNAP_KINDS, type SnapKind } from '../lib/workspace/planSnap';
  import { SNAP_GLYPH, SNAP_NAME } from '../lib/workspace/planSnapSettings';
  import { tooltip } from '../lib/actions/tooltip';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    on: boolean;
    kinds: readonly SnapKind[];
    ontoggle: (kind: SnapKind) => void;
    onmaster: () => void;
  }
  let { on, kinds, ontoggle, onmaster }: Props = $props();
  /** immer sichtbar: das Raster; die feinen Fangarten nur nach Klick auf „…“ */
  const PRIMARY: readonly SnapKind[] = ['grid'];
  let expanded = $state(false);
  const shown = $derived(expanded ? SNAP_KINDS : SNAP_KINDS.filter((k) => PRIMARY.includes(k)));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="snapbar" role="group" aria-label={t('Snap')} onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()}>
  <button type="button" class="master" aria-pressed={on} use:tooltip={{ text: on ? t('Snap on') : t('Snap off'), description: t('Shift: grid only · Alt: no snapping'), placement: 'top' }} onclick={onmaster}>{t('Snap')}</button>
  <span class="sep"></span>
  {#each shown as k (k)}
    {@const pressed = kinds.includes(k)}
    <button type="button" class="kind" class:off={!on} aria-pressed={pressed} aria-label={t(SNAP_NAME[k])} use:tooltip={{ text: t(SNAP_NAME[k]), placement: 'top' }} onclick={() => ontoggle(k)}>
      <svg viewBox="-1.6 -1.6 3.2 3.2" width="16" height="16" aria-hidden="true"><path d={SNAP_GLYPH[k]} /></svg>
    </button>
  {/each}
  <button type="button" class="more" aria-expanded={expanded} aria-label={t('Snap modes')} use:tooltip={{ text: t('Snap modes'), placement: 'top' }} onclick={() => (expanded = !expanded)}>{expanded ? '‹' : '…'}</button>
</div>

<style>
  .snapbar {
    position: absolute;
    left: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    cursor: default;
    z-index: 2;
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--linie);
    margin: 0 4px;
  }
  button {
    height: var(--h-bedien);
    border: 0;
    background: none;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    cursor: pointer;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  button:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .master {
    padding: 0 8px;
    font: 600 var(--ui-fs-1) / 1 inherit;
    font-size: var(--ui-fs-1);
  }
  .more {
    width: 24px;
    font-weight: var(--p-gewicht-betont);
  }
  .kind {
    width: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .kind path {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  button[aria-pressed='true'] {
    background: var(--v-50);
    color: var(--v-500);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
  @media (hover: hover) and (pointer: fine) {
  button[aria-pressed='true']:hover {
    background: var(--v-50);
    color: var(--v-500);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
}
  /* Hauptschalter aus: die Arten bleiben gewählt, wirken aber nicht */
  .kind.off[aria-pressed='true'] {
    background: none;
    box-shadow: inset 0 0 0 1px var(--linie);
    color: var(--tinte-2);
  }
</style>
