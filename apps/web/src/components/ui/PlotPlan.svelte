<script lang="ts">
  // Genordeter Lageplan eines Grundstücks als Zeichnung (Redesign Stufe 3, nach dem Lovable-Mockup):
  // Papier, darunter optional die graue Karte als leiser Kontext, darauf Grenze in Graphit mit Grenzpunkten und Nordpfeil.
  // Rechnet die GeoJSON-Geometrie lokal in Meter um (gleichabständig, für ein Flurstück genau genug).
  interface Props {
    geometry?: { type?: string; coordinates?: unknown };
    /** leiser Kartenhintergrund (Bild-URL), nur ohne Grenzgeometrie */
    map?: string | null;
    /** Grenzpunkte zeichnen */
    points?: boolean;
    /** Nordpfeil (in kleinen Vorschaubildern aus: dort würde er angeschnitten) */
    nord?: boolean;
    /** Seitenverhältnis der Fläche (Breite/Höhe): das Grundstück wird darin gerahmt statt angeschnitten */
    aspect?: number;
  }
  let { geometry, map = null, points = true, nord = true, aspect = 4 / 3 }: Props = $props();
  const H = 300;
  const W = $derived(Math.round(H * Math.max(0.5, Math.min(4, aspect))));

  type Ring = [number, number][];
  const rings = $derived.by<Ring[]>(() => {
    const g = geometry;
    if (!g?.coordinates) return [];
    if (g.type === 'Polygon') return [(g.coordinates as Ring[])[0]];
    if (g.type === 'MultiPolygon') return (g.coordinates as Ring[][]).map((p) => p[0]);
    return [];
  });

  const shapes = $derived.by(() => {
    const all = rings.flat();
    if (!all.length) return [] as { d: string; pts: [number, number][] }[];
    const lat0 = all.reduce((s, p) => s + p[1], 0) / all.length;
    const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
    const ky = 110540;
    const local = rings.map((r) => r.map(([x, y]) => [x * kx, -y * ky] as [number, number]));
    const xs = local.flat().map((p) => p[0]);
    const ys = local.flat().map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const s = Math.min((W * 0.56) / Math.max(maxX - minX, 1), (H * 0.56) / Math.max(maxY - minY, 1));
    const ox = W / 2 - ((minX + maxX) / 2) * s;
    const oy = H / 2 - ((minY + maxY) / 2) * s;
    return local.map((r) => {
      const pts = r.map(([x, y]) => [x * s + ox, y * s + oy] as [number, number]);
      const open = pts.length > 1 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1] ? pts.slice(0, -1) : pts;
      return { d: 'M' + open.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z', pts: open };
    });
  });
</script>

<svg class="plotplan" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><pattern id="pp-raster" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" class="raster" /></pattern></defs>
  <rect width={W} height={H} class="papier" />
  {#if shapes.length || !map}<rect width={W} height={H} fill="url(#pp-raster)" />{/if}
  {#if map && !shapes.length}<image href={map} x="0" y="0" width={W} height={H} preserveAspectRatio="xMidYMid slice" class="karte" />{/if}
  {#each shapes as s, i (i)}
    <path d={s.d} class="grenze" />
    {#if points}{#each s.pts as p, j (j)}<circle cx={p[0]} cy={p[1]} r="2.6" class="punkt" />{/each}{/if}
  {/each}
  {#if nord}
    <g class="nord" transform="translate({W - 22} 18)">
      <path d="M0 0 5 13 0 10 -5 13Z" />
      <text x="0" y="24" text-anchor="middle">N</text>
    </g>
  {/if}
</svg>

<style>
  .plotplan { display: block; width: 100%; height: 100%; }
  .papier { fill: var(--paper); }
  .karte { opacity: 0.7; filter: grayscale(1); }
  .raster { stroke: var(--hairline); stroke-width: 0.6; }
  .grenze { fill: var(--grundstueck-flaeche); fill-opacity: 0.6; stroke: var(--grundstueck); stroke-width: 1.4; vector-effect: non-scaling-stroke; stroke-linejoin: miter; }
  .punkt { fill: var(--white); stroke: var(--grundstueck); stroke-width: 1.2; }
  .nord path { fill: var(--ink); }
  .nord text { font: var(--p-gewicht-betont) 8px var(--font-family-mono); fill: var(--ink-60); }
</style>
