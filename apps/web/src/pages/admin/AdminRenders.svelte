<script lang="ts">
  // Verwaltung · Renderings: KI-Renderings aller Nutzer mit Kosten beim Bilddienst. Zeitraum 7/30/90 Tage, Suche nach Nutzer oder
  // Projekt, Filter nach Anbieter; Kennzahlen, Kosten je Tag, Verteilung nach Größe und Anbieter, Galerie (neueste zuerst).
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { adminApi, type AdminRenderRow, type AdminRenders } from '../../lib/api/admin';
  import { fmtAgo, fmtDateTime, fmtNum } from './adminTypes';

  const SEITE = 48;
  const usd = (v: number, digits = 2) => v.toLocaleString('de-DE', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });

  // Startwerte aus der Adresse (Link aus den Nutzerdetails: ?q=E-Mail&days=90)
  const start = new URLSearchParams(location.search);
  const startTage = Number(start.get('days'));
  let days = $state<7 | 30 | 90>(startTage === 7 || startTage === 90 ? startTage : 30);
  let q = $state(start.get('q') ?? '');
  let provider = $state('');
  let data = $state<AdminRenders | null>(null);
  let rows = $state<AdminRenderRow[]>([]);
  let laedt = $state(false);
  let error = $state('');
  let anbieter = $state<string[]>([]);

  let lauf = 0;
  async function laden(mehr = false) {
    const nr = ++lauf;
    laedt = true;
    try {
      const r = await adminApi.renders({ days, q: q.trim() || undefined, provider: provider || undefined, limit: SEITE, offset: mehr ? rows.length : 0 });
      if (nr !== lauf) return;
      data = r;
      rows = mehr ? [...rows, ...r.rows] : r.rows;
      // Auswahl der Anbieter aus dem ungefilterten Stand merken, damit sie beim Filtern nicht verschwindet
      if (!provider) anbieter = r.byProvider.map((g) => g.key);
      error = '';
    } catch (e) {
      if (nr === lauf) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (nr === lauf) laedt = false;
    }
  }

  // Zeitraum und Anbieter sofort, Suche verzögert
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void days;
    void provider;
    const text = q;
    clearTimeout(timer);
    timer = setTimeout(() => void laden(), text ? 300 : 0);
    return () => clearTimeout(timer);
  });

  const tage = $derived.by(() => {
    if (!data) return [];
    const map = new Map(data.byDay.map((d) => [d.key, d]));
    return Array.from({ length: days }, (_, i) => {
      const day = new Date(Date.now() - (days - 1 - i) * 86400_000).toISOString().slice(0, 10);
      const g = map.get(day);
      return { day, n: g?.n ?? 0, cost: g?.cost ?? 0 };
    });
  });
  const maxKosten = $derived(Math.max(0.01, ...tage.map((d) => d.cost)));
  const maxGroesse = $derived(Math.max(1, ...(data?.bySize.map((g) => g.n) ?? [1])));
  const maxAnbieter = $derived(Math.max(1, ...(data?.byProvider.map((g) => g.n) ?? [1])));
  const gratisAnteil = $derived(data && data.summary.count ? data.summary.free / data.summary.count : 0);
  const tag = (d: string) => d.slice(5).split('-').reverse().join('.');
</script>

<div class="leiste">
  <span class="seg" role="group" aria-label="Zeitraum">
    {#each [7, 30, 90] as const as d (d)}
      <button type="button" class:on={days === d} onclick={() => (days = d)}>{d} Tage</button>
    {/each}
  </span>
  <input type="search" bind:value={q} placeholder="Nutzer oder Projekt" aria-label="Nutzer oder Projekt suchen" />
  <Select
    bind:value={provider}
    size="small"
    ariaLabel="Anbieter"
    options={[{ value: '', label: 'Alle Anbieter' }, ...anbieter.map((a) => ({ value: a, label: a }))]}
  />
  {#if laedt}<span class="muted">Lädt …</span>{/if}
</div>

{#if error}<p class="err">{error}</p>{/if}

{#if data}
  <div class="tiles">
    <div class="tile"><span class="l">Renderings</span><span class="v">{fmtNum(data.summary.count)}</span><span class="s">von {fmtNum(data.summary.users)} {data.summary.users === 1 ? 'Nutzer' : 'Nutzern'}</span></div>
    <div class="tile"><span class="l">Kosten beim Bilddienst</span><span class="v">{usd(data.summary.costUsd)}</span><span class="s">geschätzt, letzte {days} Tage</span></div>
    <div class="tile"><span class="l">Je Bild</span><span class="v">{usd(data.summary.avgCostUsd, 3)}</span><span class="s">Durchschnitt</span></div>
    <div class="tile">
      <span class="l">Im Gratis-Tarif</span><span class="v">{(gratisAnteil * 100).toLocaleString('de-DE', { maximumFractionDigits: 0 })} %</span>
      <span class="s">{fmtNum(data.summary.free)} Renderings</span>
    </div>
  </div>

  <div class="grid">
    <section class="card">
      <h2>Kosten je Tag</h2>
      <div class="bars" role="img" aria-label="Kosten je Tag" style:gap={days > 30 ? '1px' : '3px'}>
        {#each tage as d (d.day)}
          <span class="bar" style:height="{(d.cost / maxKosten) * 100}%" title="{tag(d.day)}: {d.n} Renderings, {usd(d.cost)}"></span>
        {/each}
      </div>
      <div class="axis"><span>{tage[0] ? tag(tage[0].day) : ''}</span><span>heute</span></div>
    </section>
    <section class="card">
      <h2>Nach Bildgröße</h2>
      <ul class="rows">
        {#each data.bySize as g (g.key)}
          <li><span>{g.key}</span><span class="track"><i style:width="{(g.n / maxGroesse) * 100}%"></i></span><b>{fmtNum(g.n)} · {usd(g.cost)}</b></li>
        {:else}<li class="muted">Keine Renderings.</li>{/each}
      </ul>
      <h2 class="zweit">Nach Anbieter</h2>
      <ul class="rows">
        {#each data.byProvider as g (g.key)}
          <li><span>{g.key}</span><span class="track"><i style:width="{(g.n / maxAnbieter) * 100}%"></i></span><b>{fmtNum(g.n)} · {usd(g.cost)}</b></li>
        {:else}<li class="muted">Keine Renderings.</li>{/each}
      </ul>
    </section>
  </div>

  <h2 class="galerie-titel">Neueste zuerst · {fmtNum(rows.length)} von {fmtNum(data.total)}</h2>
  {#if rows.length}
    <ul class="galerie">
      {#each rows as r (r.id)}
        <li>
          <a class="bild" href={r.imageUrl} target="_blank" rel="noopener" title="Bild in voller Größe öffnen">
            <img src={r.thumbnailUrl} alt="Rendering vom {fmtDateTime(r.createdAt)}" loading="lazy" />
            {#if r.free}<span class="gratis">Gratis</span>{/if}
          </a>
          <div class="info">
            <a href="/admin/users?u={r.userId}" class="nutzer">{r.email ?? 'gelöschter Nutzer'}</a>
            {#if r.project}<a href="/admin/projects?p={r.projectId}" class="projekt">{r.project}</a>{:else}<span class="muted">Projekt gelöscht</span>{/if}
            <span class="meta" title={fmtDateTime(r.createdAt)}>
              {fmtAgo(r.createdAt)} · {r.size ?? '–'} · {r.provider ?? '–'}{r.elapsedMs ? ` · ${Math.round(r.elapsedMs / 1000)} s` : ''}
            </span>
            <span class="kosten">{usd(r.costUsd, 3)}{#if r.model}<span class="muted" title="Modell">&nbsp;· {r.model}</span>{/if}</span>
          </div>
        </li>
      {/each}
    </ul>
    {#if rows.length < data.total}
      <div class="mehr"><Button variant="secondary" size="small" loading={laedt} onclick={() => laden(true)}>Weitere laden</Button></div>
    {/if}
  {:else}
    <p class="muted">Keine Renderings in diesem Zeitraum{q || provider ? ' für diesen Filter' : ''}.</p>
  {/if}
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .leiste {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
  }
  .leiste input {
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
  }
  .leiste input {
    min-width: 220px;
  }
  .seg {
    display: inline-flex;
    box-sizing: border-box;
    height: var(--h-bedien);
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    overflow: hidden;
  }
  .seg button {
    all: unset;
    display: inline-flex;
    align-items: center;
    height: 100%;
    box-sizing: border-box;
    cursor: pointer;
    font-size: var(--p-schrift-12);
    padding: 6px 10px;
    color: var(--tinte-2);
  }
  .seg button.on {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  .seg button:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
    margin-bottom: 12px;
  }
  .tile,
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .l {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .v {
    font: var(--p-gewicht-betont) var(--p-schrift-28)/var(--p-zeile-titel) var(--font-family-mono);
    color: var(--tinte);
  }
  .s {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
    margin-bottom: 24px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  h2.zweit {
    margin-top: 12px;
  }
  .bars {
    height: 120px;
    display: flex;
    align-items: flex-end;
  }
  .bar {
    flex: 1;
    min-height: 2px;
    background: var(--tinte);
    border-radius: 2px 2px 0 0;
  }
  .axis {
    display: flex;
    justify-content: space-between;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    margin-top: 4px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .rows li {
    display: grid;
    grid-template-columns: minmax(60px, 110px) 1fr auto;
    align-items: center;
    gap: 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .rows li span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track {
    height: 8px;
    background: var(--frost-50);
    border-radius: var(--p-radius-bedien);
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    background: var(--tinte);
  }
  b {
    font: var(--p-gewicht-betont) var(--p-schrift-12) var(--font-family-mono);
  }
  .galerie {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
  }
  .galerie li {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .bild {
    position: relative;
    display: block;
    aspect-ratio: 16 / 10;
    background: var(--frost-25);
  }
  .bild img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .gratis {
    position: absolute;
    top: 8px;
    left: 8px;
    font-size: var(--p-schrift-11);
    padding: 2px 6px;
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    color: var(--tinte);
  }
  .info {
    padding: 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--p-schrift-12);
    min-width: 0;
  }
  .info a {
    color: var(--tinte);
    text-decoration: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
  .info a:hover {
    text-decoration: underline;
  }
}
  .nutzer {
    font-weight: var(--p-gewicht-betont);
  }
  .meta {
    color: var(--tinte-2);
  }
  .kosten {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
    color: var(--tinte);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mehr {
    display: flex;
    justify-content: center;
    margin-top: 12px;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    margin: 0;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
</style>
