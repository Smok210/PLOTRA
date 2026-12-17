<script lang="ts">
  // Steckbrief einer Haltestelle am Klickpunkt im Standort-Plan (lib/workspace/transitStop.svelte.ts): Name, die Linien, die dort
  // abfahren, je Verkehrsmittel gruppiert mit Takt je Richtung und Abfahrten je Stunde (werktags 7–9 Uhr), darunter die Quelle.
  // Aufbau und Töne wie der Steckbrief eines Bebauungsplans (PlanBriefCard): Kopf mit X, Escape schließt.
  import Icon from '../../components/ui/Icon.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import { transitStop, type TransitMode, type TransitStopLine } from '../../lib/workspace/transitStop.svelte';
  import { formatDate, formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  const W = 300;
  let card = $state<HTMLDivElement | null>(null);
  let height = $state(160);
  $effect(() => {
    void transitStop.answer;
    void transitStop.loading;
    if (card) height = card.offsetHeight;
  });
  const left = $derived(Math.max(12, Math.min(transitStop.x + 14, window.innerWidth - W - 12)));
  const top = $derived(Math.max(12, Math.min(transitStop.y - 24, window.innerHeight - height - 12)));

  const modeName = (m: TransitMode | 'tram' | 'rail' | 'bus') =>
    ({ rail: t('Rail'), subway: t('Subway'), tram: t('Tram'), bus: t('Bus'), other: t('Other') })[m] ?? m;

  const stop = $derived(transitStop.answer?.status === 'ok' ? transitStop.answer.stop : null);
  const title = $derived(stop?.name ?? transitStop.osmName ?? modeName(transitStop.osmKind));
  /** Linien je Verkehrsmittel in fester Reihenfolge (Bahn, U-Bahn, Straßenbahn, Bus, Sonstige) */
  const groups = $derived.by(() => {
    const out: { mode: TransitMode; lines: TransitStopLine[] }[] = [];
    for (const l of stop?.lines ?? []) {
      const g = out.find((x) => x.mode === l.mode);
      if (g) g.lines.push(l);
      else out.push({ mode: l.mode, lines: [l] });
    }
    return out;
  });
  const every = (l: TransitStopLine) => (l.everyMin === null ? t('less than hourly') : t('every {n} min', { n: l.everyMin }));
  const perHour = (v: number) => formatNumber(v, Number.isInteger(v) ? 0 : 1);

  /** an <body> hängen: der Plan liegt in verschobenen Elternelementen, an denen `position: fixed` sonst ausgerichtet würde */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && transitStop.open) transitStop.close();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if transitStop.open}
  <div class="ts" use:portal bind:this={card} style:left="{left}px" style:top="{top}px" style:width="{W}px" role="dialog" aria-label={t('Public transport stop')}>
    <header>
      <div class="ttl">
        <span class="eyebrow">{t('Public transport stop')}</span>
        <b>{title}</b>
      </div>
      <button class="close" aria-label={t('Close')} onclick={() => transitStop.close()}><Icon name="x" size={14} /></button>
    </header>

    {#if transitStop.loading}
      <p class="state"><Spinner size={14} /> {t('Loading timetable…')}</p>
    {:else if transitStop.failed}
      <p class="state">{t('The timetable could not be loaded.')}</p>
    {:else if transitStop.answer?.status === 'nodata'}
      <p class="state">{t('No timetable data available on this server.')}</p>
    {:else if transitStop.answer?.status === 'none'}
      <p class="state">{t('No timetable stop with departures on weekdays found here.')}</p>
    {:else if stop}
      {#if !stop.lines.length}
        <p class="state">{t('No departures on weekdays between 7 and 9 am.')}</p>
      {:else}
        <div class="body">
          {#each groups as g (g.mode)}
            <section>
              <h5><i class="sw sw-{g.mode}"></i>{modeName(g.mode)}</h5>
              <ul>
                {#each g.lines as l (l.name)}
                  <li>
                    <span class="line ln-{l.mode}">{l.name}</span>
                    <span class="every">{every(l)}</span>
                    <span class="ph hk-num">{perHour(l.perHour)}/h</span>
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
        <p class="sum">
          {t('{n} departures per hour in total (both directions)', { n: perHour(stop.perHour) })}
        </p>
      {/if}
      <p class="source">
        {t('Weekdays 7–9 am, reference day {date}. Interval per direction, approximate.', { date: formatDate(stop.refDate) })}
        {stop.source}
      </p>
    {/if}
  </div>
{/if}

<style>
  .ts {
    position: fixed;
    z-index: 900;
    max-height: calc(100vh - 24px);
    overflow-y: auto;
    background: var(--w, var(--white));
    color: var(--tinte);
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    box-shadow: 0 12px 32px color-mix(in srgb, var(--shadow-ink) 18%, transparent), 0 2px 6px color-mix(in srgb, var(--shadow-ink) 8%, transparent);
    font-size: var(--fs-ui);
    animation: rise var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ts {
      animation: none;
    }
  }
  header {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--w, var(--white));
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 12px 8px;
  }
  .ttl {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .ttl b {
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
  }
  .eyebrow {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .close {
    flex: none;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: var(--r-knopf);
    background: none;
    color: var(--tinte-2);
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
    .close:hover {
      background: var(--flaeche);
      color: var(--tinte);
    }
  }
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 4px 12px 12px;
    color: var(--tinte-2);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0 12px;
  }
  section {
    border-top: 1px solid var(--linie-2);
    padding-top: 8px;
  }
  h5 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 4px;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .sw {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--grp-mob, var(--theme-mob));
  }
  .sw-bus {
    background: var(--tinte-2);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
  }
  .line {
    min-width: 32px;
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--flaeche);
    font-weight: var(--p-gewicht-betont);
    text-align: center;
    white-space: nowrap;
  }
  .every {
    color: var(--tinte);
  }
  .ph {
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .sum {
    margin: 8px 12px 0;
    padding-top: 8px;
    border-top: 1px solid var(--linie-2);
    color: var(--tinte-2);
  }
  .source {
    margin: 8px 12px 12px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-ui);
  }
</style>
