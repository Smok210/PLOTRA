<script lang="ts" module>
  /** Bildausschnitt: Mittelpunkt (0–1 je Achse) und Zoom (1 = ganzes Bild, bis 4) */
  export interface Crop {
    x: number;
    y: number;
    z: number;
  }
  export const FULL_CROP: Crop = { x: 0.5, y: 0.5, z: 1 };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  /** Ausschnitt in gültigen Grenzen (gespeicherte Werte können fehlen oder alt sein) */
  export function cropOf(c: Partial<Crop> | null | undefined): Crop {
    return { x: clamp(c?.x ?? 0.5, 0, 1), y: clamp(c?.y ?? 0.5, 0, 1), z: clamp(c?.z ?? 1, 1, 4) };
  }
</script>

<script lang="ts">
  // Ausschnitt eines Bildes auf der Berichtsseite wählen (Nutzer 18.12.2026: Visualisierung und Besonnung): Ziehen verschiebt, Mausrad
  // zoomt, Doppelklick zeigt das ganze Bild. Der Ausschnitt ist reines CSS (object-position + scale) und wird so auch gedruckt.
  import { t } from '../lib/i18n/index.svelte';

  let {
    src,
    alt,
    crop,
    onchange,
    class: cls = ''
  }: {
    src: string;
    alt: string;
    crop: Crop;
    /** ohne: nur anzeigen */
    onchange?: (c: Crop) => void;
    class?: string;
  } = $props();

  const c = $derived(cropOf(crop));
  let box = $state<HTMLElement>();
  let drag: { px: number; py: number; c: Crop } | null = null;

  function down(e: PointerEvent) {
    if (!onchange || e.button !== 0) return;
    drag = { px: e.clientX, py: e.clientY, c };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (!drag || !box || !onchange) return;
    const r = box.getBoundingClientRect();
    // eine Bildbreite Weg verschiebt den Mittelpunkt um 1/z
    onchange(cropOf({ ...drag.c, x: drag.c.x - (e.clientX - drag.px) / (r.width * drag.c.z), y: drag.c.y - (e.clientY - drag.py) / (r.height * drag.c.z) }));
  }
  function up() {
    drag = null;
  }
  function wheel(e: WheelEvent) {
    if (!onchange) return;
    e.preventDefault();
    onchange(cropOf({ ...c, z: c.z * Math.exp(-e.deltaY * 0.0015) }));
  }
</script>

<div
  bind:this={box}
  class="crop {cls}"
  class:edit={!!onchange}
  role={onchange ? 'application' : undefined}
  title={onchange ? t('Drag to move the section, scroll to zoom, double-click for the whole image') : undefined}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onwheel={onchange ? wheel : undefined}
  ondblclick={() => onchange?.({ ...FULL_CROP })}
>
  <img {src} {alt} draggable="false" style:object-position="{c.x * 100}% {c.y * 100}%" style:transform-origin="{c.x * 100}% {c.y * 100}%" style:transform={c.z > 1 ? `scale(${c.z})` : undefined} />
</div>

<style>
  .crop {
    position: relative;
    overflow: hidden;
  }
  .crop img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    user-select: none;
  }
  .edit {
    cursor: grab;
    touch-action: none;
  }
  .edit:active {
    cursor: grabbing;
  }
  @media print {
    .edit {
      cursor: auto;
    }
  }
</style>
