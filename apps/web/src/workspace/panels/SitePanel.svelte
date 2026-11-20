<script lang="ts">
  // Standort (Dok. 56 §4, Nutzer 18.11.2026): harte und weiche Standortfaktoren des Grundstücks in einem Panel im Schritt
  // „Grundstück“ neben den Kartenebenen – Bodenrichtwert mit Zeitreihe, Erreichbarkeit (Luftlinie zu Kita, Schulen, Einkauf,
  // ÖPNV, Freizeit, Grün), Bevölkerung und Wohnen (Zensus 2022), Planungsgrundlagen mit Hinweis auf § 30/34/35 BauGB.
  // Bewusst ohne Gesamtnote: nur Fakten mit Quelle. Werte sind orientierend und ersetzen weder Gutachten noch Planungsauskunft.
  import Icon from '../../components/ui/Icon.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import {
    siteAnalysis,
    POI_GROUPS,
    GROUP_COLOR,
    groupLabel,
    categoryLabel,
    formatDistance,
    type PoiGroup,
    type ZensusCell
  } from '../../lib/workspace/siteAnalysis.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  /**
   * embedded: als „Steckbrief“ im Schritt „Standort“ (LocationDetails). Dort zeigt die Ansicht „Erreichbarkeit“ Ziele,
   * Wege und Luftlinie selbst – statt der Luftlinien-Übersicht steht hier nur eine Zeile mit Verweis dorthin (onShowReach,
   * Vereinfachung 19.11.2026), ohne eigenen Schalter für die 3D-Szene (Reichweiten in 3D: Menü „Ausgabe“ des Standort-Tools).
   */
  let { embedded = false, onShowReach }: { embedded?: boolean; onShowReach?: () => void } = $props();

  const ws = getWorkspace();
  const canEdit = $derived(!ws.shareToken && !ws.readOnly);

  $effect(() => {
    if (ws.projectId) siteAnalysis.open(ws.projectId, ws.evaluationId || null);
  });

  const a = $derived(siteAnalysis.analysis);
  const st = $derived(siteAnalysis.status);
  const lv = $derived(a?.landValues);
  const dem = $derived(a?.demography);
  const pl = $derived(a?.planning);
  const acc = $derived(a?.accessibility);

  const dist = (m: number) => formatDistance(m, formatNumber);
  const pct = (v?: number) => (v === undefined ? '–' : `${formatNumber(v * 100, v < 0.1 ? 1 : 0)} %`);
  const num = (v?: number, d = 0, unit = '') => (v === undefined ? '–' : `${formatNumber(v, d)}${unit}`);

  const ZENSUS_ROWS: { key: keyof ZensusCell; label: () => string; fmt: (v?: number) => string }[] = [
    { key: 'population', label: () => t('Residents'), fmt: (v) => num(v) },
    { key: 'rentPerSqm', label: () => t('Net cold rent'), fmt: (v) => num(v, 2, ' €/m²') },
    { key: 'meanAge', label: () => t('Mean age'), fmt: (v) => num(v, 1) },
    { key: 'shareUnder18', label: () => t('Under 18'), fmt: pct },
    { key: 'share65plus', label: () => t('65 and older'), fmt: pct },
    { key: 'householdSize', label: () => t('Household size'), fmt: (v) => num(v, 1) },
    { key: 'livingSpacePerPerson', label: () => t('Living space per person'), fmt: (v) => num(v, 1, ' m²') },
    { key: 'vacancy', label: () => t('Vacancy rate'), fmt: pct },
    { key: 'ownerShare', label: () => t('Owner-occupier rate'), fmt: pct }
  ];
  const zensusEmpty = $derived(!!dem && !Object.keys(dem.cell).length && !Object.keys(dem.km).length);

  /** Zeitreihe als kleine Linie (SVG, 240 × 56) */
  const spark = $derived.by(() => {
    const s = lv?.series ?? [];
    if (s.length < 2) return null;
    const W = 240;
    const H = 56;
    const pad = 6;
    const y0 = s[0]!.year;
    const y1 = s[s.length - 1]!.year;
    const vmin = Math.min(...s.map((p) => p.value));
    const vmax = Math.max(...s.map((p) => p.value));
    const span = vmax - vmin || vmax * 0.1 || 1;
    const x = (y: number) => pad + ((y - y0) / Math.max(1, y1 - y0)) * (W - 2 * pad);
    const y = (v: number) => H - pad - ((v - vmin) / span) * (H - 2 * pad);
    return { W, H, pts: s.map((p) => ({ x: x(p.year), y: y(p.value), ...p })), path: s.map((p, i) => `${i ? 'L' : 'M'}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ') };
  });

  const PARAGRAPH: Record<string, () => string> = {
    '30': () => t('§ 30 BauGB – area with a binding land-use plan'),
    '34': () => t('§ 34 BauGB – built-up area (Innenbereich)'),
    '35': () => t('§ 35 BauGB – outskirts (Außenbereich)'),
    unknown: () => t('Not determinable from the available data')
  };

  const failedText = $derived(
    (a?.failed ?? []).map((f) => ({ accessibility: t('Accessibility'), demography: t('Population & housing'), landValues: t('Land value'), planning: t('Planning') })[f]).join(', ')
  );

  function toggleGroup(g: PoiGroup) {
    const cur = siteAnalysis.sceneGroups;
    siteAnalysis.sceneGroups = cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g];
  }
</script>

<div class="site" data-testid="site-panel">
  {#if !embedded}<p class="lead">{t('Location factors of the site from public data. Indicative values – they replace neither an expert opinion nor information from the planning authority.')}</p>{/if}

  {#if st === 'loading' || (st === 'running' && !a)}
    <p class="state"><Spinner size={13} /> {t('Collecting location data… (about 20–60 s)')}</p>
  {:else if st === 'error' && !a}
    <p class="warn"><Icon name="alert" size={13} />{t('The location analysis could not be loaded.')}</p>
  {:else if st === 'none' && !a}
    <p class="state">{t('No location analysis yet.')}</p>
  {/if}

  {#if a}
    <div class="meta">
      <span>{t('As of {date}', { date: new Date(a.computedAt).toLocaleDateString() })}</span>
      {#if st === 'running'}<span class="state"><Spinner size={12} /> {t('Updating…')}</span>{/if}
      {#if canEdit && st !== 'running'}
        <Button variant="secondary" size="small" icon="refresh" onclick={() => siteAnalysis.refresh()}>{t('Reload')}</Button>
      {/if}
    </div>
    {#if failedText}
      <p class="warn"><Icon name="alert" size={13} />{t('Not reachable right now: {parts}. Reload later.', { parts: failedText })}</p>
    {/if}

    <!-- Bodenrichtwert -->
    <section class="sec" aria-labelledby="site-lv">
      <h3 id="site-lv" class="sec-title"><Icon name="receipt" size={14} />{t('Land value')}</h3>
      {#if lv?.unavailable}
        <p class="muted">{t('No official land value service is connected for this state yet (available: Saxony, Berlin, North Rhine-Westphalia).')}</p>
      {:else if lv?.current}
        <div class="big">
          <span class="big-val hk-num">{formatNumber(lv.current.value, 0)} €/m²</span>
          <span class="muted">{t('Reference date {date}', { date: lv.current.stand })}</span>
        </div>
        <dl class="kv">
          {#if lv.current.use}<dt>{t('Type of use')}</dt><dd>{lv.current.use}</dd>{/if}
          {#if lv.current.development}<dt>{t('Development stage')}</dt><dd>{lv.current.development}</dd>{/if}
          {#if lv.current.wgfz}<dt>{t('Relevant floor area ratio')}</dt><dd class="hk-num">{lv.current.wgfz}</dd>{/if}
          {#if lv.current.contribution}<dt>{t('Contributions')}</dt><dd>{lv.current.contribution}</dd>{/if}
          {#if lv.current.redevelopment}<dt>{t('Special area')}</dt><dd>{lv.current.redevelopment}</dd>{/if}
          {#if lv.current.zone}<dt>{t('Zone no.')}</dt><dd class="hk-num">{lv.current.zone}</dd>{/if}
        </dl>
        {#if spark}
          <figure class="spark">
            <svg viewBox="0 0 {spark.W} {spark.H}" width="100%" height={spark.H} role="img" aria-label={t('Land value history')}>
              <path d={spark.path} class="spark-line" />
              {#each spark.pts as p (p.year)}
                <circle cx={p.x} cy={p.y} r="2.6" class="spark-dot"><title>{p.year}: {formatNumber(p.value, 0)} €/m²</title></circle>
              {/each}
            </svg>
            <figcaption class="muted">
              <!-- Werte nicht mitten im Wert umbrechen („+2,1 | % p. a.“): je Teil eine Einheit -->
              <span class="hk-num nb">{lv.series[0]!.year}: {formatNumber(lv.series[0]!.value, 0)} €/m²</span> → <span class="hk-num nb">{lv.series[lv.series.length - 1]!.year}: {formatNumber(lv.series[lv.series.length - 1]!.value, 0)} €/m²</span>
              {#if lv.changePa !== undefined}
                · <span class="hk-num nb">{lv.changePa >= 0 ? '+' : '−'}{formatNumber(Math.abs(lv.changePa) * 100, 1)} % p. a.</span>
              {/if}
            </figcaption>
          </figure>
        {/if}
        {#if lv.current.committee}<p class="muted">{lv.current.committee}</p>{/if}
        {#if lv.current.link}<a class="link" href={lv.current.link} target="_blank" rel="noopener noreferrer">{t('Conversion coefficients (WGFZ)')} <Icon name="external" size={11} /></a>{/if}
      {:else if lv}
        <p class="muted">{t('No land value zone at the site.')}</p>
      {/if}
    </section>

    <!-- Erreichbarkeit -->
    {#if embedded}
      {#if onShowReach}
        <!-- Ziele und Luftlinie zeigt der Schritt selbst (Erreichbarkeit): nur ein Verweis -->
        <button type="button" class="reach-link" onclick={onShowReach}>{t('Straight line and destinations: show in Reach')} <span aria-hidden="true">›</span></button>
      {/if}
    {:else if !acc && a.pending?.includes('accessibility')}
      <section class="sec">
        <h3 class="sec-title"><Icon name="walk" size={14} />{t('Accessibility')}</h3>
        <p class="state"><Spinner size={12} /> {t('Loading destinations from OpenStreetMap… the public servers are slow at times.')}</p>
      </section>
    {:else if acc}
      <section class="sec" aria-labelledby="site-acc">
        <h3 id="site-acc" class="sec-title"><Icon name="walk" size={14} />{t('Accessibility')}</h3>
        <p class="muted">{t('Straight-line distance from the centre of the site; number within 500 m / 1 km.')}</p>
        <div class="scene-opt">
          <Toggle checked={siteAnalysis.showInScene} label={t('Show destinations in the scene')} onchange={(v) => (siteAnalysis.showInScene = v)} />
        </div>
        {#if siteAnalysis.showInScene}
          <div class="chips" role="group" aria-label={t('Topics in the scene')}>
            {#each POI_GROUPS as g (g)}
              <button type="button" class="chip" class:on={siteAnalysis.sceneGroups.includes(g)} aria-pressed={siteAnalysis.sceneGroups.includes(g)} onclick={() => toggleGroup(g)}>
                <i style:background={GROUP_COLOR[g]}></i>{groupLabel(g)}
              </button>
            {/each}
          </div>
        {/if}
        {#each POI_GROUPS as g (g)}
          {@const topics = acc.topics.filter((x) => x.group === g)}
          <div class="grp">
            <span class="grp-title"><i style:background={GROUP_COLOR[g]}></i>{groupLabel(g)}</span>
            <ul class="rows">
              {#each topics as tp (tp.category)}
                <li title={tp.nearest?.name ?? ''}>
                  <span class="r-label">{categoryLabel(tp.category)}</span>
                  <span class="r-name">{tp.nearest?.name ?? (tp.nearest ? '' : t('none within {km} km', { km: formatNumber(acc.radius / 1000, 1) }))}</span>
                  <span class="r-val hk-num">{tp.nearest ? dist(tp.nearest.distance) : '–'}</span>
                  <span class="r-cnt hk-num" title={t('within 500 m / 1 km')}>{tp.within500}/{tp.within1000}</span>
                </li>
              {/each}
            </ul>
          </div>
        {/each}
        {#if acc.greenShare300 !== undefined}
          <p class="green">{t('Green and wooded area within 300 m')}: <span class="hk-num">{pct(acc.greenShare300)}</span></p>
        {/if}
      </section>
    {/if}

    <!-- Bevölkerung und Wohnen -->
    {#if dem}
      <section class="sec" aria-labelledby="site-dem">
        <h3 id="site-dem" class="sec-title"><Icon name="users" size={14} />{t('Population & housing')}</h3>
        {#if zensusEmpty}
          <p class="muted">{t('No census values here (uninhabited grid cell or values withheld for confidentiality).')}</p>
        {:else}
          <table class="ztab">
            <thead><tr><th></th><th>{t('Cell 100 m')}</th><th>{t('Quarter 1 km')}</th></tr></thead>
            <tbody>
              {#each ZENSUS_ROWS as r (r.key)}
                <tr><th scope="row">{r.label()}</th><td class="hk-num">{r.fmt(dem.cell[r.key])}</td><td class="hk-num">{r.fmt(dem.km[r.key])}</td></tr>
              {/each}
            </tbody>
          </table>
          {#if !embedded}<p class="muted">{t('Census 2022, reference date {date}. Small cells are partly withheld (–).', { date: dem.stand })}</p>{/if}
        {/if}
      </section>
    {/if}

    <!-- Planungsgrundlagen -->
    {#if pl}
      <section class="sec" aria-labelledby="site-pl">
        <h3 id="site-pl" class="sec-title"><Icon name="zone-site" size={14} />{t('Planning')}</h3>
        <div class="hint-box">
          <span class="hint-p">{PARAGRAPH[pl.hint.paragraph]?.()}</span>
          <span class="muted">{pl.hint.reason}</span>
          <span class="disclaimer">{t('Only a hint – binding is the information of the municipality.')}</span>
        </div>
        {#if pl.hits.length}
          <ul class="hits">
            {#each pl.hits as h, i (i)}
              <li>
                <span class="h-layer">{h.layerName}</span>
                {#if h.link}
                  <a class="h-label link" href={h.link} target="_blank" rel="noopener noreferrer">{h.label} <Icon name="external" size={11} /></a>
                {:else}
                  <span class="h-label">{h.label}</span>
                {/if}
                {#if h.details.length > 1}
                  <span class="muted">{h.details.filter((d) => d.value !== h.label).slice(0, 3).map((d) => `${d.key}: ${d.value}`).join(' · ')}</span>
                {/if}
              </li>
            {/each}
          </ul>
        {:else if !embedded}
          <p class="muted">{t('No plan or protected area found at the site in: {layers}.', { layers: pl.checked.filter((c) => c.ok).map((c) => c.layerName).join(', ') || '–' })}</p>
        {/if}
        {#if pl.noBplanData && !embedded}
          <p class="muted">{t('Binding land-use plans are not available state-wide here – ask the municipality.')}</p>
        {/if}
      </section>
    {/if}

    <!-- im Schritt „Standort“ stehen die Quellen im Dialog „Quellen und Hinweise“ der Spalte -->
    {#if !embedded}
    <footer class="sources">
      <span class="src-title">{t('Sources')}</span>
      {#each a.sources as s (s.id)}
        <span>{s.attribution} · {s.license}{s.stand ? ` · ${t('Status: {date}', { date: s.stand })}` : ''}</span>
      {/each}
    </footer>
    {/if}
  {/if}
</div>

<style>
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien, Zeilen statt Kästen, Werte in DM Mono. */
  .site {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lead,
  .muted {
    margin: 0;
    line-height: 1.45;
    color: var(--tinte-2);
  }
  .state {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    margin: 0;
  }
  .warn {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin: 0;
    line-height: 1.45;
    color: var(--ui-warn-text);
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    justify-content: space-between;
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .sec-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-weight: 600;
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .big {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }
  .big-val {
    font: 500 22px/1.1 var(--font-family-mono);
    color: var(--tinte);
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 3px 10px;
    margin: 0;
  }
  .kv dt {
    color: var(--tinte-2);
  }
  .kv dd {
    margin: 0;
    color: var(--tinte);
    overflow-wrap: anywhere;
  }
  .spark {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .spark-line {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 1.8;
  }
  .spark-dot {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 1.5;
  }
  .link {
    color: var(--v-500);
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .scene-opt {
    padding: 2px 0;
  }
  .nb {
    white-space: nowrap;
  }
  /* Verweis auf die Netz-Ansicht (Steckbrief im Schritt „Standort“) */
  .reach-link {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0;
    font: inherit;
    font-size: var(--ui-fs-1);
    font-weight: 500;
    color: var(--v-500);
  }
  .reach-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .reach-link:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
    border-radius: 2px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--linie);
    background: var(--white);
    border-radius: 999px;
    padding: 2px 9px;
    font: inherit;
    color: var(--tinte-2);
    cursor: pointer;
  }
  .chip.on {
    border-color: var(--v-300);
    background: var(--v-50);
    color: var(--tinte);
  }
  .chip i,
  .grp-title i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .grp-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--tinte);
    margin-top: 4px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .rows li {
    display: grid;
    grid-template-columns: minmax(0, 7.5em) minmax(0, 1fr) auto 3.2em;
    gap: 8px;
    align-items: baseline;
    padding: 3px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .r-label {
    color: var(--tinte);
  }
  .r-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .r-val {
    font: 500 11.5px/1.3 var(--font-family-mono);
    color: var(--tinte);
    text-align: right;
  }
  .r-cnt {
    font: 400 11px/1.3 var(--font-family-mono);
    color: var(--ui-text-3);
    text-align: right;
  }
  .green {
    margin: 4px 0 0;
  }
  .ztab {
    width: 100%;
    border-collapse: collapse;
  }
  .ztab th,
  .ztab td {
    padding: 3px 0;
    border-bottom: 1px solid var(--linie-2);
    text-align: right;
    font-weight: 400;
  }
  .ztab th[scope='row'] {
    text-align: left;
    color: var(--tinte);
  }
  .ztab thead th {
    color: var(--tinte-2);
    font-size: 11px;
  }
  .ztab td {
    font: 500 11.5px/1.3 var(--font-family-mono);
    color: var(--tinte);
  }
  .hint-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: var(--v-50);
    border-radius: var(--r-knopf-s, 6px);
  }
  .hint-p {
    color: var(--tinte);
    font-weight: 600;
  }
  .disclaimer {
    color: var(--ui-text-3);
  }
  .hits {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .hits li {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--linie-2);
  }
  .h-layer {
    color: var(--tinte-2);
    font-size: 11px;
  }
  .h-label {
    color: var(--tinte);
  }
  .sources {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
    color: var(--ui-text-3);
    font-size: 11px;
  }
  .src-title {
    font-weight: 600;
    color: var(--tinte-2);
  }
</style>
