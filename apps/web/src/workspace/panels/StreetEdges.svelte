<script lang="ts">
  // Straßenkanten von Hand (Nutzer 26.11.2026): je Kante des Grundstücks bzw. Baufelds automatisch (Kataster und
  // Straßenachsen), Straße oder Nachbargrundstück. Eine Abstandsfläche darf bis zur Straßenmitte reichen, nicht auf ein
  // Nachbargrundstück. Kleine Umrissskizze je Zeile mit der Kante hervorgehoben, Himmelsrichtung und Länge.
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { edgeFacing } from '../../lib/workspace/streetEdges';
  import { footprintPolygon, transformPoints } from '../../lib/util/geo';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { ZoneObject } from '../../lib/types';

  let { zone, disabled = false }: { zone: ZoneObject; disabled?: boolean } = $props();
  const ws = getWorkspace();

  type Mode = 'auto' | 'street' | 'neighbour';
  const DEFAULT_HALF = 6;
  const ring = $derived(transformPoints(footprintPolygon(zone.footprint), zone.transformation));
  const n = $derived(ring.length);
  const manual = $derived(zone.properties.streetEdges?.length === n ? zone.properties.streetEdges : []);
  const auto = $derived(zone.properties.streetHalfWidthsAuto?.length === n ? zone.properties.streetHalfWidthsAuto : null);
  const DIR: Record<string, () => string> = {
    N: () => t('North'),
    NE: () => t('North-east'),
    E: () => t('East'),
    SE: () => t('South-east'),
    S: () => t('South'),
    SW: () => t('South-west'),
    W: () => t('West'),
    NW: () => t('North-west')
  };
  const rows = $derived(
    ring.map((_, i) => {
      const f = edgeFacing(ring, i);
      const m = manual[i];
      const mode: Mode = typeof m !== 'number' ? 'auto' : m > 0 ? 'street' : 'neighbour';
      return { i, dir: DIR[f.dir](), length: f.length, mode, half: typeof m === 'number' && m > 0 ? m : null, autoHalf: auto?.[i] ?? null };
    })
  );
  // Skizze: Umriss in ein 28 × 28-Feld eingepasst (Norden oben)
  const sketch = $derived.by(() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const k = 22 / Math.max(1, x1 - x0, y1 - y0);
    const ox = 14 - ((x0 + x1) / 2) * k;
    const oy = 14 + ((y0 + y1) / 2) * k;
    return ring.map((p) => [ox + p.x * k, oy - p.y * k] as [number, number]);
  });
  const outline = $derived(sketch.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('') + 'Z');

  function setMode(i: number, mode: Mode) {
    if (mode === 'auto') ws.setStreetEdge(zone.id, i, null);
    else if (mode === 'neighbour') ws.setStreetEdge(zone.id, i, 0);
    else ws.setStreetEdge(zone.id, i, auto?.[i] && auto[i] > 0 ? auto[i] : DEFAULT_HALF);
  }
  function setWidth(i: number, full: number) {
    if (Number.isFinite(full) && full > 0) ws.setStreetEdge(zone.id, i, Math.min(40, full) / 2);
  }
  const autoText = (h: number | null) => (h === null ? t('not detected yet') : h > 0 ? t('street {w} m wide', { w: formatNumber(h * 2, 1) }) : t('neighbour plot'));
</script>

<div class="edges">
  <!-- Regel als Tooltip am Titel statt als Satz unter der Liste (Panel-Inhalt 17.12.2026) -->
  <p class="lead"><span class="has-hint" use:tooltip={{ text: t('Edges of the plot'), description: t('Setback areas may reach the middle of a street, never onto a neighbour plot.') }}>{t('Edges of the plot')}</span></p>
  {#each rows as r (r.i)}
    {@const a = sketch[r.i]}
    {@const b = sketch[(r.i + 1) % sketch.length]}
    <div class="row">
      <svg class="sk" viewBox="0 0 28 28" aria-hidden="true">
        <path d={outline} fill="none" class="sk-o" />
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} class="sk-e" class:street={r.mode === 'street' || (r.mode === 'auto' && (r.autoHalf ?? 0) > 0)} />
      </svg>
      <div class="meta">
        <span class="name">{r.dir}</span>
        <span class="len">{formatNumber(r.length, 0)} m{#if r.mode === 'auto'} · {autoText(r.autoHalf)}{/if}</span>
      </div>
      <div class="ctl">
      <SegmentedControl
        stretch
        label={t('Edge {n}', { n: r.i + 1 })}
        value={r.mode}
        options={[
          { value: 'auto', label: t('Auto') },
          { value: 'street', label: t('Street') },
          { value: 'neighbour', label: t('Neighbour') }
        ]}
        onchange={(v) => !disabled && setMode(r.i, v as Mode)}
      />
      </div>
      {#if r.mode === 'street' && r.half !== null}
        <label class="w">
          <span>{t('Street width')}</span>
          <span class="fld"><input type="number" min="1" max="40" step="0.5" value={r.half * 2} {disabled} onchange={(e) => setWidth(r.i, Number((e.currentTarget as HTMLInputElement).value))} /><span class="u">m</span></span>
        </label>
      {/if}
    </div>
  {/each}
</div>

<style>
  .edges {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 8px;
  }
  .lead {
    margin: 0;
    font-size: var(--p-text-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  .row {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr);
    align-items: center;
    gap: 4px 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--ui-line, var(--linie));
  }
  .ctl {
    grid-column: 1 / -1;
  }
  .sk {
    width: 28px;
    height: 28px;
  }
  .sk-o {
    stroke: var(--ui-line-strong, var(--linie));
    stroke-width: 1;
  }
  .sk-e {
    stroke: var(--tinte-2);
    stroke-width: 2.4;
    stroke-linecap: round;
  }
  .sk-e.street {
    stroke: var(--zustand);
  }
  .meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: var(--p-zeile-eng);
  }
  .name {
    font-size: var(--p-text-ui);
    color: var(--ui-text);
  }
  .len {
    font-size: var(--p-text-klein);
    color: var(--ui-text-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .w {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
  }
  .fld {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .fld input {
    width: 64px;
  }
  .u {
    color: var(--ui-text-2);
  }
  .has-hint {
    text-decoration: underline dotted var(--fog);
    text-underline-offset: 3px;
    cursor: help;
  }
</style>
