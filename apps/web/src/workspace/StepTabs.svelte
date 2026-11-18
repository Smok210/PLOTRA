<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Baukörper · Grundrisse · Auswerten.
  // Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–4 (siehe Workspace).
  // Designsystem D (17.11.2026), wie die Schrittleiste von plotra.ai: vier Grenzpunkte auf einer Kante, die Beschriftung
  // mittig unter dem Punkt, die Kante von Punkt zu Punkt. Eine Stiftbreite (Ring und Kante 2 px), Ring 11 px.
  // Zustände: voller Punkt = aktiver Schritt, dunkler Ring = erreicht (es gibt Inhalt dafür), heller Ring und leise
  // Beschriftung = noch nicht erreicht. Die Kante ist durchgezogen: violett zwischen zwei erreichten Schritten, sonst
  // grey-300; sie zieht sich in 180 ms nach, wenn ein Schritt erreicht wird. Feste Zellbreite, damit der aktive Schritt
  // (Gewicht 500) die Leiste nicht verschiebt.
  import { tooltip } from '../lib/actions/tooltip';
  import { getWorkspace } from '../lib/workspace/context';
  import type { Step } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { stepReach } from '../lib/workspace/stepReach';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';

  interface Props {
    panelOpen: boolean;
    onToggle: () => void;
  }
  let { panelOpen, onToggle }: Props = $props();
  const ws = getWorkspace();

  const STEPS = $derived<{ key: Step; icon: string; label: string; hint: string }[]>([
    { key: 'site', icon: 'step-site', label: t('Site'), hint: t('Plot, zones, surroundings, map layers') },
    { key: 'design', icon: 'step-design', label: t('Massing'), hint: t('Generate and draw buildings, parking') },
    { key: 'plans', icon: 'step-plans', label: t('Floor plans'), hint: t('Unit division, rooms, plan export') },
    { key: 'review', icon: 'step-check', label: t('Review'), hint: t('Key figures, sun, scenarios, render, export') }
  ]);

  function pick(s: Step) {
    if (ws.step === s) onToggle();
    else {
      ws.setStep(s);
      if (!panelOpen) onToggle();
    }
  }
  /** Grund, warum ein Schritt noch nicht erreicht ist (Tooltip) */
  const notYet = $derived<Record<Step, string>>({
    site: '',
    design: t('No buildings yet.'),
    plans: t('No detailed floor plans calculated yet.'),
    review: t('No buildings yet.')
  });
  const reached = $derived(stepReach(ws.objects, (b) => detailedPlans.selected(b).length > 0));
</script>

<nav class="steps" aria-label={t('Workflow')}>
  {#each STEPS as s, i (s.key)}
    <button
      class="step"
      class:active={ws.step === s.key}
      class:ahead={!reached[s.key]}
      aria-current={ws.step === s.key ? 'step' : undefined}
      aria-expanded={ws.step === s.key ? panelOpen : undefined}
      use:tooltip={{ text: s.label, description: ws.step === s.key ? t('Click again to show or hide the panel.') : reached[s.key] ? s.hint : `${s.hint}. ${notYet[s.key]}`, shortcut: `${i + 1}`, placement: 'bottom' }}
      onclick={() => pick(s.key)}
    >
      {#if i < STEPS.length - 1}<span class="kante" class:done={reached[s.key] && reached[STEPS[i + 1].key]} aria-hidden="true"></span>{/if}
      <span class="punkt" aria-hidden="true"></span>
      <span class="name">{s.label}</span>
    </button>
  {/each}
</nav>

<style>
  .steps {
    --zelle: 92px;
    --ring: 11px;
    display: flex;
    align-items: center;
    /* Kopfzeile 56 px mit 1-px-Haarlinie: der Inhalt ist 55 px hoch */
    margin-bottom: 1px;
  }
  .step {
    position: relative;
    flex: none;
    width: var(--zelle);
    height: 44px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0;
    border-radius: var(--ui-r-sm);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    font-weight: 400;
    line-height: 15px;
    white-space: nowrap;
    transition: color var(--ui-fast) ease-out;
  }
  .step:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 0;
  }
  /* noch nicht erreicht: nur der helle Ring trägt den Zustand, die Beschriftung bleibt gut lesbar */
  .step.ahead {
    color: var(--ui-text-2);
  }
  .step:hover {
    color: var(--ui-text);
  }
  .step.active {
    color: var(--ui-text);
    font-weight: 500;
  }
  /* Grenzpunkt: weißer Ring, 2 px Dunkelgrün; aktiv voll */
  .punkt {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    flex: none;
    width: var(--ring);
    height: var(--ring);
    border: 2px solid var(--grey-700);
    border-radius: 50%;
    background: var(--white);
    transition:
      border-color var(--ui-fast) ease-out,
      background-color 160ms ease-out;
  }
  .step.ahead .punkt {
    border-color: var(--grey-300);
  }
  .step:hover .punkt {
    border-color: var(--grey-700);
    background: var(--green-100);
  }
  .step.active .punkt {
    border-color: var(--grey-700);
    background: var(--grey-700);
  }
  /* Kante von Ring zu Ring: beginnt am rechten Rand des Punkts, endet am linken Rand des nächsten (eine Zelle weiter).
     Punktoberkante = (44 − 11 − 6 − 15) / 2 = 6 px; 2-px-Kante auf der Ringmitte. */
  .kante {
    position: absolute;
    top: 10px;
    left: calc(50% + var(--ring) / 2);
    width: calc(var(--zelle) - var(--ring));
    height: 2px;
    background: var(--grey-300);
    pointer-events: none;
  }
  .kante::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--blue-400);
    transform: scaleX(0);
    transform-origin: left center;
    transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .kante.done::after {
    transform: scaleX(1);
  }
  @media (prefers-reduced-motion: reduce) {
    .kante::after,
    .punkt,
    .step {
      transition: none;
    }
  }
  /* schmale Fenster: engere Zellen, nur das Wort des aktiven Schritts bleibt */
  @media (max-width: 1180px) {
    .steps {
      --zelle: 76px;
    }
    .step:not(.active) .name {
      visibility: hidden;
    }
  }
  @media (max-width: 760px) {
    .steps {
      --zelle: 36px;
    }
    .step .name {
      display: none;
    }
    .step {
      height: 43px;
    }
    .kante {
      top: 20px;
    }
  }
</style>
