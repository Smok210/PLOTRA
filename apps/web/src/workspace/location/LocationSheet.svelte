<script lang="ts">
  // Standort-Tool (Dok. 59, Nutzerentscheidung 18.11.2026): Blatt des Schritts „Standort“. Deckt die Szene ab wie das
  // Grundriss-Blatt (PlanSheet): rechts neben dem Schrittpanel, kein Inspektor. Mitte der 2D-Analyseplan (LocationMap),
  // rechts die Kennzahlen (LocationDetails, Reiter „Ansicht“ | „Steckbrief“). Schmale Blätter: Plan in voller Breite,
  // Kennzahlen als Schublade von unten. Solange geladen oder gerechnet wird, zeigt der Plan selbst die Ladeanzeige (Ringe
  // 250 / 500 / 1000 m mit umlaufendem Strahl, „Umgebung wird kartiert …“ – LocationMap).
  import Spinner from '../../components/ui/Spinner.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import LocationMap from './LocationMap.svelte';
  import LocationDetails from './LocationDetails.svelte';
  import OutputMenu from './OutputMenu.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, viewLabel, viewCaption } from '../../lib/workspace/siteMap.svelte';
  import { siteAnalysis } from '../../lib/workspace/siteAnalysis.svelte';
  import { notify } from '../../lib/stores/ui';
  import { t, intlLocale } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);
  const map = $derived(siteMap.map);
  const st = $derived(siteMap.status);
  /** noch kein Plan, aber er kommt: der Plan zeigt die Ladeanzeige */
  const waiting = $derived(!map && (st === 'idle' || st === 'loading' || st === 'running'));
  /** Plan zu sehen, aber nicht der des aktuellen Grundstücks: der Server liefert den zuletzt berechneten Plan des Projekts,
   *  wenn der für dieses Grundstück fehlt (Rechnung fehlgeschlagen, keine Kartendaten, kein Grundstück) */
  const stale = $derived(!!map && st === 'unavailable');
  /** Dok. 74 Stufe 4: Kennzahlen und Bewertung stehen im linken Panel – der Plan hat die volle Breite. Nur der Freigabe-Link
   *  (ohne Schrittpanel) behält die rechte Spalte, und auch das nur mit freigegebenem Plan. */
  const solo = $derived(siteMap.sharedView ? !map : true);
  type SketchTool = 'arrow' | 'line' | 'area' | 'text';
  const SKETCH: { kind: SketchTool; icon: string; label: () => string }[] = [
    { kind: 'arrow', icon: 'sketch-arrow', label: () => t('Draw arrow') },
    { kind: 'line', icon: 'sketch-line', label: () => t('Draw line') },
    { kind: 'area', icon: 'sketch-area', label: () => t('Draw area') },
    { kind: 'text', icon: 'sketch-text', label: () => t('Place text') }
  ];
  function pickSketch(tool: SketchTool) {
    siteMap.tool = siteMap.tool === tool ? 'select' : tool;
    siteMap.selectedShape = null;
    // Skizzen sind in den Schichten ausgeblendet
    if (siteMap.tool !== 'select' && siteMap.view === 'layers') siteMap.setView('reach');
  }

  // schmale Blätter: Kennzahlen als Schublade; ein gewähltes Ziel öffnet sie
  let detailsOpen = $state(false);
  $effect(() => {
    if (siteMap.selectedPoi) detailsOpen = true;
  });

  function openProfile() {
    // Steckbrief-Daten stehen in „Bewertung“ im linken Panel
    siteMap.detailTab = 'suitability';
    ws.setPanelOpen(true);
  }
  // Neu berechnen: „Wird aktualisiert …“ bleibt mindestens 700 ms stehen (schnelle Antworten sind sonst unsichtbar), und ist
  // der neue Plan da, bestätigt eine Meldung mit dem Stand. Fehler meldet der Speicher selbst (refresh).
  const MIN_UPDATING_MS = 700;
  let holdUpdating = $state(false);
  let recalcPending = false;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  function recalc() {
    recalcPending = true;
    holdUpdating = true;
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = setTimeout(() => (holdUpdating = false), MIN_UPDATING_MS);
    void siteMap.refresh();
    // ein Knopf für beides: Analyseplan und Standortdaten (früher „Neu laden“ im Steckbrief)
    if (siteAnalysis.status !== 'running') void siteAnalysis.refresh();
  }
  $effect(() => () => {
    if (holdTimer) clearTimeout(holdTimer);
  });
  let lastSt: typeof siteMap.status = siteMap.status;
  $effect(() => {
    const now = st;
    const was = lastSt;
    lastSt = now;
    if (!recalcPending || now === was || now === 'running' || now === 'loading') return;
    recalcPending = false;
    if (was === 'running' && now === 'ready' && map) {
      const date = new Date(map.computedAt).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' });
      notify.success(t('Location analysis recalculated · as of {date}', { date }), t('Recalculated'));
    }
  });
  const updating = $derived(!!map && (st === 'running' || holdUpdating));
  function retry() {
    if (canEdit && st === 'unavailable') void siteMap.refresh();
    else void siteMap.load();
  }
</script>

<section class="loc-sheet" class:with-panel={ws.panelOpen} aria-label={t('Location analysis')} data-testid="location-sheet">
  <header class="bar">
    <span class="titles"><span class="title">{viewLabel(siteMap.view)}</span>
    <span class="caption">{viewCaption(siteMap.view, siteMap.mode)}</span></span>
    <span class="spacer"></span>
    {#if updating}
      <span class="state" role="status"><Spinner size={12} /> {t('Updating…')}</span>
    {/if}
    {#if siteMap.saveState === 'failed'}
      <!-- Änderungen nicht gespeichert: der Speicher versucht es weiter; hier sofort erneut -->
      <span class="state warn" role="status"><Icon name="alert" size={13} /> {t('Not saved')}</span>
      <IconButton size="small" icon="refresh" label={t('Save again')} description={t('Your sketches and edits are kept in this window until they are saved.')} onclick={() => siteMap.flushEdits()} />
    {/if}
    {#if map && canEdit}
      <!-- Skizzieren im Plankopf (Dok. 74 Stufe 4), nicht mehr in der linken Spalte -->
      <span class="sketch" role="toolbar" aria-label={t('Sketch')}>
        {#each SKETCH as s (s.kind)}
          <IconButton size="small" icon={s.icon} label={s.label()} selected={siteMap.tool === s.kind} pressed={siteMap.tool === s.kind} onclick={() => pickSketch(s.kind)} />
        {/each}
      </span>
    {/if}
    {#if map}
      {#if canEdit && !updating}
        <IconButton size="small" icon="refresh" label={t('Recalculate')} description={t('Recalculate the analysis plan from the current plot and map data')} onclick={recalc} />
      {/if}
      <!-- Ausgabe nur hier (Berichtsblatt, SVG, 3D): ein Menü statt Symbolknöpfen und Block in der rechten Spalte -->
      <OutputMenu />
    {/if}
    <span class="details-toggle" class:hidden={solo}>
      <IconButton size="small" icon="panel" label={detailsOpen ? t('Hide key figures') : t('Show key figures')} pressed={detailsOpen} selected={detailsOpen} onclick={() => (detailsOpen = !detailsOpen)} />
    </span>
  </header>

  {#if stale}
    <!-- der gezeigte Plan gehört nicht zum aktuellen Grundstück: deutlich sagen, warum, und was zu tun ist -->
    <div class="notice" role="alert">
      <Icon name="alert" size={14} />
      <span class="notice-text">
        <strong>{t('This plan shows an earlier plot.')}</strong>
        {#if siteMap.reason === 'no-plot'}
          {t('The current scenario has no plot yet.')}
        {:else if siteMap.reason === 'no-plan-data'}
          {t('Our own map file does not cover the current plot yet.')}
        {:else if siteMap.reason === 'not-shared'}
          {t('The analysis for this scenario is not shared.')}
        {:else}
          {t('The analysis for the current plot could not be calculated.')}
        {/if}
      </span>
      {#if siteMap.reason === 'no-plot' && !siteMap.sharedView}
        <Button variant="secondary" size="small" icon="step-site" onclick={() => ws.setStep('site')}>{t('To the site')}</Button>
      {:else if siteMap.reason !== 'no-plan-data' && siteMap.reason !== 'not-shared' && !siteMap.sharedView}
        <Button variant="secondary" size="small" icon="refresh" onclick={retry}>{t('Try again')}</Button>
      {/if}
    </div>
  {/if}

  <div class="content" class:details-open={detailsOpen} class:solo>
    <div class="plan">
      {#if map || waiting}
        <!-- ohne Plan läuft darin die Ladeanzeige (Ringe und Strahl um die Mitte, „Umgebung wird kartiert …“) -->
        <LocationMap />
      {:else if st === 'unavailable'}
        <div class="state-box">
          <Icon name="step-location" size={28} />
          {#if siteMap.sharedView}
            <strong>{t('The location analysis is not shared')}</strong>
            <span>{siteMap.reason === 'not-shared' || !siteMap.reason
              ? t('This link does not include the location analysis yet. Project members see it in the Location step.')
              : t('There is no analysis plan for this scenario yet. It appears here as soon as a project member has opened the Location step.')}</span>
          {:else if siteMap.reason === 'no-plot'}
            <strong>{t('No plot yet')}</strong>
            <span>{t('The location analysis starts from the plot. Draw or import it in the Site step; the plan is then calculated automatically.')}</span>
            <div class="state-actions">
              <Button variant="primary" size="small" icon="step-site" onclick={() => ws.setStep('site')}>{t('To the site')}</Button>
              <Button variant="secondary" size="small" icon="refresh" onclick={() => siteMap.load()}>{t('Check again')}</Button>
            </div>
          {:else if siteMap.reason === 'no-plan-data'}
            <strong>{t('No surroundings data for this place yet')}</strong>
            <span>{t('Our own map file does not cover this location yet. It is updated weekly; the plan is calculated as soon as data is available. The fact sheet on the right already works.')}</span>
            <Button variant="secondary" size="small" onclick={openProfile}>{t('Open fact sheet')}</Button>
          {:else}
            <strong>{t('The analysis plan could not be calculated')}</strong>
            <span>{t('Something went wrong during the calculation. Try again; if it keeps failing, we look into it.')}</span>
            <Button variant="secondary" size="small" icon="refresh" onclick={retry}>{t('Try again')}</Button>
          {/if}
        </div>
      {:else}
        <div class="state-box">
          <Icon name="alert" size={26} />
          <strong>{t('The analysis plan could not be loaded')}</strong>
          <span>{t('The connection to the server failed. Check your connection and try again.')}</span>
          <Button variant="secondary" size="small" icon="refresh" onclick={retry}>{t('Try again')}</Button>
        </div>
      {/if}
    </div>
    {#if !solo}
      <aside class="side" aria-label={t('Key figures')}>
        <LocationDetails />
      </aside>
    {/if}
  </div>
</section>

<style>
  .sketch {
    display: inline-flex;
    gap: 2px;
    padding-right: 8px;
    margin-right: 2px;
    border-right: 1px solid var(--linie-2);
  }
  /* wie PlanSheet .sheet (02.12.2026): das Blatt füllt die Szene ganz – kein Fenster im Fenster mehr; links eine Haarlinie
     zum Panel. Unten ohne Werkzeugleiste (im Schritt Standort gibt es keine Szenen-Werkzeuge), daher bis zum unteren Rand. */
  .loc-sheet {
    position: absolute;
    inset: 0;
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    container-type: inline-size;
    container-name: loc-sheet;
    background: var(--white);
    border-left: 1px solid var(--hairline);
  }
  /* Panel eingeklappt: oben links steht der Schritt-Chip zum Öffnen (32 px) – das Blatt beginnt darunter */
  .loc-sheet:not(.with-panel) {
    top: calc(var(--ws-gap) * 2 + 32px);
    border-top: 1px solid var(--hairline);
  }
  .loc-sheet.with-panel {
    left: var(--ws-left, var(--ws-panel-w));
  }
  @media (prefers-reduced-motion: no-preference) {
    .loc-sheet {
      animation: loc-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
    }
  }
  @keyframes loc-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 64px;
    padding: var(--p-abstand-zeile) var(--p-abstand-zeile) var(--p-abstand-zeile) var(--p-abstand-gruppe); /* 02.12.2026: Kopf 12/16 */
    border-bottom: 1px solid var(--fog);
    background: var(--white);
    color: var(--tinte-2);
    white-space: nowrap;
    flex: none;
  }
  .titles { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .title {
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    color: var(--ink);
  }
  .caption {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .spacer {
    flex: 1;
  }
  .state {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
  }
  .state.warn {
    color: var(--ui-danger);
    font-weight: var(--p-gewicht-betont);
  }
  .state-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
  }
  .details-toggle {
    display: none;
  }
  /* Freigabe-Link: keine Kennzahlen – die Schublade bleibt zu */
  .details-toggle.hidden {
    display: none;
  }
  /* Hinweis unter der Kopfzeile: gezeigter Plan gehört zu einem früheren Grundstück */
  .notice {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px 8px 16px;
    border-bottom: 1px solid var(--linie);
    background: var(--frost-50);
    color: var(--tinte);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    flex: none;
  }
  .notice > :global(svg) {
    flex: none;
    color: var(--v-500);
  }
  .notice-text {
    flex: 1;
    min-width: 0;
  }
  .notice-text strong {
    font-weight: var(--p-gewicht-betont);
    margin-right: 4px;
  }
  .content {
    position: relative;
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
  }
  .content.solo {
    grid-template-columns: minmax(0, 1fr);
  }
  /* Plan: eigene Ebenen (Legende, Maßstab) setzt LocationMap; unten links bleibt Platz für den Assistenten-Knopf
     (48 px hoch, mit dem Abstand des Arbeitsbereichs bündig zur Blattunterkante, + 12 px Luft) */
  .content {
    --loc-safe-bottom-left: calc(48px + 12px);
    /* Legende unten neben dem Assistenten-Knopf (48 px breit, 12 px vom Rand) */
    --loc-legend-left: calc(12px + 48px + 10px);
  }
  .plan {
    position: relative;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: var(--flaeche-plan);
  }
  .side {
    min-width: 0;
    min-height: 0;
    border-left: 1px solid var(--linie);
    background: var(--panel);
  }
  .state-box {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 24px;
    text-align: center;
    color: var(--tinte-2);
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-text);
  }
  .state-box > span {
    max-width: 44ch;
  }
  .state-box strong {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    font-size: var(--ui-fs-3);
  }
  .state-actions :global(.btn) {
    margin-top: 8px;
  }
  .state-box > :global(.btn) {
    margin-top: 8px;
  }
  /* schmales Blatt: Plan in voller Breite, Kennzahlen als Schublade von unten (Knopf in der Kopfzeile) */
  @container loc-sheet (max-width: 820px) {
    .caption {
      display: none;
    }
    .details-toggle {
      display: inline-flex;
    }
    .content {
      grid-template-columns: minmax(0, 1fr);
    }
    .side {
      position: absolute;
      left: 0;
      right: 0;
      /* unten links schwebt der Assistenten-Knopf (48 px, bündig zur Blattunterkante): die Schublade endet über ihm, sonst
         deckt er auch bei ganz nach oben gerolltem Inhalt die ersten Buchstaben der unteren Zeilen ab */
      bottom: var(--loc-safe-bottom-left);
      height: min(50%, 460px);
      z-index: 5;
      border: 1px solid var(--linie);
      border-left: 0;
      border-right: 0;
      border-radius: var(--r-panel);
      overflow: hidden;
      box-shadow: var(--schatten-schwebe);
      transform: translateY(calc(100% + var(--loc-safe-bottom-left) + 12px));
      visibility: hidden;
      transition:
        transform var(--p-dauer-wechsel) var(--p-kurve-aus),
        visibility 0s linear 240ms;
    }
    .details-open .side {
      transform: none;
      visibility: visible;
      transition: transform var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .side,
    .details-open .side {
      transition: none;
    }
  }
</style>
