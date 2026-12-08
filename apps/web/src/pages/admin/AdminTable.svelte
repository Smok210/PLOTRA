<script lang="ts" generics="R extends { id: string }">
  // Verwaltung: Tabelle aus einer Spaltenbeschreibung (Suche, Filter, Sortierung, Seiten). Neue Spalten oder Filter werden nur
  // beschrieben (columns/filters), nicht neu gebaut; die Daten lädt `load` mit den aktuellen Parametern vom Server.
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Select from '../../components/ui/Select.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import type { ListParams, ListResult } from '../../lib/api/admin';
  import type { Column, Filter } from './adminTypes';
  import type { Snippet } from 'svelte';

  interface Props {
    columns: Column<R>[];
    load: (p: ListParams) => Promise<ListResult<R>>;
    filters?: Filter[];
    /** feste Filterwerte von außen (z. B. Projekte eines Nutzers) */
    fixed?: Record<string, string>;
    placeholder?: string;
    pageSize?: number;
    defaultSort?: string;
    selected?: string | null;
    onrow?: (row: R) => void;
    /** zum Neuladen von außen erhöhen (nach einer Änderung) */
    reload?: number;
    /** Knöpfe rechts in der Leiste; erhalten die aktuellen Such- und Filterwerte (z. B. für einen Export) */
    toolbar?: Snippet<[ListParams]>;
    /** Anfangswerte der Filter (z. B. aus der Adresse: ?status=BANNED) */
    initial?: Record<string, string>;
  }
  let { columns, load, filters = [], fixed = {}, placeholder = 'Suchen …', pageSize = 50, defaultSort, selected = null, onrow, reload = 0, toolbar, initial = {} }: Props = $props();

  let q = $state('');
  // svelte-ignore state_referenced_locally
  let sort = $state<string | undefined>(defaultSort); // Anfangswert; danach wählt der Nutzer
  let dir = $state<'asc' | 'desc'>('desc');
  let offset = $state(0);
  // svelte-ignore state_referenced_locally
  let values = $state<Record<string, string>>({ ...initial }); // Anfangswerte; danach wählt der Nutzer
  let data = $state<ListResult<R> | null>(null);
  let error = $state('');
  let loading = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  async function fetchNow() {
    const my = ++seq;
    loading = true;
    try {
      const res = await load({ q: q || undefined, sort, dir, limit: pageSize, offset, ...values, ...fixed });
      if (my !== seq) return;
      data = res;
      error = '';
    } catch (e) {
      if (my === seq) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (my === seq) loading = false;
    }
  }
  $effect(() => {
    // Abhängigkeiten: Seite, Sortierung, Filter, äußerer Anstoß
    void [sort, dir, offset, JSON.stringify(values), JSON.stringify(fixed), reload];
    void fetchNow();
  });
  function onSearch(v: string) {
    q = v;
    clearTimeout(timer);
    timer = setTimeout(() => {
      offset = 0;
      void fetchNow();
    }, 250);
  }
  function toggleSort(c: Column<R>) {
    if (!c.sort) return;
    if (sort === c.sort) dir = dir === 'asc' ? 'desc' : 'asc';
    else {
      sort = c.sort;
      dir = c.align === 'right' ? 'desc' : 'asc';
    }
    offset = 0;
  }
  /** aktuelle Suche, Sortierung und Filter ohne Seite (für Export) */
  const params = $derived<ListParams>({ q: q || undefined, sort, dir, ...values, ...fixed });
  const pages = $derived(data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1);
  const page = $derived(Math.floor(offset / pageSize) + 1);
</script>

<div class="at">
  <div class="bar">
    <SearchInput value={q} {placeholder} label={placeholder} oninput={onSearch} />
    {#each filters as f (f.key)}
      <Select
        value={values[f.key] ?? ''}
        ariaLabel={f.label}
        options={[{ value: '', label: f.label }, ...f.options]}
        onchange={(v) => {
          values = { ...values, [f.key]: String(v ?? '') };
          offset = 0;
        }}
      />
    {/each}
    <span class="count">{data ? `${data.total.toLocaleString('de-DE')} Einträge` : ''}</span>
    {@render toolbar?.(params)}
  </div>
  {#if error}<p class="err">{error}</p>{/if}
  <div class="wrap" class:busy={loading}>
    <table>
      <thead>
        <tr>
          {#each columns as c (c.key)}
            <th class:r={c.align === 'right'} aria-sort={sort === c.sort && c.sort ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
              {#if c.sort}
                <button type="button" class="sort" onclick={() => toggleSort(c)}>{c.label}{#if sort === c.sort}<span class="arrow">{dir === 'asc' ? '↑' : '↓'}</span>{/if}</button>
              {:else}{c.label}{/if}
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each data?.rows ?? [] as row (row.id)}
          <tr class:sel={selected === row.id} class:click={!!onrow} onclick={() => onrow?.(row)} onkeydown={(e) => e.key === 'Enter' && onrow?.(row)} tabindex={onrow ? 0 : undefined}>
            {#each columns as c (c.key)}
              {@const tone = c.tone?.(row)}
              <td class:r={c.align === 'right'} class:mono={c.mono}>
                {#if tone}<span class="tag {tone}">{c.cell(row)}</span>{:else}{c.cell(row)}{/if}
                {#if c.sub}{@const s = c.sub(row)}{#if s}<span class="sub">{s}</span>{/if}{/if}
              </td>
            {/each}
          </tr>
        {:else}
          <tr><td class="empty" colspan={columns.length}>{loading ? 'Lädt …' : 'Keine Einträge'}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if pages > 1}
    <div class="pager">
      <IconButton icon="chevron-left" size="small" label="Vorige Seite" disabled={page <= 1} onclick={() => (offset = Math.max(0, offset - pageSize))} />
      <span>Seite {page} von {pages}</span>
      <IconButton icon="chevron-right" size="small" label="Nächste Seite" disabled={page >= pages} onclick={() => (offset += pageSize)} />
    </div>
  {/if}
</div>

<style>
  .at {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .bar :global(.search) {
    flex: 1 1 240px;
  }
  .count {
    margin-left: auto;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .err {
    margin: 0;
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
    font-size: var(--p-schrift-13);
  }
  .wrap {
    overflow-x: auto;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    transition: opacity var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .wrap.busy {
    opacity: 0.6;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-13);
  }
  th {
    text-align: left;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    padding: 8px 12px;
    border-bottom: 1px solid var(--linie);
    white-space: nowrap;
    background: var(--ui-surface-2, var(--frost-25));
  }
  td {
    padding: 8px 12px;
    border-bottom: 1px solid var(--linie-2, var(--linie));
    vertical-align: top;
    color: var(--tinte);
  }
  tr:last-child td {
    border-bottom: 0;
  }
  .r {
    text-align: right;
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .sub {
    display: block;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  tr.click {
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  tr.click:hover td {
    background: var(--hover);
  }
}
  tr.sel td {
    background: var(--wahl-zeile);
  }
  tr:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: -2px;
  }
  .sort {
    all: unset;
    cursor: pointer;
    display: inline-flex;
    gap: 4px;
  }
  .sort:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .arrow {
    color: var(--tinte);
  }
  .tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: var(--r-balken, var(--p-radius-bedien));
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    background: var(--frost-50);
    color: var(--tinte);
  }
  .tag.ok {
    background: var(--petrol-10);
    color: var(--tinte);
  }
  .tag.warn {
    background: var(--sunrise-10, var(--frost-50));
  }
  .tag.bad {
    background: var(--sunrise-50, var(--frost-100));
  }
  .tag.muted {
    color: var(--tinte-2);
  }
  .empty {
    text-align: center;
    color: var(--tinte-2);
    padding: 24px;
  }
  .pager {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
</style>
