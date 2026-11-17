<script lang="ts">
  interface Props {
    name?: string;
    email?: string;
    size?: string;
  }
  let { name = '', email = '', size = '2rem' }: Props = $props();
  const initial = $derived((name || email || '?').trim()[0]?.toUpperCase() ?? '?');
  // Designsystem D (17.11.): Salbei mit dunkelgrünem Buchstaben, ohne Rahmen – Violett bleibt Zuständen vorbehalten.
</script>

<span class="itemCircle" style:--sz={size} aria-hidden="true">{initial}</span>

<style>
  .itemCircle {
    width: var(--sz);
    height: var(--sz);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: var(--green-100);
    color: var(--grey-700);
    font-weight: 600;
    font-size: calc(var(--sz) * 0.42);
    flex-shrink: 0;
  }
</style>
