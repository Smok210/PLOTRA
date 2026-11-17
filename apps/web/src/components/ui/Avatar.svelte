<script lang="ts">
  interface Props {
    name?: string;
    email?: string;
    size?: string;
  }
  let { name = '', email = '', size = '2rem' }: Props = $props();
  const initial = $derived((name || email || '?').trim()[0]?.toUpperCase() ?? '?');
  // Designsystem D: nur Töne der vier Farben (Dunkelgrün, Grünblau, Violett, Grau aus Dunkelgrün)
  const PALETTE = ['#16332f', '#2c7a6e', '#5b4ba3', '#4a3c8c', '#2a4a45', '#5c706c'];
  const color = $derived(PALETTE[[...(email || name)].reduce((s, c) => s + c.charCodeAt(0), 0) % PALETTE.length]);
</script>

<span class="itemCircle" style:--sz={size} style:background={color} aria-hidden="true">{initial}</span>

<style>
  .itemCircle {
    width: var(--sz);
    height: var(--sz);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--white);
    font-weight: 600;
    font-size: calc(var(--sz) * 0.45);
    border: 1px solid rgba(255, 255, 255, 0.5);
    flex-shrink: 0;
  }
</style>
