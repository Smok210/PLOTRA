<script lang="ts">
  // Standort (Dok. 56 §4, Nutzer 18.11.2026): harte und weiche Standortfaktoren des Grundstücks in einem Panel im Schritt
  // „Grundstück“ neben den Kartenebenen – Bodenrichtwert mit Zeitreihe, Erreichbarkeit (Luftlinie zu Kita, Schulen, Einkauf,
  // ÖPNV, Freizeit, Grün), Bevölkerung und Wohnen (Zensus 2022), Planungsgrundlagen mit Hinweis auf § 30/34/35 BauGB.
  // Bewusst ohne Gesamtnote: nur Fakten mit Quelle. Werte sind orientierend und ersetzen weder Gutachten noch Planungsauskunft.
  import Icon from '../../components/ui/Icon.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import {
    siteAnalysis,
    type ZensusCell
  } from '../../lib/workspace/siteAnalysis.svelte';
  import TextInput from '../../components/ui/TextInput.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import { toast } from '../../lib/stores/ui';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  /**
   * „Steckbrief“ im Schritt „Standort“ (LocationDetails). Die Ansicht „Erreichbarkeit“ zeigt Ziele, Wege und Luftlinie
   * selbst – hier steht nur eine Zeile mit Verweis dorthin (onShowReach). Quellen stehen im Dialog „Quellen und Hinweise“.
   * Die frühere eigenständige Fassung (Luftlinien-Liste, Szenen-Schalter, Quellenfuß) ist entfernt (Dok. 74 §8).
   */
  /** only: nur ein Abschnitt – als Beleg an der passenden Stelle der Bewertung (Dok. 74 §12) */
  let { onShowReach, only }: { onShowReach?: () => void; only?: 'land' | 'demography' | 'planning' } = $props();
  const show = (k: 'land' | 'demography' | 'planning') => !only || only === k;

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

  // eigener Bodenrichtwert (Länder ohne offenen Dienst, Gutachten): Formular im Abschnitt
  let editing = $state(false);
  let saving = $state(false);
  let fValue = $state('');
  let fStand = $state('');
  let fUse = $state('');
  let fWgfz = $state('');
  let fSource = $state('');
  function startEdit() {
    const m = lv?.manual;
    fValue = m ? String(m.value).replace('.', ',') : '';
    fStand = m?.stand ?? `01.01.${new Date().getFullYear()}`;
    fUse = m?.use ?? '';
    fWgfz = m?.wgfz ?? '';
    fSource = m?.source ?? lv?.portal?.name ?? '';
    editing = true;
  }
  const fNumber = $derived(Number(fValue.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')));
  const fValid = $derived(Number.isFinite(fNumber) && fNumber > 0 && fNumber <= 200000);
  async function saveManual() {
    if (!fValid) return;
    saving = true;
    const ok = await siteAnalysis.setLandValue({ value: fNumber, stand: fStand.trim() || undefined, use: fUse.trim() || undefined, wgfz: fWgfz.trim() || undefined, source: fSource.trim() || undefined });
    saving = false;
    if (ok) editing = false;
    else toast('danger', t('Could not save the land value.'));
  }
  async function removeManual() {
    saving = true;
    const ok = await siteAnalysis.setLandValue(null);
    saving = false;
    if (!ok) toast('danger', t('Could not save the land value.'));
  }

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
  /** im Markt (only='demography') stehen Miete, Leerstand und Eigentümerquote schon in der Markttabelle (mit 10-km-Vergleich) –
   *  hier nur die übrigen Zensuswerte (Dok. 74 §12) */
  const MARKET_DUPES = new Set<keyof ZensusCell>(['rentPerSqm', 'vacancy', 'ownerShare']);
  const zensusRows = $derived(only === 'demography' ? ZENSUS_ROWS.filter((r) => !MARKET_DUPES.has(r.key)) : ZENSUS_ROWS);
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
</script>

<div class="site" data-testid="site-panel">

  {#if st === 'loading' || (st === 'running' && !a)}
    <p class="state"><Spinner size={13} /> {t('Collecting location data… (about 20–60 s)')}</p>
  {:else if st === 'error' && !a}
    <p class="warn"><Icon name="alert" size={13} />{t('The location analysis could not be loaded.')}</p>
  {:else if st === 'none' && !a}
    <p class="state">{t('No location analysis yet.')}</p>
  {/if}

  {#if a}
    {#if !only}
    <div class="meta">
      <span>{t('As of {date}', { date: new Date(a.computedAt).toLocaleDateString() })}</span>
      {#if st === 'running'}<span class="state"><Spinner size={12} /> {t('Updating…')}</span>{/if}
    </div>
    {#if failedText}
      <p class="warn"><Icon name="alert" size={13} />{t('Not reachable right now: {parts}. Reload later.', { parts: failedText })}</p>
    {/if}
    {/if}

    <!-- Bodenrichtwert -->
    {#if show('land')}
    <section class="sec" aria-labelledby="site-lv">
      <h3 id="site-lv" class="sec-title"><Icon name="receipt" size={14} />{t('Land value')}</h3>
      {#snippet lookLinks()}
        {#if lv?.portal || lv?.viewUrl}
          <p class="lv-links">
            {#if lv.portal}<a class="link" href={lv.portal.url} target="_blank" rel="noopener noreferrer">{lv.portal.name} <Icon name="external" size={11} /></a>{/if}
            {#if lv.viewUrl}<a class="link" href={lv.viewUrl} target="_blank" rel="noopener noreferrer">{t('BORIS-D at the site')} <Icon name="external" size={11} /></a>{/if}
          </p>
        {/if}
      {/snippet}
      {#if editing}
        <form class="lv-form" onsubmit={(e) => { e.preventDefault(); void saveManual(); }}>
          <TextInput label={t('Land value (€/m²)')} bind:value={fValue} inputmode="decimal" required />
          <TextInput label={t('Reference date')} bind:value={fStand} placeholder="01.01.2026" />
          <TextInput label={t('Type of use')} bind:value={fUse} />
          <TextInput label={t('Relevant floor area ratio')} bind:value={fWgfz} inputmode="decimal" />
          <TextInput label={t('Source')} bind:value={fSource} placeholder={t('e.g. BORIS-Bayern, zone 123, appraisal')} />
          <div class="lv-actions">
            <Button variant="primary" size="small" type="submit" disabled={!fValid || saving}>{t('Save')}</Button>
            <Button variant="ghost" size="small" onclick={() => (editing = false)}>{t('Cancel')}</Button>
          </div>
        </form>
      {:else if lv?.unavailable && !lv.manual}
        <p class="muted">{t('No open land value service for this state. Look up the value in the official portal and enter it here:')}</p>
        {@render lookLinks()}
        {#if canEdit}<Button size="small" icon="plus" onclick={startEdit}>{t('Enter land value')}</Button>{/if}
      {:else if lv?.current}
        <div class="big">
          <span class="big-val hk-num">{formatNumber(lv.current.value, 0)} €/m²</span>
          {#if lv.current.stand}<span class="muted">{t('Reference date {date}', { date: lv.current.stand })}</span>{/if}
          {#if lv.manual}<Badge tone="grey">{t('Own entry')}</Badge>{/if}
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
        {#if lv.manual}
          <p class="muted">{[lv.manual.source, lv.manual.enteredBy].filter(Boolean).join(' · ')}</p>
          {#if lv.official}<p class="muted">{t('Officially queried: {value} €/m² ({date})', { value: formatNumber(lv.official.value, 0), date: lv.official.stand })}</p>{/if}
          {@render lookLinks()}
          {#if canEdit}
            <div class="lv-actions">
              <Button size="small" onclick={startEdit} disabled={saving}>{t('Change value')}</Button>
              <Button variant="ghost" size="small" onclick={removeManual} disabled={saving}>{t('Remove')}</Button>
            </div>
          {/if}
        {:else if canEdit}
          <button type="button" class="reach-link" onclick={startEdit}>{t('Enter a different value (e.g. from an appraisal)')} <span aria-hidden="true">›</span></button>
        {/if}
      {:else if lv}
        <p class="muted">{t('No land value zone at the site.')}</p>
        {@render lookLinks()}
        {#if canEdit}<Button size="small" icon="plus" onclick={startEdit}>{t('Enter land value')}</Button>{/if}
      {/if}
    </section>
    {/if}

    <!-- Erreichbarkeit -->
    {#if onShowReach && !only}
      <!-- Ziele und Luftlinie zeigt der Schritt selbst (Erreichbarkeit): nur ein Verweis -->
      <button type="button" class="reach-link" onclick={onShowReach}>{t('Straight line and destinations: show in Reach')} <span aria-hidden="true">›</span></button>
    {/if}

    <!-- Bevölkerung und Wohnen -->
    {#if dem && show('demography')}
      <section class="sec" aria-labelledby="site-dem">
        <h3 id="site-dem" class="sec-title"><Icon name="users" size={14} />{t('Population & housing')}</h3>
        {#if zensusEmpty}
          <p class="muted">{t('No census values here (uninhabited grid cell or values withheld for confidentiality).')}</p>
        {:else}
          <table class="ztab">
            <thead><tr><th></th><th>{t('Cell 100 m')}</th><th>{t('Quarter 1 km')}</th></tr></thead>
            <tbody>
              {#each zensusRows as r (r.key)}
                <tr><th scope="row">{r.label()}</th><td class="hk-num">{r.fmt(dem.cell[r.key])}</td><td class="hk-num">{r.fmt(dem.km[r.key])}</td></tr>
              {/each}
            </tbody>
          </table>
        {/if}
      </section>
    {/if}

    <!-- Planungsgrundlagen -->
    {#if pl && show('planning')}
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
        {/if}
      </section>
    {/if}

  {/if}
</div>

<style>
  .lv-links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin: 4px 0 8px;
  }
  .lv-form {
    display: grid;
    gap: 8px;
  }
  .lv-actions {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien, Zeilen statt Kästen, Werte in Geist Mono Variable. */
  .site {
    display: flex;
    flex-direction: column;
    gap: 12px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .muted {
    margin: 0;
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .state {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    margin: 0;
  }
  .warn {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    margin: 0;
    line-height: var(--p-zeile-klein);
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
    gap: 8px;
    margin: 0;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .big {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }
  .big-val {
    font: var(--p-gewicht-betont) var(--p-schrift-20)/var(--p-zeile-titel) var(--font-family-mono);
    color: var(--tinte);
  }
  .kv {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 12px;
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
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
  }
  @media (hover: hover) and (pointer: fine) {
  .reach-link:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
}
  .reach-link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  .ztab {
    width: 100%;
    border-collapse: collapse;
  }
  .ztab th,
  .ztab td {
    padding: 2px 0;
    border-bottom: 1px solid var(--linie-2);
    text-align: right;
    font-weight: var(--p-gewicht-normal);
  }
  .ztab th[scope='row'] {
    text-align: left;
    color: var(--tinte);
  }
  .ztab thead th {
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .ztab td {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    color: var(--tinte);
  }
  .hint-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 12px;
    background: var(--frost-50);
    border-radius: var(--r-kasten);
  }
  .hint-p {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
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
    gap: 8px;
  }
  .hits li {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--linie-2);
  }
  .h-layer {
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .h-label {
    color: var(--tinte);
  }
</style>
