<script lang="ts">
  // Generator-Suche sichtbar (Nutzer 28.11.2026): während des Generierens zählt ein Band die geprüften Anordnungen mit (die Szene
  // zeigt sie nacheinander, die Kennzahlen oben rechnen mit); danach die engere Wahl je Bauform als Rangliste – ansehen, hier
  // übernehmen oder als eigene Variante anlegen.
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatNumber } from '../lib/util/math';
  import { navigate } from '../lib/router';
  import { t } from '../lib/i18n/index.svelte';
  import type { GenTraceEntry } from '../lib/types';

  const ws = getWorkspace();
  const play = $derived(ws.genPlayback);
  const alt = $derived(ws.step === 'design' && !play ? ws.genAlternatives : null);
  let busy = $state<string | null>(null);

  const SHAPE: Record<string, string> = { point: 'Point', slab: 'Slab', L: 'L-shaped', U: 'U-shaped', O: 'O-shaped', solitaire: 'Solitaire' };
  const shapesLabel = (e: GenTraceEntry) => {
    const n = e.buildings.length;
    const names = e.shapes.map((s) => t(SHAPE[s] ?? s)).join(' + ');
    return n > 1 ? t('{names} · {n} buildings', { names, n }) : names;
  };
  const units = (e: GenTraceEntry) => (ws.genAlternatives ? Math.round(e.gfa * ws.genAlternatives.unitsPerGfa) : 0);
  // ohne Abstandsflächen prüft die Suche sie nicht: dann nicht „eingehalten“ melden (Staging-Test 28.11.2026)
  const checked = $derived(alt ? alt.request.inputs.setbackRules?.enabled === true : true);
  // der eingesetzte Entwurf: seine Zahlen live aus der Szene (die Tiefgarage kommt erst danach und ändert die Wohnungen noch –
  // Staging-Test: oben 123, in der Liste 119). Während einer Vorschau steht die Alternative in der Szene, dann die gemerkten Werte.
  const live = $derived(alt && !ws.genPeek ? ws.stats.statisticsZones.find((z) => z.zoneId === alt.zoneId) : null);
  // zuletzt gesehene Zahlen des Entwurfs (gelten während einer Vorschau weiter – sonst stünde dort ein Stand vor der Tiefgarage)
  let lastLive = $state.raw<{ of: unknown; gfa: number; far: number; units: number | undefined } | null>(null);
  $effect(() => {
    if (alt && live?.areas.grossFloorArea)
      lastLive = { of: alt.request, gfa: live.areas.grossFloorArea, far: live.ratios.floorAreaRatio ?? live.areas.grossFloorArea / Math.max(1, alt.siteArea), units: live.quantities.numberOfUnits };
  });
  const figs = (e: GenTraceEntry) => {
    const l = lastLive && lastLive.of === alt?.request ? lastLive : null;
    return e.chosen && l ? l : { gfa: e.gfa, far: e.gfa / Math.max(1, alt!.siteArea), units: e.units };
  };

  async function apply(e: GenTraceEntry) {
    busy = e.form;
    try {
      await ws.applyAlternative(e);
    } finally {
      busy = null;
    }
  }
  async function asVariant(e: GenTraceEntry) {
    busy = e.form;
    try {
      const id = await ws.alternativeAsVariant(e);
      if (id) navigate(`/project/${ws.projectId}/scenario/${id}`);
    } finally {
      busy = null;
    }
  }
</script>

{#if play}
  <div class="search-bar" role="status" aria-live="polite">
    <span class="pulse" class:done={play.done}></span>
    <span class="count">
      {#if play.done}
        {t('Best of {n} tested arrangements', { n: formatNumber(play.total, 0) })}
      {:else}
        {t('Generator tests arrangements · {n} of {total}', { n: formatNumber(play.tested, 0), total: formatNumber(play.total, 0) })}
      {/if}
    </span>
    <span class="legend" aria-hidden="true">
      {#if play.setbacksChecked}
        <span><i class="ok"></i>{t('Setbacks kept')}</span>
        <span><i class="bad"></i>{t('Violated')}</span>
      {:else}
        <span><i class="ok"></i>{t('Tested (setbacks off)')}</span>
      {/if}
      <span><i class="skip"></i>{t('Sorted out')}</span>
    </span>
    {#if !play.done}<button type="button" class="skip-btn" onclick={() => ws.skipGenPlayback()}>{t('Skip')}</button>{/if}
  </div>
{:else if alt}
  <section class="ranking" aria-label={t('Shortlist of the generator')}>
    <header>
      <strong>{t('Shortlist')}</strong>
      <span class="muted">{t('{n} arrangements tested', { n: formatNumber(alt.tested, 0) })}</span>
      <button type="button" class="x" aria-label={t('Close')} onclick={() => { ws.peekAlternative(null); ws.genAlternatives = null; }}><Icon name="x" size={13} /></button>
    </header>
    <div class="body">
    <ol>
      {#each alt.entries as e (e.form)}
        {@const f = figs(e)}
        <li class:chosen={e.chosen} class:peek={ws.genPeek?.form === e.form}>
          <div class="row-main">
            <span class="name">{shapesLabel(e)}</span>
            {#if e.chosen}<span class="tag">{t('Chosen')}</span>{/if}
          </div>
          <div class="figs">
            <span>{t('FAR')} {formatNumber(f.far, 2)}</span>
            <span>{formatNumber(f.gfa, 0)} m²</span>
            <span>{f.units !== undefined ? '' : '≈ '}{f.units ?? units(e)} {t('Units')}</span>
            {#if checked}
              <span class:bad={e.violations > 0}>{e.violations > 0 ? t('{n} setback violations', { n: e.violations }) : t('Setbacks kept')}</span>
            {:else}
              <span>{t('Setbacks not checked')}</span>
            {/if}
          </div>
          {#if e.pending}
            <div class="state"><span class="spin" data-ladekreis aria-hidden="true"></span>{t('Calculating with floor plans…')}</div>
          {:else if e.unavailable}
            <div class="state">{t('Cannot be generated with the current surroundings')}</div>
          {/if}
          {#if !e.chosen && !e.unavailable && !ws.readOnly}
            <div class="acts">
              <button type="button" onmouseenter={() => ws.peekAlternative(e)} onmouseleave={() => ws.peekAlternative(null)} onfocus={() => ws.peekAlternative(e)} onblur={() => ws.peekAlternative(null)}>
                <Icon name="eye" size={12} />{t('Preview')}
              </button>
              <button type="button" disabled={!!busy} onclick={() => apply(e)}>{t('Use here')}</button>
              <button type="button" disabled={!!busy} onclick={() => asVariant(e)}>{t('As new variant')}</button>
            </div>
          {/if}
        </li>
      {/each}
    </ol>
    <p class="note">{t('Ranked by closeness to the target, setback areas and footprint. Each alternative is completed in the background with height staggering and floor plans; values marked ≈ are still estimates.')}</p>
    </div>
  </section>
{/if}

<style>
  .search-bar {
    position: absolute;
    left: var(--ws-mitte, 50%);
    bottom: calc(var(--ws-unten, 64px) + 24px + var(--ws-nav-h, 0px));
    transform: translateX(-50%);
    z-index: 19;
    max-width: calc(var(--ws-frei, 100%) - 32px);
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px 8px 12px;
    background: var(--white);
    border-radius: var(--r-kasten); /* schwebende Fläche, keine Pille (02.12.2026) */
    box-shadow: var(--ui-float-shadow, var(--shadow-md));
    font-size: var(--ui-fs-1, 12px);
    color: var(--tinte);
  }
  .pulse {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--zustand);
    animation: pulse 0.9s ease-in-out infinite;
  }
  .pulse.done {
    animation: none;
    background: var(--zustand);
  }
  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pulse {
      animation: none;
    }
  }
  .count {
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  .legend {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
    color: var(--grey-600);
  }
  .legend > span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .legend i {
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 2px;
  }
  .legend i.ok {
    background: var(--zustand);
  }
  .legend i.bad {
    background: var(--sunrise-100);
  }
  .legend i.skip {
    background: var(--graphite-50);
  }
  .skip-btn {
    font-size: var(--ui-fs-1, 12px);
    font-weight: var(--p-gewicht-betont);
    padding: 4px 10px;
    border-radius: var(--p-radius-bedien);
    background: var(--grey-100);
    color: var(--tinte);
  }
  @media (hover: hover) and (pointer: fine) {
  .skip-btn:hover {
    background: var(--grey-150, var(--grey-100));
  }
}
  .ranking {
    position: absolute;
    top: 122px;
    /* neben Werkzeugleiste und – falls offen – Inspector-Spalte (--ws-right), nicht darunter */
    right: calc(var(--ws-right, 0px) + 64px);
    z-index: 19;
    width: min(300px, calc(100% - var(--ws-right, 0px) - var(--ws-left, 0px) - 96px));
    max-height: calc(100% - 230px);
    /* Kopf mit dem X bleibt stehen, nur die Liste rollt (Nutzer 12.12.2026) */
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--white);
    border-radius: var(--r-panel, var(--p-radius-flaeche));
    box-shadow: var(--ui-float-shadow, var(--shadow-md));
    padding: 12px 0 0;
    font-size: var(--ui-fs-1, 12px);
    color: var(--tinte);
  }
  .ranking header {
    flex: none;
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 0 14px 8px;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 12px 8px;
  }
  .ranking header .muted {
    color: var(--grey-500);
    flex: 1;
  }
  .x {
    display: inline-flex;
    padding: 2px;
    border-radius: var(--p-radius-flaeche);
    color: var(--grey-500);
    align-self: center;
  }
  @media (hover: hover) and (pointer: fine) {
  .x:hover {
    background: var(--grey-100);
  }
}
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  li {
    border: 1px solid var(--linie, var(--grey-200));
    border-radius: var(--p-radius-flaeche);
    padding: 8px 8px;
  }
  li.chosen {
    border-color: var(--zustand);
    background: var(--zustand-flaeche);
  }
  li.peek {
    border-color: var(--tinte);
  }
  .row-main {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name {
    font-weight: var(--p-gewicht-betont);
  }
  .tag {
    font-size: 10px;
    font-weight: var(--p-gewicht-betont);
    color: var(--zustand);
    background: var(--zustand-flaeche);
    border-radius: var(--r-marke);
    padding: 1px 6px;
  }
  .figs {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    margin-top: 2px;
    color: var(--grey-600);
    font-variant-numeric: tabular-nums;
  }
  .figs .bad {
    /* Verstoß: Text bleibt Graphit (DESIGN.md), hervorgehoben durch Gewicht */
    color: var(--graphite-100);
    font-weight: var(--p-gewicht-betont);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }
  .acts button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--p-schrift-11);
    padding: 2px 8px;
    border-radius: var(--p-radius-bedien);
    background: var(--grey-100);
    color: var(--tinte);
  }
  @media (hover: hover) and (pointer: fine) {
  .acts button:hover:not(:disabled) {
    background: var(--grey-150, var(--grey-100));
  }
}
  .acts button:disabled {
    opacity: 0.5;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 2px;
    font-size: var(--p-schrift-11);
    color: var(--grey-500);
  }
  .spin {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 1.5px solid var(--grey-300);
    border-top-color: var(--tinte);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .note {
    margin: 8px 2px 0;
    font-size: 10.5px;
    line-height: var(--p-zeile-klein);
    color: var(--grey-500);
  }
</style>
