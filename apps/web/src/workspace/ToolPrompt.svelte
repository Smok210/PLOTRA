<script lang="ts">
  // Hinweisleiste über der Werkzeugleiste (D, 17.11.: weiße schwebende Fläche, Tasten als <kbd>) + HUD (Geschosse, Breite, Höhe, Fläche).
  import Icon from '../components/ui/Icon.svelte';
  import Slider from '../components/ui/Slider.svelte';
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
  // Baukörpertiefe vor dem Zeichnen (Nutzer 11.12.2026): Regler in 0,5-m-Schritten; eine beim Zeichnen getippte Zahl setzt ihn ebenfalls
  const DEPTH_MIN = 6;
  const DEPTH_MAX = 30;
  /** Fokus nach dem Ziehen zurück an die Szene: Enter, Pfeile und Ziffern steuern wieder das Zeichenwerkzeug */
  function releaseFocus() {
    (document.activeElement as HTMLElement | null)?.blur?.();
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
    <!-- Tasten des Reglers (Pfeile, Ziffern im Feld) nicht an das Zeichenwerkzeug weitergeben -->
    <div class="depth-slider" role="presentation" onkeydown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') releaseFocus(); }}>
      <Slider label={t('Depth')} unit="m" value={ws.drawWidth} min={DEPTH_MIN} max={DEPTH_MAX} step={0.5} decimals={1} oninput={(v) => ws.setDrawWidth(v)} onchange={(v) => { ws.setDrawWidth(v); releaseFocus(); }} />
    </div>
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
    flex-wrap: wrap;
    justify-content: center;
    align-items: center;
    gap: 2px;
    max-width: 100%;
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
  .depth-slider {
    width: 15rem;
    padding: 0 8px;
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
