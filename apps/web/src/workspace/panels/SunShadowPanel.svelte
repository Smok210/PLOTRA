<script lang="ts">
  // Sonne & Schatten: Schatten live (DirectionalLight aus Sonnenstand), Direct sun hours & VSC clientseitig.
  import { onDestroy } from 'svelte';
  import PanelHeader from './PanelHeader.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import RangeSlider from '../../components/ui/RangeSlider.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { onTerrain, runAnalysis, SUN_PALETTE, VSC_PALETTE, type Prism } from '../../lib/scene/sunAnalysis';
  import { scenarioPrisms } from '../../lib/scene/scenarioPrisms';
  import type { ContextBuildingNormalized } from '../../lib/types';
  import type { SunMode } from '../../lib/workspace/store.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { proposeSunImprovement, sharePct, type SunProposal } from '../../lib/workspace/sunImprove';
  import { formatNumber } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import type { PlotraObject } from '../../lib/types';

  let { contextBuildings }: { contextBuildings: ContextBuildingNormalized[] } = $props();
  const ws = getWorkspace();
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const SEASONS: [string, number, number][] = [
    ['Spring', 2, 20],
    ['Summer', 5, 21],
    ['Autumn', 8, 22],
    ['Winter', 11, 21]
  ];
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
    if (ws.showContext) for (const b of contextBuildings) out.push({ polygon: b.polygon, height: b.height, scenario: false, solidId: String(b.buildingId ?? b.id) });
    return out;
  }

  async function run() {
    const view = ws.view;
    if (!view) return;
    ws.analysisRunning = true;
    await new Promise((r) => setTimeout(r, 30));
    try {
      const [lon, lat] = ws.referencePoint;
      // 3D-Gelände: Prismen auf ihren Sockel, Hänge verschatten (onTerrain)
      const g = onTerrain(prisms(), view);
      ws.analysis = runAnalysis(
        ws.sun.mode === 'vsc' ? 'vsc' : 'sun',
        g.prisms,
        { w: view.extent.w, h: view.extent.h, cx: view.extentCenter.x, cy: view.extentCenter.y },
        { year: new Date().getFullYear(), month: ws.sun.month, day: ws.sun.day, fromMinutes: ws.sun.from, toMinutes: ws.sun.to, lat, lon },
        4,
        g.terrain
      );
      ws.analysisFilter = [0, 1];
    } finally {
      ws.analysisRunning = false;
    }
  }
  function remove() {
    ws.analysis = null;
  }
  // Besonnung verbessern (Planimetric „Improve sunlight“): Vorschlag gegen den Stand, auf dem er gerechnet wurde
  let improving = $state(false);
  let applying = $state(false);
  let proposal = $state.raw<{ base: PlotraObject[]; p: SunProposal | null } | null>(null);
  const current = $derived(proposal && proposal.base === ws.objects ? proposal.p : undefined);
  const hasProposal = $derived(!!current && (current.changes.length > 0 || current.redivided.length > 0));
  async function improve() {
    if (improving) return;
    improving = true;
    await new Promise((r) => setTimeout(r, 30));
    try {
      const base = ws.objects;
      const ctx = ws.showContext ? contextBuildings.map((b) => ({ polygon: b.polygon, height: b.height })) : [];
      // erst die Teilung (Engine, ohne Flächenverlust), dann die Absenkung
      proposal = { base, p: await proposeSunImprovement(base, ctx, ws.referencePoint, ws.readOnly ? {} : { redivide: (b) => ws.previewRegenerate(b) }) };
      // Ergebnis sichtbar machen: Einfärbung „Besonnung je Wohnung“
      if (proposal.p) ws.colorBy = 'unitSun';
    } finally {
      improving = false;
    }
  }
  async function applyProposal() {
    const p = current;
    if (!p || !(p.changes.length || p.redivided.length) || applying) return;
    applying = true;
    try {
      const ok = await ws.applySunImprovement(p.redivided, p.changes);
      if (ok) notify.success(p.changes.length ? (p.redivided.length ? t('Apartments re-divided and storeys lowered. Undo with Ctrl/⌘ + Z.') : t('Storeys lowered. Undo with Ctrl/⌘ + Z.')) : t('Apartments re-divided. Undo with Ctrl/⌘ + Z.'), t('Improve sunlight'));
      proposal = null;
    } finally {
      applying = false;
    }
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
    { value: 'sun', label: t('Sun hours') },
    { value: 'vsc', label: t('Sky') }
  ]}
/>

<!-- Dok. 74 Stufe 5: Datum über die vier Jahreszeiten (21.3., 21.6., 23.9., 21.12.) statt Tag-im-Jahr-Regler bzw. Monat/Tag -->
<div class="section">
  {#if ws.sun.mode !== 'vsc'}<span class="lbl">{t('{month} {day}', { month: t(MONTHS[ws.sun.month]), day: ws.sun.day })}</span>{/if}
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
  </div>
{:else}
  <!-- Sonnenstunden im Standard-Zeitraum 6–18 Uhr (Zeitraum-Regler entfällt, Dok. 74 §12) -->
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
    <span class="improve-tip" use:tooltip={{ text: t('Run simulation'), description: t(DESCRIPTIONS[ws.sun.mode]), placement: 'top' }}>
      <Button variant="primary" stretch icon="play" loading={ws.analysisRunning} onclick={run}>{t('Run simulation')}</Button>
    </span>
  {/if}
{/if}

<!-- Besonnung verbessern (Planimetric „Improve sunlight“): Verschatter je Runde um ein Geschoss absenken, Vorschlag mit Vorher/Nachher -->
<div class="section">
  <span class="lbl has-hint" use:tooltip={{ text: t('Sunlight per apartment'), description: t('First re-divides sections so that no apartment faces only the side with less than 1.5 h of sun on 21 March. Then lowers buildings or sections that still shade apartments of other buildings, one storey per round (at most 6 rounds, not below 3 storeys).') }}>{t('Sunlight per apartment')}</span>
  {#if current === null}
    <p class="muted small">{t('No apartments to assess. Detailed floor plans are needed.')}</p>
  {:else if current && !hasProposal}
    <p class="muted small">{t('No improvement found: {share} % of {count} apartments reach at least 1.5 h.', { share: sharePct(current.result.before.share), count: current.result.before.count })}</p>
  {:else if current}
    <dl class="proposal wert">
      <dt>{t('Apartments ≥ 1.5 h')}</dt>
      <dd>{sharePct(current.result.before.share)} % → <strong>{sharePct(current.result.after.share)} %</strong></dd>
      <dt>{t('Apartments')}</dt>
      <dd>{current.result.before.count} → {current.result.after.count}</dd>
      <dt>{t('Lost GFA')}</dt>
      <dd>{formatNumber(current.result.lostGfa, 0)} m²</dd>
      {#if current.redivided.length}
        <dt>{t('Re-divided buildings')}</dt>
        <dd>{current.redivided.length}{#if current.divided && current.changes.length}{' '}({sharePct(current.divided.share)} %){/if}</dd>
      {/if}
      {#if current.changes.length}
        <dt>{t('Lowered')}</dt>
        <dd>{t('{n} buildings/sections, {r} rounds', { n: current.changes.length, r: current.result.rounds })}</dd>
      {/if}
    </dl>
    {#if !ws.readOnly}
      <div class="row">
        <Button variant="primary" loading={applying} onclick={applyProposal}>{t('Apply')}</Button>
        <Button variant="ghost" disabled={applying} onclick={() => (proposal = null)}>{t('Discard')}</Button>
      </div>
    {/if}
  {/if}
  {#if !hasProposal}
    <!-- Hinweis am Knopf: das Übernehmen des Vorschlags verändert die Geometrie (Geschosse) -->
    <span class="improve-tip" use:tooltip={{ text: t('Improve sunlight'), description: t('Calculates a proposal first. Applying it changes the apartment division and the geometry: shading buildings lose storeys. Undo with Ctrl/⌘ + Z.'), placement: 'top' }}>
      <Button stretch icon="sun" loading={improving} disabled={ws.readOnly} onclick={improve}>{t('Improve sunlight')}</Button>
    </span>
  {/if}
</div>

<style>
  .improve-tip {
    display: flex;
  }
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien, Vorgaben als Segmentschiene (gewählt weiß mit
     violettem Ring), Zeiten/Achsen in Geist Mono Variable. Die Sonnenstunden-Farbskala ist eine Datenskala, kein Schmuckverlauf. */
  /* Abschnitt wie PanelSection: Haarlinie über die Panelbreite, Abstand 16 */
  .section {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-bedien);
    margin: var(--p-abstand-gruppe) calc(-1 * var(--p-abstand-gruppe));
    padding: var(--p-abstand-gruppe) var(--p-abstand-gruppe) 0;
    border-top: 1px solid var(--linie-2);
    min-width: 0;
  }
  .has-hint {
    align-self: flex-start;
    text-decoration: underline dotted var(--fog);
    text-underline-offset: 3px;
    cursor: help;
  }
  .lbl {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  .lbl.wert {
    color: var(--tinte);
  }
  /* 02.12.2026: Jahreszeiten sind Vorgaben fürs Datum, keine Einzelwahl – einzelne Knöpfe statt Segment-Spur
     (die Spur ließ erwarten, dass immer eine gewählt ist) */
  .pills {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: var(--p-abstand-bedien);
  }
  .pill {
    height: var(--h-bedien);
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    padding: 0 4px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-knopf);
    background: var(--white);
    color: var(--tinte);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus), transform var(--p-dauer-druck) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .pill:hover {
    background: var(--hover);
  }
}
  .pill.active {
    background: var(--white);
    color: var(--tinte);
    border-color: transparent;
    box-shadow: var(--wahl-kante);
  }
  .pill:active {
    transform: scale(0.97);
  }
  .pill:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .small {
    font-size: var(--ui-fs-1);
  }
  .muted {
    color: var(--tinte-2);
  }
  .small.wert {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-11);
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
  .proposal {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--p-abstand-inline) var(--p-abstand-zeile);
    margin: 0;
    font-size: var(--ui-fs-1);
  }
  .proposal dt {
    color: var(--tinte-2);
  }
  .proposal dd {
    margin: 0;
    text-align: right;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .pct {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
</style>
