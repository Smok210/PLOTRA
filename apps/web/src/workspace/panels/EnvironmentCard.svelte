<script lang="ts">
  // Umwelt (Dok. 49, Paket U4) im Schritt „Grundrisse“: Lärm und Besonnung je Fassadenseite aus dem Umweltdienst des
  // Servers, eigene Korrektur je Seite (am Gebäude gespeichert, Vorrang vor dem Dienst, macht Grundrisse veraltet),
  // Farbsaum am Baukörper in 3D und Plan, Standortgefahren als Hinweise, Quellen mit Namensnennung.
  // Alle Werte sind abgeleitet: orientierend, ersetzen kein Gutachten.
  import Icon from '../../components/ui/Icon.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Legend from '../../components/ui/Legend.svelte';
  import { bandLegend } from '../../lib/workspace/legends';
  import Select from '../../components/ui/Select.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { environmentData } from '../../lib/workspace/environmentData.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import {
    NOISE_CLASSES,
    NOISE_COLORS,
    SUN_OVERRIDE_HOURS,
    clearOverrides,
    effective,
    facadeEdges,
    facadeSidesOf,
    hazardHints,
    hazardStatusLines,
    originLabel,
    sideLabel,
    noiseClassLabel,
    noiseClassOf,
    noiseText,
    overrideCount,
    sunColor,
    sunText,
    withOverride,
    type BandMode,
    type FacadeSide,
    type NoiseClass,
    type Origin
  } from '../../lib/workspace/environment';
  import { environmentAllowed } from '../../lib/stores/session';
  import { openUpgrade } from '../../lib/stores/ui';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';

  interface Props {
    building: BuildingObject;
    projectId: string;
    readOnly: boolean;
    /** in einer Gruppe des Grundriss-Panels: ohne eigenen Kopf (Dok. 74 Stufe 5) */
    bare?: boolean;
  }
  let { building, projectId, readOnly, bare = false }: Props = $props();
  const ws = getWorkspace();

  const pro = $derived($environmentAllowed);
  const entry = $derived(environmentData.entries[building.id]);
  const loading = $derived(entry?.status === 'loading');
  const env = $derived(environmentData.of(building));
  const stale = $derived(!!entry && entry.status === 'done' && !environmentData.isCurrent(building));
  const edges = $derived(facadeEdges(building));
  const blockCount = $derived(building.detailing.type === 'detailed' ? building.detailing.blocks.length : 0);
  const focus = $derived(sectionFocus.of(building.id, blockCount) ?? (blockCount === 1 ? 0 : null));
  const corrections = $derived(overrideCount(building));
  /** Legende der Fassadenfarben (Lärm bzw. Sonne), aus denselben Konstanten wie der Farbsaum */
  const bandLegendModel = $derived(bandLegend(environmentData.bandMode));
  const hints = $derived(hazardHints(env?.hazards));
  // Entwarnung nur für Themen, deren Dienst geantwortet hat; Ausfall und „nicht geprüft“ werden genannt
  const hazardStatus = $derived(env ? hazardStatusLines(env, hints) : []);
  /** Quellen der Umweltdaten, dazu die Windrosen des DWD, wenn die Hauptwindrichtung des Standorts aus ihnen stammt */
  const windSource = $derived.by((): { id: string; name_de: string; attribution: string; ok: boolean; reason_de?: string }[] => {
    const w = detailedPlans.siteWind;
    return w?.source === 'station' && w.attribution ? [{ id: 'dwd-wind', name_de: w.sourceName_de ?? 'DWD', attribution: `${w.attribution} (CC BY 4.0)`, ok: true }] : [];
  });
  const sources = $derived([...(env?.sources ?? []), ...windSource]);

  interface SideRow {
    side: FacadeSide;
    label: string;
    noise: { value: ReturnType<typeof noiseClassOf>; text: string; origin: Origin; source: string; own: NoiseClass | 'auto' };
    sun: { hours: number | null; text: string; origin: Origin; source: string; own: number | 'auto' };
  }
  function rowsOf(i: number): SideRow[] {
    return facadeSidesOf(edges, i).map((side) => {
      const n = effective(building, env, i, 'sideNoise', side);
      const s = effective(building, env, i, 'sideSun', side);
      return {
        side,
        label: sideLabel(building, edges, i, side),
        noise: { value: noiseClassOf(n.value), text: noiseText(n.value), origin: n.origin, source: n.value?.source_de ?? '', own: n.origin === 'override' ? (noiseClassOf(n.value) ?? 'auto') : 'auto' },
        sun: {
          hours: typeof s.value?.hours21Mar === 'number' ? s.value.hours21Mar : null,
          text: sunText(s.value),
          origin: s.origin,
          source: s.value?.source_de ?? '',
          own: s.origin === 'override' && typeof s.value?.hours21Mar === 'number' ? s.value.hours21Mar : 'auto'
        }
      };
    });
  }
  const sections = $derived(Array.from({ length: blockCount }, (_, i) => ({ i, rows: rowsOf(i) })));
  const focusRows = $derived(focus === null ? [] : (sections[focus]?.rows ?? []));

  const originText = originLabel;

  function load() {
    if (!pro) return openUpgrade('feature_gate');
    void environmentData.load(projectId, building);
  }
  function setNoise(i: number, side: FacadeSide, v: NoiseClass | 'auto') {
    if (readOnly) return;
    ws.update(building.id, (o) => withOverride(o as BuildingObject, i, 'sideNoise', side, v === 'auto' ? null : v));
  }
  function setSun(i: number, side: FacadeSide, v: number | 'auto') {
    if (readOnly) return;
    ws.update(building.id, (o) => withOverride(o as BuildingObject, i, 'sideSun', side, v === 'auto' ? null : v));
  }
  /** alle Korrekturen, auch an Seiten, die nicht (mehr) als Fassade angezeigt werden */
  function resetAll() {
    if (readOnly) return;
    ws.update(building.id, (o) => clearOverrides(o as BuildingObject));
  }
  function toggleSection(i: number) {
    sectionFocus.set(building.id, focus === i && blockCount > 1 ? null : i);
  }

  const noiseOptions = $derived<{ value: NoiseClass | 'auto'; label: string }[]>([
    { value: 'auto', label: t('Automatic') },
    ...NOISE_CLASSES.map((c) => ({ value: c, label: noiseClassLabel(c) }))
  ]);
  const sunOptions = $derived<{ value: number | 'auto'; label: string }[]>([
    { value: 'auto', label: t('Automatic') },
    ...SUN_OVERRIDE_HOURS.map((h) => ({ value: h, label: `${formatNumber(h, h % 1 ? 1 : 0)} h` }))
  ]);
</script>

<section class="card" class:bare data-testid="environment-card">
  {#if !bare}
    <div class="head">
      <span class="title">{t('Environment')}</span>
      {#if !pro}<Badge tone="blue">Pro</Badge>{/if}
    </div>
  {/if}

  <!-- Umweltdaten laden sich beim Öffnen des Hauses von selbst (Dok. 74 Stufe 5, kostenlos, auf dem Server zwischengespeichert);
       ein Knopf nur noch ohne Pro-Tarif bzw. zum Neuladen -->
  {#if !pro}
    <Button variant="secondary" icon="lock" stretch onclick={load}>{t('Load environmental data')}</Button>
    <p class="cost">{t('Available from the Pro plan')}</p>
  {:else if loading}
    <p class="cost">{t('Loading environmental data…')}</p>
  {:else if env || entry?.status === 'error' || stale}
    <button type="button" class="reload" onclick={load}><Icon name="refresh" size={13} />{t('Reload environmental data')}</button>
  {/if}

  {#if entry?.status === 'error'}
    <p class="warn"><Icon name="alert" size={13} />{t('Environmental data could not be loaded: {msg}', { msg: entry.error ?? '' })}</p>
  {:else if entry?.disabled}
    <p class="warn"><Icon name="info" size={13} />{t('The environmental data service is switched off – the floor plans use the standard assumptions and your corrections.')}</p>
  {:else if entry?.timedOut}
    <p class="warn"><Icon name="clock" size={13} />{t('The map services did not answer in time – standard assumptions apply. Try again later.')}</p>
  {/if}
  {#if stale}
    <p class="warn"><Icon name="alert" size={13} />{t('The building has changed – load the environmental data again.')}</p>
  {/if}

  <div class="opt">
    <span>{t('Facade colours')}</span>
    <SegmentedControl
      value={environmentData.bandMode}
      label={t('Facade colours')}
      options={[
        { value: 'off', label: t('Off') },
        { value: 'noise', label: t('Noise') },
        { value: 'sun', label: t('Sun') }
      ]}
      onchange={(v: BandMode) => environmentData.setBandMode(v)}
    />
  </div>
  {#if bandLegendModel}
    <!-- Legende an der Stelle, wo die Fassadenfarben eingeschaltet werden (dieselbe wie in der Ansicht) -->
    <div class="band-legend"><Legend legend={bandLegendModel} compact /></div>
  {/if}

  <ul class="sections">
    {#each sections as s (s.i)}
      <li>
        <button type="button" class="sec-row" class:on={focus === s.i} aria-pressed={focus === s.i} onclick={() => toggleSection(s.i)}>
          <span class="sec">{t('Section {n}', { n: s.i + 1 })}</span>
          <span class="chips">
            {#each s.rows as r (r.side)}
              <span class="chip" title={`${r.label}: ${r.noise.text} · ${r.sun.text}`}>
                <i class="n" class:own={r.noise.origin === 'override'} style:background={r.noise.value ? NOISE_COLORS[r.noise.value] : 'transparent'}></i>
                <i class="s" class:own={r.sun.origin === 'override'} style:background={r.sun.hours !== null ? sunColor(r.sun.hours) : 'transparent'}></i>
              </span>
            {/each}
          </span>
        </button>
      </li>
    {/each}
  </ul>

  {#if focus !== null && focusRows.length}
    <div class="facades">
      <span class="sub-title">{t('Facades')} <span class="muted">· {t('Section {n}', { n: focus + 1 })}</span></span>
      {#each focusRows as r (r.side)}
        <div class="facade">
          <span class="f-label">{r.label}</span>
          <div class="f-row">
            <span class="f-kind"><Icon name="sliders" size={13} />{t('Noise')}</span>
            <Select size="small" ariaLabel={t('Correct noise')} value={r.noise.own} options={noiseOptions} disabled={readOnly} onchange={(v) => setNoise(focus!, r.side, v)} />
          </div>
          <span class="f-val">
            {#if r.noise.value}<i style:background={NOISE_COLORS[r.noise.value]}></i>{/if}<span>{r.noise.text}</span>
            <span class="origin" class:own={r.noise.origin === 'override'} title={r.noise.source || undefined}>{originText(r.noise.origin, 'noise')}</span>
          </span>
          <div class="f-row">
            <span class="f-kind"><Icon name="sun" size={13} />{t('Sun')}</span>
            <Select size="small" ariaLabel={t('Correct sunlight hours on 21 March')} value={r.sun.own} options={sunOptions} disabled={readOnly} onchange={(v) => setSun(focus!, r.side, v)} />
          </div>
          <span class="f-val">
            {#if r.sun.hours !== null}<i style:background={sunColor(r.sun.hours)}></i>{/if}<span>{r.sun.text}</span>
            <span class="origin" class:own={r.sun.origin === 'override'} title={r.sun.source || undefined}>{originText(r.sun.origin, 'sun')}</span>
          </span>
        </div>
      {/each}
    </div>
  {:else if blockCount > 1}
    <p class="hint"><Icon name="info" size={13} /> {t('Select a section to see and correct its facade values.')}</p>
  {/if}

  {#if corrections}
    <div class="row">
      <span class="muted">{t('{n} own corrections – calculate the floor plans again to apply them.', { n: corrections })}</span>
      <button class="link" disabled={readOnly} onclick={resetAll}>{t('Reset')}</button>
    </div>
  {/if}

  {#if env}
    <div class="hazards">
      <span class="sub-title">{t('Site hazards')}</span>
      {#if hints.length}
        <ul>
          {#each hints as h (h.id)}
            <li class={h.severity}><Icon name={h.severity === 'info' ? 'info' : 'alert'} size={13} /><span>{h.text}</span></li>
          {/each}
        </ul>
      {/if}
      {#each hazardStatus as l (l.kind)}
        <p class="status {l.kind}" data-testid="hazard-{l.kind}">
          <Icon name={l.kind === 'clear' ? 'check' : l.kind === 'failed' ? 'alert' : 'info'} size={13} /><span>{l.text}</span>
        </p>
      {/each}
    </div>

    <Disclosure id="env-sources" icon="file" title={t('Sources')} summary={t('{n} services', { n: sources.length })} tone={sources.some((s) => !s.ok) ? 'warn' : 'default'}>
      <ul class="sources">
        {#each sources as s (s.id)}
          <li class:bad={!s.ok}>
            <span class="s-name">{s.name_de}</span>
            {#if s.attribution}<span class="s-attr">{s.attribution}</span>{/if}
            {#if !s.ok}<span class="s-reason">{t('not available')}{s.reason_de ? `: ${s.reason_de}` : ''}</span>{/if}
          </li>
        {/each}
        {#each env.notes_de as n, i (i)}<li class="note">{n}</li>{/each}
        {#each env.hazards?.sources_de ?? [] as n, i (i)}<li class="note">{n}</li>{/each}
      </ul>
    </Disclosure>
  {/if}
  <p class="disclaimer">{t('Derived values for orientation only – they do not replace a noise, daylight or flood expert report.')}</p>
</section>

<style>
  .card.bare {
    padding: 0;
    border: 0;
    box-shadow: none;
    background: none;
  }
  .reload {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--ui-fs-1);
    color: var(--v-500);
  }
  /* Website-Sprache (18.11.2026): Abschnitt zwischen Haarlinien, Zeilen statt Kästen, gewählter Abschnitt mit
     Fliederhauch und violettem Innenring, Hinweise mit Statusring/Gelborange statt farbiger Seitenkante. */
  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 14px;
    margin-top: 14px;
    border-top: 1px solid var(--linie-2);
  }
  .head,
  .opt,
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: var(--fs-ui);
    letter-spacing: -0.005em;
    color: var(--tinte);
  }
  .hint,
  .cost,
  .muted,
  .disclaimer {
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
  }
  .disclaimer {
    color: var(--ui-text-3);
  }
  .opt {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .warn {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--ui-warn-text);
  }
  .warn :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .band-legend {
    padding: 2px 0 4px;
  }
  .f-val i {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: var(--r-balken);
    margin-right: 5px;
    vertical-align: 0;
  }
  .sections {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sec-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border: 0;
    border-radius: var(--r-knopf-s);
    background: none;
    font: inherit;
    font-size: var(--fs-wert);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    color: var(--tinte);
    transition: background-color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .sec-row:hover {
    background: var(--salbei-2);
  }
  .sec-row.on {
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--v-500);
  }
  .sec-row:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .chips {
    display: inline-flex;
    gap: 4px;
  }
  .chip {
    display: inline-flex;
    flex-direction: column;
    gap: 1px;
  }
  .chip i {
    display: block;
    width: 14px;
    height: 5px;
    border-radius: var(--r-balken);
    box-shadow: inset 0 0 0 1px rgba(22, 51, 47, 0.12);
  }
  .chip i.own {
    outline: 1px solid var(--tinte);
    outline-offset: 0;
  }
  .facades,
  .hazards {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
  }
  .sub-title {
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .sub-title .muted {
    font-weight: 400;
  }
  .facade {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .f-label {
    font-size: var(--fs-wert);
    font-weight: 600;
    color: var(--tinte);
  }
  .f-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-top: 2px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .f-kind {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .f-val {
    display: block;
    line-height: 1.45;
    padding-left: 17px;
    font-size: var(--ui-fs-1);
    color: var(--tinte);
    min-width: 0;
  }
  .origin {
    margin-left: 6px;
    color: var(--tinte-2);
    font-size: 11.5px;
    white-space: nowrap;
  }
  .origin.own {
    color: var(--v-500);
    font-weight: 600;
  }
  .hazards ul,
  .sources {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
  }
  .hazards li {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    color: var(--tinte);
    padding: 5px 0;
    border-bottom: 1px solid var(--linie-2);
    line-height: 1.45;
  }
  .hazards li :global(svg) {
    flex: none;
    margin-top: 2px;
    color: var(--tinte-2);
  }
  .hazards li.high :global(svg) {
    color: var(--ui-danger);
  }
  .hazards li.medium :global(svg) {
    color: var(--ui-warn);
  }
  .status {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
  }
  .status :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .status.clear :global(svg) {
    color: var(--g-600);
  }
  .status.failed {
    color: var(--ui-warn-text);
  }
  .sources li {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .sources li:last-child {
    border-bottom: 0;
  }
  .sources li.bad .s-name {
    color: var(--ui-warn-text);
  }
  .s-name {
    font-weight: 600;
    color: var(--tinte);
  }
  .s-attr,
  .s-reason,
  .note {
    color: var(--tinte-2);
  }
  .link {
    border: 0;
    background: none;
    font: inherit;
    font-size: var(--fs-wert);
    font-weight: 600;
    color: var(--v-500);
    cursor: pointer;
    flex: none;
  }
  .link:hover:not(:disabled) {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .link:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
</style>
