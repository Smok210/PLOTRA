<script lang="ts">
  // Raum ziehen (tauschen bzw. versetzen, planRoomDrag.ts): angebotene Lagen gestrichelt, die beim Loslassen gewählte hervorgehoben,
  // mit Fläche bzw. Ziel des Tauschs. Koordinaten gebäudelokal; `tf` bildet sie aufs Blatt ab wie im übrigen PlanSheet. Fängt keine Klicks.
  import type { RoomDragShape } from '../lib/workspace/planRoomDrag';
  interface Props {
    shapes: RoomDragShape[];
    tf: (x: number, y: number) => [number, number];
    /** Schriftgröße in Planeinheiten */
    fs: number;
  }
  let { shapes, tf, fs }: Props = $props();

  const shown = $derived(
    shapes.map((s) => {
      const pts = s.ring.map((p) => tf(p.x, p.y));
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${y.toFixed(3)}`).join(' ') + 'Z';
      const cx = pts.reduce((a, p) => a + p[0], 0) / (pts.length || 1), cy = pts.reduce((a, p) => a + p[1], 0) / (pts.length || 1);
      return { ...s, d, cx, cy };
    })
  );
</script>

<g class="room-drag" pointer-events="none" aria-hidden="true">
  {#each shown as s, i (i)}
    <path d={s.d} class={s.kind} class:active={s.active} class:conflict={!!s.conflict} />
  {/each}
  {#each shown as s, i (i)}
    {#if s.label && (s.active || s.kind === 'move')}
      <text x={s.cx} y={s.cy} dy="0.35em" font-size={fs * (s.active ? 0.6 : 0.45)} text-anchor="middle" class:active={s.active} class:conflict={!!s.conflict}>{s.label}</text>
    {/if}
    <!-- Konfliktlage unter dem Zeiger: Begründung unter der Fläche -->
    {#if s.active && s.conflict}
      <text x={s.cx} y={s.cy} dy="1.6em" font-size={fs * 0.45} text-anchor="middle" class="conflict note">{s.conflict}</text>
    {/if}
  {/each}
</g>

<style>
  .room-drag path {
    fill: none;
    stroke: var(--ui-select);
    stroke-width: 1;
    stroke-dasharray: 4 3;
    vector-effect: non-scaling-stroke;
  }
  .room-drag path.source {
    fill: var(--ui-select);
    fill-opacity: 0.08;
    stroke-dasharray: none;
    stroke-opacity: 0.5;
  }
  /* der Raum am Zeiger: läuft als Fläche mit, eingerastet wird an der gestrichelten Lage */
  .room-drag path.ghost {
    fill: var(--ui-select);
    fill-opacity: 0.14;
    stroke-dasharray: none;
    stroke-opacity: 0.8;
  }
  .room-drag path.active {
    fill: var(--ui-select);
    fill-opacity: 0.22;
    stroke-width: 2;
  }
  .room-drag text {
    fill: var(--ui-select);
    font-weight: var(--p-gewicht-betont);
    paint-order: stroke;
    stroke: var(--white);
    stroke-width: 3px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    opacity: 0.75;
  }
  .room-drag path.conflict {
    stroke: var(--ui-warn);
  }
  .room-drag path.conflict.active {
    fill: var(--ui-warn-soft);
    fill-opacity: 0.6;
  }
  .room-drag text.conflict {
    fill: var(--ui-warn-text);
  }
  .room-drag text.active {
    font-weight: var(--p-gewicht-betont);
    opacity: 1;
  }
</style>
