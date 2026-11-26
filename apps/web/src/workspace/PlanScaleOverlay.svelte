<script lang="ts">
  // Hochgeladenen Plan über Referenzlängen skalieren: eine oder zwei Strecken im Plan einmessen (je zwei Klicks; bei PDFs rasten
  // sie auf die Endpunkte der Vektorlinien ein, Alt: frei), wahre Länge eintragen, übernehmen. Bei zwei Strecken gilt das Mittel,
  // die Abweichung beider zeigt, ob der Plan verzerrt ist (Scan, falsch gedruckt). Der erste Punkt der ersten Strecke bleibt stehen.
  // Gekapselt wie das Messwerkzeug (MeasureOverlay): eigene Zeiger-Listener am Viewport-Container, Zeichnung als SVG.
  import { onDestroy, onMount, tick } from 'svelte';
  import type { SceneView } from '../lib/scene/SceneView';
  import { overlayCorners, scaleOverlay, type ImageOverlayObject } from '../lib/scene/layers/imageOverlays';
  import { planFitter } from '../lib/workspace/planFit.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';
  import Button from '../components/ui/Button.svelte';
  import type { Point2 } from '../lib/types';

  interface Props {
    host: HTMLElement;
    view: SceneView;
    overlayId: string;
  }
  let { host, view, overlayId }: Props = $props();
  const ws = getWorkspace();

  type UV = [number, number];
  type Ref = { a: UV; b: UV; real: string };
  let refs = $state<Ref[]>([]);
  let start = $state<UV | null>(null);
  let cursor = $state<{ uv: UV; snapped: boolean } | null>(null);
  let frame = $state(0);
  let raf = 0;
  let down: { x: number; y: number } | null = null;
  let inputs: (HTMLInputElement | undefined)[] = $state([]);

  const overlay = $derived(ws.objects.find((o) => o.id === overlayId) as ImageOverlayObject | undefined);
  const info = $derived(planFitter.info[overlayId]);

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
  const metres = (a: UV, b: UV) => {
    const p = toWorld(a);
    const q = toWorld(b);
    return Math.hypot(q.x - p.x, q.y - p.y);
  };

  // Fangpunkte in Fächern (64×64 über das Blatt)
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

  function point(e: PointerEvent): { uv: UV; snapped: boolean } | null {
    if (!overlay) return null;
    const raw = view.groundPoint(e.clientX, e.clientY);
    if (!raw) return null;
    const uv = toUV(raw);
    if (e.altKey || !buckets.size) return { uv, snapped: false };
    // Fangradius 12 Bildschirmpunkte, in Blattanteile umgerechnet
    const s0 = view.toScreen(toWorld(uv));
    const su = view.toScreen(toWorld([uv[0] + 0.01, uv[1]]));
    const sv = view.toScreen(toWorld([uv[0], uv[1] + 0.01]));
    const pu = Math.hypot(su.x - s0.x, su.y - s0.y) / 0.01;
    const pv = Math.hypot(sv.x - s0.x, sv.y - s0.y) / 0.01;
    const tu = 12 / Math.max(1e-6, pu);
    const tv = 12 / Math.max(1e-6, pv);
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

  const onDown = (e: PointerEvent) => (down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null);
  const onMove = (e: PointerEvent) => {
    if (e.buttons) return;
    cursor = point(e);
  };
  const onUp = async (e: PointerEvent) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    if ((e.target as HTMLElement | null)?.closest?.('.cal-box, .cal-len')) return;
    if (refs.length >= 2 && !start) return;
    const q = point(e);
    if (!q) return;
    cursor = q;
    if (!start) start = q.uv;
    else {
      if (metres(start, q.uv) > 0.01) {
        refs = [...refs, { a: start, b: q.uv, real: '' }];
        start = null;
        await tick();
        inputs[refs.length - 1]?.focus();
      }
    }
  };
  const onLeave = () => (cursor = null);

  onMount(() => {
    void planFitter.loadInfo(overlayId);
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
    if (e.key !== 'Escape') return false;
    if (start) {
      start = null;
      return true;
    }
    if (refs.length) {
      refs = refs.slice(0, -1);
      return true;
    }
    planFitter.calibrating = null;
    return false;
  }

  const num = (s: string) => Number(String(s).replace(',', '.'));
  /** Faktoren der Strecken mit eingetragener Länge */
  const factors = $derived(refs.map((r) => num(r.real) / metres(r.a, r.b)).filter((f) => Number.isFinite(f) && f > 0));
  const factor = $derived(factors.length ? factors.reduce((s, f) => s + f, 0) / factors.length : null);
  const spread = $derived(factors.length === 2 ? Math.abs(factors[0] - factors[1]) / ((factors[0] + factors[1]) / 2) : null);
  const newWidth = $derived.by(() => {
    if (!overlay || !factor) return null;
    const [nw, ne] = overlayCorners(overlay);
    return Math.hypot(ne.x - nw.x, ne.y - nw.y) * factor;
  });

  function apply() {
    if (!overlay || !factor || overlay.properties.isLocked) return;
    const anchor = toWorld(refs[0].a);
    const id = overlayId;
    ws.update(id, (x) => ({ ...x, ...scaleOverlay(x as ImageOverlayObject, factor, anchor) }) as typeof x);
    close();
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
    const sc = (uv: UV) => {
      const s = view.toScreen(toWorld(uv));
      return { x: s.x - r.left, y: s.y - r.top };
    };
    const segs = [...refs.map((s, i) => ({ a: s.a, b: s.b, i, live: false })), ...(start && cursor ? [{ a: start, b: cursor.uv, i: -1, live: true }] : [])];
    return {
      segs: segs.map((s) => {
        const a = sc(s.a);
        const b = sc(s.b);
        return { a, b, m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, i: s.i, live: s.live, len: metres(s.a, s.b) };
      }),
      start: start ? sc(start) : null,
      cursor: cursor ? { ...sc(cursor.uv), snapped: cursor.snapped } : null
    };
  });

  const hint = $derived(
    start
      ? t('Click the end point of the reference length (Alt: no snapping, Esc: cancel)')
      : refs.length >= 2
        ? t('Enter the true lengths and apply.')
        : refs.length === 1
          ? t('Enter the true length – or measure a second reference length to check.')
          : buckets.size
            ? t('Click the start point of a known length in the plan. Points snap to the line ends of the PDF.')
            : t('Click the start point of a known length in the plan.')
  );
</script>

{#if shapes}
  <svg class="cal" aria-hidden="true">
    {#each shapes.segs as s, k (k)}
      <line class="halo" x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
      <line class="seg" class:live={s.live} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} />
      <circle class="end" cx={s.a.x} cy={s.a.y} r="4" />
      {#if !s.live}<circle class="end" cx={s.b.x} cy={s.b.y} r="4" />{/if}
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
    {#if s.live}
      <div class="len hk-num live" style:left="{s.m.x}px" style:top="{s.m.y}px">{formatNumber(s.len, 2)} m</div>
    {:else}
      <label class="cal-len" style:left="{s.m.x}px" style:top="{s.m.y}px">
        <span class="hk-num">{formatNumber(s.len, 2)} m →</span>
        <input
          bind:this={inputs[s.i]}
          type="text"
          inputmode="decimal"
          placeholder={t('true m')}
          aria-label={t('True length of reference {n} in metres', { n: s.i + 1 })}
          bind:value={refs[s.i].real}
          onkeydown={(e) => {
            // Enter übernimmt; nicht an den Workspace weiterreichen (der hebt sonst die Auswahl auf)
            e.stopPropagation();
            if (e.key === 'Enter' && factor) {
              e.preventDefault();
              apply();
            }
          }}
        />
      </label>
    {/if}
  {/each}
{/if}
<div class="cal-box" role="status" aria-live="polite">
  <p>{hint}</p>
  {#if factor && newWidth}
    <p class="facts hk-num">
      {t('Width {w} m', { w: formatNumber(newWidth, 1) })}{#if info?.sheet}{` · ${t('Scale 1:{m}', { m: formatNumber((newWidth * 1000) / info.sheet.w, 0) })}`}{/if}{#if spread !== null}{` · ${t('Deviation {p} %', { p: formatNumber(spread * 100, 1) })}`}{/if}
    </p>
  {/if}
  <div class="actions">
    <Button variant="secondary" size="small" onclick={close}>{t('Cancel')}</Button>
    <Button variant="primary" size="small" disabled={!factor} onclick={apply}>{t('Apply scale')}</Button>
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
  .seg.live {
    stroke-dasharray: 5 4;
  }
  .end {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 2;
  }
  .snap {
    fill: none;
    stroke: var(--v-500);
    stroke-width: 1.5;
  }
  .len,
  .cal-len {
    position: absolute;
    z-index: 6;
    transform: translate(-50%, -50%);
    padding: 3px 7px;
    border-radius: var(--r-marke);
    background: var(--v-500);
    color: var(--white);
    font: 500 11.5px/1.3 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .len {
    pointer-events: none;
  }
  .len.live {
    background: var(--v-400);
  }
  .cal-len {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .cal-len input {
    width: 4.5rem;
    padding: 2px 5px;
    border: 0;
    border-radius: var(--r-knopf-s);
    font: inherit;
    color: var(--tinte);
    background: var(--white);
  }
  .cal-box {
    position: absolute;
    /* unten über der Werkzeugleiste: oben rechts liegt das Eigenschaften-Panel des Plans */
    left: calc(50% + var(--ws-left, 0px) / 2);
    bottom: calc(var(--ws-gap, 12px) + 60px);
    transform: translateX(-50%);
    z-index: 6;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: min(34rem, calc(100% - 32px));
    background: var(--white);
    color: var(--tinte);
    font-size: var(--fs-ui);
    padding: 10px 14px;
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
  }
  .cal-box p {
    margin: 0;
  }
  .facts {
    color: var(--tinte-2, inherit);
    font-size: 0.75rem;
  }
  .actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
