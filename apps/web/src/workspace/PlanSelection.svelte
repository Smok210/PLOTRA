<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Auswahlrahmen im Grundrissblatt wie auf plotra.ai (`.gr-wahl`, `.s-griff`, Website-Sprache 18.11.2026):
  // violette Kante 1,5 px, 10 % Violett innen, weiße Ringgriffe mit violettem Ring an den Ecken und eine Wertmarke
  // (Violett, weiße Schrift, Radius 4) an der Oberkante links. Name in Geist, Zahl in Geist Mono Variable.
  // Koordinaten in Blatt-Einheiten; `px` = Blatt-Einheiten je Bildschirmpixel, damit Griffe und Marke gleich groß bleiben.
  interface Props {
    /** Umriss(e) im Blatt, erster Ring = Außenkante */
    rings: [number, number][][];
    /** Name vor dem Wert, z. B. „3-Zi.“ */
    name?: string;
    /** Wert, z. B. „78 m²“ */
    value?: string;
    px: number;
  }
  let { rings, name = '', value = '', px }: Props = $props();

  const path = $derived(rings.map((r) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(3)} ${y.toFixed(3)}`).join(' ') + 'Z').join(' '));
  const outer = $derived(rings[0] ?? []);
  const box = $derived.by(() => {
    const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  /** Ecken des Umrisses (fast gerade Punkte entfallen); bei vielen Ecken die vier Ecken des Rahmens */
  const corners = $derived.by(() => {
    const r = outer.length > 1 && outer[0][0] === outer[outer.length - 1][0] && outer[0][1] === outer[outer.length - 1][1] ? outer.slice(0, -1) : outer;
    const out: [number, number][] = [];
    for (let i = 0; i < r.length; i++) {
      const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
      const cross = Math.abs(ux * vy - uy * vx) / ((Math.hypot(ux, uy) || 1) * (Math.hypot(vx, vy) || 1));
      if (cross > 0.17) out.push(b);
    }
    if (out.length >= 3 && out.length <= 8) return out;
    const { x0, y0, x1, y1 } = box;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as [number, number][];
  });
  // Wertmarke: 11,5 px Schrift, 3/7 px Innenabstand, 7 px über der Oberkante (bottom: calc(100% + 7px))
  const fsz = $derived(11.5 * px);
  const labelW = $derived(((name ? name.length * 6.6 + (value ? 10 : 0) : 0) + value.length * 6.95 + 14) * px);
  const labelH = $derived(20 * px);
</script>

<g class="plan-sel" pointer-events="none">
  <!-- Auswahl: Graphite-Kontur mit 2 px weißem Halo (Stufe 5) -->
  <path d={path} fill="none" stroke={PAL.white} stroke-width="4.5" vector-effect="non-scaling-stroke" />
  <path d={path} fill={PAL.graphite10} fill-opacity="0.55" fill-rule="evenodd" stroke={PAL.graphite100} stroke-width="2" vector-effect="non-scaling-stroke" />
  {#each corners as [x, y], i (i)}
    <circle class="griff" cx={x} cy={y} r={5 * px} fill={PAL.white} stroke={PAL.graphite100} stroke-width="2" vector-effect="non-scaling-stroke" />
  {/each}
  {#if name || value}
    <g class="marke">
      <rect x={box.x0 - px} y={box.y0 - 7 * px - labelH} width={labelW} height={labelH} rx={4 * px} fill={PAL.graphite100} />
      <text x={box.x0 - px + 7 * px} y={box.y0 - 7 * px - labelH / 2} dominant-baseline="central" font-size={fsz} fill={PAL.white}>
        {#if name}<tspan font-family="Geist Variable, Geist, sans-serif" font-weight="600">{name}</tspan>{/if}{#if name && value}<tspan font-family="Geist Variable, Geist, sans-serif" dx={4 * px}>·</tspan>{/if}{#if value}<tspan font-family="Geist Variable, Geist, sans-serif" font-weight="500" style="font-variant-numeric: tabular-nums" dx={name ? 4 * px : 0}>{value}</tspan>{/if}
      </text>
    </g>
  {/if}
</g>

<style>
  /* einmal beim Wählen: Kante zuerst, dann Griffe (320 ms), dann Wertmarke (360 ms); ohne Bewegung fertig */
  @media (prefers-reduced-motion: no-preference) {
    .plan-sel {
      animation: sel-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
    }
    .griff {
      transform-box: fill-box;
      transform-origin: center;
      animation: griff-in var(--p-dauer-wechsel) var(--p-kurve-aus) 120ms both;
    }
    .marke {
      animation: marke-in var(--p-dauer-flaeche) var(--p-kurve-aus) 180ms both;
    }
  }
  @keyframes sel-in {
    from {
      opacity: 0;
    }
  }
  @keyframes griff-in {
    from {
      transform: scale(0.9); /* nie aus fast nichts (02.12.2026) */
      opacity: 0;
    }
  }
  @keyframes marke-in {
    from {
      opacity: 0;
    }
  }
</style>
