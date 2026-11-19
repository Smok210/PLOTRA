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
  // und Balken; Werte in DM Mono.
  import { categoryLabel, formatDistance } from '../../lib/workspace/siteAnalysis.svelte';
  import { MAP_GROUP_COLOR } from '../../lib/workspace/siteMapDraw';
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
        <i class="dot" aria-hidden="true"></i>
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
    grid-template-columns: 8px minmax(0, 1fr) auto;
    column-gap: 9px;
    row-gap: 4px;
    align-items: center;
    padding: 7px 4px;
    margin: 0 -4px;
    box-sizing: border-box;
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--tinte);
    border-radius: var(--r-reiter);
    transition: background-color 160ms var(--kurve);
  }
  .detour .row {
    grid-template-columns: 8px minmax(0, 1fr) auto auto;
  }
  .row:hover {
    background: var(--hover);
  }
  .row.sel {
    background: var(--v-50);
  }
  .row:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--c, var(--tinte-2));
  }
  .nm {
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.3;
  }
  .nm small {
    font-size: 11.5px;
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .v,
  .dt {
    font: 500 12.5px/1.3 var(--font-family-mono);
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
    font-size: 11px;
    font-weight: 400;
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
