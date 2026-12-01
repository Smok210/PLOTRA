<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Grundriss eines Geschosses als ruhende Zeichnung (Layout-Blätter, Druck). Gleiche Zeichensprache wie das
  // Plan-Blatt (PlanSheet): Umriss, Wohnungen in Typfarbe, Raumzonen, Kerne schraffiert, Maßstab, Nordpfeil.
  import { extractFloor, labelPoint, roomSchema, type Ring } from '../lib/workspace/floorPlan';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { formatNumber } from '../lib/util/math';
  import { roomLabelBaselines, roomLabelLayout } from '../lib/workspace/planRoomLabel';
  import { rotationToRad } from '../lib/util/geo';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    building: BuildingObject;
    floor: number;
    /** unit type order for the colours */
    order: string[];
    rooms?: boolean;
    title?: string;
  }
  let { building, floor, order, rooms = true, title }: Props = $props();

  const fp = $derived(extractFloor(building, floor));
  const zoned = $derived(fp ? fp.units.map((u) => ({ u, s: rooms ? roomSchema(u, fp) : null })) : []);
  // north-up, an outline edge horizontal (planOrientation.ts)
  const ang = $derived(building ? sheetAngle(fp?.outline[0] ?? fp?.units[0]?.ring, building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  /** Grundfläche einer Wohnung exakt wie im 3D-Modell (Dreiecke der Unterseite, ein Pfad) */
  const tp = (tris: [number, number][][]) => tris.map((tr) => d(tr)).join(' ');
  const rp = (rings: Ring[]) => rings.map((r) => d(r)).join(' ');
  const centroid = (r: Ring): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      const f = x0 * y1 - x1 * y0;
      a += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    return a ? rot(cx / (3 * a), cy / (3 * a)) : rot(r[0][0], r[0][1]);
  };
  const span = (r: Ring): [number, number, number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = rot(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [minX, minY, maxX, maxY];
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of [...(fp?.outline ?? []), ...(fp?.units.map((u) => u.ring) ?? []), ...(fp?.cores ?? [])]) {
      const [a, b, c, e] = span(r);
      minX = Math.min(minX, a); minY = Math.min(minY, b); maxX = Math.max(maxX, c); maxY = Math.max(maxY, e);
    }
    return { minX, minY, maxX, maxY };
  });
  const pad = $derived(Math.max(box.maxX - box.minX, box.maxY - box.minY) * 0.04 + 1.2);
  const vb = $derived(`${box.minX - pad} ${box.minY - pad} ${box.maxX - box.minX + 2 * pad} ${box.maxY - box.minY + 2 * pad + 3.4}`);
  const fs = $derived(Math.max(0.5, Math.min(1.15, (box.maxX - box.minX) / 40)));
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [a, b, c, e] = span(r);
    return text.length * size * 0.54 + size * 0.6 <= c - a && lines * size * 1.3 <= e - b;
  };
  const WET = new Set(['bath', 'wc']);
  const north = $derived.by(() => {
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });
  const uid = $props.id();
</script>

{#if fp}
  <svg class="fig" viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title ?? t('Floor plan')} font-family="Geist Variable, Geist, Helvetica, Arial, sans-serif">
    <defs>
      <pattern id="hatch-{uid}" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="0.6" height="0.6" fill={PAL.fog50} />
        <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite50} stroke-width="0.12" />
      </pattern>
    </defs>
    <path d={rp(fp.outline)} fill={PAL.white} fill-rule="evenodd" stroke={PAL.graphite100} stroke-width="0.12" stroke-linejoin="round" />
    {#each zoned as { u, s } (u.key)}
      <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={PAL.white} stroke="none" />
      <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={unitTypeColor(u.type, order)} fill-opacity="1" stroke="none" />
      <path d={rp(u.rings)} fill="none" stroke={PAL.graphite100} stroke-width="0.07" stroke-linejoin="round" />
      {#if s}
        {#each s.rooms as rm, k (k)}
          {@const c = centroid(rm.ring)}
          {@const area = `${formatNumber(rm.area, 1)} m²`}
          <path d={d(rm.ring)} fill={WET.has(rm.kind) ? PAL.frost50 : 'none'} fill-opacity="0.9" stroke={PAL.graphite75} stroke-width="0.08" />
          {@const lay = roomLabelLayout(t(rm.label), undefined, area, (text, size, lines) => fits(text, size, rm.ring, lines), { name: fs * 0.72, area: fs * 0.62 })}
          {#if lay}
            {@const y = roomLabelBaselines(lay)}
            {#each lay.lines as ln, j (j)}
              <text x={c[0]} y={c[1] + y.names[j]} font-size={lay.size} text-anchor="middle" fill={PAL.graphite100}>{ln}</text>
            {/each}
            <text x={c[0]} y={c[1] + y.area} font-size={lay.areaSize} text-anchor="middle" fill={PAL.graphite75}>{area}</text>
          {/if}
        {/each}
      {:else}
        {@const c = rot(...labelPoint(u.ring))}
        <text x={c[0]} y={c[1]} font-size={fs * 0.85} text-anchor="middle" fill={PAL.graphite100} font-weight="600">{t(u.type)}</text>
        <text x={c[0]} y={c[1] + fs * 1.05} font-size={fs * 0.7} text-anchor="middle" fill={PAL.graphite75}>{formatNumber(u.nia, 0)} m²</text>
      {/if}
    {/each}
    {#each fp.galleries ?? [] as r, i (i)}
      <path d={d(r)} fill={PAL.fog25} stroke={PAL.graphite100} stroke-width="0.08" />
    {/each}
    {#each fp.cores as r, i (i)}
      <path d={d(r)} fill="url(#hatch-{uid})" stroke={PAL.graphite100} stroke-width="0.16" />
    {/each}
    <g transform="translate({box.minX} {box.maxY + 1.8})">
      <rect width="5" height="0.35" fill={PAL.graphite100} />
      <rect x="5" width="5" height="0.35" fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.08" />
      <text x="0" y="1.5" font-size={fs * 0.7} fill={PAL.graphite75}>0</text>
      <text x="10" y="1.5" font-size={fs * 0.7} fill={PAL.graphite75} text-anchor="middle">10 m</text>
    </g>
    <g transform="translate({box.maxX - 1.2} {box.maxY + 2.6}) rotate({north}) scale(0.11)" stroke={PAL.graphite100} stroke-width="1.4" stroke-linejoin="round">
      <path d="M0 -9 5.5 7 0 3.6 -5.5 7Z" fill={PAL.white} />
      <path d="M0 -9 0 3.6 -5.5 7Z" fill={PAL.graphite100} />
    </g>
  </svg>
{/if}

<style>
  .fig {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
