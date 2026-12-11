<script lang="ts">
  // Hinweisleiste über der Werkzeugleiste (D, 17.11.: weiße schwebende Fläche, Tasten als <kbd>) + HUD (Geschosse, Breite, Höhe, Fläche).
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  let dismissed = $state<string | null>(null);

  const text = $derived.by(() => {
    const s = ws.drawSnapshot;
    if (ws.tool === 'building') {
      if (s?.phase === 'height') return 'height';
      // line mode: the alignment selector replaces the hint (user request)
      return ws.buildingMode === 'polygon' ? 'polygon' : null;
    }
    if (ws.tool === 'zone') return ws.parcelMode ? null : ws.zoneTool === 'tree' ? 'tree' : 'zone';
    if (ws.transformMode === 'move') return 'move';
    if (ws.transformMode === 'rotate') return 'rotate';
    return null;
  });
  const hud = $derived(ws.drawSnapshot?.hud ?? null);
  // choose the facade alignment of the line tool before (and while) drawing
  const showAlign = $derived(ws.tool === 'building' && ws.buildingMode === 'polyline' && !ws.readOnly && ws.drawSnapshot?.phase !== 'height');
  const ALIGNS = [
    ['left', 'Left', 'align-left'],
    ['center', 'Center', 'align-center'],
    ['right', 'Right', 'align-right']
  ] as const;
  // Baukörpertiefe vor dem Zeichnen (Nutzer 11.12.2026): übliche Tiefen als Schnellwahl, dazu ein Feld für jede andere
  const DEPTHS = [10, 12, 14, 16] as const;
  let depthDraft = $state<string | null>(null);
  const depthText = $derived(depthDraft ?? formatNumber(ws.drawWidth, 1));
  function commitDepth() {
    if (depthDraft === null) return;
    const v = parseFloat(depthDraft.replace(',', '.'));
    depthDraft = null;
    if (Number.isFinite(v) && v > 0) ws.setDrawWidth(v);
  }

  // Hint texts: one translatable sentence per tool; the {placeholders} are rendered as key caps (<kbd class="prompt-key">).
  const KEYS: Record<string, string> = { arrows: '←/↑/→', enter: 'Enter ↵', esc: 'Esc', p: 'P', l: 'L' };
  function message(k: string): string {
    switch (k) {
      case 'line':
        return t('Click to place vertices. {arrows} to set the alignment. Type a number to set the width. Double-click or {enter} to finish. Press {p} for freeform polygon.');
      case 'polygon':
        return t('Click to place vertices. Double-click or {enter} to finish. Press {l} for line.');
      case 'height':
        return t('Move up/down to set the number of floors, or type a height. Click or {enter} to confirm.');
      case 'zone':
        return t('Click to place vertices. Double-click or {enter} to finish.');
      case 'tree':
        return t('Click to plant a tree. {esc} to stop.');
      case 'move':
      case 'rotate':
        // Nutzer 11.11.2026: Schritt-für-Schritt-Hinweis (Basispunkt/Zielpunkt bzw. Drehpunkt) zeigt der Viewport
        return '';
    }
    return '';
  }
  function keyParts(s: string): { text: string; key: boolean }[] {
    return s
      .split(/(\{\w+\})/)
      .filter(Boolean)
      .map((x) => {
        const m = /^\{(\w+)\}$/.exec(x);
        return m && m[1] in KEYS ? { text: KEYS[m[1]], key: true } : { text: x, key: false };
      });
  }
</script>

<div class="prompt-stack">
{#if showAlign}
  <!-- mousedown preventDefault: the buttons must not take the focus, so Enter / arrows keep driving the draw tool -->
  <div class="draw-align" role="radiogroup" aria-label={t('Alignment')}>
    <span class="draw-align-lbl">{t('Alignment')}</span>
    {#each ALIGNS as [v, l, ic] (v)}
      <button
        role="radio"
        aria-checked={ws.drawAlignment === v}
        class:checked={ws.drawAlignment === v}
        title={t(l)}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => ws.setDrawAlignment(v)}
      >
        <Icon name={ic} size={16} /><span>{t(l)}</span>
      </button>
    {/each}
    <span class="draw-sep" aria-hidden="true"></span>
    <span class="draw-align-lbl" id="draw-depth-lbl">{t('Depth')}</span>
    {#each DEPTHS as d (d)}
      <button
        role="radio"
        aria-checked={Math.abs(ws.drawWidth - d) < 0.05}
        class:checked={Math.abs(ws.drawWidth - d) < 0.05}
        title={t('Building depth {n} m', { n: d })}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => ws.setDrawWidth(d)}
      >
        <span>{d}</span>
      </button>
    {/each}
    <label class="depth-field" class:checked={!DEPTHS.some((d) => Math.abs(ws.drawWidth - d) < 0.05)}>
      <input
        type="text"
        inputmode="decimal"
        aria-labelledby="draw-depth-lbl"
        value={depthText}
        oninput={(e) => (depthDraft = e.currentTarget.value)}
        onblur={commitDepth}
        onkeydown={(e) => {
          // Tasten des Feldes nicht an das Zeichenwerkzeug weitergeben (Ziffern, Enter, Pfeile)
          e.stopPropagation();
          if (e.key === 'Enter') { commitDepth(); e.currentTarget.blur(); }
          if (e.key === 'Escape') { depthDraft = null; e.currentTarget.blur(); }
        }}
      /><span class="readout-unit">m</span>
    </label>
  </div>
{/if}

{#if text && dismissed !== text && message(text)}
  <div class="tool-prompt" role="status" aria-live="polite">
    <span class="msg">
      {#each keyParts(message(text)) as part, i (i)}{#if part.key}<kbd class="prompt-key">{part.text}</kbd>{:else}{part.text}{/if}{/each}
    </span>
    <span class="prompt-divider"></span>
    <button class="prompt-dismiss" aria-label={t('Dismiss hint')} onclick={() => (dismissed = text)}><Icon name="x" size={14} /></button>
  </div>
{/if}

</div>

{#if hud && ws.tool === 'zone'}
  <!-- zone readout: angle at the last vertex, segment length (type a number to set it), vertical, height -->
  <div class="tool-readout" style:left="{hud.x + 18}px" style:top="{hud.y + 10}px" aria-live="polite">
    {#if hud.angle !== null && hud.angle !== undefined}
      <div class="readout-row"><Icon name="rotate" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{hud.angle.toFixed(1)}</span> <span class="readout-unit">°</span></span></div>
    {/if}
    {#if hud.length !== null && hud.length !== undefined}
      <div class="readout-row editable"><Icon name="arrow-right" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{ws.drawSnapshot?.typed || hud.length.toFixed(1)}</span> <span class="readout-unit">m</span></span></div>
    {/if}
    <div class="readout-row"><Icon name="arrow-up" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">0.0</span> <span class="readout-unit">m</span></span></div>
  </div>
{/if}

{#if hud && ws.tool === 'building'}
  <div class="tool-readout" style:left="{hud.x + 18}px" style:top="{hud.y + 10}px" aria-live="polite">
    <div class="readout-row"><Icon name="layers" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{hud.floors}</span></span></div>
    {#if hud.width}
      <div class="readout-row"><Icon name="arrow-right" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{hud.width.toFixed(1)}</span> <span class="readout-unit">m</span></span></div>
    {/if}
    <div class="readout-row"><Icon name="arrow-up" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{hud.height.toFixed(1)}</span> <span class="readout-unit">m</span></span></div>
    <div class="readout-row"><Icon name="grid" size={14} class="readout-icon" /><span class="readout-value"><span class="readout-number">{formatNumber(hud.area, 1)}</span> <span class="readout-unit">m²</span></span></div>
    {#if ws.drawSnapshot?.typed}<div class="typed">{ws.drawSnapshot.typed}</div>{/if}
  </div>
{/if}

<style>
  /* Website-Sprache: Hinweis als Schwebepanel (weiß, Radius 10, Haarlinie + Schwebeschatten), Tasten als Kürzel-Marke
     (Salbei, Geist Mono Variable), Maße in Geist Mono Variable; der tippbare Wert trägt eine violette Kante. */
  .readout-row.editable .readout-value {
    box-shadow: inset 0 0 0 1px var(--v-300);
  }
  .tool-prompt {
    display: flex;
    align-items: center;
    gap: 8px;
    background: var(--white);
    color: var(--tinte);
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    padding: 8px 8px 8px 12px;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    max-width: 100%;
  }
  .prompt-stack {
    position: absolute;
    left: var(--ws-mitte, 50%);
    bottom: calc(var(--ws-unten, 64px) + 12px + var(--ws-nav-h, 0px));
    transform: translateX(-50%);
    z-index: 26;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: max-content;
    max-width: min(44rem, calc(var(--ws-frei, 100%) - 2rem));
    pointer-events: none;
  }
  .prompt-stack > * {
    pointer-events: auto;
  }
  @media (prefers-reduced-motion: no-preference) {
    .tool-prompt,
    .draw-align {
      animation: hint-fade var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
  }
  .draw-align {
    display: flex;
    align-items: center;
    gap: 2px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    padding: 4px;
    font-size: var(--p-schrift-12);
  }
  .draw-align-lbl {
    color: var(--tinte-2);
    padding: 0 6px 0 8px;
  }
  .draw-align button {
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--h-bedien);
    padding: 0 10px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    font-weight: var(--p-gewicht-betont);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .draw-align button:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .draw-align button.checked {
    background: var(--v-50);
    color: var(--v-500);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
  .draw-sep {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--linie);
  }
  .depth-field {
    display: flex;
    align-items: center;
    gap: 4px;
    height: var(--h-bedien);
    padding: 0 8px;
    margin-left: 2px;
    border-radius: var(--r-knopf-s);
    box-shadow: inset 0 0 0 1px var(--linie);
    color: var(--tinte);
  }
  .depth-field.checked {
    box-shadow: inset 0 0 0 1px var(--zustand);
    background: var(--v-50);
  }
  .depth-field input {
    width: 3.2em;
    border: 0;
    background: transparent;
    text-align: right;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: inherit;
    outline: none;
  }
  .prompt-key {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-klein) var(--font-family-mono);
    padding: 1px 6px;
    border-radius: calc(var(--p-radius-bedien) / 2);
    background: var(--salbei);
    color: var(--tinte);
    white-space: nowrap;
  }
  .prompt-divider {
    width: 1px;
    height: 16px;
    background: var(--linie);
  }
  .prompt-dismiss {
    color: var(--tinte-2);
    display: flex;
    padding: 4px;
    border-radius: var(--r-knopf-s);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .prompt-dismiss:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  /* Live-Messwerte am Cursor */
  .tool-readout {
    position: fixed;
    z-index: 10000;
    background: var(--white);
    border-radius: var(--r-kasten);
    box-shadow: var(--ui-float-shadow);
    padding: 8px 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    pointer-events: none;
    font-size: var(--p-schrift-12);
    min-width: 6.5rem;
  }
  .readout-row {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--tinte-2);
  }
  .readout-value {
    flex: 1;
    text-align: right;
    border-radius: var(--r-marke);
    padding: 1px 4px;
    color: var(--tinte);
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .readout-unit {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  /* getippter Wert = Wertmarke */
  .typed {
    align-self: flex-end;
    margin-top: 2px;
    padding: 2px 6px;
    border-radius: var(--r-marke);
    background: var(--v-500);
    color: var(--white);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  @keyframes hint-fade {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
