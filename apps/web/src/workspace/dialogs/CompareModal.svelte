<script lang="ts">
  // Variantenvergleich (clientseitig, ohne Request-Kosten): Varianten nebeneinander mit Vorschaubild und Kennzahlen
  // (BGF, NUF/Effizienz, GFZ/GRZ, Wohnungen und Mix, Stellplätze), Abweichungen zur Referenzvariante hervorgehoben.
  // Daten: eine Übersicht aller Varianten (/evaluation/overview), die geöffnete Variante live aus dem Arbeitsbereich.
  import { createQuery } from '@tanstack/svelte-query';
  import Modal from '../../components/ui/Modal.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import MiniPlan from '../MiniPlan.svelte';
  import { evaluationApi } from '../../lib/api/endpoints';
  import { qk } from '../../lib/query';
  import { navigate } from '../../lib/router';
  import { computeScenarioStatistics, type ScenarioStatistics } from '../../lib/workspace/statistics';
  /** beim Speichern aus der vollen Geometrie berechnete Kennzahlen (Flächen, Quoten, Mengen) über die nachgerechneten legen */
  const savedOver = (computed: ScenarioStatistics, saved: unknown): ScenarioStatistics => {
    const s = saved as Partial<ScenarioStatistics> | null | undefined;
    if (!s || !s.areas || !s.quantities) return computed;
    return { ...computed, areas: { ...computed.areas, ...s.areas }, ratios: { ...computed.ratios, ...(s.ratios ?? {}) }, quantities: { ...computed.quantities, ...s.quantities } };
  };
  import { compareVariants, variantName, type CompareCell, type CompareRow, type VariantMetric } from '../../lib/workspace/variants';
  import { solarFor, solarLand, solarSettingsOf, solarSettingsStore } from '../../lib/workspace/solarSettings';
  import { solarState } from '../../lib/workspace/solarState.svelte';
  import { specificOf, yieldTable } from '../../lib/workspace/solarYield';
  import { getWorkspace } from '../../lib/workspace/context';
  import { formatNumber } from '../../lib/util/math';
  import type { Evaluation } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  /** ids: zu vergleichende Varianten; leer = alle Varianten des Projekts */
  let { open = $bindable(), ids }: { open: boolean; ids: string[] } = $props();
  const ws = getWorkspace();
  const overview = createQuery({ queryKey: qk.evaluationOverview(ws.projectId), queryFn: () => evaluationApi.overview(ws.projectId), staleTime: 0 });

  let reference = $state<string | null>(null);
  let onlyDiff = $state(false);

  const evals = $derived.by(() => {
    const all = (($overview.data as Evaluation[] | undefined) ?? []).map((e) =>
      e._id === ws.evaluationId ? { ...e, name: ws.evaluation?.name ?? e.name, plotraObjects: ws.objects, config: ws.globalInputs } : e
    );
    return ids.length ? ids.map((id) => all.find((e) => e._id === id)).filter((e): e is Evaluation => !!e) : all;
  });
  /** Solar je Variante mit ihren eigenen Einstellungen; Ertrag aus PVGIS (sonst Näherung), ohne Verschattung */
  function solarOfVariant(id: string, objects: Evaluation['plotraObjects']) {
    const s = solarSettingsOf($solarSettingsStore, id);
    const table = yieldTable(solarState.yields);
    const lat = ws.referencePoint[1];
    const r = solarFor(objects ?? [], s, solarLand(), (f) => specificOf(f, s.racking, table, lat).kwh).result;
    return { kwp: r.kwp, mwh: r.kwhYear === null ? null : r.kwhYear / 1000 };
  }
  const columns = $derived(
    evals.map((e) => ({
      id: e._id,
      e,
      stats: {
        ...((e._id === ws.evaluationId
          ? ws.stats
          : savedOver(computeScenarioStatistics(e.plotraObjects ?? [], Number(e.config?.blockPlanConfig?.outerWallThickness ?? 0.5)), (e as { statisticsRaw?: unknown }).statisticsRaw)) as ScenarioStatistics),
        solar: solarOfVariant(e._id, e._id === ws.evaluationId ? ws.objects : e.plotraObjects)
      }
    }))
  );
  // Referenz: zuerst die geöffnete Variante (sonst die erste), danach die Wahl im Kopf
  const refId = $derived(reference && columns.some((c) => c.id === reference) ? reference : (columns.find((c) => c.id === ws.evaluationId) ?? columns[0])?.id ?? null);
  const rows = $derived(compareVariants(columns, refId));
  const GROUPS: { key: VariantMetric['group']; label: string }[] = $derived([
    { key: 'areas', label: t('Areas & efficiency') },
    { key: 'ratios', label: t('Density') },
    { key: 'units', label: t('Units & mix') },
    { key: 'parking', label: t('Parking') },
    { key: 'energy', label: t('Solar') }
  ]);
  const grouped = $derived(GROUPS.map((g) => ({ ...g, rows: rows.filter((r) => r.metric.group === g.key && (!onlyDiff || r.differs)) })).filter((g) => g.rows.length));

  const fmt = (m: VariantMetric, v: number | undefined) => (v === undefined || !Number.isFinite(v) ? '–' : formatNumber(v, m.decimals));
  const pct = (v: number) => `${formatNumber(v * 100, 0)} %`;
  function deltaText(r: CompareRow, c: CompareCell): string {
    if (c.delta === undefined || c.deviation === 'ref' || c.deviation === 'none') return '';
    const zero = r.metric.share ? Math.abs(c.delta) < 0.005 : Math.abs(c.delta) < 0.5 * 10 ** -Math.max(0, r.metric.decimals);
    if (zero) return r.metric.share ? t('{n} pp', { n: '±0' }) : '±0';
    if (r.metric.share) return t('{n} pp', { n: `${c.delta > 0 ? '+' : '−'}${formatNumber(Math.abs(c.delta) * 100, 0)}` });
    return `${c.delta > 0 ? '+' : '−'}${formatNumber(Math.abs(c.delta), r.metric.decimals)}`;
  }
  const countOf = (id: string, type: string) => columns.find((c) => c.id === id)?.stats.quantities.unitsByType[type] ?? 0;

  function openVariant(id: string) {
    open = false;
    if (id !== ws.evaluationId) navigate(`/project/${ws.projectId}/scenario/${id}`);
  }
</script>

<Modal bind:open variant="fullscreen" width="min(94vw, {12 + Math.max(2, columns.length) * 15}rem)" padded={false}>
  <div class="compare-modal">
    <header class="top">
      <h2>{t('Scenario comparison')}</h2>
      <p class="hint">{t('Deviations of more than 5 % (unit mix: 5 percentage points) from the reference are highlighted.')}</p>
      <span class="spacer"></span>
      <Toggle checked={onlyDiff} label={t('Only differences')} onchange={(v) => (onlyDiff = v)} />
    </header>
    {#if $overview.isPending}
      <div class="center"><Spinner /></div>
    {:else if columns.length < 2}
      <p class="center empty">{t('Create at least a second scenario to compare.')}</p>
    {:else}
      <div class="scroll hk-scroll">
        <table style:--cols={columns.length}>
          <thead>
            <tr>
              <th class="corner" scope="col"></th>
              {#each columns as c (c.id)}
                <th scope="col" class="variant">
                  <button class="thumb" class:eckrahmen={c.id === refId} onclick={() => openVariant(c.id)} aria-label={t('Open scenario')}>
                    <MiniPlan objects={c.e.plotraObjects ?? []} label={t('Plan of {name}', { name: variantName(c.e.name) })} />
                    {#if c.id === refId}<i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i><i aria-hidden="true"></i>{/if}
                  </button>
                  <div class="title-row">
                    <button class="title" onclick={() => openVariant(c.id)} title={t('Open scenario')}>
                      <span class="name">{variantName(c.e.name)}</span>
                      <Icon name="arrow-up-right" size={13} />
                    </button>
                  </div>
                  <div class="badges">
                    {#if c.id === ws.evaluationId}<span class="badge">{t('Open now')}</span>{/if}
                    {#if c.id === refId}<span class="badge ref">{t('Reference')}</span>
                    {:else}<button class="ref-btn" onclick={() => (reference = c.id)}>{t('Set as reference')}</button>{/if}
                  </div>
                </th>
              {/each}
            </tr>
          </thead>
          {#each grouped as g (g.key)}
            <tbody>
              <tr class="group"><th scope="rowgroup" colspan={columns.length + 1}>{g.label}</th></tr>
              {#each g.rows as r (r.metric.key)}
                <tr class:differs={r.differs}>
                  <th scope="row" class="rl" class:indent={r.metric.indent}>{t(r.metric.label)}</th>
                  {#each r.cells as c (c.id)}
                    <td class="cell {c.deviation}" title={c.deviation === 'up' ? t('higher than the reference') : c.deviation === 'down' ? t('lower than the reference') : undefined}>
                      <!-- eine Achse je Spalte: Abweichung an der linken, Wert an der rechten Bildkante -->
                      <span class="cv">
                        <span class="d hk-num">{#if deltaText(r, c)}<span class="delta-sign" aria-hidden="true">Δ</span> {deltaText(r, c)}{/if}</span>
                        <span class="v hk-num">
                          {#if r.metric.share}{formatNumber(countOf(c.id, r.metric.label), 0)} <span class="share">· {c.value === undefined ? '–' : pct(c.value)}</span>
                          {:else}{fmt(r.metric, c.value)}{/if}
                        </span>
                      </span>
                    </td>
                  {/each}
                </tr>
              {/each}
            </tbody>
          {/each}
        </table>
      </div>
    {/if}
  </div>
</Modal>

<style>
  /* Variantenvergleich wie `.s-vv` auf plotra.ai (Website-Sprache 18.11.2026): Kopf mit Variantenname 15/600,
     Referenz als violette Marke und Auswahlrahmen am Vorschaubild (violette Kante, vier Ringgriffe), Kopfzeile mit
     Unterkante in Tinte, Zeilen 11/18 px zwischen leisen Haarlinien, Werte Geist Mono Variable 500 rechts, deutliche Abweichung
     als Fliederzelle mit violetter Abweichung. */
  .compare-modal {
    display: flex;
    flex-direction: column;
    max-height: 92vh;
    color: var(--tinte);
  }
  .top {
    display: flex;
    align-items: center;
    gap: 8px 16px;
    padding: 24px 24px 16px;
    border-bottom: 1px solid var(--linie);
    flex-wrap: wrap;
  }
  h2 {
    font-size: var(--p-schrift-20);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
    margin: 0;
  }
  .hint {
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
    margin: 0;
    max-width: 34em;
  }
  .spacer {
    flex: 1;
  }
  .center {
    padding: 4rem;
    display: flex;
    justify-content: center;
  }
  .empty {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
  }
  .scroll {
    overflow: auto;
    min-height: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    /* Die Tabelle füllt den Dialog: Linien und Abschnittstitel laufen bis an dieselbe rechte Achse wie die Kopfzeile. */
    width: 100%;
    font-size: var(--p-schrift-13);
  }
  th,
  td {
    /* globale Klassen (z. B. Block-Darstellung) dürfen die Tabellenzellen nicht umbauen */
    display: table-cell;
    padding: 8px 16px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--linie-2);
  }
  thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--white);
    vertical-align: bottom;
    padding-block: 16px 12px;
    border-bottom-color: var(--tinte);
  }
  .corner,
  .rl {
    position: sticky;
    left: 0;
    z-index: 1;
    background: var(--white);
    text-align: left;
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte);
    white-space: nowrap;
    width: 200px;
    min-width: 200px;
  }
  .corner {
    z-index: 3;
  }
  th:first-child,
  td:first-child {
    padding-left: 24px;
  }
  th:last-child,
  td:last-child {
    padding-right: 24px;
  }
  .rl.indent {
    padding-left: 32px;
    color: var(--tinte-2);
  }
  .variant {
    min-width: 13rem;
    text-align: left;
    height: auto;
  }
  .thumb {
    position: relative;
    display: block;
    width: 100%;
    border-radius: var(--r-kasten);
  }
  .thumb:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Referenz = Auswahlrahmen: violette Kante 1,5 px, vier weiße Ringgriffe mit violettem Ring auf den Ecken */
  .thumb.eckrahmen {
    box-shadow: 0 0 0 1px var(--zustand);
    border-radius: 0;
  }
  .thumb.eckrahmen :global(.mini) {
    border-radius: 0;
  }
  .thumb.eckrahmen i {
    position: absolute;
    box-sizing: border-box;
    width: 10px;
    height: 10px;
    border: 1px solid var(--zustand);
    border-radius: 50%;
    background: var(--white);
  }
  .thumb.eckrahmen i:nth-of-type(1) { left: -6px; top: -6px; }
  .thumb.eckrahmen i:nth-of-type(2) { right: -6px; top: -6px; }
  .thumb.eckrahmen i:nth-of-type(3) { left: -6px; bottom: -6px; }
  .thumb.eckrahmen i:nth-of-type(4) { right: -6px; bottom: -6px; }
  @media (hover: hover) and (pointer: fine) {
  .thumb:not(.eckrahmen):hover :global(.mini) {
    box-shadow: inset 0 0 0 1px var(--linie-knopf);
  }
}
  .title-row {
    margin-top: 12px;
  }
  .title {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
    border-radius: var(--r-marke);
  }
  .title :global(svg) {
    color: var(--tinte-2);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .title:hover :global(svg) {
    transform: translate(2px, -2px);
  }
}
  .title:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .title .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badges {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 22px;
    margin-top: 8px;
  }
  .badge {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  /* Referenz ist ein Zustand, keine Handlung: Marke wie die Tarifmarke der Website (Flieder hell, violetter
     Text, Radius 4) – keine volle Violettfläche, die wie der Hauptknopf aussähe */
  .badge.ref {
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--v-100);
    color: var(--v-500);
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-text);
  }
  /* die anderen Spalten bieten das Verb als leisen Textlink */
  .ref-btn {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    border-radius: var(--r-marke);
    color: var(--v-500);
  }
  @media (hover: hover) and (pointer: fine) {
  .ref-btn:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .ref-btn:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Gruppenzeile als Zwischenüberschrift: 13/600 gedämpft, Luft darüber, keine Versalien, keine Fläche */
  .group th {
    text-align: left;
    padding-top: 24px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    background: var(--white);
    position: sticky;
    left: 0;
  }
  .cell {
    text-align: right;
    white-space: nowrap;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .cv {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
  }
  .v {
    font: 500 var(--fs-wert) / 14px var(--font-family-mono);
    color: var(--tinte);
  }
  .share {
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  /* Abweichung in derselben Zeile wie der Wert */
  .d {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  .delta-sign {
    color: var(--ui-text-3);
  }
  /* deutliche Abweichung: Fliederzelle wie `td[data-hervor]`, Abweichung violett; keine Wertung gut/schlecht */
  .cell.up,
  .cell.down {
    background: var(--v-100);
  }
  .cell.up .d,
  .cell.down .d,
  .cell.up .delta-sign,
  .cell.down .delta-sign {
    color: var(--v-500);
  }
</style>
