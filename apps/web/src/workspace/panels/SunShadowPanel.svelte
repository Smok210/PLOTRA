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
  import { scenarioPrisms } from '../../lib/scene/scenarioPrisms';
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
    const out: Prism[] = scenarioPrisms(ws.objects);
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
    { value: 'shadows', label: t('Shadows') },
    { value: 'sun', label: t('Direct sun hours') },
    { value: 'vsc', label: t('VSC') }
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
    <span class="lbl wert">{fmtTime(ws.sun.minutes)}</span>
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
      <span class="muted small wert">{fmtTime(ws.sun.from)} – {fmtTime(ws.sun.to)}</span>
    </div>
  {/if}
  {#if res}
    <div class="section">
      <span class="lbl">{res.mode === 'sun' ? t('Filter sun hours [h]') : t('Filter VSC [%]')}</span>
      <div class="gradient" style:background="linear-gradient(to right, {palette.join(', ')})"></div>
      <RangeSlider label={t('Filter')} min={0} max={1} step={0.01} bind:low={ws.analysisFilter[0]} bind:high={ws.analysisFilter[1]} />
      <div class="legend-scale muted small wert"><span>0</span><span>{res.max.toFixed(res.mode === 'sun' ? 0 : 1)} {res.unit}</span></div>
    </div>
    <div class="section">
      <span class="lbl">{t('Facade distribution')}</span>
      <div class="histogram" role="img" aria-label={t('Facade distribution histogram')}>
        {#each res.histogram as h, i (i)}
          {@const frac = (i + 0.5) / res.histogram.length}
          <div class="bar-col" class:muted={frac < ws.analysisFilter[0] || frac > ws.analysisFilter[1]}>
            <span class="pct">{h > 0.02 ? Math.round(h * 100) + ' %' : ''}</span>
            <span class="bar" style:height="{Math.max(2, h * 100)}%" style:background={palette[Math.min(palette.length - 1, Math.floor(frac * palette.length))]}></span>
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
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien, Vorgaben als Segmentschiene (gewählt weiß mit
     violettem Ring), Zeiten/Achsen in DM Mono. Die Sonnenstunden-Farbskala ist eine Datenskala, kein Schmuckverlauf. */
  .desc {
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
    margin: 8px 0 0;
  }
  .section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 14px 0;
    padding-top: 14px;
    border-top: 1px solid var(--linie-2);
  }
  .lbl {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .lbl.wert {
    color: var(--tinte);
  }
  .date {
    display: grid;
    grid-template-columns: 1fr 4.5rem;
    gap: 8px;
  }
  .pills {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
  }
  .pill {
    font-size: var(--ui-fs-1);
    font-weight: 500;
    padding: 5px 4px;
    border-radius: var(--r-reiter);
    color: var(--tinte-2);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .pill.tabular {
    font-family: var(--font-family-mono);
    font-size: 11.5px;
  }
  .pill:hover {
    color: var(--tinte);
  }
  .pill.active {
    background: #fff;
    color: var(--tinte);
    font-weight: 600;
    box-shadow: 0 0 0 1px var(--v-500);
  }
  .pill.tabular.active {
    font-weight: 500;
  }
  .pill:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .small {
    font-size: var(--ui-fs-1);
  }
  .muted {
    color: var(--tinte-2);
  }
  .small.wert {
    font-weight: 400;
    font-size: 11px;
  }
  /* Datenskala (Sonnenstunden/VSC) */
  .gradient {
    height: 8px;
    border-radius: var(--r-balken);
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
    border-bottom: 1px solid var(--linie);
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
    border-radius: var(--r-balken) var(--r-balken) 0 0;
  }
  .pct {
    font: 400 10.5px var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
</style>
