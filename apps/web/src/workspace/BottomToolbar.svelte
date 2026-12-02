<script lang="ts">
  // Werkzeugleiste unten (Redesign 2026-11-09): nur Piktogramme, Werkzeuge des aktiven Ablauf-Schritts.
  // Keine Text-Menüs mehr: jede Zonenart ist ein eigenes Werkzeug. Tooltip = Name + Taste.
  // Verschieben/Drehen/Löschen stehen seit Dok. 74 Stufe 2 im Kopf der Eigenschaften (SelectionActions); Messen hier.
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { tooltip } from '../lib/actions/tooltip';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import type { BuildingDetail } from '../lib/types';
  import { getWorkspace } from '../lib/workspace/context';
  import { ZONE_LABEL } from '../lib/workspace/factory';
  import { isVegetationTool, type VegetationTool, type ZoneTool } from '../lib/workspace/store.svelte';
  import { t } from '../lib/i18n/index.svelte';

  // KI-Assistent und Präsentieren (02.12.2026): letzte Einträge der Leiste, Zustand und Umschalten beim Arbeitsbereich
  let {
    showAgent = false,
    onAgent,
    onPresent
  }: { showAgent?: boolean; onAgent?: () => void; onPresent?: () => void } = $props();
  const ws = getWorkspace();

  /** Zu wenig Platz bis zur Ansichtsleiste rechts: der Assistent zeigt nur sein Symbol (Name im Tooltip) */
  function fitAgent(node: HTMLElement) {
    const main = node.parentElement;
    if (!main) return;
    const place = () => {
      node.classList.remove('compact');
      const vr = main.querySelector<HTMLElement>('.view-toolbar')?.getBoundingClientRect();
      const limit = vr && vr.width ? vr.left - 12 : main.getBoundingClientRect().right - 12;
      if (node.getBoundingClientRect().right > limit) node.classList.add('compact');
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Panels gleiten beim Öffnen: nach der Bewegung noch einmal messen
    const later = () => {
      place();
      clearTimeout(timer);
      timer = setTimeout(place, 320);
    };
    const ro = new ResizeObserver(later);
    ro.observe(main);
    ro.observe(node);
    const mo = new MutationObserver(later);
    mo.observe(main, { attributes: true, attributeFilter: ['class', 'style'] });
    later();
    return {
      destroy: () => {
        ro.disconnect();
        mo.disconnect();
        clearTimeout(timer);
      }
    };
  }

  type Z = { zone: ZoneTool; icon: string };
  const ZONES: Record<string, Z[]> = {
    site: [
      { zone: 'site-boundary', icon: 'zone-site' },
      { zone: 'generative-zone', icon: 'zone-gen' },
      { zone: 'road', icon: 'road' }
    ],
    design: [
      { zone: 'generative-zone', icon: 'zone-gen' },
      { zone: 'parking', icon: 'parking' }
    ],
    plans: [],
    review: [{ zone: 'statistics-zone', icon: 'zone-stats' }]
  };
  // Ausblendfläche für Google 3D (Nutzer 20.11.2026): nur solange Google 3D an ist, in jedem Schritt
  const zones = $derived([...(ZONES[ws.step] ?? []), ...(ws.showGoogle3d ? [{ zone: 'google-clip' as ZoneTool, icon: 'eye-off' }] : [])]);
  const showBuilding = $derived(ws.step === 'design');
  // Vegetation (Nutzer 21.11.2026): ein Werkzeug „Vegetation“ statt „Park“, darunter Park, Baumreihe und Einzelbaum
  const showVegetation = $derived(ws.step === 'design');
  const VEG: { tool: VegetationTool; icon: string; label: string; description: string }[] = [
    { tool: 'park', icon: 'veg-park', label: 'Park', description: 'Area with randomly scattered trees' },
    { tool: 'tree-row', icon: 'veg-row', label: 'Tree row', description: 'Trees at a fixed spacing along a line. Double-click or Enter to finish.' },
    { tool: 'tree', icon: 'veg-tree', label: 'Single tree', description: 'Click to plant a tree. Esc to stop.' }
  ];
  const vegActive = $derived(ws.tool === 'zone' && isVegetationTool(ws.zoneTool));
  function pickVegetation(v?: VegetationTool) {
    if (!v && vegActive) {
      ws.setTool('select');
      return;
    }
    const z = v ?? ws.vegetationTool;
    ws.setVegetationTool(z);
    ws.zoneSource = 'draw';
    ws.zoneTool = z;
    ws.setTool('zone');
    ws.selectedId = null;
  }

  function pickZone(z: ZoneTool) {
    if (ws.tool === 'zone' && ws.zoneTool === z) {
      ws.setTool('select');
      return;
    }
    ws.zoneTool = z;
    ws.setTool('zone');
    ws.selectedId = null;
  }
  const isZone = (z: ZoneTool) => ws.tool === 'zone' && ws.zoneTool === z;
</script>

<div class="dock" role="toolbar" aria-label={t('Site tools')} use:fitAgent>
  <div class="group hk-float">
    <IconButton shape="square" icon="cursor" label={t('Select')} description="Esc" placement="top" selected={ws.tool === 'select'} pressed={ws.tool === 'select'} onclick={() => ws.setTool('select')} />
    {#if showBuilding || zones.length}<span class="sep" aria-hidden="true"></span>{/if}
    {#if showBuilding}
      <IconButton
        shape="square"
        icon="building"
        label={t('Building')}
        description="B"
        placement="top"
        selected={ws.tool === 'building'}
        pressed={ws.tool === 'building'}
        onclick={() => {
          ws.setTool(ws.tool === 'building' ? 'select' : 'building');
          ws.selectedId = null;
        }}
      />
    {/if}
    {#each zones as z (z.zone)}
      <IconButton shape="square" icon={z.icon} label={t(ZONE_LABEL[z.zone])} description={z.zone === 'google-clip' ? t('Draw an area in which the Google 3D model is hidden – e.g. an existing building that is missing from the surroundings data.') : undefined} placement="top" selected={isZone(z.zone)} pressed={isZone(z.zone)} onclick={() => pickZone(z.zone)} />
    {/each}
    {#if showVegetation}
      <IconButton shape="square" icon="vegetation" label={t('Vegetation')} description={t('Park, tree row or single tree')} placement="top" selected={vegActive} pressed={vegActive} onclick={() => pickVegetation()} />
    {/if}
    <span class="sep" aria-hidden="true"></span>
    <IconButton shape="square" icon="ruler" label={t('Measure')} description="D" placement="top" selected={ws.tool === 'measure'} pressed={ws.tool === 'measure'} onclick={() => ws.setTool(ws.tool === 'measure' ? 'select' : 'measure')} />
    <!-- Assistent und Präsentieren: abgesetzt von den Zeichenwerkzeugen; beim Präsentieren bleibt nur der Schalter zum Beenden -->
    <span class="gap" aria-hidden="true"></span>
    {#if showAgent && !ws.presenting}
      <button type="button" class="agent" aria-label={t('Open AI assistant')} use:tooltip={{ text: t('AI assistant'), description: t('Ask, explain, change the scenario'), shortcut: '6', placement: 'top' }} onclick={onAgent}>
        <span class="spark" aria-hidden="true"><Icon name="plotra" size={16} /></span>
        <span class="agent-label">{t('AI assistant')}</span>
      </button>
    {/if}
    <IconButton
      shape="square"
      icon="play"
      label={ws.presenting ? t('End presentation') : t('Present')}
      description={ws.presenting ? 'F · Esc' : `${t('Hide hints, key figures and legends over the scene')} · F`}
      placement="top"
      selected={ws.presenting}
      pressed={ws.presenting}
      onclick={onPresent}
    />
  </div>

  {#if ws.tool === 'building'}
    <div class="group sub hk-float" role="toolbar" aria-label={t('Building footprint mode')}>
      <IconButton shape="square" size="small" icon="polyline" label={t('Line')} description="L" placement="top" selected={ws.buildingMode === 'polyline'} pressed={ws.buildingMode === 'polyline'} onclick={() => ws.setBuildingMode('polyline')} />
      <IconButton shape="square" size="small" icon="polygon" label={t('Freeform polygon')} description="P" placement="top" selected={ws.buildingMode === 'polygon'} pressed={ws.buildingMode === 'polygon'} onclick={() => ws.setBuildingMode('polygon')} />
      <span class="sep" aria-hidden="true"></span>
      <!-- Darstellung des neuen Gebäudes (Nutzer 01.12.2026): einfach = weiß mit Wohnungsteilung, detailliert = Fassade und Material -->
      <SegmentedControl
        value={ws.drawDetail}
        label={t('New building')}
        options={[{ value: 'einfach', label: t('Simple') }, { value: 'detailliert', label: t('Detailed') }] as { value: BuildingDetail; label: string }[]}
        onchange={(v) => ws.setDrawDetail(v)}
      />
    </div>
  {/if}
  {#if vegActive}
    <div class="group sub hk-float" role="toolbar" aria-label={t('Vegetation')}>
      {#each VEG as v (v.tool)}
        <IconButton shape="square" size="small" icon={v.icon} label={t(v.label)} description={t(v.description)} placement="top" selected={ws.zoneTool === v.tool} pressed={ws.zoneTool === v.tool} onclick={() => pickVegetation(v.tool)} />
      {/each}
    </div>
  {:else if ws.tool === 'zone' && ws.zoneTool !== 'road'}
    <div class="group sub hk-float" role="toolbar" aria-label={t('Zone source')}>
      <IconButton shape="square" size="small" icon="polygon" label={t('Draw zone')} placement="top" selected={ws.zoneSource === 'draw'} pressed={ws.zoneSource === 'draw'} onclick={() => (ws.zoneSource = 'draw')} />
      <IconButton shape="square" size="small" icon="parcel" label={t('From parcels')} description={t('Pick cadastral parcels')} placement="top" selected={ws.zoneSource === 'parcels'} pressed={ws.zoneSource === 'parcels'} onclick={() => (ws.zoneSource = 'parcels')} />
    </div>
  {/if}
</div>

<style>
  .dock {
    position: absolute;
    bottom: 16px;
    /* unten links auf der freien Arbeitsfläche rechts vom Panel (Lovable-Mockup) */
    left: calc(var(--ws-left, 0px) + 14px);
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 25;
  }
  /* schwebende Pill-Leiste über der Szene (Lovable-Editor-Duktus) */
  /* eckige Leiste über der Szene (Lovable `.system-toolbar`): Weiß, Nebel-Kante, 3 px Polster */
  .group {
    display: flex;
    align-items: center;
    gap: 1px;
    padding: 2px;
    border-radius: var(--r-knopf);
  }
  /* Abstand statt Linie zwischen Zeichenwerkzeugen und Assistent/Präsentieren (Gruppen ≥ 2× innerer Abstand) */
  .gap {
    width: 12px;
    flex: none;
  }
  .agent {
    height: var(--h-bedien);
    display: inline-flex;
    align-items: center;
    gap: var(--p-abstand-bedien); /* 02.12.2026: Knopflücke 8, Polster 12/4, Höhe bleibt */
    padding: 0 var(--p-abstand-zeile) 0 4px;
    border-radius: var(--r-knopf);
    color: var(--tinte);
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
    flex: none;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
    .agent:hover {
      background: var(--hover);
    }
  }
  .agent:active {
    transform: scale(0.97);
  }
  .agent:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Symbol des Assistenten auf hellem Salbei-Blau (wie bisher der schwebende Knopf) */
  .spark {
    width: var(--h-mini);
    height: var(--h-mini);
    display: grid;
    place-items: center;
    border-radius: var(--r-knopf-s);
    background: color-mix(in srgb, var(--site-select) 12%, var(--sage-100));
    color: var(--site-select);
  }
  .dock:global(.compact) .agent {
    width: var(--h-bedien);
    padding: 0;
    justify-content: center;
  }
  .dock:global(.compact) .agent-label {
    display: none;
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--linie);
  }
  @media (prefers-reduced-motion: no-preference) {
    .sub {
      animation: sub-in var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
  }
  @keyframes sub-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }
  @media (max-width: 640px) {
    .dock {
      left: calc(var(--ws-left, 0px) + var(--ws-gap));
      transform: none;
      flex-wrap: wrap;
      max-width: calc(100% - 13rem);
    }
    .agent {
      width: var(--h-bedien);
      padding: 0;
      justify-content: center;
    }
    .agent-label {
      display: none;
    }
  }
</style>
