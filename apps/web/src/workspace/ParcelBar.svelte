<script lang="ts">
  // Parcel picker bar ("Select site boundary"): status, selection chip
  // "2 parcels · 2,212 m²", create the zone of the current type from the union, clear; hovered parcel info and the
  // data source attribution.
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { ZONE_LABEL } from '../lib/workspace/factory';
  import { intlLocale, t, tServer } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const p = ws.parcels;
  const fmt = (n: number) => Math.round(n).toLocaleString(intlLocale());
</script>

{#if ws.parcelMode}
  <div class="parcel-bar" role="status" aria-live="polite">
    {#if p.status === 'loading'}
      <span class="msg"><span class="spinner" data-ladekreis></span> {t('Loading parcels…')}</span>
    {:else if p.status === 'unsupported'}
      <span class="msg">{t("Parcels aren't available for this location (only in Germany).")}</span>
      <button class="link" onclick={() => (ws.zoneSource = 'draw')}>{t('Draw zone instead')}</button>
    {:else if p.status === 'error'}
      <span class="msg">{t("Couldn't load parcels. {error}", { error: tServer(p.error) })}</span>
      <button class="link" onclick={() => (ws.zoneSource = 'draw')}>{t('Draw zone instead')}</button>
    {:else if p.selected.length}
      <span class="chip">
        <span class="swatch"></span>
        <b>{p.selected.length === 1 ? t('{n} parcel', { n: p.selected.length }) : t('{n} parcels', { n: p.selected.length })}</b>
        <span class="area">{fmt(p.area)} m²</span>
      </span>
      <button class="primary" onclick={() => ws.createZoneFromParcels()}>{t('Create {zone}', { zone: t(ZONE_LABEL[ws.zoneTool]) })}</button>
      <button class="icon" aria-label={t('Clear parcel selection')} onclick={() => p.clear()}><Icon name="x" size={14} /></button>
    {:else}
      <span class="msg">{t('Click a parcel to select it. Add adjoining parcels to combine them.')}</span>
    {/if}
    {#if p.status === 'ready'}
      <!-- fixed number of rows: the bar must not change height while the pointer moves onto its buttons -->
      <span class="hint" class:warn={p.restarted}>
        {p.restarted
          ? t('That parcel does not adjoin – started a new selection.')
          : p.selected.length
            ? t('Choose adjoining parcels. A disconnected parcel starts over.')
            : '\u00a0'}
      </span>
      <span class="hover-info" class:empty={!p.hovered}>
        {p.hovered ? [p.hovered.label, `${fmt(p.hovered.area)} m²`, p.hovered.landUse, p.hovered.location].filter(Boolean).join(' · ') : t('Hover a parcel for details')}
      </span>
      {#if p.attribution}<span class="attribution">{t('Parcels {source}', { source: p.attribution })}</span>{/if}
    {/if}
  </div>
{/if}

<style>
  /* Schwebepanel (Website-Sprache 18.11.2026): weiß, Radius 10, Haarlinie + Schwebeschatten, auf der freien
     Arbeitsfläche mittig (--ws-left), Hauptknopf violett, Fläche in Geist Mono Variable. */
  .parcel-bar {
    position: absolute;
    left: var(--ws-mitte, 50%);
    bottom: calc(var(--ws-unten, 64px) + 12px + var(--ws-nav-h, 0px));
    transform: translateX(-50%);
    z-index: 26;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px 12px;
    background: var(--white);
    color: var(--tinte);
    font-size: var(--fs-ui);
    padding: 12px 12px;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    width: max-content;
    max-width: min(44rem, calc(var(--ws-frei, 100%) - 2rem));
  }
  .msg {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .chip b {
    font-weight: var(--p-gewicht-betont);
  }
  .swatch {
    width: 14px;
    height: 14px;
    border-radius: var(--r-balken);
    background: color-mix(in srgb, var(--graphite-100) 10%, transparent);
    border: 1px solid var(--v-500);
  }
  .area {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte-2);
  }
  .primary {
    background: var(--aktion);
    color: var(--auf-aktion);
    border-radius: var(--r-knopf-s);
    padding: 0 12px;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--fs-wert);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .primary:hover {
    background: var(--aktion-hover);
  }
}
  .primary:active {
    background: var(--aktion-gedrueckt);
  }
  .primary:focus-visible,
  .icon:focus-visible,
  .link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .icon:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .hint,
  .hover-info,
  .attribution {
    flex-basis: 100%;
    text-align: center;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .hint.warn {
    color: var(--ui-warn-text);
  }
  .hover-info {
    color: var(--tinte);
    min-height: 2.6em;
    display: flex;
    align-items: center;
    justify-content: center;
    font-variant-numeric: tabular-nums;
  }
  .hover-info.empty {
    color: var(--ui-text-3);
  }
  .chip,
  .primary,
  .icon {
    min-height: 32px;
  }
  .attribution {
    font-size: 10.5px;
    color: var(--ui-text-3);
  }
  .link {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    border-radius: var(--r-marke);
  }
  @media (hover: hover) and (pointer: fine) {
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .spinner {
    width: 12px;
    height: 12px;
    border: 1.5px solid var(--linie-knopf);
    border-top-color: var(--zustand);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (max-width: 640px) {
    .parcel-bar {
      left: 50%;
    }
  }
</style>
