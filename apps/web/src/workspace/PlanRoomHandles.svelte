<script lang="ts">
  // Raum bearbeiten (Nutzer 27.11.2026): Griffe des gewählten Raums. Ecken ziehen verzerrt den Raum (Knoten verschieben, trapezförmig),
  // Wandmitten verschieben die Wand parallel (Nachbarwände schieben sich mit, wo der Platz nicht reicht), die Mitte verschiebt den
  // ganzen Raum. Koordinaten gebäudelokal, `tf` aufs Blatt; Größen in Bildschirmpixeln über `px`.
  import type { PtM } from '../lib/workspace/floorPlanDto';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    blockIndex: number;
    corners: readonly { at: PtM; movable: boolean }[];
    edges: readonly { at: PtM; wallId: string; angle: number }[];
    centre: PtM | null;
    tf: (x: number, y: number) => [number, number];
    px: number;
  }
  let { blockIndex, corners, edges, centre, tf, px }: Props = $props();
  const P = (p: PtM) => tf(p.x, p.y);
</script>

<g class="room-handles">
  {#each edges as e (e.wallId + ':' + e.at.x + ':' + e.at.y)}
    {@const m = P(e.at)}
    <rect class="grip edge" data-fp={e.wallId} data-fp-kind="wall" data-block={blockIndex} x={m[0] - px * 9} y={m[1] - px * 3} width={px * 18} height={px * 6} rx={px * 3} transform="rotate({e.angle} {m[0]} {m[1]})"><title>{t('Drag to move the wall in parallel; neighbouring walls move along where there is not enough space')}</title></rect>
  {/each}
  {#each corners as c, i (i)}
    {@const q = P(c.at)}
    {#if c.movable}
      <circle class="grip" data-fp-corner={i} cx={q[0]} cy={q[1]} r={px * 5.5} role="button" aria-label={t('Drag the corner to distort the room')}><title>{t('Drag the corner to distort the room')}</title></circle>
    {:else}
      <circle class="grip fixed" cx={q[0]} cy={q[1]} r={px * 4} pointer-events="none" />
    {/if}
  {/each}
  {#if centre}
    {@const c = P(centre)}
    <g class="grip centre" data-fp-roomc="1" role="button" aria-label={t('Drag to move the whole room')}>
      <title>{t('Drag to move the whole room')}</title>
      <circle cx={c[0]} cy={c[1]} r={px * 9} />
      <path d="M{c[0] - px * 5} {c[1]}H{c[0] + px * 5}M{c[0]} {c[1] - px * 5}V{c[1] + px * 5}" />
    </g>
  {/if}
</g>

<style>
  .grip {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    cursor: move;
  }
  @media (hover: hover) and (pointer: fine) {
  .grip:hover,
.grip.centre:hover circle {
    fill: var(--frost-50);
  }
}
  .grip.edge {
    cursor: grab;
  }
  .grip.fixed {
    fill: var(--linie);
    stroke: var(--tinte-2);
    cursor: default;
  }
  .grip.centre {
    stroke: none;
  }
  .grip.centre circle {
    fill: var(--white);
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .grip.centre path {
    fill: none;
    stroke: var(--ui-select);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
</style>
