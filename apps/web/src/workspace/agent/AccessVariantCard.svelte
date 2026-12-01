<script lang="ts">
  // Erschließungsvariante des Büros (Assistent: design_access_variant, set_access_variant_status): Skizze des mittleren Testabschnitts
  // (Felder je Wohnungstyp, Felder ohne Grundriss rot, Kerne, Galerie bzw. Flur), Prüfstand, Status; Freigabe für das Büro.
  import Button from '../../components/ui/Button.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import { PAL } from '../../lib/palette.gen';
  import { notify } from '../../lib/stores/ui';
  import { officeAccessVariants } from '../../lib/workspace/accessVariants.svelte';
  import { ACCESS_KIND_LABEL, type AccessVariant } from '../../lib/workspace/accessVariants';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  let { variant, readOnly = false }: { variant: AccessVariant; readOnly?: boolean } = $props();
  let status = $state<AccessVariant['status'] | null>(null);
  const cur = $derived(status ?? variant.status);
  let busy = $state(false);

  const FILL: Record<string, string> = { Studio: PAL.frost25, '1-bed': PAL.frost50, '2-bed': PAL.fog50, '3-bed': PAL.fog75, '4-bed': PAL.graphite75 };
  const ZI: Record<string, string> = { Studio: '1', '1-bed': '2', '2-bed': '3', '3-bed': '4', '4-bed': '5' };
  const sk = $derived(variant.sketch);
  const pad = 1;
  const vb = $derived(sk ? `${-pad} ${-sk.widthM / 2 - pad} ${sk.lengthM + 2 * pad} ${sk.widthM + 2 * pad}` : '0 0 1 1');
  const path = (pts: { x: number; y: number }[]) => (pts.length ? `M${pts.map((p) => `${p.x} ${-p.y}`).join('L')}Z` : '');
  const center = (rs: { x: number; y: number }[][]) => {
    const pts = rs.flat();
    return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: -pts.reduce((s, p) => s + p.y, 0) / pts.length };
  };
  /** Spänner: Kerne je Abschnitt und Wohnungen je Kern (z. B. „2 Kerne je Abschnitt: 3 + 2 Wohnungen“) */
  const coresText = $derived.by(() => {
    const c = variant.cases.find((x) => x.unitsPerCore?.length);
    if (!c?.unitsPerCore) return '';
    return c.unitsPerCore.length === 1 ? t('1 core per section: {u} units', { u: c.unitsPerCore[0] ?? 0 }) : t('{n} cores per section: {u} units', { n: c.unitsPerCore.length, u: c.unitsPerCore.join(' + ') });
  });
  const range = (r: [number, number] | undefined) => (r ? (r[0] === r[1] ? formatNumber(r[0], 1) : `${formatNumber(r[0], 1)}–${formatNumber(r[1], 1)}`) : '–');

  async function set(s: 'active' | 'off') {
    busy = true;
    try {
      status = (await officeAccessVariants.setStatus(variant.id, s)).status;
      notify.success(s === 'active' ? t('The access variant is active – the next generations of your office can use it where it fits.') : t('The access variant is switched off.'), t('Access variant'));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e), t('Access variant'));
    } finally {
      busy = false;
    }
  }
</script>

<article class="acc">
  <header>
    <span class="kicker">{t('New access variant')}{variant.spec ? ` · ${t(ACCESS_KIND_LABEL[variant.spec.kind] ?? variant.spec.kind)}` : ''}</span>
    <span class="title">{variant.label}</span>
  </header>
  {#if sk}
    <svg class="sk" viewBox={vb} role="img" aria-label={t('Test section {l} × {w} m', { l: formatNumber(sk.lengthM, 1), w: formatNumber(sk.widthM, 1) })}>
      <rect x="0" y={-sk.widthM / 2} width={sk.lengthM} height={sk.widthM} fill={PAL.white} stroke={PAL.graphite100} stroke-width="0.25" />
      {#each sk.access as a, i (i)}<path d={path(a)} fill={PAL.fog10} stroke={PAL.graphite75} stroke-width="0.08" />{/each}
      {#each sk.fields as f, i (i)}
        {#each f.rects as r, j (j)}<path d={path(r)} fill={f.ok ? FILL[f.type] ?? PAL.fog50 : PAL.sunrise25} stroke={PAL.graphite100} stroke-width="0.1" />{/each}
        {@const c = center(f.rects)}
        <text x={c.x} y={c.y} font-size="1.4" text-anchor="middle" dominant-baseline="middle" fill={PAL.graphite100}>{ZI[f.type] ?? '?'}</text>
      {/each}
      {#each sk.cores as c, i (i)}<path d={path(c)} fill={PAL.graphite100} />{/each}
    </svg>
    <p class="muted">{t('Test section {l} × {w} m, numbers = rooms; red = no floor plan', { l: formatNumber(sk.lengthM, 1), w: formatNumber(sk.widthM, 1) })}</p>
  {/if}
  {#if variant.spec}
    <p class="muted">{t('{n} units per section, {types} rooms, depth {d} m, length {l} m', { n: variant.spec.unitsPerSection, types: variant.spec.unitTypes.map((u) => u.replace('Zi', '')).join('/'), d: range(variant.spec.depthM), l: range(variant.spec.lengthM) })}</p>
  {/if}
  <p class="bench">{t('Test bench: every field gets a floor plan in {n} of {m} test sections', { n: variant.casesOk, m: variant.cases.length })}</p>
  {#if coresText}<p class="muted">{coresText}</p>{/if}
  {#if variant.probe?.run}
    <p class="bench" class:bad={!variant.probe.ok}>{variant.probe.ok ? t('Floor plan generator: every unit of the test section has its entrance at the stair landing') : t('Floor plan generator: {n} of {m} units of the test section planned with an entrance', { n: Math.min(variant.probe.entrances ?? 0, variant.probe.fields ?? 0), m: variant.probe.fields ?? 0 })}</p>
  {/if}
  <div class="actions">
    {#if cur === 'active'}<Badge tone="green">{t('active for the office')}</Badge>{:else if cur === 'off'}<Badge tone="grey">{t('switched off')}</Badge>{:else}<Badge tone="grey">{t('draft')}</Badge>{/if}
    <span class="sp"></span>
    {#if !readOnly && variant.casesOk > 0}
      {#if cur === 'active'}
        <Button size="small" disabled={busy} onclick={() => set('off')}>{t('Switch off')}</Button>
      {:else}
        <Button size="small" variant="primary" disabled={busy} onclick={() => set('active')}>{t('Activate for the office')}</Button>
      {/if}
    {/if}
  </div>
</article>

<style>
  .acc {
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--fs-ui);
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .kicker {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .title {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .sk {
    display: block;
    width: 100%;
    height: auto;
  }
  .muted,
  .bench {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .bench.bad {
    color: var(--ui-warn-text);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sp {
    flex: 1;
  }
</style>
