<script lang="ts">
  import { floorPlanDXF } from '../lib/export/dxf';
  import { downloadBlob, safeName } from '../lib/scene/exporters';
  // Plan-Blatt über der Szene im Schritt „Grundrisse“ (Redesign 2026-11-09, Plan-Editor-Layout).
  // Zeichnet das gewählte Geschoss aus der Wohnungsteilung der Engine; Raumzonierung Stufe 1 (lib/workspace/floorPlan).
  import Icon from '../components/ui/Icon.svelte';
  import Glyph, { unitRooms } from '../components/ui/Glyph.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { objectLabel } from '../lib/workspace/factory';
  import { extractFloor, labelPoint, roomSchema, ringArea, unitFloors, type Ring } from '../lib/workspace/floorPlan';
  import { plan } from '../lib/workspace/planState.svelte';
  import { detailedPlans } from '../lib/workspace/detailedPlans.svelte';
  import { ZI_TO_UNIT } from '../lib/workspace/floorPlanDto';
  import DetailedPlanLayer from './DetailedPlanLayer.svelte';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { facadeBands } from '../lib/workspace/environment';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { formatNumber } from '../lib/util/math';
  import type { BuildingObject } from '../lib/types';
  import { rotationToRad } from '../lib/util/geo';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const building = $derived(ws.objects.find((o) => o.id === plan.buildingId && o.type === 'building') as BuildingObject | undefined);
  const fp = $derived(building ? extractFloor(building, plan.floor) : null);
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));
  // Übersicht aller Häuser (Nutzer 11.11.2026: mit drei Baukörpern irritiert ein einzelnes Haus) – genordet, in der
  // echten Lage, je Haus das gewählte Geschoss (oder sein nächstes Wohngeschoss); ein Klick öffnet das Haus
  const allBuildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed'));
  const overview = $derived(!building && allBuildings.length > 1);
  type Tf = (x: number, y: number) => [number, number];
  const houses = $derived.by(() => {
    if (!overview) return [];
    return allBuildings.map((b) => {
      const fl = unitFloors(b);
      const f = fl.includes(plan.floor) ? plan.floor : (fl[Math.min(1, fl.length - 1)] ?? 0);
      const pos = b.transformation.position;
      const r = rotationToRad(b.transformation.rotation);
      const c = Math.cos(r), sn = Math.sin(r);
      const tf: Tf = (x, y) => [x * c - y * sn + pos.x, -(x * sn + y * c + pos.y)];
      const hf = extractFloor(b, f);
      const busy = detailedPlans.running(b.id);
      const det = !hf || !hf.units.length ? [] : busy ? detailedPlans.previews(b) : detailedPlans.selected(b);
      return { b, fp: hf, tf, det, done: new Set(det.map((x) => x.blockIndex)) };
    });
  });
  const dTf = (r: Ring, tf: Tf) => r.map(([x, y], i) => { const [X, Y] = tf(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  function openHouse(id: string) {
    plan.buildingId = id;
    plan.unitKey = null;
    if (ws.selectedId !== id) ws.selectedId = null;
  }
  /** Berechnung der Grundrisse läuft für dieses Gebäude */
  const calculating = $derived(!!building && detailedPlans.running(building.id));
  const fpJob = $derived(building ? (detailedPlans.entries[building.id]?.job ?? null) : null);
  /** detaillierte Grundrisse (Server); während der Berechnung die vorläufig beste Variante je Abschnitt */
  const hasUnits = $derived(!!building && !!fp && fp.units.length > 0);
  /** während der Berechnung: fertige Abschnitte + vorläufig beste Variante der laufenden; danach die gewählten */
  const detailed = $derived(!hasUnits || !building ? [] : calculating ? detailedPlans.previews(building) : detailedPlans.selected(building));
  /** Darstellung: 'final' (Ergebnis), 'interim' (Berechnung läuft), 'massing' (nur Umrisse) */
  const mode = $derived(calculating ? (detailed.length ? 'interim' : 'massing') : detailed.length ? 'final' : 'massing');
  /** Wohnungsumrisse aus dem Baukörper – allein als Vorschau (Nutzer 11.11.2026: keine Raumzonierung), unter einem
   *  Ergebnis als Hintergrund für Abschnitte, die noch nichts haben */
  const zoned = $derived.by(() => {
    if (!fp) return [];
    const done = new Set(detailed.map((x) => x.blockIndex));
    // Abschnitte mit Grundriss ohne Umriss-Unterlage (sonst schiene sie durch Tür- und Fensteröffnungen)
    return fp.units.filter((u) => !done.has(u.blockIndex)).map((u) => ({ u, s: null as ReturnType<typeof roomSchema> | null }));
  });
  const progress = $derived(fpJob?.progress ?? null);
  /** Farbsaum der Fassaden nach Lärm bzw. Besonnung (Panel „Umwelt“), gebäude-lokal wie der Umriss */
  const envBands = $derived(building ? facadeBands(building, environmentData.of(building), environmentData.bandMode) : []);
  const fmtInt = (n: number) => formatNumber(n, 0);
  const hasNoFit = $derived(overview ? houses.some((h) => (h.fp?.units ?? []).some((u) => u.fit && !u.fit.ok)) : (fp?.units ?? []).some((u) => u.fit && !u.fit.ok));
  const legendTypes = $derived(overview ? [...new Set(houses.flatMap((h) => (h.det.length ? h.det.flatMap((x) => x.variant.units.map((u) => ZI_TO_UNIT[u.unitType])) : (h.fp?.units ?? []).map((u) => u.type))))] : detailed.length ? [...new Set(detailed.flatMap((x) => x.variant.units.map((u) => ZI_TO_UNIT[u.unitType])))] : [...new Set((fp?.units ?? []).map((u) => u.type))]);

  // plan rotated north-up: an outline edge runs horizontally, north at most 45° off up (planOrientation.ts)
  /** zoom factor of the sheet (1 = whole plan) */
  let zoom = $state(1);

  const ang = $derived(building ? sheetAngle(fp?.outline[0] ?? fp?.units[0]?.ring, building.transformation.rotation) : 0);
  const rot = (x: number, y: number): [number, number] => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const d = (r: Ring) => r.map(([x, y], i) => { const [X, Y] = rot(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  /** Grundfläche einer Wohnung exakt wie im 3D-Modell (Dreiecke der Unterseite, ein Pfad) */
  const tp = (tris: [number, number][][]) => tris.map((tr) => d(tr)).join(' ');
  const rp = (rings: Ring[]) => rings.map((r) => d(r)).join(' ');
  const centroid = (r: Ring): [number, number] => {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length; i++) {
      const [x0, y0] = r[i];
      const [x1, y1] = r[(i + 1) % r.length];
      const f = x0 * y1 - x1 * y0;
      a += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    return a ? rot(cx / (3 * a), cy / (3 * a)) : rot(r[0][0], r[0][1]);
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    if (overview) {
      for (const h of houses)
        for (const r of h.fp?.outline ?? [])
          for (const [x, y] of r) {
            const [X, Y] = h.tf(x, y);
            minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
          }
      return { minX, minY, maxX, maxY };
    }
    for (const r of [...(fp?.outline ?? []), ...(fp?.units.map((u) => u.ring) ?? []), ...(fp?.cores ?? [])])
      for (const [x, y] of r) {
        const [X, Y] = rot(x, y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return { minX, minY, maxX, maxY };
  });
  /** full sheet: plan plus margin and room for the scale bar */
  const base = $derived.by(() => {
    if (!fp && !(overview && Number.isFinite(box.minX))) return { x: 0, y: 0, w: 10, h: 10 };
    const { minX, minY, maxX, maxY } = box;
    const pad = Math.max(maxX - minX, maxY - minY) * 0.05 + 1.5;
    return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad + 3 };
  });
  const baseVb = $derived(`${base.x} ${base.y} ${base.w} ${base.h}`);

  // ---- zoom and pan (view only; the export always takes the full sheet) ----
  const MAX_ZOOM = 16;
  /** top-left corner of the visible window in plan units (null = whole sheet) */
  let origin = $state<{ x: number; y: number } | null>(null);
  const win = $derived({ x: origin?.x ?? base.x, y: origin?.y ?? base.y, w: base.w / zoom, h: base.h / zoom });
  const vb = $derived(`${win.x} ${win.y} ${win.w} ${win.h}`);
  let dragging = $state(false);

  function fit() {
    zoom = 1;
    origin = null;
  }
  // a different building (or the overview) starts with the whole plan again
  $effect(() => {
    void plan.buildingId;
    void overview;
    fit();
  });

  /** screen point → plan units (respects the letterboxing of preserveAspectRatio) */
  function toPlan(clientX: number, clientY: number): { x: number; y: number } | null {
    const m = svgEl?.getScreenCTM();
    if (!m || !svgEl) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }
  function clampOrigin(o: { x: number; y: number }, k: number) {
    // keep at least a third of the sheet in view
    const w = base.w / k, h = base.h / k;
    return {
      x: Math.min(base.x + base.w - w / 3, Math.max(base.x - (2 * w) / 3, o.x)),
      y: Math.min(base.y + base.h - h / 3, Math.max(base.y - (2 * h) / 3, o.y))
    };
  }
  function zoomAt(factor: number, clientX?: number, clientY?: number) {
    const k = Math.min(MAX_ZOOM, Math.max(1, zoom * factor));
    if (k === zoom) return;
    if (k === 1) return fit();
    const r = svgEl?.getBoundingClientRect();
    const p = toPlan(clientX ?? (r ? r.left + r.width / 2 : 0), clientY ?? (r ? r.top + r.height / 2 : 0)) ?? { x: win.x + win.w / 2, y: win.y + win.h / 2 };
    const f = k / zoom;
    origin = clampOrigin({ x: p.x - (p.x - win.x) / f, y: p.y - (p.y - win.y) / f }, k);
    zoom = k;
  }
  /** wheel needs a non-passive listener to keep the page from scrolling */
  function wheelZoom(node: HTMLElement) {
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      // pinch on a trackpad arrives as ctrl+wheel with small deltas
      zoomAt(Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return { destroy: () => node.removeEventListener('wheel', onWheel) };
  }
  let press: { x: number; y: number; ox: number; oy: number; id: number } | null = null;
  let moved = false;
  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    press = { x: e.clientX, y: e.clientY, ox: win.x, oy: win.y, id: e.pointerId };
    moved = false;
  }
  function onPointerMove(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (!moved && Math.hypot(dx, dy) < 4) return;
    if (!moved) {
      moved = true;
      dragging = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    const s = svgEl?.getScreenCTM()?.a ?? 1;
    origin = clampOrigin({ x: press.ox - dx / s, y: press.oy - dy / s }, zoom);
  }
  function onPointerUp(e: PointerEvent) {
    if (press && e.pointerId === press.id) {
      press = null;
      dragging = false;
    }
  }
  /** a drag must not select the unit under the cursor */
  function swallowDragClick(e: MouseEvent) {
    if (moved) {
      e.stopPropagation();
      e.preventDefault();
      moved = false;
    }
  }
  function onKey(e: KeyboardEvent) {
    const step = win.w * 0.12;
    if (e.key === '+' || e.key === '=') zoomAt(1.4);
    else if (e.key === '-') zoomAt(1 / 1.4);
    else if (e.key === '0') fit();
    else if (e.key.startsWith('Arrow') && zoom > 1) {
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      origin = clampOrigin({ x: win.x + dx, y: win.y + dy }, zoom);
    } else return;
    e.preventDefault();
  }

  /** north on the sheet: world north in building axes, then the sheet rotation (degrees, clockwise from up) */
  const north = $derived.by(() => {
    if (!building || overview) return 0;
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });
  const scaleBar = $derived(fp || overview ? { x: box.minX, y: box.maxY + 1.8 } : null);
  const fs0 = $derived(overview ? Math.max(1.4, Math.min(5, Math.max(box.maxX - box.minX, box.maxY - box.minY) / 32)) : fp ? Math.max(0.5, Math.min(1.2, (box.maxX - box.minX) / 36)) : 0.8);
  /** lettering grows slower than the plan, so zooming in makes room for labels */
  const fs = $derived(fs0 / Math.pow(zoom, 0.6));
  /** width and height of a ring on the sheet */
  const span = (r: Ring): [number, number] => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of r) {
      const [X, Y] = rot(x, y);
      minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
    }
    return [maxX - minX, maxY - minY];
  };
  /** a label is drawn only where it fits its room (DM Sans ≈ 0.54 em per character) */
  const fits = (text: string, size: number, r: Ring, lines = 1) => {
    const [w, h] = span(r);
    return text.length * size * 0.54 + size * 0.6 <= w && lines * size * 1.3 <= h;
  };
  const floorLabel = (f: number) => (f === 0 ? t('GF') : t('{n}. fl.', { n: f }));
  const WET = new Set(['bath', 'wc']);

  let svgEl: SVGSVGElement | undefined = $state();
  function exportDxf() {
    if (!building) return;
    downloadBlob(new Blob([floorPlanDXF(building, 'all', (x) => t(x))], { type: 'application/dxf' }), `${safeName(objectLabel(building))}-${safeName(t('Floor plans'))}.dxf`);
  }
  function exportSvg() {
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', baseVb);
    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(building ? objectLabel(building) : 'plan').replace(/[^\w-]+/g, '_')}_${floorLabel(plan.floor).replace(/\W+/g, '')}.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

{#if (fp && building) || overview}
  <section class="sheet hk-float" class:with-panel={ws.panelOpen} class:with-inspector={!!ws.selected} aria-label={t('Floor plan')}>
    <header class="bar">
      <Icon name="step-plans" size={16} />
      {#if overview || !building}
        <span class="title">{t('All houses')}</span>
        <span class="floor">{floorLabel(plan.floor)}</span>
      {:else}
        {#if allBuildings.length > 1}
          <button class="back" type="button" onclick={() => (plan.buildingId = null, (ws.selectedId = null))} title={t('All houses')}><Icon name="chevron-left" size={14} />{t('All houses')}</button>
        {/if}
        <span class="title">{objectLabel(building)}</span>
        <span class="floor">{floorLabel(plan.floor)}</span>
        <span class="mode mode-{mode}" class:busy={calculating}>
          {#if calculating}<span class="pulse" aria-hidden="true"></span>{/if}
          {mode === 'final' ? t('Floor plan') : mode === 'interim' ? t('Interim result') : t('Preview: unit outlines')}
        </span>
      {/if}
      <span class="spacer"></span>
      <span class="legend">
        {#each legendTypes as ty (ty)}
          <span class="lg"><Glyph kind="unit" value={unitRooms(ty)} color={unitTypeColor(ty, order)} size={18} />{t(ty)}</span>
        {/each}
        {#if hasNoFit}
          <span class="lg"><svg width="18" height="12" aria-hidden="true"><rect x="1" y="1" width="16" height="10" fill="#c0392b" fill-opacity="0.12" stroke="#c0392b" stroke-width="1.4" stroke-dasharray="4 2" /></svg>{t('not plannable')}</span>
        {/if}
      </span>
      <IconButton size="small" icon="download" label={t('Export floor as SVG')} placement="bottom" onclick={exportSvg} />
      {#if !overview}<IconButton size="small" icon="cad" label={t('Export all floors as DXF (CAD)')} placement="bottom" onclick={exportDxf} />{/if}
      <IconButton size="small" icon="cube" label={t('Show 3D model')} placement="bottom" onclick={() => plan.setSheet(false)} />
    </header>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="canvas"
      class:dragging
      class:zoomed={zoom > 1}
      role="application"
      aria-label={t('Floor plan, zoom with the mouse wheel, drag to move')}
      tabindex="0"
      use:wheelZoom
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerUp}
      onpointercancel={onPointerUp}
      onclickcapture={swallowDragClick}
      ondblclick={(e) => (zoom > 1 ? fit() : zoomAt(2.5, e.clientX, e.clientY))}
      onkeydown={onKey}
    >
      <svg bind:this={svgEl} class:calculating viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={t('Floor plan')} font-family="DM Sans Variable, DM Sans, sans-serif">
        <defs>
          <pattern id="core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="0.6" height="0.6" fill="#dde5e1" />
            <line x1="0" y1="0" x2="0" y2="0.6" stroke="#8a9a96" stroke-width="0.12" />
          </pattern>
        </defs>
        {#if overview}
          {#each houses as h (h.b.id)}
            {#if h.fp}
              {@const hfp = h.fp}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <g class="house" role="button" tabindex="0" aria-label={objectLabel(h.b)} onclick={() => openHouse(h.b.id)} onkeydown={(e) => e.key === 'Enter' && openHouse(h.b.id)}>
                <path d={hfp.outline.map((r) => dTf(r, h.tf)).join(' ')} fill="#ffffff" fill-rule="evenodd" stroke="#16332f" stroke-width="1.4" vector-effect="non-scaling-stroke" />
                {#each hfp.units.filter((u) => !h.done.has(u.blockIndex)) as u (u.key)}
                  <path d={u.rings.map((r) => dTf(r, h.tf)).join(' ')} fill={unitTypeColor(u.type, order)} fill-opacity="0.3" stroke="#16332f" stroke-width="0.8" vector-effect="non-scaling-stroke" />
                  {#if u.fit && !u.fit.ok}
                    <path class="nofit" d={u.rings.map((r) => dTf(r, h.tf)).join(' ')} fill="#c0392b" fill-opacity="0.12" stroke="#c0392b" stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none" />
                  {/if}
                {/each}
                {#if h.det.length}
                  <DetailedPlanLayer items={h.det} tf={h.tf} fs={fs * 0.6} labels={false} {order} selectedKey={null} onselect={() => openHouse(h.b.id)} />
                {:else}
                  {#each hfp.cores as r, i (i)}
                    <path d={dTf(r, h.tf)} fill="url(#core-hatch)" stroke="#16332f" stroke-width="1" vector-effect="non-scaling-stroke" />
                  {/each}
                {/if}
                <path class="house-hit" d={hfp.outline.map((r) => dTf(r, h.tf)).join(' ')} fill="transparent" stroke="transparent" stroke-width="2" vector-effect="non-scaling-stroke" />
              </g>
            {/if}
          {/each}
          {#each houses as h (h.b.id)}
            {#if h.fp?.outline[0]}
              {@const c = h.tf(...labelPoint(h.fp.outline[0]))}
              <g class="house-label" pointer-events="none">
                <rect x={c[0] - fs * 2.6} y={c[1] - fs * 0.95} width={fs * 5.2} height={fs * 1.45} rx={fs * 0.35} fill="#16332f" fill-opacity="0.86" />
                <text x={c[0]} y={c[1] + fs * 0.12} font-size={fs * 0.85} text-anchor="middle" fill="#ffffff" font-weight="600">{objectLabel(h.b)}</text>
              </g>
            {/if}
          {/each}
        {:else if fp}
        <!-- Wände weiß mit dunkler Kontur: ein Gebäudeumriss (Höfe als Löcher), Wohnungen mit Kontur darauf (Nutzer 11.11.2026) -->
        {#each envBands as eb, i (i)}
          {@const [x0, y0] = rot(eb.a.x + eb.outward.x * 0.9, eb.a.y + eb.outward.y * 0.9)}
          {@const [x1, y1] = rot(eb.b.x + eb.outward.x * 0.9, eb.b.y + eb.outward.y * 0.9)}
          <line class="env-band" x1={x0} y1={y0} x2={x1} y2={y1} stroke={eb.color} stroke-width="1.2" stroke-opacity="0.9"><title>{eb.origin === 'override' ? t('own correction') : t('from maps')}</title></line>
        {/each}
        <path d={rp(fp.outline)} fill="#ffffff" fill-rule="evenodd" stroke="#16332f" stroke-width="1.6" vector-effect="non-scaling-stroke" />
        {#each zoned as { u, s } (u.key)}
          <g class="unit" class:sel={plan.unitKey === u.key} class:nofit={u.fit && !u.fit.ok} role="button" tabindex="0" aria-label={`${t(u.type)} ${formatNumber(u.nia, 0)} m²${u.fit && !u.fit.ok ? `, ${t('not plannable')}` : ''}`} onclick={() => (plan.unitKey = plan.unitKey === u.key ? null : u.key)} onkeydown={(e) => e.key === 'Enter' && (plan.unitKey = u.key)}>
            <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill="#ffffff" stroke="none" />
            <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill={unitTypeColor(u.type, order)} fill-opacity={s ? 0.18 : 0.3} stroke="none" />
            {#if u.fit && !u.fit.ok}
              <path d={u.rings.length === 1 ? d(u.ring) : tp(u.tris)} fill="#c0392b" fill-opacity="0.12" stroke="none" pointer-events="none" />
              <path d={rp(u.rings)} fill="none" stroke="#c0392b" stroke-width="1.6" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" pointer-events="none" />
            {/if}
            {#if s}
              {#each s.rooms as rm, k (k)}
                <path d={d(rm.ring)} fill={WET.has(rm.kind) ? '#e6e0f4' : rm.ok ? 'none' : '#fff4dc'} fill-opacity={WET.has(rm.kind) ? 0.9 : 1} stroke="#5c706c" stroke-width="0.8" vector-effect="non-scaling-stroke" />
                {#if plan.layers.labels}
                  {@const c = centroid(rm.ring)}
                  {@const area = `${formatNumber(rm.area, 1)} m²`}
                  {#if fits(t(rm.label), fs * 0.72, rm.ring, 2)}
                    <text x={c[0]} y={c[1] - fs * 0.15} font-size={fs * 0.72} text-anchor="middle" fill="#16332f">{t(rm.label)}</text>
                    <text x={c[0]} y={c[1] + fs * 0.75} font-size={fs * 0.62} text-anchor="middle" fill="#5c706c">{area}</text>
                  {:else if fits(area, fs * 0.62, rm.ring)}
                    <text x={c[0]} y={c[1] + fs * 0.22} font-size={fs * 0.62} text-anchor="middle" fill="#5c706c">{area}</text>
                  {/if}
                {/if}
              {/each}
            {:else if !detailed.length}
              {@const c = rot(...labelPoint(u.ring))}
              <text x={c[0]} y={c[1]} font-size={fs * 0.85} text-anchor="middle" fill="#16332f" font-weight="600">{t(u.type)}</text>
              <text x={c[0]} y={c[1] + fs * 1.05} font-size={fs * 0.7} text-anchor="middle" fill="#5c706c">{formatNumber(u.nia, 0)} m²</text>
            {/if}
            <path d={rp(u.rings)} fill="none" stroke="#16332f" stroke-width="1" vector-effect="non-scaling-stroke" pointer-events="none" />
            <path class="unit-outline" d={rp(u.rings)} fill="none" stroke="transparent" stroke-width="1.4" vector-effect="non-scaling-stroke" />
          </g>
        {/each}
        {#if detailed.length}
          <g class="detailed-wrap" class:interim={mode === 'interim'}>
            <DetailedPlanLayer items={detailed} tf={rot} {fs} labels={plan.layers.labels} {order} selectedKey={plan.unitKey} onselect={(k) => (plan.unitKey = k)} />
          </g>
        {:else}
          {#each fp.galleries ?? [] as r, i (i)}
            <path d={d(r)} fill="#f3efe2" stroke="#16332f" stroke-width="0.6" vector-effect="non-scaling-stroke" />
          {/each}
          {#each fp.cores as r, i (i)}
            <path d={d(r)} fill="url(#core-hatch)" stroke="#16332f" stroke-width="1.2" vector-effect="non-scaling-stroke" />
          {/each}
        {/if}
        {/if}
        {#if scaleBar}
          <g transform="translate({scaleBar.x} {scaleBar.y})">
            <rect width="5" height="0.35" fill="#16332f" />
            <rect x="5" width="5" height="0.35" fill="none" stroke="#16332f" stroke-width="0.08" />
            <text x="0" y="1.4" font-size={fs0 * 0.65} fill="#5c706c">0</text>
            <text x="10" y="1.4" font-size={fs0 * 0.65} fill="#5c706c" text-anchor="middle">10 m</text>
          </g>
        {/if}
      </svg>
      {#if calculating}
        <div class="calc" role="status" aria-live="polite">
          <div class="calc-row">
            <span class="spinner" aria-hidden="true"></span>
            <strong>{fpJob?.status === 'queued' ? t('Waiting for a free calculation slot …') : t('Calculating floor plans …')}</strong>
            {#if progress?.elapsedMs}<span class="calc-time hk-num">{fmtInt(progress.elapsedMs / 1000)} s</span>{/if}
          </div>
          {#if progress}
            <div class="calc-stats">
              <span><span class="hk-num">{fmtInt(progress.checked ?? 0)}</span> {t('candidates checked')}</span>
              <span><span class="hk-num">{fmtInt(progress.found ?? 0)}</span> {t('variants found')}</span>
              <span><span class="hk-num">{progress.jobsDone}</span>/<span class="hk-num">{progress.jobsTotal}</span> {t('layouts explored')}</span>
            </div>
            <div class="calc-bar"><span style:width="{progress.jobsTotal ? Math.round((progress.jobsDone / progress.jobsTotal) * 100) : 0}%"></span></div>
          {/if}
          <p class="calc-hint">{mode === 'interim' ? t('Shown: the best variant so far. It can still change.') : t('The first variants appear here as soon as they are found.')}</p>
        </div>
      {/if}
      <div class="north" title={t('North')} aria-label={t('North')}>
        <svg viewBox="0 0 24 24" width="30" height="30" style:transform="rotate({north}deg)" aria-hidden="true">
          <path d="M12 3 17.5 19 12 15.6 6.5 19Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          <path d="M12 3 12 15.6 6.5 19Z" fill="currentColor" />
        </svg>
        <span>N</span>
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="zoom" onpointerdown={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()}>
        <IconButton size="small" icon="minus" label={t('Zoom out')} placement="top" disabled={zoom <= 1} onclick={() => zoomAt(1 / 1.5)} />
        <button class="pct" type="button" onclick={fit} title={t('Fit plan to sheet')}>{Math.round(zoom * 100)} %</button>
        <IconButton size="small" icon="plus" label={t('Zoom in')} placement="top" disabled={zoom >= MAX_ZOOM} onclick={() => zoomAt(1.5)} />
        <span class="sep"></span>
        <IconButton size="small" icon="fit" label={t('Fit plan to sheet')} placement="top" disabled={zoom === 1} onclick={fit} />
      </div>
    </div>
    <footer class="note">
      {#if overview}
        {t('All houses of the design, north up. Click a house to open its floor plans.')}
      {:else if mode === 'interim'}
        {t('Interim result while calculating: the best variant found so far. Final variants follow when the calculation is done.')}
      {:else if detailed.length}
        {t('Detailed floor plan (standard floor): rooms, walls, doors and windows from the floor plan generator, checked against state building law.')}
        {#if detailed[0]?.plan.attribution}<span class="attr">{detailed[0].plan.attribution}</span>{/if}
      {:else}
        {t('Preview: only the unit outlines of the massing. Calculate detailed floor plans in the panel on the left.')}
      {/if}
    </footer>
  </section>
{/if}

<style>
  /* Darstellungsart im Kopf: Vorschau (Umrisse), Zwischenstand, Ergebnis */
  .mode {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 10px;
    border-radius: 999px;
    font-size: var(--ui-fs-1);
    font-weight: 600;
    white-space: nowrap;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px 8px 2px 4px;
    border-radius: 999px;
    border: 1px solid var(--ui-line);
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
    white-space: nowrap;
  }
  .back:hover {
    border-color: var(--ui-accent-line);
    color: var(--ui-accent-ink);
  }
  .house {
    cursor: pointer;
  }
  .house:hover .house-hit,
  .house:focus-visible .house-hit {
    stroke: var(--ui-accent);
    stroke-width: 3;
  }
  .mode-massing {
    color: var(--ui-text-2);
    background: var(--ui-sunken);
    border: 1px dashed var(--ui-line);
  }
  .mode-interim {
    color: var(--ui-accent-ink);
    background: var(--ui-accent-soft);
  }
  .mode-final {
    color: #16332f;
    background: #e4f0ec;
  }
  .pulse {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ui-accent);
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 0.35; transform: scale(0.8); }
    50% { opacity: 1; transform: scale(1.15); }
  }
  /* während der Berechnung: Umrisse atmen, Zwischenstand leicht zurückgenommen */
  svg.calculating :global(.unit) {
    animation: breathe 2.4s ease-in-out infinite;
  }
  @keyframes breathe {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.55; }
  }
  .detailed-wrap.interim {
    opacity: 0.82;
  }
  .calc {
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    width: min(440px, calc(100% - 32px));
    padding: 10px 14px 12px;
    border-radius: var(--ui-r);
    background: var(--ui-surface);
    border: 1px solid var(--ui-accent-soft);
    box-shadow: 0 6px 24px rgba(22, 51, 47, 0.12);
    font-size: var(--ui-fs-2);
    color: var(--ui-text);
    pointer-events: none;
  }
  .calc-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .calc-time {
    margin-left: auto;
    color: var(--ui-text-2);
  }
  .spinner {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid var(--ui-accent-soft);
    border-top-color: var(--ui-accent);
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .calc-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    margin-top: 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .calc-stats .hk-num {
    color: var(--ui-text);
    font-weight: 600;
  }
  .calc-bar {
    height: 4px;
    margin-top: 8px;
    border-radius: 999px;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .calc-bar span {
    display: block;
    height: 100%;
    background: var(--ui-accent);
    transition: width 500ms var(--ui-ease);
  }
  .calc-hint {
    margin: 6px 0 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .pulse, .spinner, svg.calculating :global(.unit) { animation: none; }
  }
  .sheet {
    position: absolute;
    top: var(--ws-gap);
    right: var(--ws-gap);
    bottom: calc(var(--ws-gap) + 64px);
    left: var(--ws-gap);
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    animation: sheet-in 200ms var(--ui-ease);
  }
  .sheet.with-panel {
    left: calc(var(--ws-gap) * 2 + var(--ws-panel-w));
  }
  .sheet.with-inspector {
    right: calc(var(--ws-gap) * 2 + 300px);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 8px 8px 14px;
    border-bottom: 1px solid var(--ui-line);
    color: var(--ui-text-2);
    min-height: 48px;
  }
  .title {
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  .floor {
    font-size: var(--ui-fs-2);
    color: var(--ui-accent-ink);
    background: var(--ui-accent-soft);
    padding: 1px 8px;
    border-radius: 999px;
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .legend {
    display: flex;
    gap: 12px;
    margin-right: 8px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .lg {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .canvas {
    flex: 1;
    min-height: 0;
    position: relative;
    padding: 18px;
    background: var(--ui-app);
    cursor: grab;
    touch-action: none;
    outline: none;
    user-select: none;
  }
  .canvas.dragging {
    cursor: grabbing;
  }
  .canvas:focus-visible {
    box-shadow: inset 0 0 0 2px var(--ui-select);
  }
  .north {
    position: absolute;
    top: 14px;
    right: 16px;
    display: grid;
    justify-items: center;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
    font-weight: 600;
    line-height: 1;
    pointer-events: none;
  }
  .zoom {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    background: var(--ui-surface);
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    cursor: default;
  }
  .pct {
    min-width: 52px;
    height: 28px;
    border: 0;
    background: none;
    border-radius: 6px;
    font: inherit;
    font-size: var(--ui-fs-1);
    font-variant-numeric: tabular-nums;
    color: var(--ui-text-2);
    cursor: pointer;
  }
  .pct:hover {
    background: var(--ui-sunken);
    color: var(--ui-text);
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--ui-line);
    margin: 0 2px;
  }
  .canvas svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .unit {
    cursor: pointer;
    outline: none;
  }
  .unit:hover .unit-outline,
  .unit:focus-visible .unit-outline {
    stroke: var(--ui-select);
    stroke-width: 2;
  }
  .unit.sel .unit-outline {
    stroke: var(--ui-select);
    stroke-width: 3;
  }
  .attr {
    display: block;
    margin-top: 2px;
    opacity: 0.8;
  }
  .note {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    padding: 8px 14px;
    border-top: 1px solid var(--ui-line);
  }
  @keyframes sheet-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
</style>
