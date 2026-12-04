<script lang="ts">
  // Ladebild beim Öffnen eines Projekts: das Zeichen des Logos (P als Flurstück) wird vermessen. Je fertig geladenem
  // Datenpaket sitzt ein Grenzpunkt, die Kante zum nächsten Punkt wird gestrichelt abgesteckt; sind alle Daten da,
  // schließt sich der Umriss und die Fläche füllt sich. Die Zeile darunter nennt, was gerade geladen wird.
  import { fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { projectLoad, type LoadStep } from '../lib/workspace/projectLoad.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import LoaderMark from '../components/ui/LoaderMark.svelte';

  const steps = $derived(projectLoad.steps);
  const done = $derived(projectLoad.doneCount);
  const complete = $derived(projectLoad.complete);
  // gesetzte Grenzpunkte: einer je fertigem Schritt, anteilig auf die sechs Punkte verteilt; der letzte erst beim Schließen
  const lit = $derived(complete ? 6 : Math.min(5, Math.round((done / Math.max(1, steps.length)) * 5)));

  const label = (s: LoadStep) => ({ project: t('Project'), scenario: t('Scenario'), scene: t('3D scene'), ground: t('Base map'), context: t('Surroundings') })[s];
  const detail = (s: LoadStep) =>
    ({
      project: t('Name, location and project settings'),
      scenario: t('Buildings, apartments and key figures'),
      scene: t('Setting up model and view'),
      ground: t('Map and terrain of the project area'),
      // erster Abruf des amtlichen 3D-Modells: dauert länger, das Ladebild wartet darauf
      context: projectLoad.fetching ? t('Fetching the 3D model of the surroundings, this can take a moment') : t('Neighbouring buildings and trees')
    })[s];
  // für Screenreader: der Schritt, der gerade lädt
  const current = $derived(steps.find((s) => projectLoad.states[s] === 'active') ?? steps.find((s) => projectLoad.states[s] === 'pending'));
</script>

<div class="loader" out:fade={{ duration: prefersReducedMotion.current ? 0 : 260, easing: cubicOut }}>
  <div class="inner">
    <LoaderMark {lit} {complete} />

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
    /* Ankommen: Verlauf „Horizon“ (Frost mit Salbei-Blau-Schein und Korn vom unteren Rand) wie PageLoader */
    background: var(--horizon);
    color: var(--ink);
    overflow: auto;
  }
  .inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(100%, 360px);
  }

  /* ---- Text ---- */
  .zeile {
    margin: 24px 0 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    text-align: center;
    color: var(--ink-60);
  }
  .name {
    font-weight: var(--p-gewicht-betont);
    color: var(--ink);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
