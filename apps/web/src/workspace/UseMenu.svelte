<script lang="ts">
  // Nutzung der Auswahl (Dok. 121 §5a, N0b): Menü in der Auswahlleiste, Taste U. Wirkt auf die gewählten Geschosse
  // (Klick auf das gewählte Gebäude im Farbmodus Nutzung), sonst auf das ganze Gebäude. Schaltet den Farbmodus Nutzung ein.
  import { DropdownMenu } from 'bits-ui';
  import IconButton from '../components/ui/IconButton.svelte';
  import Menue from '../components/ui/Menue.svelte';
  import MenuePunkt from '../components/ui/MenuePunkt.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { floorSlots, useRuns } from '../lib/workspace/floorUse';
  import { t } from '../lib/i18n/index.svelte';
  import type { BuildingObject } from '../lib/types';

  const ws = getWorkspace();
  const building = $derived(ws.selected?.type === 'building' ? (ws.selected as BuildingObject) : null);
  const floors = $derived(ws.selectedFloors);
  const slots = $derived(building ? floorSlots(building, floors?.blockIndex ?? null) : []);
  /** Nutzungen der Auswahl (gewählte Geschosse bzw. ganzes Gebäude) */
  const current = $derived(new Set(slots.filter((s) => !floors || floors.floors.includes(s.floor)).map((s) => s.use)));
  const nameOf = (id: string) => t(ws.buildingFunctions.find((f) => f.id === id)?.name ?? id);
  const colorOf = (id: string) => ws.buildingFunctions.find((f) => f.id === id)?.color ?? 'transparent';
  /** Geschossbezeichnung: EG, 1. OG … */
  const floorName = (k: number) => (k === 0 ? t('GF') : t('{n}. UF', { n: k }));
  const scope = $derived.by(() => {
    if (!floors) return t('Whole building');
    const sorted = [...floors.floors].sort((a, b) => a - b);
    return sorted.length === 1 ? floorName(sorted[0]!) : `${floorName(sorted[0]!)} – ${floorName(sorted[sorted.length - 1]!)}`;
  });
  const summary = $derived(useRuns(slots).map((r) => (r.from === r.to ? floorName(r.from) : `${floorName(r.from)}–${floorName(r.to)}`) + ' ' + nameOf(r.use)).join(' · '));
  const own = $derived(ws.buildingFunctions.filter((f) => !f.catalog || f.id === 'apartments'));
  const catalog = $derived(ws.buildingFunctions.filter((f) => f.catalog && f.id !== 'apartments'));

  async function pick(id: string) {
    if (!building) return;
    const f = floors;
    const ok = await ws.setFloorUse(building.id, f?.blockIndex ?? null, f ? [...f.floors] : null, id);
    if (ok && ws.colorBy === 'none' && ws.sceneColorBy !== 'function') ws.colorBy = 'function';
  }
</script>

{#if building}
  <DropdownMenu.Root bind:open={ws.useMenuOpen}>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <IconButton {...props} size="small" icon="layers" label={t('Use')} description={`${summary} · U`} placement="bottom" hasMenu disabled={ws.readOnly || !!building.properties?.isLocked} />
      {/snippet}
    </DropdownMenu.Trigger>
    <Menue side="bottom" align="start" ariaLabel={t('Use')} breite="15rem">
      <div class="scope">{scope}</div>
      {#each [...own, ...catalog] as f, i (f.id)}
        {#if i === own.length}<DropdownMenu.Separator class="p-trenner" />{/if}
        <MenuePunkt checked={current.size === 1 && current.has(f.id)} onSelect={() => void pick(f.id)}>
          <span class="swatch" style:background={colorOf(f.id)} aria-hidden="true"></span><span class="p-punkt-text">{t(f.name)}</span>
        </MenuePunkt>
      {/each}
      {#if building.detailing.type !== 'volume'}
        <DropdownMenu.Separator class="p-trenner" />
        <MenuePunkt onSelect={() => ws.startRoofDraw(building!.id, floors?.blockIndex ?? null)}>
          <span class="p-punkt-text">{t('Add a volume on the roof…')}</span>
        </MenuePunkt>
      {/if}
      {#if !floors && ws.sceneColorBy === 'function'}
        <div class="hint">{t('Click a floor of the selected building to change only that floor; Shift+click selects a range.')}</div>
      {:else if !floors}
        <div class="hint">{t('In the colour mode “Building function”, clicking a floor selects it.')}</div>
      {/if}
    </Menue>
  </DropdownMenu.Root>
{/if}

<style>
  .scope {
    padding: 6px 10px 4px;
    font-size: var(--fs-ui);
    color: var(--tinte-2);
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    flex: none;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.12);
  }
  .hint {
    padding: 6px 10px 8px;
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
    max-width: 15rem;
  }
</style>
