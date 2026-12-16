<script lang="ts">
  // Export in zwei Gruppen: „Präsentieren“ (Layout-Blätter als PDF, Bild, Kurzbericht) und „Weiterbearbeiten“
  // (3D: Rhino/OBJ · CAD: DXF/SVG · Tabellen: Excel/CSV). Free-Tarif → Paywall (VITE_EXPORT_GATE).
  // Clientseitig: PNG, OBJ, DXF, SVG, CSV; Rhino/PDF-Bericht/XLSX über die API (falls verfügbar).
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { EXPORT_GATE } from '../../lib/config';
  import { planType } from '../../lib/stores/session';
  import { notify, openUpgrade } from '../../lib/stores/ui';
  import { evaluationApi } from '../../lib/api/endpoints';
  import { t, tServer } from '../../lib/i18n/index.svelte';
  import { variantName } from '../../lib/workspace/variants';
  import { downloadBlob, downloadDataUrl, exportGLB, exportOBJ, safeName } from '../../lib/scene/exporters';
  import { scenarioToIfc } from '../../lib/export/ifc';
  import { exportRhino } from '../../lib/export/rhino';
  import { sitePlanModel, sitePlanSVG } from '../../lib/workspace/sitePlan';
  import { sitePlanDXF } from '../../lib/export/dxf';
  import { floorPlanEntries, floorPlanEnv } from '../../lib/export/dxfPlan';
  import { roomRows, unitRows } from '../../lib/export/tables';
  import { xlsxWorkbook } from '../../lib/export/xlsx';
  import { scenarioSheets } from '../../lib/export/workbook';
  import { statRows, UNIT_TYPES } from '../../lib/workspace/statistics';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { formatDate } from '../../lib/util/math';
  import { makeZip } from '../../lib/export/zip';
  import { hasPlanDivision, unitFloors } from '../../lib/workspace/floorPlan';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { objectLabel } from '../../lib/workspace/factory';
  import type { BuildingObject, ContextBuildingNormalized } from '../../lib/types';
  import { exportSubtitle, reportTemplate } from '../../lib/modes/reportTemplates';
  import { formatNumber } from '../../lib/util/math';
  import { useOf } from '@plotra/engine/uses';

  interface Props {
    open: boolean;
    contextBuildings?: ContextBuildingNormalized[];
    /** opens the presentation sheets (preview, PDF / print) */
    onLayouts?: () => void;
  }
  let { open = $bindable(), contextBuildings = [], onLayouts }: Props = $props();
  const ws = getWorkspace();
  type Format = 'sheets' | 'png' | 'pdf' | 'rhino' | 'obj' | 'glb' | 'ifc' | 'dxf-site' | 'dxf-plans' | 'svg-site' | 'excel' | 'csv-buildings' | 'csv-units';
  interface Fmt {
    id: Format;
    title: string;
    ext: string;
    /** englischer Quelltext (übersetzt beim Anzeigen) oder fertiger Text (`descText`) */
    desc: string;
    descText?: () => string;
    icon: string;
    /** "Include context" applies */
    context?: boolean;
  }
  // Dok. 74 Stufe 5: Präsentationsblätter haben in Auswerten einen eigenen Knopf („Bericht“); der Kurzbericht entfällt.
  // DXF liefert Lageplan und Grundrisse als ein ZIP, die XLSX enthält Kennzahlen, Gebäude- und Wohnungsliste als drei
  // Blätter (im Browser erzeugt) – sechs statt elf Formate (Dok. 74 §12).
  const GROUPS: { title: string; icon: string; formats: Fmt[] }[] = [
    {
      title: 'Image and 3D',
      icon: 'image',
      formats: [
        { id: 'png', title: 'Image', ext: 'PNG', desc: 'Image of the 3D view as shown on screen.', icon: 'image', context: true },
        { id: 'rhino', title: 'Rhino', ext: '3DM', desc: 'Native .3dm with every building on its own layer, in the colours of the view, in metres and georeferenced.', icon: 'cube', context: true },
        { id: 'obj', title: '3D mesh', ext: 'OBJ', desc: 'Mesh format for Blender, SketchUp, 3ds Max and more.', icon: 'building', context: true },
        { id: 'glb', title: '3D model with colours', ext: 'GLB', desc: 'glTF with the colours of the view, for Blender, Twinmotion, Unreal and web viewers.', icon: 'cube', context: true },
        { id: 'ifc', title: 'BIM model', ext: 'IFC', desc: 'IFC4 for Revit, Archicad, Vectorworks and BIM viewers: buildings, storeys, volumes, apartments as spaces and roofs, georeferenced.', icon: 'building' }
      ]
    },
    {
      title: 'Plans and tables',
      icon: 'cad',
      formats: [
        { id: 'dxf-site', title: 'Site plan and floor plans', ext: 'DXF', desc: 'For CAD, all in millimetres: site plan with plot, zones, buildings, parking, trees and street axes, plus one file per floor and one with the surroundings for every building \u2013 walls filled, doors and windows as blocks. Together in one ZIP.', icon: 'cad', context: true },
        { id: 'svg-site', title: 'Site plan', ext: 'SVG', desc: 'Vector drawing for Illustrator, Affinity or InDesign.', icon: 'potential', context: true },
        { id: 'excel', title: 'Key figures and lists', ext: 'XLSX', desc: 'Four sheets: key figures, unit mix, one row per building, one row per apartment.', icon: 'table' }
      ]
    }
  ];
  const FORMATS = GROUPS.flatMap((g) => g.formats);
  let format = $state<Format>('png');
  let includeContext = $state(false);
  /** Grundriss-DXF lagerichtig wie der Lageplan (sonst Gebäudeachse waagrecht, Nutzer 15.12.2026) */
  let plansSite = $state(false);
  let busy = $state(false);
  const fmt = $derived(FORMATS.find((f) => f.id === format)!);
  const fmtTitle = $derived(`${t(fmt.title)} (${fmt.ext})`);

  const detailed = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject) && unitFloors(o as BuildingObject).length > 0));
  /** building for the floor plan DXF: the one open in "Floor plans", else the selected one, else the first */
  const planBuilding = $derived(detailed.find((b) => b.id === plan.buildingId) ?? detailed.find((b) => b.id === ws.selectedId) ?? detailed[0]);
  const unavailable = $derived<Partial<Record<Format, string>>>({
    ...(detailed.length ? {} : { 'dxf-plans': t('Needs a building with apartments.'), 'csv-units': t('Needs a building with apartments.') }),
    ...(ws.stats.buildings.length ? {} : { 'csv-buildings': t('No buildings yet.'), ifc: t('No buildings yet.') }),
    ...(onLayouts ? {} : { sheets: t('Not available here.') })
  });

  function onKey(e: KeyboardEvent) {
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const usable = FORMATS.filter((f) => !unavailable[f.id]);
    const i = usable.findIndex((f) => f.id === format);
    const next = usable[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1) + usable.length) % usable.length];
    format = next.id;
    (e.currentTarget as HTMLElement).closest('.groups')?.querySelector<HTMLElement>(`[data-format="${next.id}"]`)?.focus();
  }

  const text = (s: string, type: string) => new Blob([s], { type });
  const planModel = () => sitePlanModel(ws.objects, { floors: new Map(ws.stats.buildings.map((b) => [b.buildingId, b.floors])), context: includeContext ? contextBuildings : undefined });

  async function doExport() {
    if (format === 'sheets') {
      open = false;
      onLayouts?.();
      return;
    }
    if (EXPORT_GATE === 'plan' && $planType === 'FREE') {
      open = false;
      openUpgrade('export');
      return;
    }
    const view = ws.view;
    const base = safeName(`${ws.project?.name ?? 'project'}-${variantName(ws.evaluation?.name) || 'scenario'}`);
    busy = true;
    try {
      if (format === 'png') {
        if (!view) throw new Error(t('Scene not ready'));
        const ctxVisible = view.context.visible;
        view.context.visible = includeContext || ctxVisible;
        downloadDataUrl(view.capturePNG(), `${base}.png`);
        view.context.visible = ctxVisible;
      } else if (format === 'obj') {
        if (!view) throw new Error(t('Scene not ready'));
        downloadBlob(text(exportOBJ(view, includeContext), 'text/plain'), `${base}.obj`);
      } else if (format === 'glb') {
        if (!view) throw new Error(t('Scene not ready'));
        downloadBlob(new Blob([await exportGLB(view, includeContext)], { type: 'model/gltf-binary' }), `${base}.glb`);
      } else if (format === 'ifc') {
        if (!ws.stats.buildings.length) throw new Error(t('No buildings yet.'));
        const ifc = scenarioToIfc(ws.objects, { projectName: `${ws.project?.name ?? 'PLOTRA'} – ${variantName(ws.evaluation?.name) || t('Scenario')}`, lonLat: ws.referencePoint, buildingName: (b) => objectLabel(b), label: (s) => t(s) });
        downloadBlob(text(ifc, 'application/x-step'), `${base}.ifc`);
      } else if (format === 'dxf-site') {
        const env = await floorPlanEnv();
        const site = { name: `${base}-${safeName(t('Site plan'))}.dxf`, data: sitePlanDXF(planModel(), { context: includeContext, roads: env?.roads, parcels: env?.parcels }) };
        const planEnv = env && { ...env, model: planModel(), context: includeContext };
        // Grundrisse aller Häuser mit Wohnungen dazu: dann ein ZIP, sonst nur der Lageplan
        // je Gebäude eine Datei pro Geschoss (Nutzer 15.12.2026: in Vectorworks je Geschoss eine Konstruktionsebene)
        const plans = detailed.flatMap((b) => floorPlanEntries(b, `${base}-${safeName(objectLabel(b))}`, { label: (s) => t(s), site: plansSite, env: planEnv }));
        if (plans.length) downloadBlob(new Blob([makeZip([site, ...plans]) as BlobPart], { type: 'application/zip' }), `${base}-DXF.zip`);
        else downloadBlob(text(site.data, 'application/dxf'), site.name);
      } else if (format === 'svg-site') {
        downloadBlob(text(sitePlanSVG(planModel(), { standalone: true, title: `${ws.project?.name ?? ''} – ${t('Site plan')}` }), 'image/svg+xml'), `${base}-${safeName(t('Site plan'))}.svg`);
      } else if (format === 'dxf-plans') {
        if (!planBuilding) throw new Error(t('Needs a building with apartments.'));
        const prefix = `${base}-${safeName(objectLabel(planBuilding))}`;
        const env = await floorPlanEnv();
        downloadBlob(new Blob([makeZip(floorPlanEntries(planBuilding, prefix, { label: (s) => t(s), site: plansSite, env: env && { ...env, model: planModel(), context: includeContext } })) as BlobPart], { type: 'application/zip' }), `${prefix}-DXF.zip`);
      } else if (format === 'excel') {
        // im Browser erzeugt (der Server-Export liefert keine XLSX): vier gestaltete Blätter (30.11.2026)
        const title = `${ws.project?.name ?? 'PLOTRA'} – ${variantName(ws.evaluation?.name) || t('Scenario')}`;
        const book = xlsxWorkbook(
          scenarioSheets({
            stats: ws.stats,
            rows: statRows(ws.stats),
            units: unitRows(ws.objects),
            rooms: roomRows(ws.objects),
            unitTypes: UNIT_TYPES,
            unitColor: (type) => unitTypeColor(type),
            text: {
              title,
              date: formatDate(Date.now()),
              keyFigures: t('Key figures'),
              mix: t('Unit mix'),
              buildings: t('Buildings'),
              apartments: t('Apartments'),
              metric: t('Metric'),
              value: t('Value'),
              sections: { areas: t('Areas'), ratios: t('Ratios'), quantities: t('Quantities') },
              zones: t('Statistics zone'),
              zoneType: t('Type'),
              area: t('Area [m²]'),
              building: t('Building'),
              floors: t('Floors'),
              floor: t('Floor'),
              unit: t('Apartment'),
              type: t('Type'),
              count: t('Count'),
              share: t('Share'),
              avgSize: t('Avg. size [m²]'),
              gfa: t('GFA'),
              nia: t('NIA'),
              units: t('Apartments'),
              total: t('Total'),
              groundFloor: t('Ground floor'),
              roomsSheet: t('Rooms'),
              room: t('Room'),
              workplaces: t('Workplaces'),
              usesSheet: t('Uses'),
              use: t('Use'),
              lead: t('Key figure'),
              parkingGuide: t('Parking (guide value)'),
              useName: (id) => t(ws.buildingFunctions.find((f) => f.id === id)?.name ?? id),
              leadText: (id, leads) =>
                id === 'apartments'
                  ? leads.units ? `${formatNumber(leads.units, 0)} ${t('units')}` : ''
                  : (useOf(id)?.leads ?? []).filter((l) => leads[l.id] !== undefined).map((l) => `${formatNumber(leads[l.id]!, l.decimals)}${l.unit === 'M2' ? ' m²' : l.unit === 'MW' ? ' MW' : ''} ${t(l.label)}`).join(' · '),
              unitType: (n) => t(n)
            }
          }),
          { title }
        );
        downloadBlob(new Blob([book as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${base}.xlsx`);
      } else if (format === 'pdf') {
        const image = view?.capturePNG(1600, 1000);
        downloadBlob(await evaluationApi.downloadPdf({ evaluationId: ws.evaluationId, image, includeContext }), `${base}.pdf`);
      } else {
        // Rhino im Browser (Dok. 85 §5): Ebenen je Gebäude/Fläche, Farben der Ansicht, Meter, georeferenziert
        if (!view) throw new Error(t('Scene not ready'));
        const byId = new Map(ws.objects.map((o) => [o.id, o]));
        const bytes = await exportRhino(view, { includeContext, lonLat: ws.referencePoint, labelOf: (id) => (byId.has(id) ? objectLabel(byId.get(id)!) : null), label: (s) => t(s) });
        downloadBlob(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }), `${base}.3dm`);
      }
      notify.success(t('Export {format} finished', { format: fmtTitle }));
      open = false;
    } catch (e) {
      notify.error(t('Export {format} is not available: {error}', { format: fmtTitle, error: tServer((e as Error).message) }));
    } finally {
      busy = false;
    }
  }
</script>

<Modal bind:open title={t('Export')} description={t('Files to continue working in other programs. Presentation sheets: “Report” in the Review step.')} width="44rem">
  <div class="groups" role="radiogroup" aria-label={t('Export format')}>
    {#each GROUPS as g (g.title)}
      <section>
        <h3 class="hk-group-title">{t(g.title)}</h3>
        <div class="formats">
          {#each g.formats as f (f.id)}
            {@const off = unavailable[f.id]}
            <button
              role="radio"
              aria-checked={format === f.id}
              tabindex={format === f.id ? 0 : -1}
              class="card"
              class:selected={format === f.id}
              disabled={!!off}
              data-format={f.id}
              title={off}
              onclick={() => (format = f.id)}
              ondblclick={doExport}
              onkeydown={onKey}
            >
              <span class="ic"><Icon name={f.icon} size={16} /></span>
              <span class="tx">
                <span class="ti">{t(f.title)}</span>
                <span class="d">{off ?? (f.descText ? f.descText() : t(f.desc))}</span>
              </span>
              <span class="ext">{f.ext}</span>
            </button>
          {/each}
        </div>
      </section>
    {/each}
  </div>
  <div class="foot">
    <div class="opt">
      {#if fmt.context}
        <Checkbox bind:checked={includeContext} label={t('Include context')} description={t('Surrounding buildings, roads, and terrain')} />
      {:else if format === 'dxf-plans' && planBuilding}
        <span class="note"><Icon name="building" size={16} />{objectLabel(planBuilding)} · {t('all floors')}</span>
      {/if}
      {#if format === 'dxf-site' || format === 'dxf-plans'}
        <Checkbox bind:checked={plansSite} label={t('Floor plans as in the site plan')} description={t('Rotated and placed like the site plan; otherwise the building axis runs horizontally.')} />
      {/if}
    </div>
    <Button variant="primary" icon={format === 'sheets' ? 'layout' : 'download'} loading={busy} disabled={!!unavailable[format]} onclick={doExport}>
      {format === 'sheets' ? t('Open sheets') : t('Export {format}', { format: fmt.ext })}
    </Button>
  </div>
</Modal>

<style>
  /* Website-Sprache (18.11.2026): Formate als Zeilen zwischen Haarlinien (kein Kachelraster), Format-Kürzel als
     Salbei-Marke in Geist Mono Variable rechts, gewählt = Fliederhauch mit violettem Innenring. */
  .groups {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  h3 {
    margin: 0 0 4px;
  }
  .formats {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--linie-2);
  }
  .card {
    display: flex;
    gap: 12px;
    align-items: center;
    width: 100%;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--linie-2);
    border-radius: 0;
    padding: 12px 12px;
    background: none;
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .card:hover:not(:disabled) {
    background: var(--salbei-2);
  }
}
  .card.selected {
    background: var(--white);
    box-shadow: var(--wahl-kante);
    border-radius: var(--r-kasten);
  }
  @media (hover: hover) and (pointer: fine) {
  .card.selected:hover {
    background: var(--white);
    box-shadow: var(--wahl-kante);
    border-radius: var(--r-kasten);
  }
}
  .card:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .card:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .ic {
    display: flex;
    flex-shrink: 0;
    color: var(--tinte-2);
  }
  .card.selected .ic {
    color: var(--v-500);
  }
  .tx {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
  }
  .ti {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
  }
  /* Format-Kürzel wie auf der Website: Salbei, Geist Mono Variable, Radius 4 */
  .ext {
    flex: none;
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--salbei);
    color: var(--tinte);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-mono);
  }
  .d {
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-top: 24px;
    padding-top: 16px;
    border-top: 1px solid var(--linie-2);
    min-height: 44px;
  }
  .opt {
    flex: 1;
    min-width: 0;
  }
  .note {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte-2);
  }
</style>
