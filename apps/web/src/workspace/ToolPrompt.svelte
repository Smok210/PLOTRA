<script lang="ts">
  // Grüne Hint-Pill über der Toolbar + HUD (Geschosse, Breite, Höhe, Fläche).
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
    if (ws.tool === 'zone') return ws.parcelMode ? null : 'zone';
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

  // Hint texts: one translatable sentence per tool; the {placeholders} are rendered as key caps (<b class="prompt-key">).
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
  </div>
{/if}

{#if text && dismissed !== text && message(text)}
  <div class="tool-prompt" role="status" aria-live="polite">
    <span class="msg">
      {#each keyParts(message(text)) as part, i (i)}{#if part.key}<b class="prompt-key">{part.text}</b>{:else}{part.text}{/if}{/each}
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
  .readout-row.editable .readout-value {
    outline: 1px solid var(--grey-300);
    background: var(--white);
  }
  .tool-prompt {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    background: var(--green-600);
    color: var(--green-50);
    font-size: var(--fs-sm);
    padding: 0.5rem 0.9rem;
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    max-width: 100%;
    animation: hint-fade 0.4s ease-out;
  }
  .prompt-stack {
    position: absolute;
    left: 50%;
    bottom: 4.75rem;
    transform: translateX(-50%);
    z-index: 26;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    width: max-content;
    max-width: min(44rem, calc(100% - 2rem));
    pointer-events: none;
  }
  .prompt-stack > * {
    pointer-events: auto;
  }
  .draw-align {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    padding: 0.25rem;
    font-size: var(--fs-xs);
  }
  .draw-align-lbl {
    color: var(--grey-500);
    padding: 0 0.4rem;
  }
  .draw-align button {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.3rem 0.55rem;
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    color: var(--grey-600);
  }
  .draw-align button:hover {
    background: var(--grey-100);
  }
  .draw-align button.checked {
    background: var(--green-100);
    color: var(--green-500);
    border-color: var(--green-300);
  }
  .prompt-key {
    font-weight: 600;
    color: var(--white);
  }
  .prompt-divider {
    width: 1px;
    align-self: stretch;
    background: rgba(255, 255, 255, 0.25);
  }
  .prompt-dismiss {
    color: inherit;
    display: flex;
  }
  .tool-readout {
    position: fixed;
    z-index: 10000;
    background: var(--white);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
    padding: 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    pointer-events: none;
    font-size: var(--fs-xs);
    min-width: 6.5rem;
  }
  .readout-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--grey-500);
  }
  .readout-value {
    flex: 1;
    text-align: right;
    background: var(--grey-100);
    border-radius: var(--radius-xs);
    padding: 1px 6px;
    color: var(--grey-700);
    font-variant-numeric: tabular-nums;
  }
  .readout-unit {
    color: var(--grey-400);
  }
  .typed {
    text-align: right;
    color: var(--green-600);
    font-weight: 600;
  }
  @keyframes hint-fade {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
