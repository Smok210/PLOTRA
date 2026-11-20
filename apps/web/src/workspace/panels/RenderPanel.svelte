<script lang="ts">
  // KI-Render: Stil/Material/Wetter/Leute/Notizen → POST /api/render/image mit farbcodiertem PNG der Szene.
  import { onDestroy, onMount } from 'svelte';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { GOOGLE_MAPS_KEY } from '../../lib/config';
  import PanelHeader from './PanelHeader.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Modal from '../../components/ui/Modal.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { renderApi } from '../../lib/api/endpoints';
  import { ApiError, Status } from '../../lib/api/http';
  import { qk } from '../../lib/query';
  import { notify, openUpgrade } from '../../lib/stores/ui';
  import { spendCredits } from '../../lib/stores/session';
  import { dayOfYear } from '../../lib/solar';
  import { buildingFloors } from '../../lib/workspace/statistics';
  import { centroid, footprintPolygon, transformPoints } from '../../lib/util/geo';
  import { downloadBlob } from '../../lib/scene/exporters';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { Render } from '../../lib/types';
  import { t, tServer, intlLocale } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const client = useQueryClient();
  const renders = createQuery({ queryKey: qk.renders(ws.evaluationId), queryFn: () => renderApi.list(ws.evaluationId) });
  // Bildgrößen mit Credits; im Gratis-Tarif nur 1K, Monatsdeckel und Wasserzeichen (Dok. 64)
  const quota = createQuery({ queryKey: qk.renderQuota(), queryFn: () => renderApi.quota() });
  let size = $state<'1K' | '2K' | '4K' | null>(null);
  const chosenSize = $derived(size ?? $quota.data?.defaultSize ?? '1K');
  const sizeCost = $derived($quota.data?.sizes.find((x) => x.size === chosenSize)?.credits ?? 3);
  const freeQuota = $derived($quota.data?.free ?? null);
  const freeLeft = $derived(freeQuota ? Math.max(0, freeQuota.limit - freeQuota.used) : null);
  const blockedFree = $derived(!!freeQuota && (freeLeft === 0 || freeQuota.paused));

  let style = $state('photorealistic');
  let advanced = $state(false);
  let facadeMaterial = $state('mixed');
  let weather = $state('partlyCloudy');
  let people = $state(true);
  let notes = $state('');
  let loading = $state(false);
  let lightbox = $state<Render | null>(null);
  let confirmDelete = $state(false);

  // Rendering mit echter Umgebung: Google 3D beim Öffnen automatisch an, beim Verlassen wieder in den vorigen Zustand
  const googleAvailable = !!GOOGLE_MAPS_KEY;
  let switchedGoogleOn = false;
  onMount(() => {
    if (googleAvailable && !ws.showGoogle3d) {
      ws.showGoogle3d = true;
      switchedGoogleOn = true;
    }
  });
  onDestroy(() => {
    if (switchedGoogleOn) ws.showGoogle3d = false;
  });

  function functionsPayload() {
    const view = ws.view;
    const fnName = new Map(ws.buildingFunctions.map((f) => [f.id, f.name]));
    const list: any[] = [];
    for (const o of ws.objects) {
      if (o.type !== 'building' || list.length >= 30) continue;
      const c = centroid(transformPoints(footprintPolygon(o.footprint), o.transformation));
      const ext = view?.extent ?? { w: 600, h: 600 };
      const cx = view?.extentCenter ?? { x: 0, y: 0 };
      const ids: string[] =
        o.detailing.type === 'detailed' ? (o.detailing.blocks[0]?.floorFunctionIds ?? []) : o.detailing.type === 'basic' ? o.detailing.floors.map((f) => f.functionId) : [o.detailing.functionId];
      const floors: { floors: number; name: string }[] = [];
      for (const id of ids) {
        const name = fnName.get(id) ?? id;
        const last = floors[floors.length - 1];
        if (last?.name === name) last.floors++;
        else floors.push({ floors: 1, name });
      }
      list.push({
        x: Math.max(-1, Math.min(1, (c.x - cx.x) / (ext.w / 2))),
        y: Math.max(-1, Math.min(1, (c.y - cx.y) / (ext.h / 2))),
        floorCount: buildingFloors(o),
        floors
      });
    }
    return list;
  }

  async function generate() {
    const view = ws.view;
    if (!view) return;
    loading = true;
    try {
      // echte Ansicht mit Google-3D-Umgebung (falls an und geladen) + farbcodierte Maske der geplanten Gebäude
      let contextPhoto: string | undefined;
      if (ws.showGoogle3d && (await view.waitForGoogleTiles())) contextPhoto = view.capturePNG(1024, 768).replace(/^data:image\/png;base64,/, '');
      const colorCoded = view.captureColorCoded(1024, 768).replace(/^data:image\/png;base64,/, '');
      const res = await renderApi.create({
        evaluationId: ws.evaluationId,
        style,
        weather,
        timeOfDayMinutes: ws.sun.minutes,
        dayOfYear: dayOfYear(ws.sun.month, ws.sun.day),
        showPeopleAndCars: people,
        backdrop: 'studio',
        facadeMaterial,
        notes: notes.slice(0, 300),
        colorCoded,
        contextPhoto,
        floorCounts: ws.objects.filter((o) => o.type === 'building').map((o) => Math.max(1, buildingFloors(o as any))),
        buildingFunctions: functionsPayload(),
        outputSize: chosenSize,
        ...view.cameraParams()
      });
      spendCredits(sizeCost);
      await client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
      lightbox = res;
    } catch (e) {
      const err = e as ApiError;
      const reason = err.body?.reason;
      if (err.status === Status.RequiresPlanUpgrade && (reason === 'FREE_RENDERS_USED' || reason === 'RENDER_SIZE_PLAN')) {
        notify.error(tServer(err.message));
        openUpgrade(ws.creditTrigger());
      } else if (err.status === Status.RequiresPlanUpgrade) openUpgrade(ws.creditTrigger());
      else if (err.status === 429 && err.message !== 'The render limit has been reached.') notify.error(tServer(err.message));
      else if (err.status === 429) notify.error(t('The render limit has been reached.'));
      else notify.error(tServer(err.message) || t('Failed to generate the render.'));
    } finally {
      loading = false;
      client.invalidateQueries({ queryKey: qk.renderQuota() });
    }
  }

  async function download(r: Render) {
    try {
      const res = await fetch(r.imageUrl);
      downloadBlob(await res.blob(), `render-${r._id}.png`);
    } catch {
      window.open(r.imageUrl, '_blank', 'noopener');
    }
  }
  async function del() {
    if (!lightbox) return;
    try {
      await renderApi.remove(ws.evaluationId, lightbox._id);
      confirmDelete = false;
      lightbox = null;
      client.invalidateQueries({ queryKey: qk.renders(ws.evaluationId) });
    } catch (e) {
      notify.error(tServer((e as Error).message));
    }
  }
</script>

<PanelHeader title={t('Render view')} beta />
<div class="form">
  <Select
    label={t('Style')}
    stretch
    bind:value={style}
    options={[
      { value: 'photorealistic', label: t('Photorealistic') },
      { value: 'lineAndWash', label: t('Line and wash') },
      { value: 'physicalModel', label: t('Physical model') },
      { value: 'collage', label: t('Collage') }
    ]}
  />
  <button class="collapsible" aria-expanded={advanced} onclick={() => (advanced = !advanced)}>{t('Advanced')} <Icon name={advanced ? 'chevron-down' : 'chevron-right'} size={14} /></button>
  {#if advanced}
    <Select
      label={t('Facade material')}
      stretch
      bind:value={facadeMaterial}
      options={[
        ['mixed', 'Mixed'],
        ['redBrick', 'Red brick'],
        ['lightBrick', 'Light brick'],
        ['whiteRender', 'White render'],
        ['woodCladding', 'Wood cladding'],
        ['glassAndSteel', 'Glass and steel'],
        ['zinc', 'Zinc'],
        ['concrete', 'Concrete']
      ].map(([value, label]) => ({ value, label: t(label) }))}
    />
    <Select
      label={t('Weather')}
      stretch
      bind:value={weather}
      options={[
        ['clear', 'Clear'],
        ['partlyCloudy', 'Partly cloudy'],
        ['overcast', 'Overcast'],
        ['rain', 'Rain'],
        ['snow', 'Snow']
      ].map(([value, label]) => ({ value, label: t(label) }))}
    />
    <Checkbox bind:checked={people} label={t('Show people & cars')} />
    <label class="label" for="render-notes">{t('Notes')} <span use:tooltip={{ text: t('Notes'), description: t('Describe details you want to see in the render (max. 300 characters).') }}><Icon name="info" size={13} /></span></label>
    <textarea id="render-notes" class="control" rows="3" maxlength="300" placeholder={t('Corten cladding on the tower, a market with stalls on the square…')} bind:value={notes}></textarea>
  {/if}
  {#if $quota.data}
    <Select
      label={t('Image size')}
      stretch
      value={chosenSize}
      onchange={(v: string) => (size = v as '1K' | '2K' | '4K')}
      options={$quota.data.sizes.map((x) => ({ value: x.size, label: t('{size} · {credits} credits', { size: x.size, credits: x.credits }), disabled: !x.allowed }))}
    />
    {#if freeQuota}
      <p class="env-note">
        {#if freeQuota.paused}{t('Free renders are paused for today. Please try again tomorrow or upgrade your plan.')}
        {:else}{t('{left} of {limit} free renders left this month · 1K with watermark', { left: freeLeft ?? 0, limit: freeQuota.limit })}{/if}
        <button type="button" class="link" onclick={() => openUpgrade(ws.creditTrigger())}>{t('Upgrade for 2K/4K without watermark')}</button>
      </p>
    {/if}
  {/if}
  {#if ws.showGoogle3d && !ws.google3dNote.startsWith('Google 3D')}<p class="env-note">{t('Surroundings: Google 3D (photorealistic)')}</p>{/if}
  <Button variant="primary" stretch {loading} disabled={ws.readOnly || blockedFree} onclick={generate}>{t('Generate render')}</Button>
  {#if loading}<div class="skeleton-box placeholder" aria-label={t('Render in progress')}></div>{/if}
  {#if ($renders.data ?? []).length}
    <div class="gallery">
      {#each $renders.data ?? [] as r (r._id)}
        <button class="thumb" aria-label={t('Open render from {date}', { date: new Date(r.createdAt).toLocaleString(intlLocale()) })} onclick={() => (lightbox = r)}>
          <img src={r.thumbnailUrl ?? r.imageUrl} alt="" loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
</div>

<Modal open={!!lightbox} onclose={() => (lightbox = null)} variant="lightbox" width="min(1100px, 94vw)" padded={false}>
  {#if lightbox}
    <div class="result-frame">
      <img src={lightbox.imageUrl} alt={t('AI render of the scenario')} />
      <div class="result-actions">
        <IconButton icon="download" label={t('Download')} variant="secondary" onclick={() => lightbox && download(lightbox)} />
        <IconButton icon="trash" label={t('Delete render')} variant="secondary" onclick={() => (confirmDelete = true)} />
      </div>
    </div>
  {/if}
</Modal>
<Modal bind:open={confirmDelete} title={t('Delete render')} width="24rem">
  <p>{t('This removes the render from the gallery. It cannot be restored.')}</p>
  {#snippet footer()}
    <Button onclick={() => (confirmDelete = false)}>{t('Cancel')}</Button>
    <Button variant="danger" onclick={del}>{t('Delete')}</Button>
  {/snippet}
</Modal>

<style>
  .env-note {
    margin: 0;
    font-size: 0.8rem;
    color: var(--tinte-2);
  }
  .env-note .link {
    display: block;
    margin-top: 2px;
    font-size: 0.8rem;
    color: var(--v-600, var(--tinte));
    text-decoration: underline;
  }
  /* Website-Sprache (18.11.2026): Bilder mit Radius 8 auf Arbeitsfläche, Aufklapper 13/600. */
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .collapsible {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    font-weight: 600;
    border-radius: var(--r-marke);
  }
  .collapsible :global(svg) {
    color: var(--tinte-2);
  }
  .collapsible:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  textarea {
    resize: vertical;
  }
  .placeholder {
    height: 6rem;
  }
  .gallery {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
  .thumb {
    border-radius: var(--r-kasten);
    overflow: hidden;
    aspect-ratio: 4 / 3;
    background: var(--flaeche);
    box-shadow: inset 0 0 0 1px var(--linie);
  }
  .thumb:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .result-frame {
    position: relative;
  }
  .result-frame img {
    width: 100%;
    border-radius: var(--r-kasten);
  }
  .result-actions {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: flex;
    gap: 6px;
  }
</style>
