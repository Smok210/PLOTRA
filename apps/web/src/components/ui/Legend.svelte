<script lang="ts">
  import { palA } from '../../lib/palette.gen';
  // Legende (Nutzer 17.11.2026): ein Baustein für alle Legenden – Kartenebenen (Bild des Dienstes, Symbol-Zeilen des Dienstes,
  // im Katalog hinterlegte Klassen) und eigene Farbdarstellungen (Fassadenfarben, Abstandsflächen, Gebäudefarben).
  // Modell: lib/workspace/legends.ts. Zurückhaltend: Text in Textfarbe, Farbe nur im Farbfeld; kein eigener Rahmen.
  // `compact`: enger gesetzt für die Legende in der Ansicht. `heading`: Name der Ebene über der Legende zeigen.
  import type { LegendModel } from '../../lib/workspace/legends';
  import { startUseDrag, endUseDrag } from '../../lib/workspace/useDrag.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    legend: LegendModel;
    compact?: boolean;
    heading?: boolean;
  }
  let { legend, compact = false, heading = false }: Props = $props();
  /** ab dieser Bildbreite (px) wird ein Legendenbild nicht mehr verkleinert, sondern seitlich verschiebbar gezeigt */
  const WIDE_PX = 300;
</script>

<div class="legend" class:compact>
  {#if heading}<div class="name">{legend.name}</div>{/if}
  {#if legend.title}<div class="title">{legend.title}</div>{/if}
  {#if legend.entries.length}
    <ul class="entries">
      {#each legend.entries as e, i (i)}
        <li
          class:drag={!!e.useId}
          draggable={e.useId ? 'true' : undefined}
          ondragstart={e.useId ? (ev) => startUseDrag(ev, e.useId!) : undefined}
          ondragend={e.useId ? endUseDrag : undefined}
          title={e.useId ? t('Drag onto a floor to assign the use') : undefined}
        >
          {#if e.image}
            <img class="sym" src={e.image} alt="" />
          {:else if e.shape === 'line'}
            <span class="swatch line" style:--c={e.color} aria-hidden="true"></span>
          {:else if e.shape === 'dash'}
            <span class="swatch line dash" style:--c={e.color} aria-hidden="true"></span>
          {:else if e.shape === 'point'}
            <span class="swatch-point" aria-hidden="true"><span style:background={e.color}></span></span>
          {:else if e.shape === 'hatch'}
            <!-- schraffierte Fläche als Vektormuster (Dok. 56 §2): Streifen in der Farbe des Dienstes, Rand wie gezeichnet -->
            <span class="swatch" style:--o={e.outline ?? e.color} aria-hidden="true"><span class="hatch" style:--c={e.color} style:opacity={e.opacity ?? 1}></span></span>
          {:else}
            <span class="swatch" style:--o={e.outline ?? palA('graphite100', 0.18)} aria-hidden="true"><span style:background={e.color} style:opacity={e.opacity ?? 1}></span></span>
          {/if}
          <span class="entry">{e.label}</span>
          {#if e.detail}<span class="detail hk-num">{e.detail}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#each legend.images as img, i (i)}
    <!-- Legendenbild des Dienstes: dunkle Schrift auf hellem Grund, deshalb immer auf Weiß. Breite Bilder (über 300 px) bleiben in
         Originalgröße lesbar und lassen sich seitlich verschieben, statt auf Panelbreite zu schrumpfen -->
    <div class="pic-box"><img class="pic" class:wide={img.width > WIDE_PX} src={img.src} width={img.width} height={img.height} alt={legend.title ?? legend.name} loading="lazy" /></div>
  {/each}
  {#if legend.note}<p class="note">{legend.note}</p>{/if}
</div>

<style>
  .legend {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .name {
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    color: var(--ui-text-2);
  }
  .entries {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .entries li.drag {
    cursor: grab;
    border-radius: 4px;
  }
  @media (hover: hover) and (pointer: fine) {
    .entries li.drag:hover {
      background: var(--hover);
    }
  }
  .entries li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .swatch {
    flex: none;
    width: 16px;
    height: 10px;
    border-radius: var(--r-balken);
    border: 1px solid var(--o);
    overflow: hidden;
    background: var(--white, var(--white));
  }
  .swatch > span {
    display: block;
    width: 100%;
    height: 100%;
  }
  .swatch.line {
    height: 0;
    border: 0;
    border-top: 2px solid var(--c);
    border-radius: 0;
    background: none;
  }
  .swatch.line.dash {
    border-top-style: dashed;
  }
  .swatch-point {
    flex: none;
    width: 16px;
    height: 10px;
    display: grid;
    place-items: center;
  }
  .swatch-point > span {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }
  .hatch {
    background: repeating-linear-gradient(135deg, var(--c) 0 1.5px, transparent 1.5px 4px) !important;
  }
  .sym {
    flex: none;
    width: 16px;
    height: 16px;
    object-fit: contain;
    background: var(--white, var(--white));
    border-radius: var(--r-balken);
  }
  .entry {
    color: var(--ui-text);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .detail {
    margin-left: auto;
    padding-left: 8px;
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    color: var(--tinte);
    white-space: nowrap;
  }
  .pic-box {
    max-width: 100%;
    overflow-x: auto;
    align-self: flex-start;
    background: var(--white, var(--white));
    border: 1px solid var(--ui-line);
    border-radius: var(--r-kasten);
  }
  .pic {
    display: block;
    max-width: 100%;
    height: auto;
  }
  .pic.wide {
    max-width: none;
  }
  .note {
    margin: 0;
    color: var(--ui-text-2);
    line-height: var(--p-zeile-klein);
  }
  .compact {
    gap: 4px;
  }
  .compact .entries {
    gap: 2px;
  }
</style>
