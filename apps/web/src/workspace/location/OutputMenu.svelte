<script lang="ts">
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): Ausgabe nur noch an einer Stelle – Menüknopf „Ausgabe ▾“ in der
  // Kopfzeile des Blatts (LocationSheet). Inhalt: als Berichtsblatt übernehmen (abgehakt, solange das Blatt mit diesem Stand im
  // Bericht ist; erneut wählen nimmt es heraus), SVG herunterladen, in 3D zeigen (Schalter) und die Zahl der Planblätter in den
  // Präsentationsblättern. Menü auf Bits UI DropdownMenu (Menue/MenuePunkt): Pfeiltasten, Pos1/Ende, Esc, Fokus zurück.
  import { DropdownMenu } from 'bits-ui';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Menue from '../../components/ui/Menue.svelte';
  import MenuePunkt from '../../components/ui/MenuePunkt.svelte';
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
  /** Menüpunkt ausführen (Bits schließt das Menü und gibt den Fokus zurück) */
  function run(fn: () => void) {
    fn();
    open = false;
  }
</script>

<div class="out">
  <DropdownMenu.Root bind:open>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <Button {...props} variant="secondary" size="small" icon="print" iconRight="chevron-down" selected={open}>{t('Output')}</Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <Menue align="end" breite="18rem" ariaLabel={t('Output')}>
      {#if canEdit}
        <!-- Berichtsblätter gehören zum Projekt (Server): nur mit Schreibrecht -->
        <MenuePunkt class="out-punkt" checked={inReport} onSelect={() => run(toggleReport)}>
          <Icon name="print" size={16} />
          <span class="lbl">{reportStale ? t('Update report sheet') : t('Add as report sheet')}<small>{t('A3 landscape with legend, scale and sources (SVG and PDF)')}</small></span>
        </MenuePunkt>
      {/if}
      <MenuePunkt class="out-punkt" disabled={downloading} onSelect={() => run(download)}>
        <Icon name="download" size={16} />
        <span class="lbl">{t('Download SVG')}</span>
      </MenuePunkt>
      <MenuePunkt class="out-punkt" offenLassen checked={sceneShowsView} onSelect={() => setScene(!sceneShowsView)}>
        <Icon name="cube" size={16} />
        <span class="lbl">{t('Show in 3D')}<small>{t('Put this view into the 3D scene')}</small></span>
      </MenuePunkt>
      {#if siteMap.scene.on}
        <!-- Die 3D-Szene liegt im Schritt „Standort“ hinter dem Plan; gezeigt wird die Übergabe nur im Schritt „Baukörper“ -->
        <p class="note" role="status">
          <span>{sceneShowsView ? t('Visible in the Massing step.') : t('The 3D scene shows a different view. Visible in the Massing step.')}</span>
          <button type="button" class="link" onclick={() => run(() => ws.setStep('design', false))}>{t('Go to Massing')}</button>
        </p>
      {/if}
      <p class="info">{siteMap.report.length ? t('{n} map sheets in the presentation sheets', { n: siteMap.report.length }) : t('A3 landscape with legend, scale and sources. Printed with the presentation sheets.')}</p>
    </Menue>
  </DropdownMenu.Root>
</div>

<style>
  .out {
    display: inline-flex;
  }
  /* Zweizeilige Punkte (Titel mit Erklärung): Umbruch erlaubt, Symbol oben */
  :global(.out-punkt) {
    align-items: flex-start;
    white-space: normal;
    padding-block: 6px;
  }
  :global(.out-punkt > svg) {
    margin-top: 1px;
  }
  .lbl {
    flex: 1;
    min-width: 0;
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
    gap: 2px 8px;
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
</style>
