<script lang="ts" generics="K extends string">
  // Vertikale Icon-Leiste (Tabs) mit schwebendem Panel. Persistenz in localStorage (leftSidebarTab/rightSidebarTab).
  import type { Snippet } from 'svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { t } from '../lib/i18n/index.svelte';

  interface Tab {
    key: K;
    icon: string;
    label: string;
  }
  interface Props {
    side: 'left' | 'right';
    tabs: Tab[];
    active: K | null;
    onselect: (k: K | null) => void;
    children: Snippet<[K]>;
  }
  let { side, tabs, active, onselect, children }: Props = $props();
</script>

<div class="tab-wrapper {side}" class:box-visible={!!active}>
  <ul class="tab-list" role="tablist" aria-orientation="vertical" aria-label={side === 'left' ? t('Scenario panels') : t('Analysis panels')}>
    {#each tabs as tab (tab.key)}
      <li class:active={active === tab.key} role="presentation">
        <IconButton
          shape="square"
          size="small"
          icon={tab.icon}
          label={tab.label}
          placement={side === 'left' ? 'right' : 'left'}
          selected={active === tab.key}
          role="tab"
          aria-selected={active === tab.key}
          aria-controls="panel-{side}"
          onclick={() => onselect(active === tab.key ? null : tab.key)}
        />
      </li>
    {/each}
  </ul>
  {#if active}
    <div class="panel" id="panel-{side}" role="tabpanel" tabindex="-1" aria-label={tabs.find((x) => x.key === active)?.label}>
      {@render children(active)}
    </div>
  {/if}
</div>

<style>
  .tab-wrapper {
    position: absolute;
    top: 1rem;
    display: flex;
    align-items: flex-start;
    gap: 0;
    z-index: 20;
    max-height: calc(100% - 6.5rem);
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    pointer-events: auto;
  }
  .left {
    left: 1rem;
    flex-direction: row;
  }
  .right {
    right: 1rem;
    flex-direction: row-reverse;
  }
  .tab-list {
    list-style: none;
    padding: 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    width: var(--tab-width);
    align-items: center;
  }
  .tab-list :global(.ib) {
    border-radius: var(--radius-sm);
    color: var(--grey-700);
    transition: background 0.3s;
  }
  li.active :global(.ib) {
    background: var(--green-200);
  }
  .panel {
    width: 18.5rem;
    max-height: calc(100vh - var(--topbar-height) - 8rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1rem 1rem 1.25rem;
    border-left: 1px solid var(--grey-200);
  }
  .right .panel {
    border-left: none;
    border-right: 1px solid var(--grey-200);
  }
  @media (max-width: 900px) {
    .panel {
      width: min(18.5rem, calc(100vw - 6rem));
    }
  }
</style>
