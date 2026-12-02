<script lang="ts">
  // Projektbrief des Assistenten (set_brief, Dok. 88): Zusammenfassung, Entscheidungen mit Herkunft, geplante Varianten,
  // offene Punkte. Herkunft: Nutzer, Grundstück, Vorschlag (vom Nutzer angenommen), Annahme (zu bestätigen).
  import type { Brief } from './types';
  import { t } from '../../lib/i18n/index.svelte';

  let { brief, compact = false }: { brief: Brief; compact?: boolean } = $props();
  const SOURCE: Record<Brief['decisions'][number]['source'], string> = { user: 'Your input', site: 'Site', proposed: 'Proposal', assumed: 'Assumption' };
  let open = $state(!compact);
</script>

<section class="brief" aria-label={t('Project brief')}>
  <header>
    <span class="kicker">{t('Project brief')}</span>
    <h3>{brief.title}</h3>
  </header>
  <p class="summary">{brief.summary}</p>
  {#if compact}
    <button class="more" aria-expanded={open} onclick={() => (open = !open)}>{open ? t('Hide decisions') : t('Show {n} decisions', { n: brief.decisions.length })}</button>
  {/if}
  {#if open}
    <ul class="decisions">
      {#each brief.decisions as d, i (i)}
        <li>
          <span class="topic">{d.topic}</span>
          <span class="value">{d.value}{#if d.note}<span class="note">{d.note}</span>{/if}</span>
          <span class="src {d.source}">{t(SOURCE[d.source] ?? 'Assumption')}</span>
        </li>
      {/each}
    </ul>
    {#if brief.variants?.length}
      <div class="block">
        <span class="label">{t('Planned variants')}</span>
        <ol class="variants">
          {#each brief.variants as v, i (i)}<li><b>{v.name}</b> – {v.idea}</li>{/each}
        </ol>
      </div>
    {/if}
    {#if brief.openPoints?.length}
      <div class="block">
        <span class="label">{t('Open points')}</span>
        <ul class="open">
          {#each brief.openPoints as p, i (i)}<li>{p}</li>{/each}
        </ul>
      </div>
    {/if}
  {/if}
</section>

<style>
  .brief {
    background: var(--white);
    /* kein farbiger Rand links (Regel 02.12.2026): Haarlinie ringsum */
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--fs-ui);
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .kicker {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  h3 {
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    margin: 0;
    letter-spacing: -0.01em;
  }
  .summary {
    margin: 0;
    color: var(--tinte);
    line-height: var(--p-zeile-klein);
  }
  .more {
    align-self: flex-start;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    text-decoration: underline;
  }
  .decisions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .decisions li {
    display: grid;
    grid-template-columns: minmax(70px, 30%) 1fr auto;
    gap: 8px;
    align-items: baseline;
    padding: 4px 0;
    border-top: 1px solid var(--linie-2, var(--linie));
  }
  .topic {
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .value {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .note {
    font-weight: var(--p-gewicht-normal);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .src {
    font-size: 10.5px;
    font-weight: var(--p-gewicht-betont);
    border-radius: var(--r-marke);
    padding: 1px 6px;
    white-space: nowrap;
    background: var(--segment);
    color: var(--tinte-2);
  }
  .src.user {
    background: var(--tinte);
    color: var(--white);
  }
  .src.site {
    background: color-mix(in srgb, var(--v-300) 22%, var(--white));
    color: var(--tinte);
  }
  .src.assumed {
    background: transparent;
    border: 1px dashed var(--tinte-2);
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .label {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .variants,
  .open {
    margin: 0;
    padding-left: 16px;
    color: var(--tinte);
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
</style>
