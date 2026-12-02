<script lang="ts">
  // Messwerkzeug (Nutzer-ToDo 13.11.2026): Strecke im Viewport messen – Klick auf den Anfangs-, Klick auf den Endpunkt,
  // Länge in m mit zwei Nachkommastellen. Beide Punkte rasten an Ecken/Kanten ein (wie Verschieben/Drehen, Alt: frei).
  // Esc bricht die laufende Messung ab; die fertigen Messungen bleiben sichtbar, bis das Werkzeug verlassen wird.
  // Gekapselt: eigene Zeiger-Listener am Viewport-Container, Zeichnung als SVG über der Szene (keine Szenen-Objekte).
  import { onDestroy, onMount } from 'svelte';
  import type { SceneView } from '../lib/scene/SceneView';
  import type { SnapGeometry } from '../lib/scene/drawTool';
  import { snapDraggedCorner } from '../lib/scene/snap';
  import { measureLength } from '../lib/scene/numericEntry';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';
  import type { Point2 } from '../lib/types';

  interface Props {
    host: HTMLElement;
    view: SceneView;
    snapGeometry: () => SnapGeometry;
  }
  let { host, view, snapGeometry }: Props = $props();

  type Seg = { a: Point2; b: Point2 };
  let done = $state<Seg[]>([]);
  let start = $state<Point2 | null>(null);
  let cursor = $state<{ p: Point2; snapped: boolean } | null>(null);
  /** zählt jedes Bild hoch: Bildschirmlage neu berechnen, wenn die Kamera sich bewegt */
  let frame = $state(0);
  let raf = 0;
  let down: { x: number; y: number } | null = null;

  function point(e: PointerEvent): { p: Point2; snapped: boolean } | null {
    const raw = view.groundPoint(e.clientX, e.clientY);
    if (!raw) return null;
    if (e.altKey) return { p: raw, snapped: false };
    const px = (q: Point2) => {
      const s = view.toScreen(q);
      return Math.hypot(s.x - e.clientX, s.y - e.clientY);
    };
    const s = snapDraggedCorner(raw, px, snapGeometry(), []);
    return { p: s.p, snapped: s.kind !== null };
  }

  const onDown = (e: PointerEvent) => (down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null);
  const onMove = (e: PointerEvent) => {
    if (e.buttons) return; // Kamera wird gezogen
    cursor = point(e);
  };
  const onUp = (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const q = point(e);
    if (!q) return;
    cursor = q;
    if (!start) start = q.p;
    else {
      if (measureLength(start, q.p) > 0) done = [...done, { a: start, b: q.p }];
      start = null;
    }
  };
  const onLeave = () => (cursor = null);

  onMount(() => {
    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerup', onUp);
    host.addEventListener('pointerleave', onLeave);
    const tick = () => {
      frame++;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  onDestroy(() => {
    cancelAnimationFrame(raf);
    host.removeEventListener('pointerdown', onDown);
    host.removeEventListener('pointermove', onMove);
    host.removeEventListener('pointerup', onUp);
    host.removeEventListener('pointerleave', onLeave);
  });

  /** Esc: laufende Messung abbrechen (true = erledigt); ohne laufende Messung verlässt der Workspace das Werkzeug */
  export function keydown(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' && start) {
      start = null;
      return true;
    }
    return false;
  }

  const len = (s: Seg) => `${formatNumber(measureLength(s.a, s.b), 2)} m`;
  // Bildschirmlage relativ zum Container (toScreen liefert Fensterkoordinaten)
  const shapes = $derived.by(() => {
    void frame;
    const r = host.getBoundingClientRect();
    const sc = (p: Point2) => {
      const s = view.toScreen(p);
      return { x: s.x - r.left, y: s.y - r.top };
    };
    const segs = [...done.map((s) => ({ s, live: false })), ...(start && cursor ? [{ s: { a: start, b: cursor.p }, live: true }] : [])];
    return {
      segs: segs.map(({ s, live }) => {
        const a = sc(s.a);
        const b = sc(s.b);
        return { a, b, m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, text: len(s), live };
      }),
      start: start ? sc(start) : null,
      cursor: cursor ? { ...sc(cursor.p), snapped: cursor.snapped } : null
    };
  });
</script>

<svg class="measure" aria-hidden="true">
  {#each shapes.segs as s, i (i)}
    <line class="halo" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
    <line class="seg" class:live={s.live} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
    <circle class="end" cx={s.a.x} cy={s.a.y} r="4" />
    {#if !s.live}<circle class="end" cx={s.b.x} cy={s.b.y} r="4" />{/if}
  {/each}
  {#if shapes.start}<circle class="end" cx={shapes.start.x} cy={shapes.start.y} r="4" />{/if}
  {#if shapes.cursor}
    {#if shapes.cursor.snapped}
      <rect class="snap" x={shapes.cursor.x - 5} y={shapes.cursor.y - 5} width="10" height="10" />
    {:else}
      <circle class="snap" cx={shapes.cursor.x} cy={shapes.cursor.y} r="4" />
    {/if}
  {/if}
</svg>
{#each shapes.segs as s, i (i)}
  <div class="len hk-num" class:live={s.live} style:left="{s.m.x}px" style:top="{s.m.y}px">{s.text}</div>
{/each}
<div class="measure-hint" role="status" aria-live="polite">
  {start ? t('Measure: click the end point (Alt: no snapping, Esc: cancel)') : t('Measure: click the start point, e.g. a corner')}
</div>

<style>
  /* Website-Sprache (18.11.2026): Messlinie violett (Handlung), Endpunkte als Ringgriffe (weiß, violetter Ring),
     Länge als Wertmarke (Violett, weiße Geist Mono Variable 11,5, Radius 4), Hinweis als Schwebepanel. */
  .measure {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 5;
    pointer-events: none;
    overflow: hidden;
  }
  .halo {
    stroke: var(--white);
    stroke-width: 4;
    stroke-linecap: round;
  }
  .seg {
    stroke: var(--v-500);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  .seg.live {
    stroke-dasharray: 5 4;
  }
  .end {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 2;
  }
  .snap {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 1.5;
  }
  .len {
    position: absolute;
    z-index: 6;
    transform: translate(-50%, -50%);
    pointer-events: none;
    padding: 2px 6px;
    border-radius: var(--r-marke);
    background: var(--v-500);
    color: var(--white);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .len.live {
    background: var(--v-400);
  }
  .measure-hint {
    position: absolute;
    left: calc(50% + var(--ws-left, 0px) / 2);
    top: var(--ws-gap, 12px);
    transform: translateX(-50%);
    z-index: 6;
    background: var(--white);
    color: var(--tinte);
    font-size: var(--fs-ui);
    padding: 12px 12px;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    pointer-events: none;
    white-space: nowrap;
  }
</style>
