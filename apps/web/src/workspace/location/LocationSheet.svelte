<script lang="ts">
  // Standort-Tool (Dok. 59, Nutzerentscheidung 18.11.2026): Blatt des Schritts „Standort“. Deckt die Szene ab wie das
  // Grundriss-Blatt (PlanSheet): rechts neben dem Schrittpanel, kein Inspektor. Mitte der 2D-Analyseplan (LocationMap),
  // rechts die Kennzahlen (LocationDetails, Reiter „Ansicht“ | „Steckbrief“). Schmale Blätter: Plan in voller Breite,
  // Kennzahlen als Schublade von unten. Solange gerechnet wird, steht der Umgebungs-Scan als Ladeanzeige im Plan.
  import Spinner from '../../components/ui/Spinner.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import LocationMap from './LocationMap.svelte';
  import LocationDetails from './LocationDetails.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, viewLabel, viewCaption, type MapView } from '../../lib/workspace/siteMap.svelte';
  import { notify } from '../../lib/stores/ui';
  import { t, intlLocale } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);
  const map = $derived(siteMap.map);
  const st = $derived(siteMap.status);
  /** noch kein Plan, aber er kommt: Scan als Ladeanzeige */
  const waiting = $derived(!map && (st === 'idle' || st === 'loading' || st === 'running'));
  /** Plan zu sehen, aber nicht der des aktuellen Grundstücks: der Server liefert den zuletzt berechneten Plan des Projekts,
   *  wenn der für dieses Grundstück fehlt (Rechnung fehlgeschlagen, keine Kartendaten, kein Grundstück) */
  const stale = $derived(!!map && st === 'unavailable');
  /** Freigabe-Link: Kennzahlen nur, wenn ein Plan freigegeben ist */
  const solo = $derived(siteMap.sharedView && !map);

  // schmale Blätter: Kennzahlen als Schublade; ein gewähltes Ziel öffnet sie
  let detailsOpen = $state(false);
  $effect(() => {
    if (siteMap.selectedPoi) detailsOpen = true;
  });

  // erster fertiger Plan, während der Scan offen ist: Scan einmal mit den echten Zielen abspielen
  let hadMap = !!siteMap.map;
  $effect(() => {
    const has = !!map;
    if (has && !hadMap && siteMap.view === 'scan') siteMap.rescan();
    hadMap = has;
  });

  function sheet(v: MapView) {
    if (siteMap.requestSheet) siteMap.requestSheet(v);
    else notify.info(t('The sheet export is not connected yet.'));
  }
  function show3d(v: MapView) {
    if (siteMap.showIn3d) siteMap.showIn3d(v);
    else notify.info(t('Showing in 3D is not connected yet.'));
  }
  function openProfile() {
    siteMap.detailTab = 'profile';
    detailsOpen = true;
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
    <span class="title">{viewLabel(siteMap.view)}</span>
    <span class="caption">{viewCaption(siteMap.view, siteMap.mode)}</span>
    <span class="spacer"></span>
    {#if updating}
      <span class="state" role="status"><Spinner size={12} /> {t('Updating…')}</span>
    {/if}
    {#if siteMap.saveState === 'failed'}
      <!-- Änderungen nicht gespeichert: der Speicher versucht es weiter; hier sofort erneut -->
      <span class="state warn" role="status"><Icon name="alert" size={13} /> {t('Not saved')}</span>
      <IconButton size="small" icon="refresh" label={t('Save again')} description={t('Your sketches and edits are kept in this window until they are saved.')} onclick={() => siteMap.flushEdits()} />
    {/if}
    {#if map}
      {#if canEdit && !updating}
        <IconButton size="small" icon="refresh" label={t('Recalculate')} description={t('Recalculate the analysis plan from the current plot and map data')} onclick={recalc} />
      {/if}
      <IconButton size="small" icon="cube" label={t('Show in 3D')} description={t('Put this view into the 3D scene')} onclick={() => show3d(siteMap.view)} />
      {#if canEdit}
        <!-- Berichtsblätter gehören zum Projekt (Server): nur mit Schreibrecht -->
        <IconButton size="small" icon="print" label={t('Add as report sheet')} description={t('A3 landscape with legend, scale and sources (SVG and PDF)')} onclick={() => sheet(siteMap.view)} />
      {/if}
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
      {#if map}
        <LocationMap />
      {:else if waiting}
        <!-- Umgebungs-Scan als Ladeanzeige: Ringe 250 / 500 / 1000 m, Strahl läuft um, das Grundstück in der Mitte -->
        <div class="state-box" role="status">
          <svg class="radar" viewBox="-110 -110 220 220" aria-hidden="true">
            <defs>
              <radialGradient id="loc-sweep" cx="0" cy="0" r="1" gradientUnits="objectBoundingBox">
                <stop offset="0" stop-color="var(--v-500)" stop-opacity="0.02" />
                <stop offset="1" stop-color="var(--v-500)" stop-opacity="0.18" />
              </radialGradient>
            </defs>
            <circle r="100" class="ring" />
            <circle r="50" class="ring" />
            <circle r="25" class="ring" />
            <g class="sweep">
              <path d="M0 0 L0 -100 A100 100 0 0 1 70.7 -70.7 Z" fill="url(#loc-sweep)" />
              <path d="M0 0 L70.7 -70.7" class="sweep-l" />
            </g>
            <path d="M-6 -5 6 -6 7 5 -5 6Z" class="plot" />
          </svg>
          <strong>{t('Scanning the surroundings…')}</strong>
          <span>{t('Paths, destinations and buildings come from our own OpenStreetMap file. The first calculation takes a few seconds.')}</span>
        </div>
      {:else if st === 'unavailable'}
        <div class="state-box">
          <Icon name="step-location" size={28} strokeWidth={1.4} />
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
          <Icon name="alert" size={26} strokeWidth={1.5} />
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
  /* wie PlanSheet .sheet: schwebendes Blatt im Arbeitsbereich, Haarlinie und Schwebeschatten. Unten ohne Werkzeugleiste
     (im Schritt Standort gibt es keine Szenen-Werkzeuge), daher bis zum unteren Rand. */
  .loc-sheet {
    position: absolute;
    top: var(--ws-gap);
    right: var(--ws-gap);
    bottom: var(--ws-gap);
    left: var(--ws-gap);
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    container-type: inline-size;
    container-name: loc-sheet;
    border-radius: var(--r-fenster);
    background: var(--flaeche-plan);
    box-shadow:
      0 0 0 1px var(--linie),
      var(--schatten-schwebe);
  }
  /* Panel eingeklappt: oben links steht der Schritt-Chip zum Öffnen – das Blatt beginnt darunter */
  .loc-sheet:not(.with-panel) {
    top: calc(var(--ws-gap) * 2 + 36px);
  }
  .loc-sheet.with-panel {
    left: calc(var(--ws-left, var(--ws-panel-w)) + var(--ws-gap));
  }
  @media (prefers-reduced-motion: no-preference) {
    .loc-sheet {
      animation: loc-in 240ms var(--kurve) both;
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
    min-height: 44px;
    padding: 0 8px 0 16px;
    border-bottom: 1px solid var(--linie);
    background: #fff;
    color: var(--tinte-2);
    white-space: nowrap;
    flex: none;
  }
  .title {
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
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
    gap: 6px;
    font-size: var(--ui-fs-1);
  }
  .state.warn {
    color: var(--ui-danger);
    font-weight: 500;
  }
  .state-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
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
    gap: 10px;
    padding: 8px 12px 8px 16px;
    border-bottom: 1px solid var(--linie);
    background: var(--v-50);
    color: var(--tinte);
    font-size: var(--ui-fs-1);
    line-height: 1.4;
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
    font-weight: 600;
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
    line-height: 1.5;
  }
  .state-box > span {
    max-width: 44ch;
  }
  .state-box strong {
    color: var(--tinte);
    font-weight: 600;
    font-size: var(--ui-fs-3);
  }
  .state-actions :global(.btn) {
    margin-top: 6px;
  }
  .state-box > :global(.btn) {
    margin-top: 6px;
  }
  .radar {
    width: min(260px, 60%);
    height: auto;
    margin-bottom: 6px;
    overflow: visible;
  }
  .ring {
    fill: none;
    stroke: var(--tinte-2);
    stroke-width: 0.8;
    stroke-dasharray: 3 4;
  }
  .plot {
    fill: var(--v-500);
  }
  .sweep-l {
    stroke: var(--v-500);
    stroke-width: 1.2;
  }
  .sweep {
    transform-origin: 0 0;
  }
  @media (prefers-reduced-motion: no-preference) {
    .sweep {
      animation: loc-sweep 2.4s linear infinite;
    }
  }
  @keyframes loc-sweep {
    to {
      transform: rotate(360deg);
    }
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
        transform 240ms var(--kurve),
        visibility 0s linear 240ms;
    }
    .details-open .side {
      transform: none;
      visibility: visible;
      transition: transform 240ms var(--kurve);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .side,
    .details-open .side {
      transition: none;
    }
  }
</style>
