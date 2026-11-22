<script lang="ts">
  // Ablauf-Schritte des Arbeitsbereichs (Redesign 2026-11-09): Grundstück · Standort · Baukörper · Grundrisse · Auswerten
  // (Standort seit 18.11.2026, Dok. 59). Klick auf den aktiven Schritt klappt dessen Panel ein/aus. Tasten 1–5 (siehe Workspace).
  // Grenzpunkte auf einer Kante (Nutzer 18.11.2026: „die 4 Schritte als Punkte ikonischer“ als die Reiter), auf der
  // bühnengrünen Kopfleiste: Ring in Bühnentext, voller Punkt = aktiver Schritt, Beschriftung darunter.
  // Erreicht (stepReach: es gibt Inhalt dafür) = heller Ring und Kante in Flieder zum nächsten erreichten Schritt;
  // noch nicht erreicht = gedämpfter Ring, leisere Beschriftung, der Grund steht im Tooltip.
  // Eine Stiftbreite (Ring und Kante 2 px), feste Zellbreite, damit der aktive Schritt nichts verschiebt.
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
      {#if i < STEPS.length - 1}<span class="kante" class:done={reached[s.key] && reached[STEPS[i + 1].key]} aria-hidden="true"></span>{/if}
      <span class="punkt" aria-hidden="true"></span>
      <span class="name">{s.label}</span>
    </button>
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
  .steps {
    --zelle: 92px;
    --ring: 12px;
    --ring-farbe: var(--g-text, #e4f0eb);
    display: flex;
    align-items: center;
  }
  .step {
    position: relative;
    flex: none;
    width: var(--zelle);
    height: 43px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 5px;
    padding: 0;
    border-radius: var(--r-reiter, 5px);
    color: var(--g-text-2, #9db8ad);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 14px;
    white-space: nowrap;
    transition: color var(--ui-fast) var(--kurve, ease-out);
  }
  .step:focus-visible {
    outline: 2px solid var(--v-300, #c8aefa);
    outline-offset: 0;
  }
  .step:hover,
  .step.active {
    color: var(--g-text, #e4f0eb);
  }
  /* noch nicht erreicht: leiser, bleibt aber gut lesbar (≈ 5:1 auf Bühnengrün) */
  .step.ahead:not(.active):not(:hover) {
    color: #8aa59b;
  }
  /* Grenzpunkt: Ring in Bühnentext auf Bühnengrün; aktiv voll in Lavendel */
  .punkt {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    flex: none;
    width: var(--ring);
    height: var(--ring);
    border: 2px solid var(--ring-farbe);
    border-radius: 50%;
    background: var(--g-800, #16332d);
    transition:
      border-color var(--ui-fast) var(--kurve, ease-out),
      background-color 160ms var(--kurve, ease-out);
  }
  .step.ahead .punkt {
    border-color: rgba(228, 240, 235, 0.38);
  }
  .step:hover .punkt {
    border-color: var(--ring-farbe);
    background: var(--g-700, #1f433b);
  }
  /* aktiv: voller Lavendelpunkt (22.11.: Lavendel ist das Licht auf der Bühne) */
  .step.active .punkt {
    border-color: var(--v-300, #c8aefa);
    background: var(--v-300, #c8aefa);
  }
  /* Kante von Ring zu Ring auf der Ringmitte: Punktoberkante = (43 − 12 − 5 − 14) / 2 = 6 px, Mitte 12 px */
  .kante {
    position: absolute;
    top: 11px;
    left: calc(50% + var(--ring) / 2);
    width: calc(var(--zelle) - var(--ring));
    height: 2px;
    background: rgba(228, 240, 235, 0.2);
    pointer-events: none;
  }
  /* erreicht bis zum nächsten erreichten Schritt: Flieder (Violett auf Grün), zieht sich in 180 ms nach */
  .kante::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--v-300, #c8aefa);
    transform: scaleX(0);
    transform-origin: left center;
    transition: transform 180ms var(--kurve, cubic-bezier(0.16, 1, 0.3, 1));
  }
  .kante.done::after {
    transform: scaleX(1);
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
    color: var(--g-text-2, #9db8ad);
    transition: color var(--ui-fast) var(--kurve, ease-out), background-color var(--ui-fast) var(--kurve, ease-out);
  }
  .more-btn:hover,
  .more-btn.on {
    color: var(--g-text, #e4f0eb);
    background: var(--g-hover, rgba(255, 255, 255, 0.08));
  }
  .more-btn:focus-visible {
    outline: 2px solid var(--v-300, #c8aefa);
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
    .kante {
      top: 20.5px;
    }
  }
</style>
