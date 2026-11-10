<script lang="ts">
  interface Props {
    name?: string;
    email?: string;
    size?: string;
  }
  let { name = '', email = '', size = '2rem' }: Props = $props();
  const initial = $derived((name || email || '?').trim()[0]?.toUpperCase() ?? '?');
  const PALETTE = ['#186d4e', '#23966d', '#9f2f63', '#539cc0', '#286bff', '#dc6803'];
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
