<script lang="ts">
  // Auswahl des Arbeitsmodus (Dok. 61 §3.2): drei Karten mit Kurzname, Untertitel, Symbol und Beispielsatz.
  // Registrierung („Womit starten Sie?“), einmalige Auswahl beim ersten Start und Einstellungen.
  import Icon from '../ui/Icon.svelte';
  import { MODE_PRESETS, WORK_MODES, type WorkMode } from '../../lib/modes/presets';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    value: WorkMode;
    onchange?: (m: WorkMode) => void;
    /** ohne Beispielsatz (Einstellungen) */
    compact?: boolean;
  }
  let { value = $bindable(), onchange, compact = false }: Props = $props();

  function pick(m: WorkMode) {
    value = m;
    onchange?.(m);
  }
  function key(e: KeyboardEvent, i: number) {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = WORK_MODES[(i + d + WORK_MODES.length) % WORK_MODES.length]!;
    pick(next);
    ((e.currentTarget as HTMLElement).parentElement?.children[WORK_MODES.indexOf(next)] as HTMLElement | undefined)?.focus();
  }
</script>

<div class="cards" class:compact role="radiogroup" aria-label={t('Work mode')}>
  {#each WORK_MODES as m, i (m)}
    {@const p = MODE_PRESETS[m]}
    <button
      type="button"
      role="radio"
      aria-checked={value === m}
      tabindex={value === m ? 0 : -1}
      class="card"
      class:selected={value === m}
      onclick={() => pick(m)}
      onkeydown={(e) => key(e, i)}
    >
      <span class="icon" aria-hidden="true"><Icon name={p.icon} size={20} /></span>
      <span class="text">
        <strong>{p.label()}</strong>
        <span class="sub">{p.subtitle()}</span>
        {#if !compact}<span class="example">{p.example()}</span>{/if}
      </span>
    </button>
  {/each}
</div>

<style>
  .cards {
    display: grid;
    gap: 8px;
  }
  /* Wahlfelder wie in der Registrierung: Haarlinie, gewählt = Auswahlkante violett mit Fliederhauch */
  .card {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    text-align: left;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 12px;
    background: var(--white);
    color: var(--tinte);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .card:hover:not(.selected) {
    border-color: var(--linie-knopf);
  }
}
  .card.selected {
    border-color: var(--zustand);
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    flex-shrink: 0;
    border-radius: var(--r-knopf-s);
    background: var(--flaeche);
    color: var(--tinte-2);
  }
  .card.selected .icon {
    background: var(--white);
    color: var(--v-500);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  strong {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
  }
  .sub {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .example {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    font-style: italic;
    margin-top: 2px;
  }
  .compact .card {
    padding: 10px 12px;
  }
  @media (min-width: 720px) {
    .compact {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }
</style>
