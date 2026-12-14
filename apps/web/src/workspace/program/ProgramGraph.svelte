<script lang="ts">
  // Organigramm (Dok. 121 §9): Bereiche als Kreise (Fläche maßstäblich), Doppelklick klappt einen Bereich bis zu den Räumen auf.
  // Kanten: dick = muss, dünn = soll, rot gestrichelt = nicht; Vorschläge gestrichelt und blass bis bestätigt (Klick).
  // Bearbeiten: ziehen (heftet an), Flächengriff, verbinden, zusammenlegen, teilen, Raumart – jede Änderung ist ein Rückgängig-Schritt
  // über die Objektliste. Kraft-Layout automatisch; angeheftete Knoten bleiben, wo der Nutzer sie hingelegt hat.
  import { untrack } from 'svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { bereichNodeId, layoutGraph, programBereiche, programGraph, setEdge, updateRoom, type GraphNode, type Program, type ProgramStrength } from '@plotra/engine/program';
  import { editProgram } from '../../lib/program/programObject';
  import { bereichColor, programView } from '../../lib/program/view.svelte';

  let { program }: { program: Program } = $props();
  const ws = getWorkspace();

  const names = $derived(programBereiche(program).map((b) => b.name));
  const graph = $derived(programGraph(program, programView.open));
  /** Lage je Knoten aus dem letzten Layout (Startwert für das nächste: Aufklappen und Bearbeiten bleiben ruhig) */
  let lastPos = new Map<string, { x: number; y: number }>();
  /** Zwischenstand beim Ziehen (nicht im Programm, bis losgelassen) */
  let drag = $state<{ id: string; x: number; y: number } | null>(null);
  let resize = $state<{ id: string; r: number } | null>(null);

  const nodes = $derived.by(() => {
    const g = graph;
    const seeded = untrack(() =>
      g.nodes.map((n, i) => {
        if (Number.isFinite(n.x)) return n;
        const prev = lastPos.get(n.id) ?? lastPos.get(bereichNodeId(n.bereich));
        // Räume eines eben aufgeklappten Bereichs starten um den Bereichskreis herum
        return prev ? { ...n, x: prev.x + Math.cos(i * 2.4) * 2, y: prev.y + Math.sin(i * 2.4) * 2 } : n;
      })
    );
    const warm = seeded.every((n) => Number.isFinite(n.x));
    // Abstand für Namen unter kleinen Kreisen: halber mittlerer Radius
    const meanR = seeded.reduce((a, n) => a + n.r, 0) / Math.max(1, seeded.length);
    const gap = Math.max(1.5, meanR * (programView.open.size ? 0.5 : 1));
    const out = layoutGraph(seeded, g.edges, warm ? { iterations: 120, gap } : { gap });
    lastPos = new Map(out.map((n) => [n.id, { x: n.x, y: n.y }]));
    return out;
  });
  const shown = $derived(
    nodes.map((n) => {
      if (drag?.id === n.id) return { ...n, x: drag.x, y: drag.y };
      if (resize?.id === n.id) return { ...n, r: resize.r };
      return n;
    })
  );
  const byId = $derived(new Map(shown.map((n) => [n.id, n])));

  // ── Ansicht: viewBox in Organigramm-Metern, Einpassen beim ersten Layout und auf Wunsch ─────────────────────────────────
  let svg = $state<SVGSVGElement>();
  let cw = $state(800);
  let ch = $state(600);
  let vb = $state<{ x: number; y: number; w: number; h: number } | null>(null);
  function fit() {
    if (!nodes.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      x0 = Math.min(x0, n.x - n.r);
      y0 = Math.min(y0, n.y - n.r);
      x1 = Math.max(x1, n.x + n.r);
      y1 = Math.max(y1, n.y + n.r);
    }
    const pad = Math.max(x1 - x0, y1 - y0) * 0.08 + 4;
    let w = x1 - x0 + pad * 2;
    let h = y1 - y0 + pad * 2;
    const aspect = cw / Math.max(1, ch);
    if (w / h < aspect) w = h * aspect;
    else h = w / aspect;
    vb = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
  }
  let fitted = false;
  $effect(() => {
    void nodes;
    void cw;
    if (!fitted && nodes.length && cw > 0) {
      fitted = true;
      untrack(fit);
    }
  });
  export function refit() {
    fit();
  }
  /** Meter je Bildschirmpixel */
  const mpp = $derived(vb ? vb.w / Math.max(1, cw) : 1);

  function toLocal(e: { clientX: number; clientY: number }) {
    const m = svg?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  }

  function onWheel(e: WheelEvent) {
    if (!vb) return;
    e.preventDefault();
    const p = toLocal(e);
    const f = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const w = Math.min(4000, Math.max(5, vb.w * f));
    const k = w / vb.w;
    vb = { x: p.x - (p.x - vb.x) * k, y: p.y - (p.y - vb.y) * k, w, h: vb.h * k };
  }

  // ── Zeiger: Knoten ziehen (heftet an), Hintergrund verschieben, Flächengriff ───────────────────────────────────────────
  let pan: { sx: number; sy: number; vb: { x: number; y: number; w: number; h: number } } | null = null;
  let press: { id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean } | null = null;

  function onBgDown(e: PointerEvent) {
    if (e.button !== 0 || !vb) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pan = { sx: e.clientX, sy: e.clientY, vb: { ...vb } };
  }
  function onNodeDown(e: PointerEvent, n: GraphNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = toLocal(e);
    press = { id: n.id, dx: n.x - p.x, dy: n.y - p.y, sx: e.clientX, sy: e.clientY, moved: false };
  }
  function onHandleDown(e: PointerEvent, n: GraphNode) {
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    resize = { id: n.id, r: n.r };
  }
  function onMove(e: PointerEvent) {
    if (pan && vb) {
      const k = vb.w / Math.max(1, cw);
      vb = { ...vb, x: pan.vb.x - (e.clientX - pan.sx) * k, y: pan.vb.y - (e.clientY - pan.sy) * k };
      return;
    }
    if (press) {
      if (!press.moved && Math.hypot(e.clientX - press.sx, e.clientY - press.sy) < 4) return;
      press.moved = true;
      const p = toLocal(e);
      drag = { id: press.id, x: p.x + press.dx, y: p.y + press.dy };
      return;
    }
    if (resize) {
      const n = byId.get(resize.id);
      const base = nodes.find((x) => x.id === resize!.id);
      if (!n || !base) return;
      const p = toLocal(e);
      resize = { id: resize.id, r: Math.max(0.8, Math.hypot(p.x - base.x, p.y - base.y)) };
    }
  }
  function onUp(e: PointerEvent) {
    if (pan) {
      if (Math.hypot(e.clientX - pan.sx, e.clientY - pan.sy) < 4) programView.selected = [];
      pan = null;
      return;
    }
    if (press) {
      const pr = press;
      press = null;
      if (!pr.moved) {
        select(pr.id, e.shiftKey || e.metaKey || e.ctrlKey);
        return;
      }
      const d = drag;
      drag = null;
      if (d) {
        lastPos.set(d.id, { x: d.x, y: d.y });
        editProgram(ws, (p) => ({ ...p, pos: { ...p.pos, [d.id]: { x: d.x, y: d.y, pin: true } } }));
      }
      return;
    }
    if (resize) {
      const rz = resize;
      resize = null;
      const room = program.rooms.find((r) => r.id === rz.id);
      if (!room) return;
      const area = Math.PI * rz.r * rz.r;
      const per = Math.max(1, Math.round((area / Math.max(1, room.anzahl)) * 2) / 2);
      if (per !== room.flaecheM2) editProgram(ws, (p) => updateRoom(p, room.id, { flaecheM2: per }));
    }
  }
  function select(id: string, add: boolean) {
    const cur = programView.selected;
    programView.selected = add ? (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]) : [id];
  }
  function onDbl(n: GraphNode) {
    programView.toggleOpen(n.bereich, n.kind === 'bereich');
    programView.selected = [];
  }

  // ── Kanten: Klick bestätigt Vorschlag, sonst muss → soll → nicht → weg ───────────────────────────────────────────────
  const NEXT: Record<ProgramStrength, ProgramStrength | null> = { muss: 'soll', soll: 'nicht', nicht: null };
  function onEdge(e: Event, a: string, b: string, staerke: ProgramStrength, vorschlag?: boolean, id?: string) {
    e.stopPropagation();
    if (!id) {
      // Bereichskante: beide Bereiche aufklappen, um die Raumkanten zu sehen
      for (const x of [a, b]) {
        const n = byId.get(x);
        if (n?.kind === 'bereich') programView.toggleOpen(n.bereich, true);
      }
      return;
    }
    editProgram(ws, (p) => (vorschlag ? setEdge(p, a, b, staerke) : setEdge(p, a, b, NEXT[staerke])));
  }

  const labelPx = 12;
  const fs = $derived(labelPx * mpp);
  /** Name passt in den Kreis (geschätzte Breite ≈ 0,56 em je Zeichen) */
  const fitFs = (n: GraphNode) => Math.min(fs, (n.r * 1.75) / Math.max(1, n.label.length * 0.56));
  /** passt in den Kreis, notfalls bis 72 % der Schriftgröße verkleinert */
  const fits = (n: GraphNode) => n.r / mpp > 16 && fitFs(n) >= fs * 0.72;
  /**
   * Namen unter Kreisen, die nicht hineinpassen: größere Knoten zuerst, ein Name, der einen schon gesetzten Namen oder einen fremden
   * Kreis überdeckt, entfällt (bleibt im Tooltip). Gewählte Knoten immer.
   */
  const outside = $derived.by(() => {
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const keep = new Set<string>();
    const order = [...shown].filter((n) => !fits(n)).sort((a, b) => Number(programView.selected.includes(b.id)) - Number(programView.selected.includes(a.id)) || b.area - a.area);
    for (const n of order) {
      const w = n.label.length * fs * 0.56;
      const h = fs * (n.kind === 'bereich' ? 2.3 : 1.2);
      const box = { x0: n.x - w / 2, y0: n.y + n.r + fs * 0.25, x1: n.x + w / 2, y1: n.y + n.r + fs * 0.25 + h };
      const hitsLabel = placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1);
      const hitsCircle = shown.some((m) => {
        if (m.id === n.id) return false;
        const cx = Math.max(box.x0, Math.min(m.x, box.x1));
        const cy = Math.max(box.y0, Math.min(m.y, box.y1));
        return Math.hypot(cx - m.x, cy - m.y) < m.r;
      });
      if (!programView.selected.includes(n.id) && (hitsLabel || (hitsCircle && n.kind === 'room'))) continue;
      placed.push(box);
      keep.add(n.id);
    }
    // Namen in den Kreisen belegen ihren Platz auch
    return keep;
  });
  // nach Auf-/Zuklappen neu einpassen (die Knotenmenge ändert sich)
  let lastKey = '';
  $effect(() => {
    const key = [...programView.open].sort().join('|');
    if (key === lastKey) return;
    const first = lastKey === '' && !programView.open.size;
    lastKey = key;
    if (!first) untrack(fit);
  });
</script>

<div class="graph" bind:clientWidth={cw} bind:clientHeight={ch}>
  {#if vb}
    <svg
      bind:this={svg}
      viewBox="{vb.x} {vb.y} {vb.w} {vb.h}"
      role="application"
      aria-label={t('Organigram of the room programme')}
      onwheel={onWheel}
      onpointerdown={onBgDown}
      onpointermove={onMove}
      onpointerup={onUp}
      onpointercancel={onUp}
    >
      <g class="edges">
        {#each graph.edges as ed (ed.a + '|' + ed.b)}
          {@const a = byId.get(ed.a)}
          {@const b = byId.get(ed.b)}
          {#if a && b}
            <line
              class="edge {ed.staerke}"
              class:proposal={ed.vorschlag}
              class:agg={!ed.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              style:stroke-width="{(ed.staerke === 'muss' ? 3.5 : 1.5) + (ed.id ? 0 : Math.min(3, ed.n - 1) * 0.75)}px"
            />
            <!-- breite, unsichtbare Trefferfläche -->
            <line
              class="hit"
              role="button"
              tabindex="-1"
              aria-label={ed.vorschlag ? t('Confirm suggestion') : t('Change adjacency')}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              onpointerdown={(e) => e.stopPropagation()}
              onclick={(e) => onEdge(e, ed.a, ed.b, ed.staerke, ed.vorschlag, ed.id)}
              onkeydown={(e) => e.key === 'Enter' && onEdge(e, ed.a, ed.b, ed.staerke, ed.vorschlag, ed.id)}
            ><title>{ed.id ? (ed.vorschlag ? t('Suggestion – click to confirm') : t('{s} – click to change', { s: t(ed.staerke === 'muss' ? 'must be adjacent' : ed.staerke === 'soll' ? 'should be adjacent' : 'must not be adjacent') })) : t('{n} {n:connection|connections} – click to open', { n: ed.n })}</title></line>
          {/if}
        {/each}
      </g>
      <g class="nodes">
        {#each shown as n (n.id)}
          {@const sel = programView.selected.includes(n.id)}
          <g
            class="node {n.kind}"
            class:sel
            class:pin={n.pin}
            transform="translate({n.x} {n.y})"
            role="button"
            tabindex="0"
            aria-label="{n.label}, {formatNumber(n.area, 0)} m²"
            onpointerdown={(e) => onNodeDown(e, n)}
            ondblclick={() => onDbl(n)}
            onkeydown={(e) => e.key === 'Enter' && onDbl(n)}
          >
            <circle r={n.r} fill={bereichColor(names, n.bereich)} />
            {#if fits(n)}
              <text class="lbl" y={n.r / mpp > 28 ? -fs * 0.45 : 0} style:font-size="{fitFs(n)}px">{n.label}</text>
              {#if n.r / mpp > 28}
                <text class="area" y={fs * 0.75} style:font-size="{fs * 0.9}px">{formatNumber(n.area, 0)} m²</text>
              {/if}
            {:else if outside.has(n.id)}
              <!-- passt nicht in den Kreis: Name darunter, wenn dort Platz ist -->
              <text class="lbl out" y={n.r + fs * 0.9} style:font-size="{fs}px">{n.label}</text>
              {#if n.kind === 'bereich'}<text class="area" y={n.r + fs * 2} style:font-size="{fs * 0.9}px">{formatNumber(n.area, 0)} m²</text>{/if}
            {/if}
            <title>{n.label} · {formatNumber(n.area, 0)} m²{n.kind === 'bereich' ? ` – ${t('double-click to open')}` : ''}</title>
            {#if sel && n.kind === 'room' && programView.selected.length === 1}
              <circle
                class="handle"
                role="slider"
                tabindex="-1"
                aria-label={t('Area')}
                aria-valuenow={Math.round(n.area)}
                cx={n.r}
                cy="0"
                r={5 * mpp}
                onpointerdown={(e) => onHandleDown(e, n)}
              />
            {/if}
          </g>
        {/each}
      </g>
    </svg>
  {/if}
</div>

<style>
  .graph {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  svg {
    width: 100%;
    height: 100%;
    display: block;
    touch-action: none;
    cursor: grab;
  }
  .edge {
    stroke: var(--ui-text);
    stroke-linecap: round;
    vector-effect: non-scaling-stroke;
    opacity: 0.7;
    pointer-events: none;
  }
  .edge.nicht {
    stroke: var(--ui-danger);
    stroke-dasharray: 6 5;
  }
  .edge.proposal {
    stroke-dasharray: 3 5;
    opacity: 0.35;
  }
  .edge.agg {
    opacity: 0.45;
  }
  .hit {
    stroke: transparent;
    stroke-width: 12px;
    vector-effect: non-scaling-stroke;
    cursor: pointer;
  }
  .hit:hover {
    stroke: color-mix(in srgb, var(--ui-accent) 25%, transparent);
  }
  .node {
    cursor: pointer;
    outline: none;
  }
  .node circle:first-child {
    stroke: var(--ui-text);
    stroke-opacity: 0.25;
    stroke-width: 1px;
    vector-effect: non-scaling-stroke;
  }
  .node.bereich circle:first-child {
    stroke-opacity: 0.4;
  }
  .node.pin circle:first-child {
    stroke-dasharray: none;
    stroke-opacity: 0.6;
  }
  .node.sel circle:first-child,
  .node:focus-visible circle:first-child {
    stroke: var(--ui-accent);
    stroke-opacity: 1;
    stroke-width: 2.5px;
  }
  .lbl,
  .area {
    text-anchor: middle;
    dominant-baseline: middle;
    fill: var(--ui-text);
    pointer-events: none;
    user-select: none;
  }
  .node.bereich .lbl {
    font-weight: 600;
  }
  .lbl.out {
    paint-order: stroke;
    stroke: var(--white, #fff);
    stroke-width: 3px;
    stroke-linejoin: round;
  }
  .area {
    fill: var(--petrol-100);
    font-variant-numeric: tabular-nums;
  }
  .handle {
    fill: var(--white, #fff);
    stroke: var(--ui-accent);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
    cursor: ew-resize;
  }
</style>
