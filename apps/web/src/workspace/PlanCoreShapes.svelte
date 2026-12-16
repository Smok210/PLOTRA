<script lang="ts">
  // Kernzeichnung des Grundrissgenerators (Treppe, Podest, Aufzug, Schacht, Kerntüren, Beschriftung) – im Regelgeschoss
  // (DetailedPlanLayer) und im Erdgeschoss (GroundFloorSheet) dieselbe Darstellung (Nutzer 08.12.2026).
  import { PAL } from '../lib/palette.gen';
  import type { FpDraw, PtM } from '../lib/workspace/floorPlanDto';

  interface Props {
    shapes: readonly FpDraw[];
    tf: (x: number, y: number) => [number, number];
    /** Schriftgröße in Planeinheiten */
    fs: number;
    labels: boolean;
  }
  let { shapes, tf, fs, labels }: Props = $props();

  /** Füllung der Kernflächen: Treppenhaus/Kern Graphite 10 %, Schächte Fog 10 %, Öffnungen weiß (26.11.: heller) */
  const CORE_FILL: Record<string, string> = { coreBase: PAL.graphite10, core: PAL.graphite10, escape: PAL.graphite10, gap: PAL.white, shaft: PAL.fog10, coreWall: PAL.graphite100 };
  const P = (p: PtM) => tf(p.x, p.y);
  const d = (ring: readonly PtM[]) => ring.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ') + 'Z';
  const line = (pts: readonly PtM[]) => pts.map((p, i) => { const [X, Y] = P(p); return `${i ? 'L' : 'M'}${X.toFixed(3)} ${Y.toFixed(3)}`; }).join(' ');
</script>

{#each shapes as x, i (i)}
  {#if x.k === 'text'}
    {#if labels && x.t}{@const q = P(x.p[0])}<text x={q[0]} y={q[1]} font-size={fs * 0.42} text-anchor="middle" fill={PAL.graphite100} pointer-events="none">{x.t.split('\n')[0]}</text>{/if}
  {:else if x.k === 'poly'}
    <path d={d(x.p)} fill={CORE_FILL[x.s] ?? PAL.white} stroke={x.s === 'gap' || x.s === 'coreBase' ? 'none' : PAL.graphite100} stroke-width="0.6" vector-effect="non-scaling-stroke" />
  {:else}
    <path d={line(x.p)} fill="none" stroke={PAL.graphite100} stroke-width="0.45" vector-effect="non-scaling-stroke" />
  {/if}
{/each}
