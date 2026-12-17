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
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): Ziele als Piktogramm-Pins mit hellem Kopf, dunklem Piktogramm und Rahmen
  // in der Themenfarbe; darunter ein schmaler Halo gegen den Kartengrund. Pins gibt es nur für das nächste Ziel je Kategorie
  // der aktiven Themen und das gewählte (LocationMap: cullPins `pinnable`), alle übrigen Ziele sind kleine Punkte in der
  // Themenfarbe. Bildschirmebene (Koordinaten schon mit k skaliert, Verschiebung macht die Elterngruppe). Pins sind anklickbar
  // und per Tastatur erreichbar; Punkte zeigen beim Überfahren denselben Tooltip und lassen sich anklicken (das Ziel wird
  // dann gewählt und erscheint als Pin). Gewählt: violetter Ring außen (pin-ring) – violett gefüllt ist nur das Grundstück.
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
    /** Auswahl; `at` = Bildschirmpunkt des Klicks (für Karten wie die Haltestellen-Abfahrten) */
    onselect?: (id: string, at?: { x: number; y: number }) => void;
    onhover?: (p: PinItem | null) => void;
  } = $props();

  /** Halbmesser der Punkte (px): klein, damit die vielen weiteren Ziele den Plan nicht unruhig machen */
  const DOT_R = 2.8;
  const label = (p: MapPoi) => (p.name ? `${categoryLabel(p.category)}: ${p.name}` : categoryLabel(p.category));
  function key(e: KeyboardEvent, p: MapPoi) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const r = (e.currentTarget as Element).getBoundingClientRect();
      onselect?.(p.id, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
    }
  }
</script>

<g class="pins">
  {#each dots as d (d.poi.id)}
    {#if interactive}
      <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
      <g
        class="pin-dot-g {GROUP_CLASS[d.poi.group]}"
        onclick={(e) => {
          e.stopPropagation();
          onselect?.(d.poi.id, { x: e.clientX, y: e.clientY });
        }}
        onpointerdown={(e) => e.stopPropagation()}
        onpointerenter={() => onhover?.(d)}
        onpointerleave={() => onhover?.(null)}
      >
        <circle cx={d.x} cy={d.y} r="7" class="pin-dot-hit" />
        <circle cx={d.x} cy={d.y} r={DOT_R} class="pin-dot" />
      </g>
    {:else}
      <circle cx={d.x} cy={d.y} r={DOT_R} class="pin-dot {GROUP_CLASS[d.poi.group]}" />
    {/if}
  {/each}
  {#each items as it (it.poi.id)}
    {#if it.dx || it.dy}
      <g class={GROUP_CLASS[it.poi.group]}>
        <line x1={it.x} y1={it.y} x2={it.x + (it.dx ?? 0)} y2={it.y + (it.dy ?? 0)} class="pin-lead" />
        <circle cx={it.x} cy={it.y} r={DOT_R} class="pin-dot" />
      </g>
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
          onselect?.(it.poi.id, { x: e.clientX, y: e.clientY });
        }}
        onpointerdown={(e) => e.stopPropagation()}
        onkeydown={(e) => key(e, it.poi)}
        onpointerenter={() => onhover?.(it)}
        onpointerleave={() => onhover?.(null)}
        onfocus={() => onhover?.(it)}
        onblur={() => onhover?.(null)}
      >
        {#if selected === it.poi.id}<path d={PIN_PATH} class="pin-ring" />{/if}
        <path d={PIN_PATH} class="pin-h" />
        <path d={PIN_PATH} class="pin-b" />
        <use href="#{uid}-i-{CATEGORY_ICON[it.poi.category]}" x="-7" y="-26" width="14" height="14" class="pin-i" />
      </g>
    {:else}
      <g class="pin {GROUP_CLASS[it.poi.group]}" class:sel={selected === it.poi.id} transform="translate({it.x + (it.dx ?? 0)} {it.y + (it.dy ?? 0)})">
        {#if selected === it.poi.id}<path d={PIN_PATH} class="pin-ring" />{/if}
        <path d={PIN_PATH} class="pin-h" />
        <path d={PIN_PATH} class="pin-b" />
        <use href="#{uid}-i-{CATEGORY_ICON[it.poi.category]}" x="-7" y="-26" width="14" height="14" class="pin-i" />
      </g>
    {/if}
  {/each}
</g>
