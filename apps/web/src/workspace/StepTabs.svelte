<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Standort · Baukörper · Grundrisse · Auswerten
  // (Standort seit 18.11.2026, Dok. 59). Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–5 (siehe Workspace).
  // Redesign 25.11.2026 (Briefing 83 §3.1, Lovable-Editor): Nummer im Kreis und Name nebeneinander, aktiver Schritt Graphit
  // (gefüllter Kreis, weiße Ziffer, 2-px-Strich unten); erreicht (stepReach: es gibt Inhalt dafür) = Häkchen im Kreis;
  // noch nicht erreicht = graue Ziffer, der Grund steht im Tooltip. Kurze Haarlinie zwischen den Schritten.
  // Schrittleiste je Arbeitsmodus (Dok. 61 §5.2, lib/modes/stepBar.ts): Entwicklung und Städtebau zeigen vier Schritte; Grundrisse
  // stehen dort eingeklappt unter Baukörper (Entwicklung, Unterreiter im Panel) bzw. im Menü „Weitere Schritte“ am Ende der Leiste
  // (Städtebau). Ist ein Schritt außerhalb der Leiste aktiv, leuchtet sein Elternschritt.
  import { tooltip, clickOutside } from '../lib/actions/tooltip';
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import type { Step } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { stepReach } from '../lib/workspace/stepReach';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { barStepFor, keyForStep, stepHint, stepLayout, stepName } from '../lib/modes/stepBar';

  interface Props {
    panelOpen: boolean;
    onToggle: () => void;
  }
  let { panelOpen, onToggle }: Props = $props();
  const ws = getWorkspace();

  const mode = $derived(ws.project?.effectiveMode);
  const layout = $derived(stepLayout(mode));
  const STEPS = $derived<{ key: Step; label: string; hint: string }[]>(layout.bar.map((key) => ({ key, label: stepName(key, mode), hint: stepHint(key, mode) })));
  /** Schritt der Leiste, der für den aktiven Schritt leuchtet */
  const activeBar = $derived(barStepFor(mode, ws.step));
  /** ausgeblendete Schritte (Menü am Ende der Leiste) */
  const hidden = $derived(layout.hidden);
  let menuOpen = $state(false);
  let moreBtn: HTMLButtonElement | undefined = $state();
  /** Menü als festes Overlay (die Mitte der Kopfleiste schneidet Überhänge ab) */
  let menuPos = $state({ top: 0, right: 0 });
  // Schrittwechsel (Taste, Sprung aus einem Panel) schließt das Menü
  $effect(() => {
    void ws.step;
    menuOpen = false;
  });
  function toggleMenu() {
    if (!menuOpen && moreBtn) {
      const r = moreBtn.getBoundingClientRect();
      menuPos = { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) };
    }
    menuOpen = !menuOpen;
  }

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
    location: '',
    design: t('No buildings yet.'),
    plans: t('No detailed floor plans calculated yet.'),
    review: t('No buildings yet.')
  });
  const reached = $derived(stepReach(ws.objects, (b) => detailedPlans.selected(b).length > 0));
</script>

<svelte:window onkeydown={(e) => menuOpen && e.key === 'Escape' && (menuOpen = false)} />

<nav class="steps" aria-label={t('Workflow')}>
  {#each STEPS as s, i (s.key)}
    {@const on = activeBar === s.key}
    <button
      class="step"
      class:active={on}
      class:ahead={!reached[s.key]}
      data-step={s.key}
      aria-current={on ? 'step' : undefined}
      aria-expanded={ws.step === s.key ? panelOpen : undefined}
      use:tooltip={{ text: s.label, description: ws.step === s.key ? t('Click again to show or hide the panel.') : reached[s.key] ? s.hint : `${s.hint}. ${notYet[s.key]}`, shortcut: keyForStep(mode, s.key), placement: 'bottom' }}
      onclick={() => pick(s.key)}
    >
      <span class="nr" aria-hidden="true">{#if reached[s.key] && !on}<Icon name="check" size={11} />{:else}{i + 1}{/if}</span>
      <span class="name">{s.label}</span>
    </button>
    {#if i < STEPS.length - 1}<span class="kante" class:done={reached[s.key] && reached[STEPS[i + 1].key]} aria-hidden="true"></span>{/if}
  {/each}
  {#if hidden.length}
    <!-- ausgeblendete Schritte des Modus (Städtebau: Grundrisse) bleiben erreichbar: Menü am Ende der Leiste -->
    <div class="more" use:clickOutside={() => (menuOpen = false)}>
      <button
        bind:this={moreBtn}
        class="more-btn"
        class:on={hidden.includes(ws.step)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t('More steps')}
        use:tooltip={{ text: t('More steps'), description: hidden.map((h) => stepName(h, mode)).join(', '), placement: 'bottom', disabled: menuOpen }}
        onclick={toggleMenu}
      ><Icon name="more" size={16} /></button>
      {#if menuOpen}
        <div class="menu" role="menu" style:top="{menuPos.top}px" style:right="{menuPos.right}px">
          {#each hidden as h (h)}
            <button
              role="menuitem"
              class="item"
              class:on={ws.step === h}
              onclick={() => {
                menuOpen = false;
                pick(h);
              }}
            >
              <span>{stepName(h, mode)}</span>
              <span class="hint">{t('optional')}</span>
              <kbd>{keyForStep(mode, h)}</kbd>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</nav>

<style>
  /* Schritte als Pill-Leiste (Lovable-Editor-Duktus, 25.11.2026 abends): Schiene im Frost, aktiver Schritt schwarze Pill */
  .steps {
    display: flex;
    align-items: center;
    align-self: center;
    gap: 2px;
    height: 36px;
    padding: 3px;
    border-radius: var(--r-pill);
    background: var(--segment);
  }
  .step {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    gap: 7px;
    height: 30px;
    padding: 0 12px 0 6px;
    border-radius: var(--r-pill);
    color: var(--ink-60);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 14px;
    white-space: nowrap;
    transition:
      color var(--ui-fast) var(--kurve, ease-out),
      background-color 240ms var(--kurve, ease-out);
  }
  .step:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 1px;
  }
  .step:hover:not(.active) {
    background: rgba(255, 255, 255, 0.7);
  }
  .step.active {
    background: var(--ink);
    color: #fff;
  }
  .step:hover:not(.active) {
    color: var(--ink);
  }
  .step.ahead:not(.active):not(:hover) {
    color: #767676;
  }
  /* Nummer im Kreis: Haarlinie, Ziffer in Mono; erreicht = Häkchen mit Graphit-Kante; aktiv = gefüllt */
  .nr {
    flex: none;
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border: 1px solid var(--hairline);
    border-radius: 50%;
    background: #fff;
    font: 500 10px/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    transition:
      background-color var(--ui-fast) var(--kurve, ease-out),
      border-color var(--ui-fast) var(--kurve, ease-out),
      color var(--ui-fast) var(--kurve, ease-out);
  }
  .step:not(.ahead) .nr {
    border-color: var(--fog);
  }
  .step:hover .nr {
    border-color: var(--ink-60);
  }
  .step.active .nr {
    background: rgba(255, 255, 255, 0.16);
    border-color: transparent;
    color: #fff;
  }
  /* aktiver Schritt: 2-px-Strich am unteren Rand der Leiste, fährt beim Wechsel ein */
  .step::after {
    display: none;
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: -1px;
    height: 2px;
    background: var(--ink);
    transform: scaleX(0);
    transition: transform 240ms var(--kurve, cubic-bezier(0.16, 1, 0.3, 1));
  }
  .step.active::after {
    transform: scaleX(1);
  }
  /* kurze Haarlinie zwischen zwei Schritten; erreicht bis zum nächsten erreichten Schritt = Grau */
  .kante {
    display: none;
    align-self: center;
    flex: none;
    width: 14px;
    height: 1px;
    background: var(--hairline);
  }
  .kante.done {
    background: var(--fog);
  }
  /* Menü „Weitere Schritte“ (Städtebau): leiser Knopf am Ende der Leiste, Liste wie die Auswahlmenüs */
  .more {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    margin-left: 2px;
  }
  .more-btn {
    width: 28px;
    height: 28px;
    display: grid;
    place-items: center;
    border-radius: var(--r-reiter, 5px);
    color: var(--ink-60);
    transition: color var(--ui-fast) var(--kurve, ease-out), background-color var(--ui-fast) var(--kurve, ease-out);
  }
  .more-btn:hover,
  .more-btn.on {
    color: var(--ink);
    background: var(--frost);
  }
  .more-btn:focus-visible {
    outline: 2px solid var(--ink);
  }
  .menu {
    position: fixed;
    z-index: 60;
    min-width: 200px;
    padding: 4px;
    border-radius: var(--r-panel, 10px);
    background: var(--panel, #fff);
    border: 1px solid var(--linie, #e0e6e2);
    box-shadow: var(--ui-float-shadow);
  }
  .item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--r-reiter, 5px);
    color: var(--tinte);
    font-size: 12.5px;
    text-align: left;
  }
  .item:hover,
  .item.on {
    background: var(--hover);
  }
  .item .hint {
    flex: 1;
    color: var(--tinte-2);
    font-size: 11.5px;
  }
  .item kbd {
    font: 500 11px var(--font-family-mono);
    color: var(--tinte-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .nr,
    .step,
    .step::after {
      transition: none;
    }
  }
  /* schmale Fenster: nur der Name des aktiven Schritts bleibt */
  @media (max-width: 1180px) {
    .step {
      padding: 0 8px;
    }
    .step:not(.active) .name {
      display: none;
    }
    .kante {
      width: 8px;
    }
  }
  @media (max-width: 760px) {
    .step .name {
      display: none;
    }
    .step {
      padding: 0 6px;
    }
  }
</style>
