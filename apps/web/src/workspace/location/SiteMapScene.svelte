<script lang="ts">
  // Standort-Tool (Dok. 59): eine Ansicht des 2D-Analyseplans in der 3D-Szene („In 3D zeigen“). Wie SiteOverlay als SVG über
  // der Szene, Lage aus der Kamera. Gezeigt wird der beim Übergeben festgehaltene Stand (siteMap.scene: Ansicht, Fortbewegung,
  // Themen, gewähltes Ziel); späteres Umschalten im Schritt „Standort“ ändert die Szene nicht. Inhalt je Ansicht: siteMapScene.ts
  // (Isochronen gestrichelt, Wege durchgezogen, Ziele als dunkle Punkte mit Themenring, Achsen violett, Grünzüge gepunktet,
  // Knoten als Ring, Luftlinien-Ringe). Planmeter (relativ zum Grundstücksschwerpunkt `origin`) → Länge/Breite → Szenenmeter
  // (relativ zum Bezugspunkt der Szene), einmal je Stand umgerechnet. Neu projiziert wird nur, wenn sich Kamera oder Größe ändern.
  import { onDestroy, onMount } from 'svelte';
  import type { SceneView } from '../../lib/scene/SceneView';
  import { localToLonLat, lonLatToLocal } from '../../lib/util/geo';
  import { siteMap, viewLabel, MODE_VIEWS } from '../../lib/workspace/siteMap.svelte';
  import { categoryLabel } from '../../lib/workspace/siteAnalysis.svelte';
  import { MAP_GROUP_COLOR, formatRoute, simplifyFlat } from '../../lib/workspace/siteMapDraw';
  import { circleFlat, sceneContent } from '../../lib/workspace/siteMapScene';
  import type { Flat } from '../../lib/workspace/siteMapTypes';
  import { formatNumber } from '../../lib/util/math';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    host: HTMLElement;
    view: SceneView;
    referencePoint: [number, number];
  }
  let { host, view, referencePoint }: Props = $props();

  /* ---- neu zeichnen nur bei Kamerabewegung oder Größenänderung ---- */
  let frame = $state(0);
  let raf = 0;
  let lastSig = '';
  function cameraSig(): string {
    const c = view.camera;
    const r = host.getBoundingClientRect();
    const m = c.matrixWorld.elements;
    const p = c.projectionMatrix.elements;
    let sig = `${r.left.toFixed(0)},${r.top.toFixed(0)},${r.width.toFixed(0)},${r.height.toFixed(0)}`;
    for (let i = 0; i < 16; i++) sig += `,${m[i].toFixed(4)},${p[i].toFixed(5)}`;
    return sig;
  }
  onMount(() => {
    const tick = () => {
      const sig = cameraSig();
      if (sig !== lastSig) {
        lastSig = sig;
        frame++;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  onDestroy(() => cancelAnimationFrame(raf));

  type Pt = { x: number; y: number };
  const map = $derived(siteMap.map);
  const spec = $derived(siteMap.scene);

  /** Planmeter → Szenenmeter */
  function toScene(f: Flat, origin: [number, number]): Pt[] {
    const out: Pt[] = [];
    for (let i = 0; i + 1 < f.length; i += 2) {
      const [lon, lat] = localToLonLat({ x: f[i], y: f[i + 1] }, origin);
      out.push(lonLatToLocal(lon, lat, referencePoint));
    }
    return out;
  }
  const pt = (at: [number, number], origin: [number, number]) => toScene([at[0], at[1]], origin)[0];

  /** Geometrie in Szenenmetern, vereinfacht (genug für Bodenlinien, wenige Projektionen je Bild) */
  const geo = $derived.by(() => {
    if (!map) return null;
    const c = sceneContent(map, siteMap.edits, spec);
    const o = map.base.origin;
    const byId = new Map(map.pois.map((p) => [p.id, p]));
    return {
      isos: c.isos.map((iso) => ({ minutes: iso.minutes, rings: iso.rings.map((r) => toScene(simplifyFlat(r, 6, true), o)) })),
      routes: c.routes.map((r) => ({
        ...r,
        label: `${byId.get(r.poiId)?.name ?? categoryLabel(r.category)} · ${formatRoute(r.minutes, r.length, formatNumber)}`,
        scene: toScene(simplifyFlat(r.pts, 3), o)
      })),
      pins: c.pins.map((p) => ({ ...p, label: p.name ? `${p.name} · ${categoryLabel(p.category)}` : categoryLabel(p.category), scene: pt(p.at, o) })),
      axes: c.axes.map((a) => toScene(simplifyFlat(a.pts, 6), o)),
      corridors: c.corridors.map((x) => toScene(simplifyFlat(x.pts, 6), o)),
      nodes: c.nodes.map((n) => pt(n, o)),
      transit: c.transit.map((l) => toScene(simplifyFlat(l, 6), o)),
      rings: c.rings.map((r) => ({ r, scene: toScene(circleFlat(r), o) }))
    };
  });

  /** Bildschirmpfad; Punkte außerhalb der Sicht trennen die Linie */
  function path(pts: Pt[], closed: boolean, r: DOMRect): string {
    let d = '';
    let pen = false;
    const list = closed && pts.length ? [...pts, pts[0]] : pts;
    for (const p of list) {
      const s = view.toScreenVisible(p, 0.6);
      if (!s) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${(s.x - r.left).toFixed(1)},${(s.y - r.top).toFixed(1)}`;
      pen = true;
    }
    return d;
  }
  function screen(p: Pt | undefined, r: DOMRect): Pt | null {
    const s = p ? view.toScreenVisible(p, 0.6) : null;
    return s ? { x: s.x - r.left, y: s.y - r.top } : null;
  }
  /** nördlichster sichtbarer Punkt eines Rings (Beschriftung) */
  function topOf(ring: Pt[], r: DOMRect): Pt | null {
    const top = ring.length ? ring.reduce((a, b) => (b.y > a.y ? b : a)) : undefined;
    return screen(top, r);
  }

  const shapes = $derived.by(() => {
    void frame;
    const g = geo;
    if (!g) return null;
    const r = host.getBoundingClientRect();
    return {
      isos: g.isos.map((iso) => {
        const ring = iso.rings.reduce((a, b) => (b.length > a.length ? b : a), [] as Pt[]);
        return { minutes: iso.minutes, d: iso.rings.map((x) => path(x, true, r)).join(''), label: topOf(ring, r) };
      }),
      rings: g.rings.map((x) => ({ r: x.r, d: path(x.scene, true, r), label: topOf(x.scene, r) })),
      transit: g.transit.map((l) => path(l, false, r)).join(''),
      corridors: g.corridors.map((l) => path(l, false, r)),
      axes: g.axes.map((l) => path(l, false, r)),
      nodes: g.nodes.map((n) => screen(n, r)).filter((n): n is Pt => !!n),
      routes: g.routes.map((rt) => ({ ...rt, d: path(rt.scene, false, r), end: screen(rt.scene[rt.scene.length - 1], r) })),
      pins: g.pins.map((p) => ({ ...p, s: screen(p.scene, r) })).filter((p) => !!p.s)
    };
  });

  /** Hinweis oben: welche Ansicht in welcher Fortbewegung, ggf. mit gewähltem Ziel */
  const chipLabel = $derived.by(() => {
    const parts = [viewLabel(spec.view)];
    if (MODE_VIEWS.includes(spec.view)) parts.push(spec.mode === 'walk' ? t('On foot') : t('Bike'));
    const poi = spec.poi && map ? map.pois.find((p) => p.id === spec.poi) : undefined;
    if (poi && MODE_VIEWS.includes(spec.view)) parts.push(poi.name ?? categoryLabel(poi.category));
    return parts.join(' · ');
  });
</script>

{#if shapes}
  <svg class="sm-scene" aria-hidden="true">
    {#each shapes.isos as iso (iso.minutes)}
      <path d={iso.d} class="iso-c" />
      <path d={iso.d} class="iso" />
    {/each}
    <!-- Luftlinien-Ringe über den Isochronen: Umwege (Isochrone innerhalb des Rings) bleiben sichtbar -->
    {#each shapes.rings as ring (ring.r)}
      <path d={ring.d} class="iso-c" />
      <path d={ring.d} class="ring" />
    {/each}
    {#if shapes.transit}<path d={shapes.transit} class="transit" />{/if}
    {#each shapes.corridors as d, i (i)}
      <path {d} class="corr-c" />
      <path {d} class="corr" />
    {/each}
    {#each shapes.axes as d, i (i)}
      <path {d} class="route-c" />
      <path {d} class="axis" />
    {/each}
    {#each shapes.nodes as n, i (i)}<circle cx={n.x} cy={n.y} r="6" class="node" />{/each}
    {#each shapes.routes as rt (rt.poiId)}
      <g class:faint={rt.faint} class:sel={rt.selected}>
        <path d={rt.d} class="route-c" />
        <path d={rt.d} class="route" style:stroke={MAP_GROUP_COLOR[rt.group]} />
        {#if rt.end}<circle cx={rt.end.x} cy={rt.end.y} r={rt.selected ? 5 : 4} class="end" style:fill={MAP_GROUP_COLOR[rt.group]}><title>{rt.label}</title></circle>{/if}
      </g>
    {/each}
    {#each shapes.pins as p (p.id)}
      {#if p.s}<circle cx={p.s.x} cy={p.s.y} r="3.6" class="pin" class:sel={p.id === spec.poi} style:stroke={MAP_GROUP_COLOR[p.group]}><title>{p.label}</title></circle>{/if}
    {/each}
    {#each shapes.isos as iso (iso.minutes)}
      {#if iso.label}<text x={iso.label.x} y={iso.label.y - 6} text-anchor="middle" class="lab">{iso.minutes} min</text>{/if}
    {/each}
    {#each shapes.rings as ring (ring.r)}
      {#if ring.label}<text x={ring.label.x} y={ring.label.y - 6} text-anchor="middle" class="lab">{formatNumber(ring.r, 0)} m</text>{/if}
    {/each}
  </svg>
  <div class="sm-chip hk-float" role="status">
    <span class="dot" aria-hidden="true"></span>
    <span class="txt">
      <b>{t('Location analysis')}</b>
      <small>{chipLabel}</small>
    </span>
    <IconButton size="small" icon="x" label={t('Hide in 3D')} placement="bottom" onclick={() => (siteMap.scene = { ...siteMap.scene, on: false })} />
  </div>
{/if}

<style>
  .sm-scene {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 5;
  }
  .iso-c {
    fill: none;
    stroke: var(--white);
    stroke-width: 4;
    stroke-linejoin: round;
    opacity: 0.7;
  }
  .iso {
    fill: none;
    stroke: var(--reach-line); /* Variante C (26.11.): Erreichbarkeit in Petrol wie im Plan */
    stroke-width: 1.8;
    stroke-linejoin: round;
  }
  .route-c {
    fill: none;
    stroke: var(--white);
    stroke-width: 6;
    stroke-linejoin: round;
    stroke-linecap: round;
    opacity: 0.85;
  }
  .route {
    fill: none;
    stroke-width: 3;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .end {
    stroke: var(--white);
    stroke-width: 1.5;
    pointer-events: auto;
  }
  .ring {
    fill: none;
    stroke: var(--tinte-2);
    stroke-width: 1.2;
    stroke-dasharray: 3 4;
  }
  .transit {
    fill: none;
    stroke: var(--tinte);
    stroke-width: 1.4;
    stroke-linejoin: round;
    opacity: 0.75;
  }
  .corr-c {
    fill: none;
    stroke: var(--white);
    stroke-width: 6;
    stroke-linecap: round;
    opacity: 0.7;
  }
  .corr {
    fill: none;
    stroke: var(--theme-grn);
    stroke-width: 3.2;
    stroke-linecap: round;
    stroke-dasharray: 0.1 7;
  }
  .axis {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 3.2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  .node {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 2;
  }
  .faint {
    opacity: 0.35;
  }
  .sel .route {
    stroke-width: 4;
  }
  .pin {
    fill: var(--tinte);
    stroke-width: 1.6;
    pointer-events: auto;
  }
  .pin.sel {
    r: 5.5;
    stroke-width: 2.2;
  }
  .lab {
    font: var(--p-gewicht-betont) var(--p-schrift-12) var(--font-family-mono);
    fill: var(--tinte);
    paint-order: stroke;
    stroke: var(--white);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  /* Hinweis oben mittig: was gezeigt wird, mit Ausschalter */
  .sm-chip {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 6;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 4px 4px 12px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1.5px dashed var(--tinte);
  }
  .txt {
    display: flex;
    flex-direction: column;
    line-height: var(--p-zeile-eng);
  }
  .txt b {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .txt small {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
  }
</style>
