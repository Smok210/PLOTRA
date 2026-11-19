<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Umgebungs-Scan“: Ringe 250 / 500 / 1000 m um das Grundstück, ein Radarstrahl läuft
  // einmal im Uhrzeigersinn herum und deckt die Ziele auf (Punkt in Themenfarbe mit kurzer Welle). Spielt neu ab, wenn sich
  // `run` ändert (siteMap.scanRun). Zugleich die Ladeanzeige: mit `loop` dreht der Strahl weiter, solange gerechnet wird.
  // prefers-reduced-motion und `still` (Blattexport): kein Strahl, alle Ziele sofort sichtbar.
  import { onDestroy, untrack } from 'svelte';
  import type { MapPoi } from '../../../lib/workspace/siteMapTypes';
  import { GROUP_CLASS, SCAN_RINGS, inScanRing, scanAngle, textWidth, type Box } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';

  let {
    pois,
    k,
    uid,
    run = 0,
    loop = false,
    still = false,
    onprogress
  }: {
    pois: MapPoi[];
    k: number;
    uid: string;
    run?: number;
    loop?: boolean;
    still?: boolean;
    /** Anteil des Umlaufs (0–1); 1 = alle Ziele aufgedeckt */
    onprogress?: (fraction: number) => void;
  } = $props();

  const TAU = 2 * Math.PI;
  const LAP = 3600;
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = $derived(!still && !reduced);

  /** Strahlwinkel im aktuellen Umlauf (0 … 2π, im Uhrzeigersinn ab Nord) und aufgedeckter Bereich */
  let angle = $state(0);
  let revealed = $state(TAU);
  let raf = 0;

  /** Ringbeschriftung im Nordosten (45°) außen am Ring, mit Halo; Punkte darunter werden nicht gezeichnet */
  const C45 = Math.SQRT1_2;
  const ringLabels = $derived(
    SCAN_RINGS.map((r) => {
      const text = `${formatNumber(r, 0)} m`;
      const x = r * k * C45 + 4;
      const y = -r * k * C45 - 4;
      const w = textWidth(text, 11.5);
      return { r, text, x, y, box: { x: x - 3, y: y - 12, w: w + 6, h: 16 } as Box };
    })
  );
  const under = (x: number, y: number) => ringLabels.some((l) => x >= l.box.x - 4 && x <= l.box.x + l.box.w + 4 && y >= l.box.y - 4 && y <= l.box.y + l.box.h + 4);
  const items = $derived(
    pois
      .filter((p) => inScanRing(p, SCAN_RINGS[SCAN_RINGS.length - 1]))
      .filter((p) => !under(p.at[0] * k, -p.at[1] * k))
      .map((p) => ({ p, a: scanAngle(p.at) }))
  );
  const R = $derived(SCAN_RINGS[SCAN_RINGS.length - 1] * k + 24);

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  $effect(() => {
    // neu starten bei neuem Lauf, Wechsel Laden ↔ fertig oder Bewegungseinstellung
    void run;
    const lp = loop;
    stop();
    if (!animate) {
      // ohne Bewegung: Strahl beim Laden ruhend schräg stehen lassen, sonst ausblenden
      angle = lp ? 0.8 : 0;
      revealed = TAU;
      untrack(() => onprogress?.(1));
      return;
    }
    revealed = 0;
    angle = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const e = (now - t0) / LAP;
      angle = (e % 1) * TAU;
      revealed = Math.min(TAU, e * TAU);
      onprogress?.(Math.min(1, e));
      if (lp || e < 1) raf = requestAnimationFrame(step);
      else {
        angle = TAU;
        raf = 0;
      }
    };
    raf = requestAnimationFrame(step);
    return stop;
  });
  // Abbruch mitten im Umlauf (Ansichts- oder Schrittwechsel): Zählung auf „alles aufgedeckt“ setzen, sonst bleiben die
  // mitlaufenden Zahlen der rechten Spalte auf dem Zwischenstand stehen
  // (bedingungslos: der Effekt-Abbau kann schon vorher gelaufen sein; bei fertigem Umlauf ist 1 ohnehin der Stand)
  onDestroy(() => {
    stop();
    onprogress?.(1);
  });

  const lead = 0.75;
  const wedge = $derived(`M0 0L${(-R * Math.sin(lead)).toFixed(1)} ${(-R * Math.cos(lead)).toFixed(1)}A${R.toFixed(1)} ${R.toFixed(1)} 0 0 1 0 ${(-R).toFixed(1)}Z`);
  const showSweep = $derived(loop ? !still || reduced : animate && revealed < TAU);
</script>

<g class="scan">
  <defs>
    <radialGradient id="{uid}-sweep" cx="0" cy="0" r={R} gradientUnits="userSpaceOnUse">
      <stop offset="0" class="sweep-s0" />
      <stop offset="1" class="sweep-s1" />
    </radialGradient>
  </defs>
  {#each SCAN_RINGS as r (r)}
    <circle cx="0" cy="0" r={r * k} class="ring" />
  {/each}
  {#if showSweep}
    <g transform="rotate({((angle * 180) / Math.PI).toFixed(2)})">
      <path d={wedge} fill="url(#{uid}-sweep)" />
      <line x1="0" y1="0" x2="0" y2={-R} class="sweep-l" />
    </g>
  {/if}
  {#each ringLabels as l (l.r)}
    <text x={l.x} y={l.y} class="t-lab s">{l.text}</text>
  {/each}
  {#each items as it (it.p.id)}
    {@const on = it.a <= revealed}
    <g class={GROUP_CLASS[it.p.group]}>
      {#if on && animate}
        <circle cx={it.p.at[0] * k} cy={-it.p.at[1] * k} r="4" class="ripple go" />
      {/if}
      <circle cx={it.p.at[0] * k} cy={-it.p.at[1] * k} r="4.5" class="dot" class:off={!on} />
    </g>
  {/each}
</g>
