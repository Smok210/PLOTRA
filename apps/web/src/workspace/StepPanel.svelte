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
  import LocationControls from './location/LocationControls.svelte';
  import StatisticsPanel, { statisticsView } from './panels/StatisticsPanel.svelte';
  import SunShadowPanel from './panels/SunShadowPanel.svelte';
  import ScenariosPanel from './panels/ScenariosPanel.svelte';
  import RenderPanel from './panels/RenderPanel.svelte';
  import DesignPanel from './panels/DesignPanel.svelte';
  import FloorPlanPanel from './panels/FloorPlanPanel.svelte';
  import ModeOverviewPanel from './panels/ModeOverviewPanel.svelte';
  import { modePreset } from '../lib/modes/presets';
  import { foldedUnder, stepLayout, stepName } from '../lib/modes/stepBar';
  import { getWorkspace } from '../lib/workspace/context';
  import { persisted } from '../lib/stores/ui';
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

  type Sub = 'objects' | 'layers' | 'analysis' | 'generator' | 'plans' | 'overview' | 'figures' | 'sun' | 'scenarios' | 'render';
  /** `step`: Unterreiter, der in einen anderen Schritt wechselt (eingeklappte Grundrisse, Dok. 61 §5.2) */
  type SubTab = { key: Sub; icon: string; label: string; step?: Step };
  const mode = $derived(ws.project?.effectiveMode);
  const preset = $derived(modePreset(mode));
  const layout = $derived(stepLayout(mode));
  const SUBS = $derived<Record<Step, SubTab[]>>({
    // Varianten im ersten Schritt (2026-11-13): weitere Variante auf demselben Grundstück anlegen, bevor entworfen wird
    site: [
      { key: 'objects', icon: 'list', label: t('Objects') },
      // kurz „Karten“ (Fachkarten: Bodenrichtwert, B-Plan, Schutzgebiete, Zensus)
      { key: 'layers', icon: 'layers', label: t('Maps') },
      { key: 'scenarios', icon: 'scenarios', label: t('Scenarios') }
    ],
    // Standort-Tool (Dok. 59, 18.11.2026): eigener Schritt; der bisherige Reiter „Standort“ ist dort der Steckbrief rechts
    location: [{ key: 'analysis', icon: 'step-location', label: t('Location analysis') }],
    // Entwicklung: Grundrisse eingeklappt unter Baukörper – als zweiter Unterreiter, der in den Schritt Grundrisse wechselt
    design: [
      { key: 'generator', icon: 'zone-gen', label: t('Generator') },
      ...foldedUnder(mode, 'design').map((st) => ({ key: 'plans' as Sub, icon: 'step-plans', label: stepName(st, mode), step: st }))
    ],
    // eingeklappt (Entwicklung) bzw. ausgeblendet (Städtebau): der Weg zurück zum Elternschritt steht als erster Reiter da
    plans:
      layout.folded.plans || layout.hidden.includes('plans')
        ? [
            { key: 'generator', icon: 'zone-gen', label: stepName('design', mode), step: 'design' },
            { key: 'plans', icon: 'step-plans', label: t('Floor plans') }
          ]
        : [{ key: 'plans', icon: 'step-plans', label: t('Floor plans') }],
    // rechte Spalte in Auswerten je Modus: Entwicklung/Städtebau zuerst eine Übersicht, Entwurf wie bisher die Kennzahlen
    review: [
      ...(preset.review.length ? [{ key: 'overview' as Sub, icon: 'chart', label: t('Overview') }] : []),
      { key: 'figures', icon: 'chart', label: t('Key figures') },
      { key: 'sun', icon: 'sun', label: t('Sun & Shadow') },
      { key: 'render', icon: 'image', label: t('AI render') }
    ]
  });
  const subStore = persisted<Record<string, Sub>>('stepPanelSub', { site: 'objects', location: 'analysis', design: 'generator', plans: 'plans', review: 'figures' });
  const subs = $derived(SUBS[ws.step]);
  /** gemerkter Reiter je Schritt; in Auswerten je Modus (die Übersicht steht nur in Entwicklung und Städtebau vorn) */
  const subKey = $derived(ws.step === 'review' && preset.review.length ? `review.${preset.id}` : ws.step);
  // Reiter, die nur in einen anderen Schritt wechseln, sind nie der Inhalt dieses Schritts
  const own = $derived(subs.filter((s) => !s.step));
  const sub = $derived(own.find((s) => s.key === $subStore[subKey])?.key ?? own[0].key);
  function pick(s: SubTab) {
    if (s.step) ws.setStep(s.step);
    else subStore.update((m) => ({ ...m, [subKey]: s.key }));
  }

  // Sonnenanalyse läuft nur, solange ihre Seite offen ist (vorher: rechtes Panel „Sonne“)
  $effect(() => {
    if (!(ws.step === 'review' && sub === 'sun')) ws.sun.active = false;
  });
</script>

<aside class="step-panel" aria-label={t('Step panel')}>
  <header class="head">
    {#if subs.length > 1}
      <div class="subs" role="tablist" aria-label={t('Sections')}>
        {#each subs as s (s.key)}
          {@const on = !s.step && sub === s.key}
          <button role="tab" class="sub" class:on aria-selected={on} data-sub={s.key} onclick={() => pick(s)}>{s.label}</button>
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
          {:else}{t('All {n} areas kept', { n: ws.setbacks.areas.length })}<span class="rule"><span class="wert">{formatNumber(0.4, 2)} H</span> · {t('min.')} <span class="wert">{formatNumber(3, 1)} m</span></span>{/if}
          {#if ws.setbacks?.notes}<span class="street-note">{t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes })}</span>{/if}
        </span>
        <!-- Schalter als Wertzeile wie auf der Website: Name links gedämpft, Kippschalter rechts -->
        <span class="check-show">
          <Toggle checked={ws.showSetbacks} label={t('Show in the scene')} onchange={(v) => ws.setShowSetbacks(v)} />
        </span>
      </span>
    </div>
    {#if ws.showSetbacks && ws.setbacks}
      <!-- Legende an der Stelle, wo die Abstandsflächen eingeschaltet werden -->
      <div class="check-legend"><Legend legend={setbackLegend(!!ws.setbacks?.context?.length, !!ws.setbacks?.notes)} compact /></div>
    {/if}
  {/if}

  <div class="body hk-scroll">
    {#if sub === 'overview'}<ModeOverviewPanel sections={preset.review} />
    {:else if sub === 'objects'}<SiteObjectsPanel />
    {:else if sub === 'layers'}<MapLayersPanel />
    {:else if sub === 'analysis'}<LocationControls />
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
      <!-- Hauptknopf der Ansicht ist Exportieren – außer der Teilschritt hat einen eigenen (Sonne, Varianten,
           Rendering, Tabelle mit „Wohnungsmix optimieren“): dann bleibt es bei einem violetten Knopf je Ansicht -->
      <Button variant={sub === 'figures' && $statisticsView === 'charts' ? 'primary' : 'secondary'} size="small" icon="download" onclick={onExport}>{t('Export')}</Button>
    </footer>
  {/if}
</aside>

<style>
  /* Website-Sprache (18.11.2026): angedocktes Panel wie `.wb-panel` im App-Fenster von plotra.ai –
     oben, links, unten bündig, Panelweiß mit Haarlinie rechts, Kopf 44 px, Titel 13,5/600. */
  .step-panel {
    position: absolute;
    top: 0;
    left: 0;
    bottom: 0;
    width: var(--ws-panel-w);
    z-index: 20;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--panel);
    border-right: 1px solid var(--linie);
    color: var(--tinte);
  }
  .head {
    display: flex;
    align-items: stretch;
    gap: 0;
    padding: 0 4px 0 12px;
    border-bottom: 1px solid var(--linie);
    min-height: 44px;
    flex: none;
  }
  .head > :global(button:not(.sub)) {
    align-self: center;
    flex: none;
  }
  .head > :global(button:not(.sub) + button) {
    margin-left: 2px;
  }
  .spacer {
    flex: 1;
  }
  /* drei Unterreiter passen in 300 px (12 px, gleiches Gewicht wie die Reiter der Website); längere Sprachen
     scrollen waagerecht statt umzubrechen */
  .subs {
    display: flex;
    gap: 8px;
    min-width: 0;
    flex: 0 1 auto;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .subs::-webkit-scrollbar {
    display: none;
  }
  .title {
    align-self: center;
    margin: 0;
    color: var(--tinte);
    font-size: var(--ui-fs-titel);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .sub {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
    font-weight: 500;
    letter-spacing: -0.01em;
    white-space: nowrap;
    transition: color 160ms var(--kurve);
  }
  .sub::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--v-500);
    transform: scaleX(0);
    transition: transform 160ms var(--kurve);
  }
  .sub:hover {
    color: var(--tinte);
  }
  .sub.on {
    color: var(--tinte);
  }
  .sub.on::after {
    transform: scaleX(1);
  }
  .sub:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
    border-radius: var(--r-reiter);
  }
  /* Prüfzeile Abstandsflächen als Prüfprotokoll-Zeile (.br-protokoll): Statusring, Regel, Schalter rechts */
  .check-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 16px;
    padding: 12px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte-2);
    flex: none;
  }
  .check-row::before {
    content: '';
    flex: none;
    align-self: flex-start;
    margin-top: 3px;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 3px solid var(--g-600);
    background: var(--salbei);
  }
  .check-row.bad::before {
    border-color: var(--ui-warn);
    background: var(--ui-warn-soft);
  }
  .check-legend {
    margin: 8px 16px 0;
    flex: none;
  }
  .check-row.bad .check-state {
    color: var(--ui-warn-text);
  }
  .check-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: 1.4;
  }
  .check-title {
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .check-state {
    font-size: var(--ui-fs-1);
  }
  .check-show {
    display: block;
    margin-top: 8px;
  }
  .check-show :global(.toggle) {
    display: flex;
    flex-direction: row-reverse;
    justify-content: space-between;
    width: 100%;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  /* Regel als eigene, leise Zeile unter dem Ergebnis: Satz in DM Sans, nur die Werte in DM Mono */
  .check-state :global(.street-note) {
    display: block;
    color: #a86b12;
    font-size: 11.5px;
    line-height: 1.4;
  }
  .check-state :global(.rule) {
    display: block;
    color: var(--tinte-2);
    font-size: 11.5px;
    line-height: 1.4;
  }
  .check-state :global(.rule .wert) {
    font: 400 11.5px/1.4 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--linie);
    background: var(--panel);
    flex: none;
  }
  /* passen beide Handlungen nicht in eine Zeile, steht jede in voller Breite */
  .foot > :global(.btn) {
    flex: 1 1 auto;
  }
  .foot > .spacer {
    flex: 0 0 0;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px 16px 18px;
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
  /* Der eine gestaltete Moment im Arbeitsbereich (wie `.wb-panel > *`): beim Schritt- oder Reiterwechsel steigen die
     ersten Bausteine des Panels versetzt 6 px auf. Panel-Öffnen: von links, 240 ms. Ohne Bewegung: Endzustand. */
  @media (prefers-reduced-motion: no-preference) {
    .step-panel {
      animation: panel-in 240ms var(--kurve) backwards;
    }
    .body > :global(*) {
      animation: panel-rise 420ms var(--kurve) backwards;
    }
    .body > :global(:nth-child(2)) {
      animation-delay: 50ms;
    }
    .body > :global(:nth-child(3)) {
      animation-delay: 100ms;
    }
    .body > :global(:nth-child(4)) {
      animation-delay: 150ms;
    }
    .body > :global(:nth-child(n + 5)) {
      animation-delay: 200ms;
    }
  }
  @keyframes panel-in {
    from {
      opacity: 0;
      transform: translateX(-8px);
    }
  }
  @keyframes panel-rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .sub::after {
      transition: none;
    }
  }
  @media (max-width: 900px) {
    .step-panel {
      width: min(var(--ws-panel-w), calc(100vw - 6rem));
    }
  }
</style>
