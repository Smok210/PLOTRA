<script lang="ts">
  // Verwaltung · Funktionsschalter (feature_flags): bekannte Schalter mit Beschreibung (apps/api lib/admin.ts FLAGS) und weitere
  // aus der Datenbank. Umschalten wirkt sofort und steht im Protokoll.
  import Toggle from '../../components/ui/Toggle.svelte';
  import { adminApi, type AdminFlag } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';

  let flags = $state<AdminFlag[] | null>(null);
  $effect(() => {
    adminApi.flags().then((r) => (flags = r.flags), (e) => notify.error(e instanceof Error ? e.message : String(e)));
  });
  async function set(f: AdminFlag, v: boolean) {
    try {
      flags = (await adminApi.setFlag(f.key, v)).flags;
      notify.success(`${f.label}: ${v ? 'an' : 'aus'}`);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
</script>

{#if flags}
  <ul class="flags">
    {#each flags as f (f.key)}
      <li>
        <div>
          <strong>{f.label}</strong>
          <code>{f.key}</code>
          {#if f.description}<p>{f.description}</p>{/if}
        </div>
        <Toggle checked={f.enabled} label={f.label} hideLabel onchange={(v) => set(f, v)} />
      </li>
    {/each}
  </ul>
{:else}<p class="muted">Lädt …</p>{/if}

<style>
  .flags {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--linie-2, var(--linie));
  }
  li:last-child {
    border-bottom: 0;
  }
  strong {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    margin-right: 8px;
  }
  code {
    font: var(--p-schrift-12) var(--font-family-mono);
    color: var(--tinte-2);
  }
  p {
    margin: 4px 0 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
    max-width: 60ch;
  }
  .muted {
    color: var(--tinte-2);
  }
</style>
