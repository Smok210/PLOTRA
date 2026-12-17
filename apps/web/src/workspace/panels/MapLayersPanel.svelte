<script lang="ts">
  // Kartenebenen (Neuaufbau 13.11.2026, Dok. 46): kein Katalog-Dialog mit Kartenkacheln mehr, sondern eine kompakte,
  // thematisch gruppierte Liste direkt im Panel. Ein Schalter je Karte (beim ersten Einschalten holt der Server das
  // Bild für das Gelände), Deckkraft erscheint erst, wenn die Karte an ist. Angeboten wird nur, was am Projektort
  // tatsächlich Daten hat (Gültigkeitsgebiet + Datenprüfung des Servers). Die Stapelreihenfolge ergibt sich aus dem
  // Thema (Grundlage unten, Kataster und eigene Pläne oben) – kein Sortieren per Hand.
  // Herkunft und Lizenz der eingeschalteten Karten stehen als Fußzeile unter der Liste.
  import { untrack } from 'svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import LayerRow from './layers/LayerRow.svelte';
  import { objectLabel } from '../../lib/workspace/factory';
  import { getWorkspace } from '../../lib/workspace/context';
  import { miscApi } from '../../lib/api/endpoints';
  import { LAYER_GROUPS, type CatalogSceneLayer, type ImportedSceneLayer, type LayerGroup } from '../../lib/scene/layers/sceneLayers.svelte';
  import { isImageOverlay, type ImageOverlayObject } from '../../lib/scene/layers/imageOverlays';
  import { layerLegends } from '../../lib/scene/layers/layerLegends.svelte';
  import { layerLegendModel, type LegendModel } from '../../lib/workspace/legends';
  import { storage, notify } from '../../lib/stores/ui';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const layers = $derived(ws.sceneLayers);
  const canEdit = $derived(!ws.shareToken && !ws.readOnly);

  const GROUP_META: Record<LayerGroup, { label: string; icon: string }> = {
    base: { label: 'Base maps', icon: 'satellite' },
    cadastre: { label: 'Cadastre', icon: 'parcel' },
    planning: { label: 'Planning law', icon: 'zone-site' },
    value: { label: 'Land values', icon: 'receipt' },
    demography: { label: 'Population & housing', icon: 'users' },
    environment: { label: 'Environment & risks', icon: 'alert' },
    protection: { label: 'Protected areas & monuments', icon: 'shield' }
  };

  interface Row {
    key: string;
    name: string;
    source: string;
    region?: string;
    stand?: string;
    description?: string;
    group: LayerGroup;
    cat?: CatalogSceneLayer;
    imp?: ImportedSceneLayer;
    unknown: boolean;
  }

  /** Katalog ∪ Projektebenen; Karten ohne Daten am Ort fallen weg (außer sie sind schon im Projekt). */
  const rows = $derived.by<Row[]>(() => {
    if (!layers) return [];
    const imported = layers.imported;
    const byLayer = new Map(imported.map((l) => [l.layerId, l]));
    const out: Row[] = [];
    const seen = new Set<string>();
    for (const c of layers.catalogue) {
      const imp = byLayer.get(c.id);
      if (c.status === 'noData' && !imp) continue;
      seen.add(c.id);
      out.push({
        key: c.id,
        name: c.displayName,
        source: c.dataSource,
        region: c.metadata?.regionName,
        stand: c.metadata?.stand,
        description: c.metadata?.description,
        group: c.group,
        cat: c,
        imp,
        unknown: c.status === 'unknown'
      });
    }
    for (const l of imported) {
      if (seen.has(l.layerId)) continue;
      out.push({ key: l.layerId, name: l.displayName, source: l.dataSource, region: l.metadata?.regionName, stand: l.metadata?.stand, description: l.metadata?.description, group: l.group, imp: l, unknown: false });
    }
    return out;
  });
  const retired = $derived(rows.filter((r) => r.imp && !r.imp.available));
  const grouped = $derived(LAYER_GROUPS.map((g) => ({ g, rows: rows.filter((r) => r.group === g && !(r.imp && !r.imp.available)) })).filter((x) => x.rows.length));
  const hiddenCount = $derived(layers ? layers.catalogue.filter((c) => c.status === 'noData' && !layers.imported.some((l) => l.layerId === c.id)).length : 0);
  const checking = $derived(!!layers && layers.catalogue.some((c) => c.status === 'checking'));

  const overlays = $derived(ws.objects.filter(isImageOverlay) as ImageOverlayObject[]);
  /** Zeichnungen (DXF/DWG) und 3D-Modelle (IFC/OBJ) aus demselben Upload: auch hier, damit sich jedes Objekt einzeln anwählen,
   *  aus- und einblenden lässt – auch wenn ein anderer Plan darüber liegt (Nutzer 03.12.2026) */
  const otherUploads = $derived(ws.objects.filter((o) => o.type === 'cadOverlay' || o.type === 'modelOverlay'));
  const uploadMeta = (o: (typeof ws.objects)[number]): string => {
    if (o.type === 'modelOverlay') {
      const f = (o.properties as { model?: { format?: string } }).model?.format;
      return f ? `${t('3D model')} · ${f.toUpperCase()}` : t('3D model');
    }
    return t('Drawing');
  };
  const uploadCount = $derived(overlays.length + otherUploads.length);
  const uploadVisible = $derived([...overlays, ...otherUploads].filter((o) => o.properties.isVisible !== false).length);
  /** live opacity while dragging an upload's slider (committed on change) */
  let refOpacity = $state<Record<string, number>>({});

  /* ---------- Vorschaubilder (17.12.2026): Kartenbild am Projektort; transparente Fachkarten auf schlichter Grundkarte (Server) ---------- */
  const thumbs = $derived(layers?.thumbs ?? {});
  /** ruhige Grundkarte im selben Ausschnitt (Server: TopPlusOpen, `_backdrop`), sonst eine Grundkarte aus der Liste */
  const backdrop = $derived(thumbs._backdrop ?? rows.filter((r) => r.group === 'base').map((r) => thumbs[r.key]).find(Boolean));
  const thumbOf = (r: Row): string | undefined => thumbs[r.key] ?? (r.imp?.type === 'live' ? r.imp.previewUrl : undefined);

  const isOn = (r: Row) => !!r.imp && !!layers?.getState(r.imp.projectLayerId).visible;

  /* ---------- auf-/zuklappen (je Thema gemerkt; Themen mit aktiven Karten starten offen) ---------- */
  let open = $state<Record<string, boolean>>(untrack(() => storage.get<Record<string, boolean>>('mapLayersOpen', {})));
  const isOpen = (g: string, list: Row[]) => open[g] ?? (g === 'uploads' || list.some(isOn) || g === 'planning' || g === 'environment');
  function toggleGroup(g: string, list: Row[]) {
    open = { ...open, [g]: !isOpen(g, list) };
    storage.set('mapLayersOpen', open);
  }

  /* ---------- Legenden (Nutzer 17.11.2026): bei jeder eingeschalteten Karte, aufklappbar; Zustand je Karte gemerkt ---------- */
  $effect(() => {
    const ids = rows.filter((r) => isOn(r) && (r.cat || r.imp?.available)).map((r) => r.key);
    untrack(() => void layerLegends.ensure(ids));
  });
  let legendOpen = $state<Record<string, boolean>>(untrack(() => storage.get<Record<string, boolean>>('mapLayerLegendOpen', {})));
  function toggleLegend(key: string) {
    legendOpen = { ...legendOpen, [key]: !legendOpen[key] };
    storage.set('mapLayerLegendOpen', legendOpen);
    // ein gescheiterter Abruf wird beim Aufklappen noch einmal versucht
    if (legendOpen[key]) void layerLegends.ensure([key], true);
  }
  const legendOf = (r: Row): LegendModel | 'loading' | 'error' | null => {
    const s = layerLegends.of(r.key);
    if (!s) return null;
    return s.status === 'done' ? layerLegendModel(r.name, s.legend) : s.status;
  };

  /* ---------- Aktionen ---------- */
  async function setOn(r: Row, on: boolean) {
    if (!layers) return;
    if (!on) {
      if (r.imp) layers.setVisible(r.imp.projectLayerId, false);
      return;
    }
    if (r.imp) layers.setVisible(r.imp.projectLayerId, true);
    else if (r.cat) {
      try {
        await layers.activate(r.cat);
      } catch (e) {
        notify.error(tServer((e as Error)?.message) || t('Failed to load layer image “{name}”.', { name: r.name }));
      }
    }
  }

  function updateOverlay(id: string, patch: Record<string, unknown>) {
    ws.update(id, (o) => ({ ...o, properties: { ...o.properties, ...patch } }) as typeof o);
  }
  let confirmDelete = $state<ImageOverlayObject | null>(null);
  async function removeOverlay(o: ImageOverlayObject) {
    confirmDelete = null;
    ws.commit(ws.objects.filter((x) => x.id !== o.id));
    if (ws.selectedId === o.id) ws.selectedId = null;
    await miscApi.deleteReference(o.id);
  }

  /** Fußzeile: Namensnennung der eingeschalteten Karten (Pflicht nach dl-de/by bzw. CC BY). */
  const credits = $derived.by(() => {
    const out = new Map<string, string>();
    for (const r of rows) {
      if (!isOn(r)) continue;
      const meta = r.cat?.metadata ?? r.imp?.metadata;
      const text = meta?.attribution ?? `© ${r.source}`;
      out.set(text, meta?.license ?? '');
    }
    return [...out].map(([text, license]) => ({ text, license }));
  });
</script>

{#if !layers}
  <div class="loading"><Spinner size={18} /></div>
{:else}
  <p class="site-line">
    {#if checking}
      <Spinner size={12} /> {t('Checking which maps have data here…')}
    {:else}
      <Icon name="target" size={14} /> {t('{n} maps with data at this site', { n: rows.filter((r) => r.cat).length })}
    {/if}
  </p>

  <!-- eigene Pläne (hochgeladene PDFs/Bilder) -->
  {#if uploadCount || canEdit}
    {@const upOpen = isOpen('uploads', [])}
    <section class="group">
      <button type="button" class="group-head" aria-expanded={upOpen} onclick={() => toggleGroup('uploads', [])}>
        <Icon name="image" size={15} />
        <span class="hk-group-title">{t('Own plans')}</span>
        {#if uploadCount}<span class="count hk-num">{uploadVisible}/{uploadCount}</span>{/if}
        <span class="chev" class:open={upOpen}><Icon name="chevron-down" size={14} /></span>
      </button>
      {#if upOpen}
        <ul class="rows">
          {#each [...otherUploads].reverse() as o (o.id)}
            <LayerRow
              name={objectLabel(o)}
              meta={uploadMeta(o)}
              on={o.properties.isVisible !== false}
              locked={!!o.properties.isLocked}
              disabled={!canEdit}
              selected={ws.selectedId === o.id}
              onSelect={() => (ws.selectedId = o.id)}
              onToggle={(v) => updateOverlay(o.id, { isVisible: v })}
              onToggleLock={canEdit ? () => updateOverlay(o.id, { isLocked: !o.properties.isLocked }) : undefined}
            />
          {/each}
          {#each [...overlays].reverse() as o (o.id)}
            <LayerRow
              name={o.properties.name}
              meta={t('Uploaded file')}
              selected={ws.selectedId === o.id}
              onSelect={() => (ws.selectedId = o.id)}
              on={o.properties.isVisible !== false}
              opacity={refOpacity[o.id] ?? o.properties.opacity ?? 1}
              locked={!!o.properties.isLocked}
              disabled={!canEdit}
              onToggle={(v) => updateOverlay(o.id, { isVisible: v })}
              onOpacityInput={(v) => {
                refOpacity = { ...refOpacity, [o.id]: v };
                ws.view?.setImageOverlayOpacity(o.id, v);
              }}
              onOpacityCommit={(v) => {
                const { [o.id]: _, ...rest } = refOpacity;
                refOpacity = rest;
                updateOverlay(o.id, { opacity: v });
              }}
              onToggleLock={canEdit ? () => updateOverlay(o.id, { isLocked: !o.properties.isLocked }) : undefined}
              onRemove={canEdit ? () => (confirmDelete = o) : undefined}
              removeLabel={t('Delete')}
            />
          {/each}
          {#if canEdit}
            <li><Button variant="secondary" size="small" icon="upload" onclick={() => (ws.uploadOpen = true)}>{t('Upload your own plan')}</Button></li>
          {/if}
        </ul>
      {/if}
    </section>
  {/if}

  {#each grouped as { g, rows: list } (g)}
    {@const gOpen = isOpen(g, list)}
    {@const active = list.filter(isOn).length}
    <section class="group">
      <button type="button" class="group-head" aria-expanded={gOpen} onclick={() => toggleGroup(g, list)}>
        <Icon name={GROUP_META[g].icon} size={15} />
        <span class="hk-group-title">{t(GROUP_META[g].label)}</span>
        <span class="count hk-num" class:active={active > 0}>{active ? `${active}/${list.length}` : list.length}</span>
        <span class="chev" class:open={gOpen}><Icon name="chevron-down" size={14} /></span>
      </button>
      {#if gOpen}
        <ul class="rows">
          {#each list as r (r.key)}
            {@const id = r.imp?.projectLayerId}
            <LayerRow
              name={r.name}
              meta={[r.region, r.source].filter(Boolean).join(' · ')}
              description={[r.description, r.stand ? t('Status: {date}', { date: r.stand }) : ''].filter(Boolean).join(' ')}
              on={isOn(r)}
              opacity={id ? layers.getState(id).opacity : 1}
              busy={layers.activating.has(r.key) || (!!id && layers.loading.has(id))}
              failed={!!id && layers.failed.has(id)}
              unknown={r.unknown && !r.imp}
              disabled={!canEdit && !r.imp}
              onToggle={(v) => setOn(r, v)}
              onOpacityInput={id ? (v) => layers.setOpacity(id, v) : undefined}
              onRefresh={canEdit && r.imp && r.imp.type !== 'live' ? () => void layers.refreshLayer(r.imp!).catch(() => notify.error(t('Failed to load layer image “{name}”.', { name: r.name }))) : undefined}
              onRemove={canEdit && r.imp ? () => void layers.removeLayer(r.imp!) : undefined}
              removeLabel={t('Remove from project')}
              thumb={thumbOf(r)}
              thumbBackdrop={r.group === 'base' ? undefined : backdrop}
              thumbIcon={GROUP_META[g].icon}
              legend={legendOf(r)}
              legendOpen={!!legendOpen[r.key]}
              onToggleLegend={() => toggleLegend(r.key)}
            />
          {/each}
        </ul>
      {/if}
    </section>
  {/each}

  {#if retired.length}
    <section class="group">
      <div class="group-head static">
        <Icon name="cloud-off" size={15} />
        <span class="hk-group-title">{t('No longer offered')}</span>
      </div>
      <ul class="rows">
        {#each retired as r (r.key)}
          <LayerRow name={r.name} meta={r.source} on={false} disabled onRemove={canEdit && r.imp ? () => void layers.removeLayer(r.imp!) : undefined} removeLabel={t('Remove from project')} />
        {/each}
      </ul>
    </section>
  {/if}

  {#if !rows.length && !checking}
    <p class="empty">{t('No layers available for this location.')}</p>
  {/if}

  <footer class="credits">
    {#if hiddenCount}<p>{t('{n} more maps have no data at this site and are hidden.', { n: hiddenCount })}</p>{/if}
    {#if credits.length}
      <p><span class="lbl">{t('Sources')}:</span> {#each credits as c, i (c.text)}<span title={c.license}>{c.text}</span>{i < credits.length - 1 ? ' · ' : ''}{/each}</p>
    {/if}
  </footer>
{/if}

<Modal open={!!confirmDelete} title={t('Delete {name}?', { name: confirmDelete?.properties.name ?? '' })} width="26rem" onclose={() => (confirmDelete = null)}>
  <p class="confirm-text">{t('This will permanently delete the uploaded file from the project.')}</p>
  {#snippet footer()}
    <Button variant="secondary" onclick={() => (confirmDelete = null)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={() => confirmDelete && removeOverlay(confirmDelete)}>{t('Delete')}</Button>
  {/snippet}
</Modal>

<style>
  /* Website-Sprache (18.11.2026): Gruppen zwischen Haarlinien, Gruppentitel 13/600, Zähler Geist Mono Variable (aktiv violett),
     Textlink violett. */
  .loading {
    display: flex;
    justify-content: center;
    padding: 24px 0;
  }
  .site-line {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .group {
    border-top: 1px solid var(--linie-2);
  }
  .group-head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 12px 2px;
    color: var(--tinte-2);
    text-align: left;
    border-radius: var(--r-knopf-s);
  }
  .group-head .hk-group-title {
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .group-head:not(.static):hover .hk-group-title {
    color: var(--v-500);
  }
}
  .group-head:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .count {
    margin-left: auto;
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
  }
  .count.active {
    color: var(--v-500);
  }
  .chev {
    display: flex;
    color: var(--tinte-2);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .chev.open {
    transform: rotate(180deg);
  }
  .rows {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .empty {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    margin-top: 12px;
  }
  .credits {
    border-top: 1px solid var(--linie-2);
    margin-top: var(--p-abstand-gruppe); /* 02.12.2026: Quellen als eigene Gruppe abgesetzt */
    padding-top: 12px;
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-3);
  }
  .credits p {
    margin: 0 0 4px;
  }
  .credits .lbl {
    color: var(--tinte-2);
  }
  .confirm-text {
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-text);
    color: var(--tinte-2);
  }
</style>
