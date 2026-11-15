<script lang="ts">
  // Sonne & Schatten: Schatten live (DirectionalLight aus Sonnenstand), Direct sun hours & VSC clientseitig.
  import { onDestroy } from 'svelte';
  import PanelHeader from './PanelHeader.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import RangeSlider from '../../components/ui/RangeSlider.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { runAnalysis, SUN_PALETTE, VSC_PALETTE, type Prism } from '../../lib/scene/sunAnalysis';
  import { footprintPolygon, polylineToPolygon, transformPoints } from '../../lib/util/geo';
  import { buildingHeight } from '../../lib/workspace/statistics';
  import type { ContextBuildingNormalized } from '../../lib/types';
  import type { SunMode } from '../../lib/workspace/store.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  let { contextBuildings }: { contextBuildings: ContextBuildingNormalized[] } = $props();
  const ws = getWorkspace();
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SEASONS: [string, number, number][] = [
    ['Spring', 2, 20],
    ['Summer', 5, 21],
    ['Autumn', 8, 22],
    ['Winter', 11, 21]
  ];
  const daysIn = $derived(new Date(new Date().getFullYear(), ws.sun.month + 1, 0).getDate());
  const fmtTime = (m: number) => `${String(Math.floor(m / 60) % 25).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

  // Panel offen → Schatten aktiv
  ws.sun.active = true;
  onDestroy(() => (ws.sun.active = false));

  /** English source texts, translated at render time */
  const DESCRIPTIONS: Record<SunMode, string> = {
    shadows: 'Shows the shadows cast by buildings at the selected date and time.',
    sun: 'Simulates how many hours of direct sunlight each surface receives on the selected date and time range.',
    vsc: 'Vertical sky component: the amount of skylight reaching each facade (max. 39.6 %). Ground shows the sky view factor.'
  };

  function prisms(): Prism[] {
    const out: Prism[] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || o.properties.isVisible === false) continue;
      const d = o.detailing;
      if (d.type === 'detailed' && d.blocks.length && o.footprint.type === 'polyline') {
        for (const bl of d.blocks) {
          const poly = transformPoints(polylineToPolygon(bl.centerline, bl.widths?.length ? bl.widths : o.footprint.width, 'center'), o.transformation);
          out.push({ polygon: poly, height: bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight, scenario: true });
        }
      } else out.push({ polygon: transformPoints(footprintPolygon(o.footprint), o.transformation), height: buildingHeight(o), scenario: true });
    }
    if (ws.showContext) for (const b of contextBuildings) out.push({ polygon: b.polygon, height: b.height, scenario: false });
    return out;
  }

  async function run() {
    const view = ws.view;
    if (!view) return;
    ws.analysisRunning = true;
    await new Promise((r) => setTimeout(r, 30));
    try {
      const [lon, lat] = ws.referencePoint;
      ws.analysis = runAnalysis(
        ws.sun.mode === 'vsc' ? 'vsc' : 'sun',
        prisms(),
        { w: view.extent.w, h: view.extent.h, cx: view.extentCenter.x, cy: view.extentCenter.y },
        { year: new Date().getFullYear(), month: ws.sun.month, day: ws.sun.day, fromMinutes: ws.sun.from, toMinutes: ws.sun.to, lat, lon }
      );
      ws.analysisFilter = [0, 1];
    } finally {
      ws.analysisRunning = false;
    }
  }
  function remove() {
    ws.analysis = null;
  }
  const res = $derived(ws.analysis);
  const palette = $derived(res?.mode === 'vsc' ? VSC_PALETTE : SUN_PALETTE);
</script>

<PanelHeader title={t('Sun & Shadow')} />
<SegmentedControl
  label={t('Simulation')}
  variant="toggle"
  value={ws.sun.mode}
  onchange={(v) => {
    ws.sun.mode = v;
    if (res && ((v === 'vsc') !== (res.mode === 'vsc') || v === 'shadows')) remove();
  }}
  options={[
    { value: 'shadows', label: t('Shadows'), icon: 'clock' },
    { value: 'sun', label: t('Direct sun hours'), icon: 'sun' },
    { value: 'vsc', label: t('VSC'), icon: 'globe' }
  ]}
/>
{#if ws.sun.mode !== 'shadows'}<p class="desc">{t(DESCRIPTIONS[ws.sun.mode])}</p>{/if}

<div class="section">
  {#if ws.sun.mode === 'shadows'}
    <span class="lbl">{t('{month} {day}', { month: t(MONTHS[ws.sun.month]), day: ws.sun.day })}</span>
    <Slider
      value={new Date(new Date().getFullYear(), ws.sun.month, ws.sun.day).getTime() / 86400000 - new Date(new Date().getFullYear(), 0, 1).getTime() / 86400000}
      min={0}
      max={364}
      step={1}
      showInput={false}
      oninput={(v) => {
        const d = new Date(new Date().getFullYear(), 0, 1 + v);
        ws.sun.month = d.getMonth();
        ws.sun.day = d.getDate();
      }}
    />
  {:else if ws.sun.mode === 'sun'}
    <span class="lbl">{t('Date')}</span>
    <div class="date">
      <Select ariaLabel={t('Month')} size="small" stretch bind:value={ws.sun.month} options={MONTHS.map((m, i) => ({ value: i, label: t(m) }))} />
      <Select ariaLabel={t('Day')} size="small" bind:value={ws.sun.day} options={Array.from({ length: daysIn }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} />
    </div>
  {/if}
  {#if ws.sun.mode !== 'vsc'}
    <div class="pills" role="group" aria-label={t('Season presets')}>
      {#each SEASONS as [label, m, d] (label)}
        <button
          class="pill"
          class:active={ws.sun.month === m && ws.sun.day === d}
          aria-pressed={ws.sun.month === m && ws.sun.day === d}
          onclick={() => {
            ws.sun.month = m;
            ws.sun.day = d;
          }}>{t(label)}</button
        >
      {/each}
    </div>
  {/if}
</div>

{#if ws.sun.mode === 'shadows'}
  <div class="section">
    <span class="lbl">{fmtTime(ws.sun.minutes)}</span>
    <Slider bind:value={ws.sun.minutes} min={0} max={1439} step={15} showInput={false} />
    <div class="pills">
      {#each [9, 12, 15, 18] as h (h)}
        <button class="pill tabular" class:active={ws.sun.minutes === h * 60} aria-pressed={ws.sun.minutes === h * 60} onclick={() => (ws.sun.minutes = h * 60)}>{String(h).padStart(2, '0')}:00</button>
      {/each}
    </div>
  </div>
{:else}
  {#if ws.sun.mode === 'sun'}
    <div class="section">
      <span class="lbl">{t('Time range')}</span>
      <RangeSlider label={t('Time range')} min={0} max={1440} step={30} bind:low={ws.sun.from} bind:high={ws.sun.to} ticks={[0, 360, 720, 1080, 1440]} format={(v) => String(v / 60).padStart(2, '0')} />
      <span class="muted small">{fmtTime(ws.sun.from)} – {fmtTime(ws.sun.to)}</span>
    </div>
  {/if}
  {#if res}
    <div class="section">
      <span class="lbl">{res.mode === 'sun' ? t('Filter sun hours [h]') : t('Filter VSC [%]')}</span>
      <div class="gradient" style:background="linear-gradient(to right, {palette.join(', ')})"></div>
      <RangeSlider label={t('Filter')} min={0} max={1} step={0.01} bind:low={ws.analysisFilter[0]} bind:high={ws.analysisFilter[1]} />
      <div class="legend-scale muted small"><span>0</span><span>{res.max.toFixed(res.mode === 'sun' ? 0 : 1)} {res.unit}</span></div>
    </div>
    <div class="section">
      <span class="lbl">{t('Facade distribution')}</span>
      <div class="histogram" role="img" aria-label={t('Facade distribution histogram')}>
        {#each res.histogram as h, i (i)}
          {@const frac = (i + 0.5) / res.histogram.length}
          <div class="bar-col" class:muted={frac < ws.analysisFilter[0] || frac > ws.analysisFilter[1]}>
            <span class="pct">{h > 0.02 ? Math.round(h * 100) + ' %' : ''}</span>
            <span class="bar" style:height="{Math.max(2, h * 100)}%" style:background={`linear-gradient(${palette[Math.min(palette.length - 1, Math.floor(frac * palette.length))]}, ${palette[Math.min(palette.length - 1, Math.floor(frac * palette.length))]})`}></span>
          </div>
        {/each}
      </div>
      {#if !res.facades.length}<p class="muted small">{t('No scenario buildings – only the ground was analysed.')}</p>{/if}
    </div>
    <Button stretch onclick={remove}>{t('Remove simulation')}</Button>
  {:else}
    <Button variant="primary" stretch icon="play" loading={ws.analysisRunning} onclick={run}>{t('Run simulation')}</Button>
  {/if}
{/if}

<style>
  .desc {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    margin: 0.6rem 0;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin: 0.85rem 0;
  }
  .lbl {
    font-size: var(--fs-xs);
    color: var(--grey-600);
    font-weight: 500;
  }
  .date {
    display: grid;
    grid-template-columns: 1fr 4.5rem;
    gap: 0.4rem;
  }
  .pills {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.35rem;
  }
  .pill {
    font-size: var(--fs-2xs);
    padding: 6px 4px;
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-sm);
    color: var(--grey-600);
  }
  .pill.active {
    background: var(--green-100);
    border-color: var(--green-300);
    color: var(--green-600);
  }
  .small {
    font-size: var(--fs-2xs);
  }
  .gradient {
    height: 10px;
    border-radius: 3px;
  }
  .legend-scale {
    display: flex;
    justify-content: space-between;
  }
  .histogram {
    display: flex;
    align-items: flex-end;
    gap: 4px;
    height: 80px;
  }
  .bar-col {
    flex: 1;
    height: 100%;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 2px;
  }
  .bar-col.muted {
    opacity: 0.3;
  }
  .bar {
    width: 100%;
    border-radius: 2px 2px 0 0;
  }
  .pct {
    font-size: 9px;
    color: var(--grey-400);
  }
</style>
