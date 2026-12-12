<script lang="ts">
  // Steckbrief eines Bebauungsplans am Klickpunkt der 3D-Ansicht (Dok. 75 §21). Kurz und auf einen Blick: Name, Stand,
  // Art und Maß der Nutzung (soweit im Projekt erfasst oder von anderen bestätigt) und die Unterlagen des Amts.
  // Liegen mehrere Pläne übereinander, klappt je einer auf.
  import Icon from '../components/ui/Icon.svelte';
  import Button from '../components/ui/Button.svelte';
  import { bplan, type PlanBrief } from '../lib/workspace/bplan.svelte';
  import { planBrief, roman } from '../lib/workspace/planBrief.svelte';
  import { HOUSE_TYPE_LABEL } from '../lib/workspace/bplanTypes';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const W = 336;
  let card = $state<HTMLDivElement | null>(null);
  let height = $state(240);
  $effect(() => {
    // Höhe nach jedem Inhaltswechsel neu messen, damit die Karte im Fenster bleibt
    void planBrief.plans;
    void planBrief.expanded;
    if (card) height = card.offsetHeight;
  });
  const left = $derived(Math.max(12, Math.min(planBrief.x + 14, window.innerWidth - W - 12)));
  const top = $derived(Math.max(12, Math.min(planBrief.y - 24, window.innerHeight - height - 12)));

  const LAND_USE: Record<string, string> = {
    WS: 'Small residential estate',
    WR: 'Pure residential area',
    WA: 'General residential area',
    WB: 'Special residential area',
    MD: 'Village area',
    MDW: 'Village residential area',
    MI: 'Mixed area',
    MU: 'Urban area',
    MK: 'Core area',
    GE: 'Commercial area',
    GI: 'Industrial area',
    SO: 'Special area'
  };
  const MODE: Record<string, string> = { open: 'open', closed: 'closed', deviating: 'deviating' };

  const stand = (p: PlanBrief): { tone: 'ok' | 'draft' | 'old'; text: string } =>
    p.draft
      ? { tone: 'draft', text: p.stage ? `${t('In procedure')} · ${p.stage}` : t('In procedure – draft') }
      : p.kind === 'older'
        ? { tone: 'old', text: p.date ? t('Older plan of {date}', { date: p.date }) : t('Older plan') }
        : { tone: 'ok', text: p.date ? t('In force since {date}', { date: p.date }) : t('In force') };

  const num = (v: number, digits = 1) => formatNumber(v, digits);
  /** Höchstmaß der Höhe, das der Plan nennt (Gebäude-, First- oder Traufhöhe) */
  const heightOf = (z: { heightM?: number; heightMinM?: number; ridgeM?: number; eavesM?: number }): { label: string; value: number; min?: number } | null =>
    z.heightM !== undefined ? { label: t('Building height'), value: z.heightM, min: z.heightMinM } : z.ridgeM !== undefined ? { label: t('Ridge height'), value: z.ridgeM } : z.eavesM !== undefined ? { label: t('Eaves height'), value: z.eavesM } : null;

  /** Name der Unterlage ohne den vorangestellten Plannamen („… – Blatt 1“ → „Blatt 1“) */
  const docLabel = (doc: string, plan: string): string => {
    const tail = doc.includes(' – ') ? doc.slice(doc.lastIndexOf(' – ') + 3).trim() : doc;
    return !tail || tail === plan || plan.endsWith(tail) ? t('Plan drawing') : tail;
  };

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && planBrief.open) planBrief.close();
  }
  function openRecord() {
    planBrief.close();
    bplan.dialogOpen = true;
  }
</script>

<svelte:window onkeydown={onKey} />

{#if planBrief.open}
  <div class="brief" bind:this={card} style:left="{left}px" style:top="{top}px" style:width="{W}px" role="dialog" aria-label={t('Zoning plan at this point')}>
    <header>
      <span class="eyebrow"><Icon name="layers" size={14} /> {t('Zoning plan at this point')}</span>
      <button class="close" aria-label={t('Close')} onclick={() => planBrief.close()}><Icon name="x" size={14} /></button>
    </header>

      {#each planBrief.plans as p, i (p.name)}
        {@const s = stand(p)}
        {@const open = planBrief.expanded === i}
        {@const v = open ? planBrief.valuesFor(p) : null}
        <section class:open>
          <button class="head" aria-expanded={open} onclick={() => (planBrief.expanded = open ? -1 : i)}>
            <span class="dot {s.tone}"></span>
            <span class="name">{p.name}</span>
            <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
          </button>
          {#if open}
            <div class="body">
              <span class="chip {s.tone}">{s.text}</span>

              {#if v}
                {@const z = v.zone}
                {@const h = heightOf(z)}
                <div class="use">
                  {#if z.landUse}<b>{z.landUse}</b>{/if}
                  <span>{z.landUse ? t(LAND_USE[z.landUse] ?? z.landUse) : z.name}{v.zones > 1 ? ` · ${t('{n} zones in the plan', { n: v.zones })}` : ''}</span>
                </div>
                <div class="tiles">
                  {#if z.grz !== undefined}
                    <div class="tile">
                      <span class="k">GRZ</span>
                      <span class="val">{num(z.grz, 2)}</span>
                      <span class="bar"><i style:width="{Math.min(100, z.grz * 100)}%"></i></span>
                    </div>
                  {/if}
                  {#if z.gfz !== undefined}
                    <div class="tile">
                      <span class="k">GFZ</span>
                      <span class="val">{num(z.gfz, 2)}</span>
                      <span class="bar"><i style:width="{Math.min(100, (z.gfz / 4) * 100)}%"></i></span>
                    </div>
                  {/if}
                  {#if z.storeys !== undefined}
                    <div class="tile">
                      <span class="k">{t('Storeys')}</span>
                      <span class="val">{z.storeysKind === 'range' && z.storeysMin !== undefined ? `${roman(z.storeysMin)}–` : ''}{roman(z.storeys)}</span>
                      <span class="floors">{#each Array(Math.min(z.storeys, 10)) as _, k (k)}<i></i>{/each}</span>
                    </div>
                  {/if}
                  {#if h}
                    <div class="tile" class:wide={h.min !== undefined || z.heightRef === 'nhn'}>
                      <span class="k">{h.label}</span>
                      <!-- Höhen über NHN sind keine Gebäudehöhen über Gelände: die Bezugsangabe gehört dazu -->
                      <span class="val">{h.min !== undefined ? `${num(h.min)}–` : ''}{num(h.value)}<small> m{z.heightRef === 'nhn' ? ` ${t('above sea level (NHN)')}` : ''}</small></span>
                    </div>
                  {/if}
                  {#if z.buildingMode}
                    <div class="tile">
                      <span class="k">{t('Building mode')}</span>
                      <span class="val word">{t(MODE[z.buildingMode] ?? z.buildingMode)}</span>
                    </div>
                  {/if}
                </div>
                {#if z.houseTypes}<p class="note">{t(HOUSE_TYPE_LABEL[z.houseTypes])}</p>{/if}
                <p class="note">
                  {v.origin === 'project' ? (z.confirmed ? t('Values from the project’s plan sheet, checked against the plan.') : t('Values from the project’s plan sheet, not yet checked against the plan.')) : t('Values confirmed by other users for this plan.')}
                </p>
              {:else}
                <p class="note empty">{t('The provisions of this plan have not been read yet.')}</p>
              {/if}

              {#if p.documents.length}
                <ul class="docs">
                  {#each p.documents.slice(0, 5) as d (d.id)}
                    <li><Icon name={d.part === 'text' ? 'file' : 'image'} size={14} /> <span title={d.name}>{docLabel(d.name, p.name)}</span></li>
                  {/each}
                  {#if p.documents.length > 5}<li class="more">{t('and {n} more', { n: p.documents.length - 5 })}</li>{/if}
                </ul>
              {:else}
                <p class="note upload"><Icon name="upload" size={14} /> <span>{p.draft ? t('Drafts in procedure cannot be fetched automatically. Please upload the plan yourself.') : t('This plan cannot be fetched automatically. Please upload it yourself.')}</span></p>
              {/if}
              <p class="source">{[p.source, p.license].filter(Boolean).join(' · ')}</p>
            </div>
          {/if}
        </section>
      {/each}
      {#if !ws.readOnly}
        <footer>
          <Button size="small" variant="secondary" icon="upload" onclick={openRecord}>{t('Open zoning record')}</Button>
        </footer>
      {/if}
  </div>
{/if}

<style>
  .brief {
    position: fixed;
    z-index: 900;
    max-height: calc(100vh - 24px);
    overflow-y: auto;
    background: var(--w, var(--white));
    color: var(--tinte);
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    box-shadow: 0 12px 32px color-mix(in srgb, var(--shadow-ink) 18%, transparent), 0 2px 6px color-mix(in srgb, var(--shadow-ink) 8%, transparent);
    font-size: var(--fs-ui);
    animation: rise var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .brief {
      animation: none;
    }
  }
  header {
    /* Kopf mit dem X bleibt beim Rollen stehen (Nutzer 12.12.2026) */
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--w, var(--white));
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 12px 8px 12px;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: var(--r-knopf);
    background: none;
    color: var(--tinte-2);
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  .close:hover {
    background: var(--flaeche);
    color: var(--tinte);
  }
}
  .state {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px 16px;
    color: var(--tinte-2);
  }
  section {
    border-top: 1px solid var(--linie-2);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 12px 12px 12px 12px;
    border: 0;
    background: none;
    color: var(--tinte);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  .head:hover {
    background: var(--flaeche-plan);
  }
}
  .open > .head {
    font-weight: var(--p-gewicht-betont);
  }
  .name {
    flex: 1;
    min-width: 0;
    line-height: var(--p-zeile-ui);
  }
  section:not(.open) .name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--linie-knopf);
  }
  .dot.ok {
    background: var(--g-600);
  }
  .dot.draft {
    background: var(--v-500);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 0 12px 12px;
  }
  .chip {
    align-self: flex-start;
    padding: 2px 8px;
    border-radius: var(--r-marke);
    font-size: var(--ui-fs-1);
    background: var(--flaeche);
    color: var(--tinte-2);
  }
  .chip.ok {
    background: var(--frost);
    color: var(--g-700);
  }
  .chip.draft {
    background: var(--v-100);
    color: var(--v-700);
  }
  .use {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .use b {
    font-size: var(--ui-fs-4);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
  }
  .use span {
    color: var(--tinte-2);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 8px;
    border-radius: var(--r-kasten);
    background: var(--flaeche);
    min-height: 58px;
  }
  /* Spanne oder Höhe über NHN: der Wert braucht zwei Spalten */
  .tile.wide {
    grid-column: span 2;
  }
  .k {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .val {
    font-size: var(--ui-fs-3);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
    line-height: var(--p-zeile-eng);
  }
  .val.word {
    font-size: var(--fs-ui);
  }
  .val small {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .bar {
    margin-top: auto;
    height: 3px;
    border-radius: var(--r-balken);
    background: var(--linie);
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--g-600);
  }
  .floors {
    display: flex;
    flex-direction: column-reverse;
    gap: 1px;
    margin-top: auto;
    width: 22px;
  }
  .floors i {
    display: block;
    height: 2px;
    background: var(--g-600);
    border-radius: var(--r-balken);
  }
  .note {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .note.empty {
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    background: var(--flaeche);
  }
  .note.upload {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
  }
  .docs {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .docs li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    color: var(--tinte);
  }
  .docs li span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .docs .more {
    padding-left: 20px;
    color: var(--tinte-2);
  }
  .source {
    margin: 0;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    padding: 12px 12px 12px;
    border-top: 1px solid var(--linie-2);
  }
</style>
