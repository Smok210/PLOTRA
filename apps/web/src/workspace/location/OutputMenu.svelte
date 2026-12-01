<script lang="ts">
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): Ausgabe nur noch an einer Stelle – Menüknopf „Ausgabe ▾“ in der
  // Kopfzeile des Blatts (LocationSheet). Inhalt: als Berichtsblatt übernehmen (abgehakt, solange das Blatt mit diesem Stand im
  // Bericht ist; erneut wählen nimmt es heraus), SVG herunterladen, in 3D zeigen (Schalter) und die Zahl der Planblätter in den
  // Präsentationsblättern. Aufbau wie die übrigen Menüs der App (ViewToolbar, ProfileMenu): Schwebepanel mit Haarlinie,
  // role="menu"; Pfeiltasten, Pos1/Ende, Esc (zurück zum Knopf), Tab schließt.
  import { tick } from 'svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { clickOutside } from '../../lib/actions/tooltip';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, MODE_VIEWS, viewLabel, type MapView } from '../../lib/workspace/siteMap.svelte';
  import { reportKey as reportKeyOf, sameSheet } from '../../lib/workspace/siteMapReport';
  import { siteMapContext } from '../../lib/workspace/siteMapContext.svelte';
  import { variantName } from '../../lib/workspace/variants';
  import { notify } from '../../lib/stores/ui';
  import { t } from '../../lib/i18n/index.svelte';
  import { downloadSheet } from './sheetExport';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);

  let open = $state(false);
  let btnWrap = $state<HTMLSpanElement | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);

  /* ---------------- Berichtsblatt ---------------- */
  /** Name eines Blatts: Ansicht, bei Erreichbarkeit und Wegen mit Fortbewegung (zu Fuß und Rad sind getrennte Blätter) */
  const sheetName = (v: MapView) => (MODE_VIEWS.includes(v) ? `${viewLabel(v)} · ${siteMap.mode === 'walk' ? t('On foot') : t('Bike')}` : viewLabel(v));
  /** Blatt mit dem aktuellen Stand (Fortbewegung, Themen, Ebenen) in den Bericht übernehmen bzw. dort auffrischen */
  function addSheet(v: MapView = siteMap.view) {
    const r = siteMap.addReportSheet(siteMap.currentSheet(v));
    const view = sheetName(v);
    if (r === 'added') notify.success(t('“{view}” is now a sheet in the presentation sheets (A3 landscape).', { view }), t('Report sheet added'));
    else if (r === 'updated') notify.success(t('The sheet “{view}” in the report now shows the current settings.', { view }), t('Report sheet updated'));
    else notify.info(t('“{view}” is already part of the presentation sheets.', { view }));
  }
  /** Blatt dieser Ansicht (und Fortbewegung) im Bericht: gleicher Stand → abgehakt, anderer Stand → auffrischen */
  const reportEntry = $derived(siteMap.reportEntry(siteMap.view));
  const inReport = $derived(!!reportEntry && sameSheet(reportEntry, siteMap.currentSheet()));
  const reportStale = $derived(!!reportEntry && !inReport);
  function toggleReport() {
    if (inReport && reportEntry) siteMap.removeReportSheet(reportKeyOf(reportEntry));
    else addSheet();
  }

  /* ---------------- SVG ---------------- */
  let downloading = $state(false);
  function download() {
    if (downloading) return;
    downloading = true;
    // ein Bild Zeit lassen, damit das Menü sich schließt; das Zeichnen des Blatts dauert einen Moment
    setTimeout(async () => {
      try {
        // Schichten: Höhenlinien und Planungsbilder erst fertig laden, sonst fehlen sie im Blatt
        const m = siteMap.map;
        if (m && siteMap.view === 'layers' && !siteMap.sharedView) await siteMapContext.settle(siteMap.projectId, m.base.origin, siteMap.sheets, !m.base.contours.length);
        if (!downloadSheet(siteMap.view, ws.project?.name ?? 'PLOTRA', variantName(ws.evaluation?.name))) notify.info(t('The analysis plan is not ready yet.'));
      } catch {
        notify.error(t('The sheet could not be created.'));
      } finally {
        downloading = false;
      }
    }, 30);
  }

  /* ---------------- 3D ---------------- */
  /** Ansicht in 3D an/aus – hält Ansicht, Fortbewegung, Themen und gewähltes Ziel fest (die Szene folgt späteren Umschaltungen
   *  im Schritt nicht). */
  function setScene(on: boolean, v: MapView = siteMap.view) {
    siteMap.scene = { on, view: v, mode: siteMap.mode, groups: [...siteMap.groups], poi: siteMap.selectedPoi, rings: v === 'reach' && siteMap.airRings };
  }
  /** die 3D-Szene zeigt gerade diese Ansicht (mit dieser Fortbewegung, wo sie wirkt) */
  const sceneShowsView = $derived(
    siteMap.scene.on &&
      siteMap.scene.view === siteMap.view &&
      (!MODE_VIEWS.includes(siteMap.view) || siteMap.scene.mode === siteMap.mode) &&
      (siteMap.view !== 'reach' || !!siteMap.scene.rings === siteMap.airRings)
  );

  /* ---------------- Menü ---------------- */
  const items = () => [...(menuEl?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])];
  async function toggle(focusFirst = false) {
    open = !open;
    if (open && focusFirst) {
      await tick();
      items()[0]?.focus();
    }
  }
  function close(refocus = false) {
    open = false;
    if (refocus) btnWrap?.querySelector('button')?.focus();
  }
  function onMenuKey(e: KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? list.length - 1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') return close();
    else return;
    e.preventDefault();
  }
  function onButtonKey(e: KeyboardEvent) {
    if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !open) {
      e.preventDefault();
      void toggle(true);
    } else if (e.key === 'Escape' && open) close(true);
  }
  function run(fn: () => void) {
    fn();
    close(true);
  }
</script>

<div class="out" use:clickOutside={() => (open = false)}>
  <span bind:this={btnWrap} class="out-btn">
    <Button
      variant="secondary"
      size="small"
      icon="print"
      iconRight="chevron-down"
      selected={open}
      aria-haspopup="menu"
      aria-expanded={open}
      onclick={() => toggle(false)}
      onkeydown={onButtonKey}
    >{t('Output')}</Button>
  </span>
  {#if open}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="menu" role="menu" tabindex="-1" aria-label={t('Output')} bind:this={menuEl} onkeydown={onMenuKey}>
      {#if canEdit}
        <!-- Berichtsblätter gehören zum Projekt (Server): nur mit Schreibrecht -->
        <button type="button" class="item" role="menuitemcheckbox" aria-checked={inReport} onclick={() => run(toggleReport)}>
          <Icon name="print" size={16} />
          <span class="lbl">{reportStale ? t('Update report sheet') : t('Add as report sheet')}<small>{t('A3 landscape with legend, scale and sources (SVG and PDF)')}</small></span>
          {#if inReport}<Icon name="check" size={16} />{/if}
        </button>
      {/if}
      <button type="button" class="item" role="menuitem" disabled={downloading} onclick={() => run(download)}>
        <Icon name="download" size={16} />
        <span class="lbl">{t('Download SVG')}</span>
      </button>
      <button type="button" class="item" role="menuitemcheckbox" aria-checked={sceneShowsView} onclick={() => setScene(!sceneShowsView)}>
        <Icon name="cube" size={16} />
        <span class="lbl">{t('Show in 3D')}<small>{t('Put this view into the 3D scene')}</small></span>
        {#if sceneShowsView}<Icon name="check" size={16} />{/if}
      </button>
      {#if siteMap.scene.on}
        <!-- Die 3D-Szene liegt im Schritt „Standort“ hinter dem Plan; gezeigt wird die Übergabe nur im Schritt „Baukörper“ -->
        <p class="note" role="status">
          <span>{sceneShowsView ? t('Visible in the Massing step.') : t('The 3D scene shows a different view. Visible in the Massing step.')}</span>
          <button type="button" class="link" role="menuitem" onclick={() => run(() => ws.setStep('design', false))}>{t('Go to Massing')}</button>
        </p>
      {/if}
      <p class="info">{siteMap.report.length ? t('{n} map sheets in the presentation sheets', { n: siteMap.report.length }) : t('A3 landscape with legend, scale and sources. Printed with the presentation sheets.')}</p>
    </div>
  {/if}
</div>

<style>
  .out {
    position: relative;
    display: inline-flex;
  }
  .out-btn {
    display: inline-flex;
  }
  /* Schwebepanel wie ProfileMenu/ViewToolbar: Radius 10, Haarlinie als Ring plus Schwebeschatten */
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 30;
    width: 18rem;
    max-width: calc(100vw - 24px);
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    border-radius: var(--r-panel);
    background: var(--white);
    box-shadow: var(--ui-float-shadow);
    white-space: normal;
    color: var(--tinte);
    outline: none;
    transform-origin: top right;
    animation: menu-in var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-6px) scale(0.985);
    }
  }
  .item {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr) 16px;
    align-items: start;
    gap: 10px;
    min-height: 32px;
    padding: 6px 8px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .item :global(svg) {
    color: var(--tinte-2);
    margin-top: 1px;
  }
  .item :global(svg:last-child:not(:first-child)) {
    color: var(--v-500);
  }
  .item:focus-visible {
    background: var(--hover);
    outline: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .item:hover {
    background: var(--hover);
    outline: none;
  }
}
  .item:focus-visible {
    box-shadow: inset 0 0 0 2px var(--zustand);
  }
  .item:disabled {
    opacity: 0.5;
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: 1px;
    line-height: var(--p-zeile-klein);
  }
  .lbl small {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-3);
  }
  .note {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 6px;
    margin: 0;
    padding: 2px 8px 6px 32px;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
  .link {
    font: inherit;
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    border-radius: var(--r-marke);
  }
  @media (hover: hover) and (pointer: fine) {
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .info {
    margin: 4px 0 0;
    padding: 8px 8px 2px;
    border-top: 1px solid var(--linie-2);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-3);
  }
  @media (prefers-reduced-motion: reduce) {
    .menu {
      animation: none;
    }
    .item {
      transition: none;
    }
  }
</style>
