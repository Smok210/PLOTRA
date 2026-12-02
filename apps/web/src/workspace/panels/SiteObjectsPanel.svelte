<script lang="ts">
  import { untrack } from 'svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { effectiveHeight } from '../../lib/workspace/contextBuildings.svelte';
  import { t, locale } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const cb = $derived(ws.contextBuildings);
  const ct = $derived(ws.contextTrees);
  let open = $state<string | null>(null);
  const GROUPS = [
    ['zone', 'Zones', 'No zones', 'zone'],
    ['building', 'Buildings', 'No buildings', 'building'],
    ['road', 'Roads', 'No roads', 'road'],
    ['parking', 'Parking', 'No parking', 'parking'],
    ['park', 'Parks', 'No parks', 'park'],
    ['tree', 'Trees', 'No trees', 'tree'],
    ['imageOverlay', 'Image overlays', 'No image overlays', 'image'],
    ['cadOverlay', 'Drawings', 'No drawings', 'cad'],
    ['modelOverlay', '3D models', 'No 3D models', 'cube']
  ] as const;

  // Auswahl in der Szene auch in der Liste zeigen: die passende Gruppe öffnen und den Eintrag in Sicht holen
  let listEl = $state<HTMLElement | null>(null);
  $effect(() => {
    const id = ws.selectedId;
    const cbId = cb?.selectedId;
    const ctId = ct?.selectedId;
    let group: string | null = null;
    if (id) group = untrack(() => ws.objects.find((o) => o.id === id)?.type) ?? null;
    else if (cbId != null) group = 'context';
    else if (ctId != null) group = 'trees';
    if (!group || (id && !GROUPS.some(([g]) => g === group))) return;
    open = group;
    queueMicrotask(() => listEl?.querySelector<HTMLElement>('button.active')?.scrollIntoView({ block: 'nearest' }));
  });

  function toggleType(type: string) {
    ws.hiddenTypes = ws.hiddenTypes.includes(type) ? ws.hiddenTypes.filter((x) => x !== type) : [...ws.hiddenTypes, type];
  }
  /** group name inside a sentence: lower case except in German (nouns) */
  const inline = (label: string) => (locale.current === 'de' ? t(label) : t(label).toLowerCase());
</script>

<div class="objects" bind:this={listEl}>
<!-- keine eigene Überschrift: der Reiter „Objekte“ benennt den Abschnitt schon (Anordnung 25.11.2026) -->
<h5 class="sub">{t('Scenario objects')}</h5>
<ul class="groups">
  {#each GROUPS as [type, label, empty, icon] (type)}
    {@const items = ws.objects.filter((o) => o.type === type)}
    <li>
      <div class="group-row" class:is-hidden={ws.hiddenTypes.includes(type)}>
        <button class="expand" aria-expanded={open === type} onclick={() => (open = open === type ? null : type)}>
          <Icon name={open === type ? 'chevron-down' : 'chevron-right'} size={14} />
          <Icon name={icon} size={16} />
          <span>{t(label)}</span>
          <span class="count">{items.length}</span>
        </button>
        <IconButton size="small" icon={ws.hiddenTypes.includes(type) ? 'eye-off' : 'eye'} label={ws.hiddenTypes.includes(type) ? t('Show {items}', { items: inline(label) }) : t('Hide {items}', { items: inline(label) })} onclick={() => toggleType(type)} />
      </div>
      {#if open === type}
        {#if !items.length}
          <p class="empty-row">{t(empty)}</p>
        {:else}
          <ul class="items">
            {#each items.slice(0, 200) as o (o.id)}
              <li><button class:active={ws.selectedId === o.id} onclick={() => (ws.selectedId = o.id)}>{objectLabel(o)}</button></li>
            {/each}
          </ul>
        {/if}
      {/if}
    </li>
  {/each}
</ul>

<h5 class="sub">{t('Project references')}</h5>
<ul class="groups">
  <li>
    <div class="group-row">
      <button class="expand" aria-expanded={open === 'context'} onclick={() => (open = open === 'context' ? null : 'context')}>
        <Icon name={open === 'context' ? 'chevron-down' : 'chevron-right'} size={14} />
        <Icon name="cube" size={16} />
        <span>{t('Context buildings')}</span>
        <span class="count">{ws.contextCounts.buildings}</span>
      </button>
      <IconButton size="small" icon={ws.showContext ? 'eye' : 'eye-off'} label={ws.showContext ? t('Hide context buildings') : t('Show context buildings')} onclick={() => (ws.showContext = !ws.showContext)} />
    </div>
    {#if !ws.contextCounts.buildings}
      <p class="empty-row">{t('No context buildings')}</p>
    {:else if open === 'context'}
      <ul class="items">
        {#each cb.entities.slice(0, 300) as b (b.mapboxBuildingId)}
          <li
            class="cb-row"
            class:hidden-row={b.hidden}
            onmouseenter={() => b.hidden && (cb.hiddenPreviewId = b.mapboxBuildingId)}
            onmouseleave={() => cb.hiddenPreviewId === b.mapboxBuildingId && (cb.hiddenPreviewId = null)}
          >
            <button class:active={cb.selectedId === b.mapboxBuildingId} disabled={b.hidden} onclick={() => { ws.selectedId = null; cb.select(b.mapboxBuildingId); }}>
              {t('Context building')} <span class="muted">{Math.round(effectiveHeight(b))} m</span>
            </button>
            {#if !ws.readOnly}
              <IconButton size="small" icon={b.hidden ? 'eye-off' : 'eye'} label={b.hidden ? t('Show context building') : t('Hide context building')} onclick={() => cb.setHidden(b.mapboxBuildingId, !b.hidden)} />
              <IconButton size="small" icon="trash" label={t('Delete context building')} onclick={() => cb.remove(b.mapboxBuildingId)} />
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </li>
  <li>
    <div class="group-row">
      <button class="expand" aria-expanded={open === 'trees'} onclick={() => (open = open === 'trees' ? null : 'trees')}>
        <Icon name={open === 'trees' ? 'chevron-down' : 'chevron-right'} size={14} />
        <Icon name="tree" size={16} />
        <span>{t('Context trees')}</span>
        <span class="count">{ws.contextCounts.trees}</span>
      </button>
      <span class="eye-slot" aria-hidden="true"></span>
    </div>
    {#if open === 'trees'}
      {#if !ct.entities.length}
        <p class="empty-row">{t('No context trees')}</p>
      {:else}
        <ul class="items">
          {#each ct.entities.slice(0, 400) as tr (tr.id)}
            <li
              class="cb-row"
              class:hidden-row={tr.hidden}
              onmouseenter={() => tr.hidden && (ct.hiddenPreviewId = tr.id)}
              onmouseleave={() => ct.hiddenPreviewId === tr.id && (ct.hiddenPreviewId = null)}
            >
              <button class:active={ct.selectedId === tr.id} disabled={tr.hidden} onclick={() => { ws.selectedId = null; cb.select(null); ct.select(tr.id); }}>
                {tr.species ?? t('Tree')} <span class="muted">{Math.round(tr.height)} m</span>
              </button>
              {#if !ws.readOnly}
                <IconButton size="small" icon={tr.hidden ? 'eye-off' : 'eye'} label={tr.hidden ? t('Show context tree') : t('Hide context tree')} onclick={() => ct.setHidden(tr.id, !tr.hidden)} />
                <IconButton size="small" icon="trash" label={t('Delete context tree')} onclick={() => ct.remove(tr.id)} />
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </li>
</ul>
</div>

<style>
  /* Auge erst beim Überfahren (Briefing 83 §5.1); ausgeblendete Gruppen zeigen ihr durchgestrichenes Auge immer */
  .group-row > :global(.ib) {
    opacity: 0;
    transition: opacity var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .group-row:focus-within > :global(.ib),
.group-row.is-hidden > :global(.ib) {
    opacity: 1;
  }
  @media (hover: hover) and (pointer: fine) {
  .group-row:hover > :global(.ib) {
    opacity: 1;
  }
}
  @media (hover: none) {
    .group-row > :global(.ib) {
      opacity: 1;
    }
  }
  /* nur Bezug für die Listensuche, ohne eigene Box */
  .objects {
    display: contents;
  }
  /* Website-Sprache (18.11.2026): Ebenenliste wie `.s-fp-ebenen` – Zeilen 8/6 px, Radius 6, Hover Salbei hell,
     Zähler in Geist Mono Variable; gewählter Eintrag mit Fliederhauch und violettem Innenring. */
  .cb-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .cb-row > button {
    flex: 1;
    min-width: 0;
  }
  .hidden-row > button {
    opacity: 0.5;
  }
  .muted {
    font: var(--p-gewicht-normal) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    margin-left: 4px;
  }
  .sub {
    font-size: var(--fs-ui);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
    margin: 0 0 6px;
  }
  .groups + .sub {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .groups,
  .items {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .group-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .expand {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    padding: 8px 6px;
    border-radius: var(--r-knopf-s);
    flex: 1;
    text-align: left;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .expand :global(svg) {
    flex: none;
    color: var(--tinte-2);
  }
  @media (hover: hover) and (pointer: fine) {
  button.expand:hover {
    background: var(--salbei-2);
  }
}
  button.expand:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .count {
    margin-left: auto;
    margin-right: 6px;
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  /* Platz des Auges auch ohne Schalter: alle Zähler stehen auf einer rechten Achse */
  .eye-slot {
    flex: none;
    width: 28px;
  }
  .empty-row {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    padding: 2px 0 8px 48px;
  }
  .items li button {
    width: 100%;
    text-align: left;
    font-size: var(--fs-wert);
    padding: 4px 8px 4px 48px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .items li button:hover {
    background: var(--salbei-2);
    color: var(--tinte);
  }
}
  /* gewählte Zeile: Petrol-Tönung ohne Kante */
  .items li button.active {
    background: var(--wahl-zeile);
    color: var(--tinte);
  }
  .items li button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
</style>
