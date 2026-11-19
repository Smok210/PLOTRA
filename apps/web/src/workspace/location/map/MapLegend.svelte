<script lang="ts">
  // Standort-Tool (Dok. 59): kompakte Legende je Ansicht unten links (Schichten: rechts), einklappbar. Die Zeichen nutzen
  // dieselben Klassen wie der Plan, damit Legende und Plan nie auseinanderlaufen.
  import type { MapView } from '../../../lib/workspace/siteMap.svelte';
  import type { TravelMode } from '../../../lib/workspace/siteMapTypes';
  import type { PoiGroup } from '../../../lib/workspace/siteAnalysis.svelte';
  import { groupLabel } from '../../../lib/workspace/siteAnalysis.svelte';
  import { AIR_RINGS, GROUP_CLASS } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';
  import { t } from '../../../lib/i18n/index.svelte';
  import Icon from '../../../components/ui/Icon.svelte';

  let {
    view,
    mode,
    groups,
    uid,
    sketches = false,
    planHatch = false,
    rings = false,
    open = $bindable(true),
    width = $bindable(0),
    height = $bindable(0)
  }: {
    view: MapView;
    mode: TravelMode;
    groups: PoiGroup[];
    uid: string;
    /** eigene Skizzen vorhanden → Zeile „Eigene Skizze“ (wie auf dem Blatt) */
    sketches?: boolean;
    /** Ebene „Planungsrecht“ mit orientierender Schraffur */
    planHatch?: boolean;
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
  /** Ziel ohne Platz für einen vollen Pin: kleiner dunkler Punkt (Pins.svelte .pin-dot) */
  const dot: Entry = { svg: '<circle cx="13" cy="6" r="3.2" class="pin-dot"/>', label: t('Other destination') };
  /** Pin-Zeichen: dunkler Kopf, darunter mit Abstand der Themenstreifen (4 px), wie im Plan */
  const pinSwatch = (g: PoiGroup) =>
    `<g class="${GROUP_CLASS[g]}"><rect x="6" y="-1" width="14" height="9" rx="2" class="pin-b"/><rect x="6" y="8.5" width="14" height="4" class="pin-s"/></g>`;
  const entries = $derived(sketches && view !== 'layers' ? [...base(), sketch] : base());
  function base(): Entry[] {
    switch (view) {
      case 'reach':
        return [
          { svg: '<path d="M1 6h24" class="iso"/>', label: mode === 'walk' ? t('Walking time (min)') : t('Cycling time (min)') },
          ...(rings ? [{ svg: '<circle cx="13" cy="6" r="5.5" class="ring"/>', label: t('Straight line {list} m', { list: AIR_RINGS.map((r) => formatNumber(r, 0)).join(' / ') }) }] : []),
          plot,
          { svg: '<circle cx="13" cy="6" r="4.5" class="m-tree"/>', label: t('Green, trees') },
          ...groups.map((g) => ({ svg: pinSwatch(g), label: groupLabel(g) })),
          ...(groups.length ? [dot] : [])
        ];
      case 'routes':
        // Farbe = Thema: je aktivem Thema eine Wegzeile, wie die Legende des A3-Blatts
        return [
          ...groups.map((g) => ({
            svg: `<path d="M1 6h24" class="route-c"/>${g === 'green' ? '<path d="M1 6h24" class="route-k"/>' : ''}<path d="M1 6h24" class="route ${GROUP_CLASS[g]}"/>`,
            label: t('Route to {theme}', { theme: groupLabel(g) })
          })),
          { svg: '<path d="M1 6h24" class="air g-mob"/>', label: t('Straight line') },
          plot
        ];
      case 'network':
        return [
          { svg: `<path d="M2 6h16" class="axis" stroke-width="5" marker-end="url(#${uid}-arr-accent-s)"/>`, label: t('Main axis') },
          { svg: '<path d="M2 6h22" class="axis axis-minor" stroke-width="2.5"/>', label: t('Secondary axis') },
          { svg: '<circle cx="13" cy="6" r="4.5" class="knot"/>', label: t('Node') },
          { svg: '<path d="M1 6h24" class="tram"/><circle cx="13" cy="6" r="2.4" class="stop stop-tram"/>', label: t('Tram with stop') },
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
          plot
        ];
    }
  }
</script>

<div class="lm-legend hk-float" class:right={view === 'layers'} class:closed={!open} bind:offsetWidth={width} bind:offsetHeight={height}>
  <button type="button" class="lg-head" aria-expanded={open} onclick={() => (open = !open)}>
    <span>{t('Legend')}</span>
    <Icon name={open ? 'chevron-down' : 'chevron-up'} size={14} />
  </button>
  {#if open}
    <ul>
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
    left: 12px;
    /* unten links lässt das Blatt Platz für den Assistenten-Knopf (LocationSheet: --loc-safe-bottom-left) */
    bottom: var(--loc-safe-bottom-left, 12px);
    max-width: min(240px, calc(100% - 24px));
    padding: 6px 10px 8px;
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
    padding-bottom: 6px;
  }
  .lg-head {
    all: unset;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    cursor: pointer;
    font-weight: 600;
    color: var(--ui-text);
    font-size: var(--ui-fs-1);
    padding: 2px 0;
  }
  .lg-head:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring-color);
    outline-offset: 2px;
    border-radius: 3px;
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
    line-height: 1.25;
  }
  svg {
    width: 26px;
    height: 12px;
    flex: none;
    overflow: visible;
  }
</style>
