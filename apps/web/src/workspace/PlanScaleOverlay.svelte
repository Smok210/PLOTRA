<script lang="ts">
  // Hochgeladenen Plan über zwei Strecken einmessen (Nutzer 27.11.2026): erst eine Strecke im Plan (bei PDFs rasten die Punkte
  // auf die Endpunkte der Vektorlinien ein), dann dieselbe Strecke im Bestand – Punkte rasten auf alle sichtbaren Eckpunkte der
  // 3D-Gebäude ein (Fußpunkt, Traufe/Oberkante, LoD2-Dachpunkte), auf Objekte und deren Kanten. Aus beiden Strecken folgen
  // Maßstab, Drehung und Lage („Einpassen“) oder nur der Maßstab. Ohne passenden Bestand: wahre Länge in Metern als Ersatz.
  // Gekapselt wie das Messwerkzeug (MeasureOverlay): eigene Zeiger-Listener am Viewport-Container, Zeichnung als SVG.
  import { onDestroy, onMount, tick } from 'svelte';
  import type { SceneView } from '../lib/scene/SceneView';
  import type { SnapGeometry } from '../lib/scene/drawTool';
  import { snapDraggedCorner } from '../lib/scene/snap';
  import { alignOverlay, overlayCorners, scaleOverlay, type ImageOverlayObject } from '../lib/scene/layers/imageOverlays';
  import { isCadOverlay } from '../lib/cad/cadOverlay';
  import { planFitter } from '../lib/workspace/planFit.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatLength, formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';
  import Button from '../components/ui/Button.svelte';
  import type { ContextBuildingNormalized, Point2 } from '../lib/types';

  interface Props {
    host: HTMLElement;
    view: SceneView;
    overlayId: string;
    snapGeometry: () => SnapGeometry;
    contextBuildings: () => ContextBuildingNormalized[];
  }
  let { host, view, overlayId, snapGeometry, contextBuildings }: Props = $props();
  const ws = getWorkspace();

  type UV = [number, number];
  /** Punkt im Bestand: Lage im Grundriss und Höhe, in der er gesehen wurde (Linie liegt dort, wo der Nutzer geklickt hat) */
  type GP = { p: Point2; z: number };
  /** Fangradius (Bildschirmpunkte) */
  const SNAP = 12;

  let plan = $state<{ a: UV; b: UV } | null>(null);
  let target = $state<{ a: GP; b: GP } | null>(null);
  let startUV = $state<UV | null>(null);
  let startGP = $state<GP | null>(null);
  let cursorUV = $state<{ uv: UV; snapped: boolean } | null>(null);
  let cursorGP = $state<{ g: GP; snapped: boolean } | null>(null);
  let real = $state('');
  let frame = $state(0);
  let raf = 0;
  let down: { x: number; y: number } | null = null;
  let realInput: HTMLInputElement | undefined = $state();

  const overlay = $derived(ws.objects.find((o) => o.id === overlayId) as ImageOverlayObject | undefined);
  const info = $derived(planFitter.info[overlayId]);
  /** Schritt: 1 = Strecke im Plan, 2 = Strecke im Bestand, 3 = fertig */
  const stage = $derived(!plan ? 1 : !target ? 2 : 3);

  /** Blattanteil (u nach rechts, v nach unten) ↔ Gelände */
  function toWorld(uv: UV): Point2 {
    const [nw, ne, , sw] = overlayCorners(overlay!);
    return { x: nw.x + uv[0] * (ne.x - nw.x) + uv[1] * (sw.x - nw.x), y: nw.y + uv[0] * (ne.y - nw.y) + uv[1] * (sw.y - nw.y) };
  }
  function toUV(p: Point2): UV {
    const [nw, ne, , sw] = overlayCorners(overlay!);
    const ax = ne.x - nw.x, ay = ne.y - nw.y, bx = sw.x - nw.x, by = sw.y - nw.y;
    const det = ax * by - ay * bx || 1;
    const dx = p.x - nw.x, dy = p.y - nw.y;
    return [(dx * by - dy * bx) / det, (ax * dy - ay * dx) / det];
  }
  const dist = (p: Point2, q: Point2) => Math.hypot(q.x - p.x, q.y - p.y);
  const planLen = $derived(plan && overlay ? dist(toWorld(plan.a), toWorld(plan.b)) : 0);

  // Fangpunkte des PDFs in Fächern (64×64 über das Blatt)
  const N = 64;
  const buckets = $derived.by(() => {
    const s = info?.snap ?? [];
    const b = new Map<number, number[]>();
    for (let i = 0; i + 1 < s.length; i += 2) {
      const k = Math.min(N - 1, Math.floor(s[i] * N)) * N + Math.min(N - 1, Math.floor(s[i + 1] * N));
      let l = b.get(k);
      if (!l) b.set(k, (l = []));
      l.push(s[i], s[i + 1]);
    }
    return b;
  });

  /** Punkt im Plan (Schritt 1) */
  function planPoint(e: PointerEvent): { uv: UV; snapped: boolean } | null {
    if (!overlay) return null;
    const raw = view.groundPoint(e.clientX, e.clientY);
    if (!raw) return null;
    const uv = toUV(raw);
    if (e.altKey || !buckets.size) return { uv, snapped: false };
    const s0 = view.toScreen(toWorld(uv));
    const su = view.toScreen(toWorld([uv[0] + 0.01, uv[1]]));
    const sv = view.toScreen(toWorld([uv[0], uv[1] + 0.01]));
    const tu = SNAP / Math.max(1e-6, Math.hypot(su.x - s0.x, su.y - s0.y) / 0.01);
    const tv = SNAP / Math.max(1e-6, Math.hypot(sv.x - s0.x, sv.y - s0.y) / 0.01);
    let best: UV | null = null;
    let bd = 1;
    for (let i = Math.floor((uv[0] - tu) * N); i <= Math.floor((uv[0] + tu) * N); i++)
      for (let j = Math.floor((uv[1] - tv) * N); j <= Math.floor((uv[1] + tv) * N); j++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        const l = buckets.get(i * N + j);
        if (!l) continue;
        for (let k = 0; k < l.length; k += 2) {
          const d = Math.hypot((l[k] - uv[0]) / tu, (l[k + 1] - uv[1]) / tv);
          if (d < bd) {
            bd = d;
            best = [l[k], l[k + 1]];
          }
        }
      }
    return best ? { uv: best, snapped: true } : { uv, snapped: false };
  }

  /** Eckpunkte der sichtbaren 3D-Gebäude (Grundrisslage + Höhe), einmal je Einmessen gesammelt */
  let corners3d: GP[] | null = null;
  function vertices(): GP[] {
    if (corners3d) return corners3d;
    const out: GP[] = [];
    const seen = new Set<string>();
    const add = (p: Point2, z: number) => {
      const k = `${p.x.toFixed(2)},${p.y.toFixed(2)},${z.toFixed(1)}`;
      if (seen.has(k)) return;
      seen.add(k);
      out.push({ p, z });
    };
    if (ws.showContext)
      for (const b of contextBuildings()) {
        if (b.hidden) continue;
        for (const v of b.polygon) {
          add(v, b.base > 0.5 ? b.base : 0);
          add(v, b.height);
        }
        for (const s of b.surfaces ?? []) for (const v of s.pts) add({ x: v.x, y: v.y }, v.z);
      }
    return (corners3d = out);
  }

  /** Punkt im Bestand (Schritt 2): 3D-Eckpunkt in Bildschirmnähe, sonst Fangen am Boden (Objekte, Kanten), sonst Oberfläche */
  function groundTarget(e: PointerEvent): { g: GP; snapped: boolean } | null {
    if (!e.altKey) {
      let best: GP | null = null;
      let bd = SNAP;
      for (const v of vertices()) {
        const s = view.toScreenVisible(v.p, v.z);
        if (!s) continue;
        const d = Math.hypot(s.x - e.clientX, s.y - e.clientY);
        if (d < bd) {
          bd = d;
          best = v;
        }
      }
      if (best) return { g: best, snapped: true };
    }
    const raw = view.groundPoint(e.clientX, e.clientY);
    if (!raw) return null;
    if (!e.altKey) {
      const px = (p: Point2) => {
        const s = view.toScreen(p);
        return Math.hypot(s.x - e.clientX, s.y - e.clientY);
      };
      const s = snapDraggedCorner(raw, px, snapGeometry(), []);
      if (s.kind) return { g: { p: s.p, z: 0 }, snapped: true };
    }
    const surf = view.surfacePoint(e.clientX, e.clientY) ?? raw;
    return { g: { p: surf, z: 0 }, snapped: false };
  }

  const onDown = (e: PointerEvent) => (down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null);
  const onMove = (e: PointerEvent) => {
    if (e.buttons) return;
    if (stage === 1) cursorUV = planPoint(e);
    else if (stage === 2) cursorGP = groundTarget(e);
  };
  const onUp = async (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    if ((e.target as HTMLElement | null)?.closest?.('.cal-box')) return;
    if (stage === 1) {
      const q = planPoint(e);
      if (!q) return;
      cursorUV = q;
      if (!startUV) startUV = q.uv;
      else if (dist(toWorld(startUV), toWorld(q.uv)) > 0.01) {
        plan = { a: startUV, b: q.uv };
        startUV = null;
        cursorUV = null;
      }
    } else if (stage === 2) {
      const q = groundTarget(e);
      if (!q) return;
      cursorGP = q;
      if (!startGP) startGP = q.g;
      else if (dist(startGP.p, q.g.p) > 0.01) {
        target = { a: startGP, b: q.g };
        startGP = null;
        cursorGP = null;
        await tick();
      }
    }
  };
  const onLeave = () => {
    cursorUV = null;
    cursorGP = null;
  };

  onMount(() => {
    // importierte Zeichnung: Fangpunkte aus ihren Scheiteln, sonst Planangaben vom Server (PDF)
    const cur = ws.objects.find((o) => o.id === overlayId);
    if (cur && isCadOverlay(cur)) planFitter.cadInfo(cur);
    else void planFitter.loadInfo(overlayId);
    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerup', onUp);
    host.addEventListener('pointerleave', onLeave);
    const step = () => {
      frame++;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  });
  onDestroy(() => {
    cancelAnimationFrame(raf);
    host.removeEventListener('pointerdown', onDown);
    host.removeEventListener('pointermove', onMove);
    host.removeEventListener('pointerup', onUp);
    host.removeEventListener('pointerleave', onLeave);
  });

  /** Esc: laufende Strecke abbrechen, sonst die letzte Strecke löschen; ohne Strecken beendet der Workspace das Werkzeug */
  export function keydown(e: KeyboardEvent): boolean {
    if (e.key === 'Enter' && (target || realFactor)) {
      apply(!!target);
      return true;
    }
    if (e.key !== 'Escape') return false;
    if (startUV || startGP) {
      startUV = null;
      startGP = null;
      return true;
    }
    if (target) {
      target = null;
      return true;
    }
    if (plan) {
      plan = null;
      real = '';
      return true;
    }
    planFitter.calibrating = null;
    return false;
  }

  const num = (s: string) => Number(String(s).replace(',', '.'));
  /** Ersatz ohne Bestand: Faktor aus der eingetragenen wahren Länge */
  const realFactor = $derived.by(() => {
    const f = num(real) / planLen;
    return plan && Number.isFinite(f) && f > 0 ? f : null;
  });
  const factor = $derived(target && planLen > 0 ? dist(target.a.p, target.b.p) / planLen : realFactor);

  /** Lage nach dem Einpassen (Vorschau und Übernahme) */
  function placed(rotate: boolean) {
    if (!overlay || !plan) return null;
    const pA = toWorld(plan.a);
    const pB = toWorld(plan.b);
    if (target) return alignOverlay(overlay, pA, pB, target.a.p, target.b.p, rotate);
    return realFactor ? scaleOverlay(overlay, realFactor, pA) : null;
  }
  const preview = $derived(stage === 3 ? placed(true) : null);
  const newWidth = $derived.by(() => {
    const p = preview ?? (realFactor ? placed(false) : null);
    if (!p) return null;
    const [nw, ne] = p.footprint.polygon;
    return Math.hypot(ne.x - nw.x, ne.y - nw.y);
  });
  const turn = $derived.by(() => {
    if (!preview || !overlay) return null;
    let d = preview.transformation.rotation - (overlay.transformation.rotation ?? 0);
    d = ((((d + 180) % 360) + 360) % 360) - 180;
    return d;
  });

  function apply(rotate: boolean) {
    if (!overlay || overlay.properties.isLocked) return;
    const p = placed(rotate);
    if (!p) return;
    ws.update(overlayId, (x) => ({ ...x, ...p }) as typeof x);
    close();
  }
  function swap() {
    if (target) target = { a: target.b, b: target.a };
  }
  function close() {
    // Kennung vorher festhalten: overlayId hängt an planFitter.calibrating und ist danach null
    const id = overlayId;
    planFitter.calibrating = null;
    ws.setTool('select');
    ws.selectedId = id;
  }

  const shapes = $derived.by(() => {
    void frame;
    if (!overlay) return null;
    const r = host.getBoundingClientRect();
    const off = (s: { x: number; y: number }) => ({ x: s.x - r.left, y: s.y - r.top });
    const scUV = (uv: UV) => off(view.toScreen(toWorld(uv)));
    const scG = (g: GP) => off(view.toScreen(g.p, g.z));
    type Seg = { a: { x: number; y: number }; b: { x: number; y: number }; len: number; kind: 'plan' | 'ground'; live: boolean };
    const segs: Seg[] = [];
    if (plan) segs.push({ a: scUV(plan.a), b: scUV(plan.b), len: planLen, kind: 'plan', live: false });
    else if (startUV && cursorUV) segs.push({ a: scUV(startUV), b: scUV(cursorUV.uv), len: dist(toWorld(startUV), toWorld(cursorUV.uv)), kind: 'plan', live: true });
    if (target) segs.push({ a: scG(target.a), b: scG(target.b), len: dist(target.a.p, target.b.p), kind: 'ground', live: false });
    else if (startGP && cursorGP) segs.push({ a: scG(startGP), b: scG(cursorGP.g), len: dist(startGP.p, cursorGP.g.p), kind: 'ground', live: true });
    const start = startUV ? scUV(startUV) : startGP ? scG(startGP) : null;
    const cursor = stage === 1 && cursorUV ? { ...scUV(cursorUV.uv), snapped: cursorUV.snapped } : stage === 2 && cursorGP ? { ...scG(cursorGP.g), snapped: cursorGP.snapped } : null;
    let sheet: string | null = null;
    if (preview) {
      const o = { ...overlay, ...preview } as ImageOverlayObject;
      sheet = overlayCorners(o)
        .map((c) => {
          const s = off(view.toScreen(c));
          return `${s.x},${s.y}`;
        })
        .join(' ');
    }
    return {
      segs: segs.map((s) => ({ ...s, m: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 } })),
      start,
      cursor,
      sheet
    };
  });

  const hint = $derived(
    stage === 1
      ? startUV
        ? t('Click the end point of the line in the plan (Alt: no snapping, Esc: cancel).')
        : buckets.size
          ? t('1 / 2 · Click the start point of a line in the plan, e.g. a long edge of a building. Points snap to the line ends of the PDF.')
          : t('1 / 2 · Click the start point of a line in the plan, e.g. a long edge of a building.')
      : stage === 2
        ? startGP
          ? t('Click the end point of the same line on the existing building.')
          : t('2 / 2 · Click the same line on the existing buildings, starting at the same end. Points snap to the corners of the 3D buildings.')
        : t('The dashed frame shows where the plan will land.')
  );
</script>

{#if shapes}
  <svg class="cal" aria-hidden="true">
    {#if shapes.sheet}<polygon class="sheet" points={shapes.sheet} />{/if}
    {#each shapes.segs as s, k (k)}
      <line class="halo" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
      <line class="seg {s.kind}" class:live={s.live} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
      <circle class="end {s.kind}" cx={s.a.x} cy={s.a.y} r="4" />
      {#if !s.live}<circle class="end {s.kind}" cx={s.b.x} cy={s.b.y} r="4" /><text class="tag" x={s.a.x} y={s.a.y - 9}>A</text>{/if}
    {/each}
    {#if shapes.start}<circle class="end" cx={shapes.start.x} cy={shapes.start.y} r="4" />{/if}
    {#if shapes.cursor}
      {#if shapes.cursor.snapped}
        <rect class="snap" x={shapes.cursor.x - 5} y={shapes.cursor.y - 5} width="10" height="10" />
      {:else}
        <circle class="snap" cx={shapes.cursor.x} cy={shapes.cursor.y} r="4" />
      {/if}
    {/if}
  </svg>
  {#each shapes.segs as s, k (k)}
    <div class="len hk-num {s.kind}" class:live={s.live} style:left="{s.m.x}px" style:top="{s.m.y}px">{formatLength(s.len)} m</div>
  {/each}
{/if}
<div class="cal-box" role="status" aria-live="polite">
  <p>{hint}</p>
  {#if stage === 2 && !startGP}
    <label class="alt">
      <span>{t('No matching building? True length of the plan line:')}</span>
      <input
        bind:this={realInput}
        type="text"
        inputmode="decimal"
        placeholder="m"
        aria-label={t('True length in metres')}
        bind:value={real}
        onkeydown={(e) => {
          // Enter übernimmt; nicht an den Workspace weiterreichen (der hebt sonst die Auswahl auf)
          e.stopPropagation();
          if (e.key === 'Enter' && realFactor) {
            e.preventDefault();
            apply(false);
          }
        }}
      />
      <span class="muted">m</span>
    </label>
  {/if}
  {#if factor && newWidth}
    <p class="facts hk-num">
      {t('Factor {f}', { f: formatNumber(factor, 3) })} · {t('Width {w} m', { w: formatNumber(newWidth, 1) })}{#if info?.sheet}{` · ${t('Scale 1:{m}', { m: formatNumber((newWidth * 1000) / info.sheet.w, 0) })}`}{/if}{#if turn !== null && Math.abs(turn) >= 0.05}{` · ${t('Rotation {d}°', { d: formatNumber(turn, 1) })}`}{/if}
    </p>
  {/if}
  <div class="actions">
    {#if target}<Button variant="ghost" size="small" onclick={swap}>{t('Swap direction')}</Button>{/if}
    <span class="grow"></span>
    <Button variant="secondary" size="small" onclick={close}>{t('Cancel')}</Button>
    {#if target}
      <Button variant="secondary" size="small" onclick={() => apply(false)}>{t('Scale only')}</Button>
      <Button variant="primary" size="small" onclick={() => apply(true)}>{t('Fit plan')}</Button>
    {:else if stage === 2}
      <Button variant="primary" size="small" disabled={!realFactor} onclick={() => apply(false)}>{t('Apply scale')}</Button>
    {/if}
  </div>
</div>

<style>
  .cal {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 5;
    pointer-events: none;
    overflow: hidden;
  }
  .sheet {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 1.5;
    stroke-dasharray: 6 5;
  }
  .halo {
    stroke: var(--white);
    stroke-width: 4;
    stroke-linecap: round;
  }
  .seg {
    stroke: var(--v-500);
    stroke-width: 1.5;
    stroke-linecap: round;
  }
  /* Strecke im Bestand: Petrol, damit beide Strecken unterscheidbar sind */
  .seg.ground {
    stroke: var(--petrol-100);
    stroke-width: 2;
  }
  .seg.live {
    stroke-dasharray: 5 4;
  }
  .end {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 2;
  }
  .end.ground {
    stroke: var(--petrol-100);
  }
  .tag {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-sans);
    fill: var(--tinte);
    stroke: var(--white);
    stroke-width: 3px;
    paint-order: stroke;
    text-anchor: middle;
  }
  .snap {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 1.5;
  }
  .len {
    position: absolute;
    z-index: 6;
    transform: translate(-50%, -50%);
    padding: 2px 6px;
    border-radius: var(--r-marke);
    background: var(--v-500);
    color: var(--white);
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    pointer-events: none;
  }
  .len.ground {
    background: var(--petrol-100);
  }
  .len.live {
    opacity: 0.85;
  }
  .cal-box {
    position: absolute;
    /* unten über der Werkzeugleiste: oben rechts liegt das Eigenschaften-Panel des Plans */
    /* mittig zwischen den Seitenleisten (wie der KI-Knopf) */
    left: calc(50% + var(--ws-left, 0px) / 2 - var(--ws-right, 0px) / 2);
    bottom: calc(var(--ws-gap, 12px) + 60px);
    transform: translateX(-50%);
    z-index: 6;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-sizing: border-box;
    width: min(34rem, calc(100% - var(--ws-left, 0px) - var(--ws-right, 0px) - 32px));
    background: var(--white);
    color: var(--tinte);
    font-size: var(--fs-ui);
    padding: 12px 12px;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
  }
  .cal-box p {
    margin: 0;
  }
  .alt {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.75rem;
    color: var(--tinte-2, inherit);
  }
  .alt input {
    width: 4.5rem;
    height: var(--h-bedien);
    padding: 0 6px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-knopf-s);
    font: inherit;
    color: var(--tinte);
    background: var(--white);
  }
  .facts {
    color: var(--tinte-2, inherit);
    font-size: 0.75rem;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .grow {
    flex: 1;
  }
</style>
