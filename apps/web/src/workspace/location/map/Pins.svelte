<script lang="ts" module>
  import type { MapPoi as Poi } from '../../../lib/workspace/siteMapTypes';
  export interface PinItem {
    poi: Poi;
    /** Ort des Ziels (Spitze), Bildschirmebene */
    x: number;
    y: number;
    /** Kopf seitlich gerückt (dichte Lage): Führungslinie vom Ort zur Spitze */
    dx?: number;
    dy?: number;
  }
</script>

<script lang="ts">
  // Standort-Tool (Dok. 59): Ziele als dunkle Piktogramm-Pins; die Themenfarbe steckt nur im schmalen Streifen.
  // Der Streifen (3,5 px) liegt bündig an der Unterkante des Kopfs, darüber 1 px Haloabstand, damit die Farbe auf dem dunklen
  // Grund lesbar bleibt. Bildschirmebene (Koordinaten schon mit k skaliert, Verschiebung macht die Elterngruppe). Pins ohne
  // freien Platz erscheinen als kleiner Punkt (LocationMap: cullPins). Anklickbar und per Tastatur erreichbar.
  // Gewählt: dunkel wie alle, mit violettem Ring außen (pin-ring) – violett gefüllt ist nur das Grundstück.
  import type { MapPoi } from '../../../lib/workspace/siteMapTypes';
  import { CATEGORY_ICON, GROUP_CLASS } from '../../../lib/workspace/siteMapDraw';
  import { categoryLabel } from '../../../lib/workspace/siteAnalysis.svelte';
  import { PIN_PATH } from './PoiSymbols.svelte';

  let {
    uid,
    items,
    dots = [],
    selected = null,
    interactive = true,
    onselect,
    onhover
  }: {
    uid: string;
    items: PinItem[];
    dots?: PinItem[];
    selected?: string | null;
    interactive?: boolean;
    onselect?: (id: string) => void;
    onhover?: (p: PinItem | null) => void;
  } = $props();

  const label = (p: MapPoi) => (p.name ? `${categoryLabel(p.category)}: ${p.name}` : categoryLabel(p.category));
  function key(e: KeyboardEvent, p: MapPoi) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onselect?.(p.id);
    }
  }
</script>

<g class="pins">
  {#each dots as d (d.poi.id)}
    <circle cx={d.x} cy={d.y} r="3.2" class="pin-dot {GROUP_CLASS[d.poi.group]}" />
  {/each}
  {#each items as it (it.poi.id)}
    {#if it.dx || it.dy}
      <line x1={it.x} y1={it.y} x2={it.x + (it.dx ?? 0)} y2={it.y + (it.dy ?? 0)} class="pin-lead" />
      <circle cx={it.x} cy={it.y} r="2.6" class="pin-dot" />
    {/if}
  {/each}
  {#each items as it (it.poi.id)}
    {#if interactive}
      <g
        class="pin {GROUP_CLASS[it.poi.group]}"
        class:sel={selected === it.poi.id}
        transform="translate({it.x + (it.dx ?? 0)} {it.y + (it.dy ?? 0)})"
        role="button"
        tabindex="0"
        aria-label={label(it.poi)}
        aria-pressed={selected === it.poi.id}
        onclick={(e) => {
          e.stopPropagation();
          onselect?.(it.poi.id);
        }}
        onpointerdown={(e) => e.stopPropagation()}
        onkeydown={(e) => key(e, it.poi)}
        onpointerenter={() => onhover?.(it)}
        onpointerleave={() => onhover?.(null)}
        onfocus={() => onhover?.(it)}
        onblur={() => onhover?.(null)}
      >
        {#if selected === it.poi.id}<path d={PIN_PATH} class="pin-ring" />{/if}
        <path d={PIN_PATH} class="pin-b" />
        <use href="#{uid}-i-{CATEGORY_ICON[it.poi.category]}" x="-7" y="-27" width="14" height="14" class="pin-i" />
        <rect x="-10" y="-12.5" width="20" height="1" class="pin-gap" />
        <rect x="-10" y="-11.5" width="20" height="3.5" class="pin-s" />
      </g>
    {:else}
      <g class="pin {GROUP_CLASS[it.poi.group]}" class:sel={selected === it.poi.id} transform="translate({it.x + (it.dx ?? 0)} {it.y + (it.dy ?? 0)})">
        {#if selected === it.poi.id}<path d={PIN_PATH} class="pin-ring" />{/if}
        <path d={PIN_PATH} class="pin-b" />
        <use href="#{uid}-i-{CATEGORY_ICON[it.poi.category]}" x="-7" y="-27" width="14" height="14" class="pin-i" />
        <rect x="-10" y="-12.5" width="20" height="1" class="pin-gap" />
        <rect x="-10" y="-11.5" width="20" height="3.5" class="pin-s" />
      </g>
    {/if}
  {/each}
</g>
