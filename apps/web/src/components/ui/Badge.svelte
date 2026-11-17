<script lang="ts">
  import type { Snippet } from 'svelte';
  interface Props {
    tone?: 'green' | 'grey' | 'dark' | 'blue';
    children: Snippet;
  }
  let { tone = 'green', children }: Props = $props();
</script>

<span class="badge {tone}">{@render children()}</span>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    font-size: var(--fs-2xs);
    font-weight: 600;
    padding: 2px 7px;
    border-radius: var(--radius-xs);
    line-height: 1.4;
    white-space: nowrap;
  }
  .green {
    background: var(--green-100);
    color: var(--green-600);
  }
  .grey {
    background: var(--grey-100);
    color: var(--grey-500);
  }
  /* Kennung (Designsystem D): Mono, Großbuchstaben, violette Kante auf Weiß */
  .dark {
    background: var(--white);
    color: var(--blue-500);
    border: 1px solid var(--blue-400);
    font-family: var(--font-family-mono);
    font-weight: 400;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .blue {
    background: var(--blue-50);
    color: var(--blue-500);
  }
</style>
