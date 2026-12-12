<script lang="ts">
  // Außenanlagen am Grundstück (Dok. 73): Schalter, Maße der Wege, Hofteilung, Baumdichte und Kennzahlen.
  import Slider from '../../components/ui/Slider.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { outdoorPlans, outdoorSettings, type OutdoorSettings } from '../../lib/workspace/outdoor';
  import type { PlotraObject, ZoneObject } from '../../lib/types';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    zone: ZoneObject;
  }
  let { zone }: Props = $props();
  const ws = getWorkspace();
  const s = $derived(outdoorSettings(zone));
  const plan = $derived(outdoorPlans(ws.objects).find((p) => p.plotId === zone.id) ?? null);
  // Grundstücke sind meist gesperrt (gegen Verschieben); die Sperre gilt der Geometrie, nicht den Außenanlagen
  const disabled = $derived(ws.readOnly);

  function set(patch: Partial<OutdoorSettings>) {
    ws.update(zone.id, (x) => ({ ...x, properties: { ...x.properties, outdoor: { ...((x as ZoneObject).properties.outdoor ?? {}), ...patch } } }) as PlotraObject);
  }
  const pct = (a: number) => (plan && plan.stats.plotArea > 0 ? `${formatNumber((a / plan.stats.plotArea) * 100, 0)} %` : '');
</script>

<section class="outdoor">
  <div class="head">
    <h4>{t('Outdoor spaces')}</h4>
    <Toggle checked={s.enabled} {disabled} hideLabel label={t('Plan outdoor spaces automatically')} onchange={(v) => set({ enabled: v })} />
  </div>
  {#if s.enabled}
    <p class="muted small">{t('Green strip, entrance paths, a path around the buildings, courtyard paths and trees follow the buildings automatically.')}</p>
    <SegmentedControl
      label={t('Courtyard')}
      stretch
      value={s.courtyard}
      options={[
        { value: 'paths', label: t('Courtyard with paths') },
        { value: 'green', label: t('Courtyard all green') }
      ]}
      onchange={(v) => set({ courtyard: v as OutdoorSettings['courtyard'] })}
    />
    {#if s.courtyard === 'paths'}
      <!-- Wegenetz aus Wunschlinien (Dok. 120) ist die Vorgabe; der Weg rings ums Haus (Dok. 73) bleibt wählbar -->
      <SegmentedControl
        label={t('Path layout')}
        stretch
        value={s.layout}
        options={[
          { value: 'network', label: t('Path network') },
          { value: 'ring', label: t('Around the buildings') }
        ]}
        onchange={(v) => set({ layout: v as OutdoorSettings['layout'] })}
      />
    {/if}
    <Slider label={t('Green strip at the facade')} unit="m" value={s.fringe} min={0.4} max={5} step={0.1} decimals={1} {disabled} onchange={(v) => set({ fringe: v })} />
    {#if s.courtyard === 'paths' && s.layout === 'ring'}
      <Slider label={t('Path around the buildings')} unit="m" value={s.ring} min={1} max={5} step={0.1} decimals={1} {disabled} onchange={(v) => set({ ring: v })} />
    {/if}
    <Slider label={t('Entrance paths')} unit="m" value={s.entrance} min={1.2} max={5} step={0.1} decimals={1} {disabled} onchange={(v) => set({ entrance: v })} />
    {#if s.courtyard === 'paths'}
      <Slider label={t('Courtyard paths')} unit="m" value={s.courtyardPath} min={1} max={4} step={0.1} decimals={1} {disabled} onchange={(v) => set({ courtyardPath: v })} />
    {/if}
    <Slider label={t('Area per tree')} unit="m²" value={s.treeArea} min={0} max={400} step={10} decimals={0} {disabled} onchange={(v) => set({ treeArea: v })} />
    <Button variant="secondary" size="small" icon="refresh" stretch {disabled} onclick={() => set({ seed: (s.seed % 9999) + 1 })}>{t('New layout')}</Button>
    {#if plan}
      <div class="kv"><span>{t('Green area')}</span><strong>{formatNumber(plan.stats.greenArea, 0)} m² · {pct(plan.stats.greenArea)}</strong></div>
      <div class="kv"><span>{t('Paved area')}</span><strong>{formatNumber(plan.stats.pavedArea, 0)} m² · {pct(plan.stats.pavedArea)}</strong></div>
      <div class="kv"><span>{t('Trees')}</span><strong>{formatNumber(plan.stats.trees, 0)}</strong></div>
      {#if !plan.stats.buildingArea}<p class="muted small">{t('No buildings on this plot yet.')}</p>{/if}
    {/if}
  {/if}
</section>

<style>
  .outdoor {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 12px;
    margin-top: 4px;
    border-top: 1px solid var(--linie);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  h4 {
    margin: 0;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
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
