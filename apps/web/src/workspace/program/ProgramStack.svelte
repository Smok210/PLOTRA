<script lang="ts">
  // Zonierung des Raumprogramms (Dok. 121 §8.3, N5): links der Stapel (Bereiche als Balken je Geschoss, ziehen oder Pfeile zum
  // Umsetzen), rechts der schematische Grundriss des gewählten Geschosses (Bereiche als Streifen, Grenzen ziehen, Reihenfolge
  // tauschen). Jede Änderung landet im Programm (stack/blocking) und ist rückgängig zu machen.
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { programBereiche, programSums, type Program } from '@plotra/engine/program';
  import { blockFloor, buildingOutline, cutShareAt, floorBereiche, floorsMissing, programFloors, programMassing, programMix, stackProgram, type BlockingResult } from '@plotra/engine/zoning';
  import { footprintPolygon, polygonArea, transformPoints } from '../../lib/util/geo';
  import { editProgram } from '../../lib/program/programObject';
  import { programBuildings } from '../../lib/program/programPlan';
  import { resolveTypology } from '../../lib/workspace/typologyByDensity';
  import { bereichColor } from '../../lib/program/view.svelte';
  import type { BuildingObject, GenerateOnParcelInputs, ZoneObject } from '../../lib/types';

  let { program: p }: { program: Program } = $props();
  const ws = getWorkspace();

  const names = $derived(programBereiche(p).map((b) => b.name));
  const sums = $derived(programSums(p));
  // Gebäude mit der Programmnutzung, sonst alle der Variante
  const buildings = $derived(programBuildings(ws.objects, p));
  // nur die Geschosse der Abschnitte mit der Programmnutzung (Dok. 125 Stufe 5: Kita-Abschnitte in einem Wohnhaus)
  const floors = $derived(programFloors(buildings as never, p.nutzung));
  const st = $derived(floors.length ? stackProgram(p, floors) : null);
  const perFloor = $derived(st ? floorBereiche(p, st.floorOf) : new Map());
  const missing = $derived(floorsMissing(sums.nuf, floors));
  const massing = $derived(programMassing(p));
  const massingLine = $derived(
    t('{form}, {d} m deep, {n} storeys, about {a} m² NIA per floor', {
      form: massing.lodging ? t('Guest room floors with central corridor') : massing.depth >= 18 ? t('Open plan') : massing.depth >= 15 ? t('Combi office (three-bay)') : t('Double-loaded (two-bay)'),
      d: formatNumber(massing.depth, 1),
      n: massing.floors,
      a: formatNumber(massing.plateNuf, 0)
    })
  );
  const zone = $derived((ws.objects.find((o) => o.type === 'zone' && (o as ZoneObject).properties.type === 'generative-zone') as ZoneObject | undefined) ?? null);
  // Programm als Anteil der Zone (Dok. 125 Stufe 5): kleiner als die Zone → Mix mit der Nutzung der Variante (Vorgabe Wohnen)
  const zoneInputs = $derived(zone ? ws.generatorInputsFor(zone.id).inputs : null);
  const mix = $derived.by(() => {
    if (!zone || !zoneInputs) return null;
    const area = polygonArea(transformPoints(footprintPolygon(zone.footprint), zone.transformation));
    const rest = ws.scenarioUse && ws.scenarioUse !== p.nutzung ? ws.scenarioUse : 'apartments';
    return programMix(p, area, zoneInputs.targetFloorAreaRatio, rest);
  });
  const maxNuf = $derived(Math.max(1, ...floors.map((f) => Math.max(f.nuf, st?.load[floors.indexOf(f)] ?? 0))));

  // ── Stapel bearbeiten ──
  let floor = $state(0);
  let picked = $state<{ bereich: string; floor: number } | null>(null);
  $effect(() => {
    if (floors.length && !floors.some((f) => f.index === floor)) floor = floors[0]!.index;
  });
  // nach Rückgängig steht der Bereich evtl. nicht mehr im gewählten Geschoss
  $effect(() => {
    if (picked && !(perFloor.get(picked.floor) ?? []).some((x: { bereich: string }) => x.bereich === picked!.bereich)) picked = null;
  });

  /** Bereichsteil in ein anderes Geschoss; alle übrigen Räume bleiben, wo sie sind (sonst springt der Stapel) */
  function move(bereich: string, from: number, to: number) {
    if (!st || from === to || !floors.some((f) => f.index === to)) return;
    const ids = p.rooms.filter((r) => r.bereich === bereich && st.floorOf[r.id] === from).map((r) => r.id);
    if (!ids.length) return;
    const stack = { ...st.floorOf };
    for (const id of ids) stack[id] = to;
    editProgram(ws, (q) => ({ ...q, stack }));
    picked = { bereich, floor: to };
    floor = to;
  }
  function restack() {
    picked = null;
    editProgram(ws, (q) => ({ ...q, stack: undefined, blocking: undefined }));
  }
  let dragging: { bereich: string; floor: number } | null = null;

  async function propose() {
    if (!zone) return;
    const base = ws.generatorInputsFor(zone.id).inputs;
    const use: { use?: string } = p.nutzung && p.nutzung !== 'apartments' ? { use: p.nutzung } : {};
    // EG gehört zum Programm (Empfang, Kantine): kein Gewerbe-EG; Ziel ist die NUF des Programms. Bürokörper nach den Mustern
    // (Dok. 121 M1–M5): ein Riegel/Winkel (ab ~4.000 m² auch U/Hof) in Zweibund- oder Kombitiefe, 3–6 Geschosse, keine Punkthäuser
    // Programm kleiner als die Zone (Dok. 125 Stufe 5): Nutzungsmix – Programmnutzung mit ihrem BGF-Anteil, der Rest Wohnen (bzw. die
    // Nutzung der Variante); ohne NUF-Ziel, damit Ensembles und Einzeltypologie angeboten werden; die Zonierung stapelt danach je Haus
    if (mix) {
      const { use: _u, targetNia: _n, keepFloors: _k, ...rest } = base as GenerateOnParcelInputs & { use?: string; targetNia?: number; keepFloors?: boolean };
      const main = mix[0]!.use;
      await ws.generateOnParcel(zone, resolveTypology({ ...rest, ...(main !== 'apartments' ? { use: main } : {}), groundFloorUse: 'apartments', useMix: mix } as GenerateOnParcelInputs));
      return;
    }
    const inputs: GenerateOnParcelInputs = resolveTypology({ ...base, ...use, groundFloorUse: 'apartments', targetNia: Math.round(sums.nuf), ...(massing.inputs as Partial<GenerateOnParcelInputs>) });
    await ws.generateOnParcel(zone, inputs);
  }

  // ── Schema des Geschosses ──
  const biggest = $derived(buildings.length ? [...buildings].sort((a, b) => outlineArea(b) - outlineArea(a))[0]! : null);
  function outlineArea(b: BuildingObject) {
    const o = buildingOutline(b as never);
    let s = 0;
    for (let i = 0; i < o.length; i++) {
      const a = o[i]!, c = o[(i + 1) % o.length]!;
      s += a.x * c.y - c.x * a.y;
    }
    return Math.abs(s / 2);
  }
  const outline = $derived(biggest ? buildingOutline(biggest as never) : []);
  const parts = $derived(perFloor.get(floor) ?? []);
  const schema = $derived<BlockingResult | null>(outline.length >= 3 && parts.length ? blockFloor(outline, parts, p, p.blocking?.[String(floor)]) : null);
  const box = $derived.by(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const v of outline) (x0 = Math.min(x0, v.x)), (y0 = Math.min(y0, v.y)), (x1 = Math.max(x1, v.x)), (y1 = Math.max(y1, v.y));
    const pad = Math.max(2, (x1 - x0 + (y1 - y0)) * 0.04);
    return { x: x0 - pad, y: -y1 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  });
  const pts = (poly: { x: number; y: number }[]) => poly.map((v) => `${v.x},${-v.y}`).join(' ');
  const centroid = (poly: { x: number; y: number }[]) => ({ x: poly.reduce((s, v) => s + v.x, 0) / poly.length, y: -poly.reduce((s, v) => s + v.y, 0) / poly.length });
  let svg = $state<SVGSVGElement>();
  let cutDrag: number | null = null;
  let pickedPart = $state<string | null>(null);

  function save(order: string[], cuts: number[], record: boolean) {
    const key = String(floor);
    editProgram(ws, (q) => ({ ...q, blocking: { ...q.blocking, [key]: { order, cuts } } }), { record, save: record });
  }
  function toWorld(e: PointerEvent) {
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: -pt.y };
  }
  function onCutMove(e: PointerEvent) {
    if (cutDrag === null || !schema) return;
    const w = toWorld(e);
    if (!w) return;
    const lo = cutDrag > 0 ? schema.cuts[cutDrag - 1]! + 0.03 : 0.03;
    const hi = cutDrag < schema.cuts.length - 1 ? schema.cuts[cutDrag + 1]! - 0.03 : 0.97;
    const cuts = [...schema.cuts];
    cuts[cutDrag] = Math.max(lo, Math.min(hi, cutShareAt(outline, schema.angle, w)));
    save(schema.order, cuts, false);
  }
  function onCutUp() {
    if (cutDrag === null || !schema) return;
    cutDrag = null;
    save(schema.order, schema.cuts, true);
  }
  /** Bereich im Schema mit dem Nachbarn tauschen; Grenzen wieder nach den Flächen */
  function swap(dir: -1 | 1) {
    if (!schema || !pickedPart) return;
    const i = schema.order.indexOf(pickedPart);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= schema.order.length) return;
    const order = [...schema.order];
    [order[i], order[j]] = [order[j]!, order[i]!];
    const tot = parts.reduce((s: number, x: { area: number }) => s + x.area, 0);
    const areaOf = new Map<string, number>(parts.map((x: { bereich: string; area: number }) => [x.bereich, x.area]));
    let acc = 0;
    const cuts = order.slice(0, -1).map((b) => (acc += (areaOf.get(b) ?? 0) / Math.max(1e-9, tot)));
    save(order, cuts, true);
  }
  const floorLabel = (i: number) => (i === 0 ? t('GF') : t('UF {n}', { n: i }));
</script>

<div class="zon" data-testid="program-stack">
  <section class="stack" aria-label={t('Stacking')}>
    <header>
      <h3>{t('Stacking')}</h3>
      <div class="acts">
        {#if zone}
          <Button size="small" variant={floors.length ? 'ghost' : 'primary'} onclick={propose} loading={ws.computing === 'generate'}>{t('Suggest building')}</Button>
        {/if}
        {#if p.stack}
          <Button size="small" variant="ghost" onclick={restack}>{t('Stack again')}</Button>
        {/if}
      </div>
    </header>
    {#if zone}
      <p class="hint">{t('Suggestion')}: {mix ? t('programme as {s} % of the GFA, the rest {rest}; each building section gets one use', { s: mix[1]!.share, rest: t(ws.buildingFunctions.find((f) => f.id === mix![0]!.use)?.name ?? 'Residential') }) : massingLine}</p>
    {/if}
    {#if !floors.length}
      <p class="empty">{zone ? t('No building yet. PLOTRA suggests one with {a} m² GFA from the programme.', { a: formatNumber(sums.bgf, 0) }) : t('No building yet. Draw a zone or a building first.')}</p>
    {:else if st}
      <p class="sum" class:warn={st.violations.length || st.overflow.length || missing}>
        {#if missing}
          {t('{a} m² NIA missing – about {n} more storey(s) or a longer wing.', { a: formatNumber(sums.nuf - floors.reduce((s, f) => s + f.nuf, 0), 0), n: missing })}
        {:else if st.overflow.length}
          {t('{n} storey(s) overfull.', { n: st.overflow.length })}
        {:else}
          {t('All areas fit.')}
        {/if}
        {#if st.violations.length}{' '}{t('{n} “must” link(s) span storeys.', { n: st.violations.length })}{/if}
      </p>
      <ol class="rows">
        {#each [...floors].reverse() as f (f.index)}
          {@const k = floors.indexOf(f)}
          {@const load = st.load[k] ?? 0}
          <li
            class="row"
            class:sel={floor === f.index}
            class:over={st.overflow.includes(k)}
            ondragover={(e) => e.preventDefault()}
            ondrop={(e) => {
              e.preventDefault();
              if (dragging) move(dragging.bereich, dragging.floor, f.index);
              dragging = null;
            }}
          >
            <button class="lab" onclick={() => (floor = f.index)} aria-pressed={floor === f.index}>{floorLabel(f.index)}</button>
            <div class="track" style:--cap="{(f.nuf / maxNuf) * 100}%">
              {#each perFloor.get(f.index) ?? [] as part (part.bereich)}
                <button
                  class="seg"
                  class:picked={picked?.bereich === part.bereich && picked?.floor === f.index}
                  draggable="true"
                  style:width="{(part.area / maxNuf) * 100}%"
                  style:background={bereichColor(names, part.bereich)}
                  title="{part.bereich} · {formatNumber(part.area, 0)} m²"
                  ondragstart={() => (dragging = { bereich: part.bereich, floor: f.index })}
                  onclick={() => ((picked = { bereich: part.bereich, floor: f.index }), (floor = f.index))}
                >
                  <span>{part.bereich}</span>
                </button>
              {/each}
            </div>
            <span class="hk-num v">{formatNumber(load, 0)} / {formatNumber(f.nuf, 0)}</span>
          </li>
        {/each}
      </ol>
      {#if picked}
        <div class="pick">
          <span>{picked.bereich}</span>
          <IconButton icon="arrow-up" label={t('One storey up')} size="small" onclick={() => picked && move(picked.bereich, picked.floor, picked.floor + 1)} />
          <IconButton icon="chevron-down" label={t('One storey down')} size="small" onclick={() => picked && move(picked.bereich, picked.floor, picked.floor - 1)} />
        </div>
      {:else}
        <p class="hint">{t('Drag an area onto another storey, or click it and use the arrows.')}</p>
      {/if}
    {/if}
  </section>

  <section class="schema" aria-label={t('Schematic plan')}>
    <header>
      <h3>{t('Schematic plan')} · {floorLabel(floor)}</h3>
      {#if pickedPart && schema}
        <div class="acts">
          <IconButton icon="arrow-left" label={t('Swap with previous')} size="small" onclick={() => swap(-1)} />
          <IconButton icon="arrow-right" label={t('Swap with next')} size="small" onclick={() => swap(1)} />
        </div>
      {/if}
    </header>
    {#if schema}
      <svg bind:this={svg} viewBox="{box.x} {box.y} {box.w} {box.h}" role="img" aria-label={t('Schematic plan')} onpointermove={onCutMove} onpointerup={onCutUp} onpointerleave={onCutUp}>
        <polygon points={pts(outline)} class="out" />
        {#each schema.parts as part (part.bereich)}
          {@const c = centroid(part.polygon)}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
          <g class="part" class:picked={pickedPart === part.bereich} onclick={() => (pickedPart = pickedPart === part.bereich ? null : part.bereich)}>
            <polygon points={pts(part.polygon)} style:fill={bereichColor(names, part.bereich)} />
            <text x={c.x} y={c.y} font-size={Math.max(0.8, box.w / 40)}>{part.bereich}</text>
            <text x={c.x} y={c.y + Math.max(0.8, box.w / 40) * 1.3} font-size={Math.max(0.7, box.w / 48)} class="a">{formatNumber(part.area, 0)} / {formatNumber(part.target, 0)} m²</text>
          </g>
        {/each}
        {#each schema.lines as [a, b], i (i)}
          <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} class="cut" />
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <line
            x1={a.x}
            y1={-a.y}
            x2={b.x}
            y2={-b.y}
            class="hit"
            stroke-width={box.w / 50}
            data-testid="schema-cut"
            onpointerdown={(e) => {
              cutDrag = i;
              (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
            }}
          />
        {/each}
      </svg>
      <p class="hint">{buildings.length > 1 ? t('Shown on the largest building. Drag a boundary to resize areas.') : t('Drag a boundary to resize areas.')}</p>
    {:else}
      <p class="empty">{t('No areas on this storey.')}</p>
    {/if}
  </section>
</div>

<style>
  .zon {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    align-content: start;
    gap: 0;
    overflow: auto;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    min-height: 0;
  }
  .stack {
    border-right: 1px solid var(--ui-line);
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }
  h3 {
    margin: 0;
    font-size: var(--ui-fs-2);
    font-weight: 600;
  }
  .acts {
    display: flex;
    gap: 4px;
    margin-left: auto;
  }
  .sum,
  .hint,
  .empty {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .sum.warn {
    color: var(--ui-warn-text);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row {
    display: grid;
    grid-template-columns: 56px 1fr auto;
    align-items: center;
    gap: 8px;
  }
  .lab {
    all: unset;
    cursor: pointer;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    padding: 4px 6px;
    border-radius: 8px;
  }
  .row.sel .lab {
    color: var(--ui-text);
    background: var(--ui-hover, rgba(0, 0, 0, 0.05));
  }
  .lab:focus-visible {
    outline: 2px solid var(--ui-accent);
  }
  .track {
    position: relative;
    display: flex;
    height: 28px;
    min-width: 0;
  }
  .track::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    width: var(--cap);
    border: 1px dashed var(--ui-line);
    border-radius: 6px;
    pointer-events: none;
  }
  .row.over .track::before {
    border-color: var(--ui-warn-text);
  }
  .seg {
    all: unset;
    position: relative;
    box-sizing: border-box;
    height: 100%;
    min-width: 6px;
    border-radius: 6px;
    border: 1px solid rgba(0, 0, 0, 0.12);
    cursor: grab;
    overflow: hidden;
    font-size: var(--ui-fs-1);
    padding: 0 6px;
    display: flex;
    align-items: center;
  }
  .seg span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .seg.picked,
  .seg:focus-visible {
    outline: 2px solid var(--ui-accent);
    outline-offset: 1px;
  }
  .v {
    font-size: var(--ui-fs-1);
    color: var(--petrol-100);
    white-space: nowrap;
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-1);
  }
  svg {
    width: 100%;
    flex: 1;
    min-height: 240px;
    touch-action: none;
  }
  .out {
    fill: none;
    stroke: var(--ui-text);
    stroke-width: 0.3;
  }
  .part polygon {
    stroke: var(--white);
    stroke-width: 0.15;
    cursor: pointer;
  }
  .part.picked polygon {
    stroke: var(--ui-accent);
    stroke-width: 0.4;
  }
  .part text {
    text-anchor: middle;
    fill: var(--ui-text);
    pointer-events: none;
  }
  .part text.a {
    fill: var(--ui-text-2);
  }
  .cut {
    stroke: var(--ui-text);
    stroke-width: 0.35;
    cursor: ew-resize;
  }
  .cut {
    pointer-events: none;
  }
  .hit {
    stroke: transparent;
    cursor: ew-resize;
  }
  .hit:hover {
    stroke: color-mix(in srgb, var(--ui-accent) 30%, transparent);
  }
</style>
