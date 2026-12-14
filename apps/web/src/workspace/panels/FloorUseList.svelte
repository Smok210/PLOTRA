<script lang="ts">
  // Geschossstapel mit Nutzung (Dok. 121 §14.2): je Abschnitt die Geschosse gleicher Nutzung als Zeile, oben das oberste.
  // Klick wählt die Geschosse im 3D (Farbmodus Nutzung), danach weist das Nutzungsmenü (Taste U) zu.
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { floorSlots, useRuns } from '../../lib/workspace/floorUse';
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';

  let { building }: { building: BuildingObject } = $props();
  const ws = getWorkspace();

  const floorName = (k: number) => (k === 0 ? t('GF') : t('{n}. UF', { n: k }));
  const fn = (id: string) => ws.buildingFunctions.find((f) => f.id === id);
  const groups = $derived.by(() => {
    const d = building.detailing;
    const blocks: (number | null)[] = d.type === 'detailed' ? d.blocks.map((_, i) => i) : [null];
    return blocks.map((bi) => ({ blockIndex: bi, runs: useRuns(floorSlots(building, bi)).reverse() }));
  });
  const sel = $derived(ws.selectedFloors);
  const isOn = (bi: number | null, from: number, to: number) =>
    !!sel && sel.buildingId === building.id && sel.blockIndex === bi && sel.floors.length === to - from + 1 && sel.floors.every((f) => f >= from && f <= to);

  function choose(bi: number | null, from: number, to: number) {
    ws.selectedId = building.id;
    ws.floorSelection = { buildingId: building.id, blockIndex: bi, floors: Array.from({ length: to - from + 1 }, (_, k) => from + k) };
    if (ws.sceneColorBy !== 'function') ws.colorBy = 'function';
  }
</script>

<div class="floor-uses">
  {#each groups as g (g.blockIndex)}
    {#if groups.length > 1}<div class="sec hk-group-title">{t('Section {n}', { n: (g.blockIndex ?? 0) + 1 })}</div>{/if}
    <ul>
      {#each g.runs as r (r.from)}
        <li>
          <button type="button" class:on={isOn(g.blockIndex, r.from, r.to)} onclick={() => choose(g.blockIndex, r.from, r.to)}>
            <span class="sw" style:background={fn(r.use)?.color ?? 'transparent'} aria-hidden="true"></span>
            <span class="name">{t(fn(r.use)?.name ?? r.use)}</span>
            <span class="fl hk-num">{r.from === r.to ? floorName(r.from) : `${floorName(r.from)}–${floorName(r.to)}`}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/each}
  <p class="hint">{t('Click to select the floors in 3D, then press U to assign a use.')}</p>
  {#if building.detailing.type !== 'volume'}
    <Button size="small" variant="ghost" icon="plus" disabled={ws.readOnly || !!building.properties?.isLocked} onclick={() => ws.startRoofDraw(building.id, ws.selectedFloors?.buildingId === building.id ? ws.selectedFloors.blockIndex : null)}>{t('Add a volume on the roof…')}</Button>
  {/if}
</div>

<style>
  .floor-uses ul {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sec {
    margin: 4px 0;
  }
  button {
    width: 100%;
    display: grid;
    grid-template-columns: 12px 1fr auto;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: var(--p-radius-bedien);
    font-size: var(--fs-ui);
    color: var(--tinte);
    text-align: left;
  }
  @media (hover: hover) and (pointer: fine) {
    button:hover {
      background: var(--hover);
    }
  }
  button.on {
    background: var(--hover);
    box-shadow: inset 0 0 0 1px var(--linie);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sw {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
  }
  .fl {
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .hint {
    margin: 0;
    font-size: var(--fs-ui);
    color: var(--tinte-2);
  }
</style>
