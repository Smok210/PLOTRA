<script lang="ts" module>
  /** rooms of a unit type name: „Studio“ = 1, „2-bed“ = 3 (bedrooms + living room); 0 = unknown */
  export function unitRooms(name: string | null | undefined): number {
    if (!name) return 0;
    if (/studio/i.test(name)) return 1;
    const m = /^(\d+)\s*-?\s*bed/i.exec(name);
    return m ? Math.min(5, Number(m[1]) + 1) : 0;
  }
</script>

<script lang="ts">
  // Lebende Piktogramme (Lauf 2, 2026-11-10): kleine Schemata im 24er-Raster, die den eingestellten Wert zeigen –
  // Dachneigung, Geländeneigung, Wohnungsgröße, Stellplatzwinkel, Überbauung, Höhenakzent, Abstandsfläche, Geschosse, Kamerawinkel.
  // Gleiche Strichstärke wie Icon.svelte (1,5 Bildschirmpixel, skaliert nicht mit der Größe); die betonte Größe ist voll
  // gezeichnet, Hilfslinien treten nur über die Deckkraft zurück, nicht über die Strichstärke.
  type Kind = 'pitch' | 'slope' | 'unit' | 'spot' | 'coverage' | 'skyline' | 'setback' | 'floors' | 'tilt';
  interface Props {
    kind: Kind;
    /** the value shown: degrees (pitch, spot, tilt), percent (slope), 0…1 (coverage, skyline), factor (setback), count (unit rooms, floors) */
    value?: number;
    /** pitch: roof type */
    roof?: 'gable' | 'truncatedGable' | 'monopitch' | 'flat';
    /** unit: fill colour of the type */
    color?: string;
    size?: number;
    strokeWidth?: number;
    title?: string;
    class?: string;
  }
  let { kind, value = 0, roof = 'gable', color, size = 20, strokeWidth = 1.5, title, class: cls = '' }: Props = $props();

  const f = (n: number) => n.toFixed(2);
  const rad = (deg: number) => (deg * Math.PI) / 180;

  const pitch = $derived.by(() => {
    const a = rad(Math.max(0, Math.min(75, value)));
    if (roof === 'flat') return { roof: 'M6 13H18', arc: '' };
    if (roof === 'monopitch') {
      const h = Math.min(10, 12 * Math.tan(a));
      const r = 4.5;
      return { roof: `M6 13 18 ${f(13 - h)}V13`, arc: `M${f(6 + r)} 13A${r} ${r} 0 0 0 ${f(6 + r * Math.cos(Math.atan2(h, 12)))} ${f(13 - r * Math.sin(Math.atan2(h, 12)))}` };
    }
    const h = Math.min(10.4, 6 * Math.tan(a));
    const r = 3.6;
    const aa = Math.atan2(h, 6);
    const arc = `M${f(6 + r)} 13A${r} ${r} 0 0 0 ${f(6 + r * Math.cos(aa))} ${f(13 - r * Math.sin(aa))}`;
    if (roof === 'truncatedGable') {
      const cut = 0.62;
      return { roof: `M6 13 ${f(6 + 6 * cut)} ${f(13 - h * cut)}H${f(18 - 6 * cut)}L18 13`, arc };
    }
    return { roof: `M6 13 12 ${f(13 - h)} 18 13`, arc };
  });

  /** terrain rises to the right, 1.5× exaggerated so that 5 % is still visible */
  const slopeRise = $derived(Math.min(12, (Math.max(0, value) / 100) * 18 * 1.5));

  const unitLines = $derived(
    value >= 5 ? 'M3 12h18M9 5v7M15 5v7M12 12v7' : value === 4 ? 'M12 5v14M3 12h18' : value === 3 ? 'M12 5v14M12 12h9' : value === 2 ? 'M12 5v14' : ''
  );

  const spot = $derived.by(() => {
    const deg = Math.max(0, Math.min(90, value));
    if (deg < 10) return 'M3 12h18M3 12v7M9 12v7M15 12v7M21 12v7';
    const dx = 10 / Math.tan(rad(deg));
    const gap = 4.6;
    const x0 = 12 - (3 * gap + dx) / 2;
    let p = '';
    for (let i = 0; i < 4; i++) p += `M${f(x0 + i * gap)} 18 ${f(x0 + i * gap + dx)} 8`;
    return p;
  });

  const coverage = $derived.by(() => {
    const v = Math.max(0, Math.min(1, value));
    const w = 5 + 12 * v;
    const h = 15 - 9.5 * v;
    return { x: 12 - w / 2, y: 20 - h, w, h };
  });

  const skyline = $derived.by(() => {
    const v = Math.max(0, Math.min(1, value));
    const low = 8 - 2.5 * v;
    const high = 8 + 8.5 * v;
    return [4, 9, 14, 19].map((x, i) => ({ x: x - 1.6, h: i === 2 ? high : low }));
  });

  /** wall of height H = 13, depth of the setback area = factor × H on the ground */
  const setbackDepth = $derived(Math.min(13.5, Math.max(0.1, value) * 13));

  const floorLines = $derived.by(() => {
    const n = Math.max(1, Math.min(8, Math.round(value)));
    const top = 20 - Math.min(16, n * 3.2);
    const step = (20 - top) / n;
    let p = '';
    for (let i = 1; i < n; i++) p += `M7 ${f(20 - i * step)}h10`;
    return { top, p };
  });

  const tilt = $derived.by(() => {
    const d = rad(Math.max(0, Math.min(85, value)));
    const tx = 16, ty = 19;
    const px = tx - 13 * Math.sin(d), py = ty - 13 * Math.cos(d);
    // arrow head at the ground
    const a1 = d + 0.45, a2 = d - 0.45;
    return { line: `M${f(px)} ${f(py)} ${tx} ${ty}`, head: `M${f(tx - 4 * Math.sin(a1))} ${f(ty - 4 * Math.cos(a1))} ${tx} ${ty} ${f(tx - 4 * Math.sin(a2))} ${f(ty - 4 * Math.cos(a2))}`, px, py };
  });
</script>

<svg
  class="glyph {cls}"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={strokeWidth}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden={title ? undefined : 'true'}
  role={title ? 'img' : undefined}
>
  {#if title}<title>{title}</title>{/if}
  {#if kind === 'pitch'}
    <path class="aid" d="M3 20h18M6 20v-7M18 20v-7" />
    <path d={pitch.roof} />
    {#if pitch.arc}<path class="aid" d={pitch.arc} />{/if}
  {:else if kind === 'slope'}
    <path class="aid" d="M3 19h18" stroke-dasharray="2.2 2.2" />
    <path d="M3 19 21 {f(19 - slopeRise)}" />
    <path class="aid" d="M21 {f(19 - slopeRise)}V19" />
    {#if slopeRise > 2.5}<path class="aid" d="M{f(3 + 6)} 19A6 6 0 0 0 {f(3 + 6 * Math.cos(Math.atan2(slopeRise, 18)))} {f(19 - 6 * Math.sin(Math.atan2(slopeRise, 18)))}" />{/if}
  {:else if kind === 'unit'}
    <rect x="3" y="5" width="18" height="14" rx="1.5" fill={color ?? 'none'} fill-opacity={color ? 0.55 : 0} />
    {#if unitLines}<path d={unitLines} />{/if}
    {#if !value}<path class="aid" d="M3.5 18.5 20.5 5.5" />{/if}
  {:else if kind === 'spot'}
    <path class="aid" d="M2.5 21h19" />
    <path d={spot} />
  {:else if kind === 'coverage'}
    <path class="aid" d="M2.5 20h19" />
    <rect x={f(coverage.x)} y={f(coverage.y)} width={f(coverage.w)} height={f(coverage.h)} rx="0.8" />
  {:else if kind === 'skyline'}
    <path class="aid" d="M2 20h20" />
    {#each skyline as b, i (i)}
      <rect class={i === 2 ? '' : 'aid'} x={f(b.x)} y={f(20 - b.h)} width="3.2" height={f(b.h)} rx="0.6" />
    {/each}
  {:else if kind === 'setback'}
    <path class="aid" d="M2 20h20M3 20V7h5v13" />
    <path class="aid" d="M8 7 {f(8 + setbackDepth)} 20" stroke-dasharray="2.2 2.2" />
    <!-- Datengrafik: die Abstandstiefe ist der gezeigte Wert und darf als einzige Linie kräftiger sein (1,6 × Grundstrich) -->
    <path d="M8 20h{f(setbackDepth)}" stroke-width={strokeWidth * 1.6} />
  {:else if kind === 'floors'}
    <path class="aid" d="M4 20h16" />
    <path d="M7 20V{f(floorLines.top)}h10V20" />
    {#if floorLines.p}<path class="aid" d={floorLines.p} />{/if}
  {:else if kind === 'tilt'}
    <path class="aid" d="M3 19h18" />
    <path d={tilt.line} />
    <path d={tilt.head} />
    <circle cx={f(tilt.px)} cy={f(tilt.py)} r="1.6" fill="currentColor" stroke="none" />
  {/if}
</svg>

<style>
  .glyph {
    flex-shrink: 0;
    display: inline-block;
    vertical-align: middle;
    overflow: visible;
  }
  .glyph :global(*) {
    vector-effect: non-scaling-stroke;
  }
  .aid {
    opacity: 0.5;
  }
</style>
