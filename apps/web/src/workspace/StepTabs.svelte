<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Entwerfen · Prüfen · Vergleichen.
  // Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–4 (siehe Workspace).
  // Designsystem D (17.11.2026): vier Punkte auf einer violetten Kante wie die Schrittleiste von plotra.ai –
  // voller Punkt = aktiver Schritt, Ring = anderer Schritt, Kante durchgezogen bis zum aktiven Schritt, danach gestrichelt.
  import { tooltip } from '../lib/actions/tooltip';
  import { getWorkspace } from '../lib/workspace/context';
  import type { Step } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';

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
  const activeIndex = $derived(STEPS.findIndex((s) => s.key === ws.step));
</script>

<nav class="steps" aria-label={t('Workflow')}>
  {#each STEPS as s, i (s.key)}
    {#if i > 0}<span class="link" class:ahead={i > activeIndex} aria-hidden="true"></span>{/if}
    <button
      class="step"
      class:active={ws.step === s.key}
      aria-current={ws.step === s.key ? 'step' : undefined}
      aria-expanded={ws.step === s.key ? panelOpen : undefined}
      use:tooltip={{ text: s.label, description: `${s.hint} · ${i + 1}`, placement: 'bottom' }}
      onclick={() => pick(s.key)}
    >
      <span class="punkt" aria-hidden="true"></span>
      <span class="label">{s.label}</span>
    </button>
  {/each}
</nav>

<style>
  .steps {
    display: flex;
    align-items: center;
    gap: 0;
  }
  /* Kante zwischen zwei Punkten: 2 px Violett, durchgezogen bis zum aktiven Schritt, danach gestrichelt */
  .link {
    width: 28px;
    height: 0;
    border-top: 2px solid var(--blue-400);
    flex-shrink: 0;
  }
  .link.ahead {
    border-top-style: dashed;
  }
  .step {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 8px;
    border-radius: var(--ui-r-sm);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    font-weight: 500;
    white-space: nowrap;
    transition:
      background var(--ui-fast) var(--ui-ease),
      color var(--ui-fast) var(--ui-ease);
  }
  .step:hover {
    color: var(--ui-text);
    background: var(--ui-hover);
  }
  /* Grenzpunkt: weißer Ring mit dunkelgrünem Rand; aktiv voller Punkt */
  .punkt {
    box-sizing: border-box;
    width: 13px;
    height: 13px;
    flex: none;
    border: 3px solid var(--grey-700);
    border-radius: 50%;
    background: var(--white);
    transition: background var(--ui-fast) var(--ui-ease);
  }
  .step.active {
    color: var(--grey-700);
    font-weight: 600;
  }
  .step.active .punkt {
    background: var(--grey-700);
  }
  @media (max-width: 1180px) {
    .label {
      display: none;
    }
    .step {
      padding: 0 6px;
    }
    .link {
      width: 16px;
    }
  }
</style>
