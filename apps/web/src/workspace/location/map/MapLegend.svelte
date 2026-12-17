<script lang="ts">
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): kompakte Legende je Ansicht unten links (Schichten: rechts). Auf dem
  // Bildschirm nur die Zeichen – keine Zeile je Thema, denn die Themenfarben tragen die Chips der linken Spalte. Anfangs
  // zugeklappt: dann zeigt die Kopfzeile eine einzeilige Vorschau der ersten Zeichen; aufklappbar. (Das A3-Blatt listet die
  // Themenfarben weiterhin – Papier hat keine Chips, sheetExport sheetLegend.) Die Zeichen nutzen dieselben Klassen wie der
  // Plan, damit Legende und Plan nie auseinanderlaufen.
  import type { MapView } from '../../../lib/workspace/siteMap.svelte';
  import { ISO_MINUTES, type TravelMode } from '../../../lib/workspace/siteMapTypes';
  import { AIR_RINGS } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';
  import { t } from '../../../lib/i18n/index.svelte';
  import Icon from '../../../components/ui/Icon.svelte';
  import Slider from '../../../components/ui/Slider.svelte';
  import { siteMap, POI_GROUPS, SHEET_GROUPS, DEFAULT_SHEETS, sheetLabel } from '../../../lib/workspace/siteMap.svelte';
  import { groupLabel } from '../../../lib/workspace/siteAnalysis.svelte';
  import { MAP_GROUP_COLOR } from '../../../lib/workspace/siteMapDraw';
  import { PICTOGRAMS } from './PoiSymbols.svelte';
  /** Dok. 74 Stufe 4: die Legende filtert – Themen (Erreichbarkeit, Wege) bzw. Ebenen (Schichten) per Klick ein/aus */
  const GROUP_PIC: Record<string, string> = { education: 'school', supply: 'cart', mobility: 'tram', leisure: 'culture', green: 'tree' };
  const SHEET_ICON: Record<string, string> = {
    planning: 'zone-site',
    heights: 'height',
    use: 'building',
    access: 'view-network',
    transit: 'view-routes',
    reach: 'view-reach',
    supply: 'target',
    green: 'tree',
    water: 'flood',
    barriers: 'overlap',
    ground: 'relief'
  };
  /** Ebenen weichen von der Grundauswahl ab → „Grundauswahl“ anbieten */
  const offDefault = $derived(siteMap.sheets.length !== DEFAULT_SHEETS.length || DEFAULT_SHEETS.some((s) => !siteMap.sheets.includes(s)));

  let {
    view,
    mode,
    uid,
    targets = true,
    sketches = false,
    planHatch = false,
    planLegend = [],
    rings = false,
    open = $bindable(false),
    width = $bindable(0),
    height = $bindable(0)
  }: {
    view: MapView;
    mode: TravelMode;
    uid: string;
    /** Ziele zu sehen (mindestens ein Thema aktiv) → Zeichen „Nächstes Ziel“ und „Weiteres Ziel“ */
    targets?: boolean;
    /** eigene Skizzen vorhanden → Zeile „Eigene Skizze“ (wie auf dem Blatt) */
    sketches?: boolean;
    /** Ebene „Planungsrecht“ mit orientierender Schraffur */
    planHatch?: boolean;
    /** Zeichen der eingeblendeten Planebenen (Farben des Dienstes) */
    planLegend?: { color: string; label: string }[];
    /** Luftlinien-Ringe zugeschaltet (Erreichbarkeit) */
    rings?: boolean;
    open?: boolean;
    /** gemessene Größe (px) – der Schichtenstapel hält diese Fläche frei */
    width?: number;
    height?: number;
  } = $props();

  type Entry = { svg: string; label: string };
  const plot: Entry = { svg: '<path d="M3 1h20v10H3z" class="m-plot"/>', label: t('Site') };
  /** eigene Skizze: dünne Tintenlinie mit runden Endpunkten – klar von Isochrone (gestrichelt) und Weg (kräftig) getrennt */
  const sketch: Entry = {
    svg: '<g class="sk sk-ink"><path d="M4 6h18" class="sk-line"/><circle cx="4" cy="6" r="2" class="sk-end"/><circle cx="22" cy="6" r="2" class="sk-end"/></g>',
    label: t('Own sketch')
  };
  /** Pin des nächsten Ziels: heller Kopf mit Rahmen (Farbe je Thema, hier neutral), wie Pins.svelte */
  const pin: Entry = {
    svg: '<g class="lg-neutral"><path d="M-10-30h20q2 0 2 2v18q0 2-2 2h-6l-4 8-4-8h-6q-2 0-2-2v-18q0-2 2-2z" transform="translate(13 12.5) scale(0.42)" class="pin-b" style="stroke-width:4"/></g>',
    label: t('Nearest destination')
  };
  /** weiteres Ziel: kleiner Punkt (Farbe je Thema, hier neutral), wie Pins.svelte .pin-dot */
  const dot: Entry = { svg: '<g class="lg-neutral"><circle cx="13" cy="6" r="2.8" class="pin-dot"/></g>', label: t('Other destination') };
  const targetEntries = (): Entry[] => (targets ? [pin, dot] : []);
  const entries = $derived(sketches && view !== 'layers' ? [...base(), sketch] : base());
  function base(): Entry[] {
    switch (view) {
      case 'reach':
        return [
          { svg: '<path d="M1 6h24" class="iso"/>', label: mode === 'walk' ? t('Reach on foot: {list} min', { list: ISO_MINUTES.walk.join(' / ') }) : t('Reach by bike: {list} min', { list: ISO_MINUTES.bike.join(' / ') }) },
          ...(rings ? [{ svg: '<circle cx="13" cy="6" r="5.5" class="ring"/>', label: t('Straight line {list} m', { list: AIR_RINGS.map((r) => formatNumber(r, 0)).join(' / ') }) }] : []),
          plot,
          { svg: '<circle cx="13" cy="6" r="4.5" class="m-tree"/>', label: t('Green, trees') },
          ...targetEntries()
        ];
      case 'routes':
        // ein Wegzeichen (neutral): die Farbe des Wegs ist die Farbe des Themas, wie die Chips links
        return [
          ...(targets
            ? [{ svg: '<g class="lg-neutral"><path d="M1 6h24" class="route-c"/><path d="M1 6h24" class="route"/></g>', label: t('Route along the network') }]
            : []),
          { svg: '<g class="lg-neutral"><path d="M1 6h24" class="air"/></g>', label: t('Straight line') },
          plot,
          ...targetEntries()
        ];
      case 'network':
        return [
          { svg: `<path d="M2 6h16" class="axis" stroke-width="5" marker-end="url(#${uid}-arr-accent-s)"/>`, label: t('Main axis (street)') },
          { svg: '<path d="M2 6h22" class="axis axis-minor" stroke-width="2.5"/>', label: t('Secondary axis (street)') },
          { svg: '<path d="M1 6h24" class="tram"/><circle cx="13" cy="6" r="4" class="stop stop-tram"/>', label: t('Tram with stop') },
          { svg: '<circle cx="13" cy="6" r="2.8" class="stop stop-bus"/>', label: t('Bus stop') },
          { svg: '<path d="M13 1.5L17.5 6L13 10.5L8.5 6Z" class="knot"/>', label: t('Node (axis crossing)') },
          { svg: '<path d="M1 6h24" class="rail-t"/><path d="M1 6h24" class="rail-l"/>', label: t('Rail') },
          { svg: '<path d="M1 6h24" class="bus"/>', label: t('Bus') },
          { svg: '<path d="M2 6h18" class="corr" stroke-width="3.5"/>', label: t('Green corridor') },
          { svg: '<path d="M1 6h24" class="barrier"/>', label: t('Barrier') },
          plot
        ];
      case 'layers':
        return [
          { svg: '<path d="M3 1h20v10H3z" class="u-b u-residential"/>', label: t('Residential') },
          { svg: '<path d="M3 1h20v10H3z" class="u-b u-mixed"/>', label: t('Mixed use') },
          { svg: '<path d="M3 1h20v10H3z" class="u-b u-commercial"/>', label: t('Commercial') },
          { svg: '<path d="M3 1h20v10H3z" class="u-b u-public"/>', label: t('Public') },
          ...(planHatch ? [{ svg: `<path d="M3 1h20v10H3z" fill="url(#${uid}-hatch)" class="plan-area"/>`, label: t('Planning context (indicative)') }] : []),
          ...planLegend.map((c) => ({ svg: `<path d="M3 1h20v10H3z" fill="${c.color}" fill-opacity="0.45" stroke="${c.color}"/>`, label: c.label })),
          plot
        ];
    }
  }
  /** Vorschau in der zugeklappten Kopfzeile: die ersten zwei Zeichen (drei passten mit langen Texten wie „Luftlinie 250 / 500 / 1.000 m“ nicht) */
  const preview = $derived(entries.slice(0, 2));
  const listId = $derived(`${uid}-legend`);
</script>

<div class="lm-legend hk-float" class:right={view === 'layers'} class:closed={!open} bind:offsetWidth={width} bind:offsetHeight={height}>
  {#if view === 'reach' || view === 'routes'}
    <div class="filter" role="group" aria-label={t('Topics')}>
      {#each POI_GROUPS as g (g)}
        {@const on = siteMap.groups.includes(g)}
        <button type="button" class="fchip" class:off={!on} aria-pressed={on} style:--c={MAP_GROUP_COLOR[g]} onclick={() => siteMap.toggleGroup(g)}>
          <span class="fpic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">{@html PICTOGRAMS[GROUP_PIC[g]] ?? ''}</svg></span>{groupLabel(g)}
        </button>
      {/each}
    </div>
  {:else if view === 'layers'}
    <!-- elf Ebenen in drei Gruppen (04.12.2026); „Grundauswahl“ stellt die fünf Ebenen von früher wieder her -->
    <div class="sheet-groups" role="group" aria-label={t('Layers')}>
      {#each SHEET_GROUPS as grp (grp.sheets[0])}
        <div class="sgrp">
          <span class="sgrp-t">{grp.label()}</span>
          <div class="filter">
            {#each grp.sheets as sh (sh)}
              {@const on = siteMap.sheets.includes(sh)}
              <button type="button" class="fchip" class:off={!on} aria-pressed={on} onclick={() => siteMap.toggleSheet(sh)}><Icon name={SHEET_ICON[sh]} size={14} />{sheetLabel(sh)}</button>
            {/each}
          </div>
        </div>
      {/each}
      {#if offDefault}<button type="button" class="sgrp-reset" onclick={() => siteMap.resetSheets()}>{t('Default selection')}</button>{/if}
      <!-- Fächer: Abstand der Ebenen (dicht ↔ weit); der Stapel passt sich in den Rahmen ein -->
      <div class="fan">
        <Slider label={t('Fan out')} value={siteMap.spread} min={0} max={100} step={5} decimals={0} showInput={false} oninput={(v) => siteMap.setSpread(v, false)} onchange={(v) => siteMap.setSpread(v)} />
      </div>
    </div>
  {/if}
  <button type="button" class="lg-head" aria-expanded={open} aria-controls={listId} onclick={() => (open = !open)}>
    <span class="lg-title">{t('Legend')}</span>
    {#if !open}
      <!-- einzeilige Vorschau der ersten Zeichen; der Knopf öffnet die ganze Legende -->
      <span class="lg-preview" aria-hidden="true">
        {#each preview as e (e.label)}
          <span class="pv"><svg viewBox="0 0 26 12">{@html e.svg}</svg>{e.label}</span>
        {/each}
      </span>
    {/if}
    <Icon name={open ? 'chevron-down' : 'chevron-up'} size={14} />
  </button>
  {#if open}
    <ul id={listId}>
      {#each entries as e (e.label)}
        <li>
          <svg viewBox="0 0 26 12" aria-hidden="true">{@html e.svg}</svg>
          <span>{e.label}</span>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .lm-legend {
    position: absolute;
    /* Unterkante auf Höhe der OSM-Quellenangabe (Nutzer 27.11.2026), rechts neben dem Assistenten-Knopf unten links
       (LocationSheet: --loc-legend-left) – so verdeckt die Legende weniger von der Karte */
    left: var(--loc-legend-left, 12px);
    bottom: 10px;
    max-width: min(380px, calc(100% - var(--loc-legend-left, 12px) - 12px));
    padding: var(--p-abstand-bedien) var(--p-abstand-zeile); /* 02.12.2026: Kasten 8/12, Filterzeile darunter 8 */
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    z-index: 2;
  }
  .lm-legend.right {
    left: auto;
    right: 12px;
    bottom: 32px;
  }
  .lm-legend.closed {
    padding-bottom: 8px;
    /* zugeklappt darf die Kopfzeile breiter werden, damit die Vorschau ganz lesbar bleibt */
    max-width: min(440px, calc(100% - 24px));
  }
  .filter {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0 0 var(--p-abstand-bedien);
    margin-bottom: var(--p-abstand-bedien);
    border-bottom: 1px solid var(--linie-2);
  }
  .sheet-groups {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 0 var(--p-abstand-bedien);
    margin-bottom: var(--p-abstand-bedien);
    border-bottom: 1px solid var(--linie-2);
  }
  .sheet-groups .filter {
    padding: 0;
    margin: 0;
    border-bottom: 0;
  }
  .sgrp-t {
    display: block;
    margin-bottom: 2px;
    font-size: var(--p-schrift-11, 11px);
    color: var(--ui-text-3, var(--ui-text-2));
  }
  .fan {
    margin-top: 2px;
  }
  .sgrp-reset {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .fchip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--h-mini);
    padding: 0 8px 0 4px;
    border-radius: var(--r-knopf-s);
    font: inherit;
    font-size: var(--p-schrift-12);
    color: var(--tinte);
    background: var(--white);
    box-shadow: inset 0 0 0 1px var(--linie);
    cursor: pointer;
  }
  /* eingeschaltete Schicht: weiße Kachel mit Petrol-Kante */
  .fchip:not(.off) {
    box-shadow: var(--wahl-kante);
  }
  .fchip.off {
    color: var(--ui-text-3);
    text-decoration: line-through;
  }
  .fchip.off .fpic {
    opacity: 0.4;
  }
  .fchip:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .fpic {
    width: 18px;
    height: 18px;
    border-radius: var(--r-marke);
    display: grid;
    place-items: center;
    background: var(--white);
    box-shadow: inset 0 0 0 1px var(--c, var(--tinte-2));
    color: var(--graphite-100);
  }
  .fpic svg {
    width: 12px;
    height: 12px;
  }
  /* Piktogramm wie die Icons: 1,5 Bildschirmpixel */
  .fpic svg :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .lg-head {
    all: unset;
    min-height: var(--h-bedien);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    cursor: pointer;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
    font-size: var(--ui-fs-1);
    padding: 2px 0;
  }
  /* Zeichen ohne Themenfarbe: die Farbe je Thema zeigen die Chips der linken Spalte */
  .lm-legend :global(.lg-neutral) {
    --c: var(--m-ink2, var(--tinte-2));
  }
  .lg-title {
    flex: none;
  }
  /* zugeklappt: eine Zeile mit den ersten Zeichen, ohne Umbruch (kein Ausblendverlauf: der ließ auch passende Texte abgeschnitten aussehen) */
  .lg-preview {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 8px;
    overflow: hidden;
    white-space: nowrap;
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-2);
  }
  .pv {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .pv svg {
    width: 20px;
    height: 10px;
  }
  .lg-head:focus-visible {
    outline: var(--fokus) solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-knopf-s);
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    line-height: var(--p-zeile-eng);
  }
  svg {
    width: 26px;
    height: 12px;
    flex: none;
    overflow: visible;
  }
</style>
