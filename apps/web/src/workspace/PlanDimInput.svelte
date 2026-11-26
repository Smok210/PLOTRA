<script lang="ts">
  // Maßeingabe am Zeiger (Dok. 57 E1), wie die dynamische Eingabe eines CAD-Programms: beim Ziehen zeigt sie die laufenden Werte
  // (Versatz, Tiefen, Länge, Winkel); eine Zahl, Tab oder ein Klick macht sie zur Eingabe. Tab/Umschalt+Tab wechselt das Feld,
  // Enter übernimmt, Esc bricht ab. Felder nehmen einfache Ausdrücke (3,5+0,24).
  import { formatNumber } from '../lib/util/math';
  import { evalExpr } from '../lib/workspace/planExpr';
  import type { DimField } from '../lib/workspace/planSnapBind';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    fields: DimField[];
    /** Eingabetexte je Feld (null = Wert anzeigen) */
    texts: (string | null)[];
    active: number;
    editing: boolean;
    x: number;
    y: number;
    /** Breite und Höhe des umgebenden Blatts (damit die Eingabe nicht hinausragt) */
    boxW: number;
    boxH: number;
    oninput: (i: number, text: string) => void;
    onactive: (i: number) => void;
    oncommit: () => void;
    oncancel: () => void;
  }
  let { fields, texts, active, editing, x, y, boxW, boxH, oninput, onactive, oncommit, oncancel }: Props = $props();

  const label = (f: DimField): string => {
    switch (f.key) {
      case 'offset': return t('Offset');
      case 'depthLeft':
      case 'depthRight': return t('Depth {room}', { room: f.room ?? '' });
      case 'distance': return t('Clear distance');
      case 'angle': return t('Angle');
      case 'length': return t('Length');
      case 'direction': return t('Direction');
      case 'rotate': return t('Rotate by');
      case 'pierA':
      case 'pierB': return f.side === 'left' ? t('Distance left') : f.side === 'right' ? t('Distance right') : f.side === 'below' ? t('Distance below') : t('Distance above');
    }
  };
  const show = (f: DimField): string => formatNumber(f.value, f.unit === 'm' ? 3 : 1);
  const valid = (i: number): boolean => { const s = texts[i]; return s === null || s === undefined || evalExpr(s, { length: fields[i]?.unit === 'm' }) !== null; };

  let inputs: HTMLInputElement[] = $state([]);
  // aktives Feld fokussieren (beim Öffnen und nach Tab)
  $effect(() => {
    if (!editing) return;
    const el = inputs[active];
    // noch nicht getippt: Inhalt markieren (Tippen ersetzt den Wert); sonst Schreibmarke ans Ende
    if (el && document.activeElement !== el) { el.focus(); if (texts[active] == null) el.select(); else { const n = el.value.length; el.setSelectionRange(n, n); } }
  });
  function onkey(e: KeyboardEvent, i: number) {
    e.stopPropagation();
    if (e.key === 'Tab') {
      e.preventDefault();
      onactive((i + (e.shiftKey ? fields.length - 1 : 1)) % fields.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      oncommit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      oncancel();
    }
  }
    const W = 216;
  // unterhalb des Zeigers, damit Fangsymbol und Fangname (rechts oberhalb) frei bleiben
  const left = $derived(Math.max(8, Math.min(x + 16, boxW - W - 8)));
  const top = $derived(Math.max(8, Math.min(y + 40, boxH - fields.length * 28 - 40)));
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="dim" class:editing style:left="{left}px" style:top="{top}px" style:width="{W}px" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} role="group" aria-label={t('Dimension input')}>
  {#each fields as f, i (f.key)}
    <label class="row" class:active={editing && i === active}>
      <span class="name" title={label(f)}>{label(f)}</span>
      {#if editing}
        <input
          bind:this={inputs[i]}
          class:bad={!valid(i)}
          type="text"
          inputmode="decimal"
          autocomplete="off"
          spellcheck="false"
          value={texts[i] ?? show(f)}
          aria-label={label(f)}
          aria-invalid={!valid(i)}
          onfocus={() => i !== active && onactive(i)}
          oninput={(e) => oninput(i, e.currentTarget.value)}
          onkeydown={(e) => onkey(e, i)}
        />
      {:else}
        <span class="val hk-num">{show(f)}</span>
      {/if}
      <span class="unit">{f.unit}</span>
    </label>
  {/each}
  {#if editing}<span class="foot">{t('Tab next field · Enter apply · Esc cancel')}</span>{:else}<span class="foot">{t('Type a number to enter it')}</span>{/if}
</div>

<style>
  .dim {
    position: absolute;
    z-index: 4;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    font-size: var(--ui-fs-1);
    color: var(--tinte);
    pointer-events: none;
  }
  .dim.editing {
    pointer-events: auto;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 76px 14px;
    align-items: center;
    gap: 6px;
    min-height: 24px;
  }
  .name {
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row.active .name {
    color: var(--v-500);
  }
  .val,
  input {
    font: 500 12px var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  input {
    width: 100%;
    height: 24px;
    padding: 0 6px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
  }
  input:focus {
    outline: none;
    border-color: var(--zustand);
    box-shadow: 0 0 0 1px var(--zustand);
  }
  input.bad {
    border-color: var(--ui-warn-text);
    box-shadow: 0 0 0 1px var(--ui-warn-text);
  }
  .unit {
    color: var(--tinte-2);
  }
  .foot {
    margin-top: 2px;
    color: var(--tinte-2);
    font-size: 11px;
  }
</style>
