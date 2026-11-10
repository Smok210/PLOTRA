<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Entwerfen · Prüfen · Vergleichen.
  // Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–4 (siehe Workspace).
  import Icon from '../components/ui/Icon.svelte';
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
</script>

<nav class="steps" aria-label={t('Workflow')}>
  {#each STEPS as s, i (s.key)}
    {#if i > 0}<span class="link" aria-hidden="true"></span>{/if}
    <button
      class="step"
      class:active={ws.step === s.key}
      aria-current={ws.step === s.key ? 'step' : undefined}
      aria-expanded={ws.step === s.key ? panelOpen : undefined}
      use:tooltip={{ text: s.label, description: `${s.hint} · ${i + 1}`, placement: 'bottom' }}
      onclick={() => pick(s.key)}
    >
      <Icon name={s.icon} size={18} strokeWidth={1.6} />
      <span class="label">{s.label}</span>
    </button>
  {/each}
</nav>

<style>
  .steps {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: var(--ui-sunken);
    border-radius: 12px;
  }
  .link {
    width: 6px;
    height: 1px;
    background: var(--ui-line-strong);
    flex-shrink: 0;
  }
  .step {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 34px;
    padding: 0 12px 0 10px;
    border-radius: 9px;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
    font-weight: 500;
    white-space: nowrap;
    transition:
      background var(--ui-fast) var(--ui-ease),
      color var(--ui-fast) var(--ui-ease),
      box-shadow var(--ui-fast) var(--ui-ease);
  }
  .step:hover {
    color: var(--ui-text);
    background: rgba(255, 255, 255, 0.6);
  }
  .step.active {
    background: var(--ui-surface);
    color: var(--ui-accent-ink);
    box-shadow: 0 1px 2px rgba(27, 24, 24, 0.08);
  }
  .step.active :global(.icon) {
    color: var(--ui-accent);
  }
  @media (max-width: 1180px) {
    .label {
      display: none;
    }
    .step {
      padding: 0 9px;
    }
  }
</style>
