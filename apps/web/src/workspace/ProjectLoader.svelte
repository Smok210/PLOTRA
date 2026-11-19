<script lang="ts">
  // Ladebild beim Öffnen eines Projekts: das Zeichen des Logos (P als Flurstück) wird vermessen. Je fertig geladenem
  // Datenpaket sitzt ein Grenzpunkt, die Kante zum nächsten Punkt wird gestrichelt abgesteckt; sind alle Daten da,
  // schließt sich der Umriss und die Fläche füllt sich. Die Zeile darunter nennt, was gerade geladen wird.
  import { fade } from 'svelte/transition';
  import { projectLoad, type LoadStep } from '../lib/workspace/projectLoad.svelte';
  import { t } from '../lib/i18n/index.svelte';

  // Geometrie des Zeichens (public/plotra_symbol_weiss.svg, viewBox 100 × 140): Grenzpunkte im Umlaufsinn und die
  // Kanten dazwischen, an beiden Enden um den Punktradius gekürzt
  const POINTS: [number, number][] = [
    [12, 12],
    [88, 12],
    [88, 74],
    [48, 74],
    [48, 128],
    [12, 128]
  ];
  const R = 8.5;
  const EDGES = POINTS.map(([x1, y1], i) => {
    const [x2, y2] = POINTS[(i + 1) % POINTS.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    return { x1: x1 + ux * R, y1: y1 + uy * R, x2: x2 - ux * R, y2: y2 - uy * R };
  });

  const steps = $derived(projectLoad.steps);
  const done = $derived(projectLoad.doneCount);
  const complete = $derived(projectLoad.complete);
  // gesetzte Grenzpunkte: einer je fertigem Schritt, anteilig auf die sechs Punkte verteilt; der letzte erst beim Schließen
  const lit = $derived(complete ? POINTS.length : Math.min(POINTS.length - 1, Math.round((done / Math.max(1, steps.length)) * (POINTS.length - 1))));

  const label = (s: LoadStep) => ({ project: t('Project'), scenario: t('Scenario'), scene: t('3D scene'), ground: t('Base map'), context: t('Surroundings') })[s];
  const detail = (s: LoadStep) =>
    ({
      project: t('Name, location and project settings'),
      scenario: t('Buildings, apartments and key figures'),
      scene: t('Setting up model and view'),
      ground: t('Map and terrain of the project area'),
      context: t('Neighbouring buildings and trees')
    })[s];
  // für Screenreader: der Schritt, der gerade lädt
  const current = $derived(steps.find((s) => projectLoad.states[s] === 'active') ?? steps.find((s) => projectLoad.states[s] === 'pending'));
</script>

<div class="loader" out:fade={{ duration: 260 }}>
  <div class="inner">
    <svg class="zeichen" class:complete viewBox="0 0 100 140" aria-hidden="true">
      <path class="flaeche" d="M12 12L88 12L88 74L48 74L48 128L12 128Z" />
      {#each EDGES as e, i (i)}
        <line class="spur" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
        <!-- Kante i führt von Punkt i zu Punkt i+1: gezogen, sobald ihr Zielpunkt sitzt; die nächste wird abgesteckt -->
        <line class="kante" class:gezogen={lit > i + 1 || complete} pathLength="1" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
        {#if !complete && lit === i + 1}
          <line class="absteckung" x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} />
        {/if}
      {/each}
      {#each POINTS as [cx, cy], i (i)}
        <circle class="punkt" class:gesetzt={lit > i} class:ziel={!complete && lit === i} {cx} {cy} r={R} />
      {/each}
    </svg>

    <!-- eine Zeile: der Schritt, der gerade lädt (Variante A, 19.11.: ohne Liste, Zähler und Projektname) -->
    <p class="zeile" role="status" aria-live="polite">
      {#if complete || !current}
        <span class="name">{t('Ready')}</span>
      {:else}
        <span class="name">{label(current)}</span> <span class="was">· {detail(current)}</span>
      {/if}
    </p>
    <span class="sr-only" role="progressbar" aria-label={t('Loading project data')} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}></span>
  </div>
</div>

<style>
  .loader {
    position: fixed;
    inset: 0;
    z-index: 900;
    display: grid;
    place-items: center;
    padding: 24px 16px;
    background: var(--g-800);
    color: var(--g-text);
    overflow: auto;
  }
  .inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(100%, 360px);
  }

  /* ---- Zeichen ---- */
  .zeichen {
    width: 68px;
    height: auto;
    overflow: visible;
  }
  .flaeche {
    fill: var(--v-300);
    fill-opacity: 0;
    transition: fill-opacity 420ms ease-out 160ms;
  }
  .complete .flaeche {
    fill-opacity: 0.22;
  }
  .spur {
    stroke: var(--g-linie);
    stroke-width: 8;
  }
  .kante {
    stroke: var(--v-300);
    stroke-width: 8;
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    transition: stroke-dashoffset 420ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .kante.gezogen {
    stroke-dashoffset: 0;
  }
  .absteckung {
    stroke: var(--v-300);
    stroke-width: 3;
    stroke-dasharray: 5 7;
    animation: abstecken 700ms linear infinite;
  }
  .punkt {
    fill: var(--g-800);
    stroke: var(--g-linie-stark);
    stroke-width: 6;
    transition: stroke 240ms ease-out;
  }
  .punkt.gesetzt {
    stroke: #fff;
    animation: setzen 380ms cubic-bezier(0.2, 0.7, 0.2, 1);
    transform-box: fill-box;
    transform-origin: center;
  }
  .punkt.ziel {
    stroke: var(--v-300);
    animation: anpeilen 1100ms ease-in-out infinite;
  }
  @keyframes abstecken {
    to {
      stroke-dashoffset: -12;
    }
  }
  @keyframes setzen {
    from {
      transform: scale(1.5);
    }
  }
  @keyframes anpeilen {
    50% {
      stroke-opacity: 0.35;
    }
  }

  /* ---- Text ---- */
  .zeile {
    margin: 26px 0 0;
    font-size: 13px;
    line-height: 1.4;
    text-align: center;
    color: var(--g-text-2);
  }
  .name {
    font-weight: 500;
    color: var(--g-text);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  @media (prefers-reduced-motion: reduce) {
    .kante,
    .flaeche,
    .punkt {
      transition: none;
    }
    .absteckung,
    .punkt.gesetzt,
    .punkt.ziel {
      animation: none;
    }
  }
</style>
