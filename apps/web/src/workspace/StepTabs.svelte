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
      use:tooltip={{ text: s.label, description: ws.step === s.key ? undefined : reached[s.key] ? s.hint : `${s.hint}. ${notYet[s.key]}`, shortcut: keyForStep(mode, s.key), placement: 'bottom', delay: 700 }}
      onclick={() => pick(s.key)}
    >
      <!-- einheitlich nummeriert; erreichte Schritte mit kleinem Punkt (vorher Haken neben Zahlen – unklar, was offen ist) -->
      <span class="nr" aria-hidden="true">{i + 1}</span>
      {#if reached[s.key] && !on}<span class="done-dot" aria-hidden="true"></span>{/if}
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
  /* Schritte wie im Lovable-Mockup (Stufe 3): Text mit Mono-Nummer, erledigt = Häkchen, aktiver Schritt als schwarzes Rechteck */
  .steps {
    display: flex;
    align-items: center;
    align-self: center;
    gap: 2px;
  }
  .step {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 8px;
    border-radius: var(--r-knopf);
    color: var(--slate);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-normal);
    line-height: 14px;
    white-space: nowrap;
    transition:
      color var(--ui-fast) var(--kurve, ease-out),
      background-color var(--p-dauer-bedien) var(--kurve, ease-out);
  }
  .step:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
  .step:hover:not(.active) {
    background: var(--frost);
    color: var(--ink);
  }
}
  .done-dot {
    position: absolute;
    top: 6px;
    right: 5px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--zustand);
  }
  .step.active {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  @media (hover: hover) and (pointer: fine) {
  .step.ahead:not(.active):not(:hover) {
    color: var(--ink-60);
  }
}
  .nr {
    flex: none;
    display: inline-grid;
    place-items: center;
    min-width: 10px;
    font: var(--p-gewicht-normal) var(--p-schrift-11)/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .kante { display: none; }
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
    border-radius: var(--r-knopf-s);
    color: var(--ink-60);
    transition: color var(--ui-fast) var(--kurve, ease-out), background-color var(--ui-fast) var(--kurve, ease-out);
  }
  .more-btn.on {
    color: var(--ink);
    background: var(--frost);
  }
  @media (hover: hover) and (pointer: fine) {
  .more-btn:hover {
    color: var(--ink);
    background: var(--frost);
  }
}
  .more-btn:focus-visible {
    outline: 2px solid var(--fokus);
  }
  .menu {
    position: fixed;
    z-index: 60;
    min-width: 200px;
    padding: 4px;
    background: var(--white);
    border: 1px solid var(--fog);
    box-shadow: var(--schatten-feld);
  }
  .item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte);
    font-size: var(--p-schrift-12);
    text-align: left;
  }
  .item.on {
    background: var(--hover);
  }
  @media (hover: hover) and (pointer: fine) {
  .item:hover {
    background: var(--hover);
  }
}
  .item .hint {
    flex: 1;
    color: var(--tinte-2);
    font-size: var(--p-schrift-11);
  }
  .item kbd {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .step {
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
