<script lang="ts">
  // Werkzeugleiste des Grundriss-Editors (Dok. 57 E3): Auswahl und Zeichenwerkzeuge wie in einem CAD-Programm, senkrecht am rechten
  // Rand des Plans (Designsystem D: ruhig, Symbole mit Tooltip und Kürzel). Der Zustand liegt im Plan-Blatt (planDrawMode.svelte.ts).
  import IconButton from '../components/ui/IconButton.svelte';
  import { DRAW_TOOLS, type DrawTool } from '../lib/workspace/planDraw';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    tool: DrawTool | null;
    guides: number;
    onselect: (tool: DrawTool | null) => void;
    onclearguides: () => void;
  }
  let { tool, guides, onselect, onclearguides }: Props = $props();
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_interactive_supports_focus -->
<div class="tools" role="toolbar" aria-orientation="vertical" aria-label={t('Drawing tools')} onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()}>
  {#each DRAW_TOOLS as d (d.key)}
    <IconButton shape="square" size="small" icon={d.icon} label={t(d.label)} description={d.key} placement="left" selected={tool === d.tool} pressed={tool === d.tool} onclick={() => onselect(d.tool)} />
    {#if d.tool === null}<span class="sep" aria-hidden="true"></span>{/if}
  {/each}
  {#if guides > 0}
    <span class="sep" aria-hidden="true"></span>
    <IconButton shape="square" size="small" icon="eraser" label={t('Remove construction lines')} description={t('{n} lines', { n: guides })} placement="left" onclick={onclearguides} />
  {/if}
</div>

<style>
  /* rechts: links oben liegen Leiste und Befundliste des Bearbeitens */
  .tools {
    position: absolute;
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    z-index: 2;
  }
  .sep {
    width: 18px;
    height: 1px;
    margin: 3px 0;
    background: var(--linie);
  }
</style>
