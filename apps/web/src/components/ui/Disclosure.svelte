<script lang="ts">
  // Aufklappbare Gruppe mit Piktogramm, Titel und Kurzfassung des Zustands (Redesign 2026-11-09).
  // Zustand je `id` in localStorage, damit Fortgeschrittene ihre Gruppen offen behalten.
  import { untrack, type Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { slide } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { storage } from '../../lib/stores/ui';
  import { tooltip } from '../../lib/actions/tooltip';

  interface Props {
    id: string;
    icon: string;
    title: string;
    summary?: string;
    tone?: 'default' | 'warn';
    /** offen, solange der Nutzer sie nicht zugeklappt hat (Reiter mit wenigen Gruppen) */
    defaultOpen?: boolean;
    children: Snippet;
  }
  let { id, icon, title, summary, tone = 'default', defaultOpen = false, children }: Props = $props();
  let open = $state(untrack(() => storage.get<boolean>(`disclosure:${id}`, defaultOpen)));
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
    <!-- Kurzfassung darf zweizeilig umbrechen; der Volltext steht zusätzlich im Tooltip -->
    {#if summary}<span class="summary" class:warn={tone === 'warn'} use:tooltip={{ text: title, description: summary, placement: 'top' }}>{summary}</span>{/if}
    <span class="chev"><Icon name="chevron-down" size={16} /></span>
  </button>
  {#if open}
    <!-- Höhenanimation beim Auf- und Zuklappen (Briefing 83 §2.6); reduzierte Bewegung: ohne Animation -->
    <div class="content" id={uid} transition:slide={{ duration: prefersReducedMotion.current ? 0 : 240, easing: cubicOut }}>
      {@render children()}
    </div>
  {/if}
</section>

<style>
  .disclosure {
    border-top: 1px solid var(--linie-2);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 12px 2px;
    text-align: left;
    color: var(--ui-text);
    border-radius: var(--r-knopf-s);
  }
  @media (hover: hover) and (pointer: fine) {
  .row:hover .title {
    color: var(--v-500);
  }
}
  .ico {
    color: var(--ui-text-2);
    display: flex;
  }
  .ico.warn,
  .summary.warn {
    color: var(--ui-warn-text);
  }
  .title {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
    white-space: nowrap;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .summary {
    flex: 1;
    min-width: 0;
    text-align: right;
    font-size: var(--p-schrift-12);
    line-height: var(--p-zeile-eng);
    color: var(--ui-text-2);
    overflow: hidden;
    text-wrap: balance;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .chev {
    display: flex;
    color: var(--ui-text-3);
    transition: transform var(--ui-fast) var(--p-kurve-aus);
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
    gap: var(--p-abstand-gruppe); /* Abstände nach Ebenen 02.12.2026: Inhalt 16 > Kind-Stapel 12 > 8 > 4 (vorher Inhalt = Kind 10) */
    padding: 4px 2px var(--p-abstand-gruppe) 32px;
  }
</style>
