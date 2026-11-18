<script lang="ts">
  // Linkes Panel: Inhalt des aktiven Ablauf-Schritts (Redesign 2026-11-09). Ein Panel zur Zeit,
  // Unterseiten als Textreiter (17.11.: ohne Piktogramme, alle Wörter sichtbar). Die Fachpanels selbst sind unverändert eingebunden.
  import Legend from '../components/ui/Legend.svelte';
  import { setbackLegend } from '../lib/workspace/legends';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import Toggle from '../components/ui/Toggle.svelte';
  import SiteObjectsPanel from './panels/SiteObjectsPanel.svelte';
  import MapLayersPanel from './panels/MapLayersPanel.svelte';
  import StatisticsPanel from './panels/StatisticsPanel.svelte';
  import SunShadowPanel from './panels/SunShadowPanel.svelte';
  import ScenariosPanel from './panels/ScenariosPanel.svelte';
  import RenderPanel from './panels/RenderPanel.svelte';
  import DesignPanel from './panels/DesignPanel.svelte';
  import FloorPlanPanel from './panels/FloorPlanPanel.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { persisted } from '../lib/stores/ui';
  import { tooltip } from '../lib/actions/tooltip';
  import type { ContextBuildingNormalized } from '../lib/types';
  import type { Step } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';

  interface Props {
    contextBuildings: ContextBuildingNormalized[];
    onClose: () => void;
    onCompare: (ids: string[]) => void;
    onExport: () => void;
    onLayouts: () => void;
    onShare: () => void;
  }
  // onLayouts/onShare: die Präsentationsblätter liegen im Export-Dialog, Teilen steht einmal in der Kopfzeile
  let { contextBuildings, onClose, onCompare, onExport }: Props = $props();
  const ws = getWorkspace();

  type Sub = 'objects' | 'layers' | 'generator' | 'plans' | 'figures' | 'sun' | 'scenarios' | 'render';
  const SUBS = $derived<Record<Step, { key: Sub; icon: string; label: string }[]>>({
    // Varianten im ersten Schritt (2026-11-13): weitere Variante auf demselben Grundstück anlegen, bevor entworfen wird
    site: [
      { key: 'objects', icon: 'list', label: t('Objects') },
      { key: 'layers', icon: 'layers', label: t('Map layers') },
      { key: 'scenarios', icon: 'scenarios', label: t('Scenarios') }
    ],
    design: [{ key: 'generator', icon: 'zone-gen', label: t('Generator') }],
    plans: [{ key: 'plans', icon: 'step-plans', label: t('Floor plans') }],
    review: [
      { key: 'figures', icon: 'chart', label: t('Key figures') },
      { key: 'sun', icon: 'sun', label: t('Sun & Shadow') },
      { key: 'render', icon: 'image', label: t('AI render') }
    ]
  });
  const subStore = persisted<Record<Step, Sub>>('stepPanelSub', { site: 'objects', design: 'generator', plans: 'plans', review: 'figures' });
  const subs = $derived(SUBS[ws.step]);
  const sub = $derived(subs.find((s) => s.key === $subStore[ws.step])?.key ?? subs[0].key);
  const pick = (k: Sub) => subStore.update((m) => ({ ...m, [ws.step]: k }));

  // Sonnenanalyse läuft nur, solange ihre Seite offen ist (vorher: rechtes Panel „Sonne“)
  $effect(() => {
    if (!(ws.step === 'review' && sub === 'sun')) ws.sun.active = false;
  });
</script>

<aside class="step-panel hk-float" aria-label={t('Step panel')}>
  <header class="head">
    {#if subs.length > 1}
      <div class="subs" role="tablist" aria-label={t('Sections')}>
        {#each subs as s (s.key)}
          <button role="tab" class="sub" class:on={sub === s.key} aria-selected={sub === s.key} onclick={() => pick(s.key)}>{s.label}</button>
        {/each}
      </div>
    {:else}
      <!-- ein Abschnitt: Überschrift statt eines Reiters, zwischen dem man nicht wählen kann -->
      <h2 class="title">{subs[0].label}</h2>
    {/if}
    <span class="spacer"></span>
    {#if ws.step === 'site' && !ws.readOnly}
      <IconButton size="small" icon="image" label={t('Upload reference')} onclick={() => (ws.uploadOpen = true)} />
    {/if}
    <IconButton size="small" icon="chevron-left" label={t('Collapse panel')} onclick={onClose} />
  </header>

  {#if ws.step === 'review' && sub === 'figures'}
    <!-- Prüfung Abstandsflächen direkt bei den Kennzahlen (vorher in „View options“ versteckt) -->
    <!-- Die Prüfung läuft im Hintergrund (Baukörper, Auswerten); der Schalter bestimmt nur, ob die Flächen in der Szene stehen -->
    <div class="check-row" class:bad={!!ws.setbacks?.violations}>
      <span class="check-text">
        <span class="check-title">{t('Setback areas')}</span>
        <span class="check-state">
          {#if ws.setbacksLoading && !ws.setbacks}{t('Checking…')}
          {:else if !ws.setbacks}{t('No buildings to check.')}
          {:else if ws.setbacks.violations}{t('{n} wall(s) violate · {area} m² off the plot or overlapping', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })}
          {:else}{t('All {n} areas kept', { n: ws.setbacks.areas.length })}<span class="rule">{formatNumber(0.4, 2)} H · {t('min.')} {formatNumber(3, 1)} m</span>{/if}
        </span>
      </span>
      <span use:tooltip={{ text: t('Show in the scene'), placement: 'top' }}>
        <Toggle checked={ws.showSetbacks} label={t('Show in the scene')} hideLabel onchange={(v) => ws.setShowSetbacks(v)} />
      </span>
    </div>
    {#if ws.showSetbacks && ws.setbacks}
      <!-- Legende an der Stelle, wo die Abstandsflächen eingeschaltet werden -->
      <div class="check-legend"><Legend legend={setbackLegend(!!ws.setbacks.context?.length)} compact /></div>
    {/if}
  {/if}

  <div class="body hk-scroll">
    {#if sub === 'objects'}<SiteObjectsPanel />
    {:else if sub === 'layers'}<MapLayersPanel />
    {:else if sub === 'generator'}<DesignPanel />
    {:else if sub === 'plans'}<FloorPlanPanel />
    {:else if sub === 'figures'}<StatisticsPanel />
    {:else if sub === 'sun'}<SunShadowPanel {contextBuildings} />
    {:else if sub === 'scenarios'}<ScenariosPanel {onCompare} />
    {:else}<RenderPanel />{/if}
  </div>

  {#if ws.step === 'review'}
    <!-- Aktionen des Schritts Auswerten in eigener Fußzeile, damit der Kopf nicht überläuft -->
    <footer class="foot">
      <Button variant="secondary" size="small" onclick={() => onCompare([])}>{t('Compare scenarios')}</Button>
      <span class="spacer"></span>
      <Button variant="secondary" size="small" icon="download" onclick={onExport}>{t('Export')}</Button>
    </footer>
  {/if}
</aside>

<style>
  .step-panel {
    position: absolute;
    top: var(--ws-gap);
    left: var(--ws-gap);
    bottom: calc(var(--ws-gap) + 64px);
    width: var(--ws-panel-w);
    z-index: 20;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    animation: panel-in 180ms var(--ui-ease);
  }
  .head {
    display: flex;
    align-items: stretch;
    gap: 4px;
    padding: 0 6px 0 12px;
    border-bottom: 1px solid var(--ui-line);
    min-height: 44px;
  }
  .head > :global(button:not(.sub)) {
    align-self: center;
  }
  .spacer {
    flex: 1;
  }
  .subs {
    display: flex;
    gap: 12px;
    min-width: 0;
  }
  .title {
    align-self: center;
    margin: 0;
    color: var(--ui-text);
    font-size: var(--ui-fs-1);
    font-weight: 500;
    letter-spacing: 0;
  }
  .sub {
    position: relative;
    display: flex;
    align-items: center;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
    font-weight: 500;
    white-space: nowrap;
    transition: color var(--ui-fast) var(--ui-ease);
  }
  .sub::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    background: var(--ui-select);
    transform: scaleX(0);
    transition: transform 150ms var(--ui-ease);
  }
  .sub:hover,
  .sub.on {
    color: var(--ui-text);
  }
  .sub.on::after {
    transform: scaleX(1);
  }
  .sub:focus-visible {
    outline: 2px solid var(--ui-select);
    outline-offset: 2px;
    border-radius: var(--ui-r-sm);
  }
  .check-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--ui-line);
    color: var(--ui-text-2);
  }
  .check-legend {
    margin: 8px 16px 0;
  }
  .check-row.bad {
    color: var(--ui-warn);
  }
  .check-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .check-title {
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  .check-state {
    font-size: var(--ui-fs-1);
  }
  /* Regel als eigene, leise Zeile unter dem Ergebnis */
  .check-state :global(.rule) {
    display: block;
    color: var(--ui-text-3);
    font-variant-numeric: tabular-nums;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-top: 1px solid var(--ui-line);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px;
  }
  /* the section tab already names the content: the inner panel titles are dropped, their actions stay */
  .body > :global(.header-wrapper .title-section) {
    display: none;
  }
  .body > :global(.header-wrapper) {
    justify-content: flex-end;
    margin-bottom: 6px;
  }
  .body > :global(.header-wrapper:empty) {
    display: none;
  }
  @keyframes panel-in {
    from {
      opacity: 0;
      transform: translateX(-8px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .step-panel {
      animation-name: panel-fade;
    }
    .sub::after {
      transition: none;
    }
  }
  @keyframes panel-fade {
    from {
      opacity: 0;
    }
  }
  @media (max-width: 900px) {
    .step-panel {
      width: min(var(--ws-panel-w), calc(100vw - 6rem));
    }
  }
</style>
