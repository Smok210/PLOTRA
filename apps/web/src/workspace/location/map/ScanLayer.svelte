<script lang="ts">
  // Standort-Tool (Dok. 59): Luftlinien-Ringe 250 / 500 / 1000 m um den Grundstücksschwerpunkt (Ursprung des Plans),
  // gestrichelt, beschriftet in Geist Mono Variable im Nordosten. Zwei Einsätze (Nutzerentscheidung 19.11.2026, der frühere
  // „Umgebungs-Scan“ ist keine eigene Ansicht mehr):
  //   – Zuschaltung „Luftlinien-Ringe“ der Erreichbarkeit: nur Ringe, über den Isochronen (Umwege werden sichtbar);
  //   – Ladeanzeige, solange der Plan geladen bzw. gerechnet wird (`sweep`): dazu ein Radarstrahl, der endlos umläuft.
  // prefers-reduced-motion und `still` (Blattexport): kein Strahl, nur die ruhenden Ringe.
  // Koordinaten der Bildschirmebene (x·k, −y·k); die Verschiebung macht die umgebende Gruppe.
  import { AIR_RINGS, ringLabel } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';

  let {
    k,
    uid,
    sweep = false,
    still = false
  }: {
    k: number;
    uid: string;
    /** Radarstrahl (Ladeanzeige) */
    sweep?: boolean;
    still?: boolean;
  } = $props();

  const TAU = 2 * Math.PI;
  /** Dauer eines Umlaufs (ms) */
  const LAP = 2400;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = $derived(sweep && !still && !reduced);

  const labels = $derived(
    AIR_RINGS.map((r) => {
      const text = `${formatNumber(r, 0)} m`;
      return { r, text, ...ringLabel(r, k, text) };
    })
  );
  const R = $derived(AIR_RINGS[AIR_RINGS.length - 1] * k + 24);

  /** Strahlwinkel (0 … 2π, im Uhrzeigersinn ab Nord) */
  let angle = $state(0);
  $effect(() => {
    if (!animate) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      angle = (((now - t0) / LAP) % 1) * TAU;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });

  const lead = 0.75;
  const wedge = $derived(`M0 0L${(-R * Math.sin(lead)).toFixed(1)} ${(-R * Math.cos(lead)).toFixed(1)}A${R.toFixed(1)} ${R.toFixed(1)} 0 0 1 0 ${(-R).toFixed(1)}Z`);
</script>

<g class="air-rings">
  {#if animate}
    <defs>
      <radialGradient id="{uid}-sweep" cx="0" cy="0" r={R} gradientUnits="userSpaceOnUse">
        <stop offset="0" class="sweep-s0" />
        <stop offset="1" class="sweep-s1" />
      </radialGradient>
    </defs>
  {/if}
  {#each AIR_RINGS as r (r)}
    <circle cx="0" cy="0" r={r * k} class="ring" />
  {/each}
  {#if animate}
    <g transform="rotate({((angle * 180) / Math.PI).toFixed(2)})">
      <path d={wedge} fill="url(#{uid}-sweep)" />
      <line x1="0" y1="0" x2="0" y2={-R} class="sweep-l" />
    </g>
  {/if}
  {#each labels as l (l.r)}
    <text x={l.x} y={l.y} class="t-lab ring-t">{l.text}</text>
  {/each}
</g>
