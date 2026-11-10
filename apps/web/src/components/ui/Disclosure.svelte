<script lang="ts">
  // Aufklappbare Gruppe mit Piktogramm, Titel und Kurzfassung des Zustands (Redesign 2026-11-09).
  // Zustand je `id` in localStorage, damit Fortgeschrittene ihre Gruppen offen behalten.
  import { untrack, type Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { storage } from '../../lib/stores/ui';

  interface Props {
    id: string;
    icon: string;
    title: string;
    summary?: string;
    tone?: 'default' | 'warn';
    children: Snippet;
  }
  let { id, icon, title, summary, tone = 'default', children }: Props = $props();
  let open = $state(untrack(() => storage.get<boolean>(`disclosure:${id}`, false)));
  function toggle() {
    open = !open;
    storage.set(`disclosure:${id}`, open);
  }
  const uid = `dsc-${Math.random().toString(36).slice(2, 8)}`;
</script>

<section class="disclosure" class:open>
  <button type="button" class="row" aria-expanded={open} aria-controls={uid} onclick={toggle}>
    <span class="ico" class:warn={tone === 'warn'}><Icon name={icon} size={18} /></span>
    <span class="title">{title}</span>
    {#if summary}<span class="summary" class:warn={tone === 'warn'}>{summary}</span>{/if}
    <span class="chev"><Icon name="chevron-down" size={16} /></span>
  </button>
  {#if open}
    <div class="content" id={uid}>
      {@render children()}
    </div>
  {/if}
</section>

<style>
  .disclosure {
    border-top: 1px solid var(--ui-line);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 11px 2px;
    text-align: left;
    color: var(--ui-text);
    border-radius: var(--ui-r-sm);
  }
  .row:hover .title {
    color: var(--ui-accent-ink);
  }
  .ico {
    color: var(--ui-text-2);
    display: flex;
  }
  .ico.warn,
  .summary.warn {
    color: var(--ui-warn);
  }
  .title {
    font-size: var(--ui-fs-2);
    font-weight: 600;
    white-space: nowrap;
    transition: color var(--ui-fast);
  }
  .summary {
    flex: 1;
    min-width: 0;
    text-align: right;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chev {
    display: flex;
    color: var(--ui-text-3);
    transition: transform var(--ui-fast) var(--ui-ease);
    margin-left: auto;
  }
  .summary + .chev {
    margin-left: 0;
  }
  .open .chev {
    transform: rotate(180deg);
  }
  .content {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 2px 2px 14px 30px;
    animation: dsc-in 160ms var(--ui-ease);
  }
  @keyframes dsc-in {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
  }
</style>
