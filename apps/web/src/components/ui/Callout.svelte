<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  interface Props {
    level?: 'warning' | 'error' | 'info' | 'neutral';
    ondismiss?: () => void;
    children: Snippet;
  }
  let { level = 'warning', ondismiss, children }: Props = $props();
</script>

<div class="validation {level}" role={level === 'error' ? 'alert' : 'status'}>
  {#if level === 'info' || level === 'neutral'}
    <!-- Statusring wie im Prüfprotokoll der Website: voll = erfüllt, gestrichelt = Hinweis -->
    <span class="ring" aria-hidden="true"></span>
  {:else}
    <Icon name="alert" size={15} />
  {/if}
  <div class="txt">{@render children()}</div>
  {#if ondismiss}
    <button class="dismiss" aria-label={t('Dismiss')} onclick={ondismiss}><Icon name="x" size={14} /></button>
  {/if}
</div>

<style>
  /* Website-Sprache: Prüfhinweis auf Salbei (info), Hinweis offen (neutral), Verstoß gelborange und Fehler rot als
     App-Ausnahme. Getönte Fläche ohne Rahmen, Radius 6. */
  .validation {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-klein);
    padding: 8px 10px;
    border-radius: var(--r-kasten);
  }
  .validation > :global(svg) {
    flex: none;
    margin-top: 1px;
  }
  .ring {
    flex: none;
    width: 9px;
    height: 9px;
    margin-top: 4px;
    border-radius: 50%;
    border: 1.5px solid var(--tinte); /* Statusring zeichnet wie ein Icon: 1,5 px */
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .warning {
    color: var(--ui-warn-text);
    background: var(--ui-warn-soft);
  }
  .warning > :global(svg) {
    color: var(--ui-warn);
  }
  .error {
    color: var(--ui-danger);
    background: var(--ui-danger-soft);
  }
  .info {
    color: var(--tinte);
    background: var(--salbei);
  }
  .neutral {
    color: var(--tinte-2);
    background: var(--flaeche-plan);
  }
  .neutral .ring {
    border: 1.5px dashed var(--tinte-2);
  }
  .dismiss {
    color: inherit;
    display: flex;
    padding: 2px;
    border-radius: var(--r-marke);
  }
  @media (hover: hover) and (pointer: fine) {
  .dismiss:hover {
    background: color-mix(in srgb, var(--graphite-100) 6%, transparent);
  }
}
</style>
