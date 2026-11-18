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
  const columns = $derived(
    evals.map((e) => ({
      id: e._id,
      e,
      stats: (e._id === ws.evaluationId
        ? ws.stats
        : savedOver(computeScenarioStatistics(e.plotraObjects ?? [], Number(e.config?.blockPlanConfig?.outerWallThickness ?? 0.5)), (e as { statisticsRaw?: unknown }).statisticsRaw)) as ScenarioStatistics
    }))
  );
  // Referenz: zuerst die geöffnete Variante (sonst die erste), danach die Wahl im Kopf
  const refId = $derived(reference && columns.some((c) => c.id === reference) ? reference : (columns.find((c) => c.id === ws.evaluationId) ?? columns[0])?.id ?? null);
  const rows = $derived(compareVariants(columns, refId));
  const GROUPS: { key: VariantMetric['group']; label: string }[] = $derived([
    { key: 'areas', label: t('Areas & efficiency') },
    { key: 'ratios', label: t('Density') },
    { key: 'units', label: t('Units & mix') },
    { key: 'parking', label: t('Parking') }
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
                    {#if c.id === refId}<span class="badge">{t('Reference')}</span>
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
  .compare-modal {
    display: flex;
    flex-direction: column;
    max-height: 92vh;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--ui-line);
    flex-wrap: wrap;
  }
  h2 {
    font-size: var(--ui-fs-4);
    font-weight: 600;
    color: var(--ui-text);
    margin: 0;
  }
  .hint {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    margin: 0;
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
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
  }
  .scroll {
    overflow: auto;
    min-height: 0;
  }
  table {
    border-collapse: separate;
    border-spacing: 0;
    /* Die Tabelle füllt den Dialog: Linien und Abschnittstitel laufen bis an dieselbe rechte Achse wie die Kopfzeile.
       Die Dialogbreite folgt der Spaltenzahl, die Werte bleiben so nah an der Bezeichnung. */
    width: 100%;
    font-size: var(--ui-fs-2);
  }
  th,
  td {
    /* globale Klassen (z. B. Block-Darstellung) dürfen die Tabellenzellen nicht umbauen */
    display: table-cell;
    padding: 4px 12px;
    height: 32px;
    box-sizing: border-box;
    border-bottom: 1px solid var(--ui-line);
  }
  thead th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--ui-surface);
    vertical-align: top;
    padding-top: 14px;
  }
  .corner,
  .rl {
    position: sticky;
    left: 0;
    z-index: 1;
    background: var(--ui-surface);
    text-align: left;
    font-weight: 400;
    color: var(--ui-text);
    white-space: nowrap;
    width: 180px;
    min-width: 180px;
  }
  .corner {
    z-index: 3;
  }
  th:first-child,
  td:first-child {
    padding-left: 16px;
  }
  th:last-child,
  td:last-child {
    padding-right: 16px;
  }
  .rl.indent {
    padding-left: 26px;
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
    border-radius: var(--ui-r-sm);
  }
  /* Designsystem D: die Bezugsvariante bekommt die violette Kante mit vier Grenzpunkten (wie der Pro-Tarif auf plotra.ai) */
  .thumb.eckrahmen {
    outline: 1.5px solid var(--blue-400);
    border-radius: 0;
  }
  .thumb.eckrahmen i {
    position: absolute;
    box-sizing: border-box;
    width: var(--punkt-s);
    height: var(--punkt-s);
    border: var(--punkt-s-rand) solid var(--grey-700);
    border-radius: 50%;
    background: var(--white);
  }
  .thumb.eckrahmen i:nth-of-type(1) { left: -6px; top: -6px; }
  .thumb.eckrahmen i:nth-of-type(2) { right: -6px; top: -6px; }
  .thumb.eckrahmen i:nth-of-type(3) { left: -6px; bottom: -6px; }
  .thumb.eckrahmen i:nth-of-type(4) { right: -6px; bottom: -6px; }
  .thumb:hover :global(.mini) {
    outline: 2px solid var(--ui-accent-line);
  }
  .title-row {
    margin-top: 8px;
  }
  .title {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    font-size: var(--ui-fs-3);
    font-weight: 600;
    color: var(--ui-text);
  }
  .title .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badges {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 6px;
  }
  .badge {
    font-weight: 400;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  /* Referenz nur einmal markiert (Eckpunkte am Vorschaubild); die anderen Spalten bieten das Verb als leisen Textknopf */
  .ref-btn {
    font-size: var(--ui-fs-1);
    font-weight: 500;
    border-radius: var(--ui-r-sm);
    padding: 2px 6px;
    margin-left: -6px;
    color: var(--ui-accent-ink);
    transition: background var(--ui-fast) ease-out;
  }
  .ref-btn:hover {
    background: var(--ui-accent-soft);
  }
  .badges .badge + .badge::before {
    content: '·';
    margin-right: 6px;
  }
  /* Gruppenzeile als schlichte Zwischenüberschrift: keine Versalien, keine Fläche (17.11.) */
  .group th {
    text-align: left;
    padding-top: 18px;
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
    background: var(--ui-surface);
    position: sticky;
    left: 0;
  }
  .cell {
    text-align: right;
    white-space: nowrap;
  }
  .cv {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
  }
  .v {
    color: var(--ui-text);
  }
  .share {
    color: var(--ui-text-3);
  }
  /* Abweichung in derselben Zeile wie der Wert, damit die Zeilen 32 px hoch bleiben */
  .d {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .delta-sign {
    color: var(--ui-text-3);
    font-weight: 400;
  }
  /* deutliche Abweichung: nur Wert und Abweichung kräftiger, ohne Füllung und ohne Marker; keine Wertung gut/schlecht. */
  .cell.up .v,
  .cell.down .v {
    font-weight: 600;
  }
  /* Abweichung ohne Wertung: beide Richtungen in Textfarbe, das Vorzeichen trägt die Richtung, das Gewicht die Deutlichkeit */
  .cell.up .d,
  .cell.down .d {
    color: var(--ui-text);
    font-weight: 600;
  }
</style>
