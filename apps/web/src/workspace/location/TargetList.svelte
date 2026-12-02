<script lang="ts" module>
  import type { MapPoi, MapRoute } from '../../lib/workspace/siteMapTypes';
  export interface TargetRow {
    r: MapRoute;
    poi: MapPoi;
  }
</script>

<script lang="ts">
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): eine Zielliste für „Erreichbarkeit“ und „Wege“ in der rechten Spalte –
  // nächstes Ziel je Kategorie der aktiven Themen, nach Weglänge; dieselben Zeilen und dieselbe Reihenfolge in beiden Ansichten.
  // „Wege“ zeigt zusätzlich den Umweg gegenüber der Luftlinie („1,3×“, ab 1,5× hervorgehoben). Ein Klick wählt das Ziel: in der
  // Erreichbarkeit hebt der Plan den Pin hervor, in „Wege“ den Weg (die übrigen treten zurück). Themenfarbe nur als Punkt
  // und Balken; Werte in Geist Mono Variable.
  import { categoryLabel, formatDistance } from '../../lib/workspace/siteAnalysis.svelte';
  import { CATEGORY_ICON, MAP_GROUP_COLOR } from '../../lib/workspace/siteMapDraw';
  import { PICTOGRAMS } from './map/PoiSymbols.svelte';
  import { SPEED_KMH, type TravelMode } from '../../lib/workspace/siteMapTypes';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  let {
    rows,
    mode,
    detour = false,
    maxLength,
    selected = null,
    onselect
  }: {
    rows: TargetRow[];
    mode: TravelMode;
    /** Spalte „Umweg“ (Ansicht „Wege“) */
    detour?: boolean;
    /** Länge (m), die einem vollen Balken entspricht (größte Reichweite) */
    maxLength: number;
    selected?: string | null;
    onselect: (id: string) => void;
  } = $props();

  const minutes = (m: number) => Math.max(1, Math.round(m / ((SPEED_KMH[mode] * 1000) / 60)));
  const dist = (m: number) => formatDistance(m, formatNumber);
</script>

<ul class="rows" class:detour>
  {#each rows as { r, poi } (r.category)}
    <li>
      <button type="button" class="row" class:sel={selected === poi.id} aria-pressed={selected === poi.id} style:--c={MAP_GROUP_COLOR[poi.group]} onclick={() => onselect(poi.id)}>
        <!-- Piktogramm der Kategorie in der Themenfarbe (wie die Pins im Plan), Dok. 74 Stufe 4 -->
        <span class="pic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">{@html PICTOGRAMS[CATEGORY_ICON[r.category]] ?? ''}</svg></span>
        <span class="nm">{categoryLabel(r.category)}<small>{poi.name ?? ''}</small></span>
        {#if detour}
          <span class="dt hk-num" class:warn={r.detour >= 1.5}>{formatNumber(r.detour, 1)}×<small>{t('detour')}</small></span>
        {/if}
        <span class="v hk-num">{minutes(r.length)} min<small>{dist(r.length)}</small></span>
        <span class="bar" aria-hidden="true"><b style:width="{Math.min(100, (r.length / Math.max(1, maxLength)) * 100).toFixed(0)}%"></b></span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .rows > li {
    border-bottom: 1px solid var(--linie-2);
  }
  .rows > li:last-child {
    border-bottom: 0;
  }
  .row {
    width: calc(100% + 8px);
    display: grid;
    grid-template-columns: 22px minmax(0, 1fr) auto;
    column-gap: 8px;
    row-gap: 4px;
    align-items: center;
    padding: 8px 4px;
    margin: 0 -4px;
    box-sizing: border-box;
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--tinte);
    border-radius: var(--r-knopf-s);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .detour .row {
    grid-template-columns: 24px minmax(0, 1fr) auto auto;
  }
  @media (hover: hover) and (pointer: fine) {
  .row:hover {
    background: var(--hover);
  }
}
  /* gewählte Zeile: Petrol-Tönung ohne Kante */
  .row.sel {
    background: var(--wahl-zeile);
  }
  .row:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .pic {
    flex: none;
    width: var(--h-mini);
    height: var(--h-mini);
    border-radius: var(--r-marke);
    display: grid;
    place-items: center;
    /* wie der Pin im Plan: heller Kopf mit Rahmen in der Themenfarbe (auch helle Themenfarben bleiben lesbar) */
    background: var(--white);
    box-shadow: inset 0 0 0 1px var(--c, var(--tinte-2));
    color: var(--graphite-100);
  }
  .pic svg {
    width: 14px;
    height: 14px;
  }
  /* Piktogramm wie die Icons: 1,5 Bildschirmpixel */
  .pic svg :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .nm {
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-ui);
  }
  .nm small {
    font-size: var(--p-schrift-11);
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .v,
  .dt {
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    text-align: right;
    white-space: nowrap;
    color: var(--tinte);
  }
  .dt {
    color: var(--tinte-2);
  }
  .dt.warn {
    color: var(--v-500);
  }
  .v small,
  .dt small {
    display: block;
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-3);
  }
  .dt small {
    font-family: var(--font-family-sans);
  }
  .bar {
    grid-column: 2 / -1;
    height: 3px;
    border-radius: var(--r-balken);
    background: var(--linie-2);
    overflow: hidden;
  }
  .bar b {
    display: block;
    height: 100%;
    background: var(--c);
  }
  @media (prefers-reduced-motion: reduce) {
    .row {
      transition: none;
    }
  }
</style>
