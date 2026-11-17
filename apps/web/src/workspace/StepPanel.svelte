<script lang="ts">
  // Linkes Panel: Inhalt des aktiven Ablauf-Schritts (Redesign 2026-11-09). Ein Panel zur Zeit,
  // Unterseiten als Piktogramm-Reiter. Die Fachpanels selbst sind unverändert eingebunden.
  import Legend from '../components/ui/Legend.svelte';
  import { setbackLegend } from '../lib/workspace/legends';
  import Icon from '../components/ui/Icon.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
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

  interface Props {
    contextBuildings: ContextBuildingNormalized[];
    onClose: () => void;
    onCompare: (ids: string[]) => void;
    onExport: () => void;
    onLayouts: () => void;
    onShare: () => void;
  }
  let { contextBuildings, onClose, onCompare, onExport, onLayouts, onShare }: Props = $props();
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
      { key: 'render', icon: 'sparkles', label: t('AI render') }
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
          <button role="tab" class="sub" class:on={sub === s.key} aria-selected={sub === s.key} onclick={() => pick(s.key)} use:tooltip={{ text: s.label, placement: 'bottom' }}>
            <Icon name={s.icon} size={16} />
            {#if sub === s.key}<span>{s.label}</span>{/if}
          </button>
        {/each}
      </div>
    {:else}
      <span class="single"><Icon name={subs[0].icon} size={16} /> {subs[0].label}</span>
    {/if}
    <span class="spacer"></span>
    {#if ws.step === 'site' && !ws.readOnly}
      <IconButton size="small" icon="image" label={t('Upload reference')} onclick={() => (ws.uploadOpen = true)} />
    {:else if ws.step === 'review'}
      <!-- Vergleich aller Varianten (leere Auswahl = alle); angelegt werden Varianten im ersten Schritt -->
      <IconButton size="small" icon="step-compare" label={t('Compare all scenarios')} onclick={() => onCompare([])} />
      <IconButton size="small" icon="layout" label={t('Presentation sheets')} onclick={onLayouts} />
      <IconButton size="small" icon="download" label={t('Export')} onclick={onExport} />
      {#if !ws.readOnly}<IconButton size="small" icon="share" label={t('Share project')} onclick={onShare} />{/if}
    {/if}
    <IconButton size="small" icon="chevron-left" label={t('Collapse panel')} onclick={onClose} />
  </header>

  {#if ws.step === 'review' && sub === 'figures'}
    <!-- Prüfung Abstandsflächen direkt bei den Kennzahlen (vorher in „View options“ versteckt) -->
    <div class="check-row" class:bad={ws.showSetbacks && !!ws.setbacks?.violations}>
      <Icon name="setback" size={18} />
      <span class="check-text">
        <span class="check-title">{t('Setback areas')}</span>
        <span class="check-state">
          {#if !ws.showSetbacks}{t('Show in the scene and check')}
          {:else if ws.setbacksLoading && !ws.setbacks}{t('Checking…')}
          {:else if !ws.setbacks}{t('No buildings to check.')}
          {:else if ws.setbacks.violations}{t('{n} wall(s) violate · {area} m² off the plot or overlapping', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })}
          {:else}{t('All {n} areas OK (0.4 H, min. 3 m)', { n: ws.setbacks.areas.length })}{/if}
        </span>
      </span>
      <Toggle checked={ws.showSetbacks} label={t('Setback areas')} hideLabel onchange={(v) => ws.setShowSetbacks(v)} />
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
    align-items: center;
    gap: 4px;
    padding: 8px 8px 8px 10px;
    border-bottom: 1px solid var(--ui-line);
    min-height: 48px;
  }
  .spacer {
    flex: 1;
  }
  .subs {
    display: flex;
    gap: 2px;
    padding: 2px;
    border-radius: 9px;
    background: var(--ui-sunken);
  }
  .sub {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    font-weight: 500;
    white-space: nowrap;
    transition: background var(--ui-fast) var(--ui-ease), color var(--ui-fast) var(--ui-ease);
  }
  .sub:hover {
    color: var(--ui-text);
  }
  .sub.on {
    background: var(--ui-surface);
    color: var(--ui-text);
    box-shadow: 0 1px 2px rgba(27, 24, 24, 0.08);
  }
  .single {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
    padding-left: 2px;
  }
  .check-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 10px 12px 0;
    padding: 10px 12px;
    border-radius: var(--ui-r);
    background: var(--ui-sunken);
    color: var(--ui-text-2);
  }
  .check-legend {
    margin: 6px 12px 0;
    padding: 0 12px;
  }
  .check-row.bad {
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
  }
  .check-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }
  .check-title {
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  .check-state {
    font-size: var(--ui-fs-1);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 14px 14px 18px;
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
  @media (max-width: 900px) {
    .step-panel {
      width: min(var(--ws-panel-w), calc(100vw - 6rem));
    }
  }
</style>
