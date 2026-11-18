<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Baukörper · Grundrisse · Auswerten.
  // Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–4 (siehe Workspace).
  // Website-Sprache (18.11.2026), wie die Reiter im App-Fenster von plotra.ai: vier Reiter in einer tiefgrünen Schiene
  // (#0E2421, 3 px innen, Radius 7), aktiver Reiter hell (Salbei auf Grün umgekehrt), inaktive gedämpft.
  // Noch nicht erreichte Schritte (stepReach: es gibt noch keinen Inhalt dafür) stehen leiser (eigene Farbe, ≈ 5:1 auf der
  // Schiene, damit sie anklickbar wirken) – der Grund steht im Tooltip. Aktiver Reiter bei eingeklapptem Panel: nur Ring. Gleiches Gewicht für aktiv und inaktiv, damit die Schiene nicht springt.
  // Schmal (< 560 px): nur der aktive Reiter zeigt sein Wort, die anderen ihre Ziffer = Tastenkürzel.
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
      <span class="nr" aria-hidden="true">{i + 1}</span>
      <span class="name">{s.label}</span>
    </button>
  {/each}
</nav>

<style>
  .steps {
    display: flex;
    gap: 2px;
    padding: 3px;
    border-radius: var(--r-knopf);
    background: var(--g-900);
    max-width: 100%;
  }
  .step {
    position: relative;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 5px 11px;
    border-radius: var(--r-reiter);
    background: none;
    color: var(--g-text-2);
    font: 500 12.5px/1.2 var(--font-family-sans);
    white-space: nowrap;
    transition:
      color 160ms var(--kurve),
      background-color 160ms var(--kurve),
      opacity 160ms var(--kurve);
  }
  .step:hover {
    color: #fff;
  }
  /* noch nicht erreicht: leiser, Hover hebt auf volle Deckkraft */
  .step.ahead {
    color: color-mix(in srgb, var(--g-text-2) 78%, var(--g-900));
  }
  .step.ahead:hover,
  .step.ahead:focus-visible {
    color: #fff;
  }
  .step.active,
  .step.active:hover {
    background: var(--g-text);
    color: var(--g-800);
    opacity: 1;
  }
  /* Schritt gewählt, Panel eingeklappt: Reiter bleibt markiert, aber nur als heller Ring */
  .step.active[aria-expanded='false'],
  .step.active[aria-expanded='false']:hover {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--g-text);
    color: var(--g-text);
  }
  .step:focus-visible {
    outline: 2px solid var(--v-300);
    outline-offset: 1px;
  }
  .nr {
    display: none;
    font: 500 11.5px/1.2 var(--font-family-mono);
  }
  @media (max-width: 760px) {
    .step {
      padding: 5px 8px;
      font-size: 11.5px;
    }
  }
  @media (max-width: 560px) {
    .step:not(.active) .nr {
      display: inline;
    }
    .step:not(.active) .name {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
    }
    .step:not(.active) {
      padding-inline: 9px;
    }
  }
</style>
