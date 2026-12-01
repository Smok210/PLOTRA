<script lang="ts">
  // Regler der Vegetation (21.11.2026): dieselben Felder vor dem Zeichnen (Werte für das nächste Objekt) und am gewählten
  // Park / an der gewählten Baumreihe / am Einzelbaum.
  import Slider from '../../components/ui/Slider.svelte';
  import Button from '../../components/ui/Button.svelte';
  import type { ParkSettings, RowSettings, TreeSettings } from '../../lib/workspace/vegetation';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  type Props =
    | { kind: 'park'; value: ParkSettings; disabled?: boolean; count?: number; onchange: (p: Partial<ParkSettings>) => void }
    | { kind: 'row'; value: RowSettings; disabled?: boolean; count?: number; onchange: (p: Partial<RowSettings>) => void }
    | { kind: 'tree'; value: TreeSettings; disabled?: boolean; count?: number; onchange: (p: Partial<TreeSettings>) => void };
  let props: Props = $props();
</script>

<div class="veg">
  {#if props.kind === 'park'}
    {@const v = props.value}
    {@const set = props.onchange}
    <Slider label={t('Tree spacing')} unit="m" value={v.spacing} min={0} max={30} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ spacing: x })} />
    {#if v.spacing < 2}<p class="muted small">{t('Lawn without trees. Increase the spacing to plant trees.')}</p>{/if}
    <Slider label={t('Tree height')} unit="m" value={v.height} min={3} max={30} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ height: x })} />
    <Slider label={t('Variation')} unit="%" value={Math.round(v.variation * 100)} min={0} max={50} step={5} decimals={0} disabled={props.disabled} onchange={(x) => set({ variation: x / 100 })} />
    <Slider label={t('Distance from edge')} unit="m" value={v.edge} min={0} max={10} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ edge: x })} />
    <Button variant="secondary" size="small" icon="refresh" stretch disabled={props.disabled} onclick={() => set({ seed: (v.seed % 9999) + 1 })}>{t('Scatter again')}</Button>
    <p class="muted small">{t('Trees keep clear of buildings, roads and parking and follow them when they move.')}</p>
  {:else if props.kind === 'row'}
    {@const v = props.value}
    {@const set = props.onchange}
    <Slider label={t('Spacing')} unit="m" value={v.spacing} min={2} max={30} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ spacing: x })} />
    <Slider label={t('Tree height')} unit="m" value={v.height} min={3} max={30} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ height: x })} />
  {:else}
    {@const v = props.value}
    {@const set = props.onchange}
    <Slider label={t('Tree height')} unit="m" value={v.height} min={2} max={35} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ height: x })} />
    <Slider label={t('Crown diameter')} unit="m" value={v.crown} min={1.5} max={25} step={0.5} decimals={1} disabled={props.disabled} onchange={(x) => set({ crown: x })} />
  {/if}
  {#if props.count !== undefined && props.kind !== 'tree'}
    <div class="kv"><span>{t('Trees')}</span><strong>{formatNumber(props.count, 0)}</strong></div>
  {/if}
</div>

<style>
  .veg {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .muted {
    color: var(--tinte-2);
  }
  .small {
    font-size: var(--ui-fs-1);
    margin: 0;
  }
  .kv {
    display: flex;
    justify-content: space-between;
    font-size: var(--ui-fs-2, 13px);
  }
  .kv strong {
    font-family: var(--font-mono, 'Geist Mono Variable', monospace);
    font-weight: var(--p-gewicht-betont);
  }
</style>
