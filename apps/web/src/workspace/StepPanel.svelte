<script lang="ts">
  // Linkes Panel: Inhalt des aktiven Ablauf-Schritts (Redesign 2026-11-09). Ein Panel zur Zeit,
  // Unterseiten als Textreiter (17.11.: ohne Piktogramme, alle Wörter sichtbar). Die Fachpanels selbst sind unverändert eingebunden.
  import FixWithAgent from './agent/FixWithAgent.svelte';
  import { untrack } from 'svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Button from '../components/ui/Button.svelte';
  import Reiter from '../components/ui/Reiter.svelte';
  import SiteObjectsPanel from './panels/SiteObjectsPanel.svelte';
  import MapLayersPanel from './panels/MapLayersPanel.svelte';
  import LocationControls from './location/LocationControls.svelte';
  import StatisticsPanel, { statisticsView } from './panels/StatisticsPanel.svelte';
  import SunShadowPanel from './panels/SunShadowPanel.svelte';
  import SolarPanel from './panels/SolarPanel.svelte';
  import { solarFor, solarLand, solarSettingsOf, solarSettingsStore } from '../lib/workspace/solarSettings';
  import { solarState } from '../lib/workspace/solarState.svelte';
  import RenderPanel from './panels/RenderPanel.svelte';
  import DesignPanel from './panels/DesignPanel.svelte';
  import FloorPlanPanel from './panels/FloorPlanPanel.svelte';
  import ModeOverviewPanel from './panels/ModeOverviewPanel.svelte';
  import { modePreset } from '../lib/modes/presets';
  import { foldedUnder, stepLayout, stepName } from '../lib/modes/stepBar';
  import { getWorkspace } from '../lib/workspace/context';
  import { projectLoad } from '../lib/workspace/projectLoad.svelte';
  import { persisted } from '../lib/stores/ui';
  import type { ContextBuildingNormalized } from '../lib/types';
  import type { Step } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';
  import Toggle from '../components/ui/Toggle.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { panelKopf } from './panelKopf.svelte';

  interface Props {
    contextBuildings: ContextBuildingNormalized[];
    onClose: () => void;
    onExport: () => void;
    /** Präsentationsblätter direkt (Dok. 74 Stufe 5), nicht mehr nur über den Export-Dialog */
    onReport?: () => void;
  }
  let { contextBuildings, onClose, onExport, onReport }: Props = $props();
  const ws = getWorkspace();

  type Sub = 'objects' | 'layers' | 'analysis' | 'generator' | 'plans' | 'overview' | 'figures' | 'sun' | 'solar' | 'render';
  /** `step`: Unterreiter, der in einen anderen Schritt wechselt (eingeklappte Grundrisse, Dok. 61 §5.2) */
  type SubTab = { key: Sub; icon: string; label: string; step?: Step };
  const mode = $derived(ws.project?.effectiveMode);
  const preset = $derived(modePreset(mode));
  const layout = $derived(stepLayout(mode));
  const SUBS = $derived<Record<Step, SubTab[]>>({
    // Varianten stehen seit Dok. 74 Stufe 2 am Variantennamen in der Kopfleiste (VariantOverview), nicht mehr hier
    // Nutzer 27.11.2026: Karten, Analysekarten (Umwelt, B-Pläne) und eigene Pläne zuerst; Objekte ein-/ausblenden danach
    site: [
      { key: 'layers', icon: 'layers', label: t('Maps & analyses') },
      { key: 'objects', icon: 'list', label: t('Objects') }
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
            // 02.12.2026: derselbe Name wie im Schritt Baukörper („Generator“), vorher hieß der Reiter je nach Weg anders
            { key: 'generator', icon: 'zone-gen', label: t('Generator'), step: 'design' },
            { key: 'plans', icon: 'step-plans', label: t('Floor plans') }
          ]
        : [{ key: 'plans', icon: 'step-plans', label: t('Floor plans') }],
    // rechte Spalte in Auswerten je Modus: Entwicklung/Städtebau zuerst eine Übersicht, Entwurf wie bisher die Kennzahlen
    review: [
      // Übersicht des Arbeitsmodus steht seit Dok. 74 Stufe 5 oben in „Kennzahlen“ (kein eigener Reiter mehr)
      { key: 'figures', icon: 'chart', label: t('Key figures') },
      // kurze Namen, damit vier Reiter in die 300 px passen (vorher „KI-R…“ abgeschnitten, Dok. 74 §8)
      { key: 'sun', icon: 'sun', label: t('Sun') },
      // Solar (Dok. 129): Dachflächen, Belegung, Solarpflicht
      { key: 'solar', icon: 'solar', label: t('Solar') }
    ],
    // Visualisierung als eigenes Werkzeug (11.12.2026, Nutzer: „Auswerten › Bilder zu versteckt“)
    visualize: [{ key: 'render', icon: 'camera', label: t('Visualise') }]
  });
  /** Modus-Kennwerte oben in „Kennzahlen“: ohne die Abschnitte, die die Kennzahlen selbst zeigen (Fläche, Grundstück) */
  const overviewSections = $derived(preset.review.filter((s) => s !== 'yield' && s !== 'ratios'));
  const subStore = persisted<Record<string, Sub>>('stepPanelSub2', { site: 'layers', location: 'analysis', design: 'generator', plans: 'plans', review: 'figures' });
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

  // Ein Einstieg statt drei (02.12.2026): das Panel gleitet nur beim Öffnen per Zeiger herein (panel-in); beim Schritt- oder
  // Reiterwechsel per Zeiger steigen die Bausteine gestaffelt auf (Markierklasse `wechsel` am {#key}-Element, danach wieder
  // entfernt, damit Umschalten in den Unterpanels nichts nachspielt). Per Taste und unter dem Projekt-Ladebild: kein Einstieg.
  const instant = untrack(() => ws.lastInputKeyboard || projectLoad.open);
  const bodyKey = $derived(`${ws.step}:${sub}`);
  let wechsel = $state(false);
  let lastBodyKey = '';
  let wechselTimer: ReturnType<typeof setTimeout> | undefined;
  $effect.pre(() => {
    const k = bodyKey;
    untrack(() => {
      const changed = lastBodyKey !== '' && k !== lastBodyKey;
      lastBodyKey = k;
      if (!changed) return;
      clearTimeout(wechselTimer);
      wechsel = !ws.lastInputKeyboard && !projectLoad.open;
      // Staffel endet nach 80 + 240 ms; danach gilt die Klasse nicht mehr für neu eingehängte Bausteine
      if (wechsel) wechselTimer = setTimeout(() => (wechsel = false), 400);
    });
  });
  $effect(() => () => clearTimeout(wechselTimer));

  // „So rendern“ aus dem Fassaden-Editor (Dok. 76 §21) und Innenansicht aus dem Grundriss: Werkzeug Visualisieren öffnen
  let renderSeen = 0;
  $effect(() => {
    const r = ws.renderRequest;
    if (!r || r === renderSeen) return;
    renderSeen = r;
    untrack(() => {
      if (ws.step !== 'visualize') ws.setStep('visualize');
    });
  });


  // Prüfzeile Solarpflicht in den Kennzahlen (nur, wenn im Land eine Pflicht gilt und sie die Gebäude trifft)
  // Prüfzeile: dieselbe Rechnung wie der Reiter (mit Ertrag und Verschattung, sobald der Reiter sie einmal geholt hat)
  const solarCheck = $derived.by(() => {
    if (ws.step !== 'review' || sub !== 'figures') return null;
    const s = solarSettingsOf($solarSettingsStore, ws.evaluationId);
    const withYield = !!solarState.yields || !!solarState.shade || solarState.approx;
    return solarFor(ws.objects, s, solarLand(), withYield ? solarState.kwhOf(s.racking, ws.referencePoint[1]) : undefined).result.duty;
  });

  // Sonnenanalyse läuft nur, solange ihre Seite offen ist (vorher: rechtes Panel „Sonne“)
  $effect(() => {
    if (!(ws.step === 'review' && sub === 'sun')) ws.sun.active = false;
  });
</script>

<aside class="step-panel" class:instant aria-label={t('Step panel')}>
  <!-- Kopf (Nutzer 19.12.2026): Reiter, die das ganze Panel umschalten, stehen hier oben über einer durchgehenden Linie;
       ohne Reiter der Schrittname. Keine Grundstückszeile mehr (stand in jedem Schritt, ohne Nutzen). -->
  <header class="head" class:mit-reiter={subs.length > 1 || !!panelKopf.reiter}>
    {#if subs.length > 1}
      <!-- Unterreiter des Schritts; Reiter, die in einen anderen Schritt wechseln, sind nie gewählt -->
      <div class="subs">
        <Reiter
          value={sub}
          items={subs.map((s) => ({ value: s.key, label: s.label }))}
          ariaLabel={t('Sections')}
          onchange={(k) => {
            const s = subs.find((x) => x.key === k);
            if (s) pick(s);
          }}
        />
      </div>
    {:else if panelKopf.reiter}
      <div class="subs"><Reiter value={panelKopf.reiter.value} items={panelKopf.reiter.items} ariaLabel={panelKopf.reiter.ariaLabel} onchange={(k) => panelKopf.reiter?.onchange(k)} /></div>
    {:else}
      <h2 class="title">{stepName(ws.step, mode)}</h2>
    {/if}
    <span class="spacer"></span>
    <IconButton size="small" icon="x" label={t('Collapse panel')} onclick={onClose} />
  </header>
  {#if subs.length > 1 && panelKopf.reiter}
    <!-- Reiter des Bausteins unter den Schritt-Reitern, noch im Kopf -->
    <div class="head head--zweite mit-reiter"><div class="subs"><Reiter value={panelKopf.reiter.value} items={panelKopf.reiter.items} ariaLabel={panelKopf.reiter.ariaLabel} onchange={(k) => panelKopf.reiter?.onchange(k)} /></div></div>
  {/if}
  {#if panelKopf.mitErweitert > 0 && !ws.readOnly}
    <!-- Standard zeigt nur das Nötige; Erweitert blendet die zusätzlichen Einstellungen ein (Nutzer 19.12.2026) -->
    <div class="erweitert">
      <span>{t('Advanced settings')}</span>
      <Toggle checked={panelKopf.erweitert} label={t('Advanced settings')} hideLabel onchange={(v) => panelKopf.setErweitert(v)} />
    </div>
  {/if}


  {#if ws.step === 'review' && sub === 'figures'}
    <!-- Prüfung Abstandsflächen direkt bei den Kennzahlen. Die Prüfung läuft im Hintergrund (Baukörper, Auswerten);
         ein- und ausgeblendet werden die Flächen nur in der Ansichtsleiste, die Legende steht in der Szene (Dok. 74) -->
    <div class="check-row" class:bad={!!ws.setbacks?.violations}>
      <span class="check-text">
        <span class="check-title">{t('Setback areas')}</span>
        <span class="check-state">
          {#if ws.setbacksLoading && !ws.setbacks}{t('Checking…')}
          {:else if !ws.setbacks}{t('No buildings to check.')}
          {:else if ws.setbacks.violations}{t('{n} wall(s) violate · {area} m² off the plot or overlapping', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })}
          {:else}{t('All {n} areas kept', { n: ws.setbacks.areas.length })}<span class="rule">{t('Depth {f} H, at least {m} m', { f: formatNumber(ws.setbacks.rules?.factor ?? 0.4, 1), m: formatNumber(ws.setbacks.rules?.minDepth ?? 3, 0) })}</span>{/if}
          {#if ws.setbacks?.notes}<span class="street-note">{t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes })}</span>{/if}
        </span>
        {#if ws.setbacks?.violations}<FixWithAgent prompt={t('The setback check shows {n} wall(s) that violate the setback areas ({area} m² off the plot or overlapping). Fix them with as few changes as possible and keep as much floor area as possible. If that would cost a lot of floor area, ask me first and show me the options.', { n: ws.setbacks.violations, area: Math.round(ws.setbacks.conflictArea) })} />{/if}
      </span>
    </div>
  {/if}
  {#if ws.step === 'review' && sub === 'figures' && solarCheck}
    <!-- Solarpflicht (Dok. 129 §2): gleiche Rechnung wie der Reiter Solar; Klick öffnet ihn -->
    <button type="button" class="check-row check-btn" class:bad={!solarCheck.ok} onclick={() => subStore.update((m) => ({ ...m, [subKey]: 'solar' }))}>
      <span class="check-text">
        <span class="check-title">{t('Solar obligation')}</span>
        <span class="check-state">{solarCheck.ok ? t('Met') : t('Not met')}{#if solarCheck.quota}{' · '}{t('{a} of {b} of the roof area', { a: `${formatNumber(Math.round(solarCheck.basisArea ? (solarCheck.achieved / solarCheck.basisArea) * 100 : 0), 0)} %`, b: `${formatNumber(Math.round(solarCheck.share * 100), 0)} %` })}{/if}</span>
      </span>
      <Icon name="chevron-right" size={14} />
    </button>
  {/if}

  <!-- Schritt- oder Reiterwechsel per Zeiger: die Bausteine steigen gestaffelt auf (Briefing 83 §2.6, 02.12.2026) -->
  {#key bodyKey}
  <div class="body hk-scroll" class:wechsel>
    {#if sub === 'overview' || (sub === 'figures' && overviewSections.length)}<ModeOverviewPanel sections={overviewSections} />{/if}
    {#if sub === 'overview'}
    {:else if sub === 'objects'}<SiteObjectsPanel />
    {:else if sub === 'layers'}<MapLayersPanel />
    {:else if sub === 'analysis'}<LocationControls />
    {:else if sub === 'generator'}<DesignPanel />
    {:else if sub === 'plans'}<FloorPlanPanel />
    {:else if sub === 'figures'}<StatisticsPanel />
    {:else if sub === 'sun'}<SunShadowPanel {contextBuildings} />
    {:else if sub === 'solar'}<SolarPanel {contextBuildings} />
    {:else}<RenderPanel />{/if}
  </div>
  {/key}

  {#if ws.step === 'review'}
    <!-- Aktionen des Schritts Auswerten in eigener Fußzeile, damit der Kopf nicht überläuft -->
    <footer class="foot">
      <!-- Dok. 74 Stufe 5: „Bericht“ öffnet die Präsentationsblätter direkt, „Dateien“ den Export (CAD, Tabellen, Bild).
           Hauptknopf ist der Bericht – außer der Teilschritt hat einen eigenen (Sonne, Bilder, Tabelle mit „Mix optimieren“) -->
      <Button variant={sub === 'figures' && $statisticsView === 'charts' ? 'primary' : 'secondary'} size="small" icon="print" onclick={() => onReport?.()}>{t('Report')}</Button>
      <Button variant="secondary" size="small" icon="download" onclick={onExport}>{t('Files')}</Button>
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
    background: var(--white);
    border-right: 1px solid var(--fog);
    color: var(--tinte);
    /* Grundschrift des Panels (17.12.2026): ohne sie erbten Bausteine ohne eigene Größe 16 px vom Browser (Solar lief über den Rand) */
    font-size: var(--p-text-ui);
    line-height: var(--p-zeile-ui);
  }
  /* Schwebt mit Glasrand nur frei über der Szene (Brand Guidelines 19.12.2026). Liegt ein Blatt daneben (Standort,
     Grundriss, Fassade), bleibt es angedockt: Glas an Glas bzw. Glas an Blatt störte (Nutzer 19.12.2026). freeArea misst
     das Panel, --ws-left wächst von selbst mit. Telefon bleibt angedockt. */
  @media (min-width: 641px) {
    :global(.viewport:not(.blatt-offen)) > .step-panel {
      top: 10px;
      left: 10px;
      bottom: 10px;
      border-right: 0;
      border-radius: var(--p-radius-flaeche);
      box-shadow: var(--p-panel-schatten-glas);
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--p-abstand-inline); /* Abstände nach Ebenen 02.12.2026: Kopf 16 vorn / 12 hinten, Elemente innen 8, Text-Zusätze 8 */
    padding: 0 var(--p-abstand-zeile) 0 var(--p-abstand-gruppe);
    min-height: 50px; /* Kopf ohne Linie (19.12.2026) */
    flex: none;
  }
  .spacer {
    flex: 1;
  }
  .title {
    margin: 0;
    color: var(--ink);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: 0;
  }
  /* Reiter im Kopf: volle Kopfhöhe, gewählt mit 2-px-Tintenlinie auf der durchgehenden Kopflinie – so liest man,
     dass sie das ganze Panel umschalten (Nutzer 19.12.2026) */
  .head.mit-reiter {
    align-items: stretch;
    border-bottom: 1px solid var(--p-farbe-linie);
  }
  .head.mit-reiter > :global(:last-child) {
    align-self: center;
  }
  .head--zweite {
    min-height: 42px;
  }
  .subs {
    display: flex;
    min-width: 0;
    flex: 0 1 auto;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .subs :global(.reiter-wurzel),
  .subs :global(.reiter) {
    height: 100%;
  }
  .subs :global(.reiter-punkt) {
    height: 100%;
  }
  .subs :global(.reiter-punkt[data-state='active'])::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    background: var(--p-farbe-text);
  }
  /* Schalter „Erweiterte Einstellungen“ gleich unter dem Kopf: eine leise Zeile, Schalter rechts */
  .erweitert {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-abstand-inline);
    padding: 10px var(--p-abstand-zeile) 2px var(--p-abstand-gruppe);
    flex: none;
    font-size: var(--p-schrift-12);
    color: var(--p-farbe-text-2);
  }
  .subs::-webkit-scrollbar {
    display: none;
  }
  /* Prüfzeile Abstandsflächen als Prüfprotokoll-Zeile (.br-protokoll): Statusring, Regel, Schalter rechts */
  .check-row {
    display: flex;
    align-items: center;
    gap: var(--p-abstand-bedien);
    margin: 0;
    padding: 12px 16px;
    border-bottom: 1px solid var(--fog);
    color: var(--tinte-2);
    flex: none;
  }
  .check-btn {
    width: 100%;
    text-align: left;
    background: none;
    border-left: 0;
    border-right: 0;
    border-top: 0;
    font: inherit;
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
    .check-btn:hover {
      background: var(--hover);
    }
  }
  .check-btn:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: -2px;
  }
  .check-row::before {
    content: '';
    flex: none;
    align-self: flex-start;
    margin-top: 2px;
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1.5px solid var(--g-600); /* Statusring zeichnet wie ein Icon: 1,5 px */
    background: var(--salbei);
  }
  .check-row.bad::before {
    border-color: var(--ui-warn-line);
    background: var(--ui-warn-soft);
  }
  .check-row.bad .check-state {
    color: var(--ui-warn-text);
  }
  .check-text :global(.fix) {
    align-self: flex-start;
    margin: var(--p-abstand-bedien) 0 0 -8px;
  }
  .check-text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    line-height: var(--p-zeile-klein);
  }
  .check-title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .check-state {
    font-size: var(--ui-fs-1);
  }
  /* Regel als eigene, leise Zeile unter dem Ergebnis: Satz in Geist, nur die Werte in Geist Mono Variable */
  .check-state :global(.street-note) {
    display: block;
    color: var(--graphite-100);
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-klein);
  }
  .check-state :global(.rule) {
    display: block;
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-klein);
  }
  .check-state :global(.rule .wert) {
    font: var(--p-gewicht-normal) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--fog);
    background: var(--white);
    flex: none;
  }
  /* passen beide Handlungen nicht in eine Zeile, steht jede in voller Breite */
  .foot > :global(.btn) {
    flex: 1 1 auto;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px 16px 24px;
  }
  /* the section tab already names the content: the inner panel titles are dropped, their actions stay */
  .body > :global(.header-wrapper .title-section) {
    display: none;
  }
  .body > :global(.header-wrapper) {
    justify-content: flex-end;
    margin-bottom: var(--p-abstand-bedien);
  }
  .body > :global(.header-wrapper:empty) {
    display: none;
  }
  /* Der eine gestaltete Moment im Arbeitsbereich (wie `.wb-panel > *`): beim Schritt- oder Reiterwechsel per Zeiger steigen die
     ersten Bausteine des Panels 6 px auf – Inhaltswechsel höchstens 240 ms, Staffelung höchstens 80 ms (02.12.2026).
     Panel-Öffnen per Zeiger: von links, 240 ms. Per Taste (`.instant`) und ohne Bewegung: Endzustand. */
  @media (prefers-reduced-motion: no-preference) {
    .step-panel:not(.instant) {
      animation: panel-in var(--p-dauer-wechsel) var(--p-kurve-aus) backwards;
    }
    .body.wechsel > :global(*) {
      animation: panel-rise var(--p-dauer-wechsel) var(--p-kurve-aus) backwards;
    }
    .body.wechsel > :global(:nth-child(2)) {
      animation-delay: 40ms;
    }
    .body.wechsel > :global(:nth-child(n + 3)) {
      animation-delay: 80ms;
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
  @media (max-width: 900px) {
    .step-panel {
      width: min(var(--ws-panel-w), calc(100vw - 6rem));
    }
  }
</style>
